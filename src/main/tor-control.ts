import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';

export async function torControl(port: number, cookie: Buffer, signal: AbortSignal) {
  const socket = createConnection({ host: '127.0.0.1', port, signal });
  const lines = createInterface({ input: socket, crlfDelay: Infinity })[Symbol.asyncIterator]();
  socket.on('error', () => socket.destroy());
  socket.on('timeout', () => socket.destroy());
  let received = 0;
  socket.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > 16 * 1024) socket.destroy();
  });

  async function command(request: string) {
    socket.setTimeout(4000);
    received = 0;
    socket.write(request + '\r\n');
    const response: string[] = [];
    try {
      while (response.length < 16) {
        const { value, done } = await lines.next();
        if (done || typeof value !== 'string' || !/^250[- ]/.test(value)) throw new Error('Tor control rejected a command.');
        response.push(value.slice(4));
        if (value.startsWith('250 ')) return response;
      }
      throw new Error('Tor control reply exceeded its limit.');
    } finally {
      socket.setTimeout(0);
    }
  }

  try {
    if (cookie.length !== 32) throw new Error('Tor control cookie has an invalid length.');
    const nonce = randomBytes(32);
    const [challenge] = await command('AUTHCHALLENGE SAFECOOKIE ' + nonce.toString('hex'));
    const match = /^AUTHCHALLENGE SERVERHASH=([a-f0-9]{64}) SERVERNONCE=([a-f0-9]{64})$/i.exec(challenge);
    if (!match) throw new Error('Tor SAFECOOKIE challenge is invalid.');
    const message = Buffer.concat([cookie, nonce, Buffer.from(match[2], 'hex')]);
    const hmac = (direction: string) => createHmac('sha256', 'Tor safe cookie authentication ' + direction + ' hash')
      .update(message).digest();
    if (!timingSafeEqual(hmac('server-to-controller'), Buffer.from(match[1], 'hex'))) {
      throw new Error('Tor SAFECOOKIE server authentication failed.');
    }
    await command('AUTHENTICATE ' + hmac('controller-to-server').toString('hex'));
    await command('TAKEOWNERSHIP');
    return {
      socket,
      startNetwork: () => command('SETCONF DisableNetwork=0'),
      async socksPort() {
        const [listener] = await command('GETINFO net/listeners/socks');
        const match = /^net\/listeners\/socks="127\.0\.0\.1:(\d{1,5})"$/.exec(listener);
        const port = Number(match?.[1]);
        if (!(port > 0 && port < 65536)) throw new Error('Unexpected Tor SOCKS listener.');
        return port;
      },
      async bootstrap() {
        const response = await command('GETINFO status/bootstrap-phase status/circuit-established');
        const phase = response.find((line) => line.startsWith('status/bootstrap-phase=')) ?? '';
        const progress = Number(/\bPROGRESS=(\d{1,3})(?=\s|$)/.exec(phase)?.[1]);
        if (!Number.isInteger(progress) || progress > 100) throw new Error('Unexpected Tor bootstrap status.');
        return { progress, circuit: response.includes('status/circuit-established=1') };
      },
    };
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export type TorControl = Awaited<ReturnType<typeof torControl>>;
