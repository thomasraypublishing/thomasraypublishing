/* ========================================================================
   motion.js — the site's one motion policy, shared by every page.
   Motion is OPT-IN on html[data-motion="full"], an attribute set first by
   paw-head.js, before first paint, and kept up to date here. So the settled
   page is what you get with no JavaScript, under ?static=1 (the CI render),
   under Reduce Motion, and when the visitor has paused motion on the site.
   Stylesheets key their animations off the attribute, and looping ones stay
   frozen until the Pause button works (--loops, quiet.js); scripts read
   isStatic() at use time, so a live preference change takes effect without
   a reload and onMotionChange() lets running systems settle themselves.

   Values: 'full' | 'reduced' (OS preference) | 'static' (?static=1) |
           'paused' (the visitor's own choice, remembered in localStorage).

   Diagnostics are on-device only, zero network: window.__trpMotion (live
   getters) and ?debug=1 for a single console.debug line.
   ======================================================================== */

const STORAGE_KEY = 'trp-motion';
const params = new URLSearchParams(window.location.search);
const REDUCE = '(prefers-reduced-motion: reduce)';
const reduceQuery = window.matchMedia(REDUCE);
// For listening only, never read: in Chromium, reading `matches` just after the
// setting changes uses up that object's 'change' event, and the page would keep moving.
const reduceChange = window.matchMedia(REDUCE);
const staticParam = params.has('static');
const listeners = new Set();
let remembers = true; // false once the browser has refused to store the choice

function readPaused() {
  try { return window.localStorage.getItem(STORAGE_KEY) === 'paused'; } catch { return false; }
}
function writePaused(on) {
  try {
    if (on) window.localStorage.setItem(STORAGE_KEY, 'paused');
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch { remembers = false; /* the choice lasts for this page only */ }
}

let paused = readPaused();

/** The current policy value: 'full' means motion may run. */
export function motionState() {
  if (reduceQuery.matches) return 'reduced';
  if (staticParam) return 'static';
  if (paused) return 'paused';
  return 'full';
}

/** True whenever the page should be settled. Read this at use time. */
export const isStatic = () => motionState() !== 'full';

/** The visitor can only pause what the OS and CI have not already stilled. */
export const canPause = () => !reduceQuery.matches && !staticParam;
export const isPaused = () => paused;

/** The visitor's own pause/resume, site-wide and remembered. */
export function setPaused(on) {
  paused = Boolean(on);
  writePaused(paused);
  apply();
}

/** Subscribe to policy changes; the callback receives the new state. */
export function onMotionChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Finish and drop GSAP scroll choreography so the page shows its settled
    state at once. `keep` names ScrollTrigger ids to leave running (e.g. the
    home page's chapter palette, which is a colour change, not motion), and
    `clear` lists selectors whose inline tween styles should be removed. */
export function settleGsap({ keep = () => false, clear = [], clearProps = 'opacity,visibility,transform' } = {}) {
  const g = window.gsap;
  if (!g) return;
  if (window.ScrollTrigger) {
    // Finish each trigger's animation BEFORE killing the trigger: kill()
    // without arguments takes the animation with it at whatever progress
    // it holds (the About count-up would freeze on a wrong number).
    window.ScrollTrigger.getAll().forEach((t) => {
      if (keep(t.vars.id || '')) return;
      if (t.animation) t.animation.progress(1);
      t.kill();
    });
  }
  g.globalTimeline.getChildren(true, true, true).forEach((t) => {
    if (t.scrollTrigger && keep(t.scrollTrigger.vars.id || '')) return;
    t.progress(1);
    t.kill();
  });
  // Never clearProps:'all' here: GSAP implements it as style.cssText = '',
  // which also wipes what SplitText wrote inline (display:inline-block on
  // every word). Only the animated properties go.
  if (clear.length) g.set(clear.join(', '), { clearProps });
}

// What the listeners were last told.
let applied = '';

function apply() {
  const state = motionState();
  applied = `${state} ${paused}`;
  document.documentElement.dataset.motion = state;
  listeners.forEach((fn) => { try { fn(state); } catch { /* one listener must not break the rest */ } });
}

apply();
reduceChange.addEventListener('change', apply);
// A choice made in another tab of the site applies here too.
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY || e.key === null) { paused = readPaused(); apply(); }
});
// Back or Forward can show this page again from memory, as it was left.
// Compared with `applied`, not the attribute: paw-head.js may rewrite that first.
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  if (remembers) paused = readPaused();
  document.documentElement.dataset.motion = motionState();
  if (`${motionState()} ${paused}` !== applied) apply();
});

window.__trpMotion = Object.freeze({
  get motion() { return document.documentElement.dataset.motion; },
  get paused() { return paused; },
  get reduced() { return reduceQuery.matches; },
  static: staticParam,
});
if (params.has('debug')) console.debug('[trp] motion', { motion: motionState(), paused, reduced: reduceQuery.matches, static: staticParam });
