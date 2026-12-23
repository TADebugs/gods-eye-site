// Everything three.js: renderer, lights, the meshes for GOD's blocks (which
// rise out of the dark when built), exit markers, the green goal pad, the player's
// body (only GOD's camera sees it), the set dressing (props in room corners,
// torch sconces, light shafts) and the two-camera capture.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CELL, DIRS, isOpen } from './grid.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createPost, DEFAULT_GRADING } from './post.js';
import { texturePaths, roomProps, propModels } from './themes.js';
import { emberGeometry, emberMaterial, emberPoints, setLavaDetail, setLavaGlow } from './lava-art.js';
import { ACCENT_SLOTS, assignAccents, assignTorches, torchKey } from './lightpool.js';

export const WALL_H = 5.4;
const RISE_MS = 1300;
export const SLAM_MS = 400; // a sealed road's door slams down
const DUST_MS = 900;
const UNVEIL_MS = 500; // a hidden door's false wall sinks away
const ACCENT_MS = 100; // how often the accent pool re-picks who gets its lights
const ACCENT_FADE_MS = 150; // a light handed to a new glow eases in
const POOL_FADE_MS = 250; // a torch-pool light moved to a new torch eases in
const CAPTURE_W = 512;
const CAPTURE_H = 288;
const TORCH_COLOR = 0xff9c4c;
const SHAFT_H = WALL_H - 0.15; // floor to the ceiling's underside
const SHAFT_TILT = new THREE.Euler(0.07, 0, 0.15); // every shaft leans the same way: one sky

// Point lights the torch pool shades with, per quality. Fixed within a level
// of quality (three.js keys programs on the count), so it only changes on a
// quality change, which compiles first (setQuality).
export const TORCHES = { high: 4, medium: 4, low: 2 }; // Medium keeps 4: a foundry room needs its brazier lit too (about 9 ms GPU on Medium leaves room)
const COMPILE_TIMEOUT_MS = 4000; // a warm-up step never holds a quality change longer than this
const FAR_FOG = 2.2; // the far plane sits where the fog is 99% opaque: 2.2 / density
const MAX_FAR = 80;

