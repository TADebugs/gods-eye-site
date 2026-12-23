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

// ---- the rolling monitor (Task 22): resolution first, then post, never up mid-level ----
import { DPR_LADDER, DPR_FLOOR, DPR_CAP, MONITOR, MIN_TARGET_MS, capDpr, stepResolution, createMonitor, monitorFrame, monitorLevelChange, monitorReset } from '../src/play/quality.js';

test('stepResolution: walks the ladder 1.4 -> 1.2 -> 1.0 -> 0.85 and never below the floor', () => {
  assert.deepEqual(DPR_LADDER, [1.4, 1.2, 1.0, 0.85]);
  assert.equal(DPR_FLOOR, 0.85);
  let state = { dpr: 1.4 };
  const seen = [];
  for (let k = 0; k < 6; k++) {
    const r = stepResolution(state, 40, 16.7);
    seen.push([r.dpr, r.changed]);
    state = { dpr: r.dpr };
  }
  assert.deepEqual(seen, [[1.2, true], [1.0, true], [0.85, true], [0.85, false], [0.85, false], [0.85, false]]);
});

test('stepResolution: on time (median within refresh x 1.25) keeps the resolution', () => {
  assert.deepEqual(stepResolution({ dpr: 1.2 }, 16.7, 16.7), { dpr: 1.2, changed: false });
  assert.deepEqual(stepResolution({ dpr: 1.2 }, 16.7 * 1.25, 16.7), { dpr: 1.2, changed: false });
  assert.deepEqual(stepResolution({ dpr: 1.2 }, 16.7 * 1.25 + 0.1, 16.7), { dpr: 1.0, changed: true });
});

test('stepResolution: starts from a capped resolution (High 1.25, a 1x display) on the next lower rung', () => {
  assert.deepEqual(stepResolution({ dpr: 1.25 }, 40, 16.7), { dpr: 1.0, changed: true });
  assert.deepEqual(stepResolution({ dpr: 0.9 }, 40, 16.7), { dpr: 0.9, changed: false }); // already below every rung but the floor's reach
});

test('capDpr: medium 1.0, high 1.25, low 1.4, never above the display', () => {
  assert.deepEqual(DPR_CAP, { high: 1.25, medium: 1.0, low: 1.4 });
  assert.equal(capDpr('medium', 2), 1.0);
  assert.equal(capDpr('high', 2), 1.25);
  assert.equal(capDpr('low', 3), 1.4);
  assert.equal(capDpr('high', 1), 1);
});

// Drive the monitor with frames `ms` apart for `seconds` from `t`, each costing
// `work` ms of CPU/GPU time (null: not measured); returns [actions, t].
function drive(m, ms, seconds, t = 0, work = ms) {
  const actions = [];
  const end = t + seconds * 1000;
  for (; t < end; t += ms) {
    const a = monitorFrame(m, t, ms, work);
    if (a) actions.push(a);
  }
  return [actions, t];
}
// A 60 Hz display: one on-time window first (the refresh the monitor learns), then `ms` frames.
function learned(m, t = 0) {
  return drive(m, 1000 / 60, MONITOR.windowMs / 1000 + 0.2, t)[1];
}

test('monitor: a 3 s window, two slow windows in a row step the resolution down once', () => {
  assert.equal(MONITOR.windowMs, 3000);
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  assert.equal(m.dpr, 1.0);
  let t = learned(m);
  let acts;
  [acts, t] = drive(m, 33.3, 3.1, t); // one slow window: nothing yet
  assert.deepEqual(acts, []);
  [acts, t] = drive(m, 33.3, 3.1, t); // the second: one step
  assert.deepEqual(acts, [{ kind: 'dpr', dpr: 0.85 }]);
  assert.equal(m.dpr, 0.85);
});

test('monitor: a single slow window between fast ones never steps', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  for (let k = 0; k < 4; k++) {
    let acts;
    [acts, t] = drive(m, 33.3, 3.1, t);
    assert.deepEqual(acts, []);
    [acts, t] = drive(m, 1000 / 60, 3.1, t);
    assert.deepEqual(acts, []);
  }
});

test('monitor: resolution steps first; the post level drops only at the DPR floor; low is the end', () => {
  const m = createMonitor({ quality: 'high', deviceDpr: 2 });
  assert.equal(m.dpr, 1.25);
  let t = learned(m);
  const all = [];
  for (let k = 0; k < 12; k++) {
    const [acts, t2] = drive(m, 50, 3.1, t);
    t = t2;
    all.push(...acts);
  }
  assert.deepEqual(all, [
    { kind: 'dpr', dpr: 1.0 },
    { kind: 'dpr', dpr: 0.85 },
    { kind: 'quality', quality: 'medium', dpr: 0.85 },
    { kind: 'quality', quality: 'low', dpr: 0.85 },
  ]);
});

test('monitor: never steps up mid-level, however fast', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  [, t] = drive(m, 40, 6.2, t); // down to 0.85
  assert.equal(m.dpr, 0.85);
  const [acts] = drive(m, 8, 30, t); // very fast for 30 s
  assert.deepEqual(acts, []);
  assert.equal(m.dpr, 0.85);
});

