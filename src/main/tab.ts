
import { WebContentsView } from 'electron';
import type { Input, NavigationEntry, Session } from 'electron';
import type { Engine, NavigationError, TabState } from '../shared/browser';
import { favicon } from './favicons';
import { permitsWebsiteUrl } from './navigation';
import { navigationError, resolveAddress } from './omnibox';
import { rendererPreferences, restrictContents } from './security';
import { localSearchOrigin } from './search-service';
import type { SearchReadiness } from './search-service';

export interface TabSnapshot {
  url: string;
  entries: NavigationEntry[];
  index: number;
}

const blocked: NavigationError = {
  title: 'Navigation blocked', message: 'This destination is outside the web navigation policy. Onion sites require the Tor workspace, which is unavailable.',
  code: 'ERR_NAVIGATION_POLICY', retry: false,
};

export class Tab {
  private native?: { view: WebContentsView; contents: Electron.WebContents };
  private suspendedSnapshot?: TabSnapshot;
  private interacted = false;
  private faviconRequest = '';
  lastSelected = Date.now();

  get currentView() { return this.native?.view; }
  get view() { return this.getNative().view; }
  get contents() { return this.getNative().contents; }
  state: TabState;
  private generation = 0;
  private onHome = false;

  constructor(id: number, private readonly session: Session, private readonly changed: () => void,
              private readonly onKey: (event: Electron.Event, input: Input) => void, private readonly cacheIcons = false,
              private readonly onContextMenu?: (contents: Electron.WebContents, params: Electron.ContextMenuParams) => void,
              private readonly onPopupBlocked?: () => void, private readonly search?: SearchReadiness) {
    this.state = { id, suspended: false, url: '', title: 'New tab', favicon: '', loading: false, error: null, canBack: false, canForward: false };
  }

