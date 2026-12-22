/* ========================================================================
   game.js: Hide & Seek on the page. It draws the state logic.js holds,
   hands it the passing time and the guesses, and says what happened.

   The clock is not decoration: it runs whatever the motion setting is, and
   stops only while the page is hidden or the room is wholly off screen.
   Nothing here animates; the pictures belong to scene.css.
   ======================================================================== */

/* Asked for under the tag this file was asked for under: Safari remembers an
   import that failed, so a retry needs a new address for all three. */
const tag = new URL(import.meta.url).search;
const [{ SPOTS, backdrop, spotInner }, { createGame, COATS, lineFor }] =
  await Promise.all([import(`./scene.js${tag}`), import(`./logic.js${tag}`)]);

/** The app's words for a spot's state, the strongest clue first. */
const CLUE_WORDS = [['rustle', 'rustling'], ['bark', 'barking'], ['tail', 'a tail is peeking out']];
const SPENT_WORDS = 'already guessed, incorrect';
const CLOCK_PHASES = ['playing', 'reveal', 'break'];

const nameOf = (id) => SPOTS.find((s) => s.id === id).name;

const SENTENCES = {
  round: (e) => `Round ${e.round}. She is hiding. Watch for clues.`,
  clue: (e) => (e.clue === 'tail' ? 'A tail is peeking out somewhere.' : ''),
  wrong: (e) => `Not behind the ${nameOf(e.spot)}.${e.lost ? ` ${e.lost} seconds lost.` : ''}`,
  found: (e) => `Found! Your pom was hiding behind the ${nameOf(e.spot)}.`,
  timeout: (e) => `Time's up. Your pom was hiding behind the ${nameOf(e.spot)}.`,
  over: (e, state) => `Game over. Found ${state.foundCount} of ${state.rounds}.`,
};

function make(tag, className, html = '') {
  const el = document.createElement(tag);
  el.className = className;
  if (tag === 'button') el.type = 'button';
  el.innerHTML = html;
  return el;
}

