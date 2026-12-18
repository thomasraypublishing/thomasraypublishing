'use strict';
/* og-render.cjs — renders share cards (1200x630 JPEG) from tools/og-card.html.

   Usage, from the repo root:
     node tools/og-render.cjs <out.jpg> title="..." [kicker="..."] [tags="A|B"] [accent="#F5B07A"] [bg=../path.webp] [icon=../path.png]

   Example, a Gazette post:
     node tools/og-render.cjs blog/<slug>/og.jpg title="The headline" kicker="TRP Gazette" tags="Pomagotchi"

   bg and icon are paths relative to tools/. With no title the studio card
   (images/og-card.jpg) renders. Uses the test suite's browser and server. */
const path = require('node:path');
const { launch } = require('./tests/lib/browser.js');
const { start, stop, ROOT } = require('./tests/lib/server.js');

(async () => {
  const [out, ...pairs] = process.argv.slice(2);
  if (!out) { console.error('usage: node tools/og-render.cjs <out.jpg> title="..." [kicker=] [tags=] [accent=] [bg=] [icon=]'); process.exit(2); }
  const query = new URLSearchParams();
  for (const pair of pairs) { const i = pair.indexOf('='); if (i > 0) query.set(pair.slice(0, i), pair.slice(i + 1)); }
  const site = await start();
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.goto(`${site.url}/tools/og-card.html?${query}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.resolve(ROOT, out), type: 'jpeg', quality: 88, clip: { x: 0, y: 0, width: 1200, height: 630 } });
    console.log(`wrote ${out}`);
  } finally {
    await browser.close();
    await stop(site);
  }
})();
