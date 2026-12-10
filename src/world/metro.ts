import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import { WATER_LEVEL } from './layout';
import type { RoadLine } from './roadline';

/** The elevated metro: a viaduct along the sea side of the waterfront, three stations, a train. */
export interface Metro {
  group: THREE.Group;
  /** Moves the train (seconds since the start). */
  update(t: number): void;
  /** Where the piers stand (x, z): nothing else may grow there. */
  piers: [number, number][];
}

/** Deck above the road beside it (m), deck width, spacing of the piers (m). */
const DECK = 9.5;
const WIDTH = 7.6;
const PIER = 32;
/** Train: cars, car length, gap; cruising speed (m/s) and stop at each end (s). */
const CARS = 3;
const CAR = 14;
const GAP = 0.8;
const SPEED = 16;
const DWELL = 14;

interface Frame {
  x: number;
  y: number;
  z: number;
  /** Unit tangent (horizontal) and left. */
  tx: number;
  tz: number;
  s: number;
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** The line: the waterfront's samples moved out to its sea side, smoothed, the deck lifted. */
function metroLine(road: RoadLine, ground: (x: number, z: number) => number): Frame[] {
  // The sea side: the lower one, 40 m out.
  let left = 0;
  for (let i = 0; i < road.n; i += 10) {
    left += ground(road.x[i]! + road.leftX(i) * 40, road.z[i]! + road.leftZ(i) * 40) - ground(road.x[i]! - road.leftX(i) * 40, road.z[i]! - road.leftZ(i) * 40);
  }
  const side = left < 0 ? 1 : -1;
  const off = road.def.width / 2 + 12;
  const skip = Math.round(70 / road.ds);
  const raw: { x: number; y: number; z: number }[] = [];
  for (let i = skip; i < road.n - skip; i += 3) {
    raw.push({ x: road.x[i]! + road.leftX(i) * side * off, y: road.y[i]! + DECK, z: road.z[i]! + road.leftZ(i) * side * off });
  }
  // Smooth (a viaduct takes wide curves and gentle grades).
  const smooth = (k: 'x' | 'y' | 'z', r: number): number[] =>
    raw.map((_, i) => {
      let sum = 0;
      let n = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(raw.length - 1, i + r); j++) {
        sum += raw[j]![k];
        n++;
      }
      return sum / n;
    });
  const xs = smooth('x', 6);
  const zs = smooth('z', 6);
  const ys = smooth('y', 14);
  const out: Frame[] = [];
  let s = 0;
  for (let i = 0; i < raw.length; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(raw.length - 1, i + 1);
    const dx = xs[b]! - xs[a]!;
    const dz = zs[b]! - zs[a]!;
    const l = Math.hypot(dx, dz) || 1;
    if (i) s += Math.hypot(xs[i]! - xs[i - 1]!, zs[i]! - zs[i - 1]!);
    // Never lower than 7 m over the ground or the sea under it.
    const y = Math.max(ys[i]!, Math.max(ground(xs[i]!, zs[i]!), WATER_LEVEL) + 7);
    out.push({ x: xs[i]!, y, z: zs[i]!, tx: dx / l, tz: dz / l, s });
  }
  return out;
}

