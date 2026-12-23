// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLevel, applyBuild, toCell, toWorld, spawnCell, describe, blockAt } from '../src/play/grid.js';
import { createEnemies } from '../src/play/enemies.js';

// B1 room at the origin, B2 corridor east (4), B3 room 4x4, B4 corridor north (3).
function sample() {
  const level = createLevel(1);
  const c = applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  applyBuild(level, { op: 'room', exit: 'prev', size: 4 }, c.block);
  applyBuild(level, { op: 'corridor', exit: 'B1.N', length: 3 }, null);
  return level;
}

function simulate(level, player, type, cell, seconds) {
  const scene = new THREE.Scene();
  const en = createEnemies(scene, { onDamage() {}, onKill() {}, onSummon() {}, onHeal() {}, onFreeze() {} });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(player.x, 1.7, player.z);
  camera.rotation.set(0, Math.PI, 0); // looking away, so the red gaze never fires
  camera.updateMatrixWorld();
  const e = en.spawn(type, cell, 0);
  let now = 0;
  for (let f = 0; f < seconds * 60; f++) { now += 1000 / 60; en.update(1 / 60, now, level, player, camera, true); }
  return e;
}

test('an angel in a far room still hunts the player', () => {
  const level = sample();
  const player = { x: -3, z: 0, hp: 100 };
  const e = simulate(level, player, 'white', [9, 1], 15);
  assert.ok(Math.hypot(e.x - player.x, e.z - player.z) < 1.5, `angel stayed at ${e.x.toFixed(1)},${e.z.toFixed(1)}`);
});

test('spawns land in the cell of the block closest to the player, never within 5 m', () => {
  const level = sample();
  const player = { x: 6, z: 0 }; // west end of corridor B2, facing room B3
  for (let k = 0; k < 20; k++) {
    const cell = spawnCell(level, 'B3', player.x, player.z);
    const w = toWorld(cell[0], cell[1]);
    const d = Math.hypot(w.x - player.x, w.z - player.z);
    assert.ok(d >= 5, `too close: ${d}`);
    assert.ok(cell[0] <= 7, `spawned deep in the room at ${cell}`);
  }
});

test('GOD is told how far each open exit is from the player', () => {
  const level = sample();
  const state = describe(level, {}, toCell(0, -9)); // player in the north corridor
  const north = state.open_exits.find((e) => e.id.startsWith('B4'));
  const room = state.open_exits.filter((e) => e.id.startsWith('B3'));
  assert.ok(typeof north.distance_m === 'number');
  assert.ok(room.every((e) => e.distance_m > north.distance_m));
});

test('meeting the red angel\'s eyes freezes the player, while the red angel keeps attacking', () => {
  const level = sample();
  const player = { x: 0, z: 0, hp: 100 };
  const scene = new THREE.Scene();
  let damage = 0;
  let froze = 0;
  const en = createEnemies(scene, { onDamage: (d) => (damage += d), onKill() {}, onSummon() {}, onHeal() {}, onFreeze: () => froze++ });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);
  camera.lookAt(0, 1.95, -3); // looking straight at the angel's face
  camera.updateMatrixWorld();
  const red = en.spawn('red', [0, -1], 0); // 3 m north, in plain view
  let now = 0;
  let damageWhileFrozen = 0;
  for (let f = 0; f < 60 * 3; f++) {
    now += 1000 / 60;
    const before = damage;
    en.update(1 / 60, now, level, player, camera, true);
    if (en.frozen(now)) damageWhileFrozen += damage - before;
  }
  assert.ok(froze >= 1, 'gaze never froze the player');
  assert.ok(damageWhileFrozen >= 5, `red angel dealt ${damageWhileFrozen} damage during the freeze`);
  assert.ok(Math.hypot(red.x, red.z) < 2, 'red angel did not close in during the freeze');
});

// Waiting enemies: statues until the player enters their room.
function waitRig(hooksExtra = {}) {
  const level = sample();
  const scene = new THREE.Scene();
  const stats = { damage: 0, wakes: 0, kills: 0 };
  const en = createEnemies(scene, { onDamage: (d) => (stats.damage += d), onKill: () => stats.kills++, onSummon() {}, onHeal() {}, onFreeze() {}, onWake: () => stats.wakes++, ...hooksExtra });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(15, 1.7, 0);
  camera.rotation.set(0, Math.PI, 0);
  camera.updateMatrixWorld();
  let now = 0;
  const run = (player, seconds, reduced = true) => {
    for (let f = 0; f < seconds * 60; f++) { now += 1000 / 60; en.update(1 / 60, now, level, player, camera, reduced); }
  };
  return { level, en, stats, run };
}

test('a waiting white angel stays put and harmless while the player is outside its room', () => {
  const { en, stats, run } = waitRig();
  const a = en.spawn('white', [6, 0], 0, { waitIn: 'B3' });
  run({ x: 15, z: 0, hp: 100 }, 5);
  assert.equal(stats.damage, 0);
  assert.equal(stats.wakes, 0);
  assert.ok(Math.hypot(a.x - 18, a.z) < 0.01, 'waiting angel moved');
});

