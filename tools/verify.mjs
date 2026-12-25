import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const astGrepExe = path.join(ROOT, 'node_modules', '@ast-grep', 'cli', 'ast-grep.exe');
const astGrepBin = fs.existsSync(astGrepExe)
  ? astGrepExe
  : path.join(ROOT, 'node_modules', '.bin', 'ast-grep');

const steps = [
  {
    name: '1. OpenSpec (立需求)',
    cmd: process.execPath,
    args: [path.join(ROOT, 'node_modules', '@fission-ai', 'openspec', 'bin', 'openspec.js'), 'validate', '--all', '--strict', '--no-interactive'],
  },
  {
    name: '2. TypeScript + TypeBox 提示词契约校验 (定契约)',
    cmd: process.execPath,
    args: [path.join(ROOT, 'tools', 'prompt-sync.mjs'), '--check'],
  },
  {
    name: '3. ast-grep 语法树与野生提示词扫描 (查结构)',
    cmd: astGrepBin,
    args: ['scan'],
  },
  {
    name: '4. Knip 死文件/废导出/孤儿提示词清理检查 (清垃圾)',
    cmd: process.execPath,
    args: [path.join(ROOT, 'node_modules', 'knip', 'bin', 'knip.js'), '--production'],
  },
];

for (const step of steps) {
  console.log(`\n=== ${step.name} ===`);
  execFileSync(step.cmd, step.args, { cwd: ROOT, stdio: 'inherit' });
}

console.log('\n[ALL PASS] DSHCortexCV 治理五件套与提示词门禁全部通过。');
