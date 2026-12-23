import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, buildRoute } from '../src/play/grid.js';
import { placeHazard } from '../src/play/hazards.js';
import { THEMES, themeFor, hazardLevelFor, texturePaths, trapLevel } from '../src/play/themes.js';

test('themes cycle crypt, flooded, void, foundry, then repeat one cycle up', () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => themeFor(n).theme.id);
  assert.deepEqual(ids, ['crypt', 'flooded', 'void', 'foundry', 'crypt', 'flooded', 'void', 'foundry', 'crypt']);
  assert.deepEqual([1, 2, 3, 4].map((n) => themeFor(n).cycle), [0, 0, 0, 0]);
  assert.deepEqual([5, 8, 9].map((n) => themeFor(n).cycle), [1, 1, 2]);
  assert.equal(themeFor(1).theme, THEMES.crypt);
});

test('hazard level is 1 + cycle, at most 3', () => {
  assert.deepEqual([1, 4, 5, 8, 9, 13, 40].map(hazardLevelFor), [1, 1, 2, 2, 3, 3, 3]);
});

test("GOD's trap level is at most the cycle's hazard level; missing or junk means that level", () => {
  // Level 1-4: hazard level 1, whatever the model asks for.
  assert.equal(trapLevel(3, 1), 1);
  assert.equal(trapLevel(2, 4), 1);
  // Level 5-8: at most 2; a lower ask stands.
  assert.equal(trapLevel(3, 6), 2);
  assert.equal(trapLevel(1, 6), 1);
  // Level 9+: up to 3.
  assert.equal(trapLevel(3, 9), 3);
  assert.equal(trapLevel(2, 12), 2);
  // Missing, out of range or not a number: the cycle's level (never below 1).
  assert.equal(trapLevel(undefined, 6), 2);
  assert.equal(trapLevel(null, 9), 3);
  assert.equal(trapLevel('x', 1), 1);
  assert.equal(trapLevel(0, 9), 1);
  assert.equal(trapLevel(2.6, 9), 3);
});

test('trap sets match the Global Constraints exactly', () => {
  assert.deepEqual(THEMES.crypt.traps, ['spikes', 'saw']);
  assert.deepEqual(THEMES.flooded.traps, ['moving_floor', 'dropping_tiles']);
  assert.deepEqual(THEMES.void.traps, ['dropping_tiles', 'vanishing_wall', 'lava']);
  assert.deepEqual(THEMES.foundry.traps, ['lava', 'moving_floor', 'saw']);
});

test('every theme carries the fields render and post read', () => {
  for (const [key, t] of Object.entries(THEMES)) {
    assert.equal(t.id, key);
    assert.equal(typeof t.name, 'string');
    assert.equal(typeof t.fog.color, 'number');
    assert.ok(t.fog.density >= 0 && t.fog.density < 0.2);
    assert.equal(typeof t.hemi.sky, 'number');
    assert.equal(typeof t.hemi.ground, 'number');
    assert.ok(t.hemi.intensity > 0.5, `${key}: rooms stay readable`);
    assert.equal(typeof t.torch, 'number');
    assert.equal(typeof t.noCeiling, 'boolean');
    assert.equal(typeof t.water, 'boolean');
    assert.equal(typeof t.embers, 'boolean');
    assert.match(t.accent, /^#[0-9a-f]{6}$/i);
    assert.ok(t.textures.floor && t.textures.wall);
    assert.ok(t.grading && Array.isArray(t.grading.shadows) && Array.isArray(t.grading.highlights));
  }
  // A whole number of texture repeats per 3 m cell, or walls jump at every box edge.
  for (const t of Object.values(THEMES)) for (const surf of [t.textures.floor, t.textures.wall]) {
    const per = 3 / surf.tile;
    assert.equal(per, Math.round(per), `${t.id}: tile ${surf.tile} m`);
  }
  assert.equal(THEMES.void.noCeiling, true);
  assert.equal(THEMES.flooded.water, true);
  assert.equal(THEMES.foundry.embers, true);
});

test('texture paths: three maps per surface under the theme folder; void floor is generated', () => {
  const p = texturePaths(THEMES.crypt);
  assert.deepEqual(p.floor, {
    diff: '/assets/textures/crypt/floor_diff.jpg',
    nor: '/assets/textures/crypt/floor_nor.jpg',
    rough: '/assets/textures/crypt/floor_rough.jpg',
  });
  assert.equal(p.wall.nor, '/assets/textures/crypt/wall_nor.jpg');
  const v = texturePaths(THEMES.void);
  assert.equal(v.floor, null);
  assert.equal(v.wall.diff, '/assets/textures/void/wall_diff.jpg');
});

test("void's lava is always cold, even without a twist", () => {
  for (let n = 0; n < 5; n++) {
    const level = createLevel(3);
    const r = buildRoute(level, 'B1.N', 5, 3);
    assert.ok(r.ok, r.note);
    const h = placeHazard(level, r.corridor, { type: 'lava', twist: false, level: 1 }, Math.random, THEMES.void);
    assert.ok(h);
    assert.equal(h.variant, 'cold');
  }
  const level = createLevel(4);
  const r = buildRoute(level, 'B1.N', 5, 3);
  const h = placeHazard(level, r.corridor, { type: 'lava', twist: false, level: 1 }, Math.random, THEMES.foundry);
  assert.equal(h.variant, null);
});
