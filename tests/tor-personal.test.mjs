import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { TorWorkerChannel } from '../dist-electron/main/tor-worker-channel.js';
import { bindWorkerSession } from '../dist-electron/main/tor-worker-client.js';
import { requirePersonalContainment } from '../dist-electron/main/tor-deployment.js';

test('image-specific deny rules cannot satisfy inherited network containment', () => {
  assert.throws(() => requirePersonalContainment({ imageRuleCount: 6 }), /child executable/);
  assert.throws(() => requirePersonalContainment({}), /Missing/);
});

test('authenticated worker rejects invalid tab operations and stale slots', () => {
  const channel = new TorWorkerChannel();
  const send = (id, cmd) => channel.parse(JSON.stringify(['bb'.repeat(32), id, cmd]));
  send(1, 'authenticate');
  assert.throws(() => send(2, ['page', 4]));
  send(2, ['page', 0]);
  assert.throws(() => send(3, ['page', 0]));
  assert.throws(() => send(3, ['reload', 1]));
  assert.throws(() => send(3, ['navigate', 0]));
  send(3, ['page', 1]);
  send(4, ['closePage', 0]);
  assert.throws(() => send(5, ['state', 0]));
  assert.equal(send(5, ['state', 1]).slot, 1);
  channel.close();
});

test('four tab clients share one transport and only the last close stops it', async () => {
  const channel = new TorWorkerChannel();
  const stdout = new PassThrough();
  const actions = [];
  const stdin = new Writable({ write(frame, _, done) {
    const { id, slot, operation } = channel.parse(frame.toString());
    actions.push([operation, slot]);
    const result = operation === 'authenticate' ? { authenticated: true } :
      operation === 'closePage' ? { closed: true } :
        { state: { title: String(slot), url: '', error: '', loading: false, canBack: false, canForward: false } };
    stdout.write(JSON.stringify({ id, ...result }) + '\n');
    done();
  } });
  const { promise: cleanup, resolve } = Promise.withResolvers();
  let kills = 0;
  const session = await bindWorkerSession({ worker: { stdin, stdout }, cleanup,
    kill() { kills++; stdout.end(); resolve(); } }, new AbortController().signal, () => {}, assert.fail);
  const tabs = await Promise.all(Array.from({ length: 4 }, () => session.create()));
  assert.deepEqual(tabs.map(tab => tab.state.title), ['0','1','2','3']);
  await assert.rejects(session.create(), /unavailable/);
  await tabs[2].move('back');
  await tabs[3].move('forward');
  await tabs[1].move('reload');
  tabs[0].stop();
  await tabs[0].dispose();
  assert.equal(kills, 0);
  await assert.rejects(tabs[0].move('back'), /closed/);
  const replacement = await session.create();
  assert.equal(replacement.state.title, '0');
  assert.deepEqual(actions.slice(5, 9), [['back',2],['forward',3],['reload',1],['stopLoading',0]]);
  await Promise.all([...tabs.slice(1), replacement].map(tab => tab.dispose()));
  assert.equal(kills, 1);
  assert.equal(actions.filter(([op]) => op === 'authenticate').length, 1);
});
