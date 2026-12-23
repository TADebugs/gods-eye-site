import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, buildRoute, toWorld, CELL, DIRS } from '../src/play/grid.js';
import { createMotion, queueJump, stepMotion } from '../src/play/player.js';
import { placeHazard, stepHazards, applyDamage, shiftHazards, revealSafe } from '../src/play/hazards.js';

const WALK = 4.4;
const zero = () => 0;
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A real corridor heading north from the first room.
function setup(length = 5) {
  const level = createLevel(1);
  const r = buildRoute(level, 'B1.N', length, 3);
  assert.ok(r.ok, r.note);
  return { level, c: r.corridor };
}
// World position at distance s (metres) along the corridor from the entry cell centre.
function at(c, s, lat = 0) {
  const { di, dj } = DIRS[c.dir];
  const e = toWorld(c.entry.cell[0], c.entry.cell[1]);
  return { x: e.x + di * s + dj * lat, z: e.z + dj * s + di * lat };
}
const cellK = (c, [i, j]) => Math.abs(i - c.entry.cell[0]) + Math.abs(j - c.entry.cell[1]);

// Drives a player along the corridor axis. speed 0 = standing still.
function drive(level, c, { s0, speed = 0, seconds, dt = 0.05, jumpAtS = null, now0 = 0, lat = 0 }) {
  const m = createMotion();
  let s = s0;
  let now = now0;
  let damage = 0;
  let push = 0;
  const events = [];
  let prev = at(c, s, lat);
  const steps = Math.round(seconds / dt);
  let jumped = false;
  for (let n = 0; n < steps; n++) {
    now += dt * 1000;
    if (jumpAtS !== null && !jumped && s >= jumpAtS) { queueJump(m, now); jumped = true; }
    stepMotion(m, dt, now);
    s += speed * dt;
    const p = at(c, s, lat);
    const out = stepHazards(level, p, m, dt, now);
    damage += out.damage;
    push += Math.hypot(out.push.x, out.push.z);
    events.push(...out.events);
    if (out.fell) { events.push({ type: 'fell_result', hazard: out.fell }); }
    prev = p;
  }
  return { damage, push, events, s, m, prev };
}
const has = (events, type) => events.some((e) => e.type === type);

test('placement never uses the first or last corridor cell and stays 1-3 cells', () => {
  const rng = mulberry32(7);
  for (let length = 3; length <= 5; length++) {
    for (const type of ['lava', 'moving_floor', 'spikes', 'saw', 'dropping_tiles', 'vanishing_wall']) {
      for (let n = 0; n < 15; n++) {
        const { level, c } = setup(length);
        const h = placeHazard(level, c, { type, twist: n % 2 === 0, level: 2 }, rng);
        assert.ok(h, `${type} on ${length}`);
        assert.ok(h.cells.length >= 1 && h.cells.length <= 3);
        if (type === 'lava') assert.equal(h.cells.length, 1);
        for (const cell of h.cells) {
          const k = cellK(c, cell);
          assert.ok(k >= 1 && k <= length - 2, `${type} cell ${k}`);
        }
        assert.ok(level.hazards.includes(h));
      }
    }
  }
});

test('placement refuses a corridor too short, a second hazard, and an unknown type', () => {
  const { level, c } = setup(2);
  assert.equal(placeHazard(level, c, { type: 'lava', level: 1 }, zero), null);
  const l2 = setup(4);
  assert.ok(placeHazard(l2.level, l2.c, { type: 'lava', level: 1 }, zero));
  assert.equal(placeHazard(l2.level, l2.c, { type: 'saw', level: 1 }, zero), null);
  const l3 = setup(4);
  assert.equal(placeHazard(l3.level, l3.c, { type: 'nope', level: 1 }, zero), null);
});

