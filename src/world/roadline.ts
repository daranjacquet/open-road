import * as THREE from 'three';
import type { Heightmap } from './heightmap';
import { smoothstep } from './noise';
import type { RoutePlan } from './routeplan';

/** A country road: centre line through control points, its height comes from the terrain. */
export interface RoadDef {
  id: string;
  name: string;
  /** Control points (x, z), in driving order. */
  points: [number, number][];
  /** Asphalt width (m). */
  width: number;
  /** Height pinned at the first / last point, where the road joins a flat area or another road. */
  startY?: number;
  endY?: number;
  /** Steepest grade allowed (rise / run). */
  maxGrade?: number;
  /** A ramp: straight grade from the start height to the ground at the end (quarry access). */
  linear?: boolean;
  /** A loop: the last point joins the first, smoothly. */
  closed?: boolean;
  /** A roundabout (a loop): a raised central island, kerbed, inside it. */
  island?: boolean;
  /** Within `r` m of (x, z) the road stays at least at height `y` (keeps the lake road dry). */
  dryAbove?: { x: number; z: number; r: number; y: number };
  /** Centre dashes and edge lines (default: yes; gravel tracks never have them). */
  lines?: boolean;
  /** Guard rails wherever the ground falls away even a little (mountain roads). */
  guardrails?: boolean;
  /** Street lamps on the outside of hairpins and along the valley side (a lit mountain pass). */
  lamps?: boolean;
  /** Paved in stone setts (an old town's streets): no markings, the stones right up to the walls. */
  setts?: boolean;
  /**
   * An end lands on the NEAREST earlier road within this many metres (default: the first within
   * 45 m): for a tight network of streets, where several roads pass within 45 m of an end.
   */
  snap?: number;
  /** Surface: asphalt (default) or a gravel track (no markings, dirt grip). */
  surface?: RoadSurface;
  /**
   * A mixed surface: [start, surface] pairs, start as a fraction of the length (the first at 0).
   * Overrides `surface`.
   */
  sections?: [number, RoadSurface][];
  /** How far (m, half window) the profile averages the ground: small = follows every crest. */
  smoothing?: number;
  /** A timed stage between two points (fractions of the length), with gantries and a clock. */
  stage?: { name: string; start: number; finish: number };
  /** Lanes each way (default 1): a highway has 2, with dashed lines between them. */
  lanes?: number;
  /**
   * Lay the road out over the terrain: `points` are then waypoints, and the line between them is
   * found by the route planner within the given grade (hairpins on steep faces).
   */
  plan?: RoutePlan;
  /** Lowest height of the road over the sea (default 2 m): a bridge's deck clears the boats. */
  deck?: number;
  /** Its longest bridge is a suspension bridge: towers, cables, no piers in the main span. */
  suspension?: boolean;
  /**
   * A tunnel: the leg between these two waypoints is laid straight, level with the ground at its
   * ends; where the hillside is at least TUNNEL_COVER above it the road runs underground and the
   * terrain stays whole over it.
   */
  tunnel?: { from: [number, number]; to: [number, number] };
  /** No bridges: where the road would leave the ground it stays on an embankment (mountain roads). */
  noBridges?: boolean;
  /** Its last end runs into the road it joins at a slant (a fork on a hillside), not square to it. */
  merge?: boolean;
  /** Its last `drawn` legs follow the points as drawn (along a contour), not the planner's search. */
  drawn?: number;
  /** Its first `drawnHead` legs likewise (a fork leaving a road at a slant, up a hillside). */
  drawnHead?: number;
  /**
   * The end (first or last point) that lies on a highway is an interchange: a slip road leaves the
   * near carriageway, loops out and rejoins it, and this road starts (ends) on that loop.
   */
  ramps?: 'start' | 'end';
  /** With `ramps`: it leaves from the far roundabout of this road's interchange (two roads, one each side, share it). */
  via?: string;
  /** A slip road: its ends stay where drawn, beside the highway (not moved onto its centre line). */
  edge?: boolean;
  /** It crosses over a highway: on a bridge from one side to the other, whatever the fill. */
  overpass?: boolean;
  /** It passes under a highway, which crosses it on a bridge. */
  beneath?: boolean;
  /** A loop held at this height all round (an interchange's roundabout, level with its bridge). */
  level?: number;
  /** Part of an interchange (laid with the road it serves; the route planner does not steer round it). */
  interchange?: boolean;
}

export interface RoadLineData {
  def: RoadDef;
  x: Float64Array;
  z: Float64Array;
  y: Float64Array;
  tx: Float64Array;
  tz: Float64Array;
  ground: Float64Array;
  bridge: Uint8Array;
  tunnel: [number, number] | null;
  n: number;
  length: number;
  step: number;
  ds: number;
  closed: boolean;
  /** Level crossings: [this road's sample, the other road's index in the list, its sample]. */
  cross: [number, number, number][];
}

export type RoadSurface = 'asphalt' | 'gravel';

/** Surface of a road at sample i (its sections, or its single surface). */
export function surfaceOf(road: { def: RoadDef; n: number }, i: number): RoadSurface {
  const secs = road.def.sections;
  if (!secs) return road.def.surface ?? 'asphalt';
  const f = i / Math.max(1, road.n - 1);
  let s: RoadSurface = secs[0]![1];
  for (const [from, surf] of secs) if (f >= from) s = surf;
  return s;
}

/** Above this much fill the road is a bridge rather than an embankment (m). */
export const BRIDGE_FILL = 12;

/**
 * The sampled road: position, height and direction every `step` m. Heights follow the terrain,
 * smoothed and limited to the road's grade, so driving it never meets a wall or a cliff. A closed
 * road (a loop) has no ends: its last sample is followed by the first.
 */
