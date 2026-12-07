
import { WebContentsView } from 'electron';
import type { Input, NavigationEntry, Session } from 'electron';
import type { Engine, NavigationError, TabState } from '../shared/browser';
import { favicon } from './favicons';
import { permitsWebsiteUrl } from './navigation';
import { navigationError, resolveAddress } from './omnibox';
import { rendererPreferences, restrictContents } from './security';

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
  readonly view: WebContentsView;
  readonly contents: Electron.WebContents;
  state: TabState;
  private generation = 0;
  private onHome = false;

  constructor(id: number, session: Session, private readonly changed: () => void, onKey: (event: Electron.Event, input: Input) => void) {
    this.state = { id, url: '', title: 'New tab', favicon: '', loading: false, error: null, canBack: false, canForward: false };
    this.view = new WebContentsView({ webPreferences: { ...rendererPreferences, session } });
    this.view.setVisible(false);
    const contents = this.contents = this.view.webContents;
    restrictContents(contents, permitsWebsiteUrl);
    contents.on('before-input-event', onKey);

    contents.on('did-start-navigation', (event) => {
      if (this.onHome || !event.isMainFrame || !permitsWebsiteUrl(event.url)) return;
      if (event.isSameDocument) this.update({ url: event.url });
      else this.update({ url: event.url, error: null, loading: true, favicon: '' });
    });
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame && !permitsWebsiteUrl(event.url)) this.fail(blocked);
    });
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame && !permitsWebsiteUrl(event.url)) this.fail(blocked);
    });
    contents.on('did-redirect-navigation', (event) => {
      if (event.isMainFrame && permitsWebsiteUrl(event.url)) this.update({ url: event.url });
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
      if (mainFrame && code !== -3 && url === this.state.url && !this.state.error) this.fail(navigationError(description, url));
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
  }

  private async readFavicon(page: string, urls: string[]) {
    const contents = this.contents;
    if (this.onHome || contents.isDestroyed() || contents.getURL() !== page) return;
    const icon = await favicon(contents, page, urls.slice(0, 8));
    if (icon && !contents.isDestroyed() && contents.getURL() === page && this.state.url === page && !this.state.error) {
      this.update({ favicon: icon });
    }
  }

  private update(change: Partial<TabState>) {
    if (this.contents.isDestroyed()) return;
    const history = this.contents.navigationHistory;
    this.state = { ...this.state, ...change, canBack: this.onHome ? permitsWebsiteUrl(this.contents.getURL()) : history.canGoBack(), canForward: !this.onHome && history.canGoForward() };
    this.changed();
  }

  private fail(error: NavigationError) {
    this.update({ error, loading: false, title: 'Page unavailable', favicon: '' });
  }

  async navigate(address: string, engine: Engine) {
    this.onHome = false;
    const generation = ++this.generation;
    let url: URL;
    try {
      url = resolveAddress(address, engine);
    } catch (error) {
      this.contents.stop();
      this.fail({
        title: 'Navigation stopped', message: error instanceof Error ? error.message : 'Enter a valid address.',
        code: blocked.code, retry: false,
      });
      return;
    }
    this.update({ url: url.href, error: null, loading: true });
    try {
      await this.contents.loadURL(url.href);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (generation === this.generation && !this.contents.isDestroyed() && !this.state.error) {
        if (code === 'ERR_ABORTED') this.restoreCurrent();
        else this.fail(navigationError(code, url.href));
      }
    }
  }

  private restoreCurrent() {
    const url = this.contents.getURL();
    if (!this.onHome && permitsWebsiteUrl(url)) this.update({ url, title: this.contents.getTitle().slice(0, 180), error: null, loading: false });
    else this.update({ url: '', title: 'New tab', favicon: '', error: null, loading: false });
  }

  stop() {
    this.generation += 1;
    this.contents.stop();
    this.restoreCurrent();
  }

  home() {
    this.generation += 1;
    this.onHome = true;
    this.contents.stop();
    this.update({ url: '', title: 'New tab', favicon: '', error: null, loading: false });
  }

  move(direction: 'back' | 'forward') {
    if (this.onHome) {
      if (direction === 'back') {
        this.onHome = false;
        this.restoreCurrent();
      }
      return;
    }
    const history = this.contents.navigationHistory;
    const index = history.getActiveIndex() + (direction === 'back' ? -1 : 1);
    const entry = history.getEntryAtIndex(index);
    if (entry && permitsWebsiteUrl(entry.url)) history.goToIndex(index);
  }

  snapshot(): TabSnapshot {
    if (this.onHome) return { url: '', entries: [], index: 0 };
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
    this.update({ url: current.url, error: null, loading: true });
    try {
      await this.contents.navigationHistory.restore({ entries: snapshot.entries, index: snapshot.index });
    } catch {
      if (!this.contents.isDestroyed() && !this.state.error && this.state.url === current.url) this.fail(navigationError('ERR_RESTORE_FAILED'));
    }
  }
}
