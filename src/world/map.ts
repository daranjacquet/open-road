import * as THREE from 'three';
import type { Physics } from '../core/physics';
import { createCity, type City } from './city';
import { TREE_STRIDE } from './vegetation-scatter';
import { corners } from './cityplan';
import { noiseFill, surfaceLookup, tileTexture } from './ground';
import { DRIFT, LIMIT, RACE, STUNT_PARK, WORLD_SIZE } from './layout';
import { drawOverview, type Overview } from './overview';
import { buildPlaces, placeMaterials } from './places';
import { createSecrets, type Secrets } from './secrets';
import { buildSites } from './sites';
import { buildCastle, buildHillTown } from './hilltown';
import { CASTLE, plateauReach, squareBounds, townReach } from './hilltown-plan';
import type { RoadLine } from './roadline';
import { buildRoads, HIGHWAY, roadMaterials } from './roads';
import { buildSigns } from './signs';
import { buildStages, type Stage } from './stages';
import { SurfaceMap } from './surface';
import { createTerrainCollider, createTerrainView, PAVE, paveRect, type Pavement, splatTexture } from './terrain';
import { createGrass } from './grass';
import type { Heightmap } from './heightmap';
import { buildTunnels, TUNNEL_ROOF, tunnelMaterials, tunnelsOf } from './tunnel';
import { buildTrack, trackMaterials, type BuiltTrack } from './track';
import { createVegetation } from './vegetation';
import { createNature } from './nature';
import { CITY_AREA } from './cityplan';
import { createWater } from './water';
import { worldFromData, type WorldData } from './worlddata';

export { DRIFT, LIMIT, RACE } from './layout';

/** Where a new game starts: downtown, by the bay. */
// On Sea avenue (its centre line), south of the square, facing the sea.
export const SPAWN = { x: 1758, y: 5, z: 1700, yaw: 0 };

export interface Location {
  name: string;
  x: number;
  /** Ground height at the spot (the car is dropped a little above it). */
  y: number;
  z: number;
  yaw: number;
  /** Going there puts the player in the aircraft's seat, on its spot. */
  aircraft?: boolean;
}

export interface GameMap {
  group: THREE.Group;
  tracks: BuiltTrack[];
  /** Timed rally stages (start and finish gantries on a road). */
  stages: Stage[];
  city: City;
  roads: RoadLine[];
  locations: Location[];
  /** Golden tokens hidden round the island. */
  secrets: Secrets;
  /** Where the aircraft waits: the start of runway 27, lined up. */
  planeSpot: Location;
  /** Airfield parking stands (aircraft parked there for show). */
  stands: { x: number; z: number; yaw: number }[];
  overview: Overview;
  /** Time spent building each part (ms), for the boot report. */
  buildTimes: Record<string, number>;
  /**
   * Ground height (terrain only, not bridges or buildings). Given a height `y` (what stands
   * there), inside a tunnel it is the tunnel's floor rather than the hillside above.
   */
  heightAt(x: number, z: number, y?: number): number;
  /** In a tunnel (the hillside's heightfield is not solid there). */
  inTunnel(x: number, y: number, z: number): boolean;
  /** Just under a tunnel's vault at (x, z), for something at height y in it; else Infinity. */
  roofAt(x: number, z: number, y: number): number;
  /** Per frame: terrain detail and culling, trees, traffic lights, knocked-over furniture, water. */
  update(seconds: number, camera: THREE.Camera, player: THREE.Vector3): void;
  isOutside(x: number, y: number, z: number): boolean;
  /** Under the lake surface. */
  inWater(x: number, y: number, z: number): boolean;
}

/**
 * Terrain, roads, city, circuits, places, forests and the lake, from the
 * world data computed by the worker (`loadWorldData`).
 */
