'use strict';
/* email-confirmed.test.js — the sign-up confirmation page receives
   "#access_token=..." from the sign-in service. It must take that out of
   the address bar and the history entry at once, use none of it, and send
   nothing anywhere. The token here is made up. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, newPage } = require('./lib/browser');

const FAKE = 'not-a-real-token';
const CASES = [
  ['a confirmed address', `#access_token=${FAKE}&refresh_token=${FAKE}&token_type=bearer&type=signup`, 'ok'],
  ['the same in the query string', `?access_token=${FAKE}`, 'ok'],
  ['an expired link', '#error=access_denied&error_code=otp_expired', 'expired'],
  ['any other error', '#error=server_error&error_code=unexpected_failure', 'failed'],
];

describe('email-confirmed.html: the sign-in token leaves the address at once (Playwright)', () => {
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

  for (const [name, suffix, section] of CASES) {
    it(name, async () => {
      const { context, page, errors } = await newPage(browser, site.url);
      try {
        const requests = [];
        page.on('request', (r) => requests.push(r.url()));
        await page.goto(`${site.url}/email-confirmed.html${suffix}`, { waitUntil: 'load' });
        const state = await page.evaluate(() => ({
          url: location.href,
          shown: [...document.querySelectorAll('main section')].filter((s) => !s.hidden).map((s) => s.id),
          html: document.documentElement.outerHTML,
          stored: JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie,
        }));
        assert.equal(state.url, `${site.url}/email-confirmed.html`, 'the address still carries what came with the link');
        assert.deepEqual(state.shown, [section], 'the wrong message is showing');
        assert.ok(!state.html.includes(FAKE), 'the token was written into the page');
        assert.ok(!state.stored.includes(FAKE), 'the token was stored');
        assert.equal(requests.filter((u) => !u.startsWith(`${site.url}/email-confirmed.html`) && !u.endsWith('/favicon.ico')).length, 0,
          `the page asked for something else:\n  ${requests.join('\n  ')}`);
        // Nothing left behind it in this tab's history either.
        await page.goto(`${site.url}/404.html`, { waitUntil: 'load' });
        await page.goBack({ waitUntil: 'load' });
        assert.equal(page.url(), `${site.url}/email-confirmed.html`, 'going Back brings the token into view again');
        await page.goBack();
        assert.equal(page.url(), 'about:blank', 'an earlier history entry still holds the link');
        assert.deepEqual(errors, [], `page/console error(s):\n  ${errors.join('\n  ')}`);
      } finally {
        await context.close();
      }
    });
  }
});
