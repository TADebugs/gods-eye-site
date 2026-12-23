// The red angel's disguise (enemies.js stepReveal) and what it does in play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLevel, applyBuild } from '../src/play/grid.js';
import { createEnemies, stepReveal, REVEAL_MS, RULES } from '../src/play/enemies.js';

const HIDDEN = { phase: 'hidden', at: 0 };
const FREEZE = RULES.red.freeze * 1000;

test('stepReveal: never reveals while disguised and unseen', () => {
  for (let now = 0; now < 5000; now += 100) {
    const r = stepReveal(HIDDEN, { now, sees: false, waiting: false, first: true });
    assert.equal(r.state.phase, 'hidden');
    assert.ok(!r.start && !r.holdUntil && !r.freezeFor);
  }
});

test('stepReveal: a waiting statue never reveals, even with the player in sight', () => {
  const r = stepReveal(HIDDEN, { now: 1000, sees: true, waiting: true, first: true });
  assert.equal(r.state.phase, 'hidden');
  assert.ok(!r.start && !r.holdUntil && !r.freezeFor);
});

test('stepReveal: the run\'s first reveal holds the player from its start; the whole freeze is 3 s', () => {
  const a = stepReveal(HIDDEN, { now: 1000, sees: true, waiting: false, first: true });
  assert.ok(a.start);
  assert.equal(a.holdUntil, 1000 + FREEZE, 'held from the start, 3 s in all');
  assert.equal(a.freezeFor, 0);
  assert.deepEqual(a.state, { phase: 'revealing', at: 1000, forced: true });
  const mid = stepReveal(a.state, { now: 1000 + REVEAL_MS / 2, sees: false, waiting: false, first: false });
  assert.ok(!mid.start && !mid.freezeFor && !mid.holdUntil);
  assert.ok(Math.abs(mid.t - 0.5) < 1e-9);
  const end = stepReveal(a.state, { now: 1000 + REVEAL_MS, sees: false, waiting: false, first: false });
  assert.equal(end.state.phase, 'revealed');
  assert.equal(end.t, 1);
  assert.equal(end.freezeFor, FREEZE - REVEAL_MS, 'the freeze after the hands are down is what remains of 3 s');
});

test('stepReveal: a later reveal does not hold the player; the full freeze lands when the hands are down', () => {
  const a = stepReveal(HIDDEN, { now: 5000, sees: true, waiting: false, first: false });
  assert.ok(a.start);
  assert.equal(a.holdUntil, null);
  assert.equal(a.state.forced, false);
  const before = stepReveal(a.state, { now: 5000 + REVEAL_MS - 1, sees: false, waiting: false, first: false });
  assert.equal(before.freezeFor, 0);
  const end = stepReveal(a.state, { now: 5000 + REVEAL_MS, sees: false, waiting: false, first: false });
  assert.equal(end.freezeFor, FREEZE);
});

test('stepReveal: never reveals twice', () => {
  const done = { phase: 'revealed', at: 1000, forced: true };
  for (const sees of [true, false]) {
    const r = stepReveal(done, { now: 9000, sees, waiting: false, first: true });
    assert.ok(!r.start && !r.freezeFor && !r.holdUntil);
    assert.equal(r.state.phase, 'revealed');
  }
});

// B1 room at the origin, B2 corridor east (4), B3 corridor north (3). The run's "first reveal" flag
// lives with the caller (main.js run state), as here.
function rig({ firstDone = false, byEnd = false } = {}) {
  const level = createLevel(1);
  applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  applyBuild(level, { op: 'corridor', exit: 'B1.N', length: 3 }, null);
  const stats = { damage: 0, froze: [], reveals: [], done: [], revealed: firstDone };
  let now = 0;
  const en = createEnemies(new THREE.Scene(), {
    onDamage: (d) => (stats.damage += d), onKill() {}, onSummon() {}, onHeal() {},
    onFreeze: (seconds) => stats.froze.push({ at: now, seconds }),
    isFirstReveal: () => !stats.revealed,
    onReveal: (e, { forced }) => { stats.reveals.push(forced); if (!byEnd) stats.revealed = true; },
    // main.js sets the run's flag when the hands are down (byEnd), so a reveal cut short doesn't use it up.
    onRevealed: (e, { forced }) => { stats.done.push(forced); if (byEnd) stats.revealed = true; },
  });
  const camera = new THREE.PerspectiveCamera();
  const player = { x: 0, z: 0, hp: 100 };
  const run = (seconds, each) => {
    for (let f = 0; f < seconds * 60; f++) {
      now += 1000 / 60;
      camera.position.set(player.x, 1.7, player.z);
      camera.rotation.set(0, Math.PI, 0); // facing away from the angel the whole time
      camera.updateMatrixWorld();
      en.update(1 / 60, now, level, player, camera, true);
      each?.(now);
    }
  };
  // A pause: time passes with no frames (the caller shifts the clocks, as main.js does on resume).
  const skip = (ms) => { now += ms; };
  return { en, stats, run, skip, player, level, now: () => now };
}

