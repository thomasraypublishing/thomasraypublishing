/* ========================================================================
   logic.js: the rules of Hide & Seek, as the app plays it, in three rounds.
   Pure: no page, no clock. The caller says how much time has passed; every
   change comes back as a list of events. Only the choice of hiding place is
   random, and the caller may pass its own source.

   Phases: 'playing' (looking for her), 'reveal' (timed: the answer is
   showing), 'break' (timed: before the next round), 'waiting' (untimed:
   found, until Continue), 'over'.
   ======================================================================== */

export const SPOT_IDS = ['bookshelf', 'curtain', 'couch', 'table', 'plant'];
export const ROUND_SECONDS = [12, 10, 8];
const UNTIMED_CLUES = { tail: 2, bark: 4, rustle: 6 };
const PENALTY_SECONDS = 3;
const REVEAL_SECONDS = 1.8;
const BREAK_SECONDS = 1;
/** One frame never counts for more, however long it really took. */
const MAX_FRAME_SECONDS = 0.25;
/** Room for adding up fractions of a second. */
const EPSILON = 1e-6;

/** When each clue comes on. `limit` is the round's length, null if untimed. */
export function clueTimes(limit) {
  if (limit === null) return { ...UNTIMED_CLUES };
  return {
    tail: Math.min(limit * 0.25, UNTIMED_CLUES.tail),
    bark: Math.min(limit * 0.5, UNTIMED_CLUES.bark),
    rustle: Math.min(limit * 0.75, UNTIMED_CLUES.rustle),
  };
}

const noClues = () => ({ tail: false, bark: false, rustle: false });

export function createGame({ timed = true, random = Math.random } = {}) {
  const used = [];
  const state = {
    timed, phase: 'break', round: 0, rounds: ROUND_SECONDS.length, spot: null,
    limit: null, elapsed: 0, held: 0, wrong: [], clues: noClues(),
    found: null, foundCount: 0, total: 0,
  };

  const remaining = () => (state.limit === null ? null : Math.max(0, state.limit - state.elapsed));

  /** Clear the room for the next round; she has not hidden yet. */
  function prepare() {
    Object.assign(state, {
      phase: 'break', limit: timed ? ROUND_SECONDS[state.round] : null, round: state.round + 1,
      spot: null, elapsed: 0, held: 0, wrong: [], clues: noClues(), found: null,
    });
  }

  function hide() {
    const free = SPOT_IDS.filter((id) => !used.includes(id));
    state.spot = free[Math.min(free.length - 1, Math.floor(random() * free.length))];
    used.push(state.spot);
    state.phase = 'playing';
    return { type: 'round', round: state.round };
  }

  function newClues() {
    const at = clueTimes(state.limit);
    return Object.keys(at)
      .filter((clue) => !state.clues[clue] && state.elapsed >= at[clue] - EPSILON)
      .map((clue) => {
        state.clues[clue] = true;
        return { type: 'clue', clue };
      });
  }

  /** The round is decided: she is found, or time has run out. */
  function reveal(found) {
    const seconds = found && timed ? Math.floor(remaining() + EPSILON) : 0;
    if (found) {
      state.foundCount += 1;
      state.total += seconds;
    }
    Object.assign(state, { found, clues: noClues(), held: 0, phase: timed ? 'reveal' : 'waiting' });
    return { type: found ? 'found' : 'timeout', spot: state.spot, seconds };
  }

  function finish() {
    state.phase = 'over';
    return { type: 'over', found: state.foundCount, total: state.total };
  }

  const timeUp = () => timed && state.elapsed >= state.limit - EPSILON;

  return {
    state,
    remaining,
    start() {
      if (state.round) return [];
      prepare();
      return [hide()];
    },
    tick(seconds) {
      const step = seconds > 0 ? Math.min(seconds, MAX_FRAME_SECONDS) : 0;
      if (state.phase === 'playing') {
        state.elapsed += step;
        if (timeUp()) {
          state.elapsed = state.limit;
          return [reveal(false)];
        }
        return newClues();
      }
      if (state.phase === 'reveal') {
        state.held += step;
        if (state.held < REVEAL_SECONDS - EPSILON) return [];
        if (state.round === state.rounds) return [finish()];
        prepare();
        return [{ type: 'break', round: state.round }];
      }
      if (state.phase === 'break') {
        state.held += step;
        return state.held < BREAK_SECONDS - EPSILON ? [] : [hide()];
      }
      return [];
    },
    guess(id) {
      if (state.phase !== 'playing' || !SPOT_IDS.includes(id) || state.wrong.includes(id)) return [];
      if (id === state.spot) return [reveal(true)];
      state.wrong.push(id);
      const events = [{ type: 'wrong', spot: id, lost: timed ? PENALTY_SECONDS : 0 }];
      if (!timed) return events;
      state.elapsed = Math.min(state.limit, state.elapsed + PENALTY_SECONDS);
      return events.concat(timeUp() ? [reveal(false)] : newClues());
    },
    /** The untimed game's Continue button. */
    next() {
      if (state.phase !== 'waiting') return [];
      if (state.round === state.rounds) return [finish()];
      prepare();
      return [hide()];
    },
  };
}

