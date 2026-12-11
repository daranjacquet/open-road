/**
 * Builds the terrain from the world plan: relief, flat areas, circuits, lake, edge mountains, then
 * the roads carved in. Headless (no three.js rendering, no physics), deterministic.
 */
import { Heightmap } from './heightmap';
import { erode, naturalHeight, ShoreField } from './island';
import { CELL, CELLS, DRIFT, NO_ROADS, PADS, padDistance, padInset, RACE, RESERVOIR, reservoirDistance, ROADS, WATER_LEVEL, WORLD_SIZE, type Pad } from './layout';
import { smoothstep } from './noise';
import { carveRoads, ISLAND, RoadLine, type RoadDef } from './roadline';
import { reliefField, type Relief } from './blendermap';
import { BAKED_ROUTES } from './routes.baked';
import { planRoute, relax } from './routeplan';
import { TrackLine, type TrackDef } from './track';

/** Height of a road surface above a flat area (just above the asphalt and ground there). */
export const ROAD_ON_PAD = 0.03;

export interface World {
  hm: Heightmap;
  roads: RoadLine[];
  /** Per terrain vertex: distance to the nearest road edge (m, capped at 255). */
  roadEdge: Float32Array;
}

/** Blend the vertices around a shape towards a height: weight 1 inside, smooth falloff outside. */
function flatten(hm: Heightmap, x0: number, z0: number, x1: number, z1: number, weight: (x: number, z: number) => number, y: number): void {
  const ix0 = Math.max(0, Math.floor((x0 + hm.half) / hm.cell));
  const ix1 = Math.min(hm.n, Math.ceil((x1 + hm.half) / hm.cell));
  const iz0 = Math.max(0, Math.floor((z0 + hm.half) / hm.cell));
  const iz1 = Math.min(hm.n, Math.ceil((z1 + hm.half) / hm.cell));
  for (let ix = ix0; ix <= ix1; ix++) {
    const x = hm.coord(ix);
    for (let iz = iz0; iz <= iz1; iz++) {
      const w = weight(x, hm.coord(iz));
      if (w <= 0) continue;
      const k = hm.index(ix, iz);
      hm.heights[k] = hm.heights[k]! + (y - hm.heights[k]!) * w;
    }
  }
}

function padBounds(p: Pad): [number, number, number, number] {
  const f = p.falloff;
  if (p.rect) return [p.rect[0] - f, p.rect[1] - f, p.rect[2] + f, p.rect[3] + f];
  const [cx, cz, r] = p.disc!;
  return [cx - r - f, cz - r - f, cx + r + f, cz + r + f];
}

/** Keep a circuit, its run-off and walls flat at its height: max weight over discs along its line. */
function flattenTrack(hm: Heightmap, def: TrackDef): void {
  const line = new TrackLine(def);
  const r = def.width / 2 + def.runoff + 14;
  const fall = 110;
  const w = new Float32Array(hm.verts * hm.verts);
  let bx0 = Infinity;
  let bz0 = Infinity;
  let bx1 = -Infinity;
  let bz1 = -Infinity;
  // A disc every 12 m: the flat radius keeps a 14 m margin beyond the walls, more than the gaps.
  for (let i = 0; i < line.n; i += 6) {
    const cx = line.x[i]!;
    const cz = line.z[i]!;
    const reach = r + fall;
    const ix0 = Math.max(0, Math.floor((cx - reach + hm.half) / hm.cell));
    const ix1 = Math.min(hm.n, Math.ceil((cx + reach + hm.half) / hm.cell));
    const iz0 = Math.max(0, Math.floor((cz - reach + hm.half) / hm.cell));
    const iz1 = Math.min(hm.n, Math.ceil((cz + reach + hm.half) / hm.cell));
    bx0 = Math.min(bx0, ix0);
    bx1 = Math.max(bx1, ix1);
    bz0 = Math.min(bz0, iz0);
    bz1 = Math.max(bz1, iz1);
    for (let ix = ix0; ix <= ix1; ix++) {
      const dx = hm.coord(ix) - cx;
      for (let iz = iz0; iz <= iz1; iz++) {
        const dz = hm.coord(iz) - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 > reach * reach) continue;
        const v = d2 <= r * r ? 1 : 1 - smoothstep(r, reach, Math.sqrt(d2));
        const k = hm.index(ix, iz);
        if (v > w[k]!) w[k] = v;
      }
    }
  }
  for (let ix = bx0; ix <= bx1; ix++) {
    for (let iz = bz0; iz <= bz1; iz++) {
      const k = hm.index(ix, iz);
      hm.heights[k] = hm.heights[k]! + ((def.y ?? 0) - hm.heights[k]!) * w[k]!;
    }
  }
}

/**
 * After the roads: a road passing close to a circuit banks its verge up into the run-off, and that
 * ground then shows through the asphalt (only up close, where the terrain is drawn at full detail).
 * Level the track, its run-off and a margin back to the circuit's height, leaving the roads' own
 * ground (and a few metres round it) alone.
 */
