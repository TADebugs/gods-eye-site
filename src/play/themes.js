// The four dungeons. Each level wears one theme, cycling Crypt → Flooded Halls
// → Checkered Void → Foundry, then the cycle repeats one hazard level harder.
// A theme is data only (render.js, post.js, hazards and GOD read it); no three.js here.
//
// textures.floor / textures.wall: the Poly Haven asset in
// public/assets/textures/<id>/ (fetched by tools/fetch_textures.sh), or
// asset null with `generated` for a canvas texture made in render.js.
//   tint      colour multiplied over the diffuse map once it has loaded
//   gain      extra multiplier on tint (above 1 lifts an inherently dark map)
//   fallback  flat colour shown while the maps load (close to the map's mean, so no flash)
//   tile      metres one texture repeat covers: 3, 1.5 or 1, so a whole number
//             of repeats fits each 3 m cell and walls don't jump at every box edge
//   roughness multiplier on the roughness map (or the value, with no map)
//   metalness, normal (normal-map strength), env (reflection strength, 0 = none)
// grading: post.js setGrading values over DEFAULT_GRADING.
// env: a faint tinted environment (top/bottom sky, a glow colour) for reflections
//   on water and metal, at `intensity`; themes without one have none.
// shafts: cone light shafts from the ceiling in rooms (colour, strength).
// props: set dressing in room corners (see roomProps). `sets` are clusters of
//   items laid out from the corner: u and v are metres from the two walls'
//   inner faces, y lifts an item, s scales it, tint multiplies its colour,
//   rot/spin turn it (spin: random play; face: 'corner' turns its front, +z,
//   into the corner first), r (and len, half-length along the
//   item's long axis) is the footprint the player can't walk through.
//   m is a Poly Haven model id (public/assets/props/<id>/, tools/fetch_props.sh)
//   or one drawn in render.js: 'candles' (n of them), 'plinth' (h tall), 'anvil',
//   'coals' (live coals, set on top of a drum to make a brazier).
//   `compact` sets stand in corners with a doorway in the next cell: every
//   item within 0.9 m of both walls (u or v plus r), so the way through stays wide.

