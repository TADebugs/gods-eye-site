// GOD's three spawns. Behaviour and speeds follow the Unity scripts
// (WhiteAngelAI.cs, RedAngelAI.cs, FoxAI.cs); damage values follow
// Tanmay's design (white 2 HP, red 5 HP, fox drop heals to full).
import * as THREE from 'three';
import { cloneModel, fitModel } from './models.js';
import { CELL, blockAt, canStand, flowField, flowStep, lineOfSight, toCell, toWorld } from './grid.js';

// Scratch vectors (the frame loop allocates nothing per enemy).
const tmpTo = new THREE.Vector3();
const tmpFwd = new THREE.Vector3();
const tmpRed = new THREE.Vector3();

// On High one spot light casts shadows. An angel's robe, hood and wings cast
// them; its hands, head, eyes and halo don't (small, and they would only
// speckle the robe). userData.noShadow marks what doesn't.
const ANGEL_SHADOW_PARTS = new Set(['robe', 'hood', 'wing_L', 'wing_R']);
const castsShadow = (o) => o.isMesh && !o.userData.noShadow;
// The model angel's culling sphere, in its own frame (metres): wings out to
// ±1.6 m and flapping, hands up to 3 m mid-reveal, the halo at 2.5 m.
const ANGEL_BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 1.25, 0), 2.4);

export const RULES = {
  white: { speed: 3, reach: 1.7, damage: 2, cooldown: 1.5, max: 3 },
  red: { speed: 2.5, sight: 22, reach: 1.7, damage: 5, cooldown: 2, gazeCone: 22.5, freeze: 3, freezeCooldown: 2, max: 1 },
  fox: { speed: 5, flee: 12, summonAfter: 60, max: 1 },
};

// A tall, faceless, hooded statue with fanned feather wings. White angels
// weep into their hands; the red angel's hands are down and its eyes burn.
// This procedural angel is the fallback until (or unless) angel.glb loads.
function featherGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-0.05, 0);
  s.quadraticCurveTo(-0.11, 0.55, 0, 1);
  s.quadraticCurveTo(0.11, 0.55, 0.05, 0);
  s.lineTo(-0.05, 0);
  return new THREE.ShapeGeometry(s, 6);
}
const FEATHER = featherGeometry();

function robeGeometry() {
  const profile = [[0.02, 0], [0.6, 0], [0.56, 0.1], [0.45, 0.7], [0.36, 1.2], [0.35, 1.5], [0.32, 1.64], [0.2, 1.76], [0.1, 1.82], [0.02, 1.84]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(profile, 28);
  const pos = geo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
    const fold = 1 + Math.sin(Math.atan2(z, x) * 9) * 0.06 * Math.max(0, 1 - y / 1.5);
    pos.setX(k, x * fold);
    pos.setZ(k, z * fold);
  }
  geo.computeVertexNormals();
  return geo;
}

// Glows don't carry their own lights: each asks the fixed accent pool
// (render.js, lightpool.js) for one, so the scene's light count never changes.
// A request: where (anchor + offset, local), colour, intensity, reach, and
// priority (a revealing or revealed red angel first, then the nearest).
// Emissive materials keep everything readable when it gets no light.
export const ACCENT_PRIORITY = { red: 2, glow: 1 };
function accent(anchor, { color, intensity, distance, offset = [0, 0, 0], priority = ACCENT_PRIORITY.glow }) {
  const req = { anchor, offset: new THREE.Vector3(...offset), color: new THREE.Color(color), intensity, distance, priority, x: 0, y: 0, z: 0 };
  anchor.userData.accent = req;
  return req;
}

// The disguised red angel's light and colours bleed from white to red over
// the reveal (k = 0 white, 1 red). Shared by the model and the fallback.
const GLOW = {
  white: { color: new THREE.Color(0xfff1d0), intensity: 2.2, distance: 4 },
  red: { color: new THREE.Color(0xff2a2a), intensity: 3, distance: 6 },
};
function angelGlow(anchor, red, pos) {
  const p = red ? GLOW.red : GLOW.white;
  return accent(anchor, { color: p.color, intensity: p.intensity, distance: p.distance, offset: red ? pos.red : pos.white, priority: red ? ACCENT_PRIORITY.red : ACCENT_PRIORITY.glow });
}
function lerpGlow(glow, pos, k) {
  glow.color.lerpColors(GLOW.white.color, GLOW.red.color, k);
  glow.intensity = THREE.MathUtils.lerp(GLOW.white.intensity, GLOW.red.intensity, k);
  glow.distance = THREE.MathUtils.lerp(GLOW.white.distance, GLOW.red.distance, k);
  glow.offset.set(...pos.white).lerp(tmpRed.set(...pos.red), k);
  glow.priority = k > 0 ? ACCENT_PRIORITY.red : ACCENT_PRIORITY.glow; // its light is the reveal: it wins a slot
}
const lerpHex = (target, a, b, k) => target.setHex(a).lerp(new THREE.Color(b), k);

