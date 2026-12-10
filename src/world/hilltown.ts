import * as THREE from 'three';
import { gableRoof, rng, StaticBatch, tiledBox } from './batch';
import { glowAtNight, windowGlow } from '../render/glow';
import { photo } from '../render/photo';
import type { Heightmap } from './heightmap';
import type { PlaceMaterials } from './places';
import { PAVE, type Pavement } from './terrain';
import type { RoadLine } from './roadline';
import type { Physics } from '../core/physics';
import { CASTLE, corsoW, plateauReach, SQUARE, TOWN, townAt, townLocal, townReach } from './hilltown-plan';
import { HILLS } from './island';
import { railingTexture, shopMaps, villageMaps } from './facades';

export interface HillTown {
  group: THREE.Group;
  /** Buildings, walls and towers (corners), for the map and to keep trees out. */
  footprints: [number, number][][];
  /** The square's paving (corners): no grass or tree there. */
  paved: [number, number][][];
  /** The square's flags, painted by the terrain. */
  pavements: Pavement[];
  /** Olive trees on the slopes, packed like the scattered trees (TREE_STRIDE, kind 2). */
  olives: Float32Array;
  spots: { name: string; x: number; y: number; z: number; yaw: number }[];
}

const WALLS: [string, string][] = [
  ['#d9a35f', '#3f6b46'],
  ['#c9775a', '#6b4a2f'],
  ['#e8d5ab', '#3f6b46'],
  ['#e3b39a', '#4b6378'],
  ['#dcc28c', '#6b4a2f'],
  ['#c99a74', '#3f6b46'],
];

/** An oriented rectangle: centre, half sizes, and the cos/sin of the yaw a box of it is turned by
 * (its width along (c, -s), its depth along (s, c)). */
interface Rect {
  x: number;
  z: number;
  hx: number;
  hz: number;
  c: number;
  s: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  const axes: [number, number][] = [
    [a.c, -a.s],
    [a.s, a.c],
    [b.c, -b.s],
    [b.s, b.c],
  ];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const [ax, az] of axes) {
    const ra = Math.abs(a.hx * (a.c * ax - a.s * az)) + Math.abs(a.hz * (a.s * ax + a.c * az));
    const rb = Math.abs(b.hx * (b.c * ax - b.s * az)) + Math.abs(b.hz * (b.s * ax + b.c * az));
    if (Math.abs(dx * ax + dz * az) > ra + rb) return false;
  }
  return true;
}

function corners(r: Rect): [number, number][] {
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([p, q]) => [r.x + r.hx * p * r.c + r.hz * q * r.s, r.z - r.hx * p * r.s + r.hz * q * r.c]);
}

/**
 * Montalto: tall terraced houses shoulder to shoulder along every street, the church and its bell
 * tower on the square with a fountain, the town hall and its tower across it, walls round the
 * plateau with a fortified gate wherever a road comes in, cypresses along the road up.
 */
