// Forks: every build is two roads (or one forced road) from the player's room.
// Walking 2 cells into a road's corridor commits to it and seals the other.
// Pure rules, like grid.js: no three.js, no DOM. `rng` is injected for tests.
//
// The never-stuck guarantee is structural: a road is only planned if its end
// room keeps an exit with space for a further road even with both roads
// built. Sealing only frees space, so after any seal the chosen road's room
// still leads on, and the player can walk to it.

import {
  DIRS, blockAt, buildRoute, findExit, openExits, pathDistances, rectFree, removeBlocks,
  routeRects, sideMiddle, splitPreview, splitWall,
} from './grid.js';

const LAYOUTS = ['side_by_side', 'two_walls', 'one_hidden'];
// The requested layout first, then the others that might still fit.
const FALLBACK = {
  side_by_side: ['side_by_side', 'two_walls'],
  two_walls: ['two_walls', 'side_by_side'],
  one_hidden: ['one_hidden', 'two_walls', 'side_by_side'],
};
const COMBOS = [2, 3, 4, 5].flatMap((length) => [3, 4, 5].map((size) => [length, size]));
const SPLIT_ID = /^(.+)\.([NESW])\.([LR])$/;
const ck = ([i, j]) => `${i},${j}`;
const clamp = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? Math.round(v) : d));

// Which side a road is on: split-wall roads ("<block>.<dir>.L|R") are left and
// right as seen from inside the fork room facing that wall (grid.js SPLIT),
// which is how the player sees the pair when choosing. Other roads: null.
export const roadSide = (exitId) => ({ L: 'left', R: 'right' })[/\.[NESW]\.([LR])$/.exec(exitId ?? '')?.[1]] ?? null;

export function pickLayout(rng = Math.random) {
  const r = rng();
  return r < 0.4 ? 'side_by_side' : r < 0.8 ? 'two_walls' : 'one_hidden';
}

// ---- geometry ----------------------------------------------------------

const overlaps = (a, b) => a.i0 < b.i0 + b.w && b.i0 < a.i0 + a.w && a.j0 < b.j0 + b.h && b.j0 < a.j0 + a.h;
const free = (level, r, taken) => rectFree(level, r.i0, r.j0, r.w, r.h) && taken.every((t) => !overlaps(r, t));
// The rects of a route if it fits (same rects buildRoute claims), else null.
function routeFits(level, exit, length, size, taken = []) {
  const r = routeRects(exit, length, size);
  return free(level, r.corridor, taken) && free(level, r.room, taken) ? r : null;
}
const anyRouteFits = (level, exit, taken = []) => COMBOS.some(([l, s]) => routeFits(level, exit, l, s, taken));
// Does the room at the end of a planned route keep an exit a further route fits through?
function roomLeadsOn(level, rects, dir, taken) {
  const entry = DIRS[dir].opposite;
  return Object.keys(DIRS).some((d) => d !== entry && anyRouteFits(level, { id: `next.${d}`, dir: d, cell: sideMiddle(rects.room, d) }, taken));
}
const rectsOf = (r) => [r.corridor, r.room];
// Two routes may stand together if they don't overlap and each room still leads on.
function together(level, exits, fits) {
  if (fits.length === 2 && rectsOf(fits[0]).some((x) => rectsOf(fits[1]).some((y) => overlaps(x, y)))) return false;
  const taken = fits.flatMap(rectsOf);
  return fits.every((f, k) => roomLeadsOn(level, f, exits[k].dir, taken));
}

// Sizes for routes from these exits, as near the wanted ones as space allows.
function fitRoutes(level, exits, wants) {
  const options = exits.map((e, k) => {
    const wl = clamp(wants[k]?.length, 2, 5, 3);
    const ws = clamp(wants[k]?.roomSize, 3, 5, 4);
    const near = COMBOS.slice().sort((a, b) => Math.abs(a[0] - wl) + Math.abs(a[1] - ws) - Math.abs(b[0] - wl) - Math.abs(b[1] - ws));
    return near.map(([l, s]) => routeFits(level, e, l, s)).filter(Boolean);
  });
  if (exits.length === 1) {
    const a = options[0].find((f) => together(level, exits, [f]));
    return a ? [a] : null;
  }
  for (const a of options[0]) for (const b of options[1]) if (together(level, exits, [a, b])) return [a, b];
  return null;
}

// ---- exits of the fork room -------------------------------------------

