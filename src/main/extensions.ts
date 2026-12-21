import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Session } from 'electron';

interface Entry { path: string; digest: string; name: string; enabled: boolean; id?: string; error?: string }

export function reviewExtension(path: string) {
  const root = realpathSync(path);
  let count = 0;
  let size = 0;
  const hash = createHash('sha256');
  const files = new Map<string, Buffer>();

  function scan(directory: string) {
    for (const item of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const location = join(directory, item.name);
      const stat = lstatSync(location);
      if (++count > 200 || stat.isSymbolicLink() || item.name.startsWith('.') || (!stat.isDirectory() && !stat.isFile())) {
        throw new Error('The extension contains unsupported files.');
      }
      if (stat.isDirectory()) { scan(location); continue; }
      size += stat.size;
      if (size > 5 * 1024 * 1024 || !/\.(?:json|js|css|png|jpg|jpeg|webp|gif|txt|md)$/i.test(item.name)) {
        throw new Error('The extension exceeds its size limit or contains unsupported file types.');
      }
      const name = relative(root, location);
      if (!realpathSync(location).startsWith(root + sep)) throw new Error('An extension file escaped its folder.');
      const bytes = readFileSync(location);
      if (bytes.length !== stat.size) throw new Error('Extension files changed during review.');
      files.set(name, bytes);
      hash.update(JSON.stringify([name, stat.size])).update(bytes);
    }
  }

  scan(root);
  const manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? 'null') as Record<string, unknown>;
  if (!manifest || typeof manifest !== 'object') throw new Error('A manifest.json file is required.');
  const scripts = manifest.content_scripts;
  const permitted = new Set(['manifest_version', 'name', 'version', 'description', 'icons', 'content_scripts', 'permissions']);
  if (manifest.manifest_version !== 3 || typeof manifest.name !== 'string' || !manifest.name.trim() ||
      manifest.name.length > 80 || typeof manifest.version !== 'string' || !Array.isArray(scripts) ||
      !scripts.length || scripts.length > 10 || Object.keys(manifest).some((key) => !permitted.has(key)) ||
      (manifest.permissions !== undefined && (!Array.isArray(manifest.permissions) ||
        manifest.permissions.some((permission) => permission !== 'storage')))) {
    throw new Error('Only Manifest V3 content-script extensions with optional storage permission are supported.');
  }

  const matches: string[] = [];
  for (const script of scripts) {
    if (!script || typeof script !== 'object' || Array.isArray(script) ||
        Object.keys(script).some((key) => !['matches', 'js', 'css', 'run_at'].includes(key))) {
      throw new Error('An unsupported content-script option was requested.');
    }
    if (!Array.isArray(script.matches) || !script.matches.length || script.matches.length > 10 ||
        script.matches.some((pattern: unknown) => typeof pattern !== 'string' ||
          !/^https?:\/\/[a-z\d.-]+\/[^\s]{0,200}$/i.test(pattern))) {
      throw new Error('Content scripts require explicit HTTP or HTTPS hosts.');
    }
    if (!Array.isArray(script.js) || !script.js.length || script.js.some((item: unknown) =>
        typeof item !== 'string' || !/^(?:[a-z\d_-]+\/)*[a-z\d_.-]+\.js$/i.test(item) ||
        !files.has(item.replaceAll('/', sep))) || (script.css !== undefined && (!Array.isArray(script.css) ||
        script.css.some((item: unknown) => typeof item !== 'string' || !/^(?:[a-z\d_-]+\/)*[a-z\d_.-]+\.css$/i.test(item) ||
          !files.has(item.replaceAll('/', sep)))))) {
      throw new Error('Content scripts must reference JavaScript files inside the selected folder.');
    }
    matches.push(...script.matches);
  }
  const storage = Array.isArray(manifest.permissions) && manifest.permissions.includes('storage');
  return { path: root, storage, digest: hash.digest('hex'), name: manifest.name.trim(), matches, files };
}

export class Extensions {
  private entries: Entry[] = [];
  private readonly root: string;

  constructor(private readonly file: string, private readonly session: Session) {
    this.root = resolve(dirname(file), 'unpacked-extensions');
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) this.entries = parsed.slice(0, 10).filter((item): item is Entry =>
        item && typeof item.path === 'string' && typeof item.digest === 'string' && /^[a-f0-9]{64}$/.test(item.digest) &&
        resolve(item.path).startsWith(this.root + sep) && dirname(resolve(item.path)) === this.root &&
        typeof item.name === 'string' && item.name.length <= 80 && typeof item.enabled === 'boolean')
        .map(({ path, digest, name, enabled }) => ({ path, digest, name, enabled }));
    } catch { /* Missing or invalid registries start empty. */ }
  }

  state() {
    return this.entries.map(({ digest, name, enabled, id, error }) => ({ key: digest, name, enabled, loaded: Boolean(id), error }));
  }

  private save() {
    writeFileSync(this.file + '.tmp', JSON.stringify(this.entries.map(({ path, digest, name, enabled }) =>
      ({ path, digest, name, enabled }))));
    renameSync(this.file + '.tmp', this.file);
  }

  private async load(entry: Entry) {
    entry.error = undefined;
    try {
      if (reviewExtension(entry.path).digest !== entry.digest) throw new Error('Extension files changed. Remove and review it again.');
      const extension = await this.session.extensions.loadExtension(entry.path, { allowFileAccess: false });
      entry.id = extension.id;
    } catch (error) {
      entry.error = error instanceof Error && error.message.startsWith('Extension files changed')
        ? error.message : 'This extension could not be loaded by Electron.';
    }
  }

  async restore() {
    for (const entry of this.entries) if (entry.enabled) await this.load(entry);
  }

  async install(review: ReturnType<typeof reviewExtension>) {
    if (this.entries.length >= 10 || this.entries.some((entry) => entry.path === review.path || entry.digest === review.digest)) {
      throw new Error('The extension is already installed or the ten-extension limit was reached.');
    }
    const { digest, name, files } = review;
    mkdirSync(this.root, { recursive: true });
    const path = mkdtempSync(join(this.root, 'extension-'));
    for (const [filename, bytes] of files) {
      const target = join(path, filename);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes, { flag: 'wx' });
    }
    const entry = { path, digest, name, enabled: true };
    this.entries.push(entry);
    await this.load(entry);
    this.save();
  }

  async action(key: string, action: 'enableExtension' | 'disableExtension' | 'removeExtension' | 'reloadExtension') {
    const entry = this.entries.find((item) => item.digest === key);
    if (!entry) return;
    if (entry.id) this.session.extensions.removeExtension(entry.id);
    entry.id = undefined;
    entry.error = undefined;
    if (action === 'removeExtension') this.entries = this.entries.filter((item) => item !== entry);
    else {
      entry.enabled = action !== 'disableExtension';
      if (entry.enabled) await this.load(entry);
    }
    this.save();
    if (action === 'removeExtension' && dirname(resolve(entry.path)) === this.root) {
      try {
        const path = realpathSync(entry.path);
        if (dirname(path) === realpathSync(this.root)) rmSync(path, { recursive: true, force: true });
      } catch { /* Registry removal succeeds even when a stale snapshot cannot be removed. */ }
    }
  }
}