export function createMap(physics: Physics, data: WorldData): GameMap {
  const times: Record<string, number> = {};
  for (const [k, v] of Object.entries(data.times)) times[`worker.${k}`] = v;
  let t = performance.now();
  const lap = (name: string): void => {
    const now = performance.now();
    times[name] = Math.round(now - t);
    t = now;
  };
  const group = new THREE.Group();
  group.name = 'map';

  const world = worldFromData(data);
  const { hm } = world;
  createTerrainCollider(physics, hm);
  const tunnels = tunnelsOf(world.roads);
  const terrain = createTerrainView(
    hm,
    splatTexture(hm, data.splat),
    tunnels.flatMap((t) => t.holes),
  );
  group.add(terrain.group);
  lap('terrain');

  const surface = new SurfaceMap(WORLD_SIZE, 2);
  const asphalt = tileTexture((g, s) => {
    noiseFill(g, s, [96, 98, 104], 24);
    g.strokeStyle = 'rgba(0,0,0,0.1)';
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.moveTo(Math.random() * s, 0);
      g.lineTo(Math.random() * s, s);
      g.stroke();
    }
  });
  const mats = trackMaterials(asphalt);
  const tracks = [RACE, DRIFT].map((def) => {
    const tr = buildTrack(physics, def, surface, mats);
    group.add(tr.group);
    return tr;
  });
  const city = createCity(physics, surface, data.city, world.roads, hm);
  group.add(city.group);
  lap('city');

  const roads = buildRoads(physics, world.roads, hm, surface, roadMaterials());
  group.add(roads.group);
  group.add(buildTunnels(physics, tunnels, tunnelMaterials(), world.roads));
  const placeMats = placeMaterials(asphalt);
  const places = buildPlaces(physics, hm, world.roads, surface, placeMats);
  group.add(places.group);
  const town = buildHillTown(physics, hm, world.roads, placeMats);
  group.add(town.group);
  const castle = buildCastle(physics, hm, world.roads);
  group.add(castle.group);
  town.footprints.push(...castle.footprints);
  town.spots.push(...castle.spots);
  const built = [...data.city.lots.map((l) => corners(l)), ...city.landmarks, ...places.footprints, ...town.footprints];
  const sites = buildSites(physics, hm, world.roads, surface, placeMats, built);
  group.add(sites.group);
  const secrets = createSecrets(sites.secrets);
  group.add(secrets.group);
  buildSigns(physics, hm, places.group);
  const stages = buildStages(physics, world.roads, places.group);
  lap('roads+places');

  // No tree in a building or a car park laid out after the trees were scattered.
  // Nor on a road, a runway, a car park or a track (the trees came from the world plan's raster,
  // which leaves the verges and whatever was laid out since): the street trees stand beside theirs.
  const bare = bareGround(surface, world.roads);
  const wild = new Float32Array(data.trees.length + town.olives.length);
  wild.set(data.trees);
  wild.set(town.olives, data.trees.length);
  const allTrees = Float32Array.from([...offBare(wild, bare), ...city.streetTrees]);
  const vegetation = createVegetation(physics, clearOf(allTrees, [...city.landmarks, ...places.footprints, ...town.footprints, ...sites.footprints], 2), (x, z) => hm.heightAt(x, z), bare);
  group.add(vegetation.group);
  // Rocks and plants (none in town, nor on the castle's knoll).
  const nature = createNature(physics, hm, data.splat, world.roads, (x, z) => {
    const c = CITY_AREA;
    return (x > c.x0 - 30 && x < c.x1 + 30 && z > c.z0 - 30 && z < c.z1 + 30) || townReach(x, z) < 1.12 || plateauReach(CASTLE, x, z) < 1.1 || bare(x, z, 3);
  });
  group.add(nature.group);
  // The paved ground, painted by the terrain: the downtown floor and Montalto's square in slabs,
  // the forecourts, car parks and the port.
  const pavements: Pavement[] = [paveRect(data.city.floor.rect, PAVE.slabs), paveRect(squareBounds(), PAVE.slabs), ...town.pavements, ...places.pavements, ...sites.pavements];
  terrain.pave(pavements);
  // Grass in relief, none in a building or on paved ground laid out after it was painted.
  const paveCorners = pavements.map((p): [number, number][] => {
    const c = Math.cos(p.yaw ?? 0);
    const sn = Math.sin(p.yaw ?? 0);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => [p.x + a * p.hw * c + b * p.hd * sn, p.z - a * p.hw * sn + b * p.hd * c]);
  });
  const grass = createGrass(
    hm,
    clearGrass(hm, data.grass, [...city.landmarks, ...places.footprints, ...town.footprints, ...town.paved, ...sites.footprints, ...paveCorners], 3),
    terrain.heightTexture,
    terrain.macroNoise,
  );
  group.add(grass.group);
  const water = createWater({ heights: terrain.heightTexture, cell: hm.cell, half: hm.half, verts: hm.verts });
  group.add(water.mesh);
  lap('trees');
  physics.surfaceAt = surfaceLookup(surface);
  const overview = drawOverview(hm, world.roads, data.overview, tracks, {
    footprints: [...built, ...sites.footprints],
    paved: [data.city.floor.rect, ...sites.paved],
  });
  lap('overview');

  const road = (id: string): RoadLine => world.roads.find((r) => r.def.id === id)!;
  /** On a road `s` m from its start, in the right-hand lane (the slow lane of a highway), heading along it. */
  const onRoad = (name: string, id: string, s0: number): Location => {
    const r = road(id);
    // The flattest spot within 80 m (a car left on a slope rolls away).
    let s = s0;
    for (let d = -80; d <= 80; d += r.ds) {
      const q = s0 + d;
      if (!r.closed && (q < 10 || q > r.length - 10)) continue;
      if (Math.abs(r.slope(r.wrap(Math.round(q / r.ds)))) < Math.abs(r.slope(r.wrap(Math.round(s / r.ds)))) - 1e-3) s = q;
    }
    const p = r.at(s);
    const i = r.wrap(Math.round(s / r.ds));
    const off = (r.def.lanes ?? 1) >= 2 ? -(HIGHWAY.shoulder - HIGHWAY.lane / 2) : -r.def.width / 4;
    return { name, ...p, x: p.x + r.leftX(i) * off, z: p.z + r.leftZ(i) * off };
  };
  /** The spot of a road nearest to (x, z), heading along it. */
  const nearRoad = (name: string, id: string, x: number, z: number): Location => {
    const r = road(id);
    return { name, ...r.at(r.nearest(x, z).i * r.ds) };
  };
  const spot = (name: string): Location => places.spots.find((p) => p.name === name)!;
  const locations: Location[] = [
    { name: 'Downtown', ...SPAWN },
    { name: 'Grand Prix circuit', y: RACE.y ?? 0, ...tracks[0]!.line.at(-30) },
    { name: 'Drift circuit', y: DRIFT.y ?? 0, ...tracks[1]!.line.at(-24) },
    onRoad('Island highway', 'ring', 40),
    onRoad('Mountain road', 'mountain', 40),
    onRoad('North coast road', 'coast-north', 200),
    onRoad('South coast road', 'coast-south', 200),
    nearRoad('Islet bridge', 'islet', 2900, -800),
    spot('Touge summit'),
    spot('Mountain village'),
    spot('Fishing harbour'),
    spot('Fishing village'),
    spot('Farming village'),
    spot('Castelvecchio'),
    spot('Pineta'),
    ...town.spots,
    spot('Petrol station'),
    spot('Airfield runway'),
    { ...spot('F-16'), name: 'Fly the F-16 (runway 27)', aircraft: true },
    spot('Farm'),
    { name: 'Stunt park', x: STUNT_PARK.x, y: STUNT_PARK.y, z: STUNT_PARK.z, yaw: 0 },
    spot('Quarry'),
    ...sites.spots,
    ...stages.map((s) => {
      // On the road 60 m before the start gantry, facing it.
      const i = Math.max(0, s.startI - Math.round(60 / s.line.ds));
      return { name: s.name, ...s.line.at(i * s.line.ds) };
    }),
  ];

  // Small things only worth drawing from nearby (their instanced meshes span the whole city, so the
  // frustum alone never culls them, not even in the shadow map).
  const cullers: { obj: THREE.Object3D; rect: [number, number, number, number]; max: number }[] = [
    { obj: city.details, rect: city.bounds, max: 700 },
  ];
  // Poles that stand in something fixed would be shoved over at the first step: one step to fill
  // the scene queries, then each is checked, set upright and put to sleep (or removed).
  physics.world.step();
  const fallen = city.furniture.settle(physics) + roads.furniture.settle(physics);
  if (fallen) console.info(`[map] ${fallen} poles stood in something and were removed`);
  const camPos = new THREE.Vector3();
  return {
    group,
    tracks,
    stages,
    city,
    roads: world.roads,
    locations,
    secrets,
    planeSpot: spot('F-16'),
    stands: places.stands,
    overview,
    buildTimes: times,
    heightAt: (x, z, y) => {
      if (y !== undefined) {
        for (const t of tunnels) {
          const f = t.floor(x, y, z);
          if (f !== null) return f;
        }
      }
      return hm.heightAt(x, z);
    },
    inTunnel: (x, y, z) => tunnels.some((t) => t.inside(x, y, z)),
    roofAt: (x, z, y) => {
      for (const t of tunnels) {
        const f = t.floor(x, y, z);
        if (f !== null) return f + TUNNEL_ROOF;
      }
      return Infinity;
    },
    update(seconds, camera, player) {
      camera.getWorldPosition(camPos);
      for (const c of cullers) {
        const dx = Math.max(c.rect[0] - camPos.x, 0, camPos.x - c.rect[2]);
        const dz = Math.max(c.rect[1] - camPos.z, 0, camPos.z - c.rect[3]);
        c.obj.visible = dx * dx + dz * dz < c.max * c.max;
      }
      terrain.update(camera);
      places.update(camPos);
      sites.view(camPos);
      sites.update(seconds);
      secrets.update(seconds);
      vegetation.update(camPos, player, seconds);
      nature.update(camPos, player);
      grass.update(seconds, camera, player);
      water.update(seconds);
      city.update(seconds);
      city.furniture.update();
      roads.furniture.update();
    },
    isOutside(x, y, z) {
      return Math.abs(x) > LIMIT || Math.abs(z) > LIMIT || y < -40;
    },
    inWater: (x, y, z) => water.isUnder(x, y, z),
  };
}

