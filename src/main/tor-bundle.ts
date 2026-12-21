import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join, isAbsolute } from 'node:path';
import { promisify } from 'node:util';

export const torBundleName = 'tor-expert-bundle-windows-x86_64-16.0.4.tar.gz';
// This digest is of the archive independently verified against the pinned Tor Project OpenPGP primary key.
export const torBundleDigest = 'a604c095282582fb7a466a47c945715f0ea148cbe8bbfe71a070970c702dbbd9';
const archiveBytes = 23_887_396;
const members = ['tor/tor.exe', 'data/geoip', 'data/geoip6'];
const execute = promisify(execFile);

export async function verifyTorBundle(path: string, signal?: AbortSignal) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== archiveBytes) {
    throw new Error('The Tor archive does not match the verified Windows x64 release.');
  }
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path, { signal })) {
    bytes += chunk.length;
    if (bytes > archiveBytes) throw new Error('The Tor archive changed during verification.');
    hash.update(chunk);
  }
  if (bytes !== archiveBytes || hash.digest('hex') !== torBundleDigest) {
    throw new Error('The Tor archive failed its release digest check.');
  }
}

export async function prepareTorBundle(archive: string, root: string, signal: AbortSignal) {
  const windows = process.env.SystemRoot;
  if (process.platform !== 'win32' || process.arch !== 'x64' || !windows || !isAbsolute(windows)) {
    throw new Error('The verified Tor bundle is for Windows x64.');
  }
  await mkdir(root, { recursive: true });
  const anchor = await realpath(root);
  const directory = await mkdtemp(join(anchor, 'session-'));
  const cleanup = async () => {
    const checked = await realpath(directory);
    if (dirname(checked) !== anchor) throw new Error('Tor session cleanup path did not match its workspace.');
    await rm(checked, { recursive: true, force: true, maxRetries: 2 });
  };

  try {
    // Verify the same private copy that is passed to the Windows archive tool.
    const info = await lstat(archive);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== archiveBytes) {
      throw new Error('The Tor archive does not match the verified Windows x64 release.');
    }
    const staged = join(directory, torBundleName);
    await copyFile(archive, staged);
    await verifyTorBundle(staged, signal);
    signal.throwIfAborted();
    await execute(join(windows, 'System32', 'tar.exe'), ['-xf', staged, '-C', directory, ...members], {
      windowsHide: true, signal, timeout: 15_000, maxBuffer: 64 * 1024,
    });
    for (const member of members) {
      const info = await lstat(join(directory, member));
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('The verified Tor bundle has an unexpected layout.');
    }
    const data = join(directory, 'state');
    await mkdir(data);
    return { directory, data, executable: join(directory, 'tor', 'tor.exe'), cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