export class RoadLine {
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  /** Height of the untouched terrain under each sample. */
  readonly ground: Float64Array;
  /** True where the road crosses a gap on a bridge (too much fill for an embankment). */
  readonly bridge: Uint8Array;
  /** First and last sample underground (the portals), if the road has a tunnel. */
  tunnel: [number, number] | null = null;
  readonly n: number;
  readonly length: number;
  readonly step: number;
  /** Distance between samples (m). */
  readonly ds: number;
  readonly closed: boolean;

  constructor(
    readonly def: RoadDef,
    terrain: (x: number, z: number) => number,
    /** Lowest height the road may take at (x, z) (keeps it on top of flat areas it crosses). */
    private readonly floorAt: (x: number, z: number) => number = () => -Infinity,
    /** The road a `merge` road runs into: beside it, this one keeps close to its height. */
    private readonly host?: RoadLine,
    step = 2,
    /** Roads laid before this one: where it crosses one on the ground, a level crossing. */
    earlier: RoadLine[] = [],
  ) {
    this.step = step;
    this.closed = def.closed === true;
    const curve = new THREE.CatmullRomCurve3(
      def.points.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      this.closed,
      'centripetal',
    );
    // Arc length is looked up in a table of chords (200 by default): over a long, winding road
    // that spaced the samples unevenly (bunched up near tight bends, and the grade limit, which
    // assumes `ds` between samples, let the road climb a wall there). One chord per 0.5 m.
    let chord = 0;
    for (let k = 1; k < def.points.length; k++) chord += Math.hypot(def.points[k]![0] - def.points[k - 1]![0], def.points[k]![1] - def.points[k - 1]![1]);
    curve.arcLengthDivisions = Math.max(200, Math.ceil((chord * 1.3) / 0.5));
    this.length = curve.getLength();
    const segments = Math.max(1, Math.round(this.length / step));
    // A loop's last spaced point repeats the first: drop it.
    const n = (this.n = this.closed ? segments : segments + 1);
    this.ds = this.length / segments;
    const pts = curve.getSpacedPoints(segments);
    this.x = new Float64Array(n);
    this.z = new Float64Array(n);
    this.y = new Float64Array(n);
    this.tx = new Float64Array(n);
    this.tz = new Float64Array(n);
    this.ground = new Float64Array(n);
    this.bridge = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      this.x[i] = pts[i]!.x;
      this.z[i] = pts[i]!.z;
      this.ground[i] = terrain(this.x[i]!, this.z[i]!);
    }
    for (let i = 0; i < n; i++) {
      const a = this.wrap(i - 1);
      const b = this.wrap(i + 1);
      const dx = this.x[b]! - this.x[a]!;
      const dz = this.z[b]! - this.z[a]!;
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
    }
    this.crossings = this.findCrossings(earlier);
    this.profile(earlier);
  }

  /** Level crossings with earlier roads: this road's sample, the other road and its sample there. */
  crossings: { i: number; other: RoadLine; k: number }[];

  /**
   * Where this road crosses an earlier one that lies on the ground there (not on a bridge, in a
   * tunnel or high on an embankment, and away from its ends: a junction), the two meet at the
   * other's height: a crossroads rather than a wall of embankment across this road.
   */
  private findCrossings(earlier: RoadLine[]): { i: number; other: RoadLine; k: number }[] {
    const out: { i: number; other: RoadLine; k: number }[] = [];
    if (this.closed) return out;
    const margin = Math.round(20 / this.ds);
    // Not from this road's own tunnel (with its portal cuttings).
    let bore: [number, number] = [-1, -1];
    if (this.def.tunnel) {
      const a = this.nearest(...this.def.tunnel.from).i;
      const b = this.nearest(...this.def.tunnel.to).i;
      const pad = Math.round(60 / this.ds);
      bore = [Math.min(a, b) - pad, Math.max(a, b) + pad];
    }
    for (const o of earlier) {
      // Never across a highway or its slip roads on the level (the checks catch any that does).
      if ((o.def.lanes ?? 1) >= 2 || o.def.edge) continue;
      let prev = 0;
      let prevOff = 0;
      for (let i = margin; i < this.n - margin; i++) {
        const near = o.nearest(this.x[i]!, this.z[i]!);
        if (near.dist > o.def.width || (i >= bore[0] && i <= bore[1])) {
          prev = 0;
          continue;
        }
        const off = (this.x[i]! - o.x[near.i]!) * o.leftX(near.i) + (this.z[i]! - o.z[near.i]!) * o.leftZ(near.i);
        const side = Math.sign(off) || 1;
        if (prev && side !== prev) {
          // The very crossing, between this sample and the last: this road's sample nearer to it
          // and the other road's sample there (on a street that climbs, one sample out is a few
          // centimetres up or down).
          const t = prevOff / (prevOff - off);
          const ci = t < 0.5 ? i - 1 : i;
          const k = o.nearest(this.x[i - 1]! + (this.x[i]! - this.x[i - 1]!) * t, this.z[i - 1]! + (this.z[i]! - this.z[i - 1]!) * t).i;
          const nearEnd = !o.closed && Math.min(k, o.n - 1 - k) * o.ds < 20;
          const underground = o.tunnel !== null && k >= o.tunnel[0] - 2 && k <= o.tunnel[1] + 2;
          if (!nearEnd && !underground && !o.bridge[k] && Math.abs(o.y[k]! - o.ground[k]!) < 3.5) out.push({ i: ci, other: o, k });
        }
        prev = side;
        prevOff = off;
      }
    }
    return out;
  }

  /** Sample index i, wrapped around a loop or clamped to the ends. */
  wrap(i: number): number {
    const n = this.n;
    if (this.closed) return ((i % n) + n) % n;
    return i < 0 ? 0 : i >= n ? n - 1 : i;
  }

  /** Grade at sample i (rise per metre, along the driving direction). */
  slope(i: number): number {
    const a = this.wrap(i - 1);
    const b = this.wrap(i + 1);
    const span = this.closed ? 2 : b - a;
    return span > 0 ? (this.y[b]! - this.y[a]!) / (span * this.ds) : 0;
  }

  /**
   * Bring pinned ends back to their heights after smoothing moved them: the offset fades out over
   * `over` m (a smooth ramp, not a kink at the end).
   */
  private pinEnds(over: number): void {
    const { n, y, def, ds } = this;
    if (this.closed) return;
    // The further the end has to move, the longer the ramp (its grade change stays gentle).
    const len = (d: number): number => Math.max(1, Math.round(Math.max(over, Math.abs(d) * 22) / ds));
    if (def.startY !== undefined) {
      const d = def.startY - y[0]!;
      const k = len(d);
      for (let i = 0; i < Math.min(n, k); i++) y[i] = y[i]! + d * (1 - smoothstep(0, 1, i / k));
    }
    if (def.endY !== undefined) {
      const d = def.endY - y[n - 1]!;
      const k = len(d);
      for (let i = 0; i < Math.min(n, k); i++) y[n - 1 - i] = y[n - 1 - i]! + d * (1 - smoothstep(0, 1, i / k));
    }
  }

  /**
   * Where a road runs alongside the one it forks from (a `merge` road's last end, a slip road's
   * two ends beside the highway), the heights each sample may take: the two stay level while
   * their edges are close and part at no more than an embankment's slope (left at different
   * heights, the ground between them ended in a wall).
   */
  private mergeBand(): { lo: Float64Array; hi: Float64Array } | undefined {
    const host = this.host;
    if (!(this.def.merge || this.def.edge) || !host || this.closed) return undefined;
    const { n, ds } = this;
    const edges = this.def.width / 2 + host.def.width / 2;
    const lo = new Float64Array(n).fill(-Infinity);
    const hi = new Float64Array(n).fill(Infinity);
    // The other road's height beside each constrained sample, and how far it may stand from it.
    const base = new Float64Array(n).fill(NaN);
    const near = (a: number, b: number): number => {
      const d = Math.abs(a - b);
      return host.closed ? Math.min(d, host.n - d) : d;
    };
    const ends = this.def.edge ? [0, n - 1] : [n - 1];
    let any = false;
    // The ends actually beside it (a slip road from the highway up to a roundabout has one).
    const beside: number[] = [];
    for (const e of ends) {
      const end = host.nearest(this.x[e]!, this.z[e]!);
      if (end.dist > edges + 1) continue;
      beside.push(e);
      const step = e === 0 ? 1 : -1;
      for (let i = e; i >= 0 && i < n; i += step) {
        const q = host.nearest(this.x[i]!, this.z[i]!);
        // The same stretch of the other road (not a leg of it further down the hill), until they
        // are far enough apart for any slope.
        if (near(q.i, end.i) * host.ds > Math.abs(i - e) * ds + 40) break;
        // (Not quite from where the berms part: the rounding below lets it open a little early.)
        const room = Math.max(0, q.dist - edges - 2 * BERM - 8) * FILL_SLOPE * 0.8;
        if (room > 30) break;
        base[i] = host.y[q.i]!;
        lo[i] = Math.max(lo[i]!, base[i]! - room);
        hi[i] = Math.min(hi[i]!, base[i]! + room);
        any = true;
      }
    }
    if (!any) return undefined;
    // Between (and beyond) the stretches beside it, measured from the nearest one.
    let prev = -1;
    for (let i = 0; i <= n; i++) {
      if (i < n && Number.isNaN(base[i]!)) continue;
      // A gap from prev to i: the two sides joined in a straight line (or held level at an end).
      for (let j = prev + 1; j < i; j++) {
        if (prev < 0) base[j] = base[i]!;
        else if (i >= n) base[j] = base[prev]!;
        else base[j] = base[prev]! + ((base[i]! - base[prev]!) * (j - prev)) / (i - prev);
      }
      prev = i;
    }
    // Reachable within the road's grade (with room to round its vertical curves): it starts to
    // close in on the other road's height early enough, never in a step.
    const g = (this.def.maxGrade ?? 0.09) * 0.7 * ds;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < n; i++) {
        hi[i] = Math.min(hi[i]!, hi[i - 1]! + g);
        lo[i] = Math.max(lo[i]!, lo[i - 1]! - g);
      }
      for (let i = n - 2; i >= 0; i--) {
        hi[i] = Math.min(hi[i]!, hi[i + 1]! + g);
        lo[i] = Math.max(lo[i]!, lo[i + 1]! - g);
      }
    }
    // The room either side rounded where it starts to open (the clamp must not put a kink back
    // into the profile); the other road's own height is kept, exact where the two meet.
    const k = Math.round(30 / ds);
    const fromEnd = (i: number): number => Math.min(...beside.map((e) => Math.abs(i - e) * ds));
    for (const [v, sign] of [
      [hi, 1],
      [lo, -1],
    ] as const) {
      const room = new Float64Array(n);
      for (let i = 0; i < n; i++) room[i] = Math.min(1e3, Math.max(0, (v[i]! - base[i]!) * sign));
      for (let pass = 0; pass < 3; pass++) {
        const src = Float64Array.from(room);
        for (let i = 0; i < n; i++) {
          let sum = 0;
          let cnt = 0;
          for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j++) {
            sum += src[j]!;
            cnt++;
          }
          room[i] = sum / cnt;
        }
      }
      for (let i = 0; i < n; i++) v[i] = base[i]! + sign * room[i]! * smoothstep(0, 30, fromEnd(i));
    }
    return { lo, hi };
  }

  /** Height profile: terrain averaged over about 100 m, grade-limited, ends pinned. */
  private profile(earlier: RoadLine[]): void {
    const { n, ground, y, def, ds } = this;
    y.set(ground);
    // A tunnel's straight runs level with the ground at its two ends, whatever is above.
    let straight: [number, number] | null = null;
    if (def.tunnel) {
      const a = this.nearest(...def.tunnel.from).i;
      const b = this.nearest(...def.tunnel.to).i;
      straight = [Math.min(a, b), Math.max(a, b)];
      const [sa, sb] = straight;
      for (let i = sa; i <= sb; i++) y[i] = ground[sa]! + ((ground[sb]! - ground[sa]!) * (i - sa)) / Math.max(1, sb - sa);
    }
    const box = (half: number): void => {
      const src = Float64Array.from(y);
      const k = Math.max(1, Math.round(half / ds));
      if (this.closed) {
        let sum = 0;
        for (let d = -k; d <= k; d++) sum += src[this.wrap(d)]!;
        for (let i = 0; i < n; i++) {
          y[i] = sum / (2 * k + 1);
          sum += src[this.wrap(i + k + 1)]! - src[this.wrap(i - k)]!;
        }
        return;
      }
      const prefix = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + src[i]!;
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - k);
        const b = Math.min(n - 1, i + k);
        y[i] = (prefix[b + 1]! - prefix[a]!) / (b - a + 1);
      }
    };
    if (def.level !== undefined) {
      y.fill(def.level);
      this.bridge.fill(0);
      return;
    }
    if (def.linear) {
      const y0 = def.startY ?? ground[0]!;
      const y1 = def.endY ?? ground[n - 1]!;
      for (let i = 0; i < n; i++) y[i] = y0 + ((y1 - y0) * i) / (n - 1);
    } else {
      const k = def.smoothing ?? 50;
      box(k);
      box(k);
    }
    const g = (def.maxGrade ?? 0.09) * ds;
    let gLimit = g;
    // While the profile is being rounded the floors sit a little higher: the smoothing then eases
    // onto a level deck instead of the last pass meeting it at a kink.
    let lift = 0;
    // Floors across the whole width (an edge over a flat area or the water counts too).
    const floors = new Float64Array(n);
    const hwFloor = def.width / 2;
    for (let i = 0; i < n; i++) {
      const lx = this.leftX(i) * hwFloor;
      const lz = this.leftZ(i) * hwFloor;
      floors[i] = Math.max(this.floorAt(this.x[i]!, this.z[i]!), this.floorAt(this.x[i]! + lx, this.z[i]! + lz), this.floorAt(this.x[i]! - lx, this.z[i]! - lz));
    }
    const dry = def.dryAbove;
    const band = this.mergeBand();
    // Level crossings: level with the other road across its width and a little beyond.
    const held = new Uint8Array(n);
    const cross = this.crossings.map((c) => {
      const h = Math.ceil((c.other.def.width / 2 + 3) / ds);
      const a = Math.max(0, c.i - h);
      const b = Math.min(n - 1, c.i + h);
      for (let i = a; i <= b; i++) held[i] = 1;
      return { a, b, i: c.i, y: c.other.y[c.k]! };
    });
    const keepBeside = (): void => {
      if (!band) return;
      for (let i = 0; i < n; i++) y[i] = Math.min(Math.max(y[i]!, band.lo[i]!), band.hi[i]!);
    };
    const limit = (): void => {
      keepBeside();
      // A floor near the lake, pinned ends, then forward and backward passes: each sample stays
      // within the grade of its neighbour (twice round a loop, so the seam settles too).
      for (let i = 0; i < n; i++) {
        const f = floors[i]!;
        // Only floors well above the ground (a deck over the water) are lifted: a road on a flat
        // area stays on it.
        const l = f > ground[i]! + 1 ? lift : 0;
        if (f > -Infinity && y[i]! < f + l) y[i] = f + l;
        if (dry && y[i]! < dry.y && Math.hypot(this.x[i]! - dry.x, this.z[i]! - dry.z) < dry.r) y[i] = dry.y;
      }
      // The floors are hard: the road ramps up to them in time (a bridge's approach starts
      // climbing early) rather than the grade limit pulling the deck down.
      if (!this.closed) {
        for (let i = n - 2; i >= 0; i--) if (y[i]! < y[i + 1]! - gLimit) y[i] = y[i + 1]! - gLimit;
        for (let i = 1; i < n; i++) if (y[i]! < y[i - 1]! - gLimit) y[i] = y[i - 1]! - gLimit;
      }
      if (this.closed) {
        for (let pass = 0; pass < 2; pass++) {
          for (let k = 1; k <= 2 * n; k++) {
            const i = this.wrap(k);
            const p = this.wrap(k - 1);
            y[i] = Math.min(Math.max(y[i]!, y[p]! - gLimit), y[p]! + gLimit);
          }
          for (let k = 2 * n; k >= 1; k--) {
            const i = this.wrap(k - 1);
            const p = this.wrap(k);
            y[i] = Math.min(Math.max(y[i]!, y[p]! - gLimit), y[p]! + gLimit);
          }
        }
        return;
      }
      if (def.startY !== undefined) y[0] = def.startY;
      if (def.endY !== undefined) y[n - 1] = def.endY;
      for (const c of cross) for (let i = c.a; i <= c.b; i++) y[i] = c.y;
      for (let i = 1; i < n; i++) if (!held[i]) y[i] = Math.min(Math.max(y[i]!, y[i - 1]! - gLimit), y[i - 1]! + gLimit);
      if (def.endY !== undefined) y[n - 1] = def.endY;
      for (let i = n - 2; i >= 0; i--) if (!held[i]) y[i] = Math.min(Math.max(y[i]!, y[i + 1]! - gLimit), y[i + 1]! + gLimit);
    };
    // Rounded vertical curves: limit the grade a little under the maximum, smooth (three box
    // passes, about a Gaussian), again and again; the grade never changes abruptly, and the last
    // smoothing barely brushes the limit (the final pass only trims what it left over).
    const full = g;
    const soft = full * 0.92;
    const smoothRadius = Math.max(8, Math.min(30, (def.smoothing ?? 50) * 0.5));
    for (let it = 0; it < 6; it++) {
      gLimit = soft;
      lift = 1.2;
      limit();
      box(smoothRadius);
      box(smoothRadius);
      box(smoothRadius);
    }
    this.pinEnds(60);
    // Back onto the crossings, the offset fading out on either side (never as far as the next
    // crossing: in a town's streets they come every few tens of metres).
    const fadeOnto = (): void => {
      for (const c of cross) {
        const d = c.y - y[c.i]!;
        let k = Math.max(1, Math.round(Math.max(40, Math.abs(d) * 22) / ds));
        for (const o of cross) if (o !== c) k = Math.min(k, Math.max(2, Math.floor(Math.abs(o.i - c.i) * 0.5)));
        for (let j = -k; j <= k; j++) {
          const i = c.i + j;
          if (i >= 0 && i < n) y[i] = y[i]! + d * (1 - smoothstep(0, 1, Math.abs(j) / k));
        }
      }
    };
    fadeOnto();
    lift = 0;
    gLimit = full;
    limit();
    box(4);
    keepBeside();
    // (What the last smoothing moved off them: a few centimetres.)
    if (cross.length > 1) fadeOnto();
    for (let i = 0; i < n; i++) if (y[i]! < floors[i]!) y[i] = floors[i]!;
    for (let i = 0; i < n; i++) this.bridge[i] = !def.noBridges && y[i]! - ground[i]! > BRIDGE_FILL ? 1 : 0;
    if (straight) {
      // Underground from the first to the last sample with enough rock over it.
      let a = -1;
      let b = -1;
      for (let i = straight[0]; i <= straight[1]; i++) {
        if (ground[i]! - y[i]! < TUNNEL_COVER) continue;
        if (a < 0) a = i;
        b = i;
      }
      if (a >= 0 && b > a) {
        this.tunnel = [a, b];
        for (let i = a; i <= b; i++) this.bridge[i] = 0;
      }
    }
    // Where a road joins another one, an embankment rather than a bridge stub.
    const nearEnd = Math.round(40 / ds);
    for (const c of cross) for (let i = Math.max(0, c.i - nearEnd); i < Math.min(n, c.i + nearEnd); i++) this.bridge[i] = 0;
    if (def.startY !== undefined) for (let i = 0; i < Math.min(n, nearEnd); i++) this.bridge[i] = 0;
    if (def.endY !== undefined) for (let i = Math.max(0, n - nearEnd); i < n; i++) this.bridge[i] = 0;
    // No bridge stubs: a bridge spans at least 30 m.
    const minRun = Math.round(30 / ds);
    let i = 0;
    while (i < n) {
      if (!this.bridge[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < n && this.bridge[j]) j++;
      let end = j;
      if (j - i < minRun) {
        const pad = Math.ceil((minRun - (j - i)) / 2);
        end = Math.min(n, j + pad);
        for (let k = Math.max(0, i - pad); k < end; k++) this.bridge[k] = 1;
      }
      // Carry on after the span as padded (not inside it: that would pad it again and again).
      i = end + 1;
    }
    // Over a highway: a bridge across its carriageways, shoulders and berms, the abutments out
    // beyond them (an embankment there would bury the highway's edge).
    if (def.overpass) {
      for (const o of earlier) {
        if ((o.def.lanes ?? 1) < 2) continue;
        const reach = o.def.width / 2 + 16;
        for (let i = 0; i < n; i++) {
          const q = o.nearest(this.x[i]!, this.z[i]!);
          if (q.dist < reach && y[i]! - o.y[q.i]! > 4) this.bridge[i] = 1;
        }
      }
    }
  }

  /** The sampled arrays, for sending the road to or from a worker. */
  /** Plain data (for the worker): `all` is the list the road is in (crossings refer to it). */
  toData(all: RoadLine[]): RoadLineData {
    const { def, x, z, y, tx, tz, ground, bridge, tunnel, n, length, step, ds, closed } = this;
    const cross = this.crossings.map((c): [number, number, number] => [c.i, all.indexOf(c.other), c.k]);
    return { def, x, z, y, tx, tz, ground, bridge, tunnel, n, length, step, ds, closed, cross };
  }

  /** Roads rebuilt from `toData()` output, without resampling. */
  static fromData(list: RoadLineData[]): RoadLine[] {
    const roads: RoadLine[] = list.map(({ cross: _, ...d }) => Object.assign(Object.create(RoadLine.prototype) as RoadLine, d));
    list.forEach((d, r) => {
      roads[r]!.crossings = d.cross.map(([i, o, k]) => ({ i, other: roads[o]!, k }));
    });
    return roads;
  }

  leftX(i: number): number {
    return this.tz[i]!;
  }
  leftZ(i: number): number {
    return -this.tx[i]!;
  }

  /** Nearest sample (brute force over the line; for checks and spawn points). */
  nearest(x: number, z: number): { i: number; dist: number } {
    let best = 0;
    let bd = Infinity;
    // Samples bucketed by 32 m cells: a sample within 32 m is in the 3 x 3 cells around (x, z).
    const grid = (this.grid ??= this.buildGrid());
    const bx = Math.floor(x / NEAR_CELL);
    const bz = Math.floor(z / NEAR_CELL);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const list = grid.get((bx + a) * 65536 + (bz + b));
        if (!list) continue;
        for (const i of list) {
          const d = (this.x[i]! - x) ** 2 + (this.z[i]! - z) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
      }
    }
    if (bd <= NEAR_CELL * NEAR_CELL) return { i: best, dist: Math.sqrt(bd) };
    for (let i = 0; i < this.n; i++) {
      const d = (this.x[i]! - x) ** 2 + (this.z[i]! - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return { i: best, dist: Math.sqrt(bd) };
  }

  private grid?: Map<number, number[]>;

  private buildGrid(): Map<number, number[]> {
    const grid = new Map<number, number[]>();
    for (let i = 0; i < this.n; i++) {
      const key = Math.floor(this.x[i]! / NEAR_CELL) * 65536 + Math.floor(this.z[i]! / NEAR_CELL);
      const list = grid.get(key);
      if (list) list.push(i);
      else grid.set(key, [i]);
    }
    return grid;
  }

  /** Pose at arc length s (wrapped on a loop, clamped otherwise): position and yaw along it. */
  at(s: number): { x: number; y: number; z: number; yaw: number } {
    const i = this.wrap(Math.round(s / this.ds));
    return { x: this.x[i]!, y: this.y[i]!, z: this.z[i]!, yaw: Math.atan2(this.tx[i]!, this.tz[i]!) };
  }

  /** Steepest grade over 10 m windows (checks). */
  maxGradeOver(window = 10): number {
    const k = Math.max(1, Math.round(window / this.ds));
    let m = 0;
    const last = this.closed ? this.n : this.n - k;
    for (let i = 0; i < last; i++) m = Math.max(m, Math.abs(this.y[this.wrap(i + k)]! - this.y[i]!) / (k * this.ds));
    return m;
  }
}

