// GOD's three spawns. Behaviour and speeds follow the Unity scripts
// (WhiteAngelAI.cs, RedAngelAI.cs, FoxAI.cs); damage values follow
// Tanmay's design (white 2 HP, red 5 HP, fox drop heals to full).
import * as THREE from 'three';
import { cloneModel, fitModel } from './models.js';
import { CELL, blockAt, canStand, lineOfSight, nextStep, toCell, toWorld } from './grid.js';

export const RULES = {
  white: { speed: 3, reach: 1.7, damage: 2, cooldown: 1.5, max: 3 },
  red: { speed: 2.5, sight: 22, reach: 1.7, damage: 5, cooldown: 2, gazeCone: 22.5, freeze: 3, freezeCooldown: 2, max: 1 },
  fox: { speed: 5, flee: 12, summonAfter: 60, max: 1 },
};

// A tall, faceless, hooded statue with fanned feather wings. White angels
// weep into their hands; the red angel's hands are down and its eyes burn.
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

function angelMesh(red) {
  const g = new THREE.Group();
  const robeMat = new THREE.MeshStandardMaterial({ color: red ? 0x7a0a12 : 0xa6a49d, emissive: red ? 0x220003 : 0x101112, roughness: 0.92 });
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
  g.add(robe, hood, face);

  // Arms: white angels cover their face, the red angel stares.
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.62, 4, 8), robeMat);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), robeMat);
    if (red) {
      arm.position.set(side * 0.36, 1.32, -0.02);
      arm.rotation.z = side * 0.12;
      hand.position.set(side * 0.4, 0.98, -0.04);
    } else {
      arm.position.set(side * 0.19, 1.68, -0.18);
      arm.rotation.set(-1.0, 0, side * -0.5);
      hand.scale.set(0.95, 1.5, 0.55);
      hand.position.set(side * 0.065, 1.95, -0.3);
    }
    g.add(arm, hand);
  }

  // Wings: a fan of long feathers on each side.
  const featherMat = new THREE.MeshStandardMaterial({ color: red ? 0x3d070b : 0x9b9a94, emissive: red ? 0x120002 : 0x0a0a0b, side: THREE.DoubleSide, roughness: 0.95, transparent: true, opacity: 0.92 });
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

  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.018, 6, 40), new THREE.MeshBasicMaterial({ color: red ? 0xff3b2a : 0xffe2a0 }));
  halo.rotation.x = Math.PI / 2 - 0.25;
  halo.position.set(0, 2.42, 0.06);
  g.add(halo);

  if (red) {
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3a22 }));
      eye.scale.set(1.6, 0.7, 1);
      eye.position.set(side * 0.06, 1.97, -0.17);
      g.add(eye);
    }
    const glow = new THREE.PointLight(0xff2a2a, 3, 6, 2);
    glow.position.set(0, 2.1, -0.9);
    g.add(glow);
  } else {
    const glow = new THREE.PointLight(0xfff1d0, 2.2, 4, 2);
    glow.position.set(0, 2.5, 0);
    g.add(glow);
  }
  g.userData.wings = wings;
  return g;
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
  const glow = new THREE.PointLight(0xbfe8ff, 2.5, 4, 2);
  glow.position.y = 0.8;
  g.add(glow);
  return g;
}

// The Khronos fox, ~0.6 m tall; one mixer per fox, cloned with its skeleton.
function foxModel(model) {
  const { root, mixer, actions } = cloneModel(model);
  const g = new THREE.Group();
  g.add(fitModel(root, 0.6));
  const glow = new THREE.PointLight(0xbfe8ff, 1.2, 4, 2);
  glow.position.y = 1.2;
  g.add(glow);
  g.userData.anim = { mixer, actions, current: null };
  playFox(g, 'Survey');
  return g;
}

