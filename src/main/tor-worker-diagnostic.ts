import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { TorWorkerEndpoint } from './tor';
import { launchWorker } from './tor-worker-client';

// This interface can only negotiate SOCKS. Public browsing still requires a
// reviewed worker transport, WFP policy, and an independent containment review.
export async function openTorWorkerDiagnostic(deployment: string, profiles: string, endpoint: TorWorkerEndpoint) {
  const { worker, cleanup, kill, errors } = await launchWorker(deployment, profiles, endpoint, 'tor-probe');
  let bytes = 0;
  worker.stdout.on('data', (buffer: Buffer) => {
    bytes += buffer.byteLength;
    if (bytes > 4096) kill();
  });
  const messages = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
  const challenge = randomBytes(32).toString('hex');
  const send = (id: number, command: string) => worker.stdin.write(JSON.stringify([challenge, id, command]) + '\n');
  async function receive(id: number, field: 'authenticated' | 'socks') {
    for (let line = 0; line < 8; line++) {
      const next = await messages.next();
      if (next.done) {
        const nativeError = errors().split(/\r?\n/).find((message) => message.startsWith('Tor worker: '));
        throw new Error(nativeError ?? 'The verified Tor worker lost its connection.');
      }
      if (!next.value.trim()) continue;
      const reply: unknown = JSON.parse(next.value);
      if (reply === null || typeof reply !== 'object' || Object.keys(reply).length !== 2 ||
          !('id' in reply) || reply.id !== id || Reflect.get(reply, field) !== true) {
        throw new Error('Invalid Tor worker response.');
      }
      endpoint.signal.throwIfAborted();
      return;
    }
    throw new Error('No Tor worker response.');
  }

  try {
    send(1, 'authenticate');
    await receive(1, 'authenticated');
    send(2, 'torSocksProbe');
    await receive(2, 'socks');
    return {
      closed: cleanup,
      async stop() { if (!endpoint.signal.aborted) send(3, 'stop'); await cleanup; },
      async terminate() { kill(); await cleanup; },
    };
  } catch (error) {
    kill();
    await cleanup;
    throw error;
  }
}
