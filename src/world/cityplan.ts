/**
 * The city on the bay, laid out over the street plan: building lots along the streets (each
 * facing its street, the way a city grows), more of them filling downtown, and the sites of the
 * twin towers, the landmark, the plaza and the car park. Pure (no three.js): planned and tested
 * headless; `city.ts` builds the meshes and colliders from it.
 */
import type { Heightmap } from './heightmap';
import { DRIFT, PADS, PLACES, RACE, WATER_LEVEL } from './layout';
import type { RoadLine } from './roadline';
import { TrackLine } from './track';

export type District = 'downtown' | 'mid' | 'old' | 'suburb' | 'port';
export type LotKind = 'block' | 'tower' | 'house' | 'warehouse';

export interface Lot {
  x: number;
  z: number;
  /** Unit vector along the front (the street); `hx` is measured along it, `hz` across it. */
  ux: number;
  uz: number;
  hx: number;
  hz: number;
  /** Lowest and highest ground under the footprint (the walls go from `base`, the height from `ground`). */
  base: number;
  ground: number;
  /** Height above `ground` (m), not counting a set-back top. */
  h: number;
  /** Set-back top: inset (m) and height (m). */
  setback?: { inset: number; h: number };
  kind: LotKind;
  district: District;
  /** Facade style, 0..3 (glass, office, brick, concrete); houses and warehouses pick their own. */
  facade: number;
}

export interface CityPlan {
  lots: Lot[];
  /** The twin towers' centres (north, then south), on the downtown floor. */
  twins: [number, number][];
  landmark?: [number, number];
  plaza?: [number, number];
  carPark?: [number, number, number, number];
  /** Street trees: x, z, ground height. */
  trees: [number, number, number][];
  /** The downtown floor (its rectangle and height). */
  floor: { rect: [number, number, number, number]; y: number };
  /** What the city covers (lots and trees). */
  bounds: [number, number, number, number];
}

/** The built-up area: no forest grows here (`paint.ts`), and no lot is placed outside it. */
export const CITY_AREA = { x0: 800, z0: 980, x1: 2720, z1: 2250 };

/** The streets the city is built along, by district (the others are the main roads through it). */
const STREETS: Record<string, District> = {
  square: 'downtown',
  'sea-avenue': 'downtown',
  'port-avenue': 'mid',
  'marina-avenue': 'mid',
  'west-avenue': 'mid',
  'north-avenue': 'mid',
  waterfront: 'mid',
  'old-town-1': 'old',
  'old-town-2': 'old',
  'old-town-3': 'old',
  'hill-road': 'suburb',
  'suburb-road': 'suburb',
};

/** Whether a road is one of the city's streets (it gets pavements, see `roads.ts`). */
export const isCityStreet = (id: string): boolean => id in STREETS;

/** Pavement from the edge of a street to the front of a building (m). */
export const WALK = 3.5;
const CELL = 2;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Corners of a lot's footprint grown by `grow` (m), anticlockwise seen from above. */
export function corners(l: Pick<Lot, 'x' | 'z' | 'ux' | 'uz' | 'hx' | 'hz'>, grow = 0): [number, number][] {
  const vx = -l.uz;
  const vz = l.ux;
  const hx = l.hx + grow;
  const hz = l.hz + grow;
  return [
    [l.x - l.ux * hx - vx * hz, l.z - l.uz * hx - vz * hz],
    [l.x + l.ux * hx - vx * hz, l.z + l.uz * hx - vz * hz],
    [l.x + l.ux * hx + vx * hz, l.z + l.uz * hx + vz * hz],
    [l.x - l.ux * hx + vx * hz, l.z - l.uz * hx + vz * hz],
  ];
}

/** Do two footprints (with `gap` between them) overlap? Separating axes. */
function overlaps(a: Lot, b: Lot, gap: number): boolean {
  if (Math.hypot(a.x - b.x, a.z - b.z) > Math.hypot(a.hx, a.hz) + Math.hypot(b.hx, b.hz) + gap) return false;
  const ca = corners(a, gap / 2);
  const cb = corners(b, gap / 2);
  for (const l of [a, b]) {
    for (const [ax, az] of [
      [l.ux, l.uz],
      [-l.uz, l.ux],
    ] as const) {
      let a0 = Infinity;
      let a1 = -Infinity;
      let b0 = Infinity;
      let b1 = -Infinity;
      for (const [x, z] of ca) {
        const p = x * ax + z * az;
        a0 = Math.min(a0, p);
        a1 = Math.max(a1, p);
      }
      for (const [x, z] of cb) {
        const p = x * ax + z * az;
        b0 = Math.min(b0, p);
        b1 = Math.max(b1, p);
      }
      if (a1 <= b0 || b1 <= a0) return false;
    }
  }
  return true;
}

