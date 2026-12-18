'use strict';
/* reset.test.js (TRC-1703): reset-password.html never leaks a recovery
   token, code or link-error text, whatever the link looks like and however
   the password update turns out.

   The page is the one the Trade RC app repo owns (docs/reset-password.html
   there; a byte-identical copy here, because its Content-Security-Policy
   pins the one inline script by sha256 over the script's exact bytes). It
   serves BOTH Supabase projects from one URL, picking the backend from the
   recovery token's `iss` claim against a two-entry allowlist, and it talks
   to them with plain fetch: there is no supabase-js and no page-defined SDK
   object to stub. So this suite works at the NETWORK level:

     - Playwright route stubs answer for the two project origins (staging
       nzflkswaeqlciqvwvvug, production xcnrmjulnevskczfsgeo). Nothing here
       ever reaches a real Supabase host.
     - Every other cross-origin request is aborted and recorded in
       `net.blocked`; a "makes no request" scenario asserts that BOTH
       `net.calls` and `net.blocked` are empty. Every same-origin request is
       recorded in `net.site` and must be on the expected asset list and
       carry no secret (URL, headers or body).
     - Tokens are synthetic and unsigned (header.payload.signature built
       here, with an allowlisted `iss`), minted ONCE per test: the link and
       the leak check use the same token. No real link or token is used.
     - The page's Content-Security-Policy is ENFORCED in every test (nothing
       here passes bypassCSP), and a securitypolicyviolation listener fails
       the test if the page violates its own policy. That is what catches a
       stale sha256 pin: the script would not run and the form would never
       unlock. "A stale sha256 pin is caught" below proves it against a
       tampered copy of the page.
     - axe runs here (unlocked, failure with retry, success) and in
       routes.test.js. It is injected through the DevTools evaluate path
       rather than a script element (lib/browser.js injectAxe), so the
       policy stays enforced there as well.

   The security property, checked by every test that calls assertClean
   (routing, the no-request cases, link errors, the framed page, the update
   outcomes, retries, dead links, pagehide; not the layout, Show/Hide and
   markup tests): the raw token, its payload, the ?code= value, the
   link-error text, the refresh token and every password typed in the test
   are never rendered into the DOM or written to the console; no token or
   password is sent with a site request; no password goes anywhere except the
   body of the one PUT to /auth/v1/user, whose body is exactly
   {"password": <a typed password>}; and the address bar is scrubbed (no
   query, no fragment) once the page has loaded. */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, stop } = require('./lib/server');
const { launch, injectAxe, runAxe, AXE_TAGS, stubAnalytics } = require('./lib/browser');

const STAGING = { name: 'staging', ref: 'nzflkswaeqlciqvwvvug', origin: 'https://nzflkswaeqlciqvwvvug.supabase.co' };
const PRODUCTION = { name: 'production', ref: 'xcnrmjulnevskczfsgeo', origin: 'https://xcnrmjulnevskczfsgeo.supabase.co' };
const BACKEND_BY_ORIGIN = { [STAGING.origin]: STAGING, [PRODUCTION.origin]: PRODUCTION };

const MAILTO = 'mailto:contact@thomasraypublishing.com?subject=Trade%20RC%20password%20reset';
const GOOD_PASSWORD = 'correct-horse-battery';
const PAGE_PATH = '/reset-password.html';

// Every same-origin request the page may make, and nothing else.
const EXPECTED_ASSETS = new Set([
  PAGE_PATH,
  '/assets/fonts/fonts.css',
  '/trade-rc/trade-rc.css',
  '/assets/css/reveals.css',
  '/trade-rc/images/icon.png',
  '/assets/fonts/jetbrains-mono-normal-400.woff2',
  '/assets/fonts/inter-tight-normal-400.woff2',
  '/favicon.ico',
]);

// Not wildcards: Chrome does not let `*` cover Authorization.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
  'access-control-max-age': '0',
};

function b64url(text) {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Synthetic unsigned JWT. `iss` decides the backend; extra claims are marker text. */
function makeToken(claims) {
  return `${b64url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}.${b64url('sig')}`;
}

const nowSec = () => Math.floor(Date.now() / 1000);

function recoveryToken(backend, extra = {}) {
  return makeToken({ iss: `${backend.origin}/auth/v1`, sub: 'SYNTHETIC_SUB_MARKER', exp: nowSec() + 3600, ...extra });
}

const hashFor = (token, extra = '&refresh_token=SYNTHETIC_REFRESH_MARKER&type=recovery') => `#access_token=${token}${extra}`;

/** Mint ONE token and derive the link from it; the leak check reads `.token` of the same object. */
function mint(backend = STAGING, extra = {}) {
  const token = recoveryToken(backend, extra);
  return { token, hash: hashFor(token) };
}

const ok = () => ({ status: 200, body: '{"id":"SYNTHETIC_USER_ID"}' });
const fail = (status, body) => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body) });

/** What a leak looks like: every secret a scenario put in the URL. */
function secretsFor(token, extra = []) {
  const parts = token ? token.split('.') : [];
  const list = [token, parts[1], 'SYNTHETIC_SUB_MARKER', 'SYNTHETIC_REFRESH_MARKER', 'SYNTHETIC_CODE_MARKER', 'SYNTHETIC_INJECTED_MARKER', 'SYNTHETIC_SERVER_MARKER', ...extra]
    .filter(Boolean);
  // The one place the token may legitimately appear: the Authorization header of a backend call.
  list.token = token || null;
  return list;
}

/** Every password typed into a page by `fill` (or by hand through `noteTyped`), per page. */
const typedByPage = new WeakMap();
function noteTyped(page, ...passwords) {
  const list = typedByPage.get(page) || [];
  for (const password of passwords) if (password && !list.includes(password)) list.push(password);
  typedByPage.set(page, list);
}