export const THEMES = {
  crypt: {
    id: 'crypt',
    name: 'Crypt',
    traps: ['spikes', 'saw'],
    // Grey-violet stone, candle-warm torches, a violet-black fog.
    fog: { color: 0x0e0b14, density: 0.055 },
    sky: 0x07060a,
    hemi: { sky: 0x9a90d8, ground: 0x2a2030, intensity: 3.2 },
    torch: 0xffb070,
    torchBase: 15,
    flame: 0xffa04c,
    lantern: 0xd6cce6,
    exposure: 1.55,
    noCeiling: false,
    water: false,
    embers: false,
    accent: '#c9a6ff', // matches body[data-theme] in play.css
    shafts: { color: 0xb4a8ff, strength: 0.42 },
    props: {
      chance: 0.85,
      sets: [
        [{ m: 'antique_ceramic_vase_01', u: 0.4, v: 0.4, s: 2.3, tint: 0xa49482, r: 0.32 }, { m: 'candles', u: 1.0, v: 0.3, n: 5, r: 0.2 }],
        [{ m: 'plinth', u: 0.5, v: 0.5, h: 1.0, r: 0.38 }, { m: 'marble_bust_01', u: 0.5, v: 0.5, y: 1.0, s: 1.15, tint: 0xc4bccc, spin: 0.9 }, { m: 'candles', u: 1.05, v: 0.3, n: 3, r: 0.18 }],
        [{ m: 'candles', u: 0.36, v: 0.36, n: 8, r: 0.24 }, { m: 'candles', u: 0.95, v: 0.28, n: 3, r: 0.16 }, { m: 'antique_ceramic_vase_01', u: 0.34, v: 1.0, s: 1.6, tint: 0xa49482, r: 0.23 }],
        [{ m: 'antique_ceramic_vase_01', u: 0.42, v: 0.42, s: 2.5, tint: 0xa49482, r: 0.34 }, { m: 'antique_ceramic_vase_01', u: 1.02, v: 0.32, s: 1.7, tint: 0xa49482, r: 0.24 }],
      ],
      compact: [
        [{ m: 'plinth', u: 0.5, v: 0.5, h: 1.0, r: 0.38 }, { m: 'marble_bust_01', u: 0.5, v: 0.5, y: 1.0, s: 1.15, tint: 0xc4bccc, spin: 0.9 }],
        [{ m: 'antique_ceramic_vase_01', u: 0.42, v: 0.42, s: 2.5, tint: 0xa49482, r: 0.34 }],
        [{ m: 'candles', u: 0.36, v: 0.36, n: 8, r: 0.24 }, { m: 'candles', u: 0.3, v: 0.74, n: 3, r: 0.14 }],
      ],
    },
    tile: 0x857a74,
    ceiling: 0x2a2630,
    textures: {
      floor: { asset: 'monastery_stone_floor', tint: 0xa8a2b0, fallback: 0x5e5650, tile: 3, roughness: 1, normal: 1.1 },
      wall: { asset: 'castle_wall_slates', tint: 0x9490b4, fallback: 0x56505c, tile: 3, roughness: 1, normal: 1.3 },
    },
    grading: {
      shadows: [0.016, -0.006, 0.04], // violet in the darks
      highlights: [0.035, 0.015, -0.02], // candle amber in the lights
      contrast: 0.26,
      saturation: 0.92,
      lift: 0.01,
      vignette: 0.46,
      grain: 0.035,
    },
  },
  flooded: {
    id: 'flooded',
    name: 'Flooded Halls',
    traps: ['moving_floor', 'dropping_tiles'],
    // Ankle-deep dark teal water, moss brick, cold blue-green light.
    fog: { color: 0x05171a, density: 0.06 },
    sky: 0x030b0c,
    hemi: { sky: 0x8ccad6, ground: 0x12302c, intensity: 3.4 },
    torch: 0x8fe0d2,
    torchBase: 22,
    flame: 0x9ff4e4,
    lantern: 0xcfe8ff,
    exposure: 1.6,
    noCeiling: false,
    water: true,
    embers: false,
    accent: '#5fe0cf', // matches body[data-theme] in play.css
    env: { top: 0x1c3c40, bottom: 0x061416, glow: 0x8fe0d2, intensity: 0.35 },
    props: {
      chance: 0.8,
      sets: [
        [{ m: 'wine_barrel_01', u: 0.45, v: 0.45, tint: 0xa4ae9c, r: 0.4, spin: 6.3 }, { m: 'wooden_bucket_01', u: 1.08, v: 0.3, tint: 0x98a494, r: 0.22, spin: 6.3 }],
        [{ m: 'wooden_crate_02', u: 0.32, v: 0.75, tint: 0x98a494, r: 0.3, len: 0.3, spin: 0.12 }, { m: 'wooden_bucket_01', u: 0.98, v: 0.3, tint: 0x98a494, r: 0.22, spin: 6.3 }],
        [{ m: 'wooden_crate_02', u: 0.32, v: 0.74, tint: 0x98a494, r: 0.3, len: 0.3, spin: 0.1 }, { m: 'wooden_crate_02', u: 0.34, v: 0.7, y: 0.44, tint: 0x98a494, spin: 0.3 }],
        [{ m: 'wine_barrel_01', u: 0.45, v: 0.45, tint: 0xa4ae9c, r: 0.38, spin: 6.3 }, { m: 'wine_barrel_01', u: 0.42, v: 1.2, tint: 0xa4ae9c, r: 0.38, spin: 6.3 }],
      ],
      compact: [
        [{ m: 'wine_barrel_01', u: 0.46, v: 0.46, tint: 0xa4ae9c, r: 0.4, spin: 6.3 }],
        [{ m: 'wooden_bucket_01', u: 0.34, v: 0.34, tint: 0x98a494, r: 0.22, spin: 6.3 }, { m: 'wooden_bucket_01', u: 0.3, v: 0.76, tint: 0x98a494, r: 0.14, s: 0.8, spin: 6.3 }],
      ],
    },
    tile: 0x5c6a62,
    ceiling: 0x14201e,
    textures: {
      floor: { asset: 'mossy_cobblestone', tint: 0x9ab0a8, fallback: 0x4a5448, tile: 3, roughness: 0.55, normal: 1.1 },
      wall: { asset: 'mossy_brick', tint: 0xd8f0e8, gain: 2.4, fallback: 0x3c4a36, tile: 3, roughness: 0.8, normal: 1.4 },
    },
    grading: {
      shadows: [-0.02, 0.012, 0.03], // deep teal
      highlights: [-0.01, 0.025, 0.03], // cold cyan glints
      contrast: 0.24,
      saturation: 1.0,
      lift: 0.012,
      vignette: 0.48,
      grain: 0.03,
    },
  },
  void: {
    id: 'void',
    name: 'Checkered Void',
    traps: ['dropping_tiles', 'vanishing_wall', 'lava'],
    // A polished checker floor, white walls, no ceiling, a pure black sky:
    // clean, flat, cold and wrong. A thin black fog lets far rooms fall into nothing.
    fog: { color: 0x000000, density: 0.022 },
    sky: 0x000000,
    hemi: { sky: 0xe6ecff, ground: 0x4a505e, intensity: 2.0 },
    torch: 0xdfe8ff,
    torchBase: 9,
    flame: 0xe8f0ff,
    lantern: 0xf4f6ff,
    exposure: 1.25,
    noCeiling: true,
    water: false,
    embers: false,
    accent: '#f2f2f2', // matches body[data-theme] in play.css
    // Almost nothing: now and then one white bust on a white plinth, its face to the corner.
    props: {
      chance: 0.22, // sparse on purpose: a lone watcher now and then
      sets: [
        [{ m: 'plinth', u: 0.6, v: 0.6, h: 1.1, r: 0.36 }, { m: 'marble_bust_01', u: 0.6, v: 0.6, y: 1.1, s: 1.2, face: 'corner', spin: 0.2 }],
      ],
      compact: [
        [{ m: 'plinth', u: 0.52, v: 0.52, h: 1.1, r: 0.36 }, { m: 'marble_bust_01', u: 0.52, v: 0.52, y: 1.1, s: 1.2, face: 'corner', spin: 0.2 }],
      ],
    },
    tile: 0xd8d8d8,
    ceiling: 0x000000,
    textures: {
      floor: { asset: null, generated: 'checker', tint: 0xd8d8dc, fallback: 0x808080, tile: 3, roughness: 0.5, env: 0.06 },
      wall: { asset: 'white_plaster_02', tint: 0xe4e8f0, fallback: 0xc8ccd4, tile: 3, roughness: 1, normal: 0.6 },
    },
    grading: {
      shadows: [-0.01, 0.0, 0.025], // cold
      highlights: [0.0, 0.005, 0.02],
      contrast: 0.42,
      saturation: 0.55,
      lift: 0.0,
      vignette: 0.58,
      grain: 0.045,
    },
  },
  foundry: {
    id: 'foundry',
    name: 'Foundry',
    traps: ['lava', 'moving_floor', 'saw'],
    // Iron tread plate and rusted sheet walls lit orange from below; embers drift up.
    fog: { color: 0x170904, density: 0.05 },
    sky: 0x0a0402,
    hemi: { sky: 0x40363a, ground: 0xd8601e, intensity: 2.6 },
    torch: 0xff8a3a,
    torchBase: 11, // low: torches hang on sconces close to iron walls, which otherwise blow out
    flame: 0xff7a2a,
    lantern: 0xffc080,
    exposure: 1.6,
    noCeiling: false,
    water: false,
    embers: true,
    accent: '#ff8a3d', // matches body[data-theme] in play.css
    env: { top: 0x2a2224, bottom: 0x8a3a12, glow: 0xff8a3a, intensity: 0.3 },
    shafts: { color: 0xff9a52, strength: 0.32 },
    props: {
      chance: 0.8,
      sets: [
        [{ m: 'barrel_03', u: 0.38, v: 0.38, tint: 0xe8b898, r: 0.34, spin: 6.3 }, { m: 'coals', u: 0.38, v: 0.38, y: 0.94 }, { m: 'barrel_03', u: 1.04, v: 0.36, tint: 0xc89c84, r: 0.34, spin: 6.3 }],
        [{ m: 'anvil', u: 0.68, v: 0.5, r: 0.3, len: 0.16, spin: 0.4 }, { m: 'barrel_03', u: 0.36, v: 1.24, tint: 0xe8b898, r: 0.34, spin: 6.3 }, { m: 'coals', u: 0.36, v: 1.24, y: 0.94 }],
        [{ m: 'wooden_crate_02', u: 0.32, v: 0.75, tint: 0x8a7a70, r: 0.3, len: 0.3, spin: 0.12 }, { m: 'barrel_03', u: 0.98, v: 0.36, tint: 0xe8b898, r: 0.34, spin: 6.3 }],
      ],
      compact: [
        [{ m: 'barrel_03', u: 0.4, v: 0.4, tint: 0xe8b898, r: 0.34, spin: 6.3 }, { m: 'coals', u: 0.4, v: 0.4, y: 0.94 }],
        [{ m: 'barrel_03', u: 0.4, v: 0.4, tint: 0xc89c84, r: 0.34, spin: 6.3 }, { m: 'coals', u: 0.4, v: 0.4, y: 0.94 }],
      ],
    },
    tile: 0x5a4a40,
    ceiling: 0x1a120e,
    textures: {
      floor: { asset: 'metal_plate', tint: 0xb8a89c, fallback: 0x4a3a30, tile: 1.5, roughness: 0.9, metalness: 0.55, normal: 1.2, env: 0.25 },
      wall: { asset: 'rusty_metal_02', tint: 0x6a625e, fallback: 0x4a3a32, tile: 3, roughness: 0.95, metalness: 0.3, normal: 1.2, env: 0.2 },
    },
    grading: {
      shadows: [0.02, -0.004, -0.018], // warm umber darks
      highlights: [0.06, 0.012, -0.04], // molten orange lights
      contrast: 0.3,
      saturation: 1.12,
      lift: 0.01,
      vignette: 0.5,
      grain: 0.04,
    },
  },
};

