/**
 * Montalto, the hill town in the south: its streets on the plateau of its hill (`HILLS` in
 * island.ts) and where its gates, square and monuments stand. Pure data (the world worker lays the
 * streets out with the other roads; hilltown.ts builds the town on them).
 *
 * Local frame: u along the plateau's long axis (west to east), w across it (north to south).
 */
import { HILLS } from './island';
import type { RoadDef } from './roadline';

const HILL = HILLS[0]!;

export const TOWN = {
  name: 'Montalto',
  x: HILL.x,
  z: HILL.z,
  angle: HILL.angle,
  /** Half length and half width of the plateau (m): the walls run round its edge. */
  L: HILL.long * HILL.plateau,
  W: HILL.r * HILL.plateau,
} as const;

const AX = Math.cos(TOWN.angle);
const AZ = Math.sin(TOWN.angle);

/** World point of local (u, w). */
export function townAt(u: number, w: number): [number, number] {
  return [TOWN.x + AX * u - AZ * w, TOWN.z + AZ * u + AX * w];
}

/** Local (u, w) of a world point. */
export function townLocal(x: number, z: number): [number, number] {
  const dx = x - TOWN.x;
  const dz = z - TOWN.z;
  return [dx * AX + dz * AZ, -dx * AZ + dz * AX];
}

/** How far out a world point lies, as a share of the plateau (1 on the walls). */
export function townReach(x: number, z: number): number {
  const [u, w] = townLocal(x, z);
  return Math.hypot(u / TOWN.L, w / TOWN.W);
}

/** Half the plateau's width at u. */
export function townHalf(u: number): number {
  return TOWN.W * Math.sqrt(Math.max(0, 1 - (u / TOWN.L) ** 2));
}

/** The corso's line (w at u): a gentle wander, never straight for long. */
export const corsoW = (u: number): number => 7 * Math.sin(u / 43) + 3 * Math.sin(u / 19 + 1);
/** The streets along the walls (w at u, side -1 north, +1 south). */
export const muraW = (u: number, side: number): number => side * (0.8 * townHalf(u)) + 3 * Math.sin(u / 29 + side);
/** The inner streets between the corso and the walls. */
export const viaW = (u: number, side: number): number => side * (side < 0 ? 0.42 : 0.45) * townHalf(u) + 4 * Math.sin(u / 31 + 2 * side);

/** Where the cross streets run (u): clear of the square, and of the wall streets' forks into the corso. */
export const CROSS_U = [-140, -103, -66, 55, 93, 131];
/** The square (u0, w0, u1, w1), the corso through it. */
export const SQUARE = [-22, -32, 36, 27] as const;
/** The corso's ends (the west and east gates) and the side gates on the wall streets (u). */
export const GATE_U = 0.97;
export const NORTH_GATE_U = -72;
export const SOUTH_GATE_U = 72;

const street = (id: string, points: [number, number][], width: number): RoadDef => ({
  id: `montalto-${id}`,
  name: TOWN.name,
  width,
  setts: true,
  lines: false,
  maxGrade: 0.12,
  smoothing: 10,
  snap: 7,
  points,
});

/** A line of local points every `step` m along u, w given by `f`. */
function alongU(u0: number, u1: number, step: number, f: (u: number) => number): [number, number][] {
  const n = Math.max(1, Math.round(Math.abs(u1 - u0) / step));
  return Array.from({ length: n + 1 }, (_, k) => {
    const u = u0 + ((u1 - u0) * k) / n;
    return townAt(u, f(u));
  });
}

/**
 * The town's streets, in building order: the corso first, the wall streets forking off it inside
 * each gate, the cross streets from wall street to wall street (crossing the corso), then the
 * inner streets from the first cross street to the last. Each street's ends land on one built
 * before it (`snap`).
 */
export function townStreets(): RoadDef[] {
  const L = TOWN.L * GATE_U;
  const defs: RoadDef[] = [street('corso', alongU(-L, L, 22, corsoW), 8)];
  for (const side of [-1, 1]) {
    // Out of the corso inside the gate, round under the wall, back into it inside the other gate.
    const u0 = -TOWN.L * 0.84;
    const pts: [number, number][] = [townAt(u0, corsoW(u0))];
    pts.push(townAt(-TOWN.L * 0.77, muraW(-TOWN.L * 0.77, side) * 0.6));
    pts.push(...alongU(-TOWN.L * 0.68, TOWN.L * 0.68, 24, (u) => muraW(u, side)));
    pts.push(townAt(TOWN.L * 0.77, muraW(TOWN.L * 0.77, side) * 0.6));
    pts.push(townAt(-u0, corsoW(-u0)));
    defs.push(street(side < 0 ? 'mura-north' : 'mura-south', pts, 7));
  }
  CROSS_U.forEach((uc, k) => {
    const w0 = muraW(uc, -1);
    const w1 = muraW(uc, 1);
    const n = Math.max(2, Math.round((w1 - w0) / 16));
    const pts: [number, number][] = [];
    for (let j = 0; j <= n; j++) {
      const w = w0 + ((w1 - w0) * j) / n;
      // Ends on the wall streets exactly; a bend or two between.
      const bend = j === 0 || j === n ? 0 : 6 * Math.sin(w / 23 + k * 1.7);
      pts.push(townAt(uc + bend, j === 0 ? w0 : j === n ? w1 : w));
    }
    defs.push(street(`vicolo-${k + 1}`, pts, 6.2));
  });
  const ua = CROSS_U[0]!;
  const ub = CROSS_U[CROSS_U.length - 1]!;
  for (const side of [-1, 1]) defs.push(street(side < 0 ? 'via-north' : 'via-south', alongU(ua, ub, 22, (u) => viaW(u, side)), 6.5));
  return defs;
}

/** The gates' road ends (world): west and east at the corso's ends, north and south on the wall streets. */
export const GATES = {
  west: townAt(-TOWN.L * GATE_U, corsoW(-TOWN.L * GATE_U)),
  east: townAt(TOWN.L * GATE_U, corsoW(TOWN.L * GATE_U)),
  north: townAt(NORTH_GATE_U, muraW(NORTH_GATE_U, -1)),
  south: townAt(SOUTH_GATE_U, muraW(SOUTH_GATE_U, 1)),
} as const;

/** The square's bounds in world axes (x0, z0, x1, z1): the terrain is paved there. */
export function squareBounds(): [number, number, number, number] {
  const [u0, w0, u1, w1] = SQUARE;
  const pts = [townAt(u0, w0), townAt(u1, w0), townAt(u1, w1), townAt(u0, w1)];
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}

/** How far out a world point lies on a hill, as a share of its plateau (1 on the plateau's edge). */
export function plateauReach(hill: number, x: number, z: number): number {
  const h = HILLS[hill]!;
  const c = Math.cos(h.angle);
  const s = Math.sin(h.angle);
  const dx = x - h.x;
  const dz = z - h.z;
  return Math.hypot((dx * c + dz * s) / (h.long * h.plateau), (-dx * s + dz * c) / (h.r * h.plateau));
}

/** The ruined castle's knoll. */
export const CASTLE = 1;
