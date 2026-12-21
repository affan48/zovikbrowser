import { safeStorage } from 'electron';
import type { WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { permitsWebsiteUrl } from './navigation';

type Entry = {origin: string; username: string; password: string};
export function validLogin(origin: string, username: string, password: string) {
  return origin.startsWith('https://') && permitsWebsiteUrl(origin) && new URL(origin).origin === origin &&
    username.length > 0 && username.length <= 254 && password.length > 0 && password.length <= 1024 &&
    !/[\r\n\0]/.test(username + password);
}

// Runs in a separate JavaScript world in the committed top-level frame only.
function fillLogin(entry: Entry) {
  if (window !== top || location.origin !== entry.origin || !isSecureContext || document.visibilityState !== 'visible') return false;
  const visible = (field: HTMLInputElement) => !field.disabled && !field.readOnly && field.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
    field.getBoundingClientRect().width > 5 && field.getBoundingClientRect().height > 5;
  const passwords = Array.from(document.querySelectorAll<HTMLInputElement>('input[type=password]'));
  if (passwords.length !== 1) return false;
  const password = passwords[0];
  const form = password.form;
  if (!form || !visible(password) || password.value || password.autocomplete === 'new-password' ||
      form.method !== 'post' || new URL(form.action).origin !== location.origin ||
      document.querySelector('[formaction],[formmethod]')) return false;
  const names = Array.from(form.querySelectorAll<HTMLInputElement>('input')).filter(field =>
    field.form === form && ['email','text'].includes(field.type) && visible(field));
  if (names.length !== 1 || (names[0].value && names[0].value !== entry.username)) return false;
  names[0].value = entry.username;
  password.value = entry.password;
  for (const field of [names[0],password]) field.dispatchEvent(new Event('input',{bubbles:true}));
  return true;
}

export class LoginVault {
  private readonly file: string;
  constructor(directory: string) { this.file = join(directory,'logins.dpapi'); }

  private writes = Promise.resolve();
  private async read(): Promise<Entry[]> {
    if (process.platform !== 'win32' || !await safeStorage.isAsyncEncryptionAvailable()) throw Error('Windows protected storage unavailable.');
    if (!existsSync(this.file)) return [];
    const info=lstatSync(this.file);
    if (!info.isFile() || info.size > 8*1024*1024) throw Error('Login storage unavailable.');
    const rows: unknown = JSON.parse((await safeStorage.decryptStringAsync(readFileSync(this.file))).result);
    if (!Array.isArray(rows) || rows.length > 500 || !rows.every(row=>row && typeof row.origin === 'string' &&
        typeof row.username === 'string' && typeof row.password === 'string' && validLogin(row.origin,row.username,row.password))) {
      throw Error('Login storage unavailable.');
    }
    return rows;
  }
  async accounts(origin: string) { await this.writes; return (await this.read()).filter(row=>row.origin===origin).map(row=>row.username);}
  change(origin: string, username: string, password?: string) {
    const write = this.writes.then(()=>this.save(origin,username,password));
    this.writes = write.catch(()=>{});
    return write;
  }
  private async save(origin: string, username:string, password?:string) {
    if (!validLogin(origin,username,password ?? 'x')) throw Error('Invalid login.');
    const rows=(await this.read()).filter(row=>row.origin!==origin || row.username!==username);
    if (password !== undefined) rows.push({origin,username,password});
    if (rows.length>500) throw Error('Login limit reached.');
    const encrypted=await safeStorage.encryptStringAsync(JSON.stringify(rows));
    if (encrypted.length>8*1024*1024) throw Error('Login limit reached.');
    const temp=this.file+'.'+randomUUID();
    writeFileSync(temp,encrypted,{flag:'wx'});
    renameSync(temp,this.file);
  }
  async fill(page: WebContents, origin: string, username: string, active = () => true) {
    await this.writes;
    const entry=(await this.read()).find(item=>item.origin===origin && item.username===username);
    if (!validLogin(origin,username,'x') || page.isDestroyed() || page.isDevToolsOpened() ||
        page.isLoadingMainFrame() || URL.parse(page.getURL())?.origin!==origin) throw Error('The sign-in page changed.');
    if (!active()) throw Error('The selected page changed.');
    if (!entry) throw Error('Login unavailable.');
    const result = await page.executeJavaScriptInIsolatedWorld(913,[{
      code:'('+fillLogin.toString()+')('+JSON.stringify(entry)+')',
    }]).catch(()=>false);
    if (result!==true) throw Error('Use an empty, visible sign-in form on this site.');
  }
}