export function planCity(roads: RoadLine[], hm: Heightmap): CityPlan {
  const rand = rng(2026);
  const A = CITY_AREA;
  const nx = Math.ceil((A.x1 - A.x0) / CELL) + 1;
  const nz = Math.ceil((A.z1 - A.z0) / CELL) + 1;
  // Clearance from the nearest road's edge (less a margin for the big roads), and which road.
  const clear = new Float32Array(nx * nz).fill(1e3);
  const near = new Int16Array(nx * nz).fill(-1);
  const stamp = (x: number, z: number, hw: number, reach: number, id: number): void => {
    const i0 = Math.max(0, Math.floor((x - hw - reach - A.x0) / CELL));
    const i1 = Math.min(nx - 1, Math.ceil((x + hw + reach - A.x0) / CELL));
    const j0 = Math.max(0, Math.floor((z - hw - reach - A.z0) / CELL));
    const j1 = Math.min(nz - 1, Math.ceil((z + hw + reach - A.z0) / CELL));
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const d = Math.hypot(A.x0 + i * CELL - x, A.z0 + j * CELL - z) - hw;
        const k = i * nz + j;
        if (d < clear[k]!) {
          clear[k] = d;
          near[k] = id;
        }
      }
    }
  };
  const inArea = (x: number, z: number, m: number): boolean => x > A.x0 - m && x < A.x1 + m && z > A.z0 - m && z < A.z1 + m;
  roads.forEach((r, id) => {
    // The highway and its slip roads keep a wide verge; country roads a little more than streets.
    const extra = r.def.id === 'ring' ? 14 : r.def.edge || r.def.merge ? 8 : r.def.id in STREETS ? 0 : 2;
    const hw = r.def.width / 2 + extra;
    for (let i = 0; i < r.n; i++) if (inArea(r.x[i]!, r.z[i]!, 60)) stamp(r.x[i]!, r.z[i]!, hw, 30, id);
    // Nothing on a roundabout's island.
    if (r.closed && r.def.island) {
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          const x = A.x0 + i * CELL;
          const z = A.z0 + j * CELL;
          let inside = false;
          for (let a = 0, b = r.n - 1; a < r.n; b = a++) {
            if (r.z[a]! > z !== r.z[b]! > z && x < ((r.x[b]! - r.x[a]!) * (z - r.z[a]!)) / (r.z[b]! - r.z[a]!) + r.x[a]!) inside = !inside;
          }
          if (inside) clear[i * nz + j] = -1;
        }
      }
    }
  });
  for (const def of [RACE, DRIFT]) {
    const t = new TrackLine(def);
    for (let i = 0; i < t.n; i++) if (inArea(t.x[i]!, t.z[i]!, 60)) stamp(t.x[i]!, t.z[i]!, def.width / 2 + def.runoff + 8, 30, -1);
  }
  const at = (x: number, z: number): number => {
    const i = Math.round((x - A.x0) / CELL);
    const j = Math.round((z - A.z0) / CELL);
    if (i < 0 || j < 0 || i >= nx || j >= nz) return -1;
    return i * nz + j;
  };
  const clearAt = (x: number, z: number): number => {
    const k = at(x, z);
    return k < 0 ? -1 : clear[k]!;
  };

  const downtown = PADS.find((p) => p.name === 'downtown')!;
  const port = PADS.find((p) => p.name === 'port')!;
  const floorRect = downtown.rect!;
  const onFloor = (x: number, z: number, m = 0): boolean => x > floorRect[0] + m && x < floorRect[2] - m && z > floorRect[1] + m && z < floorRect[3] - m;
  const inPort = (x: number, z: number): boolean => {
    const r = port.rect!;
    return x > r[0] - 60 && x < r[2] + 60 && z > r[1] - 80 && z < r[3] + 10;
  };

  const lots: Lot[] = [];
  const hash = new Map<number, number[]>();
  const key = (i: number, j: number): number => (i + 512) * 1024 + (j + 512);
  const neighbours = (l: Lot): Lot[] => {
    const out: Lot[] = [];
    const i = Math.floor(l.x / 64);
    const j = Math.floor(l.z / 64);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const k of hash.get(key(i + a, j + b)) ?? []) out.push(lots[k]!);
    return out;
  };
  const add = (l: Lot): void => {
    const k = key(Math.floor(l.x / 64), Math.floor(l.z / 64));
    const list = hash.get(k);
    if (list) list.push(lots.length);
    else hash.set(k, [lots.length]);
    lots.push(l);
  };
  /**
   * Fits a footprint: clear of every road (the pavement in front), of the other lots (`gap`),
   * on dry ground no steeper than `uneven` across, inside the city. Returns its ground heights.
   */
  const fit = (l: Omit<Lot, 'base' | 'ground'>, gap: number, uneven: number): { base: number; ground: number } | null => {
    let lo = Infinity;
    let hi = -Infinity;
    const steps = Math.max(1, Math.ceil(l.hx / 4));
    const across = Math.max(1, Math.ceil(l.hz / 4));
    const vx = -l.uz;
    const vz = l.ux;
    for (let a = -steps; a <= steps; a++) {
      for (let b = -across; b <= across; b++) {
        const x = l.x + l.ux * ((a / steps) * l.hx) + vx * ((b / across) * l.hz);
        const z = l.z + l.uz * ((a / steps) * l.hx) + vz * ((b / across) * l.hz);
        if (x < A.x0 || x > A.x1 || z < A.z0 || z > A.z1) return null;
        if (clearAt(x, z) < WALK) return null;
        const h = hm.heightAt(x, z);
        if (h < WATER_LEVEL + 1.2) return null;
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
        if (hi - lo > uneven) return null;
      }
    }
    const lot = { ...l, base: lo, ground: hi } as Lot;
    for (const o of neighbours(lot)) if (overlaps(lot, o, gap)) return null;
    return { base: lo - 0.4, ground: hi };
  };

  // ---- landmarks first: the twin towers, the landmark tower, the plaza, the car park ----
  const fy = downtown.y;
  const centre: [number, number] = [PLACES.downtown.x, PLACES.downtown.z];
  /** A free axis-aligned site on the downtown floor for these squares (centre offsets, half sizes). */
  const site = (parts: [number, number, number, number][], target: [number, number]): [number, number] | null => {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let x = floorRect[0]; x <= floorRect[2]; x += 6) {
      for (let z = floorRect[1]; z <= floorRect[3]; z += 6) {
        const d = Math.hypot(x - target[0], z - target[1]);
        if (d >= bestD) continue;
        const lotsHere = parts.map(([ox, oz, hx, hz]) => ({ x: x + ox, z: z + oz, ux: 1, uz: 0, hx, hz }));
        const ok = lotsHere.every((p) => {
          for (const [cx, cz] of corners(p, WALK)) if (!onFloor(cx, cz, 2)) return false;
          for (let a = -p.hx; a <= p.hx; a += 4) for (let b = -p.hz; b <= p.hz; b += 4) if (clearAt(p.x + a, p.z + b) < WALK + 2) return false;
          for (const o of neighbours({ ...p, base: 0, ground: 0, h: 0, kind: 'block', district: 'downtown', facade: 0 })) {
            if (overlaps({ ...p, base: 0, ground: 0, h: 0, kind: 'block', district: 'downtown', facade: 0 }, o, 8)) return false;
          }
          return true;
        });
        if (ok) {
          best = [x, z];
          bestD = d;
        }
      }
    }
    return best;
  };
  const reserve = (x: number, z: number, hx: number, hz: number, h: number, kind: LotKind): void => {
    add({ x, z, ux: 1, uz: 0, hx, hz, base: fy, ground: fy, h, kind, district: 'downtown', facade: -1 });
  };
  // The twin towers, 63.4 m square each, offset like the real ones across a plaza (north is -z).
  const T = 31.7;
  const twinsAt = site(
    [
      [13, -60, T + 6, T + 6],
      [-13, 60, T + 6, T + 6],
    ],
    [centre[0] - 200, centre[1]],
  );
  const twins: [number, number][] = [];
  if (twinsAt) {
    twins.push([twinsAt[0] + 13, twinsAt[1] - 60], [twinsAt[0] - 13, twinsAt[1] + 60]);
    for (const [x, z] of twins) reserve(x, z, T + 4, T + 4, 0, 'tower');
  }
  const lm = site([[0, 0, 27, 27]], [centre[0] + 120, centre[1] - 40]);
  if (lm) reserve(lm[0], lm[1], 23, 23, 0, 'tower');
  const pz = site([[0, 0, 34, 34]], centre);
  if (pz) reserve(pz[0], pz[1], 34, 34, 0, 'block');
  const cp = site([[0, 0, 48, 40]], [centre[0] + 260, centre[1] + 40]);
  if (cp) reserve(cp[0], cp[1], 48, 40, 0, 'block');
  const specials = lots.length;

  // ---- buildings along the streets ----
  const dims = (d: District, dc: number): { w: number; dp: number; gap: number; set: number; h: number; uneven: number } => {
    const r = (a: number, b: number): number => a + rand() * (b - a);
    switch (d) {
      case 'downtown': {
        const hmax = 165 - Math.min(1, dc / 450) * 120;
        return { w: r(24, 40), dp: r(22, 34), gap: 4, set: 0, h: Math.max(18, Math.round((hmax * (0.4 + 0.6 * rand())) / 3.5) * 3.5), uneven: 0.6 };
      }
      case 'mid':
        return { w: r(16, 28), dp: r(14, 22), gap: 3, set: 0.5, h: Math.round(r(4, 9)) * 3.5, uneven: 2.5 };
      case 'old':
        return { w: r(8, 13), dp: r(9, 13), gap: 0.4, set: 0, h: Math.round(r(3, 5)) * 3.2, uneven: 4 };
      case 'port':
        return { w: r(30, 48), dp: r(18, 26), gap: 6, set: 2, h: r(8, 12), uneven: 1.5 };
      default:
        return { w: r(9, 12), dp: r(8, 10), gap: 7, set: 5, h: Math.round(r(1, 2)) * 3, uneven: 2 };
    }
  };
  const facadeFor = (d: District, h: number): number => {
    if (h > 45) return rand() < 0.6 ? 0 : 1;
    if (d === 'old') return rand() < 0.7 ? 2 : 3;
    return 1 + Math.floor(rand() * 3);
  };
  const place = (cx: number, cz: number, ux: number, uz: number, district: District, front: boolean): boolean => {
    const dc = Math.hypot(cx - centre[0], cz - centre[1]);
    const dm = dims(district, dc);
    let h = dm.h;
    const kind: LotKind = district === 'suburb' ? 'house' : district === 'port' ? 'warehouse' : 'block';
    const hx = dm.w / 2;
    const hz = dm.dp / 2;
    // From the street's edge: pavement, set-back, then the footprint (`front` lots are placed by
    // their front; fill lots by their centre).
    const off = front ? WALK + 0.3 + dm.set + hz : 0;
    const x = cx + -uz * off;
    const z = cz + ux * off;
    const base = { x, z, ux, uz, hx, hz, h, kind, district, facade: 0 } as Omit<Lot, 'base' | 'ground'>;
    const g = fit(base, dm.gap, dm.uneven);
    if (!g) return false;
    // High-rises (which can come down) only on flat ground.
    if (h >= 60 && g.ground - g.base > 1) h = 56;
    const lot: Lot = { ...base, ...g, h, facade: facadeFor(district, h) };
    if (kind === 'block' && h > 40 && rand() < 0.55) lot.setback = { inset: 3 + rand() * 3, h: Math.round((h * (0.25 + rand() * 0.35)) / 3.5) * 3.5 };
    add(lot);
    return true;
  };
  const order = Object.keys(STREETS);
  for (const id of order) {
    const r = roads.find((q) => q.def.id === id);
    if (!r) continue;
    const hw = r.def.width / 2;
    for (const side of [1, -1]) {
      let s = 14;
      while (s < (r.n - 1) * r.ds - 14) {
        const i = Math.round(s / r.ds);
        // Left of the street (side 1) or right; the front faces the street.
        const lx = r.leftX(i) * side;
        const lz = r.leftZ(i) * side;
        const px = r.x[i]! + lx * hw;
        const pz = r.z[i]! + lz * hw;
        // Along the front, with the footprint's `v` axis pointing away from the street.
        const ux = lz;
        const uz = -lx;
        // The waterfront's sea side stays open (the promenade and the beach).
        if (id === 'waterfront' && lz > 0) {
          s += 10;
          continue;
        }
        let district = STREETS[id]!;
        if (onFloor(px, pz, -20)) district = 'downtown';
        else if (inPort(px, pz)) district = 'port';
        const before = lots.length;
        place(px, pz, ux, uz, district, true);
        s += before < lots.length ? lots[lots.length - 1]!.hx * 2 + (district === 'old' ? 0.6 : 4) : 6;
      }
    }
  }
  // ---- blocks filled in behind the street fronts: each district to its own depth ----
  const reach: Record<District, [number, number, number]> = {
    // Least and most clearance from the street, and the grid step (m).
    downtown: [16, 1e3, 18],
    mid: [12, 100, 24],
    old: [6, 70, 13],
    suburb: [16, 75, 20],
    port: [1e3, 0, 1],
  };
  // The nearest street to a point further than the raster reaches (samples every 8 m).
  const streetPts: [number, number, RoadLine, number][] = [];
  for (const r of roads) {
    if (!(r.def.id in STREETS)) continue;
    const every = Math.max(1, Math.round(8 / r.ds));
    for (let i = 0; i < r.n; i += every) streetPts.push([r.x[i]!, r.z[i]!, r, i]);
  }
  const nearestStreet = (x: number, z: number): { r: RoadLine; i: number; edge: number } => {
    let best = streetPts[0]!;
    let bd = Infinity;
    for (const p of streetPts) {
      const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return { r: best[2], i: best[3], edge: Math.sqrt(bd) - best[2].def.width / 2 };
  };
  for (const d of ['downtown', 'old', 'mid', 'suburb'] as District[]) {
    const [lo, hi, step] = reach[d];
    for (let x = A.x0 + step / 2; x < A.x1; x += step) {
      for (let z = A.z0 + step / 2; z < A.z1; z += step) {
        const k = at(x, z);
        if (k < 0 || clear[k]! < lo) continue;
        // Nearest road within the raster's reach, else the nearest street.
        let r = roads[near[k]!];
        let qi = -1;
        let edge = clear[k]!;
        if (!r || edge >= 1e3) {
          const q = nearestStreet(x, z);
          r = q.r;
          qi = q.i;
          edge = q.edge;
        }
        const own = onFloor(x, z, 6) ? 'downtown' : STREETS[r.def.id];
        if (own !== d || inPort(x, z)) continue;
        if (edge < lo || edge > hi) continue;
        if (qi < 0) qi = r.nearest(x, z).i;
        // Not on the sea side of the waterfront.
        if (r.def.id === 'waterfront' && (x - r.x[qi]!) * r.leftX(qi) + (z - r.z[qi]!) * r.leftZ(qi) < 0) continue;
        // Square to the nearest street (a little jitter, so the blocks do not line up exactly).
        const q = { i: qi };
        const jx = d === 'downtown' ? 0 : (rand() - 0.5) * step * 0.4;
        const jz = d === 'downtown' ? 0 : (rand() - 0.5) * step * 0.4;
        place(x + jx, z + jz, r.tx[q.i]!, r.tz[q.i]!, d, false);
      }
    }
  }

  // ---- street trees, on the pavements between the buildings ----
  const trees: [number, number, number][] = [];
  const inLot = (x: number, z: number): boolean => {
    const probe: Lot = { x, z, ux: 1, uz: 0, hx: 1.5, hz: 1.5, base: 0, ground: 0, h: 0, kind: 'block', district: 'mid', facade: 0 };
    return neighbours(probe).some((o) => overlaps(probe, o, 0));
  };
  for (const id of order) {
    const r = roads.find((q) => q.def.id === id);
    if (!r || STREETS[id] === 'suburb') continue;
    const hw = r.def.width / 2;
    for (const side of [1, -1]) {
      for (let s = 20 + (side > 0 ? 0 : 11); s < (r.n - 1) * r.ds - 20; s += 22) {
        const i = Math.round(s / r.ds);
        const x = r.x[i]! + r.leftX(i) * side * (hw + 2.2);
        const z = r.z[i]! + r.leftZ(i) * side * (hw + 2.2);
        const c = clearAt(x, z);
        if (c < 1.5 || c > 3 || inLot(x, z)) continue;
        const y = hm.heightAt(x, z);
        if (y < WATER_LEVEL + 1) continue;
        trees.push([x, z, y]);
      }
    }
  }

  let b0 = Infinity;
  let b1 = Infinity;
  let b2 = -Infinity;
  let b3 = -Infinity;
  for (const l of lots) {
    const r = Math.hypot(l.hx, l.hz);
    b0 = Math.min(b0, l.x - r);
    b1 = Math.min(b1, l.z - r);
    b2 = Math.max(b2, l.x + r);
    b3 = Math.max(b3, l.z + r);
  }
  return {
    // The landmarks' reserved sites are not buildings of their own.
    lots: lots.slice(specials),
    twins,
    landmark: lm ?? undefined,
    plaza: pz ?? undefined,
    carPark: cp ? [cp[0] - 48, cp[1] - 40, cp[0] + 48, cp[1] + 40] : undefined,
    trees,
    floor: { rect: floorRect, y: fy },
    bounds: [b0, b1, b2, b3],
  };
}