/** Write only what has changed: this runs every frame. */
function put(el, attribute, value) {
  if (value === null) el.removeAttribute(attribute);
  else if (el.getAttribute(attribute) !== value) el.setAttribute(attribute, value);
}
function write(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/** Take over the card until "Done". `readCoat` names the coat to hide. */
export function openHideSeek({ card, timed, readCoat }) {
  const part = (selector) => card.querySelector(selector);
  const stage = part('.hs-stage');
  const panel = part('.hs-panel');
  const poster = part('.hs-poster');
  const intro = part('.hs-intro');
  const status = part('.hs-status');

  const room = make('div', 'hs-room', backdrop() + SPOTS.map((s) =>
    `<button type="button" class="hs-spot" data-spot="${s.id}">${spotInner(s.id)}</button>`).join(''));
  const spots = [...room.querySelectorAll('.hs-spot')];
  const hud = make('div', 'hs-hud',
    '<div class="hs-top">'
    + '<p class="hs-round"><span aria-hidden="true"></span><span class="visually-hidden"></span></p>'
    + '<span class="hs-time" role="timer" aria-live="off"><span aria-hidden="true"></span><span class="visually-hidden"></span></span>'
    + '<button type="button" class="btn btn-ghost hs-done">Done</button></div>'
    + '<div class="hs-bar" aria-hidden="true"><span></span></div>');
  const [roundShown, roundSpoken] = hud.querySelector('.hs-round').children;
  const time = hud.querySelector('.hs-time');
  const [timeShown, timeSpoken] = time.children;
  const bar = hud.querySelector('.hs-bar');
  const onward = make('button', 'btn hs-continue', 'Continue');

  const listening = new AbortController();
  const { signal } = listening;
  let game;
  let coat;
  let results = null;
  let frame = 0;
  let last = 0;
  let onScreen = true;

  /* ---------- drawing ---------- */

  // Her closed smile: at this size her open mouth reads as a frown.
  const picture = () => `images/pom/${coat}_content.webp`;

  function render() {
    const s = game.state;
    for (const button of spots) {
      const id = button.dataset.spot;
      const here = id === s.spot;
      const spent = s.wrong.includes(id);
      for (const [clue] of CLUE_WORDS) button.toggleAttribute(`data-${clue}`, here && s.clues[clue]);
      button.toggleAttribute('data-found', here && s.found === true);
      button.toggleAttribute('data-peek', here && s.found === false);
      button.toggleAttribute('data-wrong', spent);
      put(button, 'aria-disabled', spent ? 'true' : null);
      const heard = spent ? SPENT_WORDS : CLUE_WORDS.find(([clue]) => here && s.clues[clue])?.[1];
      put(button, 'aria-label', heard ? `${nameOf(id)}, ${heard}` : nameOf(id));
      // A picture only once she is out, and only in her spot.
      put(button.querySelector('.hs-pom-img'), 'src', here && s.found !== null ? picture() : null);
    }

    write(roundShown, `Round ${s.round}/${s.rounds}`);
    write(roundSpoken, `Round ${s.round} of ${s.rounds}`);
    const left = game.remaining();
    time.hidden = bar.hidden = left === null;
    if (left !== null) {
      const whole = Math.ceil(left - 1e-6);
      write(timeShown, `${left.toFixed(1)}s`);
      write(timeSpoken, `${whole} second${whole === 1 ? '' : 's'}`);
      time.toggleAttribute('data-urgent', left <= 3);
      bar.firstElementChild.style.transform = `scaleX(${left / s.limit})`;
    }
    const over = s.phase === 'over';
    hud.hidden = over;
    room.inert = over; // nothing left to guess
    status.classList.toggle('visually-hidden', over); // the results say it on the page
    onward.hidden = s.phase !== 'waiting';
  }

  function showResults() {
    const { foundCount, rounds, total } = game.state;
    results = make('div', 'hs-results',
      `<h3>Game Over!</h3><p class="hs-counts"><span>Found: ${foundCount}/${rounds}</span>`
      + `${timed ? ` <span>Time Left: ${total}s</span>` : ''}</p><p class="hs-line"></p>`
      + '<div class="hs-actions"><button type="button" class="btn hs-again">Play Again</button>'
      + '<button type="button" class="btn btn-ghost hs-done">Done</button></div>');
    results.querySelector('.hs-line').textContent = lineFor(coat, foundCount * 2 > rounds);
    const badge = document.querySelector('.hero .store-badge');
    if (badge) results.querySelector('.hs-actions').append(badge.cloneNode(true));
    results.querySelector('.hs-counts').id = 'hs-counts';
    results.querySelector('.hs-line').id = 'hs-line';
    results.querySelector('.hs-again').setAttribute('aria-describedby', 'hs-counts hs-line');
    panel.insertBefore(results, status);
  }

  /** Draw, move focus, say what just happened, and set the clock going or stop
      it. Focus goes first: moving it cuts off a screen reader in mid-sentence. */
  function apply(events, moveFocus) {
    const over = events.some((e) => e.type === 'over');
    const hadFocus = card.contains(document.activeElement) || document.activeElement === document.body;
    render();
    if (over) {
      showResults();
      if (hadFocus) results.querySelector('.hs-again').focus();
    } else {
      moveFocus?.();
    }
    const said = events.map((e) => SENTENCES[e.type]?.(e, game.state)).filter(Boolean);
    if (said.length) status.textContent = said.join(' ');
    sync();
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
    const run = onScreen && document.visibilityState !== 'hidden' && CLOCK_PHASES.includes(game.state.phase);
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

  function start() {
    coat = readCoat();
    game = createGame({ timed });
    results?.remove();
    results = null;
    room.dataset.coat = coat;
    for (const shade of ['fur', 'light']) {
      room.style.setProperty(`--hs-${shade}`, `rgb(${COATS[coat][shade].map((v) => Math.round(v * 255)).join(' ')})`);
    }
    // Fetched ahead, away from the spots, so she is not late when found.
    new Image().src = picture();
    room.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    apply(game.start(), () => spots[0].focus({ preventScroll: true }));
  }

  function close() {
    listening.abort();
    watcher.disconnect();
    cancelAnimationFrame(frame);
    for (const el of [room, hud, onward, results]) el?.remove();
    poster.hidden = false;
    intro.hidden = false;
    status.textContent = '';
    status.classList.remove('visually-hidden');
    panel.style.minHeight = '';
    delete card.dataset.clock;
    part('[data-hs-play]').focus();
  }

  room.addEventListener('click', (event) => {
    const button = event.target.closest('.hs-spot');
    const events = button ? game.guess(button.dataset.spot) : [];
    if (events.length) apply(events, () => { if (game.state.phase === 'waiting') onward.focus(); });
  }, { signal });

  panel.addEventListener('click', (event) => {
    if (event.target.closest('.hs-done')) {
      close();
    } else if (event.target.closest('.hs-again')) {
      start();
    } else if (event.target.closest('.hs-continue')) {
      const was = spots.find((b) => b.dataset.spot === game.state.spot);
      apply(game.next(), () => was.focus({ preventScroll: true }));
    }
  }, { signal });

  document.addEventListener('keydown', (event) => {
    const here = card.contains(document.activeElement) || (onScreen && document.activeElement === document.body);
    if (event.key !== 'Escape' || event.defaultPrevented || !here) return;
    event.preventDefault();
    close();
  }, { signal });
  document.addEventListener('visibilitychange', sync, { signal });

  const watcher = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  });

  // The closed card's height, so Play moves nothing below it.
  panel.style.minHeight = `${panel.offsetHeight}px`;
  poster.hidden = true;
  intro.hidden = true;
  stage.append(room);
  panel.insertBefore(hud, status);
  status.after(onward);
  start();
  watcher.observe(room);
}
