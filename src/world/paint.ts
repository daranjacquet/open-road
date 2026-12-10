/**
 * Ground cover, computed once per terrain vertex: where forests grow, where the ground is dirt,
 * sand or fields. Pure (no three.js): the terrain shader reads it as a texture, the tree scatter
 * and the tyre grip read the same numbers.
 */
import { CITY_AREA } from './cityplan';
import { CASTLE, plateauReach, townReach } from './hilltown-plan';
import type { Heightmap } from './heightmap';
import type { RoadLine } from './roadline';
import { DRIFT, PADS, padDistance, PLACES, RACE, RESERVOIR, reservoirDistance, WATER_LEVEL } from './layout';
import { fbm, sampledField, smoothstep } from './noise';
import { TrackLine } from './track';

/** The city's built-up area (no forest there: the streets and parks get their own trees). */
const CITY = CITY_AREA;

/** How much forest (0..1) the land at (x, z) carries, before roads and buildings are cut out. */
export function forestDensity(x: number, z: number, h: number, ny: number, n = fbm(x / 380, z / 380, 3, 101) * 0.5 + 0.5): number {
  // Lowland copses, woods on the hills, forest on the mountain slopes thinning out to the high
  // meadows and the bare summit; none on the beaches.
  const hills = smoothstep(15, 55, h) * 0.62;
  const slopes = smoothstep(70, 140, h) * (1 - smoothstep(330, 440, h)) * 0.9;
  const west = smoothstep(-1250, -1700, x) * 0.95 * (1 - smoothstep(330, 440, h));
  let base = Math.max(0.24, hills, slopes, west) * smoothstep(4, 9, h);
  const cx = Math.max(CITY.x0 - x, 0, x - CITY.x1);
  const cz = Math.max(CITY.z0 - z, 0, z - CITY.z1);
  base *= smoothstep(0, 120, Math.hypot(cx, cz));
  // Montalto's plateau is built over and its upper flanks farmed (vines, olives): the woods start
  // lower down.
  base *= smoothstep(1.9, 2.5, townReach(x, z));
  base *= smoothstep(1.1, 1.6, plateauReach(CASTLE, x, z));
  const d = base * smoothstep(0.38, 0.56, n + base * 0.3);
  return d * smoothstep(0.6, 0.78, ny);
}

/** Farmland: the centres of the patchworks of fields, and how far they reach (m). */
const FARMLAND: [number, number, number][] = [
  [PLACES.farm.x, PLACES.farm.z, 560],
  [PLACES.farmingVillage.x, PLACES.farmingVillage.z, 420],
  [1350, -1250, 520],
  // (Below Montalto's east flank: its hill took the fields that were here.)
  [120, 1600, 260],
];

export interface GroundCover {
  /** RGBA per terrain vertex: R dirt, G sand, B field crop hue (0 = none), A forest. */
  splat: Uint8Array;
  /** Per terrain vertex: 1 where nothing grows (buildings, circuits, water, roads). */
  bare: Uint8Array;
  /** Per terrain vertex: how thick the grass grows in relief (0..255; 0 on roads, sand, fields, rock). */
  grass: Uint8Array;
}

