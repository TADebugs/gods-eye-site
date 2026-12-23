// Picking a graphics quality. Pure (no three, no DOM) so tests can drive it.
// High: AO + bloom + grading. Medium: no AO, half-resolution bloom. Low: no post.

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
