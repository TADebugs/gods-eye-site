// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMotion, queueJump, stepMotion } from '../src/play/player.js';

const DT = 1 / 60;

test('a jump peaks near 1.1 m and lands in about 0.64 s', () => {
  const m = createMotion();
  let now = 1000;
  queueJump(m, now);
  let peak = 0, t = 0, landed = false;
  for (let i = 0; i < 200 && !landed; i++) {
    now += DT * 1000;
    const r = stepMotion(m, DT, now);
    t += DT;
    peak = Math.max(peak, m.y);
    landed = r.landed;
  }
  assert.ok(landed);
  assert.ok(peak >= 1.05 && peak <= 1.15, `peak ${peak}`);
  assert.ok(t >= 0.6 && t <= 0.68, `airtime ${t}`);
});

test('no double jump', () => {
  const m = createMotion();
  let now = 1000;
  queueJump(m, now);
  assert.equal(stepMotion(m, DT, now).jumped, true);
  for (let i = 0; i < 10; i++) { now += 16; stepMotion(m, DT, now); }
  const vy = m.vy;
  queueJump(m, now);
  now += 16;
  assert.equal(stepMotion(m, DT, now).jumped, false);
  assert.ok(m.vy < vy, 'velocity keeps decaying');
});

test('coyote time: a jump within 100 ms of leaving ground works', () => {
  const m = createMotion();
  m.grounded = false;
  m.y = 0.01;
  m.lastGroundedAt = 1000 - 90;
  queueJump(m, 1000);
  assert.equal(stepMotion(m, DT, 1000).jumped, true);
  const late = createMotion();
  late.grounded = false;
  late.y = 0.01;
  late.lastGroundedAt = 1000 - 150;
  queueJump(late, 1000);
  assert.equal(stepMotion(late, DT, 1000).jumped, false);
});

test('buffer: a jump pressed 90 ms before landing fires on landing', () => {
  const m = createMotion();
  m.grounded = false;
  m.y = 0.3;
  m.vy = -3;
  m.lastGroundedAt = 0;
  let now = 5000;
  queueJump(m, now);
  let jumped = false, landed = false;
  for (let i = 0; i < 10; i++) {
    now += 16;
    const r = stepMotion(m, DT, now);
    if (r.landed) landed = true;
    if (r.jumped) { jumped = true; break; }
  }
  assert.ok(landed || jumped);
  assert.ok(jumped, 'buffered jump fired');
  assert.ok(now - 5000 <= 100);
});

test('frozen: no jump', () => {
  const m = createMotion();
  queueJump(m, 1000);
  assert.equal(stepMotion(m, DT, 1000, { frozen: true }).jumped, false);
  assert.equal(m.y, 0);
});

test('dt of 0.05 still lands on y=0, never below', () => {
  const m = createMotion();
  let now = 1000;
  queueJump(m, now);
  for (let i = 0; i < 30; i++) {
    now += 50;
    stepMotion(m, 0.05, now);
    assert.ok(m.y >= 0, `y ${m.y}`);
  }
  assert.equal(m.y, 0);
  assert.equal(m.grounded, true);
  assert.equal(m.vy, 0);
});

test('no double jump within the coyote window after takeoff', () => {
  const m = createMotion();
  let now = 1000;
  queueJump(m, now);
  assert.equal(stepMotion(m, DT, now).jumped, true);
  now += 16; stepMotion(m, DT, now);
  const vy = m.vy;
  now += 16;
  queueJump(m, now); // ~32 ms after takeoff
  assert.equal(stepMotion(m, DT, now).jumped, false);
  assert.ok(m.vy < vy, 'velocity keeps decaying');
});
