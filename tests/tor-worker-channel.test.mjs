import assert from 'node:assert/strict';
import test from 'node:test';
import { TorWorkerChannel } from '../dist-electron/main/tor-worker-channel.js';

const key = 'ab'.repeat(32);
const request = (id, operation, proof = key) => JSON.stringify([proof, id, operation]);

test('isolated worker binds its one-shot diagnostic to the authenticated pipe sequence', () => {
  const channel = new TorWorkerChannel();
  assert.throws(() => channel.parse(request(1, 'rendererProbe')), /Authentication is required/);
  assert.deepEqual(channel.parse(request(1, 'authenticate')), { id: 1, operation: 'authenticate' });
  assert.throws(() => channel.parse(request(1, 'authenticate')), /challenge/);
  assert.throws(() => channel.parse(request(2, 'rendererProbe', 'cd'.repeat(32))), /Authentication failed/);
  assert.throws(() => channel.parse(request(2, 'navigate')), /Unsupported/);
  assert.throws(() => channel.parse(JSON.stringify([key, 2, 'rendererProbe', 'https://example.com'])), /Invalid worker request/);
  assert.deepEqual(channel.parse(request(2, 'rendererProbe')), { id: 2, operation: 'rendererProbe' });
  assert.throws(() => channel.parse(request(3, 'rendererProbe')), /Unsupported/);
  assert.deepEqual(channel.parse(request(3, 'stop')), { id: 3, operation: 'stop' });
  channel.close();
  assert.throws(() => channel.parse(request(4, 'stop')), /Authentication is required/);
});

test('native rendering fixture accepts no caller-supplied URL', () => {
  const channel = new TorWorkerChannel();
  channel.parse(request(1, 'authenticate'));
  assert.throws(() => channel.parse(JSON.stringify([key, 2, 'renderFixture', 'https://example.org'])));
  assert.equal(channel.parse(request(2, 'renderFixture')).operation, 'renderFixture');
  assert.throws(() => channel.parse(request(3, 'renderFixture')));
  channel.close();
});

test('page commands require a dedicated authenticated session and exact arguments', () => {
  const channel = new TorWorkerChannel();
  assert.throws(() => channel.parse(request(1, 'page')));
  channel.parse(request(1, 'authenticate'));
  assert.throws(() => channel.parse(request(2, 'reload')));
  channel.parse(request(2, 'page'));
  assert.throws(() => channel.parse(request(3, 'navigate')));
  assert.throws(() => channel.parse(request(3, 'page')));
  assert.throws(() => channel.parse(request(3, 'show', '00'.repeat(32))));
  assert.throws(() => channel.parse(JSON.stringify([key, 3, 'reload', 'extra'])));
  const frame = JSON.stringify([key, 3, 'navigate', 'address']);
  assert.equal(channel.parse(frame).address, 'address');
  assert.throws(() => channel.parse(frame));
  ['back', 'forward', 'stopLoading', 'reload', 'hide', 'show', 'state', 'stop'].forEach((op, index) =>
    assert.equal(channel.parse(request(4 + index, op)).operation, op));
  channel.close();
});

test('no page launcher before the mandatory review', async () => {
  const { openWorkerPage } = await import('../dist-electron/main/tor-worker-client.js');
  await assert.rejects(openWorkerPage('a'.repeat(32), '.', {
    port: 49175, pid: process.pid, signal: new AbortController().signal,
  }, () => {}, () => {}), /review required/);
});
