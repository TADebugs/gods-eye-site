// The accent lights: a fixed pool of point lights shared by everything that
// glows on its own (angels, the fox, a health pickup, the way up, the decoy).
// The scene's light count never changes, so no shader ever recompiles when one
// of them comes or goes (three.js keys every lit program on its light counts).
// Pure: render.js owns the lights and asks this which request gets which slot.

export const ACCENT_SLOTS = 3;
// A request that already holds a slot competes as if this much nearer (squared
// distance), so two angels at about the same range don't swap the light back and forth.
const HOLD = 0.8;

// requests: [{ x, y, z, color, intensity, distance, priority }]. Returns an
// array of `slots` entries (a request or null). Higher priority wins, then the
// nearer to camPos; a request with no light never takes a slot. Stable: a
// winner keeps the slot it had in `prev` (last call's result), and the rest
// fill the free slots in order.
export function assignAccents(requests, slots, camPos, prev = null) {
  const held = (r) => (prev ? prev.indexOf(r) : -1);
  const ranked = [];
  (requests ?? []).forEach((r, k) => {
    if (!r || !(r.intensity > 0)) return;
    const d = (r.x - camPos.x) ** 2 + (r.y - camPos.y) ** 2 + (r.z - camPos.z) ** 2;
    ranked.push({ r, k, p: r.priority ?? 0, d: held(r) >= 0 ? d * HOLD : d });
  });
  ranked.sort((a, b) => b.p - a.p || a.d - b.d || a.k - b.k);
  const out = Array(slots).fill(null);
  const rest = [];
  for (const { r } of ranked.slice(0, slots)) {
    const k = held(r);
    if (k >= 0 && k < slots && out[k] === null) out[k] = r;
    else rest.push(r);
  }
  for (const r of rest) out[out.indexOf(null)] = r;
  return out;
}
