import { timingSafeEqual } from 'node:crypto';
import { sha3_256 } from 'js-sha3';

const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';

export function onionUrl(input: string): URL {
  const text = input.trim();
  if (!text || text.length > 4096 || /[\s\\]/u.test(text)) throw new Error('Enter a valid v3 onion address.');
  const address = URL.parse(/^[a-z]+:/i.test(text) ? text : 'http://' + text);
  const match = address && /^([a-z2-7]{56})\.onion$/.exec(address.hostname);
  if (!address || !match || !['http:', 'https:'].includes(address.protocol) || address.port ||
      address.username || address.password) {
    throw new Error('Enter a v3 onion address using the standard HTTP or HTTPS port.');
  }
  let buffer = 0;
  let bits = 0;
  const bytes: number[] = [];
  for (const character of match[1]) {
    buffer = (buffer << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
  }
  const decoded = Buffer.from(bytes);
  const version = decoded[34];
  const checksum = Buffer.from(sha3_256.arrayBuffer(Buffer.concat([
    Buffer.from('.onion checksum'), decoded.subarray(0, 32), Buffer.from([version]),
  ]))).subarray(0, 2);
  if (version !== 3 || !timingSafeEqual(checksum, decoded.subarray(32, 34))) {
    throw new Error('The v3 onion address checksum is invalid.');
  }
  return address;
}

export function permitsOnionUrl(address: string): boolean {
  if (!/^https?:\/\//i.test(address)) return false;
  try { onionUrl(address); return true; }
  catch { return false; }
}