/** A profile (x across, y up, in metres) swept along the line: one strip per profile edge. */
function sweep(line: Frame[], profile: [number, number][], closed = false): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const edges = closed ? profile.length : profile.length - 1;
  for (let e = 0; e < edges; e++) {
    const p0 = profile[e]!;
    const p1 = profile[(e + 1) % profile.length]!;
    const base = pos.length / 3;
    const v0 = 0;
    const v1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 4;
    for (const f of line) {
      // Left of the line: (tz, -tx).
      for (const p of [p0, p1]) pos.push(f.x + f.tz * p[0], f.y + p[1], f.z - f.tx * p[0]);
      uv.push(f.s / 4, v0, f.s / 4, v1);
    }
    for (let i = 0; i < line.length - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function buildMetro(physics: Physics, roads: readonly RoadLine[], ground: (x: number, z: number) => number): Metro | null {
  const road = roads.find((r) => r.def.id === 'waterfront');
  if (!road) return null;
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'metro';
  const line = metroLine(road, ground);
  const length = line[line.length - 1]!.s;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const solid = (desc: RAPIER.ColliderDesc): void => {
    world.createCollider(desc.setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
  };

  const concrete = new THREE.MeshStandardMaterial({ color: 0xb4b0a8, roughness: 0.9, side: THREE.DoubleSide });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.8 });

  // ---- the deck: a trough (slab and parapets), the rails on it ----
  const hw = WIDTH / 2;
  const deck = new THREE.Mesh(
    sweep(line, [
      [-hw, 1.1],
      [-hw, -1.1],
      [hw, -1.1],
      [hw, 1.1],
      [hw - 0.3, 1.1],
      [hw - 0.3, 0],
      [-hw + 0.3, 0],
      [-hw + 0.3, 1.1],
    ], true),
    concrete,
  );
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);
  // Static pieces merged per material (few draw calls): ballast, rails, stations.
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const keep = (geo: THREE.BufferGeometry, mat: THREE.Material): void => {
    if (!parts.has(mat)) parts.set(mat, []);
    parts.get(mat)!.push(geo.index ? geo.toNonIndexed() : geo);
  };
  for (const track of [-1.9, 1.9]) {
    // Ballast bed, then two rails.
    keep(sweep(line, [[track - 1.4, 0.06], [track + 1.4, 0.06]]), dark);
    for (const r of [-0.72, 0.72]) keep(sweep(line, [[track + r - 0.04, 0.22], [track + r + 0.04, 0.22]]), steel);
  }
  // Deck colliders: boxes 12 m long along the line.
  for (let i = 0; i < line.length; i += 2) {
    const f = line[i]!;
    const yaw = Math.atan2(f.tx, f.tz);
    solid(
      RAPIER.ColliderDesc.cuboid(hw, 1.1, 6.5)
        .setTranslation(f.x, f.y, f.z)
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }),
    );
  }

  // ---- piers: a column and a cap under the deck, where they stand clear of the roads ----
  const piers: THREE.Matrix4[] = [];
  const pierAt: [number, number][] = [];
  const caps: THREE.Matrix4[] = [];
  const clear = (x: number, z: number): boolean => roads.every((r) => r.nearest(x, z).dist > r.def.width / 2 + 3);
  let last = -1e9;
  for (const f of line) {
    if (f.s - last < PIER || !clear(f.x, f.z)) continue;
    last = f.s;
    const foot = Math.min(ground(f.x, f.z), WATER_LEVEL + 0.5) - 2;
    const top = f.y - 1.1;
    const yaw = Math.atan2(f.tx, f.tz);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    piers.push(new THREE.Matrix4().compose(new THREE.Vector3(f.x, (foot + top) / 2, f.z), q, new THREE.Vector3(1, top - foot, 1)));
    pierAt.push([f.x, f.z]);
    caps.push(new THREE.Matrix4().compose(new THREE.Vector3(f.x, top - 0.6, f.z), q, new THREE.Vector3(1, 1, 1)));
    solid(RAPIER.ColliderDesc.cylinder((top - foot) / 2, 1).setTranslation(f.x, (foot + top) / 2, f.z));
  }
  for (const [list, geo] of [
    [piers, new THREE.CylinderGeometry(1, 1.1, 1, 14)],
    [caps, new THREE.BoxGeometry(WIDTH - 1, 1.2, 2.4)],
  ] as const) {
    const im = new THREE.InstancedMesh(geo, concrete, list.length);
    list.forEach((m, k) => im.setMatrixAt(k, m));
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    group.add(im);
  }

  // ---- stations: side platforms and a canopy at both ends and in the middle ----
  const frameAt = (s: number): Frame => {
    let k = 0;
    while (k < line.length - 2 && line[k + 1]!.s < s) k++;
    const a = line[k]!;
    const b = line[k + 1]!;
    const u = THREE.MathUtils.clamp((s - a.s) / (b.s - a.s || 1), 0, 1);
    const tx = a.tx + (b.tx - a.tx) * u;
    const tz = a.tz + (b.tz - a.tz) * u;
    const l = Math.hypot(tx, tz) || 1;
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, tx: tx / l, tz: tz / l, s };
  };
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2f5d8a, roughness: 0.5, metalness: 0.3 });
  const platformLen = CARS * (CAR + GAP) + 6;
  const stops = [platformLen / 2 + 4, length / 2, length - platformLen / 2 - 4];
  for (const s0 of stops) {
    const f = frameAt(s0);
    const yaw = Math.atan2(f.tx, f.tz);
    const at = (across: number, up: number, along: number): THREE.Vector3 =>
      new THREE.Vector3(f.x + f.tz * across + f.tx * along, f.y + up, f.z - f.tx * across + f.tz * along);
    const box = (w: number, h: number, d: number, p: THREE.Vector3, mat: THREE.Material, collide = true): void => {
      keep(new THREE.BoxGeometry(w, h, d).rotateY(yaw).translate(p.x, p.y, p.z), mat);
      if (collide) {
        solid(
          RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
            .setTranslation(p.x, p.y, p.z)
            .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }),
        );
      }
    };
    for (const side of [-1, 1]) {
      // Platform beside the deck, its edge by the train.
      box(3.6, 1.3, platformLen, at(side * (hw + 1.8), 0.45, 0), concrete);
      // Canopy on posts over the platform and the track.
      box(5.6, 0.25, platformLen, at(side * (hw + 0.2), 4.6, 0), roofMat, false);
      for (let k = -platformLen / 2 + 3; k <= platformLen / 2 - 3; k += 9) box(0.25, 3.5, 0.25, at(side * (hw + 3.2), 2.85, k), steel, false);
      // A stair tower down to the ground at one end of each platform.
      const st = at(side * (hw + 5.6), 0, (platformLen / 2 - 4) * side);
      const gy = ground(st.x, st.z);
      const h = f.y + 1.1 - gy + 1;
      box(4, h, 6, new THREE.Vector3(st.x, gy + h / 2 - 1, st.z), concrete);
    }
  }

  for (const [mat, list] of parts) {
    const m = new THREE.Mesh(mergeGeometries(list.map((g) => { g.deleteAttribute('uv'); return g; }))!, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // ---- the train: three cars shuttling from end to end, stopping at every station ----
  const body0 = canvasTex(512, 128, (g) => {
    g.fillStyle = '#eef1f3';
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = '#1f5fa8';
    g.fillRect(0, 92, 512, 12);
    g.fillStyle = '#26323d';
    for (let k = 0; k < 8; k++) g.fillRect(14 + k * 62, 30, 46, 44);
    g.fillStyle = '#9aa4ad';
    for (const x of [120, 370]) g.fillRect(x, 26, 30, 84);
  });
  const carMat = new THREE.MeshStandardMaterial({ map: body0, roughness: 0.4, metalness: 0.2 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, roughness: 0.4, metalness: 0.2 });
  const carGeo = new THREE.BoxGeometry(2.9, 3.3, CAR);
  // Sides carry the livery (+x, -x faces); ends and roof plain.
  const cars: THREE.Mesh[] = [];
  for (let k = 0; k < CARS; k++) {
    const m = new THREE.Mesh(carGeo, [carMat, carMat, capMat, capMat, capMat, capMat]);
    m.castShadow = true;
    cars.push(m);
    group.add(m);
  }
  const trainLen = CARS * (CAR + GAP);
  // Station stops along the line (the train's middle there), in order; one trip = stop to stop.
  const legs = stops.slice(1).map((s, k) => s - stops[k]!);
  const legTime = legs.map((d) => d / SPEED + 4);
  const oneWay = legTime.reduce((a, b) => a + b, 0) + DWELL * legs.length;
  const where = (t: number): { s: number; track: number } => {
    let u = t % (2 * oneWay);
    const back = u >= oneWay;
    if (back) u -= oneWay;
    let s = stops[0]!;
    for (let k = 0; k < legs.length; k++) {
      // Waiting at stop k, then on the way to the next.
      if (u < DWELL) break;
      u -= DWELL;
      const T = legTime[k]!;
      if (u < T) {
        // Speed up, cruise, brake (a smooth step over the leg).
        const p = u / T;
        s += legs[k]! * (p * p * (3 - 2 * p));
        break;
      }
      u -= T;
      s += legs[k]!;
    }
    // Right-hand running: out on the track right of the line, back on the other.
    return back ? { s: length - s, track: 1.9 } : { s, track: -1.9 };
  };
  const _p = new THREE.Vector3();
  const _q = new THREE.Vector3();
  const update = (t: number): void => {
    const { s, track } = where(t);
    const dir = track < 0 ? 1 : -1;
    for (let k = 0; k < CARS; k++) {
      // Car k's middle, from the train's front backwards.
      const sc = THREE.MathUtils.clamp(s + dir * (trainLen / 2 - (k + 0.5) * (CAR + GAP)), CAR / 2, length - CAR / 2);
      const f = frameAt(sc);
      const g = frameAt(Math.min(length, sc + 1));
      _p.set(f.x + f.tz * track, f.y + 1.95 + 0.22, f.z - f.tx * track);
      _q.set(g.x + g.tz * track, g.y + 1.95 + 0.22, g.z - g.tx * track);
      cars[k]!.position.copy(_p);
      cars[k]!.lookAt(_q);
    }
  };
  update(0);
  return { group, update, piers: pierAt };
}
