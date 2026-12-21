import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, linkSync, mkdirSync, rmSync, existsSync, readFileSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { SearchHealth } from '../shared/browser';
import { engines } from '../shared/browser';

export const localSearchOrigin = new URL(engines.zovik.url).origin;

export async function searchHealth(origin: string, requireFrontend = false): Promise<SearchHealth> {
  try {
    const response = await fetch(new URL('/api/health', origin), { redirect: 'error', signal: AbortSignal.timeout(850) });
    if (!response.ok) return { state: 'offline' };
    const value = await response.json() as Record<string, unknown>;
    if (value.service !== 'zovik-search' || (requireFrontend && value.frontendReady !== true)) return { state: 'offline' };
    return {
      state: 'external',
      documents: typeof value.documents === 'number' ? value.documents : undefined,
      storageBytes: typeof value.storageBytes === 'number' ? value.storageBytes : undefined,
      crawler: typeof value.crawler === 'string' ? value.crawler : undefined,
    };
  } catch {
    return { state: 'offline' };
  }
}

export interface SearchReadiness {
  readonly isReady: boolean;
  waitUntilReady(): Promise<boolean>;
  retry(): void;
  reportConnectionLost(): void;
  onReady(listener: () => void): () => void;
}

function loopbackOccupied() {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: Number(new URL(localSearchOrigin).port) });
    const finish = (occupied: boolean) => { socket.destroy(); resolve(occupied); };
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(true));
    socket.once('error', (error: NodeJS.ErrnoException) => finish(error.code !== 'ECONNREFUSED'));
    socket.setTimeout(250);
  });
}

export function provisionSearch(resources: string, directory: string) {
  const target = join(directory, 'index.sqlite3');
  if (existsSync(target)) return;
  mkdirSync(directory, { recursive: true });
  const staging = join(directory, randomUUID() + '.tmp');
  try {
    copyFileSync(join(resources, 'starter.sqlite3'), staging);
    // Atomic creation without replacing another profile's database.
    try { linkSync(staging, target); }
    catch (error) { if (!existsSync(target)) throw error; }
  } finally {
    rmSync(staging, { force: true });
  }
}

export class ManagedSearch implements SearchReadiness {
  private readonly controller = new AbortController();
  private readonly listeners = new Set<() => void>();
  private readonly run: Promise<void>;
  private online = false;
  private attempts = 0;
  private child?: ReturnType<ManagedSearch['launch']>;

  constructor(private readonly project: string, private readonly resources: string, private readonly directory: string,
              private readonly packaged: boolean) {
    this.run = this.supervise().catch((error: unknown) => {
      if (!this.controller.signal.aborted) console.error('ZOVIK Search supervision failed.', error);
    }).finally(() => this.closeChild());
  }

  onReady(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  retry() { this.attempts = 0; }
  reportConnectionLost() { this.online = false; }
  get isReady() { return this.online && !this.controller.signal.aborted; }

  interruptOwnedProcess() {
    return Boolean(this.child && !this.child.exited && this.child.processHandle.kill());
  }

  async waitUntilReady() {
    const until = performance.now() + 15_000;
    while (!this.online && !this.controller.signal.aborted && performance.now() < until) {
      await delay(100, undefined, { signal: this.controller.signal }).catch(() => {});
    }
    return this.online && !this.controller.signal.aborted;
  }

  async stop() {
    this.controller.abort();
    this.listeners.clear();
    await this.run;
  }

  private launch() {
    if (this.packaged) provisionSearch(this.resources, this.directory);
    const bundled = join(this.resources, 'search-backend', 'ZovikSearch.exe');
    const interpreter = process.platform === 'win32' ? join(this.project, '.runtime', 'search-python', 'Scripts', 'python.exe')
      : join(this.project, '.runtime', 'search-python', 'bin', 'python');
    const command = this.packaged ? bundled : existsSync(interpreter) ? interpreter : process.platform === 'win32' ? 'python.exe' : 'python3';
    const env: NodeJS.ProcessEnv = { ...process.env, PYTHONPATH: this.packaged ? '' : join(this.project, 'search'), PYTHONDONTWRITEBYTECODE: '1',
      ZOVIK_SEARCH_DB: join(this.directory, 'index.sqlite3'),
      ZOVIK_SEARCH_UI: this.packaged ? join(this.resources, 'search-ui') : join(this.project, 'dist-search'),
      ZOVIK_SEARCH_ALLOWED_HOSTS: '127.0.0.1,localhost' };
    if (!env.ZOVIK_ADMIN_TOKEN) {
      try {
        const tokenFile = join(this.directory, 'admin-token.txt');
        const info = statSync(tokenFile);
        if (info.isFile() && info.size <= 1024) env.ZOVIK_ADMIN_TOKEN = readFileSync(tokenFile, 'utf8').trim();
      } catch { /* Administration is optional. */ }
    }
    const processHandle = spawn(command, this.packaged ? [] : ['-s', '-m', 'zovik_search.server', '--managed'], {
      cwd: this.packaged ? this.resources : this.project, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    processHandle.stdin.on('error', () => {});
    processHandle.on('error', (error) => { console.error('Could not start ZOVIK Search.', error.message); });
    let diagnostics = '';
    processHandle.stdout.resume();
    processHandle.stderr.setEncoding('utf8');
    processHandle.stderr.on('data', (chunk: string) => { diagnostics = (diagnostics + chunk).slice(-3500); });
    const instance = { processHandle, deadline: performance.now() + 15_000, exited: false, closed: Promise.resolve() };
    instance.closed = new Promise<void>((resolve) => {
      processHandle.once('close', (code) => {
        instance.exited = true;
        if (!this.controller.signal.aborted && code !== 0 && diagnostics.trim()) console.error(diagnostics.trim());
        resolve();
      });
    });
    return instance;
  }

  private async closeChild() {
    const instance = this.child;
    if (!instance) return;
    instance.processHandle.stdin.end();
    const timer = setTimeout(() => { if (!instance.exited) instance.processHandle.kill(); }, 3000);
    try { await instance.closed; } finally { clearTimeout(timer); }
    this.child = undefined;
  }

  private async supervise() {
    const { signal } = this.controller;
    let healthySince = 0;
    let missed = 0;
    while (!signal.aborted) {
      const health = await searchHealth(localSearchOrigin, true);
      if (signal.aborted) break;
      if (health.state === 'external') {
        if (this.child) this.child.deadline = 0;
        if (!this.online) {
          this.online = true;
          healthySince = performance.now();
          for (const listener of this.listeners) listener();
        }
        if (performance.now() - healthySince > 20_000) this.attempts = 0;
        missed = 0;
        await delay(performance.now() - healthySince > 20000 ? 3000 : 1000, undefined, { signal });
        continue;
      }
      this.online = false;
      if (this.child?.exited) this.child = undefined;
      if (this.child) {
        if (this.child.deadline > performance.now() || ++missed < 3) {
          await delay(150, undefined, { signal });
          continue;
        }
        await this.closeChild();
      }
      if (!signal.aborted && this.attempts < 4 && !await loopbackOccupied()) {
        if (this.attempts) await delay(Math.min(2000, 250 * 2 ** this.attempts), undefined, { signal });
        if (!signal.aborted && !await loopbackOccupied()) {
          this.attempts += 1;
          missed = 0;
          try { this.child = this.launch(); }
          catch (error) { console.error('Search launch failed.', error); }
        }
      }
      await delay(this.child ? 150 : 1_000, undefined, { signal });
    }
  }
}
