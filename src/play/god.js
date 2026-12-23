// When GOD looks, what he is told, and what happens when the live model is not
// available (a scripted stand-in that follows the same rules, clearly labelled).
import { pickLayout } from './forks.js';
import { TRAP_SET_DEFAULT } from './hazards.js';
import { hazardLevelFor } from './themes.js';
import { crackFor, STAND_IN_QUIPS } from './lucifer.js';
import { BOOBY_TYPES, boobyCountFor } from './booby.js';

export const CADENCE = {
  firstLookMs: 6000,
  everyMs: 20000,
  edgeLingerMs: 2000,
  minGapMs: 8000,
  liveLooksPerRun: 20,
};

// The clock a landed plan is built on. A look's capture and call keep running
// through a pause (fetch and timers don't stop in a hidden tab), so a plan can
// land while the game is paused. Everything it starts (statues rising, pending
// spawns, the fork's hesitation, the next look) is then timed from the moment
// the pause began, and resuming moves it all on by the pause, exactly once.
export function planClock(pausedAt, wallNow = performance.now()) {
  return pausedAt ?? wallNow;
}

// GOD's call to the live model never waits more than this; then the stand-in plans the look.
export const GOD_TIMEOUT_MS = 10000;

// views, state, history: what GOD is told. live: false plans with the stand-in
// straight away (reason says why: the run's look limit, or the breaker's backoff).
// Returns the plan plus ok (a live plan came back) and reason (null, or why the
// stand-in planned it: model_unavailable, rate_limited, http_<status>, offline,
// timeout, look_limit, backoff). fetchImpl and timeout are for tests.
// A signal that aborts after ms: AbortSignal.timeout where the browser has it,
// otherwise an AbortController and a timer.
export function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

export async function askGod({ views, state, history, live, reason = 'look_limit' }, { fetchImpl = globalThis.fetch, timeout = timeoutSignal } = {}) {
  const fallback = (why) => ({ ...standIn(state), ok: false, reason: why, fallbackReason: why });
  if (!live) return fallback(reason);
  let signal = null;
  try {
    signal = timeout(GOD_TIMEOUT_MS); // inside the try: a browser without it never wedges the look
    const res = await fetchImpl('/api/god', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ views, state, history }),
      signal,
    });
    if (res.ok) return { ...(await res.json()), ok: true, reason: null };
    return fallback(res.status === 429 ? 'rate_limited' : res.status === 503 ? 'model_unavailable' : `http_${res.status}`);
  } catch (err) {
    return fallback(signal?.aborted || err?.name === 'TimeoutError' ? 'timeout' : 'offline');
  }
}

// The breaker on live calls: while the gateway fails (a 503, any 5xx, a 429,
// offline, a timeout), the next 1, then 2, then 4 looks skip the call and the
// stand-in plans them; a live answer resets it. State: { fails, skip, allowed }
// (allowed: the next look may call the model). outcome: 'ok', 'fail', 'skipped'
// (a look that didn't call), or anything else to leave it as it is.
export const BREAKER_START = Object.freeze({ fails: 0, skip: 0, allowed: true });
const MAX_SKIP = 4;
export function nextLiveAllowed(state, outcome) {
  if (outcome === 'ok') return BREAKER_START;
  if (outcome === 'fail') {
    const fails = state.fails + 1;
    const skip = Math.min(MAX_SKIP, 2 ** (fails - 1));
    return { fails, skip, allowed: false };
  }
  if (outcome === 'skipped' && state.skip > 0) {
    const skip = state.skip - 1;
    return { fails: state.fails, skip, allowed: skip === 0 };
  }
  return state;
}

// What one look's plan tells the breaker.
export function liveOutcome(plan) {
  if (plan.ok) return 'ok';
  const r = plan.reason ?? '';
  if (r === 'backoff') return 'skipped';
  if (r === 'model_unavailable' || r === 'timeout' || r === 'offline' || r === 'rate_limited' || /^http_5\d\d$/.test(r)) return 'fail';
  return 'ignored';
}

const LIMITS = { white: 3, red: 1, fox: 1 };
const blockOf = (e) => e.id.split('.')[0];
const wallOf = (id) => id.replace(/\.[LR]$/, '');

