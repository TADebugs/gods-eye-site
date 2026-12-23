// The level model. The floor is a grid of 3 m cells. GOD adds blocks (rooms
// and corridors) by attaching them to open exits; everything else is wall.
// This file owns placement rules, the Covenant checks that concern space,
// collision, line of sight and enemy path-finding. It knows nothing about
// three.js.

export const CELL = 3;
export const DIRS = {
  N: { di: 0, dj: -1, opposite: 'S' },
  S: { di: 0, dj: 1, opposite: 'N' },
  E: { di: 1, dj: 0, opposite: 'W' },
  W: { di: -1, dj: 0, opposite: 'E' },
};
const LIMIT = 40; // cells from the origin in any direction

const key = (i, j) => `${i},${j}`;
const edgeKey = (a, b) => {
  const ka = key(a[0], a[1]);
  const kb = key(b[0], b[1]);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
};

export const toWorld = (i, j) => ({ x: i * CELL, z: j * CELL });
export const toCell = (x, z) => [Math.round(x / CELL), Math.round(z / CELL)];

export function createLevel(number) {
  const level = {
    number,
    blocks: [],
    cells: new Map(), // "i,j" -> block id
    open: new Set(), // open edges between cells
    edits: 0, // bumped by layoutChanged on every change to cells or open (caches key on it)
    wayUp: null, // { block, i, j }
    wayUpOwed: false, // the way up was sealed away; the next fork must carry it
    forks: [], // every fork opened on this level (see forks.js)
    openFork: null, // the one uncommitted fork, if any
    nextId: 1,
  };
  // The first room: 3x3 cells centred on the origin, with a potential exit on every side.
  addRoom(level, -1, -1, 3, null);
  return level;
}

function makeExits(block, sides) {
  for (const dir of sides) {
    const cell = sideMiddle(block, dir);
    block.exits.push({ id: `${block.id}.${dir}`, dir, cell, state: 'potential', to: null, hidden: false, forkRoute: null });
  }
}

export function sideMiddle(block, dir) {
  const { i0, j0, w, h } = block;
  if (dir === 'N') return [i0 + Math.floor(w / 2), j0];
  if (dir === 'S') return [i0 + Math.floor(w / 2), j0 + h - 1];
  if (dir === 'E') return [i0 + w - 1, j0 + Math.floor(h / 2)];
  return [i0, j0 + Math.floor(h / 2)];
}

// Every change to level.cells or level.open calls this, so anything cached
// from the layout (the angels' flow field) knows to rebuild.
export function layoutChanged(level) { level.edits = (level.edits ?? 0) + 1; }

function claim(level, block) {
  layoutChanged(level);
  for (let i = block.i0; i < block.i0 + block.w; i++) {
    for (let j = block.j0; j < block.j0 + block.h; j++) {
      block.cells.push([i, j]);
      level.cells.set(key(i, j), block.id);
      if (i + 1 < block.i0 + block.w) level.open.add(edgeKey([i, j], [i + 1, j]));
      if (j + 1 < block.j0 + block.h) level.open.add(edgeKey([i, j], [i, j + 1]));
    }
  }
  level.blocks.push(block);
}

function addRoom(level, i0, j0, size, entryDir) {
  const block = { id: `B${level.nextId++}`, kind: 'room', i0, j0, w: size, h: size, size, cells: [], exits: [], bornAt: performance.now() };
  claim(level, block);
  makeExits(block, ['N', 'E', 'S', 'W'].filter((d) => d !== entryDir));
  return block;
}

function addCorridor(level, start, dir, length, deadEnd) {
  const { di, dj } = DIRS[dir];
  const end = [start[0] + di * (length - 1), start[1] + dj * (length - 1)];
  const i0 = Math.min(start[0], end[0]);
  const j0 = Math.min(start[1], end[1]);
  const horizontal = di !== 0;
  const block = {
    id: `B${level.nextId++}`, kind: 'corridor', i0, j0, w: horizontal ? length : 1, h: horizontal ? 1 : length,
    length, dir, deadEnd, cells: [], exits: [], bornAt: performance.now(),
  };
  claim(level, block);
  if (!deadEnd) block.exits.push({ id: `${block.id}.${dir}`, dir, cell: end, state: 'potential', to: null, hidden: false, forkRoute: null });
  return block;
}

