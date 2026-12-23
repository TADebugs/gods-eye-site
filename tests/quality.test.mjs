import test from 'node:test';
import assert from 'node:assert/strict';
import { pickQuality, QUALITIES, readQuality, stepQuality } from '../src/play/quality.js';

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

// ---- stepping down with re-sampling, judged against the display's refresh ----
const mix = (pairs) => pairs.flatMap(([ms, n]) => Array.from({ length: n }, () => ms));

test('stepQuality: holding any refresh rate keeps the level', () => {
  assert.deepEqual(stepQuality('high', frames(16.7, 120)), { quality: 'high', settled: true }); // 60 Hz
  assert.deepEqual(stepQuality('high', frames(8.3, 240)), { quality: 'high', settled: true }); // 120 Hz
  assert.deepEqual(stepQuality('high', frames(20, 100)), { quality: 'high', settled: true }); // 50 Hz
  assert.deepEqual(stepQuality('high', frames(33.3, 60)), { quality: 'high', settled: true }); // capped at 30 (power saving)
});

test('stepQuality: jittery frames around the refresh still count as holding it', () => {
  const jitter = Array.from({ length: 120 }, (_, k) => 16.7 + (k % 5) * 0.4);
  assert.deepEqual(stepQuality('high', jitter), { quality: 'high', settled: true });
});

test('stepQuality: missing the refresh steps down one level and asks for a re-sample', () => {
  const missing = mix([[16.7, 30], [33.3, 70]]); // a 60 Hz display, most frames late
  assert.deepEqual(stepQuality('high', missing), { quality: 'medium', settled: false });
});

test('stepQuality: still missing on medium steps to low, which is final', () => {
  const missing = mix([[16.7, 30], [33.3, 70]]);
  assert.deepEqual(stepQuality('medium', missing), { quality: 'low', settled: true });
  assert.deepEqual(stepQuality('low', missing), { quality: 'low', settled: true });
});

test('stepQuality: steady but slower than 30 fps is not "holding"', () => {
  assert.deepEqual(stepQuality('high', frames(50, 40)), { quality: 'medium', settled: false });
});

test('stepQuality: a touch device settles on low', () => {
  assert.deepEqual(stepQuality('high', frames(16.7, 120), { touch: true }), { quality: 'low', settled: true });
});

test('stepQuality: too few samples keeps the level and asks again', () => {
  assert.deepEqual(stepQuality('high', frames(40, 5)), { quality: 'high', settled: false });
  assert.deepEqual(stepQuality('medium', []), { quality: 'medium', settled: false });
});
