import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { app } from 'electron';
import { readFileSync, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { UpdateState } from '../shared/browser';
import type { NsisUpdater } from 'electron-updater';

export function newerStable(candidate: string, current: string) {
  const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
  if (!stable.test(candidate) || !stable.test(current)) return false;
  const a = candidate.split('.').map(Number);
  const b = current.split('.').map(Number);
  const index = a.findIndex((part, i) => part !== b[i]);
  return index >= 0 && a[index] > b[index];
}

export class Updates {
  state: UpdateState = { phase: 'disabled', version: app.getVersion() };
  private updater?: NsisUpdater;
  private publisher = '';
  private download?: { path: string; hash: string };
  private busy = false;

  constructor(private readonly refresh: () => void) {}

  private set(phase: UpdateState['phase'], next?: string, progress?: number) {
    this.state = { phase, version: app.getVersion(), next, progress };
    this.refresh();
  }

  async start() {
    if (!app.isPackaged || process.platform !== 'win32') return;
    const release = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')).zovikRelease;
    if (!release || typeof release.publisher !== 'string' || !release.publisher.startsWith('CN=')) return;
    const feed = new URL(release.feed);
    if (!feed.pathname.endsWith('/')) return;
    if (feed.protocol !== 'https:' || feed.username || feed.password || feed.search || feed.hash) return;
    this.publisher = release.publisher;
    const { NsisUpdater } = await import('electron-updater');
    const updater = new NsisUpdater({ provider: 'generic', url: feed.href });
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.logger = null;
    updater.netSession.webRequest.onBeforeRequest((details, reply) => {
      reply({ cancel: URL.parse(details.url)?.origin !== feed.origin });
    });
    updater.on('error', () => this.set('failed'));
    updater.on('download-progress', progress => this.set('downloading', this.state.next, Math.floor(progress.percent)));
    this.updater = updater;
    this.set('idle');
    const check = () => {
      if (['idle', 'current', 'failed'].includes(this.state.phase)) void this.run('checkUpdates');
    };
    setTimeout(check, 30000).unref();
    const timer = setInterval(check, 6 * 3600000);
    timer.unref();
    app.once('before-quit', () => clearInterval(timer));
  }

  private async verify(updater: NsisUpdater) {
    if (!this.download || !this.state.next || !newerStable(this.state.next, app.getVersion())) throw Error();
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(this.download.path)) hash.update(chunk);
    if (hash.digest('base64') !== this.download.hash ||
        await updater.verifyUpdateCodeSignature([this.publisher], this.download.path) !== null) throw Error();
    const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      '$signature = Get-AuthenticodeSignature -LiteralPath $env:ZOVIK_INSTALLER',
      "if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -cne $env:ZOVIK_SUBJECT) { exit 2 }",
      '[Console]::Write((Get-Item -LiteralPath $env:ZOVIK_INSTALLER).VersionInfo.ProductVersion)',
    ].join('; ');
    const { stdout } = await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 20000, env: { ...process.env, ZOVIK_INSTALLER: this.download.path, ZOVIK_SUBJECT: this.publisher },
    });
    if (stdout.trim() !== this.state.next) throw Error();
  }

  async run(action: 'checkUpdates' | 'downloadUpdate' | 'installUpdate') {
    const updater = this.updater;
    if (!updater || this.busy) return;
    this.busy = true;
    try {
      if (action === 'checkUpdates') {
        this.download = undefined;
        this.set('checking');
        const result = await updater.checkForUpdates();
        if (!result) throw Error();
        const info = result.updateInfo;
        if (!result.isUpdateAvailable) return this.set('current');
        if (!newerStable(info.version, app.getVersion()) || info.files.length !== 1 ||
            info.files[0].url !== 'ZOVIK-Setup-' + info.version + '-x64.exe' ||
            !/^[A-Za-z0-9._-]+\.exe$/.test(info.files[0].url) ||
            !/^[A-Za-z0-9+/]{86}==$/.test(info.files[0].sha512)) throw Error();
        this.download = { path: '', hash: info.files[0].sha512 };
        this.set('available', info.version);
      } else if (action === 'downloadUpdate' && this.state.phase === 'available' && this.download) {
        this.set('downloading', this.state.next, 0);
        const paths = await updater.downloadUpdate();
        if (paths.length !== 1) throw Error();
        this.download.path = paths[0];
        await this.verify(updater);
        this.set('ready', this.state.next);
      } else if (action === 'installUpdate' && this.state.phase === 'ready') {
        await this.verify(updater);
        updater.quitAndInstall(false, true);
      }
    } catch { this.set('failed'); }
    finally { this.busy = false; }
  }
}