test('monitor: one step up at a level change when the last window was fast, then none until measured again', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  [, t] = drive(m, 40, 6.2, t);
  assert.equal(m.dpr, 0.85);
  [, t] = drive(m, 1000 / 60, 3.2, t, 8); // on time, and the frames cost 8 ms (under refresh x 0.8)
  assert.deepEqual(monitorLevelChange(m), { kind: 'dpr', dpr: 1.0 });
  assert.equal(monitorLevelChange(m), null); // one step per level change, needs a new window
  [, t] = drive(m, 1000 / 60, 3.2, t, 8);
  assert.equal(monitorLevelChange(m), null); // already at medium's cap (1.0) and medium is the top
});

test('monitor: at a level change, a dropped post level comes back before the resolution', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  [, t] = drive(m, 60, 13, t);
  assert.equal(m.quality, 'low');
  [, t] = drive(m, 1000 / 60, 3.2, t, 6);
  assert.deepEqual(monitorLevelChange(m), { kind: 'quality', quality: 'medium', dpr: 0.85 });
  [, t] = drive(m, 1000 / 60, 3.2, t, 6);
  assert.deepEqual(monitorLevelChange(m), { kind: 'dpr', dpr: 1.0 });
});

test('monitor: on time (refresh x 0.8 or slower) is not fast enough to step up', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  [, t] = drive(m, 40, 6.2, t);
  [, t] = drive(m, 1000 / 60, 3.2, t);
  assert.equal(monitorLevelChange(m), null);
});

test('monitor: a 120 Hz display running a steady 60 fps never steps down', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = drive(m, 1000 / 120, 3.2)[1]; // the display's own pace, seen once (an idle moment)
  assert.equal(m.refresh, MIN_TARGET_MS); // the target never asks for more than 60 fps
  // Steady 60, with vsync jitter: alternate 8.3 / 16.7 / 25 ms frames around a 16.7 median.
  const acts = [];
  const pattern = [1000 / 60, 1000 / 60, 1000 / 120, 1000 / 60, 1000 / 40, 1000 / 60];
  for (let k = 0; t < 120000; k++) {
    const dt = pattern[k % pattern.length];
    t += dt;
    const a = monitorFrame(m, t, dt, null);
    if (a) acts.push(a);
  }
  assert.deepEqual(acts, []);
  assert.equal(m.quality, 'medium');
  assert.equal(m.dpr, 1.0);
});

test('monitor: without a measured cost, one trial step up per level change, reverted at once if slow', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  [, t] = drive(m, 40, 6.2, t, null);
  assert.equal(m.dpr, 0.85);
  [, t] = drive(m, 1000 / 60, 3.2, t, null); // on time, cost unknown
  assert.deepEqual(monitorLevelChange(m), { kind: 'dpr', dpr: 1.0 }); // the trial
  assert.equal(monitorLevelChange(m), null); // one per level change
  let acts;
  [acts, t] = drive(m, 40, 3.2, t, null); // the very next window is slow: straight back, no second slow window needed
  assert.deepEqual(acts, [{ kind: 'dpr', dpr: 0.85 }]);
  assert.equal(m.dpr, 0.85);
  // The next level change sits the trial out (cooldown 1), the one after may try again.
  [, t] = drive(m, 1000 / 60, 3.7, t, null);
  assert.equal(monitorLevelChange(m), null);
  [, t] = drive(m, 1000 / 60, 3.2, t, null);
  assert.deepEqual(monitorLevelChange(m), { kind: 'dpr', dpr: 1.0 });
  [acts, t] = drive(m, 40, 3.2, t, null); // fails again: now two level changes off
  assert.deepEqual(acts, [{ kind: 'dpr', dpr: 0.85 }]);
  for (let k = 0; k < 2; k++) {
    [, t] = drive(m, 1000 / 60, 3.7, t, null);
    assert.equal(monitorLevelChange(m), null);
  }
  [, t] = drive(m, 1000 / 60, 3.2, t, null);
  assert.deepEqual(monitorLevelChange(m), { kind: 'dpr', dpr: 1.0 });
  [acts, t] = drive(m, 1000 / 60, 3.2, t, null); // holds: the trial passes and stays
  assert.deepEqual(acts, []);
  assert.equal(m.dpr, 1.0);
  assert.equal(m.fails, 0);
});

test('monitor: a failed trial of the post level goes back to the lower level', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  [, t] = drive(m, 60, 13, t, null);
  assert.equal(m.quality, 'low');
  [, t] = drive(m, 1000 / 60, 3.2, t, null);
  assert.deepEqual(monitorLevelChange(m), { kind: 'quality', quality: 'medium', dpr: 0.85 });
  const [acts] = drive(m, 50, 3.2, t, null);
  assert.deepEqual(acts, [{ kind: 'quality', quality: 'low', dpr: 0.85 }]);
  assert.equal(m.quality, 'low');
});

test('monitor: a reset (pause, resume, a switch) drops the window and ignores the settle time', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  let t = learned(m);
  let acts;
  [acts, t] = drive(m, 33.3, 3.1, t); // one slow window
  monitorReset(m, t); // resume: the next 500 ms are ignored, and the window restarts
  assert.equal(MONITOR.settleMs, 500);
  [acts] = drive(m, 400, 0.4, t); // a huge catch-up frame inside the settle time
  assert.deepEqual(acts, []);
  assert.equal(m.frames.length, 0);
});

test('monitor: the first window only learns the refresh; a steady 30 Hz cap is on time', () => {
  const m = createMonitor({ quality: 'medium', deviceDpr: 2 });
  const [acts] = drive(m, 33.3, 30);
  assert.deepEqual(acts, []);
  assert.equal(m.dpr, 1.0);
});
