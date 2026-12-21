import { execFile } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ScanState } from '../shared/browser';

export interface Scanner {
  name: string;
  available: boolean;
  scan(path: string): Promise<ScanState>;
}

function protectedExecutable(path: string) {
  try {
    const file = lstatSync(path);
    return file.isFile() && !file.isSymbolicLink();
  } catch { return false; }
}

export function defenderScanner(): Scanner {
  const volume = process.env.SystemDrive;
  const candidates: string[] = [];
  if (process.platform === 'win32' && volume && /^[a-z]:$/i.test(volume)) {
    const root = volume + '\\';
    const platform = join(root, 'ProgramData', 'Microsoft', 'Windows Defender', 'Platform');
    try {
      candidates.push(...readdirSync(platform, { withFileTypes: true })
        .filter((item) => item.isDirectory() && !item.isSymbolicLink() && /^\d+(?:\.\d+)+(?:-\d+)?$/.test(item.name))
        .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
        .map((item) => join(platform, item.name, 'MpCmdRun.exe')));
    } catch { /* Use the documented inbox location when available. */ }
    candidates.push(join(root, 'Program Files', 'Windows Defender', 'MpCmdRun.exe'));
  }
  const executable = candidates.find(protectedExecutable);
  return {
    name: 'Microsoft Defender',
    available: Boolean(executable),
    async scan(path) {
      if (!executable) return 'unavailable';
      return new Promise((resolve) => {
        execFile(executable, ['-Scan', '-ScanType', '3', '-File', path, '-DisableRemediation', '-CpuThrottling', '25'],
          { windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 }, (error) => {
            if (!error) resolve('no-threat-reported');
            else if (error.killed) resolve('timeout');
            else if (error.code === 2) resolve('blocked');
            else resolve('failed');
          });
      });
    },
  };
}
