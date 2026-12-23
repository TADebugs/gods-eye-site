# Forks, Traps, Jump, Themed Dungeons, Mocking Lucifer: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the God's Eye browser game into a run of two-road choices God reacts to, with traps, a jump, a different dungeon each level, a mocking question-only Lucifer, a proper rendering pass and real fox/angel models.

**Architecture:** Extend the existing grid model (blocks, exits, validated orders). New pure, three.js-free modules hold the rules (`player.js`, `forks.js`, `hazards.js`, `lucifer.js`, `themes.js`) so `node --test` can cover them; three.js-facing code stays in `render.js`, `enemies.js`, and new `hazard-art.js`, `post.js`, `models.js`; `main.js` glues them. The AI contract (`api/god.ts`) and the stand-in God (`god.js`) change together so both always return the same plan shape.

**Tech Stack:** Vite 8, three.js 0.180 (+ `three/addons` postprocessing and GLTFLoader), AI SDK 7 with Zod on a Vercel Function, `node --test`, Blender 4.x (`/Applications/Blender.app`) for the angel model.

**Spec:** `docs/superpowers/specs/2026-12-22-forks-traps-themes-design.md` (read it first; this plan argues from it).

## Global Constraints

- Inspiration from Fever Meme only: no lines, art or level layouts copied from it.
- Unchanged: kill quota `min(3 + level, 8)` and 3-minute fallback; look cadence 6 s first, 20 s after, edge-linger 2 s, min gap 8 s; alive limits 3 white / 1 red / 1 fox; stand-in God when the model is unavailable; $10 AI budget.
- Cell = 3 m. Corridor in a fork: 2–5 cells. Room: 3–5 cells. No dead-end routes in a fork.
- Fork door layouts picked at random with weights side-by-side 40 / two-walls 40 / one-hidden 20; hidden entrance looks like wall until the player is within 2 m.
- Commit = player more than 1 cell into a route's corridor. Hesitation auto-seal after 25 s. One open fork at a time.
- Jump: gravity 22 m/s², jump speed 7 m/s, coyote 100 ms, buffer 100 ms, no double jump, no jump while frozen. Space = jump; click / F = strike; touch has JUMP and STRIKE buttons.
- Hazards: one per corridor, 1–3 cells, never the corridor's first or last cell; numbers: lava 12 HP/s (min tick 4), moving floor 2.5 m/s, spikes 8 HP per pop on 1.2 s up / 1.2 s down, saw 10 HP + 1 m knockback, 2 s per pass, fall 15 HP + respawn; enemies immune; first lethal hit per level leaves 1 HP ("The Covenant spares you. Once.").
- Themes cycle Crypt → Flooded Halls → Checkered Void → Foundry, then repeat with hazard level +1. Trap sets: Crypt {spikes, saw}; Flooded {moving_floor, dropping_tiles}; Void {dropping_tiles, vanishing_wall, lava (always twist: cold)}; Foundry {lava, moving_floor, saw}.
- Lucifer: questions only, ≤ 14 words, never profane, never about the person, only their choices; at most one quip per 6 s, each used once; crack line on levels 4, 8, 12…
- Quality levels High / Medium / Low, auto-picked from a 2 s frame-time sample; target 60 fps High on a 2020 laptop, 30+ fps Low on a mid-range phone. God's-eye capture renders without post-processing.
- Page weight: textures 1.5–3 MB per theme at 1k loaded per level; fox ~160 KB; each angel GLB < 2 MB.
- Credits: Fox.glb model CC0 (PixelMannen), rig/animation CC-BY 4.0 (tomkranis), credited in `ASSET-CREDITS.md` and the play page footer. Poly Haven assets CC0, listed in `ASSET-CREDITS.md`.
- Lucifer's lore paragraph and crack lines are drafted by Claude and need Tanmay's approval before the Part 4 deploy.
- Every task: `npm test` green, `npx tsc -p .` clean, `npm run build` succeeds before commit. Each Part ends with a push to `main` (Vercel deploys) and a live check on https://godseye.tanmaydesai.xyz/play.

## Review Focus

1. **A fall or knockback near a fork's mouth:** a player respawned or knocked back must never land inside the sealed route or outside the level; expected: respawn at the chosen route's corridor entrance, or the fork room if the route isn't committed. Test in Task 9.
2. **The live model returns a malformed fork** (unknown exit, both routes on one exit, hidden layout without a second exit, room too big): expected: the game repairs it to the nearest valid fork or a forced single road; the player never sees a half-built fork. Test in Task 4 (`repairFork`).
3. **A level change while timers are pending** (sealing animation, hesitation timer, waiting enemies, quip cooldown): expected: nothing from the old level fires on the new one. Test in Task 7.
4. **A long frame** (tab switch, slow phone; `dt` clamped to 0.05): expected: a jump arc can't tunnel through a saw blade or skip a dropping tile's fall, and the player can't fall through the floor. Tests in Task 1 and Task 8.
5. **A phone with touch only:** expected: JUMP and STRIKE work together with the move pad (multi-touch), and Low quality is picked automatically. Verified in Task 2 (touch) and Task 14 (quality).

