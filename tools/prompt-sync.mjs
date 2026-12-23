import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const CHECK_ONLY = process.argv.includes('--check');
const START_MARK = '<!-- AUTO-GEN:PROMPT-REGISTRY:START -->';
const END_MARK = '<!-- AUTO-GEN:PROMPT-REGISTRY:END -->';
const MAX_SYSTEM_PROMPT_BYTES = 16 * 1024;

function runTsc() {
  const tscBin = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.json'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

function buildSampleVars(def) {
  const vars = {};
  for (const spec of def.variables) {
    if (spec.required) {
      vars[spec.name] = `sample_${spec.name}`.slice(0, spec.maxLength ?? 64);
    }
  }
  return vars;
}

function renderRegistryTable(registry) {
  const lines = [
    START_MARK,
    '| Prompt ID | 名称 | 模型档位 | 输出契约 | 绑定 Spec | 必填变量 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
  ];
  for (const p of registry) {
    const reqVars = p.variables
      .filter((v) => v.required)
      .map((v) => `\`${v.name}\``)
      .join(', ');
    lines.push(
      `| \`${p.id}\` | ${p.name} | \`${p.modelTier}\` | \`${p.outputContract}\` | \`${p.specRef}\` | ${reqVars || '无'} |`,
    );
  }
  lines.push(END_MARK);
  return lines.join('\n');
}

async function main() {
  runTsc();

  const distEntry = pathToFileURL(path.join(ROOT, 'dist', 'index.js')).href;
  const mod = await import(distEntry);
  const { PROMPT_REGISTRY, validatePromptDefinition, renderPrompt } = mod;

  const errors = [];
  const seenIds = new Set();
  let totalSystemBytes = 0;

  // 1. Validate every registered prompt with TypeBox + template parity + Spec file + runtime render smoke
  for (const def of PROMPT_REGISTRY) {
    const res = validatePromptDefinition(def);
    if (!res.ok) {
      errors.push(`[${def?.id ?? 'unknown'}] schema/template check failed: ${res.errors.join('; ')}`);
      continue;
    }
    if (seenIds.has(def.id)) {
      errors.push(`[${def.id}] duplicate prompt id in PROMPT_REGISTRY`);
    }
    seenIds.add(def.id);

    const specAbs = path.join(ROOT, def.specRef);
    if (!fs.existsSync(specAbs)) {
      errors.push(`[${def.id}] specRef does not exist: ${def.specRef}`);
    }

    totalSystemBytes += Buffer.byteLength(def.systemPrompt, 'utf8');

    try {
      renderPrompt(def, buildSampleVars(def));
    } catch (err) {
      errors.push(`[${def.id}] renderPrompt smoke test failed: ${err.message}`);
    }
  }

  if (totalSystemBytes > MAX_SYSTEM_PROMPT_BYTES) {
    errors.push(
      `Total systemPrompt budget exceeded: ${totalSystemBytes} bytes > ${MAX_SYSTEM_PROMPT_BYTES} bytes`,
    );
  }

  // 2. Ensure every catalog/*.prompt.ts file is actually registered
  const catalogDir = path.join(ROOT, 'src', 'prompts', 'catalog');
  const catalogFiles = fs.existsSync(catalogDir)
    ? fs.readdirSync(catalogDir).filter((f) => f.endsWith('.prompt.ts'))
    : [];
  const registrySrc = fs.readFileSync(path.join(ROOT, 'src', 'prompts', 'registry.ts'), 'utf8');
  for (const file of catalogFiles) {
    const stem = file.replace(/\.ts$/, '.js');
    if (!registrySrc.includes(stem)) {
      errors.push(`Orphan prompt file not registered in src/prompts/registry.ts: src/prompts/catalog/${file}`);
    }
  }

  if (errors.length > 0) {
    console.error('PROMPT GOVERNANCE CHECK FAILED:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  // 3. Sync or check AGENTS.md anchor block
  const agentsPath = path.join(ROOT, 'AGENTS.md');
  const current = fs.readFileSync(agentsPath, 'utf8');
  const startIdx = current.indexOf(START_MARK);
  const endIdx = current.indexOf(END_MARK);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    console.error('AGENTS.md is missing AUTO-GEN:PROMPT-REGISTRY anchor markers.');
    process.exit(1);
  }

  const block = renderRegistryTable(PROMPT_REGISTRY);
  const next =
    current.slice(0, startIdx) +
    block +
    current.slice(endIdx + END_MARK.length);

  if (CHECK_ONLY) {
    if (next !== current) {
      console.error('AGENTS.md prompt registry table is out of sync. Run: pnpm prompts:sync');
      process.exit(1);
    }
    console.log(
      `[OK] Prompt governance passed (${PROMPT_REGISTRY.length} prompts, ${totalSystemBytes}B system budget, AGENTS.md synced).`,
    );
  } else {
    fs.writeFileSync(agentsPath, next, 'utf8');
    console.log(`[SYNCED] AGENTS.md updated with ${PROMPT_REGISTRY.length} registered prompts.`);
  }
}

await main();
