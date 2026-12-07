import { BrowserWindow, ipcMain, session, WebContentsView } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserState } from '../shared/browser';
import { websiteUrl, permitsWebsiteUrl } from './navigation';
import { allowShellAsset, allowWebsiteRequest, rendererPreferences, restrictContents, restrictSession } from './security';

const toolbarHeight = 66;
const shellPath = join(__dirname, '../../dist/index.html');
const shellUrl = pathToFileURL(shellPath).href;

export async function createBrowserWindow(show: boolean) {
  const chromeSession = session.fromPartition('zovik-chrome');
  const browsingSession = session.fromPartition('persist:zovik-normal');
  restrictSession(chromeSession, (url) => allowShellAsset(dirname(shellPath), url));
  restrictSession(browsingSession, allowWebsiteRequest);

  const window = new BrowserWindow({
    title: 'ZOVIK Browser', width: 1180, height: 780, minWidth: 520, minHeight: 420,
    backgroundColor: '#101114', autoHideMenuBar: true, show,
    webPreferences: {
      ...rendererPreferences, session: chromeSession,
      preload: join(__dirname, '../preload/index.js'),
    },
  });
  window.removeMenu();
  const site = new WebContentsView({
    webPreferences: { ...rendererPreferences, session: browsingSession },
  });
  const contents = site.webContents;
  restrictContents(window.webContents, () => false);
  restrictContents(contents, permitsWebsiteUrl);

  site.setVisible(false);
  window.contentView.addChildView(site);
  function layout() {
    const [width, height] = window.getContentSize();
    site.setBounds({ x: 0, y: toolbarHeight, width, height: Math.max(0, height - toolbarHeight) });
  }
  window.on('resize', layout);
  layout();

  let navigationId = 0;
  let state: BrowserState = { url: '', loading: false, error: '' };
  function update(change: Partial<BrowserState>) {
    state = { ...state, ...change };
    if (!window.isDestroyed()) window.webContents.send('browser:changed', state);
  }

  function fail(error: string) {
    site.setVisible(false);
    update({ error, loading: false });
  }

  async function navigate(address: unknown) {
    const id = ++navigationId;
    let url: URL;
    try {
      url = websiteUrl(address, true);
    } catch (error) {
      contents.stop();
      fail(error instanceof Error ? error.message : 'Invalid website address.');
      return;
    }

    update({ url: url.href, error: '', loading: true });
    site.setVisible(true);
    try {
      await contents.loadURL(url.href);
    } catch {
      if (id === navigationId && !contents.isDestroyed() && !state.error) {
        fail('The website could not be loaded.');
      }
    }
  }

  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && permitsWebsiteUrl(event.url)) {
      site.setVisible(true);
      update({ url: event.url, error: '', loading: !event.isSameDocument });
    }
  });
  contents.on('did-navigate', (_event, url) => update({ url }));
  contents.on('did-redirect-navigation', (event) => {
    if (event.isMainFrame) update({ url: event.url });
  });
  contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
    if (mainFrame) update({ url });
  });
  contents.on('did-stop-loading', () => update({ loading: false }));
  contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
    if (mainFrame && code !== -3 && url === state.url) fail('Could not load this page (' + description + ').');
  });
  contents.on('render-process-gone', () => fail('The website renderer stopped. Reload to try again.'));

  function authorize(event: IpcMainInvokeEvent, count: number, args: unknown[]) {
    const frame = event.senderFrame;
    if (!frame || event.sender !== window.webContents || frame !== window.webContents.mainFrame ||
        frame.url !== shellUrl || args.length !== count) {
      throw new Error('Unauthorized browser request.');
    }
  }

  ipcMain.handle('browser:navigate', (event, ...args: unknown[]) => {
    authorize(event, 1, args);
    if (typeof args[0] !== 'string' || args[0].length > 4096) throw new Error('Invalid address payload.');
    return navigate(args[0]);
  });
  ipcMain.handle('browser:reload', (event, ...args: unknown[]) => {
    authorize(event, 0, args);
    if (state.error && state.url) return navigate(state.url);
    if (state.url) contents.reload();
  });
  ipcMain.handle('browser:state', (event, ...args: unknown[]) => {
    authorize(event, 0, args);
    return state;
  });
  window.on('closed', () => {
    for (const channel of ['browser:navigate', 'browser:reload', 'browser:state']) ipcMain.removeHandler(channel);
    contents.close();
  });

  await window.loadFile(shellPath);
  return { window, contents, navigate, getState: () => state };
}