export function buildHillTown(physics: Physics, hm: Heightmap, roads: RoadLine[], m: PlaceMaterials): HillTown {
  const group = new THREE.Group();
  group.name = 'montalto';
  const b = new StaticBatch(physics);
  const r = rng(4242);
  const footprints: [number, number][][] = [];
  const oliveTrees: number[] = [];
  const ground = (x: number, z: number): number => hm.heightAt(x, z);
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.9, ...o });
  const walls = WALLS.map(([base, shutter], k) => {
    const f = villageMaps(base, shutter, 700 + k, 3.2);
    const m = std({ map: f.map, normalMap: f.normalMap, roughnessMap: f.roughnessMap, metalnessMap: f.roughnessMap, roughness: 1, metalness: 1 });
    // Lamplight in some windows at night.
    m.emissiveMap = windowGlow(128, 102, f.windows, 4, 0.45, 700 + k);
    m.emissive.set(0xffffff);
    return glowAtNight(m, 0, 0.9);
  });
  // Limestone walls, towers and the church (photo).
  const ashlar = std({ map: photo('castle_wall_varriation', 'diff'), normalMap: photo('castle_wall_varriation', 'nor'), color: 0xf0e2c8 });
  const masonry = std({ map: photo('castle_wall_varriation', 'diff'), normalMap: photo('castle_wall_varriation', 'nor'), color: 0xd9c3a0 });
  // Shopfronts on the ground floors (one front of the city's four-shop tile each).
  const shopTile = shopMaps(301);
  const bottega = glowAtNight(
    std({ map: shopTile.map, normalMap: shopTile.normalMap, roughnessMap: shopTile.roughnessMap, metalnessMap: shopTile.roughnessMap, roughness: 1, metalness: 1, emissive: 0xffffff, emissiveMap: shopTile.glow }),
    0.1,
    0.9,
  );
  const darkWood = std({ color: 0x4a3322 });
  const cypress = std({ color: 0x2e4a28, roughness: 0.95, normalMap: photo('forest_leaves_02', 'nor', 4), normalScale: new THREE.Vector2(1.1, 1.1) });
  const water = std({ color: 0x3d6f80, roughness: 0.1, metalness: 0.2 });
  const railing = std({ map: railingTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.6 });
  railing.map!.repeat.set(1, 1);

  // The town's streets and every road that comes near (for clearances).
  const near = roads.filter((rd) => {
    for (let i = 0; i < rd.n; i += 4) if (townReach(rd.x[i]!, rd.z[i]!) < 1.25) return true;
    return false;
  });
  const streets = near.filter((rd) => rd.def.id.startsWith('montalto-'));
  const clear = (x: number, z: number, margin: number): boolean => near.every((rd) => rd.nearest(x, z).dist > rd.def.width / 2 + margin);
  const placed: Rect[] = [];
  const free = (q: Rect): boolean => placed.every((p) => Math.hypot(p.x - q.x, p.z - q.z) > p.hx + p.hz + q.hx + q.hz || !overlaps(p, q));
  const local = (u: number, w: number, hx: number, hz: number, along = true): Rect => {
    const [x, z] = townAt(u, w);
    // A box turned by yaw has its width along (cos yaw, -sin yaw): along the town's axis at -angle.
    const yaw = along ? -TOWN.angle : -TOWN.angle + Math.PI / 2;
    return { x, z, hx, hz, c: Math.cos(yaw), s: Math.sin(yaw) };
  };
  const reserve = (q: Rect): void => {
    placed.push(q);
    footprints.push(corners(q));
  };
  const lowest = (q: Rect): number => Math.min(...corners(q).map(([x, z]) => ground(x, z)), ground(q.x, q.z));
  // The yaw a box of this rectangle is turned by.
  const yawOf = (q: Rect): number => Math.atan2(q.s, q.c);

  // ---- the square: paving either side of the corso, the church, the bell tower, the town hall ----
  const [u0, w0, u1, w1] = SQUARE;
  const um = (u0 + u1) / 2;
  const paved: [number, number][][] = [];
  const pavements: Pavement[] = [];
  const sq = (a: number, bw: number): void => {
    const [x, z] = townAt(um, (a + bw) / 2);
    // Stone flags painted by the terrain (a sheet laid over the slope flickered through it).
    pavements.push({ x, z, hw: (u1 - u0) / 2, hd: (bw - a) / 2, yaw: -TOWN.angle, kind: PAVE.slabs });
    paved.push(corners(local(um, (a + bw) / 2, (u1 - u0) / 2, (bw - a) / 2)));
  };
  sq(w0, -8);
  sq(10, w1);
  const centre = townAt(um, corsoW(um));
  const top = ground(...centre);
  {
    // The church: its front on the square, the nave running north.
    const q = local(7, w0 - 14, 7, 14);
    reserve(q);
    const y = lowest(q) - 0.3;
    const yaw = yawOf(q);
    b.add(tiledBox(14, 13, 28, 4, 3), ashlar, q.x, y + 6.5, q.z, yaw);
    b.collideBox(q.x, y + 6.5, q.z, 7, 6.5, 14, yaw);
    b.add(gableRoof(14, 28, 4.2), m.roof, q.x, y + 13, q.z, yaw);
    // The front's gable and its rose window.
    const [fx, fz] = townAt(7, w0 + 0.2);
    b.add(new THREE.CylinderGeometry(2.2, 2.2, 0.3, 20).rotateX(Math.PI / 2), darkWood, fx, y + 9.5, fz, yaw);
    b.add(new THREE.BoxGeometry(3, 4.6, 0.3), darkWood, fx, y + 2.3, fz, yaw);
    // The bell tower beside it.
    const t = local(-7, w0 - 8, 3.2, 3.2);
    reserve(t);
    const ty = lowest(t) - 0.3;
    b.box(t.x, ty + 17, t.z, 6.4, 34, 6.4, ashlar, yawOf(t), 3);
    b.add(new THREE.BoxGeometry(6.6, 4, 6.6), darkWood, t.x, ty + 30, t.z, yawOf(t), 0, 0, false);
    b.add(new THREE.ConeGeometry(4.8, 6, 4).rotateY(Math.PI / 4 + yawOf(t)), m.roof, t.x, ty + 37, t.z);
  }
  {
    // The town hall across the square, crenellated, and its tall tower.
    const q = local(5, w1 + 10, 12, 9);
    reserve(q);
    const y = lowest(q) - 0.3;
    const yaw = yawOf(q);
    b.add(tiledBox(24, 15, 18, 4, 3.2), masonry, q.x, y + 7.5, q.z, yaw);
    b.collideBox(q.x, y + 7.5, q.z, 12, 7.5, 9, yaw);
    for (const [x, z] of corners({ ...q, hx: q.hx - 0.5, hz: q.hz - 0.5 })) b.add(new THREE.BoxGeometry(1.2, 1.4, 1.2), masonry, x, y + 15.7, z, yaw, 0, 0, false);
    for (let k = -5; k <= 5; k++) {
      for (const side of [-1, 1]) {
        const [x, z] = townAt(5 + k * 2.1, w1 + 10 + side * 8.5);
        b.add(new THREE.BoxGeometry(1.1, 1.3, 0.8), masonry, x, y + 15.6, z, yaw, 0, 0, false);
      }
    }
    const t = local(19, w1 + 6, 3.6, 3.6);
    reserve(t);
    const ty = lowest(t) - 0.3;
    b.box(t.x, ty + 21, t.z, 7.2, 42, 7.2, masonry, yawOf(t), 3.2);
    for (const [x, z] of corners({ ...t, hx: 3.4, hz: 3.4 })) b.add(new THREE.BoxGeometry(1.3, 1.8, 1.3), masonry, x, ty + 42.9, z, yawOf(t), 0, 0, false);
  }
  {
    // The fountain on the square.
    const [x, z] = townAt(7, w0 + 10);
    const y = ground(x, z);
    b.add(new THREE.CylinderGeometry(3.6, 3.8, 0.9, 12), ashlar, x, y + 0.45, z);
    b.add(new THREE.CylinderGeometry(3.2, 3.2, 0.1, 12), water, x, y + 0.75, z, 0, 0, 0, false);
    b.add(new THREE.CylinderGeometry(0.45, 0.6, 2.6, 8), ashlar, x, y + 1.6, z);
    b.add(new THREE.CylinderGeometry(1.3, 0.4, 0.5, 10), ashlar, x, y + 2.9, z);
    const { RAPIER, world } = physics;
    world.createCollider(RAPIER.ColliderDesc.cylinder(0.45, 3.7).setTranslation(x, y + 0.45, z), b.body);
    reserve({ x, z, hx: 3.8, hz: 3.8, c: 1, s: 0 });
  }
  // The rest of the square stays open.
  placed.push(local(um, (w0 + w1) / 2, (u1 - u0) / 2, (w1 - w0) / 2));

  // ---- houses: terraced, shoulder to shoulder along both sides of every street ----
  // The front rows first (every street), then rows behind them filling the blocks.
  for (const back of [0, 11.5, 23]) for (const st of streets) {
    if (townReach(st.x[st.n >> 1]!, st.z[st.n >> 1]!) > 1) continue;
    const hw = st.def.width / 2 + back;
    for (const side of [1, -1]) {
      let s = 4;
      let w = 6 + r() * 4;
      while (s < st.length - 4) {
        const i = Math.min(st.n - 1, Math.round(s / st.ds));
        const d = 8.5 + r() * 3.5;
        const off = hw + 0.4 + d / 2;
        const lx = st.leftX(i) * side;
        const lz = st.leftZ(i) * side;
        const x = st.x[i]! + lx * off;
        const z = st.z[i]! + lz * off;
        // Front towards the street: local +z is (sin yaw, cos yaw).
        const yaw = Math.atan2(-lx, -lz);
        const q: Rect = { x, z, hx: w / 2 - 0.05, hz: d / 2, c: Math.cos(yaw), s: Math.sin(yaw) };
        const fits = townReach(x, z) < 0.93 && corners(q).every(([cx, cz]) => clear(cx, cz, 0.25) && townReach(cx, cz) < 0.97) && free(q);
        if (fits) {
          const floors = 2 + Math.floor(r() * 2.6);
          const h = floors * 3.2 + 0.5;
          const y = st.y[i]! - 0.08;
          const lo = lowest(q);
          // On the slope, a stone base down to the ground (the street side is at street level).
          if (lo < y - 0.25) b.add(tiledBox(w, y - lo + 0.6, d, 4, 3), ashlar, x, (y + lo - 0.6) / 2, z, yaw, 0, 0, false);
          b.add(tiledBox(w, h, d, 4, 3.2), walls[Math.floor(r() * walls.length)]!, x, y + h / 2, z, yaw);
          b.collideBox(x, Math.min(y, lo) + (h + y - Math.min(y, lo)) / 2, z, w / 2, (h + y - Math.min(y, lo)) / 2, d / 2, yaw);
          // Low-pitched tiled roof, its ridge along the street; now and then a roof terrace instead.
          if (r() < 0.12) {
            b.add(new THREE.BoxGeometry(w, 0.9, d), masonry, x, y + h + 0.45, z, yaw, 0, 0, false);
          } else {
            b.add(gableRoof(d, w, d * 0.2, 0.35), m.roof, x, y + h, z, yaw + Math.PI / 2);
          }
          // A wrought-iron balcony on the first floor now and then, a chimney.
          const fsx = -lx;
          const fsz = -lz;
          if (floors >= 3 && r() < 0.45) {
            const bw = Math.min(3.2, w - 1.6);
            const bx = x + fsx * (d / 2 + 0.45);
            const bz = z + fsz * (d / 2 + 0.45);
            b.add(new THREE.BoxGeometry(bw, 0.16, 0.9), ashlar, bx, y + 3.25, bz, yaw, 0, 0, false);
            const front = new THREE.PlaneGeometry(bw, 0.95);
            const uv = front.getAttribute('uv') as THREE.BufferAttribute;
            for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * bw);
            b.add(front, railing, x + fsx * (d / 2 + 0.88), y + 3.8, z + fsz * (d / 2 + 0.88), yaw, 0, 0, false);
            for (const e of [-1, 1]) {
              const side = new THREE.PlaneGeometry(0.85, 0.95).rotateY(Math.PI / 2);
              b.add(side, railing, bx + Math.cos(yaw) * e * (bw / 2), y + 3.8, bz - Math.sin(yaw) * e * (bw / 2), yaw, 0, 0, false);
            }
          }
          if (r() < 0.6) {
            const along = (r() - 0.5) * w * 0.6;
            const cx = x + Math.cos(yaw) * along - fsx * d * 0.25;
            const cz = z - Math.sin(yaw) * along - fsz * d * 0.25;
            b.add(tiledBox(0.6, 2.2, 0.8, 3, 3), ashlar, cx, y + h + 0.9, cz, yaw, 0, 0, false);
            b.add(new THREE.BoxGeometry(0.85, 0.1, 1.05), m.roof, cx, y + h + 2.05, cz, yaw, 0, 0, false);
          }
          // The street door, and a shop's front on a ground floor now and then.
          const fx = x - lx * (d / 2 + 0.03);
          const fz = z - lz * (d / 2 + 0.03);
          if (r() < 0.3) {
            const sw = Math.min(3.8, w - 1.4);
            const front = new THREE.PlaneGeometry(sw, 3.4);
            const uv = front.getAttribute('uv') as THREE.BufferAttribute;
            const k = Math.floor(r() * 4);
            for (let j = 0; j < uv.count; j++) uv.setX(j, (k + 0.03 + uv.getX(j) * 0.94 * (sw / 4)) / 4);
            b.add(front, bottega, fx, y + 1.7, fz, yaw, 0, 0, false);
          } else {
            b.add(new THREE.BoxGeometry(1.6, 2.6, 0.08), ashlar, fx, y + 1.3, fz, yaw, 0, 0, false);
            b.add(new THREE.BoxGeometry(1.2, 2.3, 0.12), darkWood, fx, y + 1.15, fz, yaw, 0, 0, false);
          }
          reserve(q);
          s += w / 2;
          w = 6 + r() * 4;
          s += w / 2;
        } else {
          s += 2;
        }
      }
    }
  }

  // ---- the walls round the plateau, and a fortified gate where a road comes in ----
  {
    const N = 360;
    const rim = (k: number): [number, number] => townAt(TOWN.L * Math.cos((k / N) * Math.PI * 2), TOWN.W * Math.sin((k / N) * Math.PI * 2));
    const open = Array.from({ length: N }, (_, k) => {
      const [x, z] = rim(k);
      return !clear(x, z, 2.5);
    });
    for (let k = 0; k < N; k++) {
      const [ax, az] = rim(k);
      const [bx, bz] = rim(k + 1);
      if (open[k] || open[(k + 1) % N]) continue;
      const x = (ax + bx) / 2;
      const z = (az + bz) / 2;
      const len = Math.hypot(bx - ax, bz - az) + 0.3;
      const yaw = Math.atan2(bz - az, bx - ax);
      const g0 = Math.min(ground(ax, az), ground(bx, bz)) - 1.5;
      const g1 = Math.max(ground(ax, az), ground(bx, bz)) + 6.5;
      b.add(tiledBox(len, g1 - g0, 1.6, 3, 3), ashlar, x, (g0 + g1) / 2, z, -yaw);
      b.collideBox(x, (g0 + g1) / 2, z, len / 2, (g1 - g0) / 2, 0.8, -yaw);
      if (k % 2 === 0) b.add(new THREE.BoxGeometry(1.1, 1.0, 1.7), ashlar, x, g1 + 0.5, z, -yaw, 0, 0, false);
      footprints.push(corners({ x, z, hx: len / 2, hz: 0.8, c: Math.cos(-yaw), s: Math.sin(-yaw) }));
    }
    // Each gap: a tower either side and an arch over the road.
    for (let k = 0; k < N; k++) {
      if (!open[k] || open[(k + N - 1) % N]) continue;
      let e = k;
      while (open[(e + 1) % N] && e - k < N) e++;
      const [ax, az] = rim(k - 1);
      const [bx, bz] = rim(e + 1);
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const road = near.reduce((best, rd) => (rd.nearest(mx, mz).dist < best.nearest(mx, mz).dist ? rd : best));
      const q = road.nearest(mx, mz);
      const ry = road.y[q.i]!;
      for (const [tx, tz] of [
        [ax, az],
        [bx, bz],
      ] as const) {
        const g0 = ground(tx, tz) - 1.5;
        const g1 = Math.max(ground(tx, tz), ry) + 10.5;
        b.box(tx, (g0 + g1) / 2, tz, 4.6, g1 - g0, 4.6, ashlar, Math.atan2(bz - az, bx - ax), 3);
        for (const [cx, cz] of corners({ x: tx, z: tz, hx: 2, hz: 2, c: 1, s: 0 })) b.add(new THREE.BoxGeometry(1, 1.1, 1), ashlar, cx, g1 + 0.55, cz, 0, 0, 0, false);
        footprints.push(corners({ x: tx, z: tz, hx: 2.3, hz: 2.3, c: 1, s: 0 }));
      }
      // The arch: a lintel high over the road (cars pass under), the gateway's depth.
      const span = Math.hypot(bx - ax, bz - az);
      b.box(mx, ry + 7.4, mz, span, 3.2, 3.2, ashlar, -Math.atan2(bz - az, bx - ax), 3);
    }
  }

  // ---- cypresses: along the road up from the plain, and dotted round the walls ----
  {
    const road = roads.find((rd) => rd.def.id === 'montalto');
    const trees: [number, number][] = [];
    if (road) {
      for (let i = road.n - 1; i > 0; i -= Math.max(1, Math.round(13 / road.ds))) {
        if (townReach(road.x[i]!, road.z[i]!) > 2.3) break;
        for (const side of [1, -1]) {
          const off = road.def.width / 2 + 4.5;
          trees.push([road.x[i]! + road.leftX(i) * off * side, road.z[i]! + road.leftZ(i) * off * side]);
        }
      }
    }
    for (let k = 0; k < 70; k++) {
      const a = r() * Math.PI * 2;
      const f = 1.08 + r() * 0.35;
      trees.push(townAt(TOWN.L * f * Math.cos(a), TOWN.W * f * Math.sin(a)));
    }
    const { RAPIER, world } = physics;
    for (const [x, z] of trees) {
      if (!clear(x, z, 2.5) || !free({ x, z, hx: 1.2, hz: 1.2, c: 1, s: 0 })) continue;
      const y = ground(x, z);
      const h = 9 + r() * 5;
      b.add(new THREE.CylinderGeometry(0.15, 0.22, 1.6, 5), darkWood, x, y + 0.8, z, 0, 0, 0, false);
      b.add(cypressGeometry(h, 0.95 + r() * 0.35, r), cypress, x, y + 1.0, z, r() * 6);
      world.createCollider(RAPIER.ColliderDesc.cylinder(1, 0.35).setTranslation(x, y + 1, z), b.body);
      footprints.push(corners({ x, z, hx: 1.2, hz: 1.2, c: 1, s: 0 }));
    }
  }

  b.build(group);

  // ---- vineyards in rows across the south flank, olive groves on the others ----
  {
    const vines: THREE.Matrix4[] = [];
    const olives: THREE.Matrix4[] = [];
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const steep = (x: number, z: number): boolean => Math.abs(ground(x + 2, z) - ground(x - 2, z)) > 1.6 || Math.abs(ground(x, z + 2) - ground(x, z - 2)) > 1.6;
    // Plots: patches of the flank, decided by a coarse hash so they read as parcels.
    const plot = (u: number, w: number): number => {
      const a = Math.floor(u / 70);
      const c2 = Math.floor(w / 55);
      const h = Math.sin(a * 127.1 + c2 * 311.7) * 43758.5453;
      return h - Math.floor(h);
    };
    for (let w = TOWN.W * 1.1; w < TOWN.W * 2.1; w += 2.8) {
      for (let u = -TOWN.L * 2; u < TOWN.L * 2; u += 1.7) {
        const reach = Math.hypot(u / TOWN.L, w / TOWN.W);
        if (reach < 1.16 || reach > 2.1 || plot(u, w) < 0.35) continue;
        const [x, z] = townAt(u, w);
        if (steep(x, z) || !clear(x, z, 2.5)) continue;
        q.setFromAxisAngle(up, -TOWN.angle);
        vines.push(mtx.compose(new THREE.Vector3(x, ground(x, z), z), q, new THREE.Vector3(1, 0.9 + r() * 0.3, 1)).clone());
      }
    }
    for (let k = 0; k < 2600 && olives.length < 900; k++) {
      const a = r() * Math.PI * 2;
      const f = 1.18 + r() * 0.9;
      const u = TOWN.L * f * Math.cos(a);
      const w = TOWN.W * f * Math.sin(a);
      if (w > TOWN.W * 0.9 || plot(u + 33, w + 17) < 0.45) continue;
      const [x, z] = townAt(u, w);
      if (steep(x, z) || !clear(x, z, 4) || !free({ x, z, hx: 2.2, hz: 2.2, c: 1, s: 0 })) continue;
      placed.push({ x, z, hx: 2.2, hz: 2.2, c: 1, s: 0 });
      const sc = 0.8 + r() * 0.45;
      q.setFromAxisAngle(up, r() * 6.3);
      olives.push(mtx.compose(new THREE.Vector3(x, ground(x, z), z), q, new THREE.Vector3(sc, sc, sc)).clone());
      footprints.push(corners({ x, z, hx: 1.5, hz: 1.5, c: 1, s: 0 }));
    }
    // A vine: a low leafy hedge piece on its post (rows of them make the vineyard).
    const vine = new THREE.BoxGeometry(0.9, 1.3, 1.7).translate(0, 0.75, 0);
    const vineMesh = new THREE.InstancedMesh(vine, std({ color: 0x4f6e2c, flatShading: true }), vines.length);
    vines.forEach((v, k) => vineMesh.setMatrixAt(k, v));
    // The olives join the island's trees (scanned gnarled trees, colliders from the tree pool).
    for (const o of olives) {
      const p = new THREE.Vector3();
      const qq = new THREE.Quaternion();
      const sc = new THREE.Vector3();
      o.decompose(p, qq, sc);
      oliveTrees.push(p.x, p.y, p.z, sc.x * 0.62, new THREE.Euler().setFromQuaternion(qq).y, 2);
    }
    for (const im of [vineMesh]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
    }
  }
  const [cx, cz] = centre;
  const [fu] = townLocal(cx, cz);
  const [sx, sz] = townAt(fu - 30, corsoW(fu - 30));
  return {
    group,
    footprints,
    paved,
    pavements,
    olives: Float32Array.from(oliveTrees),
    spots: [{ name: 'Montalto', x: sx, y: top, z: sz, yaw: Math.atan2(cx - sx, cz - sz) }],
  };
}

