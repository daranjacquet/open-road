/**
 * The island: its coastline, the sea floor, the lowlands and the mountains. Pure height functions
 * of (x, z), no three.js; `worldgen.ts` samples them into the heightmap, then flattens the built
 * areas and carves the roads.
 *
 * The relief is deliberately smooth: on open land the shortest noise wavelength is about 250 m, the
 * mountains are a few hand-placed massifs with low-frequency ridges, and the coast falls gently to
 * a shallow shelf. Height changes are long and gradual, as in real country, never sudden bumps.
 */
import { fbm, noise2, smoothstep } from './noise';

export const SEA_LEVEL = 0;

/**
 * The island was drawn on a 6 km map and scaled up by 4/3 (roads long enough to drive for a while):
 * every position and extent below is in the drawing's units, times SCALE.
 */
export const SCALE = 4 / 3;
const scaled = (pts: [number, number][]): [number, number][] => pts.map(([x, z]) => [x * SCALE, z * SCALE]);

/**
 * The coastline, clockwise seen from above (north = -z): smooth closed curve through these
 * points. The bay on the south-east side holds the city and the port.
 */
export const COAST: [number, number][] = scaled([
  [-1700, -2420], [-900, -2580], [-120, -2560], [330, -2800], [720, -2620], [1250, -2480], [1850, -2120],
  [2250, -1550], [2330, -900], [2180, -420], [2380, 50], [2250, 700], [2380, 1150], [2640, 1430], [2380, 1720], [1920, 1830],
  [1520, 1600], [1120, 1520], [800, 1660], [600, 1960], [330, 2260], [-300, 2560], [-1000, 2620],
  [-1700, 2350], [-2200, 1850], [-2550, 1200], [-2330, 760], [-2060, 560], [-2340, 330], [-2720, -200],
  [-2690, -1100], [-2520, -1850],
]);

/** The islet off the east coast (the old military base), joined by the suspension bridge. */
export const ISLET: [number, number][] = scaled([
  [2640, -980], [2820, -930], [2900, -620], [2880, -250], [2780, -60], [2620, -80], [2570, -400], [2580, -760],
]);

/** A mountain massif: a smooth dome stretched along `angle`, carved into ridges by noise. */
export interface Massif {
  x: number;
  z: number;
  /** Peak height above the lowlands (m). */
  h: number;
  /** Radius across and along the main axis (m). */
  r: number;
  long: number;
  angle: number;
}

/** The central mountains: the main summit north-west of centre, an east peak, lower shoulders. */
export const MASSIFS: Massif[] = (
  [
  { x: -420, z: -720, h: 430, r: 1000, long: 1350, angle: 0.7 },
  { x: 420, z: -300, h: 230, r: 760, long: 950, angle: -0.4 },
  { x: -1050, z: -80, h: 190, r: 720, long: 900, angle: 1.2 },
  { x: 720, z: -1220, h: 220, r: 700, long: 860, angle: 0.3 },
  { x: -120, z: 300, h: 120, r: 700, long: 1000, angle: 0.1 },
  { x: -1300, z: -1050, h: 130, r: 560, long: 720, angle: -0.6 },
  ] as Massif[]
).map((m) => ({ ...m, x: m.x * SCALE, z: m.z * SCALE, r: m.r * SCALE, long: m.long * SCALE }));

/**
 * A hill with a plateau on top (a hill town's): level ground over its middle (a gentle crown),
 * then steep flanks falling to the lowlands, bent by spurs and gullies. World units.
 */
export interface Hill {
  x: number;
  z: number;
  /** Height of the plateau's edge above the lowlands, and of the crown above that (m). */
  h: number;
  crown: number;
  /** Half axes across and along (m), the axis's angle, and the plateau's share of the radius. */
  r: number;
  long: number;
  angle: number;
  plateau: number;
}

/** Montalto, the hill town in the south; the knoll of the ruined castle in the north-east. */
export const HILLS: Hill[] = [
  { x: -750, z: 2250, h: 85, crown: 6, r: 560, long: 720, angle: 0.12, plateau: 0.29 },
  { x: 1850, z: -1950, h: 52, crown: 3, r: 160, long: 200, angle: 0.4, plateau: 0.36 },
];

