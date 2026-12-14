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
  `node scripts/build-traffic.mjs` (body joined by material, about 8k to 13k triangles, the four
  wheels kept apart and tagged with where they hang at rest), repainted car by car with instance
  colours (the supercar's paint is in its specular colour map: used as a mask), lamp textures lit at
  night. The wheels roll with the car's speed (four instance matrices a car). Heading, side offset
  and slope are interpolated between the road's samples (no stepping in bends). Cars give way to
  cars crossing their path from another road (not on a bridge above), and at the end of a road carry
  on along the road it meets, or turn back at a dead end. Box cars stand in until the models are in.
  Each shape draws only up to its highest slot in use.
- Traffic damage: a traffic car about to be hit is swapped for a full car of the same model (crumple
  zones, dents, parts coming off, its paint), taken from a pool of stowed cars built in the background
  one a frame once the car models are in (2 saloons, a 4x4, a supercar). The swap costs under a
  millisecond; a full car only costs physics while it is a wreck. The wreck is put back in the pool
  when out of sight or after 90 s. With the pool empty, the wreck is the old box body.
- Vegetation: no trees, understory, plants or rocks on roads (stamped at half their width plus
  1.6 m) or on painted surfaces (runway, aprons, car parks, tracks); trees keep 3.5 m off them.
  Street trees on city pavements are left where they are.
- Street lamps: domed heads with a glowing diffuser (city and mountain roads); Poly Haven lanterns
  (`street_lamp_01`, preloaded by `src/render/models.ts`) along the old towns' paved streets, knocked
  over like the other lamps, those standing in a wall removed when the world settles.
- Montalto's cypresses: lumpy spindles (lathe with jittered clumps) with a leafy normal map.
- City street trees: scanned broadleaves through the vegetation (impostors far, models near).
- Second look (10 December 2026), after "the trees are buggy, far textures crawl, the sun blinds":
  - Near tree models: each leaf is now a card fitted to its UV box (least-squares affine fit, its own
    plane; the old nearest-corner method made twisted shards); wood simplified with its UVs kept
    (no more `simplifySloppy` smearing the bark); a single leaf of up to 100 triangles is still
    carded; budget 20k leaf and 6k wood triangles a tree. No roughness or metal map on the leaves
    (they read as silver mirrors).
  - Leaf and impostor alpha is scaled up with the mip level (`KEEP_COVERAGE`): far crowns no longer
    thin out and sparkle. Impostors tinted to match the near models.
  - Shimmer: the adaptive resolution no longer drops below one pixel per CSS pixel when it is the
    CPU (physics) that makes frames slow; on the GPU it first turns to the lite effects (no AO,
    2048 shadow map), then 0.85 and 0.75 at worst (`tests/quality.test.ts`). AO fades out from 60 to
    160 m; field furrows fade when finer than a pixel; the shadow map moves in whole texels of its
    own, in the light's view. Impostors only cast shadows within reach of the shadow map.
  - Sun: the sky is capped under the bloom threshold except on the sun's disc (the whole sky around
    it bloomed into a white blot); less mie haze.
  - Headlights: decay 0.6 (the road just ahead of the bumper was burnt white), and a ray ahead dims
    the beam when it meets something within 12 m.
