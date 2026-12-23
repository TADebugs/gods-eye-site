# God's Eye, playable in the browser

**Live:** https://godseye.tanmaydesai.xyz · **Play:** https://godseye.tanmaydesai.xyz/play · **Unity source:** https://github.com/TADebugs/Gods_Eye

God's Eye is a Unity game where an AI is the architect and ruler of the dungeon. This site rebuilds its core idea for the browser, so anyone can meet it in a minute.

## What happens when you play

- You wake in one 9 m room. Nothing else exists.
- Every 20 seconds, and whenever you linger at a wall seam, **GOD looks**: the page captures two small frames (your first-person view and a camera above you) plus the level's state, and sends them to a vision model.
- GOD answers with a JSON plan: corridors and rooms to raise, exits to seal, angels to send, the torch and fog mood, and when the way up appears. The page validates every order against the grid before building it.
- **LUCIFER** sees the same frames but may only ask questions. His question appears as a subtitle.
- **The Covenant** keeps GOD fair: destroy enough of his enemies on a level (4 on level 1, one more per level, up to 8) or survive 3 minutes, and he must open the way up. He can never give it early, and he can never seal the last open exit.
- **Forks:** GOD can split the way into two roads (side by side or one hidden). Dither too long and he seals one for you; some rooms hold sleeping statues that wake when you walk in.
- **Traps** in corridors (lava, saws, spikes, moving floors, dropping tiles) and hidden **booby traps** (trapdoors, darts, springs, a decoy way up, a ceiling that drops behind you). When one springs, LUCIFER taunts you with a question.
- **Four themed dungeons**, one per level in turn: the Crypt, the Flooded Halls, the Checkered Void and the Foundry, each with its own textures, props, lighting and trap set. The cycle repeats harder.
- Climb as high as you can. When you die, the recap shows every look GOD took, what he saw, and what he decided.

## Controls

| | Keyboard and mouse | Touch |
|---|---|---|
| Move | W A S D or arrow keys (Q / E turn) | joystick (bottom left) |
| Look | click to capture the mouse, Esc to release (drag if the page can't lock) | drag |
| Jump | Space | JUMP |
| Strike | Enter, F, or click while captured | STRIKE |
| Bigger map | M | |

## Enemies

| | Damage | Behaviour |
|---|---|---|
| White angel | 2 HP | A weeping stone statue that hunts you; black claw marks when it hits |
| Red angel | 5 HP | Arrives disguised as a white angel. When it sees you it stops, lowers its hands and turns blood red, then freezes you for 3 s (the first one in a run also holds your gaze while it turns). After that, meeting its eyes freezes you again. Red claw marks and blurred vision when it hits |
| White fox | none | Flees; catch it within 60 s for a full heal, or it summons an angel |

The angels are one model built in Blender for this site (`tools/build_angel.py`), with two hand poses, a wing flap and baked ambient occlusion. Waiting angels stand frozen as statues and shudder awake.

## How it is built

- Vite + three.js, no framework. `play.html` is the game; `index.html` is the landing page.
- `api/god.ts`: a Vercel Function calling `anthropic/claude-haiku-5.5` through Vercel AI Gateway (OIDC auth, no keys in the repo) with a Zod-validated structured output. Rate limited per IP.
- `src/play/god.js`: if the model is unavailable or the run's live-look budget (20) is spent, a rule-based **stand-in GOD** with the same output shape takes over, and the HUD says so. A call gives up after 10 s (the function after 9 s, with no retries), and while the gateway fails the next 1, then 2, then 4 looks don't call it.
- `src/play/render.js` + `lightpool.js`: the light counts never change during play (a fixed torch pool and a 3-light accent pool that glows borrow from), and what comes and goes is compiled behind the intro, so nothing recompiles shaders mid-game. GOD's capture spreads over frames with an async pixel read.
- `src/play/quality.js`: auto graphics quality. Desktop starts on Medium (Low on a phone). A rolling monitor watches the whole run: two slow 3 s windows in a row lower the drawing resolution a rung (1.4, 1.2, 1.0, 0.85), and only at the lowest rung the post-processing level; a fast level gets one step back at the next climb. A choice made in HOW TO PLAY holds.
- `src/play/grid.js`: the level model (3 m cells, exits, collision, line of sight, BFS) and the Covenant checks.

Cost: about $0.0004 per look with Haiku, under one cent per visitor run.

## Credits

- **Angels:** modelled in Blender for this site (`tools/build_angel.py`, `public/assets/models/angel.glb`).
- **Fox:** the Khronos glTF sample Fox. Model by PixelMannen (CC0); rigging and animation by tomkranis (CC-BY 4.0); glTF conversion by AsoboStudio and scurest (CC-BY 4.0).
- **Textures and props:** Poly Haven (CC0).
- Full list with links: [ASSET-CREDITS.md](ASSET-CREDITS.md).

## Run locally

```bash
npm install
vercel env pull .env.local   # for live AI calls; without it the stand-in GOD plays
npm run dev
```

## What's not here yet

Stairs and climbable walls (multi-floor levels), timed mystery doors, and unloading far-away sections are planned. The Unity original had the same gap on unloading.
