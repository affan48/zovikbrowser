
import { app } from 'electron';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromeHeight, sidebarWidth, menuWidth } from '../shared/browser';
import type { createBrowserWindow } from './window';

type Browser = Awaited<ReturnType<typeof createBrowserWindow>>;
const icon = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAaSURBVDhPYxhmwK1py38ocxSMglFAEmBgAAAPYQJ8lZw3GwAAAABJRU5ErkJggg==', 'base64');

async function until(condition: () => boolean, name: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await delay(40);
  }
  assert.fail('Timed out waiting for ' + name);
}

export async function runSmoke(browser: Browser) {
  const timer = setTimeout(() => {
    console.error('Desktop smoke test timed out.');
    process.exit(1);
  }, 40_000);
  const server = createServer((request, response) => {
    switch (request.url) {
      case '/redirect':
        response.writeHead(302, { Location: 'http://phase-one-test.onion/' }).end();
        return;
      case '/attachment':
        response.writeHead(200, { 'Content-Disposition': 'attachment; filename=fixture.txt' }).end('fixture');
        return;
      case '/favicon.png':
        response.writeHead(200, { 'Content-Type': 'image/png' }).end(icon);
        return;
      case '/reset':
        request.socket.destroy();
        return;
      case '/slow':
        setTimeout(() => response.writeHead(200).end('slow'), 1200).unref();
        return;
      default: {
        const title = request.url === '/second' ? 'Second page' : 'ZOVIK desktop fixture';
        response.writeHead(200, { 'Content-Type': 'text/html' })
          .end('<title>' + title + '</title><link rel="icon" href="/favicon.png"><h1>' + title + '</h1>');
      }
    }
  });
  const { window, run, active, state } = browser;
  const shell = window.webContents;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const first = active();
    const contents = first.contents;
    assert.notEqual(contents.session, shell.session);

    const heading = await shell.executeJavaScript(`new Promise((resolve) => {
      let attempts = 0;
      function check() {
        const heading = document.querySelector('h1');
        if (heading || ++attempts > 100) resolve(heading?.textContent ?? document.body.innerText);
        else setTimeout(check, 25);
      }
      check();
    })`);
    assert.equal(heading, 'ZOVIK Browser');
    if (process.argv.includes('--zovik-capture')) {
      browser.window.show();
      await new Promise((resolve) => setTimeout(resolve, 900));
      const image = await shell.capturePage();
      writeFileSync(join(app.getPath('userData'), 'phase-two-preview.png'), image.toPNG());
    }
    assert.match(await shell.executeJavaScript('window.zovik.navigate(42).catch(error => error.message)'), /Invalid address payload/);
    const loaded = new Promise<void>((resolve) => contents.once('did-finish-load', () => resolve()));
    await shell.executeJavaScript(`(() => {
      const field = document.querySelector('input[aria-label="Website address"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(url)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.form.requestSubmit();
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
    assert.equal(first.state.url, url + '/');
    const download = new Promise<boolean>((resolve) => {
      contents.session.once('will-download', (event) => resolve(event.defaultPrevented));
    });
    await contents.executeJavaScript('(() => { const link = document.createElement("a"); link.href = "/attachment"; link.download = "fixture.txt"; link.click(); })()', true);
    assert.equal(await download, true);
    await run(['navigate', url + '/redirect']);
    assert.equal(contents.getURL(), url + '/');
    await shell.executeJavaScript('window.zovik.navigate("example.onion")');
    assert.match(first.state.error?.message ?? '', /Tor workspace/);
    console.log('PASS Phase 1 desktop regressions');

    await run(['navigate', url]);
    await until(() => first.state.title === 'ZOVIK desktop fixture', 'title: ' + JSON.stringify(first.state));
    await until(() => first.state.favicon.startsWith('data:image/png;'), 'favicon: ' + JSON.stringify(first.state));
    await run(['navigate', url + '/second']);
    await until(() => first.state.title === 'Second page' && first.state.canBack, 'second page');
    await run(['back']);
    await until(() => first.state.url === url + '/' && first.state.canForward && !first.state.loading, 'back');
    await run(['forward']);
    await until(() => first.state.url === url + '/second' && !first.state.loading, 'forward');
    await run(['home']);
    assert.equal(active().state.id, first.state.id);
    assert.equal(active().state.url, '');
    await run(['back']);
    assert.equal(active().state.url, url + '/second');
    const request = run(['navigate', url + '/slow']);
    await until(() => first.state.loading, 'loading indicator');
    await run(['stop']);
    await request;
    assert.equal(first.state.loading, false);
    assert.equal(first.state.url, url + '/second');
    await run(['reload']);
    await until(() => !first.state.loading && first.state.title === 'Second page', 'reload');

    await run(['navigate', url + '/reset']);
    assert.equal(first.state.error?.code, 'ERR_EMPTY_RESPONSE');
    assert.equal(first.view.getVisible(), false);
    const errorText = await shell.executeJavaScript(`new Promise(resolve => {
      let tries = 0;
      function update() {
        const text = document.querySelector('[role=alert]')?.innerText ?? '';
        if (text.includes('ERR_EMPTY_RESPONSE') || ++tries >= 50) resolve(text);
        else setTimeout(update, 25);
      }
      update();
    })`);
    assert.match(errorText, /ERR_EMPTY_RESPONSE/);
    await run(['navigate', url + '/second']);

    await run(['new', first.state.id]);
    const blank = active();
    assert.notEqual(blank.state.id, first.state.id);
    assert.equal(blank.state.url, '');
    await run(['moveTab', blank.state.id, first.state.id]);
    assert.deepEqual(browser.tabs().map((tab) => tab.state.id), [blank.state.id, first.state.id]);
    assert.equal(active().state.id, blank.state.id);
    assert.equal(first.view.getVisible(), false);
    await run(['activate', first.state.id]);
    await run(['duplicate', first.state.id]);
    const duplicate = active();
    assert.notEqual(duplicate.contents, contents);
    assert.equal(duplicate.contents.session, contents.session);
    assert.equal(duplicate.state.url, url + '/second');
    assert.equal(duplicate.state.canBack, true);
    const closedRenderer = duplicate.contents;
    await run(['close', duplicate.state.id]);
    assert.equal(closedRenderer.isDestroyed(), true);
    await run(['reopen']);
    assert.equal(active().state.url, url + '/second');
    assert.equal(active().state.canBack, true);
    await run(['close', blank.state.id]);
    assert.equal(browser.tabs().length, 2);
    await run(['activate', first.state.id]);

    await run(['permission', url, 'notifications', 'allow']);
    assert.equal(await contents.executeJavaScript('Notification.requestPermission()'), 'granted');
    await run(['permission', url, 'notifications', 'block']);
    assert.equal(await contents.executeJavaScript('Notification.requestPermission()'), 'denied');
    await assert.rejects(run(['permission', 'https://example.com', 'notifications', 'allow']), /active website changed/);
    await run(['permission', url, 'notifications', 'allow']);
    assert.equal(await contents.executeJavaScript('navigator.permissions.query({name: "geolocation"}).then(status => status.state)'), 'denied');
    await run(['permission', url, 'geolocation', 'allow']);
    assert.equal(await contents.executeJavaScript('navigator.permissions.query({name: "geolocation"}).then(status => status.state)'), 'granted');
    await run(['permission', url, 'geolocation', 'default']);
    assert.equal(await contents.executeJavaScript('navigator.permissions.query({name: "geolocation"}).then(status => status.state)'), 'denied');
    await contents.executeJavaScript('localStorage.setItem("mode", "normal"); document.cookie = "profile=normal; path=/"');
    await run(['private']);
    assert(state().privateMode);
    assert.equal(state().tabs.length, 1);
    assert.equal(state().canReopen, false);
    await run(['navigate', url]);
    const isolated = active();
    const privateSession = isolated.contents.session;
    assert.equal(privateSession.isPersistent(), false);
    assert.notEqual(privateSession, contents.session);
    assert.equal(await isolated.contents.executeJavaScript('localStorage.getItem("mode")'), null);
    assert.equal(await isolated.contents.executeJavaScript('document.cookie'), '');
    assert.equal(await isolated.contents.executeJavaScript('Notification.requestPermission()'), 'denied');
    await isolated.contents.executeJavaScript('localStorage.setItem("mode", "private"); document.cookie = "profile=private; path=/"');
    await run(['new', isolated.state.id]);
    await run(['navigate', url]);
    assert.equal(active().contents.session, privateSession);
    assert.equal(await active().contents.executeJavaScript('localStorage.getItem("mode")'), 'private');
    await run(['normal']);
    assert.equal(active().state.id, first.state.id);
    assert.equal(await contents.executeJavaScript('localStorage.getItem("mode")'), 'normal');
    await run(['private']);
    await run(['close', active().state.id]);
    await run(['close', isolated.state.id]);
    assert.equal(state().privateMode, false);
    assert.equal(state().hasPrivateWorkspace, false);
    assert.deepEqual(await privateSession.cookies.get({ url }), []);
    await run(['private']);
    await run(['navigate', url]);
    assert.notEqual(active().contents.session, privateSession);
    assert.equal(await active().contents.executeJavaScript('localStorage.getItem("mode")'), null);
    await run(['close', active().state.id]);

    if (state().preferences.sidebar) await run(['sidebar']);
    window.setContentSize(1050, 690);
    await until(() => first.view.getBounds().width === 1050, 'window resize');
    assert.deepEqual(first.view.getBounds(), { x: 0, y: chromeHeight, width: 1050, height: 690 - chromeHeight });
    await run(['sidebar']);
    await run(['panel', 'menu']);
    assert.deepEqual(first.view.getBounds(), { x: sidebarWidth, y: chromeHeight, width: 1050 - sidebarWidth - menuWidth, height: 690 - chromeHeight });
    window.setContentSize(720, 550);
    await until(() => first.view.getBounds().width === 720 - menuWidth, 'narrow window panel layout');
    assert.equal(first.view.getBounds().x, 0);
    await run(['panel', 'settings']);
    assert.equal(first.view.getVisible(), false);
    const previousTheme = state().preferences.theme;
    await run(['theme', previousTheme === 'dark' ? 'light' : 'dark']);
    await delay(80);
    assert.equal(await shell.executeJavaScript('document.querySelector(".browser").dataset.theme'), state().preferences.theme);
    await run(['theme', previousTheme]);
    await run(['panel', null]);
    await run(['sidebar']);
    await run(['fullscreen']);
    await until(() => state().fullscreen && first.view.getBounds().y === 0, 'fullscreen');
    await run(['fullscreen']);
    await until(() => !state().fullscreen && first.view.getBounds().y === chromeHeight, 'fullscreen exit');
    await run(['shortcutSave', state().preferences.shortcuts.length, 'Fixture shortcut', url]);
    assert.equal(state().preferences.shortcuts.at(-1)?.name, 'Fixture shortcut');
    await run(['shortcutRemove', state().preferences.shortcuts.length - 1]);
    console.log('PASS Phase 2 desktop: tab lifecycle, metadata, history, reload, stop, navigation errors, permissions, private storage isolation and cleanup, resize, fullscreen, theme and shortcuts');

    await assert.rejects(run(['suspend', first.state.id]), /protected/);
    await run(['new', first.state.id]);
    const lazy = active();
    assert.equal(lazy.currentView, undefined);
    await run(['excludeHost', '127.0.0.1']);
    await assert.rejects(run(['suspend', first.state.id]), /protected/);
    await run(['includeHost', '127.0.0.1']);
    const before = first.contents;
    const original = first.state.url;
    const history = before.navigationHistory.length();
    await until(() => !first.state.loading && !before.isLoading(), 'background page finished loading');
    await run(['suspend', first.state.id]);
    assert(first.state.suspended);
    assert(before.isDestroyed());
    assert.equal(first.currentView, undefined);
    await run(['panel', 'performance']);
    await run(['performanceSample']);
    assert((state().performanceMetrics?.workingSetMiB ?? 0) > 0);
    assert.equal(state().performanceMetrics?.suspendedTabs, 1);
    await run(['activate', first.state.id]);
    await until(() => !first.state.suspended && !first.state.loading && first.state.url === original, 'native restoration');
    assert.notEqual(first.contents, before);
    assert.equal(first.contents.navigationHistory.length(), history);
    assert.equal(await first.contents.executeJavaScript('typeof window.zovik'), 'undefined');
    console.log('PASS Phase 3A desktop: lazy blank tab, protected suspension, renderer release, history restoration and real process metrics');
    const certificate = process.env.ZOVIK_TLS_FIXTURE_CERT;
    const key = process.env.ZOVIK_TLS_FIXTURE_KEY;
    if (certificate && key) {
      const tls = createHttpsServer({ cert: readFileSync(certificate), key: readFileSync(key) },
        (_request, response) => response.end('This response must not be rendered.'));
      await new Promise<void>((resolve, reject) => { tls.once('error', reject); tls.listen(0, '127.0.0.1', resolve); });
      try {
        const address = tls.address() as AddressInfo;
        await run(['navigate', 'https://127.0.0.1:' + address.port]);
        assert.match(active().state.error?.code ?? '', /^ERR_CERT/);
        console.log('PASS Chromium rejected the untrusted local TLS certificate');
      } finally { tls.close(); }
    }
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

export async function runPublicSmoke(browser: Browser) {
  const timer = setTimeout(() => {
    console.error('Public website smoke timed out.');
    process.exit(1);
  }, 45_000);
  try {
    for (const [address, pattern] of [
      ['https://example.com/', /Example Domain/i],
      ['https://www.wikipedia.org/', /Wikipedia/i],
      ['https://www.google.com/', /Google/i],
    ] as const) {
      await browser.run(['navigate', address]);
      const { state, contents } = browser.active();
      assert.equal(state.error, null, JSON.stringify(state.error));
      const heading = await contents.executeJavaScript('document.title + " " + document.body.innerText.slice(0, 1000)');
      assert.match(heading, pattern);
      assert.equal(new URL(contents.getURL()).protocol, 'https:');
      await until(() => !browser.active().state.loading, 'HTTPS page committed');
      await browser.run(['panel', 'shield']);
      assert.equal(browser.state().shield?.connection, 'https');
      console.log('PASS public HTTPS render: ' + contents.getURL() + ' | ' + contents.getTitle().slice(0, 80));
    }
  } finally {
    clearTimeout(timer);
  }
}

