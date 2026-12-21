import { ManagedSearch, localSearchOrigin } from '../dist-electron/main/search-service.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const directory = mkdtempSync(resolve('.runtime/package-check-'));
const service = new ManagedSearch(process.cwd(), resolve(process.argv[2] || 'release/win-unpacked/resources'), directory, true);
try {
  assert.ok(await service.waitUntilReady());
  const health = await (await fetch(localSearchOrigin + '/api/health')).json();
  assert.equal(health.documents, 1000);
  const response = await fetch(localSearchOrigin + '/api/search?q=Python');
  assert.ok(response.ok);
  assert.match(await response.text(), /docs\.python\.org/);
  console.log('PASS packaged starter, health and Python result');
} finally {
  await service.stop();
  rmSync(directory, { recursive: true, force: true });
}


