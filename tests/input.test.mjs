// Pure control helpers (src/play/input.js): key mapping, look clamp, eased
// velocity, the touch joystick and sliding round a prop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampLook, joystickVector, keyFromCode, slideOutOfCircle, smoothVel } from '../src/play/input.js';
import { applyBuild, canStand, createLevel } from '../src/play/grid.js';

test('keyFromCode: physical keys, so every layout works', () => {
  assert.equal(keyFromCode('KeyW'), 'f');
  assert.equal(keyFromCode('ArrowUp'), 'f');
  assert.equal(keyFromCode('KeyS'), 'b');
  assert.equal(keyFromCode('KeyA'), 'l');
  assert.equal(keyFromCode('KeyD'), 'r');
  assert.equal(keyFromCode('KeyQ'), 'tl');
  assert.equal(keyFromCode('KeyE'), 'tr');
  assert.equal(keyFromCode('Enter'), 'strike');
  assert.equal(keyFromCode('NumpadEnter'), 'strike');
  assert.equal(keyFromCode('KeyF'), 'strike');
  assert.equal(keyFromCode('Space'), 'jump');
  assert.equal(keyFromCode('KeyM'), 'map');
  assert.equal(keyFromCode('KeyZ'), null);
  assert.equal(keyFromCode(undefined), null);
});

test('clampLook: a mouse spike is cut to ±150 px per event', () => {
  assert.deepEqual(clampLook(900, -400), [150, -150]);
  assert.deepEqual(clampLook(12, -7), [12, -7]);
  assert.deepEqual(clampLook(NaN, undefined), [0, 0]);
  assert.deepEqual(clampLook(80, 80, 50), [50, 50]);
});

test('smoothVel: eases toward the target with a 60 ms rise and an 80 ms fall', () => {
  assert.ok(Math.abs(smoothVel(0, 4.4, 0.06) - 4.4 * (1 - Math.exp(-1))) < 1e-6);
  assert.ok(Math.abs(smoothVel(4.4, 0, 10)) < 1e-3);
  assert.ok(Math.abs(smoothVel(4.4, 0, 0.08) - 4.4 * Math.exp(-1)) < 1e-6, 'slowing down uses tauDown');
  assert.equal(smoothVel(2, 2, 0.016), 2);
  assert.equal(smoothVel(1, 3, 0), 1, 'no time, no change');
});

test('joystickVector: dead zone, rescaled, never longer than 1', () => {
  assert.deepEqual(joystickVector(5, 0, 50), { x: 0, y: 0 });
  assert.deepEqual(joystickVector(100, 0, 50), { x: 1, y: 0 });
  const d = joystickVector(40, 40, 50);
  assert.ok(Math.hypot(d.x, d.y) <= 1 + 1e-12);
  assert.ok(d.x > 0.6 && d.y > 0.6);
  const half = joystickVector(0, -0.575 * 50, 50); // halfway between the dead zone and the rim
  assert.ok(Math.abs(half.y + 0.5) < 1e-9 && half.x === 0);
});

test('slideOutOfCircle: a point inside is put on the rim, one outside is left alone', () => {
  assert.deepEqual(slideOutOfCircle(0.1, 0, 0, 0, 0.5), { x: 0.5, z: 0 });
  assert.deepEqual(slideOutOfCircle(2, 3, 0, 0, 0.5), { x: 2, z: 3 });
  const p = slideOutOfCircle(1.2, 1.1, 1, 1, 0.6);
  assert.ok(Math.abs(Math.hypot(p.x - 1, p.z - 1) - 0.6) < 1e-9);
  const c = slideOutOfCircle(1, 1, 1, 1, 0.6); // dead centre: still comes out
  assert.ok(Math.abs(Math.hypot(c.x - 1, c.z - 1) - 0.6) < 1e-9);
});

test('canStand: diagonal probes stop the player cutting a door jamb', () => {
  // B1 is the 3x3 start room centred on cell (0,0); a corridor leaves its east wall from cell (1,0).
  const level = createLevel(1);
  applyBuild(level, { op: 'corridor', exit: 'B1.E', length: 3 }, null);
  const CELL = 3;
  const doorX = 1.5 * CELL; // the room's east wall
  // In the door cell, 0.2 m off both the wall line and the door's edge: the four
  // cardinal probes all land in open cells, but the body overlaps the jamb's end.
  assert.equal(canStand(level, CELL, 0, doorX - 0.2, -0.5 * CELL + 0.2), false, 'cut the north jamb');
  assert.equal(canStand(level, CELL, 0, doorX - 0.2, 0.5 * CELL - 0.2), false, 'cut the south jamb');
  // Clear of the jamb by more than the diagonal probe: fine.
  assert.equal(canStand(level, CELL, 0, doorX - 0.3, -0.5 * CELL + 0.3), true);
  // The middle of the doorway is fine, and so is the open room corner inside B1.
  assert.equal(canStand(level, CELL, 0, doorX, 0), true);
  assert.equal(canStand(level, 0, 0, 0.5 * CELL - 0.1, 0.5 * CELL - 0.1), true, 'an open corner between four room cells');
});
