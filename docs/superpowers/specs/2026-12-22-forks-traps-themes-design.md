# God's Eye web: forks, traps, jump, themed dungeons, mocking Lucifer

Status: draft for Tanmay's approval · 2026-12-22

## 1. Intent

The browser game should feel like the dungeon is reacting to *you*. Today God opens one corridor and a room and lets you walk. Tanmay wants every step to be a choice God can read and punish, and wants the world to be full of unexpected things, in the spirit of Fever Meme (troll traps, nothing behaves as it looks, a voice that mocks your decisions, a darker story underneath). Inspiration only: no lines, art or level layouts from that game.

Success: a first-time visitor makes a choice in the first 20 seconds, gets surprised by a trap within a minute, laughs or swears at Lucifer's line about it, and wants to climb one more level to see what the next dungeon looks like.

## 2. Decisions Tanmay made

1. **Forks everywhere.** Whenever God builds, he offers two roads.
2. **The road not taken seals.** Once you commit to a road, the other one closes for good. You can walk back into the fork room, but never down the sealed road.
3. **Ambushes** are a good thing: enemies can be waiting at the end of a road.
4. **Dialogue comes from the AI** at the moment God decides (not canned), reacting to what just happened.
5. **Lucifer is the mocking voice**, still cursed to speak only in questions. God stays silent and cold; his red intent line stays a private thought.
6. **Hazards:** lava, moving floors, unexpected floor movement, spikes, saw blades, and similar; nothing does what it should.
7. **Add a jump.**
8. **Dungeons:** first, a new kind of dungeon each level you climb (option 1). Then, later, special timed dungeons behind mystery doors (option 2).
9. The end-of-run recap stays; extending it is nice-to-have, not required.
10. **A better graphical frame overall**, and **better models for the angels and the fox** than the current procedural ones (§7a).
11. **Angel models: option B or C, no purchase** (§7a.2).
12. **Downloads approved:** Khronos `Fox.glb` (~160 KB) and Poly Haven CC0 textures/props (~12 MB total).
13. **Fork doors are varied at random:** sometimes two doors side by side on one wall, sometimes one door on each of two walls, and sometimes one of the two roads is **hidden** (its entrance looks like solid wall) with Lucifer's question as the only clue (§5.1).
14. **No stairs.** The way up is a glowing green pad on the floor; step on it to climb. (Already shipped, 2026-12-22.)

Unchanged from the current build: the kill quota and 3-minute fallback for the way up, God's look cadence (6 s first, then every 20 s, plus edge-linger), the Covenant limits on enemy counts, the backup (stand-in) God when the model is unavailable, and the $10 budget ceiling.

## 3. Goals, non-goals, anti-goals

**Goals**
- Every build is a visible decision point with two roads.
- God's next move depends on which road you took and how you handled what was on it.
- Each level looks and plays differently (theme + its own trap set).
- Traps can be read, timed and jumped; Lucifer's question always carries the tell.
- Works with keyboard + mouse and on touch.

