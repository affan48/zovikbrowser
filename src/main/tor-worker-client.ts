import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Deployment } from './tor-deployment';
import type { TorWorkerEndpoint } from './tor';

import type { TorView } from './tor-view';
import { permitsOnionUrl, onionUrl } from './tor-address';
import { torNavigationReviewed } from './tor-release';

export async function launchWorker(target: string | Deployment, profiles: string, endpoint: TorWorkerEndpoint, mode: 'tor-page' | 'tor-probe') {
  if (mode === 'tor-page' && !torNavigationReviewed) throw Error('Tor review required.');
  if ((mode === 'tor-page') !== (typeof target !== 'string')) throw Error('Incorrect worker deployment mode.');
  const deployment = typeof target === 'string' ? target : target.id;
  const programData = process.env.ProgramData;
  if (process.platform !== 'win32' || !programData || !/^[a-f0-9]{32}$/.test(deployment)) {
    throw new Error('Invalid Windows Tor worker deployment.');
  }
  endpoint.signal.throwIfAborted();
  await mkdir(profiles, { recursive: true });
  const anchor = await realpath(profiles);
  endpoint.signal.throwIfAborted();
  const profile = await mkdtemp(join(anchor, 'worker-'));
  if (endpoint.signal.aborted) {
    await rm(profile, { recursive: true });
    endpoint.signal.throwIfAborted();
  }
  const launcher = join(typeof target === 'string' ? join(programData, 'ZovikTorWorkers', deployment) : target.directory, 'AleWorkerHost.exe');
  const worker = spawn(launcher, [mode, String(process.pid), deployment, String(endpoint.port),
    profile, String(endpoint.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = once(worker, 'close').then(([code, signal]) => ({ code: code as number | null, signal: signal as string | null }),
    () => ({ code: null, signal: null }));
  worker.stdin.on('error', () => kill());
  let diagnostic = '';
  worker.stderr.setEncoding('utf8');
  worker.stderr.on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-2048); });
  const kill = () => { if (worker.exitCode === null && worker.signalCode === null) worker.kill(); };
  const cleanup = closed.finally(async () => {
    endpoint.signal.removeEventListener('abort', kill);
    const checked = await realpath(profile);
    if (dirname(checked) !== anchor) throw new Error('Invalid Tor worker cleanup path.');
    await rm(checked, { recursive: true, force: true, maxRetries: 2 });
  });
  // Observe cleanup even when the caller is waiting for an IPC response.
  void cleanup.catch(() => {});
  endpoint.signal.addEventListener('abort', kill, { once: true });
  if (endpoint.signal.aborted) kill();

  return { worker, cleanup, kill, errors: () => diagnostic };
}

type PageState = TorView['state'];
function readState(value: unknown): PageState {
  if (!value || typeof value !== 'object') throw Error('Missing isolated page state.');
  const { url, title, loading, canBack, canForward, error } = value as PageState;
  if (typeof url !== 'string' || (url && !permitsOnionUrl(url)) || typeof title !== 'string' || title.length > 100 ||
    typeof loading !== 'boolean' || typeof canBack !== 'boolean' || typeof canForward !== 'boolean' ||
    typeof error !== 'string' || error.length > 256) throw Error('Invalid isolated page state.');
  return { url, title, loading, canBack, canForward, error };
}

export type WorkerPage = Awaited<ReturnType<typeof openWorkerPage>>;

export async function openWorkerPage(deployment: Deployment, profiles: string, endpoint: TorWorkerEndpoint,
  changed: () => void, lost: () => void) {
  let pending = sessions.get(endpoint.signal);
  if (!pending) {
    pending = launchWorker(deployment, profiles, endpoint, 'tor-page').then(transport =>
      bindWorkerSession(transport, endpoint.signal, changed, lost));
    sessions.set(endpoint.signal, pending);
  }
  return (await pending).create();
}

const sessions = new WeakMap<AbortSignal, ReturnType<typeof bindWorkerSession>>();
type Transport = Awaited<ReturnType<typeof launchWorker>>;

