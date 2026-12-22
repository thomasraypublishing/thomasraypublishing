'use strict';
/* w65.test.js: Hide & Seek on the Pomagotchi page. The numbers in the test
   names are the ticket's acceptance items.

   logic.js is pure, so it is tested without a browser. The page tests drive
   Playwright's clock: it is paused after load, so a round only moves when a
   test calls runFor, and nothing here waits for real time to pass. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { start, stop } = require('./lib/server');
const { launch, newPage, injectAxe, runAxe, AXE_TAGS } = require('./lib/browser');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'pomagotchi', 'hide-seek');
const moduleFrom = (file) =>
  import(`data:text/javascript;charset=utf-8,${encodeURIComponent(fs.readFileSync(path.join(DIR, file), 'utf8'))}`);

const IDS = ['bookshelf', 'curtain', 'couch', 'table', 'plant'];
const NAMES = ['Bookshelf', 'Curtain', 'Couch', 'Table', 'Plant'];
const ROUND = (n) => `Round ${n}. She is hiding. Watch for clues.`;
const TAIL = 'A tail is peeking out somewhere.';
const FOUND = (spot) => `Found! Your pom was hiding behind the ${spot}.`;
const UP = (spot) => `Time's up. Your pom was hiding behind the ${spot}.`;
const NOT = (spot) => `Not behind the ${spot}.`;
const LOST = ' 3 seconds lost.';
const FAILED = 'The game did not load. Please try again.';
const LOADING = 'The game is loading.';
const STORE = 'https://apps.apple.com/us/app/pomagotchi/id6759592794';

/* ---------- logic ---------- */

/** Tick in frames of `step` seconds for `seconds` of game time. */
function run(game, seconds, step = 0.01) {
  const events = [];
  const frames = Math.round(seconds / step);
  for (let i = 0; i < frames; i += 1) events.push(...game.tick(step));
  return events;
}
const types = (events) => events.map((e) => (e.type === 'clue' ? `clue:${e.clue}` : e.type));
const snapshot = (game) => JSON.stringify(game.state);

function seeded(seed) {
  let x = seed;
  return () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
}

describe('W65 logic (no browser)', () => {
  let L;
  before(async () => {
    L = await moduleFrom('logic.js');
  });

  const started = (options = {}) => {
    const game = L.createGame({ random: () => 0, ...options });
    const events = game.start();
    return { game, events };
  };

  it('1: the spots are the scene\'s five, in the same order', async () => {
    const scene = await moduleFrom('scene.js');
    assert.deepEqual([...L.SPOT_IDS], IDS);
    assert.deepEqual(scene.SPOTS.map((s) => s.id), IDS);
    assert.deepEqual(scene.SPOTS.map((s) => s.name), NAMES);
  });

  it('1: she never hides in the same spot twice in one game', () => {
    const sources = [() => 0, () => 0.9999999, () => 0.5];
    for (let seed = 1; seed <= 400; seed += 1) sources.push(seeded(seed));
    for (const random of sources) {
      const game = L.createGame({ timed: false, random });
      game.start();
      const spots = [];
      for (let round = 1; round <= 3; round += 1) {
        assert.equal(game.state.round, round);
        assert.ok(IDS.includes(game.state.spot), `no spot: ${game.state.spot}`);
        spots.push(game.state.spot);
        game.guess(game.state.spot);
        game.next();
      }
      assert.equal(new Set(spots).size, 3, `repeated: ${spots}`);
      assert.equal(game.state.phase, 'over');
    }
  });

  it('1: clue times for every round length, and untimed', () => {
    assert.deepEqual([...L.ROUND_SECONDS], [12, 10, 8]);
    for (const seconds of [12, 10, 8]) {
      assert.deepEqual(L.clueTimes(seconds), {
        tail: Math.min(seconds * 0.25, 2),
        bark: Math.min(seconds * 0.5, 4),
        rustle: Math.min(seconds * 0.75, 6),
      });
    }
    assert.deepEqual(L.clueTimes(null), { tail: 2, bark: 4, rustle: 6 });
    // A round shorter than the cap takes the share of its length.
    assert.deepEqual(L.clueTimes(4), { tail: 1, bark: 2, rustle: 3 });
  });

  it('1: in every round the clues come on at their times and stay until it ends', () => {
    for (const timed of [true, false]) {
      const { game } = started({ timed });
      for (let round = 1; round <= 3; round += 1) {
        const at = L.clueTimes(timed ? L.ROUND_SECONDS[round - 1] : null);
        let time = game.state.elapsed;
        for (const clue of ['tail', 'bark', 'rustle']) {
          assert.deepEqual(types(run(game, at[clue] - time - 0.02)), [], `round ${round}: ${clue} came early`);
          assert.equal(game.state.clues[clue], false);
          assert.deepEqual(types(run(game, 0.03)), [`clue:${clue}`], `round ${round}: ${clue} missing`);
          time = game.state.elapsed;
          assert.equal(game.state.clues[clue], true);
        }
        assert.deepEqual(game.state.clues, { tail: true, bark: true, rustle: true });
        game.guess(game.state.spot);
        assert.deepEqual(game.state.clues, { tail: false, bark: false, rustle: false }, 'the round is over');
        if (timed) run(game, 2.81);
        else game.next();
      }
    }
  });

  it('1: a wrong guess spends the spot and takes 3 seconds, which moves the clues up', () => {
    const { game } = started();
    const events = game.guess('curtain');
    assert.deepEqual(types(events), ['wrong', 'clue:tail']);
    assert.equal(events[0].lost, 3);
    assert.equal(game.remaining(), 9);
    assert.deepEqual(game.state.wrong, ['curtain']);
    assert.equal(game.state.phase, 'playing');
  });

  it('1: the penalty can end the round', () => {
    const { game } = started();
    for (const id of ['curtain', 'couch', 'table']) game.guess(id);
    assert.equal(game.remaining(), 3);
    assert.deepEqual(types(game.guess('plant')), ['wrong', 'timeout']);
    assert.equal(game.remaining(), 0);
    assert.equal(game.state.found, false);
    assert.equal(game.state.phase, 'reveal');
    assert.equal(game.state.total, 0);
  });

  it('1: a second guess on a spent spot, or one out of turn, changes nothing', () => {
    const { game } = started();
    game.guess('curtain');
    let before = snapshot(game);
    assert.deepEqual(game.guess('curtain'), []);
    assert.deepEqual(game.guess('nowhere'), []);
    assert.deepEqual(game.next(), [], 'Continue is for the untimed game');
    assert.equal(snapshot(game), before);
    game.guess('bookshelf');
    before = snapshot(game);
    assert.deepEqual(game.guess('bookshelf'), [], 'the round is already over');
    assert.deepEqual(game.guess('couch'), []);
    assert.equal(snapshot(game), before);
  });

  it('1: the whole seconds left add to the total', () => {
    const { game, events } = started();
    assert.deepEqual(events, [{ type: 'round', round: 1 }]);
    run(game, 2.5);
    assert.equal(game.guess(game.state.spot)[0].seconds, 9); // 9.5 left
    assert.deepEqual(types(run(game, 2.81)), ['break', 'round']);
    assert.equal(game.guess(game.state.spot)[0].seconds, 9); // 9.99 left
    run(game, 2.81);
    run(game, 1.3);
    assert.equal(game.guess(game.state.spot)[0].seconds, 6); // 6.69 left
    assert.equal(game.state.foundCount, 3);
    assert.equal(game.state.total, 24);
    assert.deepEqual(types(run(game, 1.81)), ['over']);
    assert.equal(game.state.phase, 'over');
    assert.deepEqual(run(game, 5), []);
  });

  it('1: timed, the reveal holds 1.8 s and the next round starts 1.0 s later', () => {
    const { game } = started();
    game.guess(game.state.spot);
    assert.deepEqual(run(game, 1.78), []);
    assert.equal(game.state.phase, 'reveal');
    assert.deepEqual(types(run(game, 0.03)), ['break']);
    assert.equal(game.state.round, 2);
    assert.equal(game.state.spot, null);
    assert.deepEqual(game.guess('couch'), [], 'nothing to guess between rounds');
    assert.deepEqual(run(game, 0.97), []);
    assert.deepEqual(types(run(game, 0.04)), ['round']);
    assert.equal(game.state.phase, 'playing');
    assert.equal(game.remaining(), 10 - game.state.elapsed);
  });

  it('1: untimed never times out, never takes time, and nothing advances by itself', () => {
    const { game } = started({ timed: false });
    run(game, 600, 0.25);
    assert.equal(game.state.phase, 'playing');
    assert.equal(game.remaining(), null);
    assert.equal(game.guess('curtain')[0].lost, 0);
    game.guess(game.state.spot);
    assert.equal(game.state.phase, 'waiting');
    assert.deepEqual(run(game, 600, 0.25), []);
    assert.equal(game.state.round, 1);
    assert.deepEqual(types(game.next()), ['round']);
    assert.equal(game.state.round, 2);
    assert.equal(game.state.total, 0);
  });

  it('1: the worst case, three timed-out rounds, is under 60 s of game time', () => {
    const { game } = started();
    let time = 0;
    while (game.state.phase !== 'over' && time < 120) {
      game.tick(0.01);
      time += 0.01;
    }
    assert.ok(time < 60, `took ${time.toFixed(2)} s`);
    assert.equal(game.state.foundCount, 0);
  });

  it('1: a 10 s frame gap counts as 0.25 s', () => {
    const { game } = started();
    game.tick(10);
    assert.equal(game.remaining(), 11.75);
    game.tick(-5);
    game.tick(NaN);
    assert.equal(game.remaining(), 11.75);
  });

  it('each coat speaks in the app\'s personality for it', () => {
    const expected = {
      classicOrange: ['Cheerful', 'You found me! YAY!', 'Hehe, I\'m sneaky!', [0.95, 0.72, 0.35]],
      creamWhite: ['Sassy', 'Ugh, fine. You got me.', 'Ha! Better luck next time.', [0.96, 0.93, 0.85]],
      black: ['Mysterious', '...you have sharp eyes.', '...I am one with shadow.', [0.18, 0.18, 0.22]],
      chocolateBrown: ['Foodie', 'Found me! Treat time?', 'I was napping by food!', [0.45, 0.28, 0.16]],
      sable: ['Adventurous', 'Ha! Great tracking!', 'The quest continues!', [0.72, 0.52, 0.30]],
      redRust: ['Mischievous', 'Ack! How\'d you know?!', 'Mwahaha, can\'t find me!', [0.78, 0.32, 0.18]],
    };
    assert.deepEqual(Object.keys(L.COATS).sort(), Object.keys(expected).sort());
    for (const [coat, [personality, found, missed, fur]] of Object.entries(expected)) {
      assert.equal(L.COATS[coat].personality, personality);
      assert.deepEqual([...L.COATS[coat].fur], fur);
      assert.equal(L.LINES[personality].found.length, 4);
      assert.equal(L.LINES[personality].missed.length, 4);
      assert.equal(L.LINES[personality].found[0], found);
      assert.equal(L.LINES[personality].missed[0], missed);
      assert.equal(L.lineFor(coat, true, () => 0), found);
      assert.equal(L.lineFor(coat, false, () => 0), missed);
    }
    assert.equal(L.LINES.Foodie.found[2], 'Good nose\u2014 I mean eyes!');
  });
});

