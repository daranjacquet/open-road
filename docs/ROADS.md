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

## Temporary during the review

- The old grid city (left from the pre-island map) is still built, buried in the mountains east of
  the touge (a tower shows above a hill): it goes when the new city is built on the bay in the next
  round, `twinTower()` called unchanged.
- Places other than the mountain village were moved with the island, not redesigned yet.
