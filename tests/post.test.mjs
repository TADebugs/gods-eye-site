import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPulse } from '../src/play/post.js';

test('nextPulse: a new pulse starts when there is none', () => {
  assert.deepEqual(nextPulse(null, 'damage', 1000), { kind: 'damage', born: 1000 });
});

test('nextPulse: the same kind within 250 ms is ignored (lava ticks ~12 times a second)', () => {
  const cur = { kind: 'damage', born: 1000 };
  assert.equal(nextPulse(cur, 'damage', 1080), cur);
  assert.equal(nextPulse(cur, 'damage', 1249), cur);
  assert.deepEqual(nextPulse(cur, 'damage', 1250), { kind: 'damage', born: 1250 });
});

test('nextPulse: a different kind replaces it at once', () => {
  assert.deepEqual(nextPulse({ kind: 'damage', born: 1000 }, 'freeze', 1050), { kind: 'freeze', born: 1050 });
});

test('nextPulse: unknown kinds change nothing', () => {
  const cur = { kind: 'damage', born: 1000 };
  assert.equal(nextPulse(cur, 'explode', 5000), cur);
  assert.equal(nextPulse(null, 'explode', 5000), null);
});
