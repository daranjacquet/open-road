# The island (map remake, December 2026)

Working plan for the new world. Branch `island`; merged into `main` once the island is playable
(terrain, roads, city, airport). Coordinates: x east, z south (the in-game map draws -z up = north).

## Size and relief

- World square 6144 m (`WORLD_SIZE`), terrain cell 4 m (1536 cells). Sea level 0.
- The island: a closed, smoothed coastline (`COAST` in `island.ts`), about 5 x 5 km, plus an islet
  off the east coast. Signed distance to the coast is computed once on a 16 m grid.
- Relief rules (the request: "changements de hauteur linéaires et pas brusques"):
  - no small bumps: the shortest noise wavelength on open land is ~250 m;
  - slopes rise and fall gradually (smoothstep profiles, long wavelengths), the mountains are
    shaped by a few hand-placed massifs with low-frequency ridges, then blurred;
  - coasts: sandy beaches (gentle) or low bluffs, a shallow shelf, then deep water.
- Central massif: main summit ~520 m north-west of centre, second peak east, a saddle between
  them (the touge pass), a reservoir in a high valley to the north-east, held by a dam.

## Places (all approved by the user)

| Place | Where (approx.) | Notes |
|---|---|---|
| City | south-east, around the bay (x 500..2000, z 500..1850) | flat downtown on the bay, hills behind (SF-like), several street grids at angles + curved hillside roads + boulevards, park, elevated metro viaduct. Twin towers kept (`twinTower()` untouched). |
| Commercial port | bay west shore (~800, 1750) | containers, gantry cranes, ships, warehouses |
| Beach + marina + lighthouse | bay east shore (~1700, 1950), cape (~2400, 1500) | boardwalk, sailboats, huts |
| Suspension bridge + islet | east coast (~2420, -500) to islet (x 2550..2900, z -900..-100) | abandoned military base on the islet (hangars, bunkers, old runway, wrecks) |
| Airport | north-west plain, runway along x at z ~ -1750 | long runway, terminal with jet bridges, control tower, hangars; F-16 start |
| Fishing village | north coast (~300, -2450) | harbour, boats |
| Mountain village | east slopes on the touge road | |
| Farming village, farms, wind farm | west plains and western hills | fields, barns, silos, turbines on the crests |
| Dam + reservoir | north-east valley | road on the crest |
| Touge pass | over the saddle | hairpins, guardrails, lanterns, shrine and viewpoint at the top, timed both ways |
| Rally stages | west forest slopes (gravel), south foothills (mixed) | timed |
| Off-road | quarry/mine in the north-west foothills, backcountry trails | |
| Quarry and mine | north-west foothills | terraced pit, machines, mine tunnels |
| Tunnel | cross-island road under the ridge | long, lit |
| Stunt park | east plain | ramps, loop, half-pipe, container jump, targets |
| Circuits | Grand Prix (south-west plain), drift (near the port) | kept from the old map |
| Secrets | everywhere | caves, wrecks, hidden viewpoints, collectibles |
| Ring highway | ~400 m inland all around | 2 x 2 lanes, viaducts, diamond interchanges with two roundabouts (see docs/ROADS.md) |

## Systems (approved)

Day/night cycle, weather (rain = wet grip, mountain fog), road traffic, timed events with
records, and a settings panel for traffic density, weather and time of day.

## Phases

1. Island terrain, coast, sea, smooth relief, new layout data.
2. Ring highway, mountain roads (touge, rally, trails), tunnel, suspension bridge.
3. City (hilly, non-grid) with the twin towers; villages.
4. Airport, port, beach/marina/lighthouse, dam, quarry/mine, base, farms/wind, stunt park, secrets (done, see below).
5. Textures and visual quality (ground, water, vegetation), view distance, performance (done, see below).
6. Day/night, weather, traffic, timed events, settings (done, see below).

## How the roads are laid out

