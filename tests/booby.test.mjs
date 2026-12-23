import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, buildRoute, applyBuild, toWorld, DIRS, CELL } from '../src/play/grid.js';
import { createMotion } from '../src/play/player.js';
import { placeHazard, applyDamage } from '../src/play/hazards.js';
import { hasWayForward } from '../src/play/forks.js';
import {
  BOOBY_TYPES, boobyCountFor, placeBooby, stepBooby, boobyTell, applySeal, removeBoobiesIn, boobiesNearWayUp, shiftBoobies,
} from '../src/play/booby.js';

function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ck = ([i, j]) => `${i},${j}`;
const LIMITS = { white: 3, red: 1, fox: 1 };
const NONE = { white: 0, red: 0, fox: 0 };

// B1 the first room, B2 a corridor north (length), B3 a room at its end.
function setup(length = 5, size = 4) {
  const level = createLevel(1);
  const r = buildRoute(level, 'B1.N', length, size);
  assert.ok(r.ok, r.note);
  level.hazards = [];
  level.boobies = [];
  return { level, c: r.corridor, room: r.room };
}

// Walk in a straight line from world point a to b at `speed`, stepping dt.
function walk(level, a, b, { speed = 4.4, dt = 0.05, now0 = 0, ctx = {}, hp = 100 } = {}) {
  const m = createMotion();
  const player = { x: a.x, z: a.z, hp, sparedThisLevel: false };
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(len / (speed * dt)));
  let now = now0;
  const total = { damage: 0, events: [], respawnAt: null, push: null, seal: null, wake: null };
  level.boobyMem = undefined;
  stepBooby(level, player, m, 0, now, ctx); // first sight: remembers where the player is
  for (let n = 1; n <= steps; n++) {
    now += dt * 1000;
    const u = Math.min(1, n / steps);
    player.x = a.x + (b.x - a.x) * u;
    player.z = a.z + (b.z - a.z) * u;
    const out = stepBooby(level, player, m, dt, now, { aliveCounts: NONE, limits: LIMITS, ...ctx });
    total.damage += out.damage;
    total.events.push(...out.events);
    total.respawnAt ??= out.respawnAt;
    if (out.push.x || out.push.z || out.push.y) total.push ??= out.push;
    total.seal ??= out.seal;
    total.wake ??= out.wake;
  }
  return { ...total, now, player };
}
// Points one cell either side of a trap cell along the corridor's direction.
function across(b, dir, before = 1.6, after = 1.6) {
  const { di, dj } = DIRS[dir];
  const c = toWorld(b.cell[0], b.cell[1]);
  return [{ x: c.x - di * before, z: c.z - dj * before }, { x: c.x + di * after, z: c.z + dj * after }];
}

test('boobyCountFor: one on levels 1-2, up to 2 on 3-4, up to 3 from 5', () => {
  assert.equal(boobyCountFor(1), 1);
  assert.equal(boobyCountFor(2), 1);
  assert.ok(boobyCountFor(3) >= 1 && boobyCountFor(3) <= 2);
  assert.ok(boobyCountFor(4) >= 1 && boobyCountFor(4) <= 2);
  assert.ok(boobyCountFor(5) >= 1 && boobyCountFor(5) <= 3);
  for (let n = 5; n <= 20; n++) assert.ok(boobyCountFor(n) <= 3);
});

