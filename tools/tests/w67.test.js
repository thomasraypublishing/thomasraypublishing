'use strict';
/* w67.test.js: Feed the Colony on the Ant Garden page.

   logic.js is pure, so it is tested without a browser. The page tests drive
   Playwright's clock: it is paused after load, so the garden only moves when
   a test calls runFor, and nothing here waits for real time to pass. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { webkit } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const { start, stop } = require('./lib/server');
const { launch, newPage, injectAxe, runAxe, AXE_TAGS } = require('./lib/browser');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGE = path.join(ROOT, 'ant-garden');
const DIR = path.join(PAGE, 'feed');
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8');
const moduleFrom = (file) => import(`data:text/javascript;charset=utf-8,${encodeURIComponent(read(file))}`);

const DROPPED = [
  'The seed falls to the surface. Two left.',
  'The seed falls to the surface. One left.',
  'The last seed falls to the surface.',
];
const FOUND = 'An ant has found the seed.';
const CARRY = 'It is bringing the seed back to the nest.';
const HOME = 'The seed is home.';
const OVER = 'Three seeds, carried home. Coming soon to iPhone, iPad and Mac.';
const FAILED = 'The game did not load. Please try again.';
const LOADING = 'The game is loading.';
const MOODS = ['day', 'dusk', 'night', 'contrast'];

function seeded(seed) {
  let x = seed;
  return () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
}

/* ---------- logic ---------- */

const WIDE = [220, 640];
const PHONE = [318, 542];