/** Height of a road's surface at sample i, `off` m to its left (negative: right). */
export type SurfaceY = (i: number, off: number) => number;

/**
 * Where a road starts or ends on an earlier one, its last metres take the other road's surface
 * (its grade and camber included), just under it: no step, no flicker, no ground showing through.
 */
export function junctionSurface(road: RoadLine, earlier: RoadLine[]): SurfaceY {
  const ds = road.ds;
  const ends = (road.closed ? [] : [0, road.n - 1])
    .map((i) => ({ i, other: earlier.find((o) => o.nearest(road.x[i]!, road.z[i]!).dist < 8) }))
    .filter((e): e is { i: number; other: RoadLine } => e.other !== undefined)
    .concat(road.crossings.map((c) => ({ i: c.i, other: c.other })));
  return (i, off) => {
    let y = road.y[i]!;
    for (const e of ends) {
      if (Math.abs(i - e.i) * ds > 32) continue;
      const o = e.other;
      const px = road.x[i]! + road.leftX(i) * off;
      const pz = road.z[i]! + road.leftZ(i) * off;
      const k = o.nearest(px, pz).i;
      const slope = o.slope(k);
      const along = (px - o.x[k]!) * o.tx[k]! + (pz - o.z[k]!) * o.tz[k]!;
      const lat = Math.abs((px - o.x[k]!) * o.leftX(k) + (pz - o.z[k]!) * o.leftZ(k));
      const w = 1 - smoothstep(o.def.width / 2 + 1, o.def.width / 2 + 18, lat);
      y += (o.y[k]! + slope * along - 0.015 - y) * w;
    }
    return y;
  };
}

