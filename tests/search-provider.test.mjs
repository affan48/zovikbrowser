
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveAddress, zovikEndpoint, navigationError } from '../dist-electron/main/omnibox.js';
import { createPreferences } from '../dist-electron/main/preferences.js';

test('old Google defaults migrate to ZOVIK and opt-in alternatives persist', () => {
  const runtime = join(process.cwd(), '.runtime');
  mkdirSync(runtime, { recursive: true });
  const temporary = mkdtempSync(join(runtime, 'search-provider-'));
  try {
    const path = join(temporary, 'preferences.json');
    assert.equal(createPreferences(path).get().engine, 'zovik');
    writeFileSync(path, JSON.stringify({ engine: 'google', theme: 'light' }));
    const old = createPreferences(path);
    assert.equal(old.get().engine, 'zovik');
    assert.equal(old.get().theme, 'light');
    old.update({ engine: 'google' });
    assert.equal(createPreferences(path).get().engine, 'google');
    writeFileSync(path, JSON.stringify({ engine: 'brave' }));
    assert.equal(createPreferences(path).get().engine, 'brave');
  } finally {
    rmSync(temporary, { recursive: true });
  }
});

test('ZOVIK keeps query text in the fragment and does not fall back on failure', () => {
  const query = 'robots exclusion + protocol';
  const url = resolveAddress(query, 'zovik');
  assert.equal(url.pathname, '/search');
  assert.equal(url.search, '');
  assert.equal(new URLSearchParams(url.hash.slice(1)).get('q'), query);
  assert.equal(navigationError('ERR_CONNECTION_REFUSED', 'http://127.0.0.1:8742/search').title, 'ZOVIK Search is offline');
  assert.throws(() => resolveAddress('a'.repeat(513), 'zovik'), /512/);
  assert.equal(zovikEndpoint('https://search.example.com/').href, 'https://search.example.com/search');
  for (const value of ['http://search.example.com', 'https://u:p@search.example.com', 'https://service.onion', 'https://example.com/path']) {
    assert.throws(() => zovikEndpoint(value), /HTTPS/);
  }
});
