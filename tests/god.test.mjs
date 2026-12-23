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
  const layouts = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const plan = standIn(state, mulberry32(seed));
    const { layout, routes } = plan.fork;
    layouts.add(layout);
    assert.equal(plan.build.length, 0);
    assert.equal(routes.length, 2);
    assert.equal(wall(routes[0].exit), nearest.id, `first route on ${routes[0].exit}`);
    if (layout === 'side_by_side') assert.deepEqual(routes.map((r) => r.exit), [`${nearest.id}.L`, `${nearest.id}.R`]);
    else {
      assert.notEqual(wall(routes[1].exit), wall(routes[0].exit), 'second route on the same wall');
      assert.ok(state.open_exits.some((e) => e.id === routes[1].exit));
    }
    if (layout === 'one_hidden') assert.equal(routes.filter((r) => r.hidden).length, 1);
    else assert.ok(routes.every((r) => !r.hidden));
    for (const r of routes) {
      assert.ok(r.length >= 2 && r.length <= 5);
      assert.ok(r.room_size >= 3 && r.room_size <= 5);
    }
  }
  assert.equal(layouts.size, 3, `layouts seen: ${[...layouts]}`);
});

test('exits on the player\'s block come first, even when slightly farther', () => {
  const ex = (id, distance_m) => ({ id, facing: 'N', max_corridor: 5, max_room: 5, distance_m });
  const state = {
    open_exits: [ex('B3.E', 2), ex('B1.W', 4), ex('B1.N', 5)],
    blocks: [],
    alive: { white: 0, red: 0, fox: 0 },
    hp: 100,
    fork_open: false,
    player: { block: 'B1', near_exit: null },
    covenant: { must_open_way_up: false },
  };
  for (let seed = 1; seed <= 20; seed++) {
    const { fork } = standIn(state, mulberry32(seed));
    assert.equal(wall(fork.routes[0].exit), 'B1.W');
    if (fork.layout !== 'side_by_side') assert.equal(wall(fork.routes[1].exit), 'B1.N');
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

// ---- Task 9: the stand-in's traps -----------------------------------------
import { TRAP_SET_DEFAULT } from '../src/play/hazards.js';

const hazardsOf = (plan) => (plan.fork?.routes ?? []).filter((r) => r.hazard);

test('the stand-in puts at most one trap per road, from the trap set, with a sane twist and level', () => {
  const level = sample();
  for (let lvl = 1; lvl <= 12; lvl++) {
    for (let seed = 1; seed <= 30; seed++) {
      const plan = standIn(stateAt(level, toCell(0, 0), { level: lvl }), mulberry32(seed));
      for (const r of plan.fork?.routes ?? []) {
        if (!r.hazard) { assert.equal(r.hazard, null); continue; }
        assert.ok(!Array.isArray(r.hazard), 'one hazard, not a list');
        assert.ok(TRAP_SET_DEFAULT.includes(r.hazard.type), r.hazard.type);
        assert.equal(typeof r.hazard.twist, 'boolean');
        assert.equal(r.hazard.level, Math.min(3, 1 + Math.floor((lvl - 1) / 4)));
      }
    }
  }
});

test("the stand-in picks traps only from the theme's trap set", () => {
  const level = sample();
  const set = ['moving_floor', 'dropping_tiles'];
  const seen = new Set();
  for (let lvl = 1; lvl <= 12; lvl++) {
    for (let seed = 1; seed <= 30; seed++) {
      const plan = standIn(stateAt(level, toCell(0, 0), { level: lvl, theme: 'Flooded Halls', trap_set: set }), mulberry32(seed));
      for (const r of plan.fork?.routes ?? []) if (r.hazard) { assert.ok(set.includes(r.hazard.type), r.hazard.type); seen.add(r.hazard.type); }
    }
  }
  assert.deepEqual([...seen].sort(), [...set].sort());
});

test('below level 5 at most one road is trapped; from level 5 both roads may be', () => {
  const level = sample();
  let both = 0;
  let any = 0;
  for (let seed = 1; seed <= 60; seed++) {
    for (let lvl = 1; lvl <= 4; lvl++) {
      const n = hazardsOf(standIn(stateAt(level, toCell(0, 0), { level: lvl }), mulberry32(seed))).length;
      assert.ok(n <= 1, `level ${lvl} seed ${seed}: ${n} trapped roads`);
      any += n;
    }
    const plan = standIn(stateAt(level, toCell(0, 0), { level: 6 }), mulberry32(seed));
    if (plan.fork?.routes.length === 2 && hazardsOf(plan).length === 2) both++;
  }
  assert.ok(any > 0, 'traps do appear early');
  assert.ok(both > 0, 'on later levels both roads can be trapped');
});

test('the twist is a coin flip: both outcomes happen', () => {
  const level = sample();
  const twists = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    for (const r of hazardsOf(standIn(stateAt(level, toCell(0, 0), { level: 6 }), mulberry32(seed)))) twists.add(r.hazard.twist);
  }
  assert.deepEqual([...twists].sort(), [false, true]);
});

test('on levels 1-2 the way-up road is never trapped', () => {
  const level = sample();
  for (const lvl of [1, 2]) {
    for (let seed = 1; seed <= 60; seed++) {
      const state = stateAt(level, toCell(0, 0), { level: lvl, covenant: { must_open_way_up: true, kills_needed: 3, level_cleared: true }, way_up: null });
      const plan = standIn(state, mulberry32(seed));
      for (const r of plan.fork?.routes ?? []) if (r.way_up) assert.equal(r.hazard, null);
    }
  }
});

// ---- Task 11: habits, Lucifer's quips and the crack ------------------------
import { STAND_IN_QUIPS, crackFor, CRACK_LINES } from '../src/play/lucifer.js';

const QUIP_KEYS = ['took_road', 'burned', 'fell', 'cut', 'spiked', 'frozen', 'hesitating', 'ambushed', 'wrong_wall'];
const sideRoute = (plan, s) => plan.fork.routes.find((r) => r.exit.endsWith(`.${s}`));

test('habits: on a side-by-side fork the stand-in traps the side the player usually picks', () => {
  const level = sample();
  for (const [roads, fav, other] of [[{ left: 4, right: 0 }, 'L', 'R'], [{ left: 0, right: 4 }, 'R', 'L']]) {
    let seen = 0;
    for (const lvl of [1, 3, 6]) {
      for (let seed = 1; seed <= 60; seed++) {
        const state = stateAt(level, toCell(0, 0), { level: lvl, habits: { roads, nearer_road: 2, jumps_early: false } });
        const plan = standIn(state, mulberry32(seed));
        if (plan.fork?.layout !== 'side_by_side') continue;
        seen++;
        assert.ok(sideRoute(plan, fav).hazard, `level ${lvl} seed ${seed}: favoured side ${fav} untrapped`);
        if (lvl < 5) assert.equal(sideRoute(plan, other).hazard, null, `level ${lvl} seed ${seed}: other side trapped`);
      }
    }
    assert.ok(seen >= 10, `side-by-side forks seen: ${seen}`);
  }
});

test('the stand-in returns lucifer_quips: one question per key, from its pool', () => {
  const level = sample();
  for (const extra of [{}, { fork_open: true }]) {
    for (const seed of seeds) {
      const plan = standIn(stateAt(level, toCell(0, 0), extra), mulberry32(seed));
      assert.ok(plan.lucifer_quips && typeof plan.lucifer_quips === 'object');
      for (const k of QUIP_KEYS) {
        const q = plan.lucifer_quips[k];
        assert.equal(typeof q, 'string', k);
        assert.ok(q.endsWith('?'), `${k}: ${q}`);
        assert.ok(STAND_IN_QUIPS[k].includes(q), `${k}: ${q}`);
      }
    }
  }
});

test('crack_due: the stand-in asks the crack line on that look, and only then', () => {
  const level = sample();
  for (const seed of seeds) {
    assert.equal(standIn(stateAt(level, toCell(0, 0), { level: 4, crack_due: true }), mulberry32(seed)).lucifer_question, crackFor(4));
    assert.equal(standIn(stateAt(level, toCell(0, 0), { level: 8, crack_due: true, fork_open: true }), mulberry32(seed)).lucifer_question, crackFor(8));
    assert.ok(!CRACK_LINES.includes(standIn(stateAt(level, toCell(0, 0), { level: 4, crack_due: false }), mulberry32(seed)).lucifer_question));
    assert.ok(!CRACK_LINES.includes(standIn(stateAt(level, toCell(0, 0), { level: 5, crack_due: true }), mulberry32(seed)).lucifer_question));
  }
});

// ---- Task 18: more visible traps early, and hidden booby traps -------------
import { BOOBY_TYPES } from '../src/play/booby.js';

test('levels 1-4: every two-road fork traps exactly one road (never the way-up road on 1-2)', () => {
  const level = sample();
  let forks = 0;
  for (let lvl = 1; lvl <= 4; lvl++) {
    for (let seed = 1; seed <= 60; seed++) {
      for (const habit of [undefined, { roads: { left: 4, right: 0 } }]) {
        const plan = standIn(stateAt(level, toCell(0, 0), { level: lvl, habits: habit }), mulberry32(seed));
        if (plan.fork?.routes.length !== 2) continue;
        forks++;
        assert.equal(hazardsOf(plan).length, 1, `level ${lvl} seed ${seed}`);
        if (lvl <= 2) for (const r of plan.fork.routes) if (r.way_up) assert.equal(r.hazard, null);
      }
    }
  }
  assert.ok(forks > 100, `two-road forks seen: ${forks}`);
});

test('the stand-in hides a booby trap when it builds a fork, on a road, from the booby types', () => {
  const level = sample();
  const kinds = new Set();
  let forks = 0;
  for (let seed = 1; seed <= 80; seed++) {
    for (const lvl of [1, 2]) {
      const plan = standIn(stateAt(level, toCell(0, 0), { level: lvl, booby_budget: 1 }), mulberry32(seed));
      if (!plan.fork) { assert.equal(plan.booby ?? null, null); continue; }
      forks++;
      assert.ok(plan.booby, `level ${lvl} seed ${seed}: no booby`);
      assert.ok(BOOBY_TYPES.includes(plan.booby.type), plan.booby.type);
      assert.ok(plan.fork.routes.some((r) => r.id === plan.booby.where), plan.booby.where);
      assert.notEqual(plan.booby.type, 'decoy_up', 'no way up yet: no decoy');
      kinds.add(plan.booby.type);
    }
  }
  assert.ok(forks > 50);
  assert.ok(kinds.size >= 3, [...kinds].join());
});

test('the stand-in hides nothing with no budget left, and never in the start room on levels 1-2', () => {
  const level = sample();
  for (let seed = 1; seed <= 60; seed++) {
    assert.equal(standIn(stateAt(level, toCell(0, 0), { level: 3, booby_budget: 0 }), mulberry32(seed)).booby ?? null, null);
    for (const lvl of [1, 2]) {
      const plan = standIn(stateAt(level, toCell(0, 0), { level: lvl, booby_budget: 1, fork_open: true }), mulberry32(seed));
      assert.equal(plan.booby ?? null, null, `level ${lvl}: nothing while no space is built`);
    }
  }
});

test("the stand-in leans on the theme's favourite booby traps", () => {
  const level = sample();
  const count = (theme) => {
    const n = {};
    for (let seed = 1; seed <= 200; seed++) {
      const plan = standIn(stateAt(level, toCell(0, 0), { level: 3, booby_budget: 2, theme, way_up: { block: 'B3' } }), mulberry32(seed));
      if (plan.booby) n[plan.booby.type] = (n[plan.booby.type] ?? 0) + 1;
    }
    return n;
  };
  const voidN = count('Checkered Void');
  const foundry = count('Foundry');
  assert.ok((voidN.decoy_up ?? 0) + (voidN.spring ?? 0) > (voidN.darts ?? 0) + (voidN.ceiling_drop ?? 0), JSON.stringify(voidN));
  assert.ok((foundry.darts ?? 0) + (foundry.ceiling_drop ?? 0) > (foundry.decoy_up ?? 0) + (foundry.spring ?? 0), JSON.stringify(foundry));
});

test('askGod: a timeout that cannot be made (no AbortSignal.timeout) still answers with the stand-in', async () => {
  const { askGod } = await import('../src/play/god.js');
  const state = { level: 1, blocks: [{ id: 'B1', kind: 'room', size: 3 }], open_exits: [], alive: { white: 0, red: 0, fox: 0 }, covenant: {} };
  const plan = await askGod({ views: {}, state, history: [], live: true }, {
    fetchImpl: () => { throw new Error('should not be called'); },
    timeout: () => { throw new TypeError('AbortSignal.timeout is not a function'); },
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.source, 'stand-in');
});

test('timeoutSignal: falls back to an AbortController when AbortSignal.timeout is missing', async () => {
  const { timeoutSignal } = await import('../src/play/god.js');
  const had = AbortSignal.timeout;
  try {
    AbortSignal.timeout = undefined;
    const signal = timeoutSignal(5);
    assert.equal(signal.aborted, false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(signal.aborted, true);
  } finally {
    AbortSignal.timeout = had;
  }
});