/** The surface of every road: road r blends into the earlier roads it starts or ends on. */
export function roadSurfaces(roads: RoadLine[]): SurfaceY[] {
  return roads.map((road, r) => junctionSurface(road, roads.slice(0, r)));
}

/** Rock over a tunnel's roof at its portals (m from the road surface). */
export const TUNNEL_COVER = 9;

/** Bucket size of the nearest-sample lookup (m). */
const NEAR_CELL = 32;

/** Depth of the terrain under the asphalt (keeps the terrain out of the road at every LOD). */
export const ROAD_SINK = 0.08;

/**
 * A roundabout's island, measured out from the ring's asphalt edge: the kerb (at the verge's
 * outer edge, 0.15 m high), then a paved apron trucks may ride over, then the grass, which rises
 * to a low mound.
 */
export const ISLAND = { verge: 1.3, kerb: 0.15, apron: 2.8, mound: 1.4 } as const;

/** Slopes of the earthworks beside a road (rise over run): cuttings and embankments. */
const CUT_SLOPE = 1.0;
/** One road sample in this many shapes the earthworks' far slopes. */
const COARSE = 4;
const FILL_SLOPE = 0.65;
/** Flat ground beside the asphalt before the earthworks start (verge, ditch; m). */
const BERM = 4.5;