---

## Part 1: Jump and controls

### Task 1: Vertical motion

**Files:**
- Create: `src/play/player.js`
- Test: `tests/player.test.mjs`

**Interfaces:**
- Produces: `createMotion() → { y: 0, vy: 0, grounded: true, lastGroundedAt: 0, jumpQueuedAt: -Infinity }`; `queueJump(m, now)`; `stepMotion(m, dt, now, { frozen = false } = {}) → { jumped: boolean, landed: boolean }`; constants `GRAVITY = 22`, `JUMP_SPEED = 7`, `COYOTE_MS = 100`, `BUFFER_MS = 100`.

- [ ] **Step 1: Write the failing tests**

```js
test('a jump peaks near 1.1 m and lands in about 0.64 s', ...)      // peak in [1.05, 1.15], airtime in [0.6, 0.68] stepping dt=1/60
test('no double jump', ...)                                          // second queueJump mid-air does nothing
test('coyote time: a jump within 100 ms of leaving ground works', ...) // set grounded=false, lastGroundedAt=now-90 → jumped
test('buffer: a jump pressed 90 ms before landing fires on landing', ...)
test('frozen: no jump', ...)
test('dt of 0.05 still lands on y=0, never below', ...)              // Review Focus 4
```

- [ ] **Step 2: Run `npm test`.** Expected: the new tests FAIL (module not found).
- [ ] **Step 3: Implement `src/play/player.js`** with semi-implicit Euler; clamp `y >= 0`, set `grounded` and `landed` on touchdown; a queued jump fires if `now - jumpQueuedAt <= BUFFER_MS` and (`grounded` or `now - lastGroundedAt <= COYOTE_MS`).
- [ ] **Step 4: Run `npm test`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(play): vertical motion with coyote time and jump buffer`.

### Task 2: Jump in the game and new controls

**Files:**
- Modify: `src/play/main.js` (key handler ~L479, `updatePlayer`, strike binding, touch buttons), `play.html` (controls text, intro list, add `<button class="jump-btn" id="jump-btn">JUMP</button>`), `src/play/play.css` (jump button in the `pointer: coarse` block)

**Interfaces:**
- Consumes: Task 1 API.
- Produces: the shared `motion` object (Task 1) owned by `main.js`, passed to hazards in Task 9.

- [ ] **Step 1: Wire it.** Space → `queueJump`; `f` and mouse click → `strike()`; `#jump-btn` `pointerdown` → `queueJump`. Each frame `stepMotion(motion, dt, now, { frozen })`; `camera.position.y = 1.7 + motion.y`; on `landed`, a 120 ms camera dip of 0.06 m (skip when reduced motion). Update the intro/HOW TO PLAY copy: "SPACE jump · CLICK / F strike".
- [ ] **Step 2: Browser check** (`godseye-dev`): jump in the start room (camera rises ≈1.1 m and settles), strike with click and F, no strike on Space. Mobile preset: JUMP, STRIKE and the move pad work at the same time (Review Focus 5).
- [ ] **Step 3: `npm test`, `npm run build`.** Expected: pass.
- [ ] **Step 4: Commit** `feat(play): jump on Space, strike on click/F, touch JUMP button`, push, check live: the page's JS contains `jump-btn`.

---

## Part 2: Forks

### Task 3: Exits that can share a wall, hide, and be removed

**Files:**
- Modify: `src/play/grid.js`
- Test: `tests/grid-forks.test.mjs`

**Interfaces:**
- Produces (exported from `grid.js`):
  - `splitWall(level, blockId, dir) → [exitL, exitR] | null`: replaces the room's middle exit on `dir` with two potential exits at offsets −1 and +1 along the wall, ids `${blockId}.${dir}.L` and `${blockId}.${dir}.R` (L/R as seen from inside the room facing that wall). Null if the wall is shorter than 3 or the middle exit isn't `potential`.
  - `buildRoute(level, exitId, corridorLength, roomSize) → { ok, corridor, room, note }`: corridor then room from that exit, all-or-nothing (on failure nothing is claimed).
  - `removeBlocks(level, ids) → void`: unclaims cells and open edges of those blocks and drops them from `level.blocks`.
  - Exit objects gain `hidden: boolean` (default false) and `forkRoute: 'A' | 'B' | null`.
  - `spaceAhead` honours the new exits unchanged.

