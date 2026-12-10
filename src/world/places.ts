import * as THREE from 'three';
import { buildAirfield, type Airfield } from './airfield';
import { canvasTexture, gableRoof, rng, StaticBatch, tiledBox } from './batch';
import type { Heightmap } from './heightmap';
import { PLACES, WATER_LEVEL } from './layout';
import type { RoadLine } from './roadline';
import { ASPHALT, DIRT, type SurfaceMap } from './surface';
import type { Physics } from '../core/physics';
import { PAVE, type Pavement } from './terrain';
import { drawPhoto, photo } from '../render/photo';

export interface PlaceMaterials {
  plaster: THREE.MeshStandardMaterial;
  plaster2: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  slate: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  barn: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  paint: THREE.MeshStandardMaterial;
  rock: THREE.MeshStandardMaterial;
  dirt: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
}

/** A plaster wall tile: 4 m wide, 3 m tall (one floor), one window with shutters. */
function plasterTexture(base: string): THREE.CanvasTexture {
  return canvasTexture(128, 96, (g) => {
    drawPhoto(g, 'white_plaster_rough_01', 0, 0, 128, 96, base, 2, 2);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`;
      g.fillRect(Math.random() * 128, Math.random() * 96, 2, 2);
    }
    g.fillStyle = '#5b4632';
    g.fillRect(34, 26, 12, 46);
    g.fillRect(82, 26, 12, 46);
    g.fillStyle = '#f2efe6';
    g.fillRect(46, 24, 36, 50);
    g.fillStyle = '#2d3b47';
    g.fillRect(49, 27, 30, 44);
    g.fillStyle = '#f2efe6';
    g.fillRect(63, 27, 2, 44);
    g.fillRect(49, 47, 30, 2);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 92, 128, 4);
  });
}

function stripes(base: string, line: string, h: number, every: number): THREE.CanvasTexture {
  return canvasTexture(64, 64, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = line;
    for (let y = 0; y < 64; y += every) g.fillRect(0, y, 64, h);
    for (let i = 0; i < 200; i++) {
      g.fillStyle = `rgba(0,0,0,${Math.random() * 0.08})`;
      g.fillRect(Math.random() * 64, Math.random() * 64, 2, 2);
    }
  });
}

export function placeMaterials(asphaltMap: THREE.Texture): PlaceMaterials {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.85, ...o });
  const asphalt = asphaltMap.clone();
  asphalt.needsUpdate = true;
  asphalt.repeat.set(1 / 6, 1 / 6);
  return {
    plaster: std({ map: plasterTexture('#e6dcc8') }),
    plaster2: std({ map: plasterTexture('#e9cfae') }),
    roof: std({ map: photo('clay_roof_tiles_02', 'diff'), normalMap: photo('clay_roof_tiles_02', 'nor') }),
    slate: std({ map: photo('roof_slates_02', 'diff'), normalMap: photo('roof_slates_02', 'nor') }),
    stone: std({ map: photo('rustic_stone_wall', 'diff'), normalMap: photo('rustic_stone_wall', 'nor') }),
    wood: std({ map: stripes('#7a5634', '#5e4027', 2, 9) }),
    barn: std({ map: stripes('#8e2b20', '#6e2018', 2, 7) }),
    metal: std({ map: stripes('#a9adb2', '#8d9196', 3, 6), metalness: 0.5, roughness: 0.5 }),
    white: std({ color: 0xf1f1ee }),
    concrete: std({ color: 0x9f9d97, roughness: 0.9 }),
    glass: std({ color: 0x1d2a35, roughness: 0.08, metalness: 0.4 }),
    asphalt: std({ map: asphalt, color: 0x8f9298, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2 }),
    paint: std({ color: 0xf2f2ee, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4 }),
    rock: std({ color: 0x77736c, roughness: 0.95, flatShading: true }),
    dirt: std({ color: 0x6b5238, roughness: 1, flatShading: true }),
    accent: std({ color: 0xd8261c, roughness: 0.6 }),
  };
}

/**
 * A decal that follows the ground (2 m grid, `lift` above it): forecourts, squares and car parks
 * next to roads, where the ground is not quite flat.
 */
export function groundDecal(b: StaticBatch, hm: Heightmap, mat: THREE.Material, x: number, z: number, w: number, d: number, yaw = 0, lift = 0.03): void {
  const g = new THREE.PlaneGeometry(w, d, Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(d / 2))).rotateX(-Math.PI / 2).rotateY(yaw);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) + x;
    const pz = pos.getZ(i) + z;
    pos.setXYZ(i, px, hm.heightAt(px, pz) + lift, pz);
    uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
  }
  g.computeVertexNormals();
  b.add(g, mat, 0, 0, 0, 0, 0, 0, false);
}

/** A house with a pitched roof: footprint w (along its front) x d, walls h; front faces yaw. */
export function house(b: StaticBatch, m: PlaceMaterials, x: number, y: number, z: number, w: number, d: number, h: number, yaw: number, wall: THREE.Material, roof: THREE.Material): void {
  b.add(tiledBox(w, h, d, 4, 3), wall, x, y + h / 2, z, yaw);
  b.collideBox(x, y + h / 2, z, w / 2, h / 2, d / 2, yaw);
  // Ridge parallel to the front.
  b.add(gableRoof(d, w, Math.min(3.2, d * 0.38)), roof, x, y + h, z, yaw + Math.PI / 2);
  // Front door.
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  b.add(new THREE.BoxGeometry(1.1, 2.1, 0.1), m.wood, x + s * (d / 2 + 0.02), y + 1.05, z + c * (d / 2 + 0.02), yaw, 0, 0, false);
}

export interface Places {
  group: THREE.Group;
  /** Teleport targets: name, position on the ground, heading. */
  spots: { name: string; x: number; y: number; z: number; yaw: number }[];
  /** Forecourts and car parks the terrain paints. */
  pavements: Pavement[];
  /** Airfield parking stands for parked aircraft. */
  stands: Airfield['stands'];
  /** The villages' houses and barns (corners), for the map. */
  footprints: [number, number][][];
  /** Per frame, with the camera position (the PAPI lights). */
  update(camera: THREE.Vector3): void;
}

/** Mountain village, fishing harbour, petrol station, airport, farm, quarry, touge summit. */
export function buildPlaces(physics: Physics, hm: Heightmap, roads: RoadLine[], surface: SurfaceMap, m: PlaceMaterials): Places {
  const group = new THREE.Group();
  group.name = 'places';
  const spots: Places['spots'] = [];
  const pavements: Pavement[] = [];
  const footprints: Places['footprints'] = [];
  const road = (id: string): RoadLine => roads.find((r) => r.def.id === id)!;
  const ground = (x: number, z: number): number => hm.heightAt(x, z);
  const rand = rng(77);
  /** Clear of every road (asphalt, verge and `margin` more) within `radius` of (x, z). */
  const clearOfRoads = (x: number, z: number, radius: number, margin = 2): boolean =>
    roads.every((r) => r.nearest(x, z).dist > r.def.width / 2 + 1.6 + margin + radius);
  /** Height range of the ground under a w x d footprint turned by yaw (corners and middle). */
  const unevenness = (x: number, z: number, w: number, d: number, yaw: number): { lo: number; range: number } => {
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    let lo = Infinity;
    let hi = -Infinity;
    for (const [a, e] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const ax = (a * w) / 2;
      const ez = (e * d) / 2;
      const h = ground(x + ax * c + ez * sn, z - ax * sn + ez * c);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    return { lo, range: hi - lo };
  };

  // ---- village: houses on both sides of the lake road, a church on a little square ----
  {
    const b = new StaticBatch(physics);
    const lake = road('touge');
    const v = PLACES.mountainVillage;
    // The church: the first spot round the village clear of the roads and level enough.
    let church = { x: v.x - 34, z: v.z + 6 };
    search: for (const r of [45, 60, 75, 90]) {
      for (let a = 0; a < 16; a++) {
        const cx = v.x + Math.cos((a / 16) * Math.PI * 2) * r;
        const cz = v.z + Math.sin((a / 16) * Math.PI * 2) * r;
        if (clearOfRoads(cx, cz, 14, 6) && unevenness(cx, cz, 14, 26, 0).range < 2.5) {
          church = { x: cx, z: cz };
          break search;
        }
      }
    }
    let lastS = -1e9;
    for (let i = 0; i < lake.n; i++) {
      const s = i * lake.ds;
      if (Math.hypot(lake.x[i]! - v.x, lake.z[i]! - v.z) > 150 || s - lastS < 19) continue;
      lastS = s;
      for (const side of [1, -1]) {
        if (rand() < 0.15) continue;
        const w = 8 + rand() * 4;
        const d = 7.5 + rand() * 3;
        const off = 11 + d / 2 + rand() * 2;
        const x = lake.x[i]! + lake.leftX(i) * off * side;
        const z = lake.z[i]! + lake.leftZ(i) * off * side;
        if (Math.hypot(x - church.x, z - church.z) < 30) continue;
        // Facing the road.
        const yaw = Math.atan2(-lake.leftX(i) * side, -lake.leftZ(i) * side);
        // Never on a road (this one's other side, a junction, a hairpin's other leg), never
        // straddling a slope: its floor would float on one side or sink into the hill.
        if (!clearOfRoads(x, z, Math.hypot(w, d) / 2)) continue;
        const under = unevenness(x, z, w, d, yaw);
        if (under.range > 1.6) continue;
        const h = rand() < 0.5 ? 5.6 : 8.4;
        house(b, m, x, under.lo - 0.2, z, w, d, h, yaw, rand() < 0.5 ? m.plaster : m.plaster2, rand() < 0.75 ? m.roof : m.slate);
      }
    }
    // Church: nave, bell tower, spire, and the square in front.
    const cy = unevenness(church.x, church.z, 11, 26, 0).lo - 0.3;
    b.add(tiledBox(11, 9, 22, 4, 3), m.stone, church.x, cy + 4.5, church.z);
    b.collideBox(church.x, cy + 4.5, church.z, 5.5, 4.5, 11);
    b.add(gableRoof(11, 22, 4.5), m.slate, church.x, cy + 9, church.z);
    b.box(church.x, cy + 11, church.z + 12.5, 5, 22, 5, m.stone, 0, 3);
    b.add(new THREE.ConeGeometry(3.7, 9, 4).rotateY(Math.PI / 4), m.slate, church.x, cy + 26.5, church.z + 12.5);
    // The square in front of the church, towards the road (stopping short of its verge).
    {
      const k = lake.nearest(church.x, church.z);
      const ux = (lake.x[k.i]! - church.x) / (k.dist || 1);
      const uz = (lake.z[k.i]! - church.z) / (k.dist || 1);
      const len = Math.min(30, k.dist - (lake.def.width / 2 + 1.6) - 7);
      if (len > 6) pavements.push({ x: church.x + ux * (7 + len / 2), z: church.z + uz * (7 + len / 2), hw: 12, hd: len / 2, yaw: Math.atan2(ux, uz), kind: PAVE.slabs });
    }
    spots.push({ name: 'Mountain village', x: lake.x[lake.nearest(v.x, v.z).i]!, y: cy, z: lake.z[lake.nearest(v.x, v.z).i]!, yaw: Math.PI });
    b.build(group);
  }

  /**
   * A village round a church on its square: lanes out of the square (one to the nearest road), houses
   * along them where the ground is level enough and clear of the roads; barns further out on a farm.
   */
  // Villages: their streets are roads of their own (layout.ts); the church stands on a corner of
  // the square where the first two cross, houses line the streets on both sides, facing them, and
  // barns stand further out in a farming village.
  const village = (name: string, ids: string[], reach: number, farming: boolean, seed: number): void => {
    const streets = ids.map((id) => roads.find((rd) => rd.def.id === id)).filter((rd): rd is RoadLine => rd !== undefined);
    const [main, cross] = streets;
    if (!main) return;
    const b = new StaticBatch(physics);
    const r = rng(seed);
    // The square: where the cross street crosses the high street.
    const at = cross?.crossings.find((c) => c.other === main);
    const mi = at ? at.k : main.n >> 1;
    const cx = main.x[mi]!;
    const cz = main.z[mi]!;
    const placed: [number, number, number][] = [];
    const free = (x: number, z: number, rad: number): boolean => placed.every(([px, pz, pr]) => Math.hypot(px - x, pz - z) > pr + rad + 2.5);
    // The church: on the most level corner of the square, its nave along the high street.
    const along = Math.atan2(main.tx[mi]!, main.tz[mi]!);
    let church: { x: number; z: number; range: number } | null = null;
    for (const sa of [1, -1]) {
      for (const sl of [1, -1]) {
        const off = main.def.width / 2 + 15;
        const x = cx + main.tx[mi]! * 26 * sa + main.leftX(mi) * off * sl;
        const z = cz + main.tz[mi]! * 26 * sa + main.leftZ(mi) * off * sl;
        if (!clearOfRoads(x, z, 8, 1) || ground(x, z) < WATER_LEVEL + 2) continue;
        const range = unevenness(x, z, 14, 30, along).range;
        if (range < 4 && (!church || range < church.range)) church = { x, z, range };
      }
    }
    if (church) {
      const cy = unevenness(church.x, church.z, 11, 26, along).lo - 0.3;
      const sn = Math.sin(along);
      const c = Math.cos(along);
      // A paved forecourt between the church and the street.
      pavements.push({ x: church.x, z: church.z, hw: 9, hd: 16, yaw: along, kind: PAVE.slabs });
      b.add(tiledBox(11, 9, 22, 4, 3), m.stone, church.x, cy + 4.5, church.z, along);
      b.collideBox(church.x, cy + 4.5, church.z, 5.5, 4.5, 11, along);
      b.add(gableRoof(11, 22, 4.5), m.slate, church.x, cy + 9, church.z, along);
      // The tower at the end nearer the square.
      const tx = church.x + sn * 12.5 * Math.sign((cx - church.x) * sn + (cz - church.z) * c || 1);
      const tz = church.z + c * 12.5 * Math.sign((cx - church.x) * sn + (cz - church.z) * c || 1);
      b.box(tx, cy + 11, tz, 5, 22, 5, m.stone, along, 3);
      b.add(new THREE.ConeGeometry(3.7, 9, 4).rotateY(Math.PI / 4 + along), m.slate, tx, cy + 26.5, tz);
      placed.push([church.x, church.z, 17]);
      footprints.push(([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([p, q]) => [church.x + (p * 11 * c + q * 22 * sn) / 2, church.z + (-p * 11 * sn + q * 22 * c) / 2]));
    }
    for (const street of streets) {
      const hw = street.def.width / 2;
      const step = Math.max(1, Math.round(15 / street.ds));
      for (let i = 0; i < street.n; i += step) {
        const x = street.x[i]!;
        const z = street.z[i]!;
        const t = Math.hypot(x - cx, z - cz);
        if (t > reach || t < 16) continue;
        for (const side of [1, -1]) {
          if (r() < 0.15) continue;
          const barn = farming && t > reach * 0.55 && r() < 0.4;
          const w = barn ? 12 + r() * 4 : 8 + r() * 4;
          const d = barn ? 16 + r() * 4 : 7.5 + r() * 3;
          const off = hw + 3 + d / 2 + r() * 1.5 + (barn ? 4 : 0);
          const hx = x + street.leftX(i) * off * side;
          const hz = z + street.leftZ(i) * off * side;
          const size = Math.hypot(w, d) / 2;
          if (!clearOfRoads(hx, hz, size * 0.8, 1) || !free(hx, hz, size)) continue;
          // Facing the street.
          const yaw = Math.atan2(x - hx, z - hz);
          const under = unevenness(hx, hz, w, d, yaw);
          if (under.range > 1.8 || under.lo < WATER_LEVEL + 1.2) continue;
          placed.push([hx, hz, size]);
          const c = Math.cos(yaw);
          const sn = Math.sin(yaw);
          footprints.push(([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([p, q]) => [hx + (p * w * c + q * d * sn) / 2, hz + (-p * w * sn + q * d * c) / 2]));
          if (barn) {
            const h = 7;
            b.add(tiledBox(w, h, d, 3, 2), m.barn, hx, under.lo - 0.2 + h / 2, hz, yaw);
            b.collideBox(hx, under.lo - 0.2 + h / 2, hz, w / 2, h / 2, d / 2, yaw);
            b.add(gableRoof(w, d, 4.5, 0.6), m.slate, hx, under.lo - 0.2 + h, hz, yaw);
          } else {
            const h = r() < 0.55 ? 5.6 : 8.4;
            const wall = farming ? (r() < 0.5 ? m.plaster2 : m.stone) : r() < 0.6 ? m.plaster : m.white;
            house(b, m, hx, under.lo - 0.2, hz, w, d, h, yaw, wall, farming || r() < 0.6 ? m.roof : m.slate);
          }
        }
      }
    }
    // Arriving on the high street, short of the square.
    spots.push({ name, ...main.at(Math.max(0, mi - Math.round(35 / main.ds)) * main.ds) });
    b.build(group);
  };
  village('Fishing village', ['fishing-high-street', 'fishing-cross-street'], 125, false, 31);
  village('Farming village', ['farming-village', 'farming-lane', 'farm-track'], 135, true, 47);
  village('Castelvecchio', ['castelvecchio-street', 'castelvecchio-lane'], 125, false, 53);
  village('Pineta', ['pineta-street', 'pineta-lane'], 125, false, 59);

  // ---- harbour: a wooden jetty out into the lake (drivable), moored boats ----
  {
    const b = new StaticBatch(physics);
    const h = PLACES.fishingVillage;
    const dx = PLACES.harbour.x - h.x;
    const dz = PLACES.harbour.z - h.z;
    const l = Math.hypot(dx, dz);
    const ux = dx / l;
    const uz = dz / l;
    // Walk towards the sea until the shore.
    let sx = h.x;
    let sz = h.z;
    for (let k = 0; k < 200 && ground(sx, sz) > WATER_LEVEL + 0.4; k++) {
      sx += ux * 2;
      sz += uz * 2;
    }
    const yaw = Math.atan2(ux, uz);
    const len = 52;
    const deckY = WATER_LEVEL + 1.0;
    const cx = sx + ux * (len / 2 - 8);
    const cz = sz + uz * (len / 2 - 8);
    b.add(tiledBox(5, 0.4, len, 2), m.wood, cx, deckY - 0.2, cz, yaw);
    b.collideBox(cx, deckY - 0.2, cz, 2.5, 0.2, len / 2, yaw);
    for (let k = -len / 2 + 2; k <= len / 2; k += 6) {
      for (const side of [-1, 1]) {
        const px = cx + ux * k + uz * side * 2.2;
        const pz = cz + uz * k - ux * side * 2.2;
        b.add(new THREE.CylinderGeometry(0.18, 0.18, 4, 6), m.wood, px, deckY - 2.2, pz);
      }
    }
    // Boats moored alongside.
    for (let k = 0; k < 3; k++) {
      const along = 6 + k * 14;
      const side = k % 2 ? 1 : -1;
      const bx = sx + ux * along + uz * side * 6;
      const bz = sz + uz * along - ux * side * 6;
      b.box(bx, WATER_LEVEL + 0.35, bz, 2.4, 1.0, 7, m.white, yaw);
      b.add(new THREE.BoxGeometry(1.8, 1.1, 2.6), k === 1 ? m.accent : m.wood, bx, WATER_LEVEL + 1.4, bz - uz * 0.5, yaw);
    }
    spots.push({ name: 'Fishing harbour', x: sx - ux * 10, y: ground(sx - ux * 10, sz - uz * 10), z: sz - uz * 10, yaw });
    b.build(group);
  }

  // ---- petrol station on the stunt park road ----
  {
    const b = new StaticBatch(physics);
    const p = { x: 1885, z: 128 };
    const y = ground(p.x, p.z);
    // Forecourt from the shop to the road's verge (never over the road).
    const east = road('stunt');
    const k = east.nearest(p.x, p.z).i;
    const edge = east.z[k]! - (east.def.width / 2 + 1.6);
    const back = p.z - 17;
    pavements.push({ x: p.x, z: (back + edge) / 2, hw: 33, hd: (edge - back) / 2, kind: PAVE.asphalt });
    surface.fillRect(p.x - 33, back, p.x + 33, edge, ASPHALT);
    // Canopy on four pillars, two pump islands.
    b.add(new THREE.BoxGeometry(22, 0.7, 12), m.white, p.x, y + 5.6, p.z);
    b.add(new THREE.BoxGeometry(22.1, 0.55, 12.1), m.accent, p.x, y + 5.67, p.z, 0, 0, 0, false);
    for (const [ox, oz] of [[-8, -4], [8, -4], [-8, 4], [8, 4]] as const) {
      b.box(p.x + ox, y + 2.7, p.z + oz, 0.45, 5.4, 0.45, m.white);
    }
    for (const ox of [-4, 4]) {
      b.box(p.x + ox, y + 0.1, p.z, 1.4, 0.2, 7, m.concrete, 0, 0, false);
      for (const oz of [-1.8, 1.8]) b.box(p.x + ox, y + 0.95, p.z + oz, 0.7, 1.7, 1.0, m.accent);
    }
    // Shop at the back, price sign at the road.
    b.add(tiledBox(16, 4.2, 9, 4, 3), m.plaster, p.x + 4, y + 2.1, p.z - 13);
    b.collideBox(p.x + 4, y + 2.1, p.z - 13, 8, 2.1, 4.5);
    b.add(new THREE.BoxGeometry(16.4, 0.5, 9.4), m.accent, p.x + 4, y + 4.3, p.z - 13, 0, 0, 0, false);
    b.add(new THREE.BoxGeometry(6, 2.4, 0.1), m.glass, p.x + 4, y + 1.5, p.z - 8.45, 0, 0, 0, false);
    b.box(p.x - 26, y + 3.5, p.z + 9, 0.4, 7, 0.4, m.metal);
    b.add(new THREE.BoxGeometry(2.6, 2.2, 0.4), m.accent, p.x - 26, y + 6.6, p.z + 9);
    spots.push({ name: 'Petrol station', x: p.x - 14, y, z: p.z, yaw: Math.PI / 2 });
    b.build(group);
  }

  // ---- airfield: runway 09/27 with its markings and lights, taxiway, apron, hangars, tower ----
  const airfield = buildAirfield(physics, surface, m);
  group.add(airfield.group);
  spots.push(...airfield.spots);

  // ---- farm: barn, farmhouse, silos, hay bales ----
  {
    const b = new StaticBatch(physics);
    const f = PLACES.farm;
    const y = ground(f.x, f.z);
    b.add(tiledBox(14, 8, 24, 3, 2), m.barn, f.x - 18, y + 4, f.z);
    b.collideBox(f.x - 18, y + 4, f.z, 7, 4, 12);
    b.add(gableRoof(14, 24, 5.5, 0.6), m.slate, f.x - 18, y + 8, f.z);
    house(b, m, f.x + 20, y, f.z + 10, 11, 9, 6, Math.PI, m.plaster2, m.roof);
    for (const k of [0, 1]) {
      const sx = f.x - 2 + k * 8;
      const sz = f.z - 22;
      b.add(new THREE.CylinderGeometry(3.2, 3.2, 14, 16), m.metal, sx, y + 7, sz);
      b.add(new THREE.ConeGeometry(3.4, 2.4, 16), m.metal, sx, y + 15.2, sz);
      b.collideCylinder(sx, y + 7, sz, 7, 3.2);
    }
    for (let k = 0; k < 8; k++) {
      const hx = f.x + 4 + (k % 4) * 2.1;
      const hz = f.z + 22 + Math.floor(k / 4) * 2.4;
      b.add(new THREE.CylinderGeometry(0.85, 0.85, 1.4, 12).rotateZ(Math.PI / 2), m.wood, hx, y + 0.85, hz);
    }
    b.collideBox(f.x + 7.2, y + 0.85, f.z + 23.2, 4.4, 0.85, 2.4);
    surface.fillDisc(f.x, f.z, 45, DIRT);
    spots.push({ name: 'Farm', x: f.x + 5, y, z: f.z + 45, yaw: Math.PI });
    b.build(group);
  }

  // ---- quarry: a dirt pit with jumps, mounds, rocks and a crusher ----
  {
    const b = new StaticBatch(physics);
    const q = PLACES.quarry;
    const y = ground(q.x, q.z);
    surface.fillDisc(q.x, q.z, 160, DIRT);
    // Jump ramps (tilted slabs), each with a landing mound.
    for (const [ox, oz, yaw] of [[-40, 10, 0.3], [30, -35, 2.2], [10, 50, -1.1]] as const) {
      const x = q.x + ox;
      const z = q.z + oz;
      const pitch = -0.24;
      b.add(new THREE.BoxGeometry(7, 0.5, 11), m.dirt, x, y + 1.15, z, yaw, pitch);
      b.collideBox(x, y + 1.15, z, 3.5, 0.25, 5.5, yaw, pitch);
    }
    for (const [ox, oz, r, hh] of [[-10, -10, 9, 3], [45, 25, 12, 4], [-55, -45, 10, 3.5]] as const) {
      const g = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(r, hh, r);
      b.add(g, m.dirt, q.x + ox, y - 0.2, q.z + oz);
      const pts = g.getAttribute('position').array as Float32Array;
      const moved = new Float32Array(pts.length);
      for (let i = 0; i < pts.length; i += 3) {
        moved[i] = pts[i]! + q.x + ox;
        moved[i + 1] = pts[i + 1]! + y - 0.2;
        moved[i + 2] = pts[i + 2]! + q.z + oz;
      }
      const { RAPIER, world } = physics;
      const desc = RAPIER.ColliderDesc.convexHull(moved);
      if (desc) world.createCollider(desc, b.body);
    }
    for (let k = 0; k < 14; k++) {
      const a = rand() * Math.PI * 2;
      const d = 60 + rand() * 45;
      const s = 1 + rand() * 2.2;
      const x = q.x + Math.cos(a) * d;
      const z = q.z + Math.sin(a) * d;
      b.add(new THREE.IcosahedronGeometry(s, 0), m.rock, x, ground(x, z) + s * 0.4, z, rand() * 3, rand());
      b.collideCylinder(x, ground(x, z) + s * 0.4, z, s * 0.6, s * 0.75);
    }
    // Crusher and conveyor.
    b.box(q.x + 70, y + 5, q.z + 55, 10, 10, 8, m.metal, 0.6, 2);
    b.add(new THREE.BoxGeometry(1.4, 0.5, 30), m.metal, q.x + 82, y + 9, q.z + 70, 0.6, -0.42);
    b.add(new THREE.ConeGeometry(9, 7, 12), m.dirt, q.x + 92, y + 3.4, q.z + 84);
    b.collideCylinder(q.x + 92, y + 2.5, q.z + 84, 2.5, 6);
    spots.push({ name: 'Quarry', x: q.x, y, z: q.z - 70, yaw: 0 });
    b.build(group);
  }

  // ---- summit viewpoint on the pass: car park, parapet, chalet ----
  // A terrace at the road's own height on its crest (the hillside drops steeply there, so a car
  // park laid on the ground would tilt): strips that follow the road's profile, stone down to the
  // slope, a parapet along the edge.
  {
    const b = new StaticBatch(physics);
    const pass = road('touge');
    const v = PLACES.pass;
    // The crest: the road's highest point within 600 m of the pass.
    const i0 = pass.nearest(v.x, v.z).i;
    let i = i0;
    for (let k = Math.max(0, i0 - 300); k < Math.min(pass.n, i0 + 300); k++) if (pass.y[k]! > pass.y[i]!) i = k;
    const yaw = Math.atan2(pass.tx[i]!, pass.tz[i]!);
    const y = pass.y[i]!;
    // On the side where the ground falls away (the view), the chalet on the other.
    const fall = (sd: number): number => {
      let sum = 0;
      for (let d = 8; d <= 24; d += 4) sum += ground(pass.x[i]! + pass.leftX(i) * d * sd, pass.z[i]! + pass.leftZ(i) * d * sd) - y;
      return sum;
    };
    const side = fall(1) < fall(-1) ? 1 : -1;
    const inner = pass.def.width / 2 + 0.4;
    const depth = 16;
    const half = Math.round(13 / pass.ds);
    // The terrace runs on past the car park to carry the chalet.
    const ext = Math.round(16 / pass.ds);
    let chaletFloor = Infinity;
    for (let j = i - half; j <= i + half + ext; j++) {
      const lx = pass.leftX(j) * side;
      const lz = pass.leftZ(j) * side;
      const sy = Math.atan2(pass.tx[j]!, pass.tz[j]!);
      const top = pass.y[j]! - 0.02;
      if (j > i + half) chaletFloor = Math.min(chaletFloor, top);
      const len = pass.ds + 0.4;
      const cx = pass.x[j]! + lx * (inner + depth / 2);
      const cz = pass.z[j]! + lz * (inner + depth / 2);
      let lo = top - 1;
      for (let d = inner; d <= inner + depth + 0.6; d += 2) lo = Math.min(lo, ground(pass.x[j]! + lx * d, pass.z[j]! + lz * d) - 0.6);
      // Stone down to the slope, asphalt on top (one collider for both).
      b.box(cx, (top - 0.1 + lo) / 2, cz, depth, top - 0.1 - lo, len, m.stone, sy, 2, false);
      b.box(cx, top - 0.05, cz, depth, 0.1, len, m.asphalt, sy, 0, false);
      b.collideBox(cx, (top + lo) / 2, cz, depth / 2, (top - lo) / 2, len / 2, sy);
      // The parapet on the edge.
      const ex = pass.x[j]! + lx * (inner + depth + 0.3);
      const ez = pass.z[j]! + lz * (inner + depth + 0.3);
      b.box(ex, top + 0.45, ez, 0.6, 0.9, len, m.stone, sy, 1);
      // Bays: lines square to the road, every 3.5 m, along the parapet side.
      if ((j - i) % Math.round(3.5 / pass.ds) === 0 && Math.abs(j - i) < half) {
        const bx = pass.x[j]! + lx * (inner + depth - 2.6);
        const bz = pass.z[j]! + lz * (inner + depth - 2.6);
        b.box(bx, top + 0.006, bz, 5, 0.01, 0.15, m.paint, sy, 0, false);
      }
    }
    {
      // On the map, and kept clear of trees.
      const ax = pass.leftX(i) * side;
      const az = pass.leftZ(i) * side;
      const l = (half + 1) * pass.ds;
      const l2 = (half + ext + 1) * pass.ds;
      footprints.push(([[inner, -l], [inner + depth + 0.6, -l], [inner + depth + 0.6, l2], [inner, l2]] as const).map(([d, t]) => [pass.x[i]! + ax * d + pass.tx[i]! * t, pass.z[i]! + az * d + pass.tz[i]! * t]));
    }
    surface.fillRect(pass.x[i]! + pass.leftX(i) * side * (inner + depth / 2) - 15, pass.z[i]! + pass.leftZ(i) * side * (inner + depth / 2) - 15, pass.x[i]! + pass.leftX(i) * side * (inner + depth / 2) + 15, pass.z[i]! + pass.leftZ(i) * side * (inner + depth / 2) + 15, ASPHALT);
    // A telescope at the parapet.
    const tx = pass.x[i]! + pass.leftX(i) * side * (inner + depth - 0.9);
    const tz = pass.z[i]! + pass.leftZ(i) * side * (inner + depth - 0.9);
    b.box(tx, y + 0.6, tz, 0.15, 1.2, 0.15, m.metal);
    b.add(new THREE.CylinderGeometry(0.15, 0.2, 0.8, 8).rotateX(-0.6), m.metal, tx, y + 1.3, tz, Math.atan2(pass.leftX(i) * side, pass.leftZ(i) * side));
    // The chalet on the end of the terrace, facing the road.
    {
      const j = Math.min(pass.n - 1, i + half + Math.round(ext / 2));
      const hx = pass.x[j]! + pass.leftX(j) * side * (inner + depth / 2 + 1);
      const hz = pass.z[j]! + pass.leftZ(j) * side * (inner + depth / 2 + 1);
      house(b, m, hx, chaletFloor - 0.05, hz, 12, 9, 5, Math.atan2(-pass.leftX(j) * side, -pass.leftZ(j) * side), m.wood, m.slate);
    }
    spots.push({ name: 'Touge summit', x: pass.x[i]!, y, z: pass.z[i]!, yaw });
    b.build(group);
  }

  return { group, spots, pavements, stands: airfield.stands, footprints, update: airfield.update };
}
