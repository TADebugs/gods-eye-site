// Everything three.js: renderer, lights, the meshes for GOD's blocks (which
// rise out of the dark when built), exit markers, the green goal pad, the player's
// body (only GOD's camera sees it) and the two-camera capture.
import * as THREE from 'three';
import { CELL, DIRS, isOpen } from './grid.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createPost, DEFAULT_GRADING } from './post.js';
import { texturePaths } from './themes.js';
import { emberGeometry, emberMaterial, emberPoints, setLavaGlow } from './lava-art.js';

const WALL_H = 5.4;
const RISE_MS = 1300;
export const SLAM_MS = 400; // a sealed road's door slams down
const DUST_MS = 900;
const UNVEIL_MS = 500; // a hidden door's false wall sinks away
const CAPTURE_W = 512;
const CAPTURE_H = 288;
const TORCH_COLOR = 0xff9c4c;

// options.reduced() -> prefers-reduced-motion (post grain and smear hold still).
export function createRenderer(canvas, { reduced = () => false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.4));
  renderer.setSize(innerWidth, innerHeight);
  renderer.setClearColor(0x040807);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.6;

  // A soft room reflection for polished metal (traps opt in; scene.environment stays empty).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060c0a, 0.06);
  // A dim fill (cool from above, warm bounce from the floor) so stone, corners and
  // wall bases read between torches: mid-tones for AO and grading to shape.
  const hemi = new THREE.HemisphereLight(0x9cb5a6, 0x2a2018, 2.6);
  scene.add(hemi);

  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 80);
  camera.rotation.order = 'YXZ';
  camera.layers.enable(2); // ceilings: the player sees them, GOD looks through them
  const godCam = new THREE.PerspectiveCamera(60, CAPTURE_W / CAPTURE_H, 0.1, 80);
  godCam.layers.enable(1);

  // Floor, wall and ceiling are shared by every block (their UVs are in 3 m
  // cells, see cellUv), so a theme's maps go on three materials, not per block.
  const mat = {
    floor: new THREE.MeshStandardMaterial({ color: 0x5e5650, roughness: 1 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x56505c, roughness: 1 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x141a17, roughness: 1 }),
    // Dark and glassy: the ripples' glints carry it, a faint reflection, no milkiness.
    water: new THREE.MeshStandardMaterial({ color: 0x06262a, roughness: 0.24, metalness: 0.1, transparent: true, opacity: 0.72, depthWrite: false, envMap, envMapIntensity: 0.3 }),
    seam: new THREE.MeshBasicMaterial({ color: 0xffc36e }),
    sealed: new THREE.MeshStandardMaterial({ color: 0x2a1410, roughness: 0.9, emissive: 0x3a0804, emissiveIntensity: 0.6 }),
    flame: new THREE.MeshBasicMaterial({ color: 0xffa04c }),
    step: new THREE.MeshBasicMaterial({ color: 0x19c95a }),
    beam: new THREE.MeshBasicMaterial({ color: 0x3dff7d, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
  };

  // Seams and flames go brighter than white only while post-processing is on,
  // so bloom picks them up; on low and in GOD's capture they stay gold/orange
  // (tone mapping would turn a boosted colour near-white, and the capture clips).
  const glows = [];
  let glowOn = false;
  function setGlow(on) {
    glowOn = on;
    setLavaGlow(on);
    for (const g of glows) g.material.color.copy(g.base).multiplyScalar(on ? g.boost : 1);
  }
  function addGlow(material, boost) {
    glows.push({ material, base: material.color.clone(), boost });
    setGlow(glowOn);
  }
  addGlow(mat.seam, 1.6);
  addGlow(mat.flame, 1.9);

  const world = new THREE.Group();
  scene.add(world);
  const blockMeshes = new Map(); // block id -> { group, born }

  // A small pool of real lights follows the player between torches; every
  // torch still has a visible flame.
  const torchSpots = [];
  let theme = null; // the level's look (themes.js); set by applyTheme
  const pool = Array.from({ length: 7 }, () => {
    const light = new THREE.PointLight(TORCH_COLOR, 0, 15, 1.6); // a longer, softer reach than physical
    scene.add(light);
    return light;
  });
  const playerLight = new THREE.PointLight(0xffd9a0, 10, 10, 2);
  scene.add(playerLight);
  let mood = { torches: 1, fog: 1 }; // fog: a multiple of the theme's density

  // The player's body, seen only by GOD.
  const avatar = new THREE.Group();
  const robe = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.5, 10), new THREE.MeshStandardMaterial({ color: 0x3d4a8a, emissive: 0x111a44 }));
  robe.position.y = 0.75;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshStandardMaterial({ color: 0xd8c7a8 }));
  head.position.y = 1.62;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.3, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a }));
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 1.62, -0.3);
  avatar.add(robe, head, nose);
  avatar.traverse((o) => o.layers.set(1));
  scene.add(avatar);

  let wayUpMesh = null;
  const slams = []; // { slab, level, blockId, exitId, born }
  const dusts = []; // { points, vel, born }
  const disguises = new Map(); // exit id -> { group, sinkFrom }
  const slamming = new Set(); // exit ids whose wall the slab stands in for

  function wallAt(group, i, j, dir, kind) {
    const { x, z } = { x: i * CELL, z: j * CELL };
    const { di, dj } = DIRS[dir];
    const ex = x + di * CELL / 2;
    const ez = z + dj * CELL / 2;
    const alongX = dj !== 0;
    const wall = new THREE.Mesh(cellUv(new THREE.BoxGeometry(alongX ? CELL : 0.4, WALL_H, alongX ? 0.4 : CELL)), kind === 'sealed' ? mat.sealed : mat.wall);
    wall.position.set(ex, WALL_H / 2 - 0.1, ez);
    group.add(wall);
    if (kind === 'potential') {
      // A golden seam: GOD could open the wall here.
      const arch = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.04, 6, 28, Math.PI), mat.seam);
      arch.position.set(ex - di * 0.22, 2.3, ez - dj * 0.22);
      if (!alongX) arch.rotation.y = Math.PI / 2;
      const sill = new THREE.Mesh(new THREE.BoxGeometry(alongX ? 2.1 : 0.05, 0.04, alongX ? 0.05 : 2.1), mat.seam);
      sill.position.set(ex - di * 0.22, 0.05, ez - dj * 0.22);
      group.add(arch, sill);
    }
  }

  function buildBlockGroup(level, block) {
    const group = new THREE.Group();
    const w = block.w * CELL;
    const h = block.h * CELL;
    const cx = (block.i0 + (block.w - 1) / 2) * CELL;
    const cz = (block.j0 + (block.h - 1) / 2) * CELL;
    const floor = new THREE.Mesh(cellUv(new THREE.BoxGeometry(w, 0.3, h)), mat.floor);
    floor.position.set(cx, -0.15, cz);
    group.add(floor);
    if (!theme?.noCeiling) {
      const ceiling = new THREE.Mesh(cellUv(new THREE.BoxGeometry(w, 0.3, h)), mat.ceiling);
      ceiling.position.set(cx, WALL_H, cz);
      ceiling.layers.set(2);
      group.add(ceiling);
    }
    if (theme?.water) addWater(group, block);
    if (theme?.embers && block.kind === 'room') {
      // Sparks drift up from the floor (they share the lava embers' clock).
      const sparks = emberPoints(emberGeometry(22 * block.w * block.h, w / 2 - 0.3, h / 2 - 0.3), emberMat());
      sparks.position.set(cx, 0, cz);
      group.add(sparks);
    }

    const exitAt = new Map(block.exits.map((e) => [`${e.cell[0]},${e.cell[1]},${e.dir}`, e]));
    for (const [i, j] of block.cells) {
      for (const dir of Object.keys(DIRS)) {
        const { di, dj } = DIRS[dir];
        const nb = [i + di, j + dj];
        const inside = nb[0] >= block.i0 && nb[0] < block.i0 + block.w && nb[1] >= block.j0 && nb[1] < block.j0 + block.h;
        if (inside || isOpen(level, [i, j], nb)) continue;
        const exit = exitAt.get(`${i},${j},${dir}`);
        if (exit && slamming.has(exit.id)) continue;
        wallAt(group, i, j, dir, exit ? exit.state : 'wall');
      }
    }
    // Torches: two per room, one per corridor.
    const torchCount = block.kind === 'room' ? 2 : 1;
    for (let t = 0; t < torchCount; t++) {
      const tx = block.kind === 'room' ? cx + (t === 0 ? -w / 2 + 0.35 : w / 2 - 0.35) : cx;
      const tz = block.kind === 'room' ? cz : cz;
      const flame = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), mat.flame);
      flame.position.set(tx, 3, tz);
      group.add(flame);
      torchSpots.push({ block: block.id, x: tx, z: tz });
    }
    return group;
  }

  // Ankle-deep water: a glassy sheet whose ripples catch the torches. Cells a
  // trap has cut out (dropping tiles carry their own water) stay dry.
  const waterCuts = new Map(); // block id -> Set of "i,j"
  function addWater(group, block) {
    const cut = waterCuts.get(block.id);
    const sheet = (x, z, w, h) => {
      const water = new THREE.Mesh(cellUv(new THREE.PlaneGeometry(w, h), 1).rotateX(-Math.PI / 2), mat.water);
      water.position.set(x, 0.09, z);
      water.renderOrder = 1;
      water.userData.water = true;
      group.add(water);
    };
    if (!cut) {
      sheet((block.i0 + (block.w - 1) / 2) * CELL, (block.j0 + (block.h - 1) / 2) * CELL, block.w * CELL, block.h * CELL);
      return;
    }
    for (const [i, j] of block.cells) if (!cut.has(`${i},${j}`)) sheet(i * CELL, j * CELL, CELL, CELL);
  }

  function cutWater(blockId, cells) {
    if (!theme?.water) return;
    const cut = waterCuts.get(blockId) ?? new Set();
    for (const [i, j] of cells) cut.add(`${i},${j}`);
    waterCuts.set(blockId, cut);
    const entry = blockMeshes.get(blockId);
    const block = entry?.block;
    if (!entry || !block) return;
    for (const o of entry.group.children.filter((c) => c.userData.water)) { entry.group.remove(o); o.geometry.dispose(); }
    addWater(entry.group, block);
  }

  function addBlock(level, block, animate = true) {
    const group = buildBlockGroup(level, block);
    if (animate) group.position.y = -WALL_H - 0.5;
    world.add(group);
    blockMeshes.set(block.id, { group, block, born: animate ? performance.now() : 0 });
  }

  function refreshBlock(level, block) {
    const old = blockMeshes.get(block.id);
    if (!old) return addBlock(level, block, false);
    world.remove(old.group);
    disposeGroup(old.group);
    for (let k = torchSpots.length - 1; k >= 0; k--) if (torchSpots[k].block === block.id) torchSpots.splice(k, 1);
    const group = buildBlockGroup(level, block);
    group.position.y = old.group.position.y;
    world.add(group);
    blockMeshes.set(block.id, { group, block, born: old.born });
  }

  function dropBlock(id) {
    const entry = blockMeshes.get(id);
    if (!entry) return;
    world.remove(entry.group);
    disposeGroup(entry.group);
    blockMeshes.delete(id);
    waterCuts.delete(id);
    for (let k = torchSpots.length - 1; k >= 0; k--) if (torchSpots[k].block === id) torchSpots.splice(k, 1);
  }

  // Take a block's meshes and torches out of the world, now or after `delayMs`
  // (a sealed road stays visible until its door has slammed shut).
  function removeBlock(id, delayMs = 0) {
    const entry = blockMeshes.get(id);
    if (!entry) return;
    if (delayMs > 0) entry.removeAt = performance.now() + delayMs;
    else dropBlock(id);
  }

  // A road is sealed: a slab of wall slams down into its doorway with a burst
  // of dust, then the room is redrawn with the sealed wall in place.
  // Under reduced motion the wall is simply there.
  function sealExit(level, exitId, reduced = false) {
    const block = level.blocks.find((b) => b.exits.some((e) => e.id === exitId));
    if (!block) return;
    const exit = block.exits.find((e) => e.id === exitId);
    if (reduced) { refreshBlock(level, block); return; }
    slamming.add(exitId);
    refreshBlock(level, block);
    const g = new THREE.Group();
    wallAt(g, exit.cell[0], exit.cell[1], exit.dir, 'sealed');
    g.position.y = WALL_H;
    world.add(g);
    slams.push({ slab: g, level, blockId: block.id, exitId, born: performance.now(), dir: exit.dir, cell: exit.cell });
  }

  function dust(x, z, alongX) {
    const n = 70;
    const pos = new Float32Array(n * 3);
    const vel = [];
    for (let k = 0; k < n; k++) {
      const along = (Math.random() - 0.5) * CELL;
      pos.set([x + (alongX ? along : 0), 0.1 + Math.random() * 0.3, z + (alongX ? 0 : along)], k * 3);
      const out = (Math.random() - 0.5) * 5;
      vel.push([alongX ? (Math.random() - 0.5) * 1.5 : out, 0.6 + Math.random() * 1.8, alongX ? out : (Math.random() - 0.5) * 1.5]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9a8f7c, size: 0.16, transparent: true, opacity: 0.85, depthWrite: false }));
    world.add(points);
    dusts.push({ points, vel, born: performance.now(), last: performance.now() });
  }

  function endSlam(s) {
    world.remove(s.slab);
    disposeGroup(s.slab);
    slamming.delete(s.exitId);
    const block = s.level.blocks.find((b) => b.id === s.blockId);
    if (block) refreshBlock(s.level, block);
  }

  // A hidden road's entrance: a plain wall stands in the open doorway (it has
  // no collision; the game un-disguises it before the player can reach it).
  // Un-disguising sinks the false wall into the floor, once (instant: gone now).
  function setExitDisguise(exitId, disguised, { level = null, instant = false } = {}) {
    const have = disguises.get(exitId);
    if (!disguised) {
      if (have && instant) dropDisguise(exitId);
      else if (have && have.sinkFrom === null) have.sinkFrom = performance.now();
      return;
    }
    if (have || !level) return;
    const found = level.blocks.flatMap((b) => b.exits).find((e) => e.id === exitId);
    if (!found) return;
    const group = new THREE.Group();
    wallAt(group, found.cell[0], found.cell[1], found.dir, 'wall');
    world.add(group);
    disguises.set(exitId, { group, sinkFrom: null });
  }

  function dropDisguise(exitId) {
    const d = disguises.get(exitId);
    if (!d) return;
    world.remove(d.group);
    disposeGroup(d.group);
    disguises.delete(exitId);
  }

  // The goal: a glowing green pad on the floor. Step on it to climb.
  function setWayUp(wayUp) {
    if (wayUpMesh) {
      // The pad now moves (a sealed road takes it away), so free the old one.
      scene.remove(wayUpMesh);
      wayUpMesh.traverse((o) => {
        o.geometry?.dispose();
        if (o.material && o.material !== mat.step && o.material !== mat.beam) o.material.dispose();
      });
      wayUpMesh = null;
    }
    if (!wayUp) return;
    const g = new THREE.Group();
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 2.2), mat.step);
    pad.position.y = 0.03;
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.45, 4, 1), new THREE.MeshBasicMaterial({ color: 0x7dffa8, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    ring.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
    ring.position.y = 0.08;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, WALL_H, 4, 1, true), mat.beam);
    beam.rotation.y = Math.PI / 4;
    beam.position.y = WALL_H / 2;
    const glow = new THREE.PointLight(0x3dff7d, 14, 9, 2);
    glow.position.y = 1.5;
    g.add(pad, ring, beam, glow);
    g.userData = { born: performance.now(), pad, ring, block: wayUp.block };
    g.position.set(wayUp.i * CELL, 0, wayUp.j * CELL);
    g.scale.setScalar(0.01);
    scene.add(g);
    wayUpMesh = g;
  }

  // ---- themes: lights, fog, grading and the surface maps ----
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const texSets = new Map(); // theme id -> { promise, set: { floor, wall } | null }
  let rippleTex = null;
  let embersMat = null;
  const emberMat = () => (embersMat ??= emberMaterial());

  function loadTex(url, srgb) {
    return new Promise((resolve) => {
      loader.load(url, (t) => {
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = maxAniso;
        resolve(t);
      }, undefined, () => resolve(null)); // missing: the flat fallback colour stays
    });
  }

  // A clean black-and-white checker, four squares a side per repeat.
  function checkerMaps() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = (x + y) % 2 ? '#0d0d0f' : '#e9e9ec';
      g.fillRect(x * 64, y * 64, 64, 64);
    }
    const diff = new THREE.CanvasTexture(c);
    diff.colorSpace = THREE.SRGBColorSpace;
    diff.wrapS = diff.wrapT = THREE.RepeatWrapping;
    diff.anisotropy = maxAniso;
    return { diff, nor: null, rough: null };
  }

  // A tileable ripple normal map from a few integer-frequency waves.
  function ripples() {
    if (rippleTex) return rippleTex;
    const n = 128;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    const img = g.createImageData(n, n);
    const waves = [[3, 1, 0.0], [-2, 4, 1.7], [5, -3, 2.9], [1, 6, 4.1], [-6, -2, 5.3]];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      let dx = 0;
      let dy = 0;
      for (const [fx, fy, ph] of waves) {
        const a = 2 * Math.PI * (fx * x + fy * y) / n + ph;
        const amp = 1 / Math.hypot(fx, fy);
        dx += Math.cos(a) * fx * amp;
        dy += Math.cos(a) * fy * amp;
      }
      const nx = -dx * 0.18;
      const ny = -dy * 0.18;
      const nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const k = (y * n + x) * 4;
      img.data[k] = (nx / l * 0.5 + 0.5) * 255;
      img.data[k + 1] = (ny / l * 0.5 + 0.5) * 255;
      img.data[k + 2] = (nz / l * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    rippleTex = new THREE.CanvasTexture(c);
    rippleTex.wrapS = rippleTex.wrapT = THREE.RepeatWrapping;
    rippleTex.repeat.set(1.5, 1.5);
    return rippleTex;
  }

  // The theme's floor and wall maps (cached while the theme is current).
  function loadThemeTextures(t) {
    const have = texSets.get(t.id);
    if (have) return have.promise;
    const paths = texturePaths(t);
    const surface = (p, look) => {
      if (!p) return Promise.resolve(look.generated === 'checker' ? checkerMaps() : null);
      return Promise.all([loadTex(p.diff, true), loadTex(p.nor, false), loadTex(p.rough, false)])
        .then(([diff, nor, rough]) => (diff ? { diff, nor, rough } : null));
    };
    const entry = { promise: null, set: null, dropped: false };
    entry.promise = Promise.all([surface(paths.floor, t.textures.floor), surface(paths.wall, t.textures.wall)]).then(([floor, wall]) => {
      entry.set = { floor, wall };
      if (entry.dropped) disposeSet(entry.set); // the player climbed on while it loaded
      return entry.set;
    });
    texSets.set(t.id, entry);
    return entry.promise;
  }

  function disposeSet(set) {
    for (const maps of [set?.floor, set?.wall]) for (const tex of Object.values(maps ?? {})) tex?.dispose();
  }

  // Every theme's maps but the current one's go (GPU memory, not just the cache).
  function dropOtherTextures(keepId) {
    for (const [id, entry] of texSets) {
      if (id === keepId) continue;
      entry.dropped = true;
      if (entry.set) disposeSet(entry.set);
      texSets.delete(id);
    }
  }

  // Put maps (or null: the flat fallback colour) on one shared surface material.
  function setSurface(m, look, maps, color = null) {
    const repeat = CELL / (look.tile ?? CELL);
    for (const tex of [maps?.diff, maps?.nor, maps?.rough]) if (tex) tex.repeat.set(repeat, repeat);
    m.map = maps?.diff ?? null;
    m.normalMap = maps?.nor ?? null;
    m.roughnessMap = maps?.rough ?? null;
    m.color.setHex(color ?? (maps ? look.tint : look.fallback));
    if (maps && color === null) m.color.multiplyScalar(look.gain ?? 1); // lifts a dark map past white
    m.roughness = look.roughness ?? 1;
    m.metalness = look.metalness ?? 0;
    m.normalScale.setScalar(look.normal ?? 1);
    m.envMap = look.env ? envMap : null;
    m.envMapIntensity = look.env ?? 0;
    m.needsUpdate = true;
  }

  function setGlowBase(material, hex) {
    const g = glows.find((x) => x.material === material);
    if (g) g.base.setHex(hex);
    setGlow(glowOn);
  }

  // A level's look: call before its blocks are added (ceilings, water and
  // embers are built per block). Flat fallback colours show at once; the maps
  // swap in when they have loaded. Returns the loading promise.
  function applyTheme(t) {
    const same = theme?.id === t.id;
    theme = t;
    scene.fog.color.setHex(t.fog.color);
    scene.fog.density = t.fog.density * mood.fog;
    renderer.setClearColor(t.sky ?? t.fog.color);
    renderer.toneMappingExposure = t.exposure ?? 1.6;
    hemi.color.setHex(t.hemi.sky);
    hemi.groundColor.setHex(t.hemi.ground);
    hemi.intensity = t.hemi.intensity;
    playerLight.color.setHex(t.lantern ?? 0xffd9a0);
    setGlowBase(mat.flame, t.flame ?? 0xffa04c);
    lastPool = 0; // re-colour the torch pool on the next frame
    post.setGrading({ ...DEFAULT_GRADING, ...(t.grading ?? {}) });
    if (t.water) {
      mat.water.normalMap = ripples();
      mat.water.normalScale.setScalar(0.28);
      mat.water.needsUpdate = true;
    }
    dropOtherTextures(t.id);
    const ready = texSets.get(t.id)?.set;
    const promise = loadThemeTextures(t);
    const entry = texSets.get(t.id);
    const show = (set) => {
      // Themes are singletons: after A -> B -> A an old load of A must not
      // put its (disposed) maps back, so the cache entry has to match too.
      if (theme !== t || texSets.get(t.id) !== entry) return;
      setSurface(mat.floor, t.textures.floor, set?.floor ?? null);
      setSurface(mat.wall, t.textures.wall, set?.wall ?? null);
      // The ceiling is the wall's stone, much darker.
      setSurface(mat.ceiling, { ...t.textures.wall, env: 0 }, set?.wall ?? null, t.ceiling);
    };
    if (!same || !ready) show(ready ?? null);
    return promise.then(show);
  }

  function clearWorld() {
    for (const { group } of blockMeshes.values()) { world.remove(group); disposeGroup(group); }
    blockMeshes.clear();
    waterCuts.clear();
    torchSpots.length = 0;
    for (const s of slams) { world.remove(s.slab); disposeGroup(s.slab); }
    slams.length = 0;
    slamming.clear();
    for (const d of dusts) { world.remove(d.points); d.points.geometry.dispose(); d.points.material.dispose(); }
    dusts.length = 0;
    for (const id of [...disguises.keys()]) dropDisguise(id);
    setWayUp(null);
  }

  // How far a block's meshes are below the floor right now (they rise when
  // built), so decorations laid on its floor can rise with it. null: not drawn.
  const blockY = (id) => blockMeshes.get(id)?.group.position.y ?? null;

  // Extra torches (hazard decorations) that share the light pool. key groups them for removal.
  // opts: { y, color, base, flicker } — e.g. lava: low, red-orange, a fierce flicker.
  function addTorch(key, x, z, opts = {}) { torchSpots.push({ block: key, x, z, ...opts }); }
  function removeTorches(key) {
    for (let k = torchSpots.length - 1; k >= 0; k--) if (torchSpots[k].block === key) torchSpots.splice(k, 1);
  }

  function setMood(next) {
    const torches = { dim: 0.45, dark: 0.15, normal: 1 }[next?.torches] ?? mood.torches;
    const fog = { light: 0.6, normal: 1, thick: 2 }[next?.fog] ?? mood.fog;
    mood = { torches, fog };
  }

  let lastPool = 0;
  function update(now, player, reduced) {
    for (const [id, entry] of [...blockMeshes]) if (entry.removeAt !== undefined && now >= entry.removeAt) dropBlock(id);
    for (const s of [...slams]) {
      const t = Math.min(1, (now - s.born) / SLAM_MS);
      s.slab.position.y = WALL_H * (1 - t * t); // falls, accelerating
      if (t >= 1) {
        slams.splice(slams.indexOf(s), 1);
        const { di, dj } = DIRS[s.dir];
        if (!reduced) dust(s.cell[0] * CELL + di * CELL / 2, s.cell[1] * CELL + dj * CELL / 2, dj !== 0);
        endSlam(s);
      }
    }
    for (const d of [...dusts]) {
      const t = (now - d.born) / DUST_MS;
      const dt = Math.min(0.05, (now - d.last) / 1000);
      d.last = now;
      const pos = d.points.geometry.attributes.position;
      d.vel.forEach((v, k) => {
        v[1] -= 3 * dt;
        pos.setXYZ(k, pos.getX(k) + v[0] * dt, Math.max(0.02, pos.getY(k) + v[1] * dt), pos.getZ(k) + v[2] * dt);
      });
      pos.needsUpdate = true;
      d.points.material.opacity = 0.85 * Math.max(0, 1 - t);
      if (t >= 1) {
        world.remove(d.points);
        d.points.geometry.dispose();
        d.points.material.dispose();
        dusts.splice(dusts.indexOf(d), 1);
      }
    }
    for (const [id, d] of [...disguises]) {
      if (d.sinkFrom === null) continue;
      const t = reduced ? 1 : Math.min(1, (now - d.sinkFrom) / UNVEIL_MS);
      d.group.position.y = -WALL_H * t * t;
      if (t >= 1) dropDisguise(id);
    }
    for (const entry of blockMeshes.values()) {
      if (entry.group.position.y < 0) {
        const t = reduced ? 1 : Math.min(1, (now - entry.born) / RISE_MS);
        entry.group.position.y = (-WALL_H - 0.5) * Math.pow(1 - t, 3);
      }
    }
    if (wayUpMesh) {
      const t = Math.min(1, (now - wayUpMesh.userData.born) / 900);
      wayUpMesh.scale.setScalar(Math.max(0.01, 1 - Math.pow(1 - t, 3)));
      if (!reduced) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.004);
        wayUpMesh.userData.ring.scale.setScalar(1 + pulse * 0.12);
        wayUpMesh.userData.ring.material.opacity = 0.45 + pulse * 0.45;
      }
    }
    scene.fog.density += (mood.fog * (theme?.fog.density ?? 0.06) - scene.fog.density) * 0.03;
    if (rippleTex && !reduced) rippleTex.offset.set((now * 0.000021) % 1, (now * 0.000034) % 1);
    if (now - lastPool > 250) {
      lastPool = now;
      const near = [...torchSpots].sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
      pool.forEach((light, k) => {
        const spot = near[k];
        if (!spot) { light.userData.base = 0; return; }
        light.position.set(spot.x, spot.y ?? 3, spot.z);
        light.color.setHex(spot.color ?? theme?.torch ?? TORCH_COLOR);
        light.userData.base = spot.base ?? theme?.torchBase ?? 18;
        light.userData.fierce = spot.flicker ?? 0;
      });
    }
    const flicker = reduced ? 0 : Math.sin(now * 0.004) * 1.4;
    pool.forEach((light, k) => {
      const base = light.userData.base ?? 0;
      if (!base) { light.intensity = 0; return; }
      // Lava light breathes and gutters on top of the torches' slow sway.
      const fierce = reduced ? 0 : light.userData.fierce * (0.5 * Math.sin(now * 0.0113 + k) + 0.3 * Math.sin(now * 0.0271 + k * 3) + 0.2 * Math.sin(now * 0.0047));
      light.intensity = Math.max(0, base * mood.torches + flicker * Math.sin(k + now * 0.007) + fierce);
    });
    playerLight.position.set(player.x, 2.2, player.z);
    playerLight.intensity = 4 + 7 * mood.torches;
    avatar.position.set(player.x, 0, player.z);
    avatar.rotation.y = player.yaw;
  }

  // Capture what the player sees and what GOD sees, as small JPEGs.
  const target = new THREE.WebGLRenderTarget(CAPTURE_W, CAPTURE_H, { colorSpace: THREE.SRGBColorSpace });
  const pixels = new Uint8Array(CAPTURE_W * CAPTURE_H * 4);
  const scratch = document.createElement('canvas');
  scratch.width = CAPTURE_W;
  scratch.height = CAPTURE_H;
  const sctx = scratch.getContext('2d');
  const imageData = sctx.createImageData(CAPTURE_W, CAPTURE_H);

  function snap(cam) {
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(target, 0, 0, CAPTURE_W, CAPTURE_H, pixels);
    renderer.setRenderTarget(null);
    for (let y = 0; y < CAPTURE_H; y++) {
      const src = (CAPTURE_H - 1 - y) * CAPTURE_W * 4;
      imageData.data.set(pixels.subarray(src, src + CAPTURE_W * 4), y * CAPTURE_W * 4);
    }
    sctx.putImageData(imageData, 0, 0);
    return scratch.toDataURL('image/jpeg', 0.7);
  }

  // hide: { blocks: Set of block ids, objects: [Object3D] } kept out of both
  // pictures (an unfound hidden road); visibility is restored afterwards.
  function capture(player, { blocks = new Set(), objects = [] } = {}) {
    const hidden = [...objects];
    for (const id of blocks) if (blockMeshes.has(id)) hidden.push(blockMeshes.get(id).group);
    if (wayUpMesh && blocks.has(wayUpMesh.userData.block)) hidden.push(wayUpMesh);
    const was = hidden.map((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    const glowWas = glowOn;
    setGlow(false);
    try {
      return snapBoth(player);
    } finally {
      hidden.forEach((o, k) => (o.visible = was[k]));
      setGlow(glowWas);
    }
  }

  function snapBoth(player) {
    const eyeCam = camera.clone();
    eyeCam.aspect = CAPTURE_W / CAPTURE_H;
    eyeCam.updateProjectionMatrix();
    const fx = -Math.sin(player.yaw);
    const fz = -Math.cos(player.yaw);
    godCam.position.set(player.x - fx * 3.5, 11, player.z - fz * 3.5);
    godCam.lookAt(player.x + fx * 1.5, 0, player.z + fz * 1.5);
    const eyes = snap(eyeCam);
    const fog = scene.fog.density;
    scene.fog.density = 0.02;
    const god = snap(godCam);
    scene.fog.density = fog;
    return { player: eyes, god };
  }

  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.4));
    renderer.setSize(innerWidth, innerHeight);
    post.resize(innerWidth, innerHeight);
  }

  // The player's view, through post-processing at the current quality.
  const post = createPost(renderer, scene, camera, { reduced });

  function setQuality(q) {
    post.setQuality(q);
    setGlow(post.quality !== 'low');
  }

  return { render: post.render, post, setQuality, addGlow, envMap, applyTheme, loadThemeTextures, cutWater, surfaces: () => ({ floor: mat.floor, water: theme?.water ? mat.water : null }), get theme() { return theme; }, renderer, scene, camera, addBlock, refreshBlock, removeBlock, sealExit, setExitDisguise, setWayUp, clearWorld, setMood, update, capture, resize, blockY, addTorch, removeTorches };
}

// Box (or plane, faces = 1) UVs in 3 m cells on every face, so one shared
// material tiles evenly on blocks of any size and walls aren't stretched.
// BoxGeometry faces, in order: ±x (u→z, v→y), ±y (u→x, v→z), ±z (u→x, v→y).
function cellUv(geo, faces = 6) {
  const p = geo.parameters;
  const w = p.width ?? 1;
  const h = p.height ?? 1;
  const d = p.depth ?? 1;
  const spans = faces === 1 ? [[w, h]] : [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  const uv = geo.attributes.uv;
  const per = uv.count / spans.length;
  for (let n = 0; n < uv.count; n++) {
    const [su, sv] = spans[Math.floor(n / per)];
    uv.setXY(n, uv.getX(n) * su / CELL, uv.getY(n) * sv / CELL);
  }
  return geo;
}

function disposeGroup(group) {
  group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material?.userData?.owned) {
      o.material.map?.dispose();
      o.material.dispose();
    }
  });
}
