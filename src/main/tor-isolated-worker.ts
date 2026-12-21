import { app, BaseWindow, session, WebContentsView } from 'electron';
import { createSocket } from 'node:dgram';
import { mkdirSync } from 'node:fs';
import { connect, Socket } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { TorWorkerChannel } from './tor-worker-channel';

import type { TorView } from './tor-view';
const profile = process.env.LOCALAPPDATA;
if (!profile || !isAbsolute(profile)) throw new Error('Isolated profile unavailable.');
const data = join(profile, 'ZovikTorWorker');
mkdirSync(data, { recursive: true });
app.setPath('userData', data);
app.setPath('sessionData', data);
app.enableSandbox();
app.commandLine.appendSwitch('disable-quic');
app.commandLine.appendSwitch('dns-prefetch-disable');
app.commandLine.appendSwitch('disable-breakpad');
// The worker never uses Chromium's default session for page navigation.
app.once('ready', () => {
  session.defaultSession.webRequest.onBeforeRequest((_details, reply) => reply({ cancel: true }));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
});
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.on('window-all-closed', () => {});
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');

const channel = new TorWorkerChannel();
// Electron's Windows browser process can expose an empty process.stdin stream
// even when it inherited a live pipe. Wrap the designated OS channel directly.
const privateInput = new Socket({ fd: 0, readable: true, writable: false });
const pages = new Map<number, { host: BaseWindow; tab: TorView; fixture: boolean }>();
let pending = false;
let input = '';
let timeout = setTimeout(() => finish(1), 15_000);

function finish(code: number) {
  clearTimeout(timeout);
  channel.close();
  privateInput.destroy();
  app.exit(code);
}

privateInput.setEncoding('utf8');
privateInput.on('end', () => finish(0));
privateInput.on('error', () => finish(1));
privateInput.on('data', (chunk: string) => {
  input += chunk;
  if (input.length > 4096 || pending) { finish(1); return; }
  const ending = input.indexOf('\n');
  if (ending < 0) return;
  const line = input.slice(0, ending);
  input = input.slice(ending + 1);
  if (input.length) { finish(1); return; }
  pending = true;
  void command(line).catch(() => {
    process.stderr.write('The isolated worker rejected the private request or could not complete it.\n');
    finish(1);
  }).finally(() => { pending = false; });
});

async function command(line: string) {
  const { id, operation, address, slot = 0 } = channel.parse(line);
  if (operation === 'authenticate') {
    process.stdout.write(JSON.stringify({ id, authenticated: true }) + '\n');
    return;
  }
  if (operation === 'stop') {
    await Promise.all([...pages.values()].map(page => page.tab.dispose()));
    finish(0);
    return;
  }
  await app.whenReady();
  let active = pages.get(slot);
  if (process.argv.some(value => value.startsWith('--zovik-page-socks=')) && !active && operation !== 'page') {
    throw Error('Managed page workers reject diagnostic operations.');
  }
  if (operation === 'page' || active) {
    if (operation === 'page') {
      const fixture = !process.argv.some(value => value.startsWith('--zovik-page-socks='));
      if (active) throw Error('Duplicate worker tab.');
      active = await createPage(fixture);
      pages.set(slot, active);
    }
    if (!active) throw Error('Missing isolated page.');
    const { tab, host, fixture } = active;
    clearTimeout(timeout);
    timeout = setTimeout(() => finish(1), 30_000);
    if (operation === 'closePage') {
      pages.delete(slot);
      await tab.dispose();
      host.destroy();
      process.stdout.write(JSON.stringify({ id, closed: true }) + '\n');
      return;
    }
    if (operation === 'navigate') {
      if (!address || (fixture && address !== fixtureOnion)) throw Error('Invalid destination.');
      const { onionUrl } = await import('./tor-address.js');
      const target = onionUrl(address);
      void tab.open(target.href).catch(() => { if (!tab.state.error) finish(1); });
    } else if (operation === 'stopLoading') tab.stop();
    else if (operation === 'back' || operation === 'forward' || operation === 'reload') {
      void tab.move(operation).catch(() => finish(1));
    } else if (operation === 'hide') host.hide();
    else if (operation === 'show') host.showInactive();
    else if (operation !== 'page' && operation !== 'state') throw Error('Invalid page command.');
    process.stdout.write(JSON.stringify({ id, state: tab.state }) + '\n');
    return;
  }
  if (operation === 'protectedRender') {
    const results = await renderFixture(true);
    process.stdout.write(JSON.stringify({ id, rendered: true, ...results }) + '\n');
    return;
  }
  if (operation === 'renderFixture') {
    await renderFixture().catch((error: unknown) => {
      process.stderr.write('Fixture stage failed: ' + (error instanceof Error ? error.message : 'unknown') + '\n');
      throw error;
    });
    process.stdout.write(JSON.stringify({ id, rendered: true }) + '\n');
    return;
  }
  if (operation === 'aleFixture') {
    const report = await runAleFixture();
    process.stdout.write(JSON.stringify({ id, ...report }) + '\n');
    return;
  }
  if (operation === 'torSocksProbe') {
    const value = process.argv.find((arg) => /^--zovik-managed-socks=[0-9]{4,5}$/.test(arg));
    const port = Number(value?.split('=')[1]);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Managed SOCKS endpoint unavailable.');
    await negotiateSocks(port);
    process.stdout.write(JSON.stringify({ id, socks: true }) + '\n');
    return;
  }
  const host = new BaseWindow({ show: false, width: 320, height: 200 });
  const view = new WebContentsView({ webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
    devTools: false, javascript: false, partition: 'zovik-tor-probe',
  } });
  const contents = view.webContents;
  const ses = contents.session;
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: url !== probeUrl }));
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  host.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 320, height: 200 });
  try {
    await contents.loadURL(probeUrl);
    process.stdout.write(JSON.stringify({ id, title: contents.getTitle(), renderer: contents.getOSProcessId(),
      storage: ses.storagePath }) + '\n');
  } finally {
    contents.close();
    host.destroy();
  }
}