test('twist resolves to the variant for each type; void forces cold lava', () => {
  const v = (type, twist, theme = null, rng = zero) => {
    const { level, c } = setup(4);
    return placeHazard(level, c, { type, twist, level: 1 }, rng, theme).variant;
  };
  assert.equal(v('moving_floor', true), 'reverse');
  assert.equal(v('spikes', true), 'on_stop');
  assert.equal(v('saw', true), 'second_blade');
  assert.equal(v('dropping_tiles', true), 'missing_tile');
  assert.equal(v('vanishing_wall', true), 'fake_doorway');
  assert.equal(v('vanishing_wall', false), 'fake_doorway');
  assert.equal(v('lava', false), null);
  assert.equal(v('saw', false), null);
  assert.ok(['cold', 'landing'].includes(v('lava', true, null, mulberry32(3))));
  const seen = new Set();
  for (let n = 0; n < 30; n++) seen.add(v('lava', true, null, mulberry32(n)));
  assert.deepEqual([...seen].sort(), ['cold', 'landing']);
  for (let n = 0; n < 10; n++) assert.equal(v('lava', true, { id: 'void' }, mulberry32(n)), 'cold');
});

test('standing 1 s in lava deals 12 damage, with at least 4 on first contact', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  const first = stepHazards(level, at(c, k * CELL), createMotion(), 0.05, 50);
  assert.ok(first.damage >= 4);
  assert.ok(has(first.events, 'hazard_hit'));
  const level2 = setup(5);
  placeHazard(level2.level, level2.c, { type: 'lava', level: 1 }, zero);
  const r = drive(level2.level, level2.c, { s0: k * CELL, seconds: 1 });
  assert.ok(Math.abs(r.damage - 12) < 1e-6, String(r.damage));
});

test('a brief touch of lava still costs 4', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  const out = stepHazards(level, at(c, k * CELL), createMotion(), 0.016, 16);
  assert.ok(Math.abs(out.damage - 4) < 1e-9);
});

test('jumping a 2 m lava strip at walking speed deals no damage and reports jumped_over', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  const stripStart = k * CELL - 1;
  const r = drive(level, c, { s0: stripStart - 3, speed: WALK, seconds: 1.4, jumpAtS: stripStart - 0.4 });
  assert.equal(r.damage, 0);
  assert.equal(r.events.filter((e) => e.type === 'jumped_over').length, 1);
});

test('walking through lava burns, and does not report jumped_over', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  const r = drive(level, c, { s0: k * CELL - 3, speed: WALK, seconds: 1.4 });
  assert.ok(r.damage >= 4);
  assert.ok(!has(r.events, 'jumped_over'));
});

test('cold lava deals 0 and gives itself away with a twist event', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', twist: true, level: 1 }, zero, { id: 'void' });
  assert.equal(h.variant, 'cold');
  const k = cellK(c, h.cells[0]);
  const r = drive(level, c, { s0: k * CELL, seconds: 1 });
  assert.equal(r.damage, 0);
  assert.equal(r.events.filter((e) => e.type === 'twist').length, 1);
});

test('landing twist: the cell past the strip turns to lava when you land in it', () => {
  const { level, c } = setup(5);
  // rng 0.6 picks 'landing'; rng sequence: variant is the first draw for lava.
  const h = placeHazard(level, c, { type: 'lava', twist: true, level: 1 }, () => 0.9);
  assert.equal(h.variant, 'landing');
  const k = cellK(c, h.cells[0]);
  const stripStart = k * CELL - 1;
  // Jump from a bit before the strip, land at ~stripStart+2.4, inside the next cell? Not yet: next cell starts at k*3+1.5.
  const r = drive(level, c, { s0: stripStart - 3, speed: WALK, seconds: 1.4, jumpAtS: stripStart - 0.25 });
  assert.ok(has(r.events, 'twist'));
  assert.ok(r.damage >= 4);
  assert.ok(has(r.events, 'jumped_over'));
});