**Non-goals (this phase)**
- Mystery doors / timed special dungeons (phase 2, outlined in §11).
- Stairs, climbable walls, multi-floor levels inside one level.
- Spoken voice for Lucifer (text only; could use the browser's speech later).
- A full hidden story/endings system. Phase 1 only seeds it (§8.4).

**Anti-goals (would make this a failure even if it works)**
- Unfair deaths: a trap that kills instantly, can't be crossed, or can't be read.
- Getting stuck: any state where the player cannot reach an unsealed exit or the way up.
- Lucifer becoming a generic insult bot: every line must point at something real in this run.
- Copying Fever Meme's content.
- Making the AI's job so complex that the small model fails validation and the stand-in plays most looks.

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. Extend the current grid** (blocks, exits, validated orders). Hazards are per-cell features on corridor blocks; forks are a new validated build op; themes are material/light presets plus procedural props; jump is simple vertical physics in `main.js`. | Smallest change, keeps every Covenant check, cheap on mobile. Hazard visuals are procedural (no imported models). | **Chosen** |
| B. Rebuild on the Kenney modular kit meshes for each theme | Prettier walls, but the kit has one look (stone); themes would still need custom materials, and its pieces don't match the 3 m grid exactly. | Rejected for now; individual Kenney props may still be used. |
| C. Add a physics engine (cannon-es / rapier) for jump, moving floors, falling tiles | Realistic, but +100–600 KB, harder to keep deterministic for tests, and overkill for a flat grid with one vertical axis. | Rejected |

## 5. Forks

### 5.1 What the player sees
God looks → two corridors rise from the room you're in. The door layout is picked at random each fork (weights are tuning, start at 40/40/20):
- **Side by side:** two doors on the same wall, about one cell apart, both gold-seamed. Needs rooms to support two exits on one wall (rework of `makeExits` and the space checks; the two corridors run parallel for at least 2 cells before turning or ending, so their end rooms don't collide).
- **Two walls:** one door on each of two different walls (works with today's one-exit-per-wall model).
- **One hidden:** one door is visible, the other road's entrance is disguised as solid wall until the player is within 2 m (the "vanishing wall" trick, §6.2). Lucifer's question on that look must hint at it ("Do all of these walls look equally solid to you?"). If the player never finds it, the visible road counts as their choice when they commit.

`habits` records which layout was offered, left/right picks only for side-by-side forks, and whether hidden roads were found. Each corridor ends in a room you cannot see from the fork. Lucifer asks something like "Left feels safer. Why does it feel safer?"

### 5.2 Rules
- A **fork** opens two routes, **A** and **B**, from two different open exits of **the block the player is in** (if the player stands in a corridor, the nearest room behind or ahead of them). The game picks the two exits nearest the player that have space for a corridor ≥ 2 cells and a room ≥ 3; God may name them.
- Each route is: corridor (length 2–5 cells, optional hazard, §6) → room (size 3–5). Both routes lead on; there are **no dead-end routes in a fork** (a dead end plus sealing could trap the player).
- If only one exit has space, God builds a single route (a "forced road"; Lucifer may comment). If none has space, God builds nothing and sends enemies.
- **Commit:** the player commits to a route when they walk more than 1 cell into its corridor. At that moment the other route's entrance seals (wall slams down with a dust burst; the gold seam turns red on the map). The sealed route's blocks are removed from the world (they were never entered), which also keeps the scene small.
- The player may walk back into the fork room. The fork room's other potential exits stay available for future builds.
- **Only one open fork at a time.** While a fork is uncommitted, God's looks don't build; they may add spawns or mood, and Lucifer may needle the player for hesitating ("Waiting for a sign? He is."). If the player hesitates 25 s, God may seal one road himself ("He chose for you.").
- Way up (*my call, for Tanmay to check*): once earned, God places it behind **one** road of the next fork, so the fork becomes a real gamble. If the player takes the other road, the way up is sealed away with it, and the Covenant makes God place it behind one road of the **following** fork. After the 3-minute fallback, or if no fork can be built, it appears in the room the player is in, so looping forever is impossible. `level.wayUp` stays a single location; it is moved, not duplicated.

### 5.3 Covenant additions
- Never seal a route the player is standing in.
- After any seal, the player must still be able to reach an open exit with space, or the way up. If not, the next look must build from the room the player is in or the end room of the chosen route; the game forces it if God doesn't (same mechanism as the forced way up).

### 5.4 Ambush and gifts
- God can place enemies **waiting** in a route's end room: `white`, `red` (max one alive), or `fox` (a gift). Waiting angels stand still as statues (scaled in, not moving, not attacking) until the player enters that room, then they wake. This is the "weeping angel" moment.
- The sealed route's waiting enemies are removed with it ("You'll never know what was down there." is a valid Lucifer line).
- Waiting enemies count toward the alive limits.

## 6. Traps (hazards)

### 6.1 Placement
A hazard occupies a stretch of a corridor (1–3 cells, never the first or last cell of the corridor, so the player always gets a cell to read it and a cell to land). At most one hazard per corridor. The vanishing wall is the exception: it is a wall decoration and may sit in a room. God chooses the type (from the current theme's set, §7), whether it has a **twist**, and how hard it is (1–3).

### 6.2 The hazards

| Hazard | Behaviour | Damage | Twist (the "nothing is what it seems" variant) |
|---|---|---|---|
| **Lava** | Glowing strip across the corridor, 1–2 m deep. Jumpable. | 12 HP per second while standing in it (min one tick = 4) | It's cold and harmless, **or** the safe-looking cell just past it turns to lava when you land |
| **Moving floor** | A conveyor stretch pushing back toward the entrance at 2.5 m/s (you walk 4.4 m/s, so you make slow progress; sprinting not available). | none itself | Reverses direction halfway across, so you stumble forward into whatever is next |
| **Spikes** | Rows that pop up on a rhythm (1.2 s up, 1.2 s down), visible warning holes in the floor. | 8 HP per hit (one hit per pop) | Fire only when you **stop** on them |
| **Saw blades** | 1–2 blades sliding across the corridor on a floor track, 2 s per pass. Jumpable at height level 1; not at level 3 (tall blades: time it). | 10 HP per hit, knocks you back 1 m | A second blade appears once you've passed the first |
| **Dropping tiles** | Tiles shake 0.4 s after you step on them, then fall. | Falling: 15 HP and you wake up back in the fork room (or the corridor entrance) | One tile in the row is already missing, hidden by fog until close |
| **Vanishing wall** | Purely visual (*my call*): never changes what is connected, so it can't skip a commit or trap anyone. | none | A **fake doorway** painted on a wall (gold seam, torchlight, you walk into stone), **or** the real road's entrance disguised as a solid wall until you're within 2 m |

Enemies are immune to hazards (angels float; the fox avoids them). Hazards never kill outright: if a hit would drop HP below 1, HP is set to 1 the first time per level ("The Covenant spares you. Once."); after that, damage is normal.

### 6.3 Readability rule
Every hazard has a visual tell before it bites (glow, holes, track, shaking, a seam), and Lucifer's question on the look that built it (or his next quip) must hint at the twist without stating it.

## 7. Themed dungeons (one per level)

The theme cycles by level: **1 Crypt → 2 Flooded Halls → 3 Checkered Void → 4 Foundry**, then repeats at higher difficulty (hazard level +1, more twists, kill quota keeps rising to 8).

| Theme | Look | Trap set |
|---|---|---|
| **Crypt** (current look) | Monastery stone, torches, green-grey fog | spikes, saw blades |
| **Flooded Halls** | Dark teal water plane at ankle height (transparent), dripping light, cold blue fog, moss walls | moving floor (current), dropping tiles |
| **Checkered Void** | Black-and-white checker floor, white walls, no ceiling, pure black sky, no fog, harsh flat light; unnerving and clean | dropping tiles, vanishing walls, fake lava |
| **Foundry** | Dark iron walls, orange glow from below, ember particles, heat haze | lava, moving floor, saw blades |

Implementation: a `THEMES` table in `render.js` with floor/wall/ceiling materials (procedural textures via canvas for checker/iron; the existing stone texture tinted for crypt/flooded), fog colour/density, hemisphere light colours, torch colour, and optional props (water plane, ember points, no-ceiling flag). The minimap and HUD accent colour follow the theme. The landing-page copy and OG image stay as they are.

God is told the theme name and its trap set in the state, so the AI only picks from valid hazards.

## 7a. Visual upgrade

### 7a.1 Rendering ("graphical frame")
- **Post-processing** through three.js `EffectComposer`: bloom (torches, lava, red eyes, the way up, gold seams glow for real), ambient occlusion (GTAO) so corners and wall bases darken, per-theme colour grading (LUT-style tone curve), vignette, light film grain, and a short chromatic smear on damage and freeze.
- **Real PBR textures** per theme from Poly Haven (CC0): diffuse + normal + roughness maps at 1k for floor and walls (crypt stone, wet mossy stone, white tiles/checker, rusted iron). Current build uses one diffuse texture for everything.
- **Lighting:** keep pooled torch point lights; add one shadow-casting light near the player (soft shadows from angels and props), a faint per-theme environment map for reflections on water/metal, and volumetric-looking light shafts (cheap cone meshes with additive gradients) in Crypt and Foundry.
- **Set dressing** per theme from the Kenney dungeon kit already in the repo (CC0: pillars, barrels, gates, bones) plus a few Poly Haven CC0 props, placed procedurally in rooms (never blocking a cell edge).
- **Quality levels:** High (all effects), Medium (no AO, half-res bloom), Low (no post, for phones). Auto-picked from a short frame-time sample in the first 2 s, switchable in HOW TO PLAY. Target 60 fps on a 2020 laptop on High, 30+ fps on a mid-range phone on Low.
- The God's-eye capture keeps rendering without post-processing (the model needs clarity, not mood), so AI behaviour is unaffected.

**Release order (*my call*):** forks, traps, jump, themes and the rendering upgrade ship first with the current procedural angels; the new angel and fox models drop in behind `angelMesh()` / `foxMesh()` when ready. Waiting (ambush) angels use a still "statue" pose plus a short wake shudder done in code, so they don't depend on the model having animations.

### 7a.2 Models
| Creature | Source | Notes |
|---|---|---|
| **Fox** | Khronos glTF sample **Fox.glb** (~160 KB, includes Survey/Walk/Run animations). Model CC0 (PixelMannen), rig/animation CC-BY 4.0 (tomkranis). | Needs Tanmay's OK to download; credit line goes in ASSET-CREDITS and the page footer. Tinted white, animated with `AnimationMixer` (Walk/Run when fleeing). |
| **White and red angels** | No good free (CC0/CC-BY) angel model was found. Three options, Tanmay to pick: | |
| | **A. Buy one** (CGTrader / Sketchfab / Fab, typically $10–40). Must allow use in a web app and redistribution as part of a game (standard royalty-free licence usually does; editorial-only does not). One model, re-textured stone-white and blood-red. | Best quality fastest; costs money; licence must be checked before purchase. |
| | **B. Custom model built in Blender by script** (Blender is installed on this Mac), like the landing page's Observer eye (`tools/build_observer.py`): sculpted robe with real cloth folds, layered feather-card wings, hands, a hood, baked ambient occlusion and normal maps, exported to GLB with simple idle/hover and "wake" animations. | Free and fully ours, matches the art direction exactly; takes longer and won't reach a pro sculpt's detail. |
| | **C. Generate with an AI 3D tool** (Meshy, Tripo) from a concept prompt, then clean up and retopologise in Blender. | Fast and detailed, but output needs cleanup, and commercial use usually needs a paid plan; licence terms must be checked. |

**Tanmay picked B or C.** Plan: start with **B** (Claude can do it end to end with the local Blender). **C** stays open: if Tanmay generates a model in Meshy or Tripo on his own account (Claude can't create accounts or pay for plans), Claude cleans it up and swaps it in.

Whichever is used, the models plug into `enemies.js` behind the same `angelMesh(red)` / `foxMesh()` interface, keeping the gaze target height (1.95 m) and strike hit-testing working.

## 8. Lucifer, the mocking voice

### 8.1 Persona (prompt change)
Lucifer wants the player to escape upward, despises how they play, and is cursed to speak **only in questions**. Deadpan, dry, short (≤ 14 words), fourth-wall-aware ("Is someone watching you play this? Do they know?"), never profane, never cruel about the person, only about their choices. Every question must point at something real in this run and, when a trap is involved, contain the tell.

### 8.2 Lines between looks (no extra AI calls)
God looks every 20 s, but traps bite between looks. Each plan therefore also returns `lucifer_quips`, a small bank of questions keyed by event, written for this moment:
`took_road`, `burned`, `fell`, `cut`, `spiked`, `frozen`, `hesitating`, `ambushed`, `wrong_wall`. The game shows the matching quip the moment the event happens (at most one quip per 6 s, each used once). If a key is missing, it falls back to the stand-in's pool. The stand-in God has its own pool of quips per event, written for this site.

### 8.3 What the AI is told (events since the last look)
`events`: an ordered list such as `{"t": 41, "type": "took_road", "route": "A", "fork": 3}`, `{"type": "hazard_hit", "hazard": "lava", "damage": 12}`, `{"type": "jumped_over", "hazard": "lava"}`, `{"type": "fell"}`, `{"type": "ambush_woke", "room": "B7"}`, `{"type": "fox_caught"}`. Plus a `habits` summary computed by the game: e.g. `{ "roads": {"left": 4, "right": 1}, "nearer_road": 4, "jumps_early": true }`, so God can exploit patterns and Lucifer can mock them.

### 8.4 Seeding the hidden story
Phase 1 only: on levels 4, 8, 12…, Lucifer gets one "crack" question that hints at the story beneath (why GOD watches, what happened to the last player). The prompt carries a short private lore note for this; the stand-in has 3 fixed crack lines. *My call:* Claude drafts the lore paragraph and the crack lines for Tanmay to approve before release. A full story/endings system is out of scope.

## 9. Jump and controls

- **Space = jump. Click / F = strike** (touch: JUMP and STRIKE buttons). The intro and HOW TO PLAY panel are updated. (Space used to strike; with jump in, Space is the convention players expect.)
- Physics: gravity 22 m/s², jump speed 7 m/s → peak 1.1 m, airtime ≈ 0.64 s, covering ≈ 2.8 m at walking speed. Lava strips ≤ 2 m and single missing tiles are always jumpable. No double jump. Coyote time 100 ms, jump buffering 100 ms (forgiving for first-timers).
- Camera bobs slightly on landing; footstep-free (no audio in this phase).
- Frozen by the red angel = no jump either.

## 10. What changes in the code

- `grid.js`: `fork` validation and placement (two routes from the player's block), route/commit bookkeeping, seal-on-commit, removal of the sealed route's blocks, hazard cell data on corridor blocks, Covenant reachability check after seals.
- `api/god.ts`: schema gains `fork` (two routes with `exit`, `length`, `hazard {type, twist, level} | null`, `room_size`, `waiting []`), `lucifer_quips`, and state gains `theme`, `trap_set`, `events`, `habits`, `fork_open`. The old `corridor`/`room` ops stay for single forced roads and for the stand-in's internal use. Prompt updated for forks, traps, Lucifer persona. Output stays under ~600 tokens.
- `god.js` (stand-in): builds forks from the two nearest exits; puts one hazard from the theme set on one route (sometimes both on later levels), an ambush on the other some of the time, alternates twist/no-twist, exploits the habits summary (e.g. trap the side the player usually picks), quip pools.
- `hazards.js` (new): hazard meshes, animation, collision against the player (with y for jumping), damage, twist logic; enemy immunity.
- `render.js`: `THEMES`, PBR texture sets per theme, theme switching per level, sealing animation, `EffectComposer` post-processing with quality levels, set dressing, a GLB loader for the fox and angel models.
- `main.js`: jump physics, controls, commit detection, events log and habits, quip display, hesitation timer, HP-floor "spares you once" rule, HUD theme accent.
- `play.html` / `play.css`: controls text, JUMP button, theme accents.
- Recap: adds a "roads you took" strip and how you died (nice-to-have).
- Tests (`node --test`): fork validation (two exits, space, both lead on, only one open fork), commit seals the other route and never the one you're in, no unreachable state after sealing, hazards damage only when touched (and not while airborne over lava), jump arc clears a 2 m strip, twists behave, stand-in builds forks from the nearest exits and picks hazards from the theme set.

## 11. Phase 2 outline: mystery doors (not built now)
A third, strange door occasionally appears in a fork room (purple seam). Entering it loads a short, timed special dungeon (60–90 s) with a stronger theme and dense traps; finishing it grants a reward (full heal or +1 kill toward the quota), failing it costs HP and drops you back. Built on the same theme/hazard systems once phase 1 is stable.

## 12. Cost
A bigger schema and quips roughly double output tokens: about $0.0008 per look with Haiku, about $0.015 per visitor run. Still far inside the $10 ceiling (~650 full runs).

Page weight: post-processing code ~40 KB gzipped; textures ~1.5–3 MB per theme at 1k, loaded per level (only the current theme's set); fox ~160 KB; angel models should stay under 2 MB each (Draco/meshopt compressed).

## 13. Left to the builder
Exact prop art for each theme, blade/spike mesh design, the sealing animation, the stand-in's quip wording, tuning numbers (damage, speeds, timings) during play-testing within the ranges above, and how the minimap draws hazards.
