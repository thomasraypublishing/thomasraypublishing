/* home-pom.js — the Pomeranian on the home page: where she looks, and what
   a tap does. She looks at the door that is pointed at, focused or pressed,
   whose moon lights and, for Play, sets her tail wagging. A tap on her makes
   her hop, a tap on the planet rolls it under her, and a tap on a moon sends
   it once round the ring; each time her eyes turn starry, as in the app.
   From the keyboard, or where she is small, the three take turns.

   Every class, look and lit moon comes from show(), so a door and a trick
   can overlap and she still ends at rest. The page's motion policy
   (motion.js) is asked at each tap: without motion the same tap changes the
   picture and moves nothing, and a trick under way stops at once when
   motion is paused or she leaves the screen. Nothing loops here. */

import { isStatic, onMotionChange } from './motion.js';

const hero = document.querySelector('.hero--landing');
const scene = hero?.querySelector('.pomscene');
const pom = scene?.querySelector('.pom');

if (pom) {
  const world = scene.querySelector('.world');
  const puffs = scene.querySelector('.puffs');
  const button = hero.querySelector('.pomtap');
  const said = hero.querySelector('.pomtap-said');
  const doors = [...hero.querySelectorAll('.door')];
  const riders = Object.fromEntries([...scene.querySelectorAll('.rider')].map((g) => [g.dataset.rider, g]));
  const clamp = (v, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v)).toFixed(2);

  /* ---- What she shows ---- */
  let door = null; // the door she is looking at
  let gaze = null; // or [x, y, tilt], from a trick or a mouse over her
  let lit = null; // the moon a trick or the mouse has lit
  let flying = null; // the moon in flight
  let joy = false;
  let wag = false;
  let glow = false;

  function show() {
    const key = door ? /door--(\w+)/.exec(door.className)?.[1] : lit;
    for (const [k, g] of Object.entries(riders)) {
      g.classList.toggle('fly', k === flying);
      g.firstElementChild.classList.toggle('on', k === key);
    }
    pom.classList.toggle('wag', wag || Boolean(door && key === 'play'));
    pom.classList.toggle('joy', joy);
    world.classList.toggle('lit', glow);

    let to = gaze;
    const from = door && pom.getBoundingClientRect();
    if (from?.width) {
      const at = door.getBoundingClientRect();
      to = [(at.left + at.width / 2 - from.left - from.width / 2) / 300, (at.top + at.height / 2 - from.top - from.height * 0.42) / 260, key === 'social' ? 8 : 0];
    }
    if (!to) { ['--gx', '--gy', '--tilt'].forEach((p) => pom.style.removeProperty(p)); return; }
    pom.style.setProperty('--gx', clamp(to[0]));
    pom.style.setProperty('--gy', clamp(to[1]));
    pom.style.setProperty('--tilt', clamp(to[2], -8, 8));
  }

  /* ---- The doors ---- */
  const look = (d) => { door = d ?? null; show(); };
  // The door under a mouse or pen. Not :hover, which stays stuck on after a tap.
  let pointed = null;
  // Leaving one door hands her back to the one the keyboard is still on.
  const keyboardDoor = () => doors.find((d) => d.matches(':focus-visible'));

  doors.forEach((d) => {
    d.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') pointed = d;
      look(d);
    });
    d.addEventListener('pointerdown', () => look(d));
    // Only the keyboard's focus: a clicked door gets 'focus' again when the tab is returned to.
    d.addEventListener('focus', () => { if (d.matches(':focus-visible')) look(d); });
    d.addEventListener('pointerleave', () => {
      if (pointed === d) pointed = null;
      look(keyboardDoor());
    });
    d.addEventListener('blur', () => look(pointed));
  });

  /* ---- The tricks. Lengths are in the picture's own units, 600 by 430. ---- */
  // The ring, as drawn in index.html; a moon rides at 0.93 of it.
  const onRing = (t) => {
    const [x, y, a] = [260.4 * Math.cos(t), 68.8 * Math.sin(t), -9 * Math.PI / 180];
    return [306.5 + x * Math.cos(a) - y * Math.sin(a), 285 + x * Math.sin(a) + y * Math.cos(a)];
  };
  const start = (key) => Number(riders[key].dataset.at);
  const watch = ([x, y]) => [(x - 310) / 200, Math.max(-0.6, (y - 190) / 170), (x - 310) / 45];

  let busy = null; // the tap being answered
  let timer = 0;
  const moving = new Set();
  const move = (el, frames, options) => {
    const a = el.animate(frames, options);
    moving.add(a);
    a.onfinish = () => moving.delete(a);
    return a;
  };
  // Resolves when they have all ended; rejects if stop() cancels them.
  const end = (...all) => Promise.all(all.map((a) => a.finished));
  const wait = (ms) => new Promise((done) => { timer = setTimeout(done, ms); });

  function puff(shape, frames, options) {
    puffs.insertAdjacentHTML('beforeend', `<g>${shape}</g>`);
    const g = puffs.lastElementChild;
    const a = move(g, frames, { fill: 'both', ...options });
    a.onfinish = () => { moving.delete(a); g.remove(); };
  }
  const STAR = 'M0-10L2.6-3.6 9.5-3.1 4.3 1.4 5.9 8.1 0 4.5-5.9 8.1-4.3 1.4-9.5-3.1-2.6-3.6z';
  const COLOURS = ['#FFE7BE', '#FFB27A', '#CDBBFF', '#8FF0D0'];

  function burst() { // stars from behind her, then dust where she lands
    for (let i = 0; i < 11; i += 1) {
      const [a, far, size] = [-Math.PI * (0.02 + 0.096 * i), 150 + (i % 3) * 26, 0.8 + (i % 3) * 0.3];
      puff(`<path d="${STAR}" fill="${COLOURS[i % 4]}"/>`, [
        { transform: 'translate(310px, 170px) scale(.2)', opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.7 },
        { transform: `translate(${310 + Math.cos(a) * far}px, ${176 + Math.sin(a) * far * 0.78}px) scale(${size}) rotate(150deg)`, opacity: 0 },
      ], { duration: 1150, delay: 180, easing: 'cubic-bezier(.15, .7, .3, 1)' });
    }
    for (let i = 0; i < 10; i += 1) {
      const [side, n] = [i % 2 ? 1 : -1, i >> 1];
      puff(`<circle r="${4 + (n % 3) * 1.6}" fill="#FFF3DC"/>`, [
        { transform: `translate(${308 + side * 40}px, 268px) scale(.4)`, opacity: 0, offset: 0 }, { opacity: 0.85, offset: 0.05 },
        { transform: `translate(${308 + side * (74 + n * 13)}px, ${270 + n * 4 - (n % 2) * 12}px) scale(1.3)`, opacity: 0 },
      ], { duration: 520 + n * 40, delay: 660, easing: 'ease-out' });
    }
  }

  const TRICKS = {
    async hop() {
      joy = true; wag = true; show();
      burst();
      const all = { duration: 1100 };
      const dip = [{ transform: 'none' }, { transform: 'none', offset: 0.6 }, { transform: 'translateY(6px)', offset: 0.69 }, { transform: 'translateY(-2px)', offset: 0.82 }, { transform: 'none' }];
      await end(
        move(pom, [
          { transform: 'none' },
          { transform: 'translateY(1%) scale(1.08, .89)', offset: 0.13, easing: 'cubic-bezier(.2, .7, .4, 1)' },
          { transform: 'translateY(-13%) scale(.96, 1.05)', offset: 0.36, easing: 'cubic-bezier(.6, 0, .8, .4)' },
          { transform: 'translateY(0) scale(1)', offset: 0.6 },
          { transform: 'translateY(1%) scale(1.09, .88)', offset: 0.68, easing: 'ease-out' },
          { transform: 'translateY(-4%) scale(.99, 1.02)', offset: 0.83, easing: 'ease-in' },
          { transform: 'none' },
        ], all),
        move(world, dip, all),
        move(scene.querySelector('.foot'), [{}, { transform: 'scale(.66)', opacity: 0.5, offset: 0.4 }, { transform: 'none', opacity: 1, offset: 0.62 }, {}], all),
      );
      await wait(1000);
    },
    async roll() { // the ground repeats every third of a turn, so it ends as it began
      gaze = [0.55, 0.3, 3]; wag = true; glow = true; show();
      await end(
        ...[...scene.querySelectorAll('.turn')].map((g) => move(g, [{ transform: 'none' }, { transform: 'rotate(-120deg)' }], { duration: 2100, easing: 'cubic-bezier(.65, 0, .35, 1)' })),
        move(pom, Array.from({ length: 13 }, (_, i) => ({ transform: i % 2 ? `translateY(-3.4%) rotate(${i % 4 === 1 ? 2.4 : -2.4}deg)` : 'none' })), { duration: 2100, easing: 'ease-in-out' }),
      );
      gaze = null; joy = true; show();
      await wait(900);
    },
    async ride(key) { // round behind her and back, while she watches
      const from = start(key);
      lit = key; flying = key; show();
      const flight = move(riders[key], Array.from({ length: 49 }, (_, i) => {
        const t = from + (Math.PI * 2 * i) / 48, [x, y] = onRing(t);
        return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(0.9 + 0.2 * Math.sin(t)).toFixed(3)})` };
      }), { duration: 2600, easing: 'cubic-bezier(.65, 0, .35, 1)' });
      const follow = () => {
        if (!moving.has(flight)) return;
        gaze = watch(onRing(from + Math.PI * 2 * (flight.effect.getComputedTiming().progress ?? 1)));
        show();
        requestAnimationFrame(follow);
      };
      follow();
      await end(flight);
      flying = null; joy = true; wag = true; show();
      await wait(900);
    },
  };
  // Without motion: the same three answers as a change of picture.
  const STILLS = {
    hop: () => { joy = true; },
    roll: () => { joy = true; glow = true; },
    ride: (key) => { joy = true; lit = key; },
  };
  const WORDS = { hop: 'Her eyes sparkle.', roll: 'The planet glows.', ride: 'A moon lights up.' };

  let mouse = null; // where a mouse rests on the picture, if one does
  // Her eyes follow it, and the moon it is over lights.
  function hover() {
    lit = mouse && scene.clientWidth >= 300 ? moonAt(mouse) : null;
    gaze = mouse && [(mouse[0] - 310) / 260, Math.max(-0.6, (mouse[1] - 150) / 240), 0];
    show();
  }
  function rest() {
    busy = null; flying = null; joy = false; wag = false; glow = false;
    said.textContent = '';
    hover();
  }
  function stop() {
    if (!busy) return;
    clearTimeout(timer);
    moving.forEach((a) => a.cancel());
    moving.clear();
    puffs.replaceChildren();
    rest();
  }

  const spot = (e) => {
    const b = scene.getBoundingClientRect();
    return [(e.clientX - b.left) / b.width * 600, (e.clientY - b.top) / b.height * 430];
  };
  const moonAt = ([x, y]) => Object.keys(riders).find((k) => { const [mx, my] = onRing(start(k)); return Math.hypot(mx - x, my - y) < 32; });
  let turn = 0;
  function pick(e) {
    // Aimed: a real press, on a picture big enough. A screen reader or switch may press the exact middle instead.
    const b = button.getBoundingClientRect();
    const middle = Math.hypot(e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2) <= 2;
    if (e.detail && !middle && scene.clientWidth >= 300) {
      const p = spot(e), key = moonAt(p);
      if (key) return ['ride', key];
      return [Math.hypot((p[0] - 310) / 135, (p[1] - 160) / 122) < 1 ? 'hop' : 'roll'];
    }
    const n = turn;
    turn += 1;
    return n % 3 === 2 ? ['ride', Object.keys(riders)[Math.floor(n / 3) % 3]] : [['hop', 'roll'][n % 3]];
  }

  button.addEventListener('click', async (e) => {
    if (busy) return;
    const mine = {};
    const [trick, key] = pick(e);
    busy = mine; gaze = null; lit = null;
    said.textContent = WORDS[trick];
    try {
      if (isStatic() || scene.classList.contains('is-off')) { STILLS[trick](key); show(); await wait(1800); } else await TRICKS[trick](key);
    } catch { // cancelled by stop(), which has put everything back; anything else must not leave the button dead
      if (busy === mine) stop();
      return;
    }
    if (busy === mine) rest();
  });
  button.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    mouse = spot(e);
    if (!busy) hover();
  });
  button.addEventListener('pointerleave', () => {
    mouse = null;
    if (!busy) hover();
  });
  // Large text can leave no room for the picture: then there is no button either, for Tab or a screen reader.
  const room = () => {
    button.hidden = !scene.clientWidth;
    if (button.hidden) stop();
  };
  room();
  new ResizeObserver(room).observe(scene);

  onMotionChange((state) => { if (state !== 'full') stop(); });
  // Back from a wing page can restore this page mid-look.
  window.addEventListener('pageshow', (e) => { if (e.persisted) { stop(); pointed = null; mouse = null; hover(); look(keyboardDoor()); } });

  // Nothing animates while she is out of sight.
  new IntersectionObserver((entries) => {
    const off = !entries.at(-1).isIntersecting;
    scene.classList.toggle('is-off', off);
    if (off) stop();
  }).observe(scene);
}