test('over 100 seeds no booby lands on the way up or beside it, a door, a hazard, the spawn cell or a corridor end', () => {
  let placed = 0;
  const kinds = new Set();
  for (let seed = 1; seed <= 100; seed++) {
    const rng = mulberry32(seed);
    const level = createLevel(5);
    level.hazards = [];
    level.boobies = [];
    const a = buildRoute(level, 'B1.N', 3 + Math.floor(rng() * 3), 3 + Math.floor(rng() * 3));
    const b = buildRoute(level, 'B1.E', 3 + Math.floor(rng() * 3), 3 + Math.floor(rng() * 3));
    assert.ok(a.ok && b.ok);
    placeHazard(level, a.corridor, { type: 'spikes' }, rng);
    applyBuild(level, { op: 'way_up', block: rng() < 0.5 ? a.room.id : b.room.id });
    for (let k = 0; k < 6; k++) {
      const type = BOOBY_TYPES[Math.floor(rng() * BOOBY_TYPES.length)];
      const booby = placeBooby(level, { type, ignoreCap: true }, rng, null);
      if (booby) { placed++; kinds.add(booby.type); }
    }
    const wu = level.wayUp;
    const doors = new Set();
    for (const blk of level.blocks) {
      for (const e of blk.exits) doors.add(ck(e.cell));
      if (blk.entry) doors.add(ck(blk.entry.cell));
    }
    const hazardCells = new Set(level.hazards.flatMap((h) => h.cells.map(ck)));
    for (const bb of level.boobies) {
      const [i, j] = bb.cell;
      assert.ok(Math.max(Math.abs(i - wu.i), Math.abs(j - wu.j)) > 1, `seed ${seed}: ${bb.type} at the way up`);
      assert.ok(!doors.has(ck(bb.cell)), `seed ${seed}: ${bb.type} on a door`);
      assert.ok(!hazardCells.has(ck(bb.cell)), `seed ${seed}: ${bb.type} on a hazard`);
      assert.ok(!(i === 0 && j === 0), `seed ${seed}: ${bb.type} on the spawn cell`);
      const blk = level.blocks.find((x) => x.id === bb.blockId);
      assert.equal(level.cells.get(ck(bb.cell)), blk.id);
      if (blk.kind === 'corridor') {
        const k = Math.abs(i - blk.entry.cell[0]) + Math.abs(j - blk.entry.cell[1]);
        assert.ok(k > 0 && k < blk.length - 1, `seed ${seed}: ${bb.type} at corridor cell ${k} of ${blk.length}`);
      }
      if (bb.type === 'darts' || bb.type === 'ceiling_drop') assert.equal(blk.kind, 'corridor');
      if (bb.type === 'decoy_up') assert.notEqual(blk.id, wu.block);
    }
  }
  assert.ok(placed > 100, `placed ${placed}`);
  assert.equal(kinds.size, BOOBY_TYPES.length, [...kinds].join());
});

test('the count is capped per level unless asked to ignore it', () => {
  const { level, c } = setup(5);
  assert.ok(placeBooby(level, { type: 'spring', where: c.id }, mulberry32(1)));
  assert.equal(placeBooby(level, { type: 'trapdoor', where: c.id }, mulberry32(2)), null, 'level 1: one only');
});

test('a trapdoor fires once: 15 HP through applyDamage, a safe door cell, and the spare holds at 1 HP', () => {
  const { level, c } = setup(5);
  const b = placeBooby(level, { type: 'trapdoor', where: c.id }, mulberry32(3));
  assert.ok(b);
  const [from, to] = across(b, c.dir);
  const first = walk(level, from, to);
  assert.equal(first.damage, 15);
  assert.deepEqual(first.events.map((e) => [e.type, e.kind]), [['booby', 'trapdoor']]);
  assert.ok(first.respawnAt, 'the player wakes somewhere');
  const k = ck(first.respawnAt);
  assert.equal(level.cells.get(k), c.id, 'same block');
  assert.notEqual(k, ck(b.cell), 'not the trap');
  const ends = [c.entry.cell, [c.entry.cell[0] + DIRS[c.dir].di * (c.length - 1), c.entry.cell[1] + DIRS[c.dir].dj * (c.length - 1)]].map(ck);
  assert.ok(ends.includes(k), 'a door cell of the corridor');
  const player = { hp: 100, sparedThisLevel: false };
  applyDamage(player, first.damage);
  assert.equal(player.hp, 85);
  const again = walk(level, from, to, { now0: 10000 });
  assert.equal(again.damage, 0, 'fires once');
  assert.equal(again.events.length, 0);
  const low = { hp: 10, sparedThisLevel: false };
  assert.deepEqual(applyDamage(low, 15), { hp: 1, spared: true });
});

