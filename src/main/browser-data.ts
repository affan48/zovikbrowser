import type { DownloadRecord } from '../shared/browser';
import { DatabaseSync } from 'node:sqlite';
import { permitsWebsiteUrl } from './navigation';

export class BrowserData {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path, { allowExtension: false });
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA trusted_schema = OFF;
      CREATE TABLE IF NOT EXISTS visits (
        id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL, host TEXT NOT NULL, visited INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS searches (
        id INTEGER PRIMARY KEY, query TEXT NOT NULL, visited INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE
      );
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
        folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY, started INTEGER NOT NULL, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS window_state (
        id INTEGER PRIMARY KEY CHECK (id=1), payload TEXT NOT NULL
      );
    `);
  }

  visit(url: URL, title: string) {
    if (!permitsWebsiteUrl(url.href)) return;
    const saved = new URL(url);
    saved.search = '';
    saved.hash = '';
    this.db.prepare('INSERT INTO visits(url,title,host,visited) VALUES (?,?,?,?)')
      .run(saved.href, title.slice(0, 180), saved.hostname, Date.now());
    this.db.exec('DELETE FROM visits WHERE id <= (SELECT max(id)-3000 FROM visits)');
  }

  search(query: string) {
    if (!query.trim() || query.length > 512) return;
    this.db.prepare('INSERT INTO searches(query,visited) VALUES (?,?)').run(query, Date.now());
    this.db.exec('DELETE FROM searches WHERE id <= (SELECT max(id)-500 FROM searches)');
  }

  frequent() {
    return this.db.prepare(`SELECT host AS name, min(url) AS url FROM visits
      GROUP BY host ORDER BY count(*) DESC, max(visited) DESC LIMIT 20`).all()
      .map((row) => ({ name: String(row.name), url: String(row.url) }));
  }

  entries() {
    return {
      visits: this.db.prepare('SELECT id,url,title,visited FROM visits ORDER BY id DESC LIMIT 100').all()
        .map((row) => ({ id: Number(row.id), url: String(row.url), title: String(row.title), visited: Number(row.visited) })),
      searches: this.db.prepare('SELECT id,query,visited FROM searches ORDER BY id DESC LIMIT 100').all()
        .map((row) => ({ id: Number(row.id), query: String(row.query), visited: Number(row.visited) })),
      bookmarks: this.db.prepare('SELECT id,url,title,folder_id FROM bookmarks ORDER BY id DESC LIMIT 500').all()
        .map((row) => ({ id: Number(row.id), url: String(row.url), title: String(row.title), folderId: row.folder_id === null ? null : Number(row.folder_id) })),
      folders: this.db.prepare('SELECT id,name FROM folders ORDER BY name LIMIT 100').all()
        .map((row) => ({ id: Number(row.id), name: String(row.name) })),
    };
  }

  bookmark(url: string, title: string, folderId: number) {
    if (!permitsWebsiteUrl(url)) throw new Error('Open a website before saving a bookmark.');
    const existing = this.db.prepare('SELECT id FROM bookmarks WHERE url=?').get(url);
    if (!existing && Number(this.db.prepare('SELECT count(*) AS total FROM bookmarks').get()?.total) >= 500) {
      throw new Error('The bookmark limit is 500.');
    }
    this.db.prepare(`INSERT INTO bookmarks(url,title,folder_id) VALUES (?,?,?)
      ON CONFLICT(url) DO UPDATE SET title=excluded.title,folder_id=excluded.folder_id`)
      .run(url, title.trim().slice(0, 180) || new URL(url).hostname, folderId || null);
  }

  folder(name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 60) throw new Error('Enter a folder name.');
    if (Number(this.db.prepare('SELECT count(*) AS total FROM folders').get()?.total) >= 100) {
      throw new Error('The folder limit is 100.');
    }
    this.db.prepare('INSERT OR IGNORE INTO folders(name) VALUES (?)').run(trimmed);
  }

  removeBookmark(id: number) { this.db.prepare('DELETE FROM bookmarks WHERE id=?').run(id); }
  moveBookmark(id: number, folderId: number) {
    this.db.prepare('UPDATE bookmarks SET folder_id=? WHERE id=?').run(folderId || null, id);
  }
  removeFolder(id: number) { this.db.prepare('DELETE FROM folders WHERE id=?').run(id); }
  removeVisit(id: number) { this.db.prepare('DELETE FROM visits WHERE id=?').run(id); }
  removeSearch(id: number) { this.db.prepare('DELETE FROM searches WHERE id=?').run(id); }

  clearHistory() {
    this.db.exec('BEGIN; DELETE FROM visits; DELETE FROM searches; COMMIT;');
  }

  restoreWindow() {
    const row = this.db.prepare('SELECT payload FROM window_state WHERE id=1').get();
    try {
      const state = JSON.parse(String(row?.payload ?? 'null')) as { tabs?: unknown; active?: unknown } | null;
      if (!state || !Array.isArray(state.tabs)) return undefined;
      const tabs = state.tabs.slice(0, 48).flatMap((item: { url?: unknown; pinned?: unknown; group?: unknown } | null) =>
        typeof item?.url === 'string' && (item.url === '' || permitsWebsiteUrl(item.url))
          ? [{ url: item.url, pinned: item.pinned === true, group: item.pinned !== true && typeof item.group === 'string' ? item.group.slice(0, 32) : undefined }] : []);
      const active = typeof state.active === 'number' && Number.isSafeInteger(state.active) ? state.active : 0;
      return { tabs, active };
    } catch { return undefined; }
  }

  saveWindow(tabs: { url: string; pinned: boolean; group?: string }[], active: number) {
    this.db.prepare('INSERT OR REPLACE INTO window_state VALUES (1,?)').run(JSON.stringify({ tabs, active }));
  }

  downloads(): DownloadRecord[] {
    return this.db.prepare('SELECT id,payload FROM downloads ORDER BY started DESC LIMIT 100').all().flatMap((row) => {
      try {
        const item = JSON.parse(String(row.payload)) as DownloadRecord;
        return item.id === row.id && /^[a-f0-9-]{36}$/.test(item.id) ? [item] : [];
      } catch { return []; }
    });
  }

  saveDownload(item: DownloadRecord) {
    this.db.prepare('INSERT OR REPLACE INTO downloads VALUES (?,?,?)').run(item.id, item.started, JSON.stringify(item));
  }

  interruptDownloads() {
    for (const item of this.downloads()) {
      if (item.state === 'downloading' || item.state === 'paused' || item.state === 'interrupted' || item.scan === 'scanning') {
        this.saveDownload({ ...item, state: item.scan === 'scanning' ? 'quarantined' : 'interrupted',
          scan: item.scan === 'scanning' ? 'failed' : item.scan, canResume: false, speed: 0 });
      }
    }
  }

  removeDownload(id: string) { this.db.prepare('DELETE FROM downloads WHERE id=?').run(id); }

  close() { this.db.close(); }
}
