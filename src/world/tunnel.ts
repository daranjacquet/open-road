import * as THREE from 'three';
import { GROUP, groups, type Physics } from '../core/physics';
import { ROAD_SINK, type RoadLine } from './roadline';

/**
 * Tunnels: the road runs on under a hillside that stays whole. The terrain is a heightfield, so it
 * cannot have a hole: at each portal the ground (carved down to the road outside, rising back to
 * the hillside inside) is hidden by the terrain shader within a box behind the portal (`holes`),
 * and a car inside the tunnel stops colliding with the heightfield (`inside`). The tube, its
 * lights, walls and the two portal facades are built here.
 */

/** Interior: walls this far out from the asphalt's edge, the vault's crown above the road. */
const WALL = 1.4;
const SPRING = 4.6;
const CROWN = 7.2;
/** Depth behind each portal where the terrain is hidden (it climbs back to the hillside there). */
const HOLE_DEPTH = 26;
/** Highest a camera goes in a tunnel, over the road (under the vault's flanks). */
export const TUNNEL_ROOF = 5.6;

/** An oriented box (the terrain is not drawn inside it). */
export interface Hole {
  x: number;
  y: number;
  z: number;
  /** Unit direction of the box's long axis (along the road), in x/z. */
  dx: number;
  dz: number;
  /** Half sizes: along, across, up. */
  ha: number;
  hl: number;
  hh: number;
}

export interface Tunnel {
  road: RoadLine;
  /** First and last sample underground. */
  a: number;
  b: number;
  holes: Hole[];
  /** In the tunnel's corridor (portals included), below its vault: the hillside is not there. */
  inside(x: number, y: number, z: number): boolean;
  /** Road surface under (x, z) if that point is inside; otherwise null. */
  floor(x: number, y: number, z: number): number | null;
}

export function tunnelsOf(roads: RoadLine[]): Tunnel[] {
  const out: Tunnel[] = [];
  for (const road of roads) {
    if (!road.tunnel) continue;
    const [a, b] = road.tunnel;
    const hw = road.def.width / 2;
    const half = hw + WALL;
    // The corridor reaches a little past each portal, out in the cutting.
    const margin = Math.round(5 / road.ds);
    const holes: Hole[] = [];
    for (const [p, dir] of [
      [a, 1],
      [b, -1],
    ] as const) {
      const dx = road.tx[p]! * dir;
      const dz = road.tz[p]! * dir;
      const c = HOLE_DEPTH / 2 - 0.6;
      holes.push({
        x: road.x[p]! + dx * c,
        y: road.y[p]! + CROWN / 2,
        z: road.z[p]! + dz * c,
        dx,
        dz,
        ha: HOLE_DEPTH / 2,
        hl: half - 0.05,
        hh: CROWN / 2 + 1.5,
      });
    }
    const locate = (x: number, y: number, z: number): number | null => {
      const near = road.nearest(x, z);
      if (near.i < a - margin || near.i > b + margin || near.dist > half + 0.5) return null;
      const i = near.i;
      const surface = road.y[i]! + road.slope(i) * ((x - road.x[i]!) * road.tx[i]! + (z - road.z[i]!) * road.tz[i]!);
      return y < surface + CROWN + 0.5 && y > surface - 3 ? surface : null;
    };
    out.push({
      road,
      a,
      b,
      holes,
      inside: (x, y, z) => locate(x, y, z) !== null,
      floor: locate,
    });
  }
  return out;
}

export interface TunnelMaterials {
  wall: THREE.MeshStandardMaterial;
  light: THREE.MeshStandardMaterial;
  portal: THREE.MeshStandardMaterial;
}

export function tunnelMaterials(): TunnelMaterials {
  return {
    // Pale tiles low down (washed by the traffic), raw concrete in the vault: vertex colours.
    wall: new THREE.MeshStandardMaterial({ color: 0xbdb8ac, roughness: 0.8, vertexColors: true }),
    light: new THREE.MeshStandardMaterial({ color: 0x302a20, emissive: 0xffc878, emissiveIntensity: 4, roughness: 0.5 }),
    portal: new THREE.MeshStandardMaterial({ color: 0x9c978c, roughness: 0.9 }),
  };
}

