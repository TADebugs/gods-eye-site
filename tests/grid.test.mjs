// Pathing (grid.js): the enemies' flow field must walk exactly like nextStep.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, applyBuild, buildRoute, splitWall, nextStep, flowField, flowStep, pathDistances } from '../src/play/grid.js';

function fixtures() {
  const one = createLevel(1);
  const line = createLevel(1); // B1, corridor east (4), room 4x4 (the angel tests' level)
  const c = applyBuild(line, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  applyBuild(line, { op: 'room', exit: 'prev', size: 4 }, c.block);
  const fork = createLevel(2); // a fork: two roads off the north wall, plus a road south
  const [l, r] = splitWall(fork, 'B1', 'N');
  buildRoute(fork, l.id, 3, 3);
  buildRoute(fork, r.id, 4, 3);
  buildRoute(fork, 'B1.S', 2, 4);
  return { one, line, fork };
}
const cellsOf = (level) => level.blocks.flatMap((b) => b.cells);

test('flowField is the walking distance map from the player', () => {
  const { line } = fixtures();
  assert.deepEqual([...flowField(line, [0, 0])], [...pathDistances(line, [0, 0])]);
});

test('flowStep picks the neighbour with the smallest distance, like nextStep, on every pair of cells', () => {
  for (const [name, level] of Object.entries(fixtures())) {
    const cells = cellsOf(level);
    let pairs = 0;
    for (const to of cells) {
      const field = flowField(level, to);
      for (const from of cells) {
        assert.deepEqual(flowStep(level, field, from), nextStep(level, from, to), `${name}: ${from} -> ${to}`);
        pairs++;
      }
    }
    assert.ok(pairs > 0);
  }
});

test('flowStep: unreachable is null, already there is the cell itself', () => {
  const { line } = fixtures();
  const field = flowField(line, [0, 0]);
  assert.equal(flowStep(line, field, [99, 99]), null);
  assert.deepEqual(flowStep(line, field, [0, 0]), [0, 0]);
});
