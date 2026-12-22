'use strict';
/* w56.test.js — the Pomeranian on her planet in the home page's header, in
   Chromium and WebKit: she is there without JavaScript and never takes a
   click, a tab stop or a word of the page; she covers no headline,
   introduction or door at any width or at 200% text; the door pointed at,
   focused or pressed lights its moon and turns her head; and Pause, Reduce
   Motion and ?static=1 leave a still picture. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require('playwright');
const { start, stop, ROOT } = require('./lib/server');
const { launch, newPage, injectAxe, runAxe, AXE_TAGS } = require('./lib/browser');

const DOORS = ['play', 'tools', 'social'];
const WIDTHS = [320, 375, 768, 820, 900, 901, 960, 1024, 1060, 1280, 1440, 1920];
/** Where larger text leaves no room for her. Every other tested width shows her. */
const HIDDEN = {
  125: [320, 375, 390, 400, 901, 912],
  150: [320, 375, 390, 400, 901, 912, 960, 1024, 1060],
  175: [320, 375, 390, 400, 901, 912, 960, 1024, 1060, 1100],
  200: [320, 375, 390, 400, 901, 912, 960, 1024, 1060, 1100, 1280, 1440, 1920],
};
const size = (width) => ({ width, height: width <= 480 ? 812 : width <= 900 ? 1000 : 800 });

/** Resolves once nothing inside the scene is mid-transition. */
const settled = (page) => page.waitForFunction(
  () => document.getAnimations().every((a) => !(a instanceof CSSTransition)
    || !a.effect.target.closest('.pomscene') || a.playState !== 'running'),
  null,
  { polling: 'raf', timeout: 8000 },
);

/** What the scene shows right now. */
const look = (page) => page.evaluate(() => {
  const scene = document.querySelector('.pomscene');
  const css = (el) => getComputedStyle(el);
  const anims = document.getAnimations().filter((a) => a.effect.target.closest('.pomscene'));
  return {
    head: css(scene.querySelector('.head')).transform,
    lit: ['play', 'tools', 'social'].filter((k) => {
      const moon = scene.querySelector(`.moon--${k}`);
      return parseFloat(css(moon.querySelector('.halo')).opacity) > 0.2 && css(moon).transform !== 'none';
    }),
    running: anims.filter((a) => a.playState === 'running').map((a) => a.animationName || `transition:${a.transitionProperty}`).sort(),
  };
});

/** What the Pom's box runs into: catalogue line, headline and introduction line boxes, and doors.
    The planet, its ring, the moons and a lit moon's halo must stay clear of the text too: pale and
    purple words on orange or green cannot be read. */