/** Cross-section of the tube, right to left over the vault: (across, up, shade). */
function section(hw: number): [number, number, number][] {
  const w = hw + WALL;
  const pts: [number, number, number][] = [
    [-hw - 0.05, 0.2, 0.55],
    [-hw - 0.05, 0.32, 0.6],
    [-w, 0.32, 0.62],
    [-w, 1.5, 0.95],
    [-w, 3.2, 0.92],
    [-w, SPRING, 0.7],
  ];
  // The vault: a flattened arch from wall to wall.
  const steps = 10;
  for (let k = 1; k < steps; k++) {
    const t = Math.PI * (k / steps);
    pts.push([-Math.cos(t) * w, SPRING + Math.sin(t) * (CROWN - SPRING), 0.62]);
  }
  pts.push([w, SPRING, 0.7], [w, 3.2, 0.92], [w, 1.5, 0.95], [w, 0.32, 0.62], [hw + 0.05, 0.32, 0.6], [hw + 0.05, 0.2, 0.55]);
  return pts;
}

/** Meshes and colliders of every tunnel: the tube, its lights, and the two portals. */
export function buildTunnels(physics: Physics, tunnels: Tunnel[], mats: TunnelMaterials): THREE.Group {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'tunnels';
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const t of tunnels) {
    const { road, a, b } = t;
    const hw = road.def.width / 2;
    const w = hw + WALL;
    const sec = section(hw);
    // Tube: one ring per sample, hard edges between profile segments (each its own strip).
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const first = a - 1;
    const last = b + 1;
    for (let e = 0; e + 1 < sec.length; e++) {
      const [a0, u0, c0] = sec[e]!;
      const [a1, u1, c1] = sec[e + 1]!;
      // Inward normal (towards the road's axis): the profile runs right to left over the top.
      let na = u1 - u0;
      let nu = -(a1 - a0);
      const ln = Math.hypot(na, nu) || 1;
      na /= ln;
      nu /= ln;
      const base = pos.length / 3;
      for (let i = first; i <= last; i++) {
        const lx = road.leftX(i);
        const lz = road.leftZ(i);
        const y = road.y[i]! - ROAD_SINK;
        pos.push(road.x[i]! + lx * a0, y + u0, road.z[i]! + lz * a0, road.x[i]! + lx * a1, y + u1, road.z[i]! + lz * a1);
        nor.push(lx * na, nu, lz * na, lx * na, nu, lz * na);
        col.push(c0, c0, c0 * 0.97, c1, c1, c1 * 0.97);
      }
      for (let k = 0; k < last - first; k++) {
        const v = base + k * 2;
        idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const tube = new THREE.Mesh(g, mats.wall);
    tube.receiveShadow = true;
    tube.castShadow = true;
    tube.matrixAutoUpdate = false;
    group.add(tube);

    // Walls (and the vault, for a car on its roof): boxes every few metres.
    const seg = Math.max(2, Math.round(6 / road.ds));
    for (let i = first; i < last; i += seg) {
      const j = Math.min(last, i + seg);
      const len = Math.hypot(road.x[j]! - road.x[i]!, road.z[j]! - road.z[i]!);
      const yaw = Math.atan2(road.x[j]! - road.x[i]!, road.z[j]! - road.z[i]!);
      q.setFromAxisAngle(up, yaw);
      const mx = (road.x[i]! + road.x[j]!) / 2;
      const mz = (road.z[i]! + road.z[j]!) / 2;
      const my = (road.y[i]! + road.y[j]!) / 2;
      const lx = road.leftX(i);
      const lz = road.leftZ(i);
      const rot = { x: q.x, y: q.y, z: q.z, w: q.w };
      for (const side of [-1, 1]) {
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(0.5, CROWN / 2, len / 2 + 0.1)
            .setTranslation(mx + lx * (w + 0.5) * side, my + CROWN / 2, mz + lz * (w + 0.5) * side)
            .setRotation(rot)
            .setFriction(0.3)
            .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
          body,
        );
      }
      for (const side of [-1, 1]) {
        // The raised walkways.
        const off = (hw + WALL / 2) * side;
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(WALL / 2, 0.2, len / 2 + 0.1)
            .setTranslation(mx + lx * off, my - ROAD_SINK + 0.12, mz + lz * off)
            .setRotation(rot)
            .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
          body,
        );
      }
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(w, 0.5, len / 2 + 0.1)
          .setTranslation(mx, my + CROWN + 0.5, mz)
          .setRotation(rot)
          .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
        body,
      );
    }

    // Lights: two rows of lamps up in the vault, every 10 m, staggered.
    const every = Math.round(10 / road.ds);
    const lamps: THREE.Matrix4[] = [];
    for (let i = a + 2, k = 0; i < b - 1; i += every, k++) {
      const side = k % 2 ? 1 : -1;
      const off = (w - 1.2) * side;
      const yaw = Math.atan2(road.tx[i]!, road.tz[i]!);
      q.setFromAxisAngle(up, yaw);
      const at = new THREE.Vector3(road.x[i]! + road.leftX(i) * off, road.y[i]! + SPRING + 1.05, road.z[i]! + road.leftZ(i) * off);
      lamps.push(new THREE.Matrix4().compose(at, q, new THREE.Vector3(0.35, 0.12, 1.4)));
    }
    if (lamps.length) {
      const lm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mats.light, lamps.length);
      lamps.forEach((m, k) => lm.setMatrixAt(k, m));
      lm.computeBoundingSphere();
      group.add(lm);
    }

    // Portals: a concrete facade with the vault's opening, wing walls into the cutting.
    for (const [p, dir] of [
      [a, -1],
      [b, 1],
    ] as const) {
      group.add(portal(physics, body, road, p, dir, mats.portal));
    }
  }
  return group;
}