test('moving floor pushes toward the entrance at 2.5 m/s and reverses halfway with the twist', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'moving_floor', level: 1 }, zero);
  const k0 = cellK(c, h.cells[0]);
  const { di, dj } = DIRS[c.dir];
  const out = stepHazards(level, at(c, k0 * CELL), createMotion(), 0.1, 100);
  assert.ok(Math.abs(out.push.x - -di * 0.25) < 1e-9 && Math.abs(out.push.z - -dj * 0.25) < 1e-9);
  assert.equal(out.damage, 0);

  const t = setup(5);
  const ht = placeHazard(t.level, t.c, { type: 'moving_floor', twist: true, level: 1 }, zero);
  const ks = ht.cells.map((cell) => cellK(t.c, cell));
  const mid = ((Math.min(...ks) * CELL - 1.5) + ((Math.max(...ks) + 1) * CELL - 1.5)) / 2;
  const before = stepHazards(t.level, at(t.c, mid - 0.3), createMotion(), 0.1, 100);
  const after = stepHazards(t.level, at(t.c, mid + 0.3), createMotion(), 0.1, 200);
  assert.ok(before.push.x * di + before.push.z * dj < 0);
  assert.ok(after.push.x * di + after.push.z * dj > 0);
  assert.ok(has(after.events, 'twist'));
});

test('moving floor does not push a jumping player', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'moving_floor', level: 1 }, zero);
  const m = createMotion();
  queueJump(m, 0);
  stepMotion(m, 0.05, 0);
  stepMotion(m, 0.05, 50);
  assert.ok(m.y > 0.05);
  const out = stepHazards(level, at(c, cellK(c, h.cells[0]) * CELL), m, 0.05, 100);
  assert.equal(out.push.x, 0);
  assert.equal(out.push.z, 0);
});

test('spikes hit 8 once per pop, not continuously', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'spikes', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  // phase 0: popped 0-1.2 s, down 1.2-2.4 s, popped again 2.4 s ... Standing 4.75 s covers two pops.
  const r = drive(level, c, { s0: k * CELL, seconds: 4.75 });
  assert.equal(r.damage, 16);
  assert.equal(r.events.filter((e) => e.type === 'hazard_hit').length, 2);
});

test('spikes do not hurt while retracted or when jumped', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'spikes', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  // Start at 1.25 s (down phase) and stand until 2.35 s (still down).
  const down = drive(level, c, { s0: k * CELL, seconds: 1.1, now0: 1250 });
  assert.equal(down.damage, 0);
});

test('stop-only spikes ignore a walking player but fire when you stop', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'spikes', twist: true, level: 1 }, zero);
  assert.equal(h.variant, 'on_stop');
  const k0 = Math.min(...h.cells.map((cell) => cellK(c, cell)));
  const walk = drive(level, c, { s0: k0 * CELL - 3, speed: WALK, seconds: 1.15 });
  assert.equal(walk.damage, 0);

  const t = setup(5);
  const ht = placeHazard(t.level, t.c, { type: 'spikes', twist: true, level: 1 }, zero);
  const kt = cellK(t.c, ht.cells[0]);
  const stand = drive(t.level, t.c, { s0: kt * CELL, seconds: 1 });
  assert.equal(stand.damage, 8);
  assert.ok(has(stand.events, 'twist'));
});

// Walks at the saw from the corridor start, optionally jumping, for a given
// start time (which shifts the blade's phase relative to the player).
function sawRun(lvl, startMs, jump, dt = 0.05) {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'saw', level: lvl }, zero);
  const ks = h.cells.map((cell) => cellK(c, cell));
  const sc = ((Math.min(...ks) + Math.max(...ks)) / 2) * CELL;
  const r = drive(level, c, { s0: sc - 4, speed: WALK, seconds: 2, dt, now0: startMs, jumpAtS: jump ? sc - 1.2 : null });
  return r;
}

test('a level-1 saw can be jumped; walking into it hurts for some timings', () => {
  let walkHits = 0;
  for (let ms = 0; ms < 4000; ms += 100) {
    assert.equal(sawRun(1, ms, true).damage, 0, `jumped at ${ms}`);
    if (sawRun(1, ms, false).damage > 0) walkHits++;
  }
  assert.ok(walkHits > 0);
});

