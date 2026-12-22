'use strict';
/* w56.test.js — the Pomeranian on her planet in the home page's header, in
   Chromium and WebKit: she is there without JavaScript; the picture itself
   is silent and takes no pointer; she covers no headline, introduction or
   door at any width or at 200% text; the door pointed at, focused or
   pressed lights its moon and turns her head; and Pause, Reduce Motion and
   ?static=1 leave a still picture. Beside the picture is one button (W79):
   pressed by finger, mouse or keyboard it does one of three things at
   random, and afterwards everything is exactly as it was. The planet is
   sunset by day and violet by night, by the visitor's clock. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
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
  // The top bar too: it slims on scrolling, and growing back it moves the page.
  () => document.getAnimations().every((a) => !(a instanceof CSSTransition)
    || !a.effect.target.closest('.pomscene, nav.top') || a.playState !== 'running'),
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
    joy: scene.querySelector('.pom').classList.contains('joy'),
    glow: scene.querySelector('.world').classList.contains('lit'),
    running: anims.filter((a) => a.playState === 'running').map((a) => a.animationName || `transition:${a.transitionProperty}`).sort(),
  };
});

/** What the Pom's box runs into: catalogue line, headline and introduction line boxes, and doors.
    The planet, its ring, the moons and a lit moon's halo must stay clear of the text too: pale and
    purple words cannot be read on them. So must a moon in flight, all the way round. */
const collisions = (page) => page.evaluate(() => {
  const pom = document.querySelector('.pomscene .pom').getBoundingClientRect();
  if (!pom.width || !pom.height) return [];
  const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()]; };
  const hero = document.querySelector('.hero--landing');
  // Another system's letters break the lines elsewhere: one may end anywhere in the paragraph's measure.
  const measure = hero.querySelector('.lede').getBoundingClientRect().right;
  const boxes = [
    ...lines(hero.querySelector('.eyebrow .mono')).map((r) => ['catalogue line', r]),
    ...lines(hero.querySelector('h1')).map((r) => ['headline', r]),
    ...lines(hero.querySelector('.lede')).map((r) => ['introduction', new DOMRect(r.left, r.top, measure - r.left, r.height)]),
    ...[...hero.querySelectorAll('.door')].map((d) => [d.getAttribute('href'), d.getBoundingClientRect()]),
  ];
  const out = boxes
    .filter(([, r]) => r.width && r.left < pom.right && r.right > pom.left && r.top < pom.bottom && r.bottom > pom.top)
    .map(([name, r]) => `${name} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}] / pom [${Math.round(pom.left)},${Math.round(pom.top)},${Math.round(pom.right)},${Math.round(pom.bottom)}]`);
  {
    const planet = document.querySelector('.pomscene .planet').getBoundingClientRect();
    if (planet.width < 40) out.push('the planet was not measured');
    // With what stands on it: crystals and flowers reach 36 past its 238.
    const [cx, cy, radius] = [planet.left + planet.width / 2, planet.top + planet.height / 2, planet.width / 2 * (274 / 238)];
    // The circle runs on below the scene, where the mask cuts it off.
    const cut = document.querySelector('.pomscene').getBoundingClientRect().bottom;
    for (const [name, r] of boxes) {
      if (name.endsWith('/') || !r.width || r.top >= cut) continue; // doors: the planet tucks behind them
      if (Math.hypot(Math.max(r.left - cx, 0, cx - r.right), Math.max(r.top - cy, 0, cy - r.bottom)) < radius) out.push(`planet behind ${name}`);
    }
  }
  const scene = document.querySelector('.pomscene');
  const text = boxes.filter(([name, r]) => !name.endsWith('/') && r.width);
  const crosses = (what, points) => {
    if (points.length < 100) out.push(`${what} was not measured`);
    for (const p of points) {
      for (const [name, r] of text) {
        if (p.x >= r.left - 1 && p.x <= r.right + 1 && p.y >= r.top - 1 && p.y <= r.bottom + 1) out.push(`${what} behind ${name}`);
      }
    }
  };
  const round = (matrix, x, y, rx, ry) => Array.from({ length: 360 }, (_, i) => new DOMPoint(x + rx * Math.cos(i * Math.PI / 180), y + ry * Math.sin(i * Math.PI / 180)).matrixTransform(matrix));
  // The ring is drawn as a circle of radius 1 in its own flattened space.
  const ring = scene.querySelectorAll('.ring');
  if (ring.length !== 2) out.push(`${ring.length} ring halves`);
  crosses('ring', round(ring[1].getScreenCTM(), 0, 0, 1, 1));
  const focus = scene.querySelector('.focus ellipse');
  crosses('focus ring', round(focus.getScreenCTM(), ...['cx', 'cy', 'rx', 'ry'].map((a) => focus[a].baseVal.value)));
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
      const body = moon.querySelector('.body').getBoundingClientRect();
      if (body.left < r.right && body.right > r.left && body.top < r.bottom && body.bottom > r.top) out.push(`lit ${lit} moon behind ${name}`);
    }
    // In flight it rides at 0.93 of the ring and is drawn larger in front than behind.
    const grows = (t) => 0.9 + 0.2 * Math.sin(t);
    moon.parentNode.classList.add('fly');
    moon.classList.add('on');
    const halo = moon.querySelector('.halo').getBoundingClientRect().width / 2 / grows(Number(moon.parentNode.dataset.at));
    moon.classList.remove('on');
    moon.parentNode.classList.remove('fly');
    for (let i = 0; i < 72; i += 1) {
      const t = i * Math.PI / 36;
      const p = new DOMPoint(0.93 * Math.cos(t), 0.93 * Math.sin(t)).matrixTransform(ring[1].getScreenCTM());
      for (const [name, r] of text) {
        if (Math.hypot(Math.max(r.left - p.x, 0, p.x - r.right), Math.max(r.top - p.y, 0, p.y - r.bottom)) < halo * grows(t)) out.push(`flying ${lit} moon behind ${name}`);
      }
    }
    moon.classList.remove('on');
  }
  // The button lies over the text's boxes: it must never be what is under a word or a door.
  const button = document.querySelector('.pomtap');
  if (button.hidden || !button.getBoundingClientRect().width) out.push('no button beside the picture');
  for (const [name, r] of boxes) {
    for (let i = 0; i <= 24; i += 1) {
      for (let j = 0; j <= 6; j += 1) {
        const at = document.elementFromPoint(r.left + 0.5 + (r.width - 1) * i / 24, r.top + 0.5 + (r.height - 1) * j / 6);
        if (at === button) out.push(`button over ${name}`);
      }
    }
  }
  // Where things were, for a report from a computer that nobody can look at.
  if (out.length) {
    const at = scene.getBoundingClientRect();
    out.push(`picture from ${Math.round(at.left)} to ${Math.round(at.right)}; ${text.map(([name, r]) => `${name} to ${r.right.toFixed(1)}`).join(', ')}`);
  }
  return [...new Set(out)];
});

