// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, applyBuild, toCell, describe, blockAt } from '../src/play/grid.js';
import { standIn } from '../src/play/god.js';

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// B1 room at the origin, B2 corridor east (4), B3 room 4x4, B4 corridor north (3).
function sample() {
  const level = createLevel(1);
  applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  applyBuild(level, { op: 'room', exit: 'prev', size: 4 }, null);
  applyBuild(level, { op: 'corridor', exit: 'B1.N', length: 3 }, null);
  return level;
}

function stateAt(level, cell, extra = {}) {
  return {
    ...describe(level, {}, cell),
    alive: { white: 0, red: 0, fox: 0 },
    hp: 100,
    fork_open: false,
    player: { block: blockAt(level, ...cell), near_exit: null },
    covenant: { must_open_way_up: false },
    ...extra,
  };
}

const wall = (id) => id.replace(/\.[LR]$/, '');
const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

test('the stand-in forks from the nearest exits', () => {
  const level = sample();
  const state = stateAt(level, toCell(0, -9)); // player in the north corridor
  const nearest = [...state.open_exits].filter((e) => e.max_corridor >= 2).sort((a, b) => a.distance_m - b.distance_m)[0];
  for (const seed of seeds) {
    const plan = standIn(state, mulberry32(seed));
    assert.ok(plan.fork, 'no fork');
    assert.equal(plan.build.length, 0);
    assert.ok(plan.fork.routes.length === 2);
    assert.ok(plan.fork.routes.every((r) => wall(r.exit) === wall(nearest.id) || state.open_exits.some((e) => e.id === r.exit)), `routes ${plan.fork.routes.map((r) => r.exit)}`);
    assert.ok(plan.fork.routes.some((r) => wall(r.exit) === wall(nearest.id)), 'nearest exit unused');
    for (const r of plan.fork.routes) {
      assert.ok(r.length >= 2 && r.length <= 5);
      assert.ok(r.room_size >= 3 && r.room_size <= 5);
    }
    if (plan.fork.layout === 'one_hidden') assert.equal(plan.fork.routes.filter((r) => r.hidden).length, 1);
    if (plan.fork.layout === 'side_by_side') assert.deepEqual(plan.fork.routes.map((r) => r.exit), [`${nearest.id}.L`, `${nearest.id}.R`]);
  }
});

test('the stand-in sends angels to the player\'s block, not a random old room', () => {
  const level = sample();
  const state = stateAt(level, toCell(0, 0));
  for (const seed of seeds) {
    const plan = standIn(state, mulberry32(seed));
    assert.ok(plan.spawns.length > 0);
    for (const s of plan.spawns) assert.equal(s.block, 'B1');
  }
});

test('while a fork is open the stand-in builds nothing but may still spawn', () => {
  const level = sample();
  const state = stateAt(level, toCell(0, 0), { fork_open: true });
  const plan = standIn(state, mulberry32(3));
  assert.equal(plan.fork, null);
  assert.deepEqual(plan.build, []);
  assert.ok(plan.spawns.length > 0);
  assert.ok(plan.spawns.every((s) => s.block === 'B1'));
});

test('once the Covenant demands it the fork has exactly one way-up route', () => {
  const level = sample();
  const state = stateAt(level, toCell(0, 0), { covenant: { must_open_way_up: true, kills_needed: 3, level_cleared: true }, way_up: null });
  for (const seed of seeds) {
    const plan = standIn(state, mulberry32(seed));
    assert.ok(plan.fork);
    assert.equal(plan.fork.routes.length, 1);
    assert.equal(plan.fork.routes[0].way_up, true);
    assert.deepEqual(plan.fork.routes[0].waiting, []);
  }
});

test('waiting enemies and spawns together respect the alive limits', () => {
  const level = sample();
  const cases = [
    { white: 0, red: 0, fox: 0 },
    { white: 2, red: 0, fox: 0 },
    { white: 1, red: 1, fox: 0 },
    { white: 0, red: 0, fox: 1 },
    { white: 3, red: 1, fox: 1 },
  ];
  const limits = { white: 3, red: 1, fox: 1 };
  for (const alive of cases) {
    for (const seed of seeds) {
      for (const extra of [{}, { hp: 30 }, { kills_level: 5 }]) {
        const plan = standIn(stateAt(level, toCell(0, 0), { alive, ...extra }), mulberry32(seed));
        const planned = { white: 0, red: 0, fox: 0 };
        for (const s of plan.spawns) planned[s.enemy]++;
        for (const r of plan.fork?.routes ?? []) for (const w of r.waiting) planned[w.enemy] += w.count;
        for (const k of Object.keys(limits)) assert.ok(alive[k] + planned[k] <= limits[k], `${k}: ${alive[k]} alive + ${planned[k]} planned`);
      }
    }
  }
});
