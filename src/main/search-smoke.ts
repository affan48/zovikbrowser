
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';
import type { createBrowserWindow } from './window';

async function matchingContents(contents: WebContents, script: string, expected: RegExp) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const value: unknown = await contents.executeJavaScript(script);
    if (typeof value === 'string' && expected.test(value)) return value;
    await delay(50);
  }
  assert.fail('Timed out waiting for ' + expected);
}

export async function runSearchSmoke(browser: Awaited<ReturnType<typeof createBrowserWindow>>) {
  const timer = setTimeout(() => {
    console.error('Browser search smoke timed out.');
    process.exit(1);
  }, 45_000);
  try {
    const shell = browser.window.webContents;
    assert.equal(browser.state().preferences.engine, 'zovik');
    await matchingContents(shell, 'document.querySelector(".omnibox input")?.placeholder', /ZOVIK Search/);
    const contents = browser.active().contents;
    const loaded = new Promise<void>((resolve) => contents.once('did-finish-load', () => resolve()));
    await shell.executeJavaScript(`(() => {
      const field = document.querySelector('.omnibox input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'full text search');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.form.requestSubmit();
    })()`);
    await loaded;
    const first = new URL(contents.getURL());
    assert.equal(first.origin + first.pathname, 'http://127.0.0.1:8742/search');
    assert.equal(first.search, '');
    assert.equal(new URLSearchParams(first.hash.slice(1)).get('q'), 'full text search');
    const summary = 'document.querySelector(".summary")?.innerText';
    const title = 'document.querySelector(".results h2")?.innerText';
    let count = await matchingContents(contents, summary, /[1-9]\d* results? in the ZOVIK index/);
    console.log('PASS omnibox -> full text search | ' + count + ' | ' + await matchingContents(contents, title, /search|FTS5/i));

    for (const [query, pattern] of [
      ['sqlite cursor', /sqlite/i],
      ['asyncio tasks', /asyncio/i],
      ['pathlib paths', /pathlib/i],
      ['fastapi tutorial', /FastAPI/i],
      ['robots exclusion protocol', /9309|robots/i],
    ] as const) {
      await browser.run(['navigate', query]);
      const name = await matchingContents(contents, title, pattern);
      count = await matchingContents(contents, summary, /[1-9]\d* results? in the ZOVIK index/);
      console.log('PASS ' + query + ' | ' + count + ' | ' + name);
    }
    await browser.run(['navigate', 'zovikneverindexedxq7']);
    await matchingContents(contents, 'document.querySelector(".message h2")?.textContent', /^No results found$/);
    console.log('PASS honest no-results page');

    const token = process.env.ZOVIK_ADMIN_TOKEN;
    if (token) {
      await browser.run(['navigate', 'http://127.0.0.1:8742/admin']);
      await matchingContents(contents, 'document.querySelector("h1")?.textContent', /^Search administration$/);
      await contents.executeJavaScript(`(() => {
        const field = document.querySelector('input[type=password]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(token)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.form.requestSubmit();
      })()`);
      await matchingContents(contents, 'document.querySelector(".metrics")?.innerText', /Indexed pages[\s\S]+Enabled seeds[\s\S]+completed/i);
      console.log('PASS token-gated admin UI rendered the live indexing report');
    }
  } finally {
    clearTimeout(timer);
  }
}