const collisions = (page) => page.evaluate(() => {
  const pom = document.querySelector('.pomscene .pom').getBoundingClientRect();
  if (!pom.width || !pom.height) return [];
  const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()]; };
  const hero = document.querySelector('.hero--landing');
  const boxes = [
    ...lines(hero.querySelector('.eyebrow .mono')).map((r) => ['catalogue line', r]),
    ...lines(hero.querySelector('h1')).map((r) => ['headline', r]),
    ...lines(hero.querySelector('.lede')).map((r) => ['introduction', r]),
    ...[...hero.querySelectorAll('.door')].map((d) => [d.getAttribute('href'), d.getBoundingClientRect()]),
  ];
  const out = boxes
    .filter(([, r]) => r.width && r.left < pom.right && r.right > pom.left && r.top < pom.bottom && r.bottom > pom.top)
    .map(([name, r]) => `${name} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}] / pom [${Math.round(pom.left)},${Math.round(pom.top)},${Math.round(pom.right)},${Math.round(pom.bottom)}]`);
  {
    const planet = document.querySelector('.pomscene circle[r="238"]').getBoundingClientRect();
    const [cx, cy, radius] = [planet.left + planet.width / 2, planet.top + planet.height / 2, planet.width / 2];
    // The circle runs on below the scene, where the mask cuts it off.
    const cut = document.querySelector('.pomscene').getBoundingClientRect().bottom;
    for (const [name, r] of boxes) {
      if (name.endsWith('/') || !r.width || r.top >= cut) continue; // doors: the planet tucks behind them
      if (Math.hypot(Math.max(r.left - cx, 0, cx - r.right), Math.max(r.top - cy, 0, cy - r.bottom)) < radius) out.push(`planet behind ${name}`);
    }
  }
  const scene = document.querySelector('.pomscene');
  const text = boxes.filter(([name, r]) => !name.endsWith('/') && r.width);
  for (const ring of scene.querySelectorAll('.ring')) {
    const matrix = ring.getScreenCTM();
    const length = ring.getTotalLength();
    for (let at = 0; at <= length; at += 2) {
      const p = ring.getPointAtLength(at).matrixTransform(matrix);
      for (const [name, r] of text) {
        if (p.x >= r.left - 1 && p.x <= r.right + 1 && p.y >= r.top - 1 && p.y <= r.bottom + 1) out.push(`ring behind ${name}`);
      }
    }
  }
  const reaches = (circle, r) => {
    const b = circle.getBoundingClientRect();
    return Math.hypot(Math.max(r.left - b.left - b.width / 2, 0, b.left + b.width / 2 - r.right),
      Math.max(r.top - b.top - b.height / 2, 0, b.top + b.height / 2 - r.bottom)) < b.width / 2;
  };
  for (const lit of ['play', 'tools', 'social']) {
    const moon = scene.querySelector(`.moon--${lit}`);
    moon.classList.add('on');
    for (const [name, r] of text) {
      if (reaches(moon.querySelector('.halo'), r)) out.push(`lit ${lit} halo behind ${name}`);
      const body = moon.children[1].getBoundingClientRect();
      if (body.left < r.right && body.right > r.left && body.top < r.bottom && body.bottom > r.top) out.push(`lit ${lit} moon behind ${name}`);
    }
    moon.classList.remove('on');
  }
  return [...new Set(out)];
});

