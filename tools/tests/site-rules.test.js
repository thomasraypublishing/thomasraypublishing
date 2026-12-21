'use strict';
/* site-rules.test.js — rules that hold for the whole site, checked by
   reading files: no server, no browser, under a second.

     analytics   the visit counter is on every public page, and never on the
                 two sign-in pages, whose addresses can carry a token
     search data every JSON-LD block parses
     sitemap     every address exists, every indexable page is listed
     share cards every og:image / twitter:image is a file we have
     lists       every address in llms.txt and the feed resolves
     contact     contact@ is the only address on the site
     wording     sentences the site no longer uses stay gone (retired.json) */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { routes } = require('./routes.json');
const { phrases } = require('./retired.json');
const { ORIGIN, trackedFiles, resolveSiteUrl, read } = require('./lib/site-files');

const PAGES = routes.map((r) => r.path);
const NO_ANALYTICS = ['email-confirmed.html', 'reset-password.html'];
const LEGAL = /(^|\/)(privacy|terms|health-data)\.html$/;

const decode = (s) => s
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function cspOf(html) {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/);
  const directives = {};
  for (const part of (m ? m[1] : '').split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives[name] = values;
  }
  return directives;
}

/** `<script type="application/ld+json">` bodies, in order. */
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);

const isNoindex = (html) => /<meta name="robots" content="[^"]*noindex/.test(html);

