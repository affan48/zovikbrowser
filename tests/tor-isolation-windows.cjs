/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { createSocket } = require('node:dgram');
const { once } = require('node:events');
const { cp, mkdir, mkdtemp, rename, rm, writeFile } = require('node:fs/promises');
const { connect, createServer } = require('node:net');
const { dirname, join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');

async function canaries(host, family) {
  const counts = { tcp: 0, udp: 0 };
  const tcp = createServer((socket) => { counts.tcp++; socket.end(); });
  const udp = createSocket(family);
  udp.on('message', () => counts.udp++);
  tcp.listen(0, host);
  udp.bind(0, host);
  await Promise.all([once(tcp, 'listening'), once(udp, 'listening')]);
  const client = connect(tcp.address().port, host);
  await once(client, 'end');
  await new Promise((complete, reject) => {
    udp.send(Buffer.from([42]), udp.address().port, host, (error) => error ? reject(error) : complete());
  });
  for (let tries = 0; tries < 50 && !counts.udp; tries++) await delay(10);
  assert.deepEqual(counts, { tcp: 1, udp: 1 }, 'ordinary sockets must reach the fixtures');
  return { tcp, udp, counts, close() { tcp.close(); udp.close(); } };
}

async function electronWorker(root, work, hostPath, isolated, ale = false, terminate = false) {
  const stage = join(work, 'electron');
  await cp(dirname(require('electron')), stage, { recursive: true });
  const app = join(stage, ale ? 'worker-app' : 'isolated-app');
  await mkdir(app);
  await cp(join(root, 'dist-electron', 'main', 'tor-isolated-worker.js'), join(app, 'worker.js'));
  await cp(join(root, 'dist-electron', 'main', 'tor-worker-channel.js'), join(app, 'tor-worker-channel.js'));
  await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'zovik-isolated-tor', version: '0.0.0', main: 'worker.js' }));
  // Chromium's sandbox must be able to read its own staged binaries. Grant
  // access only on this disposable public-code copy, never the normal profile.
  const acl = join(process.env.SystemRoot, 'System32', 'icacls.exe');
  execFileSync(acl, [stage, '/grant', '*S-1-15-2-1:(OI)(CI)(RX)'], { windowsHide: true });
  const browserArgs = [app, '--enable-logging=stderr'];
  const stdio = ['pipe', 'pipe', 'pipe'];
  let launched;
  let workerExe;
  if (ale) {
    workerExe = join(stage, 'ZovikTorWorker.exe');
    await rename(join(stage, 'electron.exe'), workerExe);
    const profile = join(work, 'ale-worker-profile');
    await mkdir(profile);
    const policy = join(work, 'AleApplicationPolicy.exe');
    console.log(execFileSync(policy, ['compare', require('electron'), workerExe], { encoding: 'utf8', windowsHide: true }).trim());
    launched = spawn(hostPath, ['local-renderer-test', String(process.pid), stage, '0', profile],
      { windowsHide: true, stdio });
  } else launched = isolated
    ? spawn(hostPath, ['--parent-pid', String(process.pid), stage, 'electron.exe', ...browserArgs], { windowsHide: true, stdio })
    : spawn(join(stage, 'electron.exe'), browserArgs, { cwd: stage, windowsHide: true, stdio,
      env: { SystemRoot: process.env.SystemRoot, LOCALAPPDATA: work, APPDATA: work, TEMP: work, TMP: work, ELECTRON_NO_ATTACH_CONSOLE: '1' } });
  const closed = once(launched, 'close');
  const deadline = setTimeout(() => launched.kill(), 35_000);
  const replies = createInterface({ input: launched.stdout })[Symbol.asyncIterator]();
  let workerDiagnostics = '';
  launched.stderr.on('data', (chunk) => { workerDiagnostics += chunk.toString(); process.stderr.write(chunk); });
  const ticket = randomBytes(32).toString('hex');
  function send(id, operation) { launched.stdin.write(JSON.stringify([ticket, id, operation]) + String.fromCharCode(10)); }
  async function receive() {
    for (let attempt = 0; attempt < 8; attempt++) {
      const frame = await replies.next();
      assert.equal(frame.done, false, 'isolated Electron exited before replying');
      if (frame.value.trim()) return JSON.parse(frame.value);
    }
    throw new Error('Unexpected worker output.');
  }
  try {
    send(1, 'authenticate');
    assert.deepEqual(await receive(), { id: 1, authenticated: true });
    send(2, 'rendererProbe');
    const frame = await receive();
    assert.equal(frame.id, 2);
    assert.equal(frame.title, 'Isolated ZOVIK WebContentsView');
    assert.ok(Number.isInteger(frame.renderer) && frame.renderer > 0);
    assert.equal(frame.storage, null);
    if (terminate) {
      const processes = () => workerImages(workerExe);
      assert.ok(processes().length > 0, 'the dedicated image must be running before host loss');
      assert.equal(launched.kill(), true);
      await closed;
      for (let attempt = 0; attempt < 20 && processes().length; attempt++) await delay(150);
      assert.deepEqual(processes(), [], 'all dedicated image processes must exit when the job host is terminated');
      console.log('Unexpected native host termination removed the dedicated Chromium process tree.');
      return;
    }
    send(3, 'stop');
    const [code] = await closed;
    assert.equal(code, 0);
    if (ale) {
      const members = /Verified application identities in job: ([0-9]+)\./.exec(workerDiagnostics)?.[1];
      assert.ok(Number(members) >= 2, 'verify the broker and observed renderer image paths');
    }
    console.log((isolated ? 'AppContainer' : 'Ordinary') + ' Electron worker authenticated over private pipes and rendered a local WebContentsView.');
  } finally {
    clearTimeout(deadline);
    launched.stdin.end();
    await closed;
  }
}

