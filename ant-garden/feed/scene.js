/* ========================================================================
   scene.js: draws the garden that logic.js describes. Two pictures, one on
   the other: the farm, sand and nest are drawn once; ants and seeds are
   above them, and only their place and pose change. Each pose is kept once
   and shown by reference, so a frame costs a few short attributes.
   Colours are the --agf-* variables in game.css.
   ======================================================================== */

const tag = new URL(import.meta.url).search;
const [{ ANTS, SEEDS, FARM, SAND }, { place, width, lifted }] =
  await Promise.all([import(`./art.js${tag}`), import(`./logic.js${tag}`)]);

/** The most the picture ever shows; a tall frame cuts the sides off. */
const BOX = { x: 220, y: -168, width: 420, height: 280 };
/** One unit of the ant's own drawing, in scene units: 780 to a body, 33.3 in the garden. */
const SCALE = 33.333 / 780;
/** Where a carried seed sits, in the ant's own units. */
const HELD = [340, -162.8];
/** Ground covered between one pose and the next, so no foot slides. */
const STEP = { walk: 1.069, carry: 1.368 };
/** The antennae, six poses a second. */
const FEEL = [0, 1, 2, 0, 3, 4];
/** With motion off, a falling seed is shown half way down. */
const HALFWAY = -78;

/** Three that stay at home. */
const RESIDENTS = [{ x: 366, face: 1 }, { x: 424, face: 1 }, { x: 466, face: -1 }];
const FLOOR = 92.2;

const NEST = 'M410-3C414 2 418 7 418 15C418 27 412 34 411 46C410 56 403 62 392 63C380 65 370 62 358 64C346 66 337 70 337 79'
  + 'C337 88 344 92.5 354 92.5L470 92.5C479 92.5 482 97 483 104L485 126L507 126C506 112 503 101 510 95C520 92 529 87 528 77'
  + 'C527 66 515 60 500 62C486 64 470 60 455 61C442 61.5 434 57 435 47C436 37 443 29 441 15C440 8 443 2 447-3Z';

const ink = (name) => `var(--agf-${name})`;
const shape = ([name, d]) => `<path fill="${ink(name)}" d="${d}"/>`;
const svg = (inside) =>
  `<svg viewBox="${Object.values(BOX).join(' ')}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${inside}</svg>`;

function backdrop() {
  const tile = (id, d) => `<pattern id="agf-${id}" width="133.33" height="133.33" patternUnits="userSpaceOnUse">`
    + `<path transform="scale(.52083)" fill="${ink('sand-ochre')}" d="${d}"/></pattern>`;
  return svg(`<defs>${tile('dots', SAND.dots)}${tile('edge', SAND.edge)}`
    + `<clipPath id="agf-under"><path d="M0 0H1000V200H0Z"/></clipPath><clipPath id="agf-nest"><path d="${NEST}"/></clipPath></defs>`
    + `<g transform="scale(.1)">${FARM.map(shape).join('')}</g>`
    + `<path fill="${ink('sand')}" d="M0 0H1000V200H0Z"/>`
    + `<path fill="${ink('sand-ivory')}" transform="translate(180) scale(.1)" d="${SAND.band}"/>`
    + '<path fill="url(#agf-dots)" d="M0 0H1000V200H0Z"/><path fill="url(#agf-edge)" d="M0 0H1000V46H0Z"/>'
    + `<g clip-path="url(#agf-under)" fill="${ink('tunnel')}"><path d="${NEST}" stroke="${ink('sand-ivory')}" stroke-width="2.2"/>`
    + `<path clip-path="url(#agf-nest)" d="${NEST}" stroke="${ink('tunnel-edge')}" stroke-width="5"/></g>`);
}

function cast() {
  const ant = (id, [whole, light, rim]) =>
    `<g id="agf-${id}" fill-rule="evenodd">${[['ant', whole], ['ant-light', light], ['rim', rim]].map(shape).join('')}</g>`;
  const poses = Object.entries(ANTS).flatMap(([clip, list]) => list.map((pose, i) => ant(`${clip}${i}`, pose)));
  const seeds = Object.entries(SEEDS).map(([kind, parts]) => `<g id="agf-seed-${kind}" fill-rule="evenodd">${parts.map(shape).join('')}</g>`);
  return svg(`<defs>${poses.join('')}${seeds.join('')}</defs><g class="agf-home"></g><g class="agf-seeds"></g><g class="agf-ants"></g>`);
}

