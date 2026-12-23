// Hidden booby traps: rules only. No three.js, no DOM; every clock is the
// `now` passed in, so tests drive it with fake time (like hazards.js).
//
// Five kinds. Before it fires a booby trap looks exactly like the floor, wall
// or ceiling around it (the decoy looks exactly like the way up). Each fires
// once (darts re-arm, visibly). After a kind has fired once in a run, later
// traps of that kind show a faint tell (boobyTell; main.js keeps run.boobySeen).
//
//   trapdoor      grounded within 0.9 m of the cell centre: 15 HP, fall, wake
//                 on the nearest safe door cell of the block. The hatch closes
//                 after 3 s and stays a visible hatch.
//   darts         a pressure plate across a corridor cell: a click, and 0.25 s
//                 later darts cross the cell from one side wall: 6 HP if still
//                 in the lane. Re-arms after 4 s.
//   spring        grounded within 0.9 m of the cell centre: thrown 2.5 m back
//                 the way you came, with a hop. No damage.
//   decoy_up      a green light like the way up (a room centre): turns red and
//                 wakes one angel within the alive limits. Only placed when the
//                 real way up exists elsewhere and can be walked to.
//   ceiling_drop  crossing a corridor's second cell going in: the doorway
//                 behind slams shut (main.js uses the fork seal's slab). Only
//                 placed, and only fired, when the way up is not behind it and
//                 a way forward remains.

import { CELL, DIRS, layoutChanged, pathDistances, toWorld } from './grid.js';
import { hasWayForward } from './forks.js';
import { hazardLevelFor } from './themes.js';

export const BOOBY_TYPES = ['trapdoor', 'darts', 'spring', 'decoy_up', 'ceiling_drop'];
// Lucifer's quip key for each kind (lucifer.js STAND_IN_QUIPS).
export const BOOBY_QUIP = {
  trapdoor: 'booby_trapdoor', darts: 'booby_darts', spring: 'booby_spring', decoy_up: 'booby_decoy', ceiling_drop: 'booby_ceiling',
};
export const BOOBY_RULES = {
  trapdoorDamage: 15,
  trapdoorReach: 0.9, // metres from the cell centre
  hatchCloseMs: 3000,
  dartDelayMs: 250,
  dartDamage: 6,
  dartRearmMs: 4000,
  plateHalf: 0.9, // the plate: metres either side of the cell centre, along the corridor
  laneHalf: 1.1, // the darts' lane: plate plus the player's body
  springPush: 2.5,
  springHop: 6, // m/s up: a ~0.8 m hop under the game's gravity
  springReach: 0.9,
  decoyReach: 1.3, // as close as the way up must be to climb it
  decoyFadeMs: 1800,
};

const HALF = CELL / 2;
const AIRBORNE = 0.05;
const SPAWN = [0, 0];
const CORRIDOR_ONLY = new Set(['darts', 'ceiling_drop']);
const key = (i, j) => `${i},${j}`;
const ck = (c) => key(c[0], c[1]);
const edgeKey = (a, b) => {
  const ka = ck(a);
  const kb = ck(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
};

// Levels 1-2: one per level. 3-4: up to two. From 5: up to three, with the hazard level.
export function boobyCountFor(levelNumber) {
  const n = Math.max(1, Math.floor(Number(levelNumber)) || 1);
  if (n <= 2) return 1;
  if (n <= 4) return 2;
  return Math.min(3, 1 + hazardLevelFor(n));
}

// A trap shows its tell once its kind has fired this run. seen: Set, array or null.
export function boobyTell(type, seen) {
  if (!seen) return false;
  return typeof seen.has === 'function' ? seen.has(type) : Array.isArray(seen) && seen.includes(type);
}

// ---- where a booby trap may go ----------------------------------------------

const corridorEnd = (b) => [b.entry.cell[0] + DIRS[b.dir].di * (b.length - 1), b.entry.cell[1] + DIRS[b.dir].dj * (b.length - 1)];
const kOf = (b, c) => Math.abs(c[0] - b.entry.cell[0]) + Math.abs(c[1] - b.entry.cell[1]);
const roomCentre = (b) => [b.i0 + Math.floor(b.w / 2), b.j0 + Math.floor(b.h / 2)];
const around = (c, fn) => { for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) fn([c[0] + di, c[1] + dj]); };