test('a waiting angel wakes when the player enters its room, then attacks', () => {
  const { en, stats, run } = waitRig();
  const a = en.spawn('white', [6, 0], 0, { waitIn: 'B3' });
  run({ x: 15, z: 0, hp: 100 }, 1);
  assert.equal(stats.wakes, 0);
  run({ x: 17, z: 0, hp: 100 }, 3);
  assert.equal(stats.wakes, 1, 'onWake should fire exactly once');
  assert.ok(stats.damage >= 2, `no damage after waking: ${stats.damage}`);
  assert.ok(a.alive);
});

test('a waiting fox does not start its summon clock until it wakes', () => {
  const { en, stats, run } = waitRig({ onSummon: () => { stats.summoned = true; } });
  const fox = en.spawn('fox', [6, 0], 0, { waitIn: 'B3' });
  run({ x: 0, z: 0, hp: 100 }, 70); // past summonAfter (60 s), player far away
  assert.ok(fox.alive && !stats.summoned, 'waiting fox was summoned/removed');
  run({ x: 18, z: 3, hp: 100 }, 1); // enter the room (fox flees, still not summoned yet)
  assert.equal(stats.wakes, 1);
  assert.ok(fox.alive && !stats.summoned, 'fox summoned right after waking');
});

test('removeInBlocks removes waiting enemies in those blocks without onKill', () => {
  const { level, en, stats } = waitRig();
  en.spawn('fox', [6, 0], 0, { waitIn: 'B3' });
  en.spawn('white', [1, 0], 0);
  assert.equal(en.removeInBlocks(level, ['B1']), 1);
  assert.deepEqual(en.counts(), { white: 0, red: 0, fox: 1 });
  assert.equal(en.removeInBlocks(level, ['B3']), 1);
  assert.deepEqual(en.counts(), { white: 0, red: 0, fox: 0 });
  assert.equal(stats.kills, 0);
});

test('waiting enemies count toward counts()', () => {
  const { en } = waitRig();
  en.spawn('white', [6, 0], 0, { waitIn: 'B3' });
  en.spawn('fox', [7, 0], 0, { waitIn: 'B3' });
  assert.deepEqual(en.counts(), { white: 1, red: 0, fox: 1 });
});

test('a waiting red angel in view does not freeze the player until it wakes', () => {
  const level = sample();
  const scene = new THREE.Scene();
  let froze = 0;
  const en = createEnemies(scene, { onDamage() {}, onKill() {}, onSummon() {}, onHeal() {}, onFreeze: () => froze++, onWake() {} });
  const camera = new THREE.PerspectiveCamera();
  const look = (x) => { camera.position.set(x, 1.7, 0); camera.lookAt(18, 1.95, 0); camera.updateMatrixWorld(); };
  en.spawn('red', [6, 0], 0, { waitIn: 'B3' });
  let now = 0;
  const run = (player, seconds) => {
    look(player.x);
    for (let f = 0; f < seconds * 60; f++) { now += 1000 / 60; en.update(1 / 60, now, level, player, camera, true); }
  };
  run({ x: 15, z: 0, hp: 100 }, 2);
  assert.equal(froze, 0, 'statue red angel froze the player');
  assert.equal(en.frozen(now), false);
  run({ x: 17, z: 0, hp: 100 }, 1.5); // wake shudder 0.3 s, then the disguised angel's 0.9 s reveal
  assert.ok(froze >= 1, 'awake red angel never froze the player');
});

test('a heal pickup frees its geometry and material when taken, and on clear', () => {
  const level = sample();
  for (const take of [true, false]) {
    const scene = new THREE.Scene();
    let healed = 0;
    const en = createEnemies(scene, { onDamage() {}, onKill() {}, onSummon() {}, onHeal: () => healed++, onFreeze() {} });
    const fox = en.spawn('fox', [3, 0], 0);
    fox.mesh.scale.setScalar(1);
    fox.mesh.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(fox.x - 4, 0.4, fox.z);
    camera.lookAt(fox.x, 0.3, fox.z);
    camera.updateMatrixWorld();
    assert.equal(en.strike(camera), fox);
    const pickup = scene.children.find((o) => o.userData.accent && !o.userData.enemy);
    assert.ok(pickup, 'the fox dropped a pickup');
    const disposed = [];
    pickup.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.addEventListener('dispose', () => disposed.push('geo'));
      o.material.addEventListener('dispose', () => disposed.push('mat'));
    });
    if (take) en.update(1 / 60, 100, level, { x: fox.x, z: fox.z, hp: 50 }, camera, true);
    else en.clear();
    assert.equal(healed, take ? 1 : 0);
    assert.ok(!scene.children.includes(pickup));
    assert.equal(disposed.filter((d) => d === 'geo').length, 2);
    assert.ok(disposed.includes('mat'));
  }
});