/**
 * The ruined castle on its knoll in the north-east: a curtain wall round the top, broken down to a
 * few metres in places and gone in others, round towers at its corners (one fallen to a stump), the
 * square keep, a gateway where the lane comes up.
 */
export function buildCastle(physics: Physics, hm: Heightmap, roads: RoadLine[]): HillTown {
  const group = new THREE.Group();
  group.name = 'castle';
  const b = new StaticBatch(physics);
  const r = rng(911);
  const hill = HILLS[CASTLE]!;
  const footprints: [number, number][][] = [];
  const ground = (x: number, z: number): number => hm.heightAt(x, z);
  const L = hill.long * hill.plateau;
  const W = hill.r * hill.plateau;
  const c = Math.cos(hill.angle);
  const sn = Math.sin(hill.angle);
  const at = (u: number, w: number): [number, number] => [hill.x + c * u - sn * w, hill.z + sn * u + c * w];
  const stone = new THREE.MeshStandardMaterial({ roughness: 0.95, map: photo('rustic_stone_wall', 'diff'), normalMap: photo('rustic_stone_wall', 'nor'), color: 0xb8b4aa });
  const near = roads.filter((rd) => {
    for (let i = 0; i < rd.n; i += 4) if (plateauReach(CASTLE, rd.x[i]!, rd.z[i]!) < 1.4) return true;
    return false;
  });
  const clear = (x: number, z: number, margin: number): boolean => near.every((rd) => rd.nearest(x, z).dist > rd.def.width / 2 + margin);
  const square = (x: number, z: number, h: number): [number, number][] => [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];

  // The curtain wall: 2 m thick, up to 10 m, broken down and gapped.
  const N = 120;
  const rim = (k: number): [number, number] => at(L * 0.96 * Math.cos((k / N) * Math.PI * 2), W * 0.96 * Math.sin((k / N) * Math.PI * 2));
  let lastGate = -99;
  for (let k = 0; k < N; k++) {
    const [ax, az] = rim(k);
    const [bx, bz] = rim(k + 1);
    const x = (ax + bx) / 2;
    const z = (az + bz) / 2;
    if (!clear(x, z, 3)) {
      if (k - lastGate > 3) {
        // The gateway: two half-ruined towers either side of the lane.
        for (const [tx, tz] of [rim(k - 1), rim(k + 3)]) {
          const g0 = ground(tx, tz) - 1;
          b.box(tx, g0 + 6, tz, 4.4, 12, 4.4, stone, hill.angle, 3);
          footprints.push(square(tx, tz, 2.4));
        }
        lastGate = k;
      }
      continue;
    }
    // Ruined: here and there a breach, elsewhere the wall broken to some height.
    if (r() < 0.13) continue;
    const len = Math.hypot(bx - ax, bz - az) + 0.2;
    const yaw = Math.atan2(bz - az, bx - ax);
    const g0 = Math.min(ground(ax, az), ground(bx, bz)) - 1.2;
    const h = 2.5 + r() * 8;
    b.add(tiledBox(len, h + 1.2, 2, 3, 3), stone, x, g0 + (h + 1.2) / 2, z, -yaw);
    b.collideBox(x, g0 + (h + 1.2) / 2, z, len / 2, (h + 1.2) / 2, 1, -yaw);
    footprints.push(square(x, z, len / 2));
  }
  // Round towers at the four corners (one a stump).
  [0.125, 0.375, 0.625, 0.875].forEach((f, k) => {
    const [x, z] = at(L * 0.98 * Math.cos(f * Math.PI * 2), W * 0.98 * Math.sin(f * Math.PI * 2));
    if (!clear(x, z, 4)) return;
    const g0 = ground(x, z) - 1;
    const h = k === 2 ? 4 : 15 + r() * 4;
    b.add(new THREE.CylinderGeometry(4.2, 4.6, h, 14), stone, x, g0 + h / 2, z);
    const { RAPIER, world } = physics;
    world.createCollider(RAPIER.ColliderDesc.cylinder(h / 2, 4.5).setTranslation(x, g0 + h / 2, z), b.body);
    if (k !== 2) for (let j = 0; j < 8; j++) b.add(new THREE.BoxGeometry(1.2, 1.2, 1.2), stone, x + Math.cos((j / 8) * Math.PI * 2) * 3.9, g0 + h + 0.6, z + Math.sin((j / 8) * Math.PI * 2) * 3.9, 0, 0, 0, false);
    footprints.push(square(x, z, 4.6));
  });
  // The keep, at the back of the courtyard, crenellated.
  {
    const [x, z] = at(-L * 0.35, -W * 0.15);
    const g0 = ground(x, z) - 1;
    b.box(x, g0 + 13, z, 13, 26, 13, stone, -hill.angle, 3);
    for (let j = -2; j <= 2; j++) {
      for (const [p, q] of [
        [j * 2.6, 6.2],
        [j * 2.6, -6.2],
        [6.2, j * 2.6],
        [-6.2, j * 2.6],
      ] as const) {
        b.add(new THREE.BoxGeometry(1.3, 1.6, 1.3), stone, x + p * c - q * sn, g0 + 26.8, z + p * sn + q * c, -hill.angle, 0, 0, false);
      }
    }
    footprints.push(square(x, z, 7));
  }
  // Fallen blocks in the grass.
  for (let k = 0; k < 18; k++) {
    const a = r() * Math.PI * 2;
    const f = 0.3 + r() * 0.6;
    const [x, z] = at(L * f * Math.cos(a), W * f * Math.sin(a));
    if (!clear(x, z, 2)) continue;
    const s = 0.8 + r() * 1.4;
    b.box(x, ground(x, z) + s * 0.3, z, s * 1.4, s * 0.8, s, stone, r() * 3);
  }
  b.build(group);
  const lane = roads.find((rd) => rd.def.id === 'castle-lane');
  const end = lane ? lane.n - 1 - Math.round(15 / lane.ds) : 0;
  const spots = lane ? [{ name: 'Ruined castle', x: lane.x[end]!, y: lane.y[end]!, z: lane.z[end]!, yaw: Math.atan2(hill.x - lane.x[end]!, hill.z - lane.z[end]!) }] : [];
  return { group, footprints, paved: [], pavements: [], olives: new Float32Array(0), spots };
}

