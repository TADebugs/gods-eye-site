// Everything three.js: renderer, lights, the meshes for GOD's blocks (which
// rise out of the dark when built), exit markers, the green goal pad, the player's
// body (only GOD's camera sees it) and the two-camera capture.
import * as THREE from 'three';
import { CELL, DIRS, isOpen } from './grid.js';

const WALL_H = 5.4;
const RISE_MS = 1300;
const CAPTURE_W = 512;
const CAPTURE_H = 288;

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.4));
  renderer.setSize(innerWidth, innerHeight);
  renderer.setClearColor(0x040807);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.55;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060c0a, 0.06);
  scene.add(new THREE.HemisphereLight(0x9cb5a6, 0x1d1813, 1.35));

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
    wall: new THREE.MeshStandardMaterial({ map: stone, color: 0x5a645b, roughness: 0.98 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x141a17, roughness: 1 }),
    seam: new THREE.MeshBasicMaterial({ color: 0xffc36e }),
    sealed: new THREE.MeshStandardMaterial({ color: 0x2a1410, roughness: 0.9, emissive: 0x3a0804, emissiveIntensity: 0.6 }),
    flame: new THREE.MeshBasicMaterial({ color: 0xffa04c }),
    step: new THREE.MeshBasicMaterial({ color: 0x19c95a }),
    beam: new THREE.MeshBasicMaterial({ color: 0x3dff7d, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
  };

  const world = new THREE.Group();
  scene.add(world);
  const blockMeshes = new Map(); // block id -> { group, born }

  // A small pool of real lights follows the player between torches; every
  // torch still has a visible flame.
  const torchSpots = [];
  const pool = Array.from({ length: 7 }, () => {
    const light = new THREE.PointLight(0xff9c4c, 0, 11, 2);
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

  // The goal: a glowing green pad on the floor. Step on it to climb.
  function setWayUp(wayUp) {
    if (wayUpMesh) { scene.remove(wayUpMesh); wayUpMesh = null; }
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
    g.userData = { born: performance.now(), pad, ring };
    g.position.set(wayUp.i * CELL, 0, wayUp.j * CELL);
    g.scale.setScalar(0.01);
    scene.add(g);
    wayUpMesh = g;
  }

  function clearWorld() {
    for (const { group } of blockMeshes.values()) { world.remove(group); disposeGroup(group); }
    blockMeshes.clear();
    torchSpots.length = 0;
    setWayUp(null);
  }

  function setMood(next) {
    const torches = { dim: 0.45, dark: 0.15, normal: 1 }[next?.torches] ?? mood.torches;
    const fog = { light: 0.035, normal: 0.06, thick: 0.12 }[next?.fog] ?? mood.fog;
    mood = { torches, fog };
  }

  let lastPool = 0;
  function update(now, player, reduced) {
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
        if (!spot) { light.intensity = 0; return; }
        light.position.set(spot.x, 3, spot.z);
        light.userData.base = 18;
      });
    }
    const flicker = reduced ? 0 : Math.sin(now * 0.004) * 1.4;
    pool.forEach((light, k) => (light.intensity = (light.userData.base ?? 0) * mood.torches + (light.userData.base ? flicker * Math.sin(k + now * 0.007) : 0)));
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

  function capture(player) {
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
  }

  return { renderer, scene, camera, addBlock, refreshBlock, setWayUp, clearWorld, setMood, update, capture, resize };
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