- [ ] **Step 1: Write the failing tests:** `splitWall` on B1.N yields `B1.N.L` at `[-1,-1]` and `B1.N.R` at `[1,-1]`; two `buildRoute`s from L and R with corridor 3 run parallel without overlapping; `buildRoute` that can't fit the room claims nothing (cells count unchanged); `removeBlocks` restores `level.cells.size` and `isOpen` for removed edges is false.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement.** For side-by-side routes, rooms are placed by `roomRect` from each corridor end; `buildRoute` checks both rects before claiming.
- [ ] **Step 4: Run `npm test`.** Expected: pass (old tests included).
- [ ] **Step 5: Commit** `feat(grid): split walls into two exits, all-or-nothing routes, block removal`.

### Task 4: Fork planning, commit and the never-stuck rule

**Files:**
- Create: `src/play/forks.js`
- Test: `tests/forks.test.mjs`

**Interfaces:**
- Consumes: Task 3 API, `pathDistances`, `blockAt`, `toCell`.
- Produces:
  - `pickLayout(rng) → 'side_by_side' | 'two_walls' | 'one_hidden'` (weights 40/40/20).
  - `planFork(level, playerCell, { layout, rng, prefer }) → ForkPlan | null`, `ForkPlan = { layout, routes: [{ id: 'A'|'B', exitId, length, roomSize, hidden }] }` (one route = forced road). Base block = the player's block if a room, else the nearest room on foot. Exits ranked by walking distance; `prefer` (exit ids from God) wins when valid.
  - `repairFork(level, playerCell, requested) → ForkPlan | null`: validates a God-written plan; invalid exits or sizes are replaced via `planFork` (Review Focus 2).
  - `applyFork(level, plan) → Fork | null`, `Fork = { id, layout, baseBlock, state: 'open'|'committed'|'sealed_by_god', routes: [{ id, exitId, corridorId, roomId, hidden }], openedAt }`. Stored on `level.forks[]`; `level.openFork` points to the open one.
  - `routeAt(level, fork, cell) → { route, depth } | null`: `depth` = cells into the corridor (1-based).
  - `commitIfEntered(level, playerCell) → { fork, chosen, sealed: { exitId, removedIds } } | null`: commits when `depth >= 2`; never seals the route containing `playerCell`.
  - `sealByGod(level, fork, playerCell) → same shape | null` (hesitation; seals the route the player is not in; the farther one if in neither).
  - `hasWayForward(level, playerCell) → boolean`: reachable potential exit with space for a corridor ≥ 2, or a reachable way up.
  - `placeWayUpOnFork(level, fork, rng) → routeId`: sets `level.wayUp` in one route's room; `onSealed` moves it if it was sealed away (`relocateWayUp(level, playerCell)`, which uses the next fork or the player's room).

- [ ] **Step 1: Write the failing tests:**
  - `planFork` from B1 picks the two nearest exits; `side_by_side` uses one wall's L/R; `one_hidden` marks exactly one route hidden.
  - corridor lengths in [2,5], room sizes in [3,5] after apply; both routes end in rooms.
  - only one open fork: `applyFork` returns null while `level.openFork` is set.
  - `commitIfEntered` at depth 1 → null; depth 2 in A → B sealed, B's blocks gone, B's exit state `sealed`.
  - never seal the route the player stands in (`sealByGod` with the player in B seals A).
  - way up behind B, player commits to A → way up relocated (not null) and reachable.
  - property test: 200 random seeds × 12 forks with random commits → `hasWayForward` true after every seal (anti-goal: never stuck).
  - `repairFork` turns `{ routes: [{ exitId: 'B9.X' }, { exitId: 'B9.X' }] }` into a valid two-route plan; a room size of 9 becomes ≤ 5.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement `src/play/forks.js`.** `rng` is injected (default `Math.random`) so tests are seeded.
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat(forks): plan, apply, commit and seal forks; never-stuck guarantee`.

### Task 5: Waiting enemies (ambushes and gifts)

**Files:**
- Modify: `src/play/enemies.js`
- Test: `tests/behaviour.test.mjs` (append)

**Interfaces:**
- Produces: `spawn(type, cell, now, { waitIn = null } = {})`: with `waitIn` (a room block id) the enemy is scaled in but doesn't move, attack or flee, and its fox timer doesn't run, until the player's cell is inside that room; it then plays a 300 ms shudder and wakes (`hooks.onWake(enemy)`). `removeInBlocks(level, blockIds) → number` removes enemies (waiting or not) standing in those blocks.

- [ ] **Step 1: Write the failing tests:** a waiting white angel 3 m from a player outside its room deals 0 damage and doesn't move in 5 s; once the player steps into the room it reaches them and deals damage; `removeInBlocks` removes a waiting fox; waiting enemies count in `counts()`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat(enemies): waiting enemies that wake when you enter their room`.

