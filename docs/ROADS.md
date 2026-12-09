# Roads rework (December 2026)

The user's verdict on the first island roads: placed on the map rather than part of it, edges you
fall through, the underside visible, angular corners, grades that change in straight lines and
kinks, a touge on bridges instead of hugging the mountain, abrupt highway junctions, houses in the
road. The agreed method: **roads first, the relief follows them**, every change of height smooth.

## Order of work (this round: roads only, then the user reviews)

1. Island scaled up by 4/3 (8192 m world, LIMIT ~3990): longer roads; places translated, not resized.
2. Natural relief: thermal erosion, then a blur so no planar scree faces or creases remain.
3. Road engine:
   - horizontal: planned roads smoothed with a minimum radius (hairpins have their own minimum);
   - vertical: grade limit and smoothing iterated (rounded vertical curves, no kinks), checked by
     a grade-change test;
   - earthworks: cut and fill are rounded (hyperbolic toe, smooth-min where they meet the
     hillside), never planes; a light blur off the asphalt;
   - the mesh: asphalt + gravel shoulders + skirts down into the ground (no see-through, no gap at
     the edges), shoulders in the collider; the ground under it sunk a little.
4. Network: ring highway with tangent slip roads (no right-angle junctions on it), a long coastal
   road, a Japanese-style touge on the mountain flanks (no bridges, rock cut uphill, rails downhill),
   mountain road, tunnel road, two rally stages, summit trail, spurs, and an organic city street
   plan on the bay (curved boulevards, radial avenues from a plaza, an old town, no plain grid).
5. Textures: asphalt (aggregate, wear, patches), gravel, dirt, verges painted into the terrain.
6. Checks (tests): edge continuity, grade change, radii, teleports clear of barriers, houses clear
   of roads and steep ground.

## Where it stands (end of the roads round)

Done: 1-4 (roads, relief, engine, network), the asphalt material (world-space grain, patchwork of
surfacing, repairs, gravel verges that go to grass), the checks in `tests/worldgen.test.ts`
("road quality": grade change over 20 m, minimum radius, edges meeting the ground; plus the flat
pads, junction steps, poke-through and tunnel tests), and the mountain village's houses kept off
the roads and off steep ground.

Engine notes learnt on the way:
- a sample's earthworks extend along the road at the road's own grade (flat, they left the ground
  of a steep road up to 1 m under the asphalt: the "placed on top" look);
- floors (decks over water, flat areas) are hard and ramps reach them in time; the smoothing works
  over a slightly lifted deck floor so it rounds onto it;
- waypoints the planned path doubles back through make spikes or overlapping legs: put waypoints
  where the road passes anyway, or leave the planner free between ends;
- hairpins tighter than `plan.hairpin` are opened by splaying their legs apart (pushing the apex
  forward would sharpen them).

## Second review (junctions, touge, roundabout, lamps)

- Touge: all of it on the main massif, from the mountain road's end up the east face, along the
  ridge below the summit (about 370 m), down the north face in switchbacks to the highway; the
  highway's north-west corner moved north, off the massif's flank. The tunnel's north exit runs
  level along the hillside into the touge (`merge`, `drawn` legs: points followed as drawn).
- Tunnel: the crumple zones' rays ignore the hillside's heightfield in the tunnel, as the chassis
  does (they wrecked the car at the portals); no tree in a tunnel mouth. Tested by driving a car
  with its crumple zones through both ways.
- Junctions: corner fillets stop at a road's end and skip narrow wedges; a road carrying on from
  another's end gets a round joint; a road's verges and skirts fold away on the asphalt it runs
  into; concrete retaining walls where a verge stands over a drop or at the foot of a cliff
  (slip roads beside the highway), instead of green skirt walls and gaps.
- Earthworks between roads at different heights: road beds exact; only a road that overlaps
  another's bed cuts into it.
- The central square is a real roundabout (`island`): kerbed, paved apron, raised mound, an
  obelisk in a flower bed, a ring of trees, splitter islands and give-way lines at each entry.
- Every lamp post can be knocked over: the road lamps are sleeping bodies like the city's, their
  foot clear of the ground's collider (touching a slope woke them and tipped them over), never on
  another road.
- `NO_ROADS`: circles round the two towers of the buried old downtown that stand out of the
  massif; a planned route is pushed round them locally (`keepOut`). A check in the game: a ball
  at car height along every road meets no fixed collider but the highway's central barrier.

## Third review (fork at the tunnel exit, city west gate, dirt tracks)

- A `merge` road keeps beside the road it forks from: its profile stays at that road's height
  while their edges are close, then parts at no more than an embankment's slope (a band rounded
  and reachable within its grade); left level, the ground between them ended in a wall. Its
  ribbon stops at the other road's asphalt edge (no lines or verge painted on it). The tunnel
  exit's bend was opened so the two close in steadily.
- Carving: the extra sink under a bent junction surface only where it really bends (5 cm, not
  the 1.5 cm offset that keeps a joining road under the other); past a road's end the slab goes
  on at the drawn surface's grade (flat, it dug into the road a fork runs onto).
- West gate: a second, smaller roundabout where the south coast road, the west avenue and the
  waterfront meet (three road ends in one point made a sharp corner and a spill of asphalt); a
  small ring has flowers and trees but no obelisk. Corner fillets end on the ring's real edge
  (a ring curves away from its tangent: they stood out as fins).
- Dirt tracks: their loose edges go under the ground, which banks up a few centimetres beside
  them, and the ground round them is dusty; no ribbon lying on the grass.

## Fourth review (slip roads, a touge for drifting, longer rally stages)

