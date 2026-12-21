
import { app, BrowserWindow, dialog, Menu, session, shell as systemShell } from 'electron';
import type { IpcMainInvokeEvent, Input } from 'electron';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { engines, maxSearchPage, maxTorTabs } from '../shared/browser';
import type { BrowserState, Command, Panel, ShieldState } from '../shared/browser';
import { validateCommand } from './commands';
import { siteBounds } from './layout';
import { permissionOrigin } from './permissions';
import { createPreferences, maxShortcuts, shortcut } from './preferences';
import { allowShellAsset, rendererPreferences, restrictContents, restrictSession } from './security';
import { crossHost, trackerHost } from './request-policy';
import { Tab } from './tab';
import { Workspace } from './workspace';
import { availableResources, excluded, settings } from './performance';
import type { PerformanceMetrics } from '../shared/browser';
import { isAddress, zovikEndpoint } from './omnibox';
import { searchHealth, localSearchOrigin } from './search-service';
import type { SearchReadiness } from './search-service';
import { readBounded, validateSearchQuery } from './branded-search';
import { Extensions, reviewExtension } from './extensions';
import type { BrowserData } from './browser-data';
import type { SearchProvider } from './branded-search';
import { LoginVault } from './logins';
import type { Profiles } from './profiles';
import { Updates } from './updates';
import { Permissions } from './permissions';
import type { DownloadGate } from './downloads';
import { Downloads } from './downloads';
import { TorDaemonManager } from './tor';
import { personalTor } from './edition';
import { findPageDeployment, requirePersonalContainment } from './tor-deployment';
import { torBundleName } from './tor-bundle';
import { openWorkerPage } from './tor-worker-client';
import type { WorkerPage } from './tor-worker-client';
import { onionUrl } from './tor-address';
import { defenderScanner } from './scanner';
import type { Scanner } from './scanner';
import { permitsWebsiteUrl } from './navigation';
import { clearFaviconCache } from './favicons';

const shellPath = join(__dirname, '../../dist/index.html');
const shellUrl = pathToFileURL(shellPath).href;
const maxTabs = 48;

export class WindowGroup {
  readonly normal = new Map<BrowserWindow, () => void>();
  readonly updates = new Updates(() => { for (const refresh of this.normal.values()) refresh(); });
  readonly gates = new Set<DownloadGate>();
  readonly permissions = new Permissions();
  readonly certificates = new Map<string, NonNullable<ShieldState['certificate']>>();
  readonly preferences = createPreferences(join(app.getPath('userData'), 'preferences.json'));
  downloads?: Downloads;
  extensions?: Extensions;
  readonly vault = new LoginVault(app.getPath('userData'));
  constructor(readonly open: (privateOnly: boolean) => Promise<void>, readonly profiles?: Profiles) {}

  focusNormal() {
    const first = this.normal.keys().next().value;
    if (!first || first.isDestroyed()) return this.open(false);
    if (first.isMinimized()) first.restore();
    first.focus();
  }
}

