
import { app, BrowserWindow, ipcMain, session } from 'electron';
import type { IpcMainInvokeEvent, Input } from 'electron';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserState, Command, Panel } from '../shared/browser';
import { validateCommand } from './commands';
import { siteBounds } from './layout';
import { permissionOrigin } from './permissions';
import { createPreferences, maxShortcuts, shortcut } from './preferences';
import { allowShellAsset, rendererPreferences, restrictContents, restrictSession } from './security';
import { Tab } from './tab';
import { Workspace } from './workspace';

const shellPath = join(__dirname, '../../dist/index.html');
const shellUrl = pathToFileURL(shellPath).href;
const maxTabs = 48;

export async function createBrowserWindow(show: boolean) {
  const chromeSession = session.fromPartition('zovik-chrome');
  restrictSession(chromeSession, (url) => allowShellAsset(dirname(shellPath), url));
  const preferences = createPreferences(join(app.getPath('userData'), 'preferences.json'));
  const normal = new Workspace(false);
  let temporary: Workspace | undefined;
  let workspace = normal;
  let nextId = 1;
  let mounted: Tab | undefined;
  let panel: Panel | null = null;
  let closing = false;

  const window = new BrowserWindow({
    title: 'ZOVIK Browser', width: 1180, height: 780, minWidth: 660, minHeight: 440, frame: false,
    backgroundColor: '#101216', autoHideMenuBar: true, show: false,
    webPreferences: { ...rendererPreferences, session: chromeSession, preload: join(__dirname, '../preload/index.js') },
  });
  window.removeMenu();
  const shell = window.webContents;
  restrictContents(shell, () => false);
  shell.on('before-input-event', onKey);

  function currentOrigin() {
    const tab = workspace.active;
    if (!tab || tab.state.error || tab.state.loading || tab.contents.getURL() !== tab.state.url) return '';
    return permissionOrigin(tab.state.url);
  }

  function state(): BrowserState {
    const origin = currentOrigin();
    return {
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
    const candidate = tab?.state.url && !tab.state.error && panel !== 'settings' ? tab : undefined;
    if (mounted !== candidate) {
      if (mounted) {
        mounted.view.setVisible(false);
        window.contentView.removeChildView(mounted.view);
      }
      mounted = candidate;
      if (mounted) window.contentView.addChildView(mounted.view);
    }
    if (mounted) {
      const [width, height] = window.getContentSize();
      const sidebar = preferences.get().sidebar && (!panel || width >= 830);
      const bounds = siteBounds(width, height, fullscreen, sidebar, panel);
      mounted.view.setBounds(bounds);
      mounted.view.setVisible(Boolean(bounds.width && bounds.height));
    }
  }

  function changed() {
    if (closing || window.isDestroyed()) return;
    layout();
    shell.send('browser:changed', state());
  }

  function focusAddress() {
    shell.focus();
    shell.send('browser:focus-address');
  }

  function activate(tab: Tab, focus = true) {
    workspace.activeId = tab.state.id;
    panel = null;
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
      if (workspace === owner && owner.tabs.includes(tab)) changed();
    }, onKey);
    const position = after ? owner.tabs.indexOf(after) + 1 : owner.tabs.length;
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
    const contents = tab.contents;
    if (contents.isDestroyed()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      contents.once('destroyed', resolve);
      contents.close({ waitForBeforeUnload: false });
    });
  }

  async function closeTab(tab: Tab) {
    const owner = workspace;
    const index = owner.tabs.indexOf(tab);
    owner.recordClosed(tab.snapshot());
    owner.tabs.splice(index, 1);
    const disposed = owner.trackClosure(disposeTab(tab));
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
    if (useTemporary) {
      temporary ??= new Workspace(true);
      workspace = temporary;
    } else {
      workspace = normal;
    }
    if (workspace.active) activate(workspace.active);
    else addTab();
  }

  async function run(command: Command) {
    const [name, arg] = command;
    const active = workspace.active;
    const target = typeof arg === 'number' ? workspace.tabs.find((tab) => tab.state.id === arg) : undefined;
    const prefs = preferences.get();
    switch (name) {
      case 'new': addTab(target); return;
      case 'activate': if (target) activate(target); return;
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
      case 'navigate':
        panel = null;
        if (active) {
          await active.navigate(arg, prefs.engine);
          if (workspace.active === active && mounted === active && !active.state.error && shell.isFocused()) active.contents.focus();
        }
        return;
      case 'reload':
        if (active?.state.url && (!active.state.error || active.state.error.retry)) {
          if (active.state.error) await active.navigate(active.state.url, prefs.engine);
          else active.contents.reload();
        }
        return;
      case 'back': case 'forward': active?.move(name); return;
      case 'stop': active?.stop(); return;
      case 'home':
        active?.home();
        focusAddress();
        return;
      case 'private': switchWorkspace(true); return;
      case 'normal': switchWorkspace(false); return;
      case 'minimize': window.minimize(); return;
      case 'maximize': if (window.isMaximized()) window.unmaximize(); else window.maximize(); return;
      case 'closeWindow': window.close(); return;
      case 'fullscreen':
        panel = null;
        window.setFullScreen(!window.isFullScreen());
        changed();
        return;
      case 'sidebar': preferences.update({ sidebar: !prefs.sidebar }); break;
      case 'panel':
        if (arg === 'permissions' && !currentOrigin()) return;
        panel = arg;
        if (panel) shell.focus();
        break;
      case 'theme': preferences.update({ theme: arg }); break;
      case 'engine': preferences.update({ engine: arg }); break;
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
      else if (key === 'n' && input.shift) command = ['private'];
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
  ipcMain.handle('browser:state', (event, ...args: unknown[]) => {
    authorize(event);
    if (args.length) throw new Error('Invalid state request.');
    return state();
  });

  let readyToClose = false;
  window.on('close', (event) => {
    if (readyToClose || !temporary) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    const privateWorkspace = temporary;
    temporary = undefined;
    for (const tab of privateWorkspace.tabs.splice(0)) privateWorkspace.trackClosure(disposeTab(tab));
    void privateWorkspace.clearPrivate().catch(() => {
      console.error('Private session cleanup did not finish.');
    }).finally(() => {
      readyToClose = true;
      window.close();
    });
  });
  window.on('closed', () => {
    closing = true;
    for (const channel of ['browser:command', 'browser:state']) ipcMain.removeHandler(channel);
    for (const owner of [normal, temporary]) {
      if (!owner) continue;
      for (const tab of owner.tabs) if (!tab.contents.isDestroyed()) tab.contents.close();
      if (owner.temporary) void owner.clearPrivate().catch(() => {});
    }
  });
  window.on('enter-full-screen', changed);
  window.on('leave-full-screen', changed);
  window.on('maximize', changed);
  window.on('unmaximize', changed);
  window.on('resize', changed);

  addTab(undefined, false);
  await window.loadFile(shellPath);
  if (show) window.show();
  return { window, state, run, active: () => workspace.active!, tabs: () => workspace.tabs };
}