### Task 6: Fork plans from God (stand-in and live)

**Files:**
- Modify: `src/play/god.js`, `api/god.ts`
- Test: `tests/god.test.mjs` (move the two stand-in tests from `behaviour.test.mjs` here)

**Interfaces:**
- Consumes: `planFork`, `pickLayout`.
- Produces: plan shape gains `fork: { layout, routes: [{ id, exit, length, room_size, hidden, way_up, hazard: { type, twist, level } | null, waiting: [{ enemy, count }] }] } | null` (`twist` is a boolean; the game resolves the named variant in Task 8). `build` keeps `corridor`/`room` only for forced single roads (stand-in) and `way_up` stays as the Covenant fallback. Zod in `god.ts`: `fork` nullable object as above (`routes` 1–2 items, `waiting` ≤ 3, `hazard.type` enum of the six hazards, `level` 1–3); state gains `fork_open: boolean`. Prompt: forks rule (two roads from the player's room, both lead on, one open at a time, may use `prefer` exits from `open_exits` ordered by `distance_m`), ambush/gift via `waiting`, way up behind one road once `must_open_way_up`.
- Hazard fields are accepted and passed through now; Task 9 makes them do something.

- [ ] **Step 1: Write the failing tests:** stand-in returns a `fork` with two routes from the nearest exits when `fork_open` is false; returns `fork: null` and no build when `fork_open` is true (spawns allowed); with `must_open_way_up` it returns a fork with exactly one route `way_up: true`; stand-in `waiting` uses only enemies allowed by alive limits.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement** the stand-in fork plan and the Zod/prompt changes; keep output under ~600 tokens (descriptions terse).
- [ ] **Step 4: `npm test` and `npx tsc -p .`.** Expected: pass.
- [ ] **Step 5: Commit** `feat(god): forks in the plan contract, stand-in builds forks`.

### Task 7: Forks in the game

**Files:**
- Modify: `src/play/main.js` (`look`, `executePlan`, `updatePlayer`, `startLevel`, map drawing), `src/play/render.js` (`removeBlock(id)`, `sealExit(exit)` slam animation 400 ms + dust, `setExitDisguise(exitId, disguised)`), `play.html` (no structural change)
- Test: `tests/forks.test.mjs` (append a level-reset test)

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces: `run.forkLog: [{ forkId, layout, chosen, hidden_found, way_up_route }]` (read by Task 10 and the recap); a `levelEpoch` counter incremented by `startLevel`; every `setTimeout` in main.js checks its captured epoch before acting.

- [ ] **Step 1: Write the failing test** (Review Focus 3): a pure helper `scheduleForLevel(epochRef, fn)` in `forks.js` returns a wrapper that does nothing once `epochRef.value` changed; test that a call after an epoch bump is a no-op.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement the helper and the integration:**
  - `executePlan`: if `plan.fork` and no open fork → `repairFork` → `applyFork` → `gfx.addBlock` for each new block; hidden route's entrance disguised; waiting enemies spawned with `waitIn`; way up route set via `placeWayUpOnFork` when earned.
  - `updatePlayer`: `commitIfEntered` → seal animation, `removeBlock` for removed ids, `enemies.removeInBlocks`, `forkLog` entry, `relocateWayUp` when needed; disguised entrance un-disguises within 2 m.
  - Hesitation: 25 s after `fork.openedAt` with no commit → `sealByGod`, intent line "He chose for you."
  - While a fork is open, looks don't build.
  - Covenant force: if `!hasWayForward` after a seal, the next look builds a fork from the player's room even if God didn't.
  - Minimap: sealed exits drawn red, hidden exits not drawn until found.
- [ ] **Step 4: Browser check:** a fork rises; walk 2 cells into one road and watch the other slam shut and vanish from the map; walk back into the fork room; wait 25 s at a fork and see God seal one; find a hidden door by walking along the wall; get the way up behind a road and, after picking the other road, see it reappear at the next fork. No console errors besides the expected 503.
- [ ] **Step 5: `npm test`, `npm run build`, commit** `feat(play): forks with sealing, hidden roads, ambushes and hesitation`, **push**, live check (play one fork on https://godseye.tanmaydesai.xyz/play).

---

## Part 3: Traps

### Task 8: Hazard rules

**Files:**
- Create: `src/play/hazards.js`
- Test: `tests/hazards.test.mjs`

**Interfaces:**
- Produces:
  - `placeHazard(level, corridorBlock, { type, twist, level: lvl }, rng, theme = null) → Hazard | null`: picks 1–3 contiguous corridor cells excluding index 0 and the last; resolves `twist: boolean` to `variant`: lava `'cold' | 'landing'` (random), moving_floor `'reverse'`, spikes `'on_stop'`, saw `'second_blade'`, dropping_tiles `'missing_tile'`, or `null` when no twist; `theme.id === 'void'` with lava forces `variant: 'cold'`. `Hazard = { id, type, variant, lvl, cells: [[i,j]...], dir, state: {} }`; stored on `level.hazards[]`.
  - `stepHazards(level, player, motion, dt, now) → { damage, push: { x, z }, fell: Hazard | null, events: [{ type, hazard }] }` where `player = { x, z }` and `motion` is Task 1's object (airborne when `motion.y > 0.05`). Event types: `hazard_hit`, `jumped_over`, `fell`, `twist`.
  - `applyDamage(run, amount) → { hp, spared }` implements the once-per-level floor at 1 HP (`run.sparedThisLevel`).
  - Behaviour per spec §6.2: lava 12 HP/s, first contact deals at least 4; cold-lava twist deals 0; "landing turns to lava" twist converts the next cell when the player lands past the strip. Moving floor pushes 2.5 m/s toward the corridor entrance; twist reverses at the halfway cell. Spikes 1.2 s up / 1.2 s down, 8 per pop; twist fires only when the player's horizontal speed < 0.3 m/s on them. Saw: blades sweep across the corridor width in 2 s; contact at `motion.y < 0.6` (lvl 1–2) or any height (lvl 3) → 10 damage and 1 m knockback along the corridor, back toward the entrance; twist adds a second blade once the player passes the first. Dropping tiles: a tile falls 0.4 s after first contact; standing on a fallen tile → `fell`; twist starts with one tile already missing.
- [ ] **Step 1: Write the failing tests:** placement never uses the first/last corridor cell and stays within 1–3 cells; standing 1 s in lava → 12 damage; jumping a 2 m lava strip at walking speed (using Task 1 motion) → 0 damage and a `jumped_over` event; cold lava → 0; moving floor pushes toward entrance and reverses with twist; spikes hit once per pop, stop-only twist doesn't hit while walking; saw lvl 1 jumpable, lvl 3 not; dropping tile falls after 0.4 s; with `dt = 0.05` a saw can't be skipped and a falling tile still triggers `fell` (Review Focus 4); `applyDamage` spares at 1 HP once per level, not twice.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement** (pure, no three.js; time-based state only).
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat(hazards): lava, moving floor, spikes, saws, dropping tiles with twists`.

### Task 9: Traps in the world

**Files:**
- Create: `src/play/hazard-art.js`
- Modify: `src/play/main.js` (hazard placement from plan routes, `stepHazards` each frame, push applied through `canStand`, fall → respawn), `src/play/render.js` (fake-doorway decoration for `vanishing_wall`), `src/play/god.js` (stand-in hazard choice)
- Test: `tests/god.test.mjs` (append), `tests/hazards.test.mjs` (append respawn test)

**Interfaces:**
- Consumes: Task 8, `themeFor` is not available yet → until Part 5, `TRAP_SET_DEFAULT = ['spikes','saw','lava','moving_floor','dropping_tiles']` exported from `hazards.js`; Task 12 replaces its use.
- Produces: `createHazardArt(scene) → { add(hazard, theme), remove(id), update(now, level), clear() }` (lava glow strip + bloom-friendly emissive, conveyor chevrons that scroll, spike holes + spikes, blade + floor track, shaking/falling tiles). `respawnPoint(level, hazard) → [i, j]`: the corridor's entrance cell if the route is committed, else the fork room's door cell, never a cell in a sealed or removed block (Review Focus 1).
- [ ] **Step 1: Write the failing tests:** `respawnPoint` for a hazard in the chosen route returns that corridor's first cell; it never returns a cell absent from `level.cells`; the stand-in puts at most one hazard per route, from the trap set, and on later levels (level ≥ 5) may put one on both routes.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement art, integration and stand-in choice.** `startLevel` resets `run.sparedThisLevel = false` and clears `level.hazards`/art; add `placeTrap(type, twist)` to `window.__godseye` for checks. Vanishing wall: fake doorway is a decoration on a wall face of the room (no grid change); the "real door disguised" variant is the hidden route from Task 7.
- [ ] **Step 4: Browser check:** each hazard type in a forced corridor via `window.__godseye` (add a debug `placeTrap(type, twist)`); jump lava; get pushed; get spiked; get cut and knocked back; fall and respawn at the right cell; bump into a fake doorway.
- [ ] **Step 5: `npm test`, `npm run build`, commit** `feat(play): traps in corridors with art, respawn and stand-in choice`, **push**, live check.

---

## Part 4: Lucifer and what God learns

### Task 10: Events, habits and quips

**Files:**
- Create: `src/play/lucifer.js`
- Test: `tests/lucifer.test.mjs`

**Interfaces:**
- Produces:
  - `createEventLog() → { push(e), since(t) → e[], all() }`; event shape `{ t, type, ...fields }` with the types from spec §8.3 plus `hesitated`, `hidden_found`.
  - `habits(forkLog, eventLog) → { roads: { left, right }, nearer_road, hidden_found, hidden_missed, jumps_early, hazards_hit: { [type]: n } }` (left/right only from side-by-side forks).
  - `createQuipper({ pools = STAND_IN_QUIPS, minGapMs = 6000 }) → { load(planQuips), say(eventType, now) → string | null }`: plan quips first, each used once, fallback to the pool, nothing within 6 s of the last.
  - `STAND_IN_QUIPS`: ≥ 3 questions per key (`took_road`, `burned`, `fell`, `cut`, `spiked`, `frozen`, `hesitating`, `ambushed`, `wrong_wall`), each ≤ 14 words and ending in `?`.
  - `CRACK_LINES` (3) and `crackFor(level) → string | null` (levels 4, 8, 12…).
  - `LORE_NOTE` (private paragraph for the prompt).
- [ ] **Step 1: Write the failing tests:** `habits` counts left/right only for side-by-side; quipper prefers plan quips, never repeats, respects 6 s, falls back; every pool line ends with `?`, has ≤ 14 words and contains no word from a small profanity list; `crackFor(4)` non-null, `crackFor(5)` null.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement**, writing the quip pools, crack lines and lore note (original wording, deadpan, about choices only).
- [ ] **Step 4: Run `npm test`.** Expected: pass.
- [ ] **Step 5: Commit** `feat(lucifer): event log, habits, quip pools and crack lines (draft lore)`.
- [ ] **Step 6: Ask Tanmay to approve `LORE_NOTE` and `CRACK_LINES`** (show them in chat). Don't push Part 4 until approved; revise and re-commit if asked.

### Task 11: Lucifer and habits in the game and the AI contract

**Files:**
- Modify: `api/god.ts` (schema `lucifer_quips: record of the nine keys → string ≤ 100 chars`, optional each; state gets `theme`, `trap_set`, `events`, `habits`; Lucifer persona text from spec §8.1; `LORE_NOTE` included only when `crackFor(level)` applies), `src/play/main.js` (emit events from forks/hazards/freeze/ambush; quip display on `#lucifer`; send `events.since(lastLook)` and `habits` in `godState`), `src/play/god.js` (stand-in uses `habits`: puts the hazard on the side the player usually picks; returns `lucifer_quips` from its pool)
- Test: `tests/god.test.mjs` (append)

**Interfaces:**
- Consumes: Task 10.
- [ ] **Step 1: Write the failing tests:** stand-in with `habits.roads = { left: 4, right: 0 }` on a side-by-side fork puts the hazard on the left route; stand-in returns `lucifer_quips` with every key ending in `?`.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement** and check one live request's token count (log `tokens` from the API response): output ≤ ~600 tokens. If the AI Gateway card still isn't added, note "live untested" in the commit and test the stand-in only.
- [ ] **Step 4: Browser check:** take a road → quip within a second; burn in lava → quip; hesitate → quip; level 4 → crack line on the first look.
- [ ] **Step 5: `npm test`, `npx tsc -p .`, `npm run build`, commit** `feat(play): mocking Lucifer quips and habit-aware God`, **push** (only after Task 10 Step 6 approval), live check.

---

## Part 5: Themed dungeons and the rendering pass

### Task 12: Theme table and theme switching

**Files:**
- Create: `src/play/themes.js`
- Modify: `src/play/render.js` (apply theme in `clearWorld`/`startLevel` path: materials, fog, hemisphere colours, torch colour, `noCeiling`, water plane, ember points), `src/play/main.js` (`themeFor(run.number)` passed to render, hazards and state), `src/play/hazards.js` and `src/play/god.js` (use `theme.traps` instead of `TRAP_SET_DEFAULT`), `src/play/play.css` (`--accent` per theme on `body[data-theme]`)
- Test: `tests/themes.test.mjs`

**Interfaces:**
- Produces: `THEMES = { crypt, flooded, void, foundry }`, each `{ id, name, traps: [...], fog: { color, density }, hemi: { sky, ground, intensity }, torch: color, noCeiling, water, embers, accent, textures: { floor, wall } }`; `themeFor(levelNumber) → { theme, cycle }` (cycle 0 for levels 1–4, 1 for 5–8, …; hazard level = min(3, 1 + cycle)).
- [ ] **Step 1: Write the failing tests:** `themeFor(1..5)` ids are crypt, flooded, void, foundry, crypt; `cycle` 0 then 1; trap sets equal the Global Constraints exactly; Void's lava is always cold (`placeHazard` with theme void and type lava returns `variant: 'cold'` even with `twist: false`).
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement** with procedural canvas textures for now (checker, iron) and the existing stone tinted; Part 5's Task 13 swaps in PBR.
- [ ] **Step 4: Browser check:** add `ascend` to `window.__godseye`, climb through levels 1–4 with it and screenshot each theme.
- [ ] **Step 5: `npm test`, `npm run build`, commit** `feat(play): four themed dungeons with their own trap sets`.

### Task 13: Poly Haven textures

**Files:**
- Create: `public/assets/textures/{crypt,flooded,void,foundry}/{floor,wall}_{diff,nor,rough}.jpg`, `tools/fetch_textures.sh`
- Modify: `src/play/themes.js` (texture paths), `src/play/render.js` (`loadThemeTextures(theme) → Promise`, cache per theme, dispose the previous theme's set), `ASSET-CREDITS.md`

- [ ] **Step 1: Write `tools/fetch_textures.sh`** that downloads 1k JPG diffuse/normal/roughness for these Poly Haven assets into a fresh empty folder, then copies them into place: crypt floor `monastery_stone_floor`, crypt wall `castle_wall_slates`; flooded floor `mossy_cobblestone`, wall `mossy_brick`; void floor generated checker (no download) with wall `white_plaster`; foundry floor `rusty_metal_02`, wall `metal_plate`. If an asset name 404s, pick the nearest CC0 match on polyhaven.com and record it in the script.
- [ ] **Step 2: Run it** and check sizes: `du -sh public/assets/textures/*` each ≤ 3 MB.
- [ ] **Step 3: Implement loading** (normal + roughness maps on `MeshStandardMaterial`, repeat per block size as today) and the credits.
- [ ] **Step 4: Browser check** all four themes; network panel shows only the current theme's textures on a level.
- [ ] **Step 5: Commit** `feat(render): PBR textures per theme from Poly Haven (CC0)`.

### Task 14: Post-processing and quality levels

**Files:**
- Create: `src/play/post.js`, `src/play/quality.js`
- Test: `tests/quality.test.mjs`
- Modify: `src/play/render.js` (render through the composer; `capture()` keeps rendering directly without post), `src/play/main.js` (quality auto-pick and setting), `play.html` (quality switch in HOW TO PLAY), `src/play/play.css`

**Interfaces:**
- Produces: `createPost(renderer, scene, camera) → { render(), setQuality('high'|'medium'|'low'), resize(w,h), pulse('damage'|'freeze') }` in `post.js`; `pickQuality(frameTimesMs: number[]) → 'high'|'medium'|'low'` in `quality.js` (pure, no three; median ≤ 17 → high, ≤ 28 → medium, else low).
- High: `RenderPass` + `GTAOPass` + `UnrealBloomPass` (strength ~0.8, threshold ~0.85) + grading/vignette/grain `ShaderPass` + `OutputPass`; Medium: no GTAO, bloom at half resolution; Low: plain `renderer.render`.
- [ ] **Step 1: Write the failing test** `tests/quality.test.mjs`: medians 12 → high, 22 → medium, 40 → low; an empty array → medium.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement** the composer, per-theme grading values from `THEMES`, damage/freeze smear pulse, 2 s frame-time sampling after WAKE UP, the manual switch, and persistence in `localStorage` (`godseye-quality`).
- [ ] **Step 4: Browser check:** screenshots per quality; desktop shows High; mobile preset picks Low; the God's-eye frame in the HUD looks the same as before (no bloom/grain).
- [ ] **Step 5: `npm test`, `npm run build`, commit** `feat(render): bloom, AO, grading and quality levels`.

### Task 15: Light shafts, shadows and set dressing

**Files:**
- Modify: `src/play/render.js`, `src/play/themes.js` (`props` list per theme from `public/assets/cc0/kenney/*.glb`)
- Test: `tests/themes.test.mjs` (append)

**Interfaces:**
- Produces: `propSpots(block, rng) → [{ i, j, corner: 'NE'|'NW'|'SE'|'SW' }]` (pure, in `themes.js`): only room cells, only cell corners not adjacent to any exit cell, ≤ 4 per room.
- [ ] **Step 1: Write the failing test:** for 100 seeds, no spot is an exit cell or a cell adjacent to an exit; at most 4 spots per room.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement** spots, prop placement (Kenney GLBs, cached), one shadow-casting light following the player (High only), cone light shafts in Crypt and Foundry, faint environment map for Flooded and Foundry.
- [ ] **Step 4: Browser check** each theme on High and Low; fps readout (temporary) ≥ 55 on desktop High.
- [ ] **Step 5: `npm test`, `npm run build`, commit** `feat(render): props, shafts and shadows`, **push**, live check of all four themes.

---

## Part 6: Models

### Task 16: The fox

**Files:**
- Create: `public/assets/models/fox.glb`, `src/play/models.js`
- Modify: `src/play/enemies.js` (`foxMesh()` uses the loaded model when ready, procedural fallback otherwise; `AnimationMixer` Walk when moving, Run when fleeing, Survey when waiting), `ASSET-CREDITS.md`, `play.html` footer credit line

**Interfaces:**
- Produces: `loadModels() → Promise<{ fox?: { scene, animations }, angel?: { scene, animations } }>` (never rejects; missing models resolve undefined); `cloneModel(model) → { root, mixer, actions }` using `SkeletonUtils.clone`.
- [ ] **Step 1: Download** `Fox.glb` (approved, ~160 KB) from the KhronosGroup glTF-Sample-Assets repo (`Models/Fox/glTF-Binary/Fox.glb`) into a new empty folder, check it opens with GLTFLoader in Node (`node -e` parse) and size < 300 KB, then copy to `public/assets/models/fox.glb`.
- [ ] **Step 2: Implement** loading, cloning, scale to ~0.6 m tall, white tint, animations; keep `userData.enemy` on all children for strike hit-testing.
- [ ] **Step 3: `npm test`** (existing fox behaviour tests pass because the fallback is used in Node) **and browser check:** the fox walks, runs when fleeing, can be struck, drops the health pickup.
- [ ] **Step 4: Commit** `feat(enemies): animated fox model (Khronos sample, CC0 + CC-BY)`.

### Task 17: The angels (Blender, option B)

**Files:**
- Create: `tools/build_angel.py`, `public/assets/models/angel.glb`, `docs/angel-preview.png`
- Modify: `src/play/enemies.js` (`angelMesh(red)` uses the model when ready: white = pale stone material, red = blood-red with emissive eyes; procedural fallback stays), `ASSET-CREDITS.md`

- [ ] **Step 1: Write `tools/build_angel.py`** (style of `tools/build_observer.py`): hooded robe from a profile curve + cloth-fold displacement, hood with an open face and an inner dark head, hands (two poses as shape keys: weeping/covering for white, lowered for red), layered feather-card wings (two rows, ~11 feathers each) with a gentle idle flap action, eye sockets with emissive material slots; bake AO into vertex colours; export GLB with Draco off, meshopt-friendly, < 2 MB; render `docs/angel-preview.png`.
- [ ] **Step 2: Run:** `/Applications/Blender.app/Contents/MacOS/Blender -b -P tools/build_angel.py`. Expected: `public/assets/models/angel.glb` exists, size < 2 MB, preview rendered.
- [ ] **Step 3: Show `docs/angel-preview.png` to Tanmay** and iterate on feedback before wiring it in.
- [ ] **Step 4: Implement** the swap in `angelMesh(red)`: model height 2.3 m, face at y = 1.95 (gaze target unchanged), statue pose for waiting angels, wake shudder in code, wings flap via the action.
- [ ] **Step 5: `npm test` and browser check:** both angels render, strike hits them, the red gaze still freezes the player, waiting angels look like statues and wake.
- [ ] **Step 6: Commit** `feat(enemies): Blender-built angel model`, update README (features, controls, credits), **push**, live check, and refresh `public/og.jpg` with a new screenshot (1200×630).

---

## After the plan

- Optional (spec §10, nice-to-have): recap strip "roads you took" from `run.forkLog` and the cause of death.
- Phase 2 (mystery doors) gets its own spec.
- If Tanmay later generates an angel in Meshy/Tripo (option C), it replaces `public/assets/models/angel.glb` behind the same `angelMesh` interface after cleanup in Blender.
