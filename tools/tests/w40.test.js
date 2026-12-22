'use strict';
/* w40.test.js — in-page links glide only on a click under full motion, and
   nothing else on the page scrolls smoothly (review findings IMP-01, IMP-02).

   The stylesheets used to set scroll-behavior: smooth on the root. Two
   faults came from it: ScrollTrigger measured its triggers in the middle of
   a glide whenever it refreshed on a scrolled page (a resize), and it left
   an inline scroll-behavior: smooth on <html>, which beats the Pause and
   Reduce Motion rules. Now assets/js/paw-reveal.js asks for a glide for the
   length of one click and the browser does the rest. The strips and panes
   that scroll inside a page (the frame counter, the slash commands) ask for
   their own and are not covered here. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { webkit } = require('playwright');
const { ROOT, start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser.js');

const WIDE = { width: 1366, height: 768 };

// Each page with the in-page link its test clicks.
const LINKS = [
  ['index.html', '#about'],
  ['play/index.html', '#stickers'],
  ['tools/index.html', '#colophon'],
  ['pomagotchi/index.html', '#dreams'],
  ['thedevice/index.html', '#plans'],
  ['trade-rc/index.html', '#beta'],
  ['hush-hush-snap-snap/index.html', '#demo'],
  ['ant-garden/index.html', '#colony'],
  ['privacy.html', '#6-why-we-use-information-and-our-legal-bases'],
];
// The app and wing pages that load ScrollTrigger, with a hash to arrive on
// that still has triggers below it (most fire once and are then gone).
const TRIGGER_PAGES = [
  ['index.html', '#about'],
  ['play/index.html', '#stickers'],
  ['pomagotchi/index.html', '#play'],
  ['thedevice/index.html', '#instruments'],
  ['trade-rc/index.html', '#chat-rooms'],
];

describe('W40: in-page links glide on a click, and only then', () => {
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

  /** Open a page and wait until its scripts, ScrollTrigger included, are at rest. */
  async function open(route, { from = browser, sky = true, ...options } = {}) {
    const made = await newPage(from, site.url, { viewport: WIDE, ...options });
    // Without a sky to draw, a slow computer has time for more frames.
    if (!sky) await made.page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    // Every scroll-behavior written on <html>, so a test can say "never", and
    // a count of ScrollTrigger's refreshes, so a test can wait for one.
    await made.page.addInitScript(() => {
      window.__inline = [];
      window.__refreshes = 0;
      document.addEventListener('DOMContentLoaded', () => {
        const root = document.documentElement;
        new MutationObserver(() => {
          if (root.style.scrollBehavior) window.__inline.push(root.style.scrollBehavior);
        }).observe(root, { attributes: true, attributeFilter: ['style'] });
        if (window.ScrollTrigger) window.ScrollTrigger.addEventListener('refresh', () => { window.__refreshes += 1; });
      });
    });
    await made.page.goto(`${site.url}/${route}`, { waitUntil: 'load' });
    await rest(made.page);
    return made;
  }

  /** Wait until scrollY, page height and ScrollTrigger's refresh count hold still for 700 ms. */
  const rest = (page) => page.evaluate(() => new Promise((resolve, reject) => {
    const began = performance.now();
    let key = '';
    let since = began;
    const tick = () => {
      const now = performance.now();
      const next = [window.scrollY, document.documentElement.scrollHeight, window.__refreshes].join();
      if (next !== key) { key = next; since = now; }
      if (now - since >= 700) resolve();
      else if (now - began > 20000) reject(new Error('the page never came to rest'));
      else setTimeout(() => requestAnimationFrame(tick), 30);
    };
    tick();
  }));

  /** Click, recording scrollY on every frame and scroll event until the page is at rest. */
  async function follow(page, act) {
    await rest(page);
    await page.evaluate(() => {
      window.__ys = [window.scrollY];
      window.__slowest = 0;
      let last = performance.now();
      window.__following = true;
      const see = () => { if (window.__following) window.__ys.push(window.scrollY); };
      window.addEventListener('scroll', see);
      (function frame() {
        see();
        const now = performance.now();
        if (window.scrollY !== window.__ys[0]) window.__slowest = Math.max(window.__slowest, now - last);
        last = now;
        if (window.__following) requestAnimationFrame(frame);
      })();
    });
    await act();
    await rest(page);
    return page.evaluate(() => {
      window.__following = false;
      const ys = window.__ys;
      const from = ys[0];
      const to = window.scrollY;
      // 30 px at either end is the top bar condensing, not a glide.
      const between = [...new Set(ys)].filter((y) => y > Math.min(from, to) + 30 && y < Math.max(from, to) - 30);
      return { from, to, between, slowest: window.__slowest };
    });
  }

  const link = (page, hash) => page.locator(`a[href="${hash}"]:not(.skip-link)`).filter({ visible: true }).first();
  const clickLink = (page, hash) => follow(page, () => link(page, hash).click());

  const assertGlided = (move, label, positions = 2) => {
    assert.ok(Math.abs(move.to - move.from) > 100, `${label}: the page did not move (${move.from} to ${move.to})`);
    assert.ok(move.between.length >= positions, `${label}: expected a glide from ${move.from} to ${move.to}, saw only [${move.between}] between`);
  };
  const assertJumped = (move, label) => {
    assert.ok(Math.abs(move.to - move.from) > 100, `${label}: the page did not move (${move.from} to ${move.to})`);
    assert.deepEqual(move.between, [], `${label}: expected one jump from ${move.from} to ${move.to}, but it passed through ${move.between.length} positions`);
  };

  /** The target is on screen, at the page's scroll-padding, and below any pinned bar. */
  async function assertClear(page, hash, label) {
    const m = await page.evaluate((id) => {
      const el = document.getElementById(id);
      const root = document.documentElement;
      const bars = document.elementsFromPoint(window.innerWidth / 2, 2)
        .flatMap((e) => { const up = []; for (let n = e; n; n = n.parentElement) up.push(n); return up; })
        .filter((e) => ['fixed', 'sticky'].includes(getComputedStyle(e).position))
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.height < window.innerHeight / 3);
      return {
        top: el.getBoundingClientRect().top,
        bar: Math.max(0, ...bars.map((r) => r.bottom)),
        pad: (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(el).scrollMarginTop) || 0),
        atEnd: window.scrollY + window.innerHeight >= root.scrollHeight - 2,
      };
    }, hash.slice(1));
    assert.ok(m.top >= m.bar - 1, `${label}: ${hash} is at ${m.top}px, under the pinned bar that ends at ${m.bar}px`);
    if (!m.atEnd) assert.ok(Math.abs(m.top - m.pad) <= 16, `${label}: ${hash} is at ${m.top}px, expected ${m.pad}px`);
  }

  const inline = (page) => page.evaluate(() => document.documentElement.style.scrollBehavior);
  const using = async (made, fn) => {
    try { await fn(made.page, made); } finally { await made.context.close(); }
  };

  it('no stylesheet or page sets scroll-behavior: smooth', () => {
    const files = execFileSync('git', ['ls-files', '*.css', '*.html'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
    assert.ok(files.length > 40, `only ${files.length} files found`);
    const bad = files.filter((f) => /scroll-behavior\s*:\s*smooth/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    assert.deepEqual(bad, []);
  });

  describe('full motion: a click glides and lands clear of the top bar', () => {
    for (const [route, hash] of LINKS) {
      it(`${route} ${hash}`, async () => {
        await using(await open(route), async (page, { errors }) => {
          assertGlided(await clickLink(page, hash), route);
          await assertClear(page, hash, route);
          assert.equal(await inline(page), '', 'the glide must leave nothing on <html>');
          assert.deepEqual(errors, []);
        });
      });
    }

    it('play/index.html #stickers in WebKit', async () => {
      const safari = await webkit.launch();
      try {
        // WebKit glides for about 0.2 s. Where a frame takes longer than 50 ms there may be
        // too few of them to see two positions on the way. A jump passes through none
        // (assertJumped), so one is proof there; with none, look again, five times at most.
        for (let look = 1, clear = false; !clear; look += 1) {
          await using(await open('play/index.html', { from: safari, sky: false }), async (page) => {
            const move = await clickLink(page, '#stickers');
            const slow = move.slowest >= 50;
            clear = move.between.length >= 1 || !slow || look === 5;
            if (!clear) return;
            assertGlided(move, `WebKit (slowest frame ${Math.round(move.slowest)} ms)`, slow ? 1 : 2);
            await assertClear(page, '#stickers', 'WebKit');
            assert.equal(await inline(page), '');
          });
        }
      } finally {
        await safari.close();
      }
    });
  });

  describe('motion off: a click jumps, and nothing smooth is left on <html>', () => {
    const ways = {
      'Reduce Motion': { options: { reducedMotion: 'reduce' } },
      '?static=1': { query: '?static=1' },
      'Pause, pressed after load': { button: true, then: (page) => page.locator('[data-motion-toggle]').filter({ visible: true }).first().click() },
      'Reduce Motion, turned on after load': { then: (page) => page.emulateMedia({ reducedMotion: 'reduce' }) },
    };
    for (const [route, hash] of LINKS) {
      it(route, async () => {
        for (const [way, { options = {}, query = '', button, then }] of Object.entries(ways)) {
          await using(await open(route + query, options), async (page) => {
            // The legal pages loop nothing, so they have no Pause button.
            if (button && route === 'privacy.html') {
              assert.equal(await page.locator('[data-motion-toggle]').filter({ visible: true }).count(), 0);
              return;
            }
            if (then) {
              await then(page);
              await page.waitForFunction(() => document.documentElement.dataset.motion !== 'full');
              await rest(page);
            }
            assert.equal(await inline(page), '', `${way}: inline scroll-behavior on <html>`);
            assertJumped(await clickLink(page, hash), way);
            await assertClear(page, hash, way);
            assert.equal(await inline(page), '', `${way}: inline scroll-behavior on <html> after the click`);
          });
        }
      });
    }

    // The WebKit glide above takes one position on the way as proof, so a jump there must pass through none.
    it('?static=1 in WebKit: play/index.html #stickers', async () => {
      const safari = await webkit.launch();
      try {
        await using(await open('play/index.html?static=1', { from: safari, sky: false }), async (page) => {
          assertJumped(await clickLink(page, '#stickers'), 'WebKit');
          await assertClear(page, '#stickers', 'WebKit');
        });
      } finally {
        await safari.close();
      }
    });

    it('no JavaScript: play/index.html #books jumps', async () => {
      const { context, page } = await newPage(browser, site.url, { viewport: WIDE, javaScriptEnabled: false });
      try {
        await page.goto(`${site.url}/play/index.html`, { waitUntil: 'load' });
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
        await page.goto(`${site.url}/play/index.html#books`);
        await page.waitForFunction(() => window.scrollY > 100, null, { polling: 50 });
      } finally {
        await context.close();
      }
    });
  });

  describe('resizing a scrolled page leaves ScrollTrigger where a fresh load puts it', () => {
    const NARROW = { width: 1000, height: 768 };
    // Trigger start positions, keyed by the element's place in the document.
    const starts = (page) => page.evaluate(() => {
      const out = {};
      window.ScrollTrigger.getAll().forEach((t) => {
        let where = '';
        for (let n = t.trigger; n && n !== document.body; n = n.parentElement) {
          where = `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}:${[...n.parentElement.children].indexOf(n)}>${where}`;
        }
        let key = `${t.vars.id || ''} ${where} ${t.vars.start}`;
        while (key in out) key += '+';
        out[key] = t.start;
      });
      return out;
    });

    for (const [route, hash] of TRIGGER_PAGES) {
      for (const how of ['scrolled by hand', `arrived at ${hash}`]) {
        it(`${route}, ${how}`, async () => {
          let fresh;
          await using(await open(route, { viewport: NARROW }), async (page) => { fresh = await starts(page); });
          await using(await open(how.startsWith('arrived') ? route + hash : route), async (page) => {
            if (how === 'scrolled by hand') {
              await page.evaluate(() => window.scrollTo({ top: 700, behavior: 'instant' }));
              await rest(page);
            }
            const y = await page.evaluate(() => window.scrollY);
            assert.ok(y > 100, `the page must be scrolled for this to mean anything (scrollY ${y})`);
            const count = await page.evaluate(() => window.__refreshes);
            await page.setViewportSize(NARROW);
            await page.waitForFunction((n) => window.__refreshes > n, count, { polling: 50 });
            await rest(page);
            const now = await starts(page);
            const shared = Object.keys(now).filter((k) => k in fresh);
            assert.ok(shared.length >= 3, `only ${shared.length} triggers to compare`);
            const off = shared.filter((k) => Math.abs(now[k] - fresh[k]) > 10).map((k) => `${k}: ${now[k]} (fresh load ${fresh[k]})`);
            assert.deepEqual(off, [], `${off.length} of ${shared.length} triggers moved more than 10 px`);
          });
        });
      }
    }
  });

  describe('address, focus and Back stay the browser\'s own', () => {
    it('a click sets the hash, adds one history entry, moves the Tab position to the target, and Back returns', async () => {
      await using(await open('play/index.html'), async (page) => {
        const entries = await page.evaluate(() => window.history.length);
        const move = await clickLink(page, '#stickers');
        assertGlided(move, 'click');
        assert.equal(await page.evaluate(() => window.location.hash), '#stickers');
        assert.equal(await page.evaluate(() => window.history.length), entries + 1);
        assert.equal(await page.evaluate(() => document.querySelector(':target')?.id), 'stickers');

        await page.keyboard.press('Tab');
        const after = await page.evaluate(() => {
          const target = document.getElementById('stickers');
          const at = document.activeElement;
          return { on: at.outerHTML.slice(0, 80), ok: target.contains(at) || Boolean(target.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_FOLLOWING) };
        });
        assert.ok(after.ok, `Tab after the jump went to ${after.on}, before the target`);

        await rest(page);
        await page.goBack();
        await rest(page);
        const back = await page.evaluate(() => ({ hash: window.location.hash, y: window.scrollY }));
        assert.equal(back.hash, '');
        assert.ok(Math.abs(back.y - move.from) <= 30, `Back returned to ${back.y}, expected ${move.from}`);
      });
    });

    it('the keyboard glides too: Enter on a focused link', async () => {
      await using(await open('play/index.html'), async (page) => {
        await link(page, '#stickers').focus();
        assertGlided(await follow(page, () => page.keyboard.press('Enter')), 'Enter');
        await assertClear(page, '#stickers', 'Enter');
      });
    });
  });

  describe('clicks that are not a plain in-page jump are left alone', () => {
    // Puts a link on the page, clicks it, and reports what the handler asked
    // for. A listener added after it sees the page's state at the moment the
    // browser would act; `hold` then stops a navigation that would end the test.
    async function clickMade(page, attrs, options = {}, hold = false) {
      await page.evaluate(([a, stop_]) => {
        document.getElementById('w40')?.remove();
        window.scrollTo({ top: 600, behavior: 'instant' });
        const el = document.createElement('a');
        el.id = 'w40';
        el.textContent = 'test link';
        Object.entries(a).forEach(([k, v]) => el.setAttribute(k, v));
        el.style.cssText = 'position:fixed;left:40%;top:50%;z-index:2147483647;padding:20px;background:#fff';
        document.body.append(el);
        window.__asked = [];
        ['click', 'auxclick'].forEach((type) => window.addEventListener(type, (e) => {
          window.__asked.push(document.documentElement.style.scrollBehavior);
          if (stop_) e.preventDefault();
        }, { once: true }));
      }, [attrs, hold]);
      await rest(page);
      await page.evaluate(() => { window.__inline = []; });
      const move = await follow(page, () => page.locator('#w40').click(options));
      return { move, asked: await page.evaluate(() => window.__asked), inline: await page.evaluate(() => window.__inline) };
    }

    it('control: the same made-up link, clicked plainly, does glide', async () => {
      await using(await open('play/index.html'), async (page) => {
        const r = await clickMade(page, { href: '#stickers' });
        assert.deepEqual(r.asked, ['smooth']);
        assertGlided(r.move, 'control');
      });
    });

    const left = [
      ['Cmd or Ctrl click', { href: '#stickers' }, { modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] }],
      ['Shift click', { href: '#stickers' }, { modifiers: ['Shift'] }],
      ['Alt click', { href: '#stickers' }, { modifiers: ['Alt'] }, true],
      ['middle click', { href: '#stickers' }, { button: 'middle' }],
      ['target=_blank', { href: '#stickers', target: '_blank' }],
      ['a missing target', { href: '#no-such-id' }],
      ['another page, with an id this page also has', { href: '../tools/index.html#stickers' }, {}, true],
      ['the same page with another query', { href: '?debug=1#stickers' }, {}, true],
    ];
    for (const [name, attrs, options, hold] of left) {
      it(name, async () => {
        await using(await open('play/index.html'), async (page) => {
          const r = await clickMade(page, attrs, options, hold);
          assert.ok(r.asked.length >= 1, 'the click never arrived');
          assert.deepEqual(r.asked.filter(Boolean), [], 'the page asked for a glide');
          assert.deepEqual(r.inline, [], 'scroll-behavior was written on <html>');
          assert.equal(r.move.to, r.move.from, 'the page moved');
        });
      });
    }

    it('"#" alone, as on the home page logo, glides to the top', async () => {
      await using(await open('play/index.html'), async (page) => {
        const r = await clickMade(page, { href: '#' });
        assert.deepEqual(r.asked, ['smooth']);
        assert.equal(r.move.to, 0);
      });
    });

    it('a click another script has already handled', async () => {
      await using(await open('play/index.html'), async (page) => {
        await page.evaluate(() => document.addEventListener('click', (e) => e.preventDefault()));
        const r = await clickMade(page, { href: '#stickers' });
        assert.deepEqual(r.asked, ['']);
        assert.equal(r.move.to, r.move.from);
      });
    });
  });
});
