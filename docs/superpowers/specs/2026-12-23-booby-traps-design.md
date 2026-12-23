# Hidden booby traps — design

Approved by Tanmay on 2026-12-23 ("Yes, build them"). This adds to the forks/traps/themes spec (`2026-12-22-forks-traps-themes-design.md`) and doesn't replace it.

## Why

The visible traps (lava, spikes, saws, moving floor, dropping tiles) are live but rarely met early. Nothing in the game surprises the player. Tanmay wants traps that spring unexpectedly, each followed by a funny taunt from the narrator. That fits the game's idea: GOD builds the dungeon against you, and Lucifer mocks your choices.

## Goals

- Hidden traps with **no tell before the first time they fire**. Each one is followed at once by a Lucifer taunt specific to that trap, and sometimes a gloat from GOD.
- Visible traps are met more often from level 1.
- The game stays fair and never leaves the player stuck.

## Non-goals and anti-goals

- No instant death. A trap may never lead to an unwinnable state: never stuck, the way up always reachable.
- No trap in front of the real way up, or on the cell next to it.
- Lucifer's voice rules stay: questions only, ≤ 14 words, one quip per 6 s. A trap taunt jumps the 6 s gap, because the taunt is the punchline.
- No new downloads. The art is procedural and uses the current theme's materials.

## The five traps

| id | Trigger | Effect | Lucifer taunts (≥ 3 per trap, questions, ≤ 14 words) |
|---|---|---|---|
| `trapdoor` | stepping onto the trap cell's centre area (≤ 0.9 m) | A floor panel swings down. The player falls, takes 15 HP (goes through `applyDamage`, so the Covenant spare applies) and respawns at the nearest safe door cell of that block. The panel closes again after 3 s and stays a visible hatch after that. | "Did you think the floor owed you anything?", … |
| `darts` | pressure plate (a cell) | A click, then after 0.25 s darts fly from slits in one wall across the cell: 6 HP if the player is still in the dart lane. The player can dodge by moving on. Re-arms after 4 s, and from then on the slits are visible. | "Was that click not polite enough?", … |
| `spring` | stepping onto the cell | Launches the player 2.5 m back the way they came, with a small hop: horizontal push through the same wall-safe push path as the saw knockback, plus a vertical impulse. No damage. | "Going somewhere?", … |
| `decoy_up` | reaching a green light that looks exactly like the way up | It turns red and wakes one angel nearby (within alive limits: if the red limit is full it wakes a white one, if both are full only the taunt plays). The decoy then fades away. Only placed when the real way up already exists somewhere else on the level and is reachable. | "Did the green light look honest to you?", … |
| `ceiling_drop` | passing the trigger cell in a corridor | A ceiling slab crashes down 1 cell behind the player and seals the way back (it uses the existing seal visuals and logic). Only placed where the corridor's far end leads on (`hasWayForward`) and the way up isn't behind it. It never falls onto the player. | "Not planning to go back, were you?", … |

GOD's red intent line gloats about one time in three, for example "GOD — It was always that tile." This uses the existing red-line slot.

## Placement

- **Number:** levels 1–2 get 1 booby trap per level. Levels 3–4 get up to 2. Level 5 and up get up to 3, scaling with `hazardLevelFor`.
- **Where:** rooms (not the start room's centre or the spawn cell) and corridors (not the first or last cell, and never on a cell that already has a visible hazard). Never on or next to the way-up cell, never on a door cell, and never on a prop blocker.
- **When:** placed when GOD builds the space. The stand-in decides; the live model may ask for one per look through an optional `booby` field ({ type, where: route id | 'room' }), which the client validates and repairs or drops.
- **Theme fit:** any theme can get any booby trap. The Void prefers `decoy_up` and `spring`. The Foundry prefers `darts` and `ceiling_drop`.

## Fairness

- **Hidden until first fired:** before it fires, a booby trap looks exactly like the floor, wall or ceiling around it.
- **Learning a kind:** after a kind has fired once in a run, every later trap of that kind gets a faint tell: a hairline seam around a hatch, wall slits, a slightly raised spring tile, a decoy light with a slight flicker, or a cracked ceiling. Tracked in `run.boobySeen`.
- **One fire each:** each trap fires once. Darts re-arm but are visible after the first fire.
- **Events:** `booby` {type} goes in the event log and drives the habits/quips. A `booby_*` quip key is added for each trap.

## Visible trap frequency

- **Stand-in GOD:** on levels 1–4, every two-road fork traps exactly one road. Levels 1–2 keep the rule that the way-up road is never trapped; if that leaves no open road, no trap is placed. From level 5 the current rules apply.

## Constraints

- **Pure rules:** placement and trigger logic live in a pure module (no three.js, no DOM) with node tests. The art goes in the hazard-art layer and is disposed per level.
- **Shared code paths:** respawn, push and damage use the existing paths (`respawnPoint`-style safe cell, wall-safe push, `applyDamage`).
- **Level timing:** a level change cancels pending trap timers through `levelEpoch`/`scheduleForLevel`, so nothing fires on the next level.
- **Hidden roads stay hidden:** GOD's-eye capture and the minimap must not reveal an unfired booby trap.
- **Frame rate:** a long frame (dt 0.05) can't skip a trigger. Use the same swept-segment approach as the tile and saw checks.

## Left to the builder

The exact geometry and animation of each trap, the rest of the taunt lines (Lucifer's existing deadpan tone, original wording), and the exact tell visuals.