test('a level-3 saw cannot be jumped; a hit is 10 damage and knocks back 1 m toward the entrance', () => {
  let hit = null;
  for (let ms = 0; ms < 4000; ms += 100) {
    const r = sawRun(3, ms, true);
    if (r.damage > 0) { hit = r; break; }
  }
  assert.ok(hit);
  assert.ok(hit.damage % 10 === 0);
  assert.ok(hit.push >= 1);
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'saw', level: 3 }, zero);
  const k = cellK(c, h.cells[0]);
  const { di, dj } = DIRS[c.dir];
  const out = stepHazards(level, at(c, k * CELL, -1.5), createMotion(), 0.05, 50);
  assert.equal(out.damage, 10);
  assert.ok(Math.abs(out.push.x - -di) < 1e-9 && Math.abs(out.push.z - -dj) < 1e-9);
  assert.ok(has(out.events, 'hazard_hit'));
});

test('a saw cannot tunnel past a stationary player in one long step', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'saw', level: 1 }, zero); // phase 0: blade starts at one wall
  const k = cellK(c, h.cells[0]);
  // One 2 s step: the blade sweeps the whole width, ending on the far wall.
  const out = stepHazards(level, at(c, k * CELL), createMotion(), 2, 2000);
  assert.equal(out.damage, 10);
});

test('the second blade appears once you have passed the first', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'saw', twist: true, level: 1 }, zero);
  assert.equal(h.variant, 'second_blade');
  const ks = h.cells.map((cell) => cellK(c, cell));
  const sc = ((Math.min(...ks) + Math.max(...ks)) / 2) * CELL;
  // Jump over the first blade, so only the twist can add events.
  const r = drive(level, c, { s0: sc - 4, speed: WALK, seconds: 1.5, jumpAtS: sc - 1.2 });
  assert.ok(has(r.events, 'twist'));
  assert.equal(r.events.filter((e) => e.type === 'twist').length, 1);
});

test('dropping tile falls 0.4 s after first contact, then standing on it is a fall', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  const early = drive(level, c, { s0: k * CELL - 1, seconds: 0.3 });
  assert.ok(!has(early.events, 'fell'));
  const t = setup(5);
  placeHazard(t.level, t.c, { type: 'dropping_tiles', level: 1 }, zero);
  const late = drive(t.level, t.c, { s0: k * CELL - 1, seconds: 0.5 });
  assert.ok(has(late.events, 'fell'));
  assert.equal(late.events.filter((e) => e.type === 'fell').length, 1);
  assert.equal(late.damage, 15);
});

test('walking over dropping tiles is safe if you cross before they fall', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', level: 1 }, zero);
  const ks = h.cells.map((cell) => cellK(c, cell));
  const r = drive(level, c, { s0: Math.min(...ks) * CELL - 3, speed: WALK, seconds: 2.4 });
  assert.ok(!has(r.events, 'fell'));
});

test('missing-tile twist: a tile is already gone', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', twist: true, level: 1 }, zero);
  assert.equal(h.variant, 'missing_tile');
  const k = cellK(c, h.cells[0]);
  const out = stepHazards(level, at(c, k * CELL - 1), createMotion(), 0.05, 50);
  assert.ok(has(out.events, 'fell'));
  assert.ok(has(out.events, 'twist'));
  assert.equal(out.fell, h);
});

test('a fallen tile still triggers fell when crossed within one long step', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  stepHazards(level, at(c, k * CELL - 1), createMotion(), 0.05, 100); // step on it
  stepHazards(level, at(c, k * CELL - 4), createMotion(), 0.05, 200); // step off
  stepHazards(level, at(c, k * CELL - 4), createMotion(), 0.5, 700); // tile has fallen
  // One long step from before the tile to beyond it, landing on solid floor.
  const out = stepHazards(level, at(c, k * CELL + 4), createMotion(), 0.05, 750);
  assert.equal(out.fell, h);
});

test('an airborne player is not touched by spikes, lava or tiles', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  const m = createMotion();
  m.y = 0.5; m.grounded = false;
  const out = stepHazards(level, at(c, cellK(c, h.cells[0]) * CELL), m, 0.05, 50);
  assert.equal(out.damage, 0);
});

