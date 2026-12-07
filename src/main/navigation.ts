export function websiteUrl(address: unknown, allowBareHost = false): URL {
  if (typeof address !== 'string' || address.length > 4096 || /[\s\\]/u.test(address.trim())) {
    throw new Error('Enter a valid website address.');
  }

  const input = address.trim();
  if (!input || input.startsWith('/') || input.startsWith('?') || input.startsWith('#')) {
    throw new Error('Enter a valid website address.');
  }

  const bareHost = !/^[a-z][a-z\d+.-]*:/i.test(input) ||
    /^(?:localhost|[^/:]+\.[^/:]+):\d+(?:[/?#]|$)/i.test(input);
  const url = URL.parse(allowBareHost && bareHost ? 'https://' + input : input);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Enter an HTTP or HTTPS address without credentials.');
  }

  if (url.hostname.replace(/\.$/, '').endsWith('.onion') ||
      url.hostname.replace(/\.$/, '') === 'onion') {
    throw new Error('Onion addresses require the Tor workspace.');
  }
  return url;
}

export function permitsWebsiteUrl(address: string): boolean {
  try {
    websiteUrl(address);
    return true;
  } catch {
    return false;
  }
}

