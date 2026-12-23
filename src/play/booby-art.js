// What the hidden booby traps look like. booby.js holds the rules and clocks;
// this only reads them. Before a trap fires nothing of it is drawn except, once
// its kind has fired this run, a faint tell (a hatch seam, wall slits and a
// plate seam, a raised tile, a flickering decoy, a cracked ceiling). The decoy
// is the exception by design: it is a copy of the way up, light and all.
// Tells are kept out of GOD's-eye capture (hideable) until the trap fires.
import * as THREE from 'three';
import { CELL, DIRS } from './grid.js';
import { BOOBY_RULES, boobyCentre, boobyTell, dartSide } from './booby.js';

const HALF = CELL / 2;
const HATCH = 0.95; // half the trapdoor's side: a 1.9 m hatch round the 0.9 m trigger
const OPEN_MS = 220;
const CLOSE_MS = 450;
const DART_FLIGHT_MS = 110;
const POP_MS = 90;
const SETTLE_MS = 1300;
const RED_MS = 260;
const RUBBLE_G = 14;

const flat = (geo) => geo.rotateX(-Math.PI / 2);

// options: blockY(id) -> the y of a block's meshes (they rise when built);
// surfaces() -> { floor, wall, water } the level's shared materials;
// cutWater(blockId, cells); floorHole(blockId, cell, half) cuts a hole in a
// block's floor; reduced() -> prefers-reduced-motion; wallH: wall height;
// noCeiling() -> the theme has no ceiling; envMap for the steel; accents: the
// accent pool's request set (render.js), where the decoy asks for its light.
export function createBoobyArt(scene, {
  blockY = () => null, surfaces = () => ({ floor: null, wall: null, water: null }), cutWater = () => {}, floorHole = () => {},
  reduced = () => false, wallH = 5.4, noCeiling = () => false, envMap = null, accents = null,
} = {}) {
  const root = new THREE.Group();
  scene.add(root);
  const entries = new Map(); // id -> { b, group, owned, tick, hideable, accent, removeAt }

  // ---- shared (live as long as the page) ----
  const mat = {
    seam: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false }),
    pit: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }),
    recess: new THREE.MeshBasicMaterial({ color: 0x030202 }),
    slit: new THREE.MeshBasicMaterial({ color: 0x040302, transparent: true, opacity: 0.9, depthWrite: false }),
    steel: new THREE.MeshStandardMaterial({ color: 0xb9bcc2, roughness: 0.3, metalness: 1, envMap, envMapIntensity: 0.18 }),
    fletch: new THREE.MeshStandardMaterial({ color: 0x7a1d14, roughness: 0.85, side: THREE.DoubleSide }),
    streak: new THREE.MeshBasicMaterial({ color: 0xfff0d0, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    coil: new THREE.MeshStandardMaterial({ color: 0x9a9da3, roughness: 0.32, metalness: 0.9, envMap, envMapIntensity: 0.14 }),
    crack: new THREE.MeshStandardMaterial({ map: crackTexture(), transparent: true, depthWrite: false, roughness: 1 }),
    rubble: new THREE.MeshStandardMaterial({ color: 0x4d4741, roughness: 1 }),
  };
  const geo = {
    seamH: new THREE.PlaneGeometry(1, 1),
    pit: pitGeometry(HATCH - 0.005, 7),
    slit: new THREE.PlaneGeometry(0.17, 0.035),
    shaft: new THREE.CylinderGeometry(0.011, 0.011, 0.34, 5).rotateX(Math.PI / 2), // along z
    tip: new THREE.ConeGeometry(0.022, 0.07, 6).rotateX(-Math.PI / 2).translate(0, 0, -0.2), // points -z
    fletch: new THREE.PlaneGeometry(0.06, 0.09).translate(0, 0, 0).rotateX(Math.PI / 2).translate(0, 0, 0.17),
    streak: flat(new THREE.PlaneGeometry(0.03, 1.5)).translate(0, 0, 0.75), // trails behind (+z)
    coil: coilGeometry(0.3, 6),
    recessSpring: flat(new THREE.PlaneGeometry(1.8, 1.8)),
    crack: flat(new THREE.PlaneGeometry(2.4, 2.4)),
    rubble: rubbleGeometries(), // unit-sized broken stones and slab shards
  };

  // A thin dark square outline on the floor (a hatch's or plate's seam): half
  // sizes ax (along x) and az (along z), line width t.
  function seamRect(ax, az, t = 0.03) {
    const g = new THREE.Group();
    for (const [w, d, x, z] of [[2 * ax + t, t, 0, -az], [2 * ax + t, t, 0, az], [t, 2 * az, -ax, 0], [t, 2 * az, ax, 0]]) {
      const m = new THREE.Mesh(geo.seamH, mat.seam);
      m.rotation.x = -Math.PI / 2;
      m.scale.set(w, d, 1);
      m.position.set(x, 0, z);
      g.add(m);
    }
    return g;
  }

  // A floor-coloured slab (top at y = 0 at rest) cut from the level's floor:
  // the same material and maps, UVs in the floor's world frame (cx, cz: where
  // its centre sits when closed), so it can't be told from the floor round it.
  function floorSlab(owned, w, d, cx, cz, thick = 0.12) {
    const src = surfaces().floor;
    const m = src ? src.clone() : new THREE.MeshStandardMaterial({ color: 0x5e5650, roughness: 1 });
    const g = new THREE.BoxGeometry(w, thick, d).translate(0, -thick / 2, 0);
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    for (let n = 0; n < pos.count; n++) uv.setXY(n, (pos.getX(n) + cx + HALF) / CELL, (HALF - (pos.getZ(n) + cz)) / CELL);
    uv.needsUpdate = true;
    owned.push(m, g);
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.userData.src = src;
    return mesh;
  }
  // The floor's maps arrived (or the theme changed) after the slab was made.
  const syncSlab = (mesh) => {
    const src = surfaces().floor;
    if (src && mesh.material.map !== src.map) { mesh.material.copy(src); mesh.userData.src = src; }
  };

  // ---- the traps ----

  // A 1.9 m floor hatch. Unfired: nothing (the tell is its seam). Fired: the
  // floor opens round it (a real hole, render.js), the panel swings down on
  // its far hinge into a dark shaft, hangs, and after 3 s swings shut and stays
  // a visible hatch.
  function trapdoor(b, group, owned) {
    const c = boobyCentre(b);
    const { di, dj } = DIRS[b.dir];
    const seam = seamRect(HATCH + 0.012, HATCH + 0.012, 0.035);
    seam.position.set(c.x, 0.004, c.z);
    group.add(seam);
    const axis = new THREE.Vector3(-dj, 0, di); // turns the panel's free edge downward
    let built = null;
    const build = () => {
      floorHole(b.blockId, b.cell, HATCH);
      // The shaft is lined with the level's own wall stone, darkening to nothing.
      const wall = surfaces().wall;
      const pitMat = wall ? wall.clone() : mat.pit.clone();
      pitMat.side = THREE.BackSide;
      pitMat.vertexColors = true;
      owned.push(pitMat);
      const pit = new THREE.Mesh(geo.pit, pitMat);
      pit.position.set(c.x, 0, c.z);
      // Hinged on the far edge, under the panel, so it hangs inside the shaft.
      const half = HATCH - 0.015;
      const pivot = new THREE.Group();
      pivot.position.set(c.x + di * half, -0.12, c.z + dj * half);
      const panel = floorSlab(owned, 2 * half, 2 * half, c.x, c.z);
      panel.position.set(-di * half, 0.12, -dj * half);
      pivot.add(panel);
      const { water } = surfaces();
      if (water) {
        // The water sheet is cut off the cell; strips of it go back round the hole, and the panel carries its own.
        cutWater(b.blockId, [b.cell]);
        const strip = (w, d, x, z, parent = group) => {
          const g = flat(new THREE.PlaneGeometry(w, d));
          owned.push(g);
          const m = new THREE.Mesh(g, water);
          m.position.set(x, 0.09, z);
          m.renderOrder = 1;
          parent.add(m);
        };
        const a = HATCH;
        strip(CELL, HALF - a, c.x, c.z - (HALF + a) / 2);
        strip(CELL, HALF - a, c.x, c.z + (HALF + a) / 2);
        strip(HALF - a, 2 * a, c.x - (HALF + a) / 2, c.z);
        strip(HALF - a, 2 * a, c.x + (HALF + a) / 2, c.z);
        strip(2 * a - 0.05, 2 * a - 0.05, 0, 0, panel);
      }
      group.add(pit, pivot);
      built = { pivot, panel };
    };
    const closeAt = BOOBY_RULES.hatchCloseMs;
    return {
      hideable: [seam],
      tick(now, still, seen) {
        const st = b.state;
        if (!st.fired) { seam.visible = boobyTell('trapdoor', seen); return; }
        if (!built) build();
        syncSlab(built.panel);
        const t = now - st.firedAt;
        let a = 0;
        const hang = 1.45;
        if (still) a = t < closeAt ? hang : 0;
        else if (t < OPEN_MS) a = 1.58 * (t / OPEN_MS) ** 2; // drops like a weight
        else if (t < closeAt) a = hang + 0.13 * Math.exp(-(t - OPEN_MS) / 220) * Math.cos((t - OPEN_MS) / 55); // a clang, then it swings and hangs
        else if (t < closeAt + CLOSE_MS) { const u = (t - closeAt) / CLOSE_MS; a = hang * (1 - u * u * (3 - 2 * u)); }
        built.pivot.quaternion.setFromAxisAngle(axis, a);
        seam.visible = t >= closeAt + CLOSE_MS; // shut: a hatch anyone can see now
      },
    };
  }

  // Wall slits in one side wall and a plate across the floor. Unfired: nothing
  // (tell: faint slits and the plate's seam). On the click the plate's seam
  // shows; darts streak across and arrive as the rules land the hit, then
  // stick in the far wall. From then on the slits stay visible.
  function darts(b, group, owned) {
    const c = boobyCentre(b);
    const { di, dj } = DIRS[b.dir];
    const { px, pz } = dartSide(b);
    const face = HALF - 0.2; // the wall box is 0.4 thick, centred on the cell edge
    const slits = new THREE.Group();
    const yaw = Math.atan2(-px, -pz); // +z of a plane turned to face into the corridor
    const spots = [];
    for (const y of [0.95, 1.2, 1.45]) for (const along of [-0.55, 0, 0.55]) spots.push({ y, along: along + (y === 1.2 ? 0.2 : 0) });
    for (const s of spots) {
      const m = new THREE.Mesh(geo.slit, mat.slit.clone());
      owned.push(m.material);
      m.position.set(c.x + px * (face - 0.004) + di * s.along, s.y, c.z + pz * (face - 0.004) + dj * s.along);
      m.rotation.y = yaw;
      slits.add(m);
    }
    const plate = seamRect(di ? BOOBY_RULES.plateHalf : HALF - 0.2, di ? HALF - 0.2 : BOOBY_RULES.plateHalf, 0.03);
    plate.position.set(c.x, 0.004, c.z);
    group.add(slits, plate);
    const flight = []; // { obj, from, to, at }
    let launched = null; // the clickAt this volley belongs to
    const volley = (now) => {
      for (const f of flight) { group.remove(f.obj); }
      flight.length = 0;
      for (const s of spots) {
        const obj = new THREE.Group();
        const shaft = new THREE.Mesh(geo.shaft, mat.steel);
        const tip = new THREE.Mesh(geo.tip, mat.steel);
        const fl = new THREE.Mesh(geo.fletch, mat.fletch);
        const streak = new THREE.Mesh(geo.streak, mat.streak.clone());
        owned.push(streak.material);
        obj.add(shaft, tip, fl, streak);
        obj.userData.streak = streak;
        const jitter = (Math.random() - 0.5) * 0.12;
        const from = new THREE.Vector3(c.x + px * face + di * (s.along + jitter), s.y, c.z + pz * face + dj * (s.along + jitter));
        const to = new THREE.Vector3(c.x - px * (face + 0.05) + di * (s.along + jitter * 2), s.y - 0.05 + Math.random() * 0.1, c.z - pz * (face + 0.05) + dj * (s.along + jitter * 2));
        obj.position.copy(from);
        obj.lookAt(from.clone().multiplyScalar(2).sub(to)); // local -z points along the flight
        group.add(obj);
        flight.push({ obj, from, to, at: now + Math.random() * 25 });
      }
    };
    return {
      hideable: [slits, plate],
      tick(now, still, seen) {
        const st = b.state;
        const shown = st.fired || st.clickAt != null;
        const tell = boobyTell('darts', seen);
        slits.visible = shown || tell;
        for (const m of slits.children) m.material.opacity = st.fired ? 0.9 : 0.35;
        plate.visible = shown || tell;
        // Launch so they arrive as the rules decide the hit.
        if (st.clickAt != null && launched !== st.clickAt && now >= st.clickAt + BOOBY_RULES.dartDelayMs - DART_FLIGHT_MS) {
          launched = st.clickAt;
          volley(now);
        }
        for (const f of flight) {
          const u = still ? 1 : Math.min(1, (now - f.at) / DART_FLIGHT_MS);
          f.obj.position.lerpVectors(f.from, f.to, Math.max(0, u));
          const streak = f.obj.userData.streak;
          streak.scale.z = Math.max(0.05, Math.min(1, u * 2));
          streak.material.opacity = u < 1 ? 0.6 : Math.max(0, 0.6 - (now - f.at - DART_FLIGHT_MS) / 250);
          streak.visible = streak.material.opacity > 0.01;
        }
      },
    };
  }

  // A floor tile on a coil. Unfired: nothing (tell: the tile, 2.5 cm proud of
  // the floor). Fired: it slams up nearly a metre, then settles back on its
  // spring, a little proud of a dark recess, for good.
  function spring(b, group, owned) {
    const c = boobyCentre(b);
    const tile = floorSlab(owned, 1.7, 1.7, c.x, c.z);
    tile.position.set(c.x, 0, c.z);
    const recess = new THREE.Mesh(geo.recessSpring, mat.recess);
    recess.position.set(c.x, 0.003, c.z);
    const coil = new THREE.Mesh(geo.coil, mat.coil);
    coil.position.set(c.x, 0, c.z);
    const seam = seamRect(0.87, 0.87, 0.025); // the tell: a hairline round a tile a little proud of the floor
    seam.position.set(c.x, 0.004, c.z);
    group.add(recess, coil, tile, seam);
    return {
      hideable: [tile, seam],
      tick(now, still, seen) {
        const st = b.state;
        syncSlab(tile);
        if (!st.fired) {
          const tell = boobyTell('spring', seen);
          tile.visible = tell;
          seam.visible = tell;
          tile.position.y = 0.035;
          recess.visible = false;
          coil.visible = false;
          return;
        }
        const t = now - st.firedAt;
        let h;
        if (still) h = 0.06;
        else if (t < POP_MS) h = 0.95 * (1 - (1 - t / POP_MS) ** 3);
        else { const u = (t - POP_MS) / SETTLE_MS; h = u >= 1 ? 0.06 : 0.06 + 0.89 * Math.exp(-3.2 * u) * Math.abs(Math.cos(u * 9)); }
        tile.visible = true;
        recess.visible = true;
        seam.visible = false;
        tile.position.y = h;
        coil.visible = h > 0.1;
        coil.scale.set(1, Math.max(0.01, h - 0.11), 1);
      },
    };
  }

  // A copy of the way up (render.js setWayUp): pad, ring, beam and light (an
  // accent request, the way up's colour, reach and priority), the same pulse.
  // Tell: now and then it flickers. Fired: it bleeds red, then fades.
  function decoy(b, group, owned) {
    const c = boobyCentre(b);
    const g = new THREE.Group();
    g.position.set(c.x, 0, c.z);
    const padMat = new THREE.MeshBasicMaterial({ color: 0x19c95a });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x7dffa8, transparent: true, opacity: 0.8, side: THREE.DoubleSide });
    const beamMat = new THREE.MeshBasicMaterial({ color: 0x3dff7d, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
    const padGeo = new THREE.BoxGeometry(2.2, 0.06, 2.2);
    const ringGeo = new THREE.RingGeometry(1.25, 1.45, 4, 1);
    const beamGeo = new THREE.CylinderGeometry(1.1, 1.1, wallH, 4, 1, true);
    owned.push(padMat, ringMat, beamMat, padGeo, ringGeo, beamGeo);
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.y = 0.03;
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
    ring.position.y = 0.08;
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.rotation.y = Math.PI / 4;
    beam.position.y = wallH / 2;
    const light = { anchor: g, offset: new THREE.Vector3(0, 1.5, 0), color: new THREE.Color(0x3dff7d), intensity: 14, distance: 9, priority: 1, x: 0, y: 0, z: 0 };
    g.add(pad, ring, beam);
    g.scale.setScalar(0.01);
    group.add(g);
    const born = performance.now();
    const green = { pad: new THREE.Color(0x19c95a), ring: new THREE.Color(0x7dffa8), beam: new THREE.Color(0x3dff7d), light: new THREE.Color(0x3dff7d) };
    const red = { pad: new THREE.Color(0xc92a19), ring: new THREE.Color(0xff8a7d), beam: new THREE.Color(0xff3d2d), light: new THREE.Color(0xff2a1a) };
    return {
      hideable: [],
      accent: light,
      tick(now, still, seen) {
        const st = b.state;
        const grow = Math.min(1, (now - born) / 900);
        g.scale.setScalar(Math.max(0.01, 1 - (1 - grow) ** 3));
        const pulse = still ? 1 : 0.5 + 0.5 * Math.sin(now * 0.004); // the real pad's pulse, in step with it
        if (!st.fired) {
          let k = 1;
          // Tell: a stutter every ~1.7 s, as if the light can't quite hold the lie.
          if (boobyTell('decoy_up', seen)) { const p = (now + b.cell[0] * 311) % 1700; if (p < 140) k = p < 50 || p > 95 ? 0.3 : 0.75; }
          if (!still) { ring.scale.setScalar(1 + pulse * 0.12); ringMat.opacity = (0.45 + pulse * 0.45) * k; }
          beamMat.opacity = 0.12 * k;
          light.intensity = 14 * k;
          return;
        }
        const t = now - st.firedAt;
        const u = still ? 1 : Math.min(1, t / RED_MS);
        padMat.color.lerpColors(green.pad, red.pad, u);
        ringMat.color.lerpColors(green.ring, red.ring, u);
        beamMat.color.lerpColors(green.beam, red.beam, u);
        light.color.lerpColors(green.light, red.light, u);
        const fade = Math.max(0, Math.min(1, (t - RED_MS - 500) / BOOBY_RULES.decoyFadeMs));
        const left = 1 - fade;
        if (!padMat.transparent) { padMat.transparent = true; padMat.needsUpdate = true; }
        padMat.opacity = left;
        ringMat.opacity = 0.85 * left;
        beamMat.opacity = (0.22 - 0.1 * u) * left;
        beam.scale.y = 1 + 0.4 * u * left;
        light.intensity = (14 + 10 * u) * left; // flares red, then dies
        g.visible = left > 0.001;
      },
    };
  }

  // The doorway behind slams shut (main.js: render's seal slab and dust); here
  // the ceiling over it breaks: chunks rain down and stay as rubble. Tell: a
  // crack in the ceiling over the doorway (a hairline across the floor when
  // the theme has no ceiling).
  function ceiling(b, group, owned) {
    const c = boobyCentre(b);
    const { di, dj } = DIRS[b.dir];
    const door = { x: c.x - di * CELL * 1.5, z: c.z - dj * CELL * 1.5 }; // the doorway's edge
    let crack;
    if (noCeiling()) {
      crack = new THREE.Mesh(geo.seamH, mat.seam);
      crack.rotation.x = -Math.PI / 2;
      crack.scale.set(di ? 0.03 : CELL - 0.5, di ? CELL - 0.5 : 0.03, 1);
      crack.position.set(door.x + di * 0.35, 0.004, door.z + dj * 0.35);
    } else {
      crack = new THREE.Mesh(geo.crack, mat.crack);
      crack.rotation.x = Math.PI; // face down
      crack.position.set(door.x + di * 0.9, wallH - 0.16, door.z + dj * 0.9);
      crack.layers.set(2); // with the ceilings: GOD looks through them
    }
    group.add(crack);
    const grit = [];
    if (!noCeiling()) {
      const { wall } = surfaces();
      for (let k = 0; k < 9; k++) {
        const m = new THREE.Mesh(geo.rubble.rocks[k % geo.rubble.rocks.length], wall ?? mat.rubble);
        m.scale.setScalar(0.025 + Math.random() * 0.035);
        const r = Math.random() * 0.55;
        const a = Math.random() * Math.PI * 2;
        m.position.set(door.x + di * 0.9 + Math.cos(a) * r, 0.02, door.z + dj * 0.9 + Math.sin(a) * r);
        m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
        m.visible = false;
        group.add(m);
        grit.push(m);
      }
    }
    const chunks = [];
    const built = () => {
      const { wall } = surfaces();
      // A few big stones, more middling ones, a scatter of grit and two or
      // three flat shards of the ceiling's face: piled thickest by the door.
      const sizes = [0.27, 0.24, 0.21, ...Array(7).fill(0).map(() => 0.11 + Math.random() * 0.07), ...Array(8).fill(0).map(() => 0.04 + Math.random() * 0.05)];
      const { rocks, slabs } = geo.rubble;
      const pieces = [...sizes.map((size) => ({ size, slab: false })), ...[0.42, 0.36, 0.3].map((size) => ({ size, slab: true }))];
      for (const [k, p] of pieces.entries()) {
        const m = new THREE.Mesh(p.slab ? slabs[k % slabs.length] : rocks[k % rocks.length], wall ?? mat.rubble);
        m.scale.set(p.size * (0.8 + Math.random() * 0.4), p.size * (0.7 + Math.random() * 0.5), p.size * (0.8 + Math.random() * 0.4));
        const along = 0.1 + Math.random() ** 1.6 * 1.6;
        const lat = (Math.random() - 0.5) * (CELL - 0.7);
        const x = door.x + di * along + dj * lat;
        const z = door.z + dj * along + di * lat;
        m.position.set(x, wallH - 0.3, z);
        const tilt = p.slab ? 0.35 : 3;
        m.rotation.set((Math.random() - 0.5) * tilt, Math.random() * 6.3, (Math.random() - 0.5) * tilt);
        m.castShadow = p.size > 0.1;
        group.add(m);
        const rest = p.slab ? p.size * 0.12 : p.size * 0.45;
        chunks.push({ m, delay: Math.random() * 300, rest, spin: p.slab ? 0 : (Math.random() - 0.5) * 8 });
      }
    };
    return {
      hideable: [crack, ...grit],
      tick(now, still, seen) {
        const st = b.state;
        crack.visible = st.fired || boobyTell('ceiling_drop', seen);
        for (const m of grit) m.visible = crack.visible;
        if (!st.fired) return;
        if (!chunks.length) built();
        for (const ch of chunks) {
          const t = Math.max(0, (now - st.firedAt - ch.delay) / 1000);
          const y = still ? ch.rest : Math.max(ch.rest, wallH - 0.3 - 0.5 * RUBBLE_G * t * t);
          ch.m.position.y = y;
          if (y > ch.rest && !still) ch.m.rotation.x += ch.spin * 0.016;
        }
      },
    };
  }

  const BUILD = { trapdoor, darts, spring, decoy_up: decoy, ceiling_drop: ceiling };

  function add(b, seen = null) {
    if (!b || !BUILD[b.type]) return;
    if (entries.has(b.id)) drop(b.id);
    const group = new THREE.Group();
    const owned = [];
    const art = BUILD[b.type](b, group, owned);
    group.position.y = blockY(b.blockId) ?? 0;
    root.add(group);
    entries.set(b.id, { b, group, owned, tick: art.tick, hideable: art.hideable, accent: art.accent ?? null, removeAt: undefined });
    if (art.accent) accents?.add(art.accent);
    art.tick(performance.now(), reduced(), seen);
  }

  function drop(id) {
    const e = entries.get(id);
    if (!e) return;
    root.remove(e.group);
    if (e.accent) accents?.delete(e.accent);
    for (const o of e.owned) o.dispose();
    entries.delete(id);
  }

  // Now, or after delayMs (a sealed road's traps go once its door has slammed).
  function remove(id, delayMs = 0) {
    const e = entries.get(id);
    if (!e) return;
    if (delayMs > 0) e.removeAt = performance.now() + delayMs;
    else drop(id);
  }

  function clear() {
    for (const id of [...entries.keys()]) drop(id);
  }

  function update(now, level, seen) {
    const still = reduced();
    const live = new Set(level?.boobies ?? []);
    for (const [id, e] of [...entries]) {
      if (e.removeAt !== undefined ? now >= e.removeAt : !live.has(e.b)) { drop(id); continue; }
      const y = blockY(e.b.blockId);
      if (y !== null) e.group.position.y = y;
      e.tick(now, still, seen);
    }
  }

  // What GOD's-eye capture leaves out: the tells of traps that haven't fired,
  // and every trap (the decoy too) in a road the player hasn't found.
  const hiddenObjects = (unfound = null) => [...entries.values()].flatMap((e) => {
    if (unfound?.has(e.b.blockId)) return [e.group];
    return e.b.state.fired ? [] : e.hideable;
  });

  // For the shader warm-up (render.js warm): a decoy as it stands and one
  // fading after it fired (its pad turns transparent then), never shown; one
  // mesh per shared trap material (darts' steel and fletching, the spring's
  // coil, the ceiling's crack and rubble, seams and slits); and the trapdoor's
  // shaft, which is the level's wall stone drawn from inside (BackSide, vertex
  // colours): a program of its own per theme. syncSamples() (render.js calls
  // it before every warm-up step) keeps that one cut from the current wall,
  // maps and all. The caller keeps them, so their programs outlive every trap.
  const pitSample = new THREE.Mesh(geo.pit, mat.pit.clone());
  function syncSamples() {
    const wall = surfaces().wall;
    if (!wall) return;
    // As trapdoor() clones it: the same class (a copy keeps the class it has)
    // and settings, so the same program. Replaced only when the class differs:
    // disposing would free the programs the earlier warm-up steps compiled.
    if (pitSample.material.type !== wall.type) {
      pitSample.material.dispose();
      pitSample.material = wall.clone();
    } else pitSample.material.copy(wall);
    pitSample.material.side = THREE.BackSide;
    pitSample.material.vertexColors = true;
    pitSample.material.needsUpdate = true;
  }
  function samples() {
    const decoys = [false, true].map((fired) => {
      const group = new THREE.Group();
      const now = performance.now();
      const b = { id: 'warm', type: 'decoy_up', cell: [0, 0], dir: 'N', state: fired ? { fired: true, firedAt: now - 1000 } : { fired: false } };
      decoy(b, group, []).tick(now, false, null);
      return group;
    });
    const cube = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const shared = new THREE.Group();
    for (const m of Object.values(mat)) shared.add(new THREE.Mesh(cube, m));
    syncSamples();
    return [...decoys, shared, pitSample];
  }

  return { add, remove, update, clear, hiddenObjects, samples, syncSamples, get count() { return entries.size; } };
}