// Every cell no booby trap may use: doors (any exit, any state, and each
// block's entry), corridor ends, room corners (props stand there), the way up
// and the cells round it, visible hazards, the spawn cell, and other booby
// traps with the cells round them, and each cell to avoid (where the player
// stands) with the cells round it.
function forbidden(level, avoid = []) {
  const no = new Set();
  const add = (c) => no.add(ck(c));
  for (const b of level.blocks) {
    for (const e of b.exits) add(e.cell);
    if (b.entry) add(b.entry.cell);
    if (b.kind === 'corridor' && b.entry) { add(b.entry.cell); add(corridorEnd(b)); }
    if (b.kind === 'room') for (const c of [[b.i0, b.j0], [b.i0 + b.w - 1, b.j0], [b.i0, b.j0 + b.h - 1], [b.i0 + b.w - 1, b.j0 + b.h - 1]]) add(c);
  }
  if (level.wayUp) around([level.wayUp.i, level.wayUp.j], add);
  for (const h of level.hazards ?? []) for (const c of h.cells) add(c);
  add(SPAWN);
  for (const t of level.boobies ?? []) around(t.cell, add);
  for (const c of avoid) if (Array.isArray(c)) around(c, add);
  return no;
}

// The exit whose doorway leads into a corridor (the one a ceiling drop seals).
function entranceOf(level, corridor) {
  const from = level.blocks.find((b) => b.id === corridor.entry?.from);
  const exit = from?.exits.find((e) => e.to === corridor.id);
  return exit ? { block: from, exit } : null;
}

// Would sealing the corridor's entrance leave the player (at `cell`, past it)
// a way forward, and the way up (if any) still reachable? The level is
// restored before returning.
function sealKeepsWay(level, corridor, cell) {
  const ent = entranceOf(level, corridor);
  if (!ent) return false;
  const ek = edgeKey(ent.exit.cell, corridor.entry.cell);
  if (!level.open.has(ek)) return false;
  level.open.delete(ek);
  try {
    if (level.wayUp && !pathDistances(level, cell).has(key(level.wayUp.i, level.wayUp.j))) return false;
    return hasWayForward(level, cell);
  } finally {
    level.open.add(ek);
  }
}

function candidates(level, type, blocks, avoid) {
  const no = forbidden(level, avoid);
  // A spring throws you a cell's worth back: never from beside a hazard.
  if (type === 'spring') for (const h of level.hazards ?? []) for (const c of h.cells) around(c, (n) => no.add(ck(n)));
  const out = [];
  for (const b of blocks) {
    if (b.kind === 'corridor') {
      if (!b.entry || b.length < 3) continue;
      if (type === 'decoy_up') continue;
      if (type === 'ceiling_drop') {
        const c = [b.entry.cell[0] + DIRS[b.dir].di, b.entry.cell[1] + DIRS[b.dir].dj];
        if (!no.has(ck(c)) && sealKeepsWay(level, b, c)) out.push({ block: b, cell: c, weight: 1 });
        continue;
      }
      for (let k = 1; k < b.length - 1; k++) {
        const c = [b.entry.cell[0] + DIRS[b.dir].di * k, b.entry.cell[1] + DIRS[b.dir].dj * k];
        if (!no.has(ck(c))) out.push({ block: b, cell: c, weight: 4 }); // corridors are walked: prefer them
      }
      continue;
    }
    if (CORRIDOR_ONLY.has(type)) continue;
    const centre = roomCentre(b);
    if (type === 'decoy_up') {
      const wu = level.wayUp;
      if (!wu || wu.block === b.id || no.has(ck(centre))) continue;
      if (!pathDistances(level, centre).has(key(wu.i, wu.j))) continue;
      out.push({ block: b, cell: centre, weight: 1 });
      continue;
    }
    // Floor traps keep off the centre and the cells round it: the way up goes there.
    const nearCentre = new Set();
    around(centre, (c) => nearCentre.add(ck(c)));
    for (const c of b.cells) if (!no.has(ck(c)) && !nearCentre.has(ck(c))) out.push({ block: b, cell: [c[0], c[1]], weight: 1 });
  }
  return out;
}

