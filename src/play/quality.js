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
// Frame intervals are judged in rolling 3 s windows against the display's
// refresh (the fastest tenth of frames seen so far, at most 34 ms: a 30 Hz cap
// is a refresh rate too). Two slow windows in a row (median > refresh x 1.25)
// take one step down: the resolution first (DPR_LADDER: no shader work,
// nothing recompiles), and only at the floor the post level.
// Nothing steps up during a level. At a level change, behind the climb's
// fade, one step comes back if the last window was fast: the frames' cost
// (CPU plus GPU time, measured by the caller) has a median under
// refresh x 0.8. Intervals can't show that (vsync rounds every frame up to the
// refresh), so with no measured cost nothing comes back. The post level comes
// back first (up to where auto started), then the resolution (up to that
// level's cap).
export const DPR_LADDER = [1.4, 1.2, 1.0, 0.85];
export const DPR_FLOOR = DPR_LADDER[DPR_LADDER.length - 1];
export const DPR_CAP = { high: 1.25, medium: 1.0, low: 1.4 };
export const MONITOR = { windowMs: 3000, slowRatio: 1.25, fastRatio: 0.8, slowWindows: 2, settleMs: 500 };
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
  m.refresh = Math.min(m.refresh ?? Infinity, Math.max(4, Math.min(SLOWEST_REFRESH_MS, ok[Math.floor(ok.length * 0.1)])));
  m.lastMedian = median;
  m.lastWork = work.length >= ok.length / 2 ? medianOf(work) : null;
  m.slowRun = median > m.refresh * MONITOR.slowRatio ? m.slowRun + 1 : 0;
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

// At a level change: at most one step up, and only after a fast window
// measured since the last step. The caller resets the monitor for the new level.
export function monitorLevelChange(m) {
  if (m.lastMedian === null || m.refresh === null || m.lastWork === null) return null;
  const fast = m.lastMedian <= m.refresh * MONITOR.slowRatio && m.lastWork < m.refresh * MONITOR.fastRatio;
  m.lastMedian = null;
  m.lastWork = null;
  if (!fast) return null;
  m.slowRun = 0;
  const k = QUALITIES.indexOf(m.quality);
  if (k > QUALITIES.indexOf(m.top)) {
    m.quality = QUALITIES[k - 1];
    m.dpr = Math.min(m.dpr, capDpr(m.quality, m.deviceDpr));
    return { kind: 'quality', quality: m.quality, dpr: m.dpr };
  }
  const cap = capDpr(m.quality, m.deviceDpr);
  if (m.dpr >= cap - 1e-9) return null;
  const up = [...DPR_LADDER].reverse().find((d) => d > m.dpr + 1e-9);
  m.dpr = Math.min(cap, up ?? cap);
  return { kind: 'dpr', dpr: m.dpr };
}
