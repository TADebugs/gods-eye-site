// Picking a graphics quality. Pure (no three, no DOM) so tests can drive it.
// High: AO + bloom + grading. Medium: no AO, bloom + grading. Low: no post.
// The game runs auto quality with the rolling monitor at the bottom
// (createMonitor, monitorFrame, monitorLevelChange). pickQuality and
// stepQuality are the older one-shot verdicts on a sample, kept for reference.

export const QUALITIES = ['high', 'medium', 'low'];

// frameTimesMs: a couple of seconds of frame times sampled after WAKE UP.
// The median decides (a few hitches don't): ≤ 17 ms high, ≤ 28 ms medium,
// slower low; nothing to go on, medium. A touch device starts on low.
export function pickQuality(frameTimesMs, { touch = false } = {}) {
  if (touch) return 'low';
  const ok = (Array.isArray(frameTimesMs) ? frameTimesMs : [])
    .filter((t) => typeof t === 'number' && Number.isFinite(t) && t > 0)
    .sort((a, b) => a - b);
  if (!ok.length) return 'medium';
  const mid = ok.length >> 1;
  const median = ok.length % 2 ? ok[mid] : (ok[mid - 1] + ok[mid]) / 2;
  if (median <= 17) return 'high';
  if (median <= 28) return 'medium';
  return 'low';
}

// A stored choice (localStorage 'godseye-quality'), or null for auto.
export const readQuality = (v) => (QUALITIES.includes(v) ? v : null);

const MIN_SAMPLES = 10;
const HOLD_RATIO = 1.15; // median within 15% of the refresh period: frames are on time
const SLOWEST_REFRESH_MS = 34; // a 30 Hz cap (power saving) still counts as a refresh rate

// One step of the auto-pick. requestAnimationFrame snaps to the display's
// refresh, so frame times are judged against the refresh period seen in the
// sample (its 10th percentile), not a fixed budget: a 30 Hz power-saving cap
// or a 50 Hz display that is on time keeps the level. Late frames step down
// one level and ask for a fresh sample (settled: false); low is final.
export function stepQuality(current, frameTimesMs, { touch = false } = {}) {
  if (touch) return { quality: 'low', settled: true };
  const level = QUALITIES.includes(current) ? current : 'medium';
  const ok = (Array.isArray(frameTimesMs) ? frameTimesMs : [])
    .filter((t) => typeof t === 'number' && Number.isFinite(t) && t > 0)
    .sort((a, b) => a - b);
  if (ok.length < MIN_SAMPLES) return { quality: level, settled: false };
  const refresh = ok[Math.floor(ok.length * 0.1)];
  const mid = ok.length >> 1;
  const median = ok.length % 2 ? ok[mid] : (ok[mid - 1] + ok[mid]) / 2;
  if (refresh <= SLOWEST_REFRESH_MS && median <= refresh * HOLD_RATIO + 0.5) return { quality: level, settled: true };
  if (level === 'low') return { quality: 'low', settled: true };
  const next = level === 'high' ? 'medium' : 'low';
  return { quality: next, settled: next === 'low' };
}

// ---- the rolling monitor (auto quality, the whole run) ----
// Frame intervals are judged in rolling 3 s windows against a target: the
// display's refresh (the fastest tenth of frames seen so far, at most 34 ms: a
// 30 Hz cap is a refresh rate too), but never faster than 60 fps (MIN_TARGET_MS):
// a 120 Hz display running a steady 60 is on time, not slow. Two slow windows in a row (median > refresh x 1.25)
// take one step down: the resolution first (DPR_LADDER: no shader work,
// nothing recompiles), and only at the floor the post level.
// Nothing steps up during a level. At a level change, behind the climb's
// fade, one step comes back if the last window was on time and, when the
// caller measures the frames' cost (CPU plus GPU time), that cost has a median
// under target x 0.8. Intervals alone can't show headroom (vsync rounds every
// frame up to the refresh), so without a measured cost (no GPU timer: Safari,
// Firefox) the step up is a trial. Every step up is on trial: if the next
// window is slow, it goes straight back down, and the next trial waits out a
// growing number of level changes (1, 2, 4, then 8). The post level comes back
// first (up to where auto started), then the resolution (up to that level's cap).
export const DPR_LADDER = [1.4, 1.2, 1.0, 0.85];
export const DPR_FLOOR = DPR_LADDER[DPR_LADDER.length - 1];
export const DPR_CAP = { high: 1.25, medium: 1.0, low: 1.4 };
export const MONITOR = { windowMs: 3000, slowRatio: 1.25, fastRatio: 0.8, slowWindows: 2, settleMs: 500 };
export const MIN_TARGET_MS = 1000 / 60; // never demand more than 60 fps
const MAX_COOLDOWN = 8; // level changes a failed trial blocks the next one, at most
const MIN_STEP = 0.1; // a rung this close below (1.25 -> 1.2) isn't worth two slow windows

export const capDpr = (quality, deviceDpr = 1) => Math.min(deviceDpr, DPR_CAP[quality] ?? 1);

// One step of the resolution: the next rung down if the median is slow, never below the floor.
export function stepResolution(state, medianMs, refreshMs) {
  const dpr = state.dpr;
  if (!(medianMs > refreshMs * MONITOR.slowRatio)) return { dpr, changed: false };
  const next = DPR_LADDER.find((d) => d <= dpr - MIN_STEP + 1e-9);
  return next === undefined ? { dpr, changed: false } : { dpr: next, changed: true };
}

