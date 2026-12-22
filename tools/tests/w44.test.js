'use strict';
/* w44.test.js — The Device, Hush Hush Snap Snap and Ant Garden: Pause,
   keyboard focus, labels, first paint (review findings IMP-04, IMP-10,
   IMP-26, IMP-27).

   A control the visitor is using is marked aria-disabled, never disabled:
   disabled drops keyboard focus. The browser then still sends it clicks, so
   the handlers have to ignore them. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { webkit, firefox } = require('playwright');
const { start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser');

const WIDE = { width: 1280, height: 900 };
const ENGINES = [
  ['Chromium', () => launch(), null],
  ['WebKit', () => webkit.launch(), null],
  ['Firefox', () => firefox.launch(),
    fs.existsSync(firefox.executablePath()) ? null : 'COULD NOT RUN: the Firefox engine is not installed'],
];
// Longest wait for something the page does by itself.
const PATIENCE = 20000;

// Computed styles of the unavailable controls, recorded in each engine while
// they still used the disabled attribute (fc454e3). The stones have no text
// and no border, so their computed `color` paints nothing: it was each
// engine's own disabled ink and is not held here.
const stone = (opacity, filter = 'none', background = 'rgb(255, 181, 194)') =>
  ({ opacity, cursor: 'default', 'background-color': background, filter, transform: 'none' });
const button = (color, filter = 'none', background = 'rgb(232, 167, 181)', edge = color) =>
  ({ color, opacity: '0.6', cursor: 'default', 'background-color': background, filter, transform: 'none', 'border-top-color': edge });
const states = (rest, hover, press) => ({ rest, hover, press });
const PRESS = 'brightness(0.92)';
const UNFORCED = {
  stone: states(stone('0.42'), stone('0.65'), stone('0.65', PRESS)),
  button: states(button('rgb(0, 0, 0)'), button('rgb(0, 0, 0)'), button('rgb(0, 0, 0)', PRESS)),
};
// Forced colors: the browser's grey text, the page's ButtonText border.
const forced = (filter) => button('rgb(96, 0, 0)', filter, 'rgb(255, 255, 255)', 'rgb(0, 0, 0)');
const FORCED = {
  stone: states(stone('0.42', 'none', 'rgb(255, 255, 255)'), stone('0.65', 'none', 'rgb(255, 255, 255)'),
    stone('0.65', PRESS, 'rgb(255, 255, 255)')),
  button: states(forced(), forced(), forced(PRESS)),
};
const LOOKS = [
  ['Chromium', () => launch(), {}, UNFORCED],
  ['WebKit', () => webkit.launch(), {}, UNFORCED],
  ['Chromium, forced colors', () => launch(), { forcedColors: 'active' }, FORCED],
];

/** Two painted frames: long enough for the browser to move focus off an
    element that can no longer hold it. */
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const focused = (page) => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.id || document.activeElement.tagName);

