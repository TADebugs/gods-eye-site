import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, findExit, openExits, pathDistances, blockAt, splitWall, routeRects, rectFree, DIRS } from '../src/play/grid.js';
import {
  pickLayout, planFork, repairFork, applyFork, routeAt, commitIfEntered, sealByGod,
  hasWayForward, placeWayUpOnFork, relocateWayUp, placeWayUpHere, scheduleForLevel, unfoundBlocks,
} from '../src/play/forks.js';

// Small seeded PRNG so every run is the same.
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const block = (level, id) => level.blocks.find((b) => b.id === id);
const centre = (level, id) => { const b = block(level, id); return [b.i0 + Math.floor(b.w / 2), b.j0 + Math.floor(b.h / 2)]; };
const reachable = (level, from, [i, j]) => pathDistances(level, from).has(`${i},${j}`);
function cellAtDepth(level, route, depth) {
  const c = block(level, route.corridorId);
  const { di, dj } = DIRS[c.dir];
  return [c.entry.cell[0] + di * (depth - 1), c.entry.cell[1] + dj * (depth - 1)];
}
// What the planner's lookahead promises: the room has a potential exit a whole
// road (corridor 2-5, room 3-5) fits through. Stricter than hasWayForward,
// which counts spare exits anywhere in the level.
const roomLeadsOn = (level, roomId) => block(level, roomId).exits.some((e) => e.state === 'potential'
  && [2, 3, 4, 5].some((l) => [3, 4, 5].some((s) => {
    const r = routeRects(e, l, s);
    return [r.corridor, r.room].every((x) => rectFree(level, x.i0, x.j0, x.w, x.h));
  })));
const sealOthers = (level, keep) => {
  for (const e of block(level, 'B1').exits) if (!keep.includes(e.id)) e.state = 'sealed';
};

test('pickLayout weights 40/40/20', () => {
  assert.equal(pickLayout(() => 0), 'side_by_side');
  assert.equal(pickLayout(() => 0.39), 'side_by_side');
  assert.equal(pickLayout(() => 0.4), 'two_walls');
  assert.equal(pickLayout(() => 0.79), 'two_walls');
  assert.equal(pickLayout(() => 0.8), 'one_hidden');
  assert.equal(pickLayout(() => 0.999), 'one_hidden');
});

test('planFork from B1 picks the two nearest exits on two walls', () => {
  const level = createLevel(1);
  const plan = planFork(level, [1, -1], { layout: 'two_walls', rng: mulberry32(1) });
  assert.equal(plan.layout, 'two_walls');
  assert.equal(plan.routes.length, 2);
  assert.deepEqual(plan.routes.map((r) => r.exitId).sort(), ['B1.E', 'B1.N']);
  assert.deepEqual(plan.routes.map((r) => r.id), ['A', 'B']);
  assert.ok(plan.routes.every((r) => r.hidden === false));
});

test('planFork side_by_side uses one wall\'s L and R', () => {
  const level = createLevel(1);
  const plan = planFork(level, [1, -1], { layout: 'side_by_side', rng: mulberry32(2) });
  assert.equal(plan.layout, 'side_by_side');
  const ids = plan.routes.map((r) => r.exitId).sort();
  const m = /^B1\.([NESW])\.L$/.exec(ids[0]);
  assert.ok(m, ids.join());
  assert.equal(ids[1], `B1.${m[1]}.R`);
  // planning does not touch the level
  assert.ok(findExit(level, `B1.${m[1]}`));
});

test('planFork one_hidden marks exactly one route hidden, on two different walls', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const level = createLevel(1);
    const plan = planFork(level, [0, 0], { layout: 'one_hidden', rng: mulberry32(seed) });
    assert.equal(plan.layout, 'one_hidden');
    assert.equal(plan.routes.filter((r) => r.hidden).length, 1);
    const dirs = plan.routes.map((r) => findExit(level, r.exitId).exit.dir);
    assert.notEqual(dirs[0], dirs[1]);
    const fork = applyFork(level, plan);
    const hiddenRoute = fork.routes.find((r) => r.hidden);
    assert.equal(findExit(level, hiddenRoute.exitId).exit.hidden, true);
  }
});

