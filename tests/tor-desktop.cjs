/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdirSync, mkdtempSync, existsSync, readdirSync } = require('node:fs');
const { createServer } = require('node:net');
const { resolve, join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app } = require('electron');
const { onionUrl } = require('../dist-electron/main/tor-address');
const { TorView } = require('../dist-electron/main/tor-view');
const { createBrowserWindow } = require('../dist-electron/main/window');

// Generated independently with OpenSSL SHA3-256 from 32 bytes of 0x07 and the v3 marker.
const onion = 'a4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dwc6ad.onion';

function mockSocksServer(probes, paths, canaries) {
  const clients = new Set();
  const server = createServer((socket) => {
    clients.add(socket);
    socket.once('close', () => clients.delete(socket));
    socket.on('error', () => socket.destroy());
    let received = Buffer.alloc(0);
    let stage = 0;
    socket.on('data', (bytes) => {
      received = Buffer.concat([received, bytes]);
      if (stage === 0 && received.length >= 3) {
        if (received[0] !== 5 || received[1] !== 1 || received[2] !== 0) return socket.destroy();
        socket.write(Buffer.from([5, 0]));
        received = received.subarray(3);
        stage++;
      }
      if (stage === 1 && received.length >= 5) {
        if (received[0] !== 5 || received[1] !== 1 || received[3] !== 3) return socket.destroy();
        const end = 5 + received[4];
        if (received.length < end + 2) return;
        probes.push({ hostname: received.subarray(5, end).toString('ascii'), port: received.readUInt16BE(end) });
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
        received = received.subarray(end + 2);
        stage++;
      }
      if (stage === 2 && received.includes('\r\n\r\n')) {
        const path = received.toString('ascii').split(' ')[1];
        paths.push(path);
        if (path === '/redirect') {
          return socket.end('HTTP/1.1 302 Found\r\nLocation: ' + canaries[0] + '\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
        }
        const html = '<!doctype html><title>Native Tor fixture</title><h1>Local SOCKS fixture</h1>' +
          canaries.map((address) => '<img src="' + address + '">').join('') +
          '<script>document.title = "Script ran";new RTCPeerConnection();</script>';
        socket.end('HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nSet-Cookie: tor=fixture; Path=/\r\n' +
          'Content-Length: ' + Buffer.byteLength(html) + '\r\nConnection: close\r\n\r\n' + html);
        stage++;
      }
      if (received.length > 8192) socket.destroy();
    });
  });
  return { server, clients };
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await delay(40);
  }
  assert.fail('Timed out waiting for Tor tab state.');
}