function relevelTrack(hm: Heightmap, def: TrackDef, roads: RoadLine[]): void {
  const line = new TrackLine(def);
  const y = def.y ?? 0;
  const r = def.width / 2 + def.runoff + 3;
  const reach = r + 8;
  const near = roads.filter((q) => {
    for (let i = 0; i < line.n; i += 10) if (q.nearest(line.x[i]!, line.z[i]!).dist < reach + q.def.width / 2 + 20) return true;
    return false;
  });
  const w = new Map<number, number>();
  for (let i = 0; i < line.n; i += 3) {
    const cx = line.x[i]!;
    const cz = line.z[i]!;
    const ix0 = Math.max(0, Math.floor((cx - reach + hm.half) / hm.cell));
    const ix1 = Math.min(hm.n, Math.ceil((cx + reach + hm.half) / hm.cell));
    const iz0 = Math.max(0, Math.floor((cz - reach + hm.half) / hm.cell));
    const iz1 = Math.min(hm.n, Math.ceil((cz + reach + hm.half) / hm.cell));
    for (let ix = ix0; ix <= ix1; ix++) {
      const dx = hm.coord(ix) - cx;
      for (let iz = iz0; iz <= iz1; iz++) {
        const dz = hm.coord(iz) - cz;
        const d = Math.hypot(dx, dz);
        if (d > reach) continue;
        const v = 1 - smoothstep(r, reach, d);
        const k = hm.index(ix, iz);
        if (v > (w.get(k) ?? 0)) w.set(k, v);
      }
    }
  }
  for (const [k, v] of w) {
    const iz = k % hm.verts;
    const ix = (k - iz) / hm.verts;
    const x = hm.coord(ix);
    const z = hm.coord(iz);
    let keep = 1;
    for (const q of near) keep = Math.min(keep, smoothstep(q.def.width / 2 + 2, q.def.width / 2 + 6, q.nearest(x, z).dist));
    hm.heights[k] = hm.heights[k]! + (y - hm.heights[k]!) * v * keep;
  }
}

/**
 * The reservoir: a bowl below its surface, banks rising to just above it all round (gently, over
 * up to 140 m, so a low saddle becomes a natural-looking bank), except on the north side where the
 * dam closes the valley: there the bank is only the dam's width and the valley floor stays below.
 */
function shapeReservoir(hm: Heightmap): void {
  const R = RESERVOIR;
  const reach = Math.max(R.rx, R.rz) * 1.3 + 160;
  const ix0 = Math.max(0, Math.floor((R.x - reach + hm.half) / hm.cell));
  const ix1 = Math.min(hm.n, Math.ceil((R.x + reach + hm.half) / hm.cell));
  const iz0 = Math.max(0, Math.floor((R.z - reach + hm.half) / hm.cell));
  const iz1 = Math.min(hm.n, Math.ceil((R.z + reach + hm.half) / hm.cell));
  for (let ix = ix0; ix <= ix1; ix++) {
    const x = hm.coord(ix);
    for (let iz = iz0; iz <= iz1; iz++) {
      const z = hm.coord(iz);
      const d = reservoirDistance(x, z);
      const k = hm.index(ix, iz);
      const h = hm.heights[k]!;
      if (d < 0) {
        // The bed: down to 14 m deep in the middle, a shelf near the shore.
        const bed = R.y - 1.5 - 12.5 * smoothstep(0, 120, -d);
        hm.heights[k] = Math.min(h, bed + Math.max(0, d + 25) * 0.06);
        continue;
      }
      const dam = isDamSide(x, z);
      const bankWidth = dam ? 14 : 140;
      if (d > bankWidth) continue;
      const bank = R.y + 1.2 + d * (dam ? 0 : 0.04);
      const w = 1 - smoothstep(dam ? 8 : 20, bankWidth, d);
      if (h < bank) hm.heights[k] = h + (bank - h) * w;
    }
  }
}

/** The dam's side of the reservoir: the north shore, facing down the valley. */
export function isDamSide(x: number, z: number): boolean {
  const a = Math.atan2(z - RESERVOIR.z, x - RESERVOIR.x);
  return a < -1.0 && a > -2.2;
}

/**
 * What the route planner pays per metre on top of the distance: water and the reservoir are out of
 * bounds, built areas cost more, and so does running along an existing road; circuits and existing
 * roads cannot be crossed (a new road meets another at its ends only).
 */
function routeCost(roads: RoadLine[]): (x: number, z: number) => number {
  const C = 8;
  const n = Math.ceil(WORLD_SIZE / C);
  const half = WORLD_SIZE / 2;
  const cost = new Float32Array(n * n);
  const mark = (xs: Float64Array, zs: Float64Array, count: number, reach: number, value: number, under?: [number, number] | null, ds = 0): void => {
    const r = Math.ceil(reach / C);
    for (let i = 0; i < count; i += 2) {
      // Deep underground (more than 40 m in from a portal) a tunnel leaves the hillside free.
      if (under && Math.min(i - under[0], under[1] - i) * ds > 40) continue;
      const x = xs[i]!;
      const z = zs[i]!;
      const ci = Math.round((x + half) / C);
      const cj = Math.round((z + half) / C);
      for (let a = -r; a <= r; a++) {
        for (let b = -r; b <= r; b++) {
          const ii = ci + a;
          const jj = cj + b;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
          if (Math.hypot(ii * C - half - x, jj * C - half - z) > reach) continue;
          cost[ii * n + jj] = Math.max(cost[ii * n + jj]!, value);
        }
      }
    }
  };
  for (const r of roads) {
    mark(r.x, r.z, r.n, 32, 3, r.tunnel, r.ds);
    mark(r.x, r.z, r.n, r.def.width / 2 + 4, Infinity, r.tunnel, r.ds);
  }
  for (const def of [RACE, DRIFT]) {
    const t = new TrackLine(def);
    mark(t.x, t.z, t.n, def.width / 2 + def.runoff + 6, Infinity);
  }
  for (let i = 0; i < n; i++) {
    const x = i * C - half;
    for (let j = 0; j < n; j++) {
      const z = j * C - half;
      const k = i * n + j;
      if (cost[k] === Infinity) continue;
      if (reservoirDistance(x, z) < 12) {
        cost[k] = Infinity;
        continue;
      }
      // Where nothing is built (the ground over the buried towers), with room for the bank.
      if (NO_ROADS.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + 24)) {
        cost[k] = Infinity;
        continue;
      }
      for (const p of PADS) if (padDistance(p, x, z) === 0) cost[k] = cost[k]! + (p.natural ? 1 : 4);
    }
  }
  return (x, z) => {
    const i = Math.min(n - 1, Math.max(0, Math.round((x + half) / C)));
    const j = Math.min(n - 1, Math.max(0, Math.round((z + half) / C)));
    return cost[i * n + j]!;
  };
}

