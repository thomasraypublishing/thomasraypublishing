'use strict';
/* w74.test.js — turning Reduce Motion on (or off) always reaches the page.
   In Chromium, reading a MediaQueryList's `matches` after the setting changed
   and before the browser reports the change uses the report up: that object's
   `change` event never fires. Page code reads the motion state all the time,
   so motion.js listens on an object nothing reads. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser');
const { webkit } = require('playwright');

for (const [engine, open] of Object.entries({ Chromium: launch, WebKit: () => webkit.launch() })) {
  describe(`W74: Reduce Motion is never missed (${engine})`, () => {
    let site;
    let browser;
    before(async () => { site = await start(); browser = await open(); });
    after(async () => { await browser?.close(); await stop(site); });

    it('ten switches while the page keeps reading its motion state', async () => {
      const { page, context, errors } = await newPage(browser, site.url, { reducedMotion: 'reduce' });
      try {
        await page.goto(`${site.url}/play/index.html`, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__trpMotion, null, { polling: 50 });
        // Read between every two tasks, so one read always lands before the report.
        await page.evaluate(() => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => { void window.__trpMotion.reduced; port2.postMessage(0); };
          port2.postMessage(0);
        });
        for (let i = 0; i < 10; i++) {
          const [setting, state] = i % 2 ? ['reduce', 'reduced'] : ['no-preference', 'full'];
          await page.emulateMedia({ reducedMotion: setting });
          await page.waitForFunction((want) => document.documentElement.dataset.motion === want, state, { polling: 50, timeout: 5000 })
            .catch(() => assert.fail(`switch ${i + 1}: Reduce Motion is "${setting}" and the page did not follow`));
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  });
}