const probeUrl = 'data:text/html,%3Ctitle%3EIsolated%20ZOVIK%20WebContentsView%3C/title%3E';
const fixtureOnion = 'http://a4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dwc6ad.onion/';

function negotiateSocks(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port });
    let reply = Buffer.alloc(0);
    const finish = (error?: Error) => {
      socket.destroy();
      if (error) reject(error); else resolve();
    };
    socket.setTimeout(2000, () => finish(new Error('Managed SOCKS handshake timed out.')));
    socket.once('error', () => finish(new Error('Managed SOCKS connection failed.')));
    socket.once('end', () => finish(new Error('Managed SOCKS listener closed.')));
    socket.once('connect', () => socket.write(Buffer.from([5, 1, 0])));
    socket.on('data', (data: Buffer) => {
      reply = Buffer.concat([reply, data]);
      if (reply.length < 2) return;
      finish(reply.equals(Buffer.from([5, 0])) ? undefined : new Error('Unexpected managed SOCKS handshake.'));
    });
  });
}

async function createPage(fixture: boolean) {
  const args = process.argv.filter(value => /^--zovik-(diagnostic|managed|page)-socks=/.test(value));
  const prefix = fixture ? '--zovik-diagnostic-socks=' : '--zovik-page-socks=';
  if (args.length !== 1 || !args[0].startsWith(prefix)) throw Error('Missing isolated route.');
  const port = Number(args[0].slice(prefix.length));
  if (!Number.isInteger(port) || port < 1024 || port >= 65535) throw Error('Invalid proxy.');
  if (!fixture && !(await import('./tor-release.js')).torNavigationReviewed) throw Error('Review required.');
  const { TorView } = await import('./tor-view.js');
  const host = new BaseWindow({ show: false, width: fixture ? 480 : 980, height: fixture ? 300 : 720,
    title: 'ZOVIK - Experimental Tor', autoHideMenuBar: true });
  const tab = new TorView(port, () => !privateInput.destroyed && !host.isDestroyed(), undefined,
    fixture ? fixtureOnion : undefined);
  const page = tab.view.webContents;
  if (page.session.isPersistent() || page.getWebRTCIPHandlingPolicy() !== 'disable_non_proxied_udp') {
    throw Error('Worker session restrictions unavailable.');
  }
  if (fixture) {
    page.on('will-redirect', event => event.preventDefault());
    page.on('will-navigate', event => event.preventDefault());
  }
  page.on('render-process-gone', () => finish(1));
  host.contentView.addChildView(tab.view);
  const resize = () => {
    const [width, height] = host.getContentSize();
    tab.view.setBounds({ x: 0, y: 0, width, height });
  };
  host.on('resize', resize);
  host.on('close', () => finish(0));
  resize();
  return { tab, host, fixture };
}