// A potential exit of `base`, or one of the two a split of its wall would make.
function resolveExit(level, base, id) {
  if (typeof id !== 'string') return null;
  const e = base.exits.find((x) => x.id === id);
  if (e) return e.state === 'potential' ? { id, dir: e.dir, cell: e.cell, split: null } : null;
  const m = SPLIT_ID.exec(id);
  if (!m || m[1] !== base.id) return null;
  const x = splitPreview(level, base.id, m[2])?.find((p) => p.id === id);
  return x ? { id, dir: x.dir, cell: x.cell, split: m[2] } : null;
}

const existingExits = (base) => base.exits.filter((e) => e.state === 'potential').map((e) => ({ id: e.id, dir: e.dir, cell: e.cell, split: null }));
const sidePairs = (level, base) => Object.keys(DIRS)
  .map((d) => [resolveExit(level, base, `${base.id}.${d}.L`), resolveExit(level, base, `${base.id}.${d}.R`)])
  .filter(([l, r]) => l && r);

// The fork room: the player's room, else the nearest rooms on foot (behind or ahead).
function baseRooms(level, playerCell, dist) {
  const here = level.blocks.find((b) => b.id === blockAt(level, playerCell[0], playerCell[1]));
  if (here?.kind === 'room') return [here];
  const steps = (b) => Math.min(...b.cells.map((c) => dist.get(ck(c)) ?? Infinity));
  return level.blocks.filter((b) => b.kind === 'room' && steps(b) < Infinity).sort((a, b) => steps(a) - steps(b)).slice(0, 2);
}

// ---- planning ------------------------------------------------------------

function plan(level, playerCell, { layout, rng = Math.random, prefer = [], wants = {} }) {
  const dist = pathDistances(level, playerCell);
  const first = LAYOUTS.includes(layout) ? layout : pickLayout(rng);
  for (const base of baseRooms(level, playerCell, dist)) {
    const p = planFrom(level, base, dist, first, rng, prefer, wants);
    if (p) return p;
  }
  return null;
}

function planFrom(level, base, dist, first, rng, prefer, wants) {
  const middle = (e) => (e.split ? `${base.id}.${e.split}` : null);
  const rank = (e) => {
    const p = [prefer.indexOf(e.id), prefer.indexOf(middle(e))].filter((x) => x >= 0);
    return p.length ? -1000 + Math.min(...p) : dist.get(ck(e.cell)) ?? Infinity;
  };
  const byRank = (a, b) => rank(a) - rank(b);
  const wanted = new Map();
  const want = (e) => {
    if (!wanted.has(e.id)) wanted.set(e.id, wants[e.id] ?? wants[middle(e)] ?? { length: 2 + Math.floor(rng() * 4), roomSize: 3 + Math.floor(rng() * 3) });
    return wanted.get(e.id);
  };
  const exits = existingExits(base).sort(byRank);
  for (const layout of FALLBACK[first]) {
    let pairs;
    if (layout === 'side_by_side') pairs = sidePairs(level, base).sort((p, q) => Math.min(rank(p[0]), rank(p[1])) - Math.min(rank(q[0]), rank(q[1])));
    else pairs = exits.flatMap((a, i) => exits.slice(i + 1).filter((b) => b.dir !== a.dir).map((b) => [a, b]));
    for (const pair of pairs) {
      const two = pair.slice().sort(byRank); // A is the nearer (or God's first) road
      const fit = fitRoutes(level, two, two.map(want));
      if (!fit) continue;
      let hidden = -1;
      if (layout === 'one_hidden') {
        const asked = two.map((e) => Boolean(want(e).hidden));
        hidden = asked[0] !== asked[1] ? asked.indexOf(true) : rng() < 0.5 ? 0 : 1;
      }
      return makePlan(layout, base, two, fit, hidden);
    }
  }
  for (const e of exits) {
    const fit = fitRoutes(level, [e], [want(e)]);
    if (fit) return makePlan('forced', base, [e], fit, -1);
  }
  return null;
}

const makePlan = (layout, base, exits, fit, hidden) => ({
  layout,
  baseBlock: base.id,
  routes: exits.map((e, k) => ({ id: 'AB'[k], exitId: e.id, length: fit[k].length, roomSize: fit[k].size, hidden: k === hidden })),
});

// ForkPlan = { layout, baseBlock, routes: [{ id: 'A'|'B', exitId, length, roomSize, hidden }] }
export function planFork(level, playerCell, { layout, rng = Math.random, prefer = [] } = {}) {
  return plan(level, playerCell, { layout, rng, prefer });
}