function workerImages(executable) {
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const expected = executable.replaceAll("'", "''");
  const script = "Get-CimInstance Win32_Process -Filter \"Name='ZovikTorWorker.exe'\" | Where-Object { $_.ExecutablePath -eq '" +
    expected + "' } | Select-Object -ExpandProperty ProcessId";
  return execFileSync(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { encoding: 'utf8', windowsHide: true }).split(/\s+/).filter((value) => /^[0-9]+$/.test(value));
}

async function parentLoss(hostPath, stage) {
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
  const parentClosed = once(parent, 'close');
  await once(parent, 'spawn');
  const worker = spawn(hostPath, ['--parent-pid', String(parent.pid), stage, 'Probe.exe', 'hold'],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = once(worker, 'close');
  worker.stderr.pipe(process.stderr);
  const deadline = setTimeout(() => worker.kill(), 8000);
  try {
    const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
    const challenge = randomBytes(32).toString('hex');
    worker.stdin.write(challenge + String.fromCharCode(10));
    assert.deepEqual(await lines.next(), { value: createHash('sha256').update(challenge).digest('base64'), done: false });
    parent.kill();
    const [code] = await closed;
    assert.equal(code, 74, 'launcher must terminate the private job when its parent dies');
    console.log('Private pipe challenge passed. The job and profile were cleaned up on parent loss.');
  } finally {
    clearTimeout(deadline);
    if (parent.exitCode === null && parent.signalCode === null) parent.kill();
    await Promise.all([parentClosed, closed]);
  }
}

async function brokerPreflight(hostPath, stage) {
  const ordinary = execFileSync(join(stage, 'ChromiumBrokerProbe.exe'), { windowsHide: true, encoding: 'utf8' });
  const isolated = execFileSync(hostPath, ['--parent-pid', String(process.pid), stage, 'ChromiumBrokerProbe.exe'], {
    windowsHide: true, encoding: 'utf8', timeout: 30000,
  });
  console.log('Ordinary Windows token\n' + ordinary.trim());
  console.log('Capability-free AppContainer token\n' + isolated.trim());
  for (const mode of ['GENERIC_READ', 'WINSTA_READATTRIBUTES']) {
    assert.ok(ordinary.includes('CreateWindowStation ' + mode + ' status 0'));
    assert.ok(isolated.includes('CreateWindowStation ' + mode + ' status 5'));
  }
  assert.ok(isolated.includes('Current window station DACL status 0'));
}

async function main() {
  assert.equal(process.platform, 'win32');
  const root = resolve(__dirname, '..');
  const runtime = join(root, '.runtime');
  await mkdir(runtime, { recursive: true });
  const work = await mkdtemp(join(runtime, 'tor-isolation-test-'));
  const stage = join(work, 'worker');
  const hostPath = join(work, 'AppContainerHost.exe');
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const canary = [];
  try {
    await mkdir(stage);
    const build = (source, destination, entry) => execFileSync(compiler, ['/nologo', '/platform:x64', '/target:exe',
      '/out:' + destination, ...(entry ? ['/main:' + entry] : []),
      ...[source].flat().map((item) => join(root, item))], { windowsHide: true, stdio: 'inherit' });
    if (process.argv.includes('--ale-launch') || process.argv.includes('--ale-termination')) {
      const native = ['WfpTorPolicy.cs', 'AleApplicationPolicy.cs', 'AppContainerHost.cs', 'AleWorkerHost.cs']
        .map((name) => 'native/tor-isolation/' + name);
      const launcher = join(work, 'AleWorkerHost.exe');
      build(native, launcher, 'AleWorkerHost');
      build(native, join(work, 'AleApplicationPolicy.exe'), 'AleApplicationPolicy');
      await electronWorker(root, work, launcher, false, true, process.argv.includes('--ale-termination'));
      return;
    }
    build('native/tor-isolation/AppContainerHost.cs', hostPath);
    if (process.argv.includes('--broker-preflight')) {
      build('tests/fixtures/ChromiumBrokerProbe.cs', join(stage, 'ChromiumBrokerProbe.exe'));
      await brokerPreflight(hostPath, stage);
      return;
    }
    if (process.argv.includes('--worker-only')) {
      await electronWorker(root, work, hostPath, !process.argv.includes('--electron-baseline'));
      return;
    }
    build('native/tor-isolation/WfpTorPolicy.cs', join(work, 'WfpTorPolicy.exe'));
    build('tests/fixtures/TorIsolationProbe.cs', join(stage, 'Probe.exe'));
    canary.push(await canaries('127.0.0.1', 'udp4'));
    canary.push(await canaries('::1', 'udp6'));
    const worker = spawn(hostPath, ['--parent-pid', String(process.pid), stage, 'Probe.exe', 'worker', ...canary.map(({ tcp }) => String(tcp.address().port)),
      ...canary.map(({ udp }) => String(udp.address().port))], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const deadline = setTimeout(() => worker.kill(), 35_000);
    let output = '';
    for (const stream of [worker.stdout, worker.stderr]) stream.on('data', (data) => { output += data.toString(); });
    try {
      const [code] = await once(worker, 'close');
      console.log(output.trim());
      assert.equal(code, 0);
      const lines = output.replaceAll(String.fromCharCode(13), '').split(String.fromCharCode(10));
      const parent = /^worker (S-1-15-2-[0-9-]+)$/.exec(lines.find((line) => line.startsWith('worker ')) ?? '')?.[1];
      assert.ok(parent, 'worker must have a package identity');
      assert.ok(lines.includes('child ' + parent));
      const members = /^Verified AppContainer identities in job: ([0-9]+)[.]$/m.exec(lines.join(String.fromCharCode(10)))?.[1];
      assert.ok(Number(members) >= 2, 'the launcher must independently verify descendant identities');
      assert.equal(lines.filter((line) => /^TCP (?:127[.]0[.]0[.]1|::1) (?:AccessDenied|timed out)$/.test(line)).length, 4);
      for (const { counts } of canary) assert.deepEqual(counts, { tcp: 1, udp: 1 });
    } finally { clearTimeout(deadline); }
    await parentLoss(hostPath, stage);
    if (process.argv.includes('--electron') || process.argv.includes('--electron-baseline')) {
      await electronWorker(root, work, hostPath, !process.argv.includes('--electron-baseline'));
    }
  } finally {
    for (const listener of canary) listener.close();
    await rm(work, { recursive: true, force: true, maxRetries: 2 });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