/** Where on the screen to press: her, the planet, or a moon. */
const spotOf = (page, what) => page.evaluate((w) => {
  const centre = (el, up = 0.5) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height * up]; };
  const scene = document.querySelector('.pomscene');
  if (w === 'her') return centre(scene.querySelector('.pom'));
  if (w === 'planet') { const b = scene.getBoundingClientRect(); return [b.left + b.width * 0.4, b.top + b.height * 0.86]; }
  return centre(scene.querySelector(`.moon--${w} .body`));
}, what);
/** Everything a trick can touch, to compare before and after. */
const everything = async (page) => ({
  ...await look(page),
  ...await page.evaluate(() => {
    const scene = document.querySelector('.pomscene');
    const css = (q) => getComputedStyle(scene.querySelector(q)).transform;
    return {
      pose: scene.querySelector('.pom').getAttribute('style') || '',
      moved: ['.pom', '.world', '.turn', '.foot'].map(css),
      flying: scene.querySelectorAll('.fly').length,
      moons: [...scene.querySelectorAll('.rider')].map((g) => { const r = g.querySelector('.body').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }),
      puffs: scene.querySelector('.puffs').childElementCount,
      tricks: document.getAnimations().filter((a) => a.effect.target.closest('.pomscene') && !(a instanceof CSSAnimation) && !(a instanceof CSSTransition)).length,
      said: document.querySelector('.pomtap-said').textContent,
    };
  }),
});
/** Holds a trick 0.45 s in, so that it can be looked at however slow the computer is. */
const hold = (page) => page.waitForFunction(() => {
  const tricks = document.getAnimations().filter((a) => a.effect.target.closest('.pomscene') && !(a instanceof CSSAnimation) && !(a instanceof CSSTransition));
  tricks.forEach((a) => { a.pause(); a.currentTime = 450; });
  window.__held = tricks;
  return tricks.length > 0;
}, null, { polling: 'raf', timeout: 8000 });
const release = (page) => page.evaluate(() => window.__held.forEach((a) => a.play()));
const said = (page) => page.locator('.pomtap-said').textContent();
const hears = (page, words) => page.waitForFunction((w) => document.querySelector('.pomtap-said').textContent === w, words, { polling: 'raf', timeout: 8000 });
/** Runs in each page first. The next press gives what window.__want names, by choosing the two random
    numbers it draws; a test that does not ask is answered at random. window.__hour is the visitor's clock. */
