
import type { WebContents } from 'electron';
import { sitePermissions } from '../shared/browser';
import type { PermissionChoice, SitePermission } from '../shared/browser';
import { permitsWebsiteUrl } from './navigation';

export function permissionOrigin(address: string): string {
  if (!permitsWebsiteUrl(address)) return '';
  const url = new URL(address);
  const trusted = url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return trusted ? url.origin : '';
}

export class Permissions {
  private readonly rules = new Map<string, Partial<Record<SitePermission, PermissionChoice>>>();

  get(origin: string): Record<SitePermission, PermissionChoice> {
    return { notifications: 'default', geolocation: 'default', ...this.rules.get(origin) };
  }

  set(origin: string, permission: SitePermission, choice: PermissionChoice) {
    const next = this.get(origin);
    next[permission] = choice;
    if (next.notifications === 'default' && next.geolocation === 'default') this.rules.delete(origin);
    else this.rules.set(origin, next);
  }

  allows(contents: WebContents | null, name: string, requesting: string, mainFrame: boolean): boolean {
    if (!contents || contents.isDestroyed() || !mainFrame || !sitePermissions.includes(name as SitePermission)) return false;
    const committed = permissionOrigin(contents.getURL());
    return Boolean(committed && permissionOrigin(requesting) === committed &&
      this.get(committed)[name as SitePermission] === 'allow');
  }

  clear() { this.rules.clear(); }
}