// look: 'white', 'red', or 'disguised' (a red angel that looks white until
// userData.reveal(k) runs it to red; reveal(1) leaves it fully red).
function angelMesh(look) {
  const red = look === 'red';
  const g = new THREE.Group();
  const C = { robe: [0xa6a49d, 0x7a0a12], robeE: [0x101112, 0x220003], feather: [0x9b9a94, 0x3d070b], featherE: [0x0a0a0b, 0x120002], eye: [0x020202, 0xff3a22] };
  const at = (pair) => (red ? pair[1] : pair[0]);
  const robeMat = new THREE.MeshStandardMaterial({ color: at(C.robe), emissive: at(C.robeE), roughness: 0.92 });
  const shadow = new THREE.MeshBasicMaterial({ color: 0x020202 });
  const robe = new THREE.Mesh(robeGeometry(), robeMat);
  const hoodMat = robeMat.clone();
  hoodMat.side = THREE.DoubleSide;
  // Open at the front (-z) so the face is a hole of darkness.
  const hood = new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 14, Math.PI * 1.5 + 0.7, Math.PI * 2 - 1.4, 0, Math.PI * 0.72), hoodMat);
  hood.position.y = 1.96;
  hood.scale.set(1, 1.2, 1.1);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), shadow);
  face.position.set(0, 1.94, 0.02);
  face.userData.noShadow = true;
  g.add(robe, hood, face);

  // Arms: white angels cover their face, the red angel stares.
  const POSE = {
    white: (side) => ({ arm: [[side * 0.19, 1.68, -0.18], [-1.0, 0, side * -0.5]], hand: [[side * 0.065, 1.95, -0.3], [0.95, 1.5, 0.55]] }),
    red: (side) => ({ arm: [[side * 0.36, 1.32, -0.02], [0, 0, side * 0.12]], hand: [[side * 0.4, 0.98, -0.04], [1, 1, 1]] }),
  };
  const arms = [];
  const posed = (arm, hand, side, k) => {
    const w = POSE.white(side), r = POSE.red(side);
    const L = THREE.MathUtils.lerp;
    arm.position.set(...w.arm[0].map((v, i) => L(v, r.arm[0][i], k)));
    arm.rotation.set(...w.arm[1].map((v, i) => L(v, r.arm[1][i], k)));
    hand.position.set(...w.hand[0].map((v, i) => L(v, r.hand[0][i], k)));
    hand.scale.set(...w.hand[1].map((v, i) => L(v, r.hand[1][i], k)));
  };
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.62, 4, 8), robeMat);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), robeMat);
    posed(arm, hand, side, red ? 1 : 0);
    arm.userData.noShadow = hand.userData.noShadow = true;
    g.add(arm, hand);
    arms.push([arm, hand, side]);
  }

  // Wings: a fan of long feathers on each side.
  const featherMat = new THREE.MeshStandardMaterial({ color: at(C.feather), emissive: at(C.featherE), side: THREE.DoubleSide, roughness: 0.95, transparent: true, opacity: 0.92 });
  const wings = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Group();
    wing.position.set(side * 0.16, 1.62, 0.2);
    for (let row = 0; row < 2; row++) {
      for (let f = 0; f < 11; f++) {
        const feather = new THREE.Mesh(FEATHER, featherMat);
        const t = f / 10;
        const len = (0.55 + Math.sin(t * Math.PI * 0.85) * 0.95) * (row ? 0.62 : 1);
        feather.scale.set(row ? 1.2 : 1, len, 1);
        feather.rotation.z = side * (-0.2 - t * 1.7);
        feather.position.set(side * t * 0.1, row * 0.05, row * -0.02);
        wing.add(feather);
      }
    }
    wing.rotation.y = side * -0.55;
    g.add(wing);
    wings.push(wing);
  }

  // The halo stays as it spawned (a disguised red angel keeps its white halo).
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.018, 6, 40), new THREE.MeshBasicMaterial({ color: red ? 0xff3b2a : 0xffe2a0 }));
  halo.rotation.x = Math.PI / 2 - 0.25;
  halo.position.set(0, 2.42, 0.06);
  halo.userData.noShadow = true;
  g.add(halo);

  let eyeMat = null;
  if (look !== 'white') {
    eyeMat = new THREE.MeshBasicMaterial({ color: at(C.eye) });
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), eyeMat);
      eye.scale.set(1.6, 0.7, 1);
      eye.position.set(side * 0.06, 1.97, -0.17);
      eye.userData.noShadow = true;
      g.add(eye);
    }
  }
  const pos = { white: [0, 2.5, 0], red: [0, 2.1, -0.9] };
  const glow = angelGlow(g, red, pos);
  g.userData.wings = wings;
  if (look === 'disguised') {
    g.userData.reveal = (k) => {
      lerpHex(robeMat.color, C.robe[0], C.robe[1], k);
      lerpHex(robeMat.emissive, C.robeE[0], C.robeE[1], k);
      hoodMat.color.copy(robeMat.color);
      hoodMat.emissive.copy(robeMat.emissive);
      lerpHex(featherMat.color, C.feather[0], C.feather[1], k);
      lerpHex(featherMat.emissive, C.featherE[0], C.featherE[1], k);
      lerpHex(eyeMat.color, C.eye[0], C.eye[1], k);
      for (const [arm, hand, side] of arms) posed(arm, hand, side, k);
      lerpGlow(glow, pos, k);
    };
  }
  return g;
}

