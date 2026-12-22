/* ========================================================================
   logic.js: the rules of Feed the Colony. Pure: no page, no clock. The
   caller says how much time has passed; what happened comes back as a list
   of events. Chance decides only where an ant strolls and where the button
   drops a seed, and the caller may pass its own source.

   Three seeds. A seed falls straight down; once it lies still the nearest
   free ant walks to it, feels it, lifts it and carries it into the nest.
   There is no clock to beat and nothing to lose.

   Lengths are scene units: 1000 across the whole garden, 33 to an ant. The
   ground is y = 0 and down is positive. An ant lives on one of two routes,
   one each side of the entrance: `s` counts along it, below 0 on the
   surface and above 0 inside the nest.
   ======================================================================== */

export const SEEDS = 3;
/** Units a second. An ant walks slower with a load. */
export const PACE = { walk: 36, carry: 24 };
/** Falling, as in the app: faster and faster, up to a limit. */
const GRAVITY = 100;
const MAX_FALL = 150;
const TOP = -182;
const TURN_SECONDS = 0.3;
const FEEL_SECONDS = 1;
const LIFT_SECONDS = 0.3;
/** With motion off, what a picture stays up for, however far the walk is. */
const STILL_SECONDS = 2;
/** One frame never counts for more, however long it really took. */
const MAX_FRAME_SECONDS = 0.25;

const GROUND = -0.3;
/** From the middle of an ant to a seed it is feeling. */
const REACH = 22;
/** How far a seed keeps from the edge of the picture, and from the entrance. */
const MARGIN = 14;

/* ---------- the way in ---------- */

// Down the shaft, across the chamber floor and out of the picture below.
// Each piece is a cubic curve: two handles and an end.
const OUT_BELOW = [[473, 92.2, 480, 94, 482, 104], [483, 116, 485, 130, 487, 146]];
const WAYS = {
  left: {
    from: [404, GROUND],
    curves: [[412, GROUND, 418, 5, 418, 15], [418, 27, 412, 34, 411, 46], [410, 62, 412, 78, 424, 87],
      [431, 91.6, 440, 92.2, 452, 92.2], ...OUT_BELOW],
  },
  right: {
    from: [451, GROUND],
    curves: [[444, GROUND, 441, 5, 441, 15], [443, 29, 436, 37, 435, 47], [434.5, 62, 432, 79, 421, 87],
      [415, 91.6, 408, 92.2, 396, 92.2], [396, 92.2, 430, 92.2, 452, 92.2], ...OUT_BELOW],
  },
};

/** The curves as a point for every unit of length. */
function measure({ from, curves }) {
  const points = [from];
  let [ax, ay] = from;
  let spare = 0;
  for (const [bx, by, cx, cy, dx, dy] of curves) {
    let [px, py] = [ax, ay];
    for (let i = 1; i <= 400; i += 1) {
      const t = i / 400;
      const u = 1 - t;
      const x = u * u * u * ax + 3 * u * u * t * bx + 3 * u * t * t * cx + t * t * t * dx;
      const y = u * u * u * ay + 3 * u * u * t * by + 3 * u * t * t * cy + t * t * t * dy;
      spare += Math.hypot(x - px, y - py);
      if (spare >= 1) {
        points.push([x, y]);
        spare -= 1;
      }
      [px, py] = [x, y];
    }
    [ax, ay] = [dx, dy];
  }
  return points;
}

const ROUTES = Object.fromEntries(Object.entries(WAYS).map(([side, way]) => {
  const points = measure(way);
  // An ant from the right comes off the wall heading left, and turns round on the floor.
  const about = side === 'right' ? points.findIndex((p, i) => p[1] > 90 && points[i + 1][0] > p[0]) : 0;
  return [side, {
    x: way.from[0],
    out: side === 'left' ? -1 : 1, // which way is away from the entrance
    points,
    about,
    home: points.findIndex((p) => p[1] >= 27),
    end: points.length - 1,
  }];
}));

/** The way an ant faces when it walks into the nest at `s`: 1 right, -1 left. */
const inward = (side, s) => (side === 'left' || s >= ROUTES[side].about ? 1 : -1);

