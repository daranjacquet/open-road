/**
 * Builds the terrain from the world plan: relief, flat areas, circuits, lake, edge mountains, then
 * the roads carved in. Headless (no three.js rendering, no physics), deterministic.
 */
import { Heightmap } from './heightmap';
import { erode, naturalHeight, ShoreField } from './island';
import { CELL, CELLS, DRIFT, NO_ROADS, PADS, padDistance, padInset, RACE, RESERVOIR, reservoirDistance, ROADS, WATER_LEVEL, WORLD_SIZE, type Pad } from './layout';
import { smoothstep } from './noise';
import { carveRoads, ISLAND, RoadLine, type RoadDef } from './roadline';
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
 * than about 27 degrees), read back bilinearly.
 */
function naturalField(size: number, shore: ShoreField): (x: number, z: number) => number {
  const step = 8;
  const n = Math.ceil(size / step) + 1;
  const half = size / 2;
  const v = new Float32Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) v[i * n + j] = naturalHeight(i * step - half, j * step - half, shore.at(i * step - half, j * step - half));
  erode(v, n, step, 0.4, 90);
  // Erosion leaves flat scree faces with sharp crests and toes: a few binomial blurs round them
  // (about 25 m), so every slope swells and eases out.
  blur(v, n, 4);
  const max = n - 1.0001;
  return (x, z) => {
    let gx = (x + half) / step;
    let gz = (z + half) / step;
    gx = gx < 0 ? 0 : gx > max ? max : gx;
    gz = gz < 0 ? 0 : gz > max ? max : gz;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const o = i * n + j;
    return (v[o]! + (v[o + n]! - v[o]!) * fx) * (1 - fz) + (v[o + 1]! + (v[o + n + 1]! - v[o + 1]!) * fx) * fz;
  };
}

/**
 * An interchange where `road` meets `highway` at `at`, on the side towards `toward`: one slip road
 * leaves the near carriageway (traffic keeps right), runs beside it, swings out in a wide loop and
 * comes back to merge into it, tangent both ways. The road starts at the loop's far point (the
 * knot) instead of on the highway.
 */
function interchange(highway: RoadLine, at: [number, number], toward: [number, number], road: RoadDef): { ramp: RoadDef; knot: [number, number] } {
  const i0 = highway.nearest(at[0], at[1]).i;
  const lx = highway.leftX(i0);
  const lz = highway.leftZ(i0);
  const side = lx * (toward[0] - at[0]) + lz * (toward[1] - at[1]) >= 0 ? 1 : -1;
  const hw = highway.def.width / 2;
  const rw = 7;
  // On the left of the highway's direction, traffic runs the other way (right-hand traffic).
  const dir = -side;
  const p = (along: number, lat: number): [number, number] => {
    const i = highway.wrap(i0 + Math.round((dir * along) / highway.ds));
    return [highway.x[i]! + highway.leftX(i) * side * lat, highway.z[i]! + highway.leftZ(i) * side * lat];
  };
  // Its lane overlaps the hard shoulder by half a metre (no gap, no barrier between them).
  const beside = hw + rw / 2 - 0.5;
  const knot = p(0, hw + 84);
  const ramp: RoadDef = {
    id: `${road.id}-ramps`,
    name: `${road.name} interchange`,
    width: rw,
    maxGrade: 0.06,
    smoothing: 20,
    edge: true,
    points: [p(-240, beside), p(-170, beside), p(-105, hw + 16), p(-50, hw + 66), knot, p(50, hw + 66), p(105, hw + 16), p(170, beside), p(240, beside)],
  };
  return { ramp, knot };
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
  const shore = new ShoreField(hm.size);
  lap('shore');
  // The relief is smooth (no detail finer than ~250 m): sampled on an 8 m grid, read bilinearly.
  const low = naturalField(hm.size, shore);
  hm.fill(low);
  lap('fill');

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
  // Slip roads come first (an interchange's loop), then the road that starts or ends on it.
  const queue: RoadDef[] = [];
  for (const d of ROADS) {
    if (opts.only && !opts.only.includes(d.id)) continue;
    queue.push(d);
  }
  for (let q = 0; q < queue.length; q++) {
    let def = queue[q]!;
    if (def.ramps && !def.edge) {
      const k = def.ramps === 'start' ? 0 : def.points.length - 1;
      const toward = def.points[def.ramps === 'start' ? 1 : def.points.length - 2]!;
      const highway = roads.find((r) => (r.def.lanes ?? 1) >= 2 && r.nearest(def.points[k]![0], def.points[k]![1]).dist < 150);
      if (highway) {
        const { ramp, knot } = interchange(highway, def.points[k]!, toward, def);
        const points = def.points.map((p) => [...p] as [number, number]);
        points[k] = knot;
        // Build the loop now, the road itself right after it.
        queue.splice(q + 1, 0, { ...def, points, ramps: undefined });
        def = ramp;
      }
    }
    // An end that lands on an earlier road is moved exactly onto its centre line and takes its
    // height there, so the two meet without a gap or a step.
    const join = (p: [number, number]): number | undefined => {
      for (const r of roads) {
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
      const approach = (end: [number, number], toward: [number, number]): [number, number] | undefined => {
        if (join(end) === undefined || !def.plan) return undefined;
        for (const r of roads) {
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
      points = baked ? baked.map((p) => [p[0], p[1]] as [number, number]) : keepOut(planRoute(waypoints, natural, routeCost(roads), def.plan, (a, b) => {
            const t = def.tunnel;
            if (tail.length > 1 && tail.includes(a) && tail.includes(b)) return true;
            if (head.length > 1 && head.includes(a) && head.includes(b)) return true;
            return !!t && a[0] === t.from[0] && a[1] === t.from[1] && b[0] === t.to[0] && b[1] === t.to[1];
          }), def.plan.hairpin ?? 14);
      if (opts.planned) opts.planned[def.id] = points.map((p) => [p[0], p[1]] as [number, number]);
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
    roads.push(new RoadLine(pinned, natural, floorAt, host, undefined, roads));
  }
  lap('roads');
  const roadEdge = carveRoads(hm, roads, inStartPad);
  raiseIslands(hm, roads);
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
    // Level round the monument in the middle (the ring itself may slope a little).
    const top = hm.heightAt(cx, cz);
    for (let ix = lo; ix <= hi; ix++) {
      for (let iz = loZ; iz <= hiZ; iz++) {
        const d = Math.hypot(hm.coord(ix) - cx, hm.coord(iz) - cz);
        if (d > 16) continue;
        const k = hm.index(ix, iz);
        hm.heights[k] = top + (hm.heights[k]! - top) * smoothstep(10, 16, d);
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