// options.reduced() -> prefers-reduced-motion (post grain and smear hold still).
// options.antialias: the canvas's own MSAA. Medium and High draw through the
// composer's multisampled target, so only a game that starts on Low (a phone)
// asks for it; Low reached later accepts the aliasing.
export function createRenderer(canvas, { reduced = () => false, antialias = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance' });
  let dpr = Math.min(devicePixelRatio, 1.4); // the game sets it (setPixelRatio) from its quality monitor
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight);
  renderer.setClearColor(0x040807);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.6;
  // One shadow-casting light (High only, see setQuality): soft edges, small map.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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

  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, MAX_FAR);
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

  // Set dressing: iron for sconces and the anvil, wax and candle flames,
  // shared geometry (kept out of disposeGroup, see keepGeo).
  const iron = new THREE.MeshStandardMaterial({ color: 0x4a4542, roughness: 0.42, metalness: 0.8 });
  const stumpWood = new THREE.MeshStandardMaterial({ color: 0x24180f, roughness: 0.9 });
  const wax = new THREE.MeshStandardMaterial({ color: 0xd9ccb0, roughness: 0.7, emissive: 0x3a2408, emissiveIntensity: 0.5 });
  const candleFlame = new THREE.MeshBasicMaterial({ color: 0xffb35a });
  addGlow(candleFlame, 2.4);
  const coalGlow = new THREE.MeshBasicMaterial({ color: 0xff5a14 });
  addGlow(coalGlow, 2.2);
  const coalAsh = new THREE.MeshStandardMaterial({ color: 0x1a1412, roughness: 1 });
  const geo = {
    plate: keep(new THREE.BoxGeometry(0.18, 0.34, 0.05)),
    arm: keep(new THREE.BoxGeometry(0.05, 0.05, 0.3)),
    cup: keep(new THREE.CylinderGeometry(0.1, 0.05, 0.12, 10)),
    candle: keep(new THREE.CylinderGeometry(1, 1, 1, 8).translate(0, 0.5, 0)),
    candleFlame: keep(new THREE.SphereGeometry(1, 8, 6)),
    flame: keep(new THREE.SphereGeometry(0.1, 8, 6)), // every sconce's flame
    coals: keep(new THREE.CircleGeometry(0.27, 18).rotateX(-Math.PI / 2)),
    coalLump: keep(new THREE.DodecahedronGeometry(1, 0)),
    stump: keep(new THREE.CylinderGeometry(0.26, 0.3, 0.5, 14).translate(0, 0.25, 0)),
    anvilFoot: keep(new THREE.BoxGeometry(0.3, 0.07, 0.46).translate(0, 0.535, 0)),
    anvilWaist: keep(new THREE.BoxGeometry(0.18, 0.16, 0.32).translate(0, 0.65, 0)),
    anvilFace: keep(new THREE.BoxGeometry(0.28, 0.12, 0.62).translate(0, 0.79, 0)),
    anvilHeel: keep(new THREE.BoxGeometry(0.2, 0.08, 0.12).translate(0, 0.79, -0.36)),
    anvilHorn: keep(new THREE.ConeGeometry(0.085, 0.36, 12).rotateX(Math.PI / 2).translate(0, 0.79, 0.49)),
    shaft: keep(new THREE.CylinderGeometry(0.34, 0.95, SHAFT_H, 28, 1, true)),
    pool: keep(new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2)),
    hole: keep(new THREE.PlaneGeometry(0.9, 0.9).rotateX(Math.PI / 2)),
  };
  const shaftMat = shaftMaterial();
  const poolMat = discMaterial();
  const holeMat = discMaterial();
  const moteMat = moteMaterial();

  const world = new THREE.Group();
  scene.add(world);
  const blockMeshes = new Map(); // block id -> { group, born }

  // A small pool of real lights follows the player between torches; every
  // torch still has a visible flame. All TORCHES.high lights exist; a quality
  // shows its first TORCHES[q] (a hidden light isn't counted or shaded).
  const torchSpots = [];
  let theme = null; // the level's look (themes.js); set by applyTheme
  const pool = Array.from({ length: TORCHES.high }, () => {
    const light = new THREE.PointLight(TORCH_COLOR, 0, 15, 1.6); // a longer, softer reach than physical
    scene.add(light);
    return light;
  });
  const playerLight = new THREE.PointLight(0xffd9a0, 10, 10, 2);
  scene.add(playerLight);
  // The accent pool: every glow that comes and goes (angels, the fox, a
  // pickup, the way up, the decoy) adds a request to `accents` instead of a
  // light of its own; these lights go to the winners (lightpool.js). Together
  // with the torch pool, the light counts never change, so shaders never
  // recompile mid-game (three.js keys each program on them).
  const accents = new Set(); // requests: { anchor, offset, color, intensity, distance, priority, x, y, z }
  const accentLights = Array.from({ length: ACCENT_SLOTS }, () => {
    const light = new THREE.PointLight(0xffffff, 0, 4, 2);
    scene.add(light);
    return light;
  });
  let accentSlots = Array(ACCENT_SLOTS).fill(null);
  const accentSince = Array(ACCENT_SLOTS).fill(0);
  let lastAccent = -Infinity;
  // On High the lantern is split: part stays a point light, part becomes a spot
  // held just above and behind the player's shoulder that casts the only
  // shadows (props, angels, the fox), forward and a little aside so they show.
  const shadowLight = new THREE.SpotLight(0xffd9a0, 0, 12, 0.8, 0.85, 2); // tight cone and reach: fragments outside skip the shadow lookups
  shadowLight.shadow.mapSize.set(1024, 1024);
  shadowLight.shadow.camera.near = 0.3;
  shadowLight.shadow.bias = -0.0005;
  shadowLight.shadow.normalBias = 0.03;
  shadowLight.visible = false;
  scene.add(shadowLight, shadowLight.target);
  let shadowsOn = false;
  let lightQ = 'low'; // the quality whose light state is in force (applyQuality)
  let torchCount = TORCHES.low;
  for (const [k, light] of pool.entries()) light.visible = k < torchCount;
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

  // A block's stone is a few merged meshes, one per material (walls, sealed
  // doorways, seams, floor), not one per wall segment: parts collects the
  // pieces already placed, addParts merges them. Collision never reads meshes
  // (grid.js), so nothing else needs the pieces apart.
  const PART_MAT = { wall: () => mat.wall, sealed: () => mat.sealed, seam: () => mat.seam, floor: () => mat.floor };
  const newParts = () => ({ wall: [], sealed: [], seam: [], floor: [] });
  const m4 = new THREE.Matrix4();
  function place(geometry, x, y, z, yaw = 0) {
    return geometry.applyMatrix4(m4.makeRotationY(yaw).setPosition(x, y, z));
  }
  function addParts(group, parts) {
    for (const [key, list] of Object.entries(parts)) {
      if (!list.length) continue;
      const geometry = list.length === 1 ? list[0] : mergeGeometries(list);
      if (list.length > 1) for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(geometry, PART_MAT[key]());
      mesh.receiveShadow = key !== 'seam';
      group.add(mesh);
    }
  }

  function wallParts(parts, i, j, dir, kind) {
    const { x, z } = { x: i * CELL, z: j * CELL };
    const { di, dj } = DIRS[dir];
    const ex = x + di * CELL / 2;
    const ez = z + dj * CELL / 2;
    const alongX = dj !== 0;
    parts[kind === 'sealed' ? 'sealed' : 'wall'].push(place(cellUv(new THREE.BoxGeometry(alongX ? CELL : 0.4, WALL_H, alongX ? 0.4 : CELL)), ex, WALL_H / 2 - 0.1, ez));
    if (kind === 'potential') {
      // A golden seam: GOD could open the wall here.
      parts.seam.push(place(new THREE.TorusGeometry(1.05, 0.04, 6, 28, Math.PI), ex - di * 0.22, 2.3, ez - dj * 0.22, alongX ? 0 : Math.PI / 2));
      parts.seam.push(place(new THREE.BoxGeometry(alongX ? 2.1 : 0.05, 0.04, alongX ? 0.05 : 2.1), ex - di * 0.22, 0.05, ez - dj * 0.22));
    }
  }
  // One wall on its own (a slamming slab, a hidden door's false wall).
  function wallAt(group, i, j, dir, kind) {
    const parts = newParts();
    wallParts(parts, i, j, dir, kind);
    addParts(group, parts);
  }

  function buildBlockGroup(level, block) {
    const group = new THREE.Group();
    const parts = newParts();
    const w = block.w * CELL;
    const h = block.h * CELL;
    const cx = (block.i0 + (block.w - 1) / 2) * CELL;
    const cz = (block.j0 + (block.h - 1) / 2) * CELL;
    const holes = floorHoles.get(block.id);
    if (holes?.length) floorAround(parts, block, holes);
    else parts.floor.push(place(cellUv(new THREE.BoxGeometry(w, 0.3, h)), cx, -0.15, cz));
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
    // A neighbour's sealed doorway already stands on this edge (a booby trap's
    // ceiling drop sealed it from this side): don't put a second wall in it.
    const sealedFrom = new Set();
    for (const b of level.blocks) {
      if (b === block) continue;
      for (const e of b.exits) {
        if (e.state !== 'sealed') continue;
        const { di, dj } = DIRS[e.dir];
        sealedFrom.add(`${e.cell[0] + di},${e.cell[1] + dj},${DIRS[e.dir].opposite}`);
      }
    }
    for (const [i, j] of block.cells) {
      for (const dir of Object.keys(DIRS)) {
        const { di, dj } = DIRS[dir];
        const nb = [i + di, j + dj];
        const inside = nb[0] >= block.i0 && nb[0] < block.i0 + block.w && nb[1] >= block.j0 && nb[1] < block.j0 + block.h;
        if (inside || isOpen(level, [i, j], nb)) continue;
        const exit = exitAt.get(`${i},${j},${dir}`);
        if (exit && slamming.has(exit.id)) continue;
        if (!exit && sealedFrom.has(`${i},${j},${dir}`)) continue;
        wallParts(parts, i, j, dir, exit ? exit.state : 'wall');
      }
    }
    addParts(group, parts);
    // Torches on iron sconces: two per room, one per corridor, always on solid wall.
    for (const m of torchMounts(level, block)) {
      const yaw = Math.atan2(m.nx, m.nz);
      const at = (o, out, y) => {
        o.position.set(m.x + m.nx * out, y, m.z + m.nz * out);
        o.rotation.y = yaw;
        group.add(o);
        return o;
      };
      at(new THREE.Mesh(geo.plate, iron), 0.025, 2.78);
      at(new THREE.Mesh(geo.arm, iron), 0.17, 2.8);
      at(new THREE.Mesh(geo.cup, iron), 0.3, 2.88);
      at(new THREE.Mesh(geo.flame, mat.flame), 0.3, 3.02).scale.set(0.85, 1.45, 0.85);
      // The light itself sits a little further out than the flame, so the wall
      // behind it is lit warmly rather than burnt white, and (for a torch near a
      // corner) up to 0.7 m toward the wall's middle, so the wall round the
      // corner doesn't get a bright patch whose flame is out of sight.
      torchSpots.push({ block: block.id, x: m.x + m.nx * 0.6 + (m.slide?.[0] ?? 0), z: m.z + m.nz * 0.6 + (m.slide?.[1] ?? 0) });
    }
    if (block.kind === 'room') {
      dressRoom(group, level, block);
      addShaft(group, level, block);
    }
    return group;
  }

  // Where a block's torches hang: in a room on the W and E walls, on the solid
  // stretch nearest each wall's middle (never in a doorway, open or not); in a
  // corridor on one side wall halfway along (the side picked from its id, so
  // corridors don't all agree). Each mount is a point on the wall's inner face
  // and the way back into the block (nx, nz).
  function torchMounts(level, block) {
    const solid = (i, j, dir) => {
      const { di, dj } = DIRS[dir];
      if (isOpen(level, [i, j], [i + di, j + dj])) return false;
      return !block.exits.some((e) => e.cell[0] === i && e.cell[1] === j && e.dir === dir);
    };
    const mount = (i, j, dir) => {
      const { di, dj } = DIRS[dir];
      return { x: i * CELL + di * (CELL / 2 - 0.2), z: j * CELL + dj * (CELL / 2 - 0.2), nx: -di, nz: -dj };
    };
    const out = [];
    if (block.kind === 'room') {
      const mid = block.j0 + (block.h - 1) / 2;
      for (const [i, dir, lean] of [[block.i0, 'W', 1], [block.i0 + block.w - 1, 'E', -1]]) {
        // Ties (two stretches equally near the middle) go north on the W wall
        // and south on the E wall, so a room's two torches face each other across it.
        const js = Array.from({ length: block.h }, (_, k) => block.j0 + k).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || (a - b) * lean);
        const j = js.find((jj) => solid(i, jj, dir));
        if (j === undefined) continue;
        const m = mount(i, j, dir);
        m.slide = [0, Math.max(-0.7, Math.min(0.7, (mid - j) * CELL))];
        out.push(m);
      }
      return out;
    }
    const cells = [...block.cells].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const [i, j] = cells[Math.floor((cells.length - 1) / 2)];
    const sides = block.w > 1 ? ['N', 'S'] : ['W', 'E'];
    const first = Number(block.id.replace(/\D/g, '')) % 2;
    const dir = [sides[first], sides[1 - first]].find((d) => solid(i, j, d));
    if (dir) out.push(mount(i, j, dir));
    return out;
  }

  // ---- props: clusters in room corners (themes.js roomProps) ----
  // Models come from the theme's glTFs once they have loaded (until then the
  // corner is bare); candles, plinths and the anvil are drawn here at once.
  function dressRoom(group, level, block) {
    for (const prop of roomProps(level, block, theme)) {
      for (const it of prop.items) {
        const holder = new THREE.Group();
        holder.position.set(it.x, it.y ?? 0, it.z);
        holder.rotation.y = it.yaw;
        holder.scale.setScalar(it.s ?? 1);
        holder.userData.propKey = `${it.m}@${it.x.toFixed(2)},${it.z.toFixed(2)}`;
        group.add(holder);
        if (it.m === 'candles') candles(holder, it, block.id);
        else if (it.m === 'plinth') plinth(holder, it);
        else if (it.m === 'anvil') anvil(holder);
        else if (it.m === 'coals') coals(holder, it, block.id);
        else {
          holder.userData.model = it.m;
          holder.userData.tint = it.tint ?? null;
          fillModel(holder);
        }
      }
    }
  }

  function solidMesh(geometry, material) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  // A cluster of n candles of uneven height, their flames blooming, with one
  // low, dim light of their own (it joins the torch pool).
  // The whole cluster is two meshes (wax, flames) however many candles it has.
  function candles(holder, it, blockId) {
    const r = seeded(it.seed);
    const n = it.n ?? 4;
    const sticks = [];
    const flames = [];
    const m4 = new THREE.Matrix4();
    for (let k = 0; k < n; k++) {
      const a = k * 2.4 + r() * 0.8;
      const d = k === 0 ? 0 : 0.06 + 0.13 * Math.sqrt(k / n) + r() * 0.03;
      const h = (k === 0 ? 0.3 : 0.08 + r() * 0.2) * (it.tall ?? 1);
      const rad = 0.022 + r() * 0.016;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      sticks.push(geo.candle.clone().applyMatrix4(m4.makeScale(rad, h, rad).setPosition(x, 0, z)));
      flames.push(geo.candleFlame.clone().applyMatrix4(m4.makeScale(0.016, 0.034, 0.016).setPosition(x, h + 0.035, z)));
    }
    holder.add(solidMesh(mergeGeometries(sticks), wax), new THREE.Mesh(mergeGeometries(flames), candleFlame));
    for (const g of [...sticks, ...flames]) g.dispose();
    torchSpots.push({ block: blockId, x: it.x, z: it.z, y: 0.55, base: 3.2, color: 0xffa860, minor: true });
  }

  // A stone plinth in the theme's own wall stone (slate in the Crypt, plaster in the Void).
  function plinth(holder, it) {
    const h = it.h ?? 1;
    const base = solidMesh(cellUv(new THREE.BoxGeometry(0.66, 0.12, 0.66)), mat.wall);
    base.position.y = 0.06;
    const body = solidMesh(cellUv(new THREE.BoxGeometry(0.5, h - 0.22, 0.5)), mat.wall);
    body.position.y = 0.12 + (h - 0.22) / 2;
    const cap = solidMesh(cellUv(new THREE.BoxGeometry(0.62, 0.1, 0.62)), mat.wall);
    cap.position.y = h - 0.05;
    holder.add(base, body, cap);
  }

  // Live coals in an open drum (a brazier), glowing, with a low light of their own.
  function coals(holder, it, blockId) {
    holder.add(new THREE.Mesh(geo.coals, coalGlow));
    const r = seeded(it.seed);
    const lumps = [[], []]; // ash, glowing
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    for (let k = 0; k < 9; k++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * 0.2;
      const size = 0.035 + r() * 0.03;
      q.setFromEuler(e.set(r() * 3, r() * 3, 0));
      m4.compose(new THREE.Vector3(Math.cos(a) * d, 0.01, Math.sin(a) * d), q, new THREE.Vector3(size, size, size));
      lumps[k % 3 ? 0 : 1].push(geo.coalLump.clone().applyMatrix4(m4));
    }
    holder.add(new THREE.Mesh(mergeGeometries(lumps[0]), coalAsh), new THREE.Mesh(mergeGeometries(lumps[1]), coalGlow));
    for (const g of lumps.flat()) g.dispose();
    torchSpots.push({ block: blockId, x: it.x, z: it.z, y: (it.y ?? 0) + 0.5, base: 4.5, color: 0xff6a24, flicker: 1.2, minor: true });
  }

  // A blacksmith's anvil on a wooden stump.
  function anvil(holder) {
    holder.add(solidMesh(geo.stump, stumpWood));
    for (const g of [geo.anvilFoot, geo.anvilWaist, geo.anvilFace, geo.anvilHeel, geo.anvilHorn]) holder.add(solidMesh(g, iron));
  }

  // ---- light shafts: a cone of dusty light from a crack in the ceiling ----
  // Additive, no depth write (GTAO skips it), on the ceiling layer (GOD looks
  // straight down through ceilings and doesn't see them either). One a room,
  // off the middle so it misses the way-up pad.
  function addShaft(group, level, block) {
    if (!theme?.shafts || theme.noCeiling) return;
    const r = seeded(`${level.number}:${block.id}:shaft`);
    const cx = (block.i0 + (block.w - 1) / 2) * CELL;
    const cz = (block.j0 + (block.h - 1) / 2) * CELL;
    const d = Math.max(1.9, (block.w - 1) * CELL / 4);
    const x = cx + (r() < 0.5 ? -1 : 1) * d * (0.8 + 0.3 * r());
    const z = cz + (r() < 0.5 ? -1 : 1) * d * (0.8 + 0.3 * r());
    const shaft = new THREE.Mesh(geo.shaft, shaftMat);
    shaft.position.set(x, SHAFT_H / 2, z);
    shaft.rotation.copy(SHAFT_TILT);
    const foot = new THREE.Vector3(0, -SHAFT_H / 2, 0).applyEuler(SHAFT_TILT);
    const top = new THREE.Vector3(0, SHAFT_H / 2, 0).applyEuler(SHAFT_TILT);
    const pool = new THREE.Mesh(geo.pool, poolMat);
    pool.position.set(x + foot.x, 0.025, z + foot.z);
    const hole = new THREE.Mesh(geo.hole, holeMat);
    hole.position.set(x + top.x, SHAFT_H - 0.01, z + top.z);
    // Dust motes drifting slowly in the beam (in the shaft's own frame, so they lean with it).
    const motes = new THREE.Points(moteGeometry(r), moteMat);
    motes.position.copy(shaft.position);
    motes.rotation.copy(SHAFT_TILT);
    motes.frustumCulled = false;
    for (const o of [shaft, pool, hole, motes]) {
      o.layers.set(2);
      o.renderOrder = 2;
      group.add(o);
    }
  }

  // Ankle-deep water: a glassy sheet whose ripples catch the torches. Cells a
  // trap has cut out (dropping tiles carry their own water) stay dry.
  const waterCuts = new Map(); // block id -> Set of "i,j"
  function addWater(group, block) {
    const cut = waterCuts.get(block.id);
    const sheets = [];
    const sheet = (x, z, w, h) => sheets.push(place(cellUv(new THREE.PlaneGeometry(w, h), 1).rotateX(-Math.PI / 2), x, 0.09, z));
    if (!cut) sheet((block.i0 + (block.w - 1) / 2) * CELL, (block.j0 + (block.h - 1) / 2) * CELL, block.w * CELL, block.h * CELL);
    else for (const [i, j] of block.cells) if (!cut.has(`${i},${j}`)) sheet(i * CELL, j * CELL, CELL, CELL);
    if (!sheets.length) return;
    // The cells left wet are one mesh (one draw), however many a trap cut out.
    const water = new THREE.Mesh(sheets.length === 1 ? sheets[0] : mergeGeometries(sheets), mat.water);
    if (sheets.length > 1) for (const g of sheets) g.dispose();
    water.renderOrder = 1;
    water.userData.water = true;
    group.add(water);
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

  // Holes in a block's floor (a sprung trapdoor): block id -> [{ i, j, half }].
  // The cell is floored round a square hole of side 2*half; the top faces keep
  // the floor's world-frame UVs (floorUv), so the pattern runs on unbroken.
  const floorHoles = new Map();
  function floorAround(parts, block, holes) {
    const piece = (x0, x1, z0, z1) => {
      if (x1 - x0 < 1e-3 || z1 - z0 < 1e-3) return;
      parts.floor.push(place(topUv(cellUv(new THREE.BoxGeometry(x1 - x0, 0.3, z1 - z0)), (x0 + x1) / 2, (z0 + z1) / 2), (x0 + x1) / 2, -0.15, (z0 + z1) / 2));
    };
    const H = CELL / 2;
    for (const [i, j] of block.cells) {
      const x = i * CELL;
      const z = j * CELL;
      const hole = holes.find((o) => o.i === i && o.j === j);
      if (!hole) { piece(x - H, x + H, z - H, z + H); continue; }
      const a = Math.min(H - 0.05, hole.half);
      piece(x - H, x + H, z - H, z - a);
      piece(x - H, x + H, z + a, z + H);
      piece(x - H, x - a, z - a, z + a);
      piece(x + a, x + H, z - a, z + a);
    }
  }
  function setFloorHole(level, blockId, cell, half) {
    const list = floorHoles.get(blockId) ?? [];
    if (list.some((o) => o.i === cell[0] && o.j === cell[1])) return;
    list.push({ i: cell[0], j: cell[1], half });
    floorHoles.set(blockId, list);
    const block = level.blocks.find((b) => b.id === blockId);
    if (block && blockMeshes.has(blockId)) refreshBlock(level, block);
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
    for (let k = torchSpots.length - 1; k >= 0; k--) if (torchSpots[k].block === block.id) torchSpots.splice(k, 1);
    const group = buildBlockGroup(level, block);
    group.position.y = old.group.position.y;
    // A prop whose corner is now beside a new door (a wall split for a fork)
    // sinks into the floor instead of vanishing.
    const fresh = new Set();
    group.traverse((o) => { if (o.userData.propKey) fresh.add(o.userData.propKey); });
    const leaving = old.group.children.filter((o) => o.userData.propKey && !fresh.has(o.userData.propKey));
    for (const h of leaving) {
      old.group.remove(h);
      h.position.y += old.group.position.y;
      world.add(h);
      sinking.push({ obj: h, from: h.position.y, born: performance.now() });
    }
    disposeGroup(old.group);
    world.add(group);
    blockMeshes.set(block.id, { group, block, born: old.born });
  }
  const sinking = []; // { obj, from, born }: props leaving a corner

  function dropBlock(id) {
    const entry = blockMeshes.get(id);
    if (!entry) return;
    world.remove(entry.group);
    disposeGroup(entry.group);
    blockMeshes.delete(id);
    waterCuts.delete(id);
    floorHoles.delete(id);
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
    const points = new THREE.Points(geo, dustMaterial());
    world.add(points);
    dusts.push({ points, vel, born: performance.now(), last: performance.now() });
  }

  const dustMaterial = () => new THREE.PointsMaterial({ color: 0x9a8f7c, size: 0.16, transparent: true, opacity: 0.85, depthWrite: false });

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

  // The goal: a glowing green pad on the floor. Step on it to climb. Its
  // light is an accent request (the decoy in booby-art.js copies all of it).
  function wayUpGroup() {
    const g = new THREE.Group();
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 2.2), mat.step);
    pad.position.y = 0.03;
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.45, 4, 1), new THREE.MeshBasicMaterial({ color: 0x7dffa8, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    ring.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
    ring.position.y = 0.08;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, WALL_H, 4, 1, true), mat.beam);
    beam.rotation.y = Math.PI / 4;
    beam.position.y = WALL_H / 2;
    g.add(pad, ring, beam);
    const accent = { anchor: g, offset: new THREE.Vector3(0, 1.5, 0), color: new THREE.Color(0x3dff7d), intensity: 14, distance: 9, priority: 1, x: 0, y: 0, z: 0 };
    return { g, pad, ring, accent };
  }
  function setWayUp(wayUp) {
    if (wayUpMesh) {
      // The pad now moves (a sealed road takes it away), so free the old one.
      scene.remove(wayUpMesh);
      accents.delete(wayUpMesh.userData.accent);
      wayUpMesh.traverse((o) => {
        o.geometry?.dispose();
        if (o.material && o.material !== mat.step && o.material !== mat.beam) o.material.dispose();
      });
      wayUpMesh = null;
    }
    if (!wayUp) return;
    const { g, pad, ring, accent } = wayUpGroup();
    g.userData = { born: performance.now(), pad, ring, block: wayUp.block, accent };
    g.position.set(wayUp.i * CELL, 0, wayUp.j * CELL);
    g.scale.setScalar(0.01);
    scene.add(g);
    accents.add(accent);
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
    m.envMap = look.env ? (scene.environment ?? envMap) : null;
    m.envMapIntensity = look.env ?? 0;
    m.needsUpdate = true;
  }

  // ---- prop models: only the current theme's glTFs are loaded and kept ----
  const gltfLoader = new GLTFLoader();
  const models = new Map(); // Poly Haven id -> { scene, tinted, dropped }

  function loadProps(t) {
    const want = propModels(t);
    const ids = new Set(want.map((w) => w.id));
    for (const [id, entry] of models) {
      if (ids.has(id)) continue; // a model two themes share stays
      entry.dropped = true;
      disposeModel(entry);
      models.delete(id);
    }
    for (const { id, url } of want) {
      if (models.has(id)) continue;
      const entry = { scene: null, tinted: new Map(), dropped: false };
      models.set(id, entry);
      gltfLoader.load(url, (gltf) => {
        entry.scene = gltf.scene;
        entry.scene.traverse((o) => { if (o.isMesh) keepGeo.add(o.geometry); });
        if (entry.dropped || models.get(id) !== entry) { disposeModel(entry); return; } // climbed on while it loaded
        fillAll();
        rewarm(); // the props' materials, for every state
      }, undefined, () => {}); // missing: those corners stay bare
    }
  }

  function disposeModel(entry) {
    if (!entry.scene) return;
    const textures = new Set();
    const materials = new Set(entry.tinted.values());
    entry.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      materials.add(o.material);
    });
    for (const m of materials) {
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) if (m[key]) textures.add(m[key]);
      m.dispose();
    }
    for (const tex of textures) tex.dispose();
    entry.scene = null;
    entry.tinted.clear();
  }

  // Put a model in an empty prop holder, if it has loaded (instances share its geometry).
  function fillModel(holder) {
    const entry = models.get(holder.userData.model);
    if (!entry?.scene || holder.userData.filled) return;
    const tint = holder.userData.tint;
    const inst = entry.scene.clone(true);
    inst.traverse((o) => {
      if (!o.isMesh) return;
      if (tint !== null) {
        const key = `${o.material.uuid}:${tint}`;
        if (!entry.tinted.has(key)) {
          const m = o.material.clone();
          m.color.multiply(new THREE.Color(tint));
          entry.tinted.set(key, m);
        }
        o.material = entry.tinted.get(key);
      }
      o.castShadow = true;
      o.receiveShadow = true;
    });
    holder.add(inst);
    holder.userData.filled = true;
  }

  function fillAll() {
    for (const { group } of blockMeshes.values()) {
      const empty = [];
      group.traverse((o) => { if (o.userData.model && !o.userData.filled) empty.push(o); });
      empty.forEach(fillModel);
    }
  }

  // ---- a theme's faint environment (Flooded, Foundry): a tinted sky and two glows ----
  // Built once per theme and kept: two small PMREMs (Flooded, Foundry), cheaper
  // than rebuilding one at every level.
  const envMaps = new Map(); // theme id -> PMREM texture
  function themeEnv(t) {
    if (!t.env) return null;
    if (envMaps.has(t.id)) return envMaps.get(t.id);
    const s = new THREE.Scene();
    const skyGeo = new THREE.SphereGeometry(10, 24, 12);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { top: { value: new THREE.Color(t.env.top) }, bottom: { value: new THREE.Color(t.env.bottom) } },
      vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vDir; void main() { gl_FragColor = vec4(mix(bottom, top, smoothstep(-0.5, 0.6, vDir.y)), 1.0); }',
    });
    s.add(new THREE.Mesh(skyGeo, skyMat));
    const panelGeo = new THREE.PlaneGeometry(2.2, 1.4);
    const panelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(t.env.glow).multiplyScalar(4), side: THREE.DoubleSide });
    for (const [x, y, z] of [[7, 1.5, 2], [-6, 0.8, -5], [1, 2.5, 8]]) {
      const p = new THREE.Mesh(panelGeo, panelMat);
      p.position.set(x, y, z);
      p.lookAt(0, 0, 0);
      s.add(p);
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(s, 0.02).texture;
    pmrem.dispose();
    for (const o of [skyGeo, skyMat, panelGeo, panelMat]) o.dispose();
    envMaps.set(t.id, tex);
    return tex;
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
    // The player's view clears to the fog colour: past the far plane (which
    // sits where the fog is 99% opaque) the empty screen then matches the
    // fogged walls just in front of it, so a long corridor never shows a notch
    // where it is clipped. GOD's capture, which looks down past the walls,
    // clears to the theme's sky instead (snap).
    renderer.setClearColor(t.fog.color);
    renderer.toneMappingExposure = t.exposure ?? 1.6;
    hemi.color.setHex(t.hemi.sky);
    hemi.groundColor.setHex(t.hemi.ground);
    hemi.intensity = t.hemi.intensity;
    playerLight.color.setHex(t.lantern ?? 0xffd9a0);
    setGlowBase(mat.flame, t.flame ?? 0xffa04c);
    lastPool = 0; // re-colour the torch pool on the next frame
    post.setGrading({ ...DEFAULT_GRADING, ...(t.grading ?? {}) });
    // Flooded and Foundry get a faint tinted environment on everything standard
    // (the water and polished plate reflect it more strongly).
    scene.environment = themeEnv(t);
    scene.environmentIntensity = t.env?.intensity ?? 0;
    if (t.water) {
      mat.water.normalMap = ripples();
      mat.water.normalScale.setScalar(0.28);
      mat.water.envMap = scene.environment ?? envMap;
      mat.water.needsUpdate = true;
    }
    if (t.shafts) {
      shaftMat.uniforms.uColor.value.setHex(t.shafts.color);
      shaftMat.uniforms.uStrength.value = t.shafts.strength;
      poolMat.uniforms.uColor.value.setHex(t.shafts.color);
      poolMat.uniforms.uStrength.value = t.shafts.strength * 0.32;
      holeMat.uniforms.uColor.value.setHex(t.shafts.color);
      holeMat.uniforms.uStrength.value = t.shafts.strength * 0.7;
      moteMat.uniforms.uColor.value.setHex(t.shafts.color);
      moteMat.uniforms.uStrength.value = t.shafts.strength * 2.4;
    }
    loadProps(t);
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
    rewarm(); // a new environment means new variants for everything standard
    return promise.then((set) => { show(set); rewarm(); }); // and so do the maps
  }

  function clearWorld() {
    for (const { group } of blockMeshes.values()) { world.remove(group); disposeGroup(group); }
    blockMeshes.clear();
    waterCuts.clear();
    floorHoles.clear();
    torchSpots.length = 0;
    for (const s of slams) { world.remove(s.slab); disposeGroup(s.slab); }
    slams.length = 0;
    slamming.clear();
    for (const d of dusts) { world.remove(d.points); d.points.geometry.dispose(); d.points.material.dispose(); }
    dusts.length = 0;
    for (const id of [...disguises.keys()]) dropDisguise(id);
    for (const p of sinking) { world.remove(p.obj); disposeGroup(p.obj); }
    sinking.length = 0;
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
  function placeTorchLight(light, spot) {
    light.position.set(spot.x, spot.y ?? 3, spot.z);
    light.color.setHex(spot.color ?? theme?.torch ?? TORCH_COLOR);
    light.userData.base = spot.base ?? theme?.torchBase ?? 18;
    light.userData.fierce = spot.flicker ?? 0;
  }
  // A pool light takes a new torch (or none) and eases in from dark.
  function moveTorchLight(light, spot, key, now) {
    const u = light.userData;
    u.next = undefined;
    u.key = key;
    u.since = now;
    if (spot) placeTorchLight(light, spot);
    else u.base = 0;
  }
  function update(now, player, reduced) {
    for (const [id, entry] of blockMeshes) if (entry.removeAt !== undefined && now >= entry.removeAt) dropBlock(id); // deleting the current entry is safe in a Map walk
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
    for (const p of [...sinking]) {
      const t = reduced ? 1 : Math.min(1, (now - p.born) / 700);
      p.obj.position.y = p.from - 1.8 * t * t;
      if (t >= 1) { world.remove(p.obj); disposeGroup(p.obj); sinking.splice(sinking.indexOf(p), 1); }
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
    // Nothing past 99% fog is drawn (it would be fog-coloured anyway).
    const far = Math.min(MAX_FAR, FAR_FOG / scene.fog.density);
    if (Math.abs(camera.far - far) > 0.25) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    if (rippleTex && !reduced) rippleTex.offset.set((now * 0.000021) % 1, (now * 0.000034) % 1);
    if (now - lastPool > 250) {
      lastPool = now;
      // The quality's share of the pool goes to the nearest torches
      // (assignTorches, lightpool.js: braziers, spots behind the player and
      // held spots weighted; spots matched by block and position, so a rebuilt
      // block keeps its lights). A light that changes torch fades out where
      // it is, then moves and fades in (POOL_FADE_MS each way); one that keeps
      // its torch just takes its current colour and strength.
      const want = assignTorches(torchSpots, torchCount, player, pool.map((l) => l.userData.next !== undefined ? l.userData.nextKey : l.userData.key));
      pool.forEach((light, k) => {
        const spot = k < torchCount ? want[k] : null;
        const key = spot ? torchKey(spot) : null;
        const u = light.userData;
        if (key === u.key) {
          u.next = undefined; // staying (a move under way is called off)
          if (spot) placeTorchLight(light, spot);
          return;
        }
        if (u.next !== undefined && key === u.nextKey) { u.next = spot; return; } // already on its way there
        if (!u.base) { moveTorchLight(light, spot, key, now); return; } // dark already: move at once
        u.next = spot;
        u.nextKey = key;
        u.outAt = now;
      });
    }
    const flicker = reduced ? 0 : Math.sin(now * 0.004) * 1.4;
    pool.forEach((light, k) => {
      let out = 0; // how far a fade-out has gone
      if (light.userData.next !== undefined) {
        out = Math.min(1, (now - light.userData.outAt) / POOL_FADE_MS);
        if (out >= 1) { moveTorchLight(light, light.userData.next, light.userData.nextKey, now); out = 0; }
      }
      const base = light.userData.base ?? 0;
      if (!base) { light.intensity = 0; return; }
      // Lava light breathes and gutters on top of the torches' slow sway.
      const fierce = reduced ? 0 : light.userData.fierce * (0.5 * Math.sin(now * 0.0113 + k) + 0.3 * Math.sin(now * 0.0271 + k * 3) + 0.2 * Math.sin(now * 0.0047));
      const fade = Math.min(1, (now - (light.userData.since ?? 0)) / POOL_FADE_MS) * (1 - out);
      light.intensity = Math.max(0, base * mood.torches + flicker * Math.sin(k + now * 0.007) + fierce) * fade;
    });
    playerLight.position.set(player.x, 2.2, player.z);
    const lantern = 4 + 7 * mood.torches;
    playerLight.intensity = shadowsOn ? lantern * 0.5 : lantern;
    if (shadowsOn) {
      const fx = -Math.sin(player.yaw);
      const fz = -Math.cos(player.yaw);
      // Just behind and right of the head, aimed down the way the player looks.
      // It stays within 0.3 m of the player, who keeps 0.35 m off every wall,
      // so it can never end up on a wall's far side.
      shadowLight.position.set(player.x - fx * 0.2 - fz * 0.22, 3.0, player.z - fz * 0.2 + fx * 0.22);
      shadowLight.target.position.set(player.x + fx * 4.5, 0.3, player.z + fz * 4.5);
      shadowLight.intensity = lantern * 0.75; // a bit more than the point gave up: it hangs further from what it lights
    }
    updateAccents(now);
    if (!reduced) shaftMat.uniforms.uTime.value = moteMat.uniforms.uTime.value = now / 1000;
    avatar.position.set(player.x, 0, player.z);
    avatar.rotation.y = player.yaw;
  }

  // ---- the accent pool ----
  const tmpV = new THREE.Vector3();
  function placeAccent(r) {
    r.anchor.updateWorldMatrix(true, false);
    tmpV.copy(r.offset);
    r.anchor.localToWorld(tmpV);
    r.x = tmpV.x;
    r.y = tmpV.y;
    r.z = tmpV.z;
  }
  // In the scene and shown (a fading decoy hides its group at the end; GOD's
  // capture hides what's in a road the player hasn't found).
  function shown(o) {
    for (; o; o = o.parent) {
      if (!o.visible) return false;
      if (o === scene) return true;
    }
    return false;
  }
  // Every ACCENT_MS: who gets the lights. Every frame: the winners' lights
  // follow them (an angel walks, the reveal turns its glow red, the decoy flickers).
  function updateAccents(now) {
    if (now - lastAccent >= ACCENT_MS) {
      lastAccent = now;
      const live = [];
      for (const r of accents) if (shown(r.anchor)) { placeAccent(r); live.push(r); }
      const next = assignAccents(live, ACCENT_SLOTS, camera.position, accentSlots);
      next.forEach((r, k) => { if (r !== accentSlots[k]) accentSince[k] = now; });
      accentSlots = next;
    }
    accentLights.forEach((light, k) => {
      const r = accentSlots[k];
      if (!r || !accents.has(r)) { light.intensity = 0; return; }
      placeAccent(r);
      light.position.set(r.x, r.y, r.z);
      light.color.copy(r.color);
      light.distance = r.distance;
      light.intensity = r.intensity * Math.min(1, (now - accentSince[k]) / ACCENT_FADE_MS);
    });
  }

  // Capture what the player sees and what GOD sees, as small JPEGs, without a
  // hitch: the eye view draws on this frame and GOD's on the next (one 512x288
  // draw each), the pixels come back through an async read (no GPU stall), and
  // the JPEGs encode off the main thread (canvas.toBlob) when the browser is idle.
  const target = new THREE.WebGLRenderTarget(CAPTURE_W, CAPTURE_H, { colorSpace: THREE.SRGBColorSpace });
  const scratch = [0, 1].map(() => {
    const c = document.createElement('canvas');
    c.width = CAPTURE_W;
    c.height = CAPTURE_H;
    return c;
  });
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const idle = () => new Promise((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 200 }) : setTimeout(resolve, 0)));

  // One draw into the capture target with `hidden` hidden (meshes only: the
  // accent lights stay, those lighting a hidden thing just go dark for the
  // draw), glows unboosted and the fog at `fog`. Returns the async read.
  function snap(cam, hidden, fog = null) {
    const was = hidden.map((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    const lit = accentLights.map((light, k) => {
      const i = light.intensity;
      if (accentSlots[k] && !shown(accentSlots[k].anchor)) light.intensity = 0;
      return i;
    });
    const glowWas = glowOn;
    setGlow(false);
    const density = scene.fog.density;
    if (fog !== null) scene.fog.density = fog;
    const prev = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(theme?.sky ?? scene.fog.color);
      renderer.render(scene, cam);
      return renderer.readRenderTargetPixelsAsync(target, 0, 0, CAPTURE_W, CAPTURE_H, new Uint8Array(CAPTURE_W * CAPTURE_H * 4));
    } finally {
      renderer.setRenderTarget(prev);
      renderer.setClearColor(scene.fog.color);
      scene.fog.density = density;
      setGlow(glowWas);
      accentLights.forEach((light, k) => (light.intensity = lit[k]));
      hidden.forEach((o, k) => (o.visible = was[k]));
    }
  }

  // Bottom-up pixels -> a JPEG data URL, once the browser is idle.
  async function encode(pixels, canvas) {
    await idle();
    // A CPU-backed canvas: toBlob then snapshots memory instead of waiting on a GPU readback.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.createImageData(CAPTURE_W, CAPTURE_H);
    const row = CAPTURE_W * 4;
    for (let y = 0; y < CAPTURE_H; y++) img.data.set(pixels.subarray((CAPTURE_H - 1 - y) * row, (CAPTURE_H - y) * row), y * row);
    ctx.putImageData(img, 0, 0);
    const blob = canvas.toBlob ? await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.7)) : null;
    if (!blob) return canvas.toDataURL('image/jpeg', 0.7);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  // hide: { blocks: Set of block ids, objects: [Object3D] } kept out of both
  // pictures (an unfound hidden road). Resolves { player, god } data URLs a
  // few frames later; both views are from where the player stood when called.
  async function capture(player, { blocks = new Set(), objects = [] } = {}) {
    const hidden = [...objects];
    for (const id of blocks) if (blockMeshes.has(id)) hidden.push(blockMeshes.get(id).group);
    if (wayUpMesh && blocks.has(wayUpMesh.userData.block)) hidden.push(wayUpMesh);
    const eyeCam = camera.clone();
    eyeCam.aspect = CAPTURE_W / CAPTURE_H;
    eyeCam.updateProjectionMatrix();
    const fx = -Math.sin(player.yaw);
    const fz = -Math.cos(player.yaw);
    const godAt = new THREE.Vector3(player.x - fx * 3.5, 11, player.z - fz * 3.5);
    const godLook = new THREE.Vector3(player.x + fx * 1.5, 0, player.z + fz * 1.5);
    const eyes = snap(eyeCam, hidden);
    await nextFrame();
    godCam.position.copy(godAt);
    godCam.lookAt(godLook);
    const god = snap(godCam, hidden, 0.02);
    const [eyePx, godPx] = await Promise.all([eyes, god]);
    return { player: await encode(eyePx, scratch[0]), god: await encode(godPx, scratch[1]) };
  }

  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(innerWidth, innerHeight);
    post.resize(innerWidth, innerHeight);
  }

  // The drawing resolution (the quality monitor's ladder in quality.js): a
  // resize of the canvas and the post targets, never a shader compile.
  function setPixelRatio(next) {
    if (!(next > 0) || Math.abs(next - dpr) < 1e-3) return;
    dpr = next;
    resize();
  }

  // The player's view, through post-processing at the current quality.
  const post = createPost(renderer, scene, camera, { reduced });

  // What the GPU spent drawing the player's view (post chain included), from
  // EXT_disjoint_timer_query_webgl2 where the browser has it (null otherwise).
  // A query is read back a few frames later, never waited on.
  const gl = renderer.getContext();
  const timer = gl.getExtension?.('EXT_disjoint_timer_query_webgl2') ?? null;
  const inFlight = [];
  let gpuLast = null;
  function render() {
    if (!timer) { post.render(); return; }
    while (inFlight.length && gl.getQueryParameter(inFlight[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = inFlight.shift();
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuLast = ns / 1e6;
      gl.deleteQuery(q);
    }
    if (inFlight.length >= 4) { post.render(); return; } // the GPU is far behind: skip timing this one
    const q = gl.createQuery();
    gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
    try { post.render(); } finally {
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      inFlight.push(q);
    }
  }

  // ---- shader warm-up ----
  // three.js compiles a program the first time a material draws under a new
  // light state (the count of each light type, shadows) or to a new kind of
  // target (the canvas on low; linear targets for the composer and the
  // capture). The pools keep the light counts fixed within a quality, which leaves:
  // - quality changes (the torch pool's size, the shadow spot on High):
  //   setQuality compiles the scene for the new state first and switches once
  //   it's ready;
  // - what comes and goes (angels, the fox, pickups, the way up, the decoy,
  //   slam dust): warm(samples) compiles one of each for every quality's
  //   state and target, one state per idle slice, draws them once offscreen
  //   for the shadow and AO passes, and keeps them (never disposed), so their
  //   programs are never freed.
  const kept = [];
  let warmed = false;
  function lightState(q) {
    const shadows = q === 'high';
    shadowLight.visible = shadows;
    shadowLight.castShadow = shadows;
    const n = TORCHES[q] ?? TORCHES.low;
    for (const [k, light] of pool.entries()) light.visible = k < n;
  }
  // Resolves once every material compiled for this state is ready to draw.
  // three's compileAsync polls each material's program, and throws inside its
  // timer (so it never resolves) when one is disposed meanwhile (an angel
  // removed mid-compile): here a material with no program left is simply
  // dropped, and the wait gives up after COMPILE_TIMEOUT_MS (a slow driver
  // then compiles on first draw, as it would have anyway).
  function compileReady(materials) {
    const pending = new Set(materials);
    const started = performance.now();
    return new Promise((resolve) => {
      const check = () => {
        for (const m of pending) {
          const program = renderer.properties.get(m).currentProgram;
          if (!program || program.isReady()) pending.delete(m);
        }
        if (!pending.size || performance.now() - started > COMPILE_TIMEOUT_MS) resolve();
        else setTimeout(check, 10);
      };
      check();
    });
  }
  // Starts compiling the scene for each [quality, target] state; resolves when ready.
  function compileStates(states) {
    const prev = renderer.getRenderTarget();
    const jobs = [];
    try {
      for (const [q, rt] of states) {
        lightState(q);
        renderer.setRenderTarget(rt);
        jobs.push(compileReady(renderer.compile(scene, camera)));
      }
    } finally {
      lightState(lightQ);
      renderer.setRenderTarget(prev);
    }
    return Promise.all(jobs);
  }
  // Every state play can draw in: each quality into a linear target (the
  // composer on High and Medium, GOD's capture on all three) and Low to the canvas.
  const STATES = [['high', target], ['medium', target], ['low', target], ['low', null]];
  const statesFor = (q) => STATES.filter(([s]) => s === q);
  // Called before every warm-up step, so a kept sample that copies a live
  // material (booby-art's trapdoor shaft: the level's wall) compiles as it is now.
  const warmHooks = [];
  const onWarm = (fn) => warmHooks.push(fn);
  // One state compiled with the kept samples in the scene; never throws.
  async function compileWithKept(state) {
    for (const fn of warmHooks) {
      try { fn(); } catch (err) { console.warn('shader warm-up hook failed', err); }
    }
    for (const g of kept) scene.add(g);
    let ready;
    try {
      ready = compileStates([state]);
    } catch (err) {
      console.warn('shader warm-up step failed', err);
    } finally {
      for (const g of kept) scene.remove(g); // compiling goes on without them; frames meanwhile don't draw them
    }
    await ready;
  }

  async function warm(samples = []) {
    const group = new THREE.Group();
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const all = [...samples, wayUpGroup().g, new THREE.Points(dustGeo, dustMaterial())];
    // A grid far below the dungeon, out of every view, under one spot.
    all.forEach((o, k) => o.position.set((k % 4) * 2.2 - 3.3, 0, Math.floor(k / 4) * 2.2 - 3.3));
    group.add(...all);
    group.position.set(0, -200, 0);
    kept.push(group);
    // One state per idle slice, like rewarm: no single long task behind the intro.
    for (const state of STATES) {
      await idle();
      await compileWithKept(state);
    }
    await idle();
    // The shadow map and GTAO's normal pass draw with their own materials
    // (variants for skinned and morphing meshes): one offscreen draw each, on
    // High's light state. A frame can't land between here and the restore.
    const cam = new THREE.PerspectiveCamera(60, CAPTURE_W / CAPTURE_H, 0.1, 80);
    cam.position.set(0, -196, 12);
    cam.lookAt(0, -200, 0);
    const prev = renderer.getRenderTarget();
    const spot = { at: shadowLight.position.clone(), aim: shadowLight.target.position.clone(), intensity: shadowLight.intensity };
    scene.add(group);
    try {
      lightState('high');
      shadowLight.position.set(0, -192, 0);
      shadowLight.target.position.set(0, -200, 0);
      shadowLight.target.updateMatrixWorld();
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
      const ao = post.passes?.gtao;
      if (ao) {
        scene.overrideMaterial = ao.normalMaterial;
        renderer.render(scene, cam);
      }
    } catch (err) {
      console.warn('shader warm-up draw failed', err);
    } finally {
      scene.overrideMaterial = null;
      scene.remove(group);
      renderer.setRenderTarget(prev);
      shadowLight.position.copy(spot.at);
      shadowLight.target.position.copy(spot.aim);
      shadowLight.intensity = spot.intensity;
      lightState(lightQ);
      if (!shadowsOn) {
        shadowLight.shadow.map?.dispose();
        shadowLight.shadow.map = null;
      }
    }
    warmed = true;
  }

  // A theme change (its environment, its maps) or a prop landing means new
  // variants: recompile the scene and the kept samples for every state, one
  // state per idle slice. A newer call takes over from an older one.
  let rewarmJob = 0;
  async function rewarm() {
    if (!warmed) return;
    const job = ++rewarmJob;
    for (const state of STATES) {
      await idle();
      if (job !== rewarmJob) return;
      await compileWithKept(state);
    }
  }

  let qualityJob = 0;
  // After the first warm-up, a change waits for its shaders (compiled in
  // parallel while the old quality keeps drawing; at most COMPILE_TIMEOUT_MS,
  // and a failed compile doesn't stop it), then switches. Resolves to the
  // quality in force.
  async function setQuality(q) {
    const job = ++qualityJob;
    if (warmed && TORCHES[q] !== undefined) {
      try {
        await compileStates(statesFor(q));
      } catch (err) {
        console.warn('compiling for the new quality failed; switching anyway', err);
      }
      if (job !== qualityJob) return post.quality; // a newer change won
    }
    applyQuality(q);
    return post.quality;
  }

  function applyQuality(q) {
    post.setQuality(q);
    setGlow(post.quality !== 'low');
    setLavaDetail(post.quality === 'high' ? 4 : 2);
    lightQ = post.quality;
    torchCount = TORCHES[lightQ];
    lightState(lightQ);
    lastPool = 0; // re-pick the torch pool for its new size on the next frame
    shadowsOn = post.quality === 'high';
    if (!shadowsOn) {
      shadowLight.intensity = 0;
      shadowLight.shadow.map?.dispose(); // give back its render target until High returns
      shadowLight.shadow.map = null;
    }
  }

  return {
    render, post, setQuality, setPixelRatio, warm, onWarm, accents, addGlow, envMap, applyTheme, loadThemeTextures, cutWater,
    surfaces: () => ({ floor: mat.floor, wall: mat.wall, water: theme?.water ? mat.water : null }), get theme() { return theme; },
    renderer, scene, camera, addBlock, refreshBlock, removeBlock, sealExit, setFloorHole, setExitDisguise, setWayUp, clearWorld, setMood, update, capture, resize, blockY, addTorch, removeTorches,
    get gpuMs() { return gpuLast; }, // the last measured GPU time of a frame (ms), or null
    get dpr() { return dpr; },
  };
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

// The top face (+y) of a box centred at (cx, cz) gets the floor's world-frame
// UVs: u = (x + 1.5) / 3, v = (1.5 - z) / 3, the same as a whole block's floor
// modulo whole cells (the floor's texture repeats are whole numbers per cell).
function topUv(geo, cx, cz) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const per = uv.count / 6;
  for (let n = 2 * per; n < 3 * per; n++) uv.setXY(n, (pos.getX(n) + cx + CELL / 2) / CELL, (CELL / 2 - (pos.getZ(n) + cz)) / CELL);
  uv.needsUpdate = true;
  return geo;
}

// Geometry shared between blocks (sconces, candles, shafts, the prop models'
// meshes): disposeGroup leaves it alone; its owner disposes it.
const keepGeo = new WeakSet();
function keep(geometry) {
  keepGeo.add(geometry);
  return geometry;
}

// A small seeded random stream (mulberry32) from a number or a string.
function seeded(seed) {
  let a = typeof seed === 'number' ? Math.floor(seed * 4294967296) : [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Light that adds and fades into the fog rather than toward its colour.
const ADDITIVE_FOG = `
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb *= 1.0 - fogFactor;
  #endif`;

// A light shaft: brightest at the ceiling, gone before the floor, soft at its
// silhouette (view-facing), with faint slow streaks of dust.
function shaftMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(0xffffff) }, uStrength: { value: 0.5 }, uTime: { value: 0 } }]),
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      #include <fog_pars_fragment>
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        // Light builds up with the depth of beam looked through: none at the
        // silhouette, a slow swell to the middle, so there is no hard rim.
        float edge = smoothstep(0.08, 1.0, facing);
        edge *= edge;
        float near = smoothstep(1.2, 5.5, length(vV)); // thins out as you walk into it
        float h = vUv.y; // 0 at the floor, 1 at the ceiling
        // Gone well before the floor (no ring where it lands) and eased in under the ceiling.
        float fall = smoothstep(0.08, 0.6, h) * (1.0 - 0.35 * smoothstep(0.9, 1.0, h)) * (0.35 + 0.65 * h * h);
        float streak = 0.78 + 0.22 * sin(vUv.x * 31.0 + uTime * 0.17 + h * 3.0) * sin(vUv.x * 13.0 - uTime * 0.11 + h * 1.7);
        float drift = 0.85 + 0.15 * sin(h * 9.0 - uTime * 0.35);
        gl_FragColor = vec4(uColor * (edge * fall * streak * drift * near * uStrength), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        ${ADDITIVE_FOG}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: true,
  });
}