const project = resolve(__dirname, '..');
const runtime = join(project, '.runtime');
mkdirSync(runtime, { recursive: true });
const profile = mkdtempSync(join(runtime, 'tor-desktop-'));
app.setAppPath(project);
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.enableSandbox();
app.whenReady().then(async () => {
  assert.equal(onionUrl(onion).hostname, onion);
  for (const invalid of ['example.onion', 'b' + onion.slice(1), onion + ':8080', 'https://user@' + onion, 'https://' + onion + '.example.com']) {
    assert.throws(() => onionUrl(invalid));
  }

  const browser = await createBrowserWindow(false);
  const { window } = browser;
  const shell = window.webContents;
  const ipc = (command) => shell.executeJavaScript('window.zovik.command(...' + JSON.stringify(command) + ')');
  assert.equal(browser.state().tor, null);
  await ipc(['panel', 'tor']);
  assert.equal(browser.state().tor.phase, 'idle');
  const firstTab = browser.state().torActiveId;
  await ipc(['torNew']);
  const secondTab = browser.state().torActiveId;
  assert.notEqual(firstTab, secondTab);
  assert.equal(browser.state().torTabs.length, 2);
  await ipc(['torActivate', firstTab]);
  assert.equal(browser.state().torActiveId, firstTab);
  await ipc(['torClose', secondTab]);
  assert.equal(browser.state().torTabs.length, 1);
  assert.equal(browser.state().tor.navigationEnabled, false);
  await assert.rejects(ipc(['torNavigate', onion]), /verified network isolation/);
  await assert.rejects(ipc(['navigate', onion]), /dedicated onion address field/);
  await assert.rejects(shell.executeJavaScript('window.zovik.suggest(1, "hidden service")'), /unavailable in the Tor workspace/);
  if (process.env.ZOVIK_TEST_LIVE_TOR === '1') {
    const ephemeral = join(profile, 'tor-ephemeral');
    assert.equal(existsSync(ephemeral), false);
    await ipc(['torConnect']);
    for (let attempt = 0; attempt < 150 && browser.state().tor.phase === 'starting'; attempt++) await delay(100);
    assert.ok(['bootstrapping', 'connected'].includes(browser.state().tor.phase), JSON.stringify(browser.state().tor));
    assert.equal(readdirSync(ephemeral).length, 1);
    await ipc(['torEmergency']);
    assert.equal(browser.state().tor.phase, 'idle');
    assert.deepEqual(readdirSync(ephemeral), []);
    console.log('Verified signed daemon startup, authenticated control, emergency stop and temporary state removal.');
  }
  await ipc(['torEmergency']);
  await ipc(['panel', null]);
  assert.equal(browser.state().tor, null);
  await browser.active().navigate(onion, 'google');
  assert.match(browser.active().state.error.message, /Tor workspace/);

  let directConnections = 0;
  const listeners = await Promise.all(['127.0.0.1', '::1'].map(async (host) => {
    const listener = createServer((socket) => { directConnections++; socket.destroy(); });
    listener.listen(0, host);
    await once(listener, 'listening');
    return listener;
  }));
  const canaries = listeners.map((listener) => {
    const { address, port } = listener.address();
    return 'http://' + (address.includes(':') ? '[' + address + ']' : address) + ':' + port + '/';
  });
  const probes = [];
  const paths = [];
  const { server, clients } = mockSocksServer(probes, paths, canaries);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const normal = browser.active().view.webContents.session;
  let healthy = true;
  const view = new TorView(server.address().port, () => healthy);
  const secondView = new TorView(server.address().port, () => healthy);
  const contents = view.view.webContents;
  window.contentView.addChildView(view.view);
  view.view.setBounds({ x: 0, y: 96, width: 640, height: 360 });
  const fixture = 'http://' + onion;
  try {
    assert.notEqual(contents.session, normal);
    assert.equal(contents.session.storagePath, null);
    assert.equal(contents.getLastWebPreferences().sandbox, true);
    assert.equal(contents.getLastWebPreferences().contextIsolation, true);
    assert.equal(contents.getLastWebPreferences().nodeIntegration, false);
    assert.equal(contents.getLastWebPreferences().javascript, false);
    assert.equal(contents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp');
    await view.open(fixture);
    assert.equal(contents.getTitle(), 'Native Tor fixture');
    assert.ok(probes.length && probes.every((probe) => probe.hostname === onion && probe.port === 80));
    assert.equal((await normal.cookies.get({ url: fixture })).length, 0);
    assert.equal((await contents.session.cookies.get({ url: fixture }))[0]?.value, 'fixture');
    assert.equal((await secondView.view.webContents.session.cookies.get({ url: fixture })).length, 0);
    await view.open(fixture + '/page-two');
    await waitFor(() => view.state.canBack);
    await view.move('back');
    await waitFor(() => view.state.url === fixture + '/' && view.state.canForward);
    await view.move('forward');
    await waitFor(() => view.state.url === fixture + '/page-two' && !view.state.loading);
    const beforeReload = paths.length;
    await view.move('reload');
    await waitFor(() => paths.slice(beforeReload).includes('/page-two') && !view.state.loading);
    await assert.rejects(view.open(fixture + '/redirect'));
    for (const address of canaries) await assert.rejects(view.open(address));
    assert.equal(directConnections, 0);
    healthy = false;
    await assert.rejects(view.open(fixture), /required Tor route is unavailable/);
    healthy = true;
    for (const socket of clients) socket.destroy();
    server.close();
    await once(server, 'close');
    await assert.rejects(view.open(fixture), /PROXY_CONNECTION_FAILED|SOCKS_CONNECTION_FAILED/);
    const isolated = contents.session;
    await view.dispose();
    assert.equal((await isolated.cookies.get({ url: fixture })).length, 0);
  } finally {
    for (const listener of listeners) listener.close();
    for (const socket of clients) socket.destroy();
    if (server.listening) server.close();
    window.contentView.removeChildView(view.view);
    await view.dispose();
    await secondView.dispose();
    const closed = once(window, 'closed');
    window.close();
    await closed;
  }
  console.log('Tor desktop checks passed: tabs, history, reload, SOCKS, IPv4/IPv6 URL canaries, script denial, loss of route and storage isolation.');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
