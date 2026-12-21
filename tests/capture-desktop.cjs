/* eslint-disable @typescript-eslint/no-require-imports */
const {app} = require('electron');
const {join} = require('node:path');
const {mkdtempSync,writeFileSync} = require('node:fs');
const {setTimeout:delay} = require('node:timers/promises');
const root = join(__dirname,'..');
const runtime = join(root,'.runtime');
const profile = mkdtempSync(join(runtime,'capture-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.enableSandbox();
app.whenReady().then(async () => {
  const {ManagedSearch} = require('../dist-electron/main/search-service.js');
  const {createBrowserWindow} = require('../dist-electron/main/window.js');
  const service = new ManagedSearch(root,process.resourcesPath,join(runtime,'search'),false);
  try {
    const browser = await createBrowserWindow(true,undefined,undefined,undefined,service);
    async function capture(contents,name) {
      await delay(1000);
      const image = await contents.capturePage();
      if (image.isEmpty()) throw Error('Empty capture');
      writeFileSync(join(runtime,name+'.png'),image.toPNG());
      console.log('Captured',name);
    }
    await browser.run(['private']);
    await capture(browser.window.webContents,'private-workspace');
    await browser.run(['normal']);
    await browser.run(['navigate','Python']);
    const contents = browser.active().contents;
    for(let i=0;i<100;i++){
      if(await contents.executeJavaScript('Boolean(document.querySelector(".results a[href*=python]"))')){
        await capture(contents,'python-results');
        return;
      }
      await delay(100);
    }
    throw Error('Python result missing');
  } finally { await service.stop(); }
}).then(()=>app.exit(0)).catch(error=>{ console.error(error);app.exit(1); });
