/* eslint-disable @typescript-eslint/no-require-imports */

const { app, webContents } = require('electron');
const { join } = require('node:path');
const { createServer } = require('node:http');
const { mkdirSync, writeFileSync } = require('node:fs');
const { setTimeout: sleep } = require('node:timers/promises');

const root = process.cwd();
const output = process.argv.find((argument) => argument.endsWith('.json'));
const profile = join(root, '.runtime', 'phase3', 'profiles', String(process.pid));
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.setAppLogsPath(join(profile, 'logs'));
app.enableSandbox();

const startup = Number(process.env.ZOVIK_BENCHMARK_LAUNCH_MS || Date.now());
const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html' });
  response.end('<title>Benchmark</title><main><h1>Local fixture</h1><p>Static benchmark page.</p></main>');
});

app.whenReady().then(async () => {
  const { createBrowserWindow } = require(join(root, 'dist-electron/main/window.js'));
  const browser = await createBrowserWindow(true);
  const shell = browser.window.webContents;
  await shell.executeJavaScript('new Promise(resolve => {const ready=()=>document.querySelector("h1") ? resolve() : setTimeout(ready, 15); ready()})');
  const startupMs = Date.now() - startup;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const fixture = 'http://127.0.0.1:' + server.address().port + '/';
  const scenarios = [];
  for (let count = 0; count <= 10; count++) {
    if (count > 1) await browser.run(['new', browser.state().activeId]);
    if (count > 0) await browser.run(['navigate', fixture + count]);
    if (![0, 1, 5, 10].includes(count)) continue;
    await sleep(1500);
    app.getAppMetrics();
    await sleep(2300);
    const metrics = app.getAppMetrics();
    scenarios.push({
      tabs: count, nativeContents: webContents.getAllWebContents().length,
      workingSetMiB: metrics.reduce((sum, entry) => sum + entry.memory.workingSetSize, 0) / 1024,
      cpuPercent: metrics.reduce((sum, entry) => sum + entry.cpu.percentCPUUsage, 0),
      processes: metrics.length,
    });
  }
  if (process.argv.includes('--measure-suspended')) {
    const active = browser.state().activeId;
    for (const tab of browser.state().tabs) if (tab.id !== active) await browser.run(['suspend', tab.id]);
    await sleep(1500);
    app.getAppMetrics();
    await sleep(2300);
    const metrics = app.getAppMetrics();
    scenarios.push({
      tabs: 10, suspended: browser.state().tabs.filter((tab) => tab.suspended).length,
      nativeContents: webContents.getAllWebContents().length,
      workingSetMiB: metrics.reduce((sum, entry) => sum + entry.memory.workingSetSize, 0) / 1024,
      cpuPercent: metrics.reduce((sum, entry) => sum + entry.cpu.percentCPUUsage, 0),
      processes: metrics.length,
    });
  }
  const result = { startupMs, scenarios };
  writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  browser.window.destroy();
  server.close();
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