/**
 * Ground nothing grows on, on the surface map's 2 m grid: every paved or dirt area laid out on it
 * (runways, aprons, car parks, tracks, quarries) and every road with its shoulders. The test says
 * whether any of it lies within `r` m of (x, z).
 */
function bareGround(surface: SurfaceMap, roads: RoadLine[]): (x: number, z: number, r: number) => boolean {
  const { n, res, size } = surface;
  const grid = Uint8Array.from(surface.data, (c) => (c ? 1 : 0));
  const cellOf = (v: number): number => Math.floor((v + size / 2) / res);
  for (const road of roads) {
    const reach = road.def.width / 2 + 1.6;
    const k = Math.ceil(reach / res);
    const step = Math.max(1, Math.floor(res / road.ds));
    for (let i = 0; i < road.n; i += step) {
      const ci = cellOf(road.x[i]!);
      const cj = cellOf(road.z[i]!);
      for (let a = -k; a <= k; a++) {
        for (let b = -k; b <= k; b++) {
          if (a * a + b * b > (k + 0.5) ** 2) continue;
          const ii = ci + a;
          const jj = cj + b;
          if (ii >= 0 && jj >= 0 && ii < n && jj < n) grid[jj * n + ii] = 1;
        }
      }
    }
  }
  return (x, z, r) => {
    const k = Math.ceil(r / res);
    const ci = cellOf(x);
    const cj = cellOf(z);
    for (let a = -k; a <= k; a++) {
      for (let b = -k; b <= k; b++) {
        const ii = ci + a;
        const jj = cj + b;
        if (ii >= 0 && jj >= 0 && ii < n && jj < n && grid[jj * n + ii]) return true;
      }
    }
    return false;
  };
}

