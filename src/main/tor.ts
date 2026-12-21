import { spawn } from 'node:child_process';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { TorStatus } from '../shared/browser';
import { prepareTorBundle } from './tor-bundle';
import { torControl } from './tor-control';
import type { TorControl } from './tor-control';

import { findPageDeployment } from './tor-deployment';
import type { Deployment } from './tor-deployment';
import { torNavigationReviewed } from './tor-release';
export { torNavigationReviewed };

type Run = {
  controller: AbortController;
  finished: Promise<void>;
  control?: TorControl;
  socksPort?: number;
  daemonPid?: number;
  workerLifetime: AbortController;
  deployment?: Deployment;
  stopRequested: boolean;
};

export interface TorWorkerEndpoint {
  readonly port: number;
  readonly pid: number;
  readonly signal: AbortSignal;
}

const torrcPath = (path: string) => JSON.stringify(path.replaceAll('\\', '/'));

async function smallFile(path: string, maxBytes: number) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > maxBytes) throw new Error('Unexpected Tor control file.');
  return readFile(path);
}

async function controlFiles(portFile: string, cookieFile: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < 100; attempt++) {
    signal.throwIfAborted();
    try {
      const content = (await smallFile(portFile, 128)).toString('ascii').trim();
      const port = Number(/^PORT=127\.0\.0\.1:(\d{1,5})$/.exec(content)?.[1]);
      const cookie = await smallFile(cookieFile, 32);
      if (port > 0 && port < 65536 && cookie.length === 32) return { port, cookie };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await delay(100, undefined, { signal });
  }
  throw new Error('Tor did not publish its authenticated loopback control endpoint.');
}

export class TorDaemonManager {
  private run?: Run;
  private status: TorStatus = { phase: 'idle', progress: 0, navigationEnabled: false };

  constructor(private readonly archive: string, private readonly root: string, private readonly changed: () => void) {}

  get state(): TorStatus { return { ...this.status }; }

  get route() {
    const endpoint = this.workerEndpoint;
    if (torNavigationReviewed && this.status.navigationEnabled && this.run?.deployment && endpoint && endpoint.port !== this.run.deployment.relay) {
      return { deployment: this.run.deployment, endpoint };
    }
  }

  get workerEndpoint(): TorWorkerEndpoint | undefined {
    const active = this.run;
    if (!active || this.status.phase !== 'connected' || active.workerLifetime.signal.aborted ||
        !active.socksPort || !active.daemonPid) return undefined;
    return { port: active.socksPort, pid: active.daemonPid, signal: active.workerLifetime.signal };
  }

  private set(phase: TorStatus['phase'], progress: number, message?: string) {
    if (this.status.phase === phase && this.status.progress === progress && this.status.message === message) return;
    this.status = { phase, progress, message, navigationEnabled: phase === 'connected' && torNavigationReviewed &&
      !!this.run?.deployment && this.run.deployment.relay !== this.run.socksPort };
    this.changed();
  }

  start(socksPort?: number) {
    if (this.run) return;
    if (socksPort !== undefined && (!Number.isInteger(socksPort) || socksPort < 1024 || socksPort > 65535)) {
      throw new Error('Invalid approved Tor SOCKS port.');
    }
    const run: Run = { controller: new AbortController(), workerLifetime: new AbortController(),
      finished: Promise.resolve(), stopRequested: false };
    run.controller.signal.addEventListener('abort', () => run.workerLifetime.abort(), { once: true });
    this.run = run;
    this.set('starting', 0);
    run.finished = this.manage(run, socksPort).finally(() => {
      this.run = undefined;
    });
  }

  async stop() {
    const run = this.run;
    if (!run) return;
    run.stopRequested = true;
    run.workerLifetime.abort();
    this.set('stopping', this.status.progress);
    run.controller.abort();
    run.control?.socket.destroy();
    await run.finished;
  }