test('a trapdoor ignores a player in the air', () => {
  const { level, c } = setup(5);
  const b = placeBooby(level, { type: 'trapdoor', where: c.id }, mulberry32(3));
  const m = createMotion();
  m.y = 0.8;
  m.grounded = false;
  const centre = toWorld(...b.cell);
  stepBooby(level, { x: centre.x, z: centre.z + 2 }, m, 0, 0, {});
  const out = stepBooby(level, { x: centre.x, z: centre.z }, m, 0.05, 50, {});
  assert.equal(out.damage, 0);
});

test('a long frame cannot skip a trigger: dt 0.05 at 7 m/s, and one 2.4 m step', () => {
  for (const type of ['trapdoor', 'darts', 'spring', 'ceiling_drop']) {
    const { level, c } = setup(5);
    applyBuild(level, { op: 'way_up', block: 'B3' });
    const b = placeBooby(level, { type, where: c.id }, mulberry32(4));
    assert.ok(b, type);
    const [from, to] = across(b, c.dir, 1.6, 1.6);
    const out = walk(level, from, to, { speed: 7, dt: 0.05 });
    // Darts click on the plate and fly 0.25 s later: keep the clock running.
    if (type === 'darts') {
      const m = createMotion();
      const later = stepBooby(level, out.player, m, 0.05, out.now + 300, {});
      out.events.push(...later.events);
    }
    assert.ok(out.events.some((e) => e.type === 'booby' && e.kind === type), `${type} at 7 m/s`);

    const fresh = setup(5);
    applyBuild(fresh.level, { op: 'way_up', block: 'B3' });
    const bb = placeBooby(fresh.level, { type, where: fresh.c.id }, mulberry32(4));
    const [a2, b2] = across(bb, fresh.c.dir, 1.2, 1.2);
    const m = createMotion();
    fresh.level.boobyMem = undefined;
    stepBooby(fresh.level, { x: a2.x, z: a2.z }, m, 0, 0, {});
    const one = stepBooby(fresh.level, { x: b2.x, z: b2.z }, m, 0.05, 50, {});
    const events = [...one.events];
    if (type === 'darts') events.push(...stepBooby(fresh.level, { x: b2.x, z: b2.z }, m, 0.05, 400, {}).events);
    assert.ok(events.some((e) => e.kind === type), `${type} in one long step`);
  }
});

test('darts: a click, then 6 HP 0.25 s later if still in the lane; re-armed after 4 s', () => {
  const { level, c } = setup(5);
  const b = placeBooby(level, { type: 'darts', where: c.id }, mulberry32(5));
  assert.ok(b);
  const m = createMotion();
  const centre = toWorld(...b.cell);
  const { di, dj } = DIRS[c.dir];
  const p = { x: centre.x - di * 2, z: centre.z - dj * 2 };
  stepBooby(level, p, m, 0, 0, {});
  const step = (x, z, now) => stepBooby(level, { x, z }, m, 0.05, now, {});
  let out = step(centre.x, centre.z, 50); // on the plate
  assert.equal(out.damage, 0, 'nothing yet: a click');
  out = step(centre.x, centre.z, 200);
  assert.equal(out.damage, 0);
  out = step(centre.x, centre.z, 320);
  assert.equal(out.damage, 6);
  assert.equal(out.events[0].kind, 'darts');
  assert.ok(!out.events[0].repeat);
  // Off the plate and back on before the re-arm: nothing.
  step(centre.x - di * 2, centre.z - dj * 2, 1000);
  out = step(centre.x, centre.z, 2000);
  assert.equal(step(centre.x, centre.z, 2400).damage, 0);
  // After 4 s it bites again (and says so only as a repeat).
  step(centre.x - di * 2, centre.z - dj * 2, 5000);
  step(centre.x, centre.z, 5100);
  out = step(centre.x, centre.z, 5400);
  assert.equal(out.damage, 6);
  assert.ok(out.events[0].repeat);
  // Dodged: moving well clear of the lane before the darts fly.
  step(centre.x - di * 2, centre.z - dj * 2, 10000);
  step(centre.x, centre.z, 10050);
  out = step(centre.x + di * 2.5, centre.z + dj * 2.5, 10350);
  assert.equal(out.damage, 0, 'dodged by moving on');
});