// want: { type, where, ignoreCap, avoid } where `where` is a block id, a list
// of block ids, or omitted (anywhere); avoid: cells kept clear with the cells
// round them (main.js passes the player's cell, so nothing lands underfoot). main.js turns GOD's road id ('A'/'B') or 'room'
// into block ids. Returns the Booby (also pushed to level.boobies) or null.
// Booby = { id, type, cell: [i,j], blockId, dir, exitId?, state: { fired, armedAt, ... } }
export function placeBooby(level, { type, where, ignoreCap = false, avoid = [] } = {}, rng = Math.random, theme = null) {
  if (!BOOBY_TYPES.includes(type)) return null;
  level.boobies ??= [];
  if (!ignoreCap && level.boobies.length >= boobyCountFor(level.number)) return null;
  const ids = where === undefined || where === null ? null : new Set(Array.isArray(where) ? where : [where]);
  const blocks = level.blocks.filter((b) => !ids || ids.has(b.id));
  const options = candidates(level, type, blocks, avoid);
  if (!options.length) return null;
  const total = options.reduce((n, o) => n + o.weight, 0);
  let r = rng() * total;
  let pick = options[options.length - 1];
  for (const o of options) { r -= o.weight; if (r < 0) { pick = o; break; } }
  const b = pick.block;
  level.boobySeq = (level.boobySeq ?? 0) + 1;
  const inward = b.entry ? DIRS[b.entry.dir].opposite : 'N';
  const booby = {
    id: `T${level.boobySeq}.${b.id}`, type, cell: pick.cell, blockId: b.id,
    dir: b.kind === 'corridor' ? b.dir : inward,
    state: { fired: false, armedAt: 0 },
  };
  if (type === 'ceiling_drop') booby.exitId = entranceOf(level, b).exit.id;
  if (theme?.id) booby.theme = theme.id;
  level.boobies.push(booby);
  return booby;
}

// ---- geometry ------------------------------------------------------------------

export const boobyCentre = (b) => toWorld(b.cell[0], b.cell[1]);

// The side wall the darts come out of: (px, pz) from the cell centre toward it.
export function dartSide(b) {
  const { di, dj } = DIRS[b.dir];
  const side = [...b.id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 2 ? 1 : -1;
  return { px: -dj * side || 0, pz: di * side || 0 };
}

// Is the trapdoor's hatch hanging open now?
export const hatchOpen = (b, now) => b.state.fired && now - b.state.firedAt < BOOBY_RULES.hatchCloseMs;

function segDist(cx, cz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / len2)) : 0;
  return Math.hypot(ax + dx * t - cx, az + dz * t - cz);
}
// (along, lat) of a point in a corridor cell's frame: along the corridor from the cell centre.
function local(b, x, z) {
  const c = boobyCentre(b);
  const { di, dj } = DIRS[b.dir];
  return { along: (x - c.x) * di + (z - c.z) * dj, lat: (x - c.x) * dj + (z - c.z) * di };
}

// Where a trapdoor's victim wakes: the nearest door cell of the same block that
// is walkable and holds no hazard or booby trap; failing that the nearest such
// cell of the block, then of the level.
export function safeDoorCell(level, b) {
  const trapped = new Set([...(level.hazards ?? []).flatMap((h) => h.cells.map(ck)), ...(level.boobies ?? []).map((t) => ck(t.cell))]);
  const block = level.blocks.find((x) => x.id === b.blockId);
  const ok = (c) => level.cells.get(ck(c)) === b.blockId && !trapped.has(ck(c));
  const near = (list) => list.filter(ok).sort((p, q) => Math.hypot(p[0] - b.cell[0], p[1] - b.cell[1]) - Math.hypot(q[0] - b.cell[0], q[1] - b.cell[1]))[0] ?? null;
  let doors = [];
  if (block?.kind === 'corridor' && block.entry) doors = [block.entry.cell, corridorEnd(block)];
  else if (block) doors = [...block.exits.map((e) => e.cell), ...(block.entry ? [block.entry.cell] : [])];
  const cell = near(doors) ?? near(block?.cells ?? []);
  if (cell) return [cell[0], cell[1]];
  let best = null;
  let bestD = Infinity;
  for (const k of level.cells.keys()) {
    if (trapped.has(k)) continue;
    const [i, j] = k.split(',').map(Number);
    const d = (i - b.cell[0]) ** 2 + (j - b.cell[1]) ** 2;
    if (d < bestD) { bestD = d; best = [i, j]; }
  }
  return best ?? [0, 0];
}

// ---- the step ----------------------------------------------------------------------

