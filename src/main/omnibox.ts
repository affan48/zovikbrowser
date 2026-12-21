
import { engines } from '../shared/browser';
import type { Engine, NavigationError } from '../shared/browser';
import { permitsWebsiteUrl, websiteUrl } from './navigation';

export function isAddress(input: string) {
  const explicitScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(input) ||
    /^(?:https?|about|blob|chrome(?:-extension)?|data|devtools|file|ftp|javascript|mailto|ms-[\w-]+|tel|view-source|wss?):/i.test(input);
  const host = input.split(/[/?#]/, 1)[0];
  const looksLikeHost = !/\s/u.test(input) && (
    /^localhost(?::\d+)?$/i.test(host) || /^\[[\da-f:.]+\](?::\d+)?$/i.test(host) ||
    /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+\.?(?::\d+)?$/u.test(host) ||
    /^onion\.?$/i.test(host) || host.includes('@') || host.includes('\\')
  );
  return explicitScheme || looksLikeHost || input.startsWith('//') || /^[a-z]:[\\/]/i.test(input);
}

export function ensureSearchIsNotOnion(input: string) {
  const normalized = input.normalize('NFKC').replace(/[\u3002\uFF61]/g, '.');
  if (/\.onion(?![\p{L}\p{N}-])/iu.test(normalized)) {
    throw new Error('Onion addresses require an isolated Tor workspace.');
  }
}

export function resolveAddress(address: string, engine: Engine, searchOrigin = process.env.ZOVIK_SEARCH_ORIGIN): URL {
  const input = address.trim();
  if (!input || input.length > 4096) throw new Error('Enter a website address or search query.');
  if (isAddress(input)) {
    if (/^https?:/i.test(input) && !/^https?:\/\/[^/]/i.test(input)) throw new Error('Enter a complete HTTP or HTTPS address.');
    return websiteUrl(input, true);
  }

  ensureSearchIsNotOnion(input);
  if (engine === 'branded') throw new Error('Open ZOVIK Search in the browser shell.');
  const selection = engines[engine];
  if (engine === 'zovik' && input.length > 512) throw new Error('Enter a query of 512 characters or fewer.');
  const url = engine === 'zovik' ? zovikEndpoint(searchOrigin) : new URL(selection.url);
  if (engine === 'zovik') url.hash = new URLSearchParams({ q: input }).toString();
  else url.searchParams.set(selection.query, input);
  return url;
}

export function zovikEndpoint(configured?: string): URL {
  if (!configured) return new URL(engines.zovik.url);
  const origin = URL.parse(configured);
  if (!origin || origin.protocol !== 'https:' || origin.username || origin.password ||
      origin.pathname !== '/' || origin.search || origin.hash || !permitsWebsiteUrl(origin.href)) {
    throw new Error('ZOVIK Search requires a valid HTTPS service origin.');
  }
  return new URL('/search', origin);
}

export function navigationError(description: string, address = ''): NavigationError {
  const url = URL.parse(address);
  if (url?.origin === new URL(engines.zovik.url).origin &&
      ['ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_RESET', 'ERR_ZOVIK_SEARCH_UNAVAILABLE'].includes(description)) {
    return { title: 'ZOVIK Search is offline', message: 'This tab will reconnect when ZOVIK Search is ready. You can also reload to retry now.', code: description, retry: true };
  }
  const code = /^[A-Z_0-9]{1,80}$/.test(description) ? description : 'ERR_LOAD_FAILED';
  if (code.startsWith('ERR_CERT') || code.includes('SSL')) {
    return { title: 'A secure connection could not be made', message: 'Chromium rejected the certificate or TLS connection. Check the address, your system clock, and the network.', code, retry: true };
  }
  if (code === 'ERR_NAME_NOT_RESOLVED') {
    return { title: 'This address could not be found', message: 'Check the spelling or try again when your DNS connection is available.', code, retry: true };
  }
  if (code === 'ERR_CONNECTION_REFUSED' || code === 'ERR_CONNECTION_TIMED_OUT' || code === 'ERR_INTERNET_DISCONNECTED') {
    return { title: 'This site could not be reached', message: 'Check your network connection and whether the website is available.', code, retry: true };
  }
  return { title: 'This page could not be loaded', message: 'Check the address or try loading the page again.', code, retry: true };
}
