import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workerInventory } from '../dist-electron/main/tor-deployment.js';

// This stages only the offline personal-worker check. It never registers a live deployment.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'native', 'tor-isolation');
const main = join(root, 'dist-electron', 'main');
const electron = join(root, 'node_modules', 'electron', 'dist');
const modules = ['tor-isolated-worker', 'tor-worker-channel', 'tor-view', 'tor-address',
  'security', 'downloads', 'navigation', 'tor-release'];

async function ordinary(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) ||
      (await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()) {
    throw Error('Refusing a linked or non-ordinary staging path.');
  }
  return info;
}

async function copy(input, output) {
  const info = await ordinary(input);
  if (info.isDirectory()) {
    await mkdir(output);
    for (const entry of await readdir(input)) await copy(join(input, entry), join(output, entry));
  } else {
    await copyFile(input, output);
  }
}

export function configuration(folder) {
  if (!/^[a-z]:\\/i.test(folder) || /[%<>"\r\n]/.test(folder) || resolve(folder) !== folder)
    throw Error('Invalid offline worker folder.');
  const escaped = folder.replaceAll('&', '&amp;');
  return [
    '<Configuration>',
    '  <Networking>Disable</Networking>',
    '  <vGPU>Disable</vGPU>',
    '  <AudioInput>Disable</AudioInput>',
    '  <VideoInput>Disable</VideoInput>',
    '  <PrinterRedirection>Disable</PrinterRedirection>',
    '  <ClipboardRedirection>Disable</ClipboardRedirection>',
    '  <MappedFolders><MappedFolder>',
    '    <HostFolder>' + escaped + '</HostFolder>',
    '    <SandboxFolder>C:\\ZovikOffline</SandboxFolder>',
    '    <ReadOnly>true</ReadOnly>',
    '  </MappedFolder></MappedFolders>',
    '  <LogonCommand><Command>C:\\ZovikOffline\\OfflineGuest.exe</Command></LogonCommand>',
    '</Configuration>', '',
  ].join('\r\n');
}

async function inventory(folder) {
  const entries = [];
  for (const relative of await readdir(folder, { recursive: true })) {
    const path = join(folder, relative);
    if ((await ordinary(path)).isDirectory()) continue;
    const hash = createHash('sha256');
    for await (const data of createReadStream(path)) hash.update(data);
    entries.push(relative.split(sep).join('/') + ':' + hash.digest('hex').toUpperCase());
  }
  return createHash('sha256').update(entries.sort().join('\n')).digest('hex').toUpperCase();
}

export async function stage() {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !process.env.SystemRoot)
    throw Error('Windows x64 required.');
  const runtime = join(root, '.runtime');
  await ordinary(runtime);
  await ordinary(electron);
  const expected = await workerInventory();
  const stage = await mkdtemp(join(runtime, 'tor-personal-offline-'));
  const folder = join(stage, 'payload');
  await mkdir(folder);
  for (const name of await readdir(electron)) {
    if (name === 'debug.log') continue;
    const target = name.replace(/^electron(_wer)?\.(exe|dll)$/, 'ZovikTorWorker$1.$2');
    await copy(join(electron, name), join(folder, target));
  }
  const app = join(folder, 'worker-app');
  await mkdir(join(app, 'node_modules', 'js-sha3'), { recursive: true });
  for (const file of modules) await copy(join(main, file + '.js'), join(app, file + '.js'));
  await copy(join(root, 'node_modules/js-sha3/src/sha3.js'), join(app, 'node_modules/js-sha3/index.js'));
  await writeFile(join(app, 'package.json'), JSON.stringify({
    name: 'zovik-tor-worker', version: '0.0.0', main: 'tor-isolated-worker.js',
  }), { flag: 'wx' });
  if (await inventory(folder) !== expected.payload) throw Error('Worker inventory mismatch.');
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  for (const name of ['OfflineGuest', 'ChildRouteProbe']) {
    execFileSync(compiler, ['/nologo', '/target:exe', '/platform:x64', '/main:' + name,
      '/out:' + join(folder, name + '.exe'), join(source, 'OfflineGuest.cs'), join(source, 'GuestToken.cs')],
    { stdio: 'inherit', windowsHide: true });
  }
  const file = join(stage, 'ZOVIK-Offline-Containment.wsb');
  await writeFile(file, configuration(folder), { flag: 'wx' });
  return file;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('Offline worker staged only. No guest started.');
  console.log(await stage());
}