export async function bindWorkerPage(transport: Transport, signal: AbortSignal, changed: () => void, lost: () => void) {
  return (await bindWorkerSession(transport, signal, changed, lost)).create();
}

export async function bindWorkerSession({ worker, cleanup, kill }: Transport,
  signal: AbortSignal, changed: () => void, lost: () => void) {
  const challenge = randomBytes(32).toString('hex');
  let id = 0;
  const slots = new Map<number, PageState | undefined>();
  let stopped = false;
  const timers = new Map<number, NodeJS.Timeout>();
  let queue = Promise.resolve();
  let queued = 0;
  const lines = createInterface({ input: worker.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let bytes = 0;
  worker.stdout.on('data', (chunk: Buffer) => { if ((bytes += chunk.byteLength) > 32768) kill(); });
  function fail() {
    if (stopped) return;
    stopped = true;
    for (const timer of timers.values()) clearTimeout(timer);
    kill();
    lost();
  }
  void cleanup.then(fail, fail);
  async function request(op: string, slot = -1, address?: string) {
    signal.throwIfAborted();
    if (stopped) throw Error('Tor page closed.');
    const command = op === 'authenticate' ? op : [op, slot, ...(address ? [address] : [])];
    const frame = JSON.stringify([challenge, ++id, command]);
    if (frame.length > 4096) throw Error('Invalid Tor command.');
    bytes = 0;
    const deadline = setTimeout(kill, 10000);
    try {
      worker.stdin.write(frame + '\n');
      let response = await lines.next();
      while (!response.done && !response.value.trim()) response = await lines.next();
      if (response.done) throw Error('Worker ended.');
      const result = JSON.parse(response.value);
      if (result?.id !== id || Object.keys(result).length !== 2) throw Error('Invalid response.');
      signal.throwIfAborted();
      if (op === 'authenticate') {
        if (result.authenticated !== true) throw Error('Invalid worker handshake.');
        return;
      }
      if (op === 'closePage') {
        if (result.closed !== true) throw Error('Tab closure failed.');
        slots.delete(slot);
        return;
      }
      const state = slots.get(slot);
      const next = readState(result.state);
      if (JSON.stringify(next) !== JSON.stringify(state)) {
        slots.set(slot, next);
        if (op !== 'page' && !stopped) changed();
      }
    } finally { clearTimeout(deadline); }
  }
  try {
    await request('authenticate');

  } catch (error) {
    kill();
    await cleanup;
    throw error;
  }
  function send(slot: number, op: string, address?: string) {
    if (++queued > 16) fail();
    const task = queue.then(() => request(op, slot, address)).finally(() => { queued--; });
    queue = task.catch(fail);
    return task;
  }
  async function create() {
    const slot = [0, 1, 2, 3].find(value => !slots.has(value));
    if (slot === undefined || stopped) throw Error('Worker tab unavailable.');
    slots.set(slot, undefined);
    await send(slot, 'page');
    let disposed = false;
    const command = (op: string, address?: string) => {
      if (disposed || stopped) return Promise.reject(Error('Tor page closed.'));
      return send(slot, op, address);
    };
    const poll = () => {
      if (stopped || disposed) return;
      timers.set(slot, setTimeout(() => { void command('state').then(poll, fail); },
        slots.get(slot)?.loading ? 300 : 2000));
    };
    poll();
    return {
      get state() {
        const state = slots.get(slot);
        if (disposed || !state) throw Error('Tor page closed.');
        return state;
      },
      open(address: string) { return command('navigate', onionUrl(address).href); },
      move(direction: 'back' | 'forward' | 'reload') { return command(direction); },
      stop() { void command('stopLoading').catch(fail); },
      visible(show: boolean) { void command(show ? 'show' : 'hide').catch(fail); },
      async dispose() {
        if (disposed) return;
        disposed = true;
        clearTimeout(timers.get(slot));
        timers.delete(slot);
        if (!stopped && !signal.aborted) await send(slot, 'closePage');
        if (!slots.size || signal.aborted) {
          stopped = true;
          sessions.delete(signal);
          kill();
          await cleanup;
        }
      },
    };
  }
  return { create };
}
