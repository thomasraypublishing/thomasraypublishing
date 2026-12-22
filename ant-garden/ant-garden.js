/* ========================================================================
   ant-garden.js — enhancement layer for the Ant Garden page.
   Contract (same as the site's other standalone pages): the page is
   complete and readable with zero JavaScript. Reduce Motion, the visitor's
   own Pause, or ?static=1 gets the settled page. This file wires the
   Pause-motion control, arms a gentle scroll reveal that is never left
   armed when motion is not allowed, and opens Feed the Colony.
   ======================================================================== */

import { isStatic, onMotionChange } from '../assets/js/motion.js';
import { initQuietControl } from '../assets/js/quiet.js';

initQuietControl();

const items = Array.from(document.querySelectorAll('.rise'));
const root = document.documentElement;
let observer = null;

function settle() {
  if (observer) { observer.disconnect(); observer = null; }
  root.classList.remove('ag-reveal');
  items.forEach((el) => el.classList.add('in'));
}

function arm() {
  if (observer || !('IntersectionObserver' in window)) { if (!observer) settle(); return; }
  // What is already on screen counts as shown before anything is hidden.
  items.forEach((el) => { if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('in'); });
  root.classList.add('ag-reveal');
  observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('in');
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
  items.forEach((el) => { if (!el.classList.contains('in')) observer.observe(el); });
}

function sync() {
  if (isStatic()) settle(); else arm();
}

onMotionChange(sync);
sync();

/* ========================================================================
   Feed the Colony. The page carries only a picture and the words. The
   game's files are asked for when Play is pressed, and take the card over
   once they have all arrived.
   ======================================================================== */

const contrast = window.matchMedia('(prefers-contrast: more)');

/** The app's own hours: day from 7, dusk from 18 and again from 5, night from 21. */
function moodNow() {
  if (contrast.matches) return 'contrast';
  const hour = new Date().getHours();
  if (hour >= 7 && hour < 18) return 'day';
  return hour >= 5 && hour < 21 ? 'dusk' : 'night';
}

function initFeed() {
  const card = document.getElementById('feed-the-colony');
  if (!card) return;
  const button = card.querySelector('[data-agf-play]');
  const status = card.querySelector('.agf-line');
  const picture = card.querySelector('.agf-poster');
  let loading = false;
  let failures = 0;

  function setMood() {
    const mood = moodNow();
    card.dataset.mood = mood;
    for (const [el, name] of [[picture.querySelector('source'), 'srcset'], [picture.querySelector('img'), 'src']]) {
      const now = el.getAttribute(name);
      const next = now.replace(/feed-[a-z]+/, `feed-${mood}`);
      if (next !== now) el.setAttribute(name, next);
    }
  }
  setMood();
  contrast.addEventListener('change', setMood);

  // After a failure, ask under a new address: Safari remembers a failed import,
  // and a new request for the same address waits behind one that is stuck.
  const again = () => (failures ? `?try=${failures}` : '');
  const addStyle = (href) => new Promise((resolve, reject) => {
    const there = document.querySelector(`link[href^="${href}"]`);
    if (there?.sheet) { resolve(); return; }
    there?.remove(); // left behind by a try that took too long
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href + again();
    link.onload = resolve;
    link.onerror = () => { link.remove(); reject(new Error(`could not load ${href}`)); };
    document.head.append(link);
  });

  /** More than an edge of the card is on screen. */
  const inView = () => {
    const { top, height } = card.getBoundingClientRect();
    return top + height / 2 > 0 && top + height / 2 < window.innerHeight;
  };
  const focusElsewhere = () =>
    document.activeElement !== document.body && !card.contains(document.activeElement);

  // A key still held down from the last press must not press what comes next.
  card.addEventListener('keydown', (event) => {
    if (event.repeat && event.key === 'Enter') event.preventDefault();
  });
  let doneAt = -Infinity;
  card.addEventListener('click', (event) => {
    if (event.target.closest('.agf-done')) doneAt = performance.now();
  }, true);
  button.addEventListener('click', async () => {
    // Play comes back near where Done was, under the second tap of a double tap.
    if (loading || performance.now() - doneAt < 500) return;
    loading = true;
    status.textContent = '';
    const wasInView = inView(); // a screen reader can press what is not on screen
    // On a slow connection, say that the press was heard.
    const slow = setTimeout(() => { status.textContent = 'The game is loading.'; }, 1000);
    let timer;
    const tooLong = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('no answer in 20 seconds')), 20000);
    });
    try {
      // Wait for both, failed or not, so a second try starts clean.
      const loaded = await Promise.race([tooLong, Promise.allSettled([
        import(`./feed/game.js${again()}`),
        addStyle('feed/game.css'),
      ])]).finally(() => { clearTimeout(slow); status.textContent = ''; });
      const failed = loaded.find((one) => one.status === 'rejected');
      if (failed) throw failed.reason;
      // Someone who has moved on since is not pulled back to the game.
      if (focusElsewhere() || (wasInView && !inView())) return;
      setMood();
      loaded[0].value.openFeed({ card, isStatic, onMotionChange });
    } catch (error) {
      failures += 1;
      status.textContent = 'The game did not load. Please try again.';
      console.warn('Feed the Colony did not load:', error);
    } finally {
      clearTimeout(timer);
      loading = false;
    }
  });

  card.closest('section').querySelectorAll('[data-agf-control]').forEach((el) => { el.hidden = false; });
}

initFeed();