test('prefer (God-named exits) wins when valid', () => {
  const level = createLevel(1);
  const plan = planFork(level, [1, -1], { layout: 'two_walls', rng: mulberry32(3), prefer: ['B1.W', 'B1.S'] });
  assert.deepEqual(plan.routes.map((r) => r.exitId), ['B1.W', 'B1.S']);
});

test('applyFork: corridors 2-5, rooms 3-5, both routes end in rooms; fork stored and open', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = mulberry32(seed);
    const level = createLevel(1);
    const fork = applyFork(level, planFork(level, [0, 0], { rng }), { rng });
    assert.ok(fork);
    assert.equal(fork.state, 'open');
    assert.equal(fork.baseBlock, 'B1');
    assert.equal(level.openFork, fork);
    assert.deepEqual(level.forks, [fork]);
    assert.equal(typeof fork.openedAt, 'number');
    for (const r of fork.routes) {
      const c = block(level, r.corridorId);
      const room = block(level, r.roomId);
      assert.equal(c.kind, 'corridor');
      assert.ok(c.length >= 2 && c.length <= 5, `corridor ${c.length}`);
      assert.equal(room.kind, 'room');
      assert.ok(room.size >= 3 && room.size <= 5, `room ${room.size}`);
      assert.equal(findExit(level, r.exitId).exit.forkRoute, r.id);
      assert.ok(reachable(level, [0, 0], centre(level, r.roomId)));
      assert.ok(room.exits.length === 3 && room.exits.every((e) => e.state === 'potential'));
    }
  }
});

test('only one open fork at a time', () => {
  const level = createLevel(1);
  const rng = mulberry32(4);
  assert.ok(applyFork(level, planFork(level, [0, 0], { rng })));
  const next = planFork(level, [0, 0], { rng });
  assert.equal(applyFork(level, next), null);
  assert.equal(level.forks.length, 1);
});

test('applyFork refuses an invalid plan and changes nothing', () => {
  const level = createLevel(1);
  const cells = level.cells.size;
  assert.equal(applyFork(level, null), null);
  assert.equal(applyFork(level, { layout: 'two_walls', routes: [{ id: 'A', exitId: 'B9.X', length: 3, roomSize: 3 }] }), null);
  assert.equal(applyFork(level, { layout: 'two_walls', routes: [{ id: 'A', exitId: 'B1.N', length: 3, roomSize: 3 }, { id: 'B', exitId: 'B1.N', length: 3, roomSize: 3 }] }), null);
  assert.equal(level.cells.size, cells);
  assert.equal(level.openFork, null);
});

test('routeAt gives 1-based depth into the corridor', () => {
  const level = createLevel(1);
  const fork = applyFork(level, planFork(level, [0, 0], { layout: 'two_walls', rng: mulberry32(5) }));
  const [a] = fork.routes;
  assert.equal(routeAt(level, fork, [0, 0]), null);
  assert.deepEqual(routeAt(level, fork, cellAtDepth(level, a, 1)), { route: a, depth: 1 });
  assert.deepEqual(routeAt(level, fork, cellAtDepth(level, a, 2)), { route: a, depth: 2 });
});

test('commitIfEntered: depth 1 does nothing; depth 2 in A seals B and removes its blocks', () => {
  const level = createLevel(1);
  const fork = applyFork(level, planFork(level, [0, 0], { layout: 'two_walls', rng: mulberry32(6) }));
  const [a, b] = fork.routes;
  assert.equal(commitIfEntered(level, cellAtDepth(level, a, 1)), null);
  assert.equal(level.openFork, fork);
  const res = commitIfEntered(level, cellAtDepth(level, a, 2));
  assert.equal(res.fork, fork);
  assert.equal(res.chosen, a);
  assert.deepEqual(res.sealed, { exitId: b.exitId, removedIds: [b.corridorId, b.roomId] });
  assert.equal(res.wayUpMoved, false);
  assert.equal(fork.state, 'committed');
  assert.equal(level.openFork, null);
  assert.equal(block(level, b.corridorId), undefined);
  assert.equal(block(level, b.roomId), undefined);
  assert.ok(block(level, a.roomId));
  const sealed = findExit(level, b.exitId).exit;
  assert.equal(sealed.state, 'sealed');
  assert.equal(sealed.forkRoute, null);
  assert.equal(openExits(level).some((e) => e.id === b.exitId), false);
  assert.equal(commitIfEntered(level, cellAtDepth(level, a, 2)), null); // nothing open any more
});

