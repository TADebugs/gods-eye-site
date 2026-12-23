# Smooth Controls + Lighter Game Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make /play feel smooth: no camera snaps, sliding collision, eased movement, solid touch controls. Remove the frame hitches ("ping") and the low frame rate ("lag").

**Architecture:** controls stay in `src/play/main.js` and `player.js`, with new pure helpers unit-tested under `tests/`. Lights become a fixed rig, so the shader light count never changes at runtime. GOD's capture goes async. Auto-quality becomes a rolling monitor that lowers resolution before effects. Per-frame DOM work is throttled and pooled.

**Tech Stack:** three.js 0.180 (EffectComposer, GTAO, Unreal bloom), Vite 8, node --test, Vercel functions (AI SDK 7).

**Spec:** the owner's words (Tanmay, 2026-12-23): "the controls are very flaky can we smooth them?" and "can we think about reducing the load our game puts on the web cuz it literally is lagging a lot and giving ping". The diagnosis this plan argues from: `.superpowers/sdd/2026-12-23-controls-perf/findings.md`. Finding IDs (C1…C8, P1…P14) refer to it, with file:line, cause and fix. Implementers read the finding sections their task names.

## Global Constraints

- Gameplay rules don't change: speeds (`PLAYER_SPEED` 4.4), damage, freeze times, the reveal, traps and GOD cadence.
- Controls: Space = jump. Enter / F / click (while pointer-locked) = strike. WASD/arrows = move. Q/E = turn. M = map. Bind on `e.code` so every keyboard layout works.
- Desktop look uses pointer lock: click the canvas to capture, Esc to release. Releasing pauses the game behind a "click to resume" overlay, not the full menu. Touch keeps drag-look.
- The visual identity stays: themes, lava, props, angels, grade. Medium quality must still look like the same game.
- From game start to game end, the scene's light counts by type stay constant except on an explicit quality change, and that change is warmed up with `renderer.compileAsync`.
- No new runtime dependencies. No `python3`.
- Every task keeps `npm test`, `npx tsc -p .` and `npm run build` green, and is checked in the browser (dev server `godseye-dev`).
- Each task records before/after numbers from findings.md "Measurements" #1–#3 in its report: median/p95/max frame time on level 1 and level ≥4, draw calls, programs.

## Review Focus

1. **A freeze ends while the mouse keeps moving:** the camera continues from where it was, with no jump (C1). This holds for the red-gaze freeze, the forced reveal look-lock, falls and death.
2. **Pointer lock is lost unexpectedly** (Esc, alt-tab, the browser denies it): no keys stay held, the game pauses cleanly, and one click resumes. A page that can't lock falls back to drag-look.
3. **Phone:** a thumb on the joystick while the other finger looks. Neither steals the other's input, and a slight slide never cancels movement.
4. **An angel spawns or dies, a pickup is taken, the way up appears, the decoy fires:** no new shader programs (`renderer.info.programs.length` stays flat after warm-up).
5. **The gateway returns 503 or hangs:** GOD keeps looking on schedule with the stand-in, the client never waits more than 10 s, and live calls back off.

---

### Task 20: Smooth controls

**Files:**
- Modify: `src/play/main.js` (input handlers, `updatePlayer`, `clearOfProps`), `src/play/grid.js` (`canStand` diagonal probes), `src/play/play.css`, `play.html` (help text, joystick markup, resume overlay)
- Create: `src/play/input.js` (pure helpers), `tests/input.test.mjs`

**Interfaces:**
- Produces, in `src/play/input.js`: `keyFromCode(code) → 'f'|'b'|'l'|'r'|'tl'|'tr'|'jump'|'strike'|'map'|null`; `clampLook(dx, dy, max=150) → [dx, dy]`; `smoothVel(vel, target, dt, tauUp=0.06, tauDown=0.08) → number` (per axis); `joystickVector(dx, dy, radius, dead=0.15) → {x, y}` (length ≤ 1, rescaled after the dead zone); `slideOutOfCircle(x, z, cx, cz, r) → {x, z}`.

- [ ] **Step 1: Write failing tests** in `tests/input.test.mjs`:
  - `keyFromCode('KeyW') === 'f'`, `keyFromCode('Enter') === 'strike'`, `keyFromCode('Space') === 'jump'`, `keyFromCode('KeyZ') === null`.
  - `clampLook(900, -400)` → `[150, -150]`.
  - `smoothVel(0, 4.4, 0.06)` ≈ 4.4·(1−e⁻¹) within 1e-6; `smoothVel(4.4, 0, 10)` < 1e-3.
  - `joystickVector(5, 0, 50)` → `{x: 0, y: 0}` (inside the dead zone); `joystickVector(100, 0, 50)` → `{x: 1, y: 0}`; for a diagonal input the length is ≤ 1.
  - `slideOutOfCircle(0.1, 0, 0, 0, 0.5)` → `{x: 0.5, z: 0}`.
  - The existing grid tests still pass after the diagonal probes.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL (module missing).
