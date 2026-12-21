import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provisionSearch } from '../dist-electron/main/search-service.js';

test('first run publishes once and preserves an existing index across upgrades', (t) => {
  const resources = mkdtempSync(join(tmpdir(), 'zovik-starter-'));
  t.after(() => rmSync(resources, { recursive: true, force: true }));
  const directory = join(resources, 'search');
  const target = join(directory, 'index.sqlite3');
  assert.throws(() => provisionSearch(resources, directory), { code: 'ENOENT' });
  assert.deepEqual(readdirSync(directory), []);
  writeFileSync(join(resources, 'starter.sqlite3'), 'initial');
  provisionSearch(resources, directory);
  assert.equal(readFileSync(target, 'utf8'), 'initial');
  writeFileSync(target, 'operator changes');
  provisionSearch(resources, directory);
  assert.equal(readFileSync(target, 'utf8'), 'operator changes');
  assert.deepEqual(readdirSync(directory), ['index.sqlite3']);
});