test('a spring throws the player 2.5 m back the way they came, with a hop and no damage', () => {
  const { level, c } = setup(5);
  const b = placeBooby(level, { type: 'spring', where: c.id }, mulberry32(6));
  assert.ok(b);
  const [from, to] = across(b, c.dir);
  const out = walk(level, from, to);
  assert.equal(out.damage, 0);
  assert.ok(out.push, 'a push');
  const { di, dj } = DIRS[c.dir];
  assert.ok(Math.abs(Math.hypot(out.push.x, out.push.z) - 2.5) < 1e-9);
  // Opposite to travel (travel is +dir here).
  assert.ok(Math.abs(out.push.x + di * 2.5) < 1e-9 && Math.abs(out.push.z + dj * 2.5) < 1e-9, JSON.stringify(out.push));
  assert.ok(out.push.y > 0, 'a hop');
  // Walking the other way, it throws the other way.
  const other = setup(5);
  const b2 = placeBooby(other.level, { type: 'spring', where: other.c.id }, mulberry32(6));
  const [f2, t2] = across(b2, other.c.dir);
  const back = walk(other.level, t2, f2);
  assert.ok(Math.abs(back.push.x - di * 2.5) < 1e-9 && Math.abs(back.push.z - dj * 2.5) < 1e-9);
});

test('a ceiling drop is never placed with the way up behind it, or with no way forward', () => {
  // Way up behind: in the first room.
  const behind = setup(5);
  behind.level.wayUp = { block: 'B1', i: 1, j: 1 };
  assert.equal(placeBooby(behind.level, { type: 'ceiling_drop', where: behind.c.id }, mulberry32(7)), null);
  // A dead-end corridor: nothing past it.
  const level = createLevel(1);
  level.hazards = [];
  level.boobies = [];
  const dead = applyBuild(level, { op: 'corridor', exit: 'B1.N', length: 5, dead_end: true });
  assert.ok(dead.ok);
  assert.equal(placeBooby(level, { type: 'ceiling_drop', where: dead.block.id }, mulberry32(7)), null);
  // Way up ahead: placed, on the corridor's second cell, sealing its entrance.
  const ahead = setup(5);
  applyBuild(ahead.level, { op: 'way_up', block: 'B3' });
  const b = placeBooby(ahead.level, { type: 'ceiling_drop', where: ahead.c.id }, mulberry32(7));
  assert.ok(b);
  assert.equal(b.exitId, 'B1.N');
  const k = Math.abs(b.cell[0] - ahead.c.entry.cell[0]) + Math.abs(b.cell[1] - ahead.c.entry.cell[1]);
  assert.equal(k, 1);
});

test('a ceiling drop seals the entrance behind the player, never onto them, and the way forward holds', () => {
  const { level, c } = setup(5);
  applyBuild(level, { op: 'way_up', block: 'B3' });
  const b = placeBooby(level, { type: 'ceiling_drop', where: c.id }, mulberry32(8));
  const [from, to] = across(b, c.dir, 1.6, 1.6);
  const out = walk(level, from, to);
  assert.deepEqual(out.seal, { exitId: 'B1.N' });
  // The player is past the trigger, well clear of the doorway it slams.
  const door = toWorld(...c.entry.cell);
  const { di, dj } = DIRS[c.dir];
  const edge = { x: door.x - di * CELL / 2, z: door.z - dj * CELL / 2 };
  assert.ok(Math.hypot(out.player.x - edge.x, out.player.z - edge.z) > 3);
  applySeal(level, 'B1.N');
  const cell = [b.cell[0], b.cell[1]];
  assert.ok(hasWayForward(level, cell));
  assert.equal(level.blocks.find((x) => x.id === 'B1').exits.find((e) => e.id === 'B1.N').state, 'sealed');
  // Walking back across the trigger later does nothing.
  assert.equal(walk(level, to, from).seal, null);
});

