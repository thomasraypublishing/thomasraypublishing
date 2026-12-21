'use strict';
/* game.test.js — W09: restarting The Device's memory challenge always
   yields exactly one active sequence, never two racing ones. Ported from
   Research/reviews/2026-09-05/scripts/game-race.cjs. Runs in both
   ?static=1 (deterministic timings) and normal mode.

   Every test gets its own page and waits for what the page says ("your
   turn") instead of sleeping for the length of a round: a fixed sleep left
   under 800 ms to spare and failed on slow CI runners (W37). */

const { describe, it, before, beforeEach, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser');

const MODES = ['?static=1', ''];
// Longest wait for a round to hand over. A round takes about 2.5 s.
const TURN_TIMEOUT = 15000;
// After the hand-over, how long to keep watching for a second, racing round.
// The latest one an old session could start is 900 ms after its last stone.
const QUIET_MS = 1500;

describe('game.test.js — The Device restart race (Playwright)', () => {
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

  for (const mode of MODES) {
    describe(`mode: ${mode || 'normal'}`, () => {
      let context;
      let page;
      let errors;

      beforeEach(async () => {
        ({ context, page, errors } = await newPage(browser, site.url, { viewport: { width: 1280, height: 900 } }));
        await page.goto(`${site.url}/thedevice/index.html${mode}`, { waitUntil: 'networkidle' });
        await page.evaluate(() => {
          window.__probe = { lit: [], status: [] };
          const bricks = [...document.querySelectorAll('#challenge-board .brick')];
          new MutationObserver((ms) =>
            ms.forEach((m) => {
              if (m.attributeName === 'class' && m.target.classList.contains('lit')) {
                window.__probe.lit.push(bricks.indexOf(m.target));
              }
            }),
          ).observe(document.getElementById('challenge-board'), { attributes: true, subtree: true, attributeFilter: ['class'] });
          new MutationObserver(() => window.__probe.status.push(document.getElementById('challenge-status').textContent)).observe(
            document.getElementById('challenge-status'),
            { childList: true, characterData: true, subtree: true },
          );
        });
        await page.evaluate(() => document.getElementById('challenge-start').scrollIntoView({ block: 'center' }));
        // The board arrives with a scroll reveal: press only once it is still.
        await page.waitForFunction(() => {
          const y = document.getElementById('challenge-start').getBoundingClientRect().top;
          const still = window.__lastY === y;
          window.__lastY = y;
          return still;
        }, null, { polling: 150 });
      });

      afterEach(async () => {
        try {
          assert.deepEqual(errors, [], `page/console error(s) in mode ${mode || 'normal'}:\n  ${errors.join('\n  ')}`);
        } finally {
          await context.close();
        }
      });

      // Reset the counters and press Restart in ONE evaluate: as two round
      // trips, the round still running could light a stone in the gap on a
      // slow runner and be counted against the new session (CI flake).
      const restart = () => page.evaluate(() => {
        window.__probe.lit = []; window.__probe.status = [];
        document.getElementById('challenge-start').click();
      });
      const read = () =>
        page.evaluate(() => ({
          lit: window.__probe.lit,
          watch: window.__probe.status.filter((s) => /watch/.test(s)).length,
          turn: window.__probe.status.filter((s) => /your turn/.test(s)).length,
          litStuck: [...document.querySelectorAll('#challenge-board .brick.lit')].length,
          enabled: [...document.querySelectorAll('#challenge-board .brick')].filter((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true').length,
          total: document.querySelectorAll('#challenge-board .brick').length,
        }));
      const sawTurn = () => page.waitForFunction(
        () => window.__probe.status.some((s) => /your turn/.test(s)),
        null,
        { timeout: TURN_TIMEOUT, polling: 50 },
      );
      /** Wait for the round to hand over, then long enough for any second
          round still racing it to show itself. */
      const settle = async () => {
        await sawTurn();
        await page.waitForTimeout(QUIET_MS);
      };
      /** Start, watch round 1 through, and return the stones it lit. */
      const watchRoundOne = async () => {
        await page.click('#challenge-start');
        await sawTurn();
        const lit = await page.evaluate(() => window.__probe.lit.slice());
        assert.equal(lit.length, 3, `round 1 should light 3 stones, got ${lit.length}`);
        return lit;
      };

      function assertClean(label, r, expectLit) {
        assert.equal(r.watch, 1, `${label}: expected exactly 1 "watch" announcement, got ${r.watch}`);
        assert.equal(r.turn, 1, `${label}: expected exactly 1 "your turn" announcement, got ${r.turn}`);
        assert.equal(r.lit.length, expectLit, `${label}: expected ${expectLit} lit stone(s), got ${r.lit.length}`);
        assert.equal(r.litStuck, 0, `${label}: ${r.litStuck} stone(s) stuck lit after the round settled`);
        assert.equal(r.enabled, r.total, `${label}: only ${r.enabled}/${r.total} stones are enabled after the round settled`);
      }

      it('restart mid-playback (after the first stone lights)', async () => {
        await page.click('#challenge-start');
        await page.waitForFunction(() => window.__probe.lit.length > 0, null, { timeout: TURN_TIMEOUT, polling: 20 });
        await restart();
        await settle();
        assertClean('restart mid-playback', await read(), 3);
      });

      it('solve round 1, restart inside the 900ms success delay', async () => {
        const seq = await watchRoundOne();
        for (const i of seq) {
          await page.locator('#challenge-board .brick').nth(i).click();
          await page.waitForTimeout(40);
        }
        await restart();
        await settle();
        assertClean('restart in success delay', await read(), 3);
      });

      it('wrong answer, restart inside the 1000ms retry delay', async () => {
        const seq = await watchRoundOne();
        const wrong = [...Array(20).keys()].find((i) => i !== seq[0]);
        await page.locator('#challenge-board .brick').nth(wrong).click();
        await page.waitForTimeout(300);
        await restart();
        await settle();
        assertClean('restart in retry delay', await read(), 3);
      });

      it('five rapid restarts collapse to exactly one active session', async () => {
        // Four plain presses, then the fifth resets the counters as it presses:
        // only the LAST restart's round is measured. On a loaded runner the
        // gap between presses can exceed the round's 700 ms lead-in, so an
        // earlier session may legitimately light a stone before the next
        // restart; counting from the first press would call that a defect.
        for (let i = 0; i < 4; i++) {
          await page.click('#challenge-start');
          await page.waitForTimeout(60);
        }
        await restart();
        await settle();
        const r = await read();
        assert.equal(r.watch, 1, `expected exactly 1 "watch" announcement after the last restart, got ${r.watch}`);
        assert.equal(r.turn, 1, `expected exactly 1 "your turn" announcement, got ${r.turn}`);
        assert.equal(r.lit.length, 3, `expected 3 lit stone(s), got ${r.lit.length}`);
        assert.equal(r.litStuck, 0, `${r.litStuck} stone(s) stuck lit after five rapid restarts`);
        assert.equal(r.enabled, r.total, `only ${r.enabled}/${r.total} stones enabled after five rapid restarts`);
      });
    });
  }
});
