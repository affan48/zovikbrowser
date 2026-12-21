
import { engines, sitePermissions } from '../shared/browser';
import type { Command } from '../shared/browser';
import { validHost } from './performance';

const simple = new Set([
  'defaultApps', 'reload', 'stop', 'back', 'forward', 'home', 'reopen', 'private', 'normal', 'newWindow',
  'minimize', 'maximize', 'closeWindow', 'fullscreen', 'sidebar', 'performanceSample', 'clearCache', 'clearHistory', 'installExtension', 'endSession', 'clearSiteData', 'clearProfileSiteData',
  'checkUpdates', 'downloadUpdate', 'installUpdate',
  'torConnect', 'torDisconnect', 'torEmergency',
  'torNew', 'torBack', 'torForward', 'torReload', 'torStop',
]);
const tabActions = new Set(['new', 'close', 'duplicate', 'activate', 'shortcutRemove', 'suspend', 'pinTab', 'bookmarkActive', 'removeBookmark', 'removeFolder', 'removeVisit', 'removeSearch', 'torActivate', 'torClose']);
const panels = ['menu', 'settings', 'permissions', 'performance', 'library', 'extensions', 'downloads', 'shield', 'tor', null];
const choices = ['default', 'allow', 'block'];
const index = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;

export function validateCommand(args: unknown[]): Command {
  const [command, a, b, c] = args;
  if (typeof command !== 'string') throw new Error('Invalid browser command.');
  const profile = typeof a === 'string' && /^profile(?:-[a-z0-9][a-z0-9_-]{0,31})?$/.test(a);
  const valid = (args.length === 4 && command === 'profileSave' && (a === '' || profile) && text(b,40) && text(c,2)) ||
    (args.length === 2 && ['profileSwitch','profileArchive'].includes(command) && profile) ||
    (args.length === 4 && command === 'loginSave' && text(a,4096) && text(b,254) && text(c,1024)) ||
    (args.length === 3 && ['loginFill','loginForget'].includes(command) && text(a,4096) && text(b,254)) ||
    (args.length === 1 && simple.has(command)) ||
    (args.length === 2 && (
      (tabActions.has(command) && index(a)) ||
      (command === 'suggestionRows' && typeof a === 'number' && index(a) && a <= 6) ||
      (['pauseDownload', 'resumeDownload', 'cancelDownload', 'scanDownload', 'exportDownload', 'discardDownload'].includes(command) &&
        typeof a === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(a)) ||
      ((command === 'navigate' || command === 'torNavigate') && text(a, 4096)) ||
      (['enableExtension', 'disableExtension', 'removeExtension', 'reloadExtension'].includes(command) &&
        typeof a === 'string' && /^[a-f0-9]{64}$/.test(a)) ||
      (command === 'newFolder' && text(a, 60)) ||
      ((command === 'brandedSearch' || command === 'directGoogleSearch') && text(a, 600)) ||
      (command === 'searchOrigin' && text(a, 512)) ||
      (command === 'performanceProfile' && (a === 'balanced' || a === 'memory' || a === 'high')) ||
      (command === 'inactiveMinutes' && typeof a === 'number' && index(a) && a >= 1 && a <= 120) ||
      (command === 'cacheMiB' && typeof a === 'number' && index(a) && a >= 32 && a <= 2048) ||
      ((command === 'excludeHost' || command === 'includeHost') && validHost(a)) ||
      (command === 'panel' && panels.includes(a as never)) ||
      (command === 'protection' && (a === 'standard' || a === 'enhanced' || a === 'maximum')) ||
      (command === 'theme' && (a === 'light' || a === 'dark')) ||
      (command === 'engine' && typeof a === 'string' && Object.hasOwn(engines, a))
    )) ||
    (args.length === 3 && index(a) && (
      (command === 'moveTab' && index(b)) ||
      (command === 'moveBookmark' && a !== 0 && index(b)) ||
      (command === 'groupTab' && text(b, 32))
    )) ||
    (args.length === 4 && (
      (command === 'shortcutSave' && index(a) && text(b, 40) && text(c, 4096)) ||
      (command === 'permission' && text(a, 4096) && sitePermissions.includes(b as never) && choices.includes(c as never))
    ));
  if (!valid) throw new Error(command === 'navigate' ? 'Invalid address payload.' : 'Invalid browser command.');
  return args as Command;
}
