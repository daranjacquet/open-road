import * as THREE from 'three';
import { GROUP, groups, type Physics } from '../core/physics';
import type { RoadLine, SurfaceY } from './roadline';
import { boxAlong, chords } from './chords';

/**
 * Barriers along a road: steel guard rails (a W-beam on posts), and the concrete central reserve
 * barrier of a highway. Swept along the road's samples at a lateral offset, in pieces of about
 * 240 m (culled on their own), with box colliders a few metres long.
 */

/** Cross-section of a barrier: (across, up) points, across + = the road's left; right to left over the top. */
export type Profile = [number, number][];

/** Concrete safety barrier ("New Jersey" profile), 0.85 m high, 0.6 m wide at the foot. */
export const CONCRETE_BARRIER: Profile = [
  [-0.3, -0.1],
  [-0.3, 0.07],
  [-0.21, 0.17],
  [-0.09, 0.36],
  [-0.08, 0.85],
  [0.08, 0.85],
  [0.09, 0.36],
  [0.21, 0.17],
  [0.3, 0.07],
  [0.3, -0.1],
];

/** W-beam of a guard rail: a corrugated steel band 0.32 m high, its top at 0.78 m. */
const BEAM: Profile = [
  [0, 0.46],
  [0.06, 0.52],
  [0.06, 0.58],
  [0.02, 0.62],
  [0.06, 0.66],
  [0.06, 0.72],
  [0, 0.78],
];

/** Samples of one road a barrier runs along: [first, last] index ranges (last may pass n on a loop). */
export type Ranges = [number, number][];

/** Ranges where `need(i)` holds, sample by sample (gaps of one sample are closed). */
export function rangesWhere(road: RoadLine, need: (i: number) => boolean): Ranges {
  const out: Ranges = [];
  const n = road.n;
  const last = road.closed ? n : n - 1;
  let start = -1;
  for (let s = 0; s <= last; s++) {
    const ok = need(road.wrap(s));
    if (ok && start < 0) start = s;
    if ((!ok || s === last) && start >= 0) {
      const end = ok ? s : s - 1;
      if (end - start >= 2) out.push([start, end]);
      start = -1;
    }
  }
  // A loop barrier that runs through the seam: one range.
  if (road.closed && out.length > 1 && out[0]![0] === 0 && out[out.length - 1]![1] === last) {
    const tail = out.pop()!;
    out[0] = [tail[0], out[0]![1] + n];
  }
  return out;
}

const PIECE = 120;

interface Builder {
  pos: number[];
  nor: number[];
  col: number[];
  idx: number[];
}

function newBuilder(): Builder {
  return { pos: [], nor: [], col: [], idx: [] };
}

/** Appends `src` to `dst` (indices shifted). */
function append(dst: Builder, src: Builder): void {
  const base = dst.pos.length / 3;
  for (const v of src.pos) dst.pos.push(v);
  for (const v of src.nor) dst.nor.push(v);
  for (const v of src.col) dst.col.push(v);
  for (const k of src.idx) dst.idx.push(k + base);
}

/** Barrier meshes are merged per square this size (m) and per material: few draw calls, still culled. */
const CELL = 500;

