import { enforceDownloadGate } from './downloads';
import type { DownloadGate } from './downloads';
import type { Session, WebContents } from 'electron';
import { fileURLToPath } from 'node:url';
import { isAbsolute, relative } from 'node:path';
import { permitsWebsiteUrl } from './navigation';
import type { Permissions } from './permissions';

export const rendererPreferences = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
};

export function restrictSession(session: Session, allowRequest: (url: string) => boolean, permissions?: Permissions, downloadGate?: DownloadGate) {
  session.setPermissionRequestHandler((contents, permission, reply, details) => {
    reply(permissions?.allows(contents, permission, details.requestingUrl, details.isMainFrame) === true);
  });
  session.setPermissionCheckHandler((contents, permission, origin, details) =>
    permissions?.allows(contents, permission, origin, details.isMainFrame) === true &&
    (!details.requestingUrl || permissions.allows(contents, permission, details.requestingUrl, details.isMainFrame)));
  session.setDevicePermissionHandler(() => false);
  enforceDownloadGate(session, downloadGate);
  session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, ({ url }, reply) => {
    reply({ cancel: !allowRequest(url) });
  });
}

export function restrictContents(contents: WebContents, allow: (url: string) => boolean, popupBlocked?: () => void) {
  contents.setWindowOpenHandler(() => {
    try { popupBlocked?.(); } catch { /* Reporting cannot affect the deny decision. */ }
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => {
    if (!allow(event.url)) event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (!allow(event.url)) event.preventDefault();
  });
}

export function allowShellAsset(root: string, address: string): boolean {
  try {
    const url = new URL(address);
    if (url.protocol !== 'file:' || url.host) return false;
    const path = relative(root, fileURLToPath(url));
    return Boolean(path) && !path.startsWith('..') && !isAbsolute(path);
  } catch {
    return false;
  }
}

export function allowWebsiteRequest(address: string): boolean {
  const webAddress = address.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
  return permitsWebsiteUrl(webAddress);
}

