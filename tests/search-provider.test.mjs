
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveAddress, zovikEndpoint, navigationError } from '../dist-electron/main/omnibox.js';
import { createPreferences } from '../dist-electron/main/preferences.js';

test('legacy defaults migrate to independent Search and explicit choices persist', () => {
  const runtime = join(process.cwd(), '.runtime');
  mkdirSync(runtime, { recursive: true });
  const temporary = mkdtempSync(join(runtime, 'search-provider-'));
  try {
    const path = join(temporary, 'preferences.json');
    assert.equal(createPreferences(path).get().engine, 'zovik');
    writeFileSync(path, JSON.stringify({ engine: 'google', theme: 'light', searchProviderVersion: 3 }));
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

test('Google encodes submitted queries, recognizes domains, and rejects onion text', () => {
  const query = 'software engineering + online shopping';
  const url = resolveAddress(query, 'google');
  assert.equal(url.href, 'https://www.google.com/search?q=software+engineering+%2B+online+shopping');
  assert.equal(resolveAddress('dropteez.store', 'google').href, 'https://dropteez.store/');
  assert.throws(() => resolveAddress('search example.onion please', 'google'), /Tor/);
  assert.throws(() => resolveAddress('search example\u3002onion please', 'google'), /Tor/);
});

test('branded provider requires explicit configuration and a token', async () => {
  const { createSearchProvider, validateSearchQuery } = await import('../dist-electron/main/branded-search.js');
  assert.equal(createSearchProvider({ ZOVIK_SEARCH_PROVIDER: 'brave' }), undefined);
  assert.equal(createSearchProvider({ ZOVIK_SEARCH_PROVIDER: 'unknown', ZOVIK_BRAVE_SEARCH_TOKEN: 'fixture-key' }), undefined);
  assert.throws(() => validateSearchQuery('find example.onion'), /Tor/);
  assert.throws(() => validateSearchQuery('a '.repeat(76)), /75/);
});

test('Brave adapter uses official endpoints, bounds icons, and validates results', async () => {
  const { createSearchProvider } = await import('../dist-electron/main/branded-search.js');
  const env = { ZOVIK_SEARCH_PROVIDER: 'brave', ZOVIK_BRAVE_SEARCH_TOKEN: 'fixture-key', ZOVIK_SEARCH_SUGGEST: '1' };
  const calls = [];
  const adapter = createSearchProvider(env, async (address, options) => {
    const url = new URL(address);
    calls.push([url, options]);
    if (url.hostname === 'imgs.search.brave.com') return new Response('fixture image', { headers: { 'Content-Type': 'image/png' } });
    if (url.pathname.includes('/suggest/')) return Response.json({ results: [{ query: 'example phrase' }] });
    return Response.json({ type: 'search', query: { altered: 'example', more_results_available: true }, web: { results: [
      { title: '<script>Test title</script>', url: 'https://example.com/', description: 'Result snippet',
        profile: { img: 'https://imgs.search.brave.com/fixture' } },
      { title: 'Duplicate', url: 'https://example.com/' },
      { title: 'Malformed', url: 'file:///C:/Windows/test' },
    ] } });
  });
  const signal = new AbortController().signal;
  const page = await adapter.search('exampel', 2, signal);
  assert.equal(calls[0][0].href, 'https://api.search.brave.com/res/v1/web/search');
  assert.equal(calls[0][1].headers['X-Subscription-Token'], 'fixture-key');
  assert.equal(calls[0][1].redirect, 'error');
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    q: 'exampel', count: 10, offset: 2, text_decorations: false, spellcheck: true, result_filter: ['web'],
  });
  assert.equal(calls[1][1].headers, undefined);
  assert.equal(page.corrected, 'example');
  assert.equal(page.more, true);
  assert.equal(page.results.length, 1);
  assert.equal(page.results[0].title, '<script>Test title</script>');
  assert.match(page.results[0].icon, /^data:image\/png;base64,/);
  assert.deepEqual(await adapter.suggest('exam', signal), ['example phrase']);
  const limited = createSearchProvider(env, async () => new Response(null, { status: 429 }));
  await assert.rejects(limited.search('example', 0, signal), /rate limit/);
});
