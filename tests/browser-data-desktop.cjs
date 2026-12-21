/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { app } = require('electron');
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = join(__dirname, '..');
const runtime = join(root, '.runtime');
mkdirSync(runtime, { recursive: true });
const profile = mkdtempSync(join(runtime, 'browser-data-smoke-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.enableSandbox();

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<title>Persistence fixture</title><h1>Persistence fixture</h1>');
});
const deadline = setTimeout(() => app.exit(1), 35_000);
app.on('window-all-closed', () => {});

async function closeWindow(window) {
  const done = new Promise((resolve) => window.once('closed', resolve));
  window.close();
  await done;
}

app.whenReady().then(async () => {
  const { createBrowserWindow } = require(join(root, 'dist-electron/main/window.js'));
  const { reviewExtension } = require(join(root, 'dist-electron/main/extensions.js'));
  const { BrowserData } = require(join(root, 'dist-electron/main/browser-data.js'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const database = join(profile, 'browser.sqlite');
  let data = new BrowserData(database);
  let browser = await createBrowserWindow(false, undefined, data);
  const fixture = join(profile, 'extension-fixture');
  mkdirSync(fixture);
  writeFileSync(join(fixture, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Local browser test', version: '1.0',
    content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['content.js'], run_at: 'document_end' }],
  }));
  writeFileSync(join(fixture, 'content.js'), 'document.documentElement.dataset.fixtureExtension = "loaded";');
  await browser.extensions.install(reviewExtension(fixture));
  assert.equal(browser.extensions.state()[0].loaded, true);
  await browser.run(['navigate', origin + '/normal?token=secret']);
  assert.equal(await browser.active().contents.executeJavaScript('document.documentElement.dataset.fixtureExtension'), 'loaded');
  await browser.run(['newFolder', 'Research']);
  const folder = data.entries().folders[0];
  for (let attempt = 0; browser.active().state.loading && attempt < 40; attempt++) await delay(25);
  await browser.run(['bookmarkActive', folder.id]);
  await browser.run(['pinTab', browser.active().state.id]);
  await browser.run(['new', browser.active().state.id]);
  await browser.run(['navigate', origin + '/second']);
  await browser.run(['groupTab', browser.active().state.id, 'Research']);
  await browser.run(['private']);
  await browser.run(['navigate', origin + '/private']);
  assert.equal(await browser.active().contents.executeJavaScript('document.documentElement.dataset.fixtureExtension'), undefined);
  assert.equal(browser.state().dataAvailable, false);
  assert.deepEqual(browser.state().recentSites, []);
  await browser.run(['normal']);
  data.search('fixture query');
  assert.ok(data.entries().visits.every((entry) => !/private|token/.test(entry.url)));
  const bookmarkId = data.entries().bookmarks[0].id;
  await browser.run(['moveBookmark', bookmarkId, 0]);
  assert.equal(data.entries().bookmarks[0].folderId, null);
  await closeWindow(browser.window);
  data.close();

  data = new BrowserData(database);
  const other = new BrowserData(join(profile, 'independent.sqlite'));
  assert.deepEqual(other.entries(), { visits: [], searches: [], bookmarks: [], folders: [] });
  other.close();
  browser = await createBrowserWindow(false, undefined, data);
  assert.equal(data.entries().bookmarks[0].folderId, null);
  assert.equal(data.entries().searches[0].query, 'fixture query');
  assert.ok(data.entries().visits.some((entry) => entry.url.endsWith('/second')));
  assert.equal(browser.tabs().length, 2);
  assert.equal(browser.extensions.state()[0].loaded, true);
  assert.equal(browser.tabs()[0].state.pinned, true);
  assert.equal(browser.tabs()[0].state.suspended, true);
  assert.equal(browser.active().state.url, origin + '/second');
  assert.equal(browser.active().state.group, 'Research');
  await browser.run(['panel', 'library']);
  const shell = browser.window.webContents;
  for (let attempt = 0; attempt < 40; attempt++) {
    const heading = await shell.executeJavaScript('document.querySelector(".settings-content h1")?.textContent');
    if (heading === 'Library') break;
    if (attempt === 39) assert.fail('The Library panel did not render.');
    await delay(50);
  }
  await shell.executeJavaScript(`(() => {
    const move = document.querySelector('.library-move');
    move.value = ${folder.id};
    move.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  for (let attempt = 0; data.entries().bookmarks[0].folderId !== folder.id && attempt < 40; attempt++) await delay(50);
  assert.equal(data.entries().bookmarks[0].id, bookmarkId);
  assert.equal(data.entries().bookmarks[0].folderId, folder.id);
  const key = browser.extensions.state()[0].key;
  await browser.run(['disableExtension', key]);
  assert.equal(browser.extensions.state()[0].loaded, false);
  await browser.run(['enableExtension', key]);
  await browser.run(['reloadExtension', key]);
  assert.equal(browser.extensions.state()[0].loaded, true);
  await browser.run(['removeExtension', key]);
  assert.deepEqual(browser.extensions.state(), []);
  await browser.run(['clearHistory']);
  assert.equal(data.entries().visits.length, 0);
  assert.equal(data.entries().searches.length, 0);
  assert.equal(data.entries().bookmarks.length, 1);
  await closeWindow(browser.window);
  data.close();
  clearTimeout(deadline);
  server.close();
  console.log('PASS persistent browsing history, bookmarks, folders, normal tab recovery, pinning, extension execution and private isolation');
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
