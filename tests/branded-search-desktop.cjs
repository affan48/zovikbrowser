/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { app } = require('electron');
const { mkdirSync, mkdtempSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = join(__dirname, '..');
const runtime = join(root, '.runtime');
mkdirSync(runtime, { recursive: true });
const profile = mkdtempSync(join(runtime, 'branded-search-smoke-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.enableSandbox();

const deadline = setTimeout(() => app.exit(1), 25_000);
app.whenReady().then(async () => {
  const { createBrowserWindow } = require(join(root, 'dist-electron/main/window.js'));
  const requests = [];
  const provider = {
    info: { id: 'brave', suggestions: true },
    async search(query, page) {
      requests.push({ query, page });
      return {
        results: [{ title: 'Fixture <img src=x>', url: 'https://example.com/', description: 'Controlled smoke fixture' }],
        more: page === 0,
        corrected: 'fixture query',
      };
    },
    async suggest(query) { return [query + ' suggestion']; },
  };
  const browser = await createBrowserWindow(false, provider);
  const shell = browser.window.webContents;

  async function until(script, expected) {
    for (let attempt = 0; attempt < 90; attempt++) {
      if (await shell.executeJavaScript(script) === expected) return;
      await delay(30);
    }
    assert.fail('Expected ' + JSON.stringify(expected) + ' from ' + script);
  }

  assert.equal(browser.state().preferences.engine, 'branded');
  await browser.run(['brandedSearch', '']);
  await until('document.querySelector(".branded-search h1")?.textContent', 'ZOVIK Search');
  await shell.executeJavaScript(`(() => {
    const field = document.querySelector('.branded-search-form input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'fix');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await until('document.querySelector("#branded-search-suggestions option")?.value', 'fix suggestion');
  await browser.run(['navigate', 'fixture qurey']);
  await until('document.querySelector(".branded-search-results h2")?.textContent', 'Fixture <img src=x>');
  assert.equal(await shell.executeJavaScript('document.querySelector(".branded-search-results h2 img")'), null);
  await until('document.querySelector(".branded-search-correction strong")?.textContent', 'fixture query');
  await shell.executeJavaScript('Array.from(document.querySelectorAll(".branded-search-pagination button")).find(button => button.textContent === "Next").click()');
  await until('document.querySelector(".branded-search-pagination span")?.textContent', 'Page 2');
  assert.deepEqual(requests, [{ query: 'fixture qurey', page: 0 }, { query: 'fixture qurey', page: 1 }]);
  await assert.rejects(browser.run(['brandedSearch', 'test example.onion']), /Tor/);
  const normalId = browser.state().activeId;
  await browser.run(['private']);
  assert.equal(browser.state().searchProvider, null);
  await assert.rejects(browser.run(['brandedSearch', '']), /normal tabs/);
  assert.match(await shell.executeJavaScript(`window.zovik.search(${normalId}, 'fixture qurey', 0).catch(error => error.message)`), /unavailable/);
  await browser.run(['normal']);
  await until('document.querySelector(".branded-search h1")?.textContent', 'ZOVIK Search');
  console.log('PASS branded Search home, results, text-only rendering, pagination, spelling and workspace isolation');
  clearTimeout(deadline);
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
