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

// ---- the torch pool ----
// The quality's share of the torch lights (render.js TORCHES) goes to the
// nearest torch spots. A candle cluster or brazier (minor) counts as half again
// as far (torches light more), and only within MINOR_REACH; a spot behind the
// player as BEHIND times as far; a spot a light already holds as TORCH_HOLD
// times as far. HOLD x BEHIND stays well under 1, so turning around never
// swaps two near-equal lights back and forth.
// Spots are matched by torchKey (block + position), not identity: a rebuilt
// block (a seal, a trapdoor, a wall split) makes new spot objects for the same
// torches, and those keep their lights.
export const TORCH_HOLD = 0.65;
const BEHIND = 1.3;
const MINOR_WEIGHT = 1.5;
const MINOR_REACH = 12;
export const torchKey = (t) => `${t.block}|${t.x.toFixed(2)}|${(t.y ?? 3).toFixed(2)}|${t.z.toFixed(2)}`;

// spots: [{ block, x, z, y?, minor? }]; player: { x, z, yaw }; prevKeys: the
// key each light holds (or is moving to), by light index. Returns `count`
// entries (a spot or null), stable: a spot still chosen stays on its light.
export function assignTorches(spots, count, player, prevKeys = []) {
  const fx = -Math.sin(player.yaw ?? 0);
  const fz = -Math.cos(player.yaw ?? 0);
  const held = new Set(prevKeys.slice(0, count).filter(Boolean));
  const ranked = [];
  const seen = new Set();
  (spots ?? []).forEach((t, i) => {
    const dx = t.x - player.x;
    const dz = t.z - player.z;
    const d = Math.hypot(dx, dz);
    if (t.minor && d >= MINOR_REACH) return;
    const key = torchKey(t);
    if (seen.has(key)) return;
    seen.add(key);
    const r = d * (t.minor ? MINOR_WEIGHT : 1) * (dx * fx + dz * fz < 0 ? BEHIND : 1) * (held.has(key) ? TORCH_HOLD : 1);
    ranked.push({ t, key, r, i });
  });
  ranked.sort((a, b) => a.r - b.r || a.i - b.i);
  const out = Array(count).fill(null);
  const rest = [];
  for (const { t, key } of ranked.slice(0, count)) {
    const k = prevKeys.indexOf(key);
    if (k >= 0 && k < count && out[k] === null) out[k] = t;
    else rest.push(t);
  }
  for (const t of rest) out[out.indexOf(null)] = t;
  return out;
}