const node = (name, parent) => parent.appendChild(document.createElementNS('http://www.w3.org/2000/svg', name));
/** Write only what has changed: this runs every frame. */
function put(el, attribute, value) {
  if (el.getAttribute(attribute) !== value) el.setAttribute(attribute, value);
}
const n = (value) => Math.round(value * 100) / 100;
const at = (x, y, lean, across) =>
  `translate(${n(x)} ${n(y)}) rotate(${n(lean)}) scale(${(SCALE * across).toFixed(5)} ${SCALE.toFixed(5)})`;

/** An ant with nothing to do feels the air for 2 seconds in every 9, as in the app. */
const feeling = (time, id) => (time + id * 3.7) % 9 < 2;
const feel = (time) => `feel${FEEL[Math.floor(time * 6) % FEEL.length]}`;

/** Put the garden into `stage`; the function returned draws a state of the game. */
export function openScene(stage) {
  stage.insertAdjacentHTML('beforeend', backdrop() + cast());
  const [below, above] = [...stage.querySelectorAll('svg')].slice(-2);
  const [home, ground, surface] = ['home', 'seeds', 'ants'].map((name) => above.querySelector(`.agf-${name}`));
  const residents = RESIDENTS.map(({ x, face }) => {
    const el = node('use', home);
    put(el, 'transform', at(x, FLOOR, 0, face));
    return el;
  });
  const ants = new Map();
  const seeds = new Map();

  function pose(ant, state) {
    if (ant.job === 'carry') return `carry${Math.floor(ant.walked / STEP.carry) % ANTS.carry.length}`;
    if (ant.job === 'lift') return lifted(ant) > 0.5 ? 'carry0' : 'feel0';
    if (ant.job === 'feel' || (ant.job === 'rest' && !ant.turn && !state.still && feeling(state.time, ant.id))) return feel(state.time);
    if (ant.job === 'rest') return 'feel0';
    return `walk${Math.floor(ant.walked / STEP.walk) % ANTS.walk.length}`;
  }

  function draw(state) {
    residents.forEach((el, i) => put(el, 'href', `#agf-${!state.still && feeling(state.time, i + 0.5) ? feel(state.time) : 'feel0'}`));
    const lifting = new Map();
    for (const ant of state.ants) {
      if (!ants.has(ant.id)) {
        const group = node('g', surface);
        const load = node('use', group); // behind the jaws
        put(load, 'transform', `translate(${HELD})`);
        put(load, 'href', '#agf-seed-held');
        ants.set(ant.id, { group, load, body: node('use', group) });
      }
      const { group, load, body } = ants.get(ant.id);
      const { x, y, lean } = place(ant.side, ant.s);
      put(group, 'transform', at(x, y, lean, width(ant)));
      put(body, 'href', `#agf-${pose(ant, state)}`);
      put(load, 'visibility', ant.job === 'carry' ? 'visible' : 'hidden');
      if (ant.job === 'lift') lifting.set(ant.seed.id, { up: lifted(ant), x: x + HELD[0] * SCALE * ant.face, y: y + HELD[1] * SCALE });
    }
    for (const seed of state.seeds) {
      const free = seed.where === 'air' || seed.where === 'ground';
      if (free && !seeds.has(seed.id)) {
        const el = node('use', ground);
        put(el, 'href', `#agf-seed-${seed.kind}`);
        seeds.set(seed.id, el);
      }
      if (!free) continue;
      let { x, y } = seed;
      if (state.still && seed.where === 'air') y = HALFWAY;
      const lift = lifting.get(seed.id);
      if (lift) [x, y] = [x + (lift.x - x) * lift.up, y + (lift.y - y) * lift.up];
      put(seeds.get(seed.id), 'transform', at(x, y, seed.where === 'air' ? Math.max(-32, y * 0.31) : 0, 1));
    }
    for (const [id, el] of seeds) {
      if (state.seeds.some((s) => s.id === id && (s.where === 'air' || s.where === 'ground'))) continue;
      el.remove();
      seeds.delete(id);
    }
  }

  return {
    draw,
    /** The stretch of ground on show, as [from, to]. */
    view() {
      const { clientWidth, clientHeight } = stage;
      const wide = clientHeight ? Math.min(BOX.width, (BOX.height * clientWidth) / clientHeight) : BOX.width;
      return [BOX.x + (BOX.width - wide) / 2, BOX.x + (BOX.width + wide) / 2];
    },
    close() {
      below.remove();
      above.remove();
    },
  };
}