test('the reveal starts when the angel sees the player, wherever the player is looking', () => {
  const { en, stats, run } = rig();
  const red = en.spawn('red', [0, -1], 0); // 3 m north, behind the player
  run(0.05);
  assert.equal(red.reveal.phase, 'revealing');
  assert.equal(stats.damage, 0, 'a disguised angel struck');
  assert.deepEqual(stats.reveals, [true]);
});

test('a disguised red angel out of sight hunts without striking, revealing or freezing', () => {
  const { en, stats, run, player } = rig();
  player.z = -12; // the end of the north corridor; walls between it and the east corridor
  const red = en.spawn('red', [5, 0], 0); // the far end of the east corridor
  run(1.2);
  assert.equal(red.reveal.phase, 'hidden');
  assert.ok(red.x < 14.9, 'it should hunt');
  assert.equal(stats.damage + stats.froze.length + stats.reveals.length, 0);
});

test('first reveal: held and camera locked through it, real freeze when the hands are down, 3 s in all', () => {
  const { en, stats, run, now } = rig();
  const red = en.spawn('red', [0, -2], 0); // 6 m north
  run(0.05);
  const startedAt = red.reveal.at;
  const x0 = red.x, z0 = red.z;
  let held = true;
  let locked = true;
  run(REVEAL_MS / 1000 - 0.1, (t) => {
    if (red.reveal.phase !== 'revealing') return;
    if (!en.frozen(t)) held = false;
    const lock = en.lookLock();
    if (!lock || lock.y !== 1.95 || lock.x !== red.x || lock.z !== red.z) locked = false;
  });
  assert.ok(held, 'the player could move during the first reveal');
  assert.ok(locked, 'the camera was not held on its face');
  assert.equal(stats.froze.length, 0, 'onFreeze fired before the hands were down');
  assert.ok(Math.hypot(red.x - x0, red.z - z0) < 1e-9, 'it should stand still while revealing');
  run(0.2);
  assert.equal(red.reveal.phase, 'revealed');
  assert.equal(en.lookLock(), null, 'the camera is released when the hands are down');
  assert.equal(stats.froze.length, 1);
  const f = stats.froze[0];
  assert.ok(Math.abs(f.at - (startedAt + REVEAL_MS)) <= 1000 / 60 + 1e-6, 'the freeze lands as the reveal ends');
  assert.ok(Math.abs(f.at + f.seconds * 1000 - (startedAt + FREEZE)) <= 60, 'the whole freeze should total 3 s'); // onFreeze rounds to 0.1 s
  assert.ok(en.frozen(now()));
  assert.equal(en.frozen(startedAt + FREEZE + 1), false);
});

test('a later reveal in the run: the player moves freely during it, then freezes for the full 3 s', () => {
  const { en, stats, run, now } = rig({ firstDone: true });
  const red = en.spawn('red', [0, -2], 0);
  run(0.05);
  assert.equal(red.reveal.phase, 'revealing');
  assert.deepEqual(stats.reveals, [false]);
  let free = true;
  run(REVEAL_MS / 1000 - 0.1, (t) => { if (red.reveal.phase === 'revealing' && (en.frozen(t) || en.lookLock())) free = false; });
  assert.ok(free, 'a later reveal held the player or the camera');
  run(0.2);
  assert.equal(red.reveal.phase, 'revealed');
  assert.equal(stats.froze.length, 1);
  assert.equal(stats.froze[0].seconds, RULES.red.freeze);
  assert.ok(en.frozen(now()));
  run(RULES.red.freeze + RULES.red.freezeCooldown + 1);
  assert.equal(stats.reveals.length, 1, 'it revealed twice');
  assert.ok(stats.damage >= 5, 'the revealed angel never struck');
});

test('a waiting disguised red angel never reveals', () => {
  const { en, stats, run } = rig();
  const red = en.spawn('red', [0, -2], 0, { waitIn: 'B9' });
  run(3);
  assert.equal(red.reveal.phase, 'hidden');
  assert.equal(stats.reveals.length + stats.froze.length, 0);
});

