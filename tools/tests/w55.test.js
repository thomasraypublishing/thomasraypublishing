'use strict';
/* w55.test.js — looping motion runs only where the Pause button works
   (review finding IMP-21, WCAG 2.2.2).

   paw-head.js sets data-motion="full" before anything else has loaded, so a
   page whose modules never arrive used to loop for ever with no button to
   stop it. Now every looping rule starts frozen on its first frame, and
   quiet.js lets it run once its button is live. Frozen, not absent: a loop
   added late would jump from its resting place to its first frame. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { webkit } = require('playwright');
const { ROOT, start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser.js');

const FROZEN = /animation-play-state:\s*var\(--loops, paused\)/;

// Every page with a looping animation, and one it runs.
const LOOPING = [
  ['index.html', 'chan-blink'],
  ['play/index.html', 'bob'],
  ['tools/index.html', 'chan-blink'],
  ['social/index.html', 'chan-blink'],
  ['pomagotchi/index.html', 'pom-breathe'],
  ['thedevice/index.html', 'drift-a'],
  ['ant-garden/index.html', 'ag-walk'],
  ['hush-hush-snap-snap/index.html', 'ripple'],
  ['trade-rc/index.html', 'trc-blink'],
  ['apps/colophon/index.html', 'ring-pulse'],
];

const loops = (page) => page.evaluate(() => document.getAnimations()
  .filter((a) => a.effect && a.effect.getComputedTiming().iterations === Infinity)
  .map((a) => `${a.animationName || 'script'} ${a.playState}`));
const running = async (page) => (await loops(page)).filter((l) => !l.endsWith(' paused'));
const buttonShows = (page) => page.evaluate(() => [...document.querySelectorAll('[data-motion-toggle]')]
  .some((b) => !b.hidden && b.getClientRects().length > 0));
// The two classic head scripts still run; every module fails to load.
const blockModules = (context) => context.route(/\.js(\?|$)/, (route) => (
  /paw-head\.js/.test(route.request().url()) ? route.fallback() : route.abort()));

describe('looping motion waits for the Pause button (W55)', () => {
  let site;
  before(async () => { site = await start(); });
  after(async () => { await stop(site); });

  it('every looping rule in a stylesheet starts frozen', () => {
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.css'], { cwd: ROOT, encoding: 'utf8' })
      .trim().split('\n').filter((f) => !f.startsWith('tools/'));
    const rules = [];
    for (const file of files) {
      const css = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/animation[^;]*\binfinite\b/.test(body)) rules.push({ file, selector: selector.trim(), body });
      }
    }
    assert.ok(rules.length >= 20, `only ${rules.length} looping rules found; the search is broken`);
    // After the shorthand, which would otherwise set it running again.
    const loose = rules.filter((r) => !FROZEN.test(r.body.slice(r.body.search(/animation[^;]*\binfinite\b/))));
    assert.deepEqual(loose.map((r) => `${r.file}: ${r.selector}`), []);
  });

  for (const [name, engine] of [['Chromium', launch], ['WebKit', () => webkit.launch()]]) {
    describe(name, () => {
      let browser;
      before(async () => { browser = await engine(); });
      after(async () => { await browser.close(); });

      const open = (options = {}) => newPage(browser, site.url, { viewport: { width: 1280, height: 900 }, ...options });

      for (const [route, loop] of LOOPING) {
        it(`${route}: still when the scripts fail`, async () => {
          const { context, page } = await open();
          try {
            await blockModules(context);
            await page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
            assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'full', 'the head script did not run, so this proves nothing');
            assert.equal(await buttonShows(page), false);
            assert.ok((await loops(page)).some((l) => l.startsWith(loop)), 'the loop is not there at all, so it would jump when it starts');
            assert.deepEqual(await running(page), [], 'motion loops with no button to stop it');
          } finally {
            await context.close();
          }
        });

        it(`${route}: the button starts the loops from the frame already on screen`, async () => {
          const { context, page } = await open();
          try {
            let release;
            const held = new Promise((resolve) => { release = resolve; });
            await context.route(/quiet\.js/, async (r) => { await held; await r.fallback(); });
            await page.goto(`${site.url}/${route}`, { waitUntil: 'commit' });
            await page.waitForFunction((n) => {
              window.__held = document.getAnimations().filter((a) => a.animationName === n);
              return window.__held.length > 0;
            }, loop);
            const first = await page.evaluate(() => window.__held.map((a) => [a.playState, a.currentTime]));
            assert.ok(first.every(([state, time]) => state === 'paused' && time === 0), `not frozen on the first frame: ${JSON.stringify(first)}`);
            release();
            await page.waitForFunction(() => window.__held.every((a) => a.playState === 'running'));
            assert.equal(await buttonShows(page), true, 'motion loops with no button to stop it');
          } finally {
            await context.close();
          }
        });
      }

      it('Reduce Motion lifted while the page is open brings the loops and the button back together', async () => {
        const { context, page } = await open({ reducedMotion: 'reduce' });
        try {
          await page.goto(`${site.url}/ant-garden/index.html`, { waitUntil: 'networkidle' });
          assert.deepEqual(await loops(page), []);
          assert.equal(await buttonShows(page), false);
          await page.emulateMedia({ reducedMotion: 'no-preference' });
          await page.waitForFunction(() => document.getAnimations().some((a) => a.animationName === 'ag-walk' && a.playState === 'running'));
          assert.equal(await buttonShows(page), true);
        } finally {
          await context.close();
        }
      });
    });
  }
});