const ORDER = ['crypt', 'flooded', 'void', 'foundry'];

// Level 1 → crypt (cycle 0) … level 5 → crypt again (cycle 1).
export function themeFor(levelNumber) {
  const k = Math.max(0, Math.floor(levelNumber) - 1);
  return { theme: THEMES[ORDER[k % ORDER.length]], cycle: Math.floor(k / ORDER.length) };
}

// The hazard level GOD builds at: one harder each time the cycle repeats, at most 3.
export const hazardLevelFor = (levelNumber) => Math.min(3, 1 + themeFor(levelNumber).cycle);

// Where a theme's maps live; null for a surface with a generated texture.
export function texturePaths(theme) {
  const paths = (surface) => {
    if (!theme.textures[surface].asset) return null;
    const at = (map) => `/assets/textures/${theme.id}/${surface}_${map}.jpg`;
    return { diff: at('diff'), nor: at('nor'), rough: at('rough') };
  };
  return { floor: paths('floor'), wall: paths('wall') };
}

// The level a trap GOD asks for is built at: at most this cycle's hazard level
// (Global Constraints: min(3, 1 + cycle)); a lower ask stands, anything
// missing or not a number means the cycle's level.
export function trapLevel(want, levelNumber) {
  const cap = hazardLevelFor(levelNumber);
  const n = typeof want === 'number' && Number.isFinite(want) ? Math.round(want) : cap;
  return Math.max(1, Math.min(cap, n));
}

