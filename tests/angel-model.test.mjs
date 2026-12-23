// The Blender angel (public/assets/models/angel.glb) wired into enemies.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createLevel, applyBuild } from '../src/play/grid.js';
import { createEnemies, REVEAL_MS } from '../src/play/enemies.js';

function loadAngel() {
  const buf = readFileSync(new URL('../public/assets/models/angel.glb', import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((resolve, reject) => new GLTFLoader().parse(ab, '', (g) => resolve({ scene: g.scene, animations: g.animations }), reject));
}

// B1 room at the origin, B2 corridor east (4), B3 room 4x4.
function sample() {
  const level = createLevel(1);
  const c = applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  applyBuild(level, { op: 'room', exit: 'prev', size: 4 }, c.block);
  return level;
}

function rig(angel) {
  const scene = new THREE.Scene();
  const stats = { kills: 0, wakes: 0 };
  const en = createEnemies(scene, { onDamage() {}, onKill: () => stats.kills++, onSummon() {}, onHeal() {}, onFreeze() {}, onWake: () => stats.wakes++ });
  en.setModels({ angel });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(15, 1.7, 0);
  camera.rotation.set(0, Math.PI, 0); // looking away
  camera.updateMatrixWorld();
  let now = 0;
  const level = sample();
  const run = (player, seconds, reduced = false) => {
    for (let f = 0; f < seconds * 60; f++) { now += 1000 / 60; en.update(1 / 60, now, level, player, camera, reduced); }
  };
  return { scene, en, stats, camera, run, level, now: () => now };
}

const find = (enemy, name) => enemy.mesh.getObjectByName(name);

test('angel.glb spawns as the model: white weeps, red lowers its hands, faces -Z', async () => {
  const angel = await loadAngel();
  const { en } = rig(angel);
  const w = en.spawn('white', [6, 0], 0);
  const r = en.spawn('red', [7, 0], 0, { revealed: true });
  for (const [e, pose] of [[w, 'weep'], [r, 'lower']]) {
    const hands = find(e, 'hands');
    assert.ok(hands, 'no hands mesh: the procedural angel was used');
    const dict = hands.morphTargetDictionary;
    assert.equal(hands.morphTargetInfluences[dict[pose]], 1);
    assert.equal(hands.morphTargetInfluences.reduce((a, b) => a + b, 0), 1, 'only one pose key may be on');
    // The +Z-facing model is turned by pi under the enemy group.
    e.mesh.rotation.set(0, 0, 0);
    e.mesh.scale.setScalar(1);
    e.mesh.updateMatrixWorld(true);
    const eyes = new THREE.Box3().setFromObject(find(e, 'eyes')).getCenter(new THREE.Vector3()).sub(e.mesh.position);
    assert.ok(Math.abs(eyes.y - 1.96) < 0.05, `eyes at ${eyes.y.toFixed(2)}`); // the gaze target is 1.95
    const hem = new THREE.Box3().setFromObject(find(e, 'robe'));
    assert.ok(hem.min.z - e.mesh.position.z < -0.3, 'robe front should point to -Z');
  }
  assert.ok(find(r, 'eyes').material.emissiveIntensity > 1, 'red eyes should glow');
});

test('per-variant materials are made once and shared by every clone, and survive removal', async () => {
  const angel = await loadAngel();
  const { en, level } = rig(angel);
  const a = en.spawn('white', [6, 0], 0);
  const b = en.spawn('white', [7, 0], 0);
  const r = en.spawn('red', [8, 0], 0, { revealed: true });
  const robe = (e) => find(e, 'robe').material;
  assert.equal(robe(a), robe(b));
  assert.notEqual(robe(a), robe(r));
  assert.ok(robe(a).vertexColors, 'baked AO vertex colours must stay on');
  assert.notEqual(robe(a), find({ mesh: angel.scene }, 'robe').material, 'the source material is left untouched');
  let disposed = 0;
  for (const m of [robe(a), robe(r), find(a, 'robe').geometry]) m.addEventListener('dispose', () => disposed++);
  en.removeInBlocks(level, ['B2', 'B3']);
  assert.equal(en.list.length, 0);
  assert.equal(disposed, 0, 'shared materials/geometry were disposed with one angel');
  const c = en.spawn('white', [6, 0], 0);
  assert.equal(robe(c), robe(a), 'a later clone reuses the same material');
});

test('a waiting angel is a still statue; after the wake shudder its wings flap', async () => {
  const angel = await loadAngel();
  const { en, stats, run } = rig(angel);
  const a = en.spawn('white', [6, 0], 0, { waitIn: 'B3' });
  const wing = find(a, 'wing_L');
  const rest = wing.quaternion.clone();
  run({ x: 3, z: 0, hp: 100 }, 2);
  assert.ok(wing.quaternion.angleTo(rest) < 1e-6, 'waiting statue flapped');
  run({ x: 17, z: 0, hp: 100 }, 0.2); // enters B3: wakes, shudders
  assert.equal(stats.wakes, 1);
  assert.ok(wing.quaternion.angleTo(rest) < 1e-6, 'wings moved during the shudder');
  run({ x: 17, z: 0, hp: 100 }, 1);
  assert.ok(wing.quaternion.angleTo(rest) > 0.005, 'awake angel does not flap');
});

test('a strike hits the model angel', async () => {
  const angel = await loadAngel();
  const { en, stats, camera } = rig(angel);
  const e = en.spawn('red', [3, 0], 0, { revealed: true });
  e.mesh.scale.setScalar(1);
  e.mesh.updateMatrixWorld(true);
  camera.position.set(3, 1.7, 0);
  camera.lookAt(e.x, 1.4, e.z);
  camera.updateMatrixWorld();
  assert.equal(en.strike(camera), e);
  assert.equal(stats.kills, 1);
  assert.equal(en.list.length, 0);
});

test('a disguised red model angel looks white, then blends hands and colours to the shared red look', async () => {
  const angel = await loadAngel();
  const { en, run } = rig(angel);
  const w = en.spawn('white', [6, 0], 0);
  const r = en.spawn('red', [3, 0], 0); // disguised; 9 m east of the player below, in clear sight
  const hands = find(r, 'hands');
  const d = hands.morphTargetDictionary;
  const robe = () => find(r, 'robe').material;
  assert.equal(robe(), find(w, 'robe').material, 'disguised: same shared white stone');
  assert.equal(hands.morphTargetInfluences[d.weep], 1);
  assert.equal(find(r, 'eyes').material, find(w, 'eyes').material, 'disguised: dark eyes');
  run({ x: 0, z: 0, hp: 100 }, 0.05 + REVEAL_MS / 2000); // about halfway through the reveal
  assert.equal(r.reveal.phase, 'revealing');
  const mid = hands.morphTargetInfluences;
  assert.ok(mid[d.weep] > 0.05 && mid[d.lower] > 0.05, `hands should be half lowered: ${mid}`);
  assert.ok(mid[d.weep] + mid[d.lower] > 1.2, 'mid-way the hands bulge out in front, not into the mantle');
  const temp = robe();
  assert.notEqual(temp, find(w, 'robe').material, 'mid-reveal it needs its own material');
  assert.ok(temp.color.r > temp.color.g * 1.3, 'the robe should be bleeding red');
  assert.ok(find(r, 'eyes').material.emissiveIntensity > 0.5, 'eyes should be igniting');
  let disposed = false;
  temp.addEventListener('dispose', () => (disposed = true));
  run({ x: 0, z: 0, hp: 100 }, REVEAL_MS / 1000);
  assert.equal(r.reveal.phase, 'revealed');
  assert.equal(hands.morphTargetInfluences[d.lower], 1);
  assert.ok(disposed, 'the temporary material was not freed');
  const other = en.spawn('red', [3, 0], 0, { revealed: true });
  assert.equal(other, null, 'only one red at a time');
  assert.equal(robe().userData.shared, true, 'after the reveal it uses the shared red material');
});
