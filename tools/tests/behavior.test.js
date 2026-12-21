'use strict';
/* behavior.test.js — the interactive/motion assertions ported from
   Research/reviews/2026-09-05/scripts/probe.cjs's `blocked`, `menu`,
   `gate`, `live`, `paused`, and `quiet` sections.

   Note on `menu`: probe.cjs asserted an exact Tab sequence (Menu button,
   then each overlay link). assets/js/nav.js has since grown a dedicated
   in-dialog Close button (the focus cycle is now Close -> links -> Close,
   not Menu-button -> links), which is a real, deliberate accessibility
   improvement landing in this same working tree while this suite was
   built — not something this ticket's tests should freeze against the
   older shape. So this file asserts the invariant probe.cjs actually cared
   about (a focus trap that never leaks tab focus outside the dialog, plus
   role=dialog, inert, Escape, and that choosing Play navigates to play/,
   which replaced the old #play hash when the home page was split) rather than a literal
   element-by-element sequence, which stays true across that kind of
   internal refactor by construction. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, newPage, settleAnimations, stubAnalytics } = require('./lib/browser.js');

const LANDINGS = [
  'index.html',
  'play/index.html',
  'tools/index.html',
  'social/index.html',
  'hush-hush-snap-snap/index.html',
  'pomagotchi/index.html',
  'thedevice/index.html',
  'trade-rc/index.html',
  'ant-garden/index.html',
  'apps/colophon/index.html',
];

describe('behavior (Playwright)', () => {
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

  describe('blocked: the menu works independently of Three.js, ScrollTrigger, and GSAP', () => {
    const cases = [
      ['three', '**/three.module.min.js'],
      ['scrolltrigger', '**/ScrollTrigger.min.js'],
      ['gsap', '**/gsap.min.js'],
    ];
    for (const [name, pattern] of cases) {
      it(`menu still opens with ${name} aborted`, async () => {
        // pageErrors only, not the combined `errors`: deliberately aborting
        // a resource makes Chromium log its own "Failed to load resource"
        // console message, which is an expected side effect of this test's
        // own abort, not a sign that the site's code broke. An uncaught JS
        // exception (a real "gsap is not defined" failure) would show up as
        // a pageerror regardless.
        const { context, page, pageErrors } = await newPage(browser, site.url, {
          viewport: { width: 375, height: 812 },
        });
        try {
          await page.route(pattern, (route) => route.abort());
          await page.goto(`${site.url}/index.html`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(600);
          await page.locator('#menu-btn').click();
          await page.waitForTimeout(400);
          const expanded = await page.locator('#menu-btn').getAttribute('aria-expanded');
          const overlayVisible = await page.locator('#menu-overlay').isVisible();
          assert.deepEqual(pageErrors, [], `uncaught page error(s) with ${name} blocked:\n  ${pageErrors.join('\n  ')}`);
          assert.equal(expanded, 'true', `#menu-btn aria-expanded should be "true" with ${name} blocked`);
          assert.ok(overlayVisible, `#menu-overlay should be visible with ${name} blocked`);
        } finally {
          await context.close();
        }
      });
    }
  });

  describe('menu: focus-contained dialog on index.html', () => {
    it('never leaks Tab focus outside the dialog, applies/clears inert, Escape closes, choosing Play navigates to play/', async () => {
      const { context, page, errors } = await newPage(browser, site.url, {
        viewport: { width: 375, height: 812 },
      });
      try {
        await page.goto(`${site.url}/index.html?static=1`, { waitUntil: 'networkidle' });
        await page.locator('#menu-btn').click();
        await page.waitForTimeout(300);

        const overlayAttrs = await page.evaluate(() => {
          const o = document.getElementById('menu-overlay');
          return { role: o.getAttribute('role'), modal: o.getAttribute('aria-modal'), label: o.getAttribute('aria-label') };
        });
        assert.equal(overlayAttrs.role, 'dialog');
        assert.equal(overlayAttrs.modal, 'true');
        assert.ok(overlayAttrs.label, 'menu-overlay should have an aria-label');

        const inertCountWhileOpen = await page.evaluate(() => document.querySelectorAll('[inert]').length);
        assert.ok(inertCountWhileOpen > 0, 'opening the menu should mark background content inert');

        // Tab around generously; at every step, focus must stay inside the
        // dialog's own controls (its Close button, if any, plus its links)
        // — never escape to the Menu button, the page body, or nowhere.
        const escapes = [];
        for (let i = 0; i < 16; i++) {
          const snap = await page.evaluate(() => {
            const overlay = document.getElementById('menu-overlay');
            const a = document.activeElement;
            const insideDialog = overlay.contains(a) && a !== overlay;
            return { insideDialog, tag: a.tagName, id: a.id || null, text: (a.textContent || '').trim().slice(0, 24) };
          });
          if (!snap.insideDialog) escapes.push(`step ${i}: ${snap.tag}#${snap.id} "${snap.text}"`);
          await page.keyboard.press('Tab');
        }
        assert.deepEqual(escapes, [], `Tab focus escaped the dialog:\n  ${escapes.join('\n  ')}`);

        await page.keyboard.press('Escape');
        await page.waitForTimeout(400);
        const afterEsc = await page.evaluate(() => ({
          activeIsMenuBtn: document.activeElement === document.getElementById('menu-btn'),
          expanded: document.getElementById('menu-btn').getAttribute('aria-expanded'),
          overlayShown: getComputedStyle(document.getElementById('menu-overlay')).display !== 'none',
          inertLeft: document.querySelectorAll('[inert]').length,
        }));
        assert.equal(afterEsc.expanded, 'false', 'Escape should set aria-expanded="false"');
        assert.equal(afterEsc.overlayShown, false, 'Escape should hide the overlay');
        assert.equal(afterEsc.inertLeft, 0, 'Escape should clear every [inert] left over from the open dialog');
        assert.ok(afterEsc.activeIsMenuBtn, 'Escape should return focus to #menu-btn');

        // Same-document link: choosing About must close the menu and clear
        // every [inert] on THIS document (the document the menu lives in).
        await page.locator('#menu-btn').click();
        await page.waitForTimeout(300);
        assert.ok(
          (await page.evaluate(() => document.querySelectorAll('[inert]').length)) > 0,
          'reopening the menu should mark background content inert again',
        );
        await page.locator('#menu-overlay a[href="#about"]').click();
        await page.waitForTimeout(600);
        const afterAbout = await page.evaluate(() => ({
          pathname: location.pathname,
          hash: location.hash,
          expanded: document.getElementById('menu-btn').getAttribute('aria-expanded'),
          inertLeft: document.querySelectorAll('[inert]').length,
        }));
        assert.equal(afterAbout.pathname, '/index.html', 'choosing About should stay on the landing page');
        assert.equal(afterAbout.hash, '#about', 'choosing About should move to #about');
        assert.equal(afterAbout.expanded, 'false', 'choosing a same-document link should close the menu');
        assert.equal(afterAbout.inertLeft, 0, 'choosing a same-document link should clear every [inert]');

        // Cross-document link: choosing Play navigates to the Play page.
        await page.locator('#menu-btn').click();
        await page.waitForTimeout(300);
        await Promise.all([
          page.waitForURL('**/play/**'),
          page.locator('#menu-overlay a[href="play/"]').click(),
        ]);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(600);
        const afterLink = await page.evaluate(() => ({
          pathname: location.pathname,
          hash: location.hash,
          expanded: document.getElementById('menu-btn').getAttribute('aria-expanded'),
          inertLeft: document.querySelectorAll('[inert]').length,
        }));
        assert.equal(afterLink.pathname, '/play/', 'choosing the Play link should navigate to play/');
        assert.equal(afterLink.hash, '', 'the Play door is a page now, not a hash');
        assert.equal(afterLink.expanded, 'false', 'the page the Play link opens should start with the menu closed');
        assert.equal(afterLink.inertLeft, 0, 'the page the Play link opens should have no [inert] left behind');

        assert.deepEqual(errors, [], `page/console error(s) during the menu sequence:\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });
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

          const snap = async () => {
            await settleAnimations(page, 1500);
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

          const normal = await snap();
          assert.ok(normal.present, `${route}: [data-motion-toggle] not found`);
          assert.equal(normal.hidden, false, `${route}: toggle should be visible under full motion`);
          assert.equal(normal.label, 'Pause motion', `${route}: toggle should read "Pause motion" before it's clicked`);

          await page.click('[data-motion-toggle]');
          await page.waitForTimeout(500);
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
          await page.waitForTimeout(500);
          const afterResume = await snap();
          assert.equal(afterResume.label, 'Pause motion', `${route}: label should flip back after resuming`);
          assert.equal(afterResume.stored, null, `${route}: resuming should clear the stored preference`);

          await page.emulateMedia({ reducedMotion: 'reduce' });
          // Same late media-query change as the live Reduce Motion test above.
          await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced', null, { timeout: 5000, polling: 50 })
            .catch(() => { /* reported by the assertion below */ });
          await page.waitForTimeout(100);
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
            await page.waitForTimeout(800);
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

  describe('resize: narrowing the window after load never overflows', () => {
    // routes.test.js only measures fresh loads. Trade RC's /msg slide-in
    // offsets the query pane 44px to the right while the panes sit side by
    // side; before gsap.matchMedia scoped it, a window narrowed after load
    // kept that offset on the stacked, full-width pane (28px of overflow).
    it('trade-rc/index.html: 1280 -> 375 -> 1280 -> 375', async () => {
      const { context, page, errors } = await newPage(browser, site.url, {
        viewport: { width: 1280, height: 800 },
      });
      try {
        // Skip the first-visit connect overlay; it is not what this measures.
        await context.addInitScript(() => sessionStorage.setItem('trc-booted', '1'));
        await page.goto(`${site.url}/trade-rc/index.html`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);
        const measure = () => page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          transform: getComputedStyle(document.querySelector('#query-scene .q-dm')).transform,
        }));

        const armed = await measure();
        assert.notEqual(armed.transform, 'none', 'the query pane should load offset at 1280, or this test no longer exercises the slide-in');

        for (const [step, width, height] of [['375', 375, 812], ['back to 1280', 1280, 800], ['375 again', 375, 812]]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(600);
          const after = await measure();
          assert.ok(after.overflow <= 1, `after resizing to ${step}: ${after.overflow}px of horizontal overflow`);
          if (width === 375) assert.equal(after.transform, 'none', `after resizing to ${step}: the stacked query pane still carries ${after.transform}`);
        }
        assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });
  });

  /* W24: the Transfer Hush demo in the Snappy Kit card on the Hush Hush Snap
     Snap page. It plays real Transfer Hush codes so a visitor's iPhone can
     receive a photograph from the screen. What these tests hold it to:
     nothing moves or downloads until the button is pressed; it is
     unavailable whenever motion is not 'full'; a change of that state, a
     hidden tab, or three complete loops stops it; it is not rendered at
     phone width; and the committed frame data is the data that was proven
     against the app's own decoder (tools/transfer-hush/manifest.json).
     Whether a real iPhone receives the photograph is a device check and is
     not, and cannot be, asserted here. */
  describe('transfer hush: the live demo on Hush Hush Snap Snap (W24)', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const crypto = require('node:crypto');
    const ROOT = path.resolve(__dirname, '..', '..');
    const manifest = require('../transfer-hush/manifest.json');
    const PAGE = 'hush-hush-snap-snap/index.html';

    const open = async (options = {}, query = '', beforeGoto = null) => {
      const made = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 }, ...options });
      made.frameRequests = [];
      made.page.on('request', (req) => { if (req.url().includes('transfer-hush/frames.bin')) made.frameRequests.push(req.url()); });
      if (beforeGoto) await beforeGoto(made);
      await made.page.goto(`${site.url}/${PAGE}${query}`, { waitUntil: 'networkidle' });
      await made.page.waitForFunction(() => document.getElementById('th-demo') && !document.getElementById('th-demo').hidden);
      return made;
    };
    const read = (page) => page.evaluate(() => {
      const root = document.getElementById('th-demo');
      const shown = (el) => { const box = el.getBoundingClientRect(); return !el.hidden && box.width > 0 && box.height > 0; };
      return {
        motion: document.documentElement.dataset.motion,
        rendered: getComputedStyle(root).display !== 'none',
        state: root.dataset.state,
        frame: root.dataset.frame === undefined ? null : Number(root.dataset.frame),
        button: shown(document.getElementById('th-toggle')),
        buttonText: document.getElementById('th-toggle').textContent,
        offNote: shown(document.getElementById('th-off')),
        still: shown(document.getElementById('th-still')),
        canvas: shown(document.getElementById('th-canvas')),
        status: document.getElementById('th-status').textContent,
      };
    });
    const pressStart = async (page) => {
      await page.locator('#th-toggle').scrollIntoViewIfNeeded();
      await page.locator('#th-toggle').click();
      await page.waitForFunction(() => document.getElementById('th-demo').dataset.state === 'sending');
    };

    it('the committed frames and still are the ones proven against the app decoder', () => {
      const frames = fs.readFileSync(path.join(ROOT, manifest.frames.file));
      assert.equal(crypto.createHash('sha256').update(frames).digest('hex'), manifest.frames.sha256, 'frames.bin changed since it was proven');
      assert.equal(frames.length, manifest.frames.count * manifest.frames.bytesPerFrame, 'frames.bin is not a whole number of frames');
      assert.equal(manifest.frames.bytesPerFrame, Math.ceil(manifest.frames.modules ** 2 / 8));
      const still = fs.readFileSync(path.join(ROOT, manifest.still.file));
      assert.equal(crypto.createHash('sha256').update(still).digest('hex'), manifest.still.sha256, 'still.png changed since it was built');
    });

    it('full motion: still until pressed, then two codes a second, and Stop stops it', async () => {
      const { context, page, errors, frameRequests } = await open();
      try {
        const idle = await read(page);
        assert.equal(idle.motion, 'full');
        assert.ok(idle.rendered && idle.button && idle.still && !idle.canvas && !idle.offNote, `unexpected idle state: ${JSON.stringify(idle)}`);
        assert.equal(idle.state, 'idle');
        assert.deepEqual(frameRequests, [], 'frame data was fetched before the button was pressed');

        await pressStart(page);
        const started = await read(page);
        assert.ok(started.canvas && !started.still, 'the canvas should replace the still while sending');
        assert.equal(started.buttonText, 'Stop sending');
        assert.match(started.status, /^Sending\./);
        assert.equal(frameRequests.length, 1, 'frame data should be fetched exactly once');

        // Two codes a second: after 2.2 s the fifth code (index 4) is up, give or take one.
        await page.waitForTimeout(2200);
        const later = await read(page);
        assert.ok(later.frame >= 3 && later.frame <= 5, `expected about 4 frame changes in 2.2 s, saw frame ${later.frame}`);

        // The drawn code: white quiet zone, a dark finder-pattern corner at 80% contrast, 375px square.
        const pixels = await page.evaluate(() => {
          const canvas = document.getElementById('th-canvas');
          const ctx = canvas.getContext('2d');
          const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
          return { width: canvas.width, height: canvas.height, quiet: at(5, 5), finder: at(13, 13), role: canvas.getAttribute('role'), label: canvas.getAttribute('aria-label') };
        });
        assert.deepEqual(pixels.quiet, [255, 255, 255], 'the quiet zone should be white');
        assert.deepEqual(pixels.finder, [94, 94, 94], 'modules should be drawn at the 80%-contrast grey');
        assert.equal(pixels.width, 375);
        assert.equal(pixels.height, 375);
        assert.equal(pixels.role, 'img');
        assert.ok(pixels.label && pixels.label.length > 0, 'the canvas needs an accessible name');

        await page.locator('#th-toggle').click();
        const stopped = await read(page);
        assert.equal(stopped.state, 'idle');
        assert.ok(stopped.still && !stopped.canvas, 'the still should return when stopped');
        await page.waitForTimeout(1200);
        assert.equal((await read(page)).frame, stopped.frame, 'frames kept changing after Stop');

        // A second run reuses the data already fetched.
        await pressStart(page);
        assert.equal(frameRequests.length, 1, 'frame data was fetched again on the second run');
        assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });

    it('pausing motion or hiding the tab while sending stops it', async () => {
      const { context, page } = await open();
      try {
        await pressStart(page);
        await page.locator('[data-motion-toggle]').first().click();
        await page.waitForFunction(() => document.documentElement.dataset.motion === 'paused');
        const paused = await read(page);
        assert.equal(paused.state, 'idle', 'Pause motion should stop the demo');
        assert.ok(!paused.button && paused.offNote && paused.still && !paused.canvas, `unexpected paused state: ${JSON.stringify(paused)}`);
        assert.match(paused.status, /motion is off/);
        await page.waitForTimeout(1200);
        assert.equal((await read(page)).frame, paused.frame, 'frames kept changing after Pause motion');

        await page.locator('[data-motion-toggle]').first().click();
        await page.waitForFunction(() => document.documentElement.dataset.motion === 'full');
        const resumed = await read(page);
        assert.ok(resumed.button && !resumed.offNote, 'the button should return when motion is back');
        assert.equal(resumed.state, 'idle', 'resuming motion must not restart the demo by itself');

        await pressStart(page);
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        assert.equal((await read(page)).state, 'idle', 'a hidden tab should stop the demo');
      } finally {
        await context.close();
      }
    });

    it('stops by itself after three loops', async () => {
      const { context, page } = await open();
      try {
        await page.locator('#th-toggle').scrollIntoViewIfNeeded();
        // Speed the demo's own timer up; everything else on the page keeps real time.
        await page.evaluate(() => {
          const real = window.setInterval.bind(window);
          window.setInterval = (fn, ms, ...rest) => real(fn, ms === 500 ? 2 : ms, ...rest);
        });
        await page.locator('#th-toggle').click();
        await page.waitForFunction(() => /three loops/.test(document.getElementById('th-status').textContent), null, { timeout: 15000 });
        const done = await read(page);
        assert.equal(done.state, 'idle');
        assert.equal(done.frame, manifest.frames.count - 1, 'the third loop should end on the last frame');
        assert.ok(done.still && !done.canvas);
      } finally {
        await context.close();
      }
    });

    for (const [name, options, query, seed] of [
      ['?static=1', {}, '?static=1', null],
      ['Reduce Motion', { reducedMotion: 'reduce' }, '', null],
      ['a stored pause', {}, '', (made) => made.context.addInitScript(() => { try { window.localStorage.setItem('trp-motion', 'paused'); } catch { /* ignore */ } })],
    ]) {
      it(`${name}: the still and a sentence, no button, nothing fetched, nothing moving`, async () => {
        const { context, page, frameRequests } = await open(options, query, seed);
        try {
          const state = await read(page);
          assert.notEqual(state.motion, 'full');
          assert.ok(state.rendered && state.still && state.offNote, `unexpected state: ${JSON.stringify(state)}`);
          assert.ok(!state.button && !state.canvas, `the demo must not be startable: ${JSON.stringify(state)}`);
          await page.evaluate(() => document.getElementById('th-toggle').click()); // a scripted click must not start it either
          await page.waitForTimeout(700);
          const after = await read(page);
          assert.equal(after.state, 'idle');
          assert.equal(after.frame, null, 'no frame was ever drawn');
          assert.deepEqual(frameRequests, [], 'frame data was fetched while the demo was unavailable');
        } finally {
          await context.close();
        }
      });
    }

    it('not rendered at 375px, and narrowing the window while sending stops it', async () => {
      const phone = await newPage(browser, site.url, { viewport: { width: 375, height: 812 } });
      try {
        await phone.page.goto(`${site.url}/${PAGE}`, { waitUntil: 'networkidle' });
        const rendered = await phone.page.evaluate(() => getComputedStyle(document.getElementById('th-demo')).display !== 'none');
        assert.equal(rendered, false, 'the demo takes space at phone width');
      } finally {
        await phone.context.close();
      }
      const { context, page } = await open();
      try {
        await pressStart(page);
        await page.setViewportSize({ width: 700, height: 900 });
        await page.waitForFunction(() => document.getElementById('th-demo').dataset.state === 'idle');
        const narrow = await read(page);
        assert.equal(narrow.rendered, false);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 1, `page overflows by ${overflow}px after narrowing`);
      } finally {
        await context.close();
      }
    });
  });

  describe('pinned masthead (W21)', () => {
    // The masthead of the three app pages that carry a "Get the app" link is
    // pinned to the top from 48em wide and 30em tall; below that it scrolls
    // away exactly as it always did. Trade RC has no download control and is
    // deliberately not in this list.
    const { injectAxe } = require('./lib/browser.js');
    const PINNED = ['pomagotchi', 'thedevice', 'hush-hush-snap-snap'];
    const GET = 'header.mast a[href*="apps.apple.com"]';

    async function openPage(name, viewport, query = '?static=1') {
      const handle = await newPage(browser, site.url, { viewport });
      await handle.page.goto(`${site.url}/${name}/index.html${query}`, { waitUntil: 'networkidle' });
      return handle;
    }
    // Jump without smooth scrolling, whatever the motion state.
    async function jumpTo(page, y) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
      await page.waitForFunction((top) => Math.abs(window.scrollY - top) <= 1, y);
    }
    const mastBox = (page) =>
      page.evaluate(() => {
        const r = document.querySelector('header.mast').getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height };
      });
    async function assertPinned(page, label) {
      await jumpTo(page, 2000);
      const box = await mastBox(page);
      assert.ok(Math.abs(box.top) <= 1, `${label}: masthead top is ${box.top}, not 0`);
      assert.ok(box.height <= 90, `${label}: masthead is ${box.height}px tall, more than one row`);
      const hit = await page.evaluate((sel) => {
        const a = document.querySelector(sel);
        const r = a.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
          hit: el === a || a.contains(el),
        };
      }, GET);
      assert.ok(hit.inView, `${label}: "Get the app" is not inside the viewport`);
      assert.ok(hit.hit, `${label}: something covers the centre of "Get the app"`);
    }

    for (const name of PINNED) {
      it(`${name}: stays at the top with "Get the app" reachable, 1280x900`, async () => {
        const { context, page } = await openPage(name, { width: 1280, height: 900 });
        try {
          await assertPinned(page, name);
        } finally {
          await context.close();
        }
      });

      it(`${name}: an in-page jump never leaves its target under the bar, 1280x900`, async () => {
        const { context, page } = await openPage(name, { width: 1280, height: 900 });
        try {
          // In-page jump: a mid-page section heading, top-aligned.
          await page.evaluate(() => {
            const h = [...document.querySelectorAll('main h2')].filter((el) => el.getBoundingClientRect().top + scrollY > 1500)[0];
            h.setAttribute('data-w21', 'jump');
            h.scrollIntoView({ block: 'start' });
          });
          await page.waitForTimeout(150);
          const jump = await page.evaluate(() => ({
            top: document.querySelector('[data-w21="jump"]').getBoundingClientRect().top,
            bottom: document.querySelector('header.mast').getBoundingClientRect().bottom,
          }));
          assert.ok(jump.top >= jump.bottom - 1, `${name}: jump target top ${jump.top} is under the bar (bottom ${jump.bottom})`);
        } finally {
          await context.close();
        }
      });

      it(`${name}: focusing a control half-hidden under the bar scrolls it clear, 1280x900`, async () => {
        const { context, page } = await openPage(name, { width: 1280, height: 900 });
        try {
          // A real control in the page body, positioned with its top
          // about 20px below the viewport top (that is, under the pinned bar),
          // then focused. The browser only has to nudge it, so scroll-padding-top
          // decides where it lands (a far-off target is simply centred).
          const targetTop = await page.evaluate(() => {
            const c = [...document.querySelectorAll('main a[href], main button')].filter((el) => {
              if (el.closest('header.mast')) return false;
              // A disabled control (The Device's memory-game stones before Begin) can never take focus.
              if (el.disabled) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && r.top + scrollY > 2200 && r.top + scrollY < 6000;
            })[0];
            c.setAttribute('data-w21', 'focus');
            return c.getBoundingClientRect().top + scrollY;
          });
          await jumpTo(page, targetTop - 20);
          const placed = await page.evaluate(() => document.querySelector('[data-w21="focus"]').getBoundingClientRect().top);
          assert.ok(Math.abs(placed - 20) <= 1, `${name}: set-up failed, target top is ${placed}, not about 20`);
          await page.evaluate(() => document.querySelector('[data-w21="focus"]').focus({ preventScroll: false }));
          await page.waitForTimeout(150);
          const focus = await page.evaluate(() => ({
            focused: document.activeElement === document.querySelector('[data-w21="focus"]'),
            top: document.activeElement.getBoundingClientRect().top,
            bottom: document.querySelector('header.mast').getBoundingClientRect().bottom,
          }));
          assert.ok(focus.focused, `${name}: the control did not take focus`);
          assert.ok(focus.top >= focus.bottom - 1, `${name}: focused element top ${focus.top} is under the bar (bottom ${focus.bottom}); it started at ${placed}`);
        } finally {
          await context.close();
        }
      });

      it(`${name}: pinned, one row, "Get the app" reachable, no overflow at 900x800`, async () => {
        const { context, page } = await openPage(name, { width: 900, height: 800 });
        try {
          await assertPinned(page, `${name} 900x800`);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          assert.ok(overflow <= 1, `${name}: ${overflow}px of horizontal overflow at 900px`);
        } finally {
          await context.close();
        }
      });

      it(`${name}: unchanged at 375x812 (scrolls away, no horizontal overflow)`, async () => {
        const { context, page } = await openPage(name, { width: 375, height: 812 });
        try {
          await jumpTo(page, 2000);
          const box = await mastBox(page);
          assert.ok(box.bottom <= 0, `${name}: masthead is still on screen at 375px (bottom ${box.bottom})`);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          assert.ok(overflow <= 1, `${name}: ${overflow}px of horizontal overflow at 375px`);
        } finally {
          await context.close();
        }
      });
    }

    it('pinned under default full motion too (no ?static)', async () => {
      for (const name of PINNED) {
        const { context, page } = await openPage(name, { width: 1280, height: 900 }, '');
        try {
          assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'full');
          await assertPinned(page, `${name} (full motion)`);
        } finally {
          await context.close();
        }
      }
    });

    it('a short landscape window keeps the masthead in flow', async () => {
      const { context, page } = await openPage('pomagotchi', { width: 1000, height: 400 });
      try {
        await jumpTo(page, 2000);
        const box = await mastBox(page);
        assert.ok(box.bottom <= 0, `masthead is pinned in a 400px-tall window (bottom ${box.bottom})`);
      } finally {
        await context.close();
      }
    });

    it('pomagotchi: bar text, including the visible motion toggle, keeps AA contrast in all four times of day, 1280', async () => {
      // Full motion on purpose: under ?static the toggle is hidden (quiet.js),
      // which is how an earlier version of this test never saw it.
      const { context, page } = await openPage('pomagotchi', { width: 1280, height: 900 }, '');
      try {
        assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'full');
        await injectAxe(page);
        for (const y of [2000, 0]) {
          for (const tod of ['morning', 'afternoon', 'evening', 'night']) {
            const label = `${tod} at scrollY ${y}`;
            await page.evaluate((t) => { document.body.dataset.tod = t; }, tod);
            await jumpTo(page, y);
            // The bar's own colour settle; the rest of the page's ambient animation never ends.
            await page.waitForFunction(
              () => document.querySelector('header.mast').getAnimations({ subtree: true }).every((a) => a.playState !== 'running'),
              null,
              { polling: 'raf', timeout: 4000 },
            );
            const toggle = await page.evaluate(() => {
              const t = document.querySelector('header.mast .motion-toggle');
              const r = t.getBoundingClientRect();
              return { visible: !t.hidden && r.width > 0 && r.height > 0 && getComputedStyle(t).visibility === 'visible' };
            });
            assert.ok(toggle.visible, `${label}: the motion toggle is not visible, so its contrast is not being tested`);
            const result = await page.evaluate(() =>
              window.axe.run(document.querySelector('header.mast'), { runOnly: { type: 'rule', values: ['color-contrast'] } }),
            );
            const describe = (nodes) => nodes.map((n) => n.target.join(' ') + ' ' + n.any.map((a) => a.message).join(' '));
            assert.deepEqual(result.violations.flatMap((v) => describe(v.nodes)), [], `${label}: color-contrast violations in the bar`);
            const unverified = result.incomplete.flatMap((v) => describe(v.nodes)).filter((t) => /motion-toggle/.test(t));
            assert.deepEqual(unverified, [], `${label}: axe could not verify the motion toggle`);
            assert.ok(
              result.passes.flatMap((v) => v.nodes).some((n) => n.target.join(' ').includes('motion-toggle')),
              `${label}: axe did not positively pass the motion toggle`,
            );
          }
        }
      } finally {
        await context.close();
      }
    });
  });

  describe('compare tables (W22)', () => {
    // A collapsed <details> holding a real data table, on two pages. The table
    // scrolls sideways inside a focusable region on narrow screens; a keyboard
    // user must be able to scroll it with the arrow keys without the page's
    // own arrow-key handlers (frame counter) taking the key.
    const { injectAxe, runAxe, AXE_TAGS } = require('./lib/browser.js');
    const PAGES = [
      { name: 'hush-hush-snap-snap', rows: 20, summary: 'Compare plans' },
      { name: 'trade-rc', rows: 12, summary: 'Compare tiers' },
    ];

    async function openCompare(name, viewport) {
      const handle = await newPage(browser, site.url, { viewport });
      await handle.page.goto(`${site.url}/${name}/index.html?static=1`, { waitUntil: 'networkidle' });
      const closed = await handle.page.evaluate(() => document.querySelector('details.compare').open);
      assert.equal(closed, false, `${name}: the comparison starts open`);
      await handle.page.click('details.compare > summary');
      await handle.page.waitForFunction(() => document.querySelector('details.compare').open);
      return handle;
    }
    // Wait until the region's scrollLeft has stopped changing (keyboard scrolling may be animated).
    const settleScroll = (page) =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const el = document.querySelector('.compare-scroll');
            let last = -1;
            let still = 0;
            const tick = () => {
              if (el.scrollLeft === last) still += 1; else { still = 0; last = el.scrollLeft; }
              if (still >= 6) resolve(last); else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
    const overflowOf = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

    for (const { name, rows, summary } of PAGES) {
      for (const viewport of [{ width: 375, height: 812 }, { width: 320, height: 700 }]) {
        it(`${name}: open table is accessible and keyboard-scrollable, ${viewport.width}x${viewport.height}`, async () => {
          const { context, page } = await openCompare(name, viewport);
          try {
            assert.ok((await overflowOf(page)) <= 1, `${name}: the page overflows sideways with the table open`);
            await injectAxe(page);
            const result = await runAxe(page, AXE_TAGS);
            assert.deepEqual(
              result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
              [],
              `${name}: axe violations with the table open`,
            );

            const region = await page.evaluate(() => {
              const el = document.querySelector('.compare-scroll');
              return {
                tabindex: el.tabIndex,
                role: el.getAttribute('role'),
                name: (el.getAttribute('aria-label') || '').trim(),
                scrolls: el.scrollWidth > el.clientWidth,
              };
            });
            assert.equal(region.tabindex, 0, `${name}: the scroll region is not focusable`);
            assert.equal(region.role, 'region');
            assert.ok(region.name.length > 0, `${name}: the scroll region has no accessible name`);
            assert.ok(region.scrolls, `${name}: the table does not scroll sideways at ${viewport.width}px`);

            // Keyboard: ArrowRight scrolls the table and must not jump the page.
            await page.evaluate(() => document.querySelector('.compare-scroll').focus());
            const before = await page.evaluate(() => scrollY);
            for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
            await settleScroll(page);
            const right = await page.evaluate(() => ({
              left: document.querySelector('.compare-scroll').scrollLeft,
              y: scrollY,
              focused: document.activeElement === document.querySelector('.compare-scroll'),
            }));
            assert.ok(right.focused, `${name}: the region lost focus on ArrowRight`);
            assert.ok(right.left > 0, `${name}: ArrowRight did not scroll the table (scrollLeft ${right.left}, page scrollY ${before} -> ${right.y})`);
            assert.ok(Math.abs(right.y - before) <= 3, `${name}: ArrowRight jumped the page (scrollY ${before} -> ${right.y})`);

            for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowLeft');
            await settleScroll(page);
            const back = await page.evaluate(() => ({ left: document.querySelector('.compare-scroll').scrollLeft, y: scrollY }));
            assert.ok(back.left < right.left, `${name}: ArrowLeft did not scroll the table back (${right.left} -> ${back.left})`);
            assert.ok(Math.abs(back.y - before) <= 3, `${name}: ArrowLeft jumped the page (scrollY ${before} -> ${back.y})`);
          } finally {
            await context.close();
          }
        });
      }

      it(`${name}: open table at 1280x900 is clean and complete`, async () => {
        const { context, page } = await openCompare(name, { width: 1280, height: 900 });
        try {
          assert.ok((await overflowOf(page)) <= 1, `${name}: the page overflows sideways with the table open`);
          await injectAxe(page);
          const result = await runAxe(page, AXE_TAGS);
          assert.deepEqual(
            result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
            [],
            `${name}: axe violations with the table open`,
          );
          const table = await page.evaluate(() => {
            const feature = [...document.querySelectorAll('.compare tbody tr')].filter((tr) => tr.querySelector('th[scope="row"]'));
            return {
              rows: feature.length,
              cells: feature.map((tr) => [...tr.querySelectorAll('td')].filter((td) => td.textContent.trim() !== '').length),
              summaryHeight: document.querySelector('.compare > summary').getBoundingClientRect().height,
              summaryText: document.querySelector('.compare > summary').textContent.trim(),
            };
          });
          assert.equal(table.rows, rows, `${name}: expected ${rows} feature rows`);
          assert.ok(table.cells.every((n) => n === 3), `${name}: a row does not have exactly 3 non-empty data cells (${table.cells})`);
          assert.ok(table.summaryHeight >= 44, `${name}: summary is ${table.summaryHeight}px tall, under 44`);
          assert.equal(table.summaryText, summary);
        } finally {
          await context.close();
        }
      });
    }
  });

  describe('wings: the rail, nested-world palettes, and the Colophon stepper', () => {
    const hexOrRgba = (value, hex) => {
      const v = value.replace(/\s+/g, '').toLowerCase();
      const n = hex.replace('#', '');
      const rgba = `rgba(${parseInt(n.slice(0, 2), 16)},${parseInt(n.slice(2, 4), 16)},${parseInt(n.slice(4, 6), 16)},1)`;
      const rgb = rgba.replace('rgba', 'rgb').replace(',1)', ')');
      return v === hex.toLowerCase() || v === rgba || v === rgb;
    };

    async function openFull() {
      return newPage(browser, site.url, { viewport: { width: 1366, height: 768 } });
    }

    const scrollTop = (page, selector, offset) =>
      page.evaluate(
        ([sel, off]) => {
          const el = document.querySelector(sel);
          window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + off);
        },
        [selector, offset],
      );

    async function waitForPaper(page, hex, label) {
      try {
        await page.waitForFunction(
          ([h]) => {
            const v = getComputedStyle(document.body).getPropertyValue('--paper').replace(/\s+/g, '').toLowerCase();
            const n = h.replace('#', '');
            const r = `rgba(${parseInt(n.slice(0, 2), 16)},${parseInt(n.slice(2, 4), 16)},${parseInt(n.slice(4, 6), 16)},1)`;
            return v === h.toLowerCase() || v === r || v === r.replace('rgba', 'rgb').replace(',1)', ')');
          },
          [hex],
          { timeout: 8000, polling: 100 },
        );
      } catch {
        const seen = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--paper').trim());
        assert.fail(`${label}: --paper never became ${hex}; last seen "${seen}"`);
      }
    }

    // A rail entry is named by its aria-label when it has one (Tools'
    // "Hush Hush Snap Snap"), else by its visible word. The rail is
    // word labels now ("Top", "Apps", ...), no longer the old "I, Play" /
    // "II, Tools" numbered labels of the one-page home.
    async function waitForRail(page, label, expected) {
      try {
        await page.waitForFunction(
          (want) => {
            const a = document.querySelector('#chapter-rail a.active');
            return Boolean(a) && (a.getAttribute('aria-label') || a.textContent.trim()) === want;
          },
          expected,
          { timeout: 8000, polling: 100 },
        );
      } catch {
        const seen = await page.evaluate(() => {
          const a = document.querySelector('#chapter-rail a.active');
          return a ? (a.getAttribute('aria-label') || a.textContent.trim()) : null;
        });
        assert.fail(`${label}: active rail entry never became "${expected}"; last seen ${JSON.stringify(seen)}`);
      }
    }

    it('play/ the-device card: the active rail entry is "Apps" with aria-current="location", on exactly one link', async () => {
      const { context, page } = await openFull();
      try {
        await page.goto(`${site.url}/play/index.html`, { waitUntil: 'networkidle' });
        await scrollTop(page, '#the-device', -100);
        await waitForRail(page, 'the-device', 'Apps');
        const state = await page.evaluate(() => ({
          current: document.querySelector('#chapter-rail a.active').getAttribute('aria-current'),
          carriers: document.querySelectorAll('#chapter-rail a[aria-current]').length,
        }));
        assert.equal(state.current, 'location');
        assert.equal(state.carriers, 1, 'exactly one rail link should carry aria-current');
      } finally {
        await context.close();
      }
    });

    it('tools/ leaving a card upward restores the Tools wing palette and rail entry', async () => {
      const { context, page } = await openFull();
      try {
        await page.goto(`${site.url}/tools/index.html`, { waitUntil: 'networkidle' });
        await scrollTop(page, '#hush-hush-snap-snap', 200);
        await waitForPaper(page, '#170D17', 'inside hush-hush-snap-snap');
        await waitForRail(page, 'inside hush-hush-snap-snap', 'Hush Hush Snap Snap');
        await scrollTop(page, '#tools', -300);
        await waitForPaper(page, '#0B0E22', 'tools wing');
        await waitForRail(page, 'tools wing', 'Top');
        assert.ok(hexOrRgba('rgba(11, 14, 34, 1)', '#0B0E22'), 'normaliser self-check');
      } finally {
        await context.close();
      }
    });

    // Document-space geometry of the Tools page, and the 55% trigger line
    // (the line chapters.js's ScrollTriggers use) in the same space.
    const toolsGeometry = (page) =>
      page.evaluate(() => {
        const y = window.scrollY;
        const doc = (sel, edge) => document.querySelector(sel).getBoundingClientRect()[edge] + y;
        return {
          line: y + window.innerHeight * 0.55,
          heroBottom: doc('#tools', 'bottom'),
          shelfTop: doc('#tools-shelf', 'top'),
          hhssTop: doc('#hush-hush-snap-snap', 'top'),
          hhssBottom: doc('#hush-hush-snap-snap', 'bottom'),
          colophonTop: doc('#colophon', 'top'),
        };
      });
    // Scroll (instantly) so the 55% line sits at document y `docY`.
    const putLineAt = (page, docY) =>
      page.evaluate((y) => window.scrollTo({ top: y - window.innerHeight * 0.55, behavior: 'instant' }), docY);
    // Aim the 55% line into the open interval range(geometry) and hold it
    // there. The page settles a few px after the first scroll (the hero
    // finishes laying out), so re-read the geometry and re-aim until the line
    // is inside the range on two reads 400 ms apart. Gives up (loudly) after
    // 6 passes.
    async function aimLine(page, range, what) {
      for (let pass = 0; pass < 6; pass += 1) {
        const g = await toolsGeometry(page);
        const [lo, hi] = range(g);
        assert.ok(hi - lo > 0, `${what}: expected room for the line, got ${hi - lo}px (${lo}..${hi})`);
        if (g.line > lo && g.line < hi) {
          await page.waitForTimeout(400);
          const again = await toolsGeometry(page);
          const [lo2, hi2] = range(again);
          if (again.line > lo2 && again.line < hi2) return again;
        } else {
          await putLineAt(page, (lo + hi) / 2);
          await page.waitForTimeout(400);
        }
      }
      assert.fail(`${what}: could not hold the 55% line inside the target range`);
    }
    const railState = (page) =>
      page.evaluate(() => ({
        carriers: document.querySelectorAll('#chapter-rail a[aria-current="location"]').length,
        active: document.querySelectorAll('#chapter-rail a.active').length,
        label: (() => {
          const a = document.querySelector('#chapter-rail a.active');
          return a ? (a.getAttribute('aria-label') || a.textContent.trim()) : null;
        })(),
      }));

    it('tools/ the gap between two cards lights the entry above the line, on exactly one aria-current link', async () => {
      const { context, page } = await openFull();
      try {
        await page.goto(`${site.url}/tools/index.html`, { waitUntil: 'networkidle' });
        await aimLine(page, (g) => [g.hhssTop, g.hhssBottom], 'inside the HHSS card');
        await waitForRail(page, 'inside hush-hush-snap-snap', 'Hush Hush Snap Snap');
        // Put the 55% trigger line in the middle of the gap between the cards.
        const g = await aimLine(page, (x) => [x.hhssBottom, x.colophonTop], 'the gap between the cards');
        await page.waitForTimeout(600);
        assert.ok(
          g.hhssBottom < g.line && g.line < g.colophonTop,
          `the 55% line (${g.line}) is not between the HHSS card bottom (${g.hhssBottom}) and the Colophon top (${g.colophonTop})`,
        );
        const state = await railState(page);
        assert.equal(state.carriers, 1, 'exactly one rail entry should carry aria-current="location" in the gap');
        assert.equal(state.active, 1, 'exactly one rail entry should be .active in the gap');
        assert.equal(state.label, 'Hush Hush Snap Snap', 'in the gap the last entry above the line is lit');
      } finally {
        await context.close();
      }
    });

    it('tools/ a fresh load scrolled straight into the gap lights Hush Hush Snap Snap, not Top', async () => {
      const { context, page } = await openFull();
      try {
        await page.goto(`${site.url}/tools/index.html`, { waitUntil: 'networkidle' });
        // Nothing has lit HHSS yet: the load state is the first section's entry.
        assert.equal((await railState(page)).label, 'Top', 'a fresh load rests on Top');
        const g = await aimLine(page, (x) => [x.hhssBottom, x.colophonTop], 'the gap between the cards');
        await page.waitForTimeout(600);
        assert.ok(
          g.hhssBottom < g.line && g.line < g.colophonTop,
          `the 55% line (${g.line}) is not between the HHSS card bottom (${g.hhssBottom}) and the Colophon top (${g.colophonTop})`,
        );
        const state = await railState(page);
        assert.equal(state.label, 'Hush Hush Snap Snap', 'the gap result depends on position, not on what was lit before');
        assert.equal(state.carriers, 1);
        assert.equal(state.active, 1);
      } finally {
        await context.close();
      }
    });

    it('tools/ scrolling up from inside the HHSS card into the shelf padding above it lights Top', async () => {
      const { context, page } = await openFull();
      try {
        await page.goto(`${site.url}/tools/index.html`, { waitUntil: 'networkidle' });
        await aimLine(page, (g) => [g.hhssTop, g.hhssBottom], 'inside the HHSS card');
        await waitForRail(page, 'inside hush-hush-snap-snap', 'Hush Hush Snap Snap');
        // The padding between the hero's bottom (or the shelf's top, whichever
        // is lower) and the HHSS card's top: the shelf is the innermost active
        // section there, and it has no rail entry of its own.
        const g = await aimLine(page, (x) => [Math.max(x.heroBottom, x.shelfTop), x.hhssTop], 'the shelf padding above the HHSS card');
        await page.waitForTimeout(600);
        assert.ok(
          Math.max(g.heroBottom, g.shelfTop) < g.line && g.line < g.hhssTop,
          `the 55% line (${g.line}) is not in the shelf padding above the HHSS card (${Math.max(g.heroBottom, g.shelfTop)}..${g.hhssTop})`,
        );
        const state = await railState(page);
        assert.equal(state.label, 'Top', 'scrolling up out of the card into the padding must not leave Hush Hush Snap Snap lit');
        assert.equal(state.carriers, 1);
        assert.equal(state.active, 1);
      } finally {
        await context.close();
      }
    });

    it('play/ leaving a card upward restores the Play wing palette and rail entry', async () => {
      const { context, page } = await openFull();
      try {
        await page.goto(`${site.url}/play/index.html`, { waitUntil: 'networkidle' });
        await scrollTop(page, '#books', 200);
        await waitForPaper(page, '#0F0C1F', 'inside books (editorial world)');
        await waitForRail(page, 'inside books', 'Books');
        await scrollTop(page, '#play', -300);
        await waitForPaper(page, '#181023', 'play wing');
        await waitForRail(page, 'play wing', 'Top');
      } finally {
        await context.close();
      }
    });

    it('Colophon stepper: one aria-current button, it follows a click, and focus lands on the Review heading when it collapses', async () => {
      const { context, page } = await newPage(browser, site.url, { viewport: { width: 1280, height: 800 } });
      try {
        await page.goto(`${site.url}/apps/colophon/index.html`, { waitUntil: 'networkidle' });
        const steps = page.locator('button', { hasText: 'show illustration' });
        assert.ok((await steps.count()) >= 2, 'expected at least two step buttons');
        assert.equal(await page.locator('button[aria-current="true"]').count(), 1, 'exactly one button should be current');
        await steps.nth(1).focus();
        await steps.nth(1).click();
        await page.waitForFunction(
          () => document.querySelectorAll('button[aria-current="true"]').length === 1,
          null,
          { timeout: 8000 },
        );
        assert.equal(await steps.nth(1).getAttribute('aria-current'), 'true', 'the second step should be current');
        assert.equal(await steps.nth(0).getAttribute('aria-current'), null, 'the first step should no longer be current');
        assert.equal(await page.locator('button[aria-current="true"]').count(), 1);

        await page.setViewportSize({ width: 800, height: 800 });
        await page.waitForFunction(
          () => document.activeElement && document.activeElement.tagName === 'H3',
          null,
          { timeout: 8000 },
        );
        const heading = await page.evaluate(() => document.activeElement.textContent.trim());
        assert.equal(heading, 'Review');
        await page.evaluate(() => document.activeElement.blur());
        const hasTabindex = await page.evaluate(
          () => [...document.querySelectorAll('h3')].filter((h) => h.textContent.trim() === 'Review').some((h) => h.hasAttribute('tabindex')),
        );
        assert.equal(hasTabindex, false, 'the Review heading should drop its tabindex on blur');
      } finally {
        await context.close();
      }
    });
  });

  // Arrival helpers shared by the "deep links" and "split" groups below.
  //
  // `load` has to fire late for these tests to mean anything: the old code
  // lost the arrival jump because ScrollTrigger's start-up refresh (run on
  // `load`) cancelled a smooth scroll still in flight. A hold that matches
  // nothing makes a "delayed-load" test vacuous without any failure, so every
  // delayed arrival asserts that something was held AND that `load` really
  // fired after the hold (assertLoadWasLate). What is held:
  //  - the two eager hero images of play/, and thedevice/'s own eager images;
  //  - the two stylesheet-referenced fonts that every wing page requests
  //    just after first layout (not the two preloaded ones: holding those
  //    delays first layout and the arrival lands without the guard, 24 of 24).
  //    tools/ loads no eager image, so these fonts are what hold its `load`
  //    (measured: load at 66 ms unheld, 418 ms with these held).
  // Whether the arrival guard is load-bearing depends on the scroll distance:
  // on play/ it is (guard removed: 8 of 8 arrivals missed the section); on
  // tools/#hush-hush-snap-snap, a short scroll, the animation finishes inside
  // the hold, so a 400 ms hold on Tools proves the late-load path runs but
  // does not by itself bite - the Play arrivals and the hold-release test do.
  const DELAYED = [
    '**/pomagotchi/images/app/home-backyard-{603,1206}.webp',
    '**/thedevice/images/app/home-hub-{603,1206}.webp',
    '**/assets/fonts/{jetbrains-mono-normal-400,newsreader-italic-400}.woff2',
    // thedevice/ has its own images (it never loaded the home hero images, so
    // its arrival test delayed nothing before this list named them).
    '**/thedevice/images/{webb-deep,webb-nebula,pyramid}.webp',
    '**/thedevice/images/glyph-*.webp',
    '**/thedevice/images/app/pyramid-at-rest-775.webp',
  ];
  const DELAY_MS = 400;

  // Hold DELAYED back DELAY_MS so `load` fires late (the condition that made
  // the old code lose the arrival jump every time, not just on a bad roll).
  // Returns the live count of held requests.
  async function holdLoad(page) {
    const held = { hits: 0 };
    for (const pattern of DELAYED) {
      await page.route(pattern, (route) => {
        held.hits += 1;
        setTimeout(() => route.continue().catch(() => {}), DELAY_MS);
      });
    }
    return held;
  }

  // A delayed-load arrival must really have a late load: something was held
  // AND the load event fired after the hold (not merely "a route matched").
  // Called once the page has reached `load`.
  async function assertLoadWasLate(page, held, label) {
    assert.ok(held.hits > 0, `${label}: no request matched DELAYED - the delayed-load arrival delayed nothing (load at ${Math.round(await page.evaluate(() => performance.getEntriesByType('navigation')[0].loadEventStart))} ms)`);
    const loadAt = await page.evaluate(() => performance.getEntriesByType('navigation')[0].loadEventStart);
    assert.ok(loadAt >= DELAY_MS * 0.9, `${label}: load fired at ${Math.round(loadAt)} ms, before the ${DELAY_MS} ms hold ended`);
  }

  // A fresh context per load; with delay (the default) `load` fires late.
  async function arrive(path, { delay = true } = {}) {
    const { context, page } = await newPage(browser, site.url, { viewport: { width: 1366, height: 768 } });
    const held = delay ? await holdLoad(page) : null;
    await page.goto(`${site.url}/${path}`, { waitUntil: 'load' });
    if (held) await assertLoadWasLate(page, held, `arrive(${path})`);
    return { context, page };
  }

  // scrollY unchanged across two checks 250 ms apart.
  async function settled(page) {
    await page.evaluate(() => {
      window.__dl = { last: -1, stable: false };
      const tick = () => {
        const y = window.scrollY;
        window.__dl.stable = y === window.__dl.last;
        window.__dl.last = y;
      };
      tick();
      window.__dlTimer = setInterval(tick, 250);
    });
    await page.waitForFunction(() => window.__dl.stable && window.scrollY > 0, null, { timeout: 6000, polling: 100 }).catch(() => {});
    // A settled page at scrollY 0 is the bug; give it the same window, then report what is there.
    await page.waitForFunction(() => window.__dl.stable, null, { timeout: 6000, polling: 100 });
    await page.evaluate(() => clearInterval(window.__dlTimer));
  }

  const measure = (page, id) =>
    page.evaluate((target) => {
      const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      return {
        y: window.scrollY,
        top: document.getElementById(target).getBoundingClientRect().top,
        pad: Number.isFinite(pad) ? pad : null,
      };
    }, id);

  // The precise landing: the section's top sits at the page's
  // scroll-padding-top (within 16 px). Direct and forwarded arrivals both
  // use it.
  async function assertLanded(page, id, label) {
    await settled(page);
    const m = await measure(page, id);
    assert.ok(m.y > 100, `${label}: scrollY ${m.y} - the page stayed at the top instead of reaching #${id}`);
    assert.notEqual(m.pad, null, `${label}: html has no numeric scroll-padding-top`);
    assert.ok(
      Math.abs(m.top - m.pad) <= 16,
      `${label}: #${id} top is ${m.top}px, scroll-padding-top is ${m.pad}px (scrollY ${m.y})`,
    );
  }

  describe('deep links: arriving at a #fragment lands on the section', () => {
    // The wings are pages now. #the-device and #books moved to play/;
    // the old #tools and #play (wing starts, mid-page on the one-page home)
    // are the tops of tools/ and play/, which a scroll-arrival test cannot
    // observe (nothing to scroll to). Their mid-page equivalents are each
    // wing's first shelf: tools/#hush-hush-snap-snap and play/#apps-shelf.
    // The old-hash forwarding of #tools and #play is asserted in the
    // "split: ... old-link forwarding" group below.
    for (const [page_, id] of [
      ['play', 'the-device'],
      ['play', 'books'],
      ['tools', 'hush-hush-snap-snap'],
      ['play', 'apps-shelf'],
    ]) {
      it(`${page_}/index.html#${id} lands on the section on every one of 3 delayed-load arrivals`, async () => {
        for (let i = 1; i <= 3; i += 1) {
          const { context, page } = await arrive(`${page_}/index.html#${id}`);
          try {
            await assertLanded(page, id, `${page_}/#${id} load ${i}`);
          } finally {
            await context.close();
          }
        }
      });
    }

    it('the arrival hold is released afterwards: scroll-behavior is smooth again and in-page links glide', async () => {
      const { context, page } = await arrive('play/index.html#books');
      try {
        await assertLanded(page, 'books', 'play/#books');
        await page.waitForTimeout(300);
        const state = await page.evaluate(() => ({
          inline: document.documentElement.style.scrollBehavior,
          computed: getComputedStyle(document.documentElement).scrollBehavior,
        }));
        assert.notEqual(state.inline, 'auto', `inline scroll-behavior is still "auto" - the hold was never released`);
        assert.equal(state.computed, 'smooth', 'computed scroll-behavior should be smooth under full motion');

        const start = await page.evaluate(() => window.scrollY);
        // The chapter rail (visible from 1260 px wide) holds the in-page links.
        await page.locator('#chapter-rail a[href="#stickers"]').click();
        const samples = [];
        for (let t = 0; t < 600; t += 40) {
          samples.push(await page.evaluate(() => window.scrollY));
          await page.waitForTimeout(40);
        }
        samples.push(await page.evaluate(() => window.scrollY));
        const end = samples[samples.length - 1];
        const lo = Math.min(start, end);
        const hi = Math.max(start, end);
        assert.notEqual(end, start, 'clicking the #stickers rail link should scroll the page');
        const between = new Set(samples.filter((y) => y > lo && y < hi));
        assert.ok(
          between.size >= 3,
          `expected a glide (>= 3 distinct scrollY values between ${start} and ${end}); saw ${[...new Set(samples)].join(', ')}`,
        );
      } finally {
        await context.close();
      }
    });

    it('?static=1 control: play/index.html?static=1#books lands the same way and stays at scroll-behavior auto', async () => {
      const { context, page } = await arrive('play/index.html?static=1#books');
      try {
        await assertLanded(page, 'books', '?static=1 #books');
        const computed = await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
        assert.equal(computed, 'auto');
      } finally {
        await context.close();
      }
    });

    it('thedevice/index.html#instruments lands on the section on 3 fresh loads', async () => {
      for (let i = 1; i <= 3; i += 1) {
        const { context, page } = await arrive('thedevice/index.html#instruments');
        try {
          await settled(page);
          const m = await measure(page, 'instruments');
          assert.ok(m.y > 100, `thedevice load ${i}: scrollY ${m.y} - stayed at the top`);
          if (m.pad !== null && m.pad > 0) {
            assert.ok(Math.abs(m.top - m.pad) <= 16, `thedevice load ${i}: top ${m.top}px vs scroll-padding-top ${m.pad}px`);
          } else {
            assert.ok(m.top >= 0 && m.top <= 200, `thedevice load ${i}: #instruments top is ${m.top}px`);
          }
        } finally {
          await context.close();
        }
      }
    });
  });

  /* The home page was split into a doors-only landing page plus three wing
     pages (play/, tools/, social/). These tests hold the new structure:
     the doors fill the first screen and open their pages, old #fragment
     links still reach their content through the inline forwarder in
     index.html, each wing rests in its own palette even when no script
     runs, no wing page requests a file that is not there (a wrong "../"),
     the current wing is marked in the nav, and the specimens that moved
     still work where they now live. */
  describe('split: landing doors, wing pages, and old-link forwarding', () => {
    const WINGS = [
      { name: 'play', path: 'play/', page: 'play/index.html', door: '.door--play', palette: '#181023', label: 'Play', numeral: 'I' },
      { name: 'tools', path: 'tools/', page: 'tools/index.html', door: '.door--tools', palette: '#0B0E22', label: 'Tools', numeral: 'II' },
      { name: 'social', path: 'social/', page: 'social/index.html', door: '.door--social', palette: '#1F0A28', label: 'Social', numeral: 'III' },
    ];
    const rgbOf = (hex) => {
      const n = hex.replace('#', '');
      return `rgb(${parseInt(n.slice(0, 2), 16)}, ${parseInt(n.slice(2, 4), 16)}, ${parseInt(n.slice(4, 6), 16)})`;
    };

    describe('landing: the doors are the page', () => {
      const doorsInView = () => {
        const doors = [...document.querySelectorAll('main#main .doors .door')];
        return doors.length === 3 && doors.every((d) => {
          const r = d.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth && getComputedStyle(d).opacity === '1';
        });
      };

      for (const viewport of [{ width: 1366, height: 768 }, { width: 375, height: 812 }]) {
        for (const query of ['', '?static=1']) {
          it(`all three doors are fully inside the first screen with no scrolling, ${viewport.width}x${viewport.height}${query ? ` ${query}` : ' (full motion)'}`, async () => {
            const { context, page, errors } = await newPage(browser, site.url, { viewport });
            try {
              await page.goto(`${site.url}/index.html${query}`, { waitUntil: 'networkidle' });
              // Under full motion the doors reveal themselves; wait for the
              // condition itself (bounded), then assert it with a precise message.
              await page.waitForFunction(doorsInView, null, { timeout: 6000, polling: 100 }).catch(() => { /* reported below */ });
              const state = await page.evaluate(() => ({
                scrollY: window.scrollY,
                viewport: { w: window.innerWidth, h: window.innerHeight },
                doors: [...document.querySelectorAll('main#main .doors .door')].map((d) => {
                  const r = d.getBoundingClientRect();
                  return { href: d.getAttribute('href'), top: r.top, bottom: r.bottom, left: r.left, right: r.right, opacity: getComputedStyle(d).opacity };
                }),
                h1: document.querySelectorAll('h1').length,
              }));
              assert.equal(state.scrollY, 0, 'the page opened scrolled');
              assert.deepEqual(state.doors.map((d) => d.href), ['play/', 'tools/', 'social/']);
              for (const d of state.doors) {
                assert.ok(
                  d.top >= 0 && d.left >= 0 && d.bottom <= state.viewport.h && d.right <= state.viewport.w,
                  `door ${d.href} is not fully inside the ${state.viewport.w}x${state.viewport.h} first screen: top ${d.top}, bottom ${d.bottom}, left ${d.left}, right ${d.right}`,
                );
              }
              for (const d of state.doors) {
                assert.equal(d.opacity, '1', `door ${d.href} is not fully opaque in the first screen (opacity ${d.opacity})`);
              }
              assert.equal(state.h1, 1, 'the landing page should have exactly one h1');
              assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
            } finally {
              await context.close();
            }
          });
        }
      }

      it('<main id="main"> contains the doors, so "Skip to content" reaches them', async () => {
        const { context, page } = await newPage(browser, site.url, { viewport: { width: 1366, height: 768 } });
        try {
          await page.goto(`${site.url}/index.html?static=1`, { waitUntil: 'networkidle' });
          const state = await page.evaluate(() => {
            const skip = document.querySelector('a.skip-link');
            return {
              skipTarget: skip ? skip.getAttribute('href') : null,
              mains: document.querySelectorAll('main#main').length,
              doorsInMain: document.querySelectorAll('main#main .doors .door').length,
              doorsAnywhere: document.querySelectorAll('.doors .door').length,
            };
          });
          assert.equal(state.skipTarget, '#main');
          assert.equal(state.mains, 1);
          assert.equal(state.doorsInMain, 3, 'the three doors should sit inside main#main');
          assert.equal(state.doorsAnywhere, 3, 'the landing page should have no other doors');
        } finally {
          await context.close();
        }
      });

      for (const wing of WINGS) {
        it(`the ${wing.label} door opens ${wing.path}`, async () => {
          const { context, page, errors } = await newPage(browser, site.url, { viewport: { width: 1366, height: 768 } });
          try {
            await page.goto(`${site.url}/index.html?static=1`, { waitUntil: 'networkidle' });
            await Promise.all([page.waitForURL((u) => u.pathname === `/${wing.path}`), page.locator(`main#main .doors ${wing.door}`).click()]);
            await page.waitForLoadState('networkidle');
            const state = await page.evaluate(() => ({
              pathname: location.pathname,
              wing: document.body.dataset.wing,
              h1: [...document.querySelectorAll('h1')].map((h) => h.id),
            }));
            assert.equal(state.pathname, `/${wing.path}`);
            assert.equal(state.wing, wing.name);
            assert.deepEqual(state.h1, [`${wing.name}-title`], `${wing.path} should have exactly one h1, #${wing.name}-title`);
            assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
          } finally {
            await context.close();
          }
        });
      }
    });

    describe('forwarder: old #fragment links reach the page that holds them (full motion, delayed load)', () => {
      // The forwarder replaces the document before load; goto() can be
      // interrupted by that navigation, so commit and then wait for the
      // destination instead.
      async function arriveForwarded(pathAndHash, expectedPathname, { late = true } = {}) {
        const { context, page, errors } = await newPage(browser, site.url, { viewport: { width: 1366, height: 768 } });
        const held = await holdLoad(page);
        await page.goto(`${site.url}/${pathAndHash}`, { waitUntil: 'commit' }).catch(() => { /* interrupted by the forward */ });
        await page.waitForURL((u) => u.pathname === expectedPathname, { waitUntil: 'load', timeout: 10000 });
        if (late) await assertLoadWasLate(page, held, `arriveForwarded(${pathAndHash})`);
        return { context, page, errors };
      }

      for (const [hash, pathname] of [['books', '/play/'], ['the-device', '/play/'], ['colophon', '/tools/']]) {
        it(`index.html#${hash} -> ${pathname}#${hash}, lands precisely on the section, on 3 delayed-load arrivals`, async () => {
          for (let i = 1; i <= 3; i += 1) {
            const { context, page, errors } = await arriveForwarded(`index.html#${hash}`, pathname);
            try {
              assert.equal(await page.evaluate(() => location.hash), `#${hash}`, `arrival ${i}: the hash should be kept`);
              await assertLanded(page, hash, `index.html#${hash} forwarded, arrival ${i}`);
              assert.deepEqual(errors, [], `arrival ${i}: page/console error(s):\n  ${errors.join('\n  ')}`);
            } finally {
              await context.close();
            }
          }
        });
      }

      it('every old id forwards to the right page; a hash naming the page itself is dropped', async () => {
        const table = [
          ['play', '/play/', ''], ['apps', '/play/', '#apps'], ['pomagotchi', '/play/', '#pomagotchi'],
          ['the-device', '/play/', '#the-device'], ['books', '/play/', '#books'], ['stickers', '/play/', '#stickers'],
          ['tools', '/tools/', ''], ['hush-hush-snap-snap', '/tools/', '#hush-hush-snap-snap'], ['colophon', '/tools/', '#colophon'],
          ['social', '/social/', ''],
        ];
        for (const [id, pathname, hash] of table) {
          const { context, page } = await arriveForwarded(`index.html#${id}`, pathname, { late: hash !== '' });
          try {
            const now = await page.evaluate(() => ({ pathname: location.pathname, hash: location.hash, search: location.search }));
            assert.deepEqual(now, { pathname, hash, search: '' }, `index.html#${id} should end at ${pathname}${hash}`);
          } finally {
            await context.close();
          }
        }
      });

      it('changing the hash on an already-open landing page forwards too (hashchange)', async () => {
        const { context, page } = await newPage(browser, site.url, { viewport: { width: 1366, height: 768 } });
        try {
          await page.goto(`${site.url}/index.html`, { waitUntil: 'networkidle' });
          assert.equal(await page.evaluate(() => location.pathname), '/index.html');
          await page.evaluate(() => { location.hash = '#books'; });
          await page.waitForURL((u) => u.pathname === '/play/', { waitUntil: 'load', timeout: 10000 });
          assert.equal(await page.evaluate(() => location.hash), '#books');
        } finally {
          await context.close();
        }
      });

      it('index.html#social ends on /social/ with no hash', async () => {
        const { context, page } = await arriveForwarded('index.html#social', '/social/', { late: false });
        try {
          assert.equal(await page.evaluate(() => location.hash), '');
          assert.equal(await page.evaluate(() => document.body.dataset.wing), 'social');
        } finally {
          await context.close();
        }
      });

      it('index.html?static=1#stickers keeps ?static=1 and lands on #stickers', async () => {
        const { context, page } = await arriveForwarded('index.html?static=1#stickers', '/play/');
        try {
          const now = await page.evaluate(() => ({ search: location.search, hash: location.hash, motion: document.documentElement.dataset.motion }));
          assert.deepEqual(now, { search: '?static=1', hash: '#stickers', motion: 'static' });
          await assertLanded(page, 'stickers', 'index.html?static=1#stickers forwarded');
        } finally {
          await context.close();
        }
      });

      it('index.html#about stays on the landing page', async () => {
        const { context, page } = await arrive('index.html#about', { delay: false });
        try {
          await page.waitForTimeout(1000); // long enough for a wrong forward to happen
          const now = await page.evaluate(() => ({ pathname: location.pathname, hash: location.hash, about: Boolean(document.getElementById('about')) }));
          assert.deepEqual(now, { pathname: '/index.html', hash: '#about', about: true });
        } finally {
          await context.close();
        }
      });

      it('the old URL is replaced, not added: Back does not return to index.html#books', async () => {
        const { context, page } = await arriveForwarded('index.html#books', '/play/');
        try {
          // A fresh context starts on about:blank (length 1); the forward must
          // leave exactly one entry beyond it. A push would make this 3.
          assert.equal(await page.evaluate(() => history.length), 2, 'the forward should replace the index.html entry, not add one');
          await page.goBack();
          assert.equal(page.url(), 'about:blank', `Back should leave the site, not return to the old URL (now at ${page.url()})`);
        } finally {
          await context.close();
        }
      });
    });

    describe('wing pages', () => {
      const MODES = [
        ['JavaScript disabled', { javaScriptEnabled: false }, '', null],
        ['?static=1', {}, '?static=1', null],
        ['Reduce Motion', { reducedMotion: 'reduce' }, '', null],
        ['a stored pause', {}, '', (context) => context.addInitScript(() => { try { window.localStorage.setItem('trp-motion', 'paused'); } catch { /* ignore */ } })],
      ];

      for (const wing of WINGS) {
        it(`${wing.page} rests in its own palette (${wing.palette}) with no script, ?static=1, Reduce Motion, and a stored pause`, async () => {
          for (const [mode, options, query, seed] of MODES) {
            const { context, page } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 }, ...options });
            try {
              if (seed) await seed(context);
              await page.goto(`${site.url}/${wing.page}${query}`, { waitUntil: 'networkidle' });
              // A colour transition on the body, if any, gets its time.
              await page.waitForFunction(
                (want) => getComputedStyle(document.body).backgroundColor === want,
                rgbOf(wing.palette),
                { timeout: 3000, polling: 100 },
              ).catch(() => { /* reported below */ });
              const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
              assert.equal(bg, rgbOf(wing.palette), `${wing.page} (${mode}): body background is ${bg}, expected ${wing.palette}`);
            } finally {
              await context.close();
            }
          }
        });

        it(`${wing.page}: zero failed same-origin requests and zero console errors in full motion`, async () => {
          const { context, page, errors } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } });
          const failed = [];
          page.on('requestfailed', (req) => {
            if (req.url().startsWith(site.url)) failed.push(`failed ${req.url()} (${req.failure() && req.failure().errorText})`);
          });
          page.on('response', (res) => {
            if (res.url().startsWith(site.url) && res.status() >= 400) failed.push(`${res.status()} ${res.url()}`);
          });
          try {
            await page.goto(`${site.url}/${wing.page}`, { waitUntil: 'networkidle' });
            assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'full');
            // Lazy images only request when they come near the viewport: walk the page.
            await page.evaluate(async () => {
              const step = window.innerHeight * 0.7;
              for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
                // instant: the stylesheet's smooth scrolling would barely move in 120 ms
                window.scrollTo({ top: y, behavior: 'instant' });
                await new Promise((r) => setTimeout(r, 120));
              }
              window.scrollTo({ top: 0, behavior: 'instant' });
            });
            await page.waitForLoadState('networkidle');
            await page.waitForFunction(
              () => [...document.querySelectorAll('img')].every((img) => img.complete),
              null,
              { timeout: 10000 },
            ).catch(() => { /* reported by the broken-image list below */ });
            const broken = await page.evaluate(() => [...document.querySelectorAll('img')]
              .filter((img) => !(img.complete && img.naturalWidth > 0))
              .map((img) => img.getAttribute('src')));
            assert.deepEqual(failed, [], `${wing.page}: failed same-origin request(s):\n  ${failed.join('\n  ')}`);
            assert.deepEqual(broken, [], `${wing.page}: image(s) that did not load:\n  ${broken.join('\n  ')}`);
            assert.deepEqual(errors, [], `${wing.page}: page/console error(s):\n  ${errors.join('\n  ')}`);
          } finally {
            await context.close();
          }
        });

        it(`${wing.page}: the current wing is marked aria-current="page", once in the bar and once in the menu, with a visible non-colour marker`, async () => {
          const { context, page } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } });
          try {
            await page.goto(`${site.url}/${wing.page}?static=1`, { waitUntil: 'networkidle' });
            const bar = await page.evaluate(() => {
              const current = [...document.querySelectorAll('nav.top .navlinks a[aria-current]')];
              const others = [...document.querySelectorAll('nav.top .navlinks a:not([aria-current])')];
              const underline = (a) => {
                const cs = getComputedStyle(a, '::after');
                return { transform: cs.transform, height: cs.height };
              };
              return {
                values: current.map((a) => a.getAttribute('aria-current')),
                texts: current.map((a) => a.textContent.trim()),
                hrefs: current.map((a) => a.getAttribute('href')),
                currentMark: current.length ? underline(current[0]) : null,
                otherMarks: others.map(underline),
              };
            });
            assert.deepEqual(bar.values, ['page'], `${wing.page}: expected exactly one aria-current="page" link in the bar, got ${JSON.stringify(bar.values)}`);
            assert.deepEqual(bar.texts, [wing.label]);
            assert.equal(bar.hrefs[0], `../${wing.path}`);
            const sameAsCurrent = bar.otherMarks.filter((m) => m.transform === bar.currentMark.transform && m.height === bar.currentMark.height);
            assert.deepEqual(sameAsCurrent, [], `${wing.page}: the current link's underline looks the same as another link's, so the marker is not visible (${JSON.stringify(bar.currentMark)})`);

            await page.setViewportSize({ width: 375, height: 812 });
            await page.locator('#menu-btn').click();
            await page.waitForTimeout(300);
            const menu = await page.evaluate(() => ({
              values: [...document.querySelectorAll('#menu-overlay a[aria-current]')].map((a) => a.getAttribute('aria-current')),
              hrefs: [...document.querySelectorAll('#menu-overlay a[aria-current]')].map((a) => a.getAttribute('href')),
              texts: [...document.querySelectorAll('#menu-overlay a[aria-current]')].map((a) => a.textContent.trim()),
            }));
            assert.deepEqual(menu.values, ['page'], `${wing.page}: expected exactly one aria-current="page" link in the menu, got ${JSON.stringify(menu.values)}`);
            assert.equal(menu.hrefs[0], `../${wing.path}`);
            assert.ok(menu.texts[0].includes(wing.label), `${wing.page}: the current menu link reads "${menu.texts[0]}"`);
          } finally {
            await context.close();
          }
        });
      }

      it('play/: tapping the Device stage shows a fortune and stays on the page', async () => {
        for (const query of ['', '?static=1']) {
          const { context, page, errors } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } });
          try {
            await page.goto(`${site.url}/play/index.html${query}`, { waitUntil: 'networkidle' });
            const before = await page.evaluate(() => document.getElementById('fortune-text').textContent);
            await page.locator('#device-stage').click();
            await page.waitForFunction(
              (idle) => {
                const el = document.getElementById('fortune-text');
                return el.classList.contains('show') && el.textContent.length >= 20 && el.textContent !== idle;
              },
              before,
              { timeout: 6000, polling: 100 },
            );
            // The reading types itself in under full motion; let it finish, then read it.
            let last = '';
            for (let i = 0; i < 20; i += 1) {
              const now = await page.evaluate(() => document.getElementById('fortune-text').textContent);
              if (now === last) break;
              last = now;
              await page.waitForTimeout(250);
            }
            assert.ok(last.length >= 20 && last !== before, `${query || 'full motion'}: expected a fortune, saw "${last}"`);
            assert.equal(await page.evaluate(() => location.pathname), '/play/index.html', 'the tap must not follow the specimen link');
            assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
          } finally {
            await context.close();
          }
        }
      });

      it('tools/: pressing the Hush Hush Snap Snap stage develops one polaroid whose image loaded, and stays on the page', async () => {
        const { context, page, errors } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } });
        try {
          await page.goto(`${site.url}/tools/index.html`, { waitUntil: 'networkidle' });
          assert.equal(await page.locator('#hhss-polaroids .polaroid').count(), 0, 'no polaroid before the first press');
          await page.locator('#hhss-stage').click();
          await page.waitForFunction(() => document.querySelectorAll('#hhss-polaroids .polaroid').length === 1);
          await page.waitForFunction(
            () => { const img = document.querySelector('#hhss-polaroids .polaroid img'); return img && img.complete && img.naturalWidth > 0; },
            null,
            { timeout: 6000, polling: 100 },
          );
          const state = await page.evaluate(() => ({
            polaroids: document.querySelectorAll('#hhss-polaroids .polaroid').length,
            src: new URL(document.querySelector('#hhss-polaroids .polaroid img').src).pathname,
            caption: document.querySelector('#hhss-polaroids .polaroid figcaption').textContent,
            status: document.getElementById('hhss-status').textContent,
            pathname: location.pathname,
          }));
          assert.equal(state.polaroids, 1);
          assert.match(state.src, /^\/images\/photos\/opt\/p\d+\.webp$/);
          assert.match(state.caption, /^№ 001/);
          assert.match(state.status, /^Captured silently/);
          assert.equal(state.pathname, '/tools/index.html', 'the press must not follow the specimen link');
          assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
        } finally {
          await context.close();
        }
      });
    });
  });
});