function flush(b: Builder, mat: THREE.Material, group: THREE.Group): void {
  if (!b.idx.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
  if (b.col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  group.add(m);
  b.pos = [];
  b.nor = [];
  b.col = [];
  b.idx = [];
}

/** A box (posts): centre, half sizes, yaw. */
function addBox(b: Builder, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Local x across, z along (yaw turns z towards x).
  const corner = (x: number, y: number, z: number): [number, number, number] => [cx + x * c + z * s, cy + y, cz - x * s + z * c];
  const faces: [number[], [number, number, number]][] = [
    [[1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1], [c, 0, -s]],
    [[-1, -1, 1, -1, 1, 1, -1, 1, -1, -1, -1, -1], [-c, 0, s]],
    [[-1, 1, -1, -1, 1, 1, 1, 1, 1, 1, 1, -1], [0, 1, 0]],
    [[-1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1], [s, 0, c]],
    [[1, -1, -1, -1, -1, -1, -1, 1, -1, 1, 1, -1], [-s, 0, -c]],
  ];
  for (const [q, n] of faces) {
    const base = b.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      b.pos.push(...corner(q[k * 3]! * hx, q[k * 3 + 1]! * hy, q[k * 3 + 2]! * hz));
      b.nor.push(...n);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

export interface BarrierRun {
  road: RoadLine;
  surface: SurfaceY;
  ranges: Ranges;
  /** Lateral offset of the barrier's centre (m, + = left). */
  off: number;
  kind: 'rail' | 'concrete';
  /** Which side the rail's beam faces (+1 left, -1 right): towards the road. */
  facing?: number;
}

/**
 * Meshes and colliders for a set of barrier runs. Rails get posts every 4 m and a beam facing
 * the road; concrete barriers are swept whole.
 */
export function buildBarriers(physics: Physics, runs: BarrierRun[], mats: { rail: THREE.Material; post: THREE.Material; concrete: THREE.Material }): THREE.Group {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'barriers';
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const cells = new Map<string, Map<THREE.Material, Builder>>();
  const into = (x: number, z: number, mat: THREE.Material, src: Builder): void => {
    if (!src.idx.length) return;
    const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    let c = cells.get(k);
    if (!c) cells.set(k, (c = new Map()));
    let b = c.get(mat);
    if (!b) c.set(mat, (b = newBuilder()));
    append(b, src);
  };
  for (const run of runs) {
    const { road, surface, off } = run;
    const hw = road.def.width / 2;
    const yAt = (i: number): number => surface(i, Math.max(-hw, Math.min(hw, off)));
    const concrete = run.kind === 'concrete';
    const facing = run.facing ?? (off >= 0 ? -1 : 1);
    // The beam is mirrored to face the road; it sits on the road side of the posts.
    const profile: Profile = concrete ? CONCRETE_BARRIER : BEAM.map(([a, u]) => [a * facing + 0.1 * facing, u]);
    const step = 2;
    for (const [a, b] of run.ranges) {
      for (let p0 = a; p0 < b; p0 += PIECE) {
        const p1 = Math.min(b, p0 + PIECE);
        const skin = newBuilder();
        const posts = newBuilder();
        const samples: number[] = [];
        for (let s = p0; s < p1; s += step) samples.push(s);
        samples.push(p1);
        // Sweep: one ring of vertices per sample, each profile edge its own quad strip (hard edges).
        const ring = (s: number): { x: number; y: number; z: number; lx: number; lz: number } => {
          const i = road.wrap(s);
          return { x: road.x[i]! + road.leftX(i) * off, y: yAt(i), z: road.z[i]! + road.leftZ(i) * off, lx: road.leftX(i), lz: road.leftZ(i) };
        };
        for (let e = 0; e + 1 < profile.length; e++) {
          const [a0, u0] = profile[e]!;
          const [a1, u1] = profile[e + 1]!;
          // Outward normal of this edge in the cross-section (across, up).
          let na = u1 - u0;
          let nu = -(a1 - a0);
          const ln = Math.hypot(na, nu) || 1;
          // Outwards for profiles listed right to left over the top (the faces' own winding).
          na /= -ln;
          nu /= -ln;
          const base = skin.pos.length / 3;
          for (const s of samples) {
            const r = ring(s);
            skin.pos.push(r.x + r.lx * a0, r.y + u0, r.z + r.lz * a0, r.x + r.lx * a1, r.y + u1, r.z + r.lz * a1);
            skin.nor.push(r.lx * na, nu, r.lz * na, r.lx * na, nu, r.lz * na);
            // Concrete: road grime at the foot, the sloped skirt darker than the wall, the top
            // brightest.
            if (concrete) {
              for (const u of [u0, u1]) {
                const c = (0.55 + 0.45 * Math.min(1, Math.max(0, u) / 0.85)) * (nu > 0.9 ? 1.08 : 1);
                skin.col.push(c, c, c * 0.98);
              }
            }
          }
          for (let k = 0; k + 1 < samples.length; k++) {
            const v = base + k * 2;
            // The thin beam is drawn double-sided by its material.
            skin.idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
          }
        }
        // Posts every 4 m; colliders one box per chord that stays within 8 cm of the barrier.
        const pts = samples.map(ring);
        if (!concrete) {
          for (let k = 0; k + 1 < pts.length; k++) {
            const ra = pts[k]!;
            const rb = pts[k + 1]!;
            if (Math.hypot(rb.x - ra.x, rb.z - ra.z) >= 0.2) addBox(posts, ra.x, ra.y + 0.35, ra.z, 0.05, 0.42, 0.08, Math.atan2(rb.x - ra.x, rb.z - ra.z));
          }
        }
        for (const [ka, kb] of chords(pts, 0.08, 30)) {
          const ra = pts[ka]!;
          const rb = pts[kb]!;
          if (Math.hypot(rb.x - ra.x, rb.z - ra.z) < 0.2) continue;
          world.createCollider(
            boxAlong(RAPIER, ra, rb, concrete ? 0.25 : 0.12, concrete ? 0.45 : 0.42, 0.05)
              .setFriction(0.35)
              .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
            body,
          );
        }
        const mid = ring((p0 + p1) / 2);
        into(mid.x, mid.z, concrete ? mats.concrete : mats.rail, skin);
        into(mid.x, mid.z, mats.post, posts);
      }
    }
  }
  for (const c of cells.values()) for (const [mat, b] of c) flush(b, mat, group);
  return group;
}
