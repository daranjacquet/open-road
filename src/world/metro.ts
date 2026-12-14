import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import { glowAtNight } from '../render/glow';
import { photo, tintedPhoto } from '../render/photo';
import { tiledBox } from './batch';
import { entranceMaps, letteringTexture, ribbedSheet } from './facades';
import { PLACES, WATER_LEVEL } from './layout';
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
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** A car's side, 14 m x 3.3 m: white body, a band of windows (seats and grab poles behind), two
 * pairs of sliding doors, the line's blue stripe, the car's number, grime along the skirt. */
function carSide(): THREE.CanvasTexture {
  return canvasTex(1024, 256, (g) => {
    g.fillStyle = '#eef1f3';
    g.fillRect(0, 0, 1024, 256);
    // Windows: dark glass, seat backs and poles inside, a sky reflection across the top.
    const win = (x: number, w: number): void => {
      g.fillStyle = '#1e2832';
      g.fillRect(x, 62, w, 92);
      g.fillStyle = '#3d5160';
      for (let k = x + 8; k < x + w - 14; k += 26) g.fillRect(k, 118, 18, 30);
      g.fillStyle = 'rgba(200,215,230,0.22)';
      g.fillRect(x, 62, w, 26);
      g.strokeStyle = '#9aa4ad';
      g.lineWidth = 3;
      g.strokeRect(x, 62, w, 92);
    };
    const doors = [210, 740];
    for (const x of [24, 330, 860]) win(x, x === 330 ? 340 : 140);
    for (const d of doors) {
      // A pair of doors, a window in each, the opening's dark seal round them.
      g.fillStyle = '#1b1f23';
      g.fillRect(d - 4, 40, 128, 210);
      for (const k of [0, 1]) {
        g.fillStyle = '#c9cfd4';
        g.fillRect(d + k * 61, 44, 59, 206);
        g.fillStyle = '#26323d';
        g.fillRect(d + k * 61 + 10, 62, 39, 100);
      }
      g.fillStyle = '#ff8a1a';
      g.fillRect(d + 54, 30, 16, 6);
    }
    // The stripe under the windows and a thin one over them.
    g.fillStyle = '#1f5fa8';
    g.fillRect(0, 166, 1024, 20);
    g.fillRect(0, 50, 1024, 5);
    for (const d of doors) {
      g.fillStyle = '#c9cfd4';
      g.fillRect(d, 166, 120, 20);
    }
    g.fillStyle = '#1f5fa8';
    g.font = 'bold 22px Helvetica, Arial, sans-serif';
    g.fillText('M  2 0 4', 380, 222);
    const grime = g.createLinearGradient(0, 200, 0, 256);
    grime.addColorStop(0, 'rgba(60,55,50,0)');
    grime.addColorStop(1, 'rgba(60,55,50,0.45)');
    g.fillStyle = grime;
    g.fillRect(0, 200, 1024, 56);
  });
}

/** A stair tower's glazing, 4 m a tile: mullions every metre, transoms every 2, the flights'
 * stringers rising behind the glass, the glass dark with a reflection. */
function stairGlazing(): THREE.CanvasTexture {
  return canvasTex(256, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#5f7787');
    grad.addColorStop(1, '#2a3640');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(30,35,40,0.8)';
    g.lineWidth = 7;
    for (const y0 of [128, 256]) {
      g.beginPath();
      g.moveTo(0, y0);
      g.lineTo(256, y0 - 128);
      g.stroke();
    }
    g.fillStyle = '#8d949b';
    for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 5, 256);
    for (let y = 0; y < 256; y += 128) g.fillRect(0, y, 256, 6);
  });
}

/** The driving cab's end, 2.9 m x 3.3 m: a wide windscreen, the destination in orange LEDs, head
 * and tail lights, the blue stripe; `gangway`: the inner end, a door through to the next car. */