/**
 * The natural relief on an 8 m grid, its steepest faces eroded to scree slopes (no ground steeper
 * than about 27 degrees). The grid Blender's map starts from (`npm run map:source`).
 */
export function naturalRelief(size: number, shore: ShoreField = new ShoreField(size)): Relief {
  const step = 8;
  const n = Math.ceil(size / step) + 1;
  const half = size / 2;
  const v = new Float32Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) v[i * n + j] = naturalHeight(i * step - half, j * step - half, shore.at(i * step - half, j * step - half));
  erode(v, n, step, 0.4, 90);
  // Erosion leaves flat scree faces with sharp crests and toes: a few binomial blurs round them
  // (about 25 m), so every slope swells and eases out.
  blur(v, n, 4);
  return { n, step, heights: v };
}

/** An interchange's layout (m): roundabouts' centres out from the highway's centre line, their radius. */
/**
 * An interchange's layout (m): the roundabouts' radius and roadway, the slip roads' width, the
 * bridge's height over the highway, and the taper (biseau) at the slip roads' far end, where the
 * lane narrows into the highway (entry) or opens out of it (exit), as on a real motorway.
 */
export const INTERCHANGE = { radius: 24, ring: 7, ramp: 7, clearance: 7.2, taper: 75 } as const;

/** A stretch of the highway taken by a slip road beside it (sample indices, on one side). */
interface Claim {
  highway: RoadLine;
  side: number;
  from: number;
  to: number;
}

/** Whether samples a..b and c..d of a road overlap (round a loop too). */
function overlaps(road: RoadLine, a: number, b: number, c: number, d: number): boolean {
  if (!road.closed) return a <= d && c <= b;
  const n = road.n;
  for (const k of [-n, 0, n]) if (a + k <= d && c <= b + k) return true;
  return false;
}

/**
 * Where a road meeting the highway at `at` used to start (the far point of the one-sided loop that
 * stood there before the interchanges): the loop itself, for laying out the network as before (the
 * planned roads' baked layouts start from it and steered round it), and its point.
 */
function anchorLoop(highway: RoadLine, at: [number, number], toward: [number, number], road: RoadDef): { loop: RoadDef; knot: [number, number] } {
  const i0 = highway.nearest(at[0], at[1]).i;
  const lx = highway.leftX(i0);
  const lz = highway.leftZ(i0);
  const side = lx * (toward[0] - at[0]) + lz * (toward[1] - at[1]) >= 0 ? 1 : -1;
  const hw = highway.def.width / 2;
  const rw = 7;
  const dir = -side;
  const p = (along: number, lat: number): [number, number] => {
    const i = highway.wrap(i0 + Math.round((dir * along) / highway.ds));
    return [highway.x[i]! + highway.leftX(i) * side * lat, highway.z[i]! + highway.leftZ(i) * side * lat];
  };
  const beside = hw + rw / 2 - 0.5;
  const knot = p(0, hw + 84);
  const loop: RoadDef = {
    id: `${road.id}-ramps`,
    name: `${road.name} interchange`,
    width: rw,
    maxGrade: 0.06,
    smoothing: 20,
    edge: true,
    points: [p(-240, beside), p(-170, beside), p(-105, hw + 16), p(-50, hw + 66), knot, p(50, hw + 66), p(105, hw + 16), p(170, beside), p(240, beside)],
  };
  return { loop, knot };
}

/**
 * A diamond interchange (as in France, a roundabout either side) for a road that starts at `start`,
 * beside `highway`: a bridge carries a road over the highway between two raised roundabouts, the
 * near one through `start`, and each carriageway has its exit, which leaves it upstream after a
 * deceleration lane, and its entry, which joins it downstream along an acceleration lane (traffic
 * keeps right). Returns the roads to lay before the road itself: the roundabouts first, then the
 * bridge and the slip roads.
 */