// A rule-based GOD used when the live model can't answer. Same output shape.
// Works from `state` only; repairFork (Task 7) makes the fork valid.
export function standIn(state, rng = Math.random) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const build = [];
  const spawns = [];
  const exits = state.open_exits ?? [];
  const rooms = (state.blocks ?? []).filter((b) => b.kind === 'room');
  const alive = state.alive ?? { white: 0, red: 0, fox: 0 };
  const totalAlive = alive.white + alive.red + alive.fox;
  const here = state.player?.block ?? 'B1';
  let fork = null;
  let intent;
  let question;

  const usable = exits
    .filter((e) => e.max_corridor >= 2 && e.distance_m !== null && e.distance_m !== undefined)
    .sort((a, b) => (blockOf(b) === here) - (blockOf(a) === here) || a.distance_m - b.distance_m);
  const route = (id, exit, ex, extra = {}) => ({
    id,
    exit,
    length: Math.max(2, Math.min(5, ex.max_corridor, 2 + Math.floor(rng() * 4))),
    room_size: Math.max(3, Math.min(5, ex.max_room ?? 5, 3 + Math.floor(rng() * 3))),
    hidden: false,
    way_up: false,
    hazard: null,
    waiting: [],
    ...extra,
  });

  if (state.fork_open) {
    intent = 'Two roads stand open. Let it choose.';
    question = 'Which road would you have taken if you could not see the other?';
  } else if (!usable.length) {
    if (state.covenant?.must_open_way_up && !state.way_up && rooms.length) {
      const room = rooms[rooms.length - 1];
      build.push({ op: 'way_up', block: room.id, exit: null, length: null, size: null, dead_end: null });
      intent = 'The Covenant binds me. Let it climb.';
      question = 'Why would something that wants you gone show you the way up?';
    } else {
      intent = 'Let it wait in the dark.';
      question = 'What is GOD waiting for?';
    }
  } else if (state.covenant?.must_open_way_up && !state.way_up) {
    fork = { layout: 'two_walls', routes: [route('A', usable[0].id, usable[0], { way_up: true })] };
    intent = 'The Covenant binds me. Let it climb.';
    question = 'Why would something that wants you gone show you the way up?';
  } else {
    let layout = pickLayout(rng);
    const nearest = usable[0];
    const other = usable.find((e) => wallOf(e.id) !== wallOf(nearest.id));
    if (layout !== 'side_by_side' && !other) layout = 'side_by_side';
    const routes =
      layout === 'side_by_side'
        ? [route('A', `${nearest.id}.L`, nearest), route('B', `${nearest.id}.R`, nearest)]
        : [route('A', nearest.id, nearest), route('B', other.id, other)];
    if (layout === 'one_hidden') routes[Math.floor(rng() * 2)].hidden = true;
    fork = { layout, routes };
    intent = layout === 'one_hidden' ? 'One road shows itself. The other waits unseen.' : 'Two roads. Both go on. Watch it choose.';
    question = layout === 'one_hidden' ? 'Why does only one of the doors let you see it?' : 'Why did the wall open exactly where you were standing?';
  }

  // Angels come straight into the player's block (or "new" for forced single roads).
  const target = build.some((b) => b.op === 'room' || b.op === 'corridor') ? 'new' : here;
  const room = { ...LIMITS };
  for (const k of Object.keys(room)) room[k] = Math.max(0, room[k] - (alive[k] ?? 0));
  const spend = (enemy) => {
    if (room[enemy] <= 0) return false;
    room[enemy]--;
    return true;
  };
  if (totalAlive < 3) {
    if ((state.kills_level ?? 0) >= 3 && alive.red === 0 && spend('red')) {
      spawns.push({ enemy: 'red', block: target, delay_seconds: 4 });
      intent = 'It is getting confident. Send the red one.';
      question = 'What happens if you look it in the eyes?';
    } else if ((state.hp ?? 100) < 60 && alive.fox === 0 && spend('fox')) {
      spawns.push({ enemy: 'fox', block: target, delay_seconds: 2 });
      question = 'Why would GOD send you something that can heal you?';
    } else if (spend('white')) {
      spawns.push({ enemy: 'white', block: target, delay_seconds: 3 });
      if (((state.level ?? 1) > 1 || (state.kills_total ?? 0) > 2) && spend('white')) spawns.push({ enemy: 'white', block: target, delay_seconds: 9 });
    }
  }

  // An ambush (or, when hurt, a gift) waits in one road's room, never the way up.
  if (fork && rng() < 0.5) {
    const open = fork.routes.filter((r) => !r.way_up);
    if (open.length) {
      const r = pick(open);
      if ((state.hp ?? 100) < 50 && spend('fox')) r.waiting.push({ enemy: 'fox', count: 1 });
      else if (spend('white')) r.waiting.push({ enemy: 'white', count: 1 });
    }
  }

  if (fork) chooseTraps(fork, state.level ?? 1, rng, pick, favouredSide(state.habits), state.trap_set);
  const booby = chooseBooby(state, fork, rng);

  // Levels 4, 8, 12...: the first look of the level asks the crack question.
  const crack = state.crack_due ? crackFor(state.level) : null;
  if (crack) question = crack;

  // Lines for between looks: one question per event, from the pool.
  const lucifer_quips = {};
  for (const [k, pool] of Object.entries(STAND_IN_QUIPS)) lucifer_quips[k] = pick(pool);

  return {
    intent,
    reasoning: 'Scripted stand-in: the live model was not available, so a rule-based GOD made this plan from the same state.',
    build,
    fork,
    spawns,
    mood: rng() < 0.3 ? { torches: pick(['dim', 'normal']), fog: pick(['normal', 'thick']) } : null,
    teleport_to: null,
    lucifer_question: question,
    lucifer_quips,
    booby,
    source: 'stand-in',
  };
}

