
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { engines } from '../shared/browser';
import type { Preferences, Shortcut } from '../shared/browser';
import { websiteUrl } from './navigation';

const defaults: Preferences = {
  theme: 'dark', engine: 'zovik', sidebar: false,
  shortcuts: [
    { name: 'GitHub', url: 'https://github.com/' },
    { name: 'Wikipedia', url: 'https://www.wikipedia.org/' },
    { name: 'MDN', url: 'https://developer.mozilla.org/' },
  ],
};
export const maxShortcuts = 12;

export function shortcut(name: unknown, address: unknown): Shortcut {
  if (typeof name !== 'string' || !name.trim() || name.length > 40 || typeof address !== 'string') {
    throw new Error('Enter a shortcut name and a valid website address.');
  }
  return { name: name.trim(), url: websiteUrl(address, true).href };
}

export function createPreferences(path: string) {
  let value = structuredClone(defaults);
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8')) as Partial<Preferences> & { searchProviderVersion?: number };
    const shortcuts = Array.isArray(saved.shortcuts)
      ? saved.shortcuts.slice(0, maxShortcuts).flatMap((item) => {
        try { return [shortcut(item?.name, item?.url)]; } catch { return []; }
      }) : value.shortcuts;
    value = {
      theme: saved.theme === 'light' ? 'light' : 'dark',
      engine: saved.engine && Object.hasOwn(engines, saved.engine) &&
        (saved.engine !== 'google' || saved.searchProviderVersion === 2) ? saved.engine : 'zovik',
      sidebar: saved.sidebar === true,
      shortcuts,
    };
  } catch {
    // Defaults also cover a first launch or damaged preferences.
  }

  return {
    get: () => value,
    update(change: Partial<Preferences>) {
      const next = { ...value, ...change };
      const temporary = path + '.tmp';
      writeFileSync(temporary, JSON.stringify({ ...next, searchProviderVersion: 2 }, null, 2) + '\n');
      renameSync(temporary, path);
      value = next;
    },
  };
}
