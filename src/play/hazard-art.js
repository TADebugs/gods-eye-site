// What the traps look like. Every hazard shows its tell before it bites (§6.3):
// lava glows, conveyors carry chevrons, spike holes are always there, a saw
// runs in a floor track, a tile shakes before it drops, and a fake doorway
// has a gold seam and a torch. hazards.js holds the rules and the clocks; this
// only reads them, so what you see is what hits you.
import * as THREE from 'three';
import { buildRoute, CELL, createLevel, DIRS } from './grid.js';
import { fakeDoorSide, hazardSpan, hazardToWorld, placeHazard, sawBlades, sawTracks, spikePhase, TYPES } from './hazards.js';
import { emberGeometry, emberMaterial, emberPoints, lavaMaterial, lipGeometry, scorchTexture, tickLava } from './lava-art.js';

const HALF = CELL / 2;
const TILE_DEPTH = 1.5; // matches hazards.js: two tiles per cell
const FLOOR_SPEED = 2.5; // matches hazards.js: chevrons scroll as fast as the belt pushes
const CHEVRON_M = 1.5; // metres of belt per chevron
const SHAKE_MS = 400;
const DROP_MS = 300;
const COOL_MS = 1600; // cold lava, found out, cools to rock
const FLARE_MS = 350; // the landing cell flares up to full heat
const LAVA_LIGHT = { y: 0.9, color: 0xff5418, base: 6, flicker: 3 }; // low, red, guttering
const torchKey = (h) => `hazard:${h.id}`;

// Rotation about y that turns local -z (forward) to face a grid direction.
const yawOf = (dir) => ({ N: 0, S: Math.PI, E: -Math.PI / 2, W: Math.PI / 2 })[dir];
const flat = (geo) => geo.rotateX(-Math.PI / 2);

