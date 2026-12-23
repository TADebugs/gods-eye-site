// Corridor hazards: rules only. No three.js, no DOM; everything is a function
// of the clock passed in, so tests can drive it with fake time.
//
// Geometry: a hazard lives on one corridor block. s is the distance in metres
// along the corridor from the centre of its first (entry) cell, positive in the
// corridor's direction of travel (toward the room); lat is the sideways offset
// from the corridor's centre line. Cell k spans s in [k*CELL - 1.5, k*CELL + 1.5].

import { CELL, DIRS, findExit, toWorld } from './grid.js';

export const TYPES = ['lava', 'moving_floor', 'spikes', 'saw', 'dropping_tiles', 'vanishing_wall'];
// Every corridor trap: the stand-in's fallback when GOD's state carries no theme
// trap set (each level's theme, themes.js, names its own).
export const TRAP_SET_DEFAULT = ['spikes', 'saw', 'lava', 'moving_floor', 'dropping_tiles'];

const HALF = CELL / 2;
const LAVA_DPS = 12;
const LAVA_MIN = 4;
const LAVA_STRIP = 2; // metres deep, centred in its single cell
const FLOOR_SPEED = 2.5;
const SPIKE_UP = 1.2;
const SPIKE_PERIOD = 2.4;
const SPIKE_DAMAGE = 8;
const STOP_SPEED = 0.3;
const SAW_DAMAGE = 10;
const SAW_PASS = 2; // seconds to cross the corridor
const SAW_REACH_S = 0.5; // along the corridor: blade half thickness + player radius
const SAW_REACH_LAT = 0.85; // across: blade radius + player radius
const SAW_COOLDOWN = 800; // ms of grace after a hit
const SAW_KNOCKBACK = 1;
const SAW_JUMP_CLEARANCE = 0.6; // lvl 1-2 blades are lower than this
const SAW_SECOND_AHEAD = 2.4;
const TILE_DEPTH = 1.5; // two tiles per cell, so a walker is off one before it falls
const TILE_DELAY = 400; // ms from first contact to falling
const TILE_DAMAGE = 15;
const AIRBORNE = 0.05;

const clampLvl = (n) => Math.min(3, Math.max(1, Math.round(Number(n)) || 1));

const kOf = (block, cell) => Math.abs(cell[0] - block.entry.cell[0]) + Math.abs(cell[1] - block.entry.cell[1]);

export function placeHazard(level, corridor, { type, twist = false, level: lvl = 1 } = {}, rng = Math.random, theme = null) {
  if (!TYPES.includes(type)) return null;
  if (!corridor || corridor.kind !== 'corridor' || !corridor.entry) return null;
  const length = corridor.length;
  const interior = length - 2; // never the first or last cell
  if (interior < 1) return null;
  level.hazards ??= [];
  if (level.hazards.some((h) => h.corridorId === corridor.id)) return null; // one per corridor

  const maxCells = type === 'lava' || type === 'vanishing_wall' ? 1 : Math.min(3, interior);
  const count = 1 + Math.min(maxCells - 1, Math.floor(rng() * maxCells));
  const k0 = 1 + Math.min(interior - count, Math.floor(rng() * (interior - count + 1)));
  const { di, dj } = DIRS[corridor.dir];
  const [ei, ej] = corridor.entry.cell;
  const cells = [];
  for (let k = k0; k < k0 + count; k++) cells.push([ei + di * k, ej + dj * k]);

  let variant = null;
  if (type === 'vanishing_wall') variant = 'fake_doorway';
  else if (type === 'lava' && theme?.id === 'void') variant = 'cold'; // void lava is always cold
  else if (twist) {
    if (type === 'lava') variant = rng() < 0.5 ? 'cold' : 'landing';
    else variant = { moving_floor: 'reverse', spikes: 'on_stop', saw: 'second_blade', dropping_tiles: 'missing_tile' }[type];
  }

  const hazard = {
    id: `H${level.hazards.length + 1}.${corridor.id}`,
    type, variant, lvl: clampLvl(lvl), cells, dir: corridor.dir,
    corridorId: corridor.id, entry: [ei, ej], length, state: {},
  };
  const st = hazard.state;
  if (type === 'spikes') st.phase = rng() * SPIKE_PERIOD;
  if (type === 'saw') st.phase = rng() * 2;
  if (type === 'dropping_tiles') {
    st.tiles = Array.from({ length: count * 2 }, () => ({ touchedAt: null, fallen: false }));
    if (variant === 'missing_tile') {
      st.missing = Math.min(st.tiles.length - 1, Math.floor(rng() * st.tiles.length));
      st.tiles[st.missing].fallen = true;
    }
  }
  level.hazards.push(hazard);
  return hazard;
}