/** The trees (packed) whose trunk is not within 3.5 m of bare ground. */
function offBare(trees: Float32Array, bare: (x: number, z: number, r: number) => boolean): number[] {
  const keep: number[] = [];
  for (let t = 0; t < trees.length; t += TREE_STRIDE) if (!bare(trees[t]!, trees[t + 2]!, 3.5)) for (let q = 0; q < TREE_STRIDE; q++) keep.push(trees[t + q]!);
  return keep;
}

/** The trees (packed, TREE_STRIDE floats each) not within `margin` of any of these convex footprints. */
/** The grass density with every footprint's box (grown by `margin`) cleared. */
function clearGrass(hm: Heightmap, density: Uint8Array, footprints: [number, number][][], margin: number): Uint8Array {
  for (const f of footprints) {
    const xs = f.map((p) => p[0]);
    const zs = f.map((p) => p[1]);
    const ix0 = Math.max(0, Math.floor((Math.min(...xs) - margin + hm.half) / hm.cell));
    const ix1 = Math.min(hm.n, Math.ceil((Math.max(...xs) + margin + hm.half) / hm.cell));
    const iz0 = Math.max(0, Math.floor((Math.min(...zs) - margin + hm.half) / hm.cell));
    const iz1 = Math.min(hm.n, Math.ceil((Math.max(...zs) + margin + hm.half) / hm.cell));
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) density[hm.index(ix, iz)] = 0;
  }
  return density;
}

function clearOf(trees: Float32Array, footprints: [number, number][][], margin: number): Float32Array {
  const boxes = footprints.map((f) => {
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (const [x, z] of f) {
      x0 = Math.min(x0, x);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      z1 = Math.max(z1, z);
    }
    return { f, x0: x0 - margin, z0: z0 - margin, x1: x1 + margin, z1: z1 + margin };
  });
  // Inside a convex polygon grown by margin: on the inner side of (or within margin of) every edge.
  const inside = (f: [number, number][], x: number, z: number): boolean => {
    let sign = 0;
    for (let k = 0; k < f.length; k++) {
      const [ax, az] = f[k]!;
      const [bx, bz] = f[(k + 1) % f.length]!;
      const ex = bx - ax;
      const ez = bz - az;
      const len = Math.hypot(ex, ez) || 1;
      const cross = (ex * (z - az) - ez * (x - ax)) / len;
      if (!sign) sign = Math.sign(cross) || 1;
      if (cross * sign < -margin) return false;
    }
    return true;
  };
  const keep: number[] = [];
  for (let t = 0; t < trees.length; t += TREE_STRIDE) {
    const x = trees[t]!;
    const z = trees[t + 2]!;
    const hit = boxes.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && inside(b.f, x, z));
    if (!hit) for (let q = 0; q < TREE_STRIDE; q++) keep.push(trees[t + q]!);
  }
  return Float32Array.from(keep);
}