const isFree = (level, i, j) => Math.abs(i) <= LIMIT && Math.abs(j) <= LIMIT && !level.cells.has(key(i, j));

export function rectFree(level, i0, j0, w, h) {
  for (let i = i0; i < i0 + w; i++) for (let j = j0; j < j0 + h; j++) if (!isFree(level, i, j)) return false;
  return true;
}

function roomRect(n, dir, size) {
  const half = Math.floor(size / 2);
  if (dir === 'E') return [n[0], n[1] - half];
  if (dir === 'W') return [n[0] - size + 1, n[1] - half];
  if (dir === 'S') return [n[0] - half, n[1]];
  return [n[0] - half, n[1] - size + 1];
}

export function findExit(level, id) {
  for (const block of level.blocks) {
    const exit = block.exits.find((e) => e.id === id);
    if (exit) return { block, exit };
  }
  return null;
}

export const openExits = (level) => level.blocks.flatMap((b) => b.exits.filter((e) => e.state === 'potential').map((e) => ({ ...e, block: b.id })));

// How much fits in front of an exit: the longest corridor and the largest room.
export function spaceAhead(level, exit) {
  const { di, dj } = DIRS[exit.dir];
  let corridor = 0;
  while (corridor < 7 && isFree(level, exit.cell[0] + di * (corridor + 1), exit.cell[1] + dj * (corridor + 1))) corridor++;
  const n = [exit.cell[0] + di, exit.cell[1] + dj];
  let room = 0;
  for (let size = 5; size >= 3; size--) {
    const [i0, j0] = roomRect(n, exit.dir, size);
    if (rectFree(level, i0, j0, size, size)) { room = size; break; }
  }
  return { corridor, room };
}

function connect(level, from, exit, newBlock, n) {
  exit.state = 'connected';
  exit.to = newBlock.id;
  level.open.add(edgeKey(exit.cell, n));
  layoutChanged(level);
  newBlock.entry = { from: from.id, cell: n, dir: DIRS[exit.dir].opposite };
}

// Split a room wall's middle exit into two potential exits, one cell either side
// of the middle. L and R are as seen from inside the room facing that wall.
const SPLIT = { N: [[-1, 0], [1, 0]], S: [[1, 0], [-1, 0]], E: [[0, -1], [0, 1]], W: [[0, 1], [0, -1]] };
// The two exits splitWall would make, without changing the level.
export function splitPreview(level, blockId, dir) {
  const block = level.blocks.find((b) => b.id === blockId);
  if (!block || !SPLIT[dir] || (dir === 'N' || dir === 'S' ? block.w : block.h) < 3) return null;
  const mid = block.exits.find((e) => e.id === `${block.id}.${dir}`);
  if (!mid || mid.state !== 'potential') return null;
  return [['L', SPLIT[dir][0]], ['R', SPLIT[dir][1]]].map(([side, [di, dj]]) => ({
    id: `${block.id}.${dir}.${side}`, dir, cell: [mid.cell[0] + di, mid.cell[1] + dj], state: 'potential', to: null, hidden: false, forkRoute: null,
  }));
}
export function splitWall(level, blockId, dir) {
  const pair = splitPreview(level, blockId, dir);
  if (!pair) return null;
  const block = level.blocks.find((b) => b.id === blockId);
  block.exits.splice(block.exits.findIndex((e) => e.id === `${block.id}.${dir}`), 1, ...pair);
  return pair;
}

// The rectangles a route from an exit would claim: its corridor, then its room.
// exit needs { id, dir, cell }; lengths are clamped as buildRoute clamps them.
export function routeRects(exit, corridorLength, roomSize) {
  const length = clampInt(corridorLength, 2, 5, 3);
  const size = clampInt(roomSize, 3, 5, 4);
  const { di, dj } = DIRS[exit.dir];
  const n = [exit.cell[0] + di, exit.cell[1] + dj];
  const end = [n[0] + di * (length - 1), n[1] + dj * (length - 1)];
  const rn = [end[0] + di, end[1] + dj];
  const horizontal = di !== 0;
  const corridor = { i0: Math.min(n[0], end[0]), j0: Math.min(n[1], end[1]), w: horizontal ? length : 1, h: horizontal ? 1 : length };
  let [i0, j0] = roomRect(rn, exit.dir, size);
  const side = /\.([LR])$/.exec(exit.id)?.[1];
  if (side) {
    // Split-wall routes: the room reaches away from its sibling, its near edge in line with the corridor.
    const [si, sj] = SPLIT[exit.dir][side === 'L' ? 0 : 1];
    if (horizontal) j0 = sj < 0 ? rn[1] - size + 1 : rn[1];
    else i0 = si < 0 ? rn[0] - size + 1 : rn[0];
  }
  return { length, size, n, rn, corridor, room: { i0, j0, w: size, h: size } };
}

