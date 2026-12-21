import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const sources = ['WfpTorPolicy.cs', 'AleApplicationPolicy.cs', 'AppContainerHost.cs', 'AleWorkerHost.cs'];
const modules = ['tor-isolated-worker', 'tor-worker-channel', 'tor-view', 'tor-address', 'security', 'downloads',
  'navigation', 'tor-release'];
const sha = (value: string) => createHash('sha256').update(value).digest('hex').toUpperCase();
async function digest(file: string) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw Error('Invalid worker file.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex').toUpperCase();
}

// Development provisioning only. An inventory digest does not constitute signing or review.
export async function workerInventory() {
  const project = resolve(__dirname, '../..');
  const native = sha((await Promise.all(sources.map(file => digest(join(project, 'native/tor-isolation', file))))).join(':'));
  const files: string[] = [];
  const dist = join(project, 'node_modules/electron/dist');
  for (const relative of await readdir(dist, { recursive: true })) {
    if (relative === 'debug.log') continue;
    const file = join(dist, relative);
    const info = await lstat(file);
    if (info.isDirectory()) continue;
    const target = relative.split('\\').join('/').replace(/^electron(_wer)?\.(exe|dll)$/, 'ZovikTorWorker$1.$2');
    files.push(target + ':' + await digest(file));
  }
  for (const name of modules) {
    files.push('worker-app/' + name + '.js:' + await digest(join(__dirname, name + '.js')));
  }
  files.push('worker-app/node_modules/js-sha3/index.js:' + await digest(join(project, 'node_modules/js-sha3/src/sha3.js')));
  files.push('worker-app/package.json:' + sha('{"name":"zovik-tor-worker","version":"0.0.0","main":"tor-isolated-worker.js"}'));
  return { native, payload: sha(files.sort().join('\n')) };
}

export interface Deployment {
  id: string;
  relay: number;
  directory: string;
  readonly imageRuleCount: number;
}

// The only verifier implemented by AleApplicationPolicy checks the six V1 image filters.
// Consent cannot extend their coverage to an arbitrary descendant executable.
export function requirePersonalContainment(deployment: Deployment) {
  if (deployment.imageRuleCount > 0) {
    throw Error('Windows filters only protect ZovikTorWorker.exe. A different child executable could connect before inspection.');
  }
  throw Error('Missing independent evidence of inherited Windows network enforcement.');
}

// The OS supplies CommonApplicationData. Never take a launcher path from IPC or a browser preference.
export async function findPageDeployment(): Promise<Deployment> {
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw Error('Windows worker required.');
  const shell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const { stdout } = await run(shell, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $root = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'ZovikTorWorkers'
    $pages = @(Get-ChildItem -LiteralPath $root -Directory | Where-Object {
      $_.Name -cmatch '^[a-f0-9]{32}$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'page-v1.json'))
    })
    if ($pages.Count -ne 1) { throw 'Expected one page deployment.' }
    $page = $pages[0].FullName
    $mask = [Security.AccessControl.FileSystemRights]'Write,Delete,ChangePermissions,TakeOwnership,DeleteSubdirectoriesAndFiles'
    foreach ($path in @($root, $page, (Join-Path $page 'AleWorkerHost.exe'), (Join-Path $page 'AleApplicationPolicy.exe'))) {
      $acl = Get-Acl -LiteralPath $path
      if (((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne 'S-1-5-32-544') { throw 'Invalid worker ownership.' }
      foreach ($entry in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($entry.AccessControlType -eq 'Allow' -and ($entry.FileSystemRights -band $mask) -and
          $entry.IdentityReference.Value -notin @('S-1-5-32-544','S-1-5-18')) { throw 'Writable worker deployment.' }
      }
    }
    $page
  `], { windowsHide: true, timeout: 10000, maxBuffer: 8192 });
  const directory = stdout.trim();
  const file = join(directory, 'page-v1.json');
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 1024) throw Error('Invalid worker record.');
  const { id, relay, native, payload } = JSON.parse(await readFile(file, 'utf8'));
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id) || !directory.endsWith('\\' + id) ||
      !Number.isInteger(relay) || relay < 1024 || relay >= 65535 ||
      await readFile(join(directory, 'policy.port'), 'utf8') !== String(relay)) throw Error('Invalid page deployment.');
  const expected = await workerInventory();
  if (expected.native !== native || expected.payload !== payload) throw Error('Worker deployment is out of date.');
  const report = await run(join(directory, 'AleApplicationPolicy.exe'), ['verify', id, String(relay)], { windowsHide: true, timeout: 5000 });
  const count = /^Executable-scoped deny rules: ([0-6])$/m.exec(report.stdout);
  if (!count) throw Error('Missing WFP rule scope report.');
  return { id, relay, directory, imageRuleCount: Number(count[1]) };
}