  private async manage(run: Run, requestedPort?: number) {
    const { signal } = run.controller;
    let cleanup: (() => Promise<void>) | undefined;
    let stopChild: (() => Promise<void>) | undefined;
    let finalMessage: string | undefined;
    let failure = 'Could not verify or prepare the pinned Windows x64 Tor bundle.';
    try {
      if (torNavigationReviewed && requestedPort === undefined) {
        failure = 'Protected page deployment missing, stale or unverified.';
        run.deployment = await findPageDeployment();
        signal.throwIfAborted();
        failure = 'Could not verify or prepare the pinned Windows x64 Tor bundle.';
      }
      const bundle = await prepareTorBundle(this.archive, this.root, signal);
      cleanup = bundle.cleanup;
      failure = 'Tor could not start its authenticated loopback control interface.';
      const torrc = join(bundle.directory, 'torrc');
      const cookieFile = join(bundle.data, 'control-cookie');
      const portFile = join(bundle.data, 'control-port');
      await writeFile(torrc, [
        'ClientOnly 1', 'SocksPort 127.0.0.1:' + (requestedPort ?? 'auto') + ' OnionTrafficOnly', 'ControlPort 127.0.0.1:auto',
        'CookieAuthentication 1', 'SafeSocks 1', 'SafeLogging 1', 'AvoidDiskWrites 1', 'DisableNetwork 1',
        'Log err stderr', 'DataDirectory ' + torrcPath(bundle.data),
        'CookieAuthFile ' + torrcPath(cookieFile), 'ControlPortWriteToFile ' + torrcPath(portFile),
        'GeoIPFile ' + torrcPath(join(bundle.directory, 'data', 'geoip')),
        'GeoIPv6File ' + torrcPath(join(bundle.directory, 'data', 'geoip6')),
      ].join('\n') + '\n', { flag: 'wx' });
      signal.throwIfAborted();
      const child = spawn(bundle.executable, ['-f', torrc], {
        cwd: bundle.directory, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'],
        env: { SystemRoot: process.env.SystemRoot, TEMP: bundle.data, TMP: bundle.data },
      });
      run.daemonPid = child.pid;
      const closed = new Promise<void>((resolve) => {
        child.once('close', () => { run.controller.abort(); resolve(); });
        child.on('error', () => run.controller.abort());
      });
      stopChild = async () => {
        if (!child.pid || child.exitCode !== null || child.signalCode) return closed;
        const forced = await Promise.race([closed.then(() => false), delay(1500, true, { ref: false })]);
        if (forced) child.kill();
        return closed;
      };
      const { port, cookie } = await controlFiles(portFile, cookieFile, signal);
      try { run.control = await torControl(port, cookie, signal); }
      finally { cookie.fill(0); }
      run.control.socket.once('close', () => run.controller.abort());
      failure = 'Tor could not activate its onion-only SOCKS listener.';
      await run.control.startNetwork();
      run.socksPort = await run.control.socksPort();
      if (!run.daemonPid || (requestedPort !== undefined && run.socksPort !== requestedPort)) {
        throw new Error('The authenticated Tor listener does not match the approved endpoint.');
      }
      failure = 'Tor could not establish a circuit within 90 seconds.';
      const deadline = performance.now() + 90_000;
      let connected = false;
      while (true) {
        signal.throwIfAborted();
        const { progress, circuit } = await run.control.bootstrap();
        if (await run.control.socksPort() !== run.socksPort) {
          failure = 'Tor changed its authenticated SOCKS endpoint.';
          throw new Error(failure);
        }
        if (progress === 100 && circuit) {
          connected = true;
          failure = 'The Tor circuit or authenticated control connection was lost.';
          this.set('connected', 100);
        } else if (connected || performance.now() >= deadline) {
          throw new Error(failure);
        } else {
          this.set('bootstrapping', progress);
        }
        await delay(1000, undefined, { signal });
      }
    } catch {
      run.workerLifetime.abort();
      if (!run.stopRequested) finalMessage = failure;
      this.set('stopping', this.status.progress);
    } finally {
      run.workerLifetime.abort();
      run.control?.socket.destroy();
      try {
        await stopChild?.();
        await cleanup?.();
      } catch {
        finalMessage = 'Tor session cleanup could not finish.';
      }
      if (finalMessage) this.set('failed', this.status.progress, finalMessage);
      else this.set('idle', 0);
    }
  }
}