/**
 * An Italian cypress `h` m tall and about `w` m round at its widest: a spindle of foliage swelling
 * low and tapering to a point, its surface lumpy with clumps (larger at the bottom).
 */
function cypressGeometry(h: number, w: number, r: () => number): THREE.BufferGeometry {
  const RINGS = 14;
  const SEGS = 10;
  const profile: THREE.Vector2[] = [];
  for (let k = 0; k <= RINGS; k++) {
    const t = k / RINGS;
    // Widest a quarter of the way up, a rounded foot, a long point.
    const rad = k === RINGS ? 0 : w * Math.pow(Math.sin(Math.PI * (t * 0.92 + 0.08)), 0.75) * (1 - 0.45 * t * t);
    profile.push(new THREE.Vector2(Math.max(0.02, rad), t * h));
  }
  const g = new THREE.LatheGeometry(profile, SEGS);
  const pos = g.getAttribute('position');
  // Clumps: each vertex pushed out or in a little (the seam's two copies the same way).
  const bump: number[] = [];
  for (let k = 0; k <= RINGS; k++) for (let j = 0; j < SEGS; j++) bump.push(r());
  for (let i = 0; i < pos.count; i++) {
    const k = i % (RINGS + 1);
    const j = Math.floor(i / (RINGS + 1)) % SEGS;
    const b = bump[k * SEGS + j]!;
    const t = k / RINGS;
    const f = 1 + (b - 0.5) * 0.45 * (1 - t * 0.6);
    pos.setX(i, pos.getX(i) * f);
    pos.setZ(i, pos.getZ(i) * f);
    pos.setY(i, pos.getY(i) + (b - 0.5) * 0.25);
  }
  g.computeVertexNormals();
  return g;
}