// The Blender angel (tools/build_angel.py): metric, feet at y = 0, face at
// y = 1.95, hood crown 2.28 m, facing +Z. Per-variant materials are made once
// per loaded model and shared by every clone (never disposed per angel).
const ANGEL_WING_SCALE = 1; // owner prefers the full authored ±1.6 m span (tips may graze 3 m corridor walls)
const angelMatCache = new WeakMap();
function angelMaterials(model, red) {
  let cache = angelMatCache.get(model);
  if (!cache) {
    const src = {};
    model.scene.traverse((o) => { if (o.isMesh && !Array.isArray(o.material)) src[o.material.name] = o.material; });
    angelMatCache.set(model, (cache = { src }));
  }
  const key = red ? 'red' : 'white';
  if (cache[key]) return cache[key];
  const { src } = cache;
  // Clones keep vertexColors (the baked AO) and the authored roughness/sides.
  const tint = (name, color, emissive) => {
    const m = src[name]?.clone();
    if (!m) return undefined;
    m.color.setHex(color);
    m.emissive.setHex(emissive);
    m.emissiveIntensity = 1;
    m.userData.shared = true;
    return m;
  };
  const mats = red
    ? {
      angel_stone: tint('angel_stone', 0x8c0d16, 0x260004),
      angel_wing: tint('angel_wing', 0x5c0a10, 0x140002),
      angel_eyes: src.angel_eyes, // as authored: emissive red at strength 6, so it blooms
    }
    : {
      angel_stone: tint('angel_stone', 0xc4c1ba, 0x0e0f11),
      angel_wing: tint('angel_wing', 0xbab7b1, 0x0b0c0d),
      angel_eyes: src.angel_shadow, // hands cover the face; no glow behind them
    };
  cache[key] = mats;
  return mats;
}

// Clones come with culling off (models.js; right for the skinned fox). The
// angel isn't skinned: each part gets one sphere round the whole angel, in
// that part's own frame (set once per shared geometry), and culling back on,
// so an angel behind a wall or the player isn't drawn.
const culledGeometry = new WeakSet();
function cullAngel(root) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4();
  const rootInv = root.matrixWorld.clone().invert();
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    if (!culledGeometry.has(o.geometry)) {
      toRoot.multiplyMatrices(rootInv, o.matrixWorld);
      const sphere = ANGEL_BOUNDS.clone().applyMatrix4(toRoot.clone().invert());
      o.geometry.boundingSphere = sphere;
      culledGeometry.add(o.geometry);
    }
    o.frustumCulled = true;
  });
}

