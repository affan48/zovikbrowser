
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('electron/package.json')), 'cli.js');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
function build(program, args) {
  const result = spawnSync(process.execPath, [program, ...args], { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
function stale(output, sources) {
  if (!existsSync(output)) return true;
  const compiled = statSync(output).mtimeMs;
  return sources.some((source) => {
    const info = statSync(source);
    if (!info.isDirectory()) return info.mtimeMs > compiled;
    return readdirSync(source, { recursive: true, withFileTypes: true }).some((entry) =>
      entry.isFile() && statSync(join(entry.parentPath, entry.name)).mtimeMs > compiled);
  });
}
if (stale('dist-electron/main/index.js', ['src/main', 'src/shared', 'src/preload', 'tsconfig.electron.json'])) {
  build(require.resolve('typescript/bin/tsc'), ['-p', 'tsconfig.electron.json']);
}
if (stale('dist/index.html', ['src/renderer', 'src/shared', 'vite.config.mts'])) build(vite, ['build']);
if (stale('dist-search/index.html', ['search/ui', 'search/vite.config.mts'])) build(vite, ['build', '--config', 'search/vite.config.mts']);
const child = spawn(process.execPath, [cli, '.', ...process.argv.slice(2)], { env, stdio: 'inherit' });
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code) => { process.exitCode = code ?? 1; });
