import { app } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { WebContents } from 'electron';
import type { createBrowserWindow } from './window';

async function matchingContents(contents: WebContents, script: string, expected: RegExp) {
  for (let attempt = 0; attempt < 320; attempt++) {
    const value: unknown = await contents.executeJavaScript(script);
    if (typeof value === 'string' && expected.test(value)) return value;
    await delay(50);
  }
  assert.fail('Timed out waiting for ' + expected);
}

const resultLinks = 'Array.from(document.querySelectorAll(".results a[href]")).map(link => link.href).join(" ")';

export async function runSearchSmoke(browser: Awaited<ReturnType<typeof createBrowserWindow>>, interruptSearch?: () => boolean) {
  const timer = setTimeout(() => {
    console.error('Browser search smoke timed out.');
    process.exit(1);
  }, 75_000);
  try {

    const shell = browser.window.webContents;
    if (process.argv.includes('--zovik-capture')) browser.window.show();
    assert.equal(browser.state().preferences.engine, 'zovik');
    const contents = browser.active().contents;
    if (interruptSearch) {
      await browser.run(['navigate', 'dropteez']);
      await matchingContents(contents, 'document.querySelector(".results a")?.href', /dropteez\.store/i);
    }
    await matchingContents(shell, 'document.querySelector(".omnibox input")?.placeholder', /ZOVIK Search/);
    shell.focus();
    await delay(250);
    await shell.executeJavaScript('document.querySelector(".omnibox input").select()');
    await shell.insertText('drop');
    await matchingContents(shell, 'Array.from(document.querySelectorAll("#zovik-suggestions [role=option]")).map(item => item.textContent).join(" ")', /dropteez/i);
    await browser.run(['navigate', 'droptee']);
    const address = new URL(contents.getURL());
    assert.equal(address.origin + address.pathname, 'http://127.0.0.1:8742/search');
    assert.equal(new URLSearchParams(address.hash.slice(1)).get('q'), 'droptee');
    await matchingContents(contents, 'document.querySelector(".results a")?.href', /dropteez\.store/i);
    await matchingContents(contents, 'document.querySelector(".summary")?.textContent', /Showing matches|result/);
    await contents.executeJavaScript('Array.from(document.querySelectorAll("a")).find(link => link.textContent.includes("instead"))?.click()');
    await matchingContents(contents, 'document.querySelector(".message h2")?.textContent', /No results/);
    for (const [query, expected] of [
      ['dropteez', /dropteez\.store/i], ['Python', /docs\.python\.org/i],
      ['PostgreSQL', /postgresql\.org/i], ['Pakistan', /\.pk\/|openstreetmap\.org/i],
    ] as const) {
      await browser.run(['navigate', query]);
      await matchingContents(contents, resultLinks, expected);
      console.log('PASS live ZOVIK query ' + query);
    }
    if (interruptSearch) {
      assert.equal(interruptSearch(), true, 'the browser must own the service while running this test');
      await browser.run(['navigate', 'PostgreSQL']);
      await matchingContents(contents, resultLinks, /postgresql\.org/i);
      assert.equal(interruptSearch(), true, 'the browser must own its automatically restarted service');
      await contents.executeJavaScript('location.hash = "q=Python"');
      await matchingContents(contents, resultLinks, /docs\.python\.org/i);
      console.log('PASS automatic reconnection after two managed Search crashes');
    }
    if (process.argv.includes('--zovik-capture')) {
      browser.window.show();
      browser.window.focus();
      await browser.run(['new', browser.active().state.id]);
      const capture = browser.active().contents;
      await browser.run(['navigate', 'droptee']);
      await matchingContents(capture, 'document.querySelector(".results a")?.href', /dropteez\.store/i);
      await delay(900);
      writeFileSync(join(app.getPath('userData'), 'phase-four-search.png'), (await capture.capturePage()).toPNG());
    }
    console.log('PASS independent default, live omnibox completion and fuzzy Dropteez result');
  } finally {
    clearTimeout(timer);
  }
}
