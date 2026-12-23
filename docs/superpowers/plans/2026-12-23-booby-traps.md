# Hidden Booby Traps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add five hidden booby traps that fire without warning, each followed by a funny Lucifer taunt, and make visible traps more common early on.

**Architecture:** A pure rules module `src/play/booby.js` covers placement, triggers and fairness, with node tests. The art lives in `src/play/booby-art.js` and uses the current theme's materials. Integration in `main.js` follows the same pattern as hazards: tick per frame, then apply damage, push and respawn through the existing paths, then log events and taunt. `god.js` gives the stand-in its placement, and `api/god.ts` gets an optional `booby` field.

**Tech Stack:** three.js 0.180, Vite, node:test.

**Spec:** `docs/superpowers/specs/2026-12-23-booby-traps-design.md` (and the parent spec `docs/superpowers/specs/2026-12-22-forks-traps-themes-design.md`)

## Global Constraints

- **Traps:** `trapdoor` (15 HP, respawn at a safe door cell, hatch closes after 3 s), `darts` (0.25 s delay, 6 HP if still in the lane, re-arms after 4 s and stays visible), `spring` (2.5 m back along the travel direction plus a hop, 0 HP), `decoy_up` (turns red and wakes 1 angel within alive limits; placed only when the real way up exists and is reachable), `ceiling_drop` (seals 1 cell behind the player, only where `hasWayForward` holds and the way up is not behind).
- **Count:** levels 1–2 get 1 per level, levels 3–4 up to 2, level 5 and up up to 3.
- **Never on:** the way-up cell or the cells next to it, door cells, prop blockers, visible-hazard cells, the first or last corridor cell, or the spawn cell.
- **Hidden until first fired:** a trap is undetectable before it fires. After a kind has fired once (`run.boobySeen`), later traps of that kind show a faint tell.
- **Lucifer:** questions only, ≤ 14 words, at least 3 lines per trap kind. A trap taunt jumps the 6 s gap. GOD's red line gloats about one time in three.
- **Stand-in visible traps:** on levels 1–4, every two-road fork traps exactly one road. On levels 1–2 the way-up road is never trapped.
- **Shared code paths:** damage goes through `applyDamage` (so the Covenant spare applies), pushes through the wall-safe push path, and timers through `levelEpoch`/`scheduleForLevel`.
- **Hidden from GOD:** GOD's-eye capture and the minimap never reveal an unfired trap.

## Review Focus

1. **Long frames:** with a long frame (dt 0.05) at walking or running speed, a trigger cell is still detected. Test this with a swept segment.
2. **Ceiling drop:** it never seals the only way to the way up, and never falls onto the player.
3. **Trapdoor respawn:** it always lands on a walkable, non-hazard, non-trap cell of the same block.
4. **Level change:** with pending dart, hatch-close or decoy timers, a level change fires nothing on the next level.
5. **Decoy:** with both angel limits full, the decoy only taunts, and no third angel spawns.

---

### Task 18: Booby-trap rules and visible-trap frequency

**Files:**
- Create: `src/play/booby.js`, `tests/booby.test.mjs`
- Modify: `src/play/god.js` (in the stand-in, `chooseTraps` on levels 1–4 traps exactly one road; the stand-in plans `booby`), `src/play/lucifer.js` (a `STAND_IN_QUIPS` key for each trap kind: `booby_trapdoor`, `booby_darts`, `booby_spring`, `booby_decoy`, `booby_ceiling`; `quipKeyFor` maps a `booby` event to its key), `tests/god.test.mjs`, `tests/lucifer.test.mjs`

**Interfaces:**
- Produces:
  - `BOOBY_TYPES` and `boobyCountFor(levelNumber)`.
  - `placeBooby(level, { type, where }, rng, theme) → Booby | null`, with `Booby = { id, type, cell: [i,j], blockId, dir, state: { fired:false, armedAt:0 } }`, stored on `level.boobies[]`.
  - `stepBooby(level, player, motion, dt, now, ctx) → { damage, push: {x,z,y}, respawnAt: [i,j]|null, seal: {exitId}|null, wake: {type}|null, events: [{type:'booby', kind, id}] }`. `ctx` supplies `wayUp`, `aliveCounts` and `limits`; `stepBooby` stays pure.
  - `boobyTell(type, seen) → boolean`.
- [ ] **Step 1: Write the failing tests:**
  - `boobyCountFor` gives 1, 1, ≤2, ≤2, ≤3.
  - Over 100 seeds, a placement never lands on a way-up cell, a way-up neighbour, a door, a hazard, a spawn cell, or the first or last corridor cell.
  - A trapdoor fires once: −15 HP through `applyDamage`, and the spare holds at 1 HP.
  - A dt 0.05 sweep across a trap cell at 7 m/s triggers it.
  - A ceiling drop is never placed when the way up is behind it, or when `hasWayForward` would be false.
  - A decoy is placed only when the way up exists, and with full limits `wake` is null.
  - A spring pushes 2.5 m opposite to the travel direction.
  - The stand-in on levels 1–4 traps exactly one road per two-road fork (never the way-up road on levels 1–2).
  - Every `booby_*` quip line ends in `?` and is ≤ 14 words.
- [ ] **Step 2: Run `npm test`.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(booby): hidden trap rules, stand-in placement and taunts; more visible traps early`.

### Task 19: Booby-trap art, integration and copy cleanup

**Files:**
- Create: `src/play/booby-art.js`
- Modify: `src/play/main.js`:
  - tick and apply the booby traps, respawn, push with a hop, seal, wake
  - taunts that jump the gap, and GOD gloats
  - `run.boobySeen`
  - epoch-guarded timers
  - a debug `placeBooby(type)` and `gotoBooby()`
- Modify: `api/god.ts` (an optional `booby` field, plus one prompt line telling the model it may hide one per look and that the taunt is Lucifer's), `play.html` (remove the `<p class="small disclosure">What's real … </p>` paragraph), `src/play/play.css` (only if needed)

- [ ] **Step 1: Implement** the art for each trap:
  - trapdoor: a hinged floor panel that swings down, with a dark pit
  - darts: wall slits and dart streaks
  - spring: a tile that pops up with a coil
  - decoy: a green pad that turns red and fades
  - ceiling drop: a slab that falls behind the player, with dust and the existing seal visuals

  Unfired traps match the floor, wall or ceiling exactly (the same theme materials and UVs). Tells appear only after the kind has been seen. Everything is disposed per level and hidden from capture until fired.
- [ ] **Step 2: Browser check:** fire each trap via the debug hooks on two themes, checking:
  - its taunt appears
  - the HP changes
  - the trapdoor respawns you safely
  - the ceiling drop seals behind you while the way forward stays open
  - the decoy wakes an angel
  - the tell appears on the second trap of the same kind

  Also confirm the "What's real" paragraph is gone.
- [ ] **Step 3: Run `npm test`, `npx tsc -p .` and `npm run build`, then commit** `feat(play): booby traps spring with Lucifer taunts; drop the disclosure paragraph`.
