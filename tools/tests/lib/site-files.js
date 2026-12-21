'use strict';
/* site-files.js — which files the live site really has.

   GitHub Pages publishes what git tracks, with exact upper and lower case.
   The disk is not a safe stand-in: a new file that was never added, or a
   link in the wrong case, works on a Mac and is a 404 on the live site. */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const ORIGIN = 'https://thomasraypublishing.com';

let cache;
/** Every tracked path that is also on disk, relative to the repo root. */
function trackedFiles() {
  if (!cache) {
    const out = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    cache = new Set(out.split('\0').filter((f) => f && fs.existsSync(path.join(ROOT, f))));
  }
  return cache;
}

/** The tracked file a root-relative path is served from, or null: the file
    itself, a folder's index.html, or GitHub Pages' "<path>.html" fallback. */
function resolveToFile(rel) {
  const files = trackedFiles();
  if (rel === '' || rel.endsWith('/')) return files.has(`${rel}index.html`) ? `${rel}index.html` : null;
  return [rel, `${rel}/index.html`, `${rel}.html`].find((f) => files.has(f)) || null;
}

/** The tracked file behind an absolute URL on our own host, or null. */
function resolveSiteUrl(url) {
  const u = new URL(url);
  if (u.origin !== ORIGIN) return null;
  return resolveToFile(decodeURIComponent(u.pathname).replace(/^\/+/, ''));
}

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

module.exports = { ROOT, ORIGIN, trackedFiles, resolveToFile, resolveSiteUrl, read };
