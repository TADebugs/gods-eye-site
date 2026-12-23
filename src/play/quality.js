// Picking a graphics quality. Pure (no three, no DOM) so tests can drive it.
// High: AO + bloom + grading. Medium: no AO, half-resolution bloom. Low: no post.
// The game auto-picks with stepQuality (one level at a time, re-sampling);
// pickQuality is the one-shot verdict on a sample.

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
