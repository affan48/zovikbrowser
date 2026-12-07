
import { engines, sitePermissions } from '../shared/browser';
import type { Command } from '../shared/browser';

const simple = new Set([
  'reload', 'stop', 'back', 'forward', 'home', 'reopen', 'private', 'normal',
  'minimize', 'maximize', 'closeWindow', 'fullscreen', 'sidebar',
]);
const tabActions = new Set(['new', 'close', 'duplicate', 'activate', 'shortcutRemove']);
const panels = ['menu', 'settings', 'permissions', null];
const choices = ['default', 'allow', 'block'];
const index = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;

export function validateCommand(args: unknown[]): Command {
  const [command, a, b, c] = args;
  if (typeof command !== 'string') throw new Error('Invalid browser command.');
  const valid = (args.length === 1 && simple.has(command)) ||
    (args.length === 2 && (
      (tabActions.has(command) && index(a)) ||
      (command === 'navigate' && text(a, 4096)) ||
      (command === 'panel' && panels.includes(a as never)) ||
      (command === 'theme' && (a === 'light' || a === 'dark')) ||
      (command === 'engine' && typeof a === 'string' && Object.hasOwn(engines, a))
    )) ||
    (args.length === 4 && (
      (command === 'shortcutSave' && index(a) && text(b, 40) && text(c, 4096)) ||
      (command === 'permission' && text(a, 4096) && sitePermissions.includes(b as never) && choices.includes(c as never))
    ));
  if (!valid) throw new Error(command === 'navigate' ? 'Invalid address payload.' : 'Invalid browser command.');
  return args as Command;
}
