# Asset credits

- **Poly Haven textures**, all CC0 (https://polyhaven.com/license). 1k diffuse, normal (GL) and roughness maps, re-encoded smaller by `tools/fetch_textures.sh` into `public/assets/textures/<theme>/`; each level loads only its own theme's set.
  - Crypt floor: **Monastery Stone Floor** by Amal Kumar. https://polyhaven.com/a/monastery_stone_floor
  - Crypt walls: **Castle Wall Slates** by Rob Tuytel. https://polyhaven.com/a/castle_wall_slates
  - Flooded Halls floor: **Mossy Cobblestone** by Sơn Nguyễn. https://polyhaven.com/a/mossy_cobblestone
  - Flooded Halls walls: **Mossy Brick** by Amal Kumar. https://polyhaven.com/a/mossy_brick
  - Checkered Void walls: **White Plaster 02** by Rob Tuytel (the plan named `white_plaster`, which Poly Haven doesn't have; this is the nearest match). https://polyhaven.com/a/white_plaster_02 — the Void's checker floor is drawn in code.
  - Foundry floor: **Metal Plate** by Rob Tuytel. https://polyhaven.com/a/metal_plate
  - Foundry walls: **Rusty Metal 02** by Rob Tuytel. https://polyhaven.com/a/rusty_metal_02 (the plan had these two the other way round; the diamond tread plate reads as a floor)
- **Poly Haven models**, all CC0 (https://polyhaven.com/license). 1k glTF, maps re-encoded to 512 px by `tools/fetch_props.sh` into `public/assets/props/<id>/`; set dressing in room corners, and each level loads only its own theme's models (about 1 MB a theme, 2.4 MB in all). Tints are applied in code.
  - Crypt (pale stone bust on a plinth) and Checkered Void (white bust): **Marble Bust 01** by Rico Cilliers. https://polyhaven.com/a/marble_bust_01
  - Crypt urns: **Antique Ceramic Vase 01** by James Ray Cock (tinted down to stone). https://polyhaven.com/a/antique_ceramic_vase_01
  - Flooded Halls: **Wine Barrel 01** by James Ray Cock. https://polyhaven.com/a/wine_barrel_01
  - Flooded Halls and Foundry: **Wooden Crate 02** by James Ray Cock and Jurita Burger. https://polyhaven.com/a/wooden_crate_02
  - Flooded Halls: **Wooden Bucket 01** by James Ray Cock. https://polyhaven.com/a/wooden_bucket_01
  - Foundry drums and braziers: **Barrel 03** by Serhii Khromov (tinted warm, like heated iron). https://polyhaven.com/a/barrel_03
  - Candles, plinths, the anvil, brazier coals, torch sconces and light shafts are drawn in code (`src/play/render.js`).
- **Kenney, Modular Dungeon Kit 2.0**, CC0. Kept in `public/assets/cc0/kenney/` for the planned stairs and multi-floor stage; not loaded by the current build. License: `public/assets/cc0/kenney/License.txt`.
  https://kenney.nl/assets/modular-dungeon-kit
- **The Observer** (`public/assets/observer.glb`, the eye on the landing page) was modelled for this site in Blender from `tools/build_observer.py`.
- **Fox** (`public/assets/models/fox.glb`, Khronos glTF-Sample-Assets, Models/Fox): model by PixelMannen, CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/); rigging and animation by tomkranis, CC-BY 4.0 (https://creativecommons.org/licenses/by/4.0/); glTF conversion by @AsoboStudio and @scurest, CC-BY 4.0. Tinted white in code. https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox
- **Angels** (`public/assets/models/angel.glb`) were modelled for this site in Blender from `tools/build_angel.py` (procedural sculpt, baked AO, two hand poses as shape keys, a wing-flap action). `src/play/enemies.js` keeps a procedural three.js angel as the fallback while the model loads. The original Unity prefabs are lost; the designs follow the author's description of them.
- **Health pickup** is a procedural three.js mesh written for this site (`src/play/enemies.js`).
- **Game design, personas and enemy rules** come from the God's Eye Unity project by Tanmay Desai: https://github.com/TADebugs/Gods_Eye
