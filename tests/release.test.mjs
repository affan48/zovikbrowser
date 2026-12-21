import test from 'node:test';
import assert from 'node:assert/strict';
import { newerStable } from '../dist-electron/main/updates.js';
import { crossHost, trackerHost } from '../dist-electron/main/request-policy.js';
import { validateCommand } from '../dist-electron/main/commands.js';

test('stable versions reject downgrade, malformed and prerelease', () => {
  for (const candidate of ['0.1.9','0.2.0','0.3.0-beta','02.0.0','1.2.3.4','999999999.0.0']) {
    assert.equal(newerStable(candidate,'0.2.0'),false);
  }
  assert.equal(newerStable('0.10.0','0.2.0'),true);
});
test('tracker host boundaries and missing cookie context', () => {
  assert.ok(trackerHost('https://a.doubleclick.net/x'));
  assert.ok(!trackerHost('https://notdoubleclick.net/'));
  assert.ok(!trackerHost('https://doubleclick.net.example.org/'));
  const url='https://example.org/data';
  assert.ok(crossHost({url}));
  assert.ok(!crossHost({url,webContents:{getURL:()=>url}}));
  assert.ok(crossHost({url,webContents:{getURL:()=> 'https://shop.example.org/'}}));
});
test('window, update and Tor controls reject unexpected payloads', () => {
  for(const name of ['newWindow','torStop','checkUpdates','downloadUpdate','installUpdate']){
    assert.deepEqual(validateCommand([name]),[name]);
    assert.throws(()=>validateCommand([name,'unexpected']));
  }
});