describe('W67 logic (no browser)', () => {
  let L;
  before(async () => {
    L = await moduleFrom('logic.js');
  });

  /** Play to the end. `drops` is a list of places; each waits for the last seed to be home when `turns` is set. */
  function playOut(options, drops, turns) {
    const game = L.createGame(options);
    const log = [];
    const next = [...drops];
    let out = 0;
    while (game.state.phase === 'playing') {
      while (next.length && (!turns || out === 0)) {
        log.push(...game.drop(next.shift()).map((e) => ({ ...e, at: game.state.time })));
        out += 1;
      }
      const events = game.tick(1 / 60);
      out -= events.filter((e) => e.type === 'home').length;
      log.push(...events.map((e) => ({ ...e, at: game.state.time })));
      assert.ok(game.state.time < 120, 'the game never ended');
    }
    return { game, log };
  }

  it('every game ends inside a minute, even three far seeds dropped one after another', (t) => {
    let worst = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      for (const view of [WIDE, PHONE]) {
        for (const still of [false, true]) {
          for (const turns of [true, false]) {
            for (const x of [view[0], view[1], undefined]) {
              const { game } = playOut({ view, still, random: seeded(seed) }, [x, x, x], turns);
              worst = Math.max(worst, game.state.time);
            }
          }
        }
      }
    }
    t.diagnostic(`longest game: ${worst.toFixed(1)} s`);
    assert.ok(worst < 60, `${worst} s`);
  });

  it('each seed is dropped, lands, is found, is carried and is home, once and in that order', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const { game, log } = playOut({ view: WIDE, random: seeded(seed) }, [240, 600, 430], false);
      for (const id of [1, 2, 3]) {
        assert.deepEqual(log.filter((e) => e.seed === id).map((e) => e.type), ['drop', 'land', 'found', 'carry', 'home']);
      }
      assert.deepEqual(log.filter((e) => !e.seed).map((e) => e.type), ['over']);
      assert.equal(log.at(-1).type, 'over');
      assert.equal(game.state.home, 3);
    }
  });

  it('no ant sets off before a seed lies still, and then the nearest free one does', () => {
    const game = L.createGame({ view: WIDE, random: seeded(3) });
    game.drop(260);
    const seed = game.state.seeds[0];
    while (seed.where === 'air') {
      assert.equal(seed.ant, null, 'an ant went for a falling seed');
      assert.ok(game.state.ants.every((a) => a.job !== 'fetch'));
      const free = game.state.ants.filter((a) => ['rest', 'stroll', 'return'].includes(a.job) && a.side === 'left');
      const nearest = [...free].sort((a, b) => Math.abs(a.s - seed.s) - Math.abs(b.s - seed.s))[0].id;
      game.tick(1 / 60);
      if (seed.where === 'ground') assert.equal(seed.ant, nearest);
    }
  });

  it('a seed lands where it was dropped, but never off the picture or in the entrance', () => {
    const land = (x, view) => {
      const game = L.createGame({ view, random: () => 0.5 });
      game.drop(x);
      return game.state.seeds[0].x;
    };
    assert.equal(land(300, WIDE), 300);
    assert.equal(land(560, WIDE), 560);
    for (const view of [WIDE, PHONE]) {
      assert.ok(land(0, view) >= view[0] + 10 && land(0, view) < view[0] + 20);
      assert.ok(land(1000, view) <= view[1] - 10 && land(1000, view) > view[1] - 20);
      for (let x = 400; x <= 456; x += 1) {
        const at = land(x, view);
        assert.ok(at <= 400.1 || at >= 454.9, `a tap at ${x} dropped a seed into the shaft, at ${at}`);
      }
    }
  });

  it('the button drops a seed on show, on either side, and not on top of another', () => {
    const sides = new Set();
    for (let seed = 1; seed <= 200; seed += 1) {
      const game = L.createGame({ view: PHONE, random: seeded(seed) });
      for (let i = 0; i < 3; i += 1) game.drop();
      for (const s of game.state.seeds) {
        assert.ok(s.x > PHONE[0] + 10 && s.x < PHONE[1] - 10, `${s.x}`);
        assert.ok(s.x <= 400.1 || s.x >= 454.9, `${s.x}`);
        sides.add(s.side);
      }
      const near = game.state.seeds.some((a) => game.state.seeds.some((b) => a.id < b.id && Math.abs(a.x - b.x) < 15));
      assert.equal(near, false, `random ${seed}: two seeds in one place`);
    }
    assert.equal(sides.size, 2);
  });

  it('there are three seeds and no more, until "Drop more seeds"', () => {
    const { game } = playOut({ random: seeded(4) }, [300, 300, 560], false);
    assert.deepEqual(game.drop(300), [], 'a seed after the end');
    game.again();
    assert.deepEqual([game.state.phase, game.state.left, game.state.home], ['playing', 3, 0]);
    for (const left of [2, 1, 0]) {
      assert.equal(game.drop(300).length, 1);
      assert.equal(game.state.left, left);
    }
    assert.deepEqual(game.drop(300), [], 'a fourth seed');
    const jobs = JSON.stringify(game.state.ants);
    game.again(); // only an ended game starts again
    assert.equal(game.state.left, 0);
    assert.equal(JSON.stringify(game.state.ants), jobs);
  });

  it('nothing is left lying in the nest: a seed goes out of the picture with its ant', () => {
    const { game } = playOut({ random: seeded(5) }, [300, 300, 560], false);
    for (let i = 0; i < 60 * 12; i += 1) game.tick(1 / 60);
    assert.deepEqual(game.state.seeds, []);
  });

  it('a frame that took a long time counts for a quarter of a second, and a bad one for nothing', () => {
    const game = L.createGame({ random: seeded(6) });
    game.tick(40);
    assert.equal(game.state.time, 0.25);
    for (const bad of [0, -1, NaN, undefined]) assert.deepEqual(game.tick(bad), []);
    assert.equal(game.state.time, 0.25);
  });

  it('motion turned off or on in the middle of a game loses no seed', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const random = seeded(seed);
      const game = L.createGame({ view: WIDE, random });
      for (const x of [240, 430, 620]) game.drop(x);
      const homes = [];
      for (let i = 0; game.state.phase === 'playing' && i < 60 * 90; i += 1) {
        if (i % 97 === 96) game.setStill(!game.state.still);
        homes.push(...game.tick(1 / 60).filter((e) => e.type === 'home'));
        if (game.state.still) assert.ok(game.state.ants.every((a) => !a.turn), 'half way round in a still picture');
      }
      assert.deepEqual(homes.map((e) => e.seed).sort(), [1, 2, 3], `random ${seed}`);
    }
  });

  it('with motion off each picture stays up long enough to look at', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      for (const x of [230, 300, 390, 470, 630]) {
        const { log } = playOut({ view: WIDE, still: true, random: seeded(seed) }, [x, x, x], true);
        const shown = log.filter((e) => ['drop', 'found', 'carry', 'home'].includes(e.type));
        for (let i = 1; i < shown.length; i += 1) {
          if (shown[i].type === 'drop') continue; // the player decides when
          const gap = shown[i].at - shown[i - 1].at;
          assert.ok(gap >= 1.9, `${shown[i - 1].type} was up for ${gap.toFixed(2)} s, seed at ${x}`);
        }
      }
    }
  });

  it('the way in has no jumps, and an ant turns round only on the chamber floor', () => {
    for (const side of ['left', 'right']) {
      let turned = 0;
      let last = L.place(side, -60);
      for (let s = -59; s <= 250; s += 1) {
        const now = L.place(side, s);
        assert.ok(Object.values(now).every(Number.isFinite), `${side} ${s}`);
        assert.ok(Math.hypot(now.x - last.x, now.y - last.y) < 2.2, `${side}: a jump at ${s}`);
        const lean = Math.abs(now.lean - last.lean);
        if (lean > 14) {
          turned += 1;
          assert.ok(now.y > 85, `${side}: leans ${lean.toFixed(0)} degrees at once at ${s}`);
        }
        last = now;
        if (now.y > 140) break;
      }
      assert.ok(turned <= 1, `${side} turned ${turned} times`);
      assert.ok(last.y > 125, 'the way ends inside the picture');
    }
  });

  /** Every way of dropping three seeds that puts ants under strain. */
  const RUSHES = [[240, 300, 600], [560, 600, 630], [340, 345, 390], [470, 500, 530], [undefined, undefined, undefined]];
  /** Where each ant is, for those the picture shows: it ends at y = 112. */
  const onShow = (game) => new Map(game.state.ants.map((a) => [a.id, { ...L.place(a.side, a.s), side: a.side, job: a.job, s: a.s }]).filter(([, p]) => p.y < 118));

  it('no ant appears from nowhere: on show, each moves only a step at a time', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const view of [WIDE, PHONE]) {
        for (const drops of RUSHES) {
          const game = L.createGame({ view, random: seeded(seed) });
          let was = new Map();
          for (let i = 0; i < 60 * 25; i += 1) {
            if (i % 40 === 20 && i < 120) game.drop(drops[Math.floor(i / 40)]);
            game.tick(1 / 60);
            const now = onShow(game);
            for (const [id, p] of now) {
              const before = was.get(id);
              if (!i) continue;
              if (!before) assert.ok(p.y > 112, `random ${seed}: ant ${id} appeared at ${p.x.toFixed(0)}, ${p.y.toFixed(0)}`);
              else assert.ok(Math.hypot(p.x - before.x, p.y - before.y) < 2.5, `random ${seed}: ant ${id} jumped to ${p.x.toFixed(0)}, ${p.y.toFixed(0)}`);
            }
            was = now;
          }
        }
      }
    }
  });

  it('ants on their way up keep a body apart, so two are never drawn as one blur', () => {
    // Two that meet head on, where the way from the right doubles back, only pass each other.
    const heading = (side, s) => {
      const [a, b] = [L.place(side, s), L.place(side, s - 1)];
      return [b.x - a.x, b.y - a.y];
    };
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const view of [WIDE, PHONE]) {
        for (const drops of RUSHES) {
          const game = L.createGame({ view, random: seeded(seed) });
          for (let i = 0; i < 60 * 25; i += 1) {
            if (i % 20 === 10 && i < 60) game.drop(drops[Math.floor(i / 20)]);
            game.tick(1 / 60);
            const up = [...onShow(game).values()].filter((p) => ['fetch', 'return'].includes(p.job) && p.s > 0);
            for (const [a, one] of up.entries()) {
              for (const two of up.slice(a + 1)) {
                const [[ax, ay], [bx, by]] = [heading(one.side, one.s), heading(two.side, two.s)];
                if (ax * bx + ay * by <= 0) continue;
                assert.ok(Math.hypot(one.x - two.x, one.y - two.y) > 20, `random ${seed}: two at ${one.x.toFixed(0)}, ${one.y.toFixed(0)}`);
              }
            }
          }
        }
      }
    }
  });

  it('with motion off no picture shows two ants in one place', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const view of [WIDE, PHONE]) {
        for (const x of [240, 340, 390, 470, 600]) {
          const game = L.createGame({ view, still: true, random: seeded(seed) });
          while (game.state.phase === 'playing') {
            if (game.state.home === 3 - game.state.left) game.drop(x);
            if (!game.tick(1 / 60).some((e) => e.type !== 'land')) continue;
            const shown = [...onShow(game).values()];
            for (const [a, one] of shown.entries()) {
              for (const two of shown.slice(a + 1)) assert.ok(Math.hypot(one.x - two.x, one.y - two.y) > 6, `random ${seed}, seed at ${x}: two at ${one.x.toFixed(0)}, ${one.y.toFixed(0)}`);
            }
          }
        }
      }
    }
  });

  it('an ant at the door when motion is turned off still goes on down', () => {
    const game = L.createGame({ view: WIDE, random: seeded(2) });
    game.drop(300);
    const nearly = () => game.state.ants.find((a) => a.job === 'carry' && L.place(a.side, a.s).y > 26.3 && L.place(a.side, a.s).y < 27);
    for (let i = 0; i < 60 * 30 && !nearly(); i += 1) game.tick(1 / 120);
    const ant = nearly();
    assert.ok(ant, 'no ant came to the door');
    game.setStill(true);
    for (let i = 0; i < 60 * 8; i += 1) game.tick(1 / 60);
    assert.equal(ant.job, 'below', `it is still in the tunnel, going ${ant.pace.toFixed(2)} a second`);
  });

  it('a turning ant narrows and widens, and a lifted seed rises, both without leaving their range', () => {
    const game = L.createGame({ view: WIDE, random: seeded(9) });
    for (const x of [240, 430, 620]) game.drop(x);
    let narrow = 1;
    let lifts = 0;
    for (let i = 0; i < 60 * 30; i += 1) {
      game.tick(1 / 60);
      for (const ant of game.state.ants) {
        const [w, up] = [L.width(ant), L.lifted(ant)];
        assert.ok(Math.abs(w) <= 1 && up >= 0 && up <= 1);
        narrow = Math.min(narrow, Math.abs(w));
        if (up > 0 && up < 1) lifts += 1;
      }
    }
    assert.ok(narrow < 0.4, 'no ant was seen turning');
    assert.ok(lifts > 5, 'no seed was seen rising');
  });
});