// quality: where auto starts, and the highest it comes back to.
export function createMonitor({ quality = 'medium', deviceDpr = 1 } = {}) {
  const q = QUALITIES.includes(quality) ? quality : 'medium';
  return {
    quality: q, top: q, deviceDpr, dpr: capDpr(q, deviceDpr),
    frames: [], work: [], windowStart: null, slowRun: 0, refresh: null, lastMedian: null, lastWork: null, ignoreUntil: -Infinity,
    trial: null, // after a step up: { quality, dpr } to go back to if the next window is slow
    fails: 0, // failed trials in a row
    cooldown: 0, // level changes left before the next step up may be tried
  };
}

// Drop the window in progress and ignore frames for settleMs: after a pause,
// a resume, a level start or a switch (their first frames aren't the game's pace).
export function monitorReset(m, now, settleMs = MONITOR.settleMs) {
  m.frames = [];
  m.work = [];
  m.windowStart = null;
  m.ignoreUntil = now + settleMs;
}

const good = (t) => typeof t === 'number' && Number.isFinite(t) && t > 0;
const medianOf = (sorted) => {
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// One frame: dtMs since the last, workMs what it cost (null: not measured).
// Returns the step to take, or null: { kind: 'dpr', dpr } or { kind: 'quality', quality, dpr }.
export function monitorFrame(m, now, dtMs, workMs = null) {
  if (now < m.ignoreUntil) return null;
  if (m.windowStart === null) { m.windowStart = now; m.frames = []; m.work = []; return null; }
  if (good(dtMs)) m.frames.push(dtMs);
  if (good(workMs)) m.work.push(workMs);
  if (now - m.windowStart < MONITOR.windowMs) return null;
  const ok = m.frames.sort((a, b) => a - b);
  const work = m.work.sort((a, b) => a - b);
  m.frames = [];
  m.work = [];
  m.windowStart = now;
  if (ok.length < MIN_SAMPLES) return null;
  const median = medianOf(ok);
  m.refresh = Math.min(m.refresh ?? Infinity, Math.max(MIN_TARGET_MS, Math.min(SLOWEST_REFRESH_MS, ok[Math.floor(ok.length * 0.1)])));
  m.lastMedian = median;
  m.lastWork = work.length >= ok.length / 2 ? medianOf(work) : null;
  const slow = median > m.refresh * MONITOR.slowRatio;
  if (m.trial) {
    // The first window after a step up decides it.
    const back = m.trial;
    m.trial = null;
    if (!slow) { m.fails = 0; return null; }
    m.fails += 1;
    m.cooldown = Math.min(MAX_COOLDOWN, 2 ** (m.fails - 1));
    m.slowRun = 0;
    m.lastMedian = null;
    m.lastWork = null;
    const action = back.quality !== m.quality
      ? { kind: 'quality', quality: back.quality, dpr: back.dpr }
      : { kind: 'dpr', dpr: back.dpr };
    m.quality = back.quality;
    m.dpr = back.dpr;
    monitorReset(m, now);
    return action;
  }
  m.slowRun = slow ? m.slowRun + 1 : 0;
  if (m.slowRun < MONITOR.slowWindows) return null;
  m.slowRun = 0;
  let action = null;
  const r = stepResolution(m, median, m.refresh);
  if (r.changed) action = { kind: 'dpr', dpr: (m.dpr = r.dpr) };
  else {
    const k = QUALITIES.indexOf(m.quality);
    if (k < QUALITIES.length - 1) {
      m.quality = QUALITIES[k + 1];
      m.dpr = Math.min(m.dpr, capDpr(m.quality, m.deviceDpr));
      action = { kind: 'quality', quality: m.quality, dpr: m.dpr };
    }
  }
  if (action) monitorReset(m, now);
  return action;
}

// At a level change: at most one step up, and only after an on-time window
// (and, if measured, a cheap one) since the last step. It is on trial until
// the next window (monitorFrame). The caller resets the monitor for the new level.
export function monitorLevelChange(m) {
  if (m.lastMedian === null || m.refresh === null || m.trial) return null;
  const onTime = m.lastMedian <= m.refresh * MONITOR.slowRatio;
  const cheap = m.lastWork === null || m.lastWork < m.refresh * MONITOR.fastRatio;
  m.lastMedian = null;
  m.lastWork = null;
  if (m.cooldown > 0) { m.cooldown -= 1; return null; }
  if (!onTime || !cheap) return null;
  m.slowRun = 0;
  const was = { quality: m.quality, dpr: m.dpr };
  let action = null;
  const k = QUALITIES.indexOf(m.quality);
  if (k > QUALITIES.indexOf(m.top)) {
    m.quality = QUALITIES[k - 1];
    m.dpr = Math.min(m.dpr, capDpr(m.quality, m.deviceDpr));
    action = { kind: 'quality', quality: m.quality, dpr: m.dpr };
  } else {
    const cap = capDpr(m.quality, m.deviceDpr);
    if (m.dpr >= cap - 1e-9) return null;
    const up = [...DPR_LADDER].reverse().find((d) => d > m.dpr + 1e-9);
    m.dpr = Math.min(cap, up ?? cap);
    action = { kind: 'dpr', dpr: m.dpr };
  }
  m.trial = was;
  return action;
}