// Dust in a shaft: points spread through the cone (local frame, y from -H/2
// to H/2), each drifting slowly down and round, twinkling, and wrapping back
// to the top. Brightest in the beam's upper middle, gone near the floor.
function moteGeometry(r) {
  const n = 46;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = r() * Math.PI * 2;
    pos[k * 3] = Math.cos(a) * Math.sqrt(r()) * 0.8; // a fraction of the cone's radius
    pos[k * 3 + 1] = r(); // a fraction of its height
    pos[k * 3 + 2] = Math.sin(a) * Math.sqrt(r()) * 0.8;
    seed[k] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), SHAFT_H);
  return g;
}
function moteMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(0xffffff) }, uStrength: { value: 1 }, uTime: { value: 0 } }]),
    vertexShader: `
      attribute float aSeed;
      uniform float uTime;
      varying float vGlow;
      #include <fog_pars_vertex>
      void main() {
        float h = fract(position.y - uTime * (0.006 + 0.01 * aSeed)); // 0 floor .. 1 ceiling, sinking
        float radius = mix(0.95, 0.34, h);
        float swirl = uTime * (0.05 + 0.06 * aSeed) + aSeed * 6.28;
        vec2 p = position.xz * radius;
        p = mat2(cos(swirl), -sin(swirl), sin(swirl), cos(swirl)) * p;
        vec3 local = vec3(p.x, (h - 0.5) * ${SHAFT_H.toFixed(2)}, p.y);
        vec4 mvPosition = modelViewMatrix * vec4(local, 1.0);
        float dist = -mvPosition.z;
        gl_PointSize = clamp(26.0 / max(dist, 0.1), 1.0, 7.0);
        gl_Position = projectionMatrix * mvPosition;
        float twinkle = 0.55 + 0.45 * sin(uTime * (0.7 + aSeed) + aSeed * 40.0);
        vGlow = smoothstep(0.1, 0.45, h) * smoothstep(1.0, 0.8, h) * smoothstep(0.8, 2.5, dist) * twinkle;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      varying float vGlow;
      #include <fog_pars_fragment>
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = pow(max(0.0, 1.0 - d), 2.0);
        gl_FragColor = vec4(uColor * a * vGlow * uStrength, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        ${ADDITIVE_FOG}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

// A soft round glow on a flat plane: where a shaft lands, and the crack it comes through.
function discMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(0xffffff) }, uStrength: { value: 0.2 } }]),
    vertexShader: `
      varying vec2 vUv;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec2 vUv;
      #include <fog_pars_fragment>
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = pow(max(0.0, 1.0 - d), 2.2);
        gl_FragColor = vec4(uColor * a * uStrength, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        ${ADDITIVE_FOG}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

function disposeGroup(group) {
  group.traverse((o) => {
    if (o.geometry && !keepGeo.has(o.geometry)) o.geometry.dispose();
    if (o.material?.userData?.owned) {
      o.material.map?.dispose();
      o.material.dispose();
    }
  });
}
