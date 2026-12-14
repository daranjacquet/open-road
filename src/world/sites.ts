/**
 * The island's other places: the port's quays, cranes and container yard; the beach; the marina; the
 * lighthouse; the dam; the military base on the islet; the wind farm; the stunt park. Static batches
 * (one mesh per material), a few moving parts (rotors, the lighthouse beam, the radar) and where the
 * secrets are hidden.
 */
import * as THREE from 'three';
import { canvasTexture, gableRoof, rng, StaticBatch, tiledBox } from './batch';
import { chords } from './chords';
import { createContainerYard } from './containers';
import { craneMaterials, stsCrane } from './cranes';
import { containerShip, shipMaterials } from './ships';
import type { Heightmap } from './heightmap';
import { inRunwayApproach, PADS, padDistance, PLACES, RESERVOIR, reservoirDistance, WATER_LEVEL, type Pad } from './layout';
import { house, type PlaceMaterials } from './places';
import type { RoadLine } from './roadline';
import { busMesh, grandstand, stuntMaterials, tyreGeometry } from './stunt';
import { ASPHALT, type SurfaceMap } from './surface';
import type { Physics } from '../core/physics';
import { photo, tintedPhoto } from '../render/photo';
import { PAVE, type Pavement } from './terrain';

type Spot = { name: string; x: number; y: number; z: number; yaw: number };
type Corners = [number, number][];

export interface Sites {
  group: THREE.Group;
  /** Teleport targets. */
  spots: Spot[];
  /** Buildings, quays and terraces (corners), for the map and to keep trees out. */
  footprints: Corners[];
  /** Paved areas for the map: x0, z0, x1, z1. */
  paved: [number, number, number, number][];
  /** Paved ground the terrain paints. */
  pavements: Pavement[];
  /** Where the secrets are hidden (on the ground, or on what stands there). */
  secrets: { name: string; x: number; y: number; z: number }[];
  /** Per frame: turbine rotors, the lighthouse's beam, the radar. */
  update(seconds: number): void;
  /** Per frame, with the camera position: the containers' level of detail. */
  view(camera: THREE.Vector3): void;
}

function siteMaterials() {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.8, ...o });
  const corrugated = (base: string): THREE.CanvasTexture =>
    canvasTexture(64, 64, (g) => {
      g.fillStyle = base;
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = 'rgba(0,0,0,0.22)';
      for (let x = 0; x < 64; x += 5) g.fillRect(x, 0, 2, 64);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      for (let x = 2; x < 64; x += 5) g.fillRect(x, 0, 1, 64);
    });
  const bands = canvasTexture(8, 64, (g) => {
    for (let k = 0; k < 4; k++) {
      g.fillStyle = k % 2 ? '#c8231b' : '#f4f2ec';
      g.fillRect(0, k * 16, 8, 16);
    }
  });
  const fence = canvasTexture(64, 64, (g) => {
    g.clearRect(0, 0, 64, 64);
    g.strokeStyle = 'rgba(70,74,78,0.9)';
    g.lineWidth = 2;
    for (let k = -64; k < 64; k += 12) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k + 64, 64);
      g.moveTo(k + 64, 0);
      g.lineTo(k, 64);
      g.stroke();
    }
  });
  return {
    containers: ['#b5352a', '#2f5f9e', '#d99a1e', '#3f7f4f', '#d6d6d0', '#7b3f8c', '#c35a1c'].map((c) => std({ map: corrugated(c), roughness: 0.7 })),
    canopies: ['#e2412f', '#f2c230', '#2f8fd8', '#f4f2ec', '#38a35a'].map((c) => std({ color: c, side: THREE.DoubleSide })),
    yellow: std({ color: 0xe8b414, roughness: 0.55, metalness: 0.3 }),
    hull: std({ color: 0x1f2f4a, roughness: 0.6 }),
    hullRed: std({ color: 0x8e1f1b, roughness: 0.7 }),
    boat: std({ color: 0xf4f4f0, roughness: 0.4 }),
    bands: std({ map: bands, roughness: 0.6 }),
    lantern: new THREE.MeshBasicMaterial({ color: 0xfff1b0 }),
    beam: new THREE.MeshBasicMaterial({ color: 0xfff6cc, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    olive: std({ color: 0x5a6340, roughness: 0.9 }),
    arch: std({ color: 0x7d8288, roughness: 0.5, metalness: 0.4, side: THREE.DoubleSide }),
    turbine: std({ color: 0xeef0f0, roughness: 0.45 }),
    quay: std({ map: tintedPhoto('concrete_wall_003', '#bdbab3'), normalMap: photo('concrete_wall_003', 'nor'), roughness: 0.92 }),
    ramp: std({ color: 0x5d636b, roughness: 0.9 }),
    spill: std({ color: 0xcfe6f0, transparent: true, opacity: 0.75, roughness: 0.2 }),
    towel: std({ color: 0x2a7fbf }),
    fence: std({ map: fence, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.6 }),
    sail: std({ color: 0xf6f4ee, side: THREE.DoubleSide }),
  };
}

/** A triangular prism: a ramp's body, rising from height 0 at s = 0 to h at s = L, w wide (local z = s). */
function wedge(w: number, L: number, h: number): THREE.BufferGeometry {
  const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(L, 0), new THREE.Vector2(L, h)]);
  return new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(w / 2, 0, 0);
}

