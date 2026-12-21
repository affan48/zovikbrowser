import { timingSafeEqual } from 'node:crypto';

type WorkerOperation = 'authenticate' | 'rendererProbe' | 'aleFixture' | 'torSocksProbe' | 'renderFixture' | 'protectedRender' | 'stop' | 'page' | 'navigate' | 'back' | 'forward' | 'reload' | 'stopLoading' | 'state' | 'hide' | 'show' | 'closePage';

// The process launcher supplies a private inherited channel. The challenge
// binds requests to one launch and makes replays and unknown commands fail closed.
export class TorWorkerChannel {
  private token?: Buffer;
  private page = false;
  private readonly tabs = new Set<number>();
  private sequence = 0;

  parse(line: string): { id: number; operation: WorkerOperation; address?: string; slot?: number } {
    if (line.length > 4096) throw new Error('Invalid worker frame.');
    const request: unknown = JSON.parse(line);
    if (!Array.isArray(request) || (request.length !== 3 && !(this.page && request.length === 4 && request[2] === 'navigate'))) throw new Error('Invalid worker request.');
    const [proof, id, operation] = request;
    if (typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof) || id !== this.sequence + 1) {
      throw new Error('Invalid private-channel challenge.');
    }
    if (!this.token) {
      if (id !== 1 || operation !== 'authenticate') throw new Error('Authentication is required.');
      this.token = Buffer.from(proof, 'hex');
    } else {
      const received = Buffer.from(proof, 'hex');
      const authenticated = timingSafeEqual(this.token, received);
      received.fill(0);
      if (!authenticated) throw new Error('Authentication failed.');
      if (Array.isArray(operation)) {
        const [verb, slot, address] = operation;
        if (!Number.isInteger(slot) || slot < 0 || slot >= 4 ||
            operation.length !== (verb === 'navigate' ? 3 : 2)) throw Error('Invalid tab command.');
        if (verb === 'page') {
          if ((id !== 2 && !this.tabs.size) || this.page || this.tabs.has(slot)) throw Error('Invalid tab allocation.');
          this.tabs.add(slot);
        } else {
          if (!this.tabs.has(slot) || !['back', 'forward', 'reload', 'stopLoading', 'state', 'hide', 'show',
            'navigate', 'closePage'].includes(verb)) throw Error('Unknown tab command.');
          if (verb === 'navigate' && (typeof address !== 'string' || !address)) throw Error('Invalid address.');
          if (verb === 'closePage') this.tabs.delete(slot);
        }
        this.sequence = id;
        return { id, operation: verb, slot, ...(verb === 'navigate' ? { address } : {}) };
      }
      if (this.page && operation === 'navigate') {
        const address = request[3];
        if (typeof address !== 'string' || !address || address.length > 4096) throw Error('Invalid page request.');
        this.sequence = id;
        return { id, operation, address };
      }
      if (this.page && ['back', 'forward', 'reload', 'stopLoading', 'state', 'hide', 'show'].includes(operation)) {
        this.sequence = id;
        return { id, operation };
      }
      if (id === 2 && operation === 'page') this.page = true;
      else if (operation !== 'stop' && (id !== 2 ||
          (operation !== 'rendererProbe' && operation !== 'aleFixture' && operation !== 'torSocksProbe' && operation !== 'renderFixture' && operation !== 'protectedRender'))) {
        throw new Error('Unsupported worker request.');
      }
    }
    this.sequence = id;
    if (operation === 'stop') this.close();
    return { id, operation };
  }

  close() {
    this.tabs.clear();
    this.page = false;
    this.token?.fill(0);
    this.token = undefined;
  }
}