// Build a corridor and then a room from a potential exit, all or nothing: every
// cell is checked free before anything is claimed.
export function buildRoute(level, exitId, corridorLength, roomSize) {
  const found = findExit(level, exitId);
  if (!found || found.exit.state !== 'potential') return { ok: false, note: `no open exit ${exitId}` };
  const { block: from, exit } = found;
  const { length, size, n, rn, corridor: c, room: r } = routeRects(exit, corridorLength, roomSize);
  if (!rectFree(level, c.i0, c.j0, c.w, c.h)) return { ok: false, note: `no room for a corridor at ${exitId}` };
  if (!rectFree(level, r.i0, r.j0, size, size)) return { ok: false, note: `no room for a room at the end of ${exitId}` };
  const corridor = addCorridor(level, n, exit.dir, length, false);
  connect(level, from, exit, corridor, n);
  const room = addRoom(level, r.i0, r.j0, size, DIRS[exit.dir].opposite);
  connect(level, corridor, corridor.exits[0], room, rn);
  return { ok: true, corridor, room, note: null };
}

// Take blocks out of the level: free their cells, close every edge touching
// them, and put any exit that led into them back to 'potential'.
export function removeBlocks(level, ids) {
  const gone = new Set(ids);
  layoutChanged(level);
  for (const block of level.blocks) {
    if (!gone.has(block.id)) continue;
    for (const [i, j] of block.cells) {
      for (const { di, dj } of Object.values(DIRS)) level.open.delete(edgeKey([i, j], [i + di, j + dj]));
      level.cells.delete(key(i, j));
    }
  }
  for (let k = level.blocks.length - 1; k >= 0; k--) if (gone.has(level.blocks[k].id)) level.blocks.splice(k, 1);
  for (const block of level.blocks) {
    for (const exit of block.exits) {
      if (exit.to && gone.has(exit.to)) { exit.state = 'potential'; exit.to = null; }
    }
  }
  if (level.wayUp && gone.has(level.wayUp.block)) level.wayUp = null;
}

// Apply one build order. Returns { ok, block?, note } and never throws.
export function applyBuild(level, order, prevBlock) {
  const exitId = order.exit === 'prev' && prevBlock ? prevBlock.exits.find((e) => e.state === 'potential')?.id : order.exit;
  if (order.op === 'corridor' || order.op === 'room') {
    const found = exitId && findExit(level, exitId);
    if (!found || found.exit.state !== 'potential') return { ok: false, note: `no open exit ${order.exit}` };
    const { block: from, exit } = found;
    const space = spaceAhead(level, exit);
    const { di, dj } = DIRS[exit.dir];
    const n = [exit.cell[0] + di, exit.cell[1] + dj];
    if (order.op === 'corridor') {
      const wanted = clampInt(order.length, 2, 7, 4);
      const length = Math.min(wanted, space.corridor);
      if (length < 2) return { ok: false, note: `no room for a corridor at ${exit.id}` };
      const block = addCorridor(level, n, exit.dir, length, Boolean(order.dead_end));
      connect(level, from, exit, block, n);
      return { ok: true, block, note: length < wanted ? `corridor shortened to ${length}` : null };
    }
    const wanted = clampInt(order.size, 3, 5, 4);
    const size = Math.min(wanted, space.room);
    if (size < 3) return { ok: false, note: `no room for a room at ${exit.id}` };
    const [i0, j0] = roomRect(n, exit.dir, size);
    const block = addRoom(level, i0, j0, size, DIRS[exit.dir].opposite);
    connect(level, from, exit, block, n);
    return { ok: true, block, note: size < wanted ? `room shrunk to ${size}` : null };
  }
  if (order.op === 'seal') {
    const found = exitId && findExit(level, exitId);
    if (!found || found.exit.state !== 'potential') return { ok: false, note: `nothing to seal at ${order.exit}` };
    // Covenant: a way forward must always remain.
    if (!level.wayUp && openExits(level).length <= 1) return { ok: false, note: 'the Covenant forbids sealing the last way forward' };
    found.exit.state = 'sealed';
    return { ok: true, sealed: found.exit, note: null };
  }
  if (order.op === 'way_up') {
    if (level.wayUp) return { ok: false, note: 'a way up already exists' };
    const block = level.blocks.find((b) => b.id === order.block && b.kind === 'room') ?? null;
    if (!block) return { ok: false, note: `way up needs a room, got ${order.block}` };
    const i = block.i0 + Math.floor(block.w / 2);
    const j = block.j0 + Math.floor(block.h / 2);
    level.wayUp = { block: block.id, i, j };
    return { ok: true, wayUp: level.wayUp, note: null };
  }
  return { ok: false, note: `unknown order ${order.op}` };
}

