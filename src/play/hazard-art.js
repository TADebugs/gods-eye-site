// What the traps look like. Every hazard shows its tell before it bites (§6.3):
// lava glows, conveyors carry chevrons, spike holes are always there, a saw
// runs in a floor track, a tile shakes before it drops, and a fake doorway
// has a gold seam and a torch. hazards.js holds the rules and the clocks; this
// only reads them, so what you see is what hits you.
import * as THREE from 'three';
import { CELL, DIRS } from './grid.js';
import { hazardSpan, hazardToWorld, sawBlades, sawTracks, spikePhase } from './hazards.js';

const HALF = CELL / 2;
const TILE_DEPTH = 1.5; // matches hazards.js: two tiles per cell
const FLOOR_SPEED = 2.5; // matches hazards.js: chevrons scroll as fast as the belt pushes
const CHEVRON_M = 1.5; // metres of belt per chevron
const SHAKE_MS = 400;
const DROP_MS = 300;

// Rotation about y that turns local -z (forward) to face a grid direction.
const yawOf = (dir) => ({ N: 0, S: Math.PI, E: -Math.PI / 2, W: Math.PI / 2 })[dir];
const flat = (geo) => geo.rotateX(-Math.PI / 2);

// options: blockY(id) -> y offset of a block's meshes (they rise when built),
// addTorch(key, x, z) / removeTorches(key) to share render's light pool,
// reduced() -> prefers-reduced-motion.
export function createHazardArt(scene, { blockY = () => null, addTorch = () => {}, removeTorches = () => {}, reduced = () => false } = {}) {
  const root = new THREE.Group();
  scene.add(root);
  const entries = new Map(); // hazard id -> { h, group, owned, tick, torch, removeAt }

  // ---- shared (never disposed: they live as long as the page) ----
  const mat = {
    lavaCrust: new THREE.MeshStandardMaterial({ color: 0x2a0c04, emissive: 0x5a1404, emissiveIntensity: 0.8, roughness: 1 }),
    plate: new THREE.MeshStandardMaterial({ color: 0x2b2a27, roughness: 0.8, metalness: 0.3 }),
    hole: new THREE.MeshBasicMaterial({ color: 0x050505 }),
    spike: new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.35, metalness: 0.85 }),
    slot: new THREE.MeshBasicMaterial({ color: 0x030303 }),
    blade: new THREE.MeshStandardMaterial({ color: 0xb9bec6, roughness: 0.3, metalness: 0.9, side: THREE.DoubleSide }),
    bladeRim: new THREE.MeshStandardMaterial({ color: 0x7a1a10, emissive: 0x6a1206, emissiveIntensity: 0.9, roughness: 0.5 }),
    pit: new THREE.MeshBasicMaterial({ color: 0x000000 }),
    tile: new THREE.MeshStandardMaterial({ color: 0x8a7f6c, roughness: 1, emissive: 0x000000 }),
    rail: new THREE.MeshStandardMaterial({ color: 0x45474a, roughness: 0.6, metalness: 0.6 }),
    recess: new THREE.MeshBasicMaterial({ color: 0x0e0805 }),
    gold: new THREE.MeshBasicMaterial({ color: 0xffc36e }),
    flame: new THREE.MeshBasicMaterial({ color: 0xffa04c }),
    glow: new THREE.MeshBasicMaterial({ color: 0xff6a1a, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
  const geo = {
    lavaStrip: flat(new THREE.PlaneGeometry(CELL - 0.1, 2)),
    lavaCell: flat(new THREE.PlaneGeometry(CELL - 0.1, CELL - 0.05)),
    crust: flat(new THREE.PlaneGeometry(CELL - 0.1, 0.2)),
    hole: flat(new THREE.CircleGeometry(0.085, 8)),
    spike: new THREE.ConeGeometry(0.07, 0.5, 6).translate(0, 0.25, 0),
    slot: flat(new THREE.PlaneGeometry(CELL - 0.1, 0.2)),
    disc: sawGeometry(0.5, 18),
    rim: new THREE.TorusGeometry(0.36, 0.03, 6, 28),
    hub: new THREE.CylinderGeometry(0.09, 0.09, 0.1, 10).rotateX(Math.PI / 2),
    spindle: new THREE.CylinderGeometry(0.04, 0.04, 1.9, 8),
    tile: new THREE.BoxGeometry(CELL - 0.14, 0.1, TILE_DEPTH - 0.12),
    rail: flat(new THREE.PlaneGeometry(0.08, 1)),
    seamLine: flat(new THREE.PlaneGeometry(CELL - 0.2, 0.06)),
    arch: archGeometry(0.85, 1.7),
    archGlow: archGeometry(0.6, 1.2),
    goldArc: new THREE.TorusGeometry(0.85, 0.025, 6, 24, Math.PI),
    jamb: new THREE.BoxGeometry(0.05, 1.7, 0.05),
    sill: new THREE.BoxGeometry(1.84, 0.04, 0.07),
    flame: new THREE.SphereGeometry(0.1, 8, 6),
    bracket: new THREE.BoxGeometry(0.06, 0.35, 0.06),
  };
  let chevronTex = null; // made on first use (needs a canvas)
  let veinsTex = null;

  // Molten channels between dark crust: the emissive map of every lava strip.
  function lavaVeins() {
    if (veinsTex) return veinsTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#ffb060';
    g.fillRect(0, 0, 128, 128);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 70; k++) {
      const x = rnd() * 128, y = rnd() * 128, r = 5 + rnd() * 9;
      const grad = g.createRadialGradient(x, y, r * 0.2, x, y, r);
      grad.addColorStop(0, '#3a0a00');
      grad.addColorStop(0.75, '#9a2a00');
      grad.addColorStop(1, 'rgba(255,120,40,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    veinsTex = new THREE.CanvasTexture(c);
    veinsTex.colorSpace = THREE.SRGBColorSpace;
    veinsTex.wrapS = veinsTex.wrapT = THREE.RepeatWrapping;
    return veinsTex;
  }

  function chevrons() {
    if (chevronTex) return chevronTex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#26282a';
    g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#ffb347';
    g.lineWidth = 9;
    g.lineJoin = 'miter';
    g.beginPath();
    g.moveTo(10, 46);
    g.lineTo(32, 22);
    g.lineTo(54, 46);
    g.stroke();
    chevronTex = new THREE.CanvasTexture(c);
    chevronTex.colorSpace = THREE.SRGBColorSpace;
    chevronTex.wrapS = chevronTex.wrapT = THREE.RepeatWrapping;
    return chevronTex;
  }

  // A mesh in world coordinates at (s, lat) of the hazard, facing along the corridor.
  function place(h, object, s, lat, y, yaw = yawOf(h.dir)) {
    const p = hazardToWorld(h, s, lat);
    object.position.set(p.x, y, p.z);
    object.rotation.y = yaw;
    return object;
  }

  // ---- the hazards ----

  function lava(h, group, owned) {
    const [a, b] = hazardSpan(h);
    const c = (a + b) / 2;
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x2a0600, emissive: 0xff3c00, emissiveMap: lavaVeins(), emissiveIntensity: 1.1, roughness: 0.9 });
    owned.push(glowMat);
    const strip = place(h, new THREE.Mesh(geo.lavaStrip, glowMat), c, 0, 0.02);
    const near = place(h, new THREE.Mesh(geo.crust, mat.lavaCrust), c - 1.08, 0, 0.018);
    const far = place(h, new THREE.Mesh(geo.crust, mat.lavaCrust), c + 1.08, 0, 0.018);
    // The landing twist: the safe-looking cell past the strip turns to lava.
    const landing = place(h, new THREE.Mesh(geo.lavaCell, glowMat), c + CELL, 0, 0.021);
    landing.visible = false;
    group.add(strip, near, far, landing);
    const p = hazardToWorld(h, c, 0);
    return {
      torch: [p.x, p.z],
      tick(now, still) {
        const st = h.state;
        landing.visible = Boolean(st.landing);
        if (h.variant === 'cold' && st.revealed) {
          glowMat.color.setHex(0x3a302b);
          glowMat.emissive.setHex(0x2a0a04);
          glowMat.emissiveIntensity = 0.6;
          return;
        }
        glowMat.emissiveIntensity = still ? 1.1 : 1 + 0.25 * Math.sin(now * 0.003) + 0.1 * Math.sin(now * 0.0113);
      },
    };
  }

  function movingFloor(h, group, owned) {
    const [a, b] = hazardSpan(h);
    const back = DIRS[h.dir].opposite;
    const halves = h.variant === 'reverse' ? [[a, (a + b) / 2], [(a + b) / 2, b]] : [[a, b]];
    const belts = halves.map(([lo, hi], k) => {
      const len = hi - lo;
      const tex = chevrons().clone();
      tex.needsUpdate = true;
      tex.repeat.set(1, len / CHEVRON_M);
      const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.4, roughness: 0.7, metalness: 0.2 });
      const g = flat(new THREE.PlaneGeometry(CELL - 0.3, len));
      owned.push(tex, m, g);
      const mesh = place(h, new THREE.Mesh(g, m), (lo + hi) / 2, 0, 0.015, yawOf(back));
      group.add(mesh);
      return { mesh, tex, far: k === 1 };
    });
    for (const side of [-1, 1]) {
      const g = flat(new THREE.PlaneGeometry(0.08, b - a));
      owned.push(g);
      group.add(place(h, new THREE.Mesh(g, mat.rail), (a + b) / 2, side * (HALF - 0.12), 0.017));
    }
    // The reverse twist's one tell: the belt is two belts, joined at a seam.
    if (halves.length === 2) group.add(place(h, new THREE.Mesh(geo.seamLine, mat.rail), (a + b) / 2, 0, 0.018));
    return {
      tick(now, still) {
        for (const belt of belts) {
          const flipped = belt.far && h.state.reversed;
          belt.mesh.rotation.y = yawOf(flipped ? h.dir : back);
          // Chevrons point along the push; under reduced motion they hold still.
          belt.tex.offset.y = still ? 0 : -(((now / 1000) * FLOOR_SPEED) / CHEVRON_M % 1);
        }
      },
    };
  }

  function spikes(h, group, owned) {
    const [a, b] = hazardSpan(h);
    const offs = [-1.05, -0.35, 0.35, 1.05];
    const spots = [];
    for (let s0 = a + HALF; s0 < b; s0 += CELL) for (const ds of offs) for (const dl of offs) spots.push([s0 + ds, dl]);
    const plateGeo = flat(new THREE.PlaneGeometry(CELL - 0.15, b - a - 0.15));
    const holes = new THREE.InstancedMesh(geo.hole, mat.hole, spots.length);
    const pins = new THREE.InstancedMesh(geo.spike, mat.spike, spots.length);
    owned.push(plateGeo, holes, pins);
    const m = new THREE.Matrix4();
    const yaw = yawOf(h.dir);
    spots.forEach(([s, lat], k) => {
      const p = hazardToWorld(h, s, lat);
      holes.setMatrixAt(k, m.makeTranslation(p.x, 0.008, p.z));
      pins.setMatrixAt(k, m.makeTranslation(p.x, 0, p.z));
    });
    const rising = new THREE.Group();
    rising.add(pins);
    group.add(place(h, new THREE.Mesh(plateGeo, mat.plate), (a + b) / 2, 0, 0.004, yaw), holes, rising);
    const DOWN = -0.56; // tips below the floor
    const PEEK = -0.4; // tips just showing: about to pop
    return {
      tick(now, still) {
        const { u, up, period, upFor } = spikePhase(h, now);
        let y = DOWN;
        if (up) y = still ? 0 : DOWN + (0 - DOWN) * Math.min(1, u / 0.06);
        else if (u > period - 0.35) y = PEEK; // a warning before every pop, motion or not
        else if (!still && u < upFor + 0.12) y = (u - upFor) / 0.12 * (DOWN - 0) ; // sinking back
        rising.position.y = y;
      },
    };
  }

  function makeBlade(tall) {
    const pivot = new THREE.Group();
    const spinners = [];
    for (const y of tall ? [0.45, 1.35] : [0.05]) {
      const spin = new THREE.Group();
      spin.position.y = y;
      spin.add(new THREE.Mesh(geo.disc, mat.blade), new THREE.Mesh(geo.rim, mat.bladeRim), new THREE.Mesh(geo.hub, mat.rail));
      pivot.add(spin);
      spinners.push(spin);
    }
    if (tall) {
      const spindle = new THREE.Mesh(geo.spindle, mat.rail);
      spindle.position.y = 0.95;
      pivot.add(spindle);
    }
    return { pivot, spinners };
  }

  function saw(h, group) {
    const tracks = sawTracks(h);
    for (const s of tracks) group.add(place(h, new THREE.Mesh(geo.slot, mat.slot), s, 0, 0.012));
    const blades = tracks.map(() => makeBlade(h.lvl >= 3));
    for (const bl of blades) group.add(bl.pivot);
    return {
      tick(now, still) {
        const out = sawBlades(h, now);
        blades.forEach((bl, k) => {
          const at = out[k];
          bl.pivot.visible = Boolean(at);
          if (!at) return;
          place(h, bl.pivot, at.s, at.lat, 0);
          if (!still) for (const sp of bl.spinners) sp.rotation.z = now * 0.025;
        });
      },
    };
  }

  function droppingTiles(h, group, owned) {
    const [a, b] = hazardSpan(h);
    const pitGeo = flat(new THREE.PlaneGeometry(CELL - 0.04, b - a));
    owned.push(pitGeo);
    group.add(place(h, new THREE.Mesh(pitGeo, mat.pit), (a + b) / 2, 0, 0.004));
    const tiles = h.state.tiles.map((t, k) => {
      const m = mat.tile.clone();
      owned.push(m);
      const mesh = place(h, new THREE.Mesh(geo.tile, m), a + (k + 0.5) * TILE_DEPTH, 0, 0);
      group.add(mesh);
      return { mesh, m, s: a + (k + 0.5) * TILE_DEPTH, fallAt: t.fallen ? -Infinity : null };
    });
    return {
      tick(now, still) {
        h.state.tiles.forEach((t, k) => {
          const tile = tiles[k];
          const { mesh, m } = tile;
          if (!t.fallen) {
            if (tile.fallAt !== null) { tile.fallAt = null; mesh.visible = true; } // re-armed after a fall
            const shaking = t.touchedAt !== null;
            const p = hazardToWorld(h, tile.s, 0);
            const amp = shaking && !still ? 0.04 : 0;
            mesh.position.set(p.x + amp * Math.sin(now * 0.11 + k), shaking && !still ? 0.01 * Math.sin(now * 0.07) : 0, p.z + amp * Math.cos(now * 0.13 + k * 2));
            mesh.rotation.z = shaking && !still ? 0.03 * Math.sin(now * 0.09 + k) : 0;
            // The shake has a colour too, so the tell survives reduced motion.
            const heat = shaking ? Math.min(1, (now - t.touchedAt) / SHAKE_MS) : 0;
            m.emissive.setRGB(0.45 * heat, 0.08 * heat, 0.02 * heat);
            return;
          }
          if (tile.fallAt === null) tile.fallAt = now;
          const dt = (now - tile.fallAt) / 1000;
          if (still || now - tile.fallAt >= DROP_MS) { mesh.visible = false; return; }
          mesh.visible = true;
          mesh.position.y = -0.5 * 9.8 * dt * dt;
          mesh.rotation.z = dt * 0.8;
        });
      },
    };
  }

  // A fake doorway painted on the corridor's side wall at the hazard cell (the
  // side wall of a corridor never becomes a door, so this can't hide a real
  // one). The wall is still stone: the player walks into it.
  function fakeDoorway(h, group) {
    const [ci, cj] = h.cells[0];
    const { di, dj } = DIRS[h.dir];
    const side = [...h.id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 2 ? 1 : -1;
    const px = -dj * side;
    const pz = di * side;
    const cx = ci * CELL;
    const cz = cj * CELL;
    const face = HALF - 0.2; // the wall box is 0.4 thick, centred on the cell edge
    const yaw = Math.atan2(-px, -pz); // turns +z (the arch's front) to face into the corridor
    const at = (o, inset, y, along = 0) => {
      o.position.set(cx + px * (face - inset) + di * along, y, cz + pz * (face - inset) + dj * along);
      o.rotation.y = yaw;
      return o;
    };
    const recess = at(new THREE.Mesh(geo.arch, mat.recess), 0.01, 0);
    const glow = at(new THREE.Mesh(geo.archGlow, mat.glow), 0.02, 0);
    const arc = at(new THREE.Mesh(geo.goldArc, mat.gold), 0.03, 1.7);
    const jambL = at(new THREE.Mesh(geo.jamb, mat.gold), 0.03, 0.85);
    const jambR = at(new THREE.Mesh(geo.jamb, mat.gold), 0.03, 0.85);
    // Jambs sit either side of the opening, along the corridor.
    jambL.position.x += di * -0.85; jambL.position.z += dj * -0.85;
    jambR.position.x += di * 0.85; jambR.position.z += dj * 0.85;
    const sill = at(new THREE.Mesh(geo.sill, mat.gold), 0.03, 0.03);
    const flame = at(new THREE.Mesh(geo.flame, mat.flame), 0.14, 2.45, 1.2);
    const bracket = at(new THREE.Mesh(geo.bracket, mat.rail), 0.05, 2.2, 1.2);
    group.add(recess, glow, arc, jambL, jambR, sill, flame, bracket);
    return {
      torch: [flame.position.x, flame.position.z],
      tick(now, still) {
        mat.glow.opacity = still ? 0.14 : 0.12 + 0.04 * Math.sin(now * 0.006);
      },
    };
  }

  const BUILD = { lava, moving_floor: movingFloor, spikes, saw, dropping_tiles: droppingTiles, vanishing_wall: fakeDoorway };

  // theme: unused until themes (Task 12) restyle the traps.
  function add(h, theme = null) { // eslint-disable-line no-unused-vars
    if (!h || !BUILD[h.type]) return;
    if (entries.has(h.id)) drop(h.id);
    const group = new THREE.Group();
    const owned = [];
    const art = BUILD[h.type](h, group, owned);
    const torch = art.torch ? `hazard:${h.id}` : null;
    if (torch) addTorch(torch, art.torch[0], art.torch[1]);
    group.position.y = blockY(h.corridorId) ?? 0;
    root.add(group);
    entries.set(h.id, { h, group, owned, tick: art.tick, torch, removeAt: undefined });
    art.tick(performance.now(), reduced());
  }

  function drop(id) {
    const e = entries.get(id);
    if (!e) return;
    root.remove(e.group);
    for (const o of e.owned) o.dispose();
    if (e.torch) removeTorches(e.torch);
    entries.delete(id);
  }

  // Now, or after delayMs (a sealed road's traps stay until its door has slammed).
  function remove(id, delayMs = 0) {
    const e = entries.get(id);
    if (!e) return;
    if (delayMs > 0) e.removeAt = performance.now() + delayMs;
    else drop(id);
  }

  function clear() {
    for (const id of [...entries.keys()]) drop(id);
  }

  function update(now, level) {
    const still = reduced();
    const live = level?.hazards ? new Set(level.hazards) : new Set();
    for (const [id, e] of [...entries]) {
      // A hazard the level no longer has goes too (unless it is waiting for a slam).
      if (e.removeAt !== undefined ? now >= e.removeAt : !live.has(e.h)) { drop(id); continue; }
      const y = blockY(e.h.corridorId);
      if (y !== null) e.group.position.y = y;
      e.tick(now, still);
    }
  }

  // The art on these corridors, to keep an unfound road out of GOD's captures.
  const objectsIn = (blockIds) => [...entries.values()].filter((e) => blockIds.has(e.h.corridorId)).map((e) => e.group);

  return { add, remove, update, clear, objectsIn, get count() { return entries.size; } };
}

// A doorway outline: a rectangle of half-width w and height hgt with a round top.
function archGeometry(w, hgt) {
  const s = new THREE.Shape();
  s.moveTo(-w, 0);
  s.lineTo(w, 0);
  s.lineTo(w, hgt);
  s.absarc(0, hgt, w, 0, Math.PI, false);
  s.lineTo(-w, 0);
  return new THREE.ShapeGeometry(s, 12);
}

// A flat saw blade facing +z: a disc with `teeth` hooked teeth, outer radius r.
function sawGeometry(r, teeth) {
  const s = new THREE.Shape();
  for (let k = 0; k < teeth; k++) {
    const a0 = (k / teeth) * Math.PI * 2;
    const a1 = ((k + 0.7) / teeth) * Math.PI * 2;
    const inner = r * 0.84;
    if (k === 0) s.moveTo(Math.cos(a0) * inner, Math.sin(a0) * inner);
    else s.lineTo(Math.cos(a0) * inner, Math.sin(a0) * inner);
    s.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
  }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false }).translate(0, 0, -0.015);
}