function interchange(
  highway: RoadLine,
  start: [number, number],
  /** The way the road leaves `start` (unit, in the ground plane). */
  heading: [number, number],
  /** Where the road goes on to (it decides over or under the highway with the land around). */
  toward: [number, number],
  road: RoadDef,
  claimed: Claim[],
  terrain: (x: number, z: number) => number,
): RoadDef[] {
  const { radius: R, ring, ramp: rw, clearance, taper } = INTERCHANGE;
  // Where the interchanges still to come stand on this highway (sample indices): the slip roads
  // of those laid already are in `claimed`.
  const later = ROADS.slice(ROADS.findIndex((d) => d.id === road.id) + 1);
  const others = later.filter((d) => d.ramps && !d.via).map((d) => highway.nearest(...d.points[d.ramps === 'start' ? 0 : d.points.length - 1]!).i);
  const hw = highway.def.width / 2;
  const hy = (i: number): number => highway.y[highway.wrap(i)]!;
  const step = (m: number): number => Math.round(m / highway.ds);
  const i0 = highway.nearest(start[0], start[1]).i;
  const tx = highway.tx[i0]!;
  const tz = highway.tz[i0]!;
  const lx = highway.leftX(i0);
  const lz = highway.leftZ(i0);
  // The near roundabout's centre: the road leaves it square, at `start`. Its side of the highway,
  // how far out it stands and how far along.
  const offX = start[0] - heading[0] * R - highway.x[i0]!;
  const offZ = start[1] - heading[1] * R - highway.z[i0]!;
  const near = offX * lx + offZ * lz >= 0 ? 1 : -1;
  const out = Math.abs(offX * lx + offZ * lz);
  const along = offX * tx + offZ * tz;
  // The road's way out, as an angle on the near roundabout (0 down the highway, pi/2 away from it).
  const roadAngle = Math.atan2((heading[0] * lx + heading[1] * lz) * near, heading[0] * tx + heading[1] * tz);
  // A point `a` m down the highway (its own direction) and `l` m to its left.
  const p = (a: number, l: number): [number, number] => {
    const i = highway.wrap(i0 + Math.round(a / highway.ds));
    return [highway.x[i]! + highway.leftX(i) * l, highway.z[i]! + highway.leftZ(i) * l];
  };
  // Over the highway where it runs on the level or in a cutting, under it where it is on an
  // embankment (the land either side lies below it): the roundabouts nearer the ground.
  const lay = (side: number): number => terrain(highway.x[i0]! + tx * along + lx * side * out, highway.z[i0]! + tz * along + lz * side * out);
  const beneath = (lay(1) + lay(-1) + 2 * terrain(toward[0], toward[1])) / 4 < highway.y[i0]! - 1;
  const top = highway.y[i0]! + (beneath ? -clearance : clearance);
  const name = `${road.name} interchange`;
  const defs: RoadDef[] = [];
  const rings: { side: number; at: (a: number, l: number) => [number, number]; angle: (t: number, r?: number) => [number, number] }[] = [];
  for (const side of [near, -near]) {
    // Square across the highway from each other (the near one exactly through `start`).
    const c: [number, number] = [highway.x[i0]! + tx * along + lx * side * out, highway.z[i0]! + tz * along + lz * side * out];
    // On the roundabout's circle: `a` along the highway, `l` out from it (unit directions).
    const at = (a: number, l: number): [number, number] => [c[0] + (tx * a + lx * side * l) * R, c[1] + (tz * a + lz * side * l) * R];
    // At an angle round it (0 down the highway, pi/2 away from it), `r` out from its centre.
    const angle = (t: number, r: number = R): [number, number] => {
      const f = r / R;
      return at(Math.cos(t) * f, Math.sin(t) * f);
    };
    rings.push({ side, at, angle });
    // Round from where the road leaves (the near one), the point furthest from the highway (the far
    // one: another road may leave there).
    const t0 = side === near ? roadAngle : Math.PI / 2;
    const pts: [number, number][] = [];
    for (let k = 0; k < 8; k++) pts.push(angle(t0 + (k * Math.PI) / 4));
    if (side === near) pts[0] = start;
    defs.push({ id: `${road.id}-ring-${side === near ? 'near' : 'far'}`, name, width: ring, closed: true, island: true, noBridges: true, interchange: true, level: top, points: pts });
  }
  // The bridge, from one roundabout to the other, straight across.
  const a0 = rings[0]!.at(0, -1);
  const a1 = rings[1]!.at(0, -1);
  const mid = (f: number): [number, number] => [a0[0] + (a1[0] - a0[0]) * f, a0[1] + (a1[1] - a0[1]) * f];
  defs.push({ id: `${road.id}-bridge`, name, width: 10, linear: true, overpass: !beneath, beneath, interchange: true, points: [a0, mid(0.2), mid(0.4), mid(0.6), mid(0.8), a1] });
  // The slip roads, each laid from the highway to its roundabout (a slip road's first end is the
  // one beside the highway). Right-hand traffic: the carriageway on the highway's left runs
  // against its direction.
  const beside = hw + rw / 2 - 0.5;
  for (const { side, angle } of rings) {
    // Down the traffic on this side's carriageway.
    const d = -side;
    // Where the slip road comes onto the roundabout, square to it: on the side it comes from, or
    // between there and the bridge if the road leaves the near one there.
    const attach = (dir: number): number => {
      const t = dir > 0 ? 0 : Math.PI;
      if (side !== near) return t;
      const gap = Math.abs(Math.atan2(Math.sin(roadAngle - t), Math.cos(roadAngle - t)));
      return gap < 0.7 ? (dir > 0 ? -Math.PI / 4 : (-3 * Math.PI) / 4) : t;
    };
    const lat = (l: number): number => side * l;
    // Long enough to climb (or drop) to the roundabout at an easy grade, after the 80 m of its
    // deceleration (acceleration) lane beside the carriageway. It stays level with the highway
    // until it has swung out clear of its earthworks. Where the highway itself climbs steeply,
    // the slip road may climb a little more steeply too.
    // Never alongside another interchange's slip road: one that would be is cut short, steeper.
    const free = (dir: number, u: number, tp = 0): boolean => {
      const a = i0 + step(along + dir * (u + tp + 30));
      const b = i0 + step(along + dir * (u - 120));
      return !claimed.some((c) => c.side === lat(1) && c.highway === highway && overlaps(highway, Math.min(a, b), Math.max(a, b), c.from, c.to));
    };
    const ramp = (dir: number): { points: [number, number][]; grade: number } => {
      const reach = (grade: number): number => {
        let u = 290;
        while (u < 900 && Math.abs(top - hy(i0 + step(dir * (u - 160)))) > grade * 0.6 * (u - 200)) u += 10;
        return u;
      };
      let grade = 0.06;
      let u = reach(grade);
      if (u > 600) {
        grade = 0.08;
        u = reach(grade);
      }
      if (!free(dir, u)) {
        grade = 0.09;
        while (u > 240 && !free(dir, u)) u -= 10;
      }
      // The taper beyond: where the highway is free and no interchange still to come can reach
      // (their slip roads run up to 900 m out), shorter or none near one (it would take their lane).
      const clear = (tp: number): boolean => {
        const k = i0 + step(along + dir * (u + tp));
        return free(dir, u, tp) && others.every((o) => Math.min(Math.abs(k - o), highway.n - Math.abs(k - o)) * highway.ds > 1000);
      };
      let tp = taper;
      while (tp > 0 && !clear(tp)) tp -= 15;
      const far = i0 + step(along + dir * (u + tp));
      const inner = i0 + step(along + dir * (u - 140));
      claimed.push({ highway, side: lat(1), from: Math.min(far, inner), to: Math.max(far, inner) });
      const c = u - 160;
      const t = attach(dir);
      // The taper: from wholly on the highway's outer lane (its ribbon cut away there, roads.ts
      // mergeClip) out to the full lane beside it, then the 80 m lane, then away to the roundabout.
      const onLane = hw - rw / 2 - 0.5;
      // Where the room beyond runs short, the rest of the taper is taken out of the lane itself
      // (all of it next to another interchange: the lane then narrows from where it leaves).
      const full = u + tp - taper;
      const lane: [number, number][] = [p(dir * (u + tp) + along, lat(onLane)), p(dir * full + along, lat(beside))];
      if (full - (u - 80) > 20) lane.push(p(dir * (u - 80) + along, lat(beside)));
      return { grade, points: [...lane, p(dir * c + along, lat(hw + 26)), p(dir * (c + R + 24) * 0.5 + along, lat(out - 4)), angle(t, R + 24), angle(t)] };
    };
    const exit = ramp(-d);
    const entry = ramp(d);
    const tag = side === near ? 'near' : 'far';
    defs.push({ id: `${road.id}-exit-${tag}`, name, width: rw, maxGrade: exit.grade, smoothing: 30, edge: true, interchange: true, lines: false, points: exit.points });
    defs.push({ id: `${road.id}-entry-${tag}`, name, width: rw, maxGrade: entry.grade, smoothing: 30, edge: true, interchange: true, lines: false, points: entry.points });
  }
  return defs;
}

