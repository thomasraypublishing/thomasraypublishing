/* ========================================================================
   thedevice.js — enhancement layer for The Device page.
   Contract: complete and readable with zero JavaScript; Reduce Motion or
   ?static=1 gets the settled page. The reading ritual and the memory demo
   are user-initiated and stay available in static mode (they are content,
   not decoration) — only their flourishes are toned down.

   Honesty rails (TD-227): readings are entertainment, never predictions;
   nothing here claims accuracy or evolution.
   ======================================================================== */

import { isStatic, onMotionChange, settleGsap } from '../assets/js/motion.js';
import { initQuietControl } from '../assets/js/quiet.js';

const hasGsap = typeof window.gsap !== 'undefined' && typeof window.ScrollTrigger !== 'undefined';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ========================================================================
   1. Starfield parallax — three fixed layers, transform-only.
   ======================================================================== */

function initStarfield() {
  const layers = Array.from(document.querySelectorAll('.starlayer'));
  if (!layers.length || !window.matchMedia('(pointer: fine)').matches) return;
  let raf = null;
  window.addEventListener('mousemove', (event) => {
    if (raf || isStatic()) return;
    raf = requestAnimationFrame(() => {
      raf = null;
      if (isStatic()) return; // stilled between the move and the frame
      const x = event.clientX / window.innerWidth - 0.5;
      const y = event.clientY / window.innerHeight - 0.5;
      layers.forEach((layer, i) => {
        const depth = (i + 1) * 7;
        layer.style.transform = `translate(${(-x * depth).toFixed(1)}px, ${(-y * depth).toFixed(1)}px)`;
      });
    });
  });
  onMotionChange((state) => {
    if (state !== 'full') layers.forEach((layer) => { layer.style.transform = ''; });
  });
}

/* ========================================================================
   2. The ritual — tap the pyramid, receive tonight's line.
      All inputs are computed client-side: real moon phase (synodic
      arithmetic), season, weekday, and the digit-sum of today's date.
      The oracle line is seeded by the date, so the whole day shares one
      reading — the page keeps no state and calls no network.
   ======================================================================== */

const PHASES = [
  'new moon', 'waxing crescent', 'first quarter', 'waxing gibbous',
  'full moon', 'waning gibbous', 'last quarter', 'waning crescent'
];

function moonPhase(date) {
  // Synodic month from the 2000-01-06 18:14 UTC new moon.
  const synodic = 29.53058867;
  const ref = Date.UTC(2000, 0, 6, 18, 14);
  const days = (date.getTime() - ref) / 86400000;
  const age = ((days % synodic) + synodic) % synodic;
  const index = Math.floor(((age / synodic) * 8 + 0.5)) % 8;
  return PHASES[index];
}

function seasonFor(date) {
  const m = date.getMonth();
  if (m >= 2 && m <= 4) return 'spring';
  if (m >= 5 && m <= 7) return 'summer';
  if (m >= 8 && m <= 10) return 'autumn';
  return 'winter';
}

function dayNumber(date) {
  let n = date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
  while (n > 9) {
    n = String(n).split('').reduce((a, d) => a + Number(d), 0);
  }
  return n;
}

/* Entertainment-register flavor lines. Never predictions of real events. */
const ORACLE = [
  'The %PHASE% favors unfinished lists. Leave one thing gloriously undone.',
  'Tonight the sky files no complaints. Neither should you.',
  'A %SEASON% evening, a %PHASE% — the cosmos suggests dessert first.',
  'The number %N% has been following you politely. Let it walk beside you.',
  'The stars are mostly hydrogen, and still they show up every night. Be the stars.',
  'Under a %PHASE%, lost objects prefer the second place you look.',
  'The cosmos has reviewed your week and found it charming.',
  'Some doors are pull. Tonight, the universe recommends checking.',
  'A message you were composing in your head is ready. The %PHASE% will hold your place.',
  'The %SEASON% sky keeps your secrets badly and your hopes well.',
  'Somewhere, a kettle is about to sing. The number %N% approves of tea.',
  'The pyramid has seen your browser tabs. It forgives you.'
];

/** Tonight's sample reading. The whole day shares one, so tapping the pyramid
    and winning the memory game always give the same reading. */
function readingFor(now) {
  const phase = moonPhase(now);
  const season = seasonFor(now);
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
  const n = dayNumber(now);
  const seed = now.getFullYear() * 366 + now.getMonth() * 31 + now.getDate();
  const line = ORACLE[seed % ORACLE.length]
    .replaceAll('%PHASE%', phase)
    .replaceAll('%SEASON%', season)
    .replaceAll('%N%', String(n));
  return {
    inputs: [phase, weekday, season, `today's number: ${n}`],
    line,
    spoken: `Tonight: ${phase}, ${weekday}, ${season}, number ${n}. ${line}`,
  };
}
const TONIGHT = readingFor(new Date());
const ONE_PER_VISIT = 'One reading per visit. The app pours a fresh one every day.';

