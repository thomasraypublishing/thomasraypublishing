/* ========================================================================
   ant-garden.js — enhancement layer for the Ant Garden page.
   Contract (same as the site's other standalone pages): the page is
   complete and readable with zero JavaScript. Reduce Motion, the visitor's
   own Pause, or ?static=1 gets the settled page. The only things this file
   does are wire the Pause-motion control and arm a gentle scroll reveal
   that is never left armed when motion is not allowed.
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