/**
 * A closed polyline rounded by corner cutting (Chaikin, `passes` times): the limit is a quadratic
 * B-spline, so every corner becomes a curve of a radius in proportion to the legs around it.
 */
function relaxLoop(points: [number, number][], passes: number): [number, number][] {
  let pts = points;
  for (let p = 0; p < passes; p++) {
    const next: [number, number][] = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!;
      const b = pts[(k + 1) % pts.length]!;
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    pts = next;
  }
  return pts;
}

/** In place: `passes` 3x3 binomial blurs of an n x n grid (the border kept). */
export function blur(v: Float32Array, n: number, passes: number): void {
  const t = new Float32Array(n * n);
  for (let p = 0; p < passes; p++) {
    // Separable: along one axis into t, then the other back into v.
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const k = i * n + j;
        t[k] = i === 0 || i === n - 1 ? v[k]! : (v[k - n]! + 2 * v[k]! + v[k + n]!) / 4;
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const k = i * n + j;
        v[k] = j === 0 || j === n - 1 ? t[k]! : (t[k - 1]! + 2 * t[k]! + t[k + 1]!) / 4;
      }
    }
  }
}

export interface GenerateOptions {
  /** Lay the planned roads out afresh instead of using the baked layouts (slow: seconds). */
  replan?: boolean;
  /** Receives each planned road's control points (to bake them). */
  planned?: Record<string, [number, number][]>;
  /** Only these roads (by id; all by default): an empty list gives the bare land, for design work. */
  only?: string[];
  /** The natural relief drawn in Blender (blendermap.ts), in place of the generated one. */
  relief?: Relief;
}

