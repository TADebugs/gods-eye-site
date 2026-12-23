# God's Eye, playable in the browser

**Live:** https://godseye.tanmaydesai.xyz · **Play:** https://godseye.tanmaydesai.xyz/play · **Unity source:** https://github.com/TADebugs/Gods_Eye

God's Eye is a Unity game where an AI is the architect and ruler of the dungeon. This site rebuilds its core idea for the browser, so anyone can meet it in a minute.

## What happens when you play

- You wake in one 9 m room. Nothing else exists.
- Every 20 seconds, and whenever you linger at a wall seam, **GOD looks**: the page captures two small frames (your first-person view and a camera above you) plus the level's state, and sends them to a vision model.
- GOD answers with a JSON plan: corridors and rooms to raise, exits to seal, angels to send, the torch and fog mood, and when the way up appears. The page validates every order against the grid before building it.
- **LUCIFER** sees the same frames but may only ask questions. His question appears as a subtitle.
- **The Covenant** keeps GOD fair: destroy enough of his enemies on a level (4 on level 1, one more per level, up to 8) or survive 3 minutes, and he must open the way up. He can never give it early, and he can never seal the last open exit.
- Climb as high as you can. When you die, the recap shows every look GOD took, what he saw, and what he decided.

## Enemies

| | Damage | Behaviour |
|---|---|---|
| White angel | 2 HP | Chases you, weeps into its hands |
| Red angel | 5 HP | Freezes you for 3 s if you meet its eyes |
| White fox | none | Flees; catch it within 60 s for a full heal, or it summons an angel |

## How it is built

- Vite + three.js, no framework. `play.html` is the game; `index.html` is the landing page.
- `api/god.ts`: a Vercel Function calling `anthropic/claude-haiku-5.5` through Vercel AI Gateway (OIDC auth, no keys in the repo) with a Zod-validated structured output. Rate limited per IP.
- `src/play/god.js`: if the model is unavailable or the run's live-look budget (20) is spent, a rule-based **stand-in GOD** with the same output shape takes over, and the HUD says so.
- `src/play/grid.js`: the level model (3 m cells, exits, collision, line of sight, BFS) and the Covenant checks.

Cost: about $0.0004 per look with Haiku, under one cent per visitor run.

## Run locally

```bash
npm install
vercel env pull .env.local   # for live AI calls; without it the stand-in GOD plays
npm run dev
```

## What's not here yet

Stairs and climbable walls (multi-floor levels), timed mystery doors, and unloading far-away sections are planned. The Unity original had the same gap on unloading.