// Damage with the Covenant's floor: the first lethal hit per level leaves 1 HP.
export function applyDamage(player, amount) {
  if (!(amount > 0)) return { hp: player.hp, spared: false };
  if (player.hp - amount < 1 && !player.sparedThisLevel) {
    player.hp = 1;
    player.sparedThisLevel = true;
    return { hp: 1, spared: true };
  }
  player.hp = Math.max(0, player.hp - amount);
  return { hp: player.hp, spared: false };
}

// ---- geometry --------------------------------------------------------------

function frame(h) {
  const { di, dj } = DIRS[h.dir];
  const e = toWorld(h.entry[0], h.entry[1]);
  return { di, dj, ex: e.x, ez: e.z };
}
const sOf = (f, x, z) => (x - f.ex) * f.di + (z - f.ez) * f.dj;
const latOf = (f, x, z) => (x - f.ex) * f.dj + (z - f.ez) * f.di;
const kFirst = (h) => kOf({ entry: { cell: h.entry } }, h.cells[0]);
const kLast = (h) => kOf({ entry: { cell: h.entry } }, h.cells[h.cells.length - 1]);
const rangeS = (h) => [kFirst(h) * CELL - HALF, (kLast(h) + 1) * CELL - HALF];
const triangle = (u) => (u < 1 ? u : 2 - u);
const secondBladeS = (h, sc) => Math.min(sc + SAW_SECOND_AHEAD, (h.length - 1) * CELL + HALF - 0.5);
const bladeLat = (phase, ms, offset) => {
  const u = ((((ms / 1000) / SAW_PASS + phase + offset) % 2) + 2) % 2;
  return -HALF + CELL * triangle(u);
};

// ---- the step --------------------------------------------------------------

export function stepHazards(level, player, motion, dt, now) {
  const out = { damage: 0, push: { x: 0, z: 0 }, fell: null, events: [] };
  const hazards = level.hazards;
  const prev = level.hazardMem ?? { x: player.x, z: player.z, known: false };
  const speed = prev.known && dt > 0 ? Math.hypot(player.x - prev.x, player.z - prev.z) / dt : Infinity;
  level.hazardMem = { x: player.x, z: player.z, known: true };
  if (!hazards?.length) return out;

  const air = motion.y > AIRBORNE;
  for (const h of hazards) {
    const f = frame(h);
    const ctx = {
      f, air, dt, now, speed, motion, out, player,
      s: sOf(f, player.x, player.z), lat: latOf(f, player.x, player.z),
      ps: sOf(f, prev.x, prev.z), plat: latOf(f, prev.x, prev.z),
    };
    ({ lava: stepLava, moving_floor: stepFloor, spikes: stepSpikes, saw: stepSaw, dropping_tiles: stepTiles, vanishing_wall: stepFakeDoor }[h.type])?.(h, ctx);
  }
  return out;
}