- [ ] **Step 3: Implement `input.js`.** Then, in main.js:
  - **C1:** update `lastX`/`lastY` always; skip only the yaw/pitch application while frozen.
  - **C7:** bind on `e.code`. Clear keys on `visibilitychange`, `contextmenu` (and preventDefault it on the canvas), `pointerlockchange` and Meta keyup.
  - **C2:** pointer lock with `{ unadjustedMovement: true }` (fall back to plain); use `movementX/Y` through `clampLook`; drop the first event after locking; a click while locked = strike; Esc/unlock = pause with a "click to resume" overlay; drag-look fallback if the lock is refused.
  - **C3:** `touch-action: none` and no callouts on the touch controls; track `activePointerId` for look; replace the 4-button pad with a virtual joystick (analog f/s into `updatePlayer`). Keep the JUMP and STRIKE buttons.
  - **C5:** substep walking in slices of ≤0.05 m (reuse the `PUSH_SLICE` approach); `slideOutOfCircle` for props instead of refusing the move; diagonal probes in `canStand`.
  - **C6:** velocity and turn-rate smoothing via `smoothVel`; freeze, fall and death zero the velocity hard.
  - Update the help line and the HOW TO PLAY text ("CLICK to look · WASD move · SPACE jump · ENTER / CLICK strike · ESC release").
- [ ] **Step 4: Run** `npm test`, `npx tsc -p .` and `npm run build`. Expected: all pass.
- [ ] **Step 5: Browser check:**
  - Get frozen by the red angel with the mouse moving: no snap.
  - Slide along a wall at a shallow angle.
  - Glide around a barrel.
  - Right-click while holding W: W is released.
  - Esc, then a click resumes.
  - At 375×812: the joystick and look drag work together.
  - Save shots to the workspace `shots/`.
- [ ] **Step 6: Commit** `feat(play): smooth controls — pointer lock, sliding collision, eased movement, joystick`

### Task 21: Kill the hitches (the "ping")

**Files:**
- Modify: `src/play/enemies.js`, `src/play/render.js`, `src/play/booby-art.js`, `src/play/main.js`, `src/play/god.js`, `api/god.ts`
- Create: `src/play/lightpool.js` (pure slot assignment), `tests/lightpool.test.mjs`

**Interfaces:**
- Produces: `assignAccents(requests, slots, camPos) → Array<request|null>` (length = slots). Each request is `{x, y, z, color, intensity, distance, priority}`. Higher priority wins, then the nearer to `camPos`. It's stable: the slot a request held last frame is kept when the request is still in the winning set.

- [ ] **Step 1: Write failing tests:**
  - The result always has exactly `slots` entries.
  - With more requests than slots, the highest priority and then the nearest win.
  - It's stable: the same input gives the same slot indices.
  - `askGod` aborts after the timeout (inject a never-resolving fetch and a fake timer, expect `{ ok: false, reason: 'timeout' }`).
  - A breaker helper `nextLiveAllowed(state, outcome)`: after a 503 it skips 1, then 2, then 4 looks; a success resets it.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - **P1:** a fixed accent pool of 3 PointLights created at startup (intensity 0 when unused). Every per-object `new THREE.PointLight` (angel glow, fox, health, way-up pad, decoy) becomes an accent request fed to `assignAccents` every ~100 ms. The red reveal's glow drives its request's colour/intensity. Emissive materials stay so unlit objects still read. `setQuality` changes are followed by `await renderer.compileAsync(scene, camera)`. Also precompile both shadow variants behind the intro screen. `capture()` hides meshes, not lights.
  - **P5:** GOD's capture uses `readRenderTargetPixelsAsync`, the eye render and the GOD render go on separate frames, and the JPEG encodes via `canvas.toBlob`/`convertToBlob` off the critical frame.
  - **P6:**
    - Client: `askGod` uses `AbortSignal.timeout(10000)`. A 503, offline or timeout feeds the breaker (skip 1/2/4 looks), and the stand-in plans those looks.
    - Server: `generateText({ maxRetries: 0, abortSignal: AbortSignal.timeout(9000) })`, so the 503 is returned fast.
- [ ] **Step 4: Run** `npm test`, `npx tsc -p .` and `npm run build`. Expected: all pass.
- [ ] **Step 5: Browser check:**
  - `renderer.info.programs.length` stays flat through an angel spawn and kill, a fox, a pickup and the way-up (Review Focus 4).
  - A GOD look shows no long task over 50 ms in a 30 s window (use a `PerformanceObserver` for longtask).
  - The network shows `/api/god` 503s backing off.
- [ ] **Step 6: Commit** `perf(play): fixed light rig, async GOD capture, god-call timeout + backoff`

### Task 22: Frame-rate budget (the "lag")

