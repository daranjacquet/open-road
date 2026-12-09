/**
 * Lays a road out over the terrain between waypoints, the way road builders do in hilly country:
 * the shortest line whose grade stays within a limit, so on a steep face it traverses the slope
 * and turns back on itself in hairpins rather than climbing straight. A* over a grid with a
 * 32-direction stencil; the result is thinned to control points for a smooth curve.
 *
 * Pure (no three.js): runs in the world worker.
 */

import { smoothstep } from './noise';

export interface RoutePlan {
  /** Steepest grade the planner may use (a little under the road's own limit). */
  grade: number;
  /** Grid spacing (m). */
  cell?: number;
  /** Cost of turning round (in metres of road): higher = longer traverses, fewer hairpins. */
  turn?: number;
  /** Radius of the hairpins (m): each sharp turn is opened out into a loop this wide. */
  hairpin?: number;
  /** Least distance (m) between two stretches of one leg (stacked switchbacks). */
  gap?: number;
  /**
   * Bends put into every straight longer than about 110 m (m: how far the road swings either
   * side, less on a steep cross slope): a pass for driving, no long straights.
   */
  meander?: number;
}

/** Extra cost per metre at (x, z) (water, built areas...): 0 for none, Infinity to forbid. */
export type CostField = (x: number, z: number) => number;

// The 32-direction stencil (every primitive step up to 3 cells): fine enough in direction to
// follow a contour across a slope of 65 % within a 10 % grade.
const STEPS: [number, number][] = [];
for (let a = -3; a <= 3; a++) {
  for (let b = -3; b <= 3; b++) {
    const gcd = (p: number, q: number): number => (q ? gcd(q, p % q) : Math.abs(p));
    if ((a || b) && gcd(Math.abs(a), Math.abs(b)) === 1) STEPS.push([a, b]);
  }
}

// Where a step longer than one cell is checked on the way (fractions of the step).
const MID = [1 / 3, 1 / 2, 2 / 3];

/** A binary min-heap of node indices keyed by a float array. */
class Heap {
  private items: number[] = [];
  constructor(private readonly key: Float64Array) {}
  get size(): number {
    return this.items.length;
  }
  push(v: number): void {
    const a = this.items;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.key[a[p]!]! <= this.key[v]!) break;
      a[i] = a[p]!;
      i = p;
    }
    a[i] = v;
  }
  pop(): number {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= a.length) break;
        const r = l + 1;
        const c = r < a.length && this.key[a[r]!]! < this.key[a[l]!]! ? r : l;
        if (this.key[a[c]!]! >= this.key[last]!) break;
        a[i] = a[c]!;
        i = c;
      }
      a[i] = last;
    }
    return top;
  }
}