test('sealByGod never seals the route the player stands in', () => {
  const level = createLevel(1);
  const fork = applyFork(level, planFork(level, [0, 0], { layout: 'two_walls', rng: mulberry32(7) }));
  const [a, b] = fork.routes;
  const res = sealByGod(level, fork, cellAtDepth(level, b, 1));
  assert.equal(res.chosen, b);
  assert.equal(res.sealed.exitId, a.exitId);
  assert.equal(fork.state, 'sealed_by_god');
  assert.ok(block(level, b.corridorId));
  assert.equal(block(level, a.corridorId), undefined);
  assert.equal(sealByGod(level, fork, [0, 0]), null); // already settled
});

test('sealByGod with the player in neither route seals the farther one', () => {
  const level = createLevel(1);
  const fork = applyFork(level, planFork(level, [1, -1], { layout: 'two_walls', rng: mulberry32(8), prefer: ['B1.N', 'B1.S'] }));
  const [a, b] = fork.routes; // A = B1.N (near the player), B = B1.S (far)
  assert.equal(a.exitId, 'B1.N');
  const res = sealByGod(level, fork, [0, -1]);
  assert.equal(res.chosen, a);
  assert.equal(res.sealed.exitId, b.exitId);
});

test('the way up behind B is sealed away when the player commits to A, then placed on the next fork', () => {
  const level = createLevel(1);
  const rng = mulberry32(9);
  const fork = applyFork(level, planFork(level, [0, 0], { layout: 'two_walls', rng }), { rng });
  const [a, b] = fork.routes;
  assert.equal(placeWayUpOnFork(level, fork, () => 0.99), 'B');
  assert.equal(level.wayUp.block, b.roomId);
  const player = cellAtDepth(level, a, 2);
  const res = commitIfEntered(level, player);
  assert.equal(res.wayUpMoved, true);
  assert.equal(level.wayUp, null);
  assert.equal(level.wayUpOwed, true);
  // The next fork carries it, behind one of its roads, reachable on foot.
  const here = centre(level, a.roomId);
  const next = applyFork(level, planFork(level, here, { rng }), { rng });
  assert.ok(next);
  assert.equal(level.wayUpOwed, false);
  assert.ok(next.routes.some((r) => r.roomId === level.wayUp.block));
  assert.ok(reachable(level, here, [level.wayUp.i, level.wayUp.j]));
});

test('the way up behind the chosen road stays put', () => {
  const level = createLevel(1);
  const fork = applyFork(level, planFork(level, [0, 0], { layout: 'two_walls', rng: mulberry32(10) }));
  const [a] = fork.routes;
  assert.equal(placeWayUpOnFork(level, fork, () => 0), 'A');
  const res = commitIfEntered(level, cellAtDepth(level, a, 2));
  assert.equal(res.wayUpMoved, false);
  assert.equal(level.wayUp.block, a.roomId);
});

test('relocateWayUp owes the way up; placeWayUpHere puts it in the player\'s room', () => {
  const level = createLevel(1);
  level.wayUp = { block: 'B1', i: 0, j: 0 };
  relocateWayUp(level);
  assert.equal(level.wayUp, null);
  assert.equal(level.wayUpOwed, true);
  const w = placeWayUpHere(level, [1, 1]);
  assert.deepEqual(w, { block: 'B1', i: 0, j: 0 });
  assert.equal(level.wayUpOwed, false);
});

test('hasWayForward: true with a buildable exit or a reachable way up, false when walled in', () => {
  const level = createLevel(1);
  assert.equal(hasWayForward(level, [0, 0]), true);
  sealOthers(level, []);
  assert.equal(hasWayForward(level, [0, 0]), false);
  level.wayUp = { block: 'B1', i: 0, j: 0 };
  assert.equal(hasWayForward(level, [0, 0]), true);
});

