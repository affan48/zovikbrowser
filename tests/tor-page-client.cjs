/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { createServer, connect } = require('node:net');
const { createSocket } = require('node:dgram');
const { setTimeout: delay } = require('node:timers/promises');
const { socksServer } = require('./tor-ale-controlled.cjs');
const { bindWorkerPage } = require('../dist-electron/main/tor-worker-client');

async function main() {
  const url = 'http://a4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dwc6ad.onion/';
  const hits = { socks: 0, tcp: 0, udp: 0 };
  const host = '127.0.0.1';
  const tcp = createServer(socket => { hits.tcp++; socket.end(); });
  const udp = createSocket('udp4');
  udp.on('message', () => hits.udp++);
  tcp.listen(0, host);
  udp.bind(0, host);
  await Promise.all([once(tcp, 'listening'), once(udp, 'listening')]);
  const control = connect(tcp.address().port, host);
  const sender = createSocket('udp4');
  sender.send(Buffer.from('control'), udp.address().port, host);
  await Promise.all([once(control, 'end'), once(udp, 'message')]);
  sender.close();
  assert.deepEqual(hits, { socks: 0, tcp: 1, udp: 1 });
  const endpoint = host + ':' + tcp.address().port;
  const server = socksServer(hits, true,
    '<link rel="preconnect" href="http://' + endpoint + '">' +
    '<img src="http://' + endpoint + '/pixel">' +
    '<script>document.title="SCRIPT RAN";navigator.sendBeacon("http://' + endpoint + '/report","x");' +
    'const pc=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:' + udp.address().port + '"}]});' +
    'pc.createDataChannel("test");pc.createOffer().then(o=>pc.setLocalDescription(o));</script>');
  server.listen(0, host);
  await once(server, 'listening');
  const profile = mkdtempSync(join(resolve('.runtime'), 'tor-page-'));
  const env = { ...process.env, LOCALAPPDATA: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const worker = spawn(require('electron'), [resolve('dist-electron/main/tor-isolated-worker.js'),
    '--user-data-dir=' + profile, '--zovik-diagnostic-socks=' + server.address().port],
  { env, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const cleanup = once(worker, 'close');
  const kill = () => worker.kill();
  let lost = false;
  try {
    const page = await bindWorkerPage({ worker, cleanup, kill }, new AbortController().signal,
      () => {}, () => { lost = true; });
    page.visible(true);
    await page.open(url);
    for (let i = 0; i < 80 && (page.state.loading || !page.state.title); i++) await delay(100);
    assert.equal(page.state.url, url);
    assert.equal(page.state.title, 'ZOVIK fixture');
    assert.equal(page.state.error, '');
    await delay(700);
    assert.deepEqual(hits, { socks: 1, tcp: 1, udp: 1 });
    worker.stdin.end();
    await cleanup;
    assert.equal(lost, true);
    await assert.rejects(page.open(url), /closed/);
    console.log('PASS worker client, native page, script denial, unchanged loopback controls and loss of pipe');
  } finally {
    kill();
    await cleanup;
    server.close();
    tcp.close();
    udp.close();
    rmSync(profile, { recursive: true, maxRetries: 4 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
