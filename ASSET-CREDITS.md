# Asset credits

- **Poly Haven textures**, all CC0 (https://polyhaven.com/license). 1k diffuse, normal (GL) and roughness maps, re-encoded smaller by `tools/fetch_textures.sh` into `public/assets/textures/<theme>/`; each level loads only its own theme's set.
  - Crypt floor: **Monastery Stone Floor** by Amal Kumar. https://polyhaven.com/a/monastery_stone_floor
  - Crypt walls: **Castle Wall Slates** by Rob Tuytel. https://polyhaven.com/a/castle_wall_slates
  - Flooded Halls floor: **Mossy Cobblestone** by Sơn Nguyễn. https://polyhaven.com/a/mossy_cobblestone
  - Flooded Halls walls: **Mossy Brick** by Amal Kumar. https://polyhaven.com/a/mossy_brick
  - Checkered Void walls: **White Plaster 02** by Rob Tuytel (the plan named `white_plaster`, which Poly Haven doesn't have; this is the nearest match). https://polyhaven.com/a/white_plaster_02 — the Void's checker floor is drawn in code.
  - Foundry floor: **Metal Plate** by Rob Tuytel. https://polyhaven.com/a/metal_plate
  - Foundry walls: **Rusty Metal 02** by Rob Tuytel. https://polyhaven.com/a/rusty_metal_02 (the plan had these two the other way round; the diamond tread plate reads as a floor)
  - `public/assets/cc0/monastery-floor.jpg` (Monastery Stone Floor, the earlier single texture) is no longer loaded by the game.
- **Kenney, Modular Dungeon Kit 2.0**, CC0. Kept in `public/assets/cc0/kenney/` for the planned stairs and multi-floor stage; not loaded by the current build. License: `public/assets/cc0/kenney/License.txt`.
  https://kenney.nl/assets/modular-dungeon-kit
- **The Observer** (`public/assets/observer.glb`, the eye on the landing page) was modelled for this site in Blender from `tools/build_observer.py`.
- **Angels, fox and health pickup** are procedural three.js meshes written for this site (`src/play/enemies.js`). The original Unity prefabs are lost; the designs follow the author's description of them.
- **Game design, personas and enemy rules** come from the God's Eye Unity project by Tanmay Desai: https://github.com/TADebugs/Gods_Eye