test('a single exit with space gives a forced road; none gives null', () => {
  const level = createLevel(1);
  splitWall(level, 'B1', 'N');
  sealOthers(level, ['B1.N.L']);
  const plan = planFork(level, [0, 0], { layout: 'two_walls', rng: mulberry32(11) });
  assert.equal(plan.layout, 'forced');
  assert.equal(plan.routes.length, 1);
  assert.equal(plan.routes[0].exitId, 'B1.N.L');
  assert.equal(plan.routes[0].hidden, false);
  const fork = applyFork(level, plan);
  const res = commitIfEntered(level, cellAtDepth(level, fork.routes[0], 2));
  assert.equal(res.sealed, null);
  assert.equal(fork.state, 'committed');

  const walled = createLevel(1);
  sealOthers(walled, []);
  assert.equal(planFork(walled, [0, 0], { rng: mulberry32(12) }), null);
  assert.equal(repairFork(walled, [0, 0], { routes: [{ exit: 'B1.N' }] }), null);
});

test('repairFork: unknown exit twice becomes a valid two-route plan', () => {
  const level = createLevel(1);
  const plan = repairFork(level, [0, 0], { routes: [{ exit: 'B9.X' }, { exit: 'B9.X' }] }, { rng: mulberry32(13) });
  assert.equal(plan.routes.length, 2);
  assert.notEqual(plan.routes[0].exitId, plan.routes[1].exitId);
  assert.ok(applyFork(level, plan));
});

test('repairFork: both routes on one valid exit keeps it and adds another', () => {
  const level = createLevel(1);
  const plan = repairFork(level, [0, 0], { layout: 'two_walls', routes: [{ exit: 'B1.N', length: 3, room_size: 4 }, { exit: 'B1.N' }] }, { rng: mulberry32(14) });
  assert.equal(plan.routes.length, 2);
  assert.equal(plan.routes[0].exitId, 'B1.N');
  assert.equal(plan.routes[0].length, 3);
  assert.equal(plan.routes[0].roomSize, 4);
  assert.notEqual(plan.routes[1].exitId, 'B1.N');
  assert.ok(applyFork(level, plan));
});

test('repairFork: a room of 9 becomes at most 5; God\'s valid exits are kept', () => {
  const level = createLevel(1);
  const plan = repairFork(level, [0, 0], { layout: 'two_walls', routes: [{ exit: 'B1.E', length: 4, room_size: 9 }, { exit: 'B1.W', length: 2, room_size: 3 }] });
  assert.deepEqual(plan.routes.map((r) => r.exitId), ['B1.E', 'B1.W']);
  assert.ok(plan.routes[0].roomSize <= 5);
  assert.equal(plan.routes[1].roomSize, 3);
  assert.ok('roomSize' in plan.routes[0] && !('room_size' in plan.routes[0]));
});

test('repairFork: a hidden layout without a second exit gets one, and keeps God\'s hidden road', () => {
  const level = createLevel(1);
  const plan = repairFork(level, [0, 0], { layout: 'one_hidden', routes: [{ exit: 'B1.N', hidden: true }] }, { rng: mulberry32(15) });
  assert.equal(plan.layout, 'one_hidden');
  assert.equal(plan.routes.length, 2);
  const hidden = plan.routes.filter((r) => r.hidden);
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].exitId, 'B1.N');
  assert.notEqual(findExit(level, plan.routes[1].exitId).exit.dir, 'N');
});

test('repairFork: side-by-side named by God as L/R of an unsplit wall', () => {
  const level = createLevel(1);
  const plan = repairFork(level, [0, 0], { layout: 'side_by_side', routes: [{ exit: 'B1.S.L', length: 3, room_size: 3 }, { exit: 'B1.S.R', length: 3, room_size: 3 }] });
  assert.equal(plan.layout, 'side_by_side');
  assert.deepEqual(plan.routes.map((r) => r.exitId), ['B1.S.L', 'B1.S.R']);
  const fork = applyFork(level, plan);
  assert.ok(fork);
  assert.equal(findExit(level, 'B1.S'), null);
  assert.equal(findExit(level, 'B1.S.L').exit.state, 'connected');
});