function hash2(a: number, b: number): number {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Paint the ground cover over the finished terrain. */
export function paintGround(hm: Heightmap, roadEdge: Float32Array, roads: readonly RoadLine[] = []): GroundCover {
  const v = hm.verts;
  const splat = new Uint8Array(v * v * 4);
  const bare = new Uint8Array(v * v);

  // Built areas and circuits: nothing grows there.
  const mark = (x0: number, z0: number, x1: number, z1: number, inside: (x: number, z: number) => boolean): void => {
    const ix0 = Math.max(0, Math.floor((x0 + hm.half) / hm.cell));
    const ix1 = Math.min(hm.n, Math.ceil((x1 + hm.half) / hm.cell));
    const iz0 = Math.max(0, Math.floor((z0 + hm.half) / hm.cell));
    const iz1 = Math.min(hm.n, Math.ceil((z1 + hm.half) / hm.cell));
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) if (inside(hm.coord(ix), hm.coord(iz))) bare[hm.index(ix, iz)] = 1;
    }
  };
  for (const p of PADS) {
    const m = 18;
    const b = p.rect ? [p.rect[0] - m, p.rect[1] - m, p.rect[2] + m, p.rect[3] + m] : [p.disc![0] - p.disc![2] - m, p.disc![1] - p.disc![2] - m, p.disc![0] + p.disc![2] + m, p.disc![1] + p.disc![2] + m];
    mark(b[0]!, b[1]!, b[2]!, b[3]!, (x, z) => padDistance(p, x, z) < m);
  }
  for (const def of [RACE, DRIFT]) {
    const line = new TrackLine(def);
    const r = def.width / 2 + def.runoff + 10;
    for (let i = 0; i < line.n; i += 3) {
      const cx = line.x[i]!;
      const cz = line.z[i]!;
      mark(cx - r, cz - r, cx + r, cz + r, (x, z) => (x - cx) ** 2 + (z - cz) ** 2 < r * r);
    }
  }

  const farm = PLACES.farm;
  const forestNoise = sampledField(hm.size, 16, (x, z) => fbm(x / 380, z / 380, 3, 101) * 0.5 + 0.5);
  for (let ix = 0; ix < v; ix++) {
    const x = hm.coord(ix);
    for (let iz = 0; iz < v; iz++) {
      const z = hm.coord(iz);
      const k = hm.index(ix, iz);
      const h = hm.heights[k]!;
      const o = k * 4;
      const edge = roadEdge[k]!;
      if (edge < 3) bare[k] = 1;
      // Sea: sand on the beaches and the shallow sea floor, nothing grows below the tide line.
      if (h < WATER_LEVEL + 0.8) bare[k] = 1;
      if (h < WATER_LEVEL + 3) splat[o + 1] = Math.round(255 * (1 - smoothstep(WATER_LEVEL + 1.6, WATER_LEVEL + 3, h)) * (1 - smoothstep(-14, -24, h)));
      // Reservoir: a gravel and sand shore.
      const dr = reservoirDistance(x, z);
      if (dr < 14) {
        bare[k] = 1;
        if (h < RESERVOIR.y + 2) splat[o + 1] = Math.max(splat[o + 1]!, Math.round(200 * (1 - smoothstep(RESERVOIR.y + 0.6, RESERVOIR.y + 2, h))));
      }
      // Quarry floor and walls: dirt and rubble.
      const dq = Math.hypot(x - PLACES.quarry.x, z - PLACES.quarry.z);
      if (dq < 175) {
        splat[o] = Math.round(255 * (1 - smoothstep(125, 170, dq)));
        if (dq < 160) bare[k] = 1;
      }
      // Farmland: a patchwork of plots around each farm, the edge decided plot by plot.
      for (const [fxc, fzc, reachMax] of FARMLAND) {
        const df = Math.hypot(x - fxc, z - fzc);
        if (df < 60 && fxc === farm.x) splat[o] = Math.max(splat[o]!, Math.round(255 * (1 - smoothstep(35, 60, df))));
        if (df < reachMax && df > 48 && edge > 4 && h > 3) {
          const fx = Math.floor((x + 37) / 92);
          const fz = Math.floor((z + 11) / 68);
          const pcx = fx * 92 - 37 + 46;
          const pcz = fz * 68 - 11 + 34;
          const reach = reachMax * 0.55 + reachMax * 0.45 * hash2(fx + 3, fz + 5);
          if (hash2(fx, fz) > 0.2 && Math.hypot(pcx - fxc, pcz - fzc) < reach) {
            splat[o + 2] = Math.round(255 * (0.15 + 0.85 * hash2(fz + 7, fx - 3)));
            bare[k] = 1;
          }
        }
      }
      // Forest floor where the trees will be.
      if (!bare[k]) {
        const gx = hm.get(ix - 1, iz) - hm.get(ix + 1, iz);
        const gz = hm.get(ix, iz - 1) - hm.get(ix, iz + 1);
        const ny = (2 * hm.cell) / Math.sqrt(gx * gx + gz * gz + 4 * hm.cell * hm.cell);
        const d = forestDensity(x, z, h, ny, forestNoise(x, z)) * smoothstep(3, 9, edge);
        splat[o + 3] = Math.round(255 * Math.min(1, d * 1.3));
      }
    }
  }
  // Beside a dirt road the ground is dusty too, fading into the grass: the track wears into the
  // ground rather than lying on it.
  for (const road of roads) {
    const hw = road.def.width / 2;
    const reach = hw + 4;
    for (let i = 0; i < road.n; i += 2) {
      const f = i / Math.max(1, road.n - 1);
      let surf = road.def.surface ?? 'asphalt';
      for (const [from, kind] of road.def.sections ?? []) if (f >= from) surf = kind;
      if (surf !== 'gravel') continue;
      const x = road.x[i]!;
      const z = road.z[i]!;
      const ix0 = Math.max(0, Math.floor((x - reach + hm.half) / hm.cell));
      const ix1 = Math.min(hm.n, Math.ceil((x + reach + hm.half) / hm.cell));
      const iz0 = Math.max(0, Math.floor((z - reach + hm.half) / hm.cell));
      const iz1 = Math.min(hm.n, Math.ceil((z + reach + hm.half) / hm.cell));
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const lat = Math.abs((hm.coord(ix) - x) * road.leftX(i) + (hm.coord(iz) - z) * road.leftZ(i));
          const along = Math.abs((hm.coord(ix) - x) * road.tx[i]! + (hm.coord(iz) - z) * road.tz[i]!);
          if (along > 2.5 || lat > reach) continue;
          const k = hm.index(ix, iz);
          const d = Math.round(230 * (1 - smoothstep(hw - 0.5, reach, lat)));
          if (d > splat[k * 4]!) splat[k * 4] = d;
          bare[k] = 1;
        }
      }
    }
  }
  // Grass in relief: open meadows, thinning under the trees, on dusty ground and steep slopes, up
  // towards the summits and out of the city; none on roads, sand, fields or anything built.
  const grass = new Uint8Array(v * v);
  for (let ix = 1; ix < v - 1; ix++) {
    const x = hm.coord(ix);
    for (let iz = 1; iz < v - 1; iz++) {
      const k = hm.index(ix, iz);
      if (bare[k]) continue;
      const o = k * 4;
      if (splat[o + 2]! > 5) continue;
      const z = hm.coord(iz);
      const h = hm.heights[k]!;
      const gx = hm.get(ix - 1, iz) - hm.get(ix + 1, iz);
      const gz = hm.get(ix, iz - 1) - hm.get(ix, iz + 1);
      const ny = (2 * hm.cell) / Math.sqrt(gx * gx + gz * gz + 4 * hm.cell * hm.cell);
      const cx = Math.max(CITY.x0 - x, 0, x - CITY.x1);
      const cz = Math.max(CITY.z0 - z, 0, z - CITY.z1);
      const g =
        (1 - splat[o]! / 255) ** 2 *
        (1 - splat[o + 1]! / 255) *
        (1 - 0.75 * (splat[o + 3]! / 255)) *
        smoothstep(3, 6, roadEdge[k]!) *
        smoothstep(0.72, 0.84, ny) *
        (1 - smoothstep(380, 450, h)) *
        smoothstep(20, 80, Math.hypot(cx, cz));
      grass[k] = Math.round(255 * g);
    }
  }
  return { splat, bare, grass };
}
