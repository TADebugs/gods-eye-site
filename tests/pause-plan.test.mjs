// A GOD plan that lands while the game is paused (the look's fetch keeps
// running in a hidden tab) is built on the pause's clock (god.js planClock),
// so resuming moves everything it started on by the pause exactly once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLevel, applyBuild } from '../src/play/grid.js';
import { createEnemies } from '../src/play/enemies.js';
import { planClock } from '../src/play/god.js';

const hooks = { onDamage() {}, onKill() {}, onSummon() {}, onHeal() {}, onFreeze() {}, isFirstReveal: () => false, onReveal() {}, onRevealed() {} };

function statueAfterPause(spawnAt) {
  const level = createLevel(1);
  applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  const en = createEnemies(new THREE.Scene(), hooks);
  const e = en.spawn('white', [4, 0], spawnAt, { waitIn: 'B2' });
  return { en, e, level };
}

test('planClock: the pause start while paused, the wall clock otherwise', () => {
  assert.equal(planClock(1000, 4000), 1000);
  assert.equal(planClock(null, 4000), 4000);
});

test('a statue from a plan that landed mid-pause has risen 600 ms after resume', () => {
  const pausedAt = 10_000, landed = pausedAt + 2000, pause = 10_000, resume = pausedAt + pause;
  const camera = new THREE.PerspectiveCamera();
  const player = { x: 0, z: 0, hp: 100 };
  const { en, e, level } = statueAfterPause(planClock(pausedAt, landed));
  en.shift(pause); // resumeGame -> shiftClocks
  en.update(1 / 60, resume + 600, level, player, camera, true);
  assert.ok(e.mesh.scale.x > 0.01, `scale ${e.mesh.scale.x} at resume + 600 ms`);
  assert.equal(e.mesh.scale.x, 1);
});

test('the old wall-clock stamp kept it invisible after resume (the bug this guards)', () => {
  const pausedAt = 10_000, landed = pausedAt + 2000, pause = 10_000, resume = pausedAt + pause;
  const camera = new THREE.PerspectiveCamera();
  const { en, e, level } = statueAfterPause(landed);
  en.shift(pause);
  en.update(1 / 60, resume + 600, level, { x: 0, z: 0, hp: 100 }, camera, true);
  assert.equal(e.mesh.scale.x, 0.01);
});

test('pending spawns and the next look set mid-pause run on time after resume', () => {
  const pausedAt = 5000, pause = 7000, resume = pausedAt + pause;
  const t = planClock(pausedAt, pausedAt + 3000);
  let nextLookAt = t + 20_000;
  const pending = [{ at: t + 4000 }];
  // shiftClocks
  nextLookAt += pause;
  for (const p of pending) p.at += pause;
  assert.equal(nextLookAt, resume + 20_000);
  assert.equal(pending[0].at, resume + 4000);
});
