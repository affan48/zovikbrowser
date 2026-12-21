import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { permitsWebsiteUrl } from './navigation';

export const profileId = /^profile(?:-[a-z0-9][a-z0-9_-]{0,31})?$/;
export function linkArgument(args: string[]) {
  const marker = args.indexOf('--zovik-link');
  if (marker < 0 || args[marker + 1] !== '--' || marker + 3 !== args.length) return;
  const url = args[marker + 2];
  if (permitsWebsiteUrl(url) && /^https?:\/\//i.test(url)) return url;
}

export class Profiles {
  constructor(readonly base: string, readonly packaged: boolean, readonly current: string) {
    if (!profileId.test(current)) throw Error('Invalid profile');
  }
  private get container() { return this.packaged ? join(this.base, 'profiles') : this.base; }
  directory(id: string) {
    if (!profileId.test(id)) throw Error('Invalid profile');
    const path = this.packaged && id === 'profile' ? this.base : join(this.container, id);
    for (const item of [this.container, path]) {
      if (existsSync(item) && lstatSync(item).isSymbolicLink()) throw Error('Linked profiles are unsupported.');
    }
    return path;
  }
  private read(id: string) {
    const path = join(this.directory(id), 'zovik-profile.json');
    const fallback = { id, name: id === 'profile' ? 'Default' : id.slice(8), avatar: 'Z', archived: false };
    if (!existsSync(path)) return fallback;
    if (lstatSync(path).isSymbolicLink() || lstatSync(path).size > 1024) throw Error('Invalid profile metadata.');
    const meta = JSON.parse(readFileSync(path,'utf8'));
    if (typeof meta.name !== 'string' || typeof meta.avatar !== 'string') throw Error('Invalid profile metadata.');
    return { id, name: meta.name.slice(0,40), avatar: meta.avatar.slice(0,2), archived: Boolean(meta.archived) };
  }
  list() {
    const ids = existsSync(this.container) ? readdirSync(this.container,{withFileTypes:true})
      .filter(d=>d.isDirectory() && profileId.test(d.name) && d.name !== 'profile').map(d=>d.name) : [];
    return ['profile', ...ids].flatMap(id=>{ try { return [this.read(id)]; } catch { return []; } });
  }
  save(id: string, label: string, avatar: string) {
    const name = label.trim();
    if (!name || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name) || !/^[A-Z0-9]{1,2}$/.test(avatar)) throw Error('Use a name and one or two initials.');
    if (this.list().some(row=>row.id !== id && row.name.toLowerCase()===name.toLowerCase())) throw Error('Choose a different profile name.');
    if (!id) {
      id = 'profile-' + randomUUID().replaceAll('-','');
      const path = this.directory(id);
      mkdirSync(this.container,{recursive:true});
      mkdirSync(path);
    }
    const meta = this.read(id);
    this.write(id,{...meta,name,avatar});
    return id;
  }
  archive(id: string) {
    if (id === 'profile' || id === this.current) throw Error('Cannot archive this profile.');
    const meta = this.read(id);
    this.write(id,{...meta,archived:!meta.archived});
  }
  private write(id: string, value: object) {
    const file = join(this.directory(id),'zovik-profile.json');
    const tmp = file + '.' + randomUUID();
    writeFileSync(tmp,JSON.stringify(value),{flag:'wx'});
    renameSync(tmp,file);
  }
}