/** One leg of the route, from a to b, as a list of grid points (world x, z). */
function leg(
  a: [number, number],
  b: [number, number],
  height: (x: number, z: number) => number,
  extra: CostField,
  plan: RoutePlan,
  /** The way the road comes in to `a` (the previous leg's last heading): it sets off that way. */
  heading?: [number, number],
): [number, number][] {
  const c = plan.cell ?? 12;
  const margin = Math.max(220, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.6);
  const x0 = Math.min(a[0], b[0]) - margin;
  const z0 = Math.min(a[1], b[1]) - margin;
  const nx = Math.ceil((Math.max(a[0], b[0]) + margin - x0) / c) + 1;
  const nz = Math.ceil((Math.max(a[1], b[1]) + margin - z0) / c) + 1;
  const N = nx * nz;
  const hs = new Float32Array(N);
  const ex = new Float32Array(N);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = x0 + i * c;
      const z = z0 + j * c;
      hs[i * nz + j] = height(x, z);
      ex[i * nz + j] = extra(x, z);
    }
  }
  const node = (p: [number, number]): number => {
    const i = Math.min(nx - 1, Math.max(0, Math.round((p[0] - x0) / c)));
    const j = Math.min(nz - 1, Math.max(0, Math.round((p[1] - z0) / c)));
    return i * nz + j;
  };
  const start = node(a);
  const goal = node(b);
  const gi = Math.floor(goal / nz);
  const gj = goal % nz;
  // A* over (node, heading) states: turning costs, so the road runs in long traverses and turns
  // back in a few real hairpins instead of zigzagging every few metres.
  const D = STEPS.length;
  const S = N * D;
  const g = new Float32Array(S).fill(Infinity);
  const f = new Float64Array(S).fill(Infinity);
  const from = new Int32Array(S).fill(-1);
  const closed = new Uint8Array(S);
  const heap = new Heap(f);
  const unit = STEPS.map(([di, dj]) => {
    const l = Math.hypot(di, dj);
    return [di / l, dj / l] as const;
  });
  const turnK = plan.turn ?? 45;
  const si = Math.floor(start / nz);
  const sj = start % nz;
  const h0 = Math.hypot(gi - si, gj - sj) * c;
  for (let d = 0; d < D; d++) {
    // On from the previous leg (within 40 degrees), not back on itself at the waypoint.
    if (heading && unit[d]![0] * heading[0] + unit[d]![1] * heading[1] < 0.77) continue;
    const st = start * D + d;
    g[st] = 0;
    f[st] = h0;
    heap.push(st);
  }
  const maxG = plan.grade;
  // Near the ends (junctions on sloping ground) the grade may be exceeded a little.
  const nearEnd = 40 / c;
  const joinR = 30 / c;
  let found = -1;
  while (heap.size) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    const cn = Math.floor(cur / D);
    const cd = cur - cn * D;
    if (cn === goal) {
      found = cur;
      break;
    }
    const ci = Math.floor(cn / nz);
    const cj = cn % nz;
    const fromStart = Math.hypot(ci - si, cj - sj);
    const fromGoal = Math.hypot(ci - gi, cj - gj);
    const loose = fromStart < nearEnd || fromGoal < nearEnd;
    // Out-of-bounds ground (another road) may be crossed only right at the ends, so a road
    // leaves the one it starts on, and meets the one it ends on, more or less square to it.
    const atEnd = fromStart < joinR || fromGoal < joinR;
    const [ux, uz] = unit[cd]!;
    for (let d = 0; d < D; d++) {
      const [di, dj] = STEPS[d]!;
      const ni = ci + di;
      const nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
      const nb = ni * nz + nj;
      const ns = nb * D + d;
      if (closed[ns]) continue;
      // Out of bounds, except right at the ends (a road joins another there).
      // Into a no-go cell only straight out of the start or straight in to the goal (a junction).
      let e = ex[nb]!;
      if (e === Infinity && atEnd) {
        const away = Math.hypot(ni - si, nj - sj) > fromStart && fromStart < joinR;
        const closer = Math.hypot(ni - gi, nj - gj) < fromGoal && fromGoal < joinR;
        if (away || closer) e = 3;
      }
      if (e === Infinity) continue;
      // A long step must not hop over a road or a no-go strip either.
      if (!atEnd && (Math.abs(di) > 1 || Math.abs(dj) > 1)) {
        let blocked = false;
        for (const t of MID) {
          const m = Math.round(ci + di * t) * nz + Math.round(cj + dj * t);
          if (ex[m] === Infinity) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
      }
      const len = Math.hypot(di, dj) * c;
      const grade = Math.abs(hs[nb]! - hs[cn]!) / len;
      if (grade > maxG * (loose ? 1.8 : 1)) continue;
      const r = grade / maxG;
      const [vx, vz] = unit[d]!;
      const turn = cn === start ? 0 : 1 - (ux * vx + uz * vz);
      const cost = len * (1 + 0.5 * r * r + e) + turnK * turn;
      const ng = g[cur]! + cost;
      if (ng < g[ns]!) {
        g[ns] = ng;
        from[ns] = cur;
        f[ns] = ng + Math.hypot(gi - ni, gj - nj) * c;
        heap.push(ns);
      }
    }
  }
  if (found < 0) {
    // No way through within the grade: a straight line (the road builder then bridges or cuts).
    console.warn(`route planner: no path from ${a} to ${b} within ${(maxG * 100).toFixed(0)} %`);
    return [
      [a[0], a[1]],
      [b[0], b[1]],
    ];
  }
  const path: [number, number][] = [];
  for (let k = found; k !== -1; k = from[k]!) {
    const n = Math.floor(k / D);
    path.push([x0 + Math.floor(n / nz) * c, z0 + (n % nz) * c]);
  }
  path.reverse();
  path[0] = [a[0], a[1]];
  path[path.length - 1] = [b[0], b[1]];
  return path;
}

