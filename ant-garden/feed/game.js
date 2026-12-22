/* ========================================================================
   game.js: Feed the Colony on the page. It passes the time and the taps to
   logic.js, has scene.js draw the result, and says what happened.

   With motion off the same game runs, but the picture changes only when
   something happens: a seed drops, is found, is carried, is home. The clock
   stops while the page is hidden or the garden is wholly off screen.
   Nothing is stored and nothing is sent.
   ======================================================================== */

/* Asked for under the tag this file was asked for under: Safari remembers an
   import that failed, so a retry needs a new address for all of them. */
const tag = new URL(import.meta.url).search;
const [{ createGame }, { openScene }] =
  await Promise.all([import(`./logic.js${tag}`), import(`./scene.js${tag}`)]);

/** How long a line stays before another takes its place, in seconds. */
const HOLD = 1.4;

const LEFT = ['The last seed falls to the surface.', 'The seed falls to the surface. One left.', 'The seed falls to the surface. Two left.'];
/** What each event says; `many` when more than one seed is out. */
const SENTENCES = {
  found: (many) => (many ? 'An ant has found a seed.' : 'An ant has found the seed.'),
  carry: (many) => (many ? 'An ant is bringing a seed back to the nest.' : 'It is bringing the seed back to the nest.'),
  home: (many) => (many ? 'A seed is home.' : 'The seed is home.'),
};
const ENDING = 'Three seeds, carried home.';
const SOON = 'Coming soon to iPhone, iPad and Mac.';

function make(name, className, html = '') {
  const el = document.createElement(name);
  el.className = className;
  if (name === 'button') el.type = 'button';
  el.innerHTML = html;
  return el;
}

/** Take over the card until "Done". The page hands in its own motion policy. */
export function openFeed({ card, isStatic, onMotionChange }) {
  const part = (selector) => card.querySelector(selector);
  const stage = part('.agf-stage');
  const panel = part('.agf-panel');
  const poster = part('.agf-poster');
  const intro = part('.agf-intro');
  const status = part('.agf-line');

  const row = make('div', 'agf-row',
    '<button type="button" class="btn agf-drop">Drop a seed</button><p class="agf-hint">Or tap the sand to choose where it lands.</p>');
  const button = row.querySelector('.agf-drop');
  const hint = row.querySelector('.agf-hint');

  const listening = new AbortController();
  const { signal } = listening;
  let results = null;
  let frame = 0;
  let last = 0;
  let onScreen = true;
  let saidAt = -HOLD;
  let waiting = '';

  const scene = openScene(stage);
  const game = createGame({ view: scene.view(), still: isStatic() });
  // Only now, so that a fault above leaves the card as it was.
  poster.hidden = true;
  intro.hidden = true;
  card.dataset.open = '';
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', poster.querySelector('img').alt);
  panel.append(row);

  /* ---------- what is said ---------- */

  function say(text) {
    waiting = '';
    saidAt = game.state.time;
    status.textContent = text;
  }

  /** Each line stays long enough to be read, and the newest news wins. */
  function report(events) {
    for (const { type } of events) {
      if (type === 'drop') say(LEFT[game.state.left]);
      else if (type === 'over') say(`${ENDING} ${SOON}`);
      else if (SENTENCES[type]) {
        const out = game.state.seeds.filter((s) => s.where !== 'nest').length + (type === 'home' ? 1 : 0);
        waiting = SENTENCES[type](out > 1);
      }
    }
    if (waiting && game.state.time - saidAt >= HOLD) say(waiting);
  }

  /* ---------- drawing ---------- */

  function render() {
    const { phase, left } = game.state;
    const over = phase === 'over';
    row.hidden = over;
    status.classList.toggle('visually-hidden', over); // the ending says it on the page
    stage.toggleAttribute('data-ready', !over && left > 0);
    if (left) button.removeAttribute('aria-disabled');
    else button.setAttribute('aria-disabled', 'true');
    hint.style.visibility = left ? '' : 'hidden';
  }

  function showEnding() {
    results = make('div', 'agf-end',
      `<h3>${ENDING}</h3><p class="status">${SOON}</p><div class="agf-row">`
      + '<button type="button" class="btn agf-again">Drop more seeds</button>'
      + '<button type="button" class="btn btn-ghost agf-done">Done</button></div>');
    panel.append(results);
  }

  /** Focus goes first: moving it cuts off a screen reader in mid-sentence. */
  function apply(events) {
    if (events.length) render();
    if (events.some((e) => e.type === 'over')) {
      const hadFocus = card.contains(document.activeElement) || document.activeElement === document.body;
      showEnding();
      if (hadFocus) results.querySelector('.agf-again').focus({ preventScroll: true });
    }
    report(events);
    // A landing is a moment between two pictures, so it is not one of them.
    if (!game.state.still || events.some((e) => e.type !== 'land')) scene.draw(game.state);
  }

  /* ---------- the clock ---------- */

  function step() {
    const now = performance.now();
    const seconds = (now - last) / 1000;
    last = now;
    frame = requestAnimationFrame(step);
    apply(game.tick(seconds));
  }

  function sync() {
    if (signal.aborted) return;
    const run = onScreen && document.visibilityState !== 'hidden';
    card.dataset.clock = run ? 'running' : 'stopped';
    if (!run) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else if (!frame) {
      // Start from now: time spent stopped is never counted.
      last = performance.now();
      frame = requestAnimationFrame(step);
    }
  }

  /* ---------- the player ---------- */

  function close() {
    listening.abort();
    watcher.disconnect();
    shape.disconnect();
    stopListening();
    cancelAnimationFrame(frame);
    scene.close();
    row.remove();
    results?.remove();
    poster.hidden = false;
    intro.hidden = false;
    status.textContent = '';
    status.classList.remove('visually-hidden');
    for (const name of ['role', 'aria-label', 'data-ready']) stage.removeAttribute(name);
    delete card.dataset.open;
    delete card.dataset.clock;
    part('[data-agf-play]').focus();
  }

  button.addEventListener('click', () => apply(game.drop()), { signal });
  stage.addEventListener('click', (event) => {
    const { left, width } = stage.getBoundingClientRect();
    const [from, to] = game.state.view;
    apply(game.drop(from + ((event.clientX - left) / width) * (to - from)));
  }, { signal });

  panel.addEventListener('click', (event) => {
    if (event.target.closest('.agf-done')) {
      close();
    } else if (event.target.closest('.agf-again')) {
      game.again();
      results.remove();
      results = null;
      render();
      button.focus({ preventScroll: true });
      status.textContent = '';
    }
  }, { signal });

  document.addEventListener('keydown', (event) => {
    const here = card.contains(document.activeElement) || (onScreen && document.activeElement === document.body);
    if (event.key !== 'Escape' || event.defaultPrevented || !here) return;
    event.preventDefault();
    close();
  }, { signal });
  document.addEventListener('visibilitychange', sync, { signal });

  const stopListening = onMotionChange(() => {
    game.setStill(isStatic());
    scene.draw(game.state);
  });
  const watcher = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  });
  const shape = new ResizeObserver(() => game.setView(scene.view()));

  render();
  scene.draw(game.state);
  // In a short window the card does not fit whole: start at the top of the garden.
  const block = card.offsetHeight > window.innerHeight - 16 ? 'start' : 'nearest';
  card.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
  button.focus({ preventScroll: true });
  sync();
  watcher.observe(stage);
  shape.observe(stage);
}
