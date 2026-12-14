'use strict';
/* blog.test.js — the blog's bookkeeping. Posts are hand-authored HTML
   (blog/<slug>/index.html), so each one has to be listed in four places by
   hand: the blog index, the Atom feed, sitemap.xml and routes.json. This
   file fails the build when any of those is missed, and it holds the
   "not live while empty" rule: with no posts the index carries noindex and
   stays out of the sitemap; with posts it must be indexable and listed.

   No browser here. Rendering, overflow and axe for these pages come from
   routes.test.js through routes.json like every other route. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { routes } = require('./routes.json');

const ROOT = path.resolve(__dirname, '..', '..');
const BLOG = path.join(ROOT, 'blog');
const ORIGIN = 'https://thomasraypublishing.com';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Every post folder: blog/<slug>/index.html. */
function postSlugs() {
  return fs.readdirSync(BLOG, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(BLOG, e.name, 'index.html')))
    .map((e) => e.name)
    .sort();
}

const slugs = postSlugs();
const index = read('blog/index.html');
const feed = read('blog/feed.xml');
const sitemap = read('sitemap.xml');
const sitemapLocs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const indexLinks = [...index.matchAll(/<article class="post-card">[\s\S]*?<h2><a href="([^"]+)"/g)].map((m) => m[1]);
const feedIds = [...feed.matchAll(/<entry>[\s\S]*?<id>([^<]+)<\/id>/g)].map((m) => m[1]);

test('post slugs are lowercase words joined by hyphens', () => {
  const bad = slugs.filter((s) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s));
  assert.deepEqual(bad, [], 'a blog post folder name is not a clean slug');
});

test('every post is listed in the index, the feed, the sitemap and routes.json, and nothing extra is', () => {
  const manifest = routes.map((r) => r.path).filter((p) => /^blog\/[^/]+\/index\.html$/.test(p)).map((p) => p.split('/')[1]).sort();
  const inIndex = indexLinks.map((h) => h.replace(/\/$/, '')).sort();
  const inFeed = feedIds.map((id) => id.replace(`${ORIGIN}/blog/`, '').replace(/\/$/, '')).sort();
  const inSitemap = sitemapLocs
    .filter((u) => u.startsWith(`${ORIGIN}/blog/`) && u !== `${ORIGIN}/blog/`)
    .map((u) => u.replace(`${ORIGIN}/blog/`, '').replace(/\/$/, ''))
    .sort();
  assert.deepEqual({ index: inIndex, feed: inFeed, sitemap: inSitemap, routes: manifest },
    { index: slugs, feed: slugs, sitemap: slugs, routes: slugs },
    'a post is missing from (or a stale entry is left in) blog/index.html, blog/feed.xml, sitemap.xml or tools/tests/routes.json');
});

test('the index lists posts newest first, and the feed is in the same order', () => {
  const dates = [...index.matchAll(/<article class="post-card">[\s\S]*?<time datetime="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(dates.length, indexLinks.length, 'a post card in blog/index.html has no <time datetime>');
  assert.deepEqual(dates, [...dates].sort().reverse(), 'blog/index.html is not newest first');
  assert.deepEqual(feedIds.map((id) => id.replace(`${ORIGIN}/blog/`, '')), indexLinks, 'blog/feed.xml and blog/index.html list posts in a different order');
});

test('an empty blog is not advertised; a blog with posts is', () => {
  const noindex = /<meta name="robots" content="noindex">/.test(index);
  const emptyNote = /class="blog-empty"/.test(index);
  const inSitemap = sitemapLocs.includes(`${ORIGIN}/blog/`);
  if (slugs.length === 0) {
    assert.deepEqual({ noindex, emptyNote, inSitemap }, { noindex: true, emptyNote: true, inSitemap: false },
      'with no posts, blog/index.html must keep its noindex tag and empty note, and /blog/ must stay out of sitemap.xml');
  } else {
    assert.deepEqual({ noindex, emptyNote, inSitemap }, { noindex: false, emptyNote: false, inSitemap: true },
      'with posts, remove the noindex tag and the .blog-empty block from blog/index.html and add /blog/ to sitemap.xml');
  }
});

test('every post is filled in: no template placeholders, one h1, canonical and JSON-LD agree with its folder', () => {
  for (const slug of slugs) {
    const html = read(`blog/${slug}/index.html`);
    const url = `${ORIGIN}/blog/${slug}/`;
    assert.equal(/\{\{[A-Z_]+\}\}/.test(html), false, `blog/${slug}: a {{PLACEHOLDER}} from the template is still in the page`);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `blog/${slug}: expected exactly one <h1>`);
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), `blog/${slug}: canonical is not ${url}`);
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ld, `blog/${slug}: no BlogPosting JSON-LD`);
    const data = JSON.parse(ld[1]);
    assert.equal(data['@type'], 'BlogPosting', `blog/${slug}: JSON-LD is not a BlogPosting`);
    assert.equal(data.mainEntityOfPage, url, `blog/${slug}: JSON-LD mainEntityOfPage is not ${url}`);
    const time = html.match(/<time datetime="([^"]+)"/);
    assert.ok(time && /^\d{4}-\d{2}-\d{2}$/.test(time[1]), `blog/${slug}: no <time datetime="YYYY-MM-DD">`);
    assert.equal(data.datePublished, time[1], `blog/${slug}: JSON-LD datePublished does not match the visible date`);
    assert.ok(html.includes('<a class="back-link" href="../">'), `blog/${slug}: no link back to the blog index`);
  }
});

test('the feed is well formed enough to parse: one root, balanced entries, an updated stamp', () => {
  assert.match(feed, /^<\?xml version="1\.0" encoding="utf-8"\?>\s*<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
  assert.match(feed, /<\/feed>\s*$/);
  assert.equal((feed.match(/<entry>/g) || []).length, (feed.match(/<\/entry>/g) || []).length, 'unbalanced <entry> tags in blog/feed.xml');
  assert.match(feed, /<updated>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z<\/updated>/);
});