// options: blockY(id) -> y offset of a block's meshes (they rise when built),
// addTorch(key, x, z, opts) / removeTorches(key) to share render's light pool,
// reduced() -> prefers-reduced-motion, envMap: a dim reflection for the metal traps,
// addGlow(material, boost) to brighten a colour only while post-processing is on,
// surfaces() -> { floor, water } the level's shared floor material and water
// material (null when dry), cutWater(blockId, cells) keeps the water sheet off cells.
export function createHazardArt(scene, { blockY = () => null, addTorch = () => {}, removeTorches = () => {}, reduced = () => false, envMap = null, addGlow = () => {}, surfaces = () => ({ floor: null, water: null }), cutWater = () => {} } = {}) {
  const root = new THREE.Group();
  scene.add(root);
  const entries = new Map(); // hazard id -> { h, group, owned, tick, torch, removeAt }

  // ---- shared (never disposed: they live as long as the page) ----
  const mat = {
    lava: lavaMaterial(1), // live lava; the cold twist and the landing cell get their own heat
    lip: new THREE.MeshStandardMaterial({ color: 0x241b15, roughness: 0.95 }),
    scorch: new THREE.MeshBasicMaterial({ color: 0x080402, transparent: true, opacity: 0.9, depthWrite: false }),
    embers: emberMaterial(),
    // Rusted iron: a pitted plate and spikes, worn bright only at the tips.
    plate: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.55, envMap, envMapIntensity: 0.05 }),
    hole: new THREE.MeshBasicMaterial({ color: 0x050505 }),
    holeRim: new THREE.MeshStandardMaterial({ color: 0x1a120d, roughness: 0.7, metalness: 0.6 }),
    spike: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.75, envMap, envMapIntensity: 0.08 }),
    slot: new THREE.MeshBasicMaterial({ color: 0x030303 }),
    // Polished steel, no glow: it shines only with what the torches and the reflection give it.
    blade: new THREE.MeshStandardMaterial({ color: 0xc4c8cf, roughness: 0.26, metalness: 1, side: THREE.DoubleSide, envMap, envMapIntensity: 0.12 }),
    bladeRim: new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.45, metalness: 1, envMap, envMapIntensity: 0.08 }),
    // Spinning: a faint disc and a brighter band where the teeth smear.
    blur: new THREE.MeshBasicMaterial({ color: 0xaab0b8, transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide }),
    blurTeeth: new THREE.MeshBasicMaterial({ color: 0xc8ccd2, transparent: true, opacity: 0.09, depthWrite: false, side: THREE.DoubleSide }),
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
    lipEnd: lipGeometry(CELL - 0.1, 0.2, 0.085),
    lipSide: lipGeometry(2.1, 0.14, 0.06),
    scorch: flat(new THREE.PlaneGeometry(CELL - 0.1, 3.8)),
    embers: emberGeometry(36, HALF - 0.3, 0.9),
    hole: flat(new THREE.CircleGeometry(0.085, 10)),
    holeRim: flat(new THREE.RingGeometry(0.085, 0.12, 12)),
    spike: spikeGeometry(),
    slot: flat(new THREE.PlaneGeometry(CELL - 0.1, 0.2)),
    disc: sawGeometry(0.5, 18),
    rim: new THREE.TorusGeometry(0.36, 0.03, 6, 28),
    blur: new THREE.CircleGeometry(0.5, 40),
    blurTeeth: new THREE.RingGeometry(0.41, 0.505, 48),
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
  mat.scorch.alphaMap = scorchTexture();
  addGlow(mat.gold, 1.6); // the fake doorway's seam and torch bloom like the real ones
  addGlow(mat.flame, 1.9);
  mat.plate.map = rustTexture();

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

  // A 2 m channel of molten rock sunk between basalt lips, scorched stone
  // around it, embers rising and a low red light guttering over it. The cold
  // twist looks exactly as hot until it is stepped in, then cools to grey rock
  // with dull seams; the landing twist's next cell flares into the same lava.
  function lava(h, group, owned) {
    const [a, b] = hazardSpan(h);
    const c = (a + b) / 2;
    const cold = h.variant === 'cold';
    // The Void's lava is always the cold twist, and in that clean white place it
    // shows as what it is: cooled basalt with faint dull seams, no light, no
    // embers, no scorch. (Elsewhere the cold twist looks hot until found.)
    const sullen = cold && styled === 'void';
    const COLD_SEAMS = 0.24;
    const surface = cold ? lavaMaterial(sullen ? COLD_SEAMS : 1) : mat.lava;
    const landingMat = lavaMaterial(0);
    owned.push(landingMat);
    if (cold) owned.push(surface);
    const yaw = yawOf(h.dir);
    const strip = place(h, new THREE.Mesh(geo.lavaStrip, surface), c, 0, 0.025);
    const scorch = place(h, new THREE.Mesh(geo.scorch, mat.scorch), c, 0, 0.003);
    const lips = [
      place(h, new THREE.Mesh(geo.lipEnd, mat.lip), c - 1.06, 0, 0),
      place(h, new THREE.Mesh(geo.lipEnd, mat.lip), c + 1.06, 0, 0),
      place(h, new THREE.Mesh(geo.lipSide, mat.lip), c, -(HALF - 0.24), 0, yaw + Math.PI / 2),
      place(h, new THREE.Mesh(geo.lipSide, mat.lip), c, HALF - 0.24, 0, yaw + Math.PI / 2),
    ];
    const embers = place(h, emberPoints(geo.embers, mat.embers), c, 0, 0.03);
    // The landing twist: the safe-looking cell past the strip turns to lava.
    const landing = place(h, new THREE.Mesh(geo.lavaCell, landingMat), c + CELL, 0, 0.026);
    const landingEmbers = place(h, emberPoints(geo.embers, mat.embers), c + CELL, 0, 0.03);
    landing.visible = landingEmbers.visible = false;
    if (sullen) scorch.visible = embers.visible = false;
    group.add(scorch, strip, ...lips, embers, landing, landingEmbers);
    const p = hazardToWorld(h, c, 0);
    let landedAt = null;
    let revealedAt = null;
    return {
      torch: sullen ? null : [p.x, p.z, LAVA_LIGHT],
      tick(now, still) {
        const st = h.state;
        landing.visible = landingEmbers.visible = Boolean(st.landing);
        if (!st.landing) landedAt = null;
        else if (landedAt === null) landedAt = now;
        landingMat.userData.heat.value = landedAt === null ? 0 : still ? 1 : Math.min(1, 0.35 + 0.65 * (now - landedAt) / FLARE_MS);
        if (cold && st.revealed) {
          if (revealedAt === null) {
            revealedAt = now;
            removeTorches(torchKey(h)); // no light, no embers: it was never hot
            embers.visible = false;
          }
          const from = sullen ? COLD_SEAMS : 1;
          surface.userData.heat.value = still ? 0 : Math.max(0, from * (1 - (now - revealedAt) / COOL_MS));
        }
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
      const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.4, roughness: beltRoughness, metalness: 0.2 });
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
    const uv = plateGeo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, uv.getY(k) * (b - a) / CELL); // one rust tile per cell, not stretched
    const holes = new THREE.InstancedMesh(geo.hole, mat.hole, spots.length);
    const rims = new THREE.InstancedMesh(geo.holeRim, mat.holeRim, spots.length);
    const pins = new THREE.InstancedMesh(geo.spike, mat.spike, spots.length);
    owned.push(plateGeo, holes, rims, pins);
    const m = new THREE.Matrix4();
    const yaw = yawOf(h.dir);
    spots.forEach(([s, lat], k) => {
      const p = hazardToWorld(h, s, lat);
      holes.setMatrixAt(k, m.makeTranslation(p.x, 0.008, p.z));
      rims.setMatrixAt(k, m.makeTranslation(p.x, 0.007, p.z));
      pins.setMatrixAt(k, m.makeTranslation(p.x, 0, p.z));
    });
    const rising = new THREE.Group();
    rising.add(pins);
    group.add(place(h, new THREE.Mesh(plateGeo, mat.plate), (a + b) / 2, 0, 0.004, yaw), holes, rims, rising);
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
    const blurs = [];
    for (const y of tall ? [0.45, 1.35] : [0.05]) {
      const spin = new THREE.Group();
      spin.position.y = y;
      spin.add(new THREE.Mesh(geo.disc, mat.blade), new THREE.Mesh(geo.rim, mat.bladeRim), new THREE.Mesh(geo.hub, mat.rail));
      const blur = new THREE.Group();
      blur.position.y = y;
      blur.add(new THREE.Mesh(geo.blur, mat.blur), new THREE.Mesh(geo.blurTeeth, mat.blurTeeth));
      pivot.add(spin, blur);
      spinners.push(spin);
      blurs.push(blur);
    }
    if (tall) {
      const spindle = new THREE.Mesh(geo.spindle, mat.rail);
      spindle.position.y = 0.95;
      pivot.add(spindle);
    }
    return { pivot, spinners, blurs };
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
          for (const b of bl.blurs) b.visible = !still; // a still blade has no smear
        });
      },
    };
  }

  function droppingTiles(h, group, owned) {
    const [a, b] = hazardSpan(h);
    const pitGeo = flat(new THREE.PlaneGeometry(CELL - 0.04, b - a));
    owned.push(pitGeo);
    group.add(place(h, new THREE.Mesh(pitGeo, mat.pit), (a + b) / 2, 0, 0.004));
    // Tiles are cut from the level's floor: the same material and maps, with
    // UVs in the floor's world frame so the pattern runs on across them. On a
    // flooded level each tile carries its own water and the sheet over the
    // span is cut away, so a fallen tile leaves a hole in the water.
    const { floor, water } = surfaces();
    if (water && !sampling) cutWater(h.corridorId, h.cells); // a warm-up sample's corridor isn't the level's
    const tiles = h.state.tiles.map((t, k) => {
      const m = (floor ?? mat.tile).clone();
      const g = geo.tile.clone();
      owned.push(m, g);
      const mesh = place(h, new THREE.Mesh(g, m), a + (k + 0.5) * TILE_DEPTH, 0, 0);
      mesh.updateMatrix();
      floorUv(g, mesh.matrix);
      if (water) {
        const wg = flat(new THREE.PlaneGeometry(CELL - 0.14, TILE_DEPTH - 0.12));
        owned.push(wg);
        const sheet = new THREE.Mesh(wg, water);
        sheet.position.y = 0.09;
        sheet.renderOrder = 1;
        mesh.add(sheet);
      }
      group.add(mesh);
      return { mesh, m, src: floor, s: a + (k + 0.5) * TILE_DEPTH, fallAt: t.fallen ? -Infinity : null };
    });
    return {
      tick(now, still) {
        h.state.tiles.forEach((t, k) => {
          const tile = tiles[k];
          const { mesh, m } = tile;
          // The floor's maps arrived (or changed) after the tiles were built.
          if (tile.src && m.map !== tile.src.map) { const glow = m.emissive.clone(); m.copy(tile.src); m.emissive.copy(glow); }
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
    const { px, pz } = fakeDoorSide(h); // the same wall the rules test for a bump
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

  // The level's theme restyles the shared trap materials (one theme at a time):
  // tiles match the floor, Flooded belts are wet, Foundry saw rims run hot.
  let styled = null;
  function style(theme) {
    if (!theme || styled === theme.id) return;
    styled = theme.id;
    mat.tile.color.setHex(theme.tile ?? 0x8a7f6c);
    mat.tile.roughness = theme.id === 'void' ? 0.35 : theme.water ? 0.5 : 1;
    mat.tile.metalness = theme.id === 'foundry' ? 0.5 : 0;
    mat.tile.envMap = theme.id === 'void' || theme.id === 'foundry' ? envMap : null;
    mat.tile.envMapIntensity = 0.3;
    mat.tile.needsUpdate = true;
    beltRoughness = theme.water ? 0.18 : 0.7;
    mat.bladeRim.emissive.setHex(theme.id === 'foundry' ? 0x6a1c04 : 0x000000);
  }
  let beltRoughness = 0.7;

  function add(h, theme = null) {
    if (!h || !BUILD[h.type]) return;
    style(theme);
    if (entries.has(h.id)) drop(h.id);
    const group = new THREE.Group();
    const owned = [];
    const art = BUILD[h.type](h, group, owned);
    const torch = art.torch ? torchKey(h) : null;
    if (torch) addTorch(torch, art.torch[0], art.torch[1], art.torch[2]);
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
    tickLava(now, still);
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

  // For the shader warm-up (render.js warm): every trap's art, plain and
  // twisted, built from real hazards on a scratch corridor (lava, belts, spike
  // plates and pins, saw blades and rims, tiles, the fake doorway), every part
  // shown, plus the shared tile material. Never added to the level, never
  // ticked; the caller keeps them, so their programs live as long as the page.
  // The tile material's look follows the level's theme (style): main.js
  // restyles it when a level starts, and render.js re-warms the kept samples
  // for the new theme.
  let sampling = false;
  function samples() {
    const out = [];
    const level = createLevel(1);
    const road = buildRoute(level, 'B1.N', 5, 3);
    if (!road.ok) return out;
    sampling = true;
    try {
      for (const type of TYPES) {
        for (const twist of [false, true]) {
          level.hazards = [];
          const h = placeHazard(level, road.corridor, { type, twist, level: 3 }, () => 0.5);
          if (!h) continue;
          const group = new THREE.Group();
          BUILD[h.type](h, group, []);
          group.traverse((o) => { o.visible = true; });
          out.push(group);
        }
      }
    } finally {
      sampling = false;
    }
    out.push(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), mat.tile));
    return out;
  }

  return { add, remove, update, clear, objectsIn, samples, style, get count() { return entries.size; } };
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

// A spike: a six-sided cone, rust-brown at the root and worn steel at the tip
// (vertex colours, so one shared material serves every spike).
function spikeGeometry() {
  const g = new THREE.ConeGeometry(0.07, 0.5, 6).translate(0, 0.25, 0);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const rust = new THREE.Color(0x5a3320);
  const steel = new THREE.Color(0xb8b4ae);
  const c = new THREE.Color();
  for (let k = 0; k < pos.count; k++) {
    const t = Math.min(1, Math.max(0, (pos.getY(k) - 0.18) / 0.32));
    c.copy(rust).lerp(steel, t * t);
    col.set([c.r, c.g, c.b], k * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// Pitted, rust-streaked iron (one tile per corridor cell).
function rustTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#2c2824';
  g.fillRect(0, 0, 256, 256);
  let seed = 23;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blot = (x, y, r, col) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, col);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  for (let k = 0; k < 60; k++) blot(rnd() * 256, rnd() * 256, 10 + rnd() * 40, `rgba(${92 + rnd() * 40 | 0},${52 + rnd() * 20 | 0},${28 + rnd() * 10 | 0},${0.25 + rnd() * 0.35})`);
  for (let k = 0; k < 40; k++) blot(rnd() * 256, rnd() * 256, 4 + rnd() * 14, `rgba(20,16,14,${0.4 + rnd() * 0.4})`);
  // Streaks running down the plate, and fine grit.
  for (let k = 0; k < 24; k++) {
    g.fillStyle = `rgba(${90 + rnd() * 40 | 0},45,20,${0.12 + rnd() * 0.15})`;
    g.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 3, 20 + rnd() * 70);
  }
  for (let k = 0; k < 3000; k++) {
    const v = rnd() * 60 | 0;
    g.fillStyle = `rgba(${v},${v * 0.8 | 0},${v * 0.6 | 0},0.25)`;
    g.fillRect(rnd() * 256, rnd() * 256, 1, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// UVs for a tile in the floor's frame (render.js cellUv on the floor box's
// top face): u = (x + 1.5) / 3, v = (1.5 - z) / 3 in 3 m cells. The floor's
// texture repeats are whole numbers per cell, so the pattern lines up.
function floorUv(geo, matrix) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v = new THREE.Vector3();
  for (let n = 0; n < pos.count; n++) {
    v.fromBufferAttribute(pos, n).applyMatrix4(matrix);
    uv.setXY(n, (v.x + CELL / 2) / CELL, (CELL / 2 - v.z) / CELL);
  }
  uv.needsUpdate = true;
}
