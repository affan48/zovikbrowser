import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Search sidecar on Windows x64.');
const venv = join(process.cwd(), '.runtime', 'search-python', 'Scripts', 'python.exe');
const python = process.env.ZOVIK_BUILD_PYTHON || (existsSync(venv) ? venv : 'python.exe');
const starter = spawnSync(python, ['search/build_starter.py', '--checkpoint', '.runtime/search/index.sqlite3'], { stdio: 'inherit' });
if (starter.error) throw starter.error;
if (starter.status !== 0) process.exit(starter.status ?? 1);
const result = spawnSync(python, ['-m', 'PyInstaller', '--noconfirm', '--onedir', '--name', 'ZovikSearch',
  '--distpath', '.runtime/search-package', '--workpath', '.runtime/search-package-work',
  '--specpath', '.runtime/search-package-work', '--paths', 'search',
  '--hidden-import', 'uvicorn.loops.asyncio', '--hidden-import', 'uvicorn.protocols.http.h11_impl',
  '--hidden-import', 'uvicorn.lifespan.on', 'search/serve_windows.py'], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