function initRitual() {
  const btn = document.getElementById('pyramid-btn');
  const inputsEl = document.getElementById('reading-inputs');
  const lineEl = document.getElementById('oracle-line');
  const announceEl = document.getElementById('oracle-announce');
  if (!btn || !inputsEl || !lineEl) return;

  let consulted = false;

  const announce = (text) => { if (announceEl) announceEl.textContent = text; };

  btn.addEventListener('click', async () => {
    if (consulted) {
      lineEl.textContent = ONE_PER_VISIT;
      announce(ONE_PER_VISIT);
      return;
    }
    consulted = true;

    if (!isStatic()) {
      btn.classList.add('consulting');
      btn.addEventListener('animationend', () => btn.classList.remove('consulting'), { once: true });
    }

    const sep = '<span class="sep" aria-hidden="true">·</span>';
    inputsEl.innerHTML = TONIGHT.inputs.map((input) => `<span>${input}</span>`).join(sep);
    const raw = TONIGHT.line;

    // Screen readers get the whole line exactly once; the typewriter is visual.
    announce(TONIGHT.spoken);

    if (isStatic()) {
      lineEl.textContent = raw;
      return;
    }
    await wait(560);
    lineEl.textContent = '';
    for (let i = 0; i <= raw.length; i++) {
      lineEl.textContent = raw.slice(0, i);
      await wait(20);
    }
  });
}

/* ========================================================================
   3. The Daily Challenge demo — three rounds of the pyramid's memory
      game (the app climbs from 3 to 20), and then the stones deal tonight's
      reading. Fully keyboard accessible; status changes announce via the
      aria-live node, which also names the stones that lit, for anyone who
      plays by ear.
   ======================================================================== */

function initChallenge() {
  const board = document.getElementById('challenge-board');
  const status = document.getElementById('challenge-status');
  const startBtn = document.getElementById('challenge-start');
  if (!board || !status || !startBtn) return;

  const bricks = Array.from(board.querySelectorAll('.brick'));
  const lengths = [3, 4, 5];
  let sequence = [];
  let inputIndex = 0;
  let round = 0;
  let accepting = false;
  // Every Start/Restart opens a new session. Async continuations carry the
  // session they started in and bail once it is stale, so a restart during
  // playback, the success delay, or the retry delay can never overlap a
  // new round (W09).
  let session = 0;
  const alive = (mine) => mine === session;
  const deal = initDeal(board, bricks);

  /** The status line. `heard` is spoken with it and not shown. */
  const say = (text, heard) => {
    status.textContent = text;
    if (!heard) return;
    const span = document.createElement('span');
    span.className = 'visually-hidden';
    span.textContent = ` ${heard}`;
    status.append(span);
  };
  const named = (stones) => `Stone ${stones.map((i) => i + 1).join(', stone ')}.`;

  // Once a game starts, an unavailable stone is aria-disabled, not disabled:
  // disabled drops keyboard focus in the middle of a round. The click handler
  // ignores it while `accepting` is false. Before the first game the markup's
  // own `disabled` keeps the stones out of the tab order.
  const setBricksEnabled = (on) => bricks.forEach((b) => {
    b.disabled = false;
    if (on) b.removeAttribute('aria-disabled');
    else b.setAttribute('aria-disabled', 'true');
  });
  // Firefox can bring back a stone's last state on reload.
  bricks.forEach((b) => { b.disabled = true; });
  const clearLit = () => bricks.forEach((b) => b.classList.remove('lit'));

  const light = async (brick, ms, mine) => {
    brick.classList.add('lit');
    await wait(ms);
    if (!alive(mine)) return;
    brick.classList.remove('lit');
  };

  const playback = async (mine) => {
    accepting = false;
    setBricksEnabled(false);
    status.textContent = `Round ${round + 1} — watch the pyramid.`;
    await wait(700);
    if (!alive(mine)) return;
    for (const idx of sequence) {
      await light(bricks[idx], isStatic() ? 300 : 420, mine);
      if (!alive(mine)) return;
      await wait(isStatic() ? 120 : 170);
      if (!alive(mine)) return;
    }
    accepting = true;
    inputIndex = 0;
    setBricksEnabled(true);
    say(`Round ${round + 1} — your turn. ${sequence.length} stones.`, named(sequence));
  };

  const startRound = async (mine) => {
    const extra = [];
    while (extra.length < lengths[round]) {
      const pick = Math.floor(Math.random() * bricks.length);
      if (extra[extra.length - 1] !== pick) extra.push(pick);
    }
    sequence = extra;
    await playback(mine);
  };

  startBtn.addEventListener('click', () => {
    session += 1; // every pending continuation is now stale
    accepting = false;
    clearLit();
    deal?.clear();
    board.classList.remove('shake');
    round = 0;
    startBtn.textContent = 'Restart';
    startRound(session);
  });

  bricks.forEach((brick, idx) => {
    brick.addEventListener('click', async () => {
      if (!accepting) return;
      const mine = session;
      if (idx === sequence[inputIndex]) {
        light(brick, 220, mine);
        inputIndex++;
        if (inputIndex === sequence.length) {
          accepting = false;
          setBricksEnabled(false);
          round++;
          if (round >= lengths.length) {
            startBtn.textContent = 'Play again';
            if (!deal) { say('Round 3 clear.'); return; }
            if (!isStatic()) {
              say('Round 3 clear. The Device reads your cosmic energy...');
              if (!await deal.play(() => alive(mine))) return;
            }
            deal.settle();
            say('Round 3 clear.', `${TONIGHT.spoken} For entertainment only.`);
          } else {
            status.textContent = 'The pyramid remembers. Next round.';
            await wait(900);
            if (!alive(mine)) return;
            startRound(mine);
          }
        }
      } else {
        accepting = false;
        setBricksEnabled(false);
        if (!isStatic()) {
          board.classList.add('shake');
          board.addEventListener('animationend', () => board.classList.remove('shake'), { once: true });
        }
        status.textContent = 'The pyramid forgives. Watch once more.';
        await wait(1000);
        if (!alive(mine)) return;
        playback(mine);
      }
    });
  });
}

