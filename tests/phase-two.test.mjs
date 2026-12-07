
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveAddress, navigationError } from '../dist-electron/main/omnibox.js';
import { validateCommand } from '../dist-electron/main/commands.js';
import { siteBounds } from '../dist-electron/main/layout.js';
import { permissionOrigin } from '../dist-electron/main/permissions.js';

test('omnibox recognizes web addresses without sending them to search', () => {
  for (const [input, expected] of [
    ['example.com/a?q=1', 'https://example.com/a?q=1'],
    ['https://example.com', 'https://example.com/'],
    ['localhost:8000', 'https://localhost:8000/'],
    ['[::1]:8000/a', 'https://[::1]:8000/a'],
    ['http://127.0.0.1:8000', 'http://127.0.0.1:8000/'],
    ['例え.jp', 'https://xn--r8jz45g.jp/'],
  ]) assert.equal(resolveAddress(input, 'google').href, expected);
});

test('omnibox encodes queries, including punctuation and search operators, for the chosen provider', () => {
  const query = 'site:example.com café + tea & cakes?';
  for (const [engine, host] of [['google', 'www.google.com'], ['bing', 'www.bing.com'], ['duckduckgo', 'duckduckgo.com'], ['brave', 'search.brave.com']]) {
    const url = resolveAddress(' ' + query + ' ', engine);
    assert.equal(url.hostname, host);
    assert.equal(url.searchParams.get('q'), query);
  }
});

test('blocked and malformed destinations never become search queries', () => {
  for (const url of ['example.onion', 'example.onion:443', 'https://a.onion./', 'file:///C:/Windows',
    'javascript:void(0)', 'data:text/plain,data', '//example.com', 'https:example.com',
    'https://name:secret@example.com', 'javascript: alert(1)']) {
    assert.throws(() => resolveAddress(url, 'google'), url);
  }
});

test('IPC command validation rejects incorrect arities, privilege names and value types', () => {
  for (const command of [['new', -1], ['close', 1.5], ['reload', true], ['engine', '__proto__'], ['panel', 'hidden'],
    ['permission', 'https://example.com', 'media', 'allow'], ['permission', 'https://example.com', 'notifications', true],
    ['navigate', 42], ['shortcutSave', 0, 'x'.repeat(41), 'example.com']]) {
    assert.throws(() => validateCommand(command), command.join(','));
  }
  assert.deepEqual(validateCommand(['permission', 'https://example.com', 'notifications', 'allow']),
    ['permission', 'https://example.com', 'notifications', 'allow']);
});

test('view bounds honor the chrome, sidebars, minimum sizes and fullscreen', () => {
  assert.deepEqual(siteBounds(1100, 720, false, true, 'menu'), { x: 212, y: 94, width: 606, height: 626 });
  assert.deepEqual(siteBounds(100, 60, false, true, 'permissions'), { x: 212, y: 94, width: 0, height: 0 });
  assert.deepEqual(siteBounds(1024, 768, true, true, 'permissions'), { x: 0, y: 0, width: 1024, height: 768 });
});

test('permission origins require secure transport or loopback and TLS failures have no bypass', () => {
  assert.equal(permissionOrigin('http://example.com/foo'), '');
  assert.equal(permissionOrigin('http://localhost:3000/foo'), 'http://localhost:3000');
  assert.equal(permissionOrigin('https://a.onion/foo'), '');
  assert.equal(permissionOrigin('https://example.com/foo'), 'https://example.com');
  assert.deepEqual(navigationError('ERR_CERT_DATE_INVALID'), {
    title: 'A secure connection could not be made',
    message: 'Chromium rejected the certificate or TLS connection. Check the address, your system clock, and the network.',
    code: 'ERR_CERT_DATE_INVALID', retry: true,
  });
});