/* ---------- the six coats, and what each one says ---------- */

/** `fur` and `light` are the app's main and light fur colours, 0 to 1. The personality is the app's
    own name for it: its "gentle" coat talks Foodie, "spunky" Mischievous. */
export const COATS = {
  classicOrange: { personality: 'Cheerful', fur: [0.95, 0.72, 0.35], light: [1, 0.93, 0.80] },
  creamWhite: { personality: 'Sassy', fur: [0.96, 0.93, 0.85], light: [1, 0.98, 0.95] },
  black: { personality: 'Mysterious', fur: [0.18, 0.18, 0.22], light: [0.35, 0.35, 0.40] },
  chocolateBrown: { personality: 'Foodie', fur: [0.45, 0.28, 0.16], light: [0.62, 0.45, 0.32] },
  sable: { personality: 'Adventurous', fur: [0.72, 0.52, 0.30], light: [0.92, 0.80, 0.62] },
  redRust: { personality: 'Mischievous', fur: [0.78, 0.32, 0.18], light: [0.92, 0.62, 0.45] },
};

/** Copied from the app (HideAndSeekReplyLines), letter for letter. */
export const LINES = {
  Cheerful: {
    found: ['You found me! YAY!', 'Hehe, great job!', 'WOO! You\'re the best!', 'That was SO fun!'],
    missed: ['Hehe, I\'m sneaky!', 'Almost! Try again!', 'I\'m too good at hiding!', 'That was close though!'],
  },
  Sassy: {
    found: ['Ugh, fine. You got me.', 'Took you long enough!', 'Okay okay, nice find.', 'I LET you find me.'],
    missed: ['Ha! Better luck next time.', 'Too slow, darling.', 'I\'m basically invisible.', 'Try harder, bestie.'],
  },
  Mysterious: {
    found: ['...you have sharp eyes.', 'The shadows betrayed me.', 'I sensed you\'d find me.', '...well played, seeker.'],
    missed: ['...I am one with shadow.', 'You cannot find the void.', 'Darkness is my friend.', '...the seeker must grow.'],
  },
  Foodie: {
    found: ['Found me! Treat time?', 'Yay! Do I get a snack?', 'Good nose— I mean eyes!', 'Can we eat now?!'],
    missed: ['I was napping by food!', 'Hidden near the snacks!', 'You missed my crumb trail!', 'Tummy rumbles gave me away!'],
  },
  Adventurous: {
    found: ['Ha! Great tracking!', 'A true explorer!', 'You found the treasure!', 'Legendary seek skills!'],
    missed: ['The quest continues!', 'A worthy challenge!', 'Never give up, seeker!', 'The hunt goes on!'],
  },
  Mischievous: {
    found: ['Ack! How\'d you know?!', 'No fair, I was hidden!', 'Hehe, catch me again!', 'You peeked, didn\'t you?'],
    missed: ['Mwahaha, can\'t find me!', 'I\'m the BEST hider!', 'Nah nah, too slow!', 'Hehe, try again!'],
  },
};

export function lineFor(coat, found, random = Math.random) {
  const pool = LINES[COATS[coat].personality][found ? 'found' : 'missed'];
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}