// ---- set dressing ----

const CELL_M = 3; // grid.js CELL (kept local: this file stays free of grid imports)
const FACE = 1.3; // a wall's inner face, metres from its cell's centre
const PROCEDURAL = new Set(['candles', 'plinth', 'anvil', 'coals']);

// Where a room may be dressed: its corner cells, each with the corner that
// faces both of its walls, unless the cell is a door cell or beside one (any
// exit, open, potential, sealed or hidden, and the door it was entered by).
// At most 4 (a room has 4 corners); a 3-cell room with doors on every wall has none.
// rng only shuffles the order.
export function propSpots(block, rng = Math.random) {
  if (block.kind !== 'room') return [];
  // Door cells: exits in any state (hidden, sealed, split halves) and the entry.
  const doors = [...block.exits.map((e) => e.cell), ...(block.entry ? [block.entry.cell] : [])];
  const onDoor = (i, j) => doors.some(([a, b]) => a === i && b === j);
  const nearDoor = (i, j) => doors.some(([a, b]) => Math.abs(a - i) + Math.abs(b - j) === 1);
  const i1 = block.i0 + block.w - 1;
  const j1 = block.j0 + block.h - 1;
  const corners = [[block.i0, block.j0, 'NW'], [i1, block.j0, 'NE'], [block.i0, j1, 'SW'], [i1, j1, 'SE']];
  const spots = corners.filter(([i, j]) => !onDoor(i, j)).map(([i, j, corner]) => ({ i, j, corner, nearDoor: nearDoor(i, j) }));
  for (let k = spots.length - 1; k > 0; k--) {
    const n = Math.floor(rng() * (k + 1));
    [spots[k], spots[n]] = [spots[n], spots[k]];
  }
  return spots;
}