/**
 * A leg whose own stretches keep apart: where the path comes back within `gap` metres of itself
 * (two legs of a switchback stacked too tightly on a steep face), the ground around the later
 * stretch is made dearer and the leg laid again, a few times at most.
 */
function spacedLeg(
  a: [number, number],
  b: [number, number],
  height: (x: number, z: number) => number,
  extra: CostField,
  plan: RoutePlan,
  heading?: [number, number],
): [number, number][] {
  const gap = plan.gap ?? 0;
  let path = leg(a, b, height, extra, plan, heading);
  if (!gap) return path;
  const pen: [number, number][] = [];
  // Around each stretch that came back too close: dearer ground, so the next try swings wider.
  const reach = gap * 0.6;
  const cost: CostField = (x, z) => {
    const e = extra(x, z);
    if (e === Infinity) return e;
    let add = 0;
    for (const [px, pz] of pen) if (Math.abs(px - x) < reach && Math.abs(pz - z) < reach) add += 8;
    return e + Math.min(add, 40);
  };
  const closeTo = (p: [number, number][]): [number, number][] => {
    const along: number[] = [0];
    for (let i = 1; i < p.length; i++) along.push(along[i - 1]! + Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
    const close: [number, number][] = [];
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        const apart = along[j]! - along[i]!;
        const d = Math.hypot(p[j]![0] - p[i]![0], p[j]![1] - p[i]![1]);
        // Legs of a switchback too close, or a small loop that crosses itself (a bridge).
        if ((apart >= gap * 4 && d < gap) || (apart >= 50 && d < 18)) close.push(p[j]!);
      }
    }
    return close;
  };
  let best = path;
  let bestClose = closeTo(path).length;
  for (let tries = 0; tries < 8 && bestClose; tries++) {
    pen.push(...closeTo(path));
    const again = leg(a, b, height, cost, plan, heading);
    if (again.length < 3) break;
    path = again;
    const c = closeTo(path).length;
    if (c < bestClose) {
      best = path;
      bestClose = c;
    }
  }
  path = best;
  return path;
}