describe('reset-password.html (Playwright, network-level stubs)', () => {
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

  const newNet = (responder = () => ok(), extra = {}) => ({ calls: [], blocked: [], site: [], responder, ...extra });

  /** Routes for one context: site origin passes (and is recorded), the two project origins are stubbed, all else aborts. */
  async function installNetwork(context, net) {
    await context.route('**/*', async (route) => {
      const request = route.request();
      let url;
      try {
        url = new URL(request.url());
      } catch {
        net.blocked.push('unparseable');
        return route.abort();
      }
      if (url.protocol === 'data:') return route.continue();
      if (url.origin === site.url) {
        net.site.push({ path: url.pathname, url: request.url(), headers: JSON.stringify(request.headers()), body: request.postData() || '' });
        if (net.hold && url.pathname === net.hold.path) await net.hold.promise;
        if (net.pageOverride && url.pathname === PAGE_PATH) {
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: net.pageOverride });
        }
        return route.continue();
      }
      if (BACKEND_BY_ORIGIN[url.origin]) {
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
        const call = {
          origin: url.origin,
          method: request.method(),
          path: url.pathname + url.search,
          headers: request.headers(),
          body: request.postData(),
        };
        net.calls.push(call);
        const answer = await net.responder(call, net.calls.filter((c) => c.method === 'PUT').length);
        if (answer.abort) return route.abort('failed');
        if (answer.hang) {
          // Never answer: the page's own 30 s fetch timeout has to fire.
          await new Promise((resolve) => setTimeout(resolve, 40000));
          return route.abort('timedout').catch(() => {});
        }
        return route.fulfill({ status: answer.status, headers: { ...CORS, 'content-type': 'application/json', ...(answer.headers || {}) }, body: answer.body });
      }
      net.blocked.push(request.url());
      return route.abort();
    });
  }

  /**
   * Opens the page and hands a session to `fn`. The link is `search` + `hash`
   * appended to /reset-password.html. By default waits until the page has left
   * its static "Checking" lede (it does so at DOMContentLoaded, so this is a
   * real condition, not a sleep).
   */
  async function withPage({ search = '', hash = '', responder = () => ok(), viewport = { width: 375, height: 812 }, js = true, colorScheme, hold, waitUntil = 'load' } = {}, fn) {
    const context = await browser.newContext({ viewport, javaScriptEnabled: js, ...(colorScheme ? { colorScheme } : {}) });
    const net = newNet(responder);
    if (hold) {
      // Answer nothing for this site path until the test calls net.hold.release().
      net.hold = { path: hold };
      net.hold.promise = new Promise((resolve) => { net.hold.release = resolve; });
    }
    const consoleText = [];
    const pageErrors = [];
    try {
      await installNetwork(context, net);
      const page = await context.newPage();
      page.on('console', (m) => consoleText.push(m.text()));
      page.on('pageerror', (e) => pageErrors.push(e.message || String(e)));
      await page.addInitScript(() => {
        window.__csp = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`.slice(0, 200));
        });
      });
      await page.goto(`${site.url}${PAGE_PATH}${search}${hash}`, { waitUntil });
      if (js) {
        await page.waitForFunction(() => !/^Checking/.test(document.getElementById('lede').textContent), null, { timeout: 5000 });
      }
      await fn({ page, net, consoleText, pageErrors });
    } finally {
      if (net.hold) net.hold.release();
      await context.close();
    }
  }

  const state = (page) => page.evaluate(() => ({
    lede: document.getElementById('lede').textContent.trim(),
    status: document.getElementById('status').textContent.trim(),
    statusClass: document.getElementById('status').className,
    formEnabled: !document.getElementById('password').disabled,
    submitEnabled: !document.getElementById('submit').disabled,
    submitText: document.getElementById('submit').textContent,
    retryShown: !document.getElementById('retry').hidden && document.getElementById('retry').offsetParent !== null,
    contactShown: !document.getElementById('contact').hidden && document.getElementById('contact').offsetParent !== null,
    returnShown: !document.getElementById('returnLink').classList.contains('hidden'),
    activeId: document.activeElement && document.activeElement.id,
    url: location.href,
    csp: window.__csp,
  }));

  /**
   * Shared security assertions: no leak into DOM/console/URL, no CSP violation, no
   * page error, and every same-origin request is an expected asset that carries no secret.
   */
  async function assertClean({ page, net, consoleText, pageErrors }, secretList, label) {
    const typed = typedByPage.get(page) || [];
    const secrets = [...new Set([...secretList, ...typed])];
    const token = secretList.token || null;
    const html = await page.evaluate(() => document.documentElement.outerHTML + ' ' + document.title);
    for (const secret of secrets) {
      assert.ok(!html.includes(secret), `${label}: a secret reached the DOM (${secret.slice(0, 18)}...)`);
      assert.deepEqual(consoleText.filter((t) => t.includes(secret)), [], `${label}: a secret reached the console`);
      for (const req of net.site) {
        // The document request itself necessarily carries a ?query link; everything else must not.
        const urlLeak = req.path !== PAGE_PATH && req.url.includes(secret);
        assert.ok(!urlLeak && !req.headers.includes(secret) && !req.body.includes(secret), `${label}: a secret was sent with a request for ${req.path}`);
      }
    }
    // Backend calls: no secret anywhere except the token in Authorization and the password in the PUT body.
    for (const call of net.calls) {
      const isPut = call.method === 'PUT' && call.path === '/auth/v1/user';
      const { authorization, ...otherHeaders } = call.headers;
      const haystack = `${call.path} ${JSON.stringify(otherHeaders)} ${isPut ? '' : call.body || ''}`;
      for (const secret of secrets) {
        assert.ok(!haystack.includes(secret), `${label}: a secret was sent in a ${call.method} ${call.path} call (${secret.slice(0, 18)}...)`);
      }
      if (authorization !== undefined && token) assert.equal(authorization, `Bearer ${token}`, `${label}: unexpected Authorization on ${call.method} ${call.path}`);
      if (isPut) {
        const body = JSON.parse(call.body);
        assert.deepEqual(Object.keys(body), ['password'], `${label}: the PUT body must carry the password and nothing else`);
        assert.ok(typed.includes(body.password), `${label}: the PUT body is not a password typed in this test`);
      }
    }
    const unexpected = net.site.map((r) => r.path).filter((p) => !EXPECTED_ASSETS.has(p));
    assert.deepEqual(unexpected, [], `${label}: unexpected same-origin request(s): ${unexpected.join(', ')}`);
    const st = await state(page);
    assert.equal(st.url, `${site.url}${PAGE_PATH}`, `${label}: the address bar still carries the link`);
    assert.deepEqual(st.csp, [], `${label}: the page violated its own CSP: ${st.csp.join(' | ')}`);
    assert.deepEqual(pageErrors, [], `${label}: uncaught page error(s): ${pageErrors.join(' | ')}`);
  }

  const fill = async (page, password = GOOD_PASSWORD, confirm = password) => {
    noteTyped(page, password, confirm);
    await page.fill('#password', password);
    await page.fill('#confirm', confirm);
  };

  const waitForCall = async (page, net, predicate) => {
    for (let i = 0; i < 60 && !net.calls.some(predicate); i += 1) await page.waitForTimeout(50);
    return net.calls.find(predicate);
  };

  const assertNoViolations = async (page, label) => {
    await injectAxe(page);
    const results = await runAxe(page, AXE_TAGS);
    const report = results.violations.map((v) => `[${v.impact}] ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`).join('\n');
    assert.equal(results.violations.length, 0, `${label}: axe violation(s):\n${report}`);
  };

  // First occurrence wins, as in a browser; a repeated directive name fails the test.
  const parseCsp = (content) => {
    const map = {};
    const repeated = [];
    for (const d of content.split(';').map((x) => x.trim().split(/\s+/)).filter((x) => x[0])) {
      if (Object.prototype.hasOwnProperty.call(map, d[0])) repeated.push(d[0]);
      else map[d[0]] = d.slice(1);
    }
    assert.deepEqual(repeated, [], `the CSP repeats a directive: ${repeated.join(', ')}`);
    return map;
  };

  // ---------------------------------------------------------------- routing

  describe('routing by the recovery token issuer (CSP enforced)', () => {
    for (const backend of [STAGING, PRODUCTION]) {
      it(`a ${backend.name}-issued token unlocks, and the update goes to the ${backend.name} origin only`, async () => {
        const link = mint(backend);
        await withPage(link, async (s) => {
          const st = await state(s.page);
          assert.equal(st.formEnabled, true, `form stayed locked (CSP violations: ${st.csp.join(' | ')})`);
          assert.match(st.lede, /^Enter a new password/);
          assert.equal(s.net.calls.length, 0, 'the page made a request before the password was submitted');
          assert.deepEqual(s.net.blocked, []);
          // Checked while unlocked too: the success copy would overwrite a leak into the lede.
          await assertClean(s, secretsFor(link.token), `${backend.name} (unlocked)`);

          await fill(s.page);
          await s.page.click('#submit');
          await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');

          const put = s.net.calls.find((c) => c.method === 'PUT');
          assert.ok(put, 'no PUT was made');
          assert.equal(put.origin, backend.origin);
          assert.equal(put.path, '/auth/v1/user');
          assert.equal(put.headers.authorization, `Bearer ${link.token}`);
          assert.deepEqual(JSON.parse(put.body), { password: GOOD_PASSWORD });
          // The apikey is the matching project's anon key.
          const keyPayload = JSON.parse(Buffer.from(put.headers.apikey.split('.')[1], 'base64url').toString('utf8'));
          assert.equal(keyPayload.role, 'anon');
          assert.equal(keyPayload.ref, backend.ref);
          // Best-effort sign-out of the recovery session, to the same origin only.
          const logout = await waitForCall(s.page, s.net, (c) => c.method === 'POST');
          assert.ok(logout, 'the recovery session was not ended');
          assert.equal(logout.origin, backend.origin);
          assert.equal(logout.path, '/auth/v1/logout?scope=local');
          assert.ok(s.net.calls.every((c) => c.origin === backend.origin), 'a request left for the other backend');
          assert.deepEqual(s.net.blocked, []);
          await assertClean(s, secretsFor(link.token), backend.name);
        });
      });
    }

    const stagingToken = recoveryToken(STAGING);
    const noRequestCases = (() => {
      const t = (claims) => makeToken(claims);
      const entry = (token, hash) => ({ token, hash: hash !== undefined ? hash : hashFor(token) });
      const evil = t({ iss: 'https://evil.example/auth/v1', exp: nowSec() + 3600 });
      const lookalike = t({ iss: `https://${STAGING.ref}.supabase.co.evil.example/auth/v1` });
      const http = t({ iss: `http://${STAGING.ref}.supabase.co/auth/v1` });
      const noIss = t({ sub: 'SYNTHETIC_SUB_MARKER' });
      const expired = recoveryToken(STAGING, { exp: nowSec() - 60 });
      const [h, p, sg] = stagingToken.split('.');
      return {
        'an unknown issuer': entry(evil),
        'a look-alike issuer host': entry(lookalike),
        'a plain-http issuer': entry(http),
        'a token without an issuer': entry(noIss),
        'an already-expired token': entry(expired),
        'a malformed token': entry('SYNTHETIC_NOT_A_JWT_MARKER', '#access_token=SYNTHETIC_NOT_A_JWT_MARKER'),
        'a token with a newline in its header': entry(`${h}\n.${p}.${sg}`, `#access_token=${encodeURIComponent(`${h}\n.${p}.${sg}`)}&type=recovery`),
        'a token with a non-Latin-1 character in its signature': entry(`${h}.${p}.sigŁ`, `#access_token=${encodeURIComponent(`${h}.${p}.sigŁ`)}&type=recovery`),
        'a token with a non-Latin-1 character in its header': entry(`${h}Ł.${p}.${sg}`, `#access_token=${encodeURIComponent(`${h}Ł.${p}.${sg}`)}&type=recovery`),
        'a token that is not a recovery token': entry(stagingToken, hashFor(stagingToken, '&type=signup')),
        'no token': entry(null, ''),
        'an empty token': entry(null, '#access_token='),
        'a token in the query string only': { token: stagingToken, search: `?access_token=${stagingToken}&type=recovery` },
      };
    })();
    for (const [name, link] of Object.entries(noRequestCases)) {
      it(`${name} locks the form and makes zero requests`, async () => {
        await withPage(link, async (s) => {
          const st = await state(s.page);
          assert.equal(st.formEnabled, false);
          assert.equal(st.submitEnabled, false);
          assert.equal(st.contactShown, true, 'a locked page offers the contact line');
          assert.equal(st.retryShown, false);
          assert.equal(s.net.calls.length, 0, 'a request reached a backend');
          assert.deepEqual(s.net.blocked, [], 'a request left for another host');
          const wantsNoToken = /^(no token|an empty token|a token in the query)/.test(name);
          assert.match(st.lede, wantsNoToken ? /did not receive a reset token/ : /invalid or has expired/);
          await assertClean(s, secretsFor(link.token, ['SYNTHETIC_NOT_A_JWT_MARKER']), name);
        });
      });
    }

    it('an encoded parameter name is decoded once: an encoded access_token still routes; an encoded error still locks', async () => {
      const link = mint(STAGING);
      await withPage({ hash: `#%61ccess_token=${link.token}&type=recovery` }, async (s) => {
        assert.equal((await state(s.page)).formEnabled, true);
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        assert.equal(s.net.calls.find((c) => c.method === 'PUT').headers.authorization, `Bearer ${link.token}`);
        await assertClean(s, secretsFor(link.token), 'encoded access_token');
      });
      const link2 = mint(STAGING);
      await withPage({ hash: `#%65rror=access_denied&access_token=${link2.token}` }, async (s) => {
        const st = await state(s.page);
        assert.equal(st.formEnabled, false, 'an encoded error name must still lock');
        assert.match(st.lede, /invalid or has expired/);
        assert.equal(s.net.calls.length, 0);
        await assertClean(s, secretsFor(link2.token), 'encoded error');
      });
    });

    it('a duplicate access_token: the first one is used for routing AND for the Authorization header, never mixed', async () => {
      const first = recoveryToken(PRODUCTION);
      const second = recoveryToken(STAGING);
      await withPage({ hash: `#access_token=${first}&access_token=${second}&type=recovery` }, async (s) => {
        assert.equal((await state(s.page)).formEnabled, true);
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        const put = s.net.calls.find((c) => c.method === 'PUT');
        assert.equal(put.origin, PRODUCTION.origin);
        assert.equal(put.headers.authorization, `Bearer ${first}`);
        assert.ok(s.net.calls.every((c) => c.origin === PRODUCTION.origin && !(c.headers.authorization || '').includes(second)), 'the second token was used');
        await assertClean(s, secretsFor(first, [second]), 'duplicate access_token');
      });
      // A bad first token is not rescued by a good second one.
      const good = recoveryToken(STAGING);
      await withPage({ hash: `#access_token=SYNTHETIC_NOT_A_JWT_MARKER&access_token=${good}&type=recovery` }, async (s) => {
        assert.equal((await state(s.page)).formEnabled, false);
        assert.equal(s.net.calls.length, 0);
        await assertClean(s, secretsFor(good, ['SYNTHETIC_NOT_A_JWT_MARKER']), 'bad first duplicate');
      });
    });

    it('the address bar is clean and the form unlocked at DOMContentLoaded, while a stylesheet is still unanswered', async () => {
      const link = mint();
      await withPage({ ...link, hold: '/trade-rc/trade-rc.css', waitUntil: 'domcontentloaded' }, async (s) => {
        const st = await state(s.page);
        assert.equal(st.url, `${site.url}${PAGE_PATH}`, 'the link was still in the address bar');
        assert.equal(st.formEnabled, true);
        assert.ok(s.net.site.some((r) => r.path === '/trade-rc/trade-rc.css'), 'the stylesheet request was never made, so the hold proves nothing');
        s.net.hold.release();
        await s.page.waitForLoadState('load');
        await assertClean(s, secretsFor(link.token), 'held stylesheet');
      });
    });

    it('a ? inside the fragment is just part of a value: it unlocks normally and its text is never shown or sent', async () => {
      const link = mint(STAGING);
      await withPage({ hash: `#access_token=${link.token}&refresh_token=r?code=SYNTHETIC_CODE_MARKER&type=recovery` }, async (s) => {
        assert.equal((await state(s.page)).formEnabled, true);
        await assertClean(s, secretsFor(link.token), 'fragment with ?');
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        assert.equal(s.net.calls.find((c) => c.method === 'PUT').origin, STAGING.origin);
        await assertClean(s, secretsFor(link.token), 'fragment with ? (done)');
      });
    });

    it('a leading ? at the start of the fragment is ignored by the URL parser: the token is still routed and sent consistently', async () => {
      const link = mint(STAGING);
      await withPage({ hash: `#?access_token=${link.token}&type=recovery` }, async (s) => {
        assert.equal((await state(s.page)).formEnabled, true);
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        const put = s.net.calls.find((c) => c.method === 'PUT');
        assert.equal(put.origin, STAGING.origin);
        assert.equal(put.headers.authorization, `Bearer ${link.token}`);
        await assertClean(s, secretsFor(link.token), 'leading ? in fragment');
      });
    });

    it('?code= (PKCE) locks with the browser-completion copy and makes zero requests, even beside a valid token', async () => {
      const link = mint(STAGING);
      for (const l of [{ search: '?code=SYNTHETIC_CODE_MARKER' }, { search: '?code=SYNTHETIC_CODE_MARKER', hash: link.hash }]) {
        await withPage(l, async (s) => {
          const st = await state(s.page);
          assert.equal(st.formEnabled, false);
          assert.match(st.lede, /could not be completed in the browser/);
          assert.equal(st.contactShown, true);
          assert.equal(s.net.calls.length, 0);
          assert.deepEqual(s.net.blocked, []);
          await assertClean(s, secretsFor(link.token), `code link ${l.hash ? 'with token' : 'alone'}`);
        });
      }
    });

    it('a link that carries an error (fragment or query) locks as invalid/expired, renders none of its text, makes zero requests', async () => {
      const link = mint(STAGING);
      const links = [
        { hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired' },
        { hash: '#error=access_denied&error_code=otp_expired&error_description=SYNTHETIC_INJECTED_MARKER+call+555' },
        { hash: '#error_description=%25' },
        { search: '?error_code=otp_expired&error_description=SYNTHETIC_INJECTED_MARKER' },
        { search: '?error=access_denied' },
        { hash: `#error_description=expired&access_token=${link.token}&type=recovery` },
      ];
      for (const l of links) {
        await withPage(l, async (s) => {
          const st = await state(s.page);
          assert.equal(st.formEnabled, false, JSON.stringify(l).slice(0, 80));
          assert.match(st.lede, /invalid or has expired/);
          assert.equal(st.contactShown, true);
          assert.equal(s.net.calls.length, 0);
          assert.deepEqual(s.net.blocked, []);
          await assertClean(s, secretsFor(link.token, ['call 555']), JSON.stringify(l).slice(0, 80));
        });
      }
    });

    it('the page inside a frame locks, makes zero requests, and the frame URL and console carry no secret', async () => {
      const link = mint(STAGING);
      const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const net = newNet();
      const consoleText = [];
      try {
        await installNetwork(context, net);
        await stubAnalytics(context); // the framing page (index.html) carries the analytics tag
        const page = await context.newPage();
        page.on('console', (m) => consoleText.push(m.text()));
        await page.goto(`${site.url}/index.html`, { waitUntil: 'load' });
        await page.evaluate((src) => {
          const frame = document.createElement('iframe');
          frame.id = 'reset-frame';
          frame.src = src;
          document.body.appendChild(frame);
        }, `${PAGE_PATH}${link.hash}`);
        await page.waitForFunction(() => {
          const f = document.getElementById('reset-frame');
          const doc = f && f.contentDocument;
          return doc && doc.getElementById('lede') && !/^Checking/.test(doc.getElementById('lede').textContent);
        }, null, { timeout: 5000 });
        const framed = await page.evaluate(() => {
          const doc = document.getElementById('reset-frame').contentDocument;
          return { disabled: doc.getElementById('password').disabled, lede: doc.getElementById('lede').textContent, html: doc.documentElement.outerHTML, url: doc.location.href };
        });
        assert.equal(framed.disabled, true, 'a framed page must not unlock');
        assert.match(framed.lede, /invalid or has expired/);
        assert.equal(framed.url, `${site.url}${PAGE_PATH}`, 'the frame URL still carries the link');
        for (const secret of secretsFor(link.token)) {
          assert.ok(!framed.html.includes(secret), 'a secret reached the framed DOM');
          assert.deepEqual(consoleText.filter((t) => t.includes(secret)), [], 'a secret reached the console');
        }
        assert.equal(net.calls.length, 0);
        assert.deepEqual(net.blocked, []);
      } finally {
        await context.close();
      }
    });
  });

  // ---------------------------------------------------------- update results

  describe('password update outcomes', () => {
    it('validation errors make no request: too short, mismatch', async () => {
      await withPage(mint(), async (s) => {
        await fill(s.page, 'short', 'short');
        await s.page.click('#submit');
        assert.match((await state(s.page)).status, /at least 8 characters/);
        assert.equal(await s.page.getAttribute('#password', 'aria-invalid'), 'true');
        await fill(s.page, GOOD_PASSWORD, `${GOOD_PASSWORD}x`);
        await s.page.click('#submit');
        assert.match((await state(s.page)).status, /do not match/);
        assert.equal(await s.page.getAttribute('#confirm', 'aria-invalid'), 'true');
        assert.equal(s.net.calls.length, 0);
        assert.equal((await state(s.page)).contactShown, false, 'a typing mistake is not a stuck state');
      });
    });

    // [name, answer, status copy, retryable (Try again + contact shown)]
    const rejections = [
      ['weak password (length, breach)', fail(422, { error_code: 'weak_password', msg: 'SYNTHETIC_SERVER_MARKER', weak_password: { reasons: ['length', 'pwned'] } }), /too short\..*known data breach/, false],
      ['weak password (characters)', fail(422, { error_code: 'weak_password', msg: 'SYNTHETIC_SERVER_MARKER', weak_password: { reasons: ['characters'] } }), /mix of letters, numbers and symbols/, false],
      ['weak password (no reasons)', fail(422, { error_code: 'weak_password', msg: 'SYNTHETIC_SERVER_MARKER' }), /does not meet the requirements/, false],
      ['same password on a first attempt', fail(422, { error_code: 'same_password', msg: 'SYNTHETIC_SERVER_MARKER' }), /^That is already your password\. Choose a different one, or return to the Trade RC app and sign in with it\.$/, false],
      ['an unrecognised error', fail(500, { error_code: 'unexpected_failure', msg: 'SYNTHETIC_SERVER_MARKER' }), /^That did not work\. Try again, or request a new link in the Trade RC app\.$/, true],
      ['a non-JSON error body', fail(422, '<html>SYNTHETIC_SERVER_MARKER</html>'), /^That did not work\./, true],
      ['a 200 whose body has no user id', fail(200, '{}'), /^That did not work\./, true],
      ['a 200 with a non-JSON body', fail(200, '<html>ok SYNTHETIC_SERVER_MARKER</html>'), /^That did not work\./, true],
      ['429', fail(429, { msg: 'SYNTHETIC_SERVER_MARKER' }), /sign-in service is busy/, true],
      ['502', fail(502, '<html>SYNTHETIC_SERVER_MARKER</html>'), /sign-in service is busy/, true],
      ['503', fail(503, { msg: 'SYNTHETIC_SERVER_MARKER' }), /sign-in service is busy/, true],
      ['504', fail(504, ''), /did not answer in time\. The password may still have been updated/, true],
    ];
    for (const [name, answer, status, retryable] of rejections) {
      it(`${name}: fixed copy, the server's text never shown, the form stays usable${retryable ? ', Try again and the contact line show' : ''}`, async () => {
        const link = mint();
        await withPage({ ...link, responder: () => answer }, async (s) => {
          await fill(s.page);
          await s.page.click('#submit');
          await s.page.waitForFunction(() => document.getElementById('status').textContent !== '');
          const st = await state(s.page);
          assert.match(st.status, status);
          assert.equal(st.statusClass, 'status error');
          assert.equal(st.formEnabled, true);
          assert.equal(st.submitEnabled, true);
          assert.equal(st.submitText, 'Update password');
          assert.equal(st.retryShown, retryable);
          assert.equal(st.contactShown, retryable);
          assert.equal(s.net.calls.filter((c) => c.method === 'PUT').length, 1);
          await assertClean(s, secretsFor(link.token), name);
        });
      });
    }

    for (const [name, answer] of [
      ['401', fail(401, { msg: 'JWT expired' })],
      ['403', fail(403, { msg: 'forbidden' })],
      ['session_not_found', fail(422, { error_code: 'session_not_found' })],
      ['bad_jwt', fail(422, { error_code: 'bad_jwt' })],
    ]) {
      it(`${name} means the link is dead: the form locks with the invalid/expired copy, the fields are emptied, focus moves to the message`, async () => {
        const link = mint();
        await withPage({ ...link, responder: () => answer }, async (s) => {
          await fill(s.page);
          await s.page.click('#submit');
          await s.page.waitForFunction(() => document.getElementById('password').disabled);
          const st = await state(s.page);
          assert.match(st.lede, /invalid or has expired/);
          assert.equal(st.submitEnabled, false);
          assert.equal(st.contactShown, true);
          assert.equal(st.retryShown, false);
          assert.equal(st.activeId, 'lede', 'focus must land on the message when the form locks after a submit');
          assert.equal(await s.page.inputValue('#password'), '');
          assert.equal(await s.page.inputValue('#confirm'), '');
          assert.equal(s.net.calls.filter((c) => c.method === 'PUT').length, 1);
          await assertClean(s, secretsFor(link.token), name);
        });
      });
    }

    it('a network failure shows Try again and the contact line; Try again sends what the fields hold now and succeeds', async () => {
      const link = mint();
      await withPage({ ...link, responder: (call, n) => (n === 1 ? { abort: true } : ok()) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        let st = await state(s.page);
        assert.match(st.status, /could not be reached/);
        assert.equal(st.retryShown, true);
        assert.equal(st.contactShown, true);
        assert.equal(st.formEnabled, true, 'the typed password must still be there to resend');
        assert.equal(st.activeId, 'retry', 'focus moves to Try again');
        assert.equal(await s.page.inputValue('#password'), GOOD_PASSWORD);

        await s.page.click('#retry');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        st = await state(s.page);
        assert.equal(st.retryShown, false);
        assert.equal(st.contactShown, false);
        assert.equal(st.returnShown, true);
        const puts = s.net.calls.filter((c) => c.method === 'PUT');
        assert.equal(puts.length, 2);
        assert.deepEqual(JSON.parse(puts[1].body), { password: GOOD_PASSWORD });
        await assertClean(s, secretsFor(link.token), 'network retry');
      });
    });

    it('a resend that answers same_password after a network failure means the first request landed: success, and the session is ended', async () => {
      const link = mint();
      await withPage({ ...link, responder: (call, n) => (n === 1 ? { abort: true } : fail(422, { error_code: 'same_password', msg: 'SYNTHETIC_SERVER_MARKER' })) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        await s.page.click('#retry');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        const st = await state(s.page);
        assert.equal(st.statusClass, 'status success');
        assert.equal(st.lede, 'Your password is set.');
        assert.equal(st.status, 'Your password is set. Return to the Trade RC app and sign in with it.');
        assert.equal(st.returnShown, true);
        assert.ok(await waitForCall(s.page, s.net, (c) => c.method === 'POST' && c.path === '/auth/v1/logout?scope=local'), 'the recovery session was not ended');
        await assertClean(s, secretsFor(link.token), 'same_password after retry');
      });
    });

    it('a resend with a DIFFERENT password that answers same_password stays a rejection', async () => {
      const link = mint();
      await withPage({ ...link, responder: (call, n) => (n === 1 ? { abort: true } : fail(422, { error_code: 'same_password' })) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        await fill(s.page, 'another-long-password');
        await s.page.click('#submit');
        await s.page.waitForFunction(() => /already your password/.test(document.getElementById('status').textContent));
        const st = await state(s.page);
        assert.equal(st.statusClass, 'status error');
        assert.equal(st.returnShown, false);
        assert.equal(s.net.calls.some((c) => c.method === 'POST'), false, 'the session must not be ended on a rejection');
      });
    });

    it('a pagehide while a resend is in flight locks the page; when the answer is same_password the recovery session is still ended and the page is not touched', async () => {
      const link = mint();
      let answer;
      const gate = new Promise((resolve) => { answer = resolve; });
      const responder = async (call, n) => {
        if (n === 1) return { abort: true };
        await gate;
        return fail(422, { error_code: 'same_password' });
      };
      await withPage({ ...link, responder }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        await s.page.click('#retry');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Updating\u2026');
        await s.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        let st = await state(s.page);
        assert.equal(st.lede, 'This page was closed. If you had just submitted, try signing in with your new password first. Otherwise request a new link in the Trade RC app.');
        assert.equal(st.submitText, 'Update password');
        assert.equal(st.status, '');
        assert.equal(await s.page.getAttribute('#form', 'aria-busy'), null);
        answer();
        assert.ok(await waitForCall(s.page, s.net, (c) => c.method === 'POST' && c.path === '/auth/v1/logout?scope=local'), 'the recovery session was not ended');
        st = await state(s.page);
        assert.equal(st.lede.startsWith('This page was closed.'), true, 'the late answer must not change the page');
        assert.equal(st.returnShown, false);
        assert.equal(st.status, '');
        await assertClean(s, secretsFor(link.token), 'pagehide during resend');
      });
    });

    it('a dead-session answer (401) to a resend of the pending password locks with the hedge copy, not the plain expired copy', async () => {
      const link = mint();
      await withPage({ ...link, responder: (call, n) => (n === 1 ? { abort: true } : fail(401, { msg: 'JWT expired' })) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        await s.page.click('#retry');
        await s.page.waitForFunction(() => document.getElementById('password').disabled);
        const st = await state(s.page);
        assert.equal(st.lede, 'This link can no longer be used. If you had just submitted, try signing in with your new password first. Otherwise request a new link in the Trade RC app.');
        assert.equal(st.formEnabled, false);
        assert.equal(st.activeId, 'lede');
        assert.equal(await s.page.inputValue('#password'), '');
        assert.equal(s.net.calls.some((c) => c.method === 'POST'), false);
        await assertClean(s, secretsFor(link.token), 'dead session after resend');
      });
    });

    it('a weak_password rejection followed by same_password for the same password stays a rejection (only a retryable failure arms the success reading)', async () => {
      const link = mint();
      await withPage({ ...link, responder: (call, n) => (n === 1 ? fail(422, { error_code: 'weak_password', weak_password: { reasons: ['length'] } }) : fail(422, { error_code: 'same_password' })) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => /too short/.test(document.getElementById('status').textContent));
        await s.page.click('#submit');
        await s.page.waitForFunction(() => /already your password/.test(document.getElementById('status').textContent));
        const st = await state(s.page);
        assert.equal(st.statusClass, 'status error');
        assert.equal(st.returnShown, false);
        assert.equal(st.submitEnabled, true);
        assert.equal(s.net.calls.some((c) => c.method === 'POST'), false, 'the session must not be ended on a rejection');
        await assertClean(s, secretsFor(link.token), 'weak then same_password');
      });
    });

    it('a timeout (the page gives up after 30 s) shows the may-have-updated copy, Try again and the contact line; a resend answering same_password is success', async () => {
      const link = mint();
      await withPage({ ...link, responder: (call, n) => (n === 1 ? { hang: true } : fail(422, { error_code: 'same_password' })) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden, null, { timeout: 36000 });
        let st = await state(s.page);
        assert.match(st.status, /did not answer in time\. The password may still have been updated/);
        assert.equal(st.retryShown, true);
        assert.equal(st.contactShown, true);
        assert.equal(st.submitEnabled, true);
        assert.equal(s.net.calls.filter((c) => c.method === 'PUT').length, 1);

        await s.page.click('#retry');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        st = await state(s.page);
        assert.equal(st.statusClass, 'status success');
        assert.equal(st.lede, 'Your password is set.');
        assert.equal(st.status, 'Your password is set. Return to the Trade RC app and sign in with it.');
        assert.ok(await waitForCall(s.page, s.net, (c) => c.method === 'POST' && c.path === '/auth/v1/logout?scope=local'), 'the recovery session was not ended');
        await assertClean(s, secretsFor(link.token), 'timeout then same_password');
      });
    });

    it('success: the return link and a success message show, the fields clear and lock, Show/Hide lock, the session is ended', async () => {
      await withPage(mint(), async (s) => {
        await fill(s.page);
        await s.page.click('#togglePassword');
        await s.page.click('#toggleConfirm');
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        const st = await state(s.page);
        assert.equal(st.lede, 'Password updated successfully.');
        assert.match(st.status, /Your password has been updated/);
        assert.equal(st.statusClass, 'status success');
        assert.equal(st.returnShown, true);
        assert.equal(st.activeId, 'returnLink');
        assert.equal(st.formEnabled, false);
        assert.equal(st.contactShown, false, 'no contact line on success');
        assert.equal(await s.page.getAttribute('#returnLink', 'href'), 'traderc://');
        const after = await s.page.evaluate(() => ({
          types: [document.getElementById('password').type, document.getElementById('confirm').type],
          values: [document.getElementById('password').value, document.getElementById('confirm').value],
          disabled: [document.getElementById('togglePassword').disabled, document.getElementById('toggleConfirm').disabled],
        }));
        assert.deepEqual(after.types, ['password', 'password']);
        assert.deepEqual(after.values, ['', '']);
        assert.deepEqual(after.disabled, [true, true]);
        assert.ok(await waitForCall(s.page, s.net, (c) => c.method === 'POST' && c.path === '/auth/v1/logout?scope=local'));
        // A second submit after success is a no-op (the route is gone).
        const before = s.net.calls.length;
        await s.page.evaluate(() => document.getElementById('form').requestSubmit());
        await s.page.waitForTimeout(100);
        assert.equal(s.net.calls.length, before);
      });
    });

    it('the update request refuses redirects: a 307 to the same backend is not followed, the page shows an error and no return link', async () => {
      const link = mint();
      const location = `${STAGING.origin}/auth/v1/user`;
      // If the page followed the redirect it would PUT a second time and get a success.
      await withPage({ ...link, responder: (call, n) => (n === 1 ? { status: 307, headers: { location }, body: '' } : ok()) }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        const st = await state(s.page);
        assert.equal(st.statusClass, 'status error');
        assert.match(st.status, /could not be reached/);
        assert.equal(st.returnShown, false);
        assert.equal(st.submitText, 'Update password');
        await s.page.waitForTimeout(300);
        assert.equal(s.net.calls.filter((c) => c.method === 'PUT').length, 1, 'the redirect was followed');
        assert.equal(s.net.calls.some((c) => c.method === 'POST'), false, 'the session must not be ended');
        await assertClean(s, secretsFor(link.token), 'redirect');
      });
    });

    it('a pagehide event clears both fields, drops the token and locks the form with the page-closed copy; nothing can be submitted afterwards', async () => {
      const link = mint();
      await withPage(link, async (s) => {
        await fill(s.page);
        // Synthetic events: this proves the page's own handler, not a real back/forward-cache restore.
        await s.page.evaluate(() => {
          window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
          window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        });
        const st = await state(s.page);
        assert.equal(st.formEnabled, false);
        assert.equal(st.submitEnabled, false);
        assert.equal(st.lede, 'This page was closed. If you had just submitted, try signing in with your new password first. Otherwise request a new link in the Trade RC app.');
        assert.equal(st.status, '');
        assert.equal(st.submitText, 'Update password');
        assert.equal(st.contactShown, true);
        assert.equal(await s.page.inputValue('#password'), '');
        assert.equal(await s.page.inputValue('#confirm'), '');
        // Nothing can be submitted any more, even by script.
        await s.page.evaluate(() => document.getElementById('form').requestSubmit());
        await s.page.waitForTimeout(150);
        assert.equal(s.net.calls.length, 0);
        await assertClean(s, secretsFor(link.token), 'after pagehide');
      });
    });

    it('pagehide after success leaves the success screen as it was', async () => {
      await withPage(mint(), async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        await s.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
        const st = await state(s.page);
        assert.equal(st.lede, 'Password updated successfully.');
        assert.equal(st.returnShown, true);
      });
    });
  });

  // ---------------------------------------------------------------- axe

  describe('axe under the enforced CSP', () => {
    it('unlocked', async () => {
      await withPage({ ...mint(), viewport: { width: 1280, height: 900 } }, async (s) => {
        assert.equal((await state(s.page)).formEnabled, true);
        await assertNoViolations(s.page, 'unlocked');
      });
    });

    it('failure with Try again and the contact line', async () => {
      await withPage({ ...mint(), responder: () => ({ abort: true }), viewport: { width: 1280, height: 900 } }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => !document.getElementById('retry').hidden);
        await assertNoViolations(s.page, 'failure with retry');
      });
    });

    it('success', async () => {
      await withPage({ ...mint(), viewport: { width: 1280, height: 900 } }, async (s) => {
        await fill(s.page);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('submit').textContent === 'Done');
        await assertNoViolations(s.page, 'success');
      });
    });
  });

  // --------------------------------------------------------- the page itself

  describe('CSP and markup', () => {
    it('the CSP is hash-pinned, the whole directive map is as reviewed, and the page has one bare inline script and no site script or SDK', async () => {
      const html = await (await fetch(`${site.url}${PAGE_PATH}`)).text();
      const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
      assert.ok(meta, 'CSP meta missing');
      const csp = parseCsp(meta[1]);
      const pin = csp['script-src'] && csp['script-src'][0];
      assert.match(pin || '', /^'sha256-[A-Za-z0-9+/=]+'$/);
      assert.deepEqual(csp, {
        'default-src': ["'none'"],
        'script-src': [pin],
        'style-src': ["'self'", "'unsafe-inline'"],
        'font-src': ["'self'"],
        'img-src': ["'self'"],
        'connect-src': [STAGING.origin, PRODUCTION.origin],
        'base-uri': ["'none'"],
        'form-action': ["'none'"],
      });
      assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<link'), 'the CSP must precede every link');
      assert.ok(html.indexOf('name="referrer"') < html.indexOf('<link') && html.indexOf('name="referrer"') !== -1, 'the referrer meta must precede every link');
      assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'the CSP must precede the first script');
      assert.ok(html.indexOf('name="referrer"') < html.indexOf('<script'), 'the referrer meta must precede the first script');
      // The scrub runs before any stylesheet is requested: the script sits in <head> ahead of every link and style.
      assert.ok(html.indexOf('<script') < html.indexOf('<link') && html.indexOf('<script') < html.indexOf('<style'), 'the script must precede every link and style');
      assert.ok(html.indexOf('</script>') < html.indexOf('</head>'), 'the script must be in <head>');
      const tags = html.match(/<script\b[^>]*>/gi) || [];
      assert.deepEqual(tags, ['<script>'], `unexpected script tags: ${tags.join(' ')}`);
      assert.ok(!/paw-head\.js|paw-reveal\.js|craft\.js|assets\/vendor|supabase-js-\d/.test(html), 'a site script or the vendored SDK file is referenced');
      assert.match(html, /<meta name="referrer" content="no-referrer">/);
    });

    it('a stale sha256 pin is caught: a tampered copy of the page never unlocks, makes no backend call, and the policy reports the blocked script', async () => {
      const html = await (await fetch(`${site.url}${PAGE_PATH}`)).text();
      const tampered = html.replace("'use strict';", "'use strict'; /* one byte more than the pin covers */");
      assert.notEqual(tampered, html, 'the tamper did not apply');
      const link = mint();
      const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
      const net = newNet(() => ok(), { pageOverride: tampered });
      try {
        await installNetwork(context, net);
        const page = await context.newPage();
        await page.addInitScript(() => {
          window.__csp = [];
          document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective));
        });
        await page.goto(`${site.url}${PAGE_PATH}${link.hash}`, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__csp.some((d) => d.startsWith('script-src')), null, { timeout: 5000 });
        const st = await state(page);
        assert.equal(st.formEnabled, false, 'the tampered script ran: the pin is not doing its job');
        assert.match(st.lede, /^Checking your reset link/);
        assert.equal(net.calls.length, 0, 'a backend call was made by a page whose script was blocked');
        assert.deepEqual(net.blocked, []);
      } finally {
        await context.close();
      }
    });

    it('without JavaScript the page says so, hides the form, and shows no dead Show/Hide button', async () => {
      await withPage({ js: false }, async ({ page }) => {
        const r = await page.evaluate(() => {
          const shown = (id) => document.getElementById(id).offsetParent !== null;
          return {
            lede: shown('lede'),
            form: shown('form'),
            note: Array.from(document.querySelectorAll('noscript p.lede')).map((p) => p.textContent.trim()),
            toggles: [shown('togglePassword'), shown('toggleConfirm')],
          };
        });
        assert.equal(r.lede, false);
        assert.equal(r.form, false);
        assert.deepEqual(r.toggles, [false, false]);
        assert.match(r.note.join(' '), /JavaScript is turned off/);
      });
    });

    it('the Show/Hide buttons are real buttons, hidden in the static markup', async () => {
      const html = await (await fetch(`${site.url}${PAGE_PATH}`)).text();
      for (const id of ['togglePassword', 'toggleConfirm']) {
        const m = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
        assert.ok(m, `${id} missing`);
        assert.match(m[0], /type="button"/);
        assert.match(m[0], /\shidden[\s>]/);
      }
    });

    it('the heading and the message are focus targets (tabindex -1) so the skip link and a lock can land on them', async () => {
      await withPage({}, async ({ page }) => {
        assert.equal(await page.getAttribute('#reset-h', 'tabindex'), '-1');
        assert.equal(await page.getAttribute('#lede', 'tabindex'), '-1');
        await page.click('.skip-link', { force: true }).catch(() => {});
        await page.evaluate(() => document.querySelector('.skip-link').click());
        assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'reset-h');
      });
    });

    it('the New password input is described by a static hint stating the 8-character rule, outside any live region', async () => {
      await withPage(mint(), async ({ page }) => {
        const d = await page.evaluate(() => {
          const ids = (document.getElementById('password').getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          return {
            ids,
            texts: ids.map((i) => (document.getElementById(i) ? document.getElementById(i).textContent : null)),
            live: ids.map((i) => document.getElementById(i)).some((el) => el && el.closest('[aria-live]')),
            minlength: [document.getElementById('password').getAttribute('minlength'), document.getElementById('confirm').getAttribute('minlength')],
            ac: [document.getElementById('password').autocomplete, document.getElementById('confirm').autocomplete],
            statusRole: document.getElementById('status').getAttribute('role'),
          };
        });
        assert.ok(d.ids.length > 0 && d.texts.every((t) => t !== null));
        assert.ok(d.texts.some((t) => t.includes('8')));
        assert.equal(d.live, false);
        assert.deepEqual(d.minlength, ['8', '8']);
        assert.deepEqual(d.ac, ['new-password', 'new-password']);
        assert.equal(d.statusRole, 'alert');
        assert.doesNotMatch(await page.locator('#lede').textContent(), /8 characters/);
      });
    });

    it('the contact link is fixed, 44px tall, and carries nothing from the URL', async () => {
      await withPage({ hash: '#error_description=SYNTHETIC_INJECTED_MARKER' }, async (s) => {
        const c = await s.page.evaluate(() => {
          const a = document.querySelector('#contact a');
          return { href: a.getAttribute('href'), text: a.textContent, height: a.getBoundingClientRect().height };
        });
        assert.equal(c.href, MAILTO);
        assert.match(c.text, /contact@thomasraypublishing\.com/);
        assert.ok(c.height >= 44, `contact link height ${c.height}`);
        assert.doesNotMatch(c.text, /SYNTHETIC/);
      });
    });

    it('touch targets are at least 44px and the page does not overflow at 375px and 320px, unlocked and locked', async () => {
      for (const width of [375, 320]) {
        for (const link of [mint(), {}]) {
          await withPage({ ...link, viewport: { width, height: 800 } }, async ({ page }) => {
            for (const id of ['togglePassword', 'toggleConfirm', 'submit']) {
              const box = await page.locator(`#${id}`).boundingBox();
              assert.ok(box.width >= 44 && box.height >= 44, `${id} is ${box.width}x${box.height} at ${width}px`);
            }
            const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            assert.ok(over <= 1, `horizontal overflow ${over}px at ${width}px`);
          });
        }
      }
    });
  });

  // ------------------------------------------------------------- Show / Hide

  describe('Show/Hide', () => {
    for (const [id, toggleId, noun] of [['password', 'togglePassword', 'new password'], ['confirm', 'toggleConfirm', 'confirmation password']]) {
      it(`toggles the ${noun} field without moving focus, losing the value or submitting`, async () => {
        await withPage(mint(), async (s) => {
          noteTyped(s.page, GOOD_PASSWORD);
          await s.page.fill(`#${id}`, GOOD_PASSWORD);
          const btn = s.page.locator(`#${toggleId}`);
          assert.equal(await btn.textContent(), 'Show');
          assert.equal(await btn.getAttribute('aria-label'), `Show ${noun}`);
          assert.equal(await btn.getAttribute('aria-pressed'), null, 'aria-pressed would announce the state twice');

          await btn.focus();
          await s.page.keyboard.press('Space');
          let st = await s.page.evaluate((i) => ({
            type: document.getElementById(i).type,
            value: document.getElementById(i).value,
            activeId: document.activeElement && document.activeElement.id,
            status: document.getElementById('status').textContent.trim(),
          }), id);
          assert.equal(st.type, 'text');
          assert.equal(st.value, GOOD_PASSWORD);
          assert.equal(st.activeId, toggleId, 'focus moved off the toggle');
          assert.equal(st.status, '', 'toggling produced a form status');
          assert.equal(await btn.textContent(), 'Hide');
          assert.equal(await btn.getAttribute('aria-label'), `Hide ${noun}`);

          await btn.click();
          st = await s.page.evaluate((i) => ({ type: document.getElementById(i).type, value: document.getElementById(i).value, activeId: document.activeElement && document.activeElement.id }), id);
          assert.equal(st.type, 'password');
          assert.equal(st.value, GOOD_PASSWORD);
          assert.equal(st.activeId, toggleId);
          assert.equal(await btn.textContent(), 'Show');
          assert.equal(await btn.getAttribute('aria-label'), `Show ${noun}`);
          // The accessible name must contain the visible word (WCAG 2.5.3).
          assert.ok((await btn.getAttribute('aria-label')).startsWith(await btn.textContent()));
          assert.equal(s.net.calls.length, 0, 'toggling submitted the form');
        });
      });
    }

    it('both password inputs keep password-field protections, masked and revealed', async () => {
      await withPage(mint(), async ({ page }) => {
        const read = () => page.evaluate(() => ['password', 'confirm'].map((id) => {
          const el = document.getElementById(id);
          return { id, type: el.type, spellcheck: el.getAttribute('spellcheck'), cap: el.getAttribute('autocapitalize'), correct: el.getAttribute('autocorrect') };
        }));
        const check = (rows, when) => {
          for (const r of rows) {
            assert.equal(r.spellcheck, 'false', `${r.id} ${when}: spellcheck`);
            assert.ok(['none', 'off'].includes(r.cap), `${r.id} ${when}: autocapitalize is ${r.cap}`);
            assert.equal(r.correct, 'off', `${r.id} ${when}: autocorrect`);
          }
        };
        check(await read(), 'masked');
        await page.click('#togglePassword');
        await page.click('#toggleConfirm');
        const shown = await read();
        assert.deepEqual(shown.map((r) => r.type), ['text', 'text']);
        check(shown, 'revealed');
      });
    });

    const usable = (page) => page.evaluate(() => ['togglePassword', 'toggleConfirm'].map((i) => {
      const b = document.getElementById(i);
      return !b.disabled && b.offsetParent !== null;
    }));

    it('usable once the link validates; locked again with the field masked when the session ends while revealed', async () => {
      await withPage({ ...mint(), responder: () => fail(401, { msg: 'session gone' }) }, async (s) => {
        assert.deepEqual(await usable(s.page), [true, true]);
        await fill(s.page);
        await s.page.click('#togglePassword');
        await s.page.click('#toggleConfirm');
        assert.deepEqual(await s.page.evaluate(() => ['password', 'confirm'].map((i) => document.getElementById(i).type)), ['text', 'text']);
        await s.page.click('#submit');
        await s.page.waitForFunction(() => document.getElementById('password').disabled);
        assert.deepEqual(await usable(s.page), [false, false], 'a Show button is usable after the form locked');
        assert.deepEqual(await s.page.evaluate(() => ['password', 'confirm'].map((i) => document.getElementById(i).type)), ['password', 'password'], 'a locked field is still revealed');
      });
    });

    it('not usable on a locked page (the buttons are shown but disabled, and a click does nothing)', async () => {
      await withPage({}, async ({ page }) => {
        assert.deepEqual(await usable(page), [false, false]);
        await page.evaluate(() => document.getElementById('togglePassword').click());
        assert.equal(await page.evaluate(() => document.getElementById('password').type), 'password');
      });
    });
  });

  // ------------------------------------------------------------------ render

  describe('the site chrome without the site scripts', () => {
    it('shows the heading, header and form in every state, with nothing hidden or covering the page, light and dark', async () => {
      for (const colorScheme of ['light', 'dark']) {
        for (const link of [{}, mint()]) {
          await withPage({ ...link, colorScheme, viewport: { width: 1280, height: 800 } }, async ({ page }) => {
            const r = await page.evaluate(() => {
              const vis = (el) => {
                const cs = getComputedStyle(el);
                const box = el.getBoundingClientRect();
                return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.99 && box.width > 0 && box.height > 0;
              };
              return {
                h1: vis(document.getElementById('reset-h')),
                mast: vis(document.querySelector('header.mast')),
                lede: vis(document.getElementById('lede')),
                form: vis(document.getElementById('form')),
                inert: document.documentElement.hasAttribute('inert') || document.body.hasAttribute('inert'),
                fixedCovers: Array.from(document.querySelectorAll('body *')).filter((el) => {
                  const cs = getComputedStyle(el);
                  const b = el.getBoundingClientRect();
                  return cs.position === 'fixed' && b.width >= innerWidth * 0.9 && b.height >= innerHeight * 0.9 && cs.pointerEvents !== 'none';
                }).length,
                bodyBg: getComputedStyle(document.body).backgroundColor,
              };
            });
            assert.deepEqual([r.h1, r.mast, r.lede, r.form], [true, true, true, true], `${colorScheme}: ${JSON.stringify(r)}`);
            assert.equal(r.inert, false);
            assert.equal(r.fixedCovers, 0, 'a full-screen cover is on the page');
            assert.notEqual(r.bodyBg, 'rgba(0, 0, 0, 0)');
          });
        }
      }
    });
  });
});