function carEnd(gangway: boolean): THREE.CanvasTexture {
  return canvasTex(256, 288, (g) => {
    g.fillStyle = '#e8ecef';
    g.fillRect(0, 0, 256, 288);
    if (gangway) {
      g.fillStyle = '#2a2f34';
      g.fillRect(64, 20, 128, 268);
      g.fillStyle = '#9aa1a8';
      g.fillRect(80, 30, 96, 250);
      g.fillStyle = '#26323d';
      g.fillRect(96, 50, 64, 90);
      return;
    }
    g.fillStyle = '#121a22';
    g.fillRect(18, 40, 220, 120);
    g.fillStyle = 'rgba(190,210,230,0.2)';
    g.fillRect(18, 40, 220, 40);
    g.fillStyle = '#05070a';
    g.fillRect(48, 12, 160, 24);
    g.fillStyle = '#ffa63a';
    g.font = 'bold 18px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('LUNGOMARE', 128, 30);
    g.fillStyle = '#1f5fa8';
    g.fillRect(0, 188, 256, 22);
    for (const x of [30, 196]) {
      g.fillStyle = '#fff7e0';
      g.fillRect(x, 222, 30, 18);
      g.fillStyle = '#c4271c';
      g.fillRect(x + (x < 128 ? 34 : -16), 222, 12, 18);
    }
  });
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

  // Board-marked concrete (a photo, 4 m a tile: the sweeps' and boxes' UVs are in 4 m units).
  const concrete = new THREE.MeshStandardMaterial({ map: tintedPhoto('concrete_wall_003', '#c3bfb7'), normalMap: photo('concrete_wall_003', 'nor'), roughness: 0.9, side: THREE.DoubleSide });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ map: tintedPhoto('gravel_road', '#5b5650'), roughness: 0.95 });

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
  const pierAt: [number, number][] = [];
  const clear = (x: number, z: number): boolean => roads.every((r) => r.nearest(x, z).dist > r.def.width / 2 + 3);
  let last = -1e9;
  for (const f of line) {
    if (f.s - last < PIER || !clear(f.x, f.z)) continue;
    last = f.s;
    const foot = Math.min(ground(f.x, f.z), WATER_LEVEL + 0.5) - 2;
    const top = f.y - 1.1;
    const yaw = Math.atan2(f.tx, f.tz);
    pierAt.push([f.x, f.z]);
    // The column (its concrete at 4 m a tile round and up), the cap the deck sits on.
    const col = new THREE.CylinderGeometry(1, 1.1, top - foot, 14);
    const uv = col.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * 6.6) / 4, (uv.getY(i) * (top - foot)) / 4);
    keep(col.translate(f.x, (foot + top) / 2, f.z), concrete);
    keep(tiledBox(WIDTH - 1, 1.2, 2.4, 4).rotateY(yaw).translate(f.x, top - 0.6, f.z), concrete);
    solid(RAPIER.ColliderDesc.cylinder((top - foot) / 2, 1).setTranslation(f.x, (foot + top) / 2, f.z));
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
  // Station materials: paving slabs, the tactile strip, a ribbed blue roof, glass windscreens,
  // lights under the canopies (lit at night), the stair towers' glazing, signs.
  const paving = new THREE.MeshStandardMaterial({ map: tintedPhoto('stone_tiles_02', '#b9b6af'), normalMap: photo('stone_tiles_02', 'nor'), roughness: 0.8 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xe8b820, roughness: 0.7 });
  const sheet = ribbedSheet('#2f5d8a', 21);
  const roofMat = new THREE.MeshStandardMaterial({ map: sheet.map, normalMap: sheet.normalMap, roughness: 0.5, metalness: 0.35, side: THREE.DoubleSide });
  const screen = new THREE.MeshStandardMaterial({ color: 0xa8c0cc, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.28, depthWrite: false });
  const light = glowAtNight(new THREE.MeshStandardMaterial({ color: 0xf4f1e8, emissive: 0xfff1d0, roughness: 0.4 }), 0.2, 2.2);
  const blue = new THREE.MeshStandardMaterial({ color: 0x1f5fa8, roughness: 0.5 });
  const towerGlass = new THREE.MeshStandardMaterial({ map: stairGlazing(), roughness: 0.15, metalness: 0.4 });
  const ent = entranceMaps();
  const door = glowAtNight(new THREE.MeshStandardMaterial({ map: ent.map, roughnessMap: ent.roughnessMap, emissive: 0xffffff, emissiveMap: ent.glow, roughness: 1 }), 0.3, 1.2);
  const logo = new THREE.MeshStandardMaterial({ map: letteringTexture('M', '#ffffff', 128, 128), transparent: true, alphaTest: 0.4, roughness: 0.5 });
  // Each station named after what is nearest (the port, downtown, the beach, the marina).
  const names: [string, number, number][] = [
    ['PORTO', PLACES.port.x, PLACES.port.z],
    ['CENTRO', PLACES.downtown.x, PLACES.downtown.z],
    ['SPIAGGIA', PLACES.beach.x, PLACES.beach.z],
    ['MARINA', PLACES.marina.x, PLACES.marina.z],
  ];
  const signs = new Map<string, THREE.Material>();
  const platformLen = CARS * (CAR + GAP) + 6;
  const stops = [platformLen / 2 + 4, length / 2, length - platformLen / 2 - 4];
  const taken = new Set<string>();
  for (const s0 of stops) {
    const f = frameAt(s0);
    const yaw = Math.atan2(f.tx, f.tz);
    const at = (across: number, up: number, along: number): THREE.Vector3 =>
      new THREE.Vector3(f.x + f.tz * across + f.tx * along, f.y + up, f.z - f.tx * across + f.tz * along);
    /** A box (UVs at `tile` m), tilted `roll` across the line; a collider unless `collide` is off. */
    const box = (w: number, h: number, d: number, p: THREE.Vector3, mat: THREE.Material, collide = true, roll = 0, tile = 4): void => {
      keep(tiledBox(w, h, d, tile).rotateZ(roll).rotateY(yaw).translate(p.x, p.y, p.z), mat);
      if (collide) {
        solid(
          RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
            .setTranslation(p.x, p.y, p.z)
            .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }),
        );
      }
    };
    const name = names.filter(([n]) => !taken.has(n)).sort((a, b) => Math.hypot(a[1] - f.x, a[2] - f.z) - Math.hypot(b[1] - f.x, b[2] - f.z))[0]![0];
    taken.add(name);
    let sign = signs.get(name);
    if (!sign) signs.set(name, (sign = new THREE.MeshStandardMaterial({ map: letteringTexture(name, '#ffffff', 512, 96), transparent: true, alphaTest: 0.4, roughness: 0.5 })));
    const L = platformLen;
    for (const side of [-1, 1]) {
      // The platform beside the deck: concrete, paved on top, the yellow strip and a white line
      // along the edge by the train.
      box(3.6, 1.3, L, at(side * (hw + 1.8), 0.45, 0), concrete);
      box(3.5, 0.04, L, at(side * (hw + 1.85), 1.12, 0), paving, false, 0, 2);
      box(0.5, 0.05, L, at(side * (hw + 0.6), 1.125, 0), yellow, false);
      box(0.1, 0.05, L, at(side * (hw + 0.08), 1.125, 0), light, false);
      // The canopy: steel columns at the back of the platform, a beam reaching out over it, a
      // ribbed roof falling towards the track, lights along its underside.
      const back = hw + 3.25;
      const beams: number[] = [];
      for (let k = -L / 2 + 3; k <= L / 2 - 3 + 1e-6; k += (L - 6) / Math.round((L - 6) / 8)) beams.push(k);
      for (const k of beams) {
        box(0.3, 3.9, 0.3, at(side * back, 3.05, k), steel, false);
        box(5.4, 0.28, 0.2, at(side * (back - 2.5), 4.95, k), steel, false, side * 0.12);
      }
      box(5.8, 0.12, L, at(side * (back - 2.5), 5.18, 0), roofMat, false, side * 0.12);
      box(0.25, 0.25, L, at(side * back, 5.05, 0), steel, false);
      box(0.3, 0.06, L - 4, at(side * (hw + 1.6), 4.72, 0), light, false, side * 0.12);
      // The windscreen along the back (glass in a steel frame), short of the stair tower's end.
      const t0 = side > 0 ? -L / 2 + 1 : -L / 2 + 8;
      const t1 = side > 0 ? L / 2 - 8 : L / 2 - 1;
      box(0.04, 2, t1 - t0, at(side * (back + 0.1), 2.15, (t0 + t1) / 2), screen, false);
      for (const y0 of [1.15, 3.15]) box(0.08, 0.08, t1 - t0, at(side * (back + 0.1), y0, (t0 + t1) / 2), steel, false);
      // Benches between the columns, the station's name hanging under the roof at both ends.
      for (const k of [-L / 4, 0, L / 4]) {
        box(0.45, 0.06, 1.8, at(side * (back - 0.5), 1.55, k + 3), steel, false);
        box(0.06, 0.45, 1.8, at(side * (back - 0.25), 1.85, k + 3), steel, false);
        for (const e of [-0.8, 0.8]) box(0.4, 0.45, 0.06, at(side * (back - 0.45), 1.32, k + 3 + e), steel, false);
      }
      for (const k of [-L / 2 + 10, L / 2 - 10]) {
        box(0.06, 0.55, 2.8, at(side * (hw + 1.6), 4.15, k), blue, false);
        for (const face of [-1, 1]) {
          const p = at(side * (hw + 1.6) + face * 0.035, 4.15, k);
          keep(new THREE.PlaneGeometry(2.6, 0.48).rotateY(yaw + (face * Math.PI) / 2).translate(p.x, p.y, p.z), sign);
        }
      }
      // A stair tower down to the ground at one end of each platform: glazed in a steel frame
      // (the flights behind the glass), a concrete roof, the line's M on it, a door at the foot.
      const along = (L / 2 - 4) * side;
      const st = at(side * (hw + 5.6), 0, along);
      const gy = ground(st.x, st.z);
      const h = f.y + 1.1 - gy + 3.4;
      box(4, h, 6, new THREE.Vector3(st.x, gy + h / 2 - 1, st.z), towerGlass, true, 0, 4);
      box(4.6, 0.35, 6.6, new THREE.Vector3(st.x, gy + h - 0.8, st.z), concrete, false);
      const top = at(side * (hw + 7.65), 0, along);
      box(0.08, 1.2, 1.2, new THREE.Vector3(top.x, gy + h - 1.8, top.z), blue, false);
      const lp = at(side * (hw + 7.7), 0, along);
      keep(new THREE.PlaneGeometry(1, 1).rotateY(yaw + (side * Math.PI) / 2).translate(lp.x, gy + h - 1.8, lp.z), logo);
      const dp = at(side * (hw + 7.64), 0, along);
      keep(new THREE.BoxGeometry(0.06, 2.6, 2.2).rotateY(yaw).translate(dp.x, gy + 1.3, dp.z), door);
    }
  }

  for (const [mat, list] of parts) {
    const m = new THREE.Mesh(mergeGeometries(list)!, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // ---- the train: three cars shuttling from end to end, stopping at every station ----
  const side = new THREE.MeshStandardMaterial({ map: carSide(), roughness: 0.35, metalness: 0.25 });
  const cab = new THREE.MeshStandardMaterial({ map: carEnd(false), roughness: 0.35, metalness: 0.25 });
  const gangway = new THREE.MeshStandardMaterial({ map: carEnd(true), roughness: 0.4, metalness: 0.25 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xcfd4d8, roughness: 0.5, metalness: 0.3 });
  const chassis = new THREE.MeshStandardMaterial({ color: 0x26292c, roughness: 0.7, metalness: 0.4 });
  const carGeo = new THREE.BoxGeometry(2.9, 3.3, CAR);
  // Under each car: the underframe and two bogies with their wheels.
  const under = mergeGeometries([
    new THREE.BoxGeometry(2.5, 0.5, CAR - 4).translate(0, -1.85, 0),
    ...[-1, 1].map((e) => new THREE.BoxGeometry(2.3, 0.55, 2.8).translate(0, -1.95, e * (CAR / 2 - 2.6))),
    ...[-1, 1].flatMap((e) => [-0.9, 0.9].map((w) => new THREE.CylinderGeometry(0.42, 0.42, 1.6, 12).rotateZ(Math.PI / 2).translate(0, -1.98, e * (CAR / 2 - 2.6) + w))),
  ])!;
  // Faces: +x, -x (the sides), +y, -y, +z, -z (the ends). Car 0 is always at the +s end, car 2
  // at the -s end: their outer ends are the cabs.
  const cars: THREE.Mesh[] = [];
  for (let k = 0; k < CARS; k++) {
    const m = new THREE.Mesh(carGeo, [side, side, capMat, chassis, k === 0 ? cab : gangway, k === CARS - 1 ? cab : gangway]);
    m.castShadow = true;
    m.add(new THREE.Mesh(under, chassis));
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
    for (let k = 0; k < CARS; k++) {
      // Car k's middle, from the +s end back (the same order both ways: cabs at both ends).
      const sc = THREE.MathUtils.clamp(s + (trainLen / 2 - (k + 0.5) * (CAR + GAP)), CAR / 2, length - CAR / 2);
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