/** Height the hills add at (x, z). */
export function hillHeight(x: number, z: number): number {
  let sum = 0;
  for (const m of HILLS) {
    const dx = x - m.x;
    const dz = z - m.z;
    const c = Math.cos(m.angle);
    const s = Math.sin(m.angle);
    const u = (dx * c + dz * s) / m.long;
    const w = (-dx * s + dz * c) / m.r;
    let t = Math.sqrt(u * u + w * w);
    if (t >= 1.15) continue;
    // Spurs and gullies down the flanks (none on the plateau).
    t += 0.07 * fbm(x / 170, z / 170, 2, 611) * smoothstep(m.plateau, m.plateau + 0.25, t);
    if (t >= 1) continue;
    const k = smoothstep(1, m.plateau, t);
    // Concave toes: the slope eases out into the plain.
    sum += m.h * k * k * (3 - 2 * k) * 0.5 + m.h * k * 0.5;
    if (t < m.plateau) sum += m.crown * (1 - (t / m.plateau) ** 2);
  }
  return sum;
}

/** Closed centripetal Catmull-Rom through the points, sampled about every `step` m. */
export function smoothLoop(points: [number, number][], step: number): Float64Array {
  const n = points.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    const d = (a: [number, number], b: [number, number]): number => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0;
    const t1 = t0 + d(p0, p1);
    const t2 = t1 + d(p1, p2);
    const t3 = t2 + d(p2, p3);
    const segs = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let s = 0; s < segs; s++) {
      const t = t1 + ((t2 - t1) * s) / segs;
      const pt = [0, 0];
      for (let k = 0; k < 2; k++) {
        const a1 = ((t1 - t) * p0[k]! + (t - t0) * p1[k]!) / (t1 - t0);
        const a2 = ((t2 - t) * p1[k]! + (t - t1) * p2[k]!) / (t2 - t1);
        const a3 = ((t3 - t) * p2[k]! + (t - t2) * p3[k]!) / (t3 - t2);
        const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
        const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
        pt[k] = ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
      }
      out.push(pt[0]!, pt[1]!);
    }
  }
  return Float64Array.from(out);
}

/**
 * Signed distance to the shore (m), positive on land, sampled on a grid over the world square and
 * read back bilinearly. Exact within `cap` m of the coast, clamped to +-cap beyond.
 */
export class ShoreField {
  private readonly v: Float32Array;
  private readonly n: number;
  private readonly half: number;

  constructor(
    size: number,
    private readonly step = 16,
    readonly cap = 1200,
  ) {
    const loops = [smoothLoop(COAST, 12), smoothLoop(ISLET, 12)];
    const n = (this.n = Math.ceil(size / step) + 1);
    const half = (this.half = size / 2);
    const v = (this.v = new Float32Array(n * n));
    // Inside or out: scanline crossings of every loop, row by row (even-odd over all loops).
    const inside = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) {
      const z = j * step - half;
      const xs: number[] = [];
      for (const L of loops) {
        const m = L.length / 2;
        for (let s = 0; s < m; s++) {
          const ax = L[s * 2]!;
          const az = L[s * 2 + 1]!;
          const bx = L[((s + 1) % m) * 2]!;
          const bz = L[((s + 1) % m) * 2 + 1]!;
          if (az <= z !== bz <= z) xs.push(ax + ((z - az) / (bz - az)) * (bx - ax));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k]! + half) / step));
        const i1 = Math.min(n - 1, Math.floor((xs[k + 1]! + half) / step));
        for (let i = i0; i <= i1; i++) inside[i * n + j] = 1;
      }
    }
    // Distance to the nearest segment, segments bucketed on a coarse grid.
    const B = 200;
    const bn = Math.ceil(size / B) + 1;
    const buckets: number[][] = Array.from({ length: bn * bn }, () => []);
    const segs: number[] = [];
    for (const L of loops) {
      const m = L.length / 2;
      for (let s = 0; s < m; s++) {
        const id = segs.length;
        const ax = L[s * 2]!;
        const az = L[s * 2 + 1]!;
        const bx = L[((s + 1) % m) * 2]!;
        const bz = L[((s + 1) % m) * 2 + 1]!;
        segs.push(ax, az, bx, bz);
        const bi = Math.floor(((ax + bx) / 2 + half) / B);
        const bj = Math.floor(((az + bz) / 2 + half) / B);
        if (bi >= 0 && bj >= 0 && bi < bn && bj < bn) buckets[bi * bn + bj]!.push(id);
      }
    }
    const reach = Math.ceil(cap / B) + 1;
    for (let i = 0; i < n; i++) {
      const x = i * step - half;
      const bi = Math.floor((x + half) / B);
      for (let j = 0; j < n; j++) {
        const z = j * step - half;
        const bj = Math.floor((z + half) / B);
        let best = cap * cap;
        for (let a = Math.max(0, bi - reach); a <= Math.min(bn - 1, bi + reach); a++) {
          for (let b = Math.max(0, bj - reach); b <= Math.min(bn - 1, bj + reach); b++) {
            for (const id of buckets[a * bn + b]!) {
              const ax = segs[id]!;
              const az = segs[id + 1]!;
              const dx = segs[id + 2]! - ax;
              const dz = segs[id + 3]! - az;
              const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
              const d = (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2;
              if (d < best) best = d;
            }
          }
        }
        const d = Math.sqrt(best);
        // Coves and headlands: the shore wanders a little around the drawn line.
        v[i * n + j] = (inside[i * n + j] ? d : -d) + coastWander(x, z);
      }
    }
  }

  /** Signed distance (m), positive inland. */
  at(x: number, z: number): number {
    const { n, half, step, v } = this;
    const max = n - 1.0001;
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
  }
}