// The fake doorway is painted on one side wall of its cell: the unit vector
// (px, pz) from the cell centre toward that wall. hazard-art.js draws it there.
export function fakeDoorSide(h) {
  const { di, dj } = DIRS[h.dir];
  const side = [...h.id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 2 ? 1 : -1;
  return { px: -dj * side || 0, pz: di * side || 0 };
}

// Walking into the fake doorway: the player presses against its wall within
// the arch's width. One wrong_wall per bump; stepping away re-arms it.
const DOOR_PRESS = 1.0; // metres from the cell centre toward the wall (the player stops at 1.15)
const DOOR_HALF_WIDTH = 1.0;
function stepFakeDoor(h, { out, player: p }) {
  const st = h.state;
  const c = toWorld(h.cells[0][0], h.cells[0][1]);
  const { px, pz } = fakeDoorSide(h);
  const { di, dj } = DIRS[h.dir];
  const toWall = (p.x - c.x) * px + (p.z - c.z) * pz;
  const along = (p.x - c.x) * di + (p.z - c.z) * dj;
  const pressing = toWall >= DOOR_PRESS && Math.abs(along) <= DOOR_HALF_WIDTH;
  if (pressing && !st.bumped) out.events.push({ type: 'wrong_wall', hazard: h });
  st.bumped = pressing;
}

// A jump that takes off well before a trap: within the trap's corridor,
// moving toward it, 1.5-4 m before its near edge (lava: the strip's edge).
// A jump at walking speed covers ~2.8 m, so from 1.5 m out a 2 m strip is
// already too far to clear. Returns the hazard, or null.
export const EARLY_JUMP_M = 1.5;
const EARLY_JUMP_MAX_M = 4;
export function earlyJump(level, x, z, prevX, prevZ) {
  for (const h of level?.hazards ?? []) {
    if (h.type === 'vanishing_wall') continue;
    const f = frame(h);
    if (!inCorridor(latOf(f, x, z))) continue;
    const s = sOf(f, x, z);
    if (s - sOf(f, prevX, prevZ) <= 0) continue; // not moving toward it
    const near = h.type === 'lava' ? kFirst(h) * CELL - LAVA_STRIP / 2 : rangeS(h)[0];
    const d = near - s;
    if (d >= EARLY_JUMP_M && d <= EARLY_JUMP_MAX_M) return h;
  }
  return null;
}

const hit = (out, h, amount) => { out.damage += amount; out.events.push({ type: 'hazard_hit', hazard: h }); };
const twist = (out, h) => out.events.push({ type: 'twist', hazard: h });
const inCorridor = (lat) => Math.abs(lat) <= HALF;

function stepLava(h, { s, lat, air, dt, out }) {
  const st = h.state;
  const c = kFirst(h) * CELL;
  const inStrip = inCorridor(lat) && s >= c - LAVA_STRIP / 2 && s <= c + LAVA_STRIP / 2;
  const nextLo = c + HALF;
  const inNext = inCorridor(lat) && s >= nextLo && s <= nextLo + CELL;

  // Crossing bookkeeping (jumped_over, landing twist).
  if (s < c - LAVA_STRIP / 2 - 0.5) { st.over = false; st.burned = false; st.jumped = false; }
  if (inStrip && air) st.over = true;
  if (inStrip && !air) st.burned = true;
  if (st.over && !st.burned && !st.jumped && s > c + LAVA_STRIP / 2) { st.jumped = true; out.events.push({ type: 'jumped_over', hazard: h }); }
  if (h.variant === 'landing' && !st.landing && st.over && !st.burned && inNext && !air) { st.landing = true; twist(out, h); }

  const burning = !air && (inStrip || (st.landing && inNext));
  if (!burning) { st.burn = 0; st.dealt = 0; return; }
  if (h.variant === 'cold') {
    if (!st.revealed) { st.revealed = true; twist(out, h); }
    return;
  }
  st.burn = (st.burn ?? 0) + dt;
  const owed = Math.max(LAVA_MIN, LAVA_DPS * st.burn);
  const first = !st.dealt;
  out.damage += owed - (st.dealt ?? 0);
  st.dealt = owed;
  if (first) out.events.push({ type: 'hazard_hit', hazard: h });
}

function stepFloor(h, { f, s, lat, air, dt, out }) {
  const [a, b] = rangeS(h);
  if (air || !inCorridor(lat) || s < a || s > b) return;
  let dir = -1; // toward the entrance
  if (h.variant === 'reverse' && s > (a + b) / 2) {
    dir = 1;
    if (!h.state.reversed) { h.state.reversed = true; twist(out, h); }
  }
  out.push.x += f.di * dir * FLOOR_SPEED * dt;
  out.push.z += f.dj * dir * FLOOR_SPEED * dt;
}

function stepSpikes(h, { s, lat, air, now, speed, out }) {
  const st = h.state;
  const [a, b] = rangeS(h);
  const t = now / 1000 + st.phase;
  const pop = Math.floor(t / SPIKE_PERIOD);
  const up = t - pop * SPIKE_PERIOD < SPIKE_UP;
  if (air || !up || !inCorridor(lat) || s < a || s > b || st.hitPop === pop) return;
  if (h.variant === 'on_stop') {
    if (speed >= STOP_SPEED) return; // still moving: the spikes hold their fire
    if (!st.fired) { st.fired = true; twist(out, h); }
  }
  st.hitPop = pop;
  hit(out, h, SPIKE_DAMAGE);
}

function stepSaw(h, { f, s, lat, ps, plat, dt, now, motion, out }) {
  const st = h.state;
  const [a, b] = rangeS(h);
  const sc = (a + b) / 2;
  const blades = [{ s: sc, offset: 0 }];
  if (st.second) blades.push({ s: secondBladeS(h, sc), offset: 1 });

  if (h.variant === 'second_blade' && !st.second) {
    if (s < sc - 1) st.before = true;
    if (st.before && s > sc + 1) { st.second = true; blades.push({ s: secondBladeS(h, sc), offset: 1 }); twist(out, h); }
  }

  const reachable = h.lvl >= 3 || motion.y < SAW_JUMP_CLEARANCE;
  if (!reachable) return;
  // Sweep the step in small slices so a long frame cannot skip a blade.
  const n = Math.max(1, Math.ceil(dt / 0.01));
  blades.forEach((blade, idx) => {
    const key = `cool${idx}`;
    if (now < (st[key] ?? -Infinity)) return;
    for (let k = 1; k <= n; k++) {
      const u = k / n;
      const ms = now - dt * 1000 * (1 - u);
      const ds = ps + (s - ps) * u - blade.s;
      const dl = plat + (lat - plat) * u - bladeLat(st.phase, ms, blade.offset);
      if (Math.abs(ds) < SAW_REACH_S && Math.abs(dl) < SAW_REACH_LAT) {
        st[key] = now + SAW_COOLDOWN;
        hit(out, h, SAW_DAMAGE);
        out.push.x -= f.di * SAW_KNOCKBACK;
        out.push.z -= f.dj * SAW_KNOCKBACK;
        return;
      }
    }
  });
}

function stepTiles(h, { s, lat, ps, plat, air, now, out }) {
  const st = h.state;
  const [a, b] = rangeS(h);
  const tileAt = (ss, ll) => {
    if (!inCorridor(ll) || ss < a || ss >= b) return -1;
    return Math.min(st.tiles.length - 1, Math.floor((ss - a) / TILE_DEPTH));
  };
  const here = air ? -1 : tileAt(s, lat);
  if (here >= 0 && st.tiles[here].touchedAt === null) st.tiles[here].touchedAt = now;
  for (const tile of st.tiles) {
    if (!tile.fallen && tile.touchedAt !== null && now - tile.touchedAt >= TILE_DELAY) tile.fallen = true;
  }
  // A landing on solid floor beyond a fallen tile within one long step still counts as crossing it.
  // Only the grounded part of the step counts: if last frame was airborne, just test where we landed.
  const wasAir = st.prevAir;
  st.prevAir = air;
  let onFallen = -1;
  if (!air) {
    const samples = wasAir ? 0 : Math.max(1, Math.ceil(Math.abs(s - ps) / 0.25));
    for (let k = samples; k >= 0 && onFallen < 0; k--) {
      const u = samples ? k / samples : 1;
      const t = tileAt(ps + (s - ps) * u, plat + (lat - plat) * u);
      if (t >= 0 && st.tiles[t].fallen) onFallen = t;
    }
  }
  if (onFallen < 0) { st.latched = false; return; }
  if (st.latched) return;
  st.latched = true;
  if (h.variant === 'missing_tile' && onFallen === st.missing) twist(out, h);
  out.damage += TILE_DAMAGE;
  out.events.push({ type: 'fell', hazard: h });
  out.fell = h;
}

// ---- for the renderer: the same clocks and geometry the rules use -----------

// The hazard's stretch along the corridor, in metres of s: [from, to].
export const hazardSpan = (h) => rangeS(h);

// World position of a point given in the hazard's (s, lat) frame.
export function hazardToWorld(h, s, lat = 0) {
  const f = frame(h);
  return { x: f.ex + f.di * s + f.dj * lat, z: f.ez + f.dj * s + f.di * lat };
}

// Where the spikes are in their rhythm: u seconds into the 2.4 s cycle; up while u < 1.2.
export function spikePhase(h, now) {
  const t = now / 1000 + (h.state.phase ?? 0);
  const u = t - Math.floor(t / SPIKE_PERIOD) * SPIKE_PERIOD;
  return { u, up: u < SPIKE_UP, period: SPIKE_PERIOD, upFor: SPIKE_UP };
}

// The s of each saw track (the twist's second track too, whether or not its blade is out yet).
export function sawTracks(h) {
  const [a, b] = rangeS(h);
  const sc = (a + b) / 2;
  return h.variant === 'second_blade' ? [sc, secondBladeS(h, sc)] : [sc];
}

// The blades that are out now, each { s, lat }.
export function sawBlades(h, now) {
  const tracks = sawTracks(h);
  const blades = [{ s: tracks[0], lat: bladeLat(h.state.phase ?? 0, now, 0) }];
  if (h.state.second) blades.push({ s: tracks[1], lat: bladeLat(h.state.phase ?? 0, now, 1) });
  return blades;
}

// ---- after a fall -------------------------------------------------------------

// The tiles come back once the player has fallen, so the road can be tried
// again (the twist's missing tile stays missing; it is a jumpable 1.5 m gap).
export function rearmTiles(h) {
  const st = h?.state;
  if (!st?.tiles) return;
  st.tiles.forEach((t, k) => { t.touchedAt = null; t.fallen = k === st.missing; });
  st.latched = false;
  st.prevAir = false;
}

const ckey = (c) => `${c[0]},${c[1]}`;

// A red angel's reveal never starts while the player is in the air or on a
// trap's cell: its freeze (and the first reveal's hold) would leave them
// landing in lava or standing on spikes for 3 s through no choice of theirs.
// The reveal waits for the next safe frame instead. (A vanishing wall is a
// fake doorway, not a trap underfoot.)
export const REVEAL_AIR_M = 0.05;
export function revealSafe(level, cell, motionY) {
  if (motionY > REVEAL_AIR_M) return false;
  const k = ckey(cell);
  return !(level.hazards ?? []).some((h) => h.type !== 'vanishing_wall' && h.cells.some((c) => ckey(c) === k));
}

// Where the player wakes after falling: the corridor's entrance if its road was
// chosen, the fork room's cell inside the road's door while the fork is open.
// Never a cell outside level.cells (a sealed road's blocks are gone from it)
// and never a hazard cell; otherwise the nearest standable cell.
export function respawnPoint(level, hazard) {
  const trapped = new Set((level.hazards ?? []).filter((h) => h.type !== 'vanishing_wall').flatMap((h) => h.cells.map(ckey)));
  const ok = (cell, blockId) => Boolean(cell) && level.cells.get(ckey(cell)) === blockId && !trapped.has(ckey(cell));
  let fork = null;
  let route = null;
  for (const f of level.forks ?? []) {
    const r = f.routes.find((x) => x.corridorId === hazard.corridorId);
    if (r) { fork = f; route = r; }
  }
  let cell = null;
  if (!route || (fork.state !== 'open' && fork.chosen === route.id)) {
    if (ok(hazard.entry, hazard.corridorId)) cell = hazard.entry;
  } else if (fork.state === 'open') {
    const door = findExit(level, route.exitId);
    if (door && ok(door.exit.cell, door.block.id)) cell = door.exit.cell;
  }
  if (cell) return [cell[0], cell[1]];

  // Fallback: the nearest cell of the level to the corridor's entrance.
  const [ei, ej] = hazard.entry ?? [0, 0];
  let best = null;
  let bestD = Infinity;
  for (const k of level.cells.keys()) {
    if (trapped.has(k)) continue;
    const [i, j] = k.split(',').map(Number);
    const d = (i - ei) ** 2 + (j - ej) ** 2;
    if (d < bestD) { bestD = d; best = [i, j]; }
  }
  return best ?? [0, 0];
}

// The game was paused for ms: a dropping tile's countdown and a saw's grace
// period resume where they stopped, so a 400 ms tile warning isn't spent
// during the pause and the tile doesn't drop on the first frame back.
// (Spikes, saw blades and moving floors run on a phase of `now`: they just
// carry on from wherever their cycle is.)
export function shiftHazards(level, ms) {
  if (!(ms > 0)) return;
  for (const h of level?.hazards ?? []) {
    const st = h.state;
    if (!st) continue;
    for (const t of st.tiles ?? []) if (t.touchedAt !== null) t.touchedAt += ms;
    for (const k of ['cool0', 'cool1']) if (Number.isFinite(st[k])) st[k] += ms;
  }
}