// Rough stones: low-poly solids of unit size with every corner pushed in or
// out (shared corners move together, so no cracks), flat-shaded; and thin
// slab shards with chipped edges.
function rubbleGeometries() {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rough = (g, amount, squash = [1, 1, 1]) => {
    const pos = g.attributes.position;
    const moved = new Map();
    for (let n = 0; n < pos.count; n++) {
      const k = `${pos.getX(n).toFixed(3)},${pos.getY(n).toFixed(3)},${pos.getZ(n).toFixed(3)}`;
      if (!moved.has(k)) moved.set(k, [1 + (rnd() - 0.5) * amount, 1 + (rnd() - 0.5) * amount, 1 + (rnd() - 0.5) * amount]);
      const [a, b, c] = moved.get(k);
      pos.setXYZ(n, pos.getX(n) * a * squash[0], pos.getY(n) * b * squash[1], pos.getZ(n) * c * squash[2]);
    }
    const out = g.index ? g.toNonIndexed() : g;
    out.computeVertexNormals();
    return out;
  };
  const rocks = [
    rough(new THREE.DodecahedronGeometry(1, 0), 0.55, [1, 0.7, 0.9]),
    rough(new THREE.IcosahedronGeometry(1, 0), 0.6, [1.1, 0.6, 0.8]),
    rough(new THREE.OctahedronGeometry(1, 1), 0.5, [0.9, 0.65, 1.2]),
    rough(new THREE.DodecahedronGeometry(1, 0), 0.7, [1.3, 0.55, 0.8]),
    rough(new THREE.IcosahedronGeometry(1, 1), 0.45, [0.8, 0.75, 1]),
    rough(new THREE.TetrahedronGeometry(1, 1), 0.5, [1, 0.6, 1]),
  ];
  const slabs = [
    rough(new THREE.BoxGeometry(1.6, 0.22, 1.1, 2, 1, 2), 0.35),
    rough(new THREE.BoxGeometry(1.2, 0.2, 1.5, 2, 1, 2), 0.4),
  ];
  return { rocks, slabs };
}