- Slip roads (`edge`) get the same treatment as a `merge` fork, at both ends: their profile
  keeps to the highway's height while their edges are close (the reference height interpolated
  between the stretches beside it), and their ribbon stops at the highway's asphalt; no wall stub
  or skirt in the gore.
- Relief: the massifs have spurs and gullies (a warped spoke pattern, deepest halfway up, none on
  the last slopes down to the lowlands nor over the tunnel's south portal, `FOLD_FREE`). A road
  following the contours now winds round them instead of running straight along a smooth flank.
- Planner: `meander` puts bends into every straight longer than about 110 m (alternate sides,
  eased in and out, smaller where the slope across is steep or another stretch is near);
  `untangle` cuts the short loops where a line crosses itself; `relax` pushes apart stretches
  that come close further along (hairpin legs), and keeps the line as it was only where that
  would move it far (a local blend, not the whole road). Hairpin waypoints: a leg sets off in
  line with the one before, and the clearance to the line already laid shrinks to nothing at a
  waypoint where the road turns back.
- Laid roads are no-go for the planner except a tunnel deep underground (the hillside over it is
  free); the ground over the buried towers is no-go too (no more knots pushed round them).
- Touge (village to highway over the pass): 10.3 km, about 105 corners under 70 m radius, 18
  hairpins, no straight over about 120 m. A stack of seven legs on the north-east face, the ridge
  west over the pass, then the hairpins down the north face. The tunnel's tail joins it from the
  south, square and climbing steadily; the summit trail leaves it from a straight leg on the
  ridge.
- Rally stages: longer, with `meander` and more waypoints through the hills. Foothills about
  3.8 km (rerouted north so it never crosses the tunnel road), Forest about 4.5 km and 57 corners; no straight over about 100 m.

## Fourth review (junctions, villages, physics cost)

- Level crossings: a road that meets an earlier one away from its ends (`RoadLine.crossings`) is
  pinned to the other road's surface across its width plus 3 m, with a ramp out of it, never a
  bridge there; its verges fold on the other road's asphalt and its lamps and rails stop. A
  highway or slip road is never crossed on the level (the village access takes an interchange).
  The check (`tests/worldgen.test.ts`, "where roads meet"): any meeting away from the ends is
  level (under 5 cm) or at least 5 m apart.
- `drawnHead`: the first legs kept as drawn (the tunnel road forks off the mountain road square);
  `drawn` the same at the tail (airport, circuit access). The Grand Prix circuit's wall has a gate
  where its access road comes in (`TrackDef.gate`).
- Villages: their streets are roads (`fishing-high-street` on from the harbour road,
  `fishing-cross-street`, `farming-village` off the island highway, `farming-lane`, `farm-track`
  to the farmyard), with the church on a corner of the square and houses lining both sides.
- Physics: barriers, circuit walls and tunnel walls/walkways/roof collide as chords (one box per
  straight-enough run, `chords.ts`) instead of a box per sample; the step went from about 1 ms to
  0.4 ms. Ribbons, barriers and metro track are merged per 500 m cell and material (draw calls
  about a third). Street furniture that would start inside another collider is hidden at load
  (`settle`), so nothing falls over by itself.
- Spawns: a teleport lands on whatever collider is under the spot (`surfaceBelow`), road spots
  pick the flattest place within 80 m, and the handbrake holds the car after a teleport or a
  respawn until the driver accelerates or brakes.

## Fifth review (interchanges as in real life, test area removed)

- Every road meeting the ring highway (`ramps` on its def) takes a **diamond interchange with two
  roundabouts**, built by `interchange()` in worldgen.ts (`INTERCHANGE`: roundabouts of 24 m
  radius, 7 m ring, 7 m slip roads, 7.2 m clearance):
  - one roundabout each side of the highway, square across from each other, both held level
    (`RoadDef.level`) with the bridge between them;
  - over the highway (`overpass`: a bridge across, piers in the central reserve) where it runs on
    the level or in a cutting; under it (`beneath`: the highway crosses on a bridge) where it is on
    an embankment, so the roundabouts stay near the ground;
  - four slip roads, right-hand traffic: an 80 m deceleration or acceleration lane beside the
    carriageway, then a swing out clear of its earthworks and a climb (or drop) at 6% (8% where
    the highway itself climbs), long enough to reach the roundabout; each comes onto it square;
  - the road leaves its roundabout square, on the side it goes (a drawn road gets a radial first
    leg, a planned one the heading of its baked route).
- Neighbouring interchanges never overlap: the stretch of highway each slip road takes is claimed
  (`Claim`), and a later one is cut short and steeper (9%). Two roads meeting the highway close
  together on opposite sides share one interchange (`via`): the islet road leaves the village
  interchange's far roundabout, the farming village road the west one's.
- The planned routes are unchanged (`routes.baked.ts` is not rebaked: the planner is chaotic, a
  tiny change cascades through the network). The planner still sees each road as it was (the old
  ramp loop and first legs, kept in a `legacy` network of ghost lines that is never built).
- Roundabout islands on raised rings: the levelled middle stays well inside the kerb.
- The old test area (crash wall, barriers, pillars, ramps, speed bumps, crates, barrels, cones,
  tyres: `props.ts`) is gone; the stunt park and its two target cars stay.
- Checked in the game: a car driven by a script takes the exit, the roundabout, the bridge, the
  other roundabout and the entry back onto the highway on the mountain, village, west and north
  avenue interchanges, and passes under the highway at the airport one, never leaving the asphalt.

## Temporary during the review

- (Done in phase 3: the old grid city is gone, the city is built on the bay, see docs/ISLAND.md.)
- Places other than the mountain village were moved with the island, not redesigned yet.