const steer = () => {
  let last = null;
  window.addEventListener('click', (e) => {
    const want = window.__want;
    if (!want || !e.target.matches?.('.pomtap')) return;
    window.__want = null;
    const left = ['her', 'planet', 'moon'].filter((k) => k !== last);
    const moon = ['play', 'tools', 'social'].indexOf(want);
    last = moon < 0 ? want : 'moon';
    if (!left.includes(last)) throw new Error(`${want} twice running cannot happen`);
    const dice = [(left.indexOf(last) + 0.5) / left.length, (Math.max(0, moon) + 0.5) / 3];
    const real = Math.random;
    Math.random = () => dice.shift() ?? real();
    setTimeout(() => { Math.random = real; });
  }, true);
  const { getHours } = Date.prototype;
  Date.prototype.getHours = function hours() { return window.__hour ?? getHours.call(this); };
};
const wants = (page, what) => page.evaluate((w) => { window.__want = w; }, what);
/** The colours on the screen: the middle of the planet, and a flower, which is drawn as a copy. */
const painted = async (page) => {
  const clip = await page.locator('.pomscene').boundingBox();
  const shot = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const pen = c.getContext('2d');
    pen.drawImage(img, 0, 0);
    const at = (x, y) => [...pen.getImageData(Math.round(x / 600 * img.width), Math.round(y / 430 * img.height), 1, 1).data].slice(0, 3);
    const [[r, , b], [fr, fg]] = [at(300, 325), at(457.5, 281)];
    return [r > b + 25 ? 'sunset' : b > r + 25 ? 'violet' : `planet ${at(300, 325)}`, fg > fr + 25 ? 'mint' : fr > fg + 25 ? 'yellow' : `flower ${at(457.5, 281)}`];
  }, shot);
};
const HER = 'Her eyes sparkle.';
const PLANET = 'The planet glows.';
const MOON = 'A moon lights up.';