- Third look (10 December 2026), "realistic models for everything, the port's ground is buggy":
  - Paved ground (squares, forecourts, car parks, the port) is painted by the terrain shader
    (`Pavement` in `terrain.ts`: slabs, asphalt, concrete in 6 m slabs with joints), not laid as
    decals 3 cm over it; the quays are photo concrete just under the pad.
  - Port (`containers.ts`, `cranes.ts`, `ships.ts`): ISO containers modelled (ribbed walls, frame,
    corner castings, doors with locking bars, grime, rust, invented lines' names), instanced, plain
    normal-mapped boxes beyond 150 m; ship-to-shore cranes (bogies, twin-girder boom, A-frame and
    stays, machinery house, trolley, cab, spreader, stair tower); a lofted container ship.
  - City (`facades.ts`): facades at 32 px/m with windows set back (normal map: reveals, sills,
    lintels, frames, mullions), reflective glass (roughness/metalness map), blinds and curtains;
    cornices and parapets, string courses over the shops, stone plinths in geometry.
  - Shopfronts: glazing set back between stone pilasters, frames, stallrisers, signs (generic
    trades), lit shelves inside; striped awnings with a scalloped valance in geometry.
  - Houses: plaster with louvred shutters, framed windows and stone sills, a stone plinth, a
    chimney; gabled or hipped roofs with painted fascias and barge boards; a panelled front door
    (six colours in one texture) with stone steps down to the ground and, over two storeys, a
    canopy. The storeys count from the highest ground, so the windows sit level with the door.
    Warehouses: profiled steel sheet in relief, roller doors, personnel doors, roof lights, a
    profiled sheet roof.
  - Mid-rise blocks: balconies on some brick (wrought-iron railings) and concrete (solid
    parapets) blocks, in front of the windows, on the faces with room in front (`clear` looks
    for other lots); blocks without shops get a glazed entrance (the lobby lit at night) with a
    canopy and steps. Roofs: gravel ballast, a stair and lift housing with a service door,
    air-conditioning units (louvred sides, fans on top), cedar water tanks with hoops on steel
    stands, all kept clear of the housing. About 250 000 more triangles in the city (75 000 before).
  - Villages and Montalto (`villageMaps`): old lime plaster worn to the stone in patches, windows
    in stone surrounds with glazing bars, louvred shutters (open or half closed), sills with rain
    streaks; stone footings, framed doors, chimneys, wrought-iron balconies, shops on Montalto's
    ground floors; whitewashed and stone houses get windows too. Montalto's square is painted by
    the terrain (stone flags) instead of a patchwork sheet over it.
  - Airfield: runway, taxiways and apron painted by the terrain (asphalt); barrel-roofed hangars in
    profiled sheet with closed gables and sliding leaves (one open, dark inside); a control tower
    (shaft, flared service floor, gallery, sloping glazed cab, radar mast) and its operations
    block; a glazed terminal with a canopy.
  - Container ship: welded plating with rust weeping (UVs on the lofted hull), the line's and the
    ship's names, forecastle and anchors fitted to the hull's lines, five stepped decks with
    walkways and railings, the bridge with wings, the funnel in the line's colours, a freefall
    lifeboat.
  - The plaster photo (`white_plaster_rough_01`) is olive grey: materials that use a photo whole
    take `tintedPhoto` (the photo's grain in the wanted hue), as the canvas facades always did.
  - Sun: the sky is scaled down above 1.6 (the disc 30) keeping its hue; mie 0.001, g 0.9. The
    glow round the sun was a white blot a third of the screen wide.
  - Metro: board-marked concrete photo on the deck, piers and caps (UVs kept through the merge).
    Stations: paved platforms with the yellow strip and a white edge line, a ribbed blue roof on
    steel cantilevers falling towards the track with lights under it (lit at night), glass
    windscreens, benches, the station's name hanging at both ends (after the nearest place: the
    port, downtown, the beach or the marina), glazed stair towers with the M and a lit door at the foot. The train: a
    livery with windows, seats behind them, double doors and the blue stripe; cab ends
    (windscreen, LED destination, lights) at both ends of the train, gangways between the cars;
    an underframe and bogies.
  - Stunt park (`stunt.ts`): the pad in the asphalt photo with the park's logo painted in the
    middle and tyre marks; ramps in painted tread plate with chevrons on the kickers' lips; the
    mega ramp's deck on a braced steel scaffold with its banner; two real buses (livery, front,
    back, wheels) for the bus jump, its run-up marked and lined with tyre stacks, a tyre wall
    past the landing; floodlight heads with lamps lit at night; two covered grandstands.
- Performance (pane at pixel ratio 2, 951 x 1081): about 5.5 ms per frame without effects, 8 to 12 ms
  with them; about 5.5 million triangles in view, mostly tree impostors.

## Still to do

- `street_lamp_02` (a wall lantern) is built but not placed (it needs the facades' positions).
- Load time: about 14 s to a playable world in the production build (app's pane), of which about
  6 s generating the terrain in the worker (that step is unchanged by this pass); caching the
  generated world would cut it.
- The twin towers stay as they are (skyscrapers.ts and `twinTower()` are not to be changed).