// Repair a fork God wrote: { layout?, routes: [{ exit, length, room_size, hidden? }] }.
// God's valid exits and sizes are kept as far as space allows; anything else
// is filled in by planFork. Falls back to a forced road; null only if nothing fits.
export function repairFork(level, playerCell, requested, { rng = Math.random } = {}) {
  const asked = (Array.isArray(requested?.routes) ? requested.routes : []).slice(0, 2).map((r) => ({
    exitId: r?.exit ?? r?.exitId, length: r?.length, roomSize: r?.room_size ?? r?.roomSize, hidden: Boolean(r?.hidden),
  }));
  const wants = {};
  for (const r of asked) if (typeof r.exitId === 'string' && !wants[r.exitId]) wants[r.exitId] = r;
  const prefer = [...new Set(asked.map((r) => r.exitId).filter((id) => typeof id === 'string'))];
  let layout = LAYOUTS.includes(requested?.layout) ? requested.layout : asked.some((r) => r.hidden) ? 'one_hidden' : undefined;
  // If God named two usable exits, their positions decide the layout.
  const base = baseRooms(level, playerCell, pathDistances(level, playerCell))[0];
  const named = base ? prefer.map((id) => resolveExit(level, base, id)).filter(Boolean) : [];
  if (named.length >= 2) {
    const [a, b] = named;
    if (a.dir !== b.dir) layout = layout === 'one_hidden' ? 'one_hidden' : 'two_walls';
    else if (a.split && b.split && a.split === b.split) layout = 'side_by_side';
  }
  return plan(level, playerCell, { layout, rng, prefer, wants });
}

// Check a plan against the level without changing it: the exits, sizes and
// the never-stuck rule exactly as planned.
function checkPlan(level, p) {
  const routes = p?.routes;
  if (!Array.isArray(routes) || routes.length < 1 || routes.length > 2) return null;
  const owner = (id) => findExit(level, id)?.block ?? level.blocks.find((b) => b.id === SPLIT_ID.exec(id ?? '')?.[1]) ?? null;
  const base = owner(routes[0].exitId);
  if (base?.kind !== 'room') return null;
  const exits = routes.map((r) => resolveExit(level, base, r.exitId));
  if (exits.some((e) => !e)) return null;
  if (exits.length === 2) {
    if (exits[0].id === exits[1].id) return null;
    // A wall that splits can't also use its middle exit.
    if (exits.some((e) => e.split && exits.some((o) => o.id === `${base.id}.${e.split}`))) return null;
  }
  const fits = routes.map((r, k) => routeFits(level, exits[k], r.length, r.roomSize));
  if (fits.some((f) => !f) || !together(level, exits, fits)) return null;
  return { base, exits };
}

// ---- the fork in the level ---------------------------------------------

// Fork = { id, layout, baseBlock, state: 'open'|'committed'|'sealed_by_god', routes: [{ id, exitId, corridorId, roomId, hidden }], openedAt, chosen? }
export function applyFork(level, p, { rng = Math.random, now = performance.now() } = {}) {
  if (level.openFork) return null;
  const checked = checkPlan(level, p);
  if (!checked) return null;
  const { base, exits } = checked;
  const two = p.routes.length === 2;
  const routes = p.routes.map((r, k) => {
    if (exits[k].split && !findExit(level, r.exitId)) splitWall(level, base.id, exits[k].split);
    const built = buildRoute(level, r.exitId, r.length, r.roomSize);
    if (!built.ok) throw new Error(`forks: ${built.note} after the plan was checked`); // unreachable: same rects
    const id = 'AB'[k];
    const hidden = two && Boolean(r.hidden) && !(k === 1 && p.routes[0].hidden);
    const { exit } = findExit(level, r.exitId);
    exit.forkRoute = id;
    exit.hidden = hidden;
    return { id, exitId: r.exitId, corridorId: built.corridor.id, roomId: built.room.id, hidden };
  });
  const fork = { id: `F${level.forks.length + 1}`, layout: two ? p.layout : 'forced', baseBlock: base.id, state: 'open', routes, openedAt: now };
  level.forks.push(fork);
  level.openFork = fork;
  if (level.wayUpOwed) placeWayUpOnFork(level, fork, rng);
  return fork;
}

// Which road of the fork a cell is on. depth counts cells into the corridor
// from 1; the road's room counts as one past the corridor's end.
export function routeAt(level, fork, cell) {
  if (!fork || !cell) return null;
  const id = blockAt(level, cell[0], cell[1]);
  for (const route of fork.routes) {
    if (id !== route.corridorId && id !== route.roomId) continue;
    const c = level.blocks.find((b) => b.id === route.corridorId);
    if (id === route.roomId) return { route, depth: c.length + 1 };
    return { route, depth: Math.abs(cell[0] - c.entry.cell[0]) + Math.abs(cell[1] - c.entry.cell[1]) + 1 };
  }
  return null;
}

