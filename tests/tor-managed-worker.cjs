/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { startElevated, waitForPhase } = require('./tor-ale-controlled.cjs');
const { TorDaemonManager } = require('../dist-electron/main/tor.js');
const { torBundleName } = require('../dist-electron/main/tor-bundle.js');
const { openTorWorkerDiagnostic } = require('../dist-electron/main/tor-worker-diagnostic.js');

async function main() {
  const port = Number(process.argv[2]);
  assert.ok(Number.isInteger(port) && port >= 1024 && port < 65535);
  const id = randomUUID().replaceAll('-', '');
  const runtime = resolve(__dirname, '../.runtime');
  const trial = join(runtime, 'tor-ale-tests', id);
  const profiles = join(trial, 'profiles');
  const daemonFiles = join(trial, 'daemon');
  const bundle = join(runtime, 'tor-bundle', torBundleName);
  await fs.access(bundle);
  await fs.mkdir(trial, { recursive: true });
  console.log('Managed Tor ALE trial', id);
  const elevation = await startElevated(trial, id, port, { managedDaemon: true });
  let daemon;
  let activeWorker;
  let failure;
  try {
    await waitForPhase(trial, 'worker-ready', elevation);
    daemon = new TorDaemonManager(bundle, daemonFiles, () => {
      const { phase, progress } = daemon.state;
      console.log('Tor', phase, progress);
    });
    daemon.start(port);
    let endpoint;
    for (let attempt = 0; attempt < 360; attempt++) {
      endpoint = daemon.workerEndpoint;
      if (endpoint || daemon.state.phase === 'failed') break;
      await delay(270);
    }
    assert.ok(endpoint, daemon.state.message ?? 'Tor circuit did not establish.');
    assert.equal(endpoint.port, port);
    assert.equal(daemon.state.navigationEnabled, false);

    activeWorker = await openTorWorkerDiagnostic(id, profiles, endpoint);
    console.log('WFP-protected worker negotiated SOCKS with the authenticated signed daemon.');
    await activeWorker.terminate();
    assert.equal(endpoint.signal.aborted, false);
    activeWorker = await openTorWorkerDiagnostic(id, profiles, endpoint);
    console.log('A fresh worker negotiated SOCKS after unexpected worker-host termination.');

    // The PID originates from this manager's signed child and its authenticated listener.
    process.kill(endpoint.pid, 'SIGKILL');
    const result = await Promise.race([activeWorker.closed, delay(7000).then(() => null)]);
    assert.ok(result, 'Worker job remained active after unexpected daemon termination.');
    assert.equal(endpoint.signal.aborted, true);
    assert.equal(daemon.workerEndpoint, undefined);
    await assert.rejects(openTorWorkerDiagnostic(id, profiles, endpoint), /aborted/i);
    console.log('Unexpected daemon termination closed the protected worker and rejected the stale endpoint.');
    await daemon.stop();
    assert.deepEqual(await fs.readdir(profiles), []);
    assert.deepEqual(await fs.readdir(daemonFiles), []);
    await fs.writeFile(join(trial, 'worker-done'), '');
  } catch (error) {
    failure = error;
  } finally {
    const stopped = await Promise.allSettled([activeWorker?.terminate(), daemon?.stop()]);
    for (const entry of stopped) { if (entry.status === 'rejected') failure ??= entry.reason; }
    if (failure) await fs.writeFile(join(trial, 'abort'), '');
    const [code] = await elevation.closed;
    const result = await fs.readFile(join(trial, 'elevated-result.json'), 'utf8').then(JSON.parse, () => null);
    console.log({ trial, code, result, failure: failure?.message });
    if (code === 1223 && !result) throw new Error('The elevated test did not start. Windows canceled or refused elevation.');
    if (!result?.Cleanup) throw new Error('The managed trial could not verify its rollback.', { cause: failure });
    if (failure) throw failure;
    assert.equal(code, 0);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
