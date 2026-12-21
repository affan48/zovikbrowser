import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, mkdirSync } from 'node:fs';
import { copyFile, lstat, readdir, unlink, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative } from 'node:path';
import type { DownloadItem, Session, WebContents } from 'electron';
import type { DownloadRecord } from '../shared/browser';
import type { BrowserData } from './browser-data';
import { permitsWebsiteUrl } from './navigation';
import type { Scanner } from './scanner';

const maxFile = 100 * 1024 * 1024;
const maxStorage = 200_000_000;
function exportable(name: string) {
  return /\.(?:txt|csv|pdf|png|jpe?g|webp|gif)$/i.test(name) &&
    !/\.(?:exe|dll|msi|bat|cmd|ps1|js|vbs|scr|lnk|hta|com|zip|iso)(?:[. ]|$)/i.test(name);
}

export function safeFilename(value: string) {
  const trimmed = value.normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim().slice(0, 120).replace(/[. ]+$/g, '');
  if (!trimmed || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])$/i.test(trimmed.split('.')[0].trimEnd())) {
    return 'download.bin';
  }
  return trimmed;
}

async function digest(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxFile) throw new Error('Quarantine file is invalid.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export class Downloads {
  private pending?: { source: WebContents; sourceUrl: string; url: string; timer: ReturnType<typeof setTimeout> };
  private active?: { item: DownloadItem; row: DownloadRecord };
  private busy = false;
  private stopped = false;

  constructor(private readonly root: string, private readonly data: BrowserData,
              readonly scanner: Scanner, private readonly changed: () => void) {
    this.data.interruptDownloads();
  }

  rows() {
    const rows = this.data.downloads();
    return rows.map((row) => this.active?.row.id === row.id ? { ...this.active.row } : row);
  }

  async begin(source: WebContents, url: string) {
    if (this.stopped || this.pending || this.active || this.busy || !permitsWebsiteUrl(url)) {
      throw new Error('A download is already running or this link cannot be downloaded.');
    }
    this.busy = true;
    try {
      if (this.data.downloads().length >= 100) throw new Error('Discard an older download before starting another.');
      mkdirSync(this.root, { recursive: true });
      if (await this.storageUsed() + maxFile > maxStorage) throw new Error('Discard older quarantine files before starting another download.');
      if (this.stopped || source.isDestroyed()) return;
      const timer = setTimeout(() => { this.pending = undefined; this.changed(); }, 12_000);
      this.pending = { source, sourceUrl: source.getURL(), url, timer };
      try { source.downloadURL(url); }
      catch (error) { clearTimeout(timer); this.pending = undefined; throw error; }
    } finally { this.busy = false; }
  }

  accept(item: DownloadItem, source: WebContents) {
    const pending = this.pending;
    const chain = item.getURLChain();
    if (this.stopped || !pending || this.active || pending.source !== source || pending.sourceUrl !== source.getURL() || chain[0] !== pending.url ||
        !chain.every(permitsWebsiteUrl) || item.getTotalBytes() > maxFile) return false;
    clearTimeout(pending.timer);
    this.pending = undefined;
    const name = safeFilename(item.getFilename());
    const row: DownloadRecord = {
      id: randomUUID(), name, source: new URL(chain[0]).origin, state: 'downloading', scan: 'unscanned',
      risky: !exportable(name) || /(?:x-msdownload|x-msdos-program|x-executable|java-archive)/i.test(item.getMimeType()), received: 0, total: item.getTotalBytes(), speed: 0,
      canResume: false, started: Date.now(), hash: null,
    };
    const path = this.path(row.id);
    item.setSavePath(path);
    try { this.data.saveDownload(row); }
    catch { return false; }
    this.active = { item, row };
    let stamp = Date.now();
    let received = 0;
    item.on('updated', (_event, state) => {
      row.received = item.getReceivedBytes();
      const now = Date.now();
      if (now - stamp >= 250) {
        row.speed = Math.max(0, Math.round(1000 * (row.received - received) / (now - stamp)));
        stamp = now;
        received = row.received;
      }
      row.total = item.getTotalBytes();
      row.canResume = item.canResume();
      row.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'downloading';
      if (row.received > maxFile || row.total > maxFile) item.cancel();
      this.changed();
    });
    item.once('done', (_event, state) => {
      row.received = item.getReceivedBytes();
      row.canResume = false;
      row.speed = 0;
      this.active = undefined;
      this.busy = true;
      void this.finish(row, state).catch(() => {}).finally(() => {
        this.busy = false;
        if (!this.stopped) this.changed();
      });
    });
    this.changed();
    return true;
  }

  private async finish(row: DownloadRecord, result: 'completed' | 'interrupted' | 'cancelled') {
    const path = this.path(row.id);
    if (result === 'completed' && row.received <= maxFile) {
      try {
        row.hash = await digest(path);
        row.state = 'quarantined';
      } catch { row.state = 'failed'; }
    } else {
      row.state = result === 'completed' ? 'failed' : result;
    }
    if (row.state !== 'quarantined') {
      await Promise.all([path, path + '.crdownload'].map((file) => unlink(file).catch(() => {})));
    }
    if (!this.stopped) this.data.saveDownload(row);
  }

  transfer(id: string, action: 'pauseDownload' | 'resumeDownload' | 'cancelDownload') {
    const active = this.active;
    if (active?.row.id !== id) return;
    if (action === 'pauseDownload' && active.row.state === 'downloading') active.item.pause();
    if (action === 'resumeDownload' && active.item.canResume()) active.item.resume();
    if (action === 'cancelDownload') active.item.cancel();
    if (this.active === active) {
      active.row.canResume = active.item.canResume();
      if (active.item.isPaused()) { active.row.state = 'paused'; active.row.speed = 0; }
    }
    this.changed();
  }

  async scan(id: string) {
    const row = this.data.downloads().find((entry) => entry.id === id && entry.state === 'quarantined');
    if (!row || this.busy || !row.hash) return;
    this.busy = true;
    row.scan = 'scanning';
    try {
      this.data.saveDownload(row);
      this.changed();
      row.scan = await digest(this.path(id)) === row.hash ? await this.scanner.scan(this.path(id)) : 'failed';
      if (await digest(this.path(id)) !== row.hash) row.scan = 'failed';
    } catch { row.scan = 'failed'; }
    finally {
      this.busy = false;
      if (!this.stopped) { this.data.saveDownload(row); this.changed(); }
    }
    return row.scan;
  }

  canExport(id: string) {
    return this.data.downloads().find((row) =>
      row.id === id && row.state === 'quarantined' && row.scan === 'no-threat-reported' && !row.risky && row.hash);
  }

  async saveAs(id: string, destination: string) {
    const row = this.canExport(id);
    const outside = relative(this.root, destination);
    if (!row || this.busy || !isAbsolute(destination) || (!outside.startsWith('..') && !isAbsolute(outside)) ||
        safeFilename(basename(destination)) !== basename(destination) || !exportable(basename(destination)) ||
        (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(destination))) {
      throw new Error('Choose a new file with a supported extension outside quarantine.');
    }
    this.busy = true;
    let created = false;
    try {
      if (await digest(this.path(id)) !== row.hash) throw new Error('The quarantine file changed.');
      await copyFile(this.path(id), destination, constants.COPYFILE_EXCL);
      created = true;
      if (await digest(destination) !== row.hash) throw new Error('The exported copy failed integrity verification.');
      if (process.platform === 'win32') {
        await writeFile(destination + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n');
      }
    } catch (error) {
      if (created) await unlink(destination).catch(() => {});
      throw error;
    } finally { this.busy = false; }
  }

  async discard(id: string) {
    if (this.busy || this.active?.row.id === id || !this.data.downloads().some((row) => row.id === id)) return;
    const path = this.path(id);
    for (const file of [path, path + '.crdownload']) {
      await unlink(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    this.data.removeDownload(id);
    this.changed();
  }

  cancelPending() {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
  }

  stop() {
    this.stopped = true;
    this.cancelPending();
    this.active?.item.cancel();
  }

  private path(id: string) { return join(this.root, id + '.quarantine'); }

  private async storageUsed() {
    let total = 0;
    for (const file of await readdir(this.root)) total += (await lstat(join(this.root, file))).size;
    return total;
  }
}

export type DownloadGate = (item: DownloadItem, source: WebContents) => boolean;
const gates = new WeakMap<Session, { handler?: DownloadGate }>();

export function enforceDownloadGate(session: Session, gate?: DownloadGate) {
  const existing = gates.get(session);
  if (existing) { existing.handler = gate; return; }
  const current = { handler: gate };
  gates.set(session, current);
  session.on('will-download', (event, item, source) => {
    try { if (current.handler?.(item, source)) return; }
    catch { /* A failed gate must not leave Chromium's default download path enabled. */ }
    event.preventDefault();
  });
}