test('the procedural fallback reveals too: it turns red', () => {
  const { en, run } = rig();
  const red = en.spawn('red', [0, -2], 0);
  const robe = red.mesh.children[0].material;
  const before = robe.color.clone();
  run(0.05);
  run(REVEAL_MS / 1000 + 0.05);
  assert.equal(red.reveal.phase, 'revealed');
  assert.ok(robe.color.r > robe.color.g * 4 && !robe.color.equals(before), 'robe did not turn red');
});

test('a pause mid-reveal is not lost: shifted clocks resume the hands, the hold and the rest of the freeze', () => {
  const { en, stats, run, skip, now } = rig();
  const red = en.spawn('red', [0, -2], 0);
  run(0.05);
  const startedAt = red.reveal.at;
  run(0.3);
  const doneBefore = now() - startedAt; // ms of the reveal seen before the pause
  const pausedAt = now();
  skip(10000); // How to Play, a hidden tab or Esc
  en.shift(now() - pausedAt);
  assert.equal(red.reveal.phase, 'revealing');
  assert.equal(red.reveal.at, startedAt + 10000);
  assert.ok(en.frozen(now()), 'the hold ran out during the pause');
  assert.ok(en.lookLock(), 'the camera lock ran out during the pause');
  run((REVEAL_MS - doneBefore) / 1000 - 0.05);
  assert.equal(red.reveal.phase, 'revealing', 'the hands came down early');
  assert.equal(stats.froze.length, 0);
  run(0.1);
  assert.equal(red.reveal.phase, 'revealed');
  assert.equal(stats.froze.length, 1);
  assert.ok(Math.abs(stats.froze[0].seconds * 1000 - (FREEZE - REVEAL_MS)) <= 100, 'the rest of the 3 s freeze');
  assert.ok(en.frozen(startedAt + 10000 + FREEZE - 1));
  assert.equal(en.frozen(startedAt + 10000 + FREEZE + 1), false);
});

test('a revealing angel removed by a seal lets go of the player and does not use up the forced reveal', () => {
  const { en, stats, run, now, level } = rig({ byEnd: true });
  const red = en.spawn('red', [0, -2], 0);
  run(0.05);
  assert.equal(red.reveal.phase, 'revealing');
  assert.ok(en.frozen(now()));
  const n = en.removeInBlocks(level, [level.cells.get('0,-2')]);
  assert.equal(n, 1);
  assert.equal(en.frozen(now()), false, 'still held by an angel that is gone');
  assert.equal(en.lookLock(), null);
  assert.deepEqual(stats.done, []);
  assert.equal(stats.revealed, false, 'the run\'s first reveal was used up');
  // The next red angel's reveal is still the forced one, and its end sets the flag.
  const next = en.spawn('red', [0, -2], now());
  run(0.05);
  assert.equal(next.reveal.forced, true);
  run(REVEAL_MS / 1000 + 0.05);
  assert.deepEqual(stats.done, [true]);
  assert.equal(stats.revealed, true);
});

test('clearing the level mid-reveal lets go of the player too', () => {
  const { en, run, now } = rig();
  en.spawn('red', [0, -2], 0);
  run(0.05);
  assert.ok(en.frozen(now()));
  en.clear();
  assert.equal(en.frozen(now()), false);
});

test('a reveal waits while the game says it is unsafe (mid-jump, on a trap), then starts', () => {
  const level = createLevel(1);
  applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 4 }, null);
  let safe = false;
  const held = [];
  const en = createEnemies(new THREE.Scene(), {
    onDamage() {}, onKill() {}, onSummon() {}, onHeal() {}, onFreeze: (s) => held.push(s),
    isFirstReveal: () => true, onReveal() {}, onRevealed() {}, canReveal: () => safe,
  });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1.7, 0);
  camera.rotation.set(0, Math.PI, 0);
  camera.updateMatrixWorld();
  const player = { x: 0, z: 0, hp: 100 };
  const red = en.spawn('red', [0, -1], 0);
  let now = 0;
  for (let f = 0; f < 60; f++) { now += 1000 / 60; en.update(1 / 60, now, level, player, camera, true); }
  assert.equal(red.reveal.phase, 'hidden', 'started while unsafe');
  assert.equal(en.frozen(now), false, 'held while unsafe');
  assert.equal(en.lookLock(), null);
  safe = true;
  now += 1000 / 60;
  en.update(1 / 60, now, level, player, camera, true);
  assert.equal(red.reveal.phase, 'revealing');
  assert.ok(en.frozen(now), 'the first reveal holds from its start once safe');
});