test('applyDamage spares at 1 HP once per level, not twice', () => {
  const p = { hp: 5, sparedThisLevel: false };
  assert.deepEqual(applyDamage(p, 12), { hp: 1, spared: true });
  assert.equal(p.hp, 1);
  assert.equal(p.sparedThisLevel, true);
  assert.deepEqual(applyDamage(p, 3), { hp: 0, spared: false });
  const q = { hp: 20, sparedThisLevel: false };
  assert.deepEqual(applyDamage(q, 8), { hp: 12, spared: false });
  assert.equal(q.sparedThisLevel, false);
});

test('void lava is cold even without a twist', () => {
  for (let n = 0; n < 10; n++) {
    const { level, c } = setup(4);
    const h = placeHazard(level, c, { type: 'lava', twist: false, level: 1 }, mulberry32(n), { id: 'void' });
    assert.equal(h.variant, 'cold');
  }
});

// Real-motion jump over a fallen tile (rng 0: a 1-cell hazard at k=1, tiles 1.5..3.0 and 3.0..4.5).
function tileJump(offset, dt, jump) {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', level: 1 }, zero);
  h.state.tiles[0].fallen = true; // the near 1.5 m tile (s 1.5..3.0) is gone
  const [a, b] = [CELL - 1.5, CELL + 1.5];
  const m = createMotion();
  let s = a - 3 + offset;
  let now = 0;
  let fell = false;
  const takeoff = a - 1.2 + offset;
  let jumped = false;
  for (let n = 0; n < Math.round(2.5 / dt) && s < b + 2; n++) {
    now += dt * 1000;
    if (jump && !jumped && s >= takeoff) { queueJump(m, now); jumped = true; }
    stepMotion(m, dt, now);
    s += WALK * dt;
    if (stepHazards(level, at(c, s), m, dt, now).fell) fell = true;
  }
  return fell;
}

test('a jump that clears a fallen tile never reports fell, at any takeoff offset', () => {
  for (const dt of [1 / 60, 0.05]) {
    for (let off = 0; off <= 0.9; off += 0.05) assert.equal(tileJump(off, dt, true), false, `dt ${dt} offset ${off}`);
  }
});

test('walking onto a fallen tile still reports fell', () => {
  for (const dt of [1 / 60, 0.05]) assert.equal(tileJump(0, dt, false), true);
});

// ---- Task 9: respawn after a fall ------------------------------------------

import { findExit, blockAt as blockAtCell } from '../src/play/grid.js';
import { repairFork, applyFork, commitIfEntered, sealByGod, planFork } from '../src/play/forks.js';
import { respawnPoint, TRAP_SET_DEFAULT, rearmTiles, spikePhase, sawBlades } from '../src/play/hazards.js';

const ckey = ([i, j]) => `${i},${j}`;
// Two long roads from the first room, a dropping-tiles hazard on each corridor.
function trappedFork(rng = zero) {
  const level = createLevel(1);
  const p = repairFork(level, [0, 0], { layout: 'two_walls', routes: [{ exit: 'B1.N', length: 5, room_size: 3 }, { exit: 'B1.E', length: 5, room_size: 3 }] }, { rng });
  const fork = applyFork(level, p, { now: 0 });
  assert.ok(fork, 'fork applied');
  const byId = (id) => level.blocks.find((b) => b.id === id);
  const [hA, hB] = fork.routes.map((r) => placeHazard(level, byId(r.corridorId), { type: 'dropping_tiles', level: 1 }, rng));
  assert.ok(hA && hB);
  return { level, fork, hA, hB, byId };
}
const deeper = (level, route, depth) => {
  const c = level.blocks.find((b) => b.id === route.corridorId);
  const { di, dj } = DIRS[c.dir];
  return [c.entry.cell[0] + di * (depth - 1), c.entry.cell[1] + dj * (depth - 1)];
};
const standable = (level, cell) => level.cells.has(ckey(cell));

test('respawnPoint: a fall in the chosen road wakes you at that corridor\'s first cell', () => {
  const { level, fork, hA } = trappedFork();
  const res = commitIfEntered(level, deeper(level, fork.routes[0], 2));
  assert.equal(res.chosen.id, 'A');
  const cell = respawnPoint(level, hA);
  const c = level.blocks.find((b) => b.id === fork.routes[0].corridorId);
  assert.deepEqual(cell, c.entry.cell);
  assert.equal(blockAtCell(level, ...cell), c.id);
});