Mountain and country roads are not drawn by hand: `src/world/routeplan.ts` finds them over the
terrain between a few waypoints, like a road builder would. It is an A* search over (position,
heading) on a 10–12 m grid, 32 directions, with a grade limit per road, a cost for turning (long
traverses, few hairpins), no crossing of other roads or circuits, and a square approach where a
road meets another. Sharp turns are opened into teardrop hairpins of a given radius, and a leg
whose switchbacks stack too tightly is laid again.

Planning takes ~2 s, so the result is baked into `src/world/routes.baked.ts`. After changing the
terrain (`island.ts`), the pads or a planned road, run `npm run bake:routes`; the test
`tests/routes-baked.test.ts` fails while the bake is stale.

Network in the mountains: the village road (east plain → mountain village), the mountain road
(highway north of the city → mountain village), the touge (village → hairpins up the east face →
pass on the summit ridge → north face → reservoir → dam → north highway), the summit 4x4 trail
(west, past the quarry, to the summit itself). The tunnel will be added in phase 2 as its own
road under the ridge.

## Phase 3: the city (first pass, December 2026)

- The old grid city (buried in the massif since the island remake) is gone. The city on the bay is
  laid out by `src/world/cityplan.ts` in the world worker over the street plan of the roads round,
  and built by `src/world/city.ts`.
- Lots along every city street, facing it, with a pavement in front (3.5 m from the asphalt edge);
  then blocks filled in behind the street fronts, square to the nearest street. Districts by
  street: downtown (the paved floor: high-rises up to ~165 m near the centre, the tallest ones can
  come down), midtown (4-9 storeys, shops on the ground floor), the old town (narrow terraced
  houses, 3-5 storeys), the suburbs on the hills (houses with tiled roofs), warehouses at the port.
  The waterfront's sea side stays open.
- Landmarks first, on free sites of the downtown floor: the twin towers (`twinTower()` called
  unchanged, offset like the real ones across a plaza), the landmark tower, the plaza with its
  fountain, the three-level car park.
- Street trees on the pavements; no forest in `CITY_AREA` (`paint.ts`).
- Checks: `tests/city.test.ts` (landmarks on the floor, every building clear of the roads, dry and
  inside the city, no two in the same place). `PREVIEW_CITY=1` draws the lots on the island preview.
- Second pass (same day):
  - Villages (`places.ts`): the fishing village on the cape and the farming village in the west,
    each a church on the corner of its square, where two real streets cross (roads in `layout.ts`,
    joined to the network), lined with houses facing them; barns on the farming village's outer
    streets, a gravel lane and a farm track out to the farmyard.
  - Pavements: city streets (`isCityStreet`) get a granite kerb and 3.2 m of concrete slabs instead
    of a gravel and grass verge (`street` material, `URBAN` define in `asphaltDetail`).
  - The downtown floor's slabs are drawn by the terrain shader (`uPaved`), not a plane over it
    (which lost to the terrain where the pad is a few millimetres high).
  - Traffic lights where a street ends on another (not a roundabout, a slip road or the highway):
    one per approach, through road and side street taking turns; lamps staggered along every
    street, none within 14 m of another road.
  - The elevated metro (`metro.ts`): a viaduct along the waterfront's sea side, piers clear of the
    roads, three stations (side platforms, canopies, stair towers), a three-car train shuttling end
    to end and stopping at each station.
  - The map draws the downtown floor, every building's footprint and the villages.