describe('W44: Pause, keyboard focus, labels, first paint', () => {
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

  async function open(route, { from = browser, ready, ...options } = {}) {
    const made = await newPage(from, site.url, { viewport: WIDE, ...options });
    if (ready) await made.page.addInitScript(ready);
    await made.page.goto(`${site.url}/${route}`, { waitUntil: 'load' });
    return made;
  }

  // WebKit reports the site's speculation rules as refused over plain http.
  const EXPECTED = /^Prefetch request denied: URL must be secure/;
  const done = async (made) => {
    try {
      const errors = made.errors.filter((e) => !EXPECTED.test(e));
      assert.deepEqual(errors, [], `page/console errors:\n  ${errors.join('\n  ')}`);
    } finally {
      await made.context.close();
    }
  };

  describe('IMP-04: the star layers follow the mouse only while motion is on', () => {
    const transforms = (page) => page.evaluate(() => [...document.querySelectorAll('.starlayer')].map((l) => l.style.transform));
    const toggle = (page) => page.locator('[data-motion-toggle]');
    const still = async (page, label) => {
      await page.mouse.move(100, 500);
      await page.mouse.move(900, 300, { steps: 4 });
      await frames(page);
      assert.deepEqual(await transforms(page), ['', '', ''], label);
    };
    const moves = async (page, label) => {
      await page.mouse.move(200, 600);
      await page.mouse.move(1100, 200, { steps: 4 });
      await page.waitForFunction(
        () => [...document.querySelectorAll('.starlayer')].every((l) => l.style.transform !== ''),
        null,
        { timeout: 5000 },
      ).catch(() => assert.fail(`${label}: the star layers did not move`));
    };

    it('Pause stills them and clears the transforms; Play moves them again', async () => {
      const made = await open('thedevice/index.html');
      const { page } = made;
      await moves(page, 'control: full motion');
      await toggle(page).click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'paused');
      await frames(page);
      assert.deepEqual(await transforms(page), ['', '', ''], 'Pause left a transform behind');
      await still(page, 'the stars moved with the mouse after Pause');
      await toggle(page).click();
      await moves(page, 'after Play');
      await done(made);
    });

    it('a page loaded while paused moves them after Play', async () => {
      const made = await open('thedevice/index.html', { ready: () => window.localStorage.setItem('trp-motion', 'paused') });
      const { page } = made;
      await still(page, 'the stars moved on a page loaded paused');
      await toggle(page).click();
      await moves(page, 'after Play on a page loaded paused');
      await done(made);
    });

    it('Reduce Motion turned on during the visit stills them', async () => {
      const made = await open('thedevice/index.html');
      const { page } = made;
      await moves(page, 'control: full motion');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced');
      await frames(page);
      assert.deepEqual(await transforms(page), ['', '', ''], 'Reduce Motion left a transform behind');
      await still(page, 'the stars moved with the mouse under Reduce Motion');
      await done(made);
    });
  });

  describe('IMP-10: keyboard focus stays on the control being used', () => {
    for (const [engine, launcher, missing] of ENGINES) {
      describe(engine, () => {
        let own;
        before(async () => { if (!missing) own = await launcher(); });
        after(async () => { if (own) await own.close(); });
        const test = (name, fn) => it(name, async (t) => { if (missing) t.skip(missing); else await fn(); });

        /** The Device, with every stone the pyramid lights written down. */
        async function game() {
          const made = await open('thedevice/index.html?static=1', { from: own });
          await made.page.evaluate(() => {
            window.__lit = [];
            const bricks = [...document.querySelectorAll('#challenge-board .brick')];
            new MutationObserver((records) => records.forEach((r) => {
              const now = r.target.classList.contains('lit');
              if (now && !/\blit\b/.test(r.oldValue)) window.__lit.push(bricks.indexOf(r.target));
            })).observe(document.getElementById('challenge-board'), { subtree: true, attributeFilter: ['class'], attributeOldValue: true });
          });
          return made;
        }
        const bricks = (page) => page.locator('#challenge-board .brick');
        const status = (page) => page.locator('#challenge-status').textContent();
        const says = (page, text) => page.waitForFunction(
          (t) => document.getElementById('challenge-status').textContent.includes(t), text, { timeout: PATIENCE },
        );
        const press = async (page, index, key) => {
          await bricks(page).nth(index).focus();
          await page.keyboard.press(key);
          await frames(page);
        };
        const unavailable = (page, n) => page.getByRole('button', { name: `Stone ${n}`, exact: true, disabled: true }).count();
        /** Start by keyboard and return the stones of round 1. */
        async function begin(page) {
          await page.locator('#challenge-start').focus();
          await page.keyboard.press('Enter');
          await says(page, 'Round 1 — your turn');
          return page.evaluate(() => window.__lit.slice(-3));
        }

        test('a game won by keyboard: focus stays on each stone just pressed', async () => {
          const made = await game();
          const { page } = made;
          assert.equal(await unavailable(page, 1), 1, 'before the game, Stone 1 is not announced as unavailable');

          await page.locator('#challenge-start').focus();
          await page.keyboard.press('Enter');
          await says(page, 'Round 1 — watch');
          await press(page, 0, 'Space'); // unavailable while the pyramid plays
          assert.equal(await focused(page), 'Stone 1', 'an unavailable stone cannot be reached by keyboard during playback');

          let last;
          for (const [round, length] of [[1, 3], [2, 4], [3, 5]]) {
            await says(page, `Round ${round} — your turn`);
            if (last !== undefined) assert.equal(await focused(page), `Stone ${last + 1}`, `round ${round}: focus moved during playback`);
            const sequence = await page.evaluate((n) => window.__lit.slice(-n), length);
            for (const [i, index] of sequence.entries()) {
              await press(page, index, i % 2 ? 'Space' : 'Enter');
              assert.equal(await focused(page), `Stone ${index + 1}`, `round ${round}, press ${i + 1}: focus was dropped`);
              last = index;
            }
          }
          await says(page, 'Round 3 clear');
          await frames(page);
          assert.equal(await focused(page), `Stone ${last + 1}`, 'focus was dropped when the game ended');

          assert.equal(await unavailable(page, last + 1), 1, 'the stone is not announced as unavailable after the game');
          assert.equal(await bricks(page).nth(last).getAttribute('aria-disabled'), 'true');
          const before = { status: await status(page), lit: await page.evaluate(() => window.__lit.length) };
          await page.keyboard.press('Enter');
          await page.keyboard.press('Space');
          await bricks(page).nth(last).click({ force: true });
          await frames(page);
          assert.deepEqual(
            { status: await status(page), lit: await page.evaluate(() => window.__lit.length) },
            before,
            'pressing an unavailable stone did something',
          );
          await done(made);
        });

        test('a wrong answer by keyboard: focus stays on the stone just pressed', async () => {
          const made = await game();
          const { page } = made;
          const sequence = await begin(page);
          const wrong = (sequence[0] + 1) % 15;
          await press(page, wrong, 'Enter');
          assert.match(await status(page), /forgives|watch|your turn/);
          assert.equal(await focused(page), `Stone ${wrong + 1}`, 'focus was dropped on a wrong answer');
          await says(page, 'Round 1 — your turn');
          assert.equal(await focused(page), `Stone ${wrong + 1}`, 'focus moved while the round replayed');
          await done(made);
        });

        test('the camera demo button keeps focus, and a second press does nothing', async () => {
          const made = await open('hush-hush-snap-snap/index.html', { from: own });
          const { page } = made;
          const start = page.locator('#demo-start');
          await page.evaluate(() => {
            window.__presses = [];
            document.getElementById('demo-start').addEventListener('click', (e) => {
              window.__presses.push(e.currentTarget.getAttribute('aria-disabled'));
            }, { capture: true });
          });
          await start.focus();
          await page.keyboard.press('Enter');
          await frames(page);
          assert.equal(await focused(page), 'demo-start', 'focus was dropped when the run started');
          assert.equal(
            await page.getByRole('button', { name: 'Run the timer', exact: true, disabled: true }).count(), 1,
            'the button is not announced as unavailable during the run',
          );
          await page.keyboard.press('Enter');
          assert.deepEqual(await page.evaluate(() => window.__presses), [null, 'true'], 'the second press did not arrive during the run');
          await page.waitForFunction(() => /Captured/.test(document.getElementById('demo-status').textContent), null, { timeout: PATIENCE });
          await frames(page);
          assert.equal(await focused(page), 'demo-start', 'focus was lost by the end of the run');
          assert.equal(await page.locator('#caught .shot').count(), 1, 'the second press took a second photo');
          assert.equal(await start.getAttribute('aria-disabled'), null, 'the button stayed unavailable after the run');
          await done(made);
        });
      });
    }
  });

  describe('IMP-10: an unavailable control looks as it did', () => {
    for (const [name, launcher, options, expected] of LOOKS) {
      it(name, async () => {
        const own = await launcher();
        try {
          // Read once the pointer is noticed, no fade is running, and two looks in a row agree.
          // A slow computer may notice the pointer late and only then start the fade, and WebKit
          // may call a fade over just before it shows the last of it.
          const read = async (page, selector, over, down) => {
            const settled = await page.waitForFunction(([s, keys, hover, active]) => {
              const control = document.querySelector(s);
              const ready = control.matches(':hover') === hover && control.matches(':active') === active
                && control.getAnimations().every((a) => a.playState !== 'running');
              const computed = getComputedStyle(control);
              const now = ready ? Object.fromEntries(keys.map((k) => [k, computed.getPropertyValue(k)])) : null;
              const agree = now && JSON.stringify(now) === window.__look;
              window.__look = agree ? null : now && JSON.stringify(now);
              return agree ? now : null;
            }, [selector, Object.keys(selector === '#demo-start' ? expected.button.rest : expected.stone.rest), over, down],
            { polling: 100, timeout: PATIENCE });
            return settled.jsonValue();
          };
          const look = async (page, selector) => {
            await page.locator(selector).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
            await page.mouse.move(0, 0);
            const rest = await read(page, selector, false, false);
            const box = await page.locator(selector).boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            const hover = await read(page, selector, true, false);
            await page.mouse.down();
            const press = await read(page, selector, true, true);
            await page.mouse.up();
            return { rest, hover, press };
          };
          // Dropping the demos' long timers holds each one in its unavailable
          // state; the short ones are left for the test's own polling.
          const freeze = (page, id) => page.evaluate((button) => {
            const timeout = window.setTimeout.bind(window);
            window.setTimeout = (fn, ms) => (ms >= 300 ? 0 : timeout(fn, ms));
            const raf = window.requestAnimationFrame.bind(window);
            window.requestAnimationFrame = (fn) => (String(fn).includes('progressEl') ? 0 : raf(fn));
            document.getElementById(button).click();
          }, id);

          const device = await open('thedevice/index.html', { from: own, ...options });
          await freeze(device.page, 'challenge-start');
          assert.deepEqual(await look(device.page, '[aria-label="Stone 1"]'), expected.stone, 'stone');
          await done(device);

          const camera = await open('hush-hush-snap-snap/index.html', { from: own, ...options });
          await freeze(camera.page, 'demo-start');
          assert.deepEqual(await look(camera.page, '#demo-start'), expected.button, 'camera button');
          await done(camera);
        } finally {
          await own.close();
        }
      });
    }
  });

  it('IMP-26: the trophy shelf is a group that carries its label', async () => {
    const made = await open('thedevice/index.html?static=1');
    assert.equal(await made.page.getByRole('group', { name: 'Trophy materials', exact: true }).count(), 1);
    await done(made);
  });

  it('IMP-27: Ant Garden never hides what it has already painted (1280 x 1600)', async () => {
    const made = await newPage(browser, site.url, { viewport: { width: 1280, height: 1600 } });
    const { page } = made;
    await page.addInitScript(() => {
      window.__frames = 0;
      window.__shown = new Set();
      window.__hidden = new Set();
      const tick = () => {
        window.__frames += 1;
        document.querySelectorAll('.rise').forEach((el, i) => {
          const box = el.getBoundingClientRect();
          const opacity = Number(getComputedStyle(el).opacity);
          if (opacity === 1) {
            if (box.top < window.innerHeight && box.bottom > 0) window.__shown.add(i);
          } else if (window.__shown.has(i)) window.__hidden.add(i);
        });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // Hold the page's script until the page has been painted, as a slow network would.
    await page.route('**/ant-garden/ant-garden.js', async (route) => {
      await page.waitForFunction(() => window.__shown.size > 0 && window.__frames > 5, null, { timeout: PATIENCE });
      await route.fallback();
    });
    await page.goto(`${site.url}/ant-garden/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.classList.contains('ag-reveal'), null, { timeout: PATIENCE });
    // Let every fade that arming started run to its end before counting.
    await page.waitForFunction(
      () => [...document.querySelectorAll('.rise')].every((el) => el.getAnimations().every((a) => a.playState !== 'running')),
      null,
      { timeout: PATIENCE, polling: 100 },
    );
    await frames(page);
    const seen = await page.evaluate(() => ({
      shown: window.__shown.size,
      hidden: [...window.__hidden],
      waiting: [...document.querySelectorAll('.rise')]
        .filter((el) => el.getBoundingClientRect().top > window.innerHeight && getComputedStyle(el).opacity === '0').length,
    }));
    assert.ok(seen.shown > 0, 'nothing that reveals was in view, so the test proves nothing');
    assert.deepEqual(seen.hidden, [], `of ${seen.shown} elements painted in view, these .rise items were then hidden`);
    assert.ok(seen.waiting > 0, 'the reveal is no longer armed for what is below the fold');
    await done(made);
  });
});