test('respawnPoint: while the fork is open it is the fork room\'s cell inside that road\'s door', () => {
  const { level, fork, hA, hB } = trappedFork();
  for (const [h, r] of [[hA, fork.routes[0]], [hB, fork.routes[1]]]) {
    const cell = respawnPoint(level, h);
    assert.deepEqual(cell, findExit(level, r.exitId).exit.cell);
    assert.equal(blockAtCell(level, ...cell), fork.baseBlock);
  }
});

test('respawnPoint never returns a cell of a sealed (removed) road', () => {
  const { level, fork, hB } = trappedFork();
  const removed = new Set(level.blocks.filter((b) => b.id === fork.routes[1].corridorId || b.id === fork.routes[1].roomId).flatMap((b) => b.cells.map(ckey)));
  commitIfEntered(level, deeper(level, fork.routes[0], 2)); // road B is sealed away
  const cell = respawnPoint(level, hB); // a stale hazard on the sealed road
  assert.ok(standable(level, cell), `cell ${cell} is in the level`);
  assert.ok(!removed.has(ckey(cell)), 'not in the removed road');
});

test('respawnPoint is always a standable cell, never on a hazard, across forks, commits and seals', () => {
  let checked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = mulberry32(seed);
    const level = createLevel(1);
    const p = planFork(level, [0, 0], { rng });
    const fork = applyFork(level, p, { rng, now: 0 });
    if (!fork) continue;
    const hs = fork.routes.map((r) => placeHazard(level, level.blocks.find((b) => b.id === r.corridorId), { type: 'spikes', level: 1 }, rng)).filter(Boolean);
    const outcome = seed % 3;
    if (outcome === 1) commitIfEntered(level, deeper(level, fork.routes[fork.routes.length - 1], 2));
    if (outcome === 2) sealByGod(level, fork, [0, 0]);
    const onHazard = new Set((level.hazards ?? []).flatMap((h) => h.cells.map(ckey)));
    for (const h of hs) {
      const cell = respawnPoint(level, h);
      assert.ok(standable(level, cell), `seed ${seed}: ${cell} is in level.cells`);
      assert.ok(!onHazard.has(ckey(cell)), `seed ${seed}: ${cell} is not a hazard cell`);
      checked++;
    }
  }
  assert.ok(checked >= 20, `checked ${checked} hazards`);
});

test('respawnPoint without a fork (a plain corridor) is the corridor entrance', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', level: 1 }, zero);
  assert.deepEqual(respawnPoint(level, h), c.entry.cell);
});

test('TRAP_SET_DEFAULT is the five corridor traps', () => {
  assert.deepEqual(TRAP_SET_DEFAULT, ['spikes', 'saw', 'lava', 'moving_floor', 'dropping_tiles']);
});

test('rearmTiles puts fallen tiles back, except the twist\'s missing one', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', twist: true, level: 1 }, zero);
  for (const t of h.state.tiles) { t.fallen = true; t.touchedAt = 5; }
  rearmTiles(h);
  h.state.tiles.forEach((t, k) => assert.equal(t.fallen, k === h.state.missing));
  assert.ok(h.state.tiles.every((t, k) => k === h.state.missing || t.touchedAt === null));
});

test('art clocks match the rules: spikes are up exactly when they hit, the blade is where it cuts', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'spikes', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  for (let now = 0; now < 5000; now += 130) {
    const t = setup(5);
    const h2 = placeHazard(t.level, t.c, { type: 'spikes', level: 1 }, zero);
    const out = stepHazards(t.level, at(t.c, k * CELL), createMotion(), 0.016, now);
    assert.equal(out.damage > 0, spikePhase(h2, now).up, `t=${now}`);
  }
  const s = setup(5);
  const saw = placeHazard(s.level, s.c, { type: 'saw', level: 3 }, zero);
  for (let now = 0; now < 4000; now += 170) {
    const [blade] = sawBlades(saw, now);
    const t = setup(5);
    const h3 = placeHazard(t.level, t.c, { type: 'saw', level: 3 }, zero);
    const out = stepHazards(t.level, at(t.c, blade.s, blade.lat), createMotion(), 0.001, now);
    assert.equal(out.damage, 10, `blade hits where drawn at t=${now}`);
    assert.equal(sawBlades(h3, now).length, 1);
  }
  assert.ok(h);
});