// ctx: { wayUp, aliveCounts: { white, red, fox }, limits: { white, red, fox } }.
// Returns { damage, push: { x, z, y }, respawnAt, seal: { exitId } | null,
// wake: { type } | null, events: [{ type: 'booby', kind, id, ... }] }.
// It changes only the traps' own state and level.boobyMem (where the player
// was last frame, so a long frame is swept as a segment and cannot skip a trap).
export function stepBooby(level, player, motion, dt, now, ctx = {}) {
  const out = { damage: 0, push: { x: 0, z: 0, y: 0 }, respawnAt: null, seal: null, wake: null, events: [] };
  const prev = level.boobyMem ?? { x: player.x, z: player.z, known: false, dx: 0, dz: 0 };
  const mx = player.x - prev.x;
  const mz = player.z - prev.z;
  const moved = Math.hypot(mx, mz);
  const dx = moved > 1e-6 ? mx / moved : prev.dx;
  const dz = moved > 1e-6 ? mz / moved : prev.dz;
  level.boobyMem = { x: player.x, z: player.z, known: true, dx, dz };
  if (!level.boobies?.length) return out;
  const s = {
    level, player, prev, now, out, ctx, dx, dz, moved,
    air: (motion?.y ?? 0) > AIRBORNE,
    wayUp: ctx.wayUp === undefined ? level.wayUp : ctx.wayUp,
  };
  for (const b of level.boobies) {
    if (out.respawnAt) break; // fell through a hatch: nothing else this frame
    STEP[b.type]?.(b, s);
  }
  return out;
}

const fire = (b, s, extra = {}) => {
  b.state.fired = true;
  b.state.firedAt = s.now;
  s.out.events.push({ type: 'booby', kind: b.type, id: b.id, ...extra });
};
const touches = (b, s, reach) => {
  const c = boobyCentre(b);
  return segDist(c.x, c.z, s.prev.x, s.prev.z, s.player.x, s.player.z) <= reach;
};

function stepTrapdoor(b, s) {
  if (b.state.fired || s.air || !touches(b, s, BOOBY_RULES.trapdoorReach)) return;
  fire(b, s);
  s.out.damage += BOOBY_RULES.trapdoorDamage;
  s.out.respawnAt = safeDoorCell(s.level, b);
}

function stepDarts(b, s) {
  const st = b.state;
  const a = local(b, s.prev.x, s.prev.z);
  const p = local(b, s.player.x, s.player.z);
  // The plate clicks when stepped onto (or swept across), not while stood on:
  // standing still on it after a volley doesn't bring the next one.
  const lo = Math.min(a.along, p.along);
  const hi = Math.max(a.along, p.along);
  const crossed = !s.air && lo <= BOOBY_RULES.plateHalf && hi >= -BOOBY_RULES.plateHalf && Math.abs(p.lat) <= HALF;
  const wasOn = st.on;
  st.on = !s.air && Math.abs(p.along) <= BOOBY_RULES.plateHalf && Math.abs(p.lat) <= HALF;
  if (st.clickAt == null) {
    if (s.now >= st.armedAt && crossed && !wasOn) st.clickAt = s.now; // the click: the darts are coming
    return;
  }
  if (s.now - st.clickAt < BOOBY_RULES.dartDelayMs) return;
  const hit = Math.abs(p.along) <= BOOBY_RULES.laneHalf && Math.abs(p.lat) <= HALF;
  st.shots = (st.shots ?? 0) + 1;
  st.clickAt = null;
  st.armedAt = s.now + BOOBY_RULES.dartRearmMs;
  st.lastHit = hit;
  if (hit) s.out.damage += BOOBY_RULES.dartDamage;
  fire(b, s, { hit, ...(st.shots > 1 ? { repeat: true } : {}) });
}

function stepSpring(b, s) {
  if (b.state.fired || s.air || !touches(b, s, BOOBY_RULES.springReach)) return;
  let { dx, dz } = s;
  if (!dx && !dz) ({ di: dx, dj: dz } = DIRS[b.dir]); // never seen moving: thrown back toward where the block was entered
  fire(b, s);
  s.out.push.x -= dx * BOOBY_RULES.springPush;
  s.out.push.z -= dz * BOOBY_RULES.springPush;
  s.out.push.y = Math.max(s.out.push.y, BOOBY_RULES.springHop);
}

