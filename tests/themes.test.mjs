import test from 'node:test';
import assert from 'node:assert/strict';
import { createLevel, buildRoute, openExits, splitWall, splitPreview, findExit, DIRS } from '../src/play/grid.js';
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
// Every doorway of a room as { cell, dir }: its exits in any state (hidden and
// sealed included) and the doorway it was entered by.
const doorways = (block) => [...block.exits, ...(block.entry ? [block.entry] : [])];
// The two jambs of a doorway: the ends of its gap, on the wall's inner face.
function jambs({ cell: [i, j], dir }) {
  const { di, dj } = DIRS[dir];
  const fx = i * 3 + di * 1.3;
  const fz = j * 3 + dj * 1.3;
  return di ? [[fx, fz - 1.5], [fx, fz + 1.5]] : [[fx - 1.5, fz], [fx + 1.5, fz]];
}
const besideDoor = (block, s) => doorCells(block).some(([i, j]) => Math.abs(i - s.i) + Math.abs(j - s.j) === 1);

test('propSpots: room corners only, never on a door cell (100 seeds), at most 4 a room', () => {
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
          assert.ok(i !== s.i || j !== s.j, `seed ${seed}: ${block.id} spot ${s.i},${s.j} is a door cell`);
        }
        assert.equal(s.nearDoor, besideDoor(block, s), 'the spot knows whether a door is beside it');
        // The corner named is the room's own corner: both of its walls are solid room walls.
        const di = s.corner.includes('W') ? -1 : 1;
        const dj = s.corner.includes('N') ? -1 : 1;
        assert.ok(!block.cells.some(([i, j]) => i === s.i + di && j === s.j), `${s.corner} faces into the room`);
        assert.ok(!block.cells.some(([i, j]) => i === s.i && j === s.j + dj), `${s.corner} faces into the room`);
      }
      total += spots.length;
    }
  }
  assert.ok(total > 150, `props should appear in most rooms (${total} spots in 100 levels)`);
});

test('propSpots: every start room has corners to dress', () => {
  for (let n = 1; n <= 4; n++) {
    const level = createLevel(n);
    assert.ok(propSpots(level.blocks[0], mulberry32(n)).length > 0, `level ${n}'s start room is bare`);
  }
});

test('roomProps: beside a door only a compact set stands, tight in its corner and clear of the doorway (100 seeds)', () => {
  let near = 0;
  for (const theme of Object.values(THEMES)) {
    for (let seed = 1; seed <= 100; seed++) {
      const level = grownLevel(mulberry32(seed));
      for (const block of level.blocks.filter((b) => b.kind === 'room')) {
        const jambList = doorways(block).flatMap(jambs);
        for (const p of roomProps(level, block, theme)) {
          if (!besideDoor(block, p)) continue;
          near++;
          const sx = p.corner.includes('W') ? -1 : 1;
          const sz = p.corner.includes('N') ? -1 : 1;
          const faceX = p.i * 3 + sx * 1.3;
          const faceZ = p.j * 3 + sz * 1.3;
          for (const it of p.items) {
            assert.ok(Math.abs(it.x - faceX) <= 0.9 && Math.abs(it.z - faceZ) <= 0.9, `${theme.id} ${block.id}: ${it.m} stands out of its corner beside a door`);
          }
          for (const c of p.blockers) {
            assert.ok(Math.abs(c.x - faceX) + c.r <= 0.9 + 1e-9 && Math.abs(c.z - faceZ) + c.r <= 0.9 + 1e-9, `${theme.id} ${block.id}: a blocker reaches past 0.9 m beside a door`);
            const d = Math.min(...jambList.map(([x, z]) => Math.hypot(c.x - x, c.z - z)));
            assert.ok(d >= 2, `${theme.id} ${block.id}: a blocker ${d.toFixed(2)} m from a doorway jamb`);
          }
        }
      }
    }
  }
  assert.ok(near > 40, `corners beside doors should get compact sets (${near})`);
});

test('roomProps: splitting a wall leaves every other corner exactly as it was', () => {
  let checked = 0;
  for (const theme of Object.values(THEMES)) {
    for (let seed = 1; seed <= 60; seed++) {
      const level = grownLevel(mulberry32(seed));
      for (const block of level.blocks.filter((b) => b.kind === 'room')) {
        for (const dir of Object.keys(DIRS)) {
          if (!splitPreview(level, block.id, dir)) continue;
          const old = block.exits.find((e) => e.id === `${block.id}.${dir}`).cell;
          const before = roomProps(level, block, theme);
          const saved = block.exits.slice();
          const pair = splitWall(level, block.id, dir);
          const after = roomProps(level, block, theme);
          block.exits = saved; // put the wall back for the next side
          const touched = [old, ...pair.map((e) => e.cell)];
          const nearChange = (p) => touched.some(([i, j]) => Math.abs(i - p.i) + Math.abs(j - p.j) <= 1);
          for (const p of before.filter((q) => !nearChange(q))) {
            assert.deepEqual(after.find((q) => q.corner === p.corner), p, `${theme.id} seed ${seed} ${block.id}: the ${p.corner} corner changed when ${dir} split`);
            checked++;
          }
          for (const p of after.filter((q) => !nearChange(q))) {
            assert.ok(before.some((q) => q.corner === p.corner), `${theme.id} ${block.id}: a prop appeared in the ${p.corner} corner`);
          }
        }
      }
    }
  }
  assert.ok(checked > 50, `compared ${checked} corners`);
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