function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(text) {
  let h = 2166136261;
  for (let k = 0; k < text.length; k++) h = Math.imul(h ^ text.charCodeAt(k), 16777619);
  return h >>> 0;
}

// The props a room wears: the same every time for the same level and room,
// and each corner rolls on its own, so a door opening elsewhere in the room
// never changes it (render.js draws them, main.js walks around them). A
// corner with a doorway in the next cell gets a compact set. Each prop is
// { i, j, corner, items: [{ ...item, x, z, yaw, seed }], blockers: [{ x, z, r }] }.
export function roomProps(level, block, theme) {
  const look = theme?.props;
  if (!look || block.kind !== 'room') return [];
  const key = `${level.number}:${block.id}:${theme.id}`;
  const out = [];
  for (const spot of propSpots(block, mulberry32(hash(key)))) {
    const rng = mulberry32(hash(`${key}:${spot.corner}`));
    const sets = spot.nearDoor ? look.compact ?? [] : look.sets;
    const pick = rng();
    const set = sets[Math.floor(rng() * sets.length)];
    const swap = rng() < 0.5; // which wall the cluster leans on
    if (pick >= look.chance || !set) continue;
    const sx = spot.corner.includes('W') ? -1 : 1;
    const sz = spot.corner.includes('N') ? -1 : 1;
    const cx = spot.i * CELL_M;
    const cz = spot.j * CELL_M;
    const items = set.map((it) => {
      const u = swap ? it.v : it.u;
      const v = swap ? it.u : it.v;
      const base = it.face === 'corner' ? Math.atan2(sx, sz) : (swap ? Math.PI / 2 : 0);
      const yaw = base + (it.rot ?? 0) + (rng() - 0.5) * (it.spin ?? 0.4);
      return { ...it, x: cx + sx * (FACE - u), z: cz + sz * (FACE - v), yaw, seed: rng() };
    });
    const blockers = items.filter((it) => it.r).flatMap((it) => (it.len
      ? [-1, 1].map((k) => ({ x: it.x + Math.sin(it.yaw) * it.len * k, z: it.z + Math.cos(it.yaw) * it.len * k, r: it.r }))
      : [{ x: it.x, z: it.z, r: it.r }]));
    out.push({ i: spot.i, j: spot.j, corner: spot.corner, items, blockers });
  }
  return out;
}

// The Poly Haven models a theme's props use, and where each one's glTF lives.
export function propModels(theme) {
  const ids = new Set();
  for (const set of [...(theme?.props?.sets ?? []), ...(theme?.props?.compact ?? [])]) for (const it of set) if (!PROCEDURAL.has(it.m)) ids.add(it.m);
  return [...ids].map((id) => ({ id, url: `/assets/props/${id}/${id}.gltf` }));
}