// The Covenant's last resort: place the way up in the room farthest from the player.
export function forceWayUp(level, playerCell) {
  const rooms = level.blocks.filter((b) => b.kind === 'room');
  rooms.sort((a, b) => dist2(b, playerCell) - dist2(a, playerCell));
  return applyBuild(level, { op: 'way_up', block: rooms[0].id });
}
const dist2 = (b, [i, j]) => (b.i0 + b.w / 2 - i) ** 2 + (b.j0 + b.h / 2 - j) ** 2;

function clampInt(v, lo, hi, fallback) {
  const n = Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.max(lo, Math.min(hi, n));
}

export const blockAt = (level, i, j) => level.cells.get(key(i, j)) ?? null;
export const isOpen = (level, a, b) => level.open.has(edgeKey(a, b));

// Movement: may a circle of radius r go from (x0,z0) to (x,z)?
export function canStand(level, fromX, fromZ, x, z, r = 0.35) {
  const home = toCell(fromX, fromZ);
  const centre = toCell(x, z);
  if (!level.cells.has(key(centre[0], centre[1]))) return false;
  if ((centre[0] !== home[0] || centre[1] !== home[1]) && !isOpen(level, home, centre)) return false;
  // Four cardinal probes, then four diagonal ones at r·√½: a diagonal probe in
  // the cell across a corner needs every edge round that corner open, so the
  // body can't cut the end of a wall (a door jamb).
  const d = r * Math.SQRT1_2;
  for (const [ox, oz] of [[r, 0], [-r, 0], [0, r], [0, -r], [d, d], [d, -d], [-d, d], [-d, -d]]) {
    const c = toCell(x + ox, z + oz);
    if (c[0] === centre[0] && c[1] === centre[1]) continue;
    if (!level.cells.has(key(c[0], c[1]))) return false;
    if (c[0] === centre[0] || c[1] === centre[1]) {
      if (!isOpen(level, centre, c)) return false;
      continue;
    }
    const a = [c[0], centre[1]];
    const b = [centre[0], c[1]];
    if (!level.cells.has(key(a[0], a[1])) || !level.cells.has(key(b[0], b[1]))) return false;
    if (!isOpen(level, centre, a) || !isOpen(level, a, c) || !isOpen(level, centre, b) || !isOpen(level, b, c)) return false;
  }
  return true;
}

// Line of sight: walk the segment and refuse to cross a wall.
export function lineOfSight(level, ax, az, bx, bz) {
  const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.4);
  let prev = toCell(ax, az);
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const c = toCell(ax + (bx - ax) * t, az + (bz - az) * t);
    if (c[0] === prev[0] && c[1] === prev[1]) continue;
    if (!level.cells.has(key(c[0], c[1]))) return false;
    const diagonal = c[0] !== prev[0] && c[1] !== prev[1];
    if (diagonal) {
      const viaA = [c[0], prev[1]];
      const viaB = [prev[0], c[1]];
      const okA = level.cells.has(key(...viaA)) && isOpen(level, prev, viaA) && isOpen(level, viaA, c);
      const okB = level.cells.has(key(...viaB)) && isOpen(level, prev, viaB) && isOpen(level, viaB, c);
      if (!okA && !okB) return false;
    } else if (!isOpen(level, prev, c)) return false;
    prev = c;
  }
  return true;
}