function stepDecoy(b, s) {
  if (b.state.fired || !touches(b, s, BOOBY_RULES.decoyReach)) return;
  fire(b, s);
  const alive = s.ctx.aliveCounts ?? {};
  const lim = s.ctx.limits ?? { white: 3, red: 1 };
  if ((alive.red ?? 0) < (lim.red ?? 1)) s.out.wake = { type: 'red' };
  else if ((alive.white ?? 0) < (lim.white ?? 3)) s.out.wake = { type: 'white' };
}

function stepCeiling(b, s) {
  if (b.state.fired || b.state.dud) return;
  const a = local(b, s.prev.x, s.prev.z);
  const p = local(b, s.player.x, s.player.z);
  if (!(a.along < 0 && p.along >= 0 && Math.abs(p.lat) <= HALF)) return; // crossing the cell centre, going in
  // An open fork's road commits at this very cell (forks.js): let it settle first.
  if (s.level.openFork?.routes.some((r) => r.corridorId === b.blockId)) return;
  const corridor = s.level.blocks.find((x) => x.id === b.blockId);
  const wayUp = s.wayUp;
  const saved = s.level.wayUp;
  s.level.wayUp = wayUp ?? null;
  const ok = corridor && sealKeepsWay(s.level, corridor, b.cell);
  s.level.wayUp = saved;
  if (!ok) { b.state.dud = true; return; } // the Covenant: it never falls
  // Seal the doorway that leads in now (the one just checked), not the id saved at placement.
  const exitId = entranceOf(s.level, corridor).exit.id;
  b.exitId = exitId;
  fire(b, s);
  s.out.seal = { exitId };
}

const STEP = { trapdoor: stepTrapdoor, darts: stepDarts, spring: stepSpring, decoy_up: stepDecoy, ceiling_drop: stepCeiling };

// ---- the level around them -------------------------------------------------------

// Seal the doorway a ceiling drop closed: the edge goes, the exit is sealed.
// Returns { block, exit, corridorId } or null.
export function applySeal(level, exitId) {
  for (const block of level.blocks) {
    const exit = block.exits.find((e) => e.id === exitId);
    if (!exit) continue;
    const { di, dj } = DIRS[exit.dir];
    level.open.delete(edgeKey(exit.cell, [exit.cell[0] + di, exit.cell[1] + dj]));
    layoutChanged(level);
    const corridorId = exit.to;
    exit.state = 'sealed';
    exit.to = null;
    exit.forkRoute = null;
    return { block, exit, corridorId };
  }
  return null;
}

// Blocks taken out of the level take their booby traps. Returns those removed.
export function removeBoobiesIn(level, blockIds) {
  const gone = new Set(blockIds);
  const removed = (level.boobies ?? []).filter((b) => gone.has(b.blockId));
  if (removed.length) level.boobies = level.boobies.filter((b) => !gone.has(b.blockId));
  return removed;
}

// Unfired booby traps on or beside the way up (it moved there after they were laid).
export function boobiesNearWayUp(level) {
  const wu = level.wayUp;
  if (!wu) return [];
  return (level.boobies ?? []).filter((b) => !b.state.fired && Math.max(Math.abs(b.cell[0] - wu.i), Math.abs(b.cell[1] - wu.j)) <= 1);
}

// GOD's red line after a trap, about one time in three (main.js rolls the dice).
export const GOD_GLOATS = {
  trapdoor: ['It was always that tile.', 'The floor answers to me.', 'Down it goes. It will be back.'],
  darts: ['It heard the click. It stayed.', 'The walls were never only walls.', 'Every corridor has a sting.'],
  spring: ['Back where it started. Good.', 'Forward is a privilege. Revoked.', 'It was so sure of that step.'],
  decoy_up: ['It ran to the light. They always do.', 'Green was never a promise.', 'Hope is the easiest thing to build.'],
  ceiling_drop: ['No way back. As intended.', 'Forward only. I built it so.', 'It never looks up.'],
};

// The game was paused for ms: a dart plate's click (the 250 ms warning) and
// its re-arm, and every fired trap's sequence (the hatch closing, the slab
// falling) resume where they stopped instead of running out during the pause.
export function shiftBoobies(level, ms) {
  if (!(ms > 0)) return;
  for (const b of level?.boobies ?? []) {
    const st = b.state;
    if (!st) continue;
    if (Number.isFinite(st.firedAt)) st.firedAt += ms;
    if (Number.isFinite(st.clickAt)) st.clickAt += ms;
    if (st.armedAt > 0) st.armedAt += ms;
  }
}