  private getNative() {
    if (this.native) return this.native;
    const view = new WebContentsView({ webPreferences: { ...rendererPreferences, session: this.session, backgroundThrottling: true } });
    view.setVisible(false);
    const contents = view.webContents;
    this.native = { view, contents };
    restrictContents(contents, permitsWebsiteUrl, this.onPopupBlocked);
    if (this.onContextMenu) contents.on('context-menu', (_event, params) => this.onContextMenu?.(contents, params));
    contents.on('before-input-event', (event, input) => {
      this.onKey(event, input);
      if (!event.defaultPrevented && input.type === 'keyDown') this.interacted = true;
    });
    contents.on('before-mouse-event', (_event, input) => { if (input.type === 'mouseDown') this.interacted = true; });

    contents.on('did-start-navigation', (event) => {
      if (this.onHome || !event.isMainFrame || !permitsWebsiteUrl(event.url)) return;
      if (event.isSameDocument) this.update({ url: event.url });
      else {
        this.interacted = false;
        this.faviconRequest = '';
        this.update({ url: event.url, error: null, loading: true, favicon: '' });
      }
    });
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame && !permitsWebsiteUrl(event.url)) this.fail(blocked);
    });
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame && !permitsWebsiteUrl(event.url)) this.fail(blocked);
    });
    contents.on('did-redirect-navigation', (event) => {
      if (!this.onHome && event.isMainFrame && permitsWebsiteUrl(event.url)) this.update({ url: event.url });
    });
    contents.on('did-navigate', (_event, url) => {
      if (!this.onHome && permitsWebsiteUrl(url)) this.update({ url, title: new URL(url).hostname });
    });
    contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
      if (!this.onHome && mainFrame && permitsWebsiteUrl(url)) this.update({ url });
    });
    contents.on('did-stop-loading', () => {
      if (!contents.isLoadingMainFrame()) this.update({ loading: false });
    });
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      if (mainFrame && code !== -3 && url === this.state.url && !this.state.error) this.failLoad(description, url);
    });
    contents.on('render-process-gone', () => this.fail({
      title: 'This tab stopped responding', message: 'The website renderer exited. Reload to start it again.', code: 'ERR_RENDERER_GONE', retry: true,
    }));
    contents.on('page-title-updated', (_event, title) => {
      const url = contents.getURL();
      if (permitsWebsiteUrl(url) && this.state.url === url && !this.state.error) this.update({ title: title.trim().slice(0, 180) || new URL(url).hostname });
    });
    contents.on('page-favicon-updated', (_event, urls) => void this.readFavicon(contents.getURL(), urls));
    contents.on('did-finish-load', () => {
      const page = contents.getURL();
      if (this.onHome || this.state.error || !permitsWebsiteUrl(page)) return;
      const title = contents.getTitle().trim().slice(0, 180);
      if (title) this.update({ title });
      // Chromium may omit the favicon event when a page reuses cached metadata.
      void contents.executeJavaScriptInIsolatedWorld(1, [{
        code: 'Array.from(document.querySelectorAll("link[rel~=icon]")).slice(0, 8).map(link => link.href)',
      }]).then((icons: unknown) => {
        if (Array.isArray(icons)) return this.readFavicon(page, icons.filter((icon): icon is string => typeof icon === 'string'));
      }).catch(() => {});
    });
    return this.native;
  }

  async eligible(manual: boolean) {
    const contents = this.native?.contents;
    if (!contents || contents.isDestroyed() || !this.state.url || this.state.error || this.state.loading ||
        contents.isCurrentlyAudible() || contents.isLoading() || (!manual && this.interacted)) return false;
    // Unknown frame state, embedded media and form activity keep a renderer live.
    const activity = 'document.readyState === "complete" && !document.querySelector("iframe, frame, audio, video, form, [contenteditable]:not([contenteditable=false])")';
    const noScripts = ' && !document.querySelector("script") && !performance.getEntriesByType("resource").some(entry => entry.initiatorType === "script")';
    const check = contents.executeJavaScriptInIsolatedWorld(1, [{
      code: activity + (manual ? '' : noScripts),
    }]).catch(() => false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const isStatic = await Promise.race([check, new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 600); })]);
      return isStatic === true && this.native?.contents === contents && !contents.isDestroyed() &&
        !contents.isCurrentlyAudible() && !contents.isLoading() && (manual || !this.interacted);
    } finally { clearTimeout(timer); }
  }

  suspend() {
    this.suspendedSnapshot = this.snapshot();
    this.state = { ...this.state, suspended: true };
    const closing = this.release();
    this.changed();
    return closing;
  }

  queueRestore(url: string, pinned: boolean, group?: string) {
    if (url) this.suspendedSnapshot = { url, entries: [], index: 0 };
    this.state = { ...this.state, url, pinned, group, suspended: Boolean(url),
      title: url ? new URL(url).hostname : this.state.title };
  }

  async resume(engine: Engine) {
    const saved = this.suspendedSnapshot;
    if (!saved) return;
    this.suspendedSnapshot = undefined;
    this.state = { ...this.state, suspended: false, loading: true };
    await this.restore(saved, engine);
  }

  release() {
    this.generation += 1;
    const contents = this.native?.contents;
    this.native = undefined;
    if (!contents || contents.isDestroyed()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      contents.once('destroyed', () => { contents.removeAllListeners(); resolve(); });
      contents.close({ waitForBeforeUnload: false });
    });
  }

  private async readFavicon(page: string, urls: string[]) {
    const contents = this.native?.contents;
    if (!contents || this.onHome || contents.isDestroyed() || contents.getURL() !== page) return;
    const request = JSON.stringify([page, ...urls.slice(0, 8)]);
    if (!urls.length || this.faviconRequest === request) return;
    this.faviconRequest = request;
    const icon = await favicon(contents, page, urls.slice(0, 8), this.cacheIcons);
    if (icon && !contents.isDestroyed() && this.native?.contents === contents && contents.getURL() === page && this.state.url === page && !this.state.error) {
      this.update({ favicon: icon });
    }
  }

  private update(change: Partial<TabState>) {
    const contents = this.native?.contents;
    const history = contents && !contents.isDestroyed() ? contents.navigationHistory : undefined;
    const next = { ...this.state, ...change, canBack: this.onHome ? Boolean(contents && permitsWebsiteUrl(contents.getURL())) : history?.canGoBack() ?? false,
      canForward: !this.onHome && (history?.canGoForward() ?? false) };
    if ((Object.keys(next) as (keyof TabState)[]).every((key) => next[key] === this.state[key])) return;
    this.state = next;
    this.changed();
  }

  private fail(error: NavigationError) {
    this.update({ error, loading: false, title: 'Page unavailable', favicon: '' });
  }

  private failLoad(code: string, url: string) {
    if (URL.parse(url)?.origin === localSearchOrigin && ['ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_RESET'].includes(code)) {
      this.search?.reportConnectionLost();
    }
    this.fail(navigationError(code, url));
  }

  private async waitForSearch(url: string, generation: number) {
    if (!this.search || URL.parse(url)?.origin !== localSearchOrigin || this.search.isReady) return true;
    const ready = await this.search.waitUntilReady();
    if (generation !== this.generation || this.state.url !== url) return false;
    if (ready) return true;
    this.fail(navigationError('ERR_ZOVIK_SEARCH_UNAVAILABLE', url));
    return false;
  }

  reconnectSearch() {
    const { url, error } = this.state;
    if (URL.parse(url)?.origin !== localSearchOrigin || !error ||
        !['ERR_ZOVIK_SEARCH_UNAVAILABLE', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_RESET'].includes(error.code)) return;
    void this.navigate(url, 'zovik');
  }

  async navigate(address: string, engine: Engine, searchOrigin?: string) {
    this.onHome = false;
    this.state.searchQuery = undefined;
    const generation = ++this.generation;
    let url: URL;
    try {
      url = resolveAddress(address, engine, searchOrigin);
    } catch (error) {
      this.native?.contents.stop();
      this.fail({
        title: 'Navigation stopped', message: error instanceof Error ? error.message : 'Enter a valid address.',
        code: blocked.code, retry: false,
      });
      return;
    }
    this.suspendedSnapshot = undefined;
    this.getNative();
    this.update({ url: url.href, suspended: false, error: null, loading: true });
    try {
      if (this.search && url.origin === localSearchOrigin && !await this.waitForSearch(url.href, generation)) return;
      if (generation !== this.generation || !this.native) return;
      await this.contents.loadURL(url.href);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (generation === this.generation && this.native && !this.native.contents.isDestroyed() && !this.state.error) {
        if (code === 'ERR_ABORTED') this.restoreCurrent();
        else this.failLoad(code, url.href);
      }
    }
  }

  private restoreCurrent() {
    const url = this.native?.contents.getURL() ?? '';
    if (!this.onHome && permitsWebsiteUrl(url)) this.update({ url, title: this.contents.getTitle().slice(0, 180), error: null, loading: false });
    else this.update({ url: '', title: 'New tab', favicon: '', error: null, loading: false });
  }

  stop() {
    this.generation += 1;
    this.native?.contents.stop();
    this.restoreCurrent();
  }

  home(searchQuery?: string) {
    this.generation += 1;
    this.onHome = true;
    this.native?.contents.stop();
    this.update({ searchQuery, url: '', title: searchQuery === undefined ? 'New tab' : 'ZOVIK Search',
      favicon: '', error: null, loading: false });
  }

  move(direction: 'back' | 'forward') {
    if (this.onHome) {
      if (direction === 'back') {
        this.onHome = false;
        this.state.searchQuery = undefined;
        this.restoreCurrent();
      }
      return;
    }
    const history = this.native?.contents.navigationHistory;
    if (!history) return;
    const index = history.getActiveIndex() + (direction === 'back' ? -1 : 1);
    const entry = history.getEntryAtIndex(index);
    if (entry && permitsWebsiteUrl(entry.url)) history.goToIndex(index);
  }

  snapshot(): TabSnapshot {
    if (this.suspendedSnapshot) return this.suspendedSnapshot;
    if (this.onHome || !this.native) return { url: '', entries: [], index: 0 };
    const history = this.contents.navigationHistory;
    const entries = history.getAllEntries();
    const index = history.getActiveIndex();
    if (entries.some((entry) => !permitsWebsiteUrl(entry.url))) return { url: this.state.url, entries: [], index: 0 };
    return { url: this.state.url, entries: entries.map(({ url, title }) => ({ url, title })), index };
  }

  async restore(snapshot: TabSnapshot, engine: Engine) {
    const current = snapshot.entries[snapshot.index];
    if (!current) {
      if (permitsWebsiteUrl(snapshot.url)) await this.navigate(snapshot.url, engine);
      return;
    }
    this.getNative();
    const generation = ++this.generation;
    this.update({ url: current.url, error: null, loading: true });
    try {
      if (this.search && URL.parse(current.url)?.origin === localSearchOrigin && !await this.waitForSearch(current.url, generation)) return;
      if (generation !== this.generation) return;
      await this.contents.navigationHistory.restore({ entries: snapshot.entries, index: snapshot.index });
    } catch {
      if (generation === this.generation && this.native && !this.native.contents.isDestroyed() && !this.state.error && this.state.url === current.url) {
        this.fail(navigationError('ERR_RESTORE_FAILED'));
      }
    }
  }
}