function angelModel(model, look) {
  const red = look === 'red';
  const { root, mixer, actions } = cloneModel(model);
  const white = angelMaterials(model, false);
  const blood = angelMaterials(model, true);
  const mats = red ? blood : white;
  const slots = []; // [mesh, authored material name] for the reveal
  let hands = null;
  // A straight weep -> lower blend sinks the hands into the mantle halfway
  // (both poses are deltas from arms hanging under it), so the path bulges:
  // the extra sin() share pushes the hands out in front while they come down.
  const HAND_BULGE = 0.35;
  const pose = (k) => {
    if (!hands) return;
    const d = hands.morphTargetDictionary;
    const bulge = HAND_BULGE * Math.sin(Math.PI * k);
    hands.morphTargetInfluences.fill(0);
    if (d.weep !== undefined) hands.morphTargetInfluences[d.weep] = 1 - k + bulge;
    if (d.lower !== undefined) hands.morphTargetInfluences[d.lower] = k + bulge;
  };
  root.traverse((o) => {
    if (!o.isMesh) return;
    const name = o.material?.name;
    slots.push([o, name]);
    if (mats[name]) o.material = mats[name];
    // Hands: weep (white) or lower (red) shape key; only the reveal blends them.
    if (o.morphTargetDictionary && o.morphTargetInfluences) hands = o;
    if (o.name.startsWith('wing_')) o.scale.setScalar(ANGEL_WING_SCALE);
    o.userData.noShadow = !ANGEL_SHADOW_PARTS.has(o.name);
  });
  cullAngel(root);
  pose(red ? 1 : 0);
  const turn = new THREE.Group();
  turn.rotation.y = Math.PI; // the game's enemies face -Z
  turn.add(root);
  const g = new THREE.Group();
  g.add(turn);
  // White glow in front of the face, not over the crown (a light right above
  // the hood blows the pale stone out).
  const pos = { white: [0, 2.7, -0.8], red: [0, 2.1, -0.9] };
  const glow = angelGlow(g, red, pos);
  // No mixer updates while it waits or shudders: a statue keeps the rest pose.
  g.userData.anim = { mixer, actions, current: null };
  if (look === 'disguised') {
    // Mid-reveal this angel needs its own colours: temporary clones, freed
    // when it finishes (shared red materials) or is removed (remove()).
    let temp = null;
    const src = angelMatCache.get(model).src;
    g.userData.reveal = (k) => {
      pose(k);
      lerpGlow(glow, pos, k);
      if (k >= 1) {
        for (const [o, name] of slots) if (blood[name]) o.material = blood[name];
        if (temp) Object.values(temp).forEach((m) => m.dispose());
        temp = g.userData.tempMats = null;
        return;
      }
      if (!temp) {
        temp = g.userData.tempMats = {
          angel_stone: white.angel_stone.clone(),
          angel_wing: white.angel_wing.clone(),
          angel_eyes: src.angel_eyes.clone(),
        };
        for (const m of Object.values(temp)) m.userData.shared = false;
        for (const [o, name] of slots) if (temp[name]) o.material = temp[name];
      }
      for (const name of ['angel_stone', 'angel_wing']) {
        temp[name].color.lerpColors(white[name].color, blood[name].color, k);
        temp[name].emissive.lerpColors(white[name].emissive, blood[name].emissive, k);
      }
      temp.angel_eyes.color.lerpColors(src.angel_shadow.color, src.angel_eyes.color, k);
      temp.angel_eyes.emissiveIntensity = src.angel_eyes.emissiveIntensity * k;
    };
  }
  return g;
}

// ---- the red angel's disguise ----------------------------------------------
// A red angel spawns looking like a white angel. When it first sees the player
// (awake, in range, clear line of sight; where the player looks doesn't
// matter) it stops, turns to them and over REVEAL_MS lowers its hands and
// bleeds red.
// - The first reveal of a run is forced: the player is held from its start
//   (holdUntil) and their camera locked on its face; the whole freeze, reveal
//   included, is freezeMs, so freezeFor at the end is what remains.
// - Later reveals don't hold the player; freezeFor at the end is a full freezeMs.
// Pure: returns the next state and what to do (freezeFor 0 = no freeze now).
export const REVEAL_MS = 900;
export function stepReveal(state, { now, sees, waiting, first, freezeMs = RULES.red.freeze * 1000 }) {
  const idle = { state, start: false, holdUntil: null, freezeFor: 0 };
  if (state.phase === 'hidden') {
    if (waiting || !sees) return { ...idle, t: 0 };
    const forced = !!first;
    return { state: { phase: 'revealing', at: now, forced }, start: true, holdUntil: forced ? now + freezeMs : null, freezeFor: 0, t: 0 };
  }
  if (state.phase === 'revealing') {
    const t = Math.min(1, (now - state.at) / REVEAL_MS);
    if (t < 1) return { ...idle, t };
    const freezeFor = state.forced ? Math.max(0, state.at + freezeMs - now) : freezeMs;
    return { state: { phase: 'revealed', at: state.at, forced: state.forced }, start: false, holdUntil: null, freezeFor, t: 1 };
  }
  return { ...idle, t: 1 };
}

function foxMesh() {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0xf1eee6, roughness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2522 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.55, 4, 10), fur);
  body.rotation.x = Math.PI / 2;
  body.position.y = 0.45;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.42, 8), fur);
  head.rotation.x = -Math.PI / 2;
  head.position.set(0, 0.6, -0.5);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 5), dark);
  nose.position.set(0, 0.6, -0.72);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.6, 8), fur);
  tail.rotation.x = Math.PI / 2 + 0.5;
  tail.position.set(0, 0.58, 0.55);
  g.add(body, head, nose, tail);
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 4), fur);
    ear.position.set(side * 0.09, 0.82, -0.42);
    g.add(ear);
    for (const end of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 5), fur);
      leg.position.set(side * 0.12, 0.16, end * 0.24);
      g.add(leg);
    }
  }
  accent(g, { color: 0xbfe8ff, intensity: 2.5, distance: 4, offset: [0, 0.8, 0] });
  return g;
}

