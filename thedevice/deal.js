/* deal.js — the end of The Device's memory game. Loaded, with deal.css, when
   someone first presses Begin.

   A won game ends in tonight's reading, the way the app reveals one
   (MASHRevealView). Every stone flares, all go quiet, then the pyramid lights
   from its lower corner to its top. Each stone on the way deals one of
   tonight's inputs and the top one deals the line, a word at a time in space
   already kept for it. Still pages skip to the last frame. */

import { isStatic } from '../assets/js/motion.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param reading tonight's { inputs, line }; @param again the note under a
    second win, when the reading has been seen. */
export function createDeal({ board, bricks, reading, again }) {
  const panel = document.getElementById('deal');
  const chips = Array.from(panel.querySelectorAll('.deal-chip'));
  const line = panel.querySelector('.deal-line');
  const note = panel.querySelector('.deal-note');
  const climb = [10, 6, 3, 1]; // up the left edge
  const top = 0;
  let dealt = false;

  chips.forEach((chip, i) => { chip.textContent = reading.inputs[i]; });
  line.textContent = reading.line;
  const badge = document.querySelector('.hero .store-badge');
  if (badge) panel.querySelector('.deal-store').append(badge.cloneNode(true));

  const speak = (i) => bricks[i].classList.add('spoke');
  /** Scroll only as far as the reading needs to be seen. */
  const intoView = () => panel.querySelector('.deal-stone')
    .scrollIntoView({ block: 'nearest', behavior: isStatic() ? 'instant' : 'smooth' });

  /** The finished reading, all of it, at once. */
  const settle = () => {
    const unseen = !board.classList.contains('hush');
    board.classList.remove('flare');
    board.classList.add('hush');
    [...climb, top].forEach(speak);
    line.textContent = reading.line;
    panel.hidden = false;
    panel.classList.add('open', 'done');
    chips.forEach((chip) => chip.classList.add('in'));
    if (dealt) note.textContent = again;
    dealt = true;
    if (unseen) intoView();
  };

  const clear = () => {
    board.classList.remove('flare', 'hush');
    bricks.forEach((brick) => brick.classList.remove('spoke'));
    chips.forEach((chip) => chip.classList.remove('in'));
    panel.classList.remove('open', 'top', 'done');
    panel.hidden = true;
  };

  /** Plays the deal. False when a restart cut it short. A pause pressed on the
      way ends the waiting, and settle() shows the rest. */
  const play = async (alive) => {
    const step = async (ms) => {
      for (let left = ms; left > 0 && !isStatic(); left -= 50) await wait(Math.min(50, left));
      return alive();
    };
    if (!await step(380)) return false;
    line.innerHTML = '';
    const words = reading.line.split(' ').map((word) => {
      const span = document.createElement('span');
      span.textContent = word;
      line.append(span, ' ');
      return span;
    });
    panel.hidden = false;
    board.classList.add('flare');
    void panel.offsetHeight; // the closed panel is laid out before it opens
    panel.classList.add('open');
    if (!await step(1050)) return false;
    board.classList.replace('flare', 'hush');
    intoView();
    if (!await step(650)) return false;
    for (const [i, stone] of climb.entries()) {
      speak(stone);
      chips[i].classList.add('in');
      if (!await step(430)) return false;
    }
    speak(top);
    panel.classList.add('top');
    if (!await step(380)) return false;
    for (const word of words) {
      word.classList.add('in');
      if (!await step(70)) return false;
    }
    return step(420);
  };

  return { play, settle, clear };
}
