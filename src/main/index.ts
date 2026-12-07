import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createBrowserWindow } from './window';

const publicSmoke = process.argv.includes('--zovik-public-smoke');
const searchSmoke = process.argv.includes('--zovik-search-smoke');
const smoke = process.argv.includes('--zovik-smoke') || publicSmoke || searchSmoke;
const dataPath = join(app.getAppPath(), '.runtime', searchSmoke ? 'search-smoke' : publicSmoke ? 'public-smoke' : smoke ? 'smoke' : 'profile');
mkdirSync(dataPath, { recursive: true });
app.setPath('userData', dataPath);
app.setPath('sessionData', dataPath);
app.setAppLogsPath(join(dataPath, 'logs'));
app.enableSandbox();

if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('window-all-closed', () => { if (!smoke) app.quit(); });
  void app.whenReady().then(async () => {
    const browser = await createBrowserWindow(!smoke);
    app.on('second-instance', () => {
      if (browser.window.isMinimized()) browser.window.restore();
      browser.window.focus();
    });
    if (smoke) {
      if (searchSmoke) {
        const { runSearchSmoke } = await import('./search-smoke.js');
        await runSearchSmoke(browser);
      } else {
        const { runSmoke, runPublicSmoke } = await import('./smoke.js');
        if (publicSmoke) await runPublicSmoke(browser);
        else await runSmoke(browser);
      }
      browser.window.destroy();
      app.exit(0);
    }
  }).catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
}