describe('W67 files (no browser)', () => {
  it('every ink the art asks for has a colour in all four moods, and no mood has one too many', async () => {
    const art = await moduleFrom('art.js');
    const inks = new Set([...art.FARM, ...Object.values(art.SEEDS).flat()].map(([name]) => name));
    for (const [, name] of read('scene.js').matchAll(/ink\('([a-z-]+)'\)/g)) inks.add(name);
    for (const name of ['ant', 'ant-light', 'rim']) inks.add(name);
    const css = read('game.css');
    for (const mood of MOODS) {
      const block = new RegExp(`\\[data-mood="${mood}"\\] \\{([^}]+)\\}`).exec(css)?.[1] ?? '';
      const names = [...block.matchAll(/--agf-([a-z-]+): #[0-9A-F]{6}/g)].map((m) => m[1]);
      assert.deepEqual(names.sort(), [...inks].sort(), mood);
    }
  });

  it('the game weighs little: 40 KB of code and styles, 62 KB of drawing, 85 KB for a picture', (t) => {
    const size = (file) => fs.statSync(file).size;
    const code = ['logic.js', 'scene.js', 'game.js', 'game.css'].reduce((sum, f) => sum + size(path.join(DIR, f)), 0);
    t.diagnostic(`code ${code}, art ${size(path.join(DIR, 'art.js'))}`);
    assert.ok(code < 40000, `code: ${code}`);
    assert.ok(size(path.join(DIR, 'art.js')) < 62000);
    for (const mood of MOODS) {
      for (const tall of ['', '-tall']) assert.ok(size(path.join(PAGE, 'images', `feed-${mood}${tall}.webp`)) < 85000, mood + tall);
    }
  });

  it('nothing in the game points at how or where the app is built', () => {
    for (const file of fs.readdirSync(DIR)) assert.doesNotMatch(read(file), /ant\s?farm|\.swift|\.usd|\/Users\/|\/Volumes\/|sourceMappingURL/i, file);
  });
});

/* ---------- the page ---------- */

describe('W67 page (Playwright)', () => {
  let site;
  let browser;
  // Safari is what an iPhone visitor has, and it differs where it matters
  // here: it remembers a module that failed to load.
  let safari;

  before(async () => {
    site = await start();
    [browser, safari] = await Promise.all([
      launch({ timeout: 120000 }),
      webkit.launch({ headless: true, timeout: 120000 }),
    ]);
  });

  after(async () => {
    await Promise.allSettled([browser?.close(), safari?.close()]);
    await stop(site);
  });

  /** An Ant Garden page at `hour` whose clock only moves when told to. */
  async function open(t, { viewport = { width: 1280, height: 900 }, query = '', hour = 12, engine = browser, ...options } = {}) {
    const handle = await newPage(engine, site.url, { viewport, timezoneId: 'UTC', ...options });
    const { context, page } = handle;
    t.after(() => context.close());
    context.setDefaultTimeout(60000);
    const requests = [];
    page.on('request', (r) => requests.push(r.url()));
    await context.addInitScript(() => {
      let x = 7;
      Math.random = () => { x = (x * 48271) % 2147483647; return x / 2147483647; };
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await page.clock.install({ time: Date.UTC(2026, 0, 5, hour, 0) });
    await page.goto(`${site.url}/ant-garden/index.html${query}`, { waitUntil: 'load' });
    await page.clock.pauseAt(Date.UTC(2026, 0, 5, hour, 10));
    assert.equal(await page.locator('#feed-the-colony').count(), 1, 'there is no Feed the Colony card on the page');
    await page.evaluate(() => {
      window.__said = [];
      const status = document.querySelector('.agf-line');
      new MutationObserver(() => {
        if (status.textContent) window.__said.push(status.textContent);
      }).observe(status, { childList: true, characterData: true, subtree: true });
    });
    return { ...handle, requests };
  }

  const playButton = (page) => page.locator('[data-agf-play]');
  const dropButton = (page) => page.locator('.agf-drop');
  /** Playwright's own click waits for the button to finish lifting under the
      pointer, and scrolls the page about while it waits. */
  const drop = (page) => dropButton(page).evaluate((el) => el.click());
  const focused = (page) => page.evaluate(() => document.activeElement?.textContent.trim() || document.activeElement?.tagName);
  const focusOn = (page, text) =>
    page.waitForFunction((want) => document.activeElement?.textContent.trim() === want, text, { polling: 50 });
  const play = async (page) => {
    await playButton(page).click();
    await focusOn(page, 'Drop a seed');
  };
  const said = (page) => page.evaluate(() => window.__said);
  const tick = (page, seconds) => page.clock.runFor(Math.round(seconds * 1000));
  /** The same time in frames a fifth of a second long: ten times quicker to run. */
  const skip = async (page, seconds) => {
    for (let i = 0; i < seconds * 5; i += 1) await page.clock.fastForward(200);
  };
  /** Run the clock until the status line has said `text` `times` times. */
  async function until(page, text, times = 1, limit = 60) {
    for (let i = 0; i < limit * 5; i += 1) {
      if ((await said(page)).filter((line) => line === text).length >= times) return;
      await page.clock.fastForward(200);
    }
    const clockState = await page.locator('.agf').getAttribute('data-clock');
    assert.fail(`never said "${text}" ${times} times, clock ${clockState}; said:\n  ${(await said(page)).join('\n  ')}`);
  }
  const finish = async (page) => {
    for (let i = 0; i < 3; i += 1) await drop(page);
    await until(page, OVER);
  };
  /** Tap the garden at a fraction of its width. */
  const tap = async (page, across, down = 0.4) => {
    const box = await page.locator('.agf-stage').boundingBox();
    await page.locator('.agf-stage').click({ position: { x: box.width * across, y: box.height * down } });
  };
  /** Everything scene.js has drawn. */
  const picture = (page) =>
    page.evaluate(() => [...document.querySelectorAll('.agf-stage svg:last-of-type > g use, .agf-stage svg:last-of-type > g > g')]
      .map((el) => `${el.getAttribute('transform')} ${el.getAttribute('href')} ${el.getAttribute('visibility')}`).join('\n'));
  /** Animations and transitions in the card longer than the 0.01 ms Reduce Motion leaves. */
  const moving = (page) =>
    page.evaluate(() =>
      document.querySelector('.agf').getAnimations({ subtree: true })
        .filter((a) => a.effect.getComputedTiming().endTime > 1)
        .map((a) => `${a.animationName || a.transitionProperty} on ${a.effect.target.getAttribute('class')}`));
  /** axe waits on timers, which the paused clock holds: nudge it along. */
  async function pumped(page, work) {
    let done = false;
    const result = work.finally(() => { done = true; });
    for (let i = 0; !done && i < 5000; i += 1) await page.clock.runFor(1);
    assert.ok(done, 'axe never finished');
    return result;
  }
  const settled = (page) =>
    page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'), null, { polling: 50 });

  /* ---- before Play ---- */

  it('before Play the page asks for none of the game\'s files and nothing starts', async (t) => {
    for (const query of ['', '?static=1']) {
      const { page, requests } = await open(t, { query });
      await page.locator('#feed-the-colony').scrollIntoViewIfNeeded();
      await playButton(page).hover();
      await tick(page, 3);
      await page.waitForLoadState('networkidle');
      assert.deepEqual(requests.filter((u) => u.includes('/feed/')), [], `${query}: the game was fetched early`);
      assert.equal(await page.locator('.agf-stage svg').count(), 0);
      assert.equal(await playButton(page).textContent(), 'Play');
      assert.ok(await playButton(page).isVisible());
    }
  });

  for (const [width, height, file, natural] of [
    [375, 812, 'feed-day-tall.webp', 750],
    [1280, 812, 'feed-day.webp', 1680],
    [667, 375, 'feed-day.webp', 1680], // a phone held sideways
  ]) {
    it(`with JavaScript off the card reads complete and shows no control, ${width}x${height}`, async (t) => {
      const handle = await newPage(browser, site.url, { viewport: { width, height }, javaScriptEnabled: false });
      t.after(() => handle.context.close());
      const { page } = handle;
      await page.goto(`${site.url}/ant-garden/index.html`, { waitUntil: 'load' });
      const section = page.locator('#feed');
      await section.locator('.agf').scrollIntoViewIfNeeded();
      assert.equal(
        (await section.innerText()).replace(/\s+/g, ' ').trim(),
        'Feed the colony. Drop a seed on the sand. The ants find it and carry it home.',
      );
      assert.equal(await section.locator('button:visible, a:visible, .chip:visible').count(), 0);
      await page.waitForFunction(
        (want) => {
          const img = document.querySelector('#feed img');
          return img.naturalWidth === want.natural && img.currentSrc.endsWith(`/images/${want.file}`);
        },
        { file, natural },
      );
      const shape = await section.locator('.agf-poster img').evaluate((el) => el.clientWidth / el.clientHeight);
      assert.ok(Math.abs(shape - (natural === 750 ? 4 / 5 : 3 / 2)) < 0.02, `picture shape ${shape}`);
    });
  }

  it('the garden keeps the visitor\'s hours, before Play and in the game', async (t) => {
    const night = 'rgb(251, 217, 133)';
    for (const [hour, mood, sand] of [
      [4, 'night', night], [5, 'dusk', null], [6, 'dusk', null], [7, 'day', 'rgb(248, 238, 210)'], [17, 'day', null],
      [18, 'dusk', 'rgb(236, 188, 146)'], [20, 'dusk', null], [21, 'night', null],
    ]) {
      const { page } = await open(t, { hour });
      assert.equal(await page.locator('.agf').getAttribute('data-mood'), mood, `at ${hour}:10`);
      assert.equal(await page.locator('.agf-poster img').getAttribute('src'), `images/feed-${mood}.webp`);
      assert.equal(await page.locator('.agf-poster source').getAttribute('srcset'), `images/feed-${mood}-tall.webp`);
      if (!sand) continue;
      await play(page);
      assert.equal(await page.locator('.agf-stage').evaluate((el) => getComputedStyle(el).backgroundColor), sand);
    }
  });

  it('Increase Contrast has colours and a picture of its own, at any hour', async (t) => {
    const { page } = await open(t, { hour: 23, contrast: 'more' });
    assert.equal(await page.locator('.agf').getAttribute('data-mood'), 'contrast');
    assert.equal(await page.locator('.agf-poster img').getAttribute('src'), 'images/feed-contrast.webp');
    await play(page);
    await page.emulateMedia({ contrast: 'no-preference' });
    await page.waitForFunction(() => document.querySelector('.agf').dataset.mood === 'night', null, { polling: 50 });
  });

  /* ---- whole games ---- */

  it('a whole game by tapping the sand, one seed at a time, says what happens', async (t) => {
    const { page, errors } = await open(t);
    await play(page);
    assert.deepEqual(await said(page), []);
    assert.equal(await page.locator('.agf-ants > g').count(), 7);
    assert.equal(await page.locator('.agf-home > use').count(), 3);
    assert.equal(await page.getByRole('img', { name: /A red barn, a silo and a farmhouse/ }).count(), 1);
    for (const [i, across] of [0.2, 0.8, 0.35].entries()) {
      await tap(page, across);
      assert.equal(await page.locator('.agf-seeds > use').count(), 1);
      await until(page, i < 2 ? HOME : OVER, i < 2 ? i + 1 : 1);
      if (i < 2) await skip(page, 1.6);
    }
    // The last seed's homecoming is the ending.
    assert.deepEqual(await said(page), [...[0, 1, 2].flatMap((i) => [DROPPED[i], FOUND, CARRY, HOME]).slice(0, -1), OVER]);
    assert.equal(await page.locator('.agf-end h3').textContent(), 'Three seeds, carried home.');
    assert.equal(await page.locator('.agf-end .status').textContent(), 'Coming soon to iPhone, iPad and Mac.');
    assert.deepEqual(await page.locator('.agf-end button').allTextContents(), ['Drop more seeds', 'Done']);
    assert.equal(await page.locator('.agf-end a').count(), 0, 'there is nothing to link to before launch');
    assert.equal(await focused(page), 'Drop more seeds');
    await page.locator('.agf-done').click();
    assert.equal(await page.locator('.agf-stage svg, .agf-row, .agf-end').count(), 0);
    assert.ok(await page.locator('.agf-poster').isVisible());
    assert.equal(await focused(page), 'Play');
    assert.equal(await page.locator('.agf-line').textContent(), '');
    assert.deepEqual(errors, []);
  });

  it('a whole game by keyboard alone', async (t) => {
    const { page, errors } = await open(t);
    // The top bar has a link called Play too.
    const onPlay = () => page.evaluate(() => document.activeElement.matches('[data-agf-play]'));
    for (let i = 0; i < 80 && !(await onPlay()); i += 1) await page.keyboard.press('Tab');
    assert.ok(await onPlay(), 'Tab never reached Play');
    await page.keyboard.press('Enter');
    await focusOn(page, 'Drop a seed');
    const ring = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.equal(await ring(), 'solid');
    for (const [i, key] of ['Enter', 'Space', 'Enter'].entries()) {
      await page.keyboard.press(key);
      assert.equal((await said(page)).at(-1), DROPPED[i]);
      await tick(page, 1);
    }
    assert.equal(await dropButton(page).getAttribute('aria-disabled'), 'true');
    assert.equal(await focused(page), 'Drop a seed', 'the button lost focus with its last seed');
    const heard = (await said(page)).length;
    await page.keyboard.press('Enter');
    assert.equal((await said(page)).length, heard, 'a fourth seed was dropped');
    await until(page, OVER);
    assert.equal(await focused(page), 'Drop more seeds');
    assert.equal(await ring(), 'solid');
    await page.keyboard.press('Enter');
    assert.equal(await focused(page), 'Drop a seed');
    assert.equal(await dropButton(page).getAttribute('aria-disabled'), null);
    assert.equal(await page.locator('.agf-end').count(), 0);
    await page.keyboard.press('Enter');
    assert.equal((await said(page)).at(-1), DROPPED[0]);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.agf-stage svg').count(), 0);
    assert.equal(await focused(page), 'Play');
    assert.deepEqual(errors, []);
  });

  it('with several seeds out the lines say "a seed", and each can be read before the next', async (t) => {
    const { page } = await open(t);
    await play(page);
    await page.evaluate(() => {
      window.__times = [];
      new MutationObserver(() => window.__times.push(performance.now())).observe(document.querySelector('.agf-line'), { childList: true });
    });
    await finish(page);
    const lines = await said(page);
    assert.deepEqual(lines.slice(0, 3), DROPPED);
    assert.equal(lines.at(-1), OVER);
    const allowed = ['An ant has found a seed.', 'An ant is bringing a seed back to the nest.', 'A seed is home.', FOUND, CARRY, HOME];
    for (const line of lines.slice(3, -1)) assert.ok(allowed.includes(line), line);
    assert.ok(lines.some((line) => line.startsWith('An ant has found a seed')));
    const times = await page.evaluate(() => window.__times);
    for (let i = 3; i < times.length - 1; i += 1) assert.ok(times[i] - times[i - 1] >= 1350, `"${lines[i - 1]}" was up for ${times[i] - times[i - 1]} ms`);
  });

  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
    it(`a seed lands under the tap at ${viewport.width}px`, async (t) => {
      const { page } = await open(t, { viewport });
      await play(page);
      for (const across of [0.2, 0.85]) {
        await tap(page, across, across);
        await tick(page, 0.1);
        const off = await page.evaluate((f) => {
          const stage = document.querySelector('.agf-stage').getBoundingClientRect();
          const seed = [...document.querySelectorAll('.agf-seeds > use')].at(-1).getBoundingClientRect();
          return seed.left + seed.width / 2 - (stage.left + stage.width * f);
        }, across);
        assert.ok(Math.abs(off) < 12, `${off}px from the tap at ${across}`);
      }
    });
  }

  it('focus has moved before the last line is said, so a screen reader is not cut off', async (t) => {
    const { page } = await open(t);
    await page.evaluate(() => {
      window.__focusWhenSaid = [];
      const status = document.querySelector('.agf-line');
      const { get, set } = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
      Object.defineProperty(status, 'textContent', {
        configurable: true,
        get,
        set(v) {
          if (v) window.__focusWhenSaid.push(`${v.split('.')[0]}: ${document.activeElement.innerText.trim()}`);
          set.call(this, v);
        },
      });
    });
    await play(page);
    await finish(page);
    const ends = (await page.evaluate(() => window.__focusWhenSaid)).filter((line) => line.startsWith('Three seeds'));
    assert.deepEqual(ends, ['Three seeds, carried home: Drop more seeds']);
  });

  it('a visitor who has moved to another control is not pulled back when the last seed is home', async (t) => {
    const { page } = await open(t);
    await play(page);
    for (let i = 0; i < 3; i += 1) await drop(page);
    await page.locator('.mast a').first().evaluate((el) => el.focus({ preventScroll: true }));
    const was = await focused(page);
    await until(page, OVER);
    assert.equal(await focused(page), was);
    assert.ok(await page.locator('.agf-again').count());
  });

  /* ---- opening and closing ---- */

  it('a held-down key drops nothing, and does not start a second game', async (t) => {
    const { page } = await open(t);
    await playButton(page).focus();
    await page.keyboard.down('Enter');
    await focusOn(page, 'Drop a seed');
    await page.keyboard.down('Enter'); // the key is still held: this is a repeat
    await page.keyboard.up('Enter');
    assert.deepEqual(await said(page), []);
    await finish(page);
    await page.locator('.agf-done').focus();
    await page.keyboard.down('Enter');
    assert.equal(await focused(page), 'Play');
    await page.keyboard.down('Enter'); // still held
    await page.keyboard.up('Enter');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.agf-stage svg').count(), 0);
  });

  it('the second tap of a double tap on Done does not start another game', async (t) => {
    const { page } = await open(t);
    await play(page);
    await finish(page);
    await page.evaluate(() => {
      document.querySelector('.agf-done').click();
      document.querySelector('[data-agf-play]').click();
    });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.agf-stage svg').count(), 0);
    await tick(page, 1);
    await play(page);
  });

  it('two presses start one game, and open-close-open keeps one set of listeners', async (t) => {
    const { page, errors } = await open(t);
    await page.evaluate(() => {
      const button = document.querySelector('[data-agf-play]');
      button.click();
      button.click();
    });
    await focusOn(page, 'Drop a seed');
    for (let i = 0; i < 3; i += 1) {
      assert.equal(await page.locator('.agf-stage svg').count(), 2);
      assert.equal(await page.locator('.agf-row').count(), 1);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.agf-stage svg, .agf-row').count(), 0);
      await play(page);
    }
    await tap(page, 0.3);
    assert.deepEqual(await said(page), [DROPPED[0]], 'one tap, one seed');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__said = []; });
    await tap(page, 0.3); // the closed picture is only a picture
    await tick(page, 20);
    assert.deepEqual(await said(page), [], 'the closed game is still running');
    assert.deepEqual(errors, []);
  });

  it('Escape pressed while reading further down leaves the game alone', async (t) => {
    const { page } = await open(t);
    await play(page);
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }); });
    await page.waitForFunction(() => document.querySelector('.agf').dataset.clock === 'stopped', null, { polling: 50 });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.agf-stage svg').count(), 2);
  });

  const LEFT = {
    'scrolled to the top': () => { document.activeElement.blur(); window.scrollTo({ top: 0, behavior: 'instant' }); },
    'moved to a link in the bar': () => document.querySelector('.mast a').focus({ preventScroll: true }),
  };
  for (const [way, leave] of Object.entries(LEFT)) {
    it(`a visitor who has ${way} is not pulled back by a slow load`, async (t) => {
      const { context, page } = await open(t);
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await context.route(/feed\/game\.js/, async (r) => { await held; await r.fallback(); });
      // Playwright's own click can scroll the card away before it presses.
      await playButton(page).evaluate((el) => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        el.focus({ preventScroll: true });
        el.click();
      });
      await page.evaluate(leave);
      const where = () => page.evaluate(() => [Math.round(scrollY), document.activeElement.outerHTML.slice(0, 60)]);
      const was = await where();
      await tick(page, 1.1);
      assert.equal(await page.locator('.agf-line').textContent(), LOADING);
      release();
      // The same address is the same module: this is over when the page's own request is.
      await page.evaluate(() => import('/ant-garden/feed/game.js'));
      await page.waitForFunction(() => document.querySelector('link[href="feed/game.css"]')?.sheet, null, { polling: 50 });
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.agf-stage svg').count(), 0);
      assert.equal(await page.locator('.agf-line').textContent(), '', 'the loading line stayed');
      assert.deepEqual(await where(), was);
      await play(page); // and Play still works
    });
  }

  for (const width of [320, 1280]) {
    it(`a slow load says so after a second, moves nothing, and stops saying it when the game opens, ${width}px`, async (t) => {
      const { context, page } = await open(t, { viewport: { width, height: 900 } });
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await context.route(/feed\/game\.js/, async (r) => { await held; await r.fallback(); });
      const height = () => page.locator('.agf').evaluate((el) => Math.round(el.getBoundingClientRect().height * 10) / 10);
      const line = () => page.locator('.agf-line').textContent();
      const closed = await height();
      await playButton(page).click();
      await tick(page, 0.9);
      assert.equal(await line(), '');
      await tick(page, 0.2);
      assert.equal(await line(), LOADING);
      assert.equal(await height(), closed);
      release();
      await focusOn(page, 'Drop a seed');
      assert.equal(await line(), '');
    });
  }

  it('a quick load never says it is loading', async (t) => {
    const { page } = await open(t);
    await play(page);
    await tick(page, 2);
    assert.ok(!(await said(page)).includes(LOADING));
  });

  it('the button is plainly out of use with no seeds left: it does not lift under the pointer', async (t) => {
    const { page } = await open(t);
    await play(page);
    for (let i = 0; i < 3; i += 1) await drop(page);
    await dropButton(page).hover({ force: true });
    await page.waitForFunction(() => document.querySelector('.agf-drop').getAnimations().length === 0, null, { polling: 50 });
    assert.equal(await dropButton(page).evaluate((el) => getComputedStyle(el).transform), 'none');
  });

  it('a fault while opening leaves the card as it was', async (t) => {
    const { context, page } = await open(t);
    await context.route('**/feed/logic.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('export function createGame(', "export function createGame() { throw new Error('broken'); }\nfunction unused(") });
    });
    await playButton(page).click();
    await page.waitForFunction((text) => document.querySelector('.agf-line').textContent === text, FAILED, { polling: 50 });
    assert.ok(await playButton(page).isVisible());
    assert.ok(await page.locator('.agf-poster').isVisible());
  });

  it('a load that never ends says so, and a second try asks again', async (t) => {
    const { context, page } = await open(t);
    await context.route(/feed\/game\.js$/, () => {});
    await playButton(page).click();
    await tick(page, 21);
    await page.waitForFunction((text) => document.querySelector('.agf-line').textContent === text, FAILED, { polling: 50 });
    await play(page);
    assert.equal(await page.locator('.agf-line').textContent(), '');
  });

  const FILES = ['game.js', 'logic.js', 'scene.js', 'art.js', 'game.css'];
  for (const [engine, file] of ['Chromium', 'WebKit'].flatMap((e) => FILES.map((f) => [e, f]))) {
    it(`a failed load of ${file} puts the card back and lets the player try again, ${engine}`, async (t) => {
      const { context, page } = await open(t, engine === 'WebKit' ? { engine: safari } : {});
      const pattern = `**/feed/${file}*`;
      await context.route(pattern, (route) => route.abort());
      // Twice over: the second failure must not poison the third try.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await playButton(page).click();
        await page.waitForFunction((text) => document.querySelector('.agf-line').textContent === text, FAILED, { polling: 50 });
        assert.equal(await page.locator('.agf-stage svg, .agf-row').count(), 0);
        assert.ok(await page.locator('.agf-poster').isVisible());
        assert.ok(await playButton(page).isVisible());
      }
      await context.unroute(pattern);
      await play(page);
      await drop(page);
      assert.equal(await page.locator('.agf-line').textContent(), DROPPED[0]);
      assert.equal(await page.locator('.agf-stage svg').first().evaluate((el) => getComputedStyle(el).position), 'absolute');
    });
  }

  /* ---- the clock stops when the garden cannot be seen ---- */

  const setVisibility = (page, value) =>
    page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);
  const clock = (page, state) =>
    page.waitForFunction((want) => document.querySelector('.agf').dataset.clock === want, state, { polling: 50 });

  it('a hidden page or a garden off screen stands still, and goes on where it was', async (t) => {
    const { page } = await open(t);
    await play(page);
    await drop(page);
    await tick(page, 1);
    const hide = {
      hidden: [() => setVisibility(page, 'hidden'), () => setVisibility(page, 'visible')],
      'off screen': [
        () => page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })),
        () => page.evaluate(() => document.querySelector('.agf-stage').scrollIntoView({ block: 'center', behavior: 'instant' })),
      ],
    };
    for (const [how, [away, back]] of Object.entries(hide)) {
      await away();
      await clock(page, 'stopped');
      const was = await picture(page);
      await tick(page, 30);
      assert.equal(await picture(page), was, how);
      await back();
      await clock(page, 'running');
      await tick(page, 0.3);
      assert.notEqual(await picture(page), was, `${how}: it did not go on`);
      assert.deepEqual(await said(page), [DROPPED[0]], `${how}: the time away was counted`);
    }
    await until(page, HOME);
  });

  /* ---- motion off ---- */

  /** The picture may change only when something has happened. */
  async function stillGame(page) {
    for (let i = 0; i < 200; i += 1) {
      const [was, heard] = [await picture(page), (await said(page)).length];
      await tick(page, 0.1);
      const now = await picture(page);
      const after = await page.evaluate(() => [window.__said.length, document.querySelectorAll('.agf-end').length]);
      if (now !== was) assert.ok(after[0] > heard, `the picture changed and nothing was said, after "${(await said(page)).at(-1)}"`);
      assert.deepEqual(await moving(page), []);
      if (after[1]) return;
    }
    assert.fail('the game never ended');
  }

  it('under Reduce Motion the whole game is still pictures, one for each thing that happens', async (t) => {
    const { page, errors } = await open(t, { reducedMotion: 'reduce' });
    await play(page);
    const pictures = new Set([await picture(page)]);
    await skip(page, 5);
    assert.equal(await picture(page), [...pictures][0], 'it moves with nothing happening');
    await drop(page);
    await tick(page, 0.1);
    for (const line of [DROPPED[0], FOUND, CARRY, HOME]) {
      await until(page, line);
      pictures.add(await picture(page));
    }
    assert.equal(pictures.size, 5, 'two moments share a picture');
    await skip(page, 2);
    await drop(page);
    await until(page, HOME, 2);
    await skip(page, 2);
    await drop(page);
    await stillGame(page);
    assert.deepEqual(errors, []);
  });

  for (const [how, off, on] of [
    ['Pause', (page) => page.locator('header.mast [data-motion-toggle]').click(), (page) => page.locator('header.mast [data-motion-toggle]').click()],
    ['Reduce Motion', (page) => page.emulateMedia({ reducedMotion: 'reduce' }), (page) => page.emulateMedia({ reducedMotion: 'no-preference' })],
  ]) {
    it(`${how} in the middle of a carry stills the garden and keeps the seed`, async (t) => {
      const { page } = await open(t);
      await play(page);
      await tap(page, 0.12);
      await until(page, CARRY);
      await tick(page, 0.5);
      await off(page);
      await page.waitForFunction(() => document.documentElement.dataset.motion !== 'full', null, { polling: 50 });
      // The top bar may have scrolled the garden away: its clock stops, as it should.
      const back = async () => {
        await page.locator('.agf-drop').scrollIntoViewIfNeeded();
        await clock(page, 'running');
      };
      await back();
      const was = await picture(page);
      await tick(page, 0.6);
      assert.equal(await picture(page), was, 'it is still moving');
      await until(page, HOME, 1, 6);
      await on(page);
      await page.waitForFunction(() => document.documentElement.dataset.motion === 'full', null, { polling: 50 });
      await back();
      const before = await picture(page);
      await tick(page, 0.5);
      assert.notEqual(await picture(page), before, 'it did not start again');
      await tap(page, 0.8);
      await tap(page, 0.3);
      await until(page, OVER);
    });
  }

  /* ---- axe, reflow, targets ---- */

  it('axe finds nothing: closed, playing, out of seeds and ended, in the four moods', async (t) => {
    const { page } = await open(t, { reducedMotion: 'reduce' });
    await injectAxe(page);
    const clean = async (label) => {
      for (const mood of MOODS) {
        await page.evaluate((m) => { document.querySelector('.agf').dataset.mood = m; }, mood);
        await settled(page);
        const { violations } = await pumped(page, page.evaluate(
          (tags) => window.axe.run('#feed', { runOnly: { type: 'tag', values: tags } }), AXE_TAGS));
        assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), [], `${label}, ${mood}`);
      }
    };
    await page.locator('#feed-the-colony').scrollIntoViewIfNeeded();
    await clean('closed');
    await play(page);
    await clean('playing');
    for (let i = 0; i < 3; i += 1) await drop(page);
    await clean('out of seeds');
    await until(page, OVER);
    await clean('ended');
    const whole = await pumped(page, runAxe(page, AXE_TAGS));
    assert.deepEqual(whole.violations.map((v) => v.id), [], 'the whole page with the ending showing');
  });

  const layout = (page) =>
    page.evaluate(() => {
      const card = document.querySelector('.agf');
      const box = card.getBoundingClientRect();
      const shown = [...card.querySelectorAll('.agf-panel *')].filter((el) => el.checkVisibility() && !el.closest('.visually-hidden'));
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        outside: shown.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1);
        }).map((el) => el.className || el.tagName),
        small: shown.filter((el) => el.matches('button, a') && (el.offsetWidth < 44 || el.offsetHeight < 44)).map((el) => el.textContent),
        height: card.offsetHeight,
        stage: document.querySelector('.agf-stage').offsetHeight,
      };
    });

  for (const [width, scale] of [[320, 1], [375, 1], [430, 1], [560, 1], [820, 1], [1280, 1], [375, 2]]) {
    it(`no overflow, 44px controls and a steady card at ${width}px${scale === 2 ? ' with 200% text' : ''}`, async (t) => {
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
      await check('open');
      for (const [i, line] of DROPPED.entries()) {
        await drop(page);
        await check(line);
        for (const after of i < 2 ? [CARRY, HOME] : [CARRY]) {
          await until(page, after, i + 1);
          await check(`${after} ${i + 1}`);
        }
        await skip(page, 2);
      }
      await until(page, OVER);
      await check('ended');
      // Linux draws each letter up to half a pixel wider. On Linux itself 'ended' has measured the real ones.
      if (scale === 1 && process.platform !== 'linux') {
        const wider = await page.addStyleTag({ content: '.agf-end * { letter-spacing: 0.5px !important; }' });
        await check('ended, in wider letters');
        await wider.evaluate((el) => el.remove());
      }
      await page.locator('.agf-again').click();
      // The longest line there is, which one seed at a time never says.
      await page.evaluate(() => { document.querySelector('.agf-line').textContent = 'An ant is bringing a seed back to the nest.'; });
      await check('the longest line');
      await page.keyboard.press('Escape');
      await check('closed again');
      assert.equal(new Set(Object.values(seen).map((l) => l.stage)).size, 1, 'the picture changed height');
      if (scale === 1) {
        const heights = Object.fromEntries(Object.entries(seen).map(([k, l]) => [k, l.height]));
        assert.equal(new Set(Object.values(heights)).size, 1, `the card changed height: ${JSON.stringify(heights)}`);
      }
    });
  }

  for (const [width, height, what] of [[375, 667, 'a small iPhone'], [844, 390, 'an iPhone held sideways'], [1280, 640, 'a short laptop window'], [1024, 768, 'an iPad']]) {
    it(`Play brings the garden and its button into view together on ${what}`, async (t) => {
      const { page } = await open(t, { viewport: { width, height } });
      await playButton(page).scrollIntoViewIfNeeded();
      await play(page);
      const seen = await page.evaluate(() => {
        const [stage, button] = ['.agf-stage', '.agf-drop'].map((s) => document.querySelector(s).getBoundingClientRect());
        const bar = document.querySelector('header.mast').getBoundingClientRect();
        return { top: stage.top, bottom: button.bottom, height: innerHeight, bar: getComputedStyle(document.querySelector('header.mast')).position === 'fixed' ? bar.bottom : 0 };
      });
      assert.ok(seen.bottom <= seen.height + 1, `the button ends at ${seen.bottom} of ${seen.height}`);
      assert.ok(seen.top >= -1, `the garden starts at ${seen.top}`);
    });
  }

  it('turning the phone in the middle of a game keeps it going', async (t) => {
    const { page, errors } = await open(t, { viewport: { width: 844, height: 390 } });
    await play(page);
    await tap(page, 0.05);
    await tick(page, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.agf-stage').scrollIntoViewIfNeeded();
    await clock(page, 'running');
    await until(page, HOME);
    await tap(page, 0.1);
    await tap(page, 0.9);
    await until(page, OVER);
    assert.deepEqual(errors, []);
  });

  /* ---- nothing left behind ---- */

  it('a whole game raises no error, stores nothing and asks no one else', async (t) => {
    const { page, errors, requests } = await open(t);
    await page.locator('#feed-the-colony').scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    const storage = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
    const [stored, asked] = [await storage(), requests.length];
    await play(page);
    await finish(page);
    await page.keyboard.press('Escape');
    assert.equal(await storage(), stored);
    const after = requests.slice(asked); // pictures further down the page may still be coming
    assert.deepEqual(after.filter((u) => !u.startsWith(`${site.url}/ant-garden/`)), []);
    assert.deepEqual(
      after.filter((u) => u.includes('/feed/')).map((u) => u.split('/feed/')[1]).sort(),
      ['art.js', 'game.css', 'game.js', 'logic.js', 'scene.js'],
    );
    assert.deepEqual(await page.evaluate(() => window.__csp), []);
    assert.deepEqual(errors, []);
  });

  it('a whole game in WebKit raises no page error', async (t) => {
    const { page, pageErrors } = await open(t, { engine: safari, viewport: { width: 390, height: 844 } });
    await play(page);
    await tap(page, 0.2);
    await tap(page, 0.8);
    await drop(page);
    await until(page, OVER);
    assert.equal(await page.locator('.agf-end h3').textContent(), 'Three seeds, carried home.');
    assert.deepEqual(pageErrors, []);
  });
});