describe('w56: the Pomeranian on her planet (home page)', () => {
  let site;
  before(async () => { site = await start(); });
  after(async () => { await stop(site); });

  it('the markup, stylesheet and script add less than 14 KB', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const markup = html.match(/<div class="pomscene"[\s\S]*?\n {8}<\/div>\n/);
    assert.ok(markup, 'index.html has no .pomscene block');
    const bytes = Buffer.byteLength(markup[0])
      + fs.statSync(path.join(ROOT, 'assets/css/home-pom.css')).size
      + fs.statSync(path.join(ROOT, 'assets/js/home-pom.js')).size
      + 130; // the two tags in index.html
    assert.ok(bytes < 14 * 1024, `${bytes} bytes added`);
  });

  for (const [engine, open] of [['Chromium', () => launch()], ['WebKit', () => webkit.launch()]]) {
    describe(engine, () => {
      let browser;
      before(async () => { browser = await open(); });
      after(async () => { await browser.close(); });

      /** A home page, closed afterwards, that must stay free of errors. */
      async function home(query, { init, ...options }, run) {
        const { context, page, errors } = await newPage(browser, site.url, { viewport: size(1280), ...options });
        try {
          if (init) await page.addInitScript(init);
          await page.goto(`${site.url}/index.html${query}`, { waitUntil: 'load' });
          assert.equal(await page.locator('.hero--landing .pomscene .pom').count(), 1, 'the scene is not in the header');
          await run(page);
          assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
        } finally {
          await context.close();
        }
      }
      // The script is a module: it has run once the page has loaded.
      const door = (page, k) => page.locator(`.door--${k}`);
      const leave = (page) => page.mouse.move(2, 400);
      /** Reaches a door the way a keyboard does (WebKit tabs to links only with Option). */
      async function tabTo(page, k) {
        for (let i = 0; i < 40; i++) {
          await page.keyboard.press(engine === 'WebKit' ? 'Alt+Tab' : 'Tab');
          if (await door(page, k).evaluate((d) => d === document.activeElement)) return;
        }
        assert.fail(`Tab never reached the ${k} door`);
      }
      const storedPause = () => localStorage.setItem('trp-motion', 'paused');

      it('layout: no sideways scroll, and she covers no headline, introduction or door, 320 to 1920', async () => {
        const bad = {};
        for (const width of WIDTHS) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            await page.evaluate(() => document.fonts.ready);
            const box = await page.locator('.pomscene .pom').boundingBox();
            assert.ok(box && box.width > 40, `${width}: she is not shown`);
            assert.ok(box.x >= 0 && box.x + box.width <= width, `${width}: she runs off the side`);
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width + 1, `${width}: sideways overflow`);
            const hit = await collisions(page);
            if (hit.length) bad[width] = hit;
          });
        }
        assert.deepEqual(bad, {});
      });

      // Linux draws each letter up to half a pixel wider: the glow touched the
      // headline there. On Linux itself the real letters are measured.
      const wider = process.platform === 'linux' ? '0px' : '0.5px';
      it('layout: on small phones she still covers nothing with headline letters as wide as Linux draws them', async () => {
        const bad = {};
        for (const width of [320, 330, 344, 359, 360, 375, 390]) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            await page.addStyleTag({ content: `.hero--landing h1 { letter-spacing: calc(-0.025em + ${wider}) !important; }` });
            await page.evaluate(() => document.fonts.ready);
            const hit = await collisions(page);
            if (hit.length) bad[width] = hit;
          });
        }
        assert.deepEqual(bad, {});
      });

      it('layout: at larger text, up to 200%, she covers nothing, and hides only where recorded', async () => {
        const bad = {};
        const hidden = { 125: [], 150: [], 175: [], 200: [] };
        for (const width of [...WIDTHS, 390, 400, 912, 1100].sort((x, y) => x - y)) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            for (const percent of [125, 150, 175, 200]) {
              await page.evaluate((p) => { document.documentElement.style.fontSize = `${p}%`; return document.fonts.ready; }, percent);
              if (!await page.locator('.pomscene .pom').boundingBox().then((box) => box && box.width > 0)) hidden[percent].push(width);
              const hit = await collisions(page);
              if (hit.length) bad[`${width} at ${percent}%`] = hit;
            }
          });
        }
        assert.deepEqual(bad, {});
        assert.deepEqual(hidden, HIDDEN);
      });

      it('no soft shape is cut to a straight edge: the glow, and each lit halo', async () => {
        const bad = [];
        for (const width of [320, 375, 820, 900, 901, 1280]) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            bad.push(...await page.evaluate((w) => {
              const scene = document.querySelector('.pomscene');
              const frame = scene.getBoundingClientRect();
              const out = [];
              const check = (name, el, bottom) => {
                const r = el.getBoundingClientRect();
                if (r.left < frame.left - 0.5 || r.right > frame.right + 0.5 || (bottom && r.bottom > frame.bottom + 0.5)) out.push(`${w}: ${name}`);
              };
              check('glow', scene.querySelector('circle[fill="url(#hp-glow)"]'), false); // it runs on behind the doors
              for (const k of ['play', 'tools', 'social']) {
                const moon = scene.querySelector(`.moon--${k}`);
                moon.classList.add('on');
                check(`${k} halo`, moon.querySelector('.halo'), true);
                moon.classList.remove('on');
              }
              return out;
            }, width));
          });
        }
        assert.deepEqual(bad, []);
      });

      it('a focused door has a page-coloured band round its ring, so the ring reads over the planet', async () => {
        await home('?static=1', {}, async (page) => {
          for (const k of DOORS) {
            await tabTo(page, k);
            const ring = await door(page, k).evaluate((d) => {
              const css = getComputedStyle(d);
              const shadow = css.boxShadow.match(/(rgba?\([^)]*\)) 0px 0px 0px ([\d.]+)px/);
              return {
                outline: css.outlineColor, style: css.outlineStyle,
                reach: parseFloat(css.outlineOffset) + parseFloat(css.outlineWidth),
                band: shadow && shadow[1], spread: shadow ? parseFloat(shadow[2]) : 0,
                page: getComputedStyle(document.body).backgroundColor,
              };
            });
            assert.equal(ring.style, 'solid', `${k}: no ring`);
            assert.ok(ring.spread >= ring.reach + 3, `${k}: band ${ring.spread}px, ring reaches ${ring.reach}px`);
            assert.equal(ring.band, ring.page, `${k}: the band is not the page colour`);
            const light = (c) => c.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255)
              .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
              .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
            const [hi, lo] = [light(ring.outline), light(ring.band)].sort((x, y) => y - x);
            assert.ok((hi + 0.05) / (lo + 0.05) >= 3, `${k}: ring against band`);
          }
        });
      });

      it('layout: all three moons show above the doors', async () => {
        for (const viewport of [{ width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 1280, height: 600 }, { width: 901, height: 800 }, { width: 960, height: 700 }, { width: 1024, height: 600 }, { width: 375, height: 812 }]) {
          await home('?static=1', { viewport }, async (page) => {
            await page.evaluate(() => document.fonts.ready);
            const hidden = await page.evaluate(() => {
              const top = Math.min(...[...document.querySelectorAll('.hero--landing .door')].map((d) => d.getBoundingClientRect().top));
              return [...document.querySelectorAll('.pomscene .moon')]
                .filter((m) => { const r = m.lastElementChild.getBoundingClientRect(); return r.bottom > top; })
                .map((m) => m.getAttribute('class'));
            });
            assert.deepEqual(hidden, [], `${viewport.width}x${viewport.height}: moon(s) behind the doors`);
          });
        }
      });

      it('she is decoration only: hidden from readers, no pointer, no tab stop, no text, no clashing ids', async () => {
        await home('?static=1', {}, async (page) => {
          const facts = await page.evaluate(() => {
            const scene = document.querySelector('.pomscene');
            const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
            return {
              hidden: scene.getAttribute('aria-hidden'),
              pointer: [scene, ...scene.querySelectorAll('*')].filter((e) => getComputedStyle(e).pointerEvents !== 'none').length,
              focusable: scene.querySelectorAll('a, button, input, select, textarea, [tabindex]').length,
              text: scene.textContent.trim(),
              duplicates: ids.filter((id, i) => ids.indexOf(id) !== i),
              h1: document.querySelectorAll('h1').length,
            };
          });
          assert.deepEqual(facts, { hidden: 'true', pointer: 0, focusable: 0, text: '', duplicates: [], h1: 1 });
        });
      });

      it('motion on: at rest she breathes and blinks; each door lights its own moon and turns her head; Play wags', async () => {
        await home('', {}, async (page) => {
          const rest = await look(page);
          assert.deepEqual(rest.lit, []);
          assert.deepEqual(rest.running, ['pom-blink', 'pom-breathe']);
          const heads = new Set([rest.head]);
          for (const k of DOORS) {
            await door(page, k).hover();
            await settled(page);
            const hovered = await look(page);
            assert.deepEqual(hovered.lit, [k], `hover ${k}`);
            assert.equal(hovered.running.includes('pom-wag'), k === 'play', `hover ${k}: wag`);
            assert.notEqual(hovered.head, rest.head, `hover ${k}: head`);
            heads.add(hovered.head);
            await leave(page);
            await settled(page);
            assert.deepEqual(await look(page), rest, `leaving ${k} returns her to rest`);

            await door(page, k).focus();
            await settled(page);
            assert.deepEqual(await look(page), hovered, `focus on ${k} matches hover`);
            await door(page, k).evaluate((d) => d.blur());
            await settled(page);
            assert.deepEqual(await look(page), rest, `blur from ${k} returns her to rest`);
          }
          // Play and Tools are both far enough left to share the full turn, as in the mock-up.
          assert.equal(heads.size, 3, `rest, a turn left and the turn to Social: ${[...heads]}`);
        });
      });

      it('a tap lights the moon while the finger is down, and lifting it clears it', async () => {
        await home('', { viewport: size(375), hasTouch: true }, async (page) => {
          await page.evaluate(() => {
            document.addEventListener('click', (e) => e.preventDefault(), true);
            document.querySelectorAll('.door').forEach((d) => d.addEventListener('pointerdown', () => {
              window.__down = [...document.querySelectorAll('.pomscene .moon.on')].map((m) => m.classList[1]);
            }));
          });
          for (const k of DOORS) {
            const box = await door(page, k).boundingBox();
            await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
            assert.deepEqual(await page.evaluate(() => window.__down), [`moon--${k}`], `finger down on ${k}`);
            await settled(page);
            assert.deepEqual((await look(page)).lit, [], `finger up from ${k}`);
          }
        });
      });

      it('a door focused by a mouse click lights nothing when focus comes back to it', async () => {
        await home('', {}, async (page) => {
          await page.evaluate(() => document.addEventListener('click', (e) => e.preventDefault(), true));
          await door(page, 'tools').click();
          await leave(page);
          await settled(page);
          // What returning to the tab does: the focused element gets 'focus' again.
          await door(page, 'tools').evaluate((d) => d.dispatchEvent(new FocusEvent('focus')));
          await settled(page);
          assert.deepEqual((await look(page)).lit, []);
        });
      });

      it('keyboard focus stays in charge when the mouse passes over another door and leaves', async () => {
        await home('', {}, async (page) => {
          await door(page, 'tools').focus();
          await door(page, 'play').hover();
          await settled(page);
          assert.deepEqual((await look(page)).lit, ['play']);
          await leave(page);
          await settled(page);
          assert.deepEqual((await look(page)).lit, ['tools']);
        });
      });

      for (const [name, query, options] of [['?static=1', '?static=1', {}], ['Reduce Motion', '', { reducedMotion: 'reduce' }], ['a stored pause', '', { init: storedPause }]]) {
        it(`${name}: nothing runs, her head stays put, the moon still lights`, async () => {
          await home(query, options, async (page) => {
            const rest = await look(page);
            assert.deepEqual(rest.running, []);
            for (const k of DOORS) {
              await door(page, k).hover();
              // No waiting: with motion off the change is immediate.
              assert.deepEqual(await look(page), { head: rest.head, lit: [k], running: [] }, `hover ${k}`);
              await leave(page);
              if (name === 'a stored pause') await tabTo(page, k);
              else await door(page, k).focus();
              assert.deepEqual(await look(page), { head: rest.head, lit: [k], running: [] }, `focus ${k}`);
              await door(page, k).evaluate((d) => d.blur());
              assert.deepEqual(await look(page), rest, `clear ${k}`);
            }
          });
        });
      }

      it('Pause stops her at once, and Play brings her back without a reload', async () => {
        await home('', {}, async (page) => {
          const rest = await look(page);
          await door(page, 'play').focus();
          await settled(page);
          const turned = (await look(page)).head;
          assert.notEqual(turned, rest.head);
          // Pressed by script, so the door keeps the focus and its pose.
          const press = () => page.locator('[data-motion-toggle]').evaluate((b) => b.click());
          await press();
          assert.deepEqual(await look(page), { head: rest.head, lit: ['play'], running: [] });
          await press();
          await page.waitForFunction(() => document.getAnimations().some((a) => a.animationName === 'pom-wag' && a.playState === 'running'));
          await settled(page);
          assert.equal((await look(page)).head, turned);
        });
      });

      it('a pause stored before the page opened lifts: Play, and she moves', async () => {
        await home('', { init: storedPause }, async (page) => {
          const rest = await look(page);
          assert.deepEqual(rest.running, []);
          await page.locator('[data-motion-toggle]').click();
          await page.waitForFunction(() => ['pom-blink', 'pom-breathe'].every((name) => document.getAnimations()
            .some((a) => a.animationName === name && a.playState === 'running')), null, { polling: 'raf' });
          await door(page, 'play').hover();
          await page.waitForFunction(() => document.getAnimations().some((a) => a.animationName === 'pom-wag'), null, { polling: 'raf' });
          await settled(page);
          assert.notEqual((await look(page)).head, rest.head);
        });
      });

      it('on a phone she stops once she is off screen, while the header still shows', async () => {
        await home('', { viewport: { width: 375, height: 667 } }, async (page) => {
          await page.evaluate(() => window.scrollTo({ top: document.querySelector('.pomscene').getBoundingClientRect().bottom + window.scrollY + 5, behavior: 'instant' }));
          assert.ok(await page.evaluate(() => document.querySelector('.hero--landing').getBoundingClientRect().bottom > 100), 'the header should still be on screen');
          await page.waitForFunction(() => document.getAnimations().filter((a) => a.effect.target.closest('.pomscene'))
            .every((a) => a.playState === 'paused'), null, { polling: 'raf', timeout: 8000 });
        });
      });

      it('the off-screen watch acts on its newest record', async () => {
        const init = () => {
          window.IntersectionObserver = class {
            constructor(callback) { this.callback = callback; }
            observe(el) { if (el.matches('.pomscene, .hero--landing')) window.__seen = this.callback; }
            unobserve() {}
            disconnect() {}
            takeRecords() { return []; }
          };
        };
        await home('?static=1', { init }, async (page) => {
          const off = (records) => page.evaluate((r) => {
            window.__seen(r.map((isIntersecting) => ({ isIntersecting })));
            return document.querySelector('.pomscene').classList.contains('is-off');
          }, records);
          assert.equal(await off([false, true]), false, 'left and came back: she should run');
          assert.equal(await off([true, false]), true, 'came and left: she should stop');
        });
      });

      it('her animations pause while the header is off screen', async () => {
        await home('', { viewport: { width: 1280, height: 400 } }, async (page) => {
          const states = () => page.evaluate(() => [...new Set(document.getAnimations()
            .filter((a) => a.effect.target.closest('.pomscene')).map((a) => a.playState))]);
          assert.deepEqual(await states(), ['running']);
          const to = (y) => page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
          const wait = (state) => page.waitForFunction((s) => document.getAnimations()
            .filter((a) => a.effect.target.closest('.pomscene')).every((a) => a.playState === s), state, { polling: 'raf', timeout: 8000 });
          await to(100000);
          await wait('paused');
          await to(0);
          await wait('running');
        });
      });

      it('JavaScript off: she is there and still', async () => {
        const context = await browser.newContext({ javaScriptEnabled: false, viewport: size(1280) });
        try {
          const page = await context.newPage();
          await page.goto(`${site.url}/index.html`);
          assert.equal(await page.locator('.pomscene .pom').count(), 1, 'the scene is not in the header');
          const box = await page.locator('.pomscene .pom').boundingBox();
          assert.ok(box && box.width > 100, 'she is not shown');
          assert.equal(await page.locator('.pomscene .head').evaluate((h) => getComputedStyle(h).animationName), 'none');
          assert.equal(await page.locator('.pomscene .torso').evaluate((h) => getComputedStyle(h).animationName), 'none');
          assert.equal(await page.locator('.pomscene .eyes').evaluate((h) => getComputedStyle(h).animationName), 'none');
          assert.equal(await page.locator('.pomscene .tail').evaluate((h) => getComputedStyle(h).animationName), 'none');
        } finally {
          await context.close();
        }
      });

      it('forced colours: the scene is put away whole', async (t) => {
        await home('?static=1', { forcedColors: 'active' }, async (page) => {
          if (!await page.evaluate(() => matchMedia('(forced-colors: active)').matches)) {
            t.skip('this engine does not emulate forced colours');
            return;
          }
          assert.equal(await page.locator('.pomscene').isVisible(), false);
        });
      });

      it('axe finds nothing on the home page with the scene in it, at 375 and 1280', async () => {
        for (const width of [375, 1280]) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            await injectAxe(page);
            const { violations } = await runAxe(page, AXE_TAGS);
            assert.deepEqual(violations.map((v) => v.id), [], `${width}`);
          });
        }
      });
    });
  }
});
