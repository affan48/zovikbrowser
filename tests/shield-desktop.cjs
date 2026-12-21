/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { app, dialog } = require('electron');
const { createHash } = require('node:crypto');
const { mkdirSync, mkdtempSync, readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = join(__dirname, '..');
const runtime = join(root, '.runtime');
mkdirSync(runtime, { recursive: true });
const profile = mkdtempSync(join(runtime, 'shield-smoke-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.enableSandbox();

const payload = Buffer.from('Controlled ZOVIK download test.\r\n'.repeat(16384));
const server = createServer((request, response) => {
  if (!request.url.startsWith('/download')) {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<title>Download fixture</title><h1>Download fixture</h1>');
    return;
  }
  const range = /^bytes=(\d+)-$/.exec(request.headers.range || '');
  let offset = range ? Number(range[1]) : 0;
  const headers = {
    'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename="fixture.txt"',
    'Accept-Ranges': 'bytes', 'Content-Length': payload.length - offset, ETag: '"fixture-1"',
    'Last-Modified': 'Mon, 01 Jan 2024 00:00:00 GMT',
  };
  if (range) headers['Content-Range'] = 'bytes ' + offset + '-' + (payload.length - 1) + '/' + payload.length;
  response.writeHead(range ? 206 : 200, headers);
  const timer = setInterval(() => {
    response.write(payload.subarray(offset, offset + 16384));
    offset += 16384;
    if (offset >= payload.length) { clearInterval(timer); response.end(); }
  }, 35);
  response.on('close', () => clearInterval(timer));
});
const deadline = setTimeout(() => app.exit(1), 40_000);

async function until(check, context) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(35);
  }
  assert.fail(context);
}

app.whenReady().then(async () => {
  const { createBrowserWindow } = require(join(root, 'dist-electron/main/window.js'));
  const { safeFilename } = require(join(root, 'dist-electron/main/downloads.js'));
  const { BrowserData } = require(join(root, 'dist-electron/main/browser-data.js'));
  assert.equal(safeFilename('CON .txt'), 'download.bin');
  assert.doesNotMatch(safeFilename('test:...\\bad.txt'), /[:\\]/);
  const dbPath = join(profile, 'browser.sqlite');
  const data = new BrowserData(dbPath);
  const scanner = {
    name: 'Deterministic test scanner',
    available: true,
    async scan(path) {
      assert.deepEqual(readFileSync(path), payload);
      return 'no-threat-reported';
    },
  };
  const browser = await createBrowserWindow(false, undefined, data, scanner);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  await browser.run(['navigate', origin]);
  const contents = browser.active().contents;
  const manager = browser.downloadManager;
  const denied = new Promise((resolve) =>
    contents.session.once('will-download', (event) => resolve(event.defaultPrevented)));
  contents.downloadURL(origin + '/download-unapproved');
  assert.equal(await denied, true);
  assert.deepEqual(manager.rows(), []);

  await manager.begin(contents, origin + '/download');
  const pending = await until(() => manager.rows().find((row) => row.state === 'downloading' && row.received > 0), 'No download progress.');
  await browser.run(['pauseDownload', pending.id]);
  const paused = await until(() => manager.rows().find((row) => row.id === pending.id && row.state === 'paused'), 'The fixture did not pause.');
  assert.equal(paused.canResume, true);
  await browser.run(['resumeDownload', pending.id]);
  const stored = await until(() => manager.rows().find((row) => row.id === pending.id && row.state === 'quarantined'), 'File was not quarantined.');
  assert.equal(stored.hash, createHash('sha256').update(payload).digest('hex'));
  assert.equal(manager.canExport(stored.id), undefined);
  await browser.run(['scanDownload', stored.id]);
  assert.equal(manager.canExport(stored.id)?.scan, 'no-threat-reported');
  const output = join(profile, 'verified-fixture.txt');
  await manager.saveAs(stored.id, output);
  assert.deepEqual(readFileSync(output), payload);
  if (process.platform === 'win32') assert.match(readFileSync(output + ':Zone.Identifier', 'utf8'), /ZoneId=3/);
  await assert.rejects(manager.saveAs(stored.id, output));

  await manager.begin(contents, origin + '/download-cancel');
  const another = await until(() => manager.rows().find((row) => row.id !== stored.id && row.state === 'downloading'), 'No second download.');
  await browser.run(['cancelDownload', another.id]);
  await until(() => manager.rows().some((row) => row.id === another.id && row.state === 'cancelled'), 'Cancellation was not recorded.');
  await browser.run(['protection', 'maximum']);
  const maximumDenied = new Promise((resolve) =>
    contents.session.once('will-download', (event) => resolve(event.defaultPrevented)));
  await manager.begin(contents, origin + '/download-maximum');
  assert.equal(await maximumDenied, true);
  manager.cancelPending();
  await browser.run(['protection', 'enhanced']);
  const enhancedDenied = new Promise((resolve) =>
    contents.session.once('will-download', (event) => resolve(event.defaultPrevented)));
  await manager.begin(contents, origin + '/download-enhanced');
  assert.equal(await enhancedDenied, true);
  manager.cancelPending();

  await browser.run(['panel', 'shield']);
  assert.equal(browser.state().shield.connection, 'http');
  assert.equal(browser.state().shield.scanner, 'available');
  await browser.run(['private']);
  await browser.run(['navigate', origin]);
  const privateContents = browser.active().contents;
  const privateDenied = new Promise((resolve) =>
    privateContents.session.once('will-download', (event) => resolve(event.defaultPrevented)));
  privateContents.downloadURL(origin + '/download-private');
  assert.equal(await privateDenied, true);
  await browser.run(['panel', 'shield']);
  assert.deepEqual(browser.state().shield.events, []);
  assert.equal(browser.state().downloads, null);
  await browser.run(['normal']);
  await browser.active().contents.executeJavaScript('localStorage.setItem("shieldFixture", "stored")');
  const originalPrompt = dialog.showMessageBox;
  try {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    await browser.run(['clearProfileSiteData']);
  } finally { dialog.showMessageBox = originalPrompt; }
  assert.equal(browser.tabs().length, 1);
  await browser.run(['navigate', origin]);
  assert.equal(await browser.active().contents.executeJavaScript('localStorage.getItem("shieldFixture")'), null);
  const done = new Promise((resolve) => browser.window.once('closed', resolve));
  browser.window.close();
  await done;
  data.close();
  const reopened = new BrowserData(dbPath);
  assert.equal(reopened.downloads().find((item) => item.id === stored.id)?.hash, stored.hash);
  reopened.close();
  clearTimeout(deadline);
  server.close();
  console.log('PASS approved download, progress, pause/resume, cancellation, quarantine hash, mocked scan and export, persisted history, Shield, site-data clearing and private isolation');
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
