import { app } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { createBrowserWindow } from './window';

export async function runSmoke(browser: Awaited<ReturnType<typeof createBrowserWindow>>) {
  const timer = setTimeout(() => {
    console.error('Desktop smoke test timed out.');
    process.exit(1);
  }, 25_000);
  const server = createServer((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: 'http://phase-one-test.onion/' }).end();
    } else if (request.url === '/attachment') {
      response.writeHead(200, { 'Content-Disposition': 'attachment; filename=fixture.txt' }).end('fixture');
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>ZOVIK desktop fixture</h1>');
    }
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const { contents, window } = browser;
    const shell = window.webContents;
    assert.notEqual(contents.session, shell.session);
    assert.equal(await shell.executeJavaScript('document.querySelector("h1").textContent'), 'ZOVIK Browser');
    assert.match(await shell.executeJavaScript('window.zovik.navigate(42).catch(error => error.message)'), /Invalid address payload/);
    const loaded = new Promise<void>((resolve) => contents.once('did-finish-load', () => resolve()));
    await shell.executeJavaScript(`(() => {
      const field = document.querySelector('input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(url)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('form').requestSubmit();
    })()`);
    await loaded;
    if (process.platform === 'win32' || process.platform === 'darwin') {
      const metrics = app.getAppMetrics();
      for (const wc of [shell, contents]) {
        assert.equal(metrics.find(({ pid }) => pid === wc.getOSProcessId())?.sandboxed, true);
      }
    }
    assert.equal(await shell.executeJavaScript('[typeof require, typeof process].join(",")'), 'undefined,undefined');
    assert.equal(await contents.executeJavaScript('document.querySelector("h1").textContent'), 'ZOVIK desktop fixture');
    assert.equal(await contents.executeJavaScript('[typeof window.zovik, typeof require, typeof process].join(",")'), 'undefined,undefined,undefined');
    assert.equal(await contents.executeJavaScript('Notification.requestPermission()'), 'denied');
    assert.equal(await contents.executeJavaScript('window.open("/popup") === null', true), true);
    assert.equal(browser.getState().url, url + '/');
    const download = new Promise<boolean>((resolve) => {
      contents.session.once('will-download', (event) => resolve(event.defaultPrevented));
    });
    await contents.executeJavaScript('(() => { const link = document.createElement("a"); link.href = "/attachment"; link.download = "fixture.txt"; link.click(); })()', true);
    assert.equal(await download, true);
    await browser.navigate(url + '/redirect');
    assert.equal(contents.getURL(), url + '/');
    await shell.executeJavaScript('window.zovik.navigate("example.onion")');
    assert.match(browser.getState().error, /Tor workspace/);
    console.log('PASS desktop: shell IPC, rendered HTTP fixture, OS renderer sandboxes, sessions, bridge isolation, permission denial, popup denial, download cancellation, onion navigation and redirect rejection.');
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