/** Where `s` is, and how far the ground there leans, in degrees. */
export function place(side, s) {
  const { x, out, points, about, end } = ROUTES[side];
  const at = (d) => {
    if (d <= 0) return [x - out * d, GROUND];
    const i = Math.min(end - 1, Math.floor(d));
    const [a, b] = [points[i], points[i + 1]];
    return [a[0] + (b[0] - a[0]) * (d - i), a[1] + (b[1] - a[1]) * (d - i)];
  };
  // The lean is taken over the length of the legs, never across the place where it turns round.
  const [low, high] = s >= about && about ? [about, end] : [-Infinity, about || end];
  const a = at(Math.max(low, s - 8));
  const b = at(Math.min(high, s + 8));
  const face = inward(side, s);
  const [px, py] = at(s);
  return { x: px, y: py, lean: (Math.atan2((b[1] - a[1]) * face, (b[0] - a[0]) * face) * 180) / Math.PI };
}

const sideOf = (x) => (x < (ROUTES.left.x + ROUTES.right.x) / 2 ? 'left' : 'right');
const along = (side, x) => (x - ROUTES[side].x) * -ROUTES[side].out;

/* ---------- the game ---------- */

/** `view` is the stretch of ground the picture shows, as [from, to]. */
export function createGame({ view = [220, 640], still = false, random = Math.random } = {}) {
  const state = { phase: 'playing', left: SEEDS, home: 0, still, time: 0, view, seeds: [], ants: [] };
  let made = 0;
  let events = [];

  const between = (a, b) => a + (b - a) * random();
  const say = (type, extra) => events.push({ type, ...extra });

  /** The stretch of one side an ant or a seed may use, as [outer, inner]. */
  const reachOf = (side) => {
    const edge = along(side, side === 'left' ? state.view[0] + MARGIN : state.view[1] - MARGIN);
    return [Math.min(edge, -4), -4];
  };
  /** Ants on one side, or on their way up to it. */
  const crowd = (side) => state.ants.filter((a) => a.side === side && !['carry', 'leave', 'below'].includes(a.job)).length;
  /** How many it has room for. */
  const room = (side) => {
    const [outer, inner] = reachOf(side);
    return inner - outer > 130 ? 2 : 1;
  };

  function addAnt(side, s, job, face) {
    state.ants.push({ id: state.ants.length, side, s, face: face ?? inward(side, s), turn: null, job, goal: s, wait: 0, seed: null, walked: random() * 20, pace: 0 });
  }

  /** Set off for `goal`. With motion off every walk takes as long as a picture stays up. */
  function send(ant, job, goal, by = goal) {
    Object.assign(ant, { job, goal, by, wait: 0 });
    setPace(ant);
  }
  function setPace(ant) {
    const usual = ant.job === 'carry' ? PACE.carry : PACE.walk;
    ant.pace = state.still ? Math.max(usual, Math.abs(ant.by - ant.s) / STILL_SECONDS) : usual;
    // A short walk still leaves the picture up long enough to read its line.
    if (state.still && ant.s < ant.by && ant.job === 'carry') ant.pace = (ant.by - ant.s) / STILL_SECONDS;
  }

  function rest(ant, seconds) {
    Object.assign(ant, { job: 'rest', wait: seconds, goal: ant.s });
  }

  /** Free ants stroll up and down their side, keeping out of each other's way. */
  function stroll(ant) {
    const [outer, inner] = reachOf(ant.side);
    for (let i = 0; i < 6; i += 1) {
      const goal = between(outer, inner - 8);
      const clear = state.ants.every((o) => o === ant || o.side !== ant.side || Math.abs(o.goal - goal) > 38);
      if (clear && Math.abs(goal - ant.s) > 12) {
        send(ant, 'stroll', goal);
        return;
      }
    }
    rest(ant, between(0.8, 1.8));
  }

  /** Turn to face `way`; true once it does. */
  function faces(ant, way, step) {
    if (!ant.turn && ant.face === way) return true;
    if (state.still) {
      Object.assign(ant, { face: way, turn: null });
      return true;
    }
    ant.turn ??= { to: way, time: 0 };
    ant.turn.time += step;
    if (ant.turn.time < TURN_SECONDS) return false;
    Object.assign(ant, { face: ant.turn.to, turn: null });
    return ant.face === way;
  }

  /** Walk towards the goal; true on arrival. */
  function walk(ant, step) {
    const gap = ant.goal - ant.s;
    if (!gap) return true;
    if (!faces(ant, Math.sign(gap) * inward(ant.side, ant.s), step)) return false;
    const stride = Math.min(Math.abs(gap), ant.pace * step);
    ant.s += Math.sign(gap) * stride;
    ant.walked += stride;
    return stride === Math.abs(gap);
  }

  /** Two going up together would be drawn as one blur, so an ant sets off for `side` only when it
      will be a body behind, both here and in the shaft: the way up on the right is longer. */
  const clearBelow = (side) => !state.ants.some((a) => ['fetch', 'return'].includes(a.job) && a.s > 0
    && (ROUTES[a.side].end - a.s < 45 || Math.abs(ROUTES[side].end - a.s) < 45));
  /** Below, an ant can take either way up. */
  const from = (ant, side) => (ant.job === 'below' ? ROUTES[side].end : ant.s);

  /** The nearest ant with nothing to do goes to each seed that lies still. */
  function assign() {
    for (const seed of state.seeds) {
      if (seed.where !== 'ground' || seed.ant !== null) continue;
      const free = state.ants.filter((a) =>
        (a.job === 'below' ? clearBelow(seed.side) : ['rest', 'stroll', 'return'].includes(a.job) && a.side === seed.side));
      const far = (ant) => Math.abs(from(ant, seed.side) - seed.s);
      const best = free.sort((a, b) => far(a) - far(b))[0];
      if (!best) continue;
      Object.assign(best, { s: from(best, seed.side), side: seed.side, seed });
      seed.ant = best.id;
      // Stop with the seed in reach; beside the entrance there is room only on the far side.
      const near = best.s > seed.s && seed.s + REACH <= -4;
      send(best, 'fetch', seed.s + (near ? REACH : -REACH));
    }
  }

  function step(ant, seconds) {
    const { seed } = ant;
    switch (ant.job) {
      case 'rest':
        ant.wait -= seconds;
        if (ant.wait <= 0 && !state.still) stroll(ant);
        break;
      case 'stroll':
        if (walk(ant, seconds)) rest(ant, between(1.2, 3.2));
        break;
      case 'fetch':
        if (walk(ant, seconds) && faces(ant, Math.sign(seed.s - ant.s) * inward(ant.side, ant.s), seconds)) {
          Object.assign(ant, { job: 'feel', wait: state.still ? STILL_SECONDS : FEEL_SECONDS });
          say('found', { seed: seed.id });
        }
        break;
      case 'feel':
        ant.wait -= seconds;
        if (ant.wait <= 0) Object.assign(ant, { job: 'lift', wait: state.still ? 0 : LIFT_SECONDS });
        break;
      case 'lift':
        ant.wait -= seconds;
        if (ant.wait > 0) break;
        seed.where = 'jaws';
        send(ant, 'carry', ROUTES[ant.side].end, ROUTES[ant.side].home);
        say('carry', { seed: seed.id });
        break;
      case 'carry': {
        const outside = seed.where === 'jaws';
        const arrived = walk(ant, seconds);
        if (outside && ant.s >= ROUTES[ant.side].home) {
          seed.where = 'nest';
          state.home += 1;
          say('home', { seed: seed.id });
          ant.by = ant.goal; // the rest of the way is a walk of its own
          setPace(ant);
          if (state.home === SEEDS) {
            state.phase = 'over';
            say('over');
          }
        }
        if (arrived) {
          // Out of the picture, where the store is.
          state.seeds = state.seeds.filter((other) => other !== seed);
          Object.assign(ant, { job: 'below', seed: null, wait: between(0.8, 2) });
        }
        break;
      }
      case 'leave':
        if (walk(ant, seconds)) Object.assign(ant, { job: 'below', wait: between(2, 5) });
        break;
      case 'below': {
        ant.wait -= seconds;
        const side = ['left', 'right'].sort((a, b) => (crowd(a) - room(a)) - (crowd(b) - room(b)))[0];
        if (ant.wait > 0 || state.still || !clearBelow(side) || crowd(side) >= room(side)) break;
        Object.assign(ant, { s: from(ant, side), side });
        send(ant, 'return', between(...reachOf(side)));
        break;
      }
      case 'return':
        if (walk(ant, seconds)) rest(ant, between(0.6, 1.6));
        break;
      default:
    }
  }

  // Ants above ground on both sides, one on its way down, the rest below.
  for (const side of ['left', 'right']) {
    const [outer, inner] = reachOf(side);
    const spots = room(side) === 2 ? [0.12, 0.7] : [0.45];
    spots.forEach((spot, i) => {
      addAnt(side, inner + (outer - inner) * spot, 'rest', i ? -inward(side, -1) : inward(side, -1));
      state.ants.at(-1).wait = between(0.2, 1.6);
    });
  }
  // (With motion off that one would stand in the doorway for good, so it is below too.)
  if (!still) {
    addAnt('left', ROUTES.left.home, 'leave');
    send(state.ants.at(-1), 'leave', ROUTES.left.end);
  }
  while (state.ants.length < 7) addAnt('left', ROUTES.left.end, 'below');

  return {
    state,
    /** Drop a seed over `x`, or anywhere if no place is given. */
    drop(x) {
      if (state.phase !== 'playing' || state.left === 0) return [];
      events = [];
      let side = sideOf(x ?? 0);
      let s;
      if (x === undefined) {
        // Not on top of a seed that is already there.
        const taken = () => state.seeds.some((o) => o.side === side && Math.abs(o.s - s) < 16);
        for (let i = 0; i < 30 && (s === undefined || taken()); i += 1) {
          side = random() < 0.5 ? 'left' : 'right';
          s = between(...reachOf(side));
        }
      } else {
        const [outer, inner] = reachOf(side);
        s = Math.min(inner, Math.max(outer, along(side, x)));
      }
      state.left -= 1;
      made += 1;
      const seed = { id: made, kind: made % 2 ? 'a' : 'b', side, s, x: place(side, s).x, y: TOP, speed: 0, where: 'air', ant: null };
      state.seeds.push(seed);
      say('drop', { seed: seed.id });
      return events;
    },
    tick(seconds) {
      const time = seconds > 0 ? Math.min(seconds, MAX_FRAME_SECONDS) : 0;
      events = [];
      if (!time) return events;
      state.time += time;
      for (const seed of state.seeds) {
        if (seed.where !== 'air') continue;
        seed.speed = Math.min(MAX_FALL, seed.speed + GRAVITY * time);
        seed.y += seed.speed * time;
        if (seed.y < GROUND) continue;
        Object.assign(seed, { y: GROUND, where: 'ground' });
        say('land', { seed: seed.id });
      }
      assign();
      for (const ant of state.ants) step(ant, time);
      return events;
    },
    /** Motion turned off or on. Nothing is lost: walks only change their pace. */
    setStill(on) {
      state.still = on;
      for (const ant of state.ants) {
        if (on && ant.turn) Object.assign(ant, { face: ant.turn.to, turn: null });
        if (on && ant.job === 'stroll') rest(ant, 1);
        else if (['fetch', 'carry', 'leave', 'return'].includes(ant.job)) setPace(ant);
      }
    },
    /** The picture has changed shape. */
    setView(next) {
      state.view = next;
    },
    /** Three more seeds for the same garden. */
    again() {
      if (state.phase !== 'over') return;
      Object.assign(state, { phase: 'playing', left: SEEDS, home: 0 });
    },
  };
}

/** How wide the ant is drawn, from 1 to -1, as it turns round. */
export const width = (ant) => (ant.turn ? ant.face * Math.cos((Math.PI * ant.turn.time) / TURN_SECONDS) : ant.face);
/** How far a seed has come from the ground to the jaws, 0 to 1. */
export const lifted = (ant) => (ant.job === 'lift' ? Math.min(1, 1 - ant.wait / LIFT_SECONDS) : 0);
