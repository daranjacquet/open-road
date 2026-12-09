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
| Ring highway | ~400 m inland all around | 2 x 2 lanes, viaducts, junctions |

## Systems (approved)

Day/night cycle, weather (rain = wet grip, mountain fog), road traffic, timed events with
records, and a settings panel for traffic density, weather and time of day.

## Phases

1. Island terrain, coast, sea, smooth relief, new layout data.
2. Ring highway, mountain roads (touge, rally, trails), tunnel, suspension bridge.
3. City (hilly, non-grid) with the twin towers; villages.
4. Airport, port, beach/marina/lighthouse, dam, quarry/mine, base, farms/wind, stunt park, secrets.
5. Textures and visual quality (ground, water, vegetation), view distance, performance.
6. Day/night, weather, traffic, timed events, settings.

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