- Still to do: the port's warehouses (one fits on its pad), a park, the metro on the map. `NO_ROADS`
  (the old towers' circles) still shapes the baked touge; drop it with the next touge rework.

## Phase 4: the places (December 2026)

Built in `src/world/sites.ts` (static batches, one mesh per material; colliders merged where a run
of boxes would do) on the pads of `layout.ts`, with their roads in `layout.ts` (baked).

- Port: concrete quays on the pad's sea sides with bollards, three gantry cranes, a container ship
  moored along the south quay, a container yard (one collider per row of stacks), two warehouses;
  the port road down from the waterfront.
- Beach: parasols, towels, loungers and lifeguard towers along the sand east of the city; a car park
  terrace at the beach road's end with beach huts below it.
- Marina: moved onto the low shore east of the beach (its old pad was a pit 15 m below the land,
  cut off from the sea); quays south and east, five pontoons with gangways, finger piers, sailing
  and motor boats, the harbour office. The marina road leaves the lighthouse road, which carries
  the waterfront on along the cliffs to the lighthouse.
- Lighthouse: banded tower, gallery, lantern and a turning beam, the keeper's house.
- Dam: a concrete wall along the reservoir's north shore (the valley there only drops about 8 m),
  a road between parapets on its crest, a spillway, the valve house.
- Islet base: fenced, a gate where the road comes in (guard hut), corner watchtowers, an airstrip
  with its markings, two arched hangars open to it (drivable into), control tower, barracks, fuel
  tanks, a radar dome and a turning antenna, a helipad, the apron.
- Wind farm: ten turbines on the north-western crests (picked by how far a spot stands above its
  surroundings, clear of roads, pads and the runway's approaches), rotors turning.
- Stunt park: the pad paved; a mega ramp (deck 22 m up, an S-curve down, a curved kicker), a jump
  over two buses, three curved kickers (1, 2 and 3.2 m), a banked half-circle turn, floodlights.
  Kickers are arcs (the car pitches up as it climbs). In the air a key already held at takeoff no
  longer turns the car until pressed again: flat out over a jump used to flip it (W tips the nose).
- Secrets: twelve golden tokens (beach, marina pontoon, lighthouse, below the dam, a hangar, the
  mega ramp's and the bus jump's flights, quarry, summit trail, tunnel, farm, runway end); drive
  through one to find it (toast, count kept in localStorage by name).
- Teleports: Port, Beach, Marina, Lighthouse, Dam, Islet base, Wind farm, Mega ramp (all checked:
  the car lands still, undamaged).
- The summit viewpoint on the touge is a terrace at road height on the crest (it lay on a 10 %
  slope, its parapet in the air); trees inside any building or car park footprint are left out.

## Phase 5: visual quality (December 2026)

- Tone mapping: Khronos PBR Neutral at exposure 0.46 instead of ACES at 0.6 (ACES washed the sky
  out to white and the grass to pale grey; the neutral curve keeps hues, highlights still roll off).
- Grass in relief (`src/world/grass.ts`): tufts on a grid that follows the camera, two rings (0.5 m
  spacing, six blades of three segments, out to 20 m; 1.15 m, four wider single-triangle blades,
  out to 55 m), placed, coloured and swayed in the vertex shader. Each tuft belongs to a world cell
  (it stays put as the camera moves), stands on the terrain's own triangles (the collider's split),
  grows where `GroundCover.grass` (baked in the worker: no bare ground, dirt, sand, fields, steep
  slopes, summits or city, thinner under trees, faded off road edges) says so, and shrinks into the
  ground at the ring's edge. Its colour is the terrain's grass colour at the root (same macro
  noise). Tufts behind the camera are skipped before any texture read; the grass lies flat within
  2 m of the player's car. Building and car park footprints laid out later are cleared on load.
- Water (`water.ts`): the standard material with the depth of the bed below read from the terrain
  heights: turquoise and clear in the shallows, deep blue offshore, surf bands running up the beach
  and a wet line at the edge, three ripple layers turned against each other from a texture of 22
  short-crested waves (four long ones made stripes converging on the horizon), flattened with
  distance (no sparkle).
- Trees (`vegetation.ts`): firs of five tiers with ragged, drooping rims, broadleaves of four
  lumpy leaf masses and a branch, vertex colours from dark underneath to light on top, a sway in the
  wind growing towards the crown; far models of 10 to 16 triangles. Drawn out to 2.4 km (was 1.9).
- Cost: render time per view (dev build, 951 x 1081 at pixel ratio 1.5) about the
  same as before (1.3 to 3.3 ms), 120 fps in the meadow with the grass (display cap), CPU 3 ms a
  frame.

## New places (December 2026, after phase 5)

The south and north were too empty: more to explore and more roads to drive, never straight.

- Montalto, a hill town (`hilltown-plan.ts`, `hilltown.ts`): a hill with a plateau added to the
  relief (`HILLS` in island.ts; the baked routes stay as they were, the planner never went there),
  streets laid out on it in the town's own frame (u along the plateau, w across): the corso from
  the west gate to the east gate, the wall streets forking off it inside each gate, six cross lanes
  between them, two inner streets; stone setts (`RoadDef.setts`), 6 to 8 m wide (drivable). Street
  ends snap to the nearest street (`RoadDef.snap`). Terraced houses along both sides of every street
  and rows behind them, stone bases on the slope; the square (paved, the terrain too), church, bell
  tower, fountain, town hall and tower; walls with a fortified gate wherever a road comes in;
  vineyards in rows on the south flank, olive groves, cypresses along the road up; no woods on the
  upper flanks.
- Roads to it (planned, after every other road so nothing else moved): from the foothills rally's
  interchange (`via`), to the south coast road, to the Grand Prix circuit road, to the coast road
  by the city.
- North-east: a castle knoll (second entry of `HILLS`) with the ruined castle (broken curtain wall,
  round towers, keep), the hamlet of Castelvecchio, the castle road from a new highway interchange
  through the hamlet to the village road, a lane up to the castle.
- North: the hamlet of Pineta, its road from the touge's interchange (`via`) on to the north coast.
- Level crossings meet at the very crossing point (between two samples), and the fades back onto
  close crossings never reach the next one (the town's streets cross every 40 m).
- Bridge piers never stand on a road below; the one in a highway's central reserve runs along the
  highway (a slanted bridge turned it across a carriageway).
- The metro's piers are kept clear of street trees, forest and grass.

## Phase 6: day and night, weather, traffic, events (December 2026)

- `src/world/environment.ts`: the time of day moves the sun (east at 6, south at noon, west at
  18, a little above the horizon at both), its colour warms low down; at night the light comes
  from the moon, stars come out under clear skies, street lamps and shop windows glow and a share
  of the city's and Montalto's windows are lit (`render/glow.ts`: emissive window maps tiling
  slower than the facades). Sky light and exposure follow the daylight.
- Weather (clear, cloudy, rain, fog), eased in over a few seconds: the sky's clouds and a grey
  veil over it, sunlight, fog (much closer in fog and rain), mountain fog thickening above 200 m,
  rain streaks round the camera (GPU), roads soaking in about a minute (darker, glossy, puddles;
  `ROAD_WET`) and drying in a few, grip falling with it (`Physics.wetness`, `WET_LOSS`: wet asphalt
  about 0.72 of dry).
- Headlights: a spot light ahead of the player's car at night, in rain and in fog (always in the
  scene, dark by day: a light that came and went would recompile every shader).
- Traffic (`src/game/traffic.ts`): up to 44 cars round the player on the highway (two lanes each
  way, the fast lane quicker) and the paved roads (not the stages, old towns' streets, slip roads
  or tracks), right-hand traffic, slowing for bends (2.6 m/s² sideways), keeping their distance,
  braking for the player or a wreck ahead; they appear 220 to 700 m away and go beyond 820 m. Three
  low-poly shapes, instanced (nine draw calls), lamps lit at night. Within 150 m they get a
  kinematic body; one the player is about to hit becomes a dynamic wreck (pushed, spun), cleared
  later. No measurable cost per physics step.
- Timed events: the Montalto hillclimb and the Castle climb join the stages; the garage's Records
  folder lists the current car's best on every circuit and stage (their starts are under Go to).
- Settings (garage, World): time of day, clock running and day length, weather, traffic; saved
  (`open-road:world`).
