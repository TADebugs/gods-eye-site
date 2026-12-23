import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, buildRoute, openExits, splitWall, findExit } from '../src/play/grid.js';
import { placeHazard } from '../src/play/hazards.js';
import { THEMES, themeFor, hazardLevelFor, texturePaths, trapLevel, propSpots, roomProps } from '../src/play/themes.js';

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

// Small seeded PRNG so every run is the same.
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A level grown at random: roads of every length and room size, some from a
// split wall (two doors side by side), some exits hidden, some sealed.
function grownLevel(rng) {
  const level = createLevel(1 + Math.floor(rng() * 8));
  for (let n = 0; n < 7; n++) {
    const open = openExits(level);
    if (!open.length) break;
    let exit = open[Math.floor(rng() * open.length)];
    const owner = level.blocks.find((b) => b.id === exit.block);
    if (owner.kind === 'room' && rng() < 0.4 && !/\.[LR]$/.test(exit.id)) {
      const pair = splitWall(level, owner.id, exit.dir);
      if (pair) exit = pair[Math.floor(rng() * 2)];
    }
    if (rng() < 0.15) { findExit(level, exit.id).exit.hidden = true; }
    if (rng() < 0.1 && open.length > 2) { findExit(level, exit.id).exit.state = 'sealed'; continue; }
    buildRoute(level, exit.id, 2 + Math.floor(rng() * 4), 3 + Math.floor(rng() * 3));
  }
  return level;
}

const doorCells = (block) => [...block.exits.map((e) => e.cell), ...(block.entry ? [block.entry.cell] : [])];

test('propSpots: room corners only, never on or beside a door (100 seeds), at most 4 a room', () => {
  let total = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const rng = mulberry32(seed);
    const level = grownLevel(rng);
    for (const block of level.blocks) {
      const spots = propSpots(block, rng);
      if (block.kind !== 'room') { assert.deepEqual(spots, [], `${block.id} is a corridor`); continue; }
      assert.ok(spots.length <= 4, `${block.id}: ${spots.length} spots`);
      for (const s of spots) {
        assert.ok(block.cells.some(([i, j]) => i === s.i && j === s.j), `seed ${seed}: ${s.i},${s.j} is outside ${block.id}`);
        assert.ok(['NE', 'NW', 'SE', 'SW'].includes(s.corner));
        for (const [i, j] of doorCells(block)) {
          assert.ok(Math.abs(i - s.i) + Math.abs(j - s.j) > 1, `seed ${seed}: ${block.id} spot ${s.i},${s.j} is on or beside the door at ${i},${j}`);
        }
        // The corner named is the room's own corner: both of its walls are solid room walls.
        const di = s.corner.includes('W') ? -1 : 1;
        const dj = s.corner.includes('N') ? -1 : 1;
        assert.ok(!block.cells.some(([i, j]) => i === s.i + di && j === s.j), `${s.corner} faces into the room`);
        assert.ok(!block.cells.some(([i, j]) => i === s.i && j === s.j + dj), `${s.corner} faces into the room`);
      }
      total += spots.length;
    }
  }
  assert.ok(total > 50, `props should still appear somewhere (${total} spots in 100 levels)`);
});

test('roomProps: every prop keeps clear of its cell centre, so nobody is ever boxed in', () => {
  for (const theme of Object.values(THEMES)) {
    for (let seed = 1; seed <= 40; seed++) {
      const level = grownLevel(mulberry32(seed));
      for (const block of level.blocks.filter((b) => b.kind === 'room')) {
        const props = roomProps(level, block, theme);
        assert.deepEqual(props, roomProps(level, block, theme), 'the same room always gets the same props');
        for (const p of props) {
          for (const c of p.blockers) {
            const d = Math.hypot(c.x - p.i * 3, c.z - p.j * 3);
            assert.ok(d >= c.r + 0.5, `${theme.id} ${block.id}: a blocker reaches ${d.toFixed(2)} m from the cell centre`);
            // ...and inside the room's walls (inner faces 1.3 m from the corner cell's centre).
            assert.ok(Math.abs(c.x - p.i * 3) <= 1.3 && Math.abs(c.z - p.j * 3) <= 1.3, `${theme.id}: blocker outside the corner cell`);
          }
        }
      }
    }
  }
});