/** Facade at sample p, facing out of the tunnel (dir = -1 at its start, +1 at its end). */
function portal(physics: Physics, body: ReturnType<Physics['world']['createRigidBody']>, road: RoadLine, p: number, dir: number, mat: THREE.Material): THREE.Mesh {
  const { RAPIER, world } = physics;
  const hw = road.def.width / 2;
  const w = hw + WALL;
  const outer = w + 6;
  const top = CROWN + 3.2;
  const depth = 1.2;
  // Outline of the face, with the opening as a hole (the same vault as the tube).
  const shape = new THREE.Shape();
  shape.moveTo(-outer, -2);
  shape.lineTo(outer, -2);
  shape.lineTo(outer, top - 1.2);
  shape.lineTo(outer - 1, top);
  shape.lineTo(-outer + 1, top);
  shape.lineTo(-outer, top - 1.2);
  shape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-w, 0);
  hole.lineTo(w, 0);
  hole.lineTo(w, SPRING);
  const steps = 12;
  for (let k = 1; k < steps; k++) {
    const t = Math.PI * (k / steps);
    hole.lineTo(Math.cos(t) * w, SPRING + Math.sin(t) * (CROWN - SPRING));
  }
  hole.lineTo(-w, SPRING);
  hole.closePath();
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  // Shape x = across (+ = the road's left), y = up, extruded along +z: turn it to face the road.
  const yaw = Math.atan2(road.tx[p]!, road.tz[p]!);
  const base = new THREE.Vector3(road.x[p]!, road.y[p]! - ROAD_SINK, road.z[p]!);
  // Turned by yaw, local +z runs along the road and local +x to its left (tz, -tx).
  const m = new THREE.Matrix4().makeRotationY(yaw);
  // The facade's back face sits on the portal plane; it stands out into the cutting.
  g.translate(0, 0, dir > 0 ? 0 : -depth);
  g.applyMatrix4(m);
  g.translate(base.x, base.y, base.z);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  // Colliders: the piers either side of the opening and the lintel over it.
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const rot = { x: q.x, y: q.y, z: q.z, w: q.w };
  const along = (dir > 0 ? depth : -depth) / 2;
  const cx = base.x + road.tx[p]! * along;
  const cz = base.z + road.tz[p]! * along;
  const pier = (outer - w) / 2;
  for (const side of [-1, 1]) {
    const off = (w + pier) * side;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(pier, (top + 2) / 2, depth / 2)
        .setTranslation(cx + road.leftX(p) * off, base.y + top / 2 - 1, cz + road.leftZ(p) * off)
        .setRotation(rot)
        .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
      body,
    );
  }
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(w, (top - CROWN) / 2, depth / 2)
      .setTranslation(cx, base.y + (top + CROWN) / 2, cz)
      .setRotation(rot)
      .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
    body,
  );
  return mesh;
}