/** How far (m) the real shore strays from the drawn coastline: coves, points, small bays. */
function coastWander(x: number, z: number): number {
  return 75 * fbm(x / 700, z / 700, 3, 17) + 22 * fbm(x / 190, z / 190, 2, 19);
}

/**
 * Ridged noise in [0, 1] with rounded crests (a soft absolute value): ridges and valleys without
 * knife edges.
 */
export function softRidged(x: number, z: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    const t = noise2(x, z, seed + o * 31) * 2 - 1;
    let n = 1 - Math.sqrt(t * t + 0.012);
    n *= n * weight;
    weight = Math.min(1, n * 2);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    const nx = x * 1.7 + z * 1.1;
    z = z * 1.7 - x * 1.1;
    x = nx;
  }
  return sum / norm;
}

/** How much of the coast at (x, z) is a low bluff (1) rather than a beach (0). */
export function bluff(x: number, z: number): number {
  return smoothstep(0.05, 0.4, fbm(x / 1300, z / 1300, 2, 7));
}

/** Circles (x, z, radius) kept clear of the spurs and gullies on the mountainsides. */
const FOLD_FREE: [number, number, number][] = [[-250, -260, 260]];

/** Height of the mountains above the lowlands at (x, z) (0 away from them). */
export function mountainHeight(x: number, z: number): number {
  // Warp the domain a little so the massifs are not perfect ellipses.
  const wx = x + 180 * fbm(x / 900, z / 900, 2, 211);
  const wz = z + 180 * fbm(x / 900, z / 900, 2, 223);
  let sum = 0;
  let mask = 0;
  let fold = 0;
  let foldW = 0;
  for (const m of MASSIFS) {
    const dx = wx - m.x;
    const dz = wz - m.z;
    const c = Math.cos(m.angle);
    const s = Math.sin(m.angle);
    const u = (dx * c + dz * s) / m.long;
    const w = (-dx * s + dz * c) / m.r;
    const t = Math.sqrt(u * u + w * w);
    if (t >= 1) continue;
    // Concave flanks, a rounded summit.
    const f = (1 - t ** 1.5) ** 2;
    sum += m.h * f;
    mask = Math.max(mask, f);
    // Spurs and gullies down the flanks, one every 250 m or so round the massif (bent by noise,
    // so they wander and fork): what a road across the slope winds in and out of, turning back
    // in hairpins on the spurs.
    const spokes = Math.round((Math.PI * (m.r + m.long) * 0.55) / 290);
    const a = (Math.atan2(w, u) / (2 * Math.PI)) * spokes + 0.9 * fbm(wx / 520, wz / 520, 2, 503) + 0.35 * fbm(wx / 160, wz / 160, 2, 509);
    const ridge = Math.cos(2 * Math.PI * a);
    // Rounded spurs, narrower gullies.
    const shape = ridge > 0 ? Math.sqrt(ridge) : -(ridge * ridge);
    const depth = m.h * 0.065 * smoothstep(0.22, 0.5, t) * smoothstep(0.92, 0.68, t) * (0.7 + 0.5 * (fbm(wx / 700, wz / 700, 2, 521) * 0.5 + 0.5));
    fold += shape * depth * f;
    foldW += f;
  }
  if (sum <= 0) return 0;
  // No gullies over the tunnel's south portal (the hillside stands whole above its mouth), and
  // none on the last slopes down to the lowlands (they fan out and fill in there).
  for (const [fx, fz, fr] of FOLD_FREE) fold *= smoothstep(fr * 0.6, fr, Math.hypot(x - fx, z - fz));
  fold *= smoothstep(25, 90, sum);
  // Ridges and valleys: low-frequency ridged noise with rounded crests, stronger up high.
  const r = softRidged(wx / 1500, wz / 1500, 4, 307);
  return sum * (0.62 + 0.62 * r * smoothstep(0, 0.4, mask)) + (foldW > 0 ? fold / foldW : 0) * smoothstep(0, 0.12, mask);
}

