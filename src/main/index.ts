import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createBrowserWindow } from './window';

const smoke = process.argv.includes('--zovik-smoke');
const dataPath = join(app.getAppPath(), '.runtime', smoke ? 'smoke' : 'profile');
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
      const { runSmoke } = await import('./smoke.js');
      await runSmoke(browser);
      browser.window.destroy();
      app.exit(0);
    }
  }).catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });
}