/* ---------- the page ---------- */

describe('W65 page (Playwright)', () => {
  let site;
  let browser;
  // Safari is what an iPhone visitor has, and it differs where it matters
  // here: it remembers a module that failed to load.
  let safari;

  before(async () => {
    site = await start();
    browser = await launch({ timeout: 120000 });
    safari = await webkit.launch({ headless: true, timeout: 120000 });
  });

  after(async () => {
    await Promise.allSettled([browser?.close(), safari?.close()]);
    await stop(site);
  });

  /** A Pomagotchi page whose clock only moves when told to. Math.random is
      0, so she hides in the bookshelf, then the curtain, then the couch. */
  async function open(t, { viewport = { width: 1280, height: 900 }, query = '', engine = browser, ...options } = {}) {
    const handle = await newPage(engine, site.url, { viewport, ...options });
    const { context, page } = handle;
    t.after(() => context.close());
    context.setDefaultTimeout(60000);
    const requests = [];
    page.on('request', (r) => requests.push(r.url()));
    await context.addInitScript(() => {
      Math.random = () => 0;
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await page.clock.install({ time: 1000 });
    await page.goto(`${site.url}/pomagotchi/index.html${query}`, { waitUntil: 'load' });
    await page.clock.pauseAt(600000);
    assert.equal(await page.locator('#hide-and-seek').count(), 1, 'there is no Hide & Seek card on the page');
    await page.evaluate(() => {
      window.__said = [];
      const status = document.querySelector('.hs-status');
      new MutationObserver(() => {
        if (status.textContent) window.__said.push(status.textContent);
      }).observe(status, { childList: true, characterData: true, subtree: true });
    });
    return { ...handle, requests };
  }

  const play = async (page) => {
    await page.locator('[data-hs-play]').click();
    await page.waitForSelector('.hs-room');
    await page.waitForFunction(() => document.activeElement?.dataset.spot === 'bookshelf');
  };
  const spot = (page, id) => page.locator(`.hs-spot[data-spot="${id}"]`);
  const said = (page) => page.evaluate(() => window.__said);
  const tick = (page, seconds) => page.clock.runFor(Math.round(seconds * 1000));
  /** Seconds left, as the screen shows them. */
  const clockText = (page) => page.locator('.hs-time [aria-hidden="true"]').textContent();
  const left = async (page) => Number((await clockText(page)).replace('s', ''));
  const shownRound = (page) => page.locator('.hs-round [aria-hidden="true"]').textContent();
  const focused = (page) =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el?.dataset.spot || el?.textContent.trim() || el?.tagName;
    });
  /** Run the clock until the status line says `text`. */
  async function until(page, text, limit = 20) {
    for (let i = 0; i < limit * 10; i += 1) {
      if ((await said(page)).includes(text)) return;
      await tick(page, 0.1);
    }
    assert.fail(`never said "${text}"; said:\n  ${(await said(page)).join('\n  ')}`);
  }
  /** From a fresh timed game, find her three times and reach the results. */
  async function winAll(page) {
    for (const [i, id] of ['bookshelf', 'curtain', 'couch'].entries()) {
      await until(page, ROUND(i + 1));
      await spot(page, id).click();
    }
    await until(page, 'Game over. Found 3 of 3.');
  }
  const names = (page) => page.locator('.hs-spot').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  /** Animations in the card longer than the 0.01 ms Reduce Motion leaves. */
  const moving = (page) =>
    page.evaluate(() =>
      document.querySelector('.hs-card').getAnimations({ subtree: true })
        .filter((a) => a.effect.getComputedTiming().endTime > 1)
        .map((a) => `${a.animationName || a.transitionProperty} on ${a.effect.target.getAttribute('class')}`));
  const still = async (page, label) => {
    assert.deepEqual(await moving(page), [], `${label}: something is moving`);
    await page.waitForFunction(() => document.querySelector('.hs-card').getAnimations({ subtree: true }).length === 0, null, { polling: 50 });
  };
  /** axe waits on timers, which the paused clock holds: nudge it along. */
  async function pumped(page, work) {
    let done = false;
    const result = work.finally(() => { done = true; });
    for (let i = 0; !done && i < 5000; i += 1) await page.clock.runFor(1);
    assert.ok(done, 'axe never finished');
    return result;
  }
  const violations = async (page) => {
    const result = await pumped(page, page.evaluate(
      (tags) => window.axe.run('.hs-card', { runOnly: { type: 'tag', values: tags } }),
      AXE_TAGS,
    ));
    return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  };

  /* ---- 2: before Play ---- */

  it('2: before Play the page asks for none of the game\'s files and nothing starts', async (t) => {
    for (const query of ['', '?static=1']) {
      const { page, requests } = await open(t, { query });
      await page.locator('#hide-and-seek').scrollIntoViewIfNeeded();
      await page.locator('[data-hs-play]').hover();
      await tick(page, 30);
      await page.waitForLoadState('networkidle');
      assert.deepEqual(requests.filter((u) => u.includes('/hide-seek/')), [], `${query}: the game was fetched early`);
      assert.equal(await page.locator('.hs-room, .hs-spot').count(), 0);
      assert.equal(await page.locator('[data-hs-play]').textContent(), 'Find the Pom!');
      assert.ok(await page.locator('[data-hs-play]').isVisible());
      assert.ok(await page.locator('[data-hs-untimed]').isVisible());
      assert.equal(await page.locator('[data-hs-untimed]').isChecked(), false);
      assert.match(await page.locator('#hide-and-seek').innerText(), /Three rounds here, five in the app\./);
    }
  });

  for (const [width, height, file, natural] of [
    [375, 812, 'hide-seek-poster-tall.webp', 720],
    [1280, 812, 'hide-seek-poster.webp', 1224],
    [667, 375, 'hide-seek-poster.webp', 1224], // a phone held sideways
    [320, 162, 'hide-seek-poster-tall.webp', 720], // a laptop zoomed to 400%
  ]) {
    it(`2: with JavaScript off the card reads complete and shows no control, ${width}x${height}`, async (t) => {
      const handle = await newPage(browser, site.url, { viewport: { width, height }, javaScriptEnabled: false });
      t.after(() => handle.context.close());
      const { page } = handle;
      await page.goto(`${site.url}/pomagotchi/index.html`, { waitUntil: 'load' });
      const card = page.locator('#hide-and-seek');
      assert.equal(await card.count(), 1, 'there is no Hide & Seek card on the page');
      await card.scrollIntoViewIfNeeded();
      assert.equal(await card.locator('h3').textContent(), 'Hide & Seek');
      assert.equal(
        (await card.innerText()).replace(/\s+/g, ' ').trim(),
        'Hide & Seek She hides behind the furniture. Watch for clues, then find her.',
      );
      assert.equal(await card.locator('button:visible, input:visible, label:visible, a:visible').count(), 0);
      const poster = card.locator('picture img');
      assert.equal(await poster.getAttribute('alt'), '');
      await page.waitForFunction(
        (want) => document.querySelector('#hide-and-seek img').naturalWidth === want.natural
          && document.querySelector('#hide-and-seek img').currentSrc.endsWith(`/images/${want.file}`),
        { file, natural },
      );
      const shape = await poster.evaluate((el) => el.clientWidth / el.clientHeight);
      assert.ok(Math.abs(shape - (natural === 720 ? 4 / 5 : 16 / 9.5)) < 0.01, `poster shape ${shape}`);
    });
  }

  /* ---- 3: whole games ---- */

  it('3: a whole timed game by mouse, with its results', async (t) => {
    const { page, errors } = await open(t);
    await play(page);
    assert.deepEqual(await names(page), NAMES);
    assert.equal(await shownRound(page), 'Round 1/3');
    assert.equal(await clockText(page), '12.0s');
    assert.equal(await page.locator('.hs-room').getAttribute('data-coat'), 'sable');
    assert.match(await page.locator('.hs-room').getAttribute('style'), /--hs-fur:\s*rgb\(184,? 133,? 77\)/);
    await spot(page, 'bookshelf').click();
    assert.equal(await spot(page, 'bookshelf').getAttribute('data-found'), '');
    assert.equal(await spot(page, 'bookshelf').locator('img.hs-pom-img').getAttribute('src'), 'images/pom/sable_content.webp');
    assert.equal(await page.locator('.hs-pom-img[src]').count(), 1);
    await tick(page, 1.7);
    assert.equal(await spot(page, 'bookshelf').getAttribute('data-found'), '', 'the reveal holds');
    await until(page, ROUND(2));
    assert.equal(await focused(page), 'bookshelf', 'focus stays where it was at a round change');
    assert.equal(await shownRound(page), 'Round 2/3');
    assert.equal(await page.locator('.hs-spot[data-found]').count(), 0);
    assert.equal(await page.locator('.hs-pom-img[src]').count(), 0);
    await spot(page, 'curtain').click();
    await until(page, ROUND(3));
    await spot(page, 'couch').click();
    await until(page, 'Game over. Found 3 of 3.');
    const results = page.locator('.hs-results');
    assert.equal(await results.locator('h3').textContent(), 'Game Over!');
    const text = await results.innerText();
    assert.match(text, /Found: 3\/3/);
    const seconds = Number(/Time Left: (\d+)s/.exec(text)?.[1]);
    assert.ok(seconds >= 27 && seconds <= 30, `Time Left: ${seconds}`);
    assert.equal(await results.locator('.hs-line').textContent(), 'Ha! Great tracking!');
    assert.deepEqual(await results.locator('button').allTextContents(), ['Play Again', 'Done']);
    assert.equal(await results.locator('a.store-badge').getAttribute('href'), STORE);
    assert.equal(await results.locator('a.store-badge').getAttribute('aria-label'), 'Download Pomagotchi on the App Store');
    assert.equal(await focused(page), 'Play Again');
    assert.equal(await page.locator('.hs-hud').isVisible(), false);
    await results.getByRole('button', { name: 'Done' }).click();
    assert.equal(await page.locator('.hs-room, .hs-hud, .hs-results').count(), 0);
    assert.ok(await page.locator('.hs-poster').isVisible());
    assert.equal(await focused(page), 'Find the Pom!');
    assert.equal(await page.locator('.hs-status').textContent(), '');
    assert.deepEqual(errors, []);
  });

  it('3: a whole timed game by keyboard alone', async (t) => {
    const { page, errors } = await open(t);
    for (let i = 0; i < 80 && (await focused(page)) !== 'Find the Pom!'; i += 1) await page.keyboard.press('Tab');
    assert.equal(await focused(page), 'Find the Pom!', 'Tab never reached Play');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.dataset.spot === 'bookshelf');
    const ring = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.equal(await ring(), 'solid', 'no focus ring on the first spot');
    await page.keyboard.press('Tab');
    assert.equal(await focused(page), 'curtain');
    await page.keyboard.press('Space');
    assert.equal(await spot(page, 'curtain').getAttribute('data-wrong'), '');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await until(page, ROUND(2));
    assert.equal(await focused(page), 'bookshelf');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await until(page, ROUND(3));
    assert.equal(await focused(page), 'curtain');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await until(page, 'Game over. Found 3 of 3.');
    assert.equal(await focused(page), 'Play Again');
    assert.equal(await ring(), 'solid');
    await page.keyboard.press('Enter');
    assert.equal(await focused(page), 'bookshelf', '"Play Again" goes to the first spot');
    assert.equal(await clockText(page), '12.0s');
    assert.equal(await page.locator('.hs-results').count(), 0);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.hs-room').count(), 0);
    assert.equal(await focused(page), 'Find the Pom!');
    assert.deepEqual(errors, []);
  });

  it('3: a whole untimed game: no clock, no penalty, nothing moves on by itself', async (t) => {
    const { page, errors } = await open(t);
    await page.locator('[data-hs-untimed]').check();
    await play(page);
    assert.equal(await page.locator('.hs-time').isVisible(), false);
    assert.equal(await page.locator('.hs-bar').isVisible(), false);
    await tick(page, 45);
    assert.equal(await shownRound(page), 'Round 1/3');
    await spot(page, 'curtain').click();
    assert.equal((await said(page)).at(-1), NOT('Curtain'));
    for (const [i, id] of ['bookshelf', 'curtain', 'couch'].entries()) {
      await spot(page, id).click();
      assert.equal(await focused(page), 'Continue');
      await tick(page, 20);
      assert.equal(await spot(page, id).getAttribute('data-found'), '', 'it moved on by itself');
      await page.keyboard.press('Enter');
      if (i < 2) {
        assert.equal(await focused(page), id, 'focus was lost after Continue');
        assert.equal((await said(page)).at(-1), ROUND(i + 2));
        assert.equal(await page.locator('.hs-continue').isVisible(), false);
      }
    }
    const results = await page.locator('.hs-results').innerText();
    assert.match(results, /Found: 3\/3/);
    assert.doesNotMatch(results, /Time Left/);
    assert.equal((await said(page)).at(-1), 'Game over. Found 3 of 3.');
    assert.equal(await focused(page), 'Play Again');
    assert.deepEqual(errors, []);
  });

  it('3: a held-down key does not guess for the player', async (t) => {
    const { page } = await open(t);
    await page.locator('[data-hs-play]').focus();
    await page.keyboard.down('Enter');
    await page.waitForFunction(() => document.activeElement?.dataset.spot === 'bookshelf');
    await page.keyboard.down('Enter'); // the key is still held: this is a repeat
    await page.keyboard.up('Enter');
    assert.equal(await page.locator('.hs-spot[data-wrong], .hs-spot[data-found]').count(), 0);
  });

  it('3: Enter held down on Done does not start another game', async (t) => {
    const { page } = await open(t);
    await play(page);
    await page.locator('.hs-hud .hs-done').focus();
    await page.keyboard.down('Enter');
    assert.equal(await focused(page), 'Find the Pom!');
    await page.keyboard.down('Enter'); // still held
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.hs-room').count(), 0);
  });

  it('3: focus starts in the same place wherever she hides', async (t) => {
    const { page } = await open(t);
    await page.evaluate(() => { Math.random = () => 0.999; });
    await play(page); // waits for focus on the bookshelf
    await until(page, TAIL);
    assert.equal(await page.locator('.hs-spot[data-tail]').getAttribute('data-spot'), 'plant');
  });

  for (const timed of [true, false]) {
    it(`3: focus has moved before the line is said, so a screen reader is not cut off, ${timed ? 'timed' : 'untimed'}`, async (t) => {
      const { page } = await open(t);
      if (!timed) await page.locator('[data-hs-untimed]').check();
      await page.evaluate(() => {
        window.__focusWhenSaid = [];
        const status = document.querySelector('.hs-status');
        const set = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent').set;
        Object.defineProperty(status, 'textContent', {
          configurable: true,
          get() { return this.innerText; },
          set(v) {
            if (v) window.__focusWhenSaid.push(`${v.split(/[.!]/)[0]}: ${document.activeElement.dataset.spot || document.activeElement.textContent.trim()}`);
            set.call(this, v);
          },
        });
      });
      await play(page);
      if (timed) await winAll(page);
      else {
        for (const id of ['bookshelf', 'curtain']) {
          await spot(page, id).click();
          await page.locator('.hs-continue').click();
        }
        await spot(page, 'couch').click();
        await page.locator('.hs-continue').click();
      }
      const order = await page.evaluate(() => window.__focusWhenSaid);
      assert.equal(order[0], 'Round 1: bookshelf');
      assert.equal(order.at(-1), 'Game over: Play Again');
      if (!timed) assert.deepEqual(order.slice(1, 3), ['Found: Continue', 'Round 2: bookshelf']);
      const about = await page.evaluate(() => document.querySelector('.hs-again').getAttribute('aria-describedby').split(' ').map((id) => document.getElementById(id).textContent).join(' '));
      assert.match(about, /Found: 3\/3/);
    });
  }

  // Each way of moving on while the game is still loading.
  const LEFT = {
    'scrolled to the top': () => { document.activeElement.blur(); window.scrollTo({ top: 0, behavior: 'instant' }); },
    'scrolled on until only the edge shows': () => {
      document.activeElement.blur();
      window.scrollTo({ top: scrollY + document.querySelector('.hs-card').getBoundingClientRect().bottom - 140, behavior: 'instant' });
    },
    'moved to a link in the bar': () => document.querySelector('.mast a').focus({ preventScroll: true }),
  };
  for (const [way, leave] of Object.entries(LEFT)) {
    it(`3: a visitor who has ${way} is not pulled back by a slow load`, async (t) => {
      const { context, page } = await open(t);
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await context.route(/hide-seek\/game\.js/, async (r) => { await held; await r.fallback(); });
      // Playwright's own click can scroll the card away before it presses.
      await page.locator('[data-hs-play]').evaluate((el) => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        el.focus({ preventScroll: true });
        el.click();
      });
      await page.evaluate(leave);
      const where = () => page.evaluate(() => [Math.round(scrollY), document.activeElement.outerHTML.slice(0, 60)]);
      const before = await where();
      await tick(page, 1.1);
      assert.equal(await page.locator('.hs-status').textContent(), LOADING);
      release();
      await page.waitForFunction(() => document.querySelector('link[href="hide-seek/game.css"]'));
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.hs-room').count(), 0);
      assert.equal(await page.locator('.hs-status').textContent(), '', 'the loading line stayed');
      assert.deepEqual(await where(), before);
      await play(page); // and Play still works
    });
  }

  for (const [width, scale] of [[320, 1], [375, 2], [1280, 1]]) {
    it(`3: a slow load says so after a second, moves nothing, and stops saying it when the game opens, ${width}px at ${scale * 100}% text`, async (t) => {
      const { context, page } = await open(t, { viewport: { width, height: 900 } });
      if (scale === 2) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await context.route(/hide-seek\/game\.js/, async (r) => { await held; await r.fallback(); });
      const places = () => page.evaluate(() => ['.hs-card', '.hs-card h3', '[data-hs-play]', '.hs-check'].map((s) => {
        const [r, card] = [s, '.hs-card'].map((one) => document.querySelector(one).getBoundingClientRect());
        return [s, r.left, r.top - card.top, r.width, r.height].map((n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : n)).join(' ');
      }));
      const line = () => page.locator('.hs-status').textContent();
      await page.locator('[data-hs-play]').hover();
      await page.waitForFunction(() => document.querySelector('[data-hs-play]').getAnimations().length === 0, null, { polling: 50 });
      const closed = await places();
      await page.locator('[data-hs-play]').click();
      await tick(page, 0.9);
      assert.equal(await line(), '');
      await tick(page, 0.2);
      assert.equal(await line(), LOADING);
      assert.deepEqual(await places(), closed);
      assert.equal(await focused(page), 'Find the Pom!');
      release();
      await page.waitForFunction(() => document.activeElement?.dataset.spot === 'bookshelf', null, { polling: 50 });
      assert.notEqual(await line(), LOADING);
      assert.equal(await page.locator('.hs-card[data-loading]').count(), 0);
    });
  }

  it('3: a quick load never says it is loading', async (t) => {
    const { page } = await open(t);
    await play(page);
    await tick(page, 2);
    assert.ok(!(await said(page)).includes(LOADING));
  });

  it('3: the second tap of a double tap on Done does not start another game', async (t) => {
    const { page } = await open(t);
    await play(page);
    await page.evaluate(() => {
      document.querySelector('.hs-hud .hs-done').click();
      document.querySelector('[data-hs-play]').click(); // each tap is a click of its own on iPhone
    });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.hs-room').count(), 0);
    await tick(page, 1);
    await play(page);
  });

  it('3: a load that never ends says so', async (t) => {
    const { context, page } = await open(t);
    await context.route(/hide-seek\/game\.js$/, () => {});
    await page.locator('[data-hs-play]').click();
    await tick(page, 21);
    await page.waitForFunction(() => document.querySelector('.hs-status').textContent === 'The game did not load. Please try again.', null, { polling: 50 });
    await play(page); // a second try asks again
  });

  it('3: a style sheet that never comes is asked for again, once', async (t) => {
    const { context, page } = await open(t);
    await context.route(/hide-seek\/scene\.css$/, () => {}, { times: 1 });
    await page.locator('[data-hs-play]').click();
    await page.waitForFunction(() => document.querySelector('link[href="hide-seek/scene.css"]'));
    await tick(page, 21);
    await page.waitForFunction(() => document.querySelector('.hs-status').textContent === 'The game did not load. Please try again.', null, { polling: 50 });
    await play(page);
    assert.deepEqual(
      await page.evaluate(() => ['scene', 'game'].map((f) => document.querySelectorAll(`link[href^="hide-seek/${f}.css"]`).length)),
      [1, 1],
    );
    assert.equal(await spot(page, 'bookshelf').evaluate((el) => getComputedStyle(el).position), 'absolute');
  });

  it('3: Escape and Done during a reveal end the game for good', async (t) => {
    for (const leave of ['Escape', 'Done']) {
      const { page, errors } = await open(t);
      await play(page);
      await spot(page, 'bookshelf').click();
      if (leave === 'Escape') await page.keyboard.press('Escape');
      else await page.locator('.hs-hud .hs-done').click();
      await tick(page, 5);
      assert.equal(await page.locator('.hs-room').count(), 0, leave);
      assert.equal(await page.locator('.hs-status').textContent(), '', leave);
      assert.deepEqual(errors, []);
    }
  });

  it('3: Escape pressed while reading further down leaves the game alone', async (t) => {
    const { page } = await open(t);
    await play(page);
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }); });
    await page.waitForFunction(() => document.querySelector('.hs-card').dataset.clock === 'stopped', null, { polling: 50 });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.hs-room').count(), 1);
  });

  it('6: Reduce Motion turned on in the middle of a round stills it and keeps the round', async (t) => {
    const { page } = await open(t);
    await play(page);
    await until(page, TAIL);
    await page.waitForTimeout(800); // her tail has come out and is wagging
    assert.ok((await moving(page)).some((m) => m.startsWith('hs-wag')));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduced', null, { polling: 50 });
    await still(page, 'Reduce Motion');
    await spot(page, 'bookshelf').click();
    assert.equal((await said(page)).at(-1), FOUND('Bookshelf'));
  });

  /* ---- 4: what the status line says ---- */

  it('4: a win', async (t) => {
    const { page } = await open(t);
    await play(page);
    await tick(page, 6.5); // tail, bark and rustle
    await spot(page, 'bookshelf').click();
    assert.deepEqual(await said(page), [ROUND(1), TAIL, FOUND('Bookshelf')]);
  });

  it('4: a wrong guess then a win, after and before the first clue', async (t) => {
    const late = await open(t);
    await play(late.page);
    await tick(late.page, 2.1);
    await spot(late.page, 'curtain').click();
    await spot(late.page, 'bookshelf').click();
    assert.deepEqual(await said(late.page), [ROUND(1), TAIL, NOT('Curtain') + LOST, FOUND('Bookshelf')]);
    const early = await open(t);
    await play(early.page);
    await spot(early.page, 'table').click();
    await tick(early.page, 1);
    await spot(early.page, 'bookshelf').click();
    assert.deepEqual(await said(early.page), [ROUND(1), `${NOT('Table')}${LOST} ${TAIL}`, FOUND('Bookshelf')]);
  });

  it('4: a timeout, by the clock and by the penalty', async (t) => {
    const { page } = await open(t);
    await play(page);
    await tick(page, 12.1);
    assert.deepEqual(await said(page), [ROUND(1), TAIL, UP('Bookshelf')]);
    const peek = spot(page, 'bookshelf');
    assert.equal(await peek.getAttribute('data-peek'), '');
    assert.equal(await peek.getAttribute('data-found'), null);
    assert.equal(await peek.locator('img.hs-pom-img').getAttribute('src'), 'images/pom/sable_content.webp');
    assert.equal(await clockText(page), '0.0s');
    await until(page, ROUND(2));
    for (const id of ['bookshelf', 'couch', 'table', 'plant']) await spot(page, id).click();
    assert.equal((await said(page)).at(-1), `${NOT('Plant')}${LOST} ${UP('Curtain')}`);
  });

  it('spot names follow the clues; a spent spot says so and does nothing', async (t) => {
    const { page } = await open(t);
    await play(page);
    await spot(page, 'curtain').click();
    const curtain = spot(page, 'curtain');
    assert.equal(await curtain.getAttribute('aria-label'), 'Curtain, already guessed, incorrect');
    assert.equal(await curtain.getAttribute('aria-disabled'), 'true');
    assert.equal(await curtain.getAttribute('disabled'), null);
    const [heard, time] = [await said(page), await clockText(page)];
    await curtain.click({ force: true });
    await curtain.press('Enter');
    assert.deepEqual(await said(page), heard);
    assert.equal(await clockText(page), time);
    await page.getByRole('button', { name: 'Curtain, already guessed, incorrect' }).waitFor();
    const shelf = () => spot(page, 'bookshelf').getAttribute('aria-label');
    assert.equal(await shelf(), 'Bookshelf, a tail is peeking out');
    await tick(page, 1.2); // 4.2 s gone
    assert.equal(await shelf(), 'Bookshelf, barking');
    await tick(page, 2);
    assert.equal(await shelf(), 'Bookshelf, rustling');
    assert.deepEqual(await names(page), ['Bookshelf, rustling', 'Curtain, already guessed, incorrect', 'Couch', 'Table', 'Plant']);
  });

  it('the countdown is a quiet timer with whole seconds, and the last 3 look different', async (t) => {
    const { page } = await open(t);
    await play(page);
    const timer = page.locator('.hs-time');
    assert.equal(await timer.getAttribute('role'), 'timer');
    assert.equal(await timer.getAttribute('aria-live'), 'off');
    assert.equal(await timer.locator('.visually-hidden').textContent(), '12 seconds');
    assert.equal(await page.locator('.hs-bar').getAttribute('aria-hidden'), 'true');
    const look = () => timer.evaluate((el) => ({ outline: getComputedStyle(el).outlineStyle, urgent: el.hasAttribute('data-urgent') }));
    assert.deepEqual(await look(), { outline: 'none', urgent: false });
    await tick(page, 9.5);
    assert.deepEqual(await look(), { outline: 'solid', urgent: true });
    assert.equal(await timer.locator('.visually-hidden').textContent(), '3 seconds');
    await tick(page, 2);
    assert.equal(await timer.locator('.visually-hidden').textContent(), '1 second');
    assert.deepEqual(await said(page), [ROUND(1), TAIL], 'the countdown reached the status line');
  });

  it('the coat pressed when Play is pressed is the one who hides', async (t) => {
    const { page } = await open(t);
    await page.locator('.coat[data-coat="black"]').click();
    await play(page);
    assert.equal(await page.locator('.hs-room').getAttribute('data-coat'), 'black');
    assert.match(await page.locator('.hs-room').getAttribute('style'), /--hs-fur:\s*rgb\(46,? 46,? 56\)/);
    await winAll(page);
    assert.equal(await page.locator('.hs-line').textContent(), '...you have sharp eyes.');
    assert.equal(await spot(page, 'couch').locator('img.hs-pom-img').getAttribute('src'), 'images/pom/black_content.webp');
  });

  it('a game she mostly wins ends on her missed line', async (t) => {
    const { page } = await open(t);
    await play(page);
    await until(page, 'Game over. Found 0 of 3.', 60);
    assert.equal(await page.locator('.hs-line').textContent(), 'The quest continues!');
    assert.match(await page.locator('.hs-results').innerText(), /Found: 0\/3\s+Time Left: 0s/);
  });

  /* ---- 5: the clock stops when the room cannot be seen ---- */

  const setVisibility = (page, value) =>
    page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);

  it('5: a hidden page stops the clock, and it goes on from the same value', async (t) => {
    const { page } = await open(t);
    await play(page);
    await tick(page, 3);
    const before = await clockText(page);
    await setVisibility(page, 'hidden');
    await tick(page, 30);
    assert.equal(await clockText(page), before);
    await setVisibility(page, 'visible');
    assert.equal(await clockText(page), before);
    await tick(page, 1);
    const gone = Number(before.replace('s', '')) - (await left(page));
    assert.ok(gone >= 0.8 && gone <= 1.11, `${gone} s went in 1 s`);
  });

  it('5: with no part of the room on screen the clock stops', async (t) => {
    const { page } = await open(t);
    await play(page);
    await tick(page, 2);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelector('.hs-card').dataset.clock === 'stopped', null, { polling: 50 });
    const before = await clockText(page);
    await tick(page, 30);
    assert.equal(await clockText(page), before);
    await page.evaluate(() => document.querySelector('.hs-room').scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelector('.hs-card').dataset.clock === 'running', null, { polling: 50 });
    await tick(page, 1);
    const gone = Number(before.replace('s', '')) - (await left(page));
    assert.ok(gone >= 0.8 && gone <= 1.11, `${gone} s went in 1 s`);
  });

  /* ---- 6: motion off ---- */

  it('6: Pause pressed mid-round stills the card and keeps the round', async (t) => {
    const { page, errors } = await open(t);
    await play(page);
    await tick(page, 6.5);
    assert.ok((await moving(page)).length > 0, 'nothing moves under full motion, so the check below proves nothing');
    const before = await clockText(page);
    await page.locator('header.mast [data-motion-toggle]').click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.motion), 'paused');
    await still(page, 'just paused');
    assert.equal(await clockText(page), before, 'the round was reset');
    assert.equal(await shownRound(page), 'Round 1/3');
    await tick(page, 1);
    assert.ok((await left(page)) < Number(before.replace('s', '')), 'Pause stopped the clock');
    await spot(page, 'curtain').click();
    await still(page, 'wrong guess');
    await spot(page, 'bookshelf').hover();
    await still(page, 'hover');
    await spot(page, 'bookshelf').click();
    await still(page, 'found');
    await until(page, ROUND(2));
    await still(page, 'round 2');
    await spot(page, 'curtain').click();
    await until(page, ROUND(3));
    await spot(page, 'couch').click();
    await until(page, 'Game over. Found 3 of 3.');
    await page.locator('.hs-results .store-badge').hover();
    await still(page, 'results, on the badge');
    await page.locator('.hs-results button', { hasText: 'Play Again' }).hover();
    await still(page, 'results, on Play Again');
    assert.deepEqual(errors, []);
  });

  it('6: under Reduce Motion from the start the game runs and nothing moves', async (t) => {
    const { page, errors } = await open(t, { reducedMotion: 'reduce' });
    await page.locator('[data-hs-play]').hover();
    await still(page, 'closed');
    await play(page);
    await still(page, 'opened');
    await tick(page, 6.5);
    await still(page, 'all clues');
    assert.ok((await left(page)) < 6, 'the clock is not decoration');
    await spot(page, 'bookshelf').click();
    await still(page, 'found');
    await until(page, ROUND(2));
    await spot(page, 'curtain').click();
    await until(page, ROUND(3));
    await spot(page, 'couch').click();
    await until(page, 'Game over. Found 3 of 3.');
    await still(page, 'results');
    assert.deepEqual(errors, []);
  });

  /* ---- 7: no tell ---- */

  const tells = (page) =>
    page.locator('.hs-spot').evaluateAll((buttons) =>
      buttons.map((button) => {
        const style = (el) => {
          const s = getComputedStyle(el);
          return [s.display, s.visibility, s.opacity, s.cursor, s.outlineStyle, s.animationName].join('/');
        };
        const img = button.querySelector('img.hs-pom-img');
        return JSON.stringify({
          attributes: [...button.attributes].map((a) => a.name).sort(),
          type: button.type,
          className: button.className,
          disabled: button.getAttribute('aria-disabled'),
          self: style(button),
          children: [...button.children].map((c) => `${c.getAttribute('class')} ${c.getAttribute('aria-hidden')} ${c.children.length === 0 ? 0 : 1} ${style(c)}`),
          img: [...img.attributes].map((a) => `${a.name}=${a.value}`).sort(),
          imgStyle: style(img),
          loaded: img.naturalWidth,
        });
      }));

  it('7: before the first clue nothing tells one spot from another', async (t) => {
    for (const options of [{}, { viewport: { width: 375, height: 812 } }]) {
      const { page } = await open(t, options);
      await play(page);
      const check = async (label) => {
        await page.evaluate(() => document.activeElement.blur());
        await page.mouse.move(0, 0);
        await page.waitForFunction(
          () => document.querySelector('.hs-room').getAnimations({ subtree: true }).length === 0,
          null,
          { polling: 50 },
        );
        const found = await tells(page);
        assert.equal(found.length, 5);
        for (const [i, one] of found.entries()) assert.equal(one, found[0], `${label}: ${IDS[i]} differs from ${IDS[0]}`);
        assert.deepEqual(await names(page), NAMES);
        assert.equal(await page.locator('.hs-spot img[src]').count(), 0);
      };
      await check('round 1, at once');
      await tick(page, 1.9);
      await check('round 1, 1.9 s');
      await spot(page, 'bookshelf').click();
      await until(page, ROUND(2));
      await check('round 2, after a find');
    }
  });

  /* ---- the picture ---- */

  /** Without this, a state is measured at the moment before it shows. */
  const settle = (page) => page.addStyleTag({ content: '.hs-room, .hs-room * { transition: none !important; }' });

  // Forced states, measured on the real page. `seen` is the part of her picture that is not empty.
  const covered = async (page) => { await settle(page); return page.evaluate(coveredNow); };
  function coveredNow() {
    const seen = { left: 0.27, right: 0.76, top: 0.12, bottom: 0.89 };
    const box = (el) => {
      const b = el.getBoundingClientRect();
      if (!el.matches('.hs-pom')) return b;
      return { left: b.left + b.width * seen.left, right: b.left + b.width * seen.right, top: b.top + b.height * seen.top, bottom: b.top + b.height * seen.bottom };
    };
    const meet = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const spots = [...document.querySelectorAll('.hs-spot')];
    const parts = { found: '.hs-burst svg > *, .hs-pom', peek: '.hs-pom', tail: '.hs-tail', bark: '.hs-bark' };
    const out = [];
    for (const spot of spots) {
      for (const [state, selector] of Object.entries(parts)) {
        spot.setAttribute(`data-${state}`, '');
        for (const other of spots.filter((s) => s !== spot)) {
          const tag = other.querySelector('.hs-tag');
          if (getComputedStyle(tag).opacity === '0') continue;
          if ([...spot.querySelectorAll(selector)].some((p) => meet(box(p), box(tag)))) out.push(`${spot.dataset.spot} ${state} over "${other.dataset.spot}"`);
        }
        spot.removeAttribute(`data-${state}`);
      }
    }
    // One tap area over another would count a tap on the couch as the table.
    spots.forEach((a, i) => spots.slice(i + 1).forEach((b) => {
      if (meet(box(a), box(b))) out.push(`the ${a.dataset.spot} and ${b.dataset.spot} buttons overlap`);
    }));
    const portraits = [...document.querySelectorAll('.hs-portrait')].map((el) => el.offsetWidth - el.offsetHeight);
    return { out, portraits };
  }
  for (const [name, get] of [['Chromium', () => browser], ['WebKit', () => safari]]) {
    it(`${name}: nothing covers another spot or its name, and the portraits are round`, async (t) => {
      for (const width of [320, 375, 700, 1280]) {
        const { page } = await open(t, { viewport: { width, height: 900 }, reducedMotion: 'reduce', engine: get() });
        await play(page);
        assert.deepEqual(await covered(page), { out: [], portraits: [0, 0] }, `${width}px`);
      }
    });
  }

  // The tail is where a player taps. Most of it lies outside its spot's box.
  const stray = (page) => page.evaluate(() => {
    const out = [];
    for (const spot of document.querySelectorAll('.hs-spot')) {
      for (const [state, selector] of [['tail', '.hs-tail'], ['bark', '.hs-bark']]) {
        spot.setAttribute(`data-${state}`, '');
        const b = spot.querySelector(selector).getBoundingClientRect();
        for (const [x, y] of [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.15], [0.5, 0.85]]) {
          const hit = document.elementFromPoint(b.left + b.width * x, b.top + b.height * y)?.closest('.hs-spot');
          if (hit !== spot) out.push(`${spot.dataset.spot} ${state} at ${x},${y}: ${hit ? hit.dataset.spot : 'nothing'}`);
        }
        spot.removeAttribute(`data-${state}`);
      }
    }
    return out;
  });
  for (const [name, get] of [['Chromium', () => browser], ['WebKit', () => safari]]) {
    it(`${name}: a tap anywhere on a tail or a bark mark counts for its own spot`, async (t) => {
      for (const viewport of [{ width: 320, height: 800 }, { width: 375, height: 812 }, { width: 844, height: 390 }, { width: 1280, height: 900 }]) {
        const { page } = await open(t, { viewport, reducedMotion: 'reduce', engine: get() });
        await play(page);
        await settle(page);
        await page.evaluate(() => document.querySelector('.hs-room').scrollIntoView({ block: 'center', behavior: 'instant' }));
        assert.deepEqual(await stray(page), [], `${viewport.width}px`);
      }
    });
  }

  // Sean, 2026-12-21: half to three quarters of the puff ball shows, no more.
  // Counted in pixels: the tail as a plain magenta ball, with and without the
  // furniture and names in front of it.
  for (const [name, get] of [['Chromium', () => browser], ['WebKit', () => safari]]) {
    it(`${name}: half to three quarters of her tail shows at every spot`, async (t) => {
      const lab = await get().newPage();
      t.after(() => lab.close());
      const magenta = async (png) => lab.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
        const paper = canvas.getContext('2d');
        paper.drawImage(img, 0, 0);
        const { data } = paper.getImageData(0, 0, img.width, img.height);
        let n = 0;
        // Magenta in the furniture's soft shadow is darker, and still seen.
        for (let i = 0; i < data.length; i += 4) {
          const least = Math.min(data[i], data[i + 2]);
          if (least > 100 && data[i + 1] < 0.25 * least) n += 1;
        }
        return n;
      }, png.toString('base64'));

      await Promise.all([[320, 800], [375, 812], [844, 390], [1280, 900]].map(async ([width, height]) => {
        const { page } = await open(t, { viewport: { width, height }, reducedMotion: 'reduce', engine: get() });
        await play(page);
        await settle(page);
        await page.addStyleTag({ content: `
          .hs-tail svg { visibility: hidden; }
          .hs-room .hs-tail { background: #f0f; filter: none; }
          .hs-room.bare :is(.hs-art, .hs-tag) { visibility: hidden; }` });
        const shares = {};
        for (const id of ['bookshelf', 'curtain', 'couch', 'table', 'plant']) {
          const seen = [];
          for (const bare of [false, true]) {
            await page.evaluate(([which, all]) => {
              document.querySelector('.hs-room').classList.toggle('bare', all);
              for (const el of document.querySelectorAll('.hs-spot')) el.toggleAttribute('data-tail', el.dataset.spot === which);
            }, [id, bare]);
            seen.push(await magenta(await page.locator('.hs-room').screenshot()));
          }
          shares[id] = Math.round((100 * seen[0]) / seen[1]);
        }
        t.diagnostic(`${width}px: ${JSON.stringify(shares)}`);
        const off = Object.entries(shares).filter(([, share]) => !(share >= 50 && share <= 75));
        assert.deepEqual(off, [], `${width}px: ${JSON.stringify(shares)}`);
      }));
    });
  }

  it('a click on the far edge of her tail finds her', async (t) => {
    const { page } = await open(t, { viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });
    await play(page);
    await until(page, TAIL);
    await tick(page, 0.1);
    const box = await spot(page, 'bookshelf').locator('.hs-tail').boundingBox();
    await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.4);
    assert.equal((await said(page)).at(-1), FOUND('Bookshelf'));
  });

  it('a phone held sideways shows the whole room and the clock', async (t) => {
    for (const viewport of [{ width: 844, height: 390 }, { width: 667, height: 375 }, { width: 568, height: 320 }, { width: 900, height: 490 }]) {
      const { page } = await open(t, { viewport, reducedMotion: 'reduce' });
      await play(page);
      const seen = () => page.evaluate(() => {
        const [room, time, mast] = ['.hs-room', '.hs-time', '.mast'].map((s) => document.querySelector(s).getBoundingClientRect());
        return room.top >= Math.max(0, mast.bottom) - 1 && time.bottom <= innerHeight + 1 ? 'both' : `room from ${Math.round(room.top)}, clock to ${Math.round(time.bottom)} of ${innerHeight}`;
      });
      assert.equal(await seen(), 'both', `${viewport.width}x${viewport.height}`);
      assert.deepEqual(await covered(page), { out: [], portraits: [0, 0] }, `${viewport.width}x${viewport.height}`);
      await winAll(page);
      await page.locator('.hs-again').click();
      assert.equal(await seen(), 'both', `${viewport.width}x${viewport.height}, Play Again`);
    }
  });

  it('on a laptop zoomed in to 250% or 400% every piece is big enough to press and read', async (t) => {
    for (const viewport of [{ width: 320, height: 162 }, { width: 512, height: 260 }]) {
      const { page } = await open(t, { viewport, reducedMotion: 'reduce' });
      await play(page);
      const small = await page.evaluate(() => [
        ...[...document.querySelectorAll('.hs-spot')].map((el) => [el.dataset.spot, Math.min(el.offsetWidth, el.offsetHeight), 44]),
        ...[...document.querySelectorAll('.hs-tag')].map((el) => [`${el.textContent}, its name`, parseFloat(getComputedStyle(el).fontSize), 11]),
      ].filter(([, size, least]) => size < least));
      assert.deepEqual(small, [], `${viewport.width}x${viewport.height}`);
    }
  });

  it('at 200% text no name is cut off or runs into another, crossed out or not', async (t) => {
    for (const width of [320, 375, 820]) {
      const { page } = await open(t, { viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await play(page);
      // Even under Reduce Motion a crossed-out name takes a frame to reach its place.
      const still = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { polling: 50 });
      const bad = async () => still().then(() => page.evaluate(() => {
        const room = document.querySelector('.hs-room').getBoundingClientRect();
        const tags = [...document.querySelectorAll('.hs-tag')].map((el) => [el.textContent, el.getBoundingClientRect()]);
        const out = tags.filter(([, b]) => b.left < room.left || b.right > room.right || b.bottom > room.bottom).map(([n]) => `${n} is cut off`);
        tags.forEach(([n, a], i) => tags.slice(i + 1).forEach(([m, b]) => {
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(`${n} runs into ${m}`);
        }));
        return out;
      }));
      assert.deepEqual(await bad(), [], `${width}px`);
      await page.evaluate(() => document.querySelectorAll('.hs-spot').forEach((el) => el.setAttribute('data-wrong', '')));
      assert.deepEqual(await bad(), [], `${width}px, crossed out`);
      // Linux draws each letter up to half a pixel wider: Bookshelf ran off the
      // picture there. On Linux itself the check above has the real letters.
      if (process.platform === 'linux') continue;
      await page.addStyleTag({ content: '.hs-tag { letter-spacing: 0.5px !important; }' });
      assert.deepEqual(await bad(), [], `${width}px, crossed out, each letter half a pixel wider`);
    }
  });

  it('the results take the spots out of the keyboard order, and a new game puts them back', async (t) => {
    const { page } = await open(t, { reducedMotion: 'reduce' });
    await play(page);
    for (const [round, id] of [[2, 'bookshelf'], [3, 'curtain'], [0, 'couch']]) {
      await spot(page, id).click();
      await until(page, round ? ROUND(round) : 'Game over. Found 3 of 3.');
    }
    assert.equal(await page.evaluate(() => document.querySelector('.hs-room').inert), true);
    assert.equal(await page.evaluate(() => document.activeElement.className.includes('hs-again')), true);
    await page.locator('.hs-again').click();
    assert.equal(await page.evaluate(() => document.querySelector('.hs-room').inert), false);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.spot), 'bookshelf');
  });

  /* ---- 8: axe ---- */

  it('8: axe finds nothing: closed, mid-round and results, in the four themes', async (t) => {
    const { page } = await open(t, { reducedMotion: 'reduce' });
    await injectAxe(page);
    const theme = async (tod) => {
      await page.evaluate((value) => { document.body.dataset.tod = value; }, tod);
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { polling: 50 });
    };
    const themes = async (label) => {
      for (const tod of ['morning', 'afternoon', 'evening', 'night']) {
        await theme(tod);
        assert.deepEqual(await violations(page), [], `${label}, ${tod}`);
      }
      await theme('afternoon');
    };
    await themes('closed');
    await play(page);
    await spot(page, 'curtain').click();
    await themes('mid-round with a spent spot');
    await spot(page, 'bookshelf').click();
    await until(page, ROUND(2));
    await spot(page, 'curtain').click();
    await until(page, ROUND(3));
    await spot(page, 'couch').click();
    await until(page, 'Game over. Found 3 of 3.');
    await themes('results');
    const whole = await pumped(page, runAxe(page, AXE_TAGS));
    assert.deepEqual(whole.violations.map((v) => v.id), [], 'the whole page with the results showing');
  });

  /* ---- 9: reflow, targets, steady layout ---- */

  const layout = (page) =>
    page.evaluate(() => {
      const card = document.querySelector('.hs-card');
      const box = card.getBoundingClientRect();
      const outside = [...card.querySelectorAll('.hs-panel, .hs-panel *')]
        .filter((el) => el.checkVisibility() && !el.closest('.visually-hidden, svg'))
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1);
        })
        .map((el) => el.getAttribute('class') || el.tagName);
      const small = [...card.querySelectorAll('button, a, label')]
        .filter((el) => el.checkVisibility())
        .filter((el) => el.offsetWidth < 44 || el.offsetHeight < 44)
        .map((el) => `${el.textContent.trim() || el.dataset.spot} ${el.offsetWidth}x${el.offsetHeight}`);
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        outside,
        small,
        panel: document.querySelector('.hs-panel').offsetHeight,
        stage: document.querySelector('.hs-stage').offsetHeight,
      };
    });

  for (const [width, scale] of [[320, 1], [375, 1], [560, 1], [820, 1], [1280, 1], [375, 2]]) {
    it(`9: no overflow and 44px controls at ${width}px${scale === 2 ? ' with 200% text' : ''}`, async (t) => {
      const { page } = await open(t, { viewport: { width, height: 800 }, reducedMotion: 'reduce' });
      if (scale === 2) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const seen = {};
      const check = async (label) => {
        const l = await layout(page);
        seen[label] = l;
        assert.ok(l.overflow <= 1, `${label}: ${l.overflow}px of sideways scroll`);
        assert.deepEqual(l.outside, [], `${label}: sticks out of the card`);
        assert.deepEqual(l.small, [], `${label}: smaller than 44px`);
      };
      await check('closed');
      await play(page);
      await check('round 1');
      await spot(page, 'curtain').click();
      await check('wrong guess');
      await spot(page, 'bookshelf').click();
      await check('found');
      await until(page, ROUND(2));
      await spot(page, 'curtain').click();
      await until(page, ROUND(3));
      await spot(page, 'couch').click();
      await until(page, 'Game over. Found 3 of 3.');
      await check('results');
      const stages = [...new Set(Object.values(seen).map((l) => l.stage))];
      assert.equal(stages.length, 1, `the picture changed height: ${stages}`);
      if (scale === 1) {
        const panels = Object.fromEntries(Object.entries(seen).map(([k, l]) => [k, l.panel]));
        assert.equal(new Set(Object.values(panels)).size, 1, `the panel changed height: ${JSON.stringify(panels)}`);
      }
    });
  }

  it('9: the untimed game keeps the panel steady too, Continue included', async (t) => {
    const { page } = await open(t, { viewport: { width: 320, height: 800 }, reducedMotion: 'reduce' });
    await page.locator('[data-hs-untimed]').check();
    const heights = [(await layout(page)).panel];
    await play(page);
    heights.push((await layout(page)).panel);
    await spot(page, 'curtain').click();
    heights.push((await layout(page)).panel);
    await spot(page, 'bookshelf').click();
    const found = await layout(page);
    heights.push(found.panel);
    assert.deepEqual(found.small, []);
    assert.equal(new Set(heights).size, 1, `the panel changed height: ${heights}`);
  });

  it('Play brings the room into view', async (t) => {
    const { page } = await open(t, { viewport: { width: 375, height: 667 } });
    await page.evaluate(() => {
      const button = document.querySelector('[data-hs-play]');
      window.scrollTo({ top: button.getBoundingClientRect().top + scrollY - 80, behavior: 'instant' });
    });
    await play(page);
    const box = await page.evaluate(() => {
      const r = document.querySelector('.hs-room').getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: innerHeight };
    });
    assert.ok(box.top >= -1 && box.bottom <= box.height + 1, `room ${box.top}..${box.bottom} in ${box.height}`);
  });

  /* ---- 10: nothing left behind ---- */

  it('10: a whole game raises no error, stores nothing and asks no one else', async (t) => {
    const { page, errors, requests } = await open(t);
    await page.locator('#hide-and-seek').scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    const storage = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
    const [stored, asked] = [await storage(), requests.length];
    await play(page);
    await winAll(page);
    await page.keyboard.press('Escape');
    await page.waitForLoadState('networkidle');
    assert.equal(await storage(), stored);
    const after = requests.slice(asked);
    assert.ok(after.some((u) => u.endsWith('/pomagotchi/hide-seek/game.js')), 'the game was not fetched by Play');
    assert.deepEqual(after.filter((u) => !u.startsWith(`${site.url}/pomagotchi/`)), []);
    assert.deepEqual(await page.evaluate(() => window.__csp), []);
    assert.deepEqual(errors, []);
  });

  /* ---- opening and closing ---- */

  it('two presses start one game, and open-close-open keeps one set of listeners', async (t) => {
    const { page, errors } = await open(t);
    await page.evaluate(() => {
      const button = document.querySelector('[data-hs-play]');
      button.click();
      button.click();
    });
    await page.waitForSelector('.hs-room');
    await page.waitForFunction(() => document.activeElement?.dataset.spot === 'bookshelf');
    assert.equal(await page.locator('.hs-room').count(), 1);
    assert.equal(await page.locator('.hs-hud').count(), 1);
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.hs-room, .hs-hud, .hs-results, .hs-continue').count(), 0);
      await play(page);
    }
    assert.equal(await page.locator('.hs-room').count(), 1);
    await page.evaluate(() => { window.__said = []; });
    await spot(page, 'curtain').click();
    // Math.random is 0 and each new game starts over: the bookshelf again.
    assert.deepEqual(await said(page), [`${NOT('Curtain')}${LOST} ${TAIL}`]);
    assert.equal(await clockText(page), '9.0s');
    await tick(page, 1);
    assert.ok(Math.abs((await left(page)) - 8) <= 0.11, `after 1 s: ${await clockText(page)}`);
    await page.locator('.hs-hud button', { hasText: 'Done' }).click();
    assert.equal(await focused(page), 'Find the Pom!');
    await page.evaluate(() => { window.__said = []; });
    await tick(page, 20);
    assert.deepEqual(await said(page), [], 'the closed game is still running');
    assert.deepEqual(errors, []);
  });

  const FILES = [
    ['game.js', '**/hide-seek/game.js*'],
    ['logic.js, which game.js needs', '**/hide-seek/logic.js*'],
    ['scene.js, which game.js needs', '**/hide-seek/scene.js*'],
    ['scene.css', '**/hide-seek/scene.css*'],
    ['game.css', '**/hide-seek/game.css*'],
  ];
  for (const [engine, [file, pattern]] of ['Chromium', 'WebKit'].flatMap((e) => FILES.map((f) => [e, f]))) {
    it(`a failed load of ${file} puts the card back and lets the player try again, ${engine}`, async (t) => {
      const { context, page } = await open(t, engine === 'WebKit' ? { engine: safari } : {});
      await context.route(pattern, (route) => route.abort());
      // Twice over: the second failure must not poison the third try.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await page.locator('[data-hs-play]').click();
        await page.waitForFunction((text) => document.querySelector('.hs-status').textContent === text, FAILED, { polling: 50 });
        assert.equal(await page.locator('.hs-room, .hs-hud').count(), 0);
        assert.ok(await page.locator('.hs-poster').isVisible());
        assert.ok(await page.locator('[data-hs-play]').isVisible());
      }
      await context.unroute(pattern);
      await play(page);
      assert.equal(await page.locator('.hs-status').textContent(), ROUND(1));
      await spot(page, 'bookshelf').click();
      assert.equal(await page.locator('.hs-spot[data-found]').count(), 1);
      // Styled: both stylesheets arrived.
      assert.equal(await spot(page, 'bookshelf').evaluate((el) => getComputedStyle(el).position), 'absolute');
      assert.equal(await page.locator('.hs-bar').evaluate((el) => getComputedStyle(el).height), '8px');
    });
  }

  it('a whole game in WebKit raises no page error', async (t) => {
    const { page, pageErrors } = await open(t, { engine: safari, viewport: { width: 390, height: 844 } });
    await play(page);
    await winAll(page);
    assert.match(await page.locator('.hs-results').innerText(), /Found: 3\/3/);
    assert.deepEqual(pageErrors, []);
  });

  /* ---- 12: weight ---- */

  it('12: logic.js, game.js and game.css weigh under 30 KB', (t) => {
    const bytes = ['logic.js', 'game.js', 'game.css'].reduce((sum, f) => sum + fs.statSync(path.join(DIR, f)).size, 0);
    t.diagnostic(`logic.js + game.js + game.css = ${bytes} bytes`);
    assert.ok(bytes < 30000, `${bytes} bytes`);
  });
});