/** Generate the whole terrain and the road network. */
export function generateWorld(times?: Record<string, number>, opts: GenerateOptions = {}): World {
  let t0 = performance.now();
  const lap = (k: string): void => {
    if (!times) return;
    const now = performance.now();
    times[k] = Math.round(now - t0);
    t0 = now;
  };
  const hm = new Heightmap(CELLS, CELL);
  // The relief is smooth (no detail finer than ~250 m): sampled on an 8 m grid, read bilinearly.
  const low = reliefField(opts.relief ?? naturalRelief(hm.size));
  hm.fill(low);
  lap('relief');

  for (const p of PADS) {
    const c = p.rect ? [(p.rect[0] + p.rect[2]) / 2, (p.rect[1] + p.rect[3]) / 2] : [p.disc![0], p.disc![1]];
    const y = p.natural ? low(c[0]!, c[1]!) + p.y : p.y;
    const [x0, z0, x1, z1] = padBounds(p);
    flatten(hm, x0, z0, x1, z1, (x, z) => 1 - smoothstep(0, p.falloff, padDistance(p, x, z)), y);
  }
  lap('pads');
  flattenTrack(hm, RACE);
  flattenTrack(hm, DRIFT);
  lap('tracks');
  shapeReservoir(hm);
  lap('reservoir');
  // Roads, in order: a road that starts or ends on an earlier one takes its height there.
  const natural = (x: number, z: number): number => hm.heightAt(x, z);
  // The flat areas the spurs start from (asphalt already there): never carved, and a road crossing
  // them stays just on top of them.
  const startPads = PADS.filter((p) => !p.natural && p.name !== 'downtown');
  // 12 m in from their edges, so a road passing just outside still carves its verge.
  const inStartPad = (x: number, z: number): boolean => startPads.some((p) => padInset(p, x, z) >= 12);
  const padFloor = (x: number, z: number): number => {
    const p = startPads.find((q) => padInset(q, x, z) >= 12);
    return p ? p.y + ROAD_ON_PAD : -Infinity;
  };
  const roads: RoadLine[] = [];
  // The network as it was laid out before the interchanges (each a one-sided loop then): the
  // planned roads are aimed and steered against it, so their baked layouts still hold.
  const legacy: RoadLine[] = [];
  // The stretches of highway the slip roads have taken.
  const claimed: Claim[] = [];
  // Roads redrawn at an interchange, and their line before (for the legacy network).
  const shapeBefore = new Map<RoadDef, [number, number][]>();
  // An interchange's roads come first, then the road that starts or ends on it.
  const queue: RoadDef[] = [];
  for (const d of ROADS) {
    if (opts.only && !opts.only.includes(d.id)) continue;
    queue.push(d);
  }
  for (let q = 0; q < queue.length; q++) {
    let def = queue[q]!;
    let via: RoadLine | undefined;
    if (def.ramps && !def.edge) {
      const k = def.ramps === 'start' ? 0 : def.points.length - 1;
      const toward = def.points[def.ramps === 'start' ? 1 : def.points.length - 2]!;
      const highway = roads.find((r) => (r.def.lanes ?? 1) >= 2 && r.nearest(def.points[k]![0], def.points[k]![1]).dist < 150);
      via = def.via ? roads.find((r) => r.def.id === `${def.via}-ring-far`) : undefined;
      if (highway && via) {
        // Its own loop as it was (the network is planned against it), the far roundabout of the
        // other road's interchange for real (below, once its layout is known).
        const { loop, knot } = anchorLoop(highway, def.points[k]!, toward, def);
        legacy.push(new RoadLine(loop, natural));
        const points = def.points.map((p) => [...p] as [number, number]);
        points[k] = knot;
        def = { ...def, points };
      } else if (highway) {
        // The road starts where it did, on the old loop's far point; the interchange is built
        // round that point.
        const { loop, knot } = anchorLoop(highway, def.points[k]!, toward, def);
        legacy.push(new RoadLine(loop, natural));
        let start = knot;
        for (const r of legacy) {
          const near = r.nearest(knot[0], knot[1]);
          if (near.dist < 45 && !(r.tunnel && near.i >= r.tunnel[0] && near.i <= r.tunnel[1])) {
            start = [r.x[near.i]!, r.z[near.i]!];
            break;
          }
        }
        // The way the road leaves: square out from the highway, or as its baked layout goes.
        const ox = start[0] - highway.x[highway.nearest(start[0], start[1]).i]!;
        const oz = start[1] - highway.z[highway.nearest(start[0], start[1]).i]!;
        const ol = Math.hypot(ox, oz);
        let heading: [number, number] = [ox / ol, oz / ol];
        const baked = def.plan ? BAKED_ROUTES[def.id] : undefined;
        if (baked) {
          const route = def.ramps === 'start' ? baked : [...baked].reverse();
          const on = route.find((p) => Math.hypot(p[0] - start[0], p[1] - start[1]) > 20);
          if (on) {
            const l = Math.hypot(on[0] - start[0], on[1] - start[1]);
            heading = [(on[0] - start[0]) / l, (on[1] - start[1]) / l];
          }
        }
        const defs = interchange(highway, start, heading, toward, def, claimed, natural);
        const points = def.points.map((p) => [...p] as [number, number]);
        points[k] = start;
        const road = { ...def, points, ramps: undefined };
        // A drawn road leaves the roundabout square to it (a planned one is aimed so already); the
        // network is still planned against its line as it was.
        if (!def.plan) {
          const ring = defs[0]!.points;
          const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length;
          const cz = ring.reduce((a, p) => a + p[1], 0) / ring.length;
          const l = Math.hypot(start[0] - cx, start[1] - cz);
          const radial: [number, number] = [start[0] + ((start[0] - cx) / l) * 35, start[1] + ((start[1] - cz) / l) * 35];
          road.points = def.ramps === 'start' ? [start, radial, ...points.slice(1)] : [...points.slice(0, -1), radial, start];
          shapeBefore.set(road, points);
        }
        // Build the interchange now, the road itself right after it.
        queue.splice(q + 1, 0, ...defs.slice(1), road);
        def = defs[0]!;
      }
    }
    // An end that lands on an earlier road is moved exactly onto its centre line and takes its
    // height there, so the two meet without a gap or a step.
    const join = (p: [number, number], among = roads): number | undefined => {
      if (def.snap !== undefined) {
        let best: { r: RoadLine; i: number; dist: number } | undefined;
        for (const r of among) {
          const near = r.nearest(p[0], p[1]);
          if (near.dist < def.snap && (!best || near.dist < best.dist)) best = { r, i: near.i, dist: near.dist };
        }
        if (!best) return undefined;
        p[0] = best.r.x[best.i]!;
        p[1] = best.r.z[best.i]!;
        return best.r.y[best.i]!;
      }
      for (const r of among) {
        const near = r.nearest(p[0], p[1]);
        if (def.edge) {
          // A slip road's end beside the highway: it stays there, at the highway's height.
          if (near.dist < r.def.width / 2 + 8) return r.y[near.i]!;
          continue;
        }
        // Never onto a road where it runs underground.
        const under = !!r.tunnel && near.i >= r.tunnel[0] && near.i <= r.tunnel[1];
        if (near.dist < 45 && !under) {
          p[0] = r.x[near.i]!;
          p[1] = r.z[near.i]!;
          return r.y[near.i]!;
        }
      }
      return undefined;
    };
    // Ends that land on an earlier road are moved onto it before the road is laid out, so the
    // planner aims for the junction itself.
    // A planned road also gets an approach point square to the road it joins, so it meets it at
    // a right angle rather than running alongside.
    const waypoints = def.points.map((p) => [...p] as [number, number]);
    if (!def.closed) {
      // (Against the network as it was: the layout of a planned road is baked from there.)
      const approach = (end: [number, number], toward: [number, number]): [number, number] | undefined => {
        if (join(end, def.plan ? legacy : roads) === undefined || !def.plan) return undefined;
        for (const r of legacy) {
          const near = r.nearest(end[0], end[1]);
          if (near.dist > 1) continue;
          const nx = r.leftX(near.i);
          const nz = r.leftZ(near.i);
          const side = nx * (toward[0] - end[0]) + nz * (toward[1] - end[1]) >= 0 ? 1 : -1;
          const out = r.def.width / 2 + 30;
          return [end[0] + nx * side * out, end[1] + nz * side * out];
        }
        return undefined;
      };
      const first = def.drawnHead ? undefined : approach(waypoints[0]!, waypoints[1]!);
      const last = def.merge ? undefined : approach(waypoints[waypoints.length - 1]!, waypoints[waypoints.length - 2]!);
      if (last) waypoints.splice(waypoints.length - 1, 0, last);
      if (first) waypoints.splice(1, 0, first);
    }
    // Laying a road out over the terrain takes a while: the layouts are baked (routes.baked.ts,
    // checked against a fresh plan by the tests) and planned here only when asked to.
    let points = waypoints;
    if (def.plan) {
      const baked = opts.replan ? undefined : BAKED_ROUTES[def.id];
      const tail = waypoints.slice(waypoints.length - 1 - (def.drawn ?? 0));
      const head = waypoints.slice(0, 1 + (def.drawnHead ?? 0));
      points = baked ? baked.map((p) => [p[0], p[1]] as [number, number]) : keepOut(planRoute(waypoints, natural, routeCost(legacy), def.plan, (a, b) => {
            const t = def.tunnel;
            if (tail.length > 1 && tail.includes(a) && tail.includes(b)) return true;
            if (head.length > 1 && head.includes(a) && head.includes(b)) return true;
            return !!t && a[0] === t.from[0] && a[1] === t.from[1] && b[0] === t.to[0] && b[1] === t.to[1];
          }), def.plan.hairpin ?? 14);
      if (opts.planned) opts.planned[def.id] = points.map((p) => [p[0], p[1]] as [number, number]);
    }
    // Off another road's interchange: from its far roundabout, out square to it, then on to where
    // the road went from its own (its first leg, square off the old loop, left out).
    if (via) {
      const p0: [number, number] = [via.x[0]!, via.z[0]!];
      let cx = 0;
      let cz = 0;
      for (let i = 0; i < via.n; i++) {
        cx += via.x[i]! / via.n;
        cz += via.z[i]! / via.n;
      }
      const l = Math.hypot(p0[0] - cx, p0[1] - cz);
      const nx = (p0[0] - cx) / l;
      const nz = (p0[1] - cz) / l;
      // Then rounds towards where it goes on (a bend of some 60 m radius, not a corner), joining its
      // layout where that heads on the same way (a planned one went out square from the highway
      // first: it would turn back).
      const from = def.ramps === 'start' ? points : [...points].reverse();
      const headTo = (t: [number, number]): [number, number][] => {
        let ax = t[0] - p0[0];
        let az = t[1] - p0[1];
        const dot = ax * nx + az * nz;
        ax -= nx * dot;
        az -= nz * dot;
        const al = Math.hypot(ax, az) || 1;
        return [p0, [p0[0] + nx * 30, p0[1] + nz * 30], [p0[0] + nx * 75 + (ax / al) * 45, p0[1] + nz * 75 + (az / al) * 45]];
      };
      let at = 1;
      let best = -2;
      for (let j = 1; j < from.length - 1 && def.plan; j++) {
        const t = from[j]!;
        const h = headTo(t)[2]!;
        const ix = t[0] - h[0];
        const iz = t[1] - h[1];
        const il = Math.hypot(ix, iz);
        const ox = from[j + 1]![0] - t[0];
        const oz = from[j + 1]![1] - t[1];
        const cos = (ix * ox + iz * oz) / (il * Math.hypot(ox, oz));
        if (il > 60 && cos > best + 0.02) {
          best = cos;
          at = j;
        }
        if (best > 0.9) break;
      }
      const rest = from.slice(at);
      const head = headTo(rest[0]!);
      points = def.ramps === 'start' ? [...head, ...rest] : [...rest.reverse(), ...head.reverse()];
    }
    // A highway loop drawn through a few points: relaxed into long, even curves.
    if (def.closed && (def.lanes ?? 1) >= 2) points = relaxLoop(points, 4);
    const pinned = { ...def, points };
    if (!def.closed) {
      const startY = join(points[0]!);
      const endY = join(points[points.length - 1]!);
      // A free end (not on another road) meets the ground there: no dead end in a deep cutting.
      const free = (p: [number, number]): number => Math.max(padFloor(p[0], p[1]), natural(p[0], p[1]));
      if (pinned.startY === undefined) pinned.startY = startY ?? free(points[0]!);
      if (pinned.endY === undefined) pinned.endY = endY ?? free(points[points.length - 1]!);
    }
    // Over the sea the road stays above the water: a causeway, or a bridge deck high above it.
    // The deck clears the water most over deep water (the approaches rise to it).
    const deck = def.deck ?? 2;
    const floorAt = (x: number, z: number): number => {
      const h = natural(x, z);
      const over = h < WATER_LEVEL + 2.5 ? WATER_LEVEL + 2 + (deck - 2) * smoothstep(WATER_LEVEL, WATER_LEVEL - 5, h) : -Infinity;
      // Along the reservoir the road keeps above its banks.
      const shore = reservoirDistance(x, z) < 25 ? RESERVOIR.y + 1.8 : -Infinity;
      return Math.max(padFloor(x, z), over, shore);
    };
    // A road forking off at a slant keeps beside the one it runs into (the last end's road); a slip
    // road beside the highway it leaves and rejoins.
    const host = def.merge
      ? roads.find((r) => r.nearest(...points[points.length - 1]!).dist < 1)
      : def.edge
        ? roads.find((r) => r.nearest(...points[0]!).dist < r.def.width / 2 + def.width / 2 + 1)
        : undefined;
    const line = new RoadLine(pinned, natural, floorAt, host, undefined, roads);
    roads.push(line);
    // Under a highway: it crosses on a bridge, its abutments out beyond this road's verges.
    if (def.beneath) {
      for (const h of roads) {
        if ((h.def.lanes ?? 1) < 2) continue;
        for (let i = 0; i < h.n; i++) {
          const q = line.nearest(h.x[i]!, h.z[i]!);
          if (q.dist < def.width / 2 + 9 && line.y[q.i]! < h.y[i]! - 4) h.bridge[i] = 1;
        }
      }
    }
    const before = shapeBefore.get(queue[q]!);
    if (before) legacy.push(new RoadLine({ ...def, points: before }, natural));
    else if (!def.interchange) legacy.push(line);
  }
  lap('roads');
  const roadEdge = carveRoads(hm, roads, inStartPad);
  raiseIslands(hm, roads);
  relevelTrack(hm, RACE, roads);
  relevelTrack(hm, DRIFT, roads);
  lap('carve');
  return { hm, roads, roadEdge };
}

