const trackers = ['doubleclick.net', 'google-analytics.com', 'googlesyndication.com', 'connect.facebook.net'];

export function trackerHost(address: string) {
  const host = URL.parse(address)?.hostname.replace(/\.$/, '');
  return Boolean(host && trackers.some(name => host === name || host.endsWith('.' + name)));
}

export function crossHost(details: { url: string; webContents?: { getURL(): string } }) {
  try {
    const top = URL.parse(details.webContents?.getURL() ?? '')?.hostname;
    return !top || top !== URL.parse(details.url)?.hostname;
  } catch { return true; }
}
