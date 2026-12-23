import test from 'node:test';
import assert from 'node:assert/strict';
import { pickQuality, QUALITIES, readQuality } from '../src/play/quality.js';

const frames = (ms, n = 30) => Array.from({ length: n }, () => ms);

test('pickQuality: the median frame time picks the level', () => {
  assert.equal(pickQuality(frames(12)), 'high');
  assert.equal(pickQuality(frames(22)), 'medium');
  assert.equal(pickQuality(frames(40)), 'low');
});

test('pickQuality: boundaries are inclusive (17 high, 28 medium)', () => {
  assert.equal(pickQuality(frames(17)), 'high');
  assert.equal(pickQuality(frames(17.5)), 'medium');
  assert.equal(pickQuality(frames(28)), 'medium');
  assert.equal(pickQuality(frames(28.5)), 'low');
});

test('pickQuality: no samples means medium', () => {
  assert.equal(pickQuality([]), 'medium');
  assert.equal(pickQuality(undefined), 'medium');
});

test('pickQuality: uses the median, so a few hitches do not drop the level', () => {
  assert.equal(pickQuality([...frames(10, 20), 200, 300, 400]), 'high');
  assert.equal(pickQuality([40, 10, 12, 50, 11]), 'high');
});

test('pickQuality: ignores junk samples', () => {
  assert.equal(pickQuality([NaN, -5, Infinity, 12, 12, 12]), 'high');
  assert.equal(pickQuality([NaN, 'x']), 'medium');
});

test('pickQuality: a touch device always starts on low', () => {
  assert.equal(pickQuality(frames(8), { touch: true }), 'low');
  assert.equal(pickQuality(frames(8), { touch: false }), 'high');
});

test('readQuality: only a known level is kept', () => {
  assert.deepEqual(QUALITIES, ['high', 'medium', 'low']);
  assert.equal(readQuality('medium'), 'medium');
  assert.equal(readQuality('ultra'), null);
  assert.equal(readQuality(null), null);
});
