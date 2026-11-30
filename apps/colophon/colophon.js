/* ========================================================================
   colophon.js — enhancement layer for the Colophon page.
   Contract: the page is complete and readable with zero JavaScript, under
   ?static=1 and under Reduce Motion. Every step of "How it works" is
   always fully written out; this script only adds, on wide screens, a
   stage where the illustration beside the steps follows the step you
   choose. Without JS (or on a narrow screen) each step simply carries
   its own illustration beneath its text.

   The stepper is a set of toggle buttons (aria-pressed), native Tab and
   Enter/Space. Choosing a step is a user action, so it works in static
   mode too; only the short fade is motion, and CSS gates that on
   html[data-motion="full"].
   ======================================================================== */

import { initQuietControl } from '../../assets/js/quiet.js';

initQuietControl();

function initStepper() {
  const root = document.querySelector('[data-stepper]');
  if (!root) return;

  const steps = Array.from(root.querySelectorAll('.step'));
  const figs = steps.map((li) => li.querySelector(':scope > .fig'));
  if (!steps.length || figs.some((fig) => !fig)) return;

  const wide = window.matchMedia('(min-width: 900px)');
  const buttons = [];
  let stage = null;
  let active = 0;

  function select(index) {
    active = index;
    steps.forEach((li, i) => {
      const on = i === index;
      li.classList.toggle('is-active', on);
      figs[i].classList.toggle('is-active', on);
      if (buttons[i]) buttons[i].setAttribute('aria-pressed', String(on));
    });
  }

  function enter() {
    if (stage) return;
    stage = document.createElement('div');
    stage.className = 'stage';
    stage.setAttribute('aria-hidden', 'true');
    root.appendChild(stage);

    steps.forEach((li, i) => {
      stage.appendChild(figs[i]);
      const heading = li.querySelector('.step-h');
      if (!heading) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'step-btn';
      button.textContent = heading.textContent;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => select(i));
      heading.textContent = '';
      heading.appendChild(button);
      buttons[i] = button;
    });

    root.classList.add('is-stage');
    select(active);
    // Transitions switch on only after the first settled frame, so the
    // initial state is never animated into.
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('is-live')));
  }

  function leave() {
    if (!stage) return;
    root.classList.remove('is-stage', 'is-live');
    steps.forEach((li, i) => {
      li.classList.remove('is-active');
      figs[i].classList.remove('is-active');
      const heading = li.querySelector('.step-h');
      if (heading && buttons[i]) heading.textContent = buttons[i].textContent;
      li.appendChild(figs[i]);
    });
    buttons.length = 0;
    stage.remove();
    stage = null;
  }

  function sync() {
    if (wide.matches) enter();
    else leave();
  }

  wide.addEventListener('change', sync);
  sync();
}

initStepper();
