'use strict';
/* w41.test.js — the Trade RC landing page under enlarged text, Pause and a
   screen reader (review findings IMP-08, IMP-12, IMP-13 and IMP-26).

   At 320 px with the text doubled the page must stay 320 px wide; a paused
   visitor gets no dithering portrait; the typing demo types an aria-hidden
   copy while the real transcript stays in the page; and no plain div or span
   carries a label. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require('playwright');
const { ROOT, start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser.js');

const PAGE = 'trade-rc/index.html';
const PANE = '#rooms-demo .pane-body';
const CSS = fs.readFileSync(path.join(ROOT, 'trade-rc', 'trade-rc.css'), 'utf8');
const DOUBLED = `${CSS}\nhtml { font-size: 200%; }\n`;
// WebKit logs this for the speculation-rules prefetch over the test server's
// plain http; the live site is https (see craft.test.js).
const unexpected = (errors) => errors.filter((e) => e !== 'Prefetch request denied: URL must be secure (HTTPS)');

describe('W41: Trade RC with enlarged text, Pause and a screen reader', () => {
  let site;
  const browsers = {};

  before(async () => {
    site = await start();
    browsers.chromium = await launch();
    browsers.webkit = await webkit.launch();
  });
  after(async () => {
    await browsers.chromium.close();
    await browsers.webkit.close();
    await stop(site);
  });

  /** Open the page past its first-visit connect overlay. `doubled` serves the
      stylesheet with the root font at 200%. */
  async function open({ engine = 'chromium', query = '', doubled = false, ...options } = {}) {
    const made = await newPage(browsers[engine], site.url, { viewport: { width: 1280, height: 600 }, ...options });
    if (doubled) {
      await made.context.route('**/trade-rc/trade-rc.css', (route) => route.fulfill({ contentType: 'text/css', body: DOUBLED }));
    }
    await made.context.addInitScript(() => { try { sessionStorage.setItem('trc-booted', '1'); } catch { /* no storage */ } });
    await made.page.goto(`${site.url}/${PAGE}${query}`, { waitUntil: 'load' });
    await made.page.evaluate(() => document.fonts && document.fonts.ready.then(() => true));
    return made;
  }

  const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  describe('320 px with the text doubled (IMP-08)', () => {
    for (const engine of ['chromium', 'webkit']) {
      for (const query of ['', '?static=1']) {
        it(`${engine}, ${query || 'motion on'}: the page is 320 wide and no pane bar is clipped`, async () => {
          const { context, page, errors } = await open({ engine, query, doubled: true, viewport: { width: 320, height: 640 } });
          try {
            const m = await page.evaluate(() => ({
              root: getComputedStyle(document.documentElement).fontSize,
              motion: document.documentElement.dataset.motion,
              width: document.documentElement.scrollWidth,
              clipped: [...document.querySelectorAll('.pane-bar')]
                .filter((b) => b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight)
                .map((b) => b.textContent.trim()),
            }));
            assert.equal(m.root, '32px', 'the text was not doubled, so this measures nothing');
            assert.equal(m.motion, query ? 'static' : 'full');
            assert.equal(m.width, 320, `the page is ${m.width} px wide on a 320 px screen`);
            assert.deepEqual(m.clipped, [], 'clipped pane bar text');
            assert.deepEqual(unexpected(errors), []);
          } finally {
            await context.close();
          }
        });
      }
    }
  });

  describe('the dithered portrait obeys Pause (IMP-12)', () => {
    /** The portrait is loaded (so its observer is armed) and still below the fold. */
    async function portraitPage() {
      const made = await open();
      await made.page.waitForFunction(() => {
        const img = document.getElementById('portrait-img');
        return img.complete && img.naturalWidth > 0;
      });
      const below = await made.page.evaluate(() => document.getElementById('portrait-img').getBoundingClientRect().top > innerHeight);
      assert.ok(below, 'the portrait must start below the fold, or the page never arms the effect');
      return made;
    }

    /** Scroll to the portrait and wait until an observer like the page's has fired, then two frames. */
    async function reachPortrait(page) {
      await page.evaluate(() => new Promise((resolve) => {
        const img = document.getElementById('portrait-img');
        const io = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) { io.disconnect(); resolve(); }
        }, { threshold: 0.35 });
        io.observe(img);
        img.scrollIntoView({ block: 'center', behavior: 'instant' });
      }));
      await frames(page);
    }

    const countCanvases = () => {
      window.__canvases = 0;
      new MutationObserver((records) => {
        records.forEach((r) => r.addedNodes.forEach((n) => { if (n.nodeName === 'CANVAS') window.__canvases += 1; }));
      }).observe(document.querySelector('.portrait .frame'), { childList: true });
    };

    it('control: with motion on, reaching the portrait does add the canvas', async () => {
      const { context, page } = await portraitPage();
      try {
        await page.evaluate(countCanvases);
        await reachPortrait(page);
        await page.waitForFunction(() => window.__canvases === 1, null, { timeout: 30000 });
      } finally {
        await context.close();
      }
    });

    it('after Pause, reaching the portrait adds no canvas', async () => {
      const { context, page, errors } = await portraitPage();
      try {
        await page.click('[data-motion-toggle]');
        await page.waitForFunction(() => document.documentElement.dataset.motion === 'paused');
        await page.evaluate(countCanvases);
        await reachPortrait(page);
        assert.equal(await page.evaluate(() => window.__canvases), 0, 'the paused page still started the dither');
        assert.equal(await page.locator('.portrait .frame canvas').count(), 0);
        assert.deepEqual(unexpected(errors), []);
      } finally {
        await context.close();
      }
    });

    it('pressing Pause mid-run leaves no canvas', async () => {
      const { context, page, errors } = await portraitPage();
      try {
        // Press the button in the same task the canvas arrives in: mid-run for certain.
        await page.evaluate(() => {
          const frame = document.querySelector('.portrait .frame');
          new MutationObserver((records, mo) => {
            if (!frame.querySelector('canvas')) return;
            mo.disconnect();
            document.querySelector('[data-motion-toggle]').click();
            window.__pausedMidRun = document.documentElement.dataset.motion === 'paused';
          }).observe(frame, { childList: true });
        });
        await reachPortrait(page);
        await page.waitForFunction(() => window.__pausedMidRun === true, null, { timeout: 30000 });
        await frames(page);
        assert.equal(await page.locator('.portrait .frame canvas').count(), 0, 'the canvas outlived the Pause');
        assert.deepEqual(unexpected(errors), []);
      } finally {
        await context.close();
      }
    });
  });

  describe('the typing demo keeps its text in the page (IMP-13)', () => {
    /** What a screen reader gets, what a copy gets, and the markup, for the transcript. */
    async function read(page) {
      return {
        heard: await page.locator(PANE).ariaSnapshot(),
        copied: await page.evaluate((sel) => {
          const selection = getSelection();
          const range = document.createRange();
          range.selectNodeContents(document.querySelector(sel).closest('.pane'));
          selection.removeAllRanges();
          selection.addRange(range);
          const text = selection.toString().split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
          selection.removeAllRanges();
          return text;
        }, PANE),
      };
    }

    /** The settled transcript, taken from the still page. */
    async function settled(engine) {
      const { context, page } = await open({ engine, query: '?static=1' });
      try {
        const whole = await read(page);
        return { ...whole, markup: await page.locator(PANE).innerHTML() };
      } finally {
        await context.close();
      }
    }

    const assertWhole = (now, want, when) => {
      assert.equal(now.heard, want.heard, `${when}: the accessible text is not the transcript`);
      assert.equal(now.copied, want.copied, `${when}: a copy does not give the transcript once`);
    };

    const scrollToPane = (page) => page.evaluate((sel) => document.querySelector(sel).closest('.pane').scrollIntoView({ block: 'start', behavior: 'instant' }), PANE);

    /** Every real line is painted and nothing is laid over the transcript. */
    const finished = (sel) => {
      const pane = document.querySelector(sel);
      if (pane.querySelector('[aria-hidden="true"] .ln')) return false;
      return [...pane.querySelectorAll('.ln')].every((ln) => {
        const s = getComputedStyle(ln);
        return s.visibility === 'visible' && s.opacity === '1';
      });
    };

    /** The demo is part-way through typing a line. */
    const typing = (sel) => {
      const copy = [...document.querySelectorAll(`${sel} [aria-hidden="true"] .ln`)];
      const shown = copy.filter((ln) => ln.style.visibility !== 'hidden');
      return shown.length > 0 && shown.length < copy.length;
    };

    for (const engine of ['chromium', 'webkit']) {
      it(`${engine}: before, during and after, the transcript is there once`, async () => {
        const want = await settled(engine);
        assert.equal(want.heard.split('counterpoint: aquarium').length, 2, `unexpected baseline:\n${want.heard}`);
        assert.equal(want.copied.split('counterpoint: aquarium').length, 2, `unexpected baseline:\n${want.copied}`);

        const { context, page, errors } = await open({ engine });
        try {
          const below = await page.evaluate((sel) => document.querySelector(sel).closest('.pane').getBoundingClientRect().top > innerHeight, PANE);
          assert.ok(below, 'the demo must start below the fold');
          // The copy lies over the real lines: same pane, same places.
          const layout = () => page.evaluate((sel) => {
            const pane = document.querySelector(sel);
            const box = pane.getBoundingClientRect();
            const place = (ln) => Math.round(ln.getBoundingClientRect().top - box.top);
            return { height: Math.round(box.height), real: [...pane.querySelectorAll(':scope > .ln')].map(place), copy: [...pane.querySelectorAll('[aria-hidden="true"] .ln')].map(place) };
          }, PANE);
          assertWhole(await read(page), want, 'before');

          await scrollToPane(page);
          await page.waitForFunction(typing, PANE, { timeout: 60000, polling: 'raf' });
          assertWhole(await read(page), want, 'during');
          const doubled = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} > .ln`)].filter((ln) => getComputedStyle(ln).opacity !== '0').length, PANE);
          assert.equal(doubled, 0, 'real lines are painted under the typed copy');
          const during = await layout();
          assert.equal(during.copy[0], during.real[0], 'the typed copy does not start where the real lines do');
          assert.ok(await page.evaluate(typing, PANE), 'the demo finished before it could be read mid-way');

          await page.waitForFunction(finished, PANE, { timeout: 120000 });
          assertWhole(await read(page), want, 'after');
          assert.equal((await layout()).height, during.height, 'the pane changed height when the demo finished');
          assert.equal(await page.locator(PANE).innerHTML(), want.markup, 'after: the pane is not the markup of the still page');
          assert.equal(await page.locator(PANE).getAttribute('class'), 'pane-body');
          assert.deepEqual(unexpected(errors), []);
        } finally {
          await context.close();
        }
      });
    }

    it('Pause mid-typing shows the whole transcript at once', async () => {
      const want = await settled('chromium');
      const { context, page } = await open();
      try {
        await scrollToPane(page);
        await page.waitForFunction(typing, PANE, { timeout: 60000, polling: 'raf' });
        await page.evaluate(() => document.querySelector('[data-motion-toggle]').click());
        assert.ok(await page.evaluate(finished, PANE), 'the pause did not settle the demo');
        assert.equal(await page.locator(PANE).innerHTML(), want.markup);
      } finally {
        await context.close();
      }
    });

    // 320x480 is the reported screen. At 320x320 the pane is about three
    // screens tall, so a start that waits for 40% of it can never happen.
    for (const height of [480, 320]) {
      it(`320x${height} with the text doubled: the demo starts and finishes when scrolled to`, async () => {
        const { context, page } = await open({ doubled: true, viewport: { width: 320, height } });
        try {
          assert.equal(await page.evaluate(finished, PANE), false, 'the demo was not waiting to be scrolled to');
          await scrollToPane(page);
          await page.waitForFunction(finished, PANE, { timeout: 120000 }).catch(async () => {
            const size = await page.evaluate((sel) => `pane ${Math.round(document.querySelector(sel).getBoundingClientRect().height)} px, screen ${innerHeight} px`, PANE);
            assert.fail(`the demo never finished (${size})`);
          });
        } finally {
          await context.close();
        }
      });
    }
  });

  describe('labels sit on elements that can carry them (IMP-26)', () => {
    it('no div or span without a role has aria-label, and the four labels are unchanged', async () => {
      const { context, page } = await open({ javaScriptEnabled: false });
      try {
        const found = await page.evaluate(() => ({
          bare: [...document.querySelectorAll('div[aria-label]:not([role]), span[aria-label]:not([role])')].map((e) => e.getAttribute('aria-label')),
          groups: [...document.querySelectorAll('[role="group"]')].map((e) => e.getAttribute('aria-label')),
        }));
        assert.deepEqual(found.bare, [], 'labels on plain divs or spans');
        assert.deepEqual(found.groups, [
          'Slash commands that work in Trade RC',
          'Example of a daily match card',
          'The chat room, continuing',
          'The direct query, one on one',
        ]);
      } finally {
        await context.close();
      }
    });
  });
});
