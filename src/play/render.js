// Everything three.js: renderer, lights, the meshes for GOD's blocks (which
// rise out of the dark when built), exit markers, the green goal pad, the player's
// body (only GOD's camera sees it) and the two-camera capture.
import * as THREE from 'three';
import { CELL, DIRS, isOpen } from './grid.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createPost } from './post.js';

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
  scene.add(new THREE.HemisphereLight(0x9cb5a6, 0x2a2018, 2.6));

  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 80);
  camera.rotation.order = 'YXZ';
  camera.layers.enable(2); // ceilings: the player sees them, GOD looks through them
  const godCam = new THREE.PerspectiveCamera(60, CAPTURE_W / CAPTURE_H, 0.1, 80);
  godCam.layers.enable(1);

  const stone = new THREE.TextureLoader().load('/assets/cc0/monastery-floor.jpg');
  stone.colorSpace = THREE.SRGBColorSpace;
  stone.wrapS = stone.wrapT = THREE.RepeatWrapping;
  stone.anisotropy = 4;

  const mat = {
    floor: new THREE.MeshStandardMaterial({ map: stone, color: 0x998d77, roughness: 1 }),
    wall: new THREE.MeshStandardMaterial({ map: stone, color: 0x7a8278, roughness: 0.98 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x141a17, roughness: 1 }),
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
  const pool = Array.from({ length: 7 }, () => {
    const light = new THREE.PointLight(TORCH_COLOR, 0, 15, 1.6); // a longer, softer reach than physical
    scene.add(light);
    return light;
  });
  const playerLight = new THREE.PointLight(0xffd9a0, 10, 10, 2);
  scene.add(playerLight);
  let mood = { torches: 1, fog: 0.06 };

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
    const wall = new THREE.Mesh(new THREE.BoxGeometry(alongX ? CELL : 0.4, WALL_H, alongX ? 0.4 : CELL), kind === 'sealed' ? mat.sealed : mat.wall);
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
    const floorMat = mat.floor.clone();
    floorMat.map = stone.clone();
    floorMat.map.needsUpdate = true;
    floorMat.map.repeat.set(block.w, block.h);
    floorMat.userData.owned = true;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, h), floorMat);
    floor.position.set(cx, -0.15, cz);
    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, h), mat.ceiling);
    ceiling.position.set(cx, WALL_H, cz);
    ceiling.layers.set(2);
    group.add(floor, ceiling);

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

  function addBlock(level, block, animate = true) {
    const group = buildBlockGroup(level, block);
    if (animate) group.position.y = -WALL_H - 0.5;
    world.add(group);
    blockMeshes.set(block.id, { group, born: animate ? performance.now() : 0 });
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
    blockMeshes.set(block.id, { group, born: old.born });
  }

  function dropBlock(id) {
    const entry = blockMeshes.get(id);
    if (!entry) return;
    world.remove(entry.group);
    disposeGroup(entry.group);
    blockMeshes.delete(id);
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

  function clearWorld() {
    for (const { group } of blockMeshes.values()) { world.remove(group); disposeGroup(group); }
    blockMeshes.clear();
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
    const fog = { light: 0.035, normal: 0.06, thick: 0.12 }[next?.fog] ?? mood.fog;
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
    scene.fog.density += (mood.fog - scene.fog.density) * 0.03;
    if (now - lastPool > 250) {
      lastPool = now;
      const near = [...torchSpots].sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
      pool.forEach((light, k) => {
        const spot = near[k];
        if (!spot) { light.userData.base = 0; return; }
        light.position.set(spot.x, spot.y ?? 3, spot.z);
        light.color.setHex(spot.color ?? TORCH_COLOR);
        light.userData.base = spot.base ?? 18;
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

  return { render: post.render, post, setQuality, addGlow, envMap, renderer, scene, camera, addBlock, refreshBlock, removeBlock, sealExit, setExitDisguise, setWayUp, clearWorld, setMood, update, capture, resize, blockY, addTorch, removeTorches };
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