// The side the player usually picks on side-by-side forks: at least two picks
// more than the other side. Null when there is no clear habit.
function favouredSide(h) {
  const left = Number(h?.roads?.left) || 0;
  const right = Number(h?.roads?.right) || 0;
  return left - right >= 2 ? 'left' : right - left >= 2 ? 'right' : null;
}

// Traps for the stand-in: at most one per road. On levels 1-4 every two-road
// fork traps exactly one road (so the player meets traps early); a forced
// single road is trapped by chance. From level 5 each road may be. On levels
// 1-2 the way-up road is never trapped, so the early game stays fair (if that
// leaves no road, nothing is trapped). Harder traps every 4 levels.
// Habits: on a side-by-side fork the side the player keeps picking is always
// trapped (below level 5 it is the only trapped road).
// Trap types come from the level's theme (state.trap_set); the full default
// set only if the state has none.
function chooseTraps(fork, lvl, rng, pick, side, trapSet) {
  const set = Array.isArray(trapSet) && trapSet.length ? trapSet : TRAP_SET_DEFAULT;
  const chance = Math.min(0.75, 0.35 + 0.1 * lvl);
  const open = fork.routes.filter((r) => !(lvl <= 2 && r.way_up));
  const trap = (r) => {
    r.hazard = { type: pick(set), twist: rng() < 0.5, level: hazardLevelFor(lvl) };
    r.length = Math.max(3, r.length); // a trap needs a cell to read it and a cell to land
  };
  const favoured = fork.layout === 'side_by_side' && side ? open.find((r) => r.exit.endsWith(side === 'left' ? '.L' : '.R')) : null;
  if (favoured) {
    trap(favoured);
    if (lvl >= 5) for (const r of open) if (r !== favoured && rng() < chance) trap(r);
  } else if (lvl < 5) {
    if (open.length && (fork.routes.length === 2 || rng() < chance)) trap(pick(open));
  } else {
    for (const r of open) if (rng() < chance) trap(r);
  }
}

// A hidden booby trap, only when GOD builds space: on one road of a new fork
// (usually the one with no visible trap, so the safe-looking road isn't), or
// from level 3 sometimes in the player's own room. Never more than the level's
// budget (state.booby_budget, from main.js; boobyCountFor when absent). The
// level's theme leans on its favourites: the Void on the decoy and the spring,
// the Foundry on darts and the ceiling drop. A decoy needs a way up to imitate.
// main.js validates the pick (placeBooby) and tries another kind if it can't fit.
const BOOBY_FAVOURITES = [[/void/i, ['decoy_up', 'spring']], [/foundry/i, ['darts', 'ceiling_drop']]];
function chooseBooby(state, fork, rng) {
  const lvl = state.level ?? 1;
  const budget = Number.isFinite(state.booby_budget) ? state.booby_budget : boobyCountFor(lvl);
  if (budget <= 0) return null;
  let where = null;
  if (fork) {
    if (lvl > 2 && rng() > 0.8) return null; // later levels: most forks, not all
    const plain = fork.routes.filter((r) => !r.hazard);
    const pool = plain.length && rng() < 0.75 ? plain : fork.routes;
    where = pool[Math.floor(rng() * pool.length)].id;
  } else if (lvl >= 3 && !state.fork_open && rng() < 0.3) {
    where = 'room';
  } else {
    return null;
  }
  const favourites = BOOBY_FAVOURITES.find(([re]) => re.test(String(state.theme ?? '')))?.[1] ?? [];
  const kinds = BOOBY_TYPES.filter((t) => (t !== 'decoy_up' || state.way_up) && (where !== 'room' || (t !== 'darts' && t !== 'ceiling_drop')));
  const weighted = kinds.flatMap((t) => Array(favourites.includes(t) ? 4 : 1).fill(t));
  return { type: weighted[Math.floor(rng() * weighted.length)], where };
}