test('never stuck: 200 seeds x 12 forks with random commits keep a way forward after every seal', () => {
  let seals = 0;
  let forks = 0;
  let nulls = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const rng = mulberry32(seed);
    const level = createLevel(1);
    let player = [0, 0];
    for (let n = 0; n < 12; n++) {
      let plan = planFork(level, player, { rng });
      if (!plan) {
        // This room is used up, so God builds nothing; the player walks on to the
        // nearest room that still has space. One must always exist.
        nulls++;
        const dist = pathDistances(level, player);
        const rooms = level.blocks.filter((b) => b.kind === 'room')
          .map((b) => ({ b, d: dist.get(centre(level, b.id).join(',')) ?? Infinity }))
          .filter((r) => r.d < Infinity).sort((x, y) => x.d - y.d);
        const next = rooms.find(({ b }) => planFork(level, centre(level, b.id), { rng }));
        assert.ok(next, `seed ${seed} fork ${n}: no reachable room can build a fork`);
        player = centre(level, next.b.id);
        plan = planFork(level, player, { rng });
      }
      const fork = applyFork(level, plan, { rng });
      assert.ok(fork, `seed ${seed} fork ${n}: plan did not apply`);
      forks++;
      const pick = fork.routes[Math.floor(rng() * fork.routes.length)];
      let res;
      if (fork.routes.length === 2 && rng() < 0.3) {
        // God loses patience: the player waits at the fork or one step into a road.
        if (rng() < 0.5) player = cellAtDepth(level, pick, 1);
        res = sealByGod(level, fork, player);
      } else {
        player = cellAtDepth(level, pick, 2);
        res = commitIfEntered(level, player);
      }
      assert.ok(res);
      assert.ok(blockAt(level, player[0], player[1]), 'the player\'s cell still exists');
      if (res.sealed) {
        seals++;
        assert.notEqual(res.sealed.exitId, res.chosen.exitId);
        assert.equal(level.wayUp, null);
        assert.equal(hasWayForward(level, player), true, `seed ${seed} fork ${n}: stuck after a seal`);
        assert.ok(roomLeadsOn(level, res.chosen.roomId), `seed ${seed} fork ${n}: the chosen road ends in a dead end`);
      }
      if (rng() < 0.6) player = centre(level, res.chosen.roomId);
    }
  }
  assert.equal(forks, 2400);
  assert.ok(seals > 1500, `only ${seals} seals`);
  assert.ok(nulls < 100, `${nulls} rooms could not build`); // rare, not routine
});

test('a seal never leaves the player stuck, even in a crowded level near the edge', () => {
  // Long chains of forks until space runs out at the level's limit.
  let reachedEdge = false;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = mulberry32(1000 + seed);
    const level = createLevel(1);
    let player = [0, 0];
    for (let n = 0; n < 30; n++) {
      const plan = planFork(level, player, { rng });
      if (!plan) break;
      const fork = applyFork(level, plan, { rng });
      const pick = fork.routes[Math.floor(rng() * fork.routes.length)];
      player = cellAtDepth(level, pick, 2);
      const res = commitIfEntered(level, player);
      if (res.sealed) {
        assert.equal(hasWayForward(level, player), true, `seed ${seed} fork ${n}`);
        assert.ok(roomLeadsOn(level, res.chosen.roomId), `seed ${seed} fork ${n}: the chosen road ends in a dead end`);
      }
      player = centre(level, res.chosen.roomId);
    }
    const far = Math.max(...[...level.cells.keys()].map((k) => Math.max(...k.split(',').map((v) => Math.abs(Number(v))))));
    reachedEdge ||= far >= 38;
  }
  assert.ok(reachedEdge, 'no run reached the edge of the level');
});