function playFox(mesh, name) {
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
  const light = new THREE.PointLight(0x7dff9c, 4, 4, 2);
  g.add(light);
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

  function count(type) { return list.filter((e) => e.type === type).length; }

  // waitIn: a room block id. The enemy stands as a statue until the player's
  // cell is inside that room.
  function spawn(type, cell, now, { waitIn = null } = {}) {
    if (!cell || count(type) >= RULES[type].max) return null;
    const { x, z } = toWorld(cell[0], cell[1]);
    let mesh = null;
    if (type === 'fox' && models.fox) mesh = foxModel(models.fox);
    mesh ||= type === 'fox' ? foxMesh() : angelMesh(type === 'red');
    mesh.position.set(x, 0, z);
    mesh.scale.setScalar(0.01);
    scene.add(mesh);
    const enemy = { type, mesh, x, z, born: now, lastHit: 0, alive: true, waitIn, wokeAt: waitIn ? null : now, shudderUntil: 0 };
    mesh.traverse((o) => {
      o.userData.enemy = enemy;
      if (o.isMesh) o.castShadow = true; // the High-only shadow light (render.js)
    });
    list.push(enemy);
    return enemy;
  }

  function remove(enemy) {
    enemy.alive = false;
    scene.remove(enemy.mesh);
    const anim = enemy.mesh.userData.anim;
    if (anim) { anim.mixer.stopAllAction(); anim.mixer.uncacheRoot(anim.mixer.getRoot()); }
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

  function chaseTarget(level, enemy, player) {
    if (lineOfSight(level, enemy.x, enemy.z, player.x, player.z)) return [player.x, player.z];
    const next = nextStep(level, toCell(enemy.x, enemy.z), toCell(player.x, player.z));
    if (!next) return null;
    const w = toWorld(next[0], next[1]);
    return [w.x, w.z];
  }

  function update(dt, now, level, player, camera, reduced) {
    const frozen = now < freezeUntil;

    // Red angel gaze: meeting its eyes freezes you, not it.
    if (!frozen && now >= freezeCooldownUntil && now - lastGaze > 100) {
      lastGaze = now;
      const red = list.find((e) => e.type === 'red' && !e.waitIn);
      if (red) {
        const to = new THREE.Vector3(red.x, 1.95, red.z).sub(camera.position);
        const dist = to.length();
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        const angle = THREE.MathUtils.radToDeg(forward.angleTo(to.normalize()));
        if (dist < RULES.red.sight && angle < RULES.red.gazeCone && lineOfSight(level, player.x, player.z, red.x, red.z)) {
          freezeUntil = now + RULES.red.freeze * 1000;
          freezeCooldownUntil = freezeUntil + RULES.red.freezeCooldown * 1000;
          hooks.onFreeze(RULES.red.freeze);
        }
      }
    }

    for (const enemy of [...list]) {
      const r = RULES[enemy.type];
      const grow = Math.min(1, (now - enemy.born) / 600);
      enemy.mesh.scale.setScalar(Math.max(0.01, grow));
      const dist = Math.hypot(player.x - enemy.x, player.z - enemy.z);
      const anim = enemy.mesh.userData.anim;
      if (anim) { anim.mixer.update(dt); if (enemy.waitIn || now < enemy.shudderUntil) playFox(enemy.mesh, 'Survey'); }

      if (enemy.waitIn) {
        if (blockAt(level, ...toCell(player.x, player.z)) !== enemy.waitIn) continue;
        enemy.waitIn = null;
        enemy.wokeAt = now;
        enemy.shudderUntil = now + SHUDDER_MS;
        hooks.onWake?.(enemy);
      }
      if (now < enemy.shudderUntil) {
        if (!reduced) enemy.mesh.rotation.z = Math.sin(now * 0.12) * 0.08;
        continue;
      }
      enemy.mesh.rotation.z = 0;

      if (enemy.type === 'fox') {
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
          playFox(enemy.mesh, dist < r.flee * 0.6 ? 'Run' : 'Walk');
        } else playFox(enemy.mesh, 'Survey');
      } else {
        // The freeze holds only the player; the red angel walks in and strikes.
        // GOD's angels always know where you are: they hunt along the
        // corridors from anywhere in the dungeon, not only within sight.
        if (dist > 1.1) {
          const target = chaseTarget(level, enemy, player);
          if (target) step(enemy, level, target[0], target[1], r.speed, dt);
        }
        if (dist < r.reach && now - enemy.lastHit > r.cooldown * 1000) {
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
        scene.remove(p.mesh);
        pickups.splice(pickups.indexOf(p), 1);
        hooks.onHeal();
      }
    }
    return frozen;
  }

  // Space: a 10 m ray from the eye; any enemy it touches is destroyed (PlayerAttack.cs).
  function strike(camera) {
    raycaster.set(camera.position, new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion));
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
    for (const e of [...list]) remove(e);
    for (const p of pickups) scene.remove(p.mesh);
    pickups.length = 0;
    freezeUntil = 0;
  }

  return {
    spawn, update, strike, clear, removeInBlocks,
    setModels(m) { models = m || {}; },
    get list() { return list; },
    counts: () => ({ white: count('white'), red: count('red'), fox: count('fox') }),
    frozen: (now) => now < freezeUntil,
  };
}

function edge(a, b) {
  const ka = `${a[0]},${a[1]}`;
  const kb = `${b[0]},${b[1]}`;
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

export { CELL };
