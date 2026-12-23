// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLevel, applyBuild, toCell, toWorld, spawnCell, describe, blockAt } from '../src/play/grid.js';
import { createEnemies } from '../src/play/enemies.js';
import { standIn } from '../src/play/god.js';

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

test('the stand-in builds from the exit nearest the player', () => {
  const level = sample();
  const playerCell = toCell(0, -9);
  const state = { ...describe(level, {}, playerCell), alive: { white: 0, red: 0, fox: 0 }, hp: 100, player: { block: blockAt(level, ...playerCell), near_exit: null }, covenant: { must_open_way_up: false } };
  for (let k = 0; k < 10; k++) {
    const plan = standIn(state);
    const first = plan.build[0];
    assert.ok(first && first.exit.startsWith('B4'), `built from ${first?.exit}`);
  }
});

test('the stand-in sends angels to the new room or the player, not a random old room', () => {
  const level = sample();
  const playerCell = toCell(0, 0);
  const state = { ...describe(level, {}, playerCell), alive: { white: 0, red: 0, fox: 0 }, hp: 100, player: { block: 'B1', near_exit: null }, covenant: { must_open_way_up: false } };
  state.open_exits = []; // nothing left to build: GOD can only send angels
  const plan = standIn(state);
  assert.ok(plan.spawns.length > 0);
  for (const s of plan.spawns) assert.ok(s.block === 'new' || s.block === 'B1', `spawn in ${s.block}`);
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
