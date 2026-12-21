import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export default async function checkSearchPackage({ appOutDir, electronPlatformName }) {
  if (electronPlatformName !== 'win32') return;
  const resources = join(appOutDir, 'resources');
  const starter = await readFile('.runtime/starter.sqlite3');
  if (starter.length > 32 * 1024 * 1024 || !starter.toString('ascii', 0, 15).startsWith('SQLite format 3')) {
    throw new Error('Invalid Search starter. Run search/build_starter.py.');
  }
  await writeFile(join(resources, 'starter.sqlite3'), starter, { flag: 'wx' });
  for (const path of ['search-licenses/Python.txt', 'search-licenses/Postgres.txt', 'starter.sqlite3', 'search-backend/ZovikSearch.exe', 'search-backend/_internal/_sqlite3.pyd', 'search-ui/index.html']) {
    try { await access(join(resources, path)); }
    catch { throw new Error(`Windows package is missing ${path}. Run npm.cmd run build:windows-assets first.`); }
  }
}