/** Port, beach, marina, lighthouse, dam, islet base, wind farm and stunt park. */
export function buildSites(physics: Physics, hm: Heightmap, roads: RoadLine[], surface: SurfaceMap, m: PlaceMaterials, built: Corners[]): Sites {
  const group = new THREE.Group();
  group.name = 'sites';
  const s = siteMaterials();
  const spots: Spot[] = [];
  const footprints: Corners[] = [];
  const paved: Sites['paved'] = [];
  const pavements: Pavement[] = [];
  const yard = createContainerYard();
  const secrets: Sites['secrets'] = [];
  const movers: ((t: number) => void)[] = [];
  const ground = (x: number, z: number): number => hm.heightAt(x, z);
  const road = (id: string): RoadLine | undefined => roads.find((r) => r.def.id === id);
  const pad = (name: string): Pad => PADS.find((p) => p.name === name)!;
  const rand = rng(404);
  const clearOfRoads = (x: number, z: number, radius: number, margin = 2): boolean =>
    roads.every((r) => r.nearest(x, z).dist > r.def.width / 2 + 1.6 + margin + radius);
  // The city's buildings (their bounding boxes), kept clear of.
  const builtBoxes = built.map((f) => {
    const xs = f.map((p) => p[0]);
    const zs = f.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as const;
  });
  const clearOfBuilt = (x: number, z: number, radius: number): boolean =>
    builtBoxes.every(([x0, z0, x1, z1]) => Math.max(x0 - x, 0, x - x1) ** 2 + Math.max(z0 - z, 0, z - z1) ** 2 > radius * radius);
  /** Corners of a w x d rectangle turned by yaw (d along the heading). */
  const rectAt = (x: number, z: number, w: number, d: number, yaw: number): Corners => {
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([p, q]) => [x + (p * w * c + q * d * sn) / 2, z + (-p * w * sn + q * d * c) / 2]);
  };
  const foot = (x: number, z: number, w: number, d: number, yaw = 0): void => {
    footprints.push(rectAt(x, z, w, d, yaw));
  };
  /** Clear of everything placed here so far (bounding boxes). */
  const clearOfFeet = (x: number, z: number, radius: number): boolean =>
    footprints.every((f) => {
      const xs = f.map((q) => q[0]);
      const zs = f.map((q) => q[1]);
      return Math.max(Math.min(...xs) - x, 0, x - Math.max(...xs)) ** 2 + Math.max(Math.min(...zs) - z, 0, z - Math.max(...zs)) ** 2 > radius * radius;
    });
  /** Lowest ground under a w x d footprint (a 4 m grid). */
  const lowest = (x: number, z: number, w: number, d: number, yaw = 0): number => {
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    let lo = Infinity;
    for (let a = -w / 2; a <= w / 2 + 0.01; a += Math.max(1, w / Math.ceil(w / 4))) {
      for (let e = -d / 2; e <= d / 2 + 0.01; e += Math.max(1, d / Math.ceil(d / 4))) lo = Math.min(lo, ground(x + a * c + e * sn, z - a * sn + e * c));
    }
    return lo;
  };
  /** A spot on a road, `back` metres short of its end, heading on. */
  const roadEnd = (name: string, id: string, back: number): Spot | null => {
    const r = road(id);
    if (!r) return null;
    const i = Math.max(0, r.n - 1 - Math.round(back / r.ds));
    return { name, ...r.at(i * r.ds) };
  };

  // ---- port: quays on the sea sides of its pad, gantry cranes, a container yard, a ship ----------
  {
    const b = new StaticBatch(physics);
    const p = pad('port');
    const [x0, z0, x1, z1] = p.rect!;
    const y = p.y;
    const bottom = WATER_LEVEL - 7;
    /** A concrete quay along an edge, `w` wide outwards (ox, oz), its face down into the water. */
    const quay = (ax: number, az: number, bx: number, bz: number, ox: number, oz: number, w: number): void => {
      const len = Math.hypot(bx - ax, bz - az);
      const yaw = Math.atan2(bx - ax, bz - az);
      const cx = (ax + bx) / 2 + ox * (w / 2 - 2);
      const cz = (az + bz) / 2 + oz * (w / 2 - 2);
      // (Its top a few centimetres under the pad's: where the ground is level with it, the terrain's
      // painted concrete shows, and the two never fight over the same plane.)
      const top = y - 0.04;
      b.box(cx, (top + bottom) / 2, cz, w, top - bottom, len, s.quay, yaw, 4);
      footprints.push(rectAt(cx, cz, w, len, yaw));
      // A yellow line along the edge, bollards on it.
      const ex = (ax + bx) / 2 + ox * (w - 3);
      const ez = (az + bz) / 2 + oz * (w - 3);
      b.box(ex, y + 0.01, ez, 0.25, 0.02, len, s.yellow, yaw, 0, false);
      for (let t = -len / 2 + 6; t < len / 2 - 4; t += 18) {
        const bx2 = ex + ox * 1.6 + Math.sin(yaw) * t;
        const bz2 = ez + oz * 1.6 + Math.cos(yaw) * t;
        b.add(new THREE.CylinderGeometry(0.28, 0.35, 0.7, 10), m.metal, bx2, y + 0.35, bz2);
      }
    };
    quay(x0, z1, x1, z1, 0, 1, 16);
    quay(x1, z0 + 30, x1, z1, 1, 0, 16);
    // Ship-to-shore cranes on the south quay, on their rails, the booms out over the ship.
    const cm = craneMaterials();
    for (const zr of [z1 - 5, z1 + 11]) b.box((x0 + x1) / 2, y + 0.03, zr, x1 - x0 - 4, 0.1, 0.22, cm.dark, 0, 0, false);
    for (const cx of [x0 + 230, x0 + 300, x0 + 370]) {
      for (const [lx, lz] of stsCrane(b, cm, cx, y, z1 + 3, 0)) b.collideBox(lx, y + 18, lz, 0.8, 18, 0.8);
      foot(cx, z1 + 3, 20, 18);
    }
    // A container ship along the south quay.
    {
      const sz = z1 + 16 + 12;
      const sx = x0 + 300;
      const L = 170;
      // The hull, its hatches and accommodation; containers on every bay, two to four high.
      const bays = containerShip(b, shipMaterials(), sx, sz, L, 22, 4, WATER_LEVEL);
      for (const bx of bays) {
        for (let row = -3.5; row <= 3.5; row++) {
          const tiers = 2 + Math.floor(rand() * 3);
          for (let k = 0; k < tiers; k++) yard.add(bx, 4 + 0.8 + 1.3 + k * 2.6, sz + row * 2.5, rand() < 0.5 ? 0 : Math.PI, Math.floor(rand() * 1e6));
        }
      }
      b.collideBox(sx, -1, sz, L / 2 - 6, 5, 10);
      b.collideBox(sx + 8, 8.6, sz, (L - 44) / 2, 3.8, 10);
      foot(sx, sz, L, 22);
    }
    // Container yard: blocks of stacks (lengthwise along x), lanes between them.
    for (let bz = z0 + 50; bz < z1 - 30; bz += 26) {
      for (let bx = x0 + 95; bx < x1 - 50; bx += 70) {
        if (!clearOfRoads(bx + 30, bz + 5, 34, 4) || !clearOfBuilt(bx + 30, bz + 5, 36)) continue;
        // One collider per row of stacks (as high as its tallest), not one per stack.
        for (let row = 0; row < 4; row++) {
          const cz = bz + row * 2.6;
          let tallest = 0;
          let c0 = Infinity;
          let c1 = -Infinity;
          for (let col = 0; col < 5; col++) {
            if (rand() < 0.12) continue;
            const tiers = 1 + Math.floor(rand() * 4);
            const cx = bx + col * 12.6;
            for (let k = 0; k < tiers; k++) yard.add(cx, y + 1.3 + k * 2.6, cz, rand() < 0.5 ? 0 : Math.PI, Math.floor(rand() * 1e6));
            tallest = Math.max(tallest, tiers);
            c0 = Math.min(c0, cx - 6.1);
            c1 = Math.max(c1, cx + 6.1);
          }
          if (tallest) b.collideBox((c0 + c1) / 2, y + tallest * 1.3, cz, (c1 - c0) / 2, tallest * 1.3, 1.22);
        }
        foot(bx + 25.2, bz + 3.9, 63, 10.4);
      }
    }
    // Warehouses on the west part of the pad.
    for (const [wx, wz] of [[x0 + 45, z1 - 60], [x0 + 45, z1 - 115]] as const) {
      if (!clearOfRoads(wx, wz, 30, 2) || !clearOfBuilt(wx, wz, 32)) continue;
      b.add(tiledBox(60, 11, 34, 6, 1), m.metal, wx, y + 5.5, wz);
      b.collideBox(wx, y + 5.5, wz, 30, 5.5, 17);
      b.add(gableRoof(60, 34, 3, 0.5), m.slate, wx, y + 11, wz, Math.PI / 2);
      for (const dx of [-18, 0, 18]) b.add(new THREE.BoxGeometry(9, 7, 0.2), s.yellow, wx + dx, y + 3.5, wz + 17.05);
      foot(wx, wz, 60, 34);
    }
    pavements.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 + 7, hw: (x1 - x0) / 2, hd: (z1 - z0) / 2 + 7, kind: PAVE.concrete });
    surface.fillRect(x0, z0, x1, z1 + 14, ASPHALT);
    paved.push([x0, z0, x1, z1 + 14]);
    b.build(group);
    const sp = roadEnd('Port', 'port-quay', 12);
    if (sp) spots.push(sp);
  }

  // ---- beach: sand between the city and the marina, parasols, huts, lifeguard towers, a car park ----
  {
    const b = new StaticBatch(physics);
    const marina = pad('marina');
    let last: { x: number; z: number; y: number } | null = null;
    let tower = 0;
    for (let x = 2060; x <= 2770; x += 13) {
      // Where the ground meets the sea along this line (walking out to sea, south).
      let zs = NaN;
      for (let z = 2150; z < 2560; z += 1.5) {
        if (ground(x, z) < WATER_LEVEL + 0.5) {
          zs = z;
          break;
        }
      }
      if (Number.isNaN(zs) || padDistance(marina, x, zs) < 30) continue;
      for (let k = 0; k < 3; k++) {
        const z = zs - 6 - k * 5 - rand() * 2;
        const x2 = x + (rand() - 0.5) * 6;
        const gy = ground(x2, z);
        if (gy < WATER_LEVEL + 0.6 || gy > 4 || Math.abs(ground(x2, z + 2) - ground(x2, z - 2)) > 1.2) continue;
        if (!clearOfRoads(x2, z, 2, 1) || !clearOfBuilt(x2, z, 3)) continue;
        if (rand() < 0.55) {
          // Parasol and a towel or two.
          b.add(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), m.wood, x2, gy + 1.1, z, 0, 0, 0, false);
          b.add(new THREE.ConeGeometry(1.4, 0.55, 10, 1, true), s.canopies[Math.floor(rand() * s.canopies.length)]!, x2, gy + 2.3, z);
          b.add(new THREE.BoxGeometry(0.9, 0.02, 1.8), rand() < 0.5 ? s.towel : s.canopies[Math.floor(rand() * s.canopies.length)]!, x2 + 1.2, gy + 0.03, z + 0.4, rand() * 0.6, 0, 0, false);
        } else if (rand() < 0.5) {
          b.add(new THREE.BoxGeometry(0.7, 0.35, 1.9), m.white, x2, gy + 0.2, z, 0.2, 0, 0, false);
        }
        last = { x: x2, z, y: gy };
      }
      // A lifeguard tower every 170 m or so, at the top of the sand.
      if (x - tower > 170) {
        const tz = zs - 14;
        const ty = ground(x, tz);
        if (ty > WATER_LEVEL + 0.8 && ty < 5 && clearOfRoads(x, tz, 3, 1)) {
          tower = x;
          for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.add(new THREE.BoxGeometry(0.2, 3, 0.2), m.white, x + lx, ty + 1.5, tz + lz, 0, 0, 0, false);
          b.box(x, ty + 3.1, tz, 2.6, 0.2, 2.6, m.wood, 0, 0, false);
          b.box(x, ty + 4.2, tz - 0.3, 2.4, 2, 2, s.canopies[0]!, 0, 0, false);
          b.add(new THREE.CylinderGeometry(0.03, 0.03, 2.5, 6), m.metal, x + 1.2, ty + 5.4, tz + 1, 0, 0, 0, false);
          b.add(new THREE.BoxGeometry(0.02, 0.6, 0.9), s.canopies[1]!, x + 1.2, ty + 6.3, tz + 1.45, 0, 0, 0, false);
          b.collideBox(x, ty + 2, tz, 1.3, 2, 1.3);
        }
      }
    }
    if (last) secrets.push({ name: 'the beach', x: last.x, y: last.y + 1, z: last.z });
    // The car park at the beach road's end: a terrace at the road's height, the sea below.
    const r = road('beach');
    if (r) {
      const i = r.n - 1;
      const yaw = Math.atan2(r.tx[i]!, r.tz[i]!);
      const top = r.y[i]! - 0.02;
      const cx = r.x[i]! + r.tx[i]! * 12;
      const cz = r.z[i]! + r.tz[i]! * 12;
      const w = 30;
      const d = 24;
      const lo = Math.min(top - 1, lowest(cx, cz, w, d, yaw) - 0.6);
      b.box(cx, (top - 0.1 + lo) / 2, cz, w, top - 0.1 - lo, d, m.stone, yaw, 2, false);
      b.box(cx, top - 0.05, cz, w, 0.1, d, m.asphalt, yaw, 0, false);
      b.collideBox(cx, (top + lo) / 2, cz, w / 2, (top - lo) / 2, d / 2, yaw);
      // Parapets on the three sides away from the road.
      const c = Math.cos(yaw);
      const sn = Math.sin(yaw);
      const side = (ax: number, az: number, len: number, py: number): void => b.box(cx + ax * c + az * sn, top + 0.45, cz - ax * sn + az * c, len, 0.9, 0.5, m.stone, yaw + py, 1);
      side(0, d / 2 - 0.25, w, 0);
      side(-w / 2 + 0.25, 0, d, Math.PI / 2);
      side(w / 2 - 0.25, 0, d, Math.PI / 2);
      for (let k = -12; k <= 12; k += 3) b.box(cx + k * c + 4 * sn, top + 0.006, cz - k * sn + 4 * c, 0.15, 0.01, 5, m.paint, yaw, 0, false);
      footprints.push(rectAt(cx, cz, w, d, yaw));
      spots.push({ name: 'Beach', x: cx, y: top, z: cz, yaw });
      // Beach huts along the terrace's foot, if the sand reaches it.
      for (let k = -2; k <= 2; k++) {
        const hx = cx + k * 5 * c + (d / 2 + 6) * sn;
        const hz = cz - k * 5 * sn + (d / 2 + 6) * c;
        const hy = ground(hx, hz);
        if (hy < WATER_LEVEL + 1 || hy > top - 1 || !clearOfRoads(hx, hz, 2, 1)) continue;
        b.add(tiledBox(2.6, 2.4, 2.6, 1, 1), s.canopies[(k + 5) % s.canopies.length]!, hx, hy + 1.2, hz, yaw);
        b.add(gableRoof(2.6, 2.6, 1, 0.2), m.white, hx, hy + 2.4, hz, yaw + Math.PI / 2);
        b.collideBox(hx, hy + 1.2, hz, 1.3, 1.2, 1.3, yaw);
      }
    }
    b.build(group);
  }

  // ---- marina: quays on the sea sides, pontoons with moored boats, the harbour office ------------
  {
    const b = new StaticBatch(physics);
    const p = pad('marina');
    const [x0, z0, x1, z1] = p.rect!;
    const y = p.y;
    const bottom = WATER_LEVEL - 5;
    // The quays reach over the pad's sloping edge to where the sea is deep enough.
    const wq = 20;
    // South quay (the pontoons leave from it), east quay.
    b.box((x0 + x1) / 2, (y + bottom) / 2, z1 + wq / 2 - 2, x1 - x0, y - bottom, wq, m.stone, 0, 4);
    b.box(x1 + wq / 2 - 2, (y + bottom) / 2, (z0 + z1) / 2, wq, y - bottom, z1 - z0 + wq - 2, m.stone, 0, 4);
    foot((x0 + x1) / 2, z1 + wq / 2 - 2, x1 - x0, wq);
    foot(x1 + wq / 2 - 2, (z0 + z1) / 2, wq, z1 - z0);
    const qz = z1 + wq - 2;
    const deck = WATER_LEVEL + 0.6;
    let far: { x: number; z: number } | null = null;
    for (let px = x0 + 18; px < x1 - 10; px += 30) {
      // Gangway down to the pontoon, the pontoon out to sea, fingers either side.
      const gl = 10;
      const th = Math.atan2(y - deck, gl);
      b.box(px, (y + deck) / 2 - 0.25, qz + gl / 2, 2.6, 0.5, Math.hypot(gl, y - deck), m.wood, 0, 2, true, th);
      const L = 46;
      b.box(px, deck - 0.25, qz + gl + L / 2, 2.8, 0.5, L, m.wood, 0, 2);
      b.box(px, deck - 0.75, qz + gl + L / 2, 2.4, 0.5, L, m.concrete, 0, 0, false);
      far = { x: px, z: qz + gl + L - 2 };
      for (let f = qz + gl + 6; f < qz + gl + L - 2; f += 11) {
        for (const side of [-1, 1]) {
          b.box(px + side * 5.4, deck - 0.2, f, 8, 0.4, 1.1, m.wood, 0, 1, false);
          // A boat in the berth beyond the finger.
          if (rand() < 0.75) {
            const bx = px + side * 5.6;
            const bz = f + 5.5;
            const len = 7 + rand() * 4;
            const sail = rand() < 0.5;
            b.add(new THREE.BoxGeometry(len, 1.4, 2.6), s.boat, bx, deck - 0.2, bz);
            b.add(new THREE.BoxGeometry(1.84, 1.4, 1.84), s.boat, bx + (len / 2) * side, deck - 0.2, bz, Math.PI / 4);
            b.add(new THREE.BoxGeometry(len * 0.45, 0.9, 2), sail ? m.white : m.glass, bx, deck + 0.9, bz, 0);
            if (sail) {
              b.add(new THREE.CylinderGeometry(0.07, 0.09, len * 1.3, 6), m.metal, bx, deck + 0.5 + len * 0.65, bz);
              const sg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(0, len * 1.2, 0), new THREE.Vector3(0, 1.2, len * 0.45)]);
              sg.computeVertexNormals();
              b.add(sg, s.sail, bx, deck + 0.5, bz, side > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 0, false);
            }
          }
        }
      }
      foot(px, qz + gl / 2 + L / 2, 3, gl + L);
    }
    if (far) secrets.push({ name: 'the marina', x: far.x, y: deck + 1, z: far.z });
    // The harbour office and a fuel pump on the east quay.
    house(b, m, x0 + 20, y - 0.1, z0 + 22, 12, 8, 5.6, 0, m.white, m.slate);
    foot(x0 + 20, z0 + 22, 12, 8);
    b.box(x1 + 3, y + 0.9, z1 - 10, 1, 1.8, 0.7, s.hullRed);
    // Parking bays along the north side.
    for (let k = x0 + 40; k < x1 - 20; k += 3) b.box(k, y + 0.012, z0 + 8, 0.15, 0.01, 5, m.paint, 0, 0, false);
    pavements.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hw: (x1 - x0) / 2 - 1, hd: (z1 - z0) / 2 - 1, kind: PAVE.asphalt });
    surface.fillRect(x0, z0, x1 + 8, z1 + 8, ASPHALT);
    paved.push([x0, z0, x1 + 8, z1 + 8]);
    b.build(group);
    const sp = roadEnd('Marina', 'marina-road', 30);
    if (sp) spots.push(sp);
  }

  // ---- lighthouse on the cliff, the keeper's house, its beam turning ------------------------------
  {
    const b = new StaticBatch(physics);
    const p = pad('lighthouse');
    const [cx, cz] = p.disc!;
    const gy = ground(cx, cz);
    const tx = cx + 22;
    const tz = cz - 4;
    const H = 24;
    b.add(new THREE.CylinderGeometry(3, 4.2, H, 28, 1), s.bands, tx, gy + H / 2, tz);
    b.collideCylinder(tx, gy + H / 2, tz, H / 2, 4.2);
    b.add(new THREE.CylinderGeometry(4.3, 4.3, 0.4, 28), m.white, tx, gy + H + 0.2, tz);
    b.add(new THREE.CylinderGeometry(4.2, 4.2, 1, 28, 1, true), m.metal, tx, gy + H + 0.9, tz);
    b.add(new THREE.CylinderGeometry(2.1, 2.1, 3, 16), s.lantern, tx, gy + H + 1.9, tz);
    b.add(new THREE.ConeGeometry(2.6, 2.2, 16), s.hullRed, tx, gy + H + 4.5, tz);
    // The keeper's house and a forecourt where the road ends.
    house(b, m, cx - 4, gy - 0.2, cz + 18, 11, 8, 5.6, Math.PI, m.white, m.roof);
    foot(cx - 4, cz + 18, 11, 8);
    foot(tx, tz, 8.4, 8.4);
    pavements.push({ x: cx - 22, z: cz + 2, hw: 12, hd: 9, kind: PAVE.asphalt });
    b.build(group);
    // The beam: two long faint cones from the lantern, turning.
    const beam = new THREE.Group();
    const cone = new THREE.ConeGeometry(7, 140, 16, 1, true).rotateZ(Math.PI / 2).translate(-70, 0, 0);
    beam.add(new THREE.Mesh(cone, s.beam));
    beam.add(new THREE.Mesh(cone.clone().rotateY(Math.PI), s.beam));
    beam.position.set(tx, gy + H + 1.9, tz);
    group.add(beam);
    movers.push((t) => {
      beam.rotation.y = t * 0.9;
    });
    secrets.push({ name: 'the lighthouse', x: tx - 8, y: gy + 1, z: tz + 8 });
    const sp = roadEnd('Lighthouse', 'lighthouse', 10);
    if (sp) spots.push(sp);
  }

  // ---- dam: a concrete wall across the valley on the reservoir's north shore, a road on its crest --
  {
    const b = new StaticBatch(physics);
    const R = RESERVOIR;
    const top = R.y + 4;
    /** Where reservoirDistance reaches d along the ray at angle a from the reservoir's centre. */
    const at = (a: number, d: number): { x: number; z: number } => {
      let lo = 0;
      let hi = Math.max(R.rx, R.rz) * 2;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (reservoirDistance(R.x + Math.cos(a) * mid, R.z + Math.sin(a) * mid) < d) lo = mid;
        else hi = mid;
      }
      return { x: R.x + Math.cos(a) * lo, z: R.z + Math.sin(a) * lo };
    };
    // The crest line, every ~6 m, as far as the hillside stays below the crest.
    // The dam's side of the shore (worldgen's isDamSide: -2.2 to -1.0 rad), a little either way.
    const line: { x: number; z: number; drop: number }[] = [];
    for (let a = -2.35; a <= -0.85; a += 0.004) {
      const q = at(a, 7);
      if (line.length && Math.hypot(q.x - line[line.length - 1]!.x, q.z - line[line.length - 1]!.z) < 6) continue;
      // How far the valley falls below the crest just outside the wall.
      const out = at(a, 26);
      line.push({ ...q, drop: top - Math.min(ground(out.x, out.z), ground(q.x, q.z)) });
    }
    let crestMid: { x: number; z: number; yaw: number } | null = null;
    let valley: { x: number; y: number; z: number } | null = null;
    const first = line.findIndex((q) => q.drop > 4);
    const lastI = line.length - 1 - [...line].reverse().findIndex((q) => q.drop > 4);
    if (first >= 0 && lastI - first > 3) {
      const from = Math.max(0, first - 1);
      const to = Math.min(line.length - 1, lastI + 1);
      const mid = Math.round((from + to) / 2);
      const bottoms: number[] = [];
      for (let k = from; k < to; k++) {
        const a = line[k]!;
        const c = line[k + 1]!;
        const mx = (a.x + c.x) / 2;
        const mz = (a.z + c.z) / 2;
        const len = Math.hypot(c.x - a.x, c.z - a.z) + 0.3;
        const yaw = Math.atan2(c.x - a.x, c.z - a.z);
        // Outwards: away from the water (left or right of the line, whichever is further from the centre).
        let ox = Math.cos(yaw);
        let oz = -Math.sin(yaw);
        if ((mx + ox - R.x) ** 2 + (mz + oz - R.z) ** 2 < (mx - R.x) ** 2 + (mz - R.z) ** 2) {
          ox = -ox;
          oz = -oz;
        }
        let floor = ground(mx, mz);
        for (let d = 0; d <= 30; d += 5) floor = Math.min(floor, ground(mx + ox * d, mz + oz * d));
        const bottom = floor - 2;
        // The wall, thicker at its foot (a battered downstream face of two steps); its colliders
        // come after, a few straight runs for the whole curve.
        b.box(mx, (top + bottom) / 2, mz, 10, top - bottom, len, m.concrete, yaw, 0, false);
        if (top - floor > 14) b.box(mx + ox * 7, (bottom + floor + (top - floor) * 0.55) / 2, mz + oz * 7, 6, floor + (top - floor) * 0.55 - bottom, len, m.concrete, yaw, 0, false);
        bottoms[k] = bottom;
        // Crest road and parapets.
        b.box(mx, top + 0.02, mz, 7, 0.06, len, m.asphalt, yaw, 0, false);
        for (const side of [-1, 1]) b.box(mx + ox * 4.6 * side, top + 0.55, mz + oz * 4.6 * side, 0.6, 1.1, len, m.concrete, yaw, 0, false);
        // Pilasters down the downstream face.
        if (k % 4 === 0) b.box(mx + ox * 5.6, (top + bottom) / 2, mz + oz * 5.6, 1.4, top - bottom, 2, m.stone, yaw, 0, false);
        // The spillway: water down the face in the middle.
        if (Math.abs(k - mid) <= 1) b.box(mx + ox * 5.3, (top - 1 + floor) / 2, mz + oz * 5.3, 0.4, top - 1 - floor, len, s.spill, yaw, 0, false);
        footprints.push(rectAt(mx, mz, 12, len, yaw));
        footprints.push(rectAt(mx + ox * 24, mz + oz * 24, 36, len, yaw));
        if (k === mid) {
          crestMid = { x: mx, z: mz, yaw };
          valley = { x: mx + ox * 40, y: ground(mx + ox * 40, mz + oz * 40) + 1, z: mz + oz * 40 };
        }
      }
      // Colliders along chords of the crest line: the wall, a parapet either side.
      const pts = line.slice(from, to + 1).map((q) => ({ x: q.x, y: top, z: q.z }));
      for (const [i0, i1] of chords(pts, 0.3, 60)) {
        const a = pts[i0]!;
        const c = pts[i1]!;
        const len = Math.hypot(c.x - a.x, c.z - a.z) + 0.6;
        const yaw = Math.atan2(c.x - a.x, c.z - a.z);
        const mx = (a.x + c.x) / 2;
        const mz = (a.z + c.z) / 2;
        let bottom = top - 1;
        for (let k = from + i0; k < from + i1; k++) bottom = Math.min(bottom, bottoms[k] ?? bottom);
        b.collideBox(mx, (top + bottom) / 2, mz, 5, (top - bottom) / 2, len / 2, yaw);
        const lx = Math.cos(yaw);
        const lz = -Math.sin(yaw);
        for (const side of [-1, 1]) b.collideBox(mx + lx * 4.6 * side, top + 0.55, mz + lz * 4.6 * side, 0.3, 0.55, len / 2, yaw);
      }
      // The valve house at the west end of the crest.
      const e = line[from]!;
      b.box(e.x, top + 2.5, e.z, 7, 5, 7, m.concrete);
      b.add(gableRoof(7, 7, 1.6, 0.3), m.slate, e.x, top + 5, e.z);
    }
    b.build(group);
    const cm = crestMid as { x: number; z: number; yaw: number } | null;
    if (cm) spots.push({ name: 'Dam', x: cm.x, y: top, z: cm.z, yaw: cm.yaw });
    const v = valley as { x: number; y: number; z: number } | null;
    if (v) secrets.push({ name: 'below the dam', ...v });
  }

  // ---- military base on the islet: fence and gate, hangars, airstrip, tower, radar, barracks ------
  {
    const b = new StaticBatch(physics);
    const p = pad('islet base');
    const [x0, z0, x1, z1] = p.rect!;
    const y = p.y;
    const inset = 5;
    const fx0 = x0 + inset;
    const fx1 = x1 - inset;
    const fz0 = z0 + inset;
    const fz1 = z1 - inset;
    // Where the road comes through the fence: the gate.
    const r = road('islet');
    let gate: { x: number; z: number } | null = null;
    if (r) {
      for (let i = r.n - 1; i > 0; i--) {
        const out = r.x[i]! < fx0 || r.x[i]! > fx1 || r.z[i]! < fz0 || r.z[i]! > fz1;
        if (out) {
          gate = { x: r.x[i]!, z: r.z[i]! };
          break;
        }
      }
    }
    const fenceRun = (ax: number, az: number, bx: number, bz: number): void => {
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1) return;
      const yaw = Math.atan2(bx - ax, bz - az);
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const g = new THREE.PlaneGeometry(len, 2.6);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * len / 2.5, uv.getY(k));
      b.add(g.rotateY(Math.PI / 2), s.fence, mx, y + 1.3, mz, yaw, 0, 0, false);
      b.collideBox(mx, y + 1.3, mz, 0.1, 1.3, len / 2, yaw);
      for (let t = 0; t <= len; t += 5) b.add(new THREE.CylinderGeometry(0.05, 0.05, 2.8, 6), m.metal, ax + (bx - ax) * (t / len), y + 1.4, az + (bz - az) * (t / len), 0, 0, 0, false);
    };
    const corners: [number, number][] = [[fx0, fz0], [fx1, fz0], [fx1, fz1], [fx0, fz1]];
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k]!;
      const [bx, bz] = corners[(k + 1) % 4]!;
      // Leave a gap where the gate is on this side.
      if (gate) {
        const along = Math.abs(bx - ax) > Math.abs(bz - az);
        const onSide = along ? Math.abs(gate.z - az) < 12 : Math.abs(gate.x - ax) < 12;
        if (onSide) {
          const gc = along ? gate.x : gate.z;
          const a0 = along ? ax : az;
          const b0 = along ? bx : bz;
          const lo = Math.min(a0, b0);
          const hi = Math.max(a0, b0);
          const cut0 = Math.max(lo, gc - 8);
          const cut1 = Math.min(hi, gc + 8);
          const pt = (v: number): [number, number] => (along ? [v, az] : [ax, v]);
          fenceRun(...pt(lo), ...pt(cut0));
          fenceRun(...pt(cut1), ...pt(hi));
          // Guard hut and a raised barrier arm beside the gate.
          const [hx, hz] = along ? [gc + 12, az + (az < (z0 + z1) / 2 ? 5 : -5)] : [ax + (ax < (x0 + x1) / 2 ? 5 : -5), gc + 12];
          if (clearOfRoads(hx, hz, 2.5, 1)) {
            b.box(hx, y + 1.4, hz, 3.2, 2.8, 3.2, m.concrete);
            b.box(hx, y + 2.9, hz, 3.6, 0.2, 3.6, s.olive, 0, 0, false);
            foot(hx, hz, 3.2, 3.2);
          }
          continue;
        }
      }
      fenceRun(ax, az, bx, bz);
    }
    // Watchtowers at the corners.
    for (const [cx, cz] of corners) {
      const wx = cx + (cx < (x0 + x1) / 2 ? 3 : -3);
      const wz = cz + (cz < (z0 + z1) / 2 ? 3 : -3);
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.add(new THREE.BoxGeometry(0.25, 7, 0.25), s.olive, wx + lx * 1.4, y + 3.5, wz + lz * 1.4, 0, 0, 0, false);
      b.box(wx, y + 8, wz, 3.6, 2, 3.6, s.olive, 0, 0, false);
      b.box(wx, y + 9.2, wz, 4.2, 0.3, 4.2, m.slate, 0, 0, false);
      b.collideBox(wx, y + 3.5, wz, 1.6, 3.5, 1.6);
    }
    // Airstrip along the east side, with its markings.
    const ax = fx1 - 26;
    const az0 = fz0 + 20;
    const az1 = fz1 - 20;
    if (clearOfRoads(ax, (az0 + az1) / 2, 10, 2)) {
      pavements.push({ x: ax, z: (az0 + az1) / 2, hw: 13, hd: (az1 - az0) / 2, kind: PAVE.asphalt });
      for (let z = az0 + 40; z < az1 - 40; z += 30) b.box(ax, y + 0.05, z, 0.8, 0.02, 15, m.paint, 0, 0, false);
      for (const zz of [az0 + 8, az1 - 8]) for (let k = -4; k <= 4; k++) if (k) b.box(ax + k * 2.6, y + 0.05, zz, 1.2, 0.02, 12, m.paint, 0, 0, false);
      paved.push([ax - 13, az0, ax + 13, az1]);
      surface.fillRect(ax - 13, az0, ax + 13, az1, ASPHALT);
    }
    // Hangars facing the strip (arched, open on the strip side), a jet's spot in front.
    let hangarSecret: { x: number; z: number } | null = null;
    for (const hz of [z0 + 70, z0 + 110]) {
      const hx = ax - 50;
      if (!clearOfRoads(hx, hz, 20, 2)) continue;
      const arch = new THREE.CylinderGeometry(12, 12, 30, 18, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2);
      b.add(arch, s.arch, hx, y, hz);
      // Back wall (west), open to the east.
      b.add(new THREE.CircleGeometry(12, 18, 0, Math.PI).rotateY(Math.PI / 2), s.arch, hx - 15, y, hz);
      b.collideBox(hx - 15, y + 6, hz, 0.3, 6, 12);
      for (const side of [-1, 1]) b.collideBox(hx, y + 4, hz + side * 11.2, 15, 4, 0.6);
      b.collideBox(hx, y + 10.5, hz, 15, 1.5, 11);
      foot(hx, hz, 30, 24);
      hangarSecret ??= { x: hx - 8, z: hz };
    }
    if (hangarSecret) secrets.push({ name: 'the islet base', x: hangarSecret.x, y: y + 1, z: hangarSecret.z });
    // Control tower by the strip's middle.
    {
      const tx = ax - 24;
      const tz = (az0 + az1) / 2 + 60;
      if (clearOfRoads(tx, tz, 6, 2)) {
        b.box(tx, y + 7, tz, 5, 14, 5, m.concrete);
        b.box(tx, y + 15.8, tz, 8, 3.6, 8, m.glass);
        b.box(tx, y + 17.8, tz, 9, 0.4, 9, m.concrete, 0, 0, false);
        foot(tx, tz, 8, 8);
      }
    }
    // Barracks, fuel tanks and a radar on the west side, clear of the road.
    for (let k = 0; k < 3; k++) {
      const bx = fx0 + 18 + k * 17;
      const bz = fz1 - 45;
      if (!clearOfRoads(bx, bz, 22, 2)) continue;
      b.add(tiledBox(10, 4, 40, 5, 1), m.concrete, bx, y + 2, bz);
      b.collideBox(bx, y + 2, bz, 5, 2, 20);
      b.add(gableRoof(10, 40, 1.4, 0.4), s.olive, bx, y + 4, bz);
      foot(bx, bz, 10, 40);
    }
    for (let k = 0; k < 3; k++) {
      const tx = fx0 + 14 + k * 10;
      const tz = fz0 + 30;
      if (!clearOfRoads(tx, tz, 5, 2)) continue;
      b.add(new THREE.CylinderGeometry(4, 4, 6, 20), m.white, tx, y + 3, tz);
      b.collideCylinder(tx, y + 3, tz, 3, 4);
      foot(tx, tz, 8, 8);
    }
    {
      const rx = fx0 + 20;
      const rz = fz0 + 70;
      if (clearOfRoads(rx, rz, 6, 2)) {
        b.box(rx, y + 5, rz, 3, 10, 3, m.concrete);
        b.add(new THREE.SphereGeometry(4.5, 20, 12), m.white, rx, y + 13, rz);
        foot(rx, rz, 5, 5);
      }
      const ax2 = rx + 30;
      if (clearOfRoads(ax2, rz, 5, 2)) {
        b.box(ax2, y + 3, rz, 1.2, 6, 1.2, m.metal);
        const dish = new THREE.Mesh(new THREE.BoxGeometry(9, 2.4, 0.4), m.metal);
        dish.position.set(ax2, y + 7.4, rz);
        dish.castShadow = true;
        group.add(dish);
        movers.push((t) => {
          dish.rotation.y = t * 1.4;
        });
      }
    }
    // The helipad, and the apron where the road ends.
    {
      const hx = fx0 + 60;
      const hz = fz0 + 32;
      if (clearOfRoads(hx, hz, 13, 2)) {
        b.add(new THREE.CircleGeometry(12, 32).rotateX(-Math.PI / 2), m.concrete, hx, y + 0.02, hz, 0, 0, 0, false);
        b.add(new THREE.RingGeometry(10.8, 11.4, 32).rotateX(-Math.PI / 2), s.yellow, hx, y + 0.03, hz, 0, 0, 0, false);
        for (const dx of [-2.5, 2.5]) b.box(hx + dx, y + 0.04, hz, 0.9, 0.02, 7, m.paint, 0, 0, false);
        b.box(hx, y + 0.04, hz, 5, 0.02, 0.9, m.paint, 0, 0, false);
      }
    }
    if (r) {
      const ex = r.x[r.n - 1]!;
      const ez = r.z[r.n - 1]!;
      pavements.push({ x: ex, z: ez - 30, hw: 35, hd: 45, kind: PAVE.asphalt });
      surface.fillRect(ex - 35, ez - 75, ex + 35, ez + 15, ASPHALT);
      paved.push([ex - 35, ez - 75, ex + 35, ez + 15]);
    }
    b.build(group);
    const sp = roadEnd('Islet base', 'islet', 20);
    if (sp) spots.push(sp);
  }

  // ---- wind farm: turbines on the western crests, their rotors turning -------------------------------
  {
    const b = new StaticBatch(physics);
    const cands: { x: number; z: number; crest: number }[] = [];
    for (let x = -3300; x <= -900; x += 40) {
      for (let z = -2050; z <= 800; z += 40) {
        const h = ground(x, z);
        if (h < 30) continue;
        let ring = 0;
        for (let k = 0; k < 8; k++) ring += ground(x + Math.cos((k * Math.PI) / 4) * 120, z + Math.sin((k * Math.PI) / 4) * 120);
        const crest = h - ring / 8;
        if (crest < 6) continue;
        if (inRunwayApproach(x, z) || Math.abs(z - PLACES.airfield.z) < 450) continue;
        if (PADS.some((p) => padDistance(p, x, z) < p.falloff + 30)) continue;
        if (!clearOfRoads(x, z, 30, 10)) continue;
        cands.push({ x, z, crest });
      }
    }
    cands.sort((a, c) => c.crest - a.crest);
    const picked: { x: number; z: number }[] = [];
    for (const c of cands) {
      if (picked.length >= 10) break;
      if (picked.every((q) => Math.hypot(q.x - c.x, q.z - c.z) > 260)) picked.push(c);
    }
    const H = 62;
    const blades = (() => {
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 3; k++) parts.push(new THREE.BoxGeometry(0.35, 27, 1.6).translate(0, 14.5, 0).rotateX((k * Math.PI * 2) / 3));
      parts.push(new THREE.SphereGeometry(1.4, 12, 8));
      const merged = new THREE.BufferGeometry();
      // Merge by hand (three's mergeGeometries needs matching attributes; these all have them).
      const pos: number[] = [];
      const nor: number[] = [];
      for (const g of parts) {
        const ng = g.index ? g.toNonIndexed() : g;
        pos.push(...(ng.getAttribute('position').array as Float32Array));
        nor.push(...(ng.getAttribute('normal').array as Float32Array));
      }
      merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      merged.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      return merged;
    })();
    picked.forEach((q, k) => {
      const base = lowest(q.x, q.z, 6, 6) - 0.5;
      const top = base + H;
      b.add(new THREE.CylinderGeometry(1.5, 2.6, H, 16), s.turbine, q.x, base + H / 2, q.z);
      b.collideCylinder(q.x, base + H / 2, q.z, H / 2, 2.6);
      b.box(q.x, base + 1, q.z, 7, 2, 7, m.concrete, 0, 0, false);
      // Facing the west wind: the nacelle along x, the rotor on its west end.
      b.add(new THREE.BoxGeometry(9, 3.2, 3.4), s.turbine, q.x + 1.5, top + 1.2, q.z);
      const rotor = new THREE.Mesh(blades, s.turbine);
      rotor.position.set(q.x - 3.4, top + 1.2, q.z);
      rotor.castShadow = true;
      group.add(rotor);
      const phase = k * 1.7;
      const speed = 0.9 + (k % 3) * 0.12;
      movers.push((t) => {
        rotor.rotation.x = t * speed + phase;
      });
      foot(q.x, q.z, 7, 7);
    });
    b.build(group);
    if (picked.length) {
      // On the road nearest the turbines' middle, heading along it.
      const mx = picked.reduce((a, q) => a + q.x, 0) / picked.length;
      const mz = picked.reduce((a, q) => a + q.z, 0) / picked.length;
      let best: { r: RoadLine; i: number; d: number } | null = null;
      for (const r of roads) {
        if ((r.def.lanes ?? 1) >= 2) continue;
        const n = r.nearest(mx, mz);
        if (!best || n.dist < best.d) best = { r, i: n.i, d: n.dist };
      }
      if (best) spots.push({ name: 'Wind farm', ...best.r.at(best.i * best.r.ds) });
    }
  }

  // ---- stunt park: the asphalt pad, a mega ramp, a bus jump, kickers, a banked turn, floodlights ----
  {
    const b = new StaticBatch(physics);
    const st = stuntMaterials();
    const p = pad('stunt park');
    const [cx, cz, rad] = p.disc!;
    const y = p.y;
    {
      const disc = new THREE.CircleGeometry(rad - 4, 72).rotateX(-Math.PI / 2);
      const pos = disc.getAttribute('position') as THREE.BufferAttribute;
      const uv = disc.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, pos.getX(k), pos.getZ(k));
      b.add(disc, st.pad, cx, y + 0.025, cz, 0, 0, 0, false);
      // Paint: the park's logo in the middle, tyre marks here and there (the pad is flat: no
      // terrain shows through).
      b.add(new THREE.PlaneGeometry(56, 56).rotateX(-Math.PI / 2), st.logo, cx, y + 0.04, cz, 0, 0, 0, false);
      for (let k = 0; k < 9; k++) {
        const a = rand() * Math.PI * 2;
        const d = 40 + rand() * 70;
        b.add(new THREE.PlaneGeometry(26, 26).rotateX(-Math.PI / 2), st.skids, cx + Math.cos(a) * d, y + 0.035, cz + Math.sin(a) * d, rand() * 6, 0, 0, false);
      }
    }
    /** A painted line on the pad from (x, z0) to (x, z1). */
    const line = (x: number, z0: number, z1: number): void => b.add(new THREE.PlaneGeometry(0.25, Math.abs(z1 - z0)).rotateX(-Math.PI / 2), st.line, x, y + 0.04, (z0 + z1) / 2, 0, 0, 0, false);
    // Tyre stacks (instanced), each a collider.
    const tyres: THREE.Matrix4[] = [];
    const stack = (x: number, z: number, n: number): void => {
      for (let k = 0; k < n; k++) tyres.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y + 0.13 + k * 0.25, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6), new THREE.Vector3(1, 1, 1)));
      b.collideCylinder(x, y + (n * 0.25) / 2, z, (n * 0.25) / 2, 0.36);
    };
    surface.fillRect(cx - rad * 0.7, cz - rad * 0.7, cx + rad * 0.7, cz + rad * 0.7, ASPHALT);
    paved.push([cx - rad * 0.7, cz - rad * 0.7, cx + rad * 0.7, cz + rad * 0.7]);
    /**
     * A straight ramp on a line through (ox, oz) heading yaw: its top from height h0 at s0 to h1 at s1
     * (s along the heading), w wide, a solid body under it; colliders on the top and the high end.
     */
    const ramp = (ox: number, oz: number, yaw: number, s0: number, s1: number, h0: number, h1: number, w: number, face = true): void => {
      const sn = Math.sin(yaw);
      const c = Math.cos(yaw);
      const L = s1 - s0;
      const lo = Math.min(h0, h1);
      const up = h1 > h0;
      // The body: a block up to the lower end, a wedge over it.
      if (lo > 0.05) b.box(ox + sn * (s0 + L / 2), y + lo / 2, oz + c * (s0 + L / 2), w, lo, L, st.ramp, yaw, 1, false);
      if (Math.abs(h1 - h0) > 0.02) {
        const geo = wedge(w, L, Math.abs(h1 - h0));
        if (!up) geo.rotateY(Math.PI).translate(0, 0, L);
        b.add(geo, st.ramp, ox + sn * s0, y + lo, oz + c * s0, yaw);
      }
      // Colliders: the top surface (a slab under it), the faces at either end.
      const th = Math.atan2(h1 - h0, L);
      const t = 0.8;
      const sm = (s0 + s1) / 2 + Math.sin(th) * (t / 2);
      const ym = (h0 + h1) / 2 - Math.cos(th) * (t / 2);
      b.collideBox(ox + sn * sm, y + ym, oz + c * sm, w / 2, t / 2, Math.hypot(L, h1 - h0) / 2, yaw, -th);
      const hi = Math.max(h0, h1);
      if (face && hi > 0.4) {
        const se = up ? s1 - 0.2 : s0 + 0.2;
        b.collideBox(ox + sn * se, y + hi / 2 - 0.2, oz + c * se, w / 2, hi / 2 - 0.2, 0.2, yaw);
      }
    };
    /** A run of ramps along a profile h(s), in steps of `step` m. */
    const profile = (ox: number, oz: number, yaw: number, s0: number, s1: number, h: (s: number) => number, w: number, step = 2): void => {
      // An end face only where the run ends high (inside it, each step's face is buried).
      for (let a = s0; a < s1 - 1e-6; a += step) {
        const e = Math.min(s1, a + step);
        ramp(ox, oz, yaw, a, e, h(a), h(e), w, e >= s1 - 1e-6 && h(e) > h(s0));
      }
    };
    /**
     * A kicker curved like a stunt ramp (a circular arc up to `angle`), `h` high from s0: the car
     * pitches up as it climbs, which offsets the nose-down turn a straight ramp gives at its lip.
     */
    const kicker = (ox: number, oz: number, yaw: number, s0: number, h: number, angle: number, w: number): number => {
      const L = h / Math.tan(angle / 2);
      const R = L / Math.sin(angle);
      profile(ox, oz, yaw, s0, s0 + L, (q) => R - Math.sqrt(Math.max(0, R * R - (q - s0) ** 2)), w, 1.5);
      // Chevrons on the lip's face.
      const e = s0 + L + 0.03;
      b.add(tiledBox(w, h, 0.04, 1), st.hazard, ox + Math.sin(yaw) * e, y + h / 2, oz + Math.cos(yaw) * e, yaw, 0, 0, false);
      return L;
    };
    // The mega ramp, west side, heading north (-z): a deck 22 m up, an S-curve down, a kicker.
    {
      const ox = cx - 112;
      const oz = cz + 107;
      const yaw = Math.PI;
      const D = 22;
      const W = 9;
      // Deck: s from -14 to 0 at height D (towers under it).
      // The deck on a steel scaffold: columns, ledgers every 4.4 m, diagonal braces in the side
      // bays (a solid collider all the same).
      b.collideBox(ox, y + D / 2, oz + 7, (W + 2) / 2, D / 2, 7, yaw);
      b.box(ox, y + D - 0.3, oz + 7, W + 2, 0.6, 14, st.ramp, yaw, 1, false);
      const cols = [-(W / 2 + 0.8), 0, W / 2 + 0.8];
      const rows = [0.2, 3.6, 7, 10.4, 13.8];
      for (const x of cols) for (const z of rows) b.box(ox + x, y + (D - 0.6) / 2, oz + z, 0.3, D - 0.6, 0.3, st.scaffold, 0, 0, false);
      for (let ly = 4.4; ly < D - 1; ly += 4.4) {
        for (const x of [cols[0]!, cols[2]!]) b.box(ox + x, y + ly, oz + 7, 0.2, 0.2, 13.6, st.scaffold, 0, 0, false);
        b.box(ox, y + ly, oz + 13.8, W + 1.6, 0.2, 0.2, st.scaffold, 0, 0, false);
        for (const x of [cols[0]!, cols[2]!]) {
          for (let k = 0; k < rows.length - 1; k++) {
            const z0 = rows[k]!;
            const dz = rows[k + 1]! - z0;
            const len = Math.hypot(dz, 4.4);
            b.box(ox + x, y + ly - 2.2, oz + z0 + dz / 2, 0.12, 0.12, len, st.scaffold, 0, 0, false, (k % 2 ? 1 : -1) * Math.atan2(4.4, dz));
          }
        }
      }
      b.box(ox, y + D + 0.5, oz + 14, W + 2, 1, 0.4, m.accent, 0, 0, false);
      // Its name down both sides of the drop.
      for (const side of [-1, 1]) b.add(new THREE.PlaneGeometry(18, 2.4).rotateY((side * Math.PI) / 2), st.banner, ox + side * (W / 2 + 0.03), y + 7.5, oz - 14, 0, 0, 0, false);
      for (const side of [-1, 1]) b.box(ox + side * (W / 2 + 0.6), y + D + 0.6, oz + 7, 0.3, 1.2, 14, m.metal, 0, 0, true);
      profile(ox, oz, yaw, 0, 60, (q) => (D * (1 + Math.cos((Math.PI * q) / 60))) / 2, W, 2);
      // The kicker, then the flat pad to land on (a table or a landing slope after it tipped cars
      // over: they left its edge nose down).
      kicker(ox, oz, yaw, 64, 3, 0.25, W);
      foot(ox, oz - 41, W + 2, 110);
      spots.push({ name: 'Mega ramp', x: ox, y: y + D, z: oz + 8, yaw });
      // In the air at the top of the flight, flat out.
      secrets.push({ name: 'the mega ramp', x: ox, y: y + 7, z: oz - 110 });
    }
    // The bus jump, east side, heading south (+z): a long run-up from the north, the kicker, a row
    // of buses, the landing deck and ramp.
    {
      const ox = cx + 113;
      const oz = cz - 5;
      const yaw = 0;
      const W = 10;
      kicker(ox, oz, yaw, 16 - 4 / Math.tan(0.125), 4, 0.25, W);
      for (const bz of [21, 25]) {
        const bus = busMesh(st);
        bus.position.set(ox, y, oz + bz);
        bus.rotation.y = bz === 21 ? 0 : Math.PI;
        group.add(bus);
        b.collideBox(ox, y + 1.6, oz + bz, 6, 1.6, 1.3);
      }
      // The run-up marked out, tyre stacks along it, a tyre wall well after the landing.
      for (const e of [-1, 1]) {
        line(ox + e * (W / 2 + 0.3), oz - 80, oz - 16);
        for (let z = oz - 76; z <= oz - 20; z += 4) stack(ox + e * (W / 2 + 2.6), z, 4);
      }
      for (let x = -9; x <= 9; x += 0.8) stack(ox + x, oz + 96 + (Math.round(x / 0.8) % 2) * 0.7, 5);
      ramp(ox, oz, yaw, 32, 38, 4, 4, W);
      ramp(ox, oz, yaw, 38, 60, 4, 0, W);
      foot(ox, oz + 30, W, 60);
      secrets.push({ name: 'the bus jump', x: ox, y: y + 4 + 1, z: oz + 35 });
    }
    // Three kickers, north-west, heading south: small, medium, big.
    {
      const oz = cz - 105;
      for (const [dx, h, angle] of [[-75, 1, 0.17], [-60, 2, 0.22], [-45, 3.2, 0.26]] as const) {
        const L = kicker(cx + dx, oz, 0, 0, h, angle, 6);
        foot(cx + dx, oz + L / 2, 6, L);
        for (const e of [-1, 1]) line(cx + dx + e * 3.3, oz - 40, oz);
      }
    }
    // A banked turn, south of the props: a half circle, its outside edge raised.
    {
      const bx = cx;
      const bz = cz + 118;
      const R = 24;
      const W = 10;
      const bank = 0.5;
      const N = 18;
      for (let k = 0; k < N; k++) {
        const f0 = (k / N) * Math.PI;
        const f1 = ((k + 1) / N) * Math.PI;
        const fm = (f0 + f1) / 2;
        // Around the south side: from east (f = 0) through south to west.
        const px = bx + Math.cos(fm) * R;
        const pz = bz + Math.sin(fm) * R;
        const tx = -Math.sin(fm);
        const tz = Math.cos(fm);
        const yaw = Math.atan2(tx, tz);
        const len = 2 * R * Math.sin((f1 - f0) / 2) + 0.4;
        const lx = Math.cos(yaw);
        const lz = -Math.sin(yaw);
        const sgn = Math.sign(lx * Math.cos(fm) + lz * Math.sin(fm)) || 1;
        const roll = bank * sgn;
        const rise = (W / 2) * Math.sin(bank);
        b.add(tiledBox(W, 0.6, len, 1), st.ramp, px, y + rise - 0.3 * Math.cos(bank), pz, yaw, 0, roll);
        b.collideBox(px, y + rise - 0.3 * Math.cos(bank), pz, W / 2, 0.3, len / 2, yaw, 0, roll);
        // The wall under its outer edge.
        const ox = px + Math.cos(fm) * (W / 2) * Math.cos(bank);
        const oz = pz + Math.sin(fm) * (W / 2) * Math.cos(bank);
        b.box(ox, y + rise, oz, 0.6, rise * 2, len, st.ramp, yaw, 1, false);
      }
      foot(bx, bz + R / 2, 2 * R + W, R + W);
    }
    // Floodlight masts round the edge.
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      const fx = cx + Math.cos(a) * (rad - 8);
      const fz = cz + Math.sin(a) * (rad - 8);
      if (!clearOfRoads(fx, fz, 1, 1) || !clearOfFeet(fx, fz, 4)) continue;
      b.add(new THREE.CylinderGeometry(0.25, 0.4, 22, 8), m.metal, fx, y + 11, fz);
      b.collideCylinder(fx, y + 11, fz, 11, 0.4);
      b.box(fx, y + 22.5, fz, 4, 1.6, 0.6, st.flood, Math.atan2(cx - fx, cz - fz), 0, false);
      b.box(fx, y + 21.5, fz, 4.4, 0.12, 1.4, m.metal, Math.atan2(cx - fx, cz - fz), 0, false);
    }
    // Grandstands at the edge, facing the middle, where nothing else stands.
    {
      let placed = 0;
      for (let k = 0; k < 36 && placed < 2; k++) {
        const a = (k / 36) * Math.PI * 2 + 0.15;
        const gx = cx + Math.cos(a) * (rad - 22);
        const gz = cz + Math.sin(a) * (rad - 22);
        if (!clearOfFeet(gx, gz, 26) || !clearOfRoads(gx, gz, 22)) continue;
        const yaw = Math.atan2(gx - cx, gz - cz);
        const stand = grandstand(30, 8);
        b.add(stand.concrete, m.white, gx, y, gz, yaw);
        b.add(stand.seats, st.seats, gx, y, gz, yaw);
        b.add(stand.steel, st.scaffold, gx, y, gz, yaw);
        const mx = gx + Math.sin(yaw) * (stand.depth / 2);
        const mz = gz + Math.cos(yaw) * (stand.depth / 2);
        b.collideBox(mx, y + stand.height / 2, mz, 15, stand.height / 2, stand.depth / 2 + 0.3, yaw);
        foot(mx, mz, 32, stand.depth + 4, yaw);
        placed++;
      }
    }
    if (tyres.length) {
      const im = new THREE.InstancedMesh(tyreGeometry(), st.tyre, tyres.length);
      tyres.forEach((t, k) => im.setMatrixAt(k, t));
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
    }
    b.build(group);
  }

  // ---- secrets elsewhere on the island ----------------------------------------------------------------
  {
    const q = PLACES.quarry;
    secrets.push({ name: 'the quarry', x: q.x - 60, y: ground(q.x - 60, q.z + 30) + 1, z: q.z + 30 });
    const trail = road('summit-trail');
    if (trail) secrets.push({ name: 'the summit', x: trail.x[trail.n - 1]!, y: trail.y[trail.n - 1]! + 1, z: trail.z[trail.n - 1]! });
    const tunnel = road('tunnel');
    if (tunnel?.tunnel) {
      const i = Math.round((tunnel.tunnel[0] + tunnel.tunnel[1]) / 2);
      secrets.push({ name: 'the tunnel', x: tunnel.x[i]! + tunnel.leftX(i) * 2, y: tunnel.y[i]! + 1, z: tunnel.z[i]! + tunnel.leftZ(i) * 2 });
    }
    const f = PLACES.farm;
    secrets.push({ name: 'the farm', x: f.x, y: ground(f.x, f.z - 55) + 1, z: f.z - 55 });
    const a = PLACES.airfield;
    secrets.push({ name: 'the runway', x: a.x1 + 25, y: a.y + 1, z: a.z });
  }

  yard.build(group);
  return {
    group,
    spots,
    footprints,
    paved,
    pavements,
    secrets,
    update(seconds) {
      for (const mv of movers) mv(seconds);
    },
    view(camera) {
      yard.update(camera);
    },
  };
}
