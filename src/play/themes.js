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
    torchBase: 11, // low: a torch 1.3 m from a corridor's iron walls otherwise blows out
    flame: 0xff7a2a,
    lantern: 0xffc080,
    exposure: 1.6,
    noCeiling: false,
    water: false,
    embers: true,
    accent: '#ff8a3d', // matches body[data-theme] in play.css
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