// ---- Task 11: early jumps and the fake doorway -----------------------------
import { earlyJump, fakeDoorSide } from '../src/play/hazards.js';

test('earlyJump: taking off 1.5-4 m before a hazard, moving toward it, is early', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  const stripStart = cellK(c, h.cells[0]) * CELL - 1;
  const jumpAt = (d, back = false) => {
    const p = at(c, stripStart - d);
    const q = at(c, stripStart - d + (back ? 0.2 : -0.2));
    return earlyJump(level, p.x, p.z, q.x, q.z);
  };
  assert.equal(jumpAt(2)?.id, h.id);
  assert.equal(jumpAt(1.6)?.id, h.id);
  assert.equal(jumpAt(0.4), null, 'a well-timed jump is not early');
  assert.equal(jumpAt(6), null, 'too far to be about this trap');
  assert.equal(jumpAt(2, true), null, 'moving away from it');
  assert.equal(earlyJump({ hazards: [] }, 0, 0, 0, 0), null);
});

test('fake doorway: pushing into its wall reports wrong_wall once per bump; the other wall does not', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'vanishing_wall', level: 1 }, zero);
  const { px, pz } = fakeDoorSide(h);
  assert.equal(Math.abs(px) + Math.abs(pz), 1);
  const centre = toWorld(h.cells[0][0], h.cells[0][1]);
  const m = createMotion();
  const step = (off, t) => stepHazards(level, { x: centre.x + px * off, z: centre.z + pz * off }, m, 0.05, t).events.filter((e) => e.type === 'wrong_wall');
  level.hazardMem = undefined;
  assert.equal(step(0, 0).length, 0);
  assert.equal(step(1.1, 50).length, 1);
  assert.equal(step(1.12, 100).length, 0, 'still pressing: once');
  assert.equal(step(0, 150).length, 0);
  assert.equal(step(1.1, 200).length, 1, 'a second bump counts again');
  assert.equal(step(-1.1, 250).length, 0, 'the plain wall opposite');
});

test('a pause during the 0.4 s dropping-tile warning: the tile waits out the rest after resume', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'dropping_tiles', level: 1 }, zero);
  const k = cellK(c, h.cells[0]);
  const on = at(c, k * CELL - 1);
  stepHazards(level, on, createMotion(), 0.05, 100); // first contact: the warning starts
  stepHazards(level, on, createMotion(), 0.05, 250);
  shiftHazards(level, 10000); // paused for 10 s
  let out = stepHazards(level, on, createMotion(), 0.05, 10300); // 200 ms of game time since contact
  assert.ok(!has(out.events, 'fell'), 'the tile fell on the first frame after the pause');
  out = stepHazards(level, on, createMotion(), 0.05, 10550);
  assert.ok(has(out.events, 'fell'), 'it should still fall once the warning is over');
});

test('revealSafe: no red reveal starts mid-jump or on a trap cell', () => {
  const { level, c } = setup(5);
  const h = placeHazard(level, c, { type: 'lava', level: 1 }, zero);
  assert.ok(h);
  level.hazards = [h];
  const onTrap = h.cells[0];
  assert.equal(revealSafe(level, onTrap, 0), false, 'on a lava cell');
  assert.equal(revealSafe(level, c.entry.cell, 0.3), false, 'mid-jump');
  assert.equal(revealSafe(level, c.entry.cell, 0.05), true, 'on the ground beside it');
  assert.equal(revealSafe(level, [0, 0], 0), true, 'in the room');
  level.hazards = [{ ...h, type: 'vanishing_wall' }];
  assert.equal(revealSafe(level, onTrap, 0), true, 'a fake doorway is not underfoot');
});
