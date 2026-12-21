import { session, WebContentsView } from 'electron';
import { randomUUID } from 'node:crypto';
import { onionUrl, permitsOnionUrl } from './tor-address';
import { rendererPreferences, restrictContents, restrictSession } from './security';

const blockedHeaders = new Set(['alt-svc', 'link', 'nel', 'report-to', 'reporting-endpoints', 'refresh', 'x-dns-prefetch-control']);
const staticPolicy = "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; " +
  "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; sandbox";

export class TorView {
  readonly view: WebContentsView;
  private readonly browserSession = session.fromPartition('zovik-tor-' + randomUUID(), { cache: false });
  private origin = '';
  private closed = false;
  private pending = false;
  private cancelled = false;
  private failure = '';
  private disposal?: Promise<void>;

  constructor(private readonly port: number, private readonly healthy: () => boolean, private readonly changed = () => {}, fixture?: string) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Tor SOCKS port.');
    const browserSession = this.browserSession;
    const allows = (url: string) => !this.closed && this.healthy() && (!fixture || url === fixture) && permitsOnionUrl(url) && URL.parse(url)?.origin === this.origin;
    restrictSession(browserSession, allows);
    browserSession.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    browserSession.setSpellCheckerEnabled(false);
    browserSession.webRequest.onBeforeRequest(({ url, method, resourceType }, reply) => {
      reply({ cancel: !allows(url) || (fixture !== undefined && (resourceType !== 'mainFrame' || method !== 'GET')) || !['GET', 'HEAD'].includes(method) || resourceType === 'subFrame' });
    });
    browserSession.webRequest.onBeforeSendHeaders(({ requestHeaders }, reply) => {
      for (const name of Object.keys(requestHeaders)) {
        if (name.toLowerCase() === 'referer') delete requestHeaders[name];
      }
      reply({ requestHeaders });
    });
    browserSession.webRequest.onHeadersReceived((details, reply) => {
      const headers = Object.fromEntries(Object.entries(details.responseHeaders ?? {})
        .filter(([name]) => !blockedHeaders.has(name.toLowerCase())));
      const csp = Object.keys(headers).find((name) => name.toLowerCase() === 'content-security-policy') ?? 'Content-Security-Policy';
      headers[csp] = [...(headers[csp] ?? []), staticPolicy];
      headers['X-DNS-Prefetch-Control'] = ['off'];
      reply({ responseHeaders: headers });
    });
    this.view = new WebContentsView({
      webPreferences: { ...rendererPreferences, session: browserSession, javascript: false, spellcheck: false,
        navigateOnDragDrop: false, safeDialogs: true, devTools: false },
    });
    this.view.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    this.view.webContents.on('select-bluetooth-device', (event, _devices, callback) => {
      event.preventDefault();
      callback('');
    });
    this.view.webContents.on('login', (event, _details, _authInfo, callback) => {
      event.preventDefault();
      callback();
    });
    restrictContents(this.view.webContents, allows);
    const contents = this.view.webContents;
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame) { this.failure = ''; this.changed(); }
    });
    contents.on('did-stop-loading', this.changed);
    contents.on('did-navigate-in-page', this.changed);
    contents.on('page-title-updated', this.changed);
    contents.on('did-fail-load', (_event, code, _reason, _url, mainFrame) => {
      if (mainFrame && code !== -3) {
        this.failure = 'The onion page failed to load through Tor.';
        this.changed();
      }
    });
  }

  get state() {
    const contents = this.view.webContents;
    const valid = !this.closed && !contents.isDestroyed();
    const url = valid && permitsOnionUrl(contents.getURL()) ? contents.getURL() : '';
    const loading = valid && (this.pending || contents.isLoadingMainFrame());
    const history = valid ? contents.navigationHistory : undefined;
    return { url, title: url ? contents.getTitle().trim().slice(0, 100) : '', loading,
      canBack: !loading && history?.canGoBack() === true, canForward: !loading && history?.canGoForward() === true,
      error: this.failure };
  }

  stop() {
    if (this.closed) return;
    this.cancelled = true;
    this.view.webContents.stop();
    this.changed();
  }

  async move(direction: 'back' | 'forward' | 'reload') {
    const contents = this.view.webContents;
    if (this.closed || !this.healthy() || this.pending || contents.isLoadingMainFrame()) return;
    const history = contents.navigationHistory;
    const offset = direction === 'back' ? -1 : direction === 'forward' ? 1 : 0;
    if (!history.canGoToOffset(offset)) return;
    const entry = history.getEntryAtIndex(history.getActiveIndex() + offset);
    if (!entry || !permitsOnionUrl(entry.url)) return;
    const url = onionUrl(entry.url);
    await this.navigate(url, () => {
      if (direction === 'reload') contents.reload();
      else history.goToOffset(offset);
    });
  }

  async open(input: string) {
    const url = onionUrl(input);
    await this.navigate(url, () => this.view.webContents.loadURL(url.href));
  }

  private async navigate(url: URL, navigate: () => void | Promise<void>) {
    if (this.closed || !this.healthy()) throw new Error('The required Tor route is unavailable.');
    if (this.pending || this.view.webContents.isLoadingMainFrame()) throw new Error('Wait for the current navigation.');
    this.cancelled = false;
    this.pending = true;
    this.failure = '';
    this.changed();
    try {
      const browserSession = this.browserSession;
      await browserSession.setProxy({
        mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:' + this.port, proxyBypassRules: '<-loopback>',
      });
      await browserSession.closeAllConnections();
      if (await browserSession.resolveProxy(url.href) !== 'SOCKS5 127.0.0.1:' + this.port || this.closed || !this.healthy()) {
        throw new Error('The required Tor SOCKS route could not be verified.');
      }
      if (this.cancelled) return;
      this.origin = url.origin;
      await navigate();
    } catch (error) {
      if (this.cancelled) return;
      if (!this.closed) this.failure = 'The onion page failed to load through Tor.';
      throw error;
    } finally {
      this.pending = false;
      this.changed();
    }
  }

  dispose() {
    if (this.disposal) return this.disposal;
    this.closed = true;
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close({ waitForBeforeUnload: false });
    this.disposal = Promise.all([
      this.browserSession.closeAllConnections(), this.browserSession.clearData(),
      this.browserSession.clearCache(), this.browserSession.clearAuthCache(),
    ]).then(() => undefined);
    return this.disposal;
  }
}
