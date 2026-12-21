/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { createSocket } = require('node:dgram');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const net = require('node:net');
const { join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');

const root = resolve(__dirname, '..');
const onion = 'a4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dwc6ad.onion';
const body = 'zovik-controlled-socks-fixture';
const configurations = [['127.0.0.1', 'udp4', '4'], ['::1', 'udp6', '6']];
const exists = (path) => fs.access(path).then(() => true, () => false);

async function waitForPhase(dir, file, elevated) {
  const controller = new AbortController();
  async function wait() {
    for (let i = 0; i < 160; i++) {
      controller.signal.throwIfAborted();
      if (await exists(join(dir, file))) return;
      if (await exists(join(dir, 'elevated-result.json'))) throw new Error('The elevated trial ended before ' + file + '.');
      await delay(500, undefined, { signal: controller.signal });
    }
    throw new Error('Timed out waiting for ' + file + '.');
  }
  try {
    await Promise.race([wait(), elevated.closed.then(([code]) => {
      throw new Error('Elevated coordinator exited with code ' + code + '.');
    })]);
  } finally { controller.abort(); }
}

function socksServer(hits, html = false, markup = '') {
  return net.createServer((socket) => {
    socket.setTimeout(2500, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    let bytes = Buffer.alloc(0);
    let state = 0;
    socket.on('data', (chunk) => {
      bytes = Buffer.concat([bytes, chunk]);
      if (state === 0 && bytes.length >= 3) {
        if (!bytes.subarray(0, 3).equals(Buffer.from([5, 1, 0]))) return socket.destroy();
        bytes = bytes.subarray(3);
        state++;
        socket.write(Buffer.from([5, 0]));
      }
      if (state === 1 && bytes.length >= 5) {
        const end = 5 + bytes[4];
        if (bytes.length < end + 2) return;
        if (bytes[0] !== 5 || bytes[1] !== 1 || bytes[3] !== 3 || bytes.readUInt16BE(end) !== 80 ||
            bytes.subarray(5, end).toString('ascii') !== onion) return socket.destroy();
        hits.socks++;
        bytes = bytes.subarray(end + 2);
        state++;
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
      }
      if (state === 2 && bytes.includes('\r\n\r\n')) {
        state++;
        const payload = html ? '<title>ZOVIK fixture</title><h1>Local rendering test</h1>' + markup : body;
        socket.end('HTTP/1.1 200 OK\r\nConnection: close\r\n' + (html ? 'Content-Type: text/html\r\n' : '') + 'Content-Length: ' + payload.length + '\r\n\r\n' + payload);
      }
      if (bytes.length > 4096) socket.destroy();
    });
  });
}

async function bind(port, hits, servers, html = false) {
  const socks = socksServer(hits, html);
  servers.push(socks);
  socks.listen(port, '127.0.0.1');
  await once(socks, 'listening');
  for (const [host, family, label] of configurations) {
    const tcp = net.createServer((socket) => { hits['tcp' + label]++; socket.end(); });
    servers.push(tcp);
    tcp.listen(port + 1, host);
    await once(tcp, 'listening');
    const udp = createSocket(family);
    udp.on('message', () => hits['udp' + label]++);
    servers.push(udp);
    udp.bind(port + 1, host);
    await once(udp, 'listening');
  }
}

async function normalControl(port) {
  for (const [host, family] of configurations) {
    await once(net.connect(port + 1, host), 'end');
    const udp = createSocket(family);
    try {
      await new Promise((resolve, reject) => {
        udp.send(Buffer.from('ordinary control'), port + 1, host, (error) => error ? reject(error) : resolve());
      });
    } finally { udp.close(); }
  }
  await delay(400);
}

async function worker(stage, deployment, profile, port, render = false) {
  await fs.mkdir(profile);
  const policy = join(stage, 'AleApplicationPolicy.exe');
  const monitor = spawn(policy, ['monitor', deployment, String(port)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const monitorClosed = once(monitor, 'close');
  monitor.stderr.pipe(process.stderr);
  try {
    const frames = createInterface({ input: monitor.stdout })[Symbol.asyncIterator]();
    assert.equal((await frames.next()).value, 'WFP application monitor ready.');
  } finally {
    monitor.kill();
    await monitorClosed;
  }
  // The filter reader died. Read-back and the protected launch must still find all six rules.
  execFileSync(policy, ['verify', deployment, String(port)], { windowsHide: true, stdio: 'inherit' });
  const launcher = spawn(join(stage, 'AleWorkerHost.exe'), ['diagnostic', String(process.pid), deployment, String(port), profile],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = once(launcher, 'close');
  const lines = createInterface({ input: launcher.stdout })[Symbol.asyncIterator]();
  launcher.stderr.pipe(process.stderr);
  const key = randomBytes(32).toString('hex');
  const send = (id, operation) => launcher.stdin.write(JSON.stringify([key, id, operation]) + '\n');
  async function frame() {
    for (let i = 0; i < 8; i++) {
      const line = await lines.next();
      assert.equal(line.done, false, 'Protected worker did not reply.');
      if (line.value.trim()) return JSON.parse(line.value);
    }
    throw new Error('No worker response.');
  }
  try {
    send(1, 'authenticate');
    assert.deepEqual(await frame(), { id: 1, authenticated: true });
    send(2, render ? 'protectedRender' : 'aleFixture');
    const report = await frame();
    send(3, 'stop');
    assert.equal((await closed)[0], 0);
    return report;
  } finally {
    launcher.stdin.end();
    await closed;
  }
}

async function startElevated(dir, deployment, port, { managedDaemon = false, loopbackCapture = false } = {}) {
  const files = ['WfpTorPolicy.cs', 'AleApplicationPolicy.cs', 'AppContainerHost.cs', 'AleWorkerHost.cs'];
  const hashes = await Promise.all(files.map(async (name) => createHash('sha256')
    .update(await fs.readFile(join(root, 'native', 'tor-isolation', name))).digest('hex').toUpperCase()));
  const digest = createHash('sha256').update(hashes.join(':')).digest('hex');
  const principal = execFileSync(join(process.env.SystemRoot, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'],
    { encoding: 'utf8', windowsHide: true }).match(/S-1-5-21-(?:[0-9]+-){3}[0-9]+/i)?.[0];
  assert.ok(principal, 'One Windows user SID is required for read-only policy access.');
  const entry = join(root, 'scripts', 'Test-ZovikTorAleElevated.ps1').replaceAll("'", "''");
  const errorFile = join(dir, 'elevation-error.txt').replaceAll("'", "''");
  const loopbackDigest = loopbackCapture ? createHash('sha256')
    .update(await fs.readFile(join(__dirname, 'fixtures', 'NpcapLoopbackProbe.cs'))).digest('hex') : '';
  const script = "try { & '" + entry + "' -Deployment '" + deployment + "' -SocksPort " + port +
    " -NativeSourceSha256 '" + digest + "' -ReaderSid '" + principal + "'" + (managedDaemon ? ' -ManagedDaemon' : '') +
    (loopbackCapture ? " -LoopbackSourceSha256 '" + loopbackDigest + "'" : '') +
    " } catch { [IO.File]::WriteAllText('" + errorFile + "', $_.ToString()); exit 1 }";
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const bootstrap = "try { $p=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe') " +
    "-ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','" + encoded +
    "') -Verb RunAs -WindowStyle Hidden -PassThru -ErrorAction Stop; $p.WaitForExit(); exit $p.ExitCode " +
    "} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1223 }";
  const child = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(bootstrap, 'utf16le').toString('base64')],
    { windowsHide: true, stdio: 'inherit' });
  return { closed: once(child, 'close') };
}

async function verifyLoopbackCapture(dir, port) {
  const control = await fs.readFile(join(dir, 'control-capture.txt'), 'utf8');
  const worker = await fs.readFile(join(dir, 'worker-capture.txt'), 'utf8');
  const observed = (output, label, destination) => output.split(/\r?\n/).some((line) =>
    line.startsWith(`${label} ${destination} `) && Number(line.split(' ').at(-1)) > 0);
  for (const type of ['IPv4 TCP', 'IPv6 TCP', 'IPv4 UDP', 'IPv6 UDP']) {
    assert.ok(observed(control, type, port + 1), `Packet capture missed the positive ${type} control.`);
    assert.equal(observed(worker, type, port + 1), false, `Worker emitted a direct ${type} packet.`);
  }
  assert.ok(observed(worker, 'IPv4 TCP', port), 'Packet capture missed the worker SOCKS control.');
  console.log('Loopback packet capture observed every ordinary canary and the worker SOCKS connection, with no direct worker canary packets.');
}

async function main() {
  const deployment = process.argv[2];
  const port = Number(process.argv[3]);
  const loopbackCapture = process.argv.includes('--npcap');
  assert.match(deployment, /^[0-9a-f]{32}$/);
  assert.ok(Number.isInteger(port) && port >= 1024 && port < 65535);
  const dir = join(root, '.runtime', 'tor-ale-tests', deployment);
  const stage = join(process.env.ProgramData, 'ZovikTorWorkers', deployment);
  await fs.mkdir(dir, { recursive: true });
  assert.equal(await exists(join(dir, 'elevated-result.json')), false);
  const hits = { socks: 0, tcp4: 0, tcp6: 0, udp4: 0, udp6: 0 };
  const servers = [];
  const traffic = { socks: 0, tcp4: 1, tcp6: 1, udp4: 1, udp6: 1 };
  let elevated;
  let report;
  let failure;
  try {
    await bind(port, hits, servers);
    elevated = await startElevated(dir, deployment, port, { loopbackCapture });
    await waitForPhase(dir, 'control-ready', elevated);
    await normalControl(port);
    assert.deepEqual(hits, traffic);
    await fs.writeFile(join(dir, 'control-done'), '');
    await waitForPhase(dir, 'worker-ready', elevated);
    report = await worker(stage, deployment, join(dir, 'profile'), port);
    await delay(250);
    assert.deepEqual(hits, { ...traffic, socks: 1 });
    assert.equal(report.socks, true);
    assert.equal(report.dns, 'rejected');
    assert.notEqual(report.tcp4, 'connected');
    assert.notEqual(report.tcp6, 'connected');
    assert.equal(report.rtc, 0);
    await fs.writeFile(join(dir, 'worker-done'), '');
  } catch (error) {
    failure = error;
    await fs.writeFile(join(dir, 'abort'), '');
  } finally {
    const [code] = elevated ? await elevated.closed : [null];
    for (const server of servers) { try { server.close(); } catch { /* A listener failed before binding. */ } }
    const result = await fs.readFile(join(dir, 'elevated-result.json'), 'utf8').then(JSON.parse, () => null);
    await fs.rm(join(dir, 'profile'), { recursive: true, force: true, maxRetries: 2 });
    const stageRemoved = !(await exists(stage));
    await fs.writeFile(join(dir, 'result.json'), JSON.stringify({
      uacExit: code, stageRemoved, result, report, hits, failure: failure?.message,
    }, null, 2));
    console.log({ dir, code, stageRemoved, result, report, hits });
    const error = join(dir, 'elevation-error.txt');
    if (await exists(error)) console.error(await fs.readFile(error, 'utf8'));
    if (!result?.Cleanup || !stageRemoved || code !== 0) throw failure ?? new Error('The complete elevated trial did not pass.');
  }
  if (failure) throw failure;
  if (loopbackCapture) await verifyLoopbackCapture(dir, port);
}

module.exports = { startElevated, waitForPhase, socksServer, bind, worker, normalControl };
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