test('a road that would end in a dead-end room is never planned or applied', () => {
  // B1 keeps two exits: E (open country) and N.L, which leads into a pocket
  // that holds exactly one corridor of 2 and a room of 3, walled in on every side.
  const level = createLevel(1);
  splitWall(level, 'B1', 'N');
  sealOthers(level, ['B1.N.L', 'B1.E']);
  const pocket = new Set(['-1,-2', '-1,-3']);
  for (let i = -3; i <= -1; i++) for (let j = -6; j <= -4; j++) pocket.add(`${i},${j}`);
  for (let i = -12; i <= 0; i++) for (let j = -12; j <= -2; j++) if (!pocket.has(`${i},${j}`)) level.cells.set(`${i},${j}`, 'X');
  // The pocket road itself fits; only its room is a dead end.
  const r = routeRects({ id: 'B1.N.L', dir: 'N', cell: [-1, -1] }, 2, 3);
  assert.ok([r.corridor, r.room].every((x) => rectFree(level, x.i0, x.j0, x.w, x.h)));

  const plan = planFork(level, [0, 0], { layout: 'two_walls', rng: mulberry32(16), prefer: ['B1.N.L', 'B1.E'] });
  assert.ok(plan.routes.every((x) => x.exitId !== 'B1.N.L'), plan.routes.map((x) => x.exitId).join());
  const asked = repairFork(level, [0, 0], { routes: [{ exit: 'B1.N.L', length: 2, room_size: 3 }, { exit: 'B1.E', length: 2, room_size: 3 }] }, { rng: mulberry32(17) });
  assert.ok(asked.routes.every((x) => x.exitId !== 'B1.N.L'), asked.routes.map((x) => x.exitId).join());

  const cells = level.cells.size;
  const deadEnd = { layout: 'two_walls', routes: [{ id: 'A', exitId: 'B1.N.L', length: 2, roomSize: 3 }, { id: 'B', exitId: 'B1.E', length: 2, roomSize: 3 }] };
  assert.equal(applyFork(level, deadEnd), null);
  assert.equal(applyFork(level, { layout: 'forced', routes: [deadEnd.routes[0]] }), null);
  assert.equal(level.cells.size, cells);
});

test('scheduleForLevel: a callback scheduled on one level is a no-op after the level changes', () => {
  const epoch = { value: 1 };
  const calls = [];
  const kept = scheduleForLevel(epoch, (x) => { calls.push(x); return 'ran'; });
  assert.equal(kept('a'), 'ran');
  assert.deepEqual(calls, ['a']);
  const stale = scheduleForLevel(epoch, (x) => calls.push(x));
  epoch.value++; // startLevel
  assert.equal(stale('b'), undefined);
  assert.equal(kept('c'), undefined);
  assert.deepEqual(calls, ['a']);
  // Scheduled on the new level, it runs.
  const fresh = scheduleForLevel(epoch, (x) => calls.push(x));
  fresh('d');
  assert.deepEqual(calls, ['a', 'd']);
});

test('unfoundBlocks: an unfound hidden road\'s blocks until it is found or the fork settles', () => {
  const level = createLevel(1);
  assert.equal(unfoundBlocks(level).size, 0);
  const plan = planFork(level, [0, 0], { layout: 'one_hidden', rng: mulberry32(7) });
  assert.equal(plan.layout, 'one_hidden');
  const fork = applyFork(level, plan, { rng: mulberry32(8) });
  const hidden = fork.routes.find((r) => r.hidden);
  const shown = fork.routes.find((r) => !r.hidden);
  assert.deepEqual([...unfoundBlocks(level)].sort(), [hidden.corridorId, hidden.roomId].sort());
  findExit(level, hidden.exitId).exit.hidden = false; // the player found it
  assert.equal(unfoundBlocks(level).size, 0);
  findExit(level, hidden.exitId).exit.hidden = true;
  commitIfEntered(level, cellAtDepth(level, shown, 2)); // the hidden road is sealed away
  assert.equal(unfoundBlocks(level).size, 0);
});

// ---- Task 11: which side a road is on -------------------------------------
import { roadSide } from '../src/play/forks.js';

test('roadSide: split-wall roads are left/right as seen facing that wall; others have none', () => {
  assert.equal(roadSide('B1.N.L'), 'left');
  assert.equal(roadSide('B3.E.R'), 'right');
  assert.equal(roadSide('B1.N'), null);
  assert.equal(roadSide(undefined), null);
});