describe('site rules (files only)', () => {
  describe('analytics: one tag, one token and both CSP entries on every public page', () => {
    const tags = (html) => html.match(/<script[^>]*cloudflareinsights[^>]*>/g) || [];
    const tokenOf = (tag) => (tag.match(/"token":\s*"([0-9a-f]{32})"/) || [])[1];
    const token = tokenOf(tags(read('index.html'))[0] || '');

    it('the home page carries a token to compare the others with', () => {
      assert.ok(token, 'index.html has no visit-counter tag with a 32-character token');
    });

    it('every public page', () => {
      const bad = [];
      for (const page of PAGES.filter((p) => !NO_ANALYTICS.includes(p))) {
        const html = read(page);
        const found = tags(html);
        const csp = cspOf(html);
        if (found.length !== 1) bad.push(`${page}: ${found.length} tags, expected 1`);
        else if (tokenOf(found[0]) !== token) bad.push(`${page}: a different token from index.html`);
        if (!(csp['script-src'] || []).includes('https://static.cloudflareinsights.com')) bad.push(`${page}: script-src does not allow the tag`);
        if (!(csp['connect-src'] || []).includes('https://cloudflareinsights.com')) bad.push(`${page}: connect-src does not allow the report`);
      }
      assert.deepEqual(bad, [], `visit counting is broken or missing:\n  ${bad.join('\n  ')}`);
    });

    it('never on the two sign-in pages', () => {
      const bad = NO_ANALYTICS.filter((page) => /cloudflareinsights/.test(read(page)));
      assert.deepEqual(bad, [], 'a page that receives a sign-in token must not load or allow a third-party script');
    });
  });

  it('search data: every JSON-LD block on every page parses', () => {
    const bad = [];
    for (const page of PAGES) {
      jsonLd(read(page)).forEach((body, i) => {
        try {
          const data = JSON.parse(body);
          if (data['@context'] !== 'https://schema.org') bad.push(`${page} block ${i + 1}: @context is not https://schema.org`);
        } catch (err) {
          bad.push(`${page} block ${i + 1}: ${err.message}`);
        }
      });
    }
    assert.deepEqual(bad, [], `broken search data:\n  ${bad.join('\n  ')}`);
  });

  it('sitemap: every address exists once, and it lists exactly the pages search engines may index', () => {
    const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decode(m[1]));
    assert.deepEqual(locs.filter((u, i) => locs.indexOf(u) !== i), [], 'listed twice in sitemap.xml');
    assert.deepEqual(locs.filter((u) => !resolveSiteUrl(u)), [], 'in sitemap.xml with no page behind it');
    const listed = locs.map(resolveSiteUrl).sort();
    const indexable = PAGES.filter((p) => !isNoindex(read(p))).sort();
    assert.deepEqual(listed, indexable, 'sitemap.xml and the indexable pages in routes.json differ');
  });

  it('share cards: every og:image and twitter:image is a file on the site', () => {
    const bad = [];
    for (const page of PAGES) {
      for (const [, url] of read(page).matchAll(/<meta (?:property|name)="(?:og|twitter):image" content="([^"]*)"/g)) {
        if (!url.startsWith(`${ORIGIN}/`) || !resolveSiteUrl(decode(url))) bad.push(`${page}: ${url}`);
      }
    }
    assert.deepEqual(bad, [], `share image not found:\n  ${bad.join('\n  ')}`);
  });

  it('llms.txt and the feed: every address on our own site resolves', () => {
    const bad = [];
    let seen = 0;
    for (const file of ['llms.txt', 'blog/feed.xml']) {
      for (const [url] of read(file).matchAll(/https:\/\/thomasraypublishing\.com[^\s<>")\]]*/g)) {
        seen += 1;
        if (!resolveSiteUrl(decode(url))) bad.push(`${file}: ${url}`);
      }
    }
    assert.ok(seen > 20, `expected to find the site's links in llms.txt and the feed, found ${seen}`);
    assert.deepEqual(bad, [], `dead address:\n  ${bad.join('\n  ')}`);
  });

  it('contact: contact@thomasraypublishing.com is the only address', () => {
    // Two amendment notes record the address those policies used before.
    const OLD_NOTE = { 'pomagotchi/privacy.html': 1, 'pomagotchi/terms.html': 1 };
    const files = [...trackedFiles()].filter((f) => /\.(html|txt|xml|js|css|json)$/.test(f)
      && !/^(assets\/vendor|tools)\/.+/.test(f) && f !== 'package-lock.json');
    const bad = [];
    for (const f of [...files, 'tools/index.html']) {
      const others = (read(f).match(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi) || [])
        .filter((a) => a.toLowerCase() !== 'contact@thomasraypublishing.com' && !/\.(png|jpe?g|webp|avif|svg|gif)$/i.test(a)); // "still@2x.png" is a file
      const allowed = OLD_NOTE[f] || 0;
      if (others.length > allowed) bad.push(`${f}: ${others.length} other address(es), ${allowed} allowed`);
    }
    assert.deepEqual(bad, [], `another email address is on the site:\n  ${bad.join('\n  ')}`);
  });

  describe('wording: sentences the site no longer uses', () => {
    /** Text as a reader, a search engine or a screen reader gets it: tags
        gone but their content/alt/title/aria-label text kept, entities
        decoded, one kind of quote and dash, single spaces, lower case. */
    const plain = (s) => decode(s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<\/?[a-z][^>]*>/gi, (tag) =>
      [...tag.matchAll(/\s(?:content|alt|title|aria-label)="([^"]*)"/g)].map((m) => ` ${m[1]} `).join('')))
      .replace(/&nbsp;|\u00a0/g, ' ').replace(/&mdash;|&ndash;|[\u2013\u2014]/g, '-')
      .replace(/&rsquo;|&lsquo;|[\u2018\u2019]/g, "'").replace(/&ldquo;|&rdquo;|[\u201c\u201d]/g, '"')
      .replace(/\s+/g, ' ').toLowerCase();
    // Each app's policies describe the app in their own words; they are
    // compared with the app's own text, not with this list.
    const files = [...PAGES.filter((p) => !LEGAL.test(p)), 'llms.txt', 'blog/feed.xml',
      ...[...trackedFiles()].filter((f) => /\.js$/.test(f) && !/^(assets\/vendor|tools)\//.test(f))];
    const texts = files.map((f) => [f, plain(read(f))]);

    it('the list is in the form it is compared in', () => {
      assert.ok(phrases.length > 0, 'retired.json is empty');
      assert.deepEqual(phrases.filter((p) => plain(p) !== p.toLowerCase()), [], 'use straight quotes, "-" for dashes and single spaces');
    });

    it('none of them is on any page, in the feed, in llms.txt or in a script', () => {
      const bad = [];
      for (const p of phrases) {
        for (const [f, text] of texts) if (text.includes(p.toLowerCase())) bad.push(`${f}: "${p}"`);
      }
      assert.deepEqual(bad, [], `retired wording is back:\n  ${bad.join('\n  ')}`);
    });
  });
});
