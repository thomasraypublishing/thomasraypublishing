'use strict';
/* motion.test.js — the motion-policy assertions, split out of
   behavior.test.js (W38) so the two files run side by side: the cat menu
   and paw reveals, press feedback under Reduce Motion, probe.cjs's `gate`,
   `live`, `paused` and `quiet` sections, and the "Pause motion" control. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, newPage, settleAnimations, stubAnalytics } = require('./lib/browser.js');

// The pages with ambient motion and a "Pause motion" control.
const LANDINGS = require('./routes.json').routes.filter((r) => r.motion).map((r) => r.path);
// An empty list would register no `live` or `quiet` tests and still pass.
assert.ok(LANDINGS.length > 0, 'routes.json flags no route with "motion": true');

describe('motion (Playwright)', () => {
  let site;
  let browser;

  before(async () => {
    site = await start();
    browser = await launch();
  });

  after(async () => {
    await browser.close();
    await stop(site);
  });

  describe('cat menu: the clip-path reveal (replacing the old GSAP fade)', () => {
    it('opening shows the dialog, focuses the first link, and inerts the background (motion full)', async () => {
      const { context, page, errors } = await newPage(browser, site.url, { viewport: { width: 375, height: 812 } });
      try {
        await page.goto(`${site.url}/index.html`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(600);
        await page.click('#menu-btn');
        // >= --cat-reveal-ms (600ms default) so the WAAPI reveal has finished.
        await page.waitForTimeout(800);
        const state = await page.evaluate(() => {
          const overlay = document.getElementById('menu-overlay');
          const firstLink = overlay.querySelector('a');
          const cs = getComputedStyle(overlay);
          return {
            overlayVisible: cs.display !== 'none' && cs.opacity !== '0',
            focusIsFirstLink: document.activeElement === firstLink,
            inertCount: document.querySelectorAll('[inert]').length,
          };
        });
        assert.ok(state.overlayVisible, 'menu-overlay should be visible after opening');
        assert.ok(state.focusIsFirstLink, 'focus should land on the first menu link on open');
        assert.ok(state.inertCount > 0, 'background content should be inert while the menu is open');
        assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });

    it('reduced motion: the overlay is visible immediately with no running animations on it', async () => {
      const { context, page, errors } = await newPage(browser, site.url, {
        viewport: { width: 375, height: 812 },
        reducedMotion: 'reduce',
      });
      try {
        await page.goto(`${site.url}/index.html`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(400);
        await page.click('#menu-btn');
        // No wait for a reveal duration here on purpose: under Reduce Motion
        // nav.js's setOpen() calls settleFullyOpen() synchronously instead
        // of animating (motionOn() is false), so this should already be
        // the final state.
        const state = await page.evaluate(() => {
          const overlay = document.getElementById('menu-overlay');
          const cs = getComputedStyle(overlay);
          const runningOnOverlay = document.getAnimations().filter((a) => {
            const target = a.effect && a.effect.target;
            return target && overlay.contains(target) && a.playState === 'running';
          });
          return {
            overlayVisible: cs.display !== 'none' && cs.opacity !== '0',
            runningCount: runningOnOverlay.length,
          };
        });
        assert.ok(state.overlayVisible, 'menu-overlay should be visible immediately under Reduce Motion');
        assert.equal(
          state.runningCount,
          0,
          `expected no running animations on the overlay under Reduce Motion, found ${state.runningCount}`,
        );
        assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });
  });

  describe('paw: cross-document reveal gating', () => {
    // Root cause, measured (installed Google Chrome, channel 'chrome',
    // 153.0.8010.53): Chrome does not grant a cross-document
    // view-transition opt-in for a document served `Cache-Control:
    // no-store` or `no-cache` — no-store 1/8, no-cache 0/8, max-age=600
    // 8/8. This file's shared `site` (started above with no override)
    // sends `no-store`, matching every OTHER test's need to never see a
    // stale response mid-run — wrong for these tests specifically, since
    // the live site sends `max-age=600` (curl -I
    // https://thomasraypublishing.com/privacy.html) and real visitors do
    // get the paw. So every test below runs against its own `pawSite`,
    // started with `{ cacheControl: 'max-age=600' }`. See
    // tools/tests/lib/paw.js's header for the full account, including why
    // the four negative cases were previously passing vacuously against
    // the no-store server (Chrome rarely offered a transition to skip in
    // the first place) — the first test below is the control that makes a
    // vacuous pass impossible.
    const {
      FROM_GLOB,
      realErrors,
      newLocalPage,
      withCaptureInstalled,
      loadFromPage,
      snapshot,
      clickToPrivacy,
      pushToPrivacy,
    } = require('./lib/paw.js');

    let pawSite;

    before(async () => {
      pawSite = await start({ cacheControl: 'max-age=600' });
    });

    after(async () => {
      await stop(pawSite);
    });

    it('control: push nav, motion full DOES get the paw type (proves the gate below isn\'t vacuous)', async () => {
      const { context, page, errors } = await newLocalPage(browser);
      try {
        await withCaptureInstalled(context);
        const { cap, pawOrigin } = await pushToPrivacy(pawSite, page);
        assert.ok(cap.hasVT, 'expected a cross-document viewTransition on arrival under full motion');
        assert.ok(cap.types.includes('paw'), `expected 'paw' in viewTransition.types, got ${JSON.stringify(cap.types)}`);
        assert.equal(pawOrigin, null, 'trp-paw-origin should be cleared after arrival');
        assert.deepEqual(realErrors(errors), [], `page/console error(s):\n  ${realErrors(errors).join('\n  ')}`);
      } finally {
        await context.close();
      }
    });

    it('?static=1: no paw type on arrival', async () => {
      const { context, page, errors } = await newLocalPage(browser);
      try {
        await withCaptureInstalled(context);
        await loadFromPage(pawSite, page, '?static=1');
        const { cap, pawOrigin } = await clickToPrivacy(page);
        assert.ok(
          !cap.hasVT || !cap.types.includes('paw'),
          `expected no 'paw' type under ?static=1, got ${JSON.stringify(cap)}`,
        );
        assert.equal(pawOrigin, null, 'trp-paw-origin should be cleared after arrival');
        assert.deepEqual(realErrors(errors), [], `page/console error(s):\n  ${realErrors(errors).join('\n  ')}`);
      } finally {
        await context.close();
      }
    });

    it('prefers-reduced-motion: reduce: no paw type on arrival', async () => {
      const { context, page, errors } = await newLocalPage(browser, { reducedMotion: 'reduce' });
      try {
        await withCaptureInstalled(context);
        await loadFromPage(pawSite, page);
        const { cap, pawOrigin } = await clickToPrivacy(page);
        assert.ok(
          !cap.hasVT || !cap.types.includes('paw'),
          `expected no 'paw' type under Reduce Motion, got ${JSON.stringify(cap)}`,
        );
        assert.equal(pawOrigin, null, 'trp-paw-origin should be cleared after arrival');
        assert.deepEqual(realErrors(errors), [], `page/console error(s):\n  ${realErrors(errors).join('\n  ')}`);
      } finally {
        await context.close();
      }
    });

    it('localStorage trp-motion=paused: no paw type on arrival', async () => {
      const { context, page, errors } = await newLocalPage(browser);
      try {
        await withCaptureInstalled(context);
        await context.addInitScript(() => {
          try {
            window.localStorage.setItem('trp-motion', 'paused');
          } catch {
            /* private mode: nothing to seed, the assertion below just fails loudly */
          }
        });
        await loadFromPage(pawSite, page);
        const { cap, pawOrigin } = await clickToPrivacy(page);
        assert.ok(
          !cap.hasVT || !cap.types.includes('paw'),
          `expected no 'paw' type while paused, got ${JSON.stringify(cap)}`,
        );
        assert.equal(pawOrigin, null, 'trp-paw-origin should be cleared after arrival');
        assert.deepEqual(realErrors(errors), [], `page/console error(s):\n  ${realErrors(errors).join('\n  ')}`);
      } finally {
        await context.close();
      }
    });

    it('Back navigation (traverse): no paw type on arrival', async () => {
      const { context, page, errors } = await newLocalPage(browser);
      try {
        await withCaptureInstalled(context);
        await loadFromPage(pawSite, page);
        await clickToPrivacy(page); // the forward leg's own outcome doesn't matter here
        await Promise.all([page.waitForURL(FROM_GLOB), page.goBack()]);
        const { cap, pawOrigin } = await snapshot(page);
        assert.ok(
          !cap.hasVT || !cap.types.includes('paw'),
          `expected no 'paw' type on a back (traverse) navigation, got ${JSON.stringify(cap)}`,
        );
        assert.equal(pawOrigin, null, 'trp-paw-origin should be cleared after arrival');
        assert.deepEqual(realErrors(errors), [], `page/console error(s):\n  ${realErrors(errors).join('\n  ')}`);
      } finally {
        await context.close();
      }
    });
  });

  describe('craft: press feedback respects Reduce Motion', () => {
    // Press feedback is the separate `scale` property (styles.css, the
    // html[data-motion="full"] ...:active rules), never `transform`, so both
    // are read. The full-motion control proves this can fail: before it, the
    // test read only `transform`, which nothing sets, and passed whatever the
    // press did (W37).
    async function pressMenuButton(reducedMotion) {
      const { context, page, errors } = await newPage(browser, site.url, {
        // #menu-btn is only display:flex under the 720px breakpoint
        // (styles.css: `@media (max-width: 720px) { .menu-btn { display: flex; } }`).
        viewport: { width: 375, height: 812 },
        reducedMotion,
      });
      try {
        await page.goto(`${site.url}/index.html`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(300);
        const btn = page.locator('#menu-btn');
        const box = await btn.boundingBox();
        assert.ok(box, '#menu-btn should have a bounding box');
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        try {
          assert.ok(await btn.evaluate((el) => el.matches(':active')), '#menu-btn should be :active while pressed');
          // The largest departure from rest over 400 ms of the press, so a
          // press that eases in is seen as well as one that jumps.
          const pressed = await btn.evaluate(async (el) => {
            const seen = { scale: 1, transform: 'none' };
            const end = performance.now() + 400;
            while (performance.now() < end) {
              const cs = getComputedStyle(el);
              const s = cs.scale === 'none' ? 1 : parseFloat(cs.scale);
              if (Math.abs(s - 1) > Math.abs(seen.scale - 1)) seen.scale = s;
              if (cs.transform !== 'none' && cs.transform !== 'matrix(1, 0, 0, 1, 0, 0)') seen.transform = cs.transform;
              await new Promise(requestAnimationFrame);
            }
            return seen;
          });
          assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
          return pressed;
        } finally {
          await page.mouse.up();
        }
      } finally {
        await context.close();
      }
    }

    it('control: under full motion, pressing #menu-btn scales it', async () => {
      const { scale } = await pressMenuButton('no-preference');
      assert.ok(scale < 0.995, `expected :active to scale the button down under full motion, got scale ${scale}`);
    });

    it('under Reduce Motion, pressing #menu-btn neither scales nor transforms it', async () => {
      const { scale, transform } = await pressMenuButton('reduce');
      assert.equal(scale, 1, `expected no scale on :active under Reduce Motion, got ${scale}`);
      assert.equal(transform, 'none', `expected no transform on :active under Reduce Motion, got ${transform}`);
    });
  });

  describe('gate: Hush Hush Snap Snap only animates in html[data-motion="full"]', () => {
    it('ring/capture/hero animations and scroll-behavior key off data-motion', async () => {
      const { context, page, errors } = await newPage(browser, site.url, {
        viewport: { width: 1280, height: 900 },
      });
      try {
        await page.goto(`${site.url}/hush-hush-snap-snap/index.html`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        for (const state of ['(absent)', 'static', 'reduced', 'paused', 'full']) {
          const result = await page.evaluate((st) => {
            if (st === '(absent)') delete document.documentElement.dataset.motion;
            else document.documentElement.dataset.motion = st;
            const ring = document.querySelector('.dot-field .ring.r1');
            const cap = document.querySelector('img.capture');
            const hero = document.querySelector('.hero-photo img');
            return {
              ring: getComputedStyle(ring).animationName,
              capture: getComputedStyle(cap).animationName,
              hero: getComputedStyle(hero).animationName,
              scroll: getComputedStyle(document.documentElement).scrollBehavior,
            };
          }, state);
          if (state === 'full') {
            assert.notEqual(result.ring, 'none', `ring should animate when data-motion="full"`);
            assert.notEqual(result.capture, 'none', `img.capture should animate when data-motion="full"`);
            assert.notEqual(result.hero, 'none', `hero photo should animate when data-motion="full"`);
            assert.equal(result.scroll, 'smooth', `scroll-behavior should be smooth when data-motion="full"`);
          } else {
            assert.equal(result.ring, 'none', `ring should be settled when data-motion=${JSON.stringify(state)}`);
            assert.equal(result.capture, 'none', `img.capture should be settled when data-motion=${JSON.stringify(state)}`);
            assert.equal(result.hero, 'none', `hero photo should be settled when data-motion=${JSON.stringify(state)}`);
            assert.equal(result.scroll, 'auto', `scroll-behavior should be auto when data-motion=${JSON.stringify(state)}`);
          }
        }
        assert.deepEqual(errors, [], `page/console error(s) during the gate sequence:\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });
  });

  describe('live: prefers-reduced-motion settles every landing without a reload', () => {
    for (const route of LANDINGS) {
      it(route, async () => {
        const { context, page, errors } = await newPage(browser, site.url, {
          viewport: { width: 1280, height: 900 },
        });
        try {
          await page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(1500);
          await page.emulateMedia({ reducedMotion: 'reduce' });
          // The media-query change event fires at the next rendering update,
          // which a busy main thread on a slow CI runner can push well past
          // 300 ms (measured on The Device at 25x CPU: 400-530 ms late, then
          // correct). Wait for the policy to land; a page that never settles
          // still fails the assertion below.
          await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced', null, { timeout: 5000, polling: 50 })
            .catch(() => { /* reported precisely by the assertion below */ });
          await settleAnimations(page);
          const after = await page.evaluate(() => ({
            motion: document.documentElement.dataset.motion || null,
            animations: document.getAnimations().filter((a) => a.playState === 'running').length,
          }));
          assert.deepEqual(errors, [], `page/console error(s) on ${route}:\n  ${errors.join('\n  ')}`);
          assert.equal(after.motion, 'reduced', `${route}: data-motion should read "reduced" under prefers-reduced-motion`);
          assert.equal(after.animations, 0, `${route}: ${after.animations} running animation(s) after switching to Reduce Motion`);
        } finally {
          await context.close();
        }
      });
    }
  });

  describe('paused: a stored pause from localStorage applies before first paint', () => {
    for (const route of ['index.html', 'play/index.html', 'tools/index.html', 'social/index.html', 'hush-hush-snap-snap/index.html', 'thedevice/index.html', 'ant-garden/index.html', 'apps/colophon/index.html']) {
      it(route, async () => {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const errors = [];
        try {
          await context.addInitScript(() => {
            try {
              window.localStorage.setItem('trp-motion', 'paused');
            } catch {
              /* private mode: nothing to seed, the assertion below will just fail loudly */
            }
          });
          await context.route('**/*', (route_) => {
            const url = route_.request().url();
            if (url.startsWith('data:')) return route_.continue();
            let origin;
            try {
              origin = new URL(url).origin;
            } catch {
              return route_.abort();
            }
            return origin === site.url ? route_.continue() : route_.abort();
          });
          await stubAnalytics(context);
          const page = await context.newPage();
          page.on('pageerror', (err) => errors.push(err.message || String(err)));
          page.on('console', (msg) => {
            if (msg.type() === 'error') errors.push(msg.text());
          });
          await page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(1500);
          await settleAnimations(page);
          const state = await page.evaluate(() => ({
            motion: document.documentElement.dataset.motion || null,
            animations: document.getAnimations().filter((a) => a.playState === 'running').length,
          }));
          assert.deepEqual(errors, [], `page/console error(s) on ${route}:\n  ${errors.join('\n  ')}`);
          assert.equal(state.motion, 'paused', `${route}: data-motion should read "paused" from the stored preference`);
          assert.equal(state.animations, 0, `${route}: ${state.animations} running animation(s) despite the stored pause`);
        } finally {
          await context.close();
        }
      });
    }
  });

  describe('quiet: the "Pause motion" / "Play motion" control', () => {
    for (const route of LANDINGS) {
      it(route, async () => {
        const { context, page, errors } = await newPage(browser, site.url, {
          viewport: { width: 1280, height: 900 },
        });
        try {
          await page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(1200);

          // `settle: false` skips a wait that cannot succeed: motion is on by
          // design before the first click, so looping animations never settle.
          const snap = async ({ settle = true } = {}) => {
            if (settle) await settleAnimations(page, 1500);
            return page.evaluate(() => {
              const b = document.querySelector('[data-motion-toggle]');
              const st = document.querySelector('[role="status"]');
              return {
                present: Boolean(b),
                hidden: b ? b.hidden : null,
                label: b ? b.querySelector('.lbl')?.textContent : null,
                animations: document.getAnimations().filter((a) => a.playState === 'running').length,
                status: st ? st.textContent : null,
                stored: (() => {
                  try {
                    return window.localStorage.getItem('trp-motion');
                  } catch {
                    return 'n/a';
                  }
                })(),
              };
            });
          };

          const labelReads = (text) => page
            .waitForFunction((want) => document.querySelector('[data-motion-toggle] .lbl')?.textContent === want, text, { timeout: 5000, polling: 50 })
            .catch(() => { /* reported by the label assertion that follows */ });

          // quiet.js stamps data-state when it renders the control.
          await page.waitForSelector('[data-motion-toggle][data-state]:not([hidden])', { timeout: 5000 })
            .catch(() => { /* reported by the assertions below */ });
          const normal = await snap({ settle: false });
          assert.ok(normal.present, `${route}: [data-motion-toggle] not found`);
          assert.equal(normal.hidden, false, `${route}: toggle should be visible under full motion`);
          assert.equal(normal.label, 'Pause motion', `${route}: toggle should read "Pause motion" before it's clicked`);

          await page.click('[data-motion-toggle]');
          await labelReads('Play motion');
          const afterPause = await snap();
          assert.equal(afterPause.label, 'Play motion', `${route}: label should flip to "Play motion" once paused`);
          assert.equal(afterPause.animations, 0, `${route}: ${afterPause.animations} running animation(s) after pausing`);
          assert.equal(afterPause.stored, 'paused', `${route}: the pause should be remembered in localStorage`);
          assert.ok(afterPause.status && afterPause.status.length > 0, `${route}: the live status region should announce the change`);

          await page.reload({ waitUntil: 'networkidle' });
          await page.waitForTimeout(1200);
          const afterReload = await snap();
          assert.equal(afterReload.label, 'Play motion', `${route}: the pause should survive a reload`);
          assert.equal(afterReload.animations, 0, `${route}: ${afterReload.animations} running animation(s) after reload while paused`);

          await page.click('[data-motion-toggle]');
          // Keep this wait and settle: with both removed, the Reduce Motion
          // switch below twice failed to reach the page on a loaded machine.
          await page.waitForTimeout(500);
          const afterResume = await snap();
          assert.equal(afterResume.label, 'Pause motion', `${route}: label should flip back after resuming`);
          assert.equal(afterResume.stored, null, `${route}: resuming should clear the stored preference`);

          await page.emulateMedia({ reducedMotion: 'reduce' });
          // Same late media-query change as the live Reduce Motion test above.
          await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced', null, { timeout: 5000, polling: 50 })
            .catch(() => { /* reported by the assertion below */ });
          await page.waitForFunction(() => document.querySelector('[data-motion-toggle]')?.hidden === true, null, { timeout: 5000, polling: 50 })
            .catch(() => { /* reported by the assertion below */ });
          const underReduce = await snap();
          assert.equal(underReduce.hidden, true, `${route}: toggle should hide under Reduce Motion — nothing left to pause`);

          assert.deepEqual(errors, [], `page/console error(s) on ${route}:\n  ${errors.join('\n  ')}`);
        } finally {
          await context.close();
        }
      });
    }

    it('hides under ?static=1, and meets the 44x44 minimum target at 375 and 320', async () => {
      for (const route of LANDINGS) {
        {
          const { context, page } = await newPage(browser, site.url, { viewport: { width: 375, height: 812 } });
          try {
            await page.goto(`${site.url}/${route}?static=1`, { waitUntil: 'networkidle' });
            await page.waitForTimeout(500);
            const hidden = await page.evaluate(() => document.querySelector('[data-motion-toggle]')?.hidden ?? null);
            assert.equal(hidden, true, `${route}: toggle should be hidden under ?static=1`);
          } finally {
            await context.close();
          }
        }
        for (const width of [375, 320]) {
          const { context, page } = await newPage(browser, site.url, { viewport: { width, height: 812 } });
          try {
            await page.goto(`${site.url}/${route}`, { waitUntil: 'networkidle' });
            // quiet.js stamps data-state when it renders the control.
            await page.waitForSelector('[data-motion-toggle][data-state]:not([hidden])', { timeout: 5000 })
              .catch(() => { /* reported by the size assertions below */ });
            const size = await page.evaluate(() => {
              const b = document.querySelector('[data-motion-toggle]');
              const r = b.getBoundingClientRect();
              return { width: r.width, height: r.height };
            });
            assert.ok(size.width >= 44, `${route}@${width}: toggle width ${size.width}px is under the 44px minimum`);
            assert.ok(size.height >= 44, `${route}@${width}: toggle height ${size.height}px is under the 44px minimum`);
          } finally {
            await context.close();
          }
        }
      }
    });
  });
});
