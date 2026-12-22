'use strict';
/* w49.test.js — three faults in the shared scripts (review findings IMP-11,
   IMP-14, IMP-24).

   The star sky restarted its clock, so it jumped back to its first frame when
   the tab returned or motion resumed. A page restored by Back could keep a
   motion choice the visitor had since changed. Card tilt was torn down by
   Pause and never came back. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser.js');

const WIDE = { width: 1366, height: 768 };
// Lets headless Chromium draw WebGL on a machine with no GPU.
const GL = '--enable-unsafe-swiftshader';
const WAIT = { timeout: 30000, polling: 50 };
const PLAYING = { motion: 'full', paused: false, sky: true, label: 'Pause motion' };
const PAUSED = { motion: 'paused', paused: true, sky: false, label: 'Play motion' };

/** Record every value of the sky shader's uTime, as the GPU receives it. */
function spyOnSkyTime() {
  window.__times = [];
  window.__draws = 0;
  const clocks = new WeakSet();
  const gl = window.WebGL2RenderingContext.prototype;
  const { getUniformLocation, uniform1f, drawArrays } = gl;
  gl.drawArrays = function (...args) { window.__draws += 1; return drawArrays.apply(this, args); };
  gl.getUniformLocation = function (program, name) {
    const location = getUniformLocation.call(this, program, name);
    if (location && name === 'uTime') clocks.add(location);
    return location;
  };
  gl.uniform1f = function (location, value) {
    if (location && clocks.has(location)) window.__times.push(value);
    return uniform1f.call(this, location, value);
  };
}

