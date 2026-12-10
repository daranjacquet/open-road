# Quality pass (December 2026): photo textures, scanned models, post-processing

Realistic style, CC0 assets only (Poly Haven, ambientCG), for recent computers.

## Pipeline

- `scripts/assets.json`: the textures and models used. `node scripts/fetch-polyhaven.mjs` downloads
  them raw into `art/polyhaven/` (not committed; the `acg_*` grass textures come from ambientCG by
  hand: Grass001, Grass004, Grass006 1K-JPG, Color and NormalGL copied as diff.jpg and nor.jpg).
- `node scripts/build-polyhaven.mjs [id]`: textures to 1024 px WebP (`public/assets/tex/`); models to
  GLB (`public/assets/models/`): leaves rebuilt as one card per leaf and thinned to a budget, sprigs
  thinned whole, wood and rocks simplified (meshoptimizer), WebP textures.
- `blender -b -P scripts/impostors.py -- <ids>`: tree impostors, 8 views of the full-detail scan
  (`art/impostors/`), then `node scripts/build-impostors.mjs` to WebP in `public/assets/impostors/`
  and `src/world/impostors.gen.ts`.

## Done

- Post-processing (`src/render/post.ts`): MSAA scene target, GTAO from depth (half res), bloom only
  on lights brighter than the sky (night lamps), light grade, OutputPass. Graphics > Effects toggle.
  The target is rebuilt on resize (resizing it in place left the framebuffer incomplete: black).
- Shadows 4096 px out to about 110 m.
- Terrain: 8 photo layers in an array texture (two grasses from ambientCG, forest floor, mud, sand,
  rock triplanar, field soil, paving), anti-tiling double sampling, normal maps.
- Roads: photo asphalt grain and relief; Montalto in real cobblestones.
- Buildings: facades drawn over photo plaster, brick and concrete (`drawPhoto`, soft light under a
  tint); roofs in photo clay tiles and slates; stone walls and the castle in photo stone.
- Trees (`vegetation.ts`): scanned firs, pines, jacaranda, gnarled island trees, small tree as
  impostors (8 views, sun-facing shadows), full models for the broadleaves within 45 m; understory of
  saplings and shrubs; woods denser (8 m scatter); Montalto's olives are the island trees.
- Rocks and plants (`nature.ts`): scanned boulders, mossy rock sets, stones, stumps, logs, ferns,
  nettles, shrubs by habitat, refilled round the camera, colliders for the big rocks.

- Traffic (`src/game/traffic.ts`): the player's three cars, simplified for traffic by
  `node scripts/build-traffic.mjs` (wheels hung on the axles from the car configs, joined by
  material, about 6k to 11k triangles), repainted car by car with instance colours (the supercar's
  paint is in its specular colour map: used as a mask), lamp textures lit at night. Box cars stand
  in until the models are in. Each shape draws only up to its highest slot in use.
- Street lamps: domed heads with a glowing diffuser (city and mountain roads); Poly Haven lanterns
  (`street_lamp_01`, preloaded by `src/render/models.ts`) along the old towns' paved streets, knocked
  over like the other lamps, those standing in a wall removed when the world settles.
- Montalto's cypresses: lumpy spindles (lathe with jittered clumps) with a leafy normal map.
- City street trees: scanned broadleaves through the vegetation (impostors far, models near).
- Performance (pane at pixel ratio 2, 951 x 1081): about 5.5 ms per frame without effects, 8 to 12 ms
  with them; about 5.5 million triangles in view, mostly tree impostors.

## Still to do

- `street_lamp_02` (a wall lantern) is built but not placed (it needs the facades' positions).
- Load time: about 14 s to a playable world in the production build (app's pane), of which about
  6 s generating the terrain in the worker (that step is unchanged by this pass); caching the
  generated world would cut it.
- The twin towers stay as they are (skyscrapers.ts and `twinTower()` are not to be changed).
