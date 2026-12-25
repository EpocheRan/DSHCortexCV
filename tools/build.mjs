import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const ROOT = process.cwd();
const tscBin = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

// 1. TypeScript compile (strict ESM + declarations for Node / Host / Library)
execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.json'], {
  cwd: ROOT,
  stdio: 'inherit',
});

// 2. Bundle DSH Web Client plugin wrapped in window.__ModuleLoader__ format
const clientResult = await esbuild.build({
  entryPoints: [path.join(ROOT, 'src', 'client', 'index.ts')],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  external: ['react', 'react-dom', '@deepseek-ai/*'],
  minify: false,
});

const clientCode = clientResult.outputFiles[0]?.text ?? '';
const wrappedClient = [
  'window.__ModuleLoader__.load({ id: "dsh-cortex-cv", factory: (require) => {',
  'var module = { exports: {} }; var exports = module.exports;',
  clientCode,
  'return module.exports;',
  '} });',
  '',
].join('\n');

fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'dist', 'client.js'), wrappedClient, 'utf8');

// 3. Bundle standalone browser workbench if present
const workbenchEntry = path.join(ROOT, 'src', 'workbench', 'main.ts');
if (fs.existsSync(workbenchEntry)) {
  await esbuild.build({
    entryPoints: [workbenchEntry],
    bundle: true,
    outfile: path.join(ROOT, 'dist', 'workbench.js'),
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    sourcemap: true,
  });
}

console.log('[BUILD] dist/ ESM + dist/client.js (DSH ModuleLoader) built successfully.');