/** Douglas-Peucker thinning (m tolerance), keeping both ends. */
function thin(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [ax, az] = pts[i]!;
    const [bx, bz] = pts[j]!;
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    let worst = -1;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const [px, pz] = pts[k]!;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
      const d = Math.hypot(px - ax - t * dx, pz - az - t * dz);
      if (d > worst) {
        worst = d;
        at = k;
      }
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([i, at], [at, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/**
 * Hairpins: wherever the route turns back on itself (by more than ~110 degrees) within a short
 * stretch, the corner or the cluster of corners is replaced by a loop of at least `radius`,
 * a teardrop between close legs and a half circle between legs further apart.
 */
function openHairpins(pts: [number, number][], radius: number): [number, number][] {
  const out: [number, number][] = [pts[0]!];
  const R = radius;
  const [x0, z0] = pts[0]!;
  const [x1, z1] = pts[pts.length - 1]!;
  const dir = (a: [number, number], b: [number, number]): [number, number] => {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  let i = 1;
  while (i + 1 < pts.length) {
    const [ux, uz] = dir(pts[i - 1]!, pts[i]!);
    // The shortest run of corners i..j that turns back, no longer than 2.2 R.
    let j = -1;
    let run = 0;
    for (let k = i; k + 1 < pts.length; k++) {
      if (k > i) run += Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]);
      if (run > R * 2.2) break;
      const [vx, vz] = dir(pts[k]!, pts[k + 1]!);
      if (ux * vx + uz * vz < -0.35) {
        j = k;
        break;
      }
    }
    // Its middle; not right at a junction (the loop would reach it).
    let px = 0;
    let pz = 0;
    if (j >= 0) {
      for (let k = i; k <= j; k++) {
        px += pts[k]![0] / (j - i + 1);
        pz += pts[k]![1] / (j - i + 1);
      }
    }
    if (j < 0 || Math.min(Math.hypot(px - x0, pz - z0), Math.hypot(px - x1, pz - z1)) < R * 2.5) {
      out.push(pts[i]!);
      i++;
      continue;
    }
    const [vx, vz] = dir(pts[j]!, pts[j + 1]!);
    // Forward (beyond the apex) and across (from the incoming leg towards the outgoing one).
    let fx = ux - vx;
    let fz = uz - vz;
    const lf = Math.hypot(fx, fz) || 1;
    fx /= lf;
    fz /= lf;
    let sx = -fz;
    let sz = fx;
    const [ax, az] = pts[i - 1]!;
    const [bx, bz] = pts[j + 1]!;
    if (sx * (bx - ax) + sz * (bz - az) < 0) {
      sx = -sx;
      sz = -sz;
    }
    // Half the distance between the legs, at least 0.75 R: the loop's half width.
    const legs = Math.abs((pts[j]![0] - pts[i]![0]) * sx + (pts[j]![1] - pts[i]![1]) * sz);
    const h = Math.max(R * 0.75, legs / 2);
    const k = h / 0.75;
    const loop: [number, number][] = [
      [px - fx * k * 0.2 - sx * h, pz - fz * k * 0.2 - sz * h],
      [px + fx * k * 0.55 - sx * h * 0.93, pz + fz * k * 0.55 - sz * h * 0.93],
      [px + fx * k * 1.05, pz + fz * k * 1.05],
      [px + fx * k * 0.55 + sx * h * 0.93, pz + fz * k * 0.55 + sz * h * 0.93],
      [px - fx * k * 0.2 + sx * h, pz - fz * k * 0.2 + sz * h],
    ];
    out.push(...loop);
    i = j + 1;
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/**
 * Control points for a road through the waypoints, following the terrain within `plan.grade`.
 * Consecutive points are at least ~14 m apart so the curve through them stays smooth.
 */
export function planRoute(
  waypoints: [number, number][],
  height: (x: number, z: number) => number,
  extra: CostField,
  plan: RoutePlan,
  /** Legs laid straight rather than over the ground (a tunnel). */
  straight: (a: [number, number], b: [number, number]) => boolean = () => false,
): [number, number][] {
  const out: [number, number][] = [];
  // The legs already laid, bucketed: a later leg keeps clear of them (except where it starts,
  // on the end of the previous one).
  const B = 16;
  const clear = 18;
  const laid = new Map<number, [number, number][]>();
  const key = (i: number, j: number): number => (i + 4096) * 8192 + (j + 4096);
  const nearLaid = (x: number, z: number, r: number): boolean => {
    const bi = Math.floor(x / B);
    const bj = Math.floor(z / B);
    for (let a = -2; a <= 2; a++) {
      for (let b = -2; b <= 2; b++) {
        for (const [px, pz] of laid.get(key(bi + a, bj + b)) ?? []) if (Math.hypot(px - x, pz - z) < r) return true;
      }
    }
    return false;
  };
  let heading: [number, number] | undefined;
  for (let k = 0; k + 1 < waypoints.length; k++) {
    const wa = waypoints[k]!;
    const wb = waypoints[k + 1]!;
    // Where the road turns back at the waypoint it sets out from (a hairpin there), it may run
    // close beside the leg before (the two climb apart from the apex), the clearance growing to
    // full 90 m out.
    const prev = waypoints[k - 1];
    const back =
      !!prev &&
      (wa[0] - prev[0]) * (wb[0] - wa[0]) + (wa[1] - prev[1]) * (wb[1] - wa[1]) < -0.3 * Math.hypot(wa[0] - prev[0], wa[1] - prev[1]) * Math.hypot(wb[0] - wa[0], wb[1] - wa[1]);
    const avoid: CostField = (x, z) => {
      if (!laid.size) return extra(x, z);
      const r = back ? clear * Math.min(1, Math.hypot(x - wa[0], z - wa[1]) / 90) : clear;
      return r > 1 && nearLaid(x, z, r) ? Infinity : extra(x, z);
    };
    const direct = straight(wa, wb);
    let path: [number, number][];
    if (direct) {
      // Points every ~20 m keep the curve through them straight.
      const steps = Math.max(1, Math.round(Math.hypot(wb[0] - wa[0], wb[1] - wa[1]) / 20));
      path = [];
      for (let s = 0; s <= steps; s++) path.push([wa[0] + ((wb[0] - wa[0]) * s) / steps, wa[1] + ((wb[1] - wa[1]) * s) / steps]);
    } else path = spacedLeg(wa, wb, height, avoid, plan, heading);
    // The heading it arrives with (over its last 20 m or so), for the next leg to set off on.
    const tail = path[Math.max(0, path.length - 3)]!;
    const end = path[path.length - 1]!;
    const tl = Math.hypot(end[0] - tail[0], end[1] - tail[1]);
    heading = tl > 1e-6 ? [(end[0] - tail[0]) / tl, (end[1] - tail[1]) / tl] : undefined;
    for (const [px, pz] of path) {
      const kk = key(Math.floor(px / B), Math.floor(pz / B));
      const list = laid.get(kk);
      if (list) list.push([px, pz]);
      else laid.set(kk, [[px, pz]]);
    }
    const pts = direct ? path : thin(path, 3.5);
    for (let i = k === 0 ? 0 : 1; i < pts.length; i++) {
      const p = pts[i]!;
      const last = out[out.length - 1];
      const isEnd = k + 2 === waypoints.length && i === pts.length - 1;
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 14) {
        if (isEnd && out.length > 1) out[out.length - 1] = p;
        continue;
      }
      out.push(p);
    }
  }
  const opened = plan.hairpin ? openHairpins(untangle(out), plan.hairpin) : untangle(out);
  const bent = plan.meander ? meander(opened, plan.meander, height, extra) : opened;
  let fin = relax(bent, plan.hairpin ?? 14);
  // A loop the relaxing left crossing itself (a leg overshooting a waypoint and coming back to
  // it): cut out, and the line relaxed again.
  const cut = untangle(fin);
  if (cut.length < fin.length) fin = relax(cut, plan.hairpin ?? 14);
  return fin;
}

/**
 * Small loops cut out: where the line crosses itself within 300 m (two legs meeting at a
 * waypoint, the second setting off back over the first), it goes straight on at the crossing.
 */
function untangle(pts: [number, number][]): [number, number][] {
  const out = pts.slice();
  const cross = (a: [number, number], b: [number, number], c: [number, number], d: [number, number]): [number, number] | undefined => {
    const r = [b[0] - a[0], b[1] - a[1]];
    const q = [d[0] - c[0], d[1] - c[1]];
    const den = r[0]! * q[1]! - r[1]! * q[0]!;
    if (Math.abs(den) < 1e-9) return undefined;
    const t = ((c[0] - a[0]) * q[1]! - (c[1] - a[1]) * q[0]!) / den;
    const u = ((c[0] - a[0]) * r[1]! - (c[1] - a[1]) * r[0]!) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? [a[0] + r[0]! * t, a[1] + r[1]! * t] : undefined;
  };
  for (let i = 0; i + 1 < out.length; i++) {
    let along = 0;
    for (let j = i + 2; j + 1 < out.length; j++) {
      along += Math.hypot(out[j]![0] - out[j - 1]![0], out[j]![1] - out[j - 1]![1]);
      if (along > 300) break;
      const p = cross(out[i]!, out[i + 1]!, out[j]!, out[j + 1]!);
      if (p) {
        out.splice(i + 1, j - i, p);
        break;
      }
    }
  }
  return out;
}

/**
 * Straights broken into bends: wherever the line runs straight for more than about 110 m, it
 * swings from side to side, a half wave every 55 to 90 m (varying, the side and size of each
 * swing from a hash of where it is), easing in and out at the straight's ends. Each swing is
 * kept small enough on a cross slope that the road stays near the ground, and is cut short where
 * it would come near no-go ground (another road) or another stretch of this one.
 */
function meander(pts: [number, number][], amp: number, height: (x: number, z: number) => number, extra: CostField): [number, number][] {
  const step = 4;
  const dense: [number, number][] = [pts[0]!];
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const m = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let s = 1; s <= m; s++) dense.push([a[0] + ((b[0] - a[0]) * s) / m, a[1] + ((b[1] - a[1]) * s) / m]);
  }
  const n = dense.length;
  if (n < 40) return pts;
  const heading = (i: number): number => {
    const a = dense[Math.max(0, i - 3)]!;
    const b = dense[Math.min(n - 1, i + 3)]!;
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  const h = Array.from({ length: n }, (_, i) => heading(i));
  const turn = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  // Straight, or near enough: the heading changes by less than 11 degrees over 40 m.
  const straight = new Uint8Array(n);
  for (let i = 5; i < n - 5; i++) straight[i] = turn(h[i - 5]!, h[i + 5]!) < 0.2 ? 1 : 0;
  const hash = (x: number, z: number): number => {
    const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const out = dense.map((p) => [p[0], p[1]] as [number, number]);
  // Far enough from the rest of the line (not the stretch being bent) and from no-go ground.
  const clear = (x: number, z: number, from: number, to: number): boolean => {
    if (extra(x, z) === Infinity) return false;
    for (let j = 0; j < n; j += 2) {
      if (j > from - 40 && j < to + 40) continue;
      if (Math.hypot(dense[j]![0] - x, dense[j]![1] - z) < 30) return false;
    }
    return true;
  };
  let i = 0;
  while (i < n) {
    if (!straight[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && straight[j + 1]) j++;
    const len = (j - i) * step;
    if (len >= 110) {
      const halves = Math.max(2, Math.round(len / 72));
      const [x0, z0] = dense[i]!;
      const [x1, z1] = dense[j]!;
      const L = Math.hypot(x1 - x0, z1 - z0) || 1;
      // Across the straight.
      const nx = -(z1 - z0) / L;
      const nz = (x1 - x0) / L;
      let side = hash(x0, z0) < 0.5 ? 1 : -1;
      for (let k = 0; k < halves; k++) {
        const a = i + Math.round(((j - i) * k) / halves);
        const b = i + Math.round(((j - i) * (k + 1)) / halves);
        const [mx, mz] = dense[Math.round((a + b) / 2)]!;
        // How steeply the ground falls across the road: a swing of `amp` moves it up or down.
        const cross = Math.abs(height(mx + nx * 10, mz + nz * 10) - height(mx - nx * 10, mz - nz * 10)) / 20;
        let A = side * amp * (0.65 + 0.7 * hash(mx, mz));
        A = Math.sign(A) * Math.min(Math.abs(A), 3 / Math.max(cross, 1e-3));
        // Less wherever the swing would come near something.
        for (let tries = 0; tries < 4 && !clear(mx + nx * A * 1.6, mz + nz * A * 1.6, a, b); tries++) A *= 0.5;
        for (let q = a; q <= b; q++) {
          const u = (q - i) / (j - i);
          // Eased in and out at the straight's ends (no kink where it meets the bends either side).
          const ease = Math.min(1, Math.min(u, 1 - u) / 0.18);
          const w = ease * ease * (3 - 2 * ease);
          const o = A * Math.sin((Math.PI * (q - a)) / Math.max(1, b - a)) * w;
          out[q] = [dense[q]![0] + nx * o, dense[q]![1] + nz * o];
        }
        side = -side;
      }
    }
    i = j + 1;
  }
  // Back to a point every 12 m or so.
  const thinned: [number, number][] = [out[0]!];
  for (let k = 3; k < n - 1; k += 3) thinned.push(out[k]!);
  thinned.push(out[n - 1]!);
  return thinned;
}

/**
 * A flowing line: the planned polyline resampled every 6 m and relaxed (Taubin smoothing, which
 * rounds corners without shrinking the curves), so no corner is sharper than the planner meant and
 * every bend eases in and out. The ends stay put; long straight legs stay straight. The result is
 * thinned back to a point every 12 m or so.
 */
export function relax(points: [number, number][], minRadius: number): [number, number][] {
  if (points.length < 3) return points;
  const dense: [number, number][] = [points[0]!];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const m = Math.max(1, Math.round(len / 6));
    for (let s = 1; s <= m; s++) dense.push([a[0] + ((b[0] - a[0]) * s) / m, a[1] + ((b[1] - a[1]) * s) / m]);
  }
  const n = dense.length;
  const xs = Float64Array.from(dense, (p) => p[0]);
  const zs = Float64Array.from(dense, (p) => p[1]);
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  const step = (f: number): void => {
    for (let i = 1; i < n - 1; i++) {
      tx[i] = xs[i]! + f * ((xs[i - 1]! + xs[i + 1]!) / 2 - xs[i]!);
      tz[i] = zs[i]! + f * ((zs[i - 1]! + zs[i + 1]!) / 2 - zs[i]!);
    }
    for (let i = 1; i < n - 1; i++) {
      xs[i] = tx[i]!;
      zs[i] = tz[i]!;
    }
  };
  // More passes for wider minimum radii (smoothing reaches about sqrt(passes) samples).
  const passes = Math.round(Math.min(120, Math.max(30, minRadius * 2.5)));
  for (let it = 0; it < passes; it++) {
    step(0.5);
    step(-0.53);
  }
  // Where a turn is still tighter than minRadius (a hairpin between close legs), the legs either
  // side of its apex are pushed apart (across the turn, not beyond it, which would sharpen it):
  // the turn opens into a rounder bulb.
  const k = 2;
  const reach = Math.ceil((minRadius * 2.2) / 6);
  // Rounded, then pushed apart, then rounded again (pushing legs apart can sharpen a turn).
  const roundTurns = (): void => {
    for (let it = 0; it < 40; it++) {
      let tight = false;
      for (let i = k + 1; i < n - k - 1; i++) {
        const ax = xs[i - k]!,
          az = zs[i - k]!,
          bx = xs[i]!,
          bz = zs[i]!,
          cx = xs[i + k]!,
          cz = zs[i + k]!;
        const d = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz));
        if (Math.abs(d) < 1e-9) continue;
        const a2 = ax * ax + az * az,
          b2 = bx * bx + bz * bz,
          c2 = cx * cx + cz * cz;
        const ox = (a2 * (bz - cz) + b2 * (cz - az) + c2 * (az - bz)) / d;
        const oz = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
        const rb = Math.hypot(bx - ox, bz - oz);
        if (rb >= minRadius * 0.97) continue;
        tight = true;
        // Forward: from the centre to the apex; across: perpendicular to it.
        const fx = (bx - ox) / rb;
        const fz = (bz - oz) / rb;
        for (let j = Math.max(1, i - reach); j <= Math.min(n - 2, i + reach); j++) {
          if (j === i) continue;
          const dx = xs[j]! - ox;
          const dz = zs[j]! - oz;
          const along = dx * fx + dz * fz;
          const sx = dx - along * fx;
          const sz = dz - along * fz;
          const across = Math.hypot(sx, sz);
          const r = Math.hypot(dx, dz);
          if (r >= minRadius || across < 1e-6) continue;
          const w = 0.35 * (1 - Math.abs(j - i) / (reach + 1));
          const push = (minRadius - r) * w;
          xs[j] = xs[j]! + (sx / across) * push;
          zs[j] = zs[j]! + (sz / across) * push;
        }
      }
      step(0.5);
      step(-0.53);
      if (!tight) break;
    }
  };
  const spread = (): void => {
    // Stretches of the line that come close to each other further along it (the legs of a tight
    // zigzag, a hairpin's loop and the leg beside it) are pushed apart: the further apart along the
    // line, the higher one is above the other, and the wider the bank between them must be.
    const near = (apart: number): number => Math.min(40, 10 + 0.14 * apart);
    for (let it = 0; it < 60; it++) {
      const grid = new Map<number, number[]>();
      const key = (x: number, z: number): number => (Math.floor(x / 40) + 4096) * 8192 + (Math.floor(z / 40) + 4096);
      for (let i = 0; i < n; i++) {
        const kk = key(xs[i]!, zs[i]!);
        const list = grid.get(kk);
        if (list) list.push(i);
        else grid.set(kk, [i]);
      }
      let moved = false;
      for (let i = 1; i < n - 1; i++) {
        const bx = Math.floor(xs[i]! / 40);
        const bz = Math.floor(zs[i]! / 40);
        for (let a = -1; a <= 1; a++) {
          for (let b = -1; b <= 1; b++) {
            for (const j of grid.get((bx + a + 4096) * 8192 + (bz + b + 4096)) ?? []) {
              if (j <= i || j >= n - 1) continue;
              const apart = (j - i) * 6;
              if (apart < 60) continue;
              const want = near(apart);
              const dx = xs[j]! - xs[i]!;
              const dz = zs[j]! - zs[i]!;
              const d = Math.hypot(dx, dz);
              if (d >= want || d < 1e-6) continue;
              const push = ((want - d) / 2) * 0.5;
              xs[i] = xs[i]! - (dx / d) * push;
              zs[i] = zs[i]! - (dz / d) * push;
              xs[j] = xs[j]! + (dx / d) * push;
              zs[j] = zs[j]! + (dz / d) * push;
              moved = true;
            }
          }
        }
      }
      step(0.5);
      step(-0.53);
      if (!moved) break;
    }
  };
  roundTurns();
  const keptX = Float64Array.from(xs);
  const keptZ = Float64Array.from(zs);
  spread();
  // Smoothed out again before rounding the turns (a single point pushed sideways reads as a
  // very tight turn).
  for (let it = 0; it < 20; it++) {
    step(0.5);
    step(-0.53);
  }
  roundTurns();
  // Pushing apart is a local touch: where it would move the line a long way (stretches tangled
  // beyond repair, turns rounded into new ones), the line stays as it was there, blended back in
  // over about 100 m either side.
  const blend = Math.round(100 / 6);
  const back = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (Math.hypot(xs[i]! - keptX[i]!, zs[i]! - keptZ[i]!) <= 40) continue;
    for (let j = Math.max(0, i - blend); j <= Math.min(n - 1, i + blend); j++) {
      back[j] = Math.max(back[j]!, 1 - smoothstep(blend * 0.3, blend, Math.abs(j - i)));
    }
  }
  for (let i = 0; i < n; i++) {
    xs[i] = xs[i]! + (keptX[i]! - xs[i]!) * back[i]!;
    zs[i] = zs[i]! + (keptZ[i]! - zs[i]!) * back[i]!;
  }
  const out: [number, number][] = [[xs[0]!, zs[0]!]];
  for (let i = 2; i < n - 1; i += 2) out.push([xs[i]!, zs[i]!]);
  out.push([xs[n - 1]!, zs[n - 1]!]);
  return out;
}
