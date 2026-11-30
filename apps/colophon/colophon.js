/* ========================================================================
   colophon.js — enhancement layer for the Colophon page.
   Contract: the page is complete and readable with zero JavaScript, under
   ?static=1 and under Reduce Motion. Every step of "How it works" is
   always fully written out; this script only adds, on wide screens, a
   stage where the illustration beside the steps follows the step you
   choose. Without JS (or on a narrow screen) each step simply carries
   its own illustration beneath its text.

   The stepper is a set of buttons, the active one marked aria-current, native Tab and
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
  const labels = [];
  let stage = null;
  let active = 0;

  function select(index) {
    active = index;
    steps.forEach((li, i) => {
      const on = i === index;
      li.classList.toggle('is-active', on);
      figs[i].classList.toggle('is-active', on);
      if (!buttons[i]) return;
      if (on) buttons[i].setAttribute('aria-current', 'true');
      else buttons[i].removeAttribute('aria-current');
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
      const hint = document.createElement('span');
      hint.className = 'visually-hidden';
      hint.textContent = ' (show illustration)';
      button.appendChild(hint);
      button.addEventListener('click', () => select(i));
      labels[i] = heading.textContent;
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
    const focused = buttons.findIndex((b) => b === document.activeElement);
    root.classList.remove('is-stage', 'is-live');
    steps.forEach((li, i) => {
      li.classList.remove('is-active');
      figs[i].classList.remove('is-active');
      const heading = li.querySelector('.step-h');
      if (heading && buttons[i]) heading.textContent = labels[i];
      li.appendChild(figs[i]);
    });
    buttons.length = 0;
    labels.length = 0;
    stage.remove();
    stage = null;
    // The focused button was just replaced by plain heading text; hand focus
    // to that step's heading so it is not dropped to <body>.
    if (focused >= 0) {
      const heading = steps[focused].querySelector('.step-h');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus();
        heading.addEventListener('blur', () => heading.removeAttribute('tabindex'), { once: true });
      }
    }
  }

  function sync() {
    if (wide.matches) enter();
    else leave();
  }

  wide.addEventListener('change', sync);
  sync();
}

initStepper();