describe('w56: the Pomeranian on her planet (home page)', () => {
  let site;
  before(async () => { site = await start(); });
  after(async () => { await stop(site); });

  // 14 KB of files until W79 drew the planet properly and gave her something to do.
  it('the markup, stylesheet and script add less than 13 KB to what a visitor downloads', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const markup = html.match(/<button type="button" class="pomtap"[\s\S]*?\n {8}<\/div>\n/);
    assert.ok(markup, 'index.html has no .pomscene block');
    const sent = (data) => zlib.gzipSync(data).length;
    const file = (name) => sent(fs.readFileSync(path.join(ROOT, name)));
    const bytes = sent(markup[0]) + file('assets/css/home-pom.css') + file('assets/js/home-pom.js');
    assert.ok(bytes < 13 * 1024, `${bytes} bytes added`);
  });

  it('the picture, its styles and its script are asked for by one number, so a saved old copy is never mixed with a new one', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const numbers = [...html.matchAll(/home-pom\.(?:css|js)\?v=(\d+)"/g)].map((m) => m[1]);
    assert.equal(html.match(/home-pom\./g).length, 2 + (html.match(/colours in home-pom\.css/g) || []).length);
    assert.equal(numbers.length, 2);
    assert.equal(numbers[0], numbers[1]);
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
          await page.addInitScript(steer);
          if (init) await page.addInitScript(init);
          await page.goto(`${site.url}/index.html${query}`, { waitUntil: 'load' });
          assert.equal(await page.locator('.hero--landing .pomscene .pom').count(), 1, 'the scene is not in the header');
          // Now and then the page still settles by half a pixel just after it has loaded.
          await page.evaluate(async () => {
            await document.fonts.ready;
            const top = () => document.querySelector('.pomscene .planet').getBoundingClientRect().top;
            for (let same = 0, was = top(); same < 10;) {
              await new Promise(requestAnimationFrame);
              const now = top();
              same = now === was ? same + 1 : 0;
              was = now;
            }
          });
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
        for (const width of [...WIDTHS, 1080]) { // 1080: where a flying moon comes nearest to the introduction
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

      // Linux draws the zero 11px wide, not 10.4: a measure in ch ran in under the picture there.
      it('layout: the introduction is as wide whatever letters it is drawn in', async () => {
        await home('?static=1', { viewport: size(1024) }, async (page) => {
          await page.evaluate(() => document.fonts.ready);
          const widths = await page.locator('.hero--landing .lede').evaluate((p) => ['', 'monospace', 'serif'].map((family) => {
            p.style.fontFamily = family;
            return p.getBoundingClientRect().width;
          }));
          assert.ok(Math.abs(widths[0] - 541.125) < 0.1, `it is ${widths[0]}px wide`);
          assert.deepEqual(widths, [widths[0], widths[0], widths[0]]);
        });
      });

      // Linux draws each letter up to half a pixel wider: the glow touched the
      // headline there, and the button the catalogue line. On Linux itself the
      // real letters are measured.
      const wider = process.platform === 'linux' ? '0px' : '0.5px';
      it('layout: on small phones she still covers nothing with letters as wide as Linux draws them', async () => {
        const bad = {};
        for (const width of [320, 330, 344, 359, 360, 366, 374, 375, 390]) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            const own = await page.locator('.hero--landing .eyebrow .mono').evaluate((m) => parseFloat(getComputedStyle(m).letterSpacing) || 0);
            await page.addStyleTag({ content: `.hero--landing h1 { letter-spacing: calc(-0.025em + ${wider}) !important; } .hero--landing .eyebrow .mono { letter-spacing: calc(${own}px + ${wider}) !important; }` });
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
              await page.evaluate(async (p) => {
                document.documentElement.style.fontSize = `${p}%`;
                await document.fonts.ready;
                for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
              }, percent);
              const gone = !await page.locator('.pomscene .pom').boundingBox().then((box) => box && box.width > 0);
              if (gone) hidden[percent].push(width);
              // Not isVisible(): a button of no size is invisible, yet Tab and a screen reader still reach it.
              if (await page.locator('.pomtap').evaluate((b) => getComputedStyle(b).display === 'none') !== gone) bad[`${width} at ${percent}%`] = ['the button and the picture do not come and go together'];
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
                .filter((m) => { const r = m.querySelector('.body').getBoundingClientRect(); return !r.height || r.bottom > top; })
                .map((m) => m.getAttribute('class'));
            });
            assert.deepEqual(hidden, [], `${viewport.width}x${viewport.height}: moon(s) behind the doors`);
          });
        }
      });

      it('the picture is hidden from readers and takes no pointer; one named button stands beside it', async () => {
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
              missing: [...scene.querySelectorAll('use')].map((u) => u.getAttribute('href')).filter((h) => !document.querySelector(h)),
              h1: document.querySelectorAll('h1').length,
              buttons: [...document.querySelectorAll('.hero--landing button')].map((b) => [b.className, b.getAttribute('aria-label'), b.type, Boolean(b.closest('[aria-hidden]'))]),
              status: document.querySelector('.pomtap-said').getAttribute('role'),
            };
          });
          assert.deepEqual(facts, {
            hidden: 'true', pointer: 0, focusable: 0, text: '', duplicates: [], missing: [], h1: 1,
            buttons: [['pomtap', 'Play with the Pomeranian', 'button', false]], status: 'status',
          });
        });
      });

      it('the button is what a press on her, the planet or a moon reaches, 320 to 1920', async () => {
        const bad = [];
        for (const width of WIDTHS) {
          await home('?static=1', { viewport: size(width) }, async (page) => {
            await page.evaluate(() => document.fonts.ready);
            for (const what of ['her', 'planet', ...DOORS]) {
              const [x, y] = await spotOf(page, what);
              const hit = await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.className, [x, y]);
              if (hit !== 'pomtap') bad.push(`${width}: ${what} reaches ${hit}`);
            }
          });
        }
        assert.deepEqual(bad, []);
      });

      it('pressed on her, the planet or a moon: all three motions, wherever it lands, and she ends exactly as she was', async () => {
        await home('', {}, async (page) => {
          await page.mouse.move(2, 400);
          const rest = await everything(page);
          assert.equal(rest.tricks, 0);
          for (const [what, words, place] of [['her', HER, 'planet'], ['tools', MOON, 'her'], ['planet', PLANET, 'social'], ['play', MOON, 'planet']]) {
            const [x, y] = await spotOf(page, place);
            await wants(page, what);
            await page.mouse.click(x, y);
            await leave(page);
            await hears(page, words);
            await hold(page);
            await settled(page);
            const mid = await everything(page);
            await release(page);
            assert.ok(mid.tricks > 0, `${what}: nothing moves`);
            if (what === 'her') {
              assert.ok(mid.joy && mid.puffs > 5 && mid.moved[0] !== 'none', `her: ${JSON.stringify(mid)}`);
              assert.deepEqual([mid.moons, mid.lit, mid.glow], [rest.moons, [], false]);
            } else if (what === 'planet') {
              assert.ok(mid.glow && mid.moved[2] !== 'none' && mid.running.includes('pom-wag'), `planet: ${JSON.stringify(mid)}`);
              assert.deepEqual([mid.moons, mid.lit], [rest.moons, []]);
            } else {
              const order = ['play', 'tools', 'social'];
              assert.deepEqual([mid.lit, mid.flying], [[what], 1]);
              assert.deepEqual(order.filter((k, i) => String(mid.moons[i]) !== String(rest.moons[i])), [what], 'only that moon flies');
            }
            if (what !== 'her') await page.waitForFunction(() => document.querySelector('.pom').classList.contains('joy'), null, { polling: 'raf', timeout: 8000 });
            await hears(page, '');
            await settled(page);
            assert.deepEqual(await everything(page), rest, `after ${what}`);
          }
        });
      });

      it('at the top of her hop she stays below the menu bar', async () => {
        const bad = [];
        for (const viewport of [{ width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 820, height: 1000 }, { width: 390, height: 812 }, { width: 320, height: 640 }]) {
          await home('', { viewport }, async (page) => {
            await page.evaluate(() => document.fonts.ready);
            await wants(page, 'her');
            await page.locator('.pomtap').evaluate((b) => b.click());
            const [top, bar] = await page.evaluate(() => {
              const pom = document.querySelector('.pom');
              const hop = document.getAnimations().find((a) => a.effect.target === pom && !(a instanceof CSSAnimation) && !(a instanceof CSSTransition));
              hop.pause();
              hop.currentTime = 1100 * 0.36;
              return [pom.querySelector('.mane').getBoundingClientRect().top, document.querySelector('nav.top').getBoundingClientRect().bottom];
            });
            if (top < bar) bad.push(`${viewport.width}x${viewport.height}: ${Math.round(bar - top)}px behind the bar`);
          });
        }
        assert.deepEqual(bad, []);
      });

      it('a moon in flight leaves from its place, passes behind her and comes back to its place', async () => {
        for (const k of DOORS) {
          await home('', {}, async (page) => {
            const [x, y] = await spotOf(page, k);
            await wants(page, k);
            await page.mouse.click(x, y);
            await leave(page);
            await hold(page);
            await settled(page);
            const seen = await page.evaluate((key) => {
              const [scene, [flight]] = [document.querySelector('.pomscene'), window.__held];
              const [pom, body] = [scene.querySelector('.pom'), scene.querySelector(`.moon--${key} .body`)];
              const at = (ms) => { flight.currentTime = ms; const r = body.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
              const box = pom.getBoundingClientRect();
              const path = Array.from({ length: 53 }, (_, i) => at(i * 50 - (i === 52 ? 0.01 : 0)));
              const out = {
                behind: path.some(([a, b]) => a > box.left + box.width * 0.3 && a < box.right - box.width * 0.3 && b < box.bottom - box.height * 0.1),
                infront: path.some(([a, b]) => a > box.left && a < box.right && b > box.bottom),
                drawnUnderHer: Boolean(scene.querySelector('.world').compareDocumentPosition(pom) & Node.DOCUMENT_POSITION_FOLLOWING),
                ends: [path[0], path.at(-1)],
              };
              flight.cancel();
              const r = body.getBoundingClientRect();
              return { ...out, home: [r.left + r.width / 2, r.top + r.height / 2] };
            }, k);
            assert.deepEqual([seen.behind, seen.infront, seen.drawnUnderHer], [true, true, true], k);
            for (const [i, end] of seen.ends.entries()) assert.ok(Math.hypot(end[0] - seen.home[0], end[1] - seen.home[1]) < 1, `${k} ${i ? 'lands' : 'leaves'} ${end} away from its place ${seen.home}`);
            await hears(page, '');
          });
        }
      });

      it('no star of the burst is cut off at the edge of the picture', async () => {
        await home('', {}, async (page) => {
          const [x, y] = await spotOf(page, 'her');
          await wants(page, 'her');
          await page.mouse.click(x, y);
          await hold(page);
          const cut = await page.evaluate(() => {
            const frame = document.querySelector('.pomscene').getBoundingClientRect();
            const out = [];
            for (const a of window.__held.filter((h) => h.effect.target.closest('.puffs'))) {
              const { delay, duration } = a.effect.getComputedTiming();
              for (let i = 1; i < 20; i += 1) {
                a.currentTime = delay + duration * i / 20;
                const r = a.effect.target.getBoundingClientRect();
                if (Number(getComputedStyle(a.effect.target).opacity) > 0.02 && (r.top < frame.top || r.left < frame.left || r.right > frame.right)) out.push([a.effect.target.innerHTML.slice(0, 12), i, Math.round(frame.top - r.top)]);
              }
            }
            return [window.__held.length, out];
          });
          assert.ok(cut[0] > 20, `${cut[0]} movements`);
          assert.deepEqual(cut[1], []);
        });
      });

      it('the three motions and the three moons come at random, never the same motion twice running, wherever it is pressed', async () => {
        await home('?static=1', {}, async (page) => {
          for (const place of ['her', 'planet', 'social', 'keyboard']) {
            const [x, y] = place === 'keyboard' ? [0, 0] : await spotOf(page, place);
            const got = await page.evaluate(([clientX, clientY]) => Array.from({ length: 120 }, () => {
              document.querySelector('.pomtap').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: clientX ? 1 : 0, clientX, clientY }));
              const now = [document.querySelector('.pomtap-said').textContent, document.querySelector('.pomscene .moon.on')?.classList[1]];
              window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); // ends the answer early
              return now;
            }), [x, y]);
            const count = (i, v) => got.filter((g) => g[i] === v).length;
            // About 40 of each: fewer than 15 would not happen in a lifetime of runs.
            for (const words of [HER, PLANET, MOON]) assert.ok(count(0, words) >= 15, `${place}: "${words}" ${count(0, words)} of 120`);
            for (const k of DOORS) assert.ok(count(1, `moon--${k}`) >= 1, `${place}: the ${k} moon never`);
            assert.equal(got.filter((g, i) => i && g[0] === got[i - 1][0]).length, 0, `${place}: the same twice running`);
            assert.ok(new Set(got.map((g, i) => (i ? got[i - 1][0] + g[0] : ''))).size === 7, `${place}: they come in a fixed order`);
          }
        });
      });

      it('the planet is sunset by day and violet by night, by the visitor\u2019s clock', async () => {
        const DAY = ['sunset', 'mint'];
        const NIGHT = ['violet', 'yellow'];
        for (const [hour, sky] of [[0, NIGHT], [6, NIGHT], [7, DAY], [12, DAY], [18, DAY], [19, NIGHT], [23, NIGHT]]) {
          await home('?static=1', { init: `window.__hour = ${hour};` }, async (page) => assert.deepEqual(await painted(page), sky, `${hour} o'clock`));
        }
        // With motion, a page left open changes whole when it is looked at again.
        for (const width of [1280, 390]) {
          await home('', { viewport: size(width), init: 'window.__hour = 12;' }, async (page) => {
            const whole = width > 900 ? 2 : 1; // on a phone a flower is too small to read
            const now = async () => (await painted(page)).slice(0, whole);
            assert.deepEqual(await now(), DAY.slice(0, whole));
            await page.evaluate(() => { window.__hour = 20; document.dispatchEvent(new Event('visibilitychange')); });
            assert.deepEqual(await now(), NIGHT.slice(0, whole), `${width}: looked at again in the evening`);
            await page.evaluate(() => { window.__hour = 9; window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
            assert.deepEqual(await now(), DAY.slice(0, whole), `${width}: shown again from memory in the morning`);
          });
        }
      });

      it('pressed from the keyboard while she is off screen, nothing moves out of sight', async () => {
        await home('', { viewport: { width: 1280, height: 640 } }, async (page) => {
          await page.evaluate(() => window.scrollTo({ top: 100000, behavior: 'instant' }));
          await page.waitForFunction(() => document.querySelector('.pomscene').classList.contains('is-off'), null, { polling: 'raf' });
          await wants(page, 'her');
          await page.locator('.pomtap').evaluate((b) => b.click());
          const now = await everything(page);
          assert.deepEqual([now.said, now.joy, now.tricks, now.puffs], [HER, true, 0, 0]);
        });
      });

      it('shown again from memory in the middle of a trick, or with a mouse left on her, she is at rest', async () => {
        await home('', {}, async (page) => {
          const rest = await everything(page);
          const again = () => page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
          for (const what of ['her', 'planet', 'social']) {
            const [x, y] = await spotOf(page, what);
            await wants(page, what);
            await page.mouse.click(x, y);
            await hold(page);
            await again();
            await settled(page);
            assert.deepEqual(await everything(page), rest, `${what}, with the mouse still there`);
            await leave(page);
          }
          const [x, y] = await spotOf(page, 'social');
          await page.mouse.move(x, y);
          assert.notDeepEqual(await everything(page), rest);
          await again();
          await settled(page);
          assert.deepEqual(await everything(page), rest, 'only pointed at');
        });
      });

      it('from the keyboard: one Tab stop with a ring round her; Enter and Space both play', async () => {
        await home('?static=1', {}, async (page) => {
          const ring = () => page.locator('.pomscene .focus').evaluate((f) => getComputedStyle(f).opacity);
          assert.equal(await ring(), '0');
          for (let i = 0; i < 40 && !await page.evaluate(() => document.activeElement.matches('.pomtap')); i++) await page.keyboard.press(engine === 'WebKit' ? 'Alt+Tab' : 'Tab');
          assert.equal(await page.evaluate(() => document.activeElement.className), 'pomtap');
          assert.equal(await ring(), '1');
          const drawn = await page.locator('.pomscene .focus ellipse').evaluateAll((all) => all.map((e) => [getComputedStyle(e).stroke, getComputedStyle(e).strokeWidth, getComputedStyle(e).vectorEffect]));
          assert.deepEqual(drawn.map((d) => d[1]), ['9px', '3px']);
          assert.notEqual(drawn[0][0], drawn[1][0]);
          const lit = [];
          for (const [key, words, what] of [['Enter', HER, 'her'], ['Space', PLANET, 'planet'], ['Enter', MOON, 'play'], ['Space', HER, 'her'], ['Space', MOON, 'tools']]) {
            await wants(page, what);
            await page.keyboard.press(key);
            await hears(page, words);
            lit.push(...(await look(page)).lit);
            await hears(page, '');
          }
          assert.deepEqual(lit, ['play', 'tools']);
          await tabTo(page, 'play');
          assert.equal(await ring(), '0');
        });
      });

      it('on a phone each of the three plays under a finger, and a second tap meanwhile changes nothing', async () => {
        await home('', { viewport: size(375), hasTouch: true }, async (page) => {
          const rest = await everything(page);
          const [x, y] = await spotOf(page, 'planet');
          for (const [words, what] of [[HER, 'her'], [PLANET, 'planet'], [MOON, 'social']]) {
            await wants(page, what);
            await page.touchscreen.tap(x, y);
            await hears(page, words);
            // A second tap while she is busy changes nothing.
            await hold(page);
            await page.touchscreen.tap(x, y);
            assert.equal(await said(page), words);
            await release(page);
            await hears(page, '');
            await settled(page);
            assert.deepEqual(await everything(page), rest, words);
          }
        });
      });

      for (const [name, query, options] of [['?static=1', '?static=1', {}], ['Reduce Motion', '', { reducedMotion: 'reduce' }], ['a stored pause', '', { init: storedPause }]]) {
        it(`${name}: a press changes the picture and moves nothing`, async () => {
          await home(query, options, async (page) => {
            const rest = await everything(page);
            for (const [what, change] of [['her', { joy: true, said: HER }], ['planet', { joy: true, glow: true, said: PLANET }], ['social', { joy: true, lit: ['social'], said: MOON }]]) {
              const [x, y] = await spotOf(page, what);
              await wants(page, what);
              await page.mouse.click(x, y);
              await leave(page);
              const now = await everything(page);
              // A lit moon is drawn larger from its own middle, so its corner is not compared.
              assert.deepEqual({ ...now, moons: 0 }, { ...rest, ...change, moons: 0 }, what);
              await hears(page, '');
              assert.deepEqual(await everything(page), rest, `after ${what}`);
            }
          });
        });
      }

      it('Pause, or leaving the screen, stops a trick at once and puts everything back', async () => {
        for (const [how, act] of [
          ['Pause', (page) => page.locator('[data-motion-toggle]').evaluate((b) => b.click())],
          ['scrolling away', (page) => page.evaluate(() => window.scrollTo({ top: 100000, behavior: 'instant' }))],
        ]) {
          for (const what of ['her', 'planet', 'tools']) {
            await home('', { viewport: { width: 1280, height: 640 } }, async (page) => {
              const rest = await everything(page);
              const [x, y] = await spotOf(page, what);
              await wants(page, what);
              await page.mouse.click(x, y);
              await leave(page);
              await hold(page);
              assert.ok((await everything(page)).tricks > 0, `${what}: nothing to stop`);
              await act(page);
              // At once, not when the trick would have ended by itself.
              if (how !== 'Pause') await page.waitForFunction(() => document.querySelector('.pomscene').classList.contains('is-off'), null, { polling: 'raf' });
              const after = await everything(page);
              assert.deepEqual([after.said, after.tricks, after.puffs], ['', 0, 0], `${how}, ${what}: still going`);
              if (how !== 'Pause') { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await page.waitForFunction(() => !document.querySelector('.pomscene').classList.contains('is-off') && !document.querySelector('nav.top').classList.contains('condensed')); }
              await settled(page);
              assert.deepEqual(await everything(page), how === 'Pause' ? { ...rest, running: [] } : rest, `${how}, ${what}`);
              // And she answers the next press.
              await page.mouse.click(x, y);
              assert.notEqual(await said(page), '');
            });
          }
        }
      });

      it('a door reached by keyboard during a trick has her attention, and keeps it when the trick ends', async () => {
        await home('', {}, async (page) => {
          await door(page, 'social').focus();
          await settled(page);
          const social = await look(page);
          assert.deepEqual(social.lit, ['social']);
          await door(page, 'social').evaluate((d) => d.blur());
          await settled(page);
          await wants(page, 'her');
          await page.locator('.pomtap').evaluate((b) => b.click());
          await hold(page);
          await door(page, 'social').focus();
          await release(page);
          assert.equal(await said(page), HER, 'the trick is still running');
          await hears(page, '');
          await settled(page);
          assert.deepEqual(await look(page), social);
        });
      });

      it('a door pointed at during a trick has her attention, and keeps it when the trick ends', async () => {
        await home('', {}, async (page) => {
          await door(page, 'tools').hover();
          await settled(page);
          const tools = await look(page);
          await leave(page);
          await settled(page);
          const [x, y] = await spotOf(page, 'planet');
          await wants(page, 'planet');
          await page.mouse.click(x, y);
          await hold(page);
          await door(page, 'tools').hover();
          await page.waitForFunction(() => document.querySelector('.moon--tools').classList.contains('on'), null, { polling: 'raf', timeout: 8000 });
          assert.equal(await said(page), PLANET, 'the trick is still running');
          await release(page);
          await hears(page, '');
          await settled(page);
          assert.deepEqual(await look(page), tools);
        });
      });

      it('under a mouse her head follows it, and again after a trick; moving off puts her back', async () => {
        await home('', {}, async (page) => {
          const rest = await everything(page);
          const [x, y] = await spotOf(page, 'social');
          await page.mouse.move(x, y);
          await settled(page);
          const over = await look(page);
          assert.deepEqual(over.lit, []); // a lit moon would promise that a press there is about that moon
          assert.notEqual(over.head, rest.head);
          // A press there, and when it is over she is still looking at the mouse.
          await wants(page, 'social');
          await page.mouse.click(x, y);
          await hears(page, MOON);
          await hears(page, '');
          await settled(page);
          assert.deepEqual(await look(page), over);
          await leave(page);
          await settled(page);
          assert.deepEqual(await everything(page), rest);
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
              assert.deepEqual(await look(page), { ...rest, lit: [k] }, `hover ${k}`);
              await leave(page);
              if (name === 'a stored pause') await tabTo(page, k);
              else await door(page, k).focus();
              assert.deepEqual(await look(page), { ...rest, lit: [k] }, `focus ${k}`);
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
          assert.deepEqual(await look(page), { ...rest, lit: ['play'], running: [] });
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
          assert.equal(await page.locator('.pomtap').evaluate((b) => getComputedStyle(b).display), 'none', 'a button that could do nothing');
          assert.equal(await page.locator('#hp-base stop').first().evaluate((c) => getComputedStyle(c).stopColor), 'rgb(230, 219, 255)', 'not violet');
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
          assert.equal(await page.locator('.pomtap').evaluate((b) => getComputedStyle(b).display), 'none');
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