test('a ceiling drop holds its fire if the way up has since appeared behind it', () => {
  const { level, c } = setup(5);
  applyBuild(level, { op: 'way_up', block: 'B3' });
  const b = placeBooby(level, { type: 'ceiling_drop', where: c.id }, mulberry32(8));
  level.wayUp = { block: 'B1', i: 1, j: 1 };
  const [from, to] = across(b, c.dir, 1.6, 1.6);
  assert.equal(walk(level, from, to).seal, null);
});

test('a decoy needs a real, reachable way up elsewhere; with full limits it only taunts', () => {
  const none = setup(4, 5);
  assert.equal(placeBooby(none.level, { type: 'decoy_up', where: none.room.id }, mulberry32(9)), null, 'no way up yet');
  const { level, room } = setup(4, 5);
  const side = buildRoute(level, 'B1.E', 3, 4);
  applyBuild(level, { op: 'way_up', block: side.room.id });
  assert.equal(placeBooby(level, { type: 'decoy_up', where: side.room.id }, mulberry32(9)), null, 'not in the way up\'s room');
  const b = placeBooby(level, { type: 'decoy_up', where: room.id }, mulberry32(9));
  assert.ok(b);
  assert.deepEqual(b.cell, [room.i0 + Math.floor(room.w / 2), room.j0 + Math.floor(room.h / 2)]);
  const centre = toWorld(...b.cell);
  const from = { x: centre.x, z: centre.z + 4 };
  const full = walk(level, from, centre, { ctx: { aliveCounts: { white: 3, red: 1, fox: 0 }, limits: LIMITS } });
  assert.equal(full.wake, null);
  assert.deepEqual(full.events.map((e) => e.kind), ['decoy_up']);
  for (const [alive, want] of [[{ white: 0, red: 0 }, 'red'], [{ white: 1, red: 1 }, 'white']]) {
    const s = setup(4, 5);
    const sr = buildRoute(s.level, 'B1.E', 3, 4);
    applyBuild(s.level, { op: 'way_up', block: sr.room.id });
    const d = placeBooby(s.level, { type: 'decoy_up', where: s.room.id }, mulberry32(9));
    const cc = toWorld(...d.cell);
    const out = walk(s.level, { x: cc.x, z: cc.z + 4 }, cc, { ctx: { aliveCounts: alive, limits: LIMITS } });
    assert.deepEqual(out.wake, { type: want });
  }
});

test('boobyTell: only once that kind has fired this run', () => {
  assert.equal(boobyTell('trapdoor', new Set()), false);
  assert.equal(boobyTell('trapdoor', new Set(['trapdoor'])), true);
  assert.equal(boobyTell('darts', new Set(['trapdoor'])), false);
  assert.equal(boobyTell('spring', ['spring']), true);
  assert.equal(boobyTell('spring', null), false);
});

test('removed blocks take their boobies; a way up arriving beside one evicts it', () => {
  const { level, c, room } = setup(5, 5);
  const b = placeBooby(level, { type: 'spring', where: c.id, ignoreCap: true }, mulberry32(10));
  assert.ok(b);
  assert.deepEqual(removeBoobiesIn(level, [c.id]).map((x) => x.id), [b.id]);
  assert.equal(level.boobies.length, 0);
  const s = placeBooby(level, { type: 'trapdoor', where: room.id, ignoreCap: true }, mulberry32(11));
  assert.ok(s);
  level.wayUp = { block: room.id, i: s.cell[0] + 1, j: s.cell[1] };
  assert.deepEqual(boobiesNearWayUp(level).map((x) => x.id), [s.id]);
});

test('darts: standing still on the plate after a volley brings no second one', () => {
  const { level, c } = setup(5);
  const b = placeBooby(level, { type: 'darts', where: c.id }, mulberry32(5));
  const m = createMotion();
  const centre = toWorld(...b.cell);
  const { di, dj } = DIRS[c.dir];
  stepBooby(level, { x: centre.x - di * 2, z: centre.z - dj * 2 }, m, 0, 0, {});
  let total = 0;
  for (let now = 50; now <= 12000; now += 50) total += stepBooby(level, { x: centre.x, z: centre.z }, m, 0.05, now, {}).damage;
  assert.equal(total, 6, 'one volley for one step onto the plate');
});