/** The lowlands: broad swells and rolling country, rising slowly inland. */
export function lowlandHeight(x: number, z: number, shore: number): number {
  const inland = smoothstep(60, 900, shore);
  const swell = 26 * (fbm(x / 1500, z / 1500, 3, 401) * 0.5 + 0.5);
  const roll = 9 * (fbm(x / 520, z / 520, 2, 409) * 0.5 + 0.5);
  // Hill country in places (the west above all), plains elsewhere.
  const hilly = Math.max(smoothstep(-0.15, 0.45, fbm(x / 2600, z / 2600, 2, 431)), smoothstep(-1300 * SCALE, -2100 * SCALE, x) * 0.9);
  const hills = 75 * hilly * Math.pow(fbm(x / 760, z / 760, 3, 433) * 0.5 + 0.5, 1.4);
  return 4 + inland * (8 + swell + roll + hills);
}

/** The coast: sea floor below the shore, a beach or a low bluff above it. */
export function coastHeight(x: number, z: number, shore: number): number {
  if (shore < 0) {
    const d = -shore;
    // A shallow shelf, then deeper water.
    return SEA_LEVEL - 1.2 - 6 * smoothstep(0, 120, d) - 26 * smoothstep(80, 900, d);
  }
  const b = bluff(x, z);
  // Beach: 1 m in 25 m at first. Bluff: up 14 m over about 120 m.
  const beach = shore * 0.04;
  const cliff = 14 * smoothstep(0, 130, shore) + shore * 0.02;
  return SEA_LEVEL - 1.2 + 1.2 * smoothstep(0, 25, shore) + beach * (1 - b) + cliff * b;
}

/** The whole natural relief at (x, z), before the built areas, the lake and the roads. */
export function naturalHeight(x: number, z: number, shore: number): number {
  const coast = coastHeight(x, z, shore);
  if (shore <= 0) return coast;
  // From the coast profile to the lowlands over the first few hundred metres inland.
  const k = smoothstep(30, 380, shore);
  const land = lowlandHeight(x, z, shore);
  const base = coast * (1 - k) + Math.max(coast, land) * k;
  return base + (mountainHeight(x, z) + hillHeight(x, z)) * smoothstep(0, 600, shore);
}

/**
 * Thermal erosion on a height grid (n x n, column-major like the heightmap): wherever the ground
 * between two neighbours is steeper than `talus` (rise over run), material slides down until it
 * is not. Rounds off the steepest faces into scree slopes; gentle ground is untouched.
 */
export function erode(v: Float32Array, n: number, cell: number, talus: number, iterations: number): void {
  const maxD = talus * cell;
  const maxDiag = talus * cell * Math.SQRT2;
  const delta = new Float32Array(n * n);
  for (let it = 0; it < iterations; it++) {
    delta.fill(0);
    let moved = 0;
    for (let i = 1; i < n - 1; i++) {
      for (let j = 1; j < n - 1; j++) {
        const k = i * n + j;
        const h = v[k]!;
        // Each cell sheds a quarter of its excess towards each lower neighbour.
        for (let a = -1; a <= 1; a++) {
          for (let b = -1; b <= 1; b++) {
            if (!a && !b) continue;
            const m = k + a * n + b;
            const d = h - v[m]!;
            const lim = a && b ? maxDiag : maxD;
            if (d > lim) {
              const s = (d - lim) * 0.12;
              delta[k] -= s;
              delta[m] += s;
              moved += s;
            }
          }
        }
      }
    }
    for (let k = 0; k < n * n; k++) v[k] += delta[k]!;
    if (moved < 1e-3) break;
  }
}
