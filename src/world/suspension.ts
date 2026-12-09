import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import type { Heightmap } from './heightmap';
import type { RoadLine } from './roadline';

/**
 * A suspension bridge over a road's longest bridge: two H-shaped towers standing in the water,
 * a main cable each side hanging from them (a parabola over the main span, straight down to the
 * anchorages at the ends), and vertical hangers down to the deck every few metres.
 */

/** Tower height over the deck (m), and the cable's lowest point over the deck mid-span. */
const TOWER = 46;
const SAG_LOW = 2.6;
const HANGER_EVERY = 9;

export interface Suspension {
  /** Samples of the bridge: start, first tower, second tower, end. */
  start: number;
  t1: number;
  t2: number;
  end: number;
}

/** Where the towers stand on a road marked `suspension` (null if it has no bridge). */
export function suspensionOf(road: RoadLine): Suspension | null {
  if (!road.def.suspension) return null;
  let best: [number, number] | null = null;
  let i = 0;
  while (i < road.n) {
    if (!road.bridge[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < road.n && road.bridge[j]) j++;
    if (!best || j - i > best[1] - best[0]) best = [i, j - 1];
    i = j;
  }
  if (!best) return null;
  const [start, end] = best;
  const side = Math.round((end - start) * 0.2);
  return { start, t1: start + side, t2: end - side, end };
}

export interface SuspensionMaterials {
  tower: THREE.MeshStandardMaterial;
  cable: THREE.MeshStandardMaterial;
}

export function suspensionMaterials(): SuspensionMaterials {
  return {
    tower: new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.7 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x5d646c, roughness: 0.35, metalness: 0.8 }),
  };
}

export function buildSuspension(physics: Physics, body: RAPIER.RigidBody, road: RoadLine, hm: Heightmap, s: Suspension, mats: SuspensionMaterials): THREE.Group {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = `suspension-${road.def.id}`;
  const hw = road.def.width / 2;
  // Cables and tower legs stand just outside the guard rails.
  const out = hw + 2.2;
  const deckAt = (i: number): number => road.y[i]!;
  const top = Math.max(deckAt(s.t1), deckAt(s.t2)) + TOWER;
  const boxes: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw: number, solid: boolean): void => {
    q.setFromAxisAngle(up, yaw);
    boxes.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz)));
    if (!solid) return;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
        .setTranslation(x, y, z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
      body,
    );
  };

  // Towers: two legs from the sea bed, tapering up (in two blocks), cross beams under the deck,
  // over the traffic and at the top.
  for (const t of [s.t1, s.t2]) {
    const x = road.x[t]!;
    const z = road.z[t]!;
    const yaw = Math.atan2(road.tx[t]!, road.tz[t]!);
    const lx = road.leftX(t);
    const lz = road.leftZ(t);
    const base = Math.min(hm.heightAt(x, z), road.ground[t]!) - 2;
    const deck = deckAt(t);
    const mid = deck + TOWER * 0.45;
    for (const side of [-1, 1]) {
      const cx = x + lx * (out + 0.4) * side;
      const cz = z + lz * (out + 0.4) * side;
      box(cx, (base + mid) / 2, cz, 3.2, mid - base, 4.2, yaw, true);
      box(cx, (mid + top) / 2 + 0.5, cz, 2.6, top - mid + 1, 3.4, yaw, true);
    }
    const span = (out + 0.4) * 2;
    box(x, deck - 2.2, z, span, 1.8, 3.6, yaw, true);
    box(x, deck + TOWER * 0.62, z, span, 2.2, 2.8, yaw, true);
    box(x, top - 0.6, z, span + 1.2, 2.4, 3.2, yaw, true);
  }

  // Anchorages: concrete blocks where the cables come down at each end.
  for (const [i, dir] of [
    [s.start, -1],
    [s.end, 1],
  ] as const) {
    const yaw = Math.atan2(road.tx[i]!, road.tz[i]!);
    for (const side of [-1, 1]) {
      const x = road.x[i]! + road.leftX(i) * (out + 0.4) * side + road.tx[i]! * 3 * dir;
      const z = road.z[i]! + road.leftZ(i) * (out + 0.4) * side + road.tz[i]! * 3 * dir;
      const g = Math.min(hm.heightAt(x, z), deckAt(i) - 1);
      box(x, (g + deckAt(i) + 2.5) / 2, z, 3, deckAt(i) + 2.5 - g, 7, yaw, true);
    }
  }
  const tm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mats.tower, boxes.length);
  boxes.forEach((m, k) => tm.setMatrixAt(k, m));
  tm.computeBoundingSphere();
  tm.castShadow = true;
  tm.receiveShadow = true;
  group.add(tm);

  // Main cables: height over sample i.
  const cableY = (i: number): number => {
    if (i <= s.t1) {
      const f = (i - s.start) / Math.max(1, s.t1 - s.start);
      // Side span: a shallow sag from the anchorage up to the tower top.
      const a = deckAt(s.start) + 2.5;
      return a + (top - a) * f - 6 * f * (1 - f);
    }
    if (i >= s.t2) {
      const f = (s.end - i) / Math.max(1, s.end - s.t2);
      const a = deckAt(s.end) + 2.5;
      return a + (top - a) * f - 6 * f * (1 - f);
    }
    const f = (i - s.t1) / (s.t2 - s.t1);
    const low = deckAt(Math.round((s.t1 + s.t2) / 2)) + SAG_LOW;
    return low + (top - low) * (2 * f - 1) ** 2;
  };
  const hangers: THREE.Matrix4[] = [];
  const step = Math.max(1, Math.round(HANGER_EVERY / road.ds));
  for (const side of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = s.start; i <= s.end; i++) {
      const p = new THREE.Vector3(road.x[i]! + road.leftX(i) * out * side, cableY(i), road.z[i]! + road.leftZ(i) * out * side);
      if (i === s.start || i === s.end || i === s.t1 || i === s.t2 || (i - s.start) % 2 === 0) pts.push(p);
      // Hangers from the cable down to the deck's edge (none at the towers).
      if ((i - s.start) % step === 0 && Math.abs(i - s.t1) > 2 && Math.abs(i - s.t2) > 2) {
        const yTop = cableY(i);
        const yBot = deckAt(i) + 0.2;
        if (yTop - yBot > 1) hangers.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, (yTop + yBot) / 2, p.z), new THREE.Quaternion(), new THREE.Vector3(0.09, yTop - yBot, 0.09)));
      }
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 2, 0.42, 8, false), mats.cable);
    cable.castShadow = true;
    group.add(cable);
  }
  const hm2 = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mats.cable, hangers.length);
  hangers.forEach((m, k) => hm2.setMatrixAt(k, m));
  hm2.computeBoundingSphere();
  group.add(hm2);
  for (const o of group.children) o.matrixAutoUpdate = false;
  for (const o of group.children) o.updateMatrix();
  return group;
}
