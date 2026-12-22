'use strict';
/* w31.test.js — the sticker packs on the Play page and every count of them.

   Two packs left the App Store and their cards, the search data and four
   pages went on naming them. The packs are written down in seven places, so
   this holds all of them to the cards on play/index.html, keeps the addresses
   that have gone from coming back, and checks how the row of cards is laid
   out. Whether an address still loads is the link check's job (ci.yml): this
   suite never reaches the internet. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require('playwright');
const { start, stop, ROOT } = require('./lib/server');
const { launch, newPage } = require('./lib/browser');
const { trackedFiles } = require('./lib/site-files');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

// Addresses that stopped loading, and what each one was.
const GONE = {
  'id1154389474': 'the Captain Henry Gingersnaps stickers, no longer on the App Store',
  'id1257484846': 'the Wigstaglam stickers, no longer on the App Store',
  'ag.nv.gov/Complaints/File_Complaint': "Nevada's old complaint page, now ag.nv.gov/complaints-faqs/",
};

describe('W31: the sticker packs are counted the same everywhere', () => {
  const play = read('play/index.html');
  const cards = [...play.matchAll(/<a class="stk" href="([^"]+)"[\s\S]*?<div class="name">([\s\S]*?)<\/div>[\s\S]*?Pack (\d+)<\/div>/g)]
    .map(([, url, name, label]) => ({ url, name: name.replace(/<br\s*\/?>/g, ' '), label }));
  const word = NUMBERS[cards.length];

  it('the cards are found, and numbered in order from 01', () => {
    assert.ok(cards.length > 0, 'no sticker card found on play/index.html');
    assert.equal(cards.length, play.split('class="stk"').length - 1, 'a card has no address, name or number');
    assert.deepEqual(cards.map((c) => c.label), cards.map((_, i) => String(i + 1).padStart(2, '0')));
  });

  it("the search data lists the same packs, in the same order, and its positions don't skip", () => {
    const lists = [...play.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map((m) => JSON.parse(m[1])).map((d) => d.mainEntity).filter((d) => d && d['@type'] === 'ItemList');
    assert.equal(lists.length, 1, 'play/index.html should have one list in its search data');
    const items = lists[0].itemListElement;
    assert.deepEqual(items.map((i) => i.position), items.map((_, i) => i + 1));
    assert.deepEqual(items.slice(-cards.length).map(({ name, url }) => ({ name, url })), cards.map(({ name, url }) => ({ name, url })));
  });

  it('every page that says how many packs there are says the same number', () => {
    const said = [];
    for (const file of [...trackedFiles()].filter((f) => /\.(html|txt|xml)$/.test(f) && !f.startsWith('tools/tests/'))) {
      for (const [, n] of read(file).matchAll(/\b(\w+) (?:sticker )?packs\b/gi)) {
        if (NUMBERS.includes(n.toLowerCase()) || /^\d+$/.test(n)) said.push(`${file}: ${n.toLowerCase()}`);
      }
    }
    assert.deepEqual(said.sort(), ['index.html', 'play/index.html', 'social/index.html', 'tools/index.html'].map((f) => `${f}: ${word}`));
  });

  it('the figure on the home page is that number too', () => {
    const n = String(cards.length).padStart(2, '0');
    assert.ok(read('index.html').includes(`<div class="n" data-count="${n}">${n}</div><div class="l">Sticker packs</div>`), `the home page figure is not ${n}`);
  });

  it('no address that has gone is on the site', () => {
    const back = [];
    for (const file of [...trackedFiles()].filter((f) => /\.(html|txt|xml|js|json)$/.test(f) && !f.startsWith('tools/tests/'))) {
      const text = read(file).toLowerCase();
      for (const [address, was] of Object.entries(GONE)) if (text.includes(address.toLowerCase())) back.push(`${file}: ${was}`);
    }
    assert.deepEqual(back, []);
  });
});

for (const [engine, open] of [['Chromium', () => launch()], ['WebKit', () => webkit.launch()]]) {
  describe(`W31: the row of sticker cards (${engine})`, () => {
    let site;
    let browser;
    before(async () => { [site, browser] = await Promise.all([start(), open()]); });
    after(async () => { await browser.close(); await stop(site); });

    for (const width of [1440, 1024, 821, 820, 481]) {
      it(`${width}px: one row, starting where the ${width > 820 ? 'headline' : 'section'} starts, inside the page`, async () => {
        const { context, page, errors } = await newPage(browser, site.url, { viewport: { width, height: 900 } });
        try {
          await page.goto(`${site.url}/play/index.html?static=1`, { waitUntil: 'load' });
          const at = await page.evaluate(() => {
            const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width }; };
            const section = document.getElementById('stickers');
            return {
              cards: [...section.querySelectorAll('.stk')].map(box),
              headline: box(section.querySelector('h2')),
              label: box(section.querySelector('.sub-head')),
            };
          });
          const from = width > 820 ? at.headline.left : at.label.left;
          assert.ok(Math.abs(at.cards[0].left - from) <= 1, `the first card starts at ${at.cards[0].left}, not ${from}`);
          assert.ok(at.cards.every((c) => Math.abs(c.top - at.cards[0].top) <= 1), 'the cards are on more than one row');
          assert.ok(at.cards.at(-1).right <= at.label.right + 1, `the last card ends at ${at.cards.at(-1).right}, past ${at.label.right}`);
          assert.ok(at.cards.every((c) => c.width >= 120 && c.width <= 241), `card widths: ${at.cards.map((c) => Math.round(c.width))}`);
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      });
    }
  });
}