async function renderFixture(canaries = false) {
  const { tab, host } = await createPage(true);
  const port = Number(process.argv.find(value => value.startsWith('--zovik-diagnostic-socks='))?.split('=')[1]);
  const page = tab.view.webContents;
  const ses = page.session;
  try {
    host.showInactive();
    await tab.open(fixtureOnion);
    if (page.getURL() !== fixtureOnion || page.getTitle() !== 'ZOVIK fixture' || ses.isPersistent()) throw Error('Unexpected fixture.');
    await new Promise(resolve => setTimeout(resolve, 400));
    if ((await page.capturePage()).isEmpty()) throw Error('No native frame.');
    if (canaries) {
      const [tcp4, tcp6, udp4, udp6, dns] = await Promise.all([
        directTcp('127.0.0.1', port + 1), directTcp('::1', port + 1),
        directUdp('127.0.0.1', port + 1), directUdp('::1', port + 1),
        ses.resolveHost('zovik-ale-controlled.invalid', { cacheUsage: 'disallowed' }).then(() => 'resolved', () => 'rejected'),
      ]);
      return { tcp4, tcp6, udp4, udp6, dns };
    }
  } finally {
    await tab.dispose();
    host.destroy();
  }
}

async function runAleFixture() {
  const portSwitch = process.argv.find((arg) => /^--zovik-diagnostic-socks=[0-9]{4,5}$/.test(arg));
  const port = Number(portSwitch?.split('=')[1]);
  if (!(port >= 1024 && port < 65535)) throw new Error('The diagnostic SOCKS fixture is unavailable.');
  const canaryPort = port + 1;
  const ses = session.fromPartition('zovik-tor-ale-fixture', { cache: false });
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:' + port, proxyBypassRules: '<-loopback>' });
  if (await ses.resolveProxy(fixtureOnion) !== 'SOCKS5 127.0.0.1:' + port) throw new Error('Fixture SOCKS resolution failed.');
  const socks = await ses.fetch(fixtureOnion, { redirect: 'error', signal: AbortSignal.timeout(3000) })
    .then(async (response) => response.ok && await response.text() === 'zovik-controlled-socks-fixture', () => false);
  const dns = await ses.resolveHost('zovik-ale-controlled.invalid', { cacheUsage: 'disallowed' }).then(
    () => 'resolved', () => 'rejected');
  const [tcp4, tcp6, udp4, udp6] = await Promise.all([
    directTcp('127.0.0.1', canaryPort), directTcp('::1', canaryPort),
    directUdp('127.0.0.1', canaryPort), directUdp('::1', canaryPort),
  ]);
  const host = new BaseWindow({ show: false, width: 240, height: 160 });
  const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true,
    nodeIntegration: false, webSecurity: true, devTools: false } });
  const contents = view.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  host.contentView.addChildView(view);
  try {
    await contents.loadURL(probeUrl);
    const stun = JSON.stringify('stun:127.0.0.1:' + canaryPort);
    const rtc: unknown = await contents.executeJavaScript(
      '(()=>{const peer=new RTCPeerConnection({iceServers:[{urls:' + stun + '}]});' +
      'let n=0;peer.onicecandidate=(e)=>{if(e.candidate)n++;};peer.createDataChannel("fixture");' +
      'return new Promise(resolve=>peer.createOffer().then(o=>peer.setLocalDescription(o)).then(' +
      '()=>setTimeout(()=>{peer.close();resolve(n);},600),()=>{peer.close();resolve("failed");}));})()',
    );
    return { socks, dns, tcp4, tcp6, udp4, udp6, rtc };
  } finally {
    contents.close();
    host.destroy();
  }
}

function directTcp(host: string, port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (value: string) => { socket.destroy(); resolve(value); };
    socket.once('error', (error: NodeJS.ErrnoException) => done(error.code ?? 'error'));
    socket.once('connect', () => done('connected'));
    socket.setTimeout(1200, () => done('timeout'));
  });
}

function directUdp(host: string, port: number): Promise<string> {
  return new Promise((resolve) => {
    const socket = createSocket(host.includes(':') ? 'udp6' : 'udp4');
    const dnsQuery = Buffer.concat([
      Buffer.from([0x5a, 0x56, 0x01, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]),
      Buffer.from([20]), Buffer.from('zovik-ale-controlled'), Buffer.from([7]), Buffer.from('invalid'),
      Buffer.from([0, 0, 1, 0, 1]),
    ]);
    socket.send(dnsQuery, port, host, (error) => {
      socket.close();
      resolve(error ? (error as NodeJS.ErrnoException).code ?? 'error' : 'submitted');
    });
  });
}