/**
 * A roundabout's island: the ground inside the ring stands a kerb's height above it past the
 * paved apron (which hides the step), and rises to a low mound towards the middle.
 */
function raiseIslands(hm: Heightmap, roads: RoadLine[]): void {
  for (const ring of roads) {
    if (!ring.def.island) continue;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < ring.n; i++) {
      cx += ring.x[i]!;
      cz += ring.z[i]!;
    }
    cx /= ring.n;
    cz /= ring.n;
    let rad = Infinity;
    for (let i = 0; i < ring.n; i++) rad = Math.min(rad, Math.hypot(ring.x[i]! - cx, ring.z[i]! - cz));
    const rim = ring.def.width / 2 + ISLAND.verge + ISLAND.apron;
    const grid = (v: number): number => Math.floor((v + hm.size / 2) / hm.cell);
    const lo = grid(cx - rad);
    const hi = grid(cx + rad) + 1;
    const loZ = grid(cz - rad);
    const hiZ = grid(cz + rad) + 1;
    for (let ix = lo; ix <= hi; ix++) {
      for (let iz = loZ; iz <= hiZ; iz++) {
        const x = hm.coord(ix);
        const z = hm.coord(iz);
        if (Math.hypot(x - cx, z - cz) > rad) continue;
        const q = ring.nearest(x, z);
        if (q.dist < rim) continue;
        hm.heights[hm.index(ix, iz)] = ring.y[q.i]! + ISLAND.kerb - 0.05 + ISLAND.mound * smoothstep(rim, rim + 18, q.dist);
      }
    }
    // Level round the monument in the middle (the ring itself may slope a little), well inside the
    // kerb on a small island.
    const top = hm.heightAt(cx, cz);
    const outer = Math.min(16, rad - rim - 1);
    const inner = Math.min(10, outer - 4);
    for (let ix = lo; ix <= hi; ix++) {
      for (let iz = loZ; iz <= hiZ; iz++) {
        const d = Math.hypot(hm.coord(ix) - cx, hm.coord(iz) - cz);
        if (d > outer) continue;
        const k = hm.index(ix, iz);
        hm.heights[k] = top + (hm.heights[k]! - top) * smoothstep(inner, outer, d);
      }
    }
  }
}

/**
 * A planned line moved off ground no road may cross (NO_ROADS): its points inside a circle go out
 * to 14 m beyond it, straight away from its centre, and the line is relaxed again. A local detour
 * round it; the rest of the route stays as planned.
 */
function keepOut(points: [number, number][], minRadius: number): [number, number][] {
  let line = points;
  // (Relaxing pulls the inside of the bend back in a little: push and relax until it stays out.)
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    line = line.map(([x, z]): [number, number] => {
      for (const [cx, cz, r] of NO_ROADS) {
        const d = Math.hypot(x - cx, z - cz);
        if (d >= r + 14) continue;
        moved = true;
        const k = (r + 14) / Math.max(d, 1e-3);
        return [cx + (x - cx) * k, cz + (z - cz) * k];
      }
      return [x, z];
    });
    if (!moved) break;
    line = relax(line, minRadius);
  }
  return line;
}