// Walking distance (in cells) from one cell to every reachable cell.
export function pathDistances(level, from) {
  const dist = new Map([[key(from[0], from[1]), 0]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    const d = dist.get(key(cur[0], cur[1]));
    for (const { di, dj } of Object.values(DIRS)) {
      const nb = [cur[0] + di, cur[1] + dj];
      const k = key(nb[0], nb[1]);
      if (dist.has(k) || !level.cells.has(k) || !isOpen(level, cur, nb)) continue;
      dist.set(k, d + 1);
      queue.push(nb);
    }
  }
  return dist;
}

// Breadth-first search over open edges; returns the next cell to walk toward.
export function nextStep(level, from, to) {
  const start = key(from[0], from[1]);
  const goal = key(to[0], to[1]);
  if (start === goal) return to;
  const came = new Map([[start, null]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift();
    for (const { di, dj } of Object.values(DIRS)) {
      const nb = [cur[0] + di, cur[1] + dj];
      const k = key(nb[0], nb[1]);
      if (came.has(k) || !level.cells.has(k) || !isOpen(level, cur, nb)) continue;
      came.set(k, cur);
      if (k === goal) {
        let step = nb;
        let back = cur;
        while (back && key(back[0], back[1]) !== start) { step = back; back = came.get(key(back[0], back[1])); }
        return step;
      }
      queue.push(nb);
    }
  }
  return null;
}

// The enemies' flow field: walking distances to the player's cell, computed
// once each time that cell (or the level's open edges) changes, instead of a
// search per enemy per frame.
export const flowField = (level, playerCell) => pathDistances(level, playerCell);

// The next cell from `from` toward the field's goal: the neighbour (through an
// open edge) with the smallest distance, the first in DIRS order on a tie,
// which is the step nextStep's search finds. The goal cell itself is its own
// step; a cell the goal can't be reached from has none (null).
export function flowStep(level, field, from) {
  const d = field.get(key(from[0], from[1]));
  if (d === undefined) return null;
  if (d === 0) return [from[0], from[1]];
  let best = null;
  let bestD = d;
  for (const { di, dj } of Object.values(DIRS)) {
    const nb = [from[0] + di, from[1] + dj];
    const nd = field.get(key(nb[0], nb[1]));
    if (nd === undefined || nd >= bestD || !isOpen(level, from, nb)) continue;
    best = nb;
    bestD = nd;
  }
  return best;
}

// Where an angel appears in a block: the cell nearest the player on foot,
// but never within 5 m of them (the Covenant). Falls back to the nearest
// such cell anywhere in the level.
export function spawnCell(level, blockId, playerX, playerZ) {
  const from = toCell(playerX, playerZ);
  const dist = pathDistances(level, from);
  const ok = ([i, j]) => Math.hypot(i * CELL - playerX, j * CELL - playerZ) >= 5;
  const byNearness = (cells) => cells.filter(ok).sort((a, b) => (dist.get(key(a[0], a[1])) ?? 1e9) - (dist.get(key(b[0], b[1])) ?? 1e9));
  const block = level.blocks.find((b) => b.id === blockId);
  const inBlock = block ? byNearness(block.cells) : [];
  if (inBlock.length) return inBlock[Math.floor(Math.random() * Math.min(2, inBlock.length))];
  return byNearness(level.blocks.flatMap((b) => b.cells))[0] ?? null;
}

// What GOD is told about the level, in compact JSON.
export function describe(level, extra, playerCell = null) {
  const dist = playerCell ? pathDistances(level, playerCell) : null;
  return {
    level: level.number,
    blocks: level.blocks.map((b) => (b.kind === 'room'
      ? { id: b.id, kind: 'room', size: b.size }
      : { id: b.id, kind: 'corridor', length: b.length, dead_end: b.deadEnd || undefined })),
    open_exits: openExits(level).map((e) => {
      const space = spaceAhead(level, e);
      const steps = dist?.get(key(e.cell[0], e.cell[1]));
      return { id: e.id, facing: e.dir, max_corridor: space.corridor, max_room: space.room, ...(dist ? { distance_m: steps === undefined ? null : steps * CELL } : {}) };
    }),
    way_up: level.wayUp ? { block: level.wayUp.block } : null,
    ...extra,
  };
}