/**
 * Carve the roads into the terrain as a road builder would: flat under the asphalt and its berms,
 * then a cutting of constant slope where the hillside rises above the road and an embankment where
 * it falls away, until they meet the natural ground. Every road bounds the ground from above (it
 * never rises through any asphalt) and every embankment from below; where two roads disagree (the
 * legs of a hairpin, a junction on a slope) the ground stays under both. Bridges only clear the
 * ground under their deck, and `keep` (the flat areas roads start from) is left alone. Returns,
 * per vertex, the distance to the nearest road edge (m, 0 on the road; capped at 255), for
 * scattering trees and painting the ground.
 */
export function carveRoads(hm: Heightmap, roads: RoadLine[], keep: (x: number, z: number) => boolean = () => false): Float32Array {
  const surfaces = roadSurfaces(roads);
  const verts = hm.verts;
  const total = verts * verts;
  // Upper and lower bounds on the ground, and how strongly they apply (fading out at their reach).
  const upper = new Float32Array(total).fill(Infinity);
  const lower = new Float32Array(total).fill(-Infinity);
  const fade = new Float32Array(total);
  const edge = new Float32Array(total).fill(255);
  // The road beds (under the asphalt, verges and berms): exact, whatever another road's earthworks
  // ask for there (the lowest bed where two meet, so nothing rises through either).
  const bed = new Float32Array(total).fill(Infinity);
  // Under bridge decks: a hard ceiling, whatever embankment is near.
  const deck = new Float32Array(total).fill(Infinity);
  // How far out from its road the ceiling (and the floor) was set: where two roads disagree, the
  // ground goes from one to the other, each one's earthwork winning near its own road.
  const upD = new Float32Array(total).fill(255);
  // And the distance to that road's own edge (0 on its asphalt).
  const upEdge = new Float32Array(total).fill(255);
  const loD = new Float32Array(total).fill(255);
  for (let ri = 0; ri < roads.length; ri++) {
    const road = roads[ri]!;
    const surface = surfaces[ri]!;
    const hw = road.def.width / 2;
    const ds = road.ds;
    const every = Math.max(1, Math.round(2 / ds));
    const span = ds * every;
    // Near the road every sample counts; further out (the slopes of the earthworks) one sample
    // in COARSE, its slab run on to meet the next one: a quarter of the work.
    const near = BERM + 12;
    const tun = road.tunnel;
    for (let i = 0; i < road.n; i += every) {
      // Underground: the hillside stays whole (the portals' cuttings come from the samples outside).
      // Near a portal it is still marked as the road's (no tree grows in the mouth of the tunnel).
      const under = !!tun && i >= tun[0] && i <= tun[1];
      if (under && Math.min(i - tun[0], tun[1] - i) * road.ds > 40) continue;
      const coarse = (i / every) % COARSE === 0;
      const rx = road.x[i]!;
      const rz = road.z[i]!;
      const isBridge = road.bridge[i] === 1;
      const diff = Math.abs(road.ground[i]! - road.y[i]!);
      // Far enough for the earthworks to meet the hillside (the steeper the ground across, the
      // further), then they fade out.
      const full = isBridge ? hw + 12 : hw + BERM + Math.min(90, 14 + diff * 2.2);
      const reach = under ? hw + 8 : coarse ? full : Math.min(full, hw + near + 4);
      const ix0 = Math.max(0, Math.floor((rx - reach + hm.half) / hm.cell));
      const ix1 = Math.min(verts - 1, Math.ceil((rx + reach + hm.half) / hm.cell));
      const iz0 = Math.max(0, Math.floor((rz - reach + hm.half) / hm.cell));
      const iz1 = Math.min(verts - 1, Math.ceil((rz + reach + hm.half) / hm.cell));
      const dirtTrack = surfaceOf(road, i) === 'gravel';
      const first = !road.closed && i === 0;
      const lastS = !road.closed && i + every >= road.n;
      // Under a bridge the ground keeps a clearance below the deck (less near the abutments).
      const clear = isBridge ? Math.min(5, Math.max(0.5, road.y[i]! - road.ground[i]! - 3)) : 0;
      for (let ix = ix0; ix <= ix1; ix++) {
        const dx = hm.coord(ix) - rx;
        for (let iz = iz0; iz <= iz1; iz++) {
          const dz = hm.coord(iz) - rz;
          const latSigned = dx * road.leftX(i) + dz * road.leftZ(i);
          const alongSigned = dx * road.tx[i]! + dz * road.tz[i]!;
          // Past an open road's end the slab runs on 10 m, so a dead end meets the ground cleanly.
          const end = (first && alongSigned < 0) || (lastS && alongSigned > 0);
          const lat = Math.abs(latSigned);
          let run = end ? 10 : span;
          let dist = Math.hypot(Math.max(0, Math.abs(alongSigned) - run), Math.max(0, lat - hw));
          if (dist > near) {
            // Out on the slopes: the coarse samples' business.
            if (!coarse) {
              if (dist > near + 4) continue;
            } else if (!end) {
              run = span * COARSE;
              dist = Math.hypot(Math.max(0, Math.abs(alongSigned) - run), Math.max(0, lat - hw));
            }
          }
          if (dist > reach - hw) continue;
          const k = hm.index(ix, iz);
          if (dist < edge[k]!) edge[k] = dist;
          if (under || keep(hm.coord(ix), hm.coord(iz))) continue;
          // The road surface beside the vertex: the drawn surface (junctions blended in),
          // interpolated along to the vertex's own position.
          const off = Math.max(-hw, Math.min(hw, latSigned));
          const fi = i + Math.max(-run, Math.min(run, alongSigned)) / ds;
          const i0 = Math.floor(fi);
          const ja = road.wrap(i0);
          const jb = road.wrap(i0 + 1);
          const t = ja === jb ? 0 : fi - i0;
          // Beyond its slab, along the road, the bed goes on at the road's grade (flat would leave
          // the ground ahead of a sample on a steep road below the asphalt).
          const over = end ? 0 : alongSigned - Math.max(-run, Math.min(run, alongSigned));
          let sy = surface(ja, off) * (1 - t) + surface(jb, off) * t + road.slope(i) * over;
          if (end) {
            // Past the end, on at the drawn surface's own grade there: flat, it dug into the road
            // it runs onto wherever that one climbs (a fork along a hillside).
            const e = first && alongSigned < 0 ? 0 : road.n - 1;
            const p = road.wrap(e === 0 ? 2 : e - 2);
            const grade = ((surface(e, off) - surface(p, off)) / (2 * ds)) * (e === 0 ? -1 : 1);
            sy = surface(e, off) + grade * (alongSigned - (e - i) * ds);
          }
          // Where a junction bends the surface, the ground's 4 m triangles follow it less closely.
          const bent = Math.abs(surface(i, off) - road.y[i]!) > 0.05 ? 0.12 : 0;
          // Beside a dirt track the ground banks up over its loose edges (worn into the ground).
          const bank = dirtTrack ? (ROAD_SINK + 0.05) * smoothstep(hw + 0.7, hw + 1.7, lat) : 0;
          const ry = sy - ROAD_SINK - bent + bank;
          const d = Math.max(0, dist - BERM);
          const f = 1 - smoothstep(0.7, 1, (dist + hw) / reach);
          if (isBridge) {
            const u = ry - clear + rounded(CUT_SLOPE, Math.max(0, dist - 1), 3);
            if (u < upper[k]!) upper[k] = u;
            if (u < deck[k]!) deck[k] = u;
          } else {
            if (dist <= BERM && ry < bed[k]!) bed[k] = ry;
            // Rounded at the foot (a ditch, the toe of the embankment), then the full slope.
            const u = ry + rounded(CUT_SLOPE, d, 4);
            const l = ry - rounded(FILL_SLOPE, d, 6);
            if (u < upper[k]!) {
              upper[k] = u;
              upD[k] = d;
              upEdge[k] = dist;
            }
            if (l > lower[k]!) {
              lower[k] = l;
              loD[k] = d;
            }
          }
          if (f > fade[k]!) fade[k] = f;
        }
      }
    }
  }
  const h = hm.heights;
  const before = Float32Array.from(h);
  for (let k = 0; k < total; k++) {
    const f = fade[k]!;
    if (f <= 0) continue;
    const h0 = h[k]!;
    // The road's bounds win over the hillside, the ceiling over the floor; where an earthwork meets
    // the hillside the crest (or the foot) is rounded off over a few metres, never a crease.
    const lo = lower[k]!;
    const up = upper[k]!;
    // Rounding only out on the slopes: the road bed and its berm stay exact.
    const round = Math.min(5, Math.max(0, (edge[k]! - BERM) * 0.6));
    if (bed[k]! < Infinity) {
      // (Under another road's cutting too where two overlap, so neither surface has ground over
      // it; a road further off, below a hairpin, does not cut into this one's bed.)
      h[k] = upEdge[k]! < 6 ? Math.min(bed[k]!, up) : bed[k]!;
      continue;
    }
    const floor = lo === -Infinity ? h0 : smax(lo, h0, round);
    // Between two roads at different heights (a slip road above the highway, stacked hairpins)
    // the higher one's embankment wins over the lower one's cutting: the ground holds the higher
    // road up rather than leaving it standing on its skirts (each bed stays exact anyway).
    const clash = lo > up;
    // (Within 4 m of a road's berm its ceiling always wins: nothing rises over its edge, even
    // between the 4 m grid's vertices.)
    const w = clash ? smoothstep(0, 1, loD[k]! / (loD[k]! + Math.max(0, upD[k]! - 4) + 1e-3)) : 0;
    const target = up === Infinity ? floor : clash ? lo + (up - lo) * w : smin(up, floor, round);
    // Fading out at the reach; but never above any road it is near.
    h[k] = clash ? Math.min(deck[k]!, h0 + (target - h0) * f) : Math.min(up + (1 - f) * 1e6, h0 + (target - h0) * f);
  }
  // A light blur of the earthworks (what the roads changed, off the road beds): no facet of the
  // 4 m grid shows on a slope. The road beds themselves stay exact, and nothing rises into a road.
  // Further out (the long slopes of big earthworks, laid from every fourth sample) a wider blur:
  // no planar facets fanning out over the hillside.
  const delta = new Float32Array(total);
  for (let k = 0; k < total; k++) delta[k] = h[k]! - before[k]!;
  const wide = Float32Array.from(delta);
  blurGrid(delta, verts, 2);
  blurGrid(wide, verts, 8);
  for (let k = 0; k < total; k++) {
    if (fade[k]! <= 0 || edge[k]! < 2.5 || bed[k]! < Infinity) continue;
    const w = smoothstep(8, 24, edge[k]!);
    const d = delta[k]! + (wide[k]! - delta[k]!) * w;
    const clash = lower[k]! > upper[k]! + 0.3;
    h[k] = clash ? Math.min(deck[k]!, before[k]! + d, Math.max(h[k]!, upper[k]!)) : Math.min(before[k]! + d, upper[k]! + (1 - fade[k]!) * 1e6);
  }
  return edge;
}

/** Height of a rounded slope `d` m out: flat at first, curving up to `slope` over about `r` m. */
function rounded(slope: number, d: number, r: number): number {
  return slope * (Math.sqrt(d * d + r * r) - r);
}

/** Smooth minimum and maximum: equal to min/max away from each other, rounded within `k`. */
function smin(a: number, b: number, k: number): number {
  if (k < 0.01) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/** In place: `passes` separable 3x3 binomial blurs of an n x n grid (column-major or not). */
function blurGrid(v: Float32Array, n: number, passes: number): void {
  const t = new Float32Array(n * n);
  for (let p = 0; p < passes; p++) {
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
