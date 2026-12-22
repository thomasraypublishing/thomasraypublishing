'use strict';
/* w73.test.js — the top bar slims down once the page scrolls, and settles.

   Slimming it takes 10px out of the page above the reader, and the browser
   keeps their place by taking 10px off the scroll position. When one line
   decided both ways, stopping just past it (25 to 34px down) put the page
   back above it: the bar grew, the page moved down, the bar slimmed, without
   end. Now it slims past the line and grows back only at the very top, where
   the browser does not move the page. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');
const { start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser');

const STOPS = [25, 28, 31, 34, 40];

for (const [engine, open] of [['Chromium', () => launch()], ['WebKit', () => webkit.launch()]]) {
  describe(`W73: the top bar settles wherever the page stops (${engine})`, () => {
    let site;
    let browser;
    before(async () => { [site, browser] = await Promise.all([start(), open()]); });
    after(async () => { await browser.close(); await stop(site); });

    for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
      it(`${viewport.width}px: one change on the way down, one at the top, none in between`, async () => {
        const { context, page, errors } = await newPage(browser, site.url, { viewport });
        try {
          await page.goto(`${site.url}/play/index.html`, { waitUntil: 'load' });
          await page.evaluate(() => {
            const bar = document.querySelector('nav.top');
            window.__changes = [];
            let was = bar.classList.contains('condensed');
            new MutationObserver(() => {
              const is = bar.classList.contains('condensed');
              if (is !== was) { was = is; window.__changes.push(is ? 'slim' : 'full'); }
            }).observe(bar, { attributes: true, attributeFilter: ['class'] });
          });
          /** Scroll there, give a bar that cannot settle time to show it, and report. */
          const stopAt = (y) => page.evaluate(async (to) => {
            const bar = document.querySelector('nav.top');
            window.__changes = [];
            window.scrollTo({ top: to, behavior: 'instant' });
            await new Promise((resolve) => { setTimeout(resolve, 1300); });
            return { changes: window.__changes, y: window.scrollY, slim: bar.classList.contains('condensed') };
          }, y);
          for (const y of STOPS) {
            assert.deepEqual((await stopAt(y)).changes, ['slim'], `stopped ${y}px down`);
            assert.deepEqual(await stopAt(0), { changes: ['full'], y: 0, slim: false }, `back to the top from ${y}px`);
          }
          const near = await stopAt(24);
          assert.deepEqual(near.changes, [], 'it changed before the line');
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      });
    }
  });
}