/* ------------------------------------------------------------------------
   The deal: a won game ends in tonight's reading, the way the app reveals
   one (MASHRevealView). Every stone flares, all go quiet, then the pyramid
   lights from its lower corner to its top. Each stone on the way deals one
   of tonight's inputs and the top one deals the line, a word at a time in
   space already kept for it. Still pages skip to the last frame.
   ------------------------------------------------------------------------ */

function initDeal(board, bricks) {
  const panel = document.getElementById('deal');
  if (!panel) return null;
  const chips = Array.from(panel.querySelectorAll('.deal-chip'));
  const line = panel.querySelector('.deal-line');
  const note = panel.querySelector('.deal-note');
  const climb = [10, 6, 3, 1]; // up the left edge
  const top = 0;
  let dealt = false;

  chips.forEach((chip, i) => { chip.textContent = TONIGHT.inputs[i]; });
  line.textContent = TONIGHT.line;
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
    line.textContent = TONIGHT.line;
    panel.hidden = false;
    panel.classList.add('open', 'done');
    chips.forEach((chip) => chip.classList.add('in'));
    if (dealt) note.textContent = ONE_PER_VISIT;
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
    const words = TONIGHT.line.split(' ').map((word) => {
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

/* ========================================================================
   4. Scroll reveals.
   ======================================================================== */

function initReveals() {
  if (!hasGsap || isStatic()) return;
  gsap.registerPlugin(ScrollTrigger);
  // Hidden means opacity 0, never visibility hidden: the section stays in
  // the accessibility tree before it scrolls into view, and focus arriving
  // inside it (a keyboard user tabbing to a link) reveals it at once (W14).
  gsap.utils.toArray('[data-reveal]').forEach((el) => {
    if (el.getBoundingClientRect().top < window.innerHeight * 0.92) return;
    gsap.set(el, { opacity: 0, y: 20 });
    let trigger = null;
    const reveal = () => {
      if (trigger) trigger.kill();
      // clearProps also hands back scale/translate/rotate: GSAP 3.13
      // zeroes those inline whenever it drives `transform`, which would
      // otherwise leave the craft press/hover-lift (now on those
      // properties) dead on this card forever.
      gsap.to(el, { opacity: 1, y: 0, duration: 0.7, ease: 'power2.out', clearProps: 'transform,translate,scale,rotate' });
    };
    trigger = ScrollTrigger.create({ trigger: el, start: 'top 90%', once: true, onEnter: reveal });
    el.addEventListener('focusin', () => {
      if (trigger) trigger.kill();
      gsap.killTweensOf(el);
      gsap.set(el, { clearProps: 'opacity,transform,translate,scale,rotate' });
    }, { once: true });
  });
  window.addEventListener('load', () => ScrollTrigger.refresh());
}

/* ========================================================================
   boot
   ======================================================================== */

initQuietControl();
initStarfield();
initRitual();
initChallenge();
initReveals();


/* ========================================================================
   The star chart — a constellation of sections. Native anchors; hidden
   without JS; scrolling untouched.
   ======================================================================== */

function initStarChart() {
  const nav = document.getElementById('starchart');
  if (!nav) return;
  const links = Array.from(nav.querySelectorAll('a'));
  const sections = links
    .map((a) => ({ a, el: document.querySelector(a.getAttribute('href')) }))
    .filter((x) => x.el);
  if (sections.length < 2) return;

  nav.hidden = false;

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        sections.forEach((x) => {
          const on = x.el === entry.target;
          if (on) x.a.setAttribute('aria-current', 'true');
          else x.a.removeAttribute('aria-current');
        });
      });
    }, { rootMargin: '-30% 0px -55% 0px' });
    sections.forEach((x) => io.observe(x.el));
  }
}

initStarChart();

/* A live policy change (Reduce Motion toggled mid-session, or the visitor's
   pause) settles the scroll choreography without a reload; the CSS gate
   stills the ambient animation and user-triggered flourishes read
   isStatic() when they fire. */
onMotionChange((state) => {
  if (state !== 'full' && hasGsap) settleGsap({ clear: ['[data-reveal]'] });
});