export async function createBrowserWindow(show: boolean, provider?: SearchProvider, data?: BrowserData, scanner?: Scanner, search?: SearchReadiness, group?: WindowGroup, privateOnly = false) {
  if (privateOnly && (data || provider || !group)) throw new Error('Private windows require isolated services.');
  const shared = privateOnly ? undefined : group;
  const primary = !shared?.normal.size;
  const chromeSession = session.fromPartition('zovik-chrome-' + crypto.randomUUID(), { cache: false });
  restrictSession(chromeSession, (url) => allowShellAsset(dirname(shellPath), url));
  const preferences = shared?.preferences ?? createPreferences(join(app.getPath('userData'), 'preferences.json'), Boolean(provider), privateOnly);
  const requests = new Map<string, { controller: AbortController; tab: Tab; query: string }>();
  let downloadManager: Downloads | undefined;
  const accept: DownloadGate = (item, source) => {
    const policy = preferences.get().protection;
    return policy !== 'maximum' && workspace === normal && normal.active?.currentView?.webContents === source &&
      (policy !== 'enhanced' || item.getURLChain().every((address) => URL.parse(address)?.protocol === 'https:')) &&
      downloadManager?.accept(item, source) === true;
  };
  const normal: Workspace = new Workspace(privateOnly, shared
    ? (item, source) => [...shared.gates].some((gate) => gate(item, source))
    : accept, shared?.permissions);
  const securityEvents: ShieldState['events'] = [];
  const certificates = shared?.certificates ?? new Map<string, NonNullable<ShieldState['certificate']>>();
  normal.browserSession.setCertificateVerifyProc((request, callback) => {
    callback(-3);
    if (!request.certificate) return;
    certificates.delete(request.hostname);
    certificates.set(request.hostname, { issuer: request.certificate.issuerName?.slice(0, 120) ?? '',
      expires: request.certificate.validExpiry, verification: request.verificationResult });
    if (certificates.size > 64) {
      const first = certificates.keys().next().value;
      if (first) certificates.delete(first);
    }
  });
  const extensions = data ? shared?.extensions ?? new Extensions(join(app.getPath('userData'), 'extensions.json'), normal.browserSession) : undefined;
  let extensionBusy = false;
  let clearingSiteData = false;
  let performanceMetrics: PerformanceMetrics | null = null;
  let notify: ReturnType<typeof setTimeout> | undefined;
  let resourcePass = false;
  let tick = 0;
  const owners = () => temporary ? [normal, temporary] : [normal];
  const searchOrigin = () => preferences.get().searchOrigin || process.env.ZOVIK_SEARCH_ORIGIN;
  function attachSearchPolicy(owner: Workspace) {
    owner.browserSession.webRequest.onHeadersReceived((details, reply) => {
      const headers = details.responseHeaders;
      if (!headers || preferences.get().protection !== 'maximum') return reply({});
      if (details.resourceType !== 'mainFrame' && crossHost(details)) {
        for (const name of Object.keys(headers)) if (name.toLowerCase() === 'set-cookie') delete headers[name];
      }
      if (['mainFrame', 'subFrame'].includes(details.resourceType) && URL.parse(details.url)?.origin !== getSearchOrigin()) {
        const key = Object.keys(headers).find(name => name.toLowerCase() === 'content-security-policy') ?? 'Content-Security-Policy';
        headers[key] = [...(headers[key] ?? []), "script-src 'none'; object-src 'none'; worker-src 'none'"];
      }
      reply({ responseHeaders: headers });
    });
    owner.browserSession.webRequest.onBeforeSendHeaders((details, reply) => {
      if (details.resourceType !== 'mainFrame' && preferences.get().protection !== 'standard') {
        if (trackerHost(details.url)) return reply({ cancel: true });
        if (preferences.get().protection === 'maximum' && crossHost(details)) {
          for (const key of Object.keys(details.requestHeaders)) if (key.toLowerCase() === 'cookie') delete details.requestHeaders[key];
        }
      }
      const target = URL.parse(details.url);
      if (target?.pathname === '/api/search') {
        const headers = details.requestHeaders;
        for (const name of Object.keys(headers)) if (name.toLowerCase() === 'x-zovik-normal-cache') delete headers[name];
        if (!owner.temporary && target.origin === getSearchOrigin()) headers['X-Zovik-Normal-Cache'] = '1';
      }
      reply({ requestHeaders: details.requestHeaders });
    });
  }
  function getSearchOrigin() {
    try { return zovikEndpoint(searchOrigin()).origin; } catch { return localSearchOrigin; }
  }
  attachSearchPolicy(normal);
  let temporary: Workspace | undefined;
  let workspace: Workspace = normal;
  let nextId = 1;
  let mounted: Tab | undefined;
  let mountedBounds: Electron.Rectangle | undefined;
  let mountedVisible = false;
  let panel: Panel | null = null;
  let suggestionRows = 0;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let savedWindow = '';
  let readyToSave = false;

  function saveNormalWindow() {
    if (!data || !readyToSave || (shared && shared.normal.keys().next().value !== window)) return;
    const tabs = normal.tabs.map((tab) => {
      const url = URL.parse(tab.state.url);
      if (url) { url.search = ''; url.hash = ''; }
      return { url: url?.href ?? '', pinned: Boolean(tab.state.pinned), group: tab.state.group };
    });
    const active = normal.tabs.findIndex((tab) => tab.state.id === normal.activeId);
    const snapshot = JSON.stringify([tabs, active]);
    if (snapshot === savedWindow) return;
    try {
      data.saveWindow(tabs, active);
      savedWindow = snapshot;
    } catch (error) { console.error('Could not save normal tabs.', error); }
  }
  let persistedSites = data?.frequent() ?? [];
  const recentSites = new Map<string, { name: string; url: string; visits: number }>();
  const lastVisit = new WeakMap<Tab, string>();
  const lastSearch = new WeakMap<Tab, string>();
  const lastError = new WeakMap<Tab, string>();
  const providerOrigins = new Set(Object.values(engines).flatMap((engine) => {
    const origin = URL.parse(engine.url)?.origin;
    return origin ? [origin] : [];
  }));
  let closing = false;

  const window = new BrowserWindow({
    title: 'ZOVIK Browser', width: 1180, height: 780, minWidth: 660, minHeight: 440, frame: false,
    backgroundColor: '#101216', autoHideMenuBar: true, show: false,
    webPreferences: { ...rendererPreferences, session: chromeSession, preload: join(__dirname, '../preload/index.js') },
  });
  if (shared) {
    shared.normal.set(window, changed);
    shared.gates.add(accept);
    shared.extensions = extensions;
  }
  if (data) downloadManager = shared?.downloads ?? new Downloads(join(app.getPath('userData'), 'quarantine'), data, scanner ?? defenderScanner(),
    shared ? () => { for (const refresh of shared.normal.values()) refresh(); } : changed);
  if (shared) shared.downloads = downloadManager;
  window.removeMenu();
  const shell = window.webContents;
  const ipcMain = shell.ipc;
  const torAvailable = !privateOnly && (!app.isPackaged || personalTor);
  const torRoot = personalTor ? process.resourcesPath : join(app.getAppPath(), '.runtime');
  let consentPending = false;
  let torEpoch = 0;
  const tor = new TorDaemonManager(join(torRoot, 'tor-bundle', torBundleName),
    join(app.getPath('userData'), 'tor-ephemeral'), changed);
  const torTabs = new Map<number, WorkerPage | null>();
  let torActiveId = 0;
  let nextTorId = 1;
  const startingTor = new Set<number>();
  let mountedTor: WorkerPage | null = null;
  let wasTor = false;
  let torDisposal = Promise.resolve();

  function releaseTorView(id: number) {
    const tab = torTabs.get(id);
    torTabs.delete(id);
    if (!tab) return torDisposal;
    if (mountedTor === tab) {
      mountedTor = null;
    }
    const cleanup = tab.dispose();
    torDisposal = Promise.allSettled([torDisposal, cleanup]).then((results) => {
      if (results.some((result) => result.status === 'rejected')) console.error('Tor tab cleanup did not finish.');
    });
    return torDisposal;
  }

  async function disconnectTor() {
    torEpoch++;
    const cleanups = [...torTabs.keys()].map(releaseTorView);
    torActiveId = 0;
    await Promise.all([...cleanups, torDisposal, tor.stop()]);
  }

  function addTorTab() {
    if (torTabs.size >= maxTorTabs) return;
    torActiveId = nextTorId++;
    torTabs.set(torActiveId, null);
  }

  restrictContents(shell, () => false);
  shell.on('before-input-event', onKey);
  shell.on('context-menu', (_event, params) => {
    if (workspace.temporary || !params.isEditable || !params.misspelledWord || !params.dictionarySuggestions.length) return;
    Menu.buildFromTemplate(params.dictionarySuggestions.slice(0, 6).map((suggestion) => ({
      label: suggestion,
      click: () => { if (!closing && !workspace.temporary) shell.replaceMisspelling(suggestion); },
    }))).popup({ window });
  });

  function recordSecurity(message: string) {
    if (workspace.temporary) return;
    if (securityEvents[0]?.message === message && Date.now() - securityEvents[0].time < 1000) return;
    securityEvents.unshift({ time: Date.now(), message });
    if (securityEvents.length > 40) securityEvents.pop();
  }

  function shieldState(): ShieldState {
    const tab = workspace.active;
    const url = URL.parse(tab?.state.url ?? '');
    const committed = tab && !tab.state.loading && tab.currentView?.webContents.getURL() === tab.state.url;
    return {
      siteOrigin: committed ? url?.origin : undefined,
      connection: tab?.state.error ? 'blocked' : committed && url?.protocol === 'https:' ? 'https'
        : committed && url?.protocol === 'http:' ? 'http' : 'none',
      certificate: !workspace.temporary && committed && url?.protocol === 'https:' ? certificates.get(url.hostname) : undefined,
      events: workspace.temporary ? [] : [...securityEvents],
      scanner: !workspace.temporary && downloadManager?.scanner.available ? 'available' : 'unavailable',
    };
  }

  function offerLinkDownload(contents: Electron.WebContents, params: Electron.ContextMenuParams) {
    const url = params.linkURL;
    if (!downloadManager || workspace.temporary || preferences.get().protection === 'maximum' ||
        !permitsWebsiteUrl(url) || (preferences.get().protection === 'enhanced' && !url.startsWith('https://'))) return;
    Menu.buildFromTemplate([{ label: 'Download link to quarantine', click: () => {
      void (async () => {
        const confirmation = await dialog.showMessageBox(window, {
          type: 'question', message: 'Download to quarantine?',
          detail: 'Source: ' + new URL(url).origin, buttons: ['Cancel', 'Download'], defaultId: 0, cancelId: 0,
        });
        if (confirmation.response !== 1 || closing || workspace.temporary ||
            workspace.active?.currentView?.webContents !== contents) return;
        await downloadManager?.begin(contents, url);
        panel = 'downloads';
        shell.focus();
        changed();
      })().catch(() => {
        recordSecurity('A download could not be started.');
        changed();
      });
    } }]).popup({ window });
  }

  function committedUrl() {
    const tab = workspace.active;
    if (!tab?.currentView || tab.state.searchQuery !== undefined || tab.state.suspended || tab.state.error || tab.state.loading || tab.contents.getURL() !== tab.state.url) return '';
    return tab.state.url;
  }

  function currentOrigin() { return permissionOrigin(committedUrl()); }

  let loginAccounts: BrowserState['logins'];
  async function refreshLogins() {
    loginAccounts=undefined;
    const origin=currentOrigin();
    if (!shared || workspace.temporary || panel !== 'shield' || !data || !origin.startsWith('https://') ||
        origin===getSearchOrigin() || extensions?.state().some(item=>item.loaded)) return;
    try {
      const accounts=await shared.vault.accounts(origin);
      if (!closing && panel==='shield' && currentOrigin()===origin) loginAccounts={origin,accounts};
    } catch { /* Do not offer logins without Windows protected storage. */ }
  }
  function loginSite() {
    if (!shared || workspace.temporary || panel !== 'shield' || !data || extensions?.state().some(item=>item.loaded)) return;
    const origin = currentOrigin();
    if (!origin.startsWith('https://') || origin === getSearchOrigin()) return;
    return loginAccounts?.origin===origin ? loginAccounts : undefined;
  }

  function state(): BrowserState {
    const origin = currentOrigin();
    return {
      profiles: shared?.profiles && panel === 'settings' && !workspace.temporary ?
        { current:shared.profiles.current, rows:shared.profiles.list(), registration:app.isPackaged && !personalTor } : undefined,
      logins: loginSite(),
      updates: workspace.temporary || personalTor ? undefined : shared?.updates.state,
      torAvailable, personalTor,
      tor: panel === 'tor' ? tor.state : null,
      torTabs: panel === 'tor' ? [...torTabs].map(([id, view]) => ({ id, title: view?.state.title || 'Tor tab' })) : [],
      torActiveId,
      torPage: panel === 'tor' ? torTabs.get(torActiveId)?.state ?? null : null,
      downloads: panel === 'downloads' && !workspace.temporary ? downloadManager?.rows() ?? null : null,
      shield: panel === 'shield' ? shieldState() : null,
      dataAvailable: Boolean(data) && !workspace.temporary,
      extensions: extensions && !workspace.temporary && panel === 'extensions' ? extensions.state() : null,
      library: data && !workspace.temporary && panel === 'library' ? data.entries() : null,
      recentSites: workspace.temporary ? [] : data ? persistedSites : [...recentSites.values()].sort((a, b) => b.visits - a.visits)
        .slice(0, 20).map(({ name, url }) => ({ name, url })),
      performanceMetrics, searchProvider: workspace.temporary ? null : provider?.info ?? null,
      tabs: workspace.tabs.map((tab) => tab.state), activeId: workspace.activeId,
      privateMode: workspace.temporary, hasPrivateWorkspace: Boolean(temporary), canReopen: workspace.closed.length > 0,
      fullscreen: window.isFullScreen(), maximized: window.isMaximized(), panel,
      preferences: preferences.get(), permissionOrigin: origin, permissions: workspace.permissions.get(origin),
    };
  }

  function layout() {
    if (closing || window.isDestroyed()) return;
    const fullscreen = window.isFullScreen();
    const tab = workspace.active;
    const candidate = tab?.currentView && tab.state.searchQuery === undefined && tab.state.url && !tab.state.suspended && !tab.state.error && panel !== 'settings' && panel !== 'performance' && panel !== 'library' && panel !== 'extensions' && panel !== 'downloads' && panel !== 'shield' && panel !== 'tor' ? tab : undefined;
    if (mounted !== candidate) {
      if (mounted) {
        mounted.view.setVisible(false);
        window.contentView.removeChildView(mounted.view);
      }
      mounted = candidate;
      mountedBounds = undefined;
      mountedVisible = false;
      if (mounted) window.contentView.addChildView(mounted.view);
    }
    if (mounted) {
      const [width, height] = window.getContentSize();
      const sidebar = preferences.get().sidebar && (!panel || width >= 830);
      const bounds = siteBounds(width, height, fullscreen, sidebar, panel);
      if (!fullscreen && suggestionRows > 0) {
        const inset = Math.min(bounds.height, 16 + suggestionRows * 38);
        bounds.y += inset;
        bounds.height -= inset;
      }
      if (!mountedBounds || mountedBounds.x !== bounds.x || mountedBounds.y !== bounds.y ||
          mountedBounds.width !== bounds.width || mountedBounds.height !== bounds.height) {
        mounted.view.setBounds(bounds);
        mountedBounds = bounds;
      }
      const visible = Boolean(bounds.width && bounds.height);
      if (visible !== mountedVisible) {
        mounted.view.setVisible(visible);
        mountedVisible = visible;
      }
    }
    const torCandidate = panel === 'tor' ? torTabs.get(torActiveId) ?? null : null;
    if (mountedTor !== torCandidate) {
      mountedTor?.visible(false);
      mountedTor = torCandidate;
      mountedTor?.visible(true);
    }
  }

  function changed() {
    if (closing || window.isDestroyed()) return;
    const leavingTor = wasTor && panel !== 'tor';
    wasTor = panel === 'tor';
    if (leavingTor) void disconnectTor();
    if (!tor.route) {
      for (const [id, tab] of torTabs) if (tab) void releaseTorView(id);
    }
    if (panel === 'tor' && !torTabs.has(torActiveId)) {
      torActiveId = torTabs.keys().next().value ?? 0;
      if (!torActiveId) addTorTab();
    }
    if (data && readyToSave && !saveTimer) saveTimer = setTimeout(() => {
      saveTimer = undefined;
      saveNormalWindow();
    }, 350);
    for (const request of requests.values()) {
      if (panel === 'tor' || workspace.temporary || workspace.active !== request.tab || (request.tab.state.searchQuery ?? '') !== request.query) {
        request.controller.abort();
      }
    }
    layout();
    if (!notify) notify = setTimeout(() => {
      notify = undefined;
      if (!closing && !window.isDestroyed()) shell.send('browser:changed', state());
    }, 35);
  }

  function focusAddress() {
    shell.focus();
    shell.send('browser:focus-address');
  }

  function activate(tab: Tab, focus = true) {
    workspace.activeId = tab.state.id;
    tab.lastSelected = Date.now();
    panel = null;
    if (tab.state.suspended) void tab.resume(preferences.get().engine).then(() => { if (mounted === tab) tab.contents.focus(); });
    changed();
    if (focus) {
      if (mounted === tab && !tab.contents.isDestroyed()) tab.contents.focus();
      else focusAddress();
    }
  }

  function addTab(after?: Tab, focus = true) {
    if (workspace.tabs.length >= maxTabs) throw new Error('Close a tab before opening another.');
    const owner = workspace;
    const tab = new Tab(nextId++, owner.browserSession, () => {
      if (!owner.temporary && !tab.state.loading && !tab.state.error && tab.state.url &&
          tab.currentView?.webContents.getURL() === tab.state.url && lastVisit.get(tab) !== tab.state.url) {
        const address = URL.parse(tab.state.url);
        if (address?.origin === getSearchOrigin() && address.pathname === '/search' && data) {
          const query = new URLSearchParams(address.hash.slice(1)).get('q');
          if (query && lastSearch.get(tab) !== query) {
            try {
              data.search(validateSearchQuery(query));
              lastSearch.set(tab, query);
            } catch { /* Ignore invalid or blocked query text. */ }
          }
        }
        if (address && !providerOrigins.has(address.origin) && address.origin !== getSearchOrigin()) {
          lastVisit.set(tab, tab.state.url);
          if (data) {
            try { data.visit(address, tab.state.title); persistedSites = data.frequent(); }
            catch (error) { console.error('Could not record normal browsing history.', error); }
          }
          const url = address.origin + '/';
          const visits = (recentSites.get(url)?.visits ?? 0) + 1;
          recentSites.delete(url);
          recentSites.set(url, { name: address.hostname, url, visits });
          if (recentSites.size > 100) {
            const oldest = recentSites.keys().next().value;
            if (oldest) recentSites.delete(oldest);
          }
        }
      }
      const error = tab.state.error?.code;
      if (!owner.temporary && error && error !== lastError.get(tab) &&
          (error.startsWith('ERR_CERT') || error.includes('SSL') || error === 'ERR_NAVIGATION_POLICY')) {
        lastError.set(tab, error);
        recordSecurity(error === 'ERR_NAVIGATION_POLICY' ? 'A navigation was blocked by policy.' : 'Chromium rejected a TLS connection.');
      }
      if (!error) lastError.delete(tab);
      if (workspace === owner && owner.tabs.includes(tab)) changed();
    }, onKey, !owner.temporary, owner.temporary ? undefined : offerLinkDownload, owner.temporary ? undefined : () => {
      recordSecurity('A website popup was blocked.');
      changed();
    }, search);
    const group = after?.state.group;
    const last = group ? owner.tabs.filter((tab) => tab.state.group === group).at(-1) : after;
    const position = last && !last.state.pinned ? owner.tabs.indexOf(last) + 1 : owner.tabs.length;
    owner.tabs.splice(position, 0, tab);
    activate(tab, focus);
    return tab;
  }

  function disposeTab(tab: Tab) {
    if (mounted === tab) {
      tab.view.setVisible(false);
      window.contentView.removeChildView(tab.view);
      mounted = undefined;
    }
    return tab.release();
  }

  async function closeTab(tab: Tab) {
    const owner = workspace;
    const index = owner.tabs.indexOf(tab);
    owner.recordClosed(tab.snapshot());
    owner.tabs.splice(index, 1);
    const disposed = owner.trackClosure(disposeTab(tab));
    if (!owner.tabs.length && privateOnly) { window.close(); await disposed; return; }
    if (!owner.tabs.length && owner.temporary) {
      workspace = normal;
      temporary = undefined;
      activate(normal.active!);
      await owner.clearPrivate();
    } else if (!owner.tabs.length) {
      addTab();
    } else if (owner.activeId === tab.state.id) {
      activate(owner.tabs[Math.min(index, owner.tabs.length - 1)]);
    } else {
      changed();
    }
    await disposed;
  }

  function switchWorkspace(useTemporary: boolean) {
    downloadManager?.cancelPending();
    if (useTemporary) {
      if (!temporary) {
        temporary = new Workspace(true);
        attachSearchPolicy(temporary);
      }
      workspace = temporary;
    } else {
      workspace = normal;
    }
    if (workspace.active) activate(workspace.active);
    else addTab();
  }

  async function suspendProtected(tab: Tab, manual: boolean, owner: Workspace) {
    const permitted = () => !closing && owner.tabs.includes(tab) && owner.active !== tab &&
      !excluded(tab.state.url, preferences.get().performance.exclusions);
    if (!permitted() || !await tab.eligible(manual) || !permitted()) return false;
    await owner.trackClosure(tab.suspend());
    changed();
    return true;
  }

  async function samplePerformance() {
    const [cacheBytes, health] = await Promise.all([normal.browserSession.getCacheSize(), preferences.get().engine === 'zovik' ? searchHealth(getSearchOrigin()) : { state: 'disabled' as const }]);
    const tabs = owners().flatMap((owner) => owner.tabs);
    performanceMetrics = { ...availableResources(), liveTabs: tabs.filter((tab) => tab.currentView).length,
      suspendedTabs: tabs.filter((tab) => tab.state.suspended).length, cacheBytes, search: health };
    changed();
  }

  async function maintainResources() {
    if (resourcePass || closing) return;
    resourcePass = true;
    try {
      const options = preferences.get().performance;
      if (owners().some((owner) => owner.tabs.some((tab) => tab.currentView && owner.active !== tab))) {
        const resources = availableResources();
        const pressure = resources.freeMiB < 500;
        const age = options.inactiveMinutes * 60_000 * (options.profile === 'memory' || resources.battery ? 0.5 : 1);
        if ((pressure || options.profile !== 'high') && resources.cpuPercent < 18) {
          for (const owner of owners()) {
            const candidates = owner.tabs.filter((tab) => tab.currentView && owner.active !== tab &&
              (pressure || Date.now() - tab.lastSelected > age)).slice(0, 3);
            let suspended = false;
            for (const inactive of candidates) {
              if (await suspendProtected(inactive, false, owner)) { suspended = true; break; }
            }
            if (suspended) break;
          }
        }
      }
      if (++tick % 6 === 0 && await normal.browserSession.getCacheSize() > options.cacheMiB * 1048576) {
        await normal.browserSession.clearCache();
      }
    } finally { resourcePass = false; }
  }
  let torIdle: ReturnType<typeof setTimeout> | undefined;
  window.on('blur', () => {
    clearTimeout(torIdle);
    if (panel === 'tor') torIdle = setTimeout(() => {
      if (!closing && panel === 'tor' && !window.isFocused()) void disconnectTor().then(changed);
    }, 5 * 60_000);
  });
  window.on('focus', () => { clearTimeout(torIdle); changed(); });
  const maintenance = setInterval(() => { void maintainResources().catch(() => {}); }, 10_000);
  maintenance.unref();

  async function run(command: Command) {
    const [name, arg] = command;
    if (clearingSiteData && name !== 'closeWindow' && name !== 'torDisconnect' && name !== 'torEmergency') return;
    if (panel === 'tor' && (name === 'navigate' || name === 'brandedSearch' || name === 'directGoogleSearch')) {
      throw new Error('Use the dedicated onion address field in the Tor workspace.');
    }
    const active = workspace.active;
    const target = typeof arg === 'number' ? workspace.tabs.find((tab) => tab.state.id === arg) : undefined;
    const prefs = preferences.get();
    switch (name) {
      case 'new': addTab(target); return;
      case 'activate': if (target) activate(target); return;
      case 'loginFill': case 'loginForget': case 'loginSave': {
        const site = loginSite();
        if (!shared || !site || site.origin !== arg || !active || !window.isFocused()) throw Error('Open Shield on a secure website.');
        const page = active.contents;
        const verb = name === 'loginSave' ? 'Save or replace' : name === 'loginFill' ? 'Fill' : 'Delete';
        const decision = await dialog.showMessageBox(window, {type:'question',message:verb+' login for '+arg+'?',
          detail:name==='loginFill' ? 'This site can read the password after it is filled. ZOVIK will not submit the form.' : 'This affects the current Windows user and ZOVIK profile.',
          buttons:['Cancel',verb],defaultId:0,cancelId:0});
        if (decision.response !== 1) return;
        if (closing || loginSite()?.origin !== arg || workspace.active !== active || active.currentView?.webContents !== page) throw Error('The sign-in page changed.');
        if (name === 'loginFill') {
          panel=null;
          changed();
          page.focus();
          await shared.vault.fill(page,arg,command[2],()=>!closing && window.isFocused() && panel===null &&
            workspace.active===active && active.currentView?.webContents===page && !extensions?.state().some(item=>item.loaded));
        } else {
          await shared.vault.change(arg,command[2],name==='loginSave'?command[3]:undefined);
          await refreshLogins();
        }
        break;
      }
      case 'defaultApps':
        if (app.isPackaged && !personalTor && shared && !workspace.temporary && panel==='settings' && window.isFocused()) {
          await systemShell.openExternal('ms-settings:defaultapps');
        }
        return;
      case 'profileSave': case 'profileSwitch': case 'profileArchive': {
        const profiles = shared?.profiles;
        if (!profiles || workspace.temporary || panel!=='settings' || !window.isFocused()) throw Error('Open normal profile settings.');
        if (name==='profileSave') profiles.save(arg,command[2],command[3]);
        else {
          const record=profiles.list().find(row=>row.id===arg);
          if (!record || arg===profiles.current) throw Error('Choose another profile.');
          const action=name==='profileSwitch'?'Restart and switch':record.archived?'Restore':'Archive';
          const confirmation=await dialog.showMessageBox(window,{type:'question',message:action+' profile '+record.name+'?',
            detail:name==='profileSwitch'?'All browser windows will close. Private sessions will end.':'Saved data stays on this computer.',
            buttons:['Cancel',action],defaultId:0,cancelId:0});
          if (closing || confirmation.response!==1) return;
          if (name==='profileArchive') profiles.archive(arg);
          else {
            if (record.archived) throw Error('Restore this profile first.');
            app.relaunch({args:[...(app.isPackaged?[]:[app.getAppPath()]),...(arg==='profile'?[]:['--profile='+arg.slice(8)])]});
            app.quit();
          }
        }
        break;
      }
      case 'checkUpdates': case 'downloadUpdate': case 'installUpdate':
        if (!personalTor && shared && !workspace.temporary && panel === 'settings' && window.isFocused()) await shared.updates.run(name);
        return;
      case 'torConnect': {
        if (closing || !torAvailable || panel !== 'tor' || consentPending) return;
        if (!personalTor) { tor.start(); return; }
        if (!window.isFocused() || !['idle', 'failed'].includes(tor.state.phase)) return;
        const epoch = torEpoch;
        consentPending = true;
        try {
          const answer = await dialog.showMessageBox(window, {
            type: 'warning', title: 'ZOVIK Personal Tor Experimental',
            message: 'Allow experimental Tor browsing for this session?',
            detail: 'IP leak protection and anonymity have not been fully verified. There has been no independent security review. ' +
              'Your IP address or activity could be exposed. Avoid sensitive activity. ' +
              'ZOVIK does not offer the same anonymity protections as Tor Browser.',
            buttons: ['Cancel', 'I understand and consent'], cancelId: 0, defaultId: 0, noLink: true,
          });
          if (answer.response !== 1 || closing || panel !== 'tor' || epoch !== torEpoch) return;
          const deployment = await findPageDeployment().catch(() => {
            throw Error('The protected Windows worker is missing or failed verification. Tor remains disconnected.');
          });
          if (closing || panel !== 'tor' || epoch !== torEpoch) return;
          requirePersonalContainment(deployment);
        } finally { consentPending = false; }
        return;
      }
      case 'torDisconnect':
      case 'torEmergency':
        if (name === 'torEmergency') shell.focus();
        await disconnectTor();
        changed();
        return;
      case 'torNew':
        if (panel === 'tor' && !closing) addTorTab();
        break;
      case 'torActivate':
        if (panel === 'tor' && torTabs.has(arg)) torActiveId = arg;
        break;
      case 'torClose':
        if (panel !== 'tor' || !torTabs.has(arg)) return;
        if (torTabs.size === 1) {
          panel = null;
          changed();
          return;
        }
        await releaseTorView(arg);
        break;
      case 'torStop':
        if (panel === 'tor') torTabs.get(torActiveId)?.stop();
        return;
      case 'torBack':
      case 'torForward':
      case 'torReload':
        if (panel === 'tor' && tor.route) await torTabs.get(torActiveId)?.move(
          name === 'torBack' ? 'back' : name === 'torForward' ? 'forward' : 'reload');
        return;
      case 'torNavigate': {
        const route = tor.route;
        if (!route || !torAvailable || panel !== 'tor' || closing || !torTabs.has(torActiveId)) {
          throw new Error('Native onion navigation requires verified network isolation.');
        }
        const address = onionUrl(arg).href;
        const id = torActiveId;
        let view = torTabs.get(id);
        if (!view) {
          if (startingTor.has(id)) return;
          startingTor.add(id);
          try {
            view = await openWorkerPage(route.deployment, join(app.getPath('userData'), 'tor-ephemeral'),
              route.endpoint, changed, () => {
                if (!route.endpoint.signal.aborted) void disconnectTor();
              });
            if (closing || panel !== 'tor' || !torTabs.has(id) || route.endpoint.signal.aborted ||
              tor.route?.endpoint.signal !== route.endpoint.signal) {
              await view.dispose();
              return;
            }
            torTabs.set(id, view);
            changed();
          } catch {
            if (!route.endpoint.signal.aborted) await disconnectTor();
            throw Error('Protected Tor worker unavailable.');
          } finally { startingTor.delete(id); }
        }
        try { await view.open(address); }
        catch { throw new Error('The onion page could not be opened through Tor.'); }
        return;
      }
      case 'installExtension': {
        if (!extensions || workspace.temporary || extensionBusy) return;
        extensionBusy = true;
        try {
          const selection = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'Select an unpacked extension folder' });
          if (selection.canceled || closing || workspace.temporary) return;
          const reviewed = reviewExtension(selection.filePaths[0]);
          const consent = await dialog.showMessageBox(window, {
            type: 'warning', buttons: ['Cancel', 'Install'], defaultId: 0, cancelId: 0,
            message: 'Review ' + reviewed.name,
            detail: 'This extension can read or change pages matching these patterns in normal tabs:\n' + reviewed.matches.join('\n') + (reviewed.storage ? '\n\nIt also requests extension storage.' : ''),
          });
          if (consent.response === 1 && !closing && !workspace.temporary) await extensions.install(reviewed);
        } finally { extensionBusy = false; }
        break;
      }
      case 'enableExtension': case 'disableExtension': case 'removeExtension': case 'reloadExtension':
        if (!extensions || workspace.temporary || extensionBusy) return;
        extensionBusy = true;
        try { await extensions.action(arg, name); }
        finally { extensionBusy = false; }
        break;
      case 'protection':
        if (workspace.temporary && !privateOnly) return;
        preferences.update({ protection: arg });
        recordSecurity('Shield protection was set to ' + arg + '.');
        break;
      case 'pauseDownload': case 'resumeDownload': case 'cancelDownload':
        if (!workspace.temporary) downloadManager?.transfer(arg, name);
        return;
      case 'scanDownload':
        if (!workspace.temporary && downloadManager) {
          if (!downloadManager.scanner.available) throw new Error('The Defender command-line scanner was not found.');
          const result = await downloadManager.scan(arg);
          if (result) recordSecurity('A quarantine scan finished. Review the recorded outcome in Downloads.');
        }
        break;
      case 'discardDownload':
        if (!workspace.temporary) await downloadManager?.discard(arg);
        break;
      case 'exportDownload': {
        if (workspace.temporary || !downloadManager) return;
        const entry = downloadManager.canExport(arg);
        if (!entry) throw new Error('This file must remain in quarantine.');
        const selection = await dialog.showSaveDialog(window, { defaultPath: entry.name, title: 'Save a checked copy' });
        if (!selection.canceled && selection.filePath && !workspace.temporary && !closing) {
          await downloadManager.saveAs(arg, selection.filePath);
          recordSecurity('An integrity-checked download copy was saved.');
        }
        break;
      }
      case 'clearSiteData': {
        const origin = URL.parse(committedUrl())?.origin;
        const owner = workspace;
        if (!origin) throw new Error('Open a website before clearing site data.');
        const response = await dialog.showMessageBox(window, {
          type: 'warning', message: 'Clear data for ' + origin + '?',
          detail: 'This clears site storage. Chromium may clear cookies shared by related hosts.',
          buttons: ['Cancel', 'Clear site data'], defaultId: 0, cancelId: 0,
        });
        if (response.response !== 1 || closing || owner !== workspace || origin !== URL.parse(committedUrl())?.origin) return;
        await owner.browserSession.clearData({ origins: [origin], originMatchingMode: 'origin-in-all-contexts' });
        if (!owner.temporary) recordSecurity('Site data was cleared for ' + origin + '.');
        break;
      }
      case 'clearProfileSiteData': {
        if (shared && shared.normal.size > 1) throw new Error('Close other normal windows before clearing profile data.');
        if (workspace.temporary) return;
        const response = await dialog.showMessageBox(window, {
          type: 'warning', message: 'Clear all normal site data for this profile?',
          detail: 'Normal tabs will close and site cookies, storage, permissions and cache will be cleared. Browser history and bookmarks are managed separately.',
          buttons: ['Cancel', 'Clear all site data'], defaultId: 0, cancelId: 0,
        });
        if (response.response !== 1 || closing || workspace.temporary) return;
        clearingSiteData = true;
        readyToSave = false;
        try {
          const tabs = normal.tabs.splice(0);
          normal.closed.length = 0;
          normal.permissions.clear();
          await Promise.all(tabs.map((tab) => normal.trackClosure(disposeTab(tab))));
          await Promise.all([
            normal.browserSession.clearData(),
            normal.browserSession.clearAuthCache(),
            normal.browserSession.closeAllConnections(),
          ]);
          certificates.clear();
          recordSecurity('Normal profile site data was cleared.');
        } finally {
          clearingSiteData = false;
          readyToSave = true;
          if (!closing && !normal.tabs.length) addTab();
        }
        break;
      }
      case 'endSession': {
        const result = await dialog.showMessageBox(window, {
          type: 'warning', message: 'End this browser session?',
          detail: 'All browser tabs will close, active downloads will stop, and saved tab recovery will be cleared.',
          buttons: ['Cancel', 'End session'], defaultId: 0, cancelId: 0,
        });
        if (result.response === 1 && !closing) {
          data?.saveWindow([], 0);
          readyToSave = false;
          window.close();
        }
        return;
      }
      case 'groupTab': {
        if (!target || target.state.pinned || workspace.temporary) return;
        const label = command[2].trim().replace(/[\p{Cc}\p{Cf}]/gu, '');
        if (target.state.group === (label || undefined)) return;
        target.state.group = label || undefined;
        workspace.tabs.splice(workspace.tabs.indexOf(target), 1);
        const last = label ? workspace.tabs.filter((tab) => tab.state.group === label).at(-1) : undefined;
        workspace.tabs.splice(last ? workspace.tabs.indexOf(last) + 1 : workspace.tabs.length, 0, target);
        break;
      }
      case 'pinTab': {
        if (!target || target.state.group || workspace.temporary) return;
        target.state.pinned = !target.state.pinned;
        workspace.tabs.splice(workspace.tabs.indexOf(target), 1);
        const boundary = workspace.tabs.findIndex((tab) => !tab.state.pinned);
        workspace.tabs.splice(boundary === -1 ? workspace.tabs.length : boundary, 0, target);
        break;
      }
      case 'bookmarkActive':
        if (!data || workspace.temporary || !active || active.state.error || active.state.loading) throw new Error('No normal website is available.');
        data.bookmark(active.state.url, active.state.title, arg);
        break;
      case 'newFolder': if (data && !workspace.temporary) data.folder(arg); break;
      case 'removeBookmark': if (data && !workspace.temporary) data.removeBookmark(arg); break;
      case 'moveBookmark': if (data && !workspace.temporary) data.moveBookmark(arg, command[2]); break;
      case 'removeFolder': if (data && !workspace.temporary) data.removeFolder(arg); break;
      case 'removeVisit': if (data && !workspace.temporary) { data.removeVisit(arg); persistedSites = data.frequent(); } break;
      case 'removeSearch': if (data && !workspace.temporary) data.removeSearch(arg); break;
      case 'clearHistory': if (data && !workspace.temporary) { data.clearHistory(); persistedSites = []; } break;
      case 'moveTab': {
        const destination = workspace.tabs.findIndex((tab) => tab.state.id === command[2]);
        if (!target || destination < 0 || target.state.id === command[2]) return;
        if (Boolean(target.state.pinned) !== Boolean(workspace.tabs[destination].state.pinned) ||
            target.state.group !== workspace.tabs[destination].state.group) return;
        workspace.tabs.splice(workspace.tabs.indexOf(target), 1);
        workspace.tabs.splice(destination, 0, target);
        break;
      }
      case 'close': if (target) await closeTab(target); return;
      case 'duplicate':
        if (target) await addTab(target, false).restore(target.snapshot(), prefs.engine);
        return;
      case 'reopen': {
        if (workspace.tabs.length >= maxTabs) throw new Error('Close a tab before reopening another.');
        const snapshot = workspace.closed.pop();
        if (snapshot) await addTab(active, false).restore(snapshot, prefs.engine);
        return;
      }
      case 'brandedSearch':
        if (workspace.temporary) throw new Error('ZOVIK Search is available in normal tabs.');
        if (!provider) {
          if (arg.trim()) throw new Error('Independent search queries use the search page.');
          await run(['navigate', zovikEndpoint(searchOrigin()).href]);
          return;
        }
        if (active) active.home(validateSearchQuery(arg, true));
        panel = null;
        changed();
        return;
      case 'directGoogleSearch': {
        const url = new URL(engines.google.url);
        url.searchParams.set('q', validateSearchQuery(arg));
        await run(['navigate', url.href]);
        return;
      }
      case 'suggestionRows': suggestionRows = arg; layout(); return;
      case 'navigate':
        suggestionRows = 0;
        panel = null;
        if (active) {
          if (prefs.engine === 'branded' && provider && !workspace.temporary && arg.trim() && !isAddress(arg.trim())) {
            active.home(validateSearchQuery(arg));
            return;
          }
          await active.navigate(arg, prefs.engine === 'branded' ? 'zovik' : prefs.engine, searchOrigin());
          if (workspace.active === active && mounted === active && !active.state.error && shell.isFocused()) active.contents.focus();
        }
        return;
      case 'reload':
        if (active?.state.url && (!active.state.error || active.state.error.retry)) {
          const localSearch = search && URL.parse(active.state.url)?.origin === localSearchOrigin ? search : undefined;
          if (localSearch && !localSearch.isReady) localSearch.retry();
          if (active.state.error || (localSearch && !localSearch.isReady)) await active.navigate(active.state.url, prefs.engine, searchOrigin());
          else active.contents.reload();
        }
        return;
      case 'back': case 'forward': active?.move(name); return;
      case 'stop': active?.stop(); return;
      case 'home':
        active?.home();
        focusAddress();
        return;
      case 'newWindow': if (group) { panel = null; changed(); await group.open(false); } return;
      case 'private':
        if (group) { panel = null; changed(); await group.open(true); }
        else switchWorkspace(true);
        return;
      case 'normal': if (privateOnly) return group?.focusNormal(); switchWorkspace(false); return;
      case 'minimize': window.minimize(); return;
      case 'maximize': if (window.isMaximized()) window.unmaximize(); else window.maximize(); return;
      case 'closeWindow': window.close(); return;
      case 'fullscreen':
        panel = null;
        window.setFullScreen(!window.isFullScreen());
        changed();
        return;
      case 'suspend':
        if (!target || !await suspendProtected(target, true, workspace)) throw new Error('This tab is active, loading, playing media, or protected.');
        return;
      case 'performanceSample':
        if (panel === 'performance') await samplePerformance();
        return;
      case 'clearCache': clearFaviconCache(); await normal.browserSession.clearCache(); await samplePerformance(); return;
      case 'performanceProfile': preferences.update({ performance: settings({ ...prefs.performance, profile: arg }) }); break;
      case 'inactiveMinutes': preferences.update({ performance: settings({ ...prefs.performance, inactiveMinutes: arg }) }); break;
      case 'cacheMiB': preferences.update({ performance: settings({ ...prefs.performance, cacheMiB: arg }) }); break;
      case 'excludeHost': preferences.update({ performance: settings({ ...prefs.performance, exclusions: [...prefs.performance.exclusions, arg] }) }); break;
      case 'includeHost': preferences.update({ performance: settings({ ...prefs.performance, exclusions: prefs.performance.exclusions.filter((host) => host !== arg) }) }); break;
      case 'searchOrigin': preferences.update({ searchOrigin: arg ? zovikEndpoint(arg).origin : '' }); break;
      case 'sidebar': preferences.update({ sidebar: !prefs.sidebar }); break;
      case 'panel':
        if (arg === 'tor' && !torAvailable) return;
        if ((arg === 'library' || arg === 'extensions' || arg === 'downloads') && (!data || workspace.temporary)) return;
        if (arg === 'permissions' && !currentOrigin()) return;
        panel = arg;
        if (panel==='shield') await refreshLogins();
        else loginAccounts=undefined;
        if (panel) shell.focus();
        break;
      case 'theme': preferences.update({ theme: arg }); break;
      case 'engine':
        if (arg === 'branded' && !provider) throw new Error('Configure a Search API provider first.');
        preferences.update({ engine: arg });
        break;
      case 'shortcutSave': {
        if (workspace.temporary) throw new Error('Switch to normal tabs to change shortcuts.');
        if (arg > prefs.shortcuts.length || arg >= maxShortcuts) throw new Error('Shortcut limit reached.');
        const shortcuts = [...prefs.shortcuts];
        shortcuts[arg] = shortcut(command[2], command[3]);
        preferences.update({ shortcuts });
        break;
      }
      case 'shortcutRemove':
        if (workspace.temporary) throw new Error('Switch to normal tabs to change shortcuts.');
        preferences.update({ shortcuts: prefs.shortcuts.filter((_, index) => index !== arg) });
        break;
      case 'permission':
        if (!arg || arg !== currentOrigin()) throw new Error('The active website changed. Open its permission panel again.');
        workspace.permissions.set(arg, command[2], command[3]);
        break;
    }
    changed();
  }

  function onKey(event: Electron.Event, input: Input) {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    const key = input.key.toLowerCase();
    if (panel === 'tor') {
      let torCommand: Command | undefined;
      if (key === 'escape') torCommand = mountedTor?.state.loading ? ['torStop'] : ['panel', null];
      else if (key === 'f5' || (input.control && key === 'r')) torCommand = ['torReload'];
      else if (input.alt && key === 'arrowleft') torCommand = ['torBack'];
      else if (input.alt && key === 'arrowright') torCommand = ['torForward'];
      else if (input.control && key === 't' && !input.shift) torCommand = ['torNew'];
      else if (input.control && key === 'w') torCommand = ['torClose', torActiveId];
      else if (input.control && key === 'l') {
        event.preventDefault();
        focusAddress();
      }
      if (torCommand) {
        event.preventDefault();
        void run(torCommand).catch(() => {});
      }
      return;
    }
    const page = workspace.active?.currentView?.webContents;
    if (page && !page.isDestroyed() && mounted === workspace.active && !panel && !input.alt) {
      if (input.control && ['+', '=', '-', '0'].includes(key)) {
        event.preventDefault();
        page.setZoomLevel(key === '0' ? 0 : Math.max(-4, Math.min(6, page.getZoomLevel() + (key === '-' ? -1 : 1))));
        return;
      }
      if ((input.control && key === 'f5') || (input.control && input.shift && key === 'r')) {
        event.preventDefault();
        page.reloadIgnoringCache();
        return;
      }
      if (input.control && key === 'p') {
        event.preventDefault();
        page.print({ silent: false });
        return;
      }
      if (key === 'f12' && !workspace.temporary) {
        event.preventDefault();
        page.toggleDevTools();
        return;
      }
    }
    const current = workspace.activeId;
    let command: Command | undefined;
    if (key === 'f11') command = ['fullscreen'];
    else if (key === 'f5') command = ['reload'];
    else if (key === 'escape' && window.isFullScreen()) command = ['fullscreen'];
    else if (key === 'escape' && panel) command = ['panel', null];
    else if (key === 'escape' && workspace.active?.state.loading) command = ['stop'];
    else if (input.alt && key === 'arrowleft') command = ['back'];
    else if (input.alt && key === 'arrowright') command = ['forward'];
    else if (input.alt && key === 'home') command = ['home'];
    else if (input.control && !input.alt) {
      if (key === 'l') {
        event.preventDefault();
        if (window.isFullScreen()) window.setFullScreen(false);
        panel = null;
        changed();
        focusAddress();
        return;
      }
      if (key === 't') command = input.shift ? ['reopen'] : ['new', current];
      else if (key === 'w') command = ['close', current];
      else if (key === 'n') command = input.shift ? ['private'] : ['newWindow'];
      else if (key === 'r') command = ['reload'];
      else if (key === 'tab') {
        const tabs = workspace.tabs;
        const index = tabs.findIndex((tab) => tab.state.id === current);
        const step = input.shift ? -1 : 1;
        command = ['activate', tabs[(index + step + tabs.length) % tabs.length].state.id];
      } else if (/^[1-9]$/.test(key) && !input.shift) {
        const tab = key === '9' ? workspace.tabs.at(-1) : workspace.tabs[Number(key) - 1];
        if (tab) command = ['activate', tab.state.id];
      }
    }
    if (command) {
      event.preventDefault();
      void run(command).catch(() => { /* Keep native shortcuts isolated from the website. */ });
    }
  }

  function authorize(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    if (event.sender !== shell || !frame || frame !== shell.mainFrame || frame.url !== shellUrl) {
      throw new Error('Unauthorized browser request.');
    }
  }

  ipcMain.handle('browser:command', (event, ...args: unknown[]) => {
    authorize(event);
    return run(validateCommand(args));
  });
  const torPanelOpen = () => panel === 'tor';
  for (const operation of ['search', 'suggest'] as const) {
    ipcMain.handle('browser:' + operation, async (event, ...args: unknown[]) => {
      authorize(event);
      if (panel === 'tor') throw new Error('Search is unavailable in the Tor workspace.');
      const tab = workspace.active;
      const [tabId, input, page] = args;
      if (operation === 'suggest' && preferences.get().engine === 'zovik') {
        if (closing || workspace.temporary || !tab || tabId !== tab.state.id || args.length !== 2 ||
            typeof input !== 'string' || input.length > 100) return [];
        requests.get(operation)?.controller.abort();
        const query = input.trim();
        if (query.length < 2) return [];
        validateSearchQuery(query);
        const endpoint = new URL('/api/suggest', zovikEndpoint(searchOrigin()));
        const pending = { controller: new AbortController(), tab, query: tab.state.searchQuery ?? '' };
        requests.set(operation, pending);
        try {
          if (search && endpoint.origin === localSearchOrigin && !search.isReady) {
            if (!await search.waitUntilReady() || pending.controller.signal.aborted || closing ||
                workspace.temporary || workspace.active !== tab || torPanelOpen() ||
                preferences.get().engine !== 'zovik' || zovikEndpoint(searchOrigin()).origin !== endpoint.origin) return [];
          }
          const response = await fetch(endpoint, {
            method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: query }), signal: AbortSignal.any([pending.controller.signal, AbortSignal.timeout(1500)]),
          });
          if (!response.ok) return [];
          const body: unknown = JSON.parse((await readBounded(response, 16 * 1024)).toString('utf8'));
          const values = (body as { suggestions?: unknown } | null)?.suggestions;
          return Array.isArray(values) ? values.filter((item): item is string => typeof item === 'string' && item.length <= 160).slice(0, 10) : [];
        } catch { return []; }
        finally { if (requests.get(operation) === pending) requests.delete(operation); }
      }
      if (!provider || closing || workspace.temporary || !tab || tab.state.searchQuery === undefined ||
          tabId !== tab.state.id || args.length !== (operation === 'search' ? 3 : 2)) {
        throw new Error('Search is unavailable in this workspace.');
      }
      const query = validateSearchQuery(input);
      if (operation === 'search' && (query !== tab.state.searchQuery ||
          typeof page !== 'number' || !Number.isInteger(page) || page < 0 || page > maxSearchPage)) {
        throw new Error('Invalid search page.');
      }
      requests.get(operation)?.controller.abort();
      const pending = { controller: new AbortController(), tab, query: tab.state.searchQuery };
      requests.set(operation, pending);
      try {
        const response = operation === 'search'
          ? await provider.search(query, page as number, pending.controller.signal)
          : await provider.suggest(query, pending.controller.signal);
        if (pending.controller.signal.aborted) throw new Error('Search was cancelled.');
        return response;
      } finally {
        if (requests.get(operation) === pending) requests.delete(operation);
      }
    });
  }
  ipcMain.handle('browser:state', (event, ...args: unknown[]) => {
    authorize(event);
    if (args.length) throw new Error('Invalid state request.');
    return state();
  });

  let readyToClose = false;
  const unsubscribeSearch = search?.onReady(() => {
    if (!closing) for (const owner of owners()) for (const tab of owner.tabs) tab.reconnectSearch();
  });
  window.on('close', (event) => {
    if (readyToClose) return;
    event.preventDefault();
    if (closing) return;
    saveNormalWindow();
    if (!shared) downloadManager?.stop();
    clearTimeout(saveTimer);
    closing = true;
    const privateWorkspace = privateOnly ? normal : temporary;
    temporary = undefined;
    if (privateWorkspace) for (const tab of privateWorkspace.tabs.splice(0)) privateWorkspace.trackClosure(disposeTab(tab));
    void Promise.all([privateWorkspace?.clearPrivate(), disconnectTor()]).catch(() => {
      console.error('Private session cleanup did not finish.');
    }).finally(() => {
      readyToClose = true;
      window.close();
    });
  });
  window.on('closed', () => {
    closing = true;
    unsubscribeSearch?.();
    if (shared) {
      shared.normal.delete(window);
      shared.gates.delete(accept);
      if (!shared.normal.size) {
        shared.downloads?.stop();
        shared.downloads = undefined;
      }
    }
    if (!shared) downloadManager?.stop();
    clearInterval(maintenance);
    clearTimeout(torIdle);
    clearTimeout(notify);
    clearTimeout(saveTimer);
    for (const request of requests.values()) request.controller.abort();
    for (const channel of ['browser:command', 'browser:state', 'browser:search', 'browser:suggest']) ipcMain.removeHandler(channel);
    for (const owner of [normal, temporary]) {
      if (!owner) continue;
      for (const tab of owner.tabs) owner.trackClosure(tab.release());
      if (owner.temporary && !readyToClose) void owner.clearPrivate().catch(() => {});
    }
  });
  window.on('enter-full-screen', changed);
  window.on('leave-full-screen', changed);
  window.on('maximize', changed);
  window.on('unmaximize', changed);
  window.on('resize', changed);

  if (primary && !privateOnly) await extensions?.restore();
  const restored = primary ? data?.restoreWindow() : undefined;
  if (restored?.tabs.length) {
    for (const item of restored.tabs) addTab(undefined, false).queueRestore(item.url, item.pinned, item.group);
    activate(normal.tabs[restored.active] ?? normal.tabs[0], false);
  } else {
    addTab(undefined, false);
  }
  readyToSave = true;
  await window.loadFile(shellPath);
  if (show) window.show();
  return { window, state, run, extensions, downloadManager, active: () => workspace.active!, tabs: () => workspace.tabs };
}