// Keep `chosen`, seal the other road: its blocks go, its entrance is walled.
function settle(level, fork, chosen, state) {
  const other = fork.routes.find((r) => r !== chosen) ?? null;
  let sealed = null;
  let wayUpMoved = false;
  if (other) {
    const removedIds = [other.corridorId, other.roomId];
    wayUpMoved = Boolean(level.wayUp && removedIds.includes(level.wayUp.block));
    removeBlocks(level, removedIds);
    const found = findExit(level, other.exitId);
    if (found) {
      found.exit.state = 'sealed';
      found.exit.forkRoute = null;
    }
    if (wayUpMoved) relocateWayUp(level);
    sealed = { exitId: other.exitId, removedIds };
  }
  fork.state = state;
  fork.chosen = chosen.id;
  level.openFork = null;
  return { fork, chosen, sealed, wayUpMoved };
}

// The player commits by walking more than 1 cell into a road's corridor.
export function commitIfEntered(level, playerCell) {
  const fork = level.openFork;
  const at = fork && routeAt(level, fork, playerCell);
  if (!at || at.depth < 2) return null;
  return settle(level, fork, at.route, 'committed');
}

// God loses patience and seals a road: never the one the player is in; the
// farther one if they are in neither.
export function sealByGod(level, fork, playerCell) {
  if (!fork || fork !== level.openFork || fork.state !== 'open' || fork.routes.length < 2) return null;
  let keep = routeAt(level, fork, playerCell)?.route;
  if (!keep) {
    const dist = pathDistances(level, playerCell);
    const steps = (r) => dist.get(ck(level.blocks.find((b) => b.id === r.corridorId).entry.cell)) ?? Infinity;
    const [a, b] = fork.routes;
    keep = steps(b) < steps(a) ? b : a;
  }
  return settle(level, fork, keep, 'sealed_by_god');
}

// The blocks of the open fork's hidden road while the player hasn't found it
// (its entrance still disguised). The map, the block count and GOD's-eye
// capture keep these out: Lucifer's question is the only clue.
export function unfoundBlocks(level) {
  const ids = new Set();
  for (const r of level.openFork?.routes ?? []) {
    if (findExit(level, r.exitId)?.exit.hidden) { ids.add(r.corridorId); ids.add(r.roomId); }
  }
  return ids;
}

// Covenant: can the player still reach the way up, or an open exit a road fits through?
export function hasWayForward(level, playerCell) {
  const dist = pathDistances(level, playerCell);
  if (level.wayUp && dist.has(ck([level.wayUp.i, level.wayUp.j]))) return true;
  return openExits(level).some((e) => dist.has(ck(e.cell)) && anyRouteFits(level, e));
}

// ---- the way up ----------------------------------------------------------

const putWayUp = (level, room) => {
  level.wayUp = { block: room.id, i: room.i0 + Math.floor(room.w / 2), j: room.j0 + Math.floor(room.h / 2) };
  level.wayUpOwed = false;
  return level.wayUp;
};

// Hide the way up behind one road of the fork. Returns that road's id.
export function placeWayUpOnFork(level, fork, rng = Math.random) {
  const route = fork.routes[Math.min(fork.routes.length - 1, Math.floor(rng() * fork.routes.length))];
  putWayUp(level, level.blocks.find((b) => b.id === route.roomId));
  return route.id;
}

// The way up was sealed away: the next fork must carry it (applyFork does).
export function relocateWayUp(level) {
  level.wayUp = null;
  level.wayUpOwed = true;
}

// Fallback (3 minutes, or no fork can be built): the way up appears in the
// player's room, or the nearest room on foot.
export function placeWayUpHere(level, playerCell) {
  const room = baseRooms(level, playerCell, pathDistances(level, playerCell))[0];
  return room ? putWayUp(level, room) : null;
}

// ---- timers across levels ------------------------------------------------

// Wrap a callback so it only acts on the level it was scheduled on.
// epochRef = { value }; startLevel bumps value, and any wrapper made before
// that becomes a no-op (a timer from level 1 can't seal a fork on level 2).
export function scheduleForLevel(epochRef, fn) {
  const epoch = epochRef.value;
  return (...args) => (epochRef.value === epoch ? fn(...args) : undefined);
}