**Files:**
- Modify: `src/play/post.js`, `src/play/quality.js`, `src/play/render.js`, `src/play/main.js`, `src/play/play.css`, `src/play/claws.js`, `src/play/enemies.js`, `src/play/grid.js` (flow field), `src/play/lava-art.js`, `vercel.json`
- Test: `tests/quality.test.mjs` (extend), `tests/grid.test.mjs` (extend)

**Interfaces:**
- Produces: `stepResolution(state, medianMs, refreshMs) → {dpr, changed}` with the DPR ladder 1.4 → 1.2 → 1.0 → 0.85; `monitor` semantics: a rolling 3 s window; step down after 2 consecutive slow windows (median > refresh·1.25); resolution steps first, a post level only after the DPR floor; one step up only at a level change, behind the fade, when the median < refresh·0.8. Also `flowField(level, playerCell) → Map|grid` from `pathDistances`.

- [ ] **Step 1: Write failing tests:**
  - `stepResolution` walks the ladder down and never below 0.85.
  - The monitor never steps up mid-level, and steps up once at a level change when fast.
  - The flow-field step picks the neighbour with the smallest distance and matches `nextStep` on the existing grid fixtures.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - **P2:**
    - Desktop starts on **medium**. The DPR cap is 1.0 on medium and 1.25 on high.
    - The composer's MSAA goes to 2 samples, and the context uses `antialias: false`. Low gets FXAA in the grade shader (or accepts the aliasing at its DPR).
    - GTAO uses 8 samples and an 8-sample denoise, with a maintained list of hidden meshes in place of the per-frame traverse.
    - Bloom runs at half resolution on high too.
  - **P3:** the rolling monitor above.
  - **P4:** the torch pool is 4 on high, 3 on medium and 2 on low (constant within a quality level).
  - **P7:** the minimap updates at 10 Hz with pooled circles and cached refs, and fully redraws only when `mapDirty`.
  - **P8:** drop `backdrop-filter` for solid translucent panels. The hit blur moves into the grade shader (a cheap radial blur using the existing pulse uniforms); the CSS blur stays only for Low.
  - **P10:** HUD text is written only when it changes.
  - **P9:** merge each block's walls, floor and ceiling per material at `addBlock`/`refreshBlock`; share one flame geometry; `camera.far` = min(80, 2.2 / fog density).
  - **P11:** enemies use the flow field (recomputed when the player's cell changes) instead of a per-enemy BFS every frame, plus module-level temp vectors.
  - **P12:** 2-octave lava fbm on medium and low.
  - **P13:** `vercel.json` headers: hashed `/assets/*.js|css` immutable for 1 year; `/assets/textures|models|props/*` with `max-age=604800, stale-while-revalidate=86400`.
- [ ] **Step 4: Run** `npm test`, `npx tsc -p .` and `npm run build`. Expected: all pass.
- [ ] **Step 5: Browser check:**
  - Before/after median, p95 and max frame time on level 1 and level ≥4, plus draw calls.
  - Medium still looks like the game: shots of all four themes.
  - Claw blur still reads.
- [ ] **Step 6: Commit** `perf(play): quality monitor, lighter post, merged blocks, pooled minimap, cache headers`

---

## Carried from the Task 17 review (binding)

- **Task 20** also fixes:
  - (a) The forced red reveal must not be lost to a pause or a hidden tab. Pause shifts the reveal's timestamps (or pauses its clock), so on resume the player still sees the hands lower and gets the remaining freeze.
  - (b) When a revealing angel is removed (strike, `removeInBlocks` seal, clear), lift the hold it set on `freezeUntil`, and don't consume the run's first-reveal flag.
  - (c) The Enter/Space key handlers skip when `e.target.closest('button, a, input, select, textarea')`, so a focused button still works.
- **Task 22** also fixes: angel clones from `cloneModel` keep `frustumCulled = false`, so they are drawn behind walls. Give them a bounding sphere sized to the wings plus halo and turn culling back on (the skinned fox can keep culling off). Only robe, hood and wings cast shadows; hands, head, eyes and halo don't.

## Carried from the Task 21 review (binding for Task 22)

- (a) `compileAsync` can throw inside three's polling loop for a disposed material and never resolve. Filter disposed and unattached materials before compiling, and give `setQuality` and `rewarm` a timeout fallback so a quality choice is never silently dropped.
- (b) The models warm-up (`warm`) runs every state in one task. Split it into idle slices like `rewarm`.
- (c) `askGod`: build the timeout signal inside the try. If `AbortSignal.timeout` is missing, fall back to an AbortController with setTimeout. A rejection must never leave `looking` stuck.
- (d) Toggle the `post-on` class when the quality actually switches, not when it's requested. `QUALITY_SETTLE_MS` counts from the switch.
- (e) Strip `ok` and `reason` (like `views`) from the recap's raw-plan JSON. A failed capture shows no broken-image box.
