import { test } from 'node:test';
import assert from 'node:assert/strict';
import { websiteUrl, permitsWebsiteUrl } from '../dist-electron/main/navigation.js';

test('normalizes website addresses with HTTPS as the default', () => {
  assert.equal(websiteUrl(' example.com/path ', true).href, 'https://example.com/path');
  assert.equal(websiteUrl('localhost:8080', true).href, 'https://localhost:8080/');
  assert.equal(websiteUrl('http://127.0.0.1:8080', true).port, '8080');
});

test('rejects non-web schemes, userinfo, malformed input, and onion hostnames', () => {
  for (const input of [
    undefined, 1, '', '//example.org', 'javascript:alert(1)', 'file:///C:/Windows',
    'data:text/html,example', 'https://user:pass@example.org', 'https://a.ONION.',
    'https://a%2eonion', 'onion', 'https://example.org\\elsewhere', 'a'.repeat(4097),
  ]) {
    assert.throws(() => websiteUrl(input, true), String(input));
  }
});

test('uses a stricter policy for Chromium navigation and requests', () => {
  assert.equal(permitsWebsiteUrl('example.com'), false);
  assert.equal(permitsWebsiteUrl('https://example.org/'), true);
  assert.equal(permitsWebsiteUrl('http://example.org/'), true);
  assert.equal(permitsWebsiteUrl('wss://example.org/'), false);
});