// A square shaft open at the top (y = 0) going down `depth`, seen from inside:
// UVs in 3 m cells like the walls, and vertex colours that dim the stone to
// black within about two and a half metres.
function pitGeometry(half, depth) {
  const g = new THREE.BoxGeometry(half * 2, depth, half * 2, 1, 12, 1).translate(0, -depth / 2, 0);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const col = new Float32Array(pos.count * 3);
  const per = uv.count / 6;
  for (let n = 0; n < pos.count; n++) {
    const k = Math.max(0, 1 + pos.getY(n) / 2.6) ** 1.6;
    col.set([k, k, k], n * 3);
    if (n < 2 * per || n >= 4 * per) uv.setXY(n, uv.getX(n) * (half * 2) / CELL, uv.getY(n) * depth / CELL);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// A coil spring of radius r and `turns` turns, one unit tall (scaled to fit).
function coilGeometry(r, turns) {
  class Helix extends THREE.Curve {
    getPoint(t, target = new THREE.Vector3()) {
      const a = t * turns * Math.PI * 2;
      return target.set(Math.cos(a) * r, t, Math.sin(a) * r);
    }
  }
  return new THREE.TubeGeometry(new Helix(), turns * 24, 0.03, 6, false);
}

// A dark, branching crack on transparent ground (for the ceiling's tell).
function crackTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const lines = [];
  const branch = (x, y, a, len, w) => {
    if (len < 8 || w < 0.6) return;
    const pts = [[x, y]];
    let px = x;
    let py = y;
    for (let k = 0; k < 6; k++) {
      a += (rnd() - 0.5) * 0.9;
      px += Math.cos(a) * len / 6;
      py += Math.sin(a) * len / 6;
      pts.push([px, py]);
      if (rnd() < 0.3) branch(px, py, a + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd()), len * 0.5, w * 0.6);
    }
    lines.push({ pts, w });
  };
  for (let k = 0; k < 4; k++) branch(128, 128, k * Math.PI / 2 + rnd(), 120, 3.2);
  // Pale chipped edges first, the dark split on top: it reads on a dark ceiling.
  for (const [style, extra] of [['rgba(225,212,190,0.5)', 2.5], ['rgba(8,6,5,0.95)', 0]]) {
    g.strokeStyle = style;
    for (const { pts, w } of lines) {
      g.lineWidth = w + extra;
      g.beginPath();
      g.moveTo(...pts[0]);
      for (const p of pts.slice(1)) g.lineTo(...p);
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
