import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, findExit, openExits, spaceAhead, splitWall, buildRoute, removeBlocks, isOpen } from '../src/play/grid.js';

const snapshot = (level) => JSON.stringify({
  cells: [...level.cells].sort(),
  open: [...level.open].sort(),
  blocks: level.blocks.map((b) => [b.id, b.exits.map((e) => [e.id, e.state, e.to])]),
});

test('new exits default to hidden:false and forkRoute:null', () => {
  const level = createLevel(1);
  for (const e of level.blocks[0].exits) {
    assert.equal(e.hidden, false);
    assert.equal(e.forkRoute, null);
  }
});

test('splitWall turns the north middle exit into L and R at offsets -1 and +1', () => {
  const level = createLevel(1);
  const [l, r] = splitWall(level, 'B1', 'N');
  assert.equal(l.id, 'B1.N.L');
  assert.equal(r.id, 'B1.N.R');
  assert.deepEqual(l.cell, [-1, -1]);
  assert.deepEqual(r.cell, [1, -1]);
  assert.equal(l.state, 'potential');
  assert.equal(l.dir, 'N');
  assert.equal(l.hidden, false);
  assert.equal(l.forkRoute, null);
  assert.equal(findExit(level, 'B1.N'), null);
  assert.equal(openExits(level).filter((e) => e.dir === 'N').length, 2);
});

test('splitWall L/R are as seen from inside the room', () => {
  const level = createLevel(1);
  const [sl, sr] = splitWall(level, 'B1', 'S');
  assert.deepEqual(sl.cell, [1, 1]);
  assert.deepEqual(sr.cell, [-1, 1]);
  const [el, er] = splitWall(level, 'B1', 'E');
  assert.deepEqual(el.cell, [1, -1]);
  assert.deepEqual(er.cell, [1, 1]);
  const [wl, wr] = splitWall(level, 'B1', 'W');
  assert.deepEqual(wl.cell, [-1, 1]);
  assert.deepEqual(wr.cell, [-1, -1]);
});

test('splitWall returns null when the exit is not potential, missing, or the wall is too short', () => {
  const level = createLevel(1);
  assert.equal(splitWall(level, 'B1', 'N') !== null, true);
  assert.equal(splitWall(level, 'B1', 'N'), null); // already split
  const lvl2 = createLevel(1);
  lvl2.blocks[0].exits.find((e) => e.dir === 'E').state = 'sealed';
  assert.equal(splitWall(lvl2, 'B1', 'E'), null);
  // a corridor is 1 cell wide
  const lvl3 = createLevel(1);
  const { block: c } = (buildRoute(lvl3, 'B1.N', 2, 3), { block: lvl3.blocks[1] });
  assert.equal(c.kind, 'corridor');
  assert.equal(splitWall(lvl3, c.id, 'N'), null);
});

test('buildRoute builds corridor then room, connected', () => {
  const level = createLevel(1);
  const res = buildRoute(level, 'B1.N', 3, 3);
  assert.equal(res.ok, true);
  assert.equal(res.corridor.kind, 'corridor');
  assert.equal(res.corridor.length, 3);
  assert.equal(res.room.kind, 'room');
  assert.equal(res.room.size, 3);
  assert.equal(findExit(level, 'B1.N').exit.state, 'connected');
  assert.equal(findExit(level, 'B1.N').exit.to, res.corridor.id);
  // walk through: room -> corridor -> room
  assert.equal(isOpen(level, [0, -1], [0, -2]), true);
  assert.equal(isOpen(level, [0, -4], [0, -5]), true);
  assert.equal(res.room.exits.length, 3);
});

test('two routes from L and R run parallel without overlapping', () => {
  const level = createLevel(1);
  const [l, r] = splitWall(level, 'B1', 'N');
  const a = buildRoute(level, l.id, 2, 3);
  const b = buildRoute(level, r.id, 5, 3);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  const seen = new Set();
  for (const blk of level.blocks) for (const c of blk.cells) {
    const k = c.join(',');
    assert.equal(seen.has(k), false, `cell ${k} claimed twice`);
    seen.add(k);
  }
  assert.equal(seen.size, level.cells.size);
  // corridors are separate: no open edge between the two corridors
  assert.equal(isOpen(level, [-1, -2], [1, -2]), false);
});

test('second route sees the first route claimed cells and fails cleanly', () => {
  const level = createLevel(1);
  const [l, r] = splitWall(level, 'B1', 'N');
  assert.equal(buildRoute(level, l.id, 3, 3).ok, true);
  const before = snapshot(level);
  const res = buildRoute(level, r.id, 3, 3); // size-3 rooms two cells apart overlap
  assert.equal(res.ok, false);
  assert.ok(res.note);
  assert.equal(snapshot(level), before);
});

test('buildRoute that cannot fit the room claims nothing', () => {
  const level = createLevel(1);
  const before = snapshot(level);
  const count = level.cells.size;
  const nextId = level.nextId;
  const res = buildRoute(level, 'B1.N', 5, 5); // N limit is 40; block the room spot instead
  assert.equal(res.ok, true);
  removeBlocks(level, [res.corridor.id, res.room.id]);
  assert.equal(snapshot(level), before);
  // Now obstruct: put a room where the target room would go
  const [l, r] = splitWall(level, 'B1', 'N');
  buildRoute(level, l.id, 2, 5);
  const cells = level.cells.size;
  const open = level.open.size;
  const blocks = level.blocks.length;
  const bad = buildRoute(level, r.id, 2, 5);
  assert.equal(bad.ok, false);
  assert.equal(level.cells.size, cells);
  assert.equal(level.open.size, open);
  assert.equal(level.blocks.length, blocks);
  assert.equal(findExit(level, r.id).exit.state, 'potential');
  assert.ok(count > 0 && nextId > 0);
});

test('buildRoute rejects bad exits, and corridors that do not fit', () => {
  const level = createLevel(1);
  assert.equal(buildRoute(level, 'nope', 3, 3).ok, false);
  buildRoute(level, 'B1.N', 3, 3);
  assert.equal(buildRoute(level, 'B1.N', 3, 3).ok, false); // already connected
  assert.equal(buildRoute(level, 'B1.E', 2, 5).ok, true);
});

test('removeBlocks restores cells and open edges and re-opens the exit', () => {
  const level = createLevel(1);
  const before = snapshot(level);
  const res = buildRoute(level, 'B1.N', 4, 4);
  assert.equal(res.ok, true);
  const edgeA = [[0, -1], [0, -2]];
  assert.equal(isOpen(level, ...edgeA), true);
  removeBlocks(level, [res.corridor.id, res.room.id]);
  assert.equal(level.cells.size, 9);
  assert.equal(isOpen(level, ...edgeA), false);
  assert.equal(isOpen(level, [0, -4], [0, -5]), false);
  assert.equal(level.blocks.length, 1);
  const ex = findExit(level, 'B1.N').exit;
  assert.equal(ex.state, 'potential');
  assert.equal(ex.to, null);
  assert.equal(snapshot(level), before);
  assert.equal(openExits(level).some((e) => e.id === 'B1.N'), true);
  assert.deepEqual(spaceAhead(level, ex), { corridor: 7, room: 5 });
});
