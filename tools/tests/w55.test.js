'use strict';
/* w55.test.js — looping motion runs only where the Pause button works
   (review finding IMP-21, WCAG 2.2.2).

   paw-head.js sets data-motion="full" before anything else has loaded, so a
   page whose modules never arrive used to loop for ever with no button to
   stop it. Now quiet.js marks <html> once its button is live, and every
   looping rule in the stylesheets waits for that mark. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { webkit } = require('playwright');
const { ROOT, start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser.js');

const GATE = 'html[data-motion="full"]:where([data-motion-control])';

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

const loops = (page) => page.evaluate(() => [...new Set(document.getAnimations()
  .filter((a) => a.effect && a.effect.getComputedTiming().iterations === Infinity)
  .map((a) => a.animationName || 'script'))].sort());
const buttonShows = (page) => page.evaluate(() => [...document.querySelectorAll('[data-motion-toggle]')]
  .some((b) => !b.hidden && b.getClientRects().length > 0));
// The two classic head scripts still run; every module fails to load.
const blockModules = (context) => context.route(/\.js(\?|$)/, (route) => (
  /paw-head\.js/.test(route.request().url()) ? route.fallback() : route.abort()));

describe('looping motion waits for the Pause button (W55)', () => {
  let site;
  before(async () => { site = await start(); });
  after(async () => { await stop(site); });

  it('every looping rule in a stylesheet waits for the mark', () => {
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.css'], { cwd: ROOT, encoding: 'utf8' })
      .trim().split('\n').filter((f) => !f.startsWith('tools/'));
    const rules = [];
    for (const file of files) {
      const css = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/animation[^;]*\binfinite\b/.test(body)) rules.push({ file, selector: selector.trim() });
      }
    }
    assert.ok(rules.length >= 20, `only ${rules.length} looping rules found; the search is broken`);
    const loose = rules.filter((r) => !r.selector.split(/,(?![^(]*\))/).every((s) => s.trim().startsWith(GATE)));
    assert.deepEqual(loose.map((r) => `${r.file}: ${r.selector}`), []);
  });

  for (const [name, engine] of [['Chromium', launch], ['WebKit', () => webkit.launch()]]) {
    describe(name, () => {
      let browser;
      before(async () => { browser = await engine(); });
      after(async () => { await browser.close(); });

      for (const [route, loop] of LOOPING) {
        it(`${route}: still when the scripts fail, looping beside its button when they load`, async () => {
          const failed = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } });
          try {
            await blockModules(failed.context);
            await failed.page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
            assert.equal(await failed.page.evaluate(() => document.documentElement.dataset.motion), 'full', 'the head script did not run, so this proves nothing');
            assert.equal(await buttonShows(failed.page), false);
            assert.deepEqual(await loops(failed.page), [], 'motion loops with no button to stop it');
          } finally {
            await failed.context.close();
          }
          const { context, page } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } });
          try {
            await page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
            await page.waitForFunction((n) => document.getAnimations().some((a) => a.animationName === n), loop);
            assert.equal(await buttonShows(page), true, 'motion loops with no button to stop it');
          } finally {
            await context.close();
          }
        });
      }
    });
  }
});
