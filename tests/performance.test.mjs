
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateCommand } from '../dist-electron/main/commands.js';
import { excluded, settings } from '../dist-electron/main/performance.js';

test('resource preferences enforce time and cache bounds and exact hostname boundaries', () => {
  const options = settings({ profile: 'memory', cacheMiB: -1, inactiveMinutes: 0, exclusions: ['bad/host', 'example.com', 'example.com'] });
  assert.equal(options.profile, 'memory');
  assert.equal(options.cacheMiB, 256);
  assert.equal(options.inactiveMinutes, 5);
  assert.deepEqual(options.exclusions, ['example.com']);
  assert.equal(excluded('https://sub.example.com/', options.exclusions), true);
  assert.equal(excluded('https://evil-example.com/', options.exclusions), false);
});

test('performance IPC rejects malformed resource commands', () => {
  assert.deepEqual(validateCommand(['performanceProfile', 'high']), ['performanceProfile', 'high']);
  for (const command of [['inactiveMinutes', 0], ['cacheMiB', 99999], ['excludeHost', 'https://example.com'],
    ['suspend', -1], ['pauseServices', 'false'], ['performanceSample', 'extra']]) {
    assert.throws(() => validateCommand(command));
  }
});