// The Khronos fox, ~0.6 m tall; one mixer per fox, cloned with its skeleton.
function foxModel(model) {
  const { root, mixer, actions } = cloneModel(model);
  const g = new THREE.Group();
  g.add(fitModel(root, 0.6));
  accent(g, { color: 0xbfe8ff, intensity: 1.2, distance: 4, offset: [0, 1.2, 0] });
  g.userData.anim = { mixer, actions, current: null };
  playAnim(g, 'Survey');
  return g;
}

function playAnim(mesh, name) {
  const a = mesh.userData.anim;
  if (!a || a.current === name || !a.actions[name]) return;
  const next = a.actions[name];
  next.reset().fadeIn(0.2).play();
  a.actions[a.current]?.fadeOut(0.2);
  a.current = name;
}

function healthMesh() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x7dff9c, emissive: 0x2fbf5a, emissiveIntensity: 0.9 });
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.16), m), new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.5, 0.16), m));
  accent(g, { color: 0x7dff9c, intensity: 4, distance: 4 });
  g.position.y = 1;
  return g;
}

const SHUDDER_MS = 300;

export function createEnemies(scene, hooks) {
  let models = {}; // loaded glTF characters (models.js); procedural meshes until ready
  const list = [];
  const pickups = [];
  const raycaster = new THREE.Raycaster();
  let freezeUntil = 0;
  let freezeCooldownUntil = 0;
  let lastGaze = 0;
  // A forced reveal's hold on the player, kept apart from freezeUntil so that
  // removing the angel mid-reveal (a sealed road, a new level) lets go of it.
  let hold = null; // { enemy, until }
  const isFrozen = (now) => now < freezeUntil || (hold !== null && now < hold.until);

  function count(type) { return list.filter((e) => e.type === type).length; }

  // waitIn: a room block id. The enemy stands as a statue until the player's
  // cell is inside that room. A red angel spawns disguised as a white one
  // (stepReveal) unless `revealed` (debug).
  function spawn(type, cell, now, { waitIn = null, revealed = false } = {}) {
    if (!cell || count(type) >= RULES[type].max) return null;
    const { x, z } = toWorld(cell[0], cell[1]);
    const disguised = type === 'red' && !revealed;
    const look = type === 'white' ? 'white' : disguised ? 'disguised' : 'red';
    let mesh = null;
    if (type === 'fox' && models.fox) mesh = foxModel(models.fox);
    if (type !== 'fox' && models.angel) {
      try { mesh = angelModel(models.angel, look); } catch (err) { console.warn('angel model failed; using the procedural angel', err); }
    }
    mesh ||= type === 'fox' ? foxMesh() : angelMesh(look);
    mesh.position.set(x, 0, z);
    mesh.scale.setScalar(0.01);
    scene.add(mesh);
    if (mesh.userData.accent) hooks.accents?.add(mesh.userData.accent);
    const enemy = { type, mesh, x, z, born: now, lastHit: 0, alive: true, waitIn, wokeAt: waitIn ? null : now, shudderUntil: 0, reveal: disguised ? { phase: 'hidden', at: 0 } : null };
    mesh.traverse((o) => {
      o.userData.enemy = enemy;
      if (o.isMesh) o.castShadow = castsShadow(o); // the High-only shadow light (render.js)
    });
    list.push(enemy);
    return enemy;
  }

  function remove(enemy) {
    enemy.alive = false;
    if (hold?.enemy === enemy) hold = null;
    scene.remove(enemy.mesh);
    hooks.accents?.delete(enemy.mesh.userData.accent);
    const anim = enemy.mesh.userData.anim;
    if (anim) { anim.mixer.stopAllAction(); anim.mixer.uncacheRoot(anim.mixer.getRoot()); }
    const temp = enemy.mesh.userData.tempMats; // a model angel removed mid-reveal
    if (temp) Object.values(temp).forEach((m) => m.dispose());
    enemy.mesh.traverse((o) => {
      if (o.isSkinnedMesh) o.skeleton.dispose();
      if (o.userData.shared) return; // owned by the loaded model, reused by the next clone
      if (o.geometry && o.geometry !== FEATHER) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    const k = list.indexOf(enemy);
    if (k >= 0) list.splice(k, 1);
  }

  function step(enemy, level, tx, tz, speed, dt) {
    const dx = tx - enemy.x;
    const dz = tz - enemy.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    const s = Math.min(d, speed * dt);
    const ok = (x, z) => canStand(level, enemy.x, enemy.z, x, z, 0.3) && (hooks.canPass?.(level, enemy.x, enemy.z, x, z, 0.3) ?? true);
    const x0 = enemy.x;
    const z0 = enemy.z;
    const nx = enemy.x + (dx / d) * s;
    const nz = enemy.z + (dz / d) * s;
    if (ok(nx, enemy.z)) enemy.x = nx;
    if (ok(enemy.x, nz)) enemy.z = nz;
    // Stopped dead against a corner prop: edge round it, trying either side.
    if (enemy.x === x0 && enemy.z === z0) {
      for (const turn of [0.9, -0.9, 1.5, -1.5]) {
        const c = Math.cos(turn);
        const sn = Math.sin(turn);
        const tx2 = x0 + ((dx * c - dz * sn) / d) * s;
        const tz2 = z0 + ((dx * sn + dz * c) / d) * s;
        if (ok(tx2, tz2)) { enemy.x = tx2; enemy.z = tz2; break; }
      }
    }
    // Turn toward the walking direction smoothly instead of snapping.
    const want = Math.atan2(-dx, -dz);
    const turn = Math.atan2(Math.sin(want - enemy.mesh.rotation.y), Math.cos(want - enemy.mesh.rotation.y));
    enemy.mesh.rotation.y += turn * Math.min(1, dt * 8);
  }

  // The red gaze test: within sight, inside the cone ahead of the camera, in clear view.
  function seesFace(enemy, camera, level, player) {
    const to = tmpTo.set(enemy.x, 1.95, enemy.z).sub(camera.position);
    const dist = to.length();
    const forward = tmpFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const angle = THREE.MathUtils.radToDeg(forward.angleTo(to.normalize()));
    return dist < RULES.red.sight && angle < RULES.red.gazeCone && lineOfSight(level, player.x, player.z, enemy.x, enemy.z);
  }

  function freezePlayer(now, ms = RULES.red.freeze * 1000) {
    freezeUntil = Math.max(freezeUntil, now + ms);
    freezeCooldownUntil = freezeUntil + RULES.red.freezeCooldown * 1000;
    hooks.onFreeze(Math.round((freezeUntil - now) / 100) / 10);
  }

  // The disguised angel's own sight: in range with a clear line, facing aside.
  function angelSees(enemy, level, player) {
    return Math.hypot(player.x - enemy.x, player.z - enemy.z) < RULES.red.sight && lineOfSight(level, enemy.x, enemy.z, player.x, player.z);
  }

  function faceToward(enemy, x, z, dt) {
    const want = Math.atan2(-(x - enemy.x), -(z - enemy.z));
    const turn = Math.atan2(Math.sin(want - enemy.mesh.rotation.y), Math.cos(want - enemy.mesh.rotation.y));
    enemy.mesh.rotation.y += turn * Math.min(1, dt * 8);
  }

  // The way to the player, shared by every hunter: one flow field (grid.js),
  // recomputed when the player changes cell or the level's open edges change
  // (a build, a seal), and at least once a second.
  let flow = null; // { level, i, j, open, cells, at, field }
  function flowTo(level, player, now) {
    const [i, j] = toCell(player.x, player.z);
    const f = flow;
    // Rebuilt when the player changes cell or the layout changes (level.edits,
    // grid.js layoutChanged), and at least once a second as a backstop.
    if (!f || f.level !== level || f.i !== i || f.j !== j || f.edits !== level.edits || now - f.at > 1000) {
      flow = { level, i, j, edits: level.edits, at: now, field: flowField(level, [i, j]) };
    }
    return flow.field;
  }
  const chase = [0, 0];
  function chaseTarget(level, enemy, player, now) {
    if (lineOfSight(level, enemy.x, enemy.z, player.x, player.z)) { chase[0] = player.x; chase[1] = player.z; return chase; }
    const next = flowStep(level, flowTo(level, player, now), toCell(enemy.x, enemy.z));
    if (!next) return null;
    const w = toWorld(next[0], next[1]);
    chase[0] = w.x;
    chase[1] = w.z;
    return chase;
  }

  function update(dt, now, level, player, camera, reduced) {
    const frozen = isFrozen(now);

    // Red angel gaze: meeting its eyes freezes you, not it (once revealed).
    if (!frozen && now >= freezeCooldownUntil && now - lastGaze > 100) {
      lastGaze = now;
      const red = list.find((e) => e.type === 'red' && !e.waitIn && (!e.reveal || e.reveal.phase === 'revealed'));
      if (red && seesFace(red, camera, level, player)) freezePlayer(now);
    }

    for (const enemy of [...list]) {
      const r = RULES[enemy.type];
      const grow = Math.min(1, (now - enemy.born) / 600);
      enemy.mesh.scale.setScalar(Math.max(0.01, grow));
      const dist = Math.hypot(player.x - enemy.x, player.z - enemy.z);
      const anim = enemy.mesh.userData.anim;
      if (anim && enemy.type === 'fox') { anim.mixer.update(dt); if (enemy.waitIn || now < enemy.shudderUntil) playAnim(enemy.mesh, 'Survey'); }
      // Angels: frozen stone until awake and past the shudder, then the wings flap.
      if (anim && enemy.type !== 'fox' && !enemy.waitIn && now >= enemy.shudderUntil && !reduced) {
        playAnim(enemy.mesh, 'wing_flap');
        anim.mixer.update(dt);
      }

      if (enemy.waitIn) {
        if (blockAt(level, ...toCell(player.x, player.z)) !== enemy.waitIn) continue;
        enemy.waitIn = null;
        enemy.wokeAt = now;
        enemy.shudderUntil = now + SHUDDER_MS;
        hooks.onWake?.(enemy);
      }
      if (now < enemy.shudderUntil) {
        // The stone shudders awake: a quick wobble on two axes.
        if (!reduced) {
          enemy.mesh.rotation.z = Math.sin(now * 0.12) * 0.08;
          enemy.mesh.rotation.x = Math.sin(now * 0.17 + 1) * 0.035;
        }
        continue;
      }
      enemy.mesh.rotation.z = 0;
      enemy.mesh.rotation.x = 0;

      // A disguised red angel: hunts like a white one until it sees the
      // player, then stops, turns to them and reveals itself (stepReveal).
      const disguise = enemy.reveal && enemy.reveal.phase !== 'revealed' ? enemy.reveal : null;
      const rv = disguise && stepReveal(disguise, {
        now, waiting: false, first: disguise.phase === 'hidden' && (hooks.isFirstReveal?.() ?? false),
        // hooks.canReveal: not while the player is mid-jump or on a trap (hazards.js revealSafe).
        sees: disguise.phase === 'hidden' && (hooks.canReveal?.() ?? true) && angelSees(enemy, level, player),
      });
      if (rv) {
        enemy.reveal = rv.state;
        // A forced reveal holds the player silently from its first frame
        // (onFreeze waits for the hands to come down); lookLock() turns their camera.
        if (rv.holdUntil) hold = { enemy, until: rv.holdUntil };
        if (rv.start) hooks.onReveal?.(enemy, { forced: rv.state.forced });
        // Hands down: the hold becomes a real freeze (below). The run's
        // first-reveal flag is set from here, so a reveal cut short by the
        // angel's removal leaves the next red angel's reveal forced.
        if (rv.state.phase === 'revealed') {
          if (hold?.enemy === enemy) hold = null;
          hooks.onRevealed?.(enemy, { forced: rv.state.forced });
        }
      }

      if (rv && rv.state.phase !== 'hidden') {
        faceToward(enemy, player.x, player.z, dt);
        const k = rv.t * rv.t * (3 - 2 * rv.t); // smoothstep
        enemy.mesh.userData.reveal?.(k);
        if (rv.freezeFor > 0) freezePlayer(now, rv.freezeFor);
      } else if (enemy.type === 'fox') {
        if (now - enemy.wokeAt > r.summonAfter * 1000) {
          hooks.onSummon(enemy);
          remove(enemy);
          continue;
        }
        if (dist < r.flee) {
          const here = toCell(enemy.x, enemy.z);
          let best = null;
          let bestD = -1;
          for (const [di, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const c = [here[0] + di, here[1] + dj];
            if ((di || dj) && !level.open.has(edge(here, c))) continue;
            const w = toWorld(c[0], c[1]);
            const d = Math.hypot(w.x - player.x, w.z - player.z);
            if (d > bestD) { bestD = d; best = w; }
          }
          if (best) step(enemy, level, best.x, best.z, r.speed, dt);
          // Close in and it bolts; a distant player only makes it walk off.
          playAnim(enemy.mesh, dist < r.flee * 0.6 ? 'Run' : 'Walk');
        } else playAnim(enemy.mesh, 'Survey');
      } else {
        // The freeze holds only the player; the red angel walks in and strikes.
        // GOD's angels always know where you are: they hunt along the
        // corridors from anywhere in the dungeon, not only within sight.
        if (dist > 1.1) {
          const target = chaseTarget(level, enemy, player, now);
          if (target) step(enemy, level, target[0], target[1], r.speed, dt);
        }
        if (!disguise && dist < r.reach && now - enemy.lastHit > r.cooldown * 1000) {
          enemy.lastHit = now;
          hooks.onDamage(r.damage, enemy);
        }
      }

      enemy.mesh.position.set(enemy.x, reduced ? 0 : (enemy.type === 'fox' ? 0 : 0.12 + Math.sin(now * 0.003 + enemy.born) * 0.08), enemy.z);
      if (!reduced && enemy.mesh.userData.wings) enemy.mesh.userData.wings.forEach((w, k) => (w.rotation.y = (k ? -1 : 1) * (0.55 + Math.sin(now * 0.004) * 0.18)));
    }

    for (const p of [...pickups]) {
      p.mesh.rotation.y += dt * 1.5;
      if (Math.hypot(player.x - p.x, player.z - p.z) < 1.1) {
        dropPickup(p);
        pickups.splice(pickups.indexOf(p), 1);
        hooks.onHeal();
      }
    }
    return frozen;
  }

  // A pickup leaves the scene with its geometry and material (one per fox kill;
  // the warm-up's sample keeps the program compiled).
  function dropPickup(p) {
    scene.remove(p.mesh);
    hooks.accents?.delete(p.mesh.userData.accent);
    const mats = new Set();
    p.mesh.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); mats.add(o.material); } });
    for (const mat of mats) mat.dispose();
  }

  // Strike (Enter, click or F): a 10 m ray from the eye; any enemy it touches is destroyed (PlayerAttack.cs).
  function strike(camera) {
    raycaster.set(camera.position, tmpFwd.set(0, 0, -1).applyQuaternion(camera.quaternion));
    raycaster.far = 10;
    const hits = raycaster.intersectObjects(list.map((e) => e.mesh), true);
    const enemy = hits[0]?.object.userData.enemy;
    if (!enemy) return null;
    remove(enemy);
    if (enemy.type === 'fox') {
      const mesh = healthMesh();
      mesh.position.x = enemy.x;
      mesh.position.z = enemy.z;
      scene.add(mesh);
      hooks.accents?.add(mesh.userData.accent);
      pickups.push({ mesh, x: enemy.x, z: enemy.z });
    }
    hooks.onKill(enemy);
    return enemy;
  }

  // Enemies standing in any of these blocks leave without dying (a sealed road).
  function removeInBlocks(level, blockIds) {
    const ids = new Set(blockIds);
    let n = 0;
    for (const e of [...list]) {
      if (ids.has(blockAt(level, ...toCell(e.x, e.z)))) { remove(e); n++; }
    }
    return n;
  }

  function clear() {
    flow = null;
    for (const e of [...list]) remove(e);
    for (const p of pickups) dropPickup(p);
    pickups.length = 0;
    freezeUntil = 0;
    freezeCooldownUntil = 0;
    hold = null;
  }

  // The game was paused for ms: every clock here moves on by as much, so a
  // freeze, a reveal (its hold, the eased look and the hands) and the fox's
  // minute resume where they stopped instead of running out during the pause.
  function shift(ms) {
    if (!(ms > 0)) return;
    const later = (t) => (t > 0 ? t + ms : t);
    freezeUntil = later(freezeUntil);
    freezeCooldownUntil = later(freezeCooldownUntil);
    lastGaze = later(lastGaze);
    if (hold) hold.until += ms;
    for (const e of list) {
      e.born += ms;
      e.lastHit = later(e.lastHit);
      if (e.wokeAt !== null) e.wokeAt += ms;
      e.shudderUntil = later(e.shudderUntil);
      if (e.reveal && e.reveal.phase !== 'hidden') e.reveal = { ...e.reveal, at: e.reveal.at + ms };
    }
  }

  // One of everything this module puts in the scene: both angel builds in
  // every look (white, red, disguised mid-reveal), the fox and a pickup. The
  // shader warm-up (render.js warm) compiles them behind the intro and keeps
  // their materials, so a program three.js would free when the last angel of
  // a kind dies stays compiled for the next one.
  function samples() {
    const out = [];
    for (const look of ['white', 'red', 'disguised']) {
      out.push(angelMesh(look));
      if (models.angel) {
        try { out.push(angelModel(models.angel, look)); } catch { /* spawn falls back to the procedural angel too */ }
      }
    }
    for (const m of out) m.userData.reveal?.(0.5); // the reveal's temporary materials
    out.push(foxMesh(), healthMesh());
    if (models.fox) out.push(foxModel(models.fox));
    for (const m of out) m.traverse((o) => { if (o.isMesh) o.castShadow = castsShadow(o); });
    return out;
  }

  return {
    spawn, update, strike, clear, removeInBlocks, shift, samples,
    setModels(m) { models = m || {}; },
    get list() { return list; },
    // During the run's first (forced) reveal the player's camera is held on its face.
    lookLock() {
      const e = list.find((x) => x.reveal?.phase === 'revealing' && x.reveal.forced);
      return e ? { x: e.x, y: 1.95, z: e.z, at: e.reveal.at } : null;
    },
    counts: () => ({ white: count('white'), red: count('red'), fox: count('fox') }),
    frozen: isFrozen,
  };
}

function edge(a, b) {
  const ka = `${a[0]},${a[1]}`;
  const kb = `${b[0]},${b[1]}`;
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

export { CELL };
