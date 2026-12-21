import { app } from 'electron';
import { personalTor } from './edition';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createBrowserWindow, WindowGroup } from './window';
import { BrowserData } from './browser-data';
import { Profiles, linkArgument } from './profiles';
import { ManagedSearch } from './search-service';

const startupArgs = process.argv.slice(0, process.argv.includes('--') ? process.argv.indexOf('--') : undefined);
const publicSmoke = startupArgs.includes('--zovik-public-smoke');
const searchSmoke = startupArgs.includes('--zovik-search-smoke');
const smoke = startupArgs.includes('--zovik-smoke') || publicSmoke || searchSmoke;
const requestedProfile = startupArgs.find((value) => value.startsWith('--profile='))?.slice(10);
if (requestedProfile !== undefined && !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(requestedProfile)) {
  throw new Error('Use a profile name of up to 32 lowercase letters, digits, hyphens or underscores.');
}
const profile = requestedProfile === undefined ? 'profile' : 'profile-' + requestedProfile;
const profileName = searchSmoke ? 'search-smoke' : publicSmoke ? 'public-smoke' : smoke ? 'smoke' : profile;
if (personalTor) {
  const personalRoot = join(app.getPath('appData'), 'ZOVIK Personal Tor Experimental');
  mkdirSync(personalRoot, { recursive: true });
  app.setPath('userData', personalRoot);
  app.setPath('sessionData', personalRoot);
  app.setAppUserModelId('com.zovik.browser.personal.tor.experimental');
}
const searchDirectory = app.isPackaged ? join(app.getPath('userData'), 'search') : join(app.getAppPath(), '.runtime', 'search');
const base = app.isPackaged ? app.getPath('userData') : join(app.getAppPath(), '.runtime');
const profiles = new Profiles(base,app.isPackaged,profile);
const dataPath = smoke ? (app.isPackaged ? join(base, 'profiles', profileName) : join(base,profileName)) : profiles.directory(profile);
mkdirSync(dataPath, { recursive: true });
app.setPath('userData', dataPath);
app.setPath('sessionData', dataPath);
app.setAppLogsPath(join(dataPath, 'logs'));
app.enableSandbox();

if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let search: ManagedSearch | undefined;
  app.on('before-quit', (event) => {
    if (!search) return;
    event.preventDefault();
    const owned = search;
    search = undefined;
    void owned.stop().finally(() => app.quit());
  });
  app.on('window-all-closed', () => { if (!smoke) app.quit(); });
  void app.whenReady().then(async () => {
    if (!smoke || searchSmoke) search = new ManagedSearch(app.getAppPath(), process.resourcesPath, searchDirectory, app.isPackaged);
    let data: BrowserData | undefined;
    if (!smoke) {
      try { data = new BrowserData(join(dataPath, 'browser.sqlite')); }
      catch (error) { console.error('Could not open profile data. History and session saving are unavailable.', error); }
      const normalWindows = new Set<Awaited<ReturnType<typeof createBrowserWindow>>>();
      const group: WindowGroup = new WindowGroup(async (privateOnly) => {
        const browser=await createBrowserWindow(true, undefined, privateOnly ? undefined : data, undefined, search, group, privateOnly);
        if (!privateOnly) {
          normalWindows.add(browser);
          browser.window.once('closed',()=>normalWindows.delete(browser));
        }
      },profiles);
      async function openLink(url:string) {
        await group.focusNormal();
        const browser=normalWindows.values().next().value;
        if (!browser) return;
        if (browser.active().state.url) await browser.run(['new',browser.state().activeId]);
        await browser.run(['navigate',url]);
      }
      app.once('will-quit', () => data?.close());
      await group.open(false);
      app.on('second-instance', (_event,argv) => {
        const link=linkArgument(argv);
        if (link) void openLink(link).catch(()=>console.error('Unable to open Windows link.'));
        else void group.focusNormal();
      });
      const link=linkArgument(process.argv);
      if (link) await openLink(link);
      if (!personalTor) void group.updates.start().catch(() => console.error('Update configuration unavailable.'));
      return;
    }
    const browser = await createBrowserWindow(false, undefined, data, undefined, search);
    {
      if (searchSmoke) {
        const { runSearchSmoke } = await import('./search-smoke.js');
        await runSearchSmoke(browser, startupArgs.includes('--zovik-search-lifecycle') ? () => search?.interruptOwnedProcess() ?? false : undefined);
      } else {
        const { runSmoke, runPublicSmoke } = await import('./smoke.js');
        if (publicSmoke) await runPublicSmoke(browser);
        else await runSmoke(browser);
      }
      await new Promise<void>((resolve) => {
        browser.window.once('closed', resolve);
        browser.window.close();
      });
      await search?.stop();
      app.exit(0);
    }
  }).catch(async (error: unknown) => {
    console.error(error);
    await search?.stop();
    app.exit(1);
  });
}