const state = (page) => page.evaluate(() => ({
  motion: document.documentElement.dataset.motion,
  paused: window.__trpMotion.paused,
  sky: window.__trpSky.running,
  label: document.querySelector('[data-motion-toggle] .lbl').textContent,
}));
const skyRuns = (page, running) => page.waitForFunction((want) => window.__trpSky?.running === want, running, WAIT);
const skyMoves = async (page, frames = 3) => {
  const [count, last] = await page.evaluate(() => [window.__times.length, window.__times.at(-1)]);
  await page.waitForFunction(([n, t]) => window.__times.length >= n && window.__times.at(-1) > t, [count + frames, last], WAIT);
};
const toggle = async (page) => {
  await page.locator('[data-motion-toggle]').filter({ visible: true }).first().click();
};
const pauseThenPlay = async (page) => {
  await toggle(page);
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'paused', null, WAIT);
  await toggle(page);
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'full', null, WAIT);
};
// A simulated tab switch: the page is told it is hidden, then that it is not.
const setHidden = (page, hidden) => page.evaluate((on) => {
  if (on) Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  else delete document.hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

/** The sky's time never goes down, and no frame adds more than 0.1 s. */
function badSteps(times) {
  const down = [];
  const long = [];
  for (let i = 1; i < times.length; i++) {
    const step = times[i] - times[i - 1];
    if (step < 0) down.push(`${times[i - 1].toFixed(3)} -> ${times[i].toFixed(3)}`);
    if (step > 0.1 + 1e-9) long.push(step.toFixed(3));
  }
  return { down, long };
}

describe('W49: shared scripts', () => {
  let site;
  let browser;

  before(async () => {
    site = await start();
    browser = await launch({ args: [GL] });
  });
  after(async () => {
    await browser.close();
    await stop(site);
  });

  async function using(route, options, fn) {
    const made = await newPage(browser, site.url, { viewport: WIDE, ...options });
    try {
      await made.page.addInitScript(spyOnSkyTime);
      await made.page.goto(`${site.url}/${route}`, { waitUntil: 'load' });
      await fn(made.page);
      assert.deepEqual(made.errors, []);
    } finally {
      await made.context.close();
    }
  }
  /** Open a page with the visitor's pause already stored. */
  const loadPaused = async (page) => {
    await page.evaluate(() => window.localStorage.setItem('trp-motion', 'paused'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('[data-motion-toggle] .lbl')?.textContent === 'Play motion', null, WAIT);
  };

  describe('IMP-11: the sky keeps its place', () => {
    const running = async (page) => {
      await skyRuns(page, true);
      await page.waitForFunction(() => window.__times.at(-1) > 0.5, null, WAIT);
    };

    it('time never goes down across tab hidden/shown and Pause/Play, several of each', async () => {
      await using('index.html', {}, async (page) => {
        await running(page);
        for (let i = 0; i < 3; i++) {
          await setHidden(page, true);
          await skyRuns(page, false);
          await setHidden(page, false);
          await skyRuns(page, true);
          await skyMoves(page);
          await toggle(page);
          await skyRuns(page, false);
          await toggle(page);
          await skyRuns(page, true);
          await skyMoves(page);
        }
        // Both at once: hidden while paused, shown, then played.
        await toggle(page);
        await setHidden(page, true);
        await setHidden(page, false);
        await skyRuns(page, false);
        await toggle(page);
        await skyRuns(page, true);
        await skyMoves(page);
        assert.deepEqual(badSteps(await page.evaluate(() => window.__times)).down, [], 'uTime went back');
      });
    });

    it('one frame adds at most 0.1 s, even after the page has stalled', async () => {
      await using('index.html', {}, async (page) => {
        await running(page);
        await page.evaluate(() => {
          const until = performance.now() + 500;
          while (performance.now() < until) { /* hold the main thread: one very late frame */ }
        });
        await skyMoves(page);
        assert.deepEqual(badSteps(await page.evaluate(() => window.__times)).long, [], 'uTime leapt');
      });
    });
  });

  describe('IMP-14: a page shown again from memory reads the stored choice (simulated pageshow)', () => {
    /** Change the stored choice unheard (no storage event in the same document), then restore. */
    const restore = (page, stored, { persisted = true, headFirst = false } = {}) => page.evaluate(([value, p, head]) => {
      if (value) window.localStorage.setItem('trp-motion', value);
      else window.localStorage.removeItem('trp-motion');
      // paw-head.js may rewrite the attribute on pagereveal, before pageshow.
      if (head) document.documentElement.dataset.motion = value || 'full';
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: p }));
    }, [stored, persisted, headFirst]);

    for (const headFirst of [false, true]) {
      it(`playing page, paused meanwhile, and back${headFirst ? ', with the attribute already rewritten' : ''}`, async () => {
        await using('index.html', {}, async (page) => {
          await skyRuns(page, true);
          assert.deepEqual(await state(page), PLAYING);
          await restore(page, 'paused', { headFirst });
          assert.deepEqual(await state(page), PAUSED);
          await restore(page, null, { headFirst });
          assert.deepEqual(await state(page), PLAYING);
        });
      });
    }

    it('page loaded paused, played meanwhile', async () => {
      await using('index.html', {}, async (page) => {
        await loadPaused(page);
        await restore(page, null);
        await skyRuns(page, true);
        assert.deepEqual(await state(page), PLAYING);
      });
    });

    it('control: a pageshow that is not a restore changes nothing', async () => {
      await using('index.html', {}, async (page) => {
        await skyRuns(page, true);
        await restore(page, 'paused', { persisted: false });
        assert.deepEqual(await state(page), PLAYING);
      });
    });
  });

  it('a browser that refuses to store anything keeps the pause through Back', async () => {
    await using('index.html', {}, async (page) => {
      await page.evaluate(() => {
        for (const name of ['getItem', 'setItem', 'removeItem']) {
          Storage.prototype[name] = () => { throw new DOMException('blocked', 'SecurityError'); };
        }
      });
      await skyRuns(page, true);
      await toggle(page);
      await skyRuns(page, false);
      await page.evaluate(() => {
        // paw-head.js cannot read the choice either, and says "full".
        document.documentElement.dataset.motion = 'full';
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
      assert.deepEqual(await state(page), PAUSED);
    });
  });

  it('a paused sky is drawn once more after the window changes size, and stays paused', async () => {
    await using('index.html', {}, async (page) => {
      await skyRuns(page, true);
      await skyMoves(page);
      await toggle(page);
      await skyRuns(page, false);
      const [draws, time] = await page.evaluate(() => [window.__draws, window.__times.at(-1)]);
      await page.setViewportSize({ width: 1000, height: 700 });
      await page.waitForFunction((w) => document.getElementById('atmo-canvas').width >= w && document.getElementById('atmo-canvas').width < 1366, 1000, WAIT);
      const after = await page.evaluate(() => [window.__draws, window.__times.at(-1)]);
      assert.ok(after[0] > draws, 'the canvas was cleared and never drawn again');
      assert.equal(after[1], time, 'the paused sky moved on');
      assert.deepEqual(await state(page), PAUSED);
    });
  });

  describe('a real Back to a page kept in memory (Chromium)', () => {
    let kept;
    let keeping;

    before(async () => {
      // Chrome keeps no page in memory that was served no-store, and
      // Playwright turns that memory off unless told not to.
      kept = await start({ cacheControl: 'max-age=600' });
      keeping = await launch({ args: [GL], ignoreDefaultArgs: ['--disable-back-forward-cache'] });
    });
    after(async () => {
      await keeping.close();
      await stop(kept);
    });

    it('the choice made on the second page holds on the first, both ways, and the sky keeps its place', async (t) => {
      const { context, page, pageErrors } = await newPage(keeping, kept.url, { viewport: WIDE });
      try {
        await page.addInitScript(spyOnSkyTime);
        await page.addInitScript(() => {
          window.addEventListener('pageshow', (e) => { window.__persisted = e.persisted; });
        });
        await page.goto(`${kept.url}/index.html`, { waitUntil: 'load' });
        await skyRuns(page, true);
        await page.waitForFunction(() => window.__times.at(-1) > 0.5, null, WAIT);

        for (const want of [PAUSED, PLAYING]) {
          await page.evaluate(() => { window.__marker = true; window.__persisted = null; });
          await page.goto(`${kept.url}/play/index.html`, { waitUntil: 'load' });
          await page.waitForSelector('[data-motion-toggle][data-state]:not([hidden])', WAIT);
          await toggle(page);
          await page.evaluate(() => window.history.back());
          await page.waitForFunction(() => window.location.pathname === '/index.html' && document.readyState === 'complete', null, WAIT);
          const restored = await page.evaluate(() => Boolean(window.__marker && window.__persisted));
          if (!restored) {
            t.skip('this browser reloaded the page instead of restoring it');
            return;
          }
          await skyRuns(page, want.sky);
          assert.deepEqual(await state(page), want);
          if (want.sky) await skyMoves(page);
        }
        assert.deepEqual(badSteps(await page.evaluate(() => window.__times)).down, [], 'uTime went back');
        assert.deepEqual(pageErrors.filter((m) => !/Transition was skipped/.test(m)), []);
      } finally {
        await context.close();
      }
    });
  });

  describe('IMP-24: card tilt returns with full motion', () => {
    const CARDS = '.app-card .screen:has(.frame)';

    /** How many times each card's tilt handler runs for one pointer move. */
    const updates = (page) => page.evaluate((selector) => [...document.querySelectorAll(selector)].map((screen) => {
      const real = screen.getBoundingClientRect;
      const box = real.call(screen);
      let count = 0;
      screen.getBoundingClientRect = function () { count += 1; return real.call(this); };
      screen.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: box.right - 5, clientY: box.bottom - 5 }));
      delete screen.getBoundingClientRect;
      return count;
    }), CARDS);
    const each = async (page, n) => {
      const cards = await page.locator(CARDS).count();
      assert.ok(cards > 0, 'no card with a frame on this page');
      return Array(cards).fill(n);
    };
    /** A real mouse move over the first card turns its frame. */
    async function turns(page) {
      const screen = page.locator(CARDS).first();
      await screen.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const box = await screen.boundingBox();
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
      await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.8, { steps: 4 });
      await page.waitForFunction((selector) => {
        const frame = document.querySelector(selector).querySelector('.frame');
        return Math.abs(window.gsap.getProperty(frame, 'rotationY')) > 0.5 && /rotate/.test(frame.style.transform);
      }, CARDS, WAIT);
    }
    const booted = (page) => page.waitForSelector('[data-motion-toggle][data-state]', { state: 'attached', ...WAIT });

    for (const route of ['play/index.html', 'tools/index.html']) {
      it(`${route}: after Pause then Play, one update per card however often it is repeated`, async () => {
        await using(route, {}, async (page) => {
          await booted(page);
          assert.deepEqual(await updates(page), await each(page, 1), 'control: at start-up');
          await toggle(page);
          assert.deepEqual(await updates(page), await each(page, 0), 'while paused');
          await toggle(page);
          assert.deepEqual(await updates(page), await each(page, 1), 'after Play');
          await turns(page);
          await pauseThenPlay(page);
          await pauseThenPlay(page);
          assert.deepEqual(await updates(page), await each(page, 1), 'after three cycles');
          // The policy can report 'full' again with no change (another tab).
          await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'trp-motion' })));
          assert.deepEqual(await updates(page), await each(page, 1), "after a second 'full' in a row");
        });
      });

      it(`${route}: loaded paused, then Play`, async () => {
        await using(route, {}, async (page) => {
          await loadPaused(page);
          assert.deepEqual(await updates(page), await each(page, 0), 'while paused');
          await toggle(page);
          assert.deepEqual(await updates(page), await each(page, 1), 'after Play');
          await turns(page);
        });
      });
    }

    it('not under Reduce Motion, at load or turned on later', async () => {
      await using('play/index.html', { reducedMotion: 'reduce' }, async (page) => {
        await booted(page);
        assert.deepEqual(await updates(page), await each(page, 0), 'loaded under Reduce Motion');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.waitForFunction(() => document.documentElement.dataset.motion === 'full', null, WAIT);
        assert.deepEqual(await updates(page), await each(page, 1), 'Reduce Motion lifted');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced', null, WAIT);
        assert.deepEqual(await updates(page), await each(page, 0), 'turned on again');
      });
    });

    const without = {
      'a touch screen': { hasTouch: true, isMobile: true },
      'a window 800px wide': { viewport: { width: 800, height: 900 } },
    };
    for (const [name, options] of Object.entries(without)) {
      it(`not on ${name}, before or after Pause then Play`, async () => {
        await using('play/index.html', options, async (page) => {
          await booted(page);
          assert.deepEqual(await updates(page), await each(page, 0), 'at start-up');
          // The toggle may sit inside the closed menu at this width.
          await page.locator('[data-motion-toggle]').first().dispatchEvent('click');
          await page.locator('[data-motion-toggle]').first().dispatchEvent('click');
          assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'full');
          assert.deepEqual(await updates(page), await each(page, 0), 'after Pause then Play');
        });
      });
    }
  });
});