// ---- Fix round 1 --------------------------------------------------------------

test('avoid: nothing is laid on or beside the cells to avoid (the player standing in the room)', () => {
  let placed = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { level, room } = setup(5, 5);
    const at = [room.i0 + 1, room.j0 + 3];
    const type = ['trapdoor', 'spring'][seed % 2];
    const b = placeBooby(level, { type, where: room.id, ignoreCap: true, avoid: [at] }, mulberry32(seed));
    if (!b) continue;
    placed++;
    assert.ok(Math.max(Math.abs(b.cell[0] - at[0]), Math.abs(b.cell[1] - at[1])) > 1, `seed ${seed}: ${type} at ${b.cell} beside ${at}`);
  }
  assert.ok(placed > 30, `placed ${placed}`);
});

test('avoid: a decoy is not laid within reach of the player either', () => {
  const { level, room } = setup(5, 5);
  applyBuild(level, { op: 'way_up', block: 'B1' });
  const centre = [room.i0 + 2, room.j0 + 2];
  assert.equal(placeBooby(level, { type: 'decoy_up', where: room.id, ignoreCap: true, avoid: [centre] }, mulberry32(3)), null);
  assert.ok(placeBooby(level, { type: 'decoy_up', where: room.id, ignoreCap: true }, mulberry32(3)));
});

test('a spring is never laid beside a hazard cell, so it cannot throw the player into one', () => {
  let placed = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const rng = mulberry32(seed);
    const { level, c } = setup(7, 4);
    placeHazard(level, c, { type: seed % 2 ? 'lava' : 'spikes' }, rng);
    const b = placeBooby(level, { type: 'spring', where: c.id, ignoreCap: true }, rng);
    if (!b) continue;
    placed++;
    for (const h of level.hazards) for (const hc of h.cells) {
      assert.ok(Math.max(Math.abs(b.cell[0] - hc[0]), Math.abs(b.cell[1] - hc[1])) > 1, `seed ${seed}: spring at ${b.cell} beside hazard ${hc}`);
    }
  }
  assert.ok(placed > 10, `placed ${placed}`);
});

test('a ceiling drop seals the doorway that leads in when it fires, not a stale saved id', () => {
  const { level, c } = setup(5);
  applyBuild(level, { op: 'way_up', block: 'B3' });
  const b = placeBooby(level, { type: 'ceiling_drop', where: c.id }, mulberry32(8));
  b.exitId = 'B1.gone'; // the saved id went stale (e.g. the wall was rebuilt)
  const [from, to] = across(b, c.dir, 1.6, 1.6);
  assert.deepEqual(walk(level, from, to).seal, { exitId: 'B1.N' });
});

test('darts: a pause between the click and the volley keeps the 0.25 s warning', () => {
  const { level, c } = setup(5);
  const b = placeBooby(level, { type: 'darts', where: c.id }, mulberry32(5));
  const m = createMotion();
  const centre = toWorld(...b.cell);
  const { di, dj } = DIRS[c.dir];
  stepBooby(level, { x: centre.x - di * 2, z: centre.z - dj * 2 }, m, 0, 0, {});
  const step = (now) => stepBooby(level, { x: centre.x, z: centre.z }, m, 0.05, now, {});
  assert.equal(step(50).damage, 0, 'the click');
  shiftBoobies(level, 10000); // paused for 10 s
  assert.equal(step(10150).damage, 0, 'the darts flew on the first frame after the pause');
  assert.equal(step(10320).damage, 6, 'the volley still comes when the warning is over');
});

test('shiftBoobies moves a fired trap and a re-arm on by the pause', () => {
  const level = { boobies: [{ state: { fired: true, firedAt: 500, armedAt: 0 } }, { state: { fired: false, armedAt: 4300, clickAt: null } }] };
  shiftBoobies(level, 1000);
  assert.equal(level.boobies[0].state.firedAt, 1500);
  assert.equal(level.boobies[0].state.armedAt, 0, 'never armed: left alone');
  assert.equal(level.boobies[1].state.armedAt, 5300);
  assert.equal(level.boobies[1].state.clickAt, null);
});
