'use strict';
/* w66.test.js — The Device's memory game ends in tonight's sample reading.

   A won game plays the app's reveal: every stone flares, all go quiet, five
   light on the way to the top, and the page's one reading for the day is
   dealt under them, "for entertainment only" beside it and the App Store
   button after it. It is the reading the pyramid at the top of the page
   gives. It can be won by ear and by keyboard, a restart leaves nothing of
   it behind, and pages that hold still show the finished reading at once.

   The clock is Playwright's own, paused after load, so nothing here waits
   for real time to pass. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');
const { start, stop } = require('./lib/server');
const { launch, newPage, injectAxe, runAxe, AXE_TAGS } = require('./lib/browser');

const STORE = 'https://apps.apple.com/us/app/the-device-cosmic-pyramid/id6759922897';
const FINE = 'For entertainment only — readings are not divination, advice, or predictions of real events.';
const IN_APP = 'In the app, the pyramid climbs to twenty — and the reading engine watches how you did.';
const ONE = 'One reading per visit. The app pours a fresh one every day.';
const READS = 'Round 3 clear. The Device reads your cosmic energy...';
const SPOKE = [0, 1, 3, 6, 10]; // the five stones up the left edge
const EVENING = new Date(2026, 11, 21, 20, 0, 0).getTime();
const ENGINES = [['Chromium', () => launch()], ['WebKit', () => webkit.launch()]];

for (const [engine, openBrowser] of ENGINES) {
  // Every test has its own page and its own clock, so three can run at a time.
  describe(`W66: the memory game deals the reading (${engine})`, { concurrency: 3 }, () => {
    let site;
    let browser;
    before(async () => { [site, browser] = await Promise.all([start(), openBrowser()]); });
    after(async () => { await browser.close(); await stop(site); });

    async function open(t, { query = '', viewport = { width: 1280, height: 900 }, at = EVENING, watch, ...options } = {}) {
      const { context, page, errors } = await newPage(browser, site.url, { viewport, ...options });
      t.after(() => context.close());
      watch?.(page);
      await page.clock.install({ time: at });
      await page.goto(`${site.url}/thedevice/index.html${query}`, { waitUntil: 'load' });
      await page.clock.pauseAt(at + 60000);
      await page.evaluate(() => {
        window.__said = [];
        const status = document.getElementById('challenge-status');
        new MutationObserver(() => {
          const text = status.textContent;
          if (text !== window.__said.at(-1)) window.__said.push(text);
        }).observe(status, { childList: true, subtree: true, characterData: true });
      });
      // WebKit refuses the page's prefetch over plain http, and says so in the console.
      return { page, faults: () => errors.filter((e) => !/Prefetch request denied/.test(e)) };
    }
    const tick = (page, ms) => page.clock.runFor(ms);
    const said = (page) => page.evaluate(() => window.__said);
    const until = async (page, text, what = text) => {
      for (let i = 0; i < 70; i += 1) {
        if ((await said(page)).at(-1)?.includes(text)) return;
        await tick(page, 300);
      }
      assert.fail(`never said "${what}"; last: ${(await said(page)).at(-1)}`);
    };
    /** The stones of this round, taken only from what a screen reader hears. */
    const heard = async (page) => {
      const last = (await said(page)).at(-1);
      const list = last.match(/stones\. (Stone .*)\.$/);
      assert.ok(list, `the turn does not name the stones: "${last}"`);
      return list[1].toLowerCase().split(', ').map((s) => Number(s.replace('stone ', '')) - 1);
    };
    const press = (page, i) => page.evaluate((n) => {
      const brick = document.querySelectorAll('#challenge-board .brick')[n];
      brick.focus();
      brick.click();
    }, i);
    /** deal.js and deal.css are in, and the reading is written into the panel. */
    const loaded = (page) => page.waitForFunction(
      () => document.querySelector('.deal-line').textContent && document.querySelector('link[href^="deal.css"]')?.sheet,
      null, { polling: 50 },
    );
    /** Play all three rounds by ear, up to the last stone. */
    const win = async (page) => {
      await page.evaluate(() => { window.__said = []; document.getElementById('challenge-start').click(); });
      await loaded(page);
      for (const [round, length] of [[1, 3], [2, 4], [3, 5]]) {
        await until(page, `Round ${round} — your turn`);
        const stones = await heard(page);
        assert.equal(stones.length, length, `round ${round}`);
        for (const stone of stones) await press(page, stone);
      }
    };
    /** Let CSS transitions, which keep real time, finish. */
    const settled = (page) => page.waitForFunction(
      () => document.getAnimations().every((a) => !a.effect.target.closest('#challenge-board') || a.playState !== 'running'),
      null, { polling: 50 },
    );
    const look = (page) => page.evaluate(() => {
      const deal = document.getElementById('deal');
      const shown = (el) => {
        if (!el.checkVisibility()) return false;
        for (let n = el; n; n = n.parentElement) if (Number(getComputedStyle(n).opacity) < 0.99) return false;
        return true;
      };
      const board = document.getElementById('challenge-board');
      return {
        hidden: !deal.checkVisibility(),
        done: deal.classList.contains('done'),
        chips: [...deal.querySelectorAll('.deal-chip')].filter(shown).map((c) => c.textContent),
        line: shown(deal.querySelector('.deal-line')) ? deal.querySelector('.deal-line').textContent.trim() : '',
        fine: shown(deal.querySelector('.deal-fine')) ? deal.querySelector('.deal-fine').textContent : '',
        note: deal.querySelector('.deal-note').textContent,
        store: [...deal.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.getAttribute('aria-label')]),
        spoke: [...board.querySelectorAll('.brick')].flatMap((b, i) => (b.classList.contains('spoke') ? [i] : [])),
        board: [...board.classList].filter((c) => ['flare', 'hush'].includes(c)),
        start: document.getElementById('challenge-start').textContent,
      };
    });
    /** What the panel shows once its fades are over: on a slow computer they
        outlast the page's clock, which these tests run ahead. */
    const panel = async (page) => { await settled(page); return look(page); };
    /** What the pyramid at the top of the page says, once it has finished. */
    const hero = async (page) => {
      await page.evaluate(() => document.getElementById('pyramid-btn').click());
      await tick(page, 6000);
      return page.evaluate(() => ({
        inputs: [...document.querySelectorAll('#reading-inputs span:not(.sep)')].map((s) => s.textContent),
        line: document.getElementById('oracle-line').textContent,
        spoken: document.getElementById('oracle-announce').textContent,
      }));
    };

    it('before the game: no reading on show, and the status line says one is coming', async (t) => {
      const { page, faults } = await open(t);
      const p = await panel(page);
      assert.equal(p.hidden, true);
      assert.equal(await page.locator('#challenge-status').textContent(), 'Three rounds, then your reading. The pyramid goes first.');
      assert.deepEqual(faults(), []);
    });

    it('a won game: flare, hush, then the reading, the same one the pyramid gives', async (t) => {
      const { page, faults } = await open(t);
      const top = await hero(page);
      await win(page);
      assert.equal((await said(page)).at(-1), READS);
      await tick(page, 700);
      assert.deepEqual((await panel(page)).board, ['flare'], 'the stones did not flare');
      await tick(page, 1200);
      const mid = await panel(page);
      assert.deepEqual(mid.board, ['hush'], 'the stones did not go quiet');
      assert.ok(!mid.done);
      await until(page, 'For entertainment only');
      await settled(page);
      const p = await panel(page);
      assert.deepEqual(p.chips, top.inputs);
      assert.equal(p.line, top.line);
      assert.equal(p.fine, FINE);
      assert.equal(p.note, IN_APP);
      assert.deepEqual(p.store, [[STORE, 'Download The Device on the App Store']]);
      assert.deepEqual(p.spoke, SPOKE);
      assert.equal(p.start, 'Play again');
      // Spoken once, whole, after the "reads" line, and nothing after it.
      const after = (await said(page)).slice((await said(page)).indexOf(READS) + 1);
      assert.deepEqual(after, [`Round 3 clear. ${top.spoken} For entertainment only.`]);
      await tick(page, 5000);
      assert.deepEqual(await panel(page), p, 'it changed after it had settled');
      assert.deepEqual(faults(), []);
    });

    it('the longest line is dealt in under seven seconds', async (t) => {
      const { page } = await open(t, { at: EVENING + 6 * 86400000 });
      await win(page);
      await tick(page, 7000);
      const p = await panel(page);
      assert.equal(p.done, true, 'still dealing');
      assert.match(p.line, /^A message you were composing/);
    });

    it('every one of the twelve lines is dealt whole', async (t) => {
      const lines = new Set();
      await Promise.all([0, 1, 2, 3].map(async (lane) => {
        for (let day = lane; day < 12; day += 4) {
          const { page } = await open(t, { query: '?static=1', at: new Date(2027, 0, 1 + day, 20).getTime() });
          await win(page);
          const { line } = await panel(page);
          assert.ok(line.length > 20 && !line.includes('%'), `day ${day}: "${line}"`);
          lines.add(line);
          await page.context().close();
        }
      }));
      assert.equal(lines.size, 12);
    });

    for (const [way, options] of [['?static=1', { query: '?static=1' }], ['Reduce Motion', { reducedMotion: 'reduce' }]]) {
      it(`${way}: the finished reading at once, with nothing moving`, async (t) => {
        const { page, faults } = await open(t, options);
        await win(page);
        const p = await panel(page);
        assert.equal(p.done, true);
        assert.equal(p.chips.length, 4);
        assert.ok(p.line && p.fine === FINE);
        assert.ok(!(await said(page)).includes(READS), 'it announced a reveal that never played');
        assert.equal(await page.evaluate(() => document.getAnimations()
          .filter((a) => a.playState === 'running' && a.effect.target.closest('#deal') && a.effect.getComputedTiming().duration > 1).length), 0);
        assert.deepEqual(faults(), []);
      });
    }

    it('Pause pressed during the reveal shows the finished reading straight away', async (t) => {
      const { page } = await open(t);
      await win(page);
      await tick(page, 1500);
      assert.equal((await panel(page)).done, false);
      await page.evaluate(() => [...document.querySelectorAll('[data-motion-toggle]')].at(0).click());
      await tick(page, 100);
      await settled(page);
      const p = await panel(page);
      assert.equal(p.done, true);
      assert.equal(p.chips.length, 4);
      assert.ok(p.line);
    });

    it('Restart at any point of the reveal, or after it, leaves nothing behind', async (t) => {
      const { page, faults } = await open(t);
      for (const ms of engine === 'Chromium' ? [100, 700, 2600, 4200, 9000] : [700, 4200]) {
        await win(page);
        await tick(page, ms);
        await page.evaluate(() => { window.__said = []; document.getElementById('challenge-start').click(); });
        const clean = { hidden: true, done: false, chips: [], line: '', fine: '', spoke: [], board: [] };
        const only = ({ hidden, done, chips, line, fine, spoke, board }) => ({ hidden, done, chips, line, fine, spoke, board });
        assert.deepEqual(only(await panel(page)), clean, `restart after ${ms} ms`);
        await until(page, 'Round 1 — your turn');
        await tick(page, 9000);
        assert.deepEqual(only(await panel(page)), clean, `${ms} ms: the old reveal carried on`);
        assert.equal((await said(page)).filter((s) => /your turn/.test(s)).length, 1, `${ms} ms: two games at once`);
      }
      assert.deepEqual(faults(), []);
    });

    it('a second win gives the same reading and says there is one per visit', async (t) => {
      const { page } = await open(t, { query: '?static=1' });
      await win(page);
      const first = await panel(page);
      await win(page);
      const second = await panel(page);
      assert.deepEqual([second.chips, second.line], [first.chips, first.line]);
      assert.deepEqual([first.note, second.note], [IN_APP, ONE]);
    });

    it('the reveal is downloaded by the first Begin, once, and not before', async (t) => {
      const asked = [];
      const { page } = await open(t, { query: '?static=1', watch: (p) => p.on('request', (r) => { if (/\/deal\./.test(r.url())) asked.push(r.url().split('/').at(-1)); }) });
      await hero(page);
      assert.deepEqual(asked, []);
      await win(page);
      await win(page);
      assert.deepEqual(asked.sort(), ['deal.css', 'deal.js']);
    });

    it('if the reveal cannot be downloaded the game still ends, and the next Begin tries again', async (t) => {
      const { page } = await open(t, { query: '?static=1' });
      await page.context().route('**/deal.js', (route) => route.abort());
      await page.evaluate(() => {
        window.__warned = 0;
        console.warn = () => { window.__warned += 1; };
        document.getElementById('challenge-start').click();
      });
      await page.waitForFunction(() => window.__warned === 1, null, { polling: 50 });
      for (const round of [1, 2, 3]) {
        await until(page, `Round ${round} — your turn`);
        for (const stone of await heard(page)) await press(page, stone);
      }
      await until(page, 'Round 3 clear');
      assert.equal((await said(page)).at(-1), `Round 3 clear. ${IN_APP}`);
      assert.equal((await panel(page)).hidden, true);
      await win(page);
      assert.equal((await panel(page)).done, true, 'the second try did not work');
    });

    it('each status line reaches the page in one change, with what is only heard already in it', async (t) => {
      const { page } = await open(t);
      await page.evaluate(() => {
        window.__changes = [];
        new MutationObserver((records) => records.forEach((r) => window.__changes.push([...r.addedNodes].map((n) => n.textContent).join('')))).observe(
          document.getElementById('challenge-status'), { childList: true, subtree: true, characterData: true },
        );
      });
      await win(page);
      await until(page, 'For entertainment only');
      const changes = await page.evaluate(() => window.__changes);
      assert.deepEqual(changes, await said(page), 'a line was written in more than one step');
      assert.equal(changes.filter((c) => /your turn/.test(c)).every((c) => /Stone \d+/.test(c)), true);
    });

    it('a wrong stone names the stones again when the round replays', async (t) => {
      const { page } = await open(t, { query: '?static=1' });
      await page.evaluate(() => document.getElementById('challenge-start').click());
      await until(page, 'Round 1 — your turn');
      const stones = await heard(page);
      await press(page, (stones[0] + 1) % 15);
      await page.evaluate(() => { window.__said = []; });
      await until(page, 'Round 1 — your turn');
      assert.deepEqual(await heard(page), stones);
    });

    it('focus stays on the last stone when the reading arrives', async (t) => {
      const { page } = await open(t);
      await win(page);
      const at = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'));
      const stone = await at();
      assert.match(stone, /^Stone \d+$/);
      await until(page, 'For entertainment only');
      assert.equal(await at(), stone);
    });

    for (const [width, height] of [[320, 568], [375, 812]]) {
      it(`${width}x${height}: the reading and its "for entertainment only" scroll into view together`, async (t) => {
        const { page } = await open(t, { viewport: { width, height }, reducedMotion: 'reduce' });
        await win(page);
        const r = await page.evaluate(() => {
          document.documentElement.style.scrollBehavior = 'auto';
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          return { line: box('.deal-line'), fine: box('.deal-fine'), h: window.innerHeight, bar: document.querySelector('header').getBoundingClientRect().bottom };
        });
        assert.ok(r.fine.bottom <= r.h + 1, `the small print ends at ${r.fine.bottom} of ${r.h}`);
        assert.ok(r.line.top >= Math.max(0, r.bar) - 1, `the line starts at ${r.line.top}, under the bar at ${r.bar}`);
      });
    }

    it('no sideways scroll and nothing cut off, 320 to 1280, up to 200% text', async (t) => {
      const bad = [];
      for (const [width, percent] of [[320, 100], [320, 200], [375, 200], [768, 100], [1280, 200]]) {
        const { page } = await open(t, { query: '?static=1', viewport: { width, height: 900 } });
        await page.addStyleTag({ content: `html { font-size: ${percent}% !important; }` });
        await win(page);
        bad.push(...await page.evaluate((label) => {
          const out = [];
          if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`${label}: sideways scroll`);
          const board = document.getElementById('challenge-board').getBoundingClientRect();
          document.querySelectorAll('#deal :is(h3, .deal-chip, .deal-stone, .deal-line, .deal-fine, .deal-note, .store-badge)').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.left < board.left || r.right > board.right || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') out.push(`${label}: ${el.className || el.tagName}`);
          });
          return out;
        }, `${width}px at ${percent}%`));
        await page.context().close();
      }
      assert.deepEqual(bad, []);
    });

    it('axe finds nothing on the finished reading', async (t) => {
      const { page } = await open(t, { query: '?static=1' });
      await win(page);
      await page.clock.resume(); // axe waits on timers
      await injectAxe(page);
      const { violations } = await runAxe(page, AXE_TAGS);
      assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), []);
    });
  });
}
