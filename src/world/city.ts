import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glowAtNight, windowGlow } from '../render/glow';
import { photo, tintedPhoto } from '../render/photo';
import { GROUP, groups, type Physics } from '../core/physics';
import { isCityStreet, type CityPlan, type Lot } from './cityplan';
import { buildCarPark, buildPlaza } from './cityextras';
import { Furniture, local } from './furniture';
import { buildMetro } from './metro';
import type { Heightmap } from './heightmap';
import type { RoadLine } from './roadline';
import { cellTop, lampHead } from './roads';
import { rect, Skyscrapers, twinTower, type Band, type Poly, type TowerSpec } from './skyscrapers';
import { ASPHALT, type SurfaceMap } from './surface';
import { acUnitTextures, awningTexture, entranceMaps, facadeMaps, houseDoorTexture, houseMaps, railingTexture, ribbedSheet, serviceDoorTexture, shedMaps, shopMaps, tankStavesTexture } from './facades';

/** Deterministic random numbers (the city is the same on every load). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

type Facade = 'glass' | 'office' | 'brick' | 'concrete';
/** One texture tile = 4 windows x 4 floors = 16 m x 14 m. */
const TILE_W = 16;
const TILE_H = 14;


/** High-rises from this height (m) can come down, like the twin towers and the landmark. */
const TOWER_H = 60;

/**
 * Facade of the twin towers: narrow slit windows between closely set aluminium-clad columns, one
 * every metre, and a faint floor line (one tile = 16 m x 14 m, like the city's facades).
 */
function twinFacadeTexture(): THREE.CanvasTexture {
  const r = rng(77);
  return canvasTex(256, 224, (g) => {
    g.fillStyle = '#c9cdd1';
    g.fillRect(0, 0, 256, 224);
    for (let fy = 0; fy < 4; fy++) {
      for (let wx = 0; wx < 16; wx++) {
        const v = 40 + r() * 35;
        g.fillStyle = `rgb(${v},${v * 1.05},${v * 1.15})`;
        g.fillRect(wx * 16 + 5, fy * 56 + 4, 6, 46);
      }
    }
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (let wx = 0; wx < 16; wx++) g.fillRect(wx * 16, 0, 2, 224);
    g.fillStyle = 'rgba(0,0,0,0.12)';
    for (let fy = 0; fy < 4; fy++) g.fillRect(0, fy * 56 + 52, 256, 3);
  });
}

/** Height of the shop storey at the foot of low and mid-rise buildings (m). */
const SHOP_H = 4.5;

type Foot = Pick<Lot, 'x' | 'z' | 'ux' | 'uz' | 'hx' | 'hz'>;

/** Walls, roofs and gables of buildings turned any way, merged per material. */
class Mesher {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  quad(p: number[][], n: number[], uv: number[]): void {
    const base = this.pos.length / 3;
    for (const v of p) this.pos.push(v[0]!, v[1]!, v[2]!);
    for (let k = 0; k < 4; k++) this.nor.push(n[0]!, n[1]!, n[2]!);
    this.uv.push(...uv);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Four walls from `y0` to `y1`, UVs in texture tiles (`tw` x `th` m) so windows keep their size. */
  walls(f: Foot, y0: number, y1: number, tw: number, th: number, v0 = 0, inset = 0, u0 = 0): void {
    const vx = -f.uz;
    const vz = f.ux;
    const hx = f.hx - inset;
    const hz = f.hz - inset;
    const v1 = v0 + (y1 - y0) / th;
    for (const [nx, nz, d, half] of [
      [vx, vz, hz, hx],
      [-vx, -vz, hz, hx],
      [f.ux, f.uz, hx, hz],
      [-f.ux, -f.uz, hx, hz],
    ] as const) {
      // Along the face, left to right seen from outside.
      const ex = nz;
      const ez = -nx;
      const cx = f.x + nx * d;
      const cz = f.z + nz * d;
      const u = (2 * half) / tw;
      this.quad(
        [
          [cx - ex * half, y0, cz - ez * half],
          [cx + ex * half, y0, cz + ez * half],
          [cx + ex * half, y1, cz + ez * half],
          [cx - ex * half, y1, cz - ez * half],
        ],
        [nx, 0, nz],
        [u0, v0, u0 + u, v0, u0 + u, v1, u0, v1],
      );
    }
  }

  /** The same four walls facing inwards (the inner face of a parapet). */
  wallsIn(f: Foot, y0: number, y1: number, tw: number, th: number, inset: number): void {
    const start = this.pos.length / 3;
    this.walls(f, y0, y1, tw, th, 0, inset);
    for (let i = start * 3; i < this.nor.length; i++) this.nor[i] = -this.nor[i]!;
    for (let i = this.idx.length - 24; i < this.idx.length; i += 3) {
      const t = this.idx[i + 1]!;
      this.idx[i + 1] = this.idx[i + 2]!;
      this.idx[i + 2] = t;
    }
  }

  /** A flat ring at `y` between two insets (outer may be negative: overhanging), facing up or down. */
  ring(f: Foot, y: number, outer: number, inner: number, down = false): void {
    const vx = -f.uz;
    const vz = f.ux;
    const c = (a: number, b: number, inset: number): number[] => [f.x + f.ux * a * (f.hx - inset) + vx * b * (f.hz - inset), y, f.z + f.uz * a * (f.hx - inset) + vz * b * (f.hz - inset)];
    const k = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ] as const;
    for (let i = 0; i < 4; i++) {
      const [a0, b0] = k[i]!;
      const [a1, b1] = k[(i + 1) % 4]!;
      const q = [c(a0, b0, outer), c(a1, b1, outer), c(a1, b1, inner), c(a0, b0, inner)];
      if (down) q.reverse();
      this.quad(q, [0, down ? -1 : 1, 0], [0, 0, 1, 0, 1, 0.1, 0, 0.1]);
    }
  }

  /**
   * Awnings over shopfronts on every face: one per 4 m from the face's left edge (where the shop
   * tiles put their fronts), `keep` deciding which; sloping `out` m from the wall at `y`, dropping
   * `drop`, with a scalloped valance. The cloth's row (of four in the texture) from `pick`.
   */
  awnings(f: Foot, y: number, out: number, drop: number, keep: () => boolean, pick: () => number): void {
    const vx = -f.uz;
    const vz = f.ux;
    for (const [nx, nz, d, half] of [
      [vx, vz, f.hz, f.hx],
      [-vx, -vz, f.hz, f.hx],
      [f.ux, f.uz, f.hx, f.hz],
      [-f.ux, -f.uz, f.hx, f.hz],
    ] as const) {
      const ex = nz;
      const ez = -nx;
      const cx = f.x + nx * d;
      const cz = f.z + nz * d;
      for (let a = 2; a + 1.8 <= 2 * half; a += 4) {
        if (!keep()) continue;
        const row = Math.floor(pick() * 4);
        const vTop = 1 - (row * 32) / 128;
        const vHem = 1 - (row * 32 + 26) / 128;
        const vEnd = 1 - (row * 32 + 32) / 128;
        const s0 = -half + a - 1.7;
        const s1 = -half + a + 1.7;
        const p = (s: number, o: number, h: number): number[] => [cx + ex * s + nx * o, h, cz + ez * s + nz * o];
        const ny = out / Math.hypot(out, drop);
        const k = drop / Math.hypot(out, drop);
        this.quad([p(s0, out, y - drop), p(s1, out, y - drop), p(s1, 0.02, y), p(s0, 0.02, y)], [nx * k, ny, nz * k], [0, vHem, 3.4 / 4, vHem, 3.4 / 4, vTop, 0, vTop]);
        this.quad([p(s0, out, y - drop - 0.28), p(s1, out, y - drop - 0.28), p(s1, out, y - drop), p(s0, out, y - drop)], [nx, 0, nz], [0, vEnd, 3.4 / 4, vEnd, 3.4 / 4, vHem, 0, vHem]);
      }
    }
  }

  /** A flat roof at `y` (or, `down`, a soffit facing the ground). */
  top(f: Foot, y: number, tile: number, inset = 0, down = false): void {
    const vx = -f.uz;
    const vz = f.ux;
    const hx = f.hx - inset;
    const hz = f.hz - inset;
    const c = (a: number, b: number): number[] => [f.x + f.ux * a * hx + vx * b * hz, y, f.z + f.uz * a * hx + vz * b * hz];
    const q = [c(-1, 1), c(1, 1), c(1, -1), c(-1, -1)];
    const uv = [0, 0, (2 * hx) / tile, 0, (2 * hx) / tile, (2 * hz) / tile, 0, (2 * hz) / tile];
    if (down) this.quad(q.reverse(), [0, -1, 0], [uv[6]!, uv[7]!, uv[4]!, uv[5]!, uv[2]!, uv[3]!, uv[0]!, uv[1]!]);
    else this.quad(q, [0, 1, 0], uv);
  }

  /** A closed box from `y0` to `y1` (walls in `tw` x `th` m tiles, top and soffit in `tw`). */
  box(f: Foot, y0: number, y1: number, tw: number, th: number): void {
    this.walls(f, y0, y1, tw, th);
    this.top(f, y1, tw);
    this.top(f, y0, tw, 0, true);
  }

  /**
   * A pitched roof from the eaves at `y` (ridge along the longer side), with an overhang; fascia
   * boards along the eaves and barge boards up the gables on `trim` (a double-sided material).
   */
  pitched(f: Foot, y: number, rise: number, gables: Mesher, trim?: Mesher): void {
    // Ridge along u: turn the footprint if it is deeper than wide.
    const g = f.hx >= f.hz ? f : { x: f.x, z: f.z, ux: -f.uz, uz: f.ux, hx: f.hz, hz: f.hx };
    const vx = -g.uz;
    const vz = g.ux;
    const o = 0.5;
    const p = (a: number, b: number, up: number): number[] => [g.x + g.ux * a + vx * b, y + up, g.z + g.uz * a + vz * b];
    for (const s of [1, -1]) {
      const n = new THREE.Vector3(vx * s * rise, g.hz, vz * s * rise).normalize();
      const L = (2 * (g.hx + o)) / 4;
      const D = Math.hypot(g.hz + o, rise) / 4;
      this.quad([p(-g.hx - o, 0, rise), p(g.hx + o, 0, rise), p(g.hx + o, s * (g.hz + o), -o * (rise / g.hz)), p(-g.hx - o, s * (g.hz + o), -o * (rise / g.hz))], [n.x, n.y, n.z], [0, 0, L, 0, L, D, 0, D]);
    }
    // The gable ends (a degenerate quad: a triangle).
    for (const s of [1, -1]) {
      const v = rise / 3;
      gables.quad([p(s * g.hx, -s * g.hz, 0), p(s * g.hx, s * g.hz, 0), p(s * g.hx, 0, rise), p(s * g.hx, 0, rise)], [g.ux * s, 0, g.uz * s], [0, 0, (2 * g.hz) / 8, 0, g.hz / 8, v, g.hz / 8, v]);
    }
    if (!trim) return;
    const drop = -o * (rise / g.hz);
    const ex = g.hx + o;
    const ez = g.hz + o;
    const B = 0.2;
    for (const s of [1, -1]) {
      // Fascia along the eaves.
      trim.quad([p(-ex, s * ez, drop - B), p(ex, s * ez, drop - B), p(ex, s * ez, drop), p(-ex, s * ez, drop)], [vx * s, 0, vz * s], [0, 0, 1, 0, 1, 0.05, 0, 0.05]);
      // Barge boards up both slopes of each gable.
      for (const t of [1, -1]) {
        trim.quad([p(s * ex, t * ez, drop - B), p(s * ex, 0, rise - B), p(s * ex, 0, rise), p(s * ex, t * ez, drop)], [g.ux * s, 0, g.uz * s], [0, 0, 1, 0, 1, 0.05, 0, 0.05]);
      }
    }
  }

  /**
   * A hipped roof from the eaves at `y`: two slopes up to a ridge along the longer side and a
   * triangular hip at each end, all at the same pitch, with an overhang and fascia on `trim`.
   */
  hipped(f: Foot, y: number, rise: number, trim: Mesher): void {
    const g = f.hx >= f.hz ? f : { x: f.x, z: f.z, ux: -f.uz, uz: f.ux, hx: f.hz, hz: f.hx };
    const vx = -g.uz;
    const vz = g.ux;
    const o = 0.5;
    const p = (a: number, b: number, up: number): number[] => [g.x + g.ux * a + vx * b, y + up, g.z + g.uz * a + vz * b];
    const drop = -o * (rise / g.hz);
    const ex = g.hx + o;
    const ez = g.hz + o;
    const ridge = g.hx - g.hz;
    const D = Math.hypot(ez, rise - drop) / 4;
    for (const s of [1, -1]) {
      const n = new THREE.Vector3(vx * s * rise, g.hz, vz * s * rise).normalize();
      this.quad([p(-ridge, 0, rise), p(ridge, 0, rise), p(ex, s * ez, drop), p(-ex, s * ez, drop)], [n.x, n.y, n.z], [(ex - ridge) / 4, D, (ex + ridge) / 4, D, (2 * ex) / 4, 0, 0, 0]);
      const m = new THREE.Vector3(g.ux * s * rise, g.hz, g.uz * s * rise).normalize();
      this.quad([p(s * ex, -ez, drop), p(s * ex, ez, drop), p(s * ridge, 0, rise), p(s * ridge, 0, rise)], [m.x, m.y, m.z], [0, 0, (2 * ez) / 4, 0, ez / 4, D, ez / 4, D]);
    }
    const B = 0.2;
    for (const s of [1, -1]) {
      trim.quad([p(-ex, s * ez, drop - B), p(ex, s * ez, drop - B), p(ex, s * ez, drop), p(-ex, s * ez, drop)], [vx * s, 0, vz * s], [0, 0, 1, 0, 1, 0.05, 0, 0.05]);
      trim.quad([p(s * ex, -ez, drop - B), p(s * ex, ez, drop - B), p(s * ex, ez, drop), p(s * ex, -ez, drop)], [g.ux * s, 0, g.uz * s], [0, 0, 1, 0, 1, 0.05, 0, 0.05]);
    }
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export interface City {
  group: THREE.Group;
  /** Towers that come down when their ground floor is knocked out (the WTC, the landmark, high-rises). */
  skyscrapers: Skyscrapers;
  /** Trees and rooftop clutter (the map stops drawing them from afar). */
  details: THREE.Group;
  furniture: Furniture;
  /** What the city covers (x0, z0, x1, z1). */
  bounds: [number, number, number, number];
  /** Footprints (corners) of the landmarks and the car park, for the map. */
  landmarks: [number, number][][];
  /** The street trees, packed like the island's (TREE_STRIDE floats each), for the vegetation. */
  streetTrees: Float32Array;
  update(t: number): void;
}

/** A footprint's corners turned into a tower band's polygon (relative to its centre). */
function poly(l: Foot, inset = 0): Poly {
  const vx = -l.uz;
  const vz = l.ux;
  return rect(l.hx - inset, l.hz - inset).map(([a, b]) => [l.ux * a + vx * b, l.uz * a + vz * b] as [number, number]);
}

/** The city on the bay (laid out by `planCity` in the world worker). */
export function createCity(physics: Physics, surface: SurfaceMap, plan: CityPlan, roads: readonly RoadLine[], hm: Heightmap): City {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'city';
  const rand = rng(1234);
  const CURB = plan.floor.y;
  const [fx0, fz0, fx1, fz1] = plan.floor.rect;

  // ---- the downtown floor: paved (the terrain draws its slabs, see `createTerrainView`) ----
  surface.fillRect(fx0, fz0, fx1, fz1, ASPHALT);

  // ---- materials ----
  let seed = 11;
  const kinds: Facade[] = ['glass', 'office', 'brick', 'concrete'];
  const facadeMats = kinds.map((kind, k) => {
    const glass = kind === 'glass';
    // Colour, relief (windows set back, sills, frames) and glass that reflects the sky.
    const f = facadeMaps(kind, seed++);
    const m = new THREE.MeshStandardMaterial({ map: f.map, normalMap: f.normalMap, normalScale: new THREE.Vector2(1.2, 1.2), roughnessMap: f.roughnessMap, metalnessMap: f.roughnessMap, roughness: 1, metalness: 1 });
    // At night, a share of the windows lit (the same window layout as the texture).
    m.emissiveMap = windowGlow(256, 224, f.windows, 3, glass ? 0.3 : 0.38, 500 + k);
    m.emissive.set(0xffffff);
    return glowAtNight(m, 0, 1.1);
  });
  const wtcMat = new THREE.MeshStandardMaterial({ map: twinFacadeTexture(), color: 0xe8ebef, roughness: 0.32, metalness: 0.55 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5d5f63, roughness: 0.95 });
  // Shopfronts in relief (glazing set back between stone pilasters), lit inside, awnings over some.
  const shopMats = [99, 131].map((sd) => {
    const shop = shopMaps(sd);
    return glowAtNight(
      new THREE.MeshStandardMaterial({ map: shop.map, normalMap: shop.normalMap, roughnessMap: shop.roughnessMap, metalnessMap: shop.roughnessMap, roughness: 1, metalness: 1, emissive: 0xffffff, emissiveMap: shop.glow }),
      0.1,
      0.9,
    );
  });
  const awningMat = new THREE.MeshStandardMaterial({ map: awningTexture(7), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
  const houseMats = ['#e3d6b8', '#efe3a8', '#c9d3d6', '#e6c3a8', '#f0ebe0', '#d9b99a'].map((c, k) => {
    const f = houseMaps(c, 40 + k);
    return new THREE.MeshStandardMaterial({ map: f.map, normalMap: f.normalMap, roughnessMap: f.roughnessMap, metalnessMap: f.roughnessMap, roughness: 1, metalness: 1, side: THREE.DoubleSide });
  });
  const tileTex = canvasTex(64, 64, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let k = 0; k < 64; k += 16) g.fillRect(0, k, 64, 3);
  });
  // Roofs: clay tiles and slates (photos), a few shades.
  void tileTex;
  const tileRoofs = [
    new THREE.MeshStandardMaterial({ map: photo('clay_roof_tiles_02', 'diff'), normalMap: photo('clay_roof_tiles_02', 'nor'), roughness: 0.85, side: THREE.DoubleSide }),
    new THREE.MeshStandardMaterial({ map: photo('roof_slates_02', 'diff'), normalMap: photo('roof_slates_02', 'nor'), roughness: 0.8, side: THREE.DoubleSide }),
    new THREE.MeshStandardMaterial({ map: photo('clay_roof_tiles_02', 'diff'), normalMap: photo('clay_roof_tiles_02', 'nor'), color: 0xc8a898, roughness: 0.85, side: THREE.DoubleSide }),
  ];
  // Warehouses in profiled steel sheet, a few colours.
  const shedMats = ['#a9b0b4', '#7f97a8', '#b9b4a6', '#6f8a76'].map((c, k) => {
    const f = shedMaps(c, 70 + k);
    return new THREE.MeshStandardMaterial({ map: f.map, normalMap: f.normalMap, roughnessMap: f.roughnessMap, metalnessMap: f.roughnessMap, roughness: 1, metalness: 1 });
  });
  // Cornices, string courses and parapet caps in pale stone; the plinths in a darker one.
  const trimMat = new THREE.MeshStandardMaterial({ map: tintedPhoto('white_plaster_rough_01', '#ddd8cc'), normalMap: photo('white_plaster_rough_01', 'nor'), roughness: 0.8 });
  const plinthMat = new THREE.MeshStandardMaterial({ map: photo('rustic_stone_wall', 'diff'), normalMap: photo('rustic_stone_wall', 'nor'), color: 0xb0aaa0, roughness: 0.9 });
  // Flat roofs: a membrane under grey gravel ballast; warehouse roofs in profiled sheet.
  const flatRoof = new THREE.MeshStandardMaterial({ map: tintedPhoto('gravel_road', '#8f8d88'), normalMap: photo('gravel_road', 'nor'), roughness: 0.95 });
  const sheet = ribbedSheet('#a3a9ad', 5);
  const shedRoof = new THREE.MeshStandardMaterial({ map: sheet.map, normalMap: sheet.normalMap, roughness: 0.55, metalness: 0.45 });
  // Balconies: wrought iron on the brick, solid parapets on the concrete.
  const railMat = new THREE.MeshStandardMaterial({ map: railingTexture(), alphaTest: 0.5, roughness: 0.6, metalness: 0.6 });
  // Doors: the blocks' glazed entrances (the lobby lit at night), front doors, service doors.
  const ent = entranceMaps();
  const entranceMat = glowAtNight(
    new THREE.MeshStandardMaterial({ map: ent.map, roughnessMap: ent.roughnessMap, metalnessMap: ent.roughnessMap, roughness: 1, metalness: 1, emissive: 0xffffff, emissiveMap: ent.glow }),
    0.35,
    1.2,
  );
  // (The front doors' colours side by side in one texture: one material for all of them.)
  const DOORS = 6;
  const houseDoorMat = new THREE.MeshStandardMaterial({ map: houseDoorTexture(['#2f4f3a', '#7a2a22', '#24405e', '#ece6d6', '#3b3936', '#8a5a2b']), roughness: 0.55 });
  const serviceDoorMat = new THREE.MeshStandardMaterial({ map: serviceDoorTexture(), roughness: 0.5, metalness: 0.4 });
  // Painted timber: fascias, barge boards, porch canopies.
  const fasciaMat = new THREE.MeshStandardMaterial({ color: 0xefebe2, roughness: 0.7, side: THREE.DoubleSide });
  /**
   * A building's crown at `y`: a cornice standing out 0.3 m (its soffit, face and cap), the
   * parapet's inner face above the roof; `inset` for a setback storey.
   */
  const crown = (l: Foot, y: number, inset = 0, glass = false): void => {
    const t = mesher(l.x, l.z, trimMat);
    const out = glass ? -0.12 : -0.3;
    t.walls(l, y - (glass ? 0.2 : 0.5), y + 1, 4, 1.5, 0, inset + out);
    t.ring(l, y - (glass ? 0.2 : 0.5), inset + out, inset, true);
    t.ring(l, y + 1, inset + out, inset + 0.3);
    t.wallsIn(l, y, y + 1, 4, 1.5, inset + 0.3);
  };
  /** A string course: a band standing out at `y`. */
  const course = (l: Foot, y: number, h: number, out: number): void => {
    const t = mesher(l.x, l.z, trimMat);
    t.walls(l, y, y + h, 4, 1.5, 0, -out);
    t.ring(l, y + h, -out, 0);
    t.ring(l, y, -out, 0, true);
  };

  /** A footprint's four faces: outward normal, along (left to right seen from outside), centre, half width. */
  const faces = (f: Foot): { nx: number; nz: number; ex: number; ez: number; cx: number; cz: number; half: number }[] => {
    const vx = -f.uz;
    const vz = f.ux;
    return (
      [
        [vx, vz, f.hz, f.hx],
        [-vx, -vz, f.hz, f.hx],
        [f.ux, f.uz, f.hx, f.hz],
        [-f.ux, -f.uz, f.hx, f.hz],
      ] as const
    ).map(([nx, nz, d, half]) => ({ nx, nz, ex: nz, ez: -nx, cx: f.x + nx * d, cz: f.z + nz * d, half }));
  };
  type Face = ReturnType<typeof faces>[number];
  /** A footprint on face `fc`: `s` m along from its centre, `out` m out, `w` wide, `dep` deep. */
  const onFace = (fc: Face, s: number, out: number, w: number, dep: number): Foot => ({
    x: fc.cx + fc.ex * s + fc.nx * (out + dep / 2),
    z: fc.cz + fc.ez * s + fc.nz * (out + dep / 2),
    ux: fc.ex,
    uz: fc.ez,
    hx: w / 2,
    hz: dep / 2,
  });
  // The lots in 40 m cells, to see what stands in front of a face.
  const cells = new Map<string, Lot[]>();
  for (const l of plan.lots) {
    const r = Math.hypot(l.hx, l.hz);
    for (let cx = Math.floor((l.x - r) / 40); cx <= Math.floor((l.x + r) / 40); cx++) {
      for (let cz = Math.floor((l.z - r) / 40); cz <= Math.floor((l.z + r) / 40); cz++) {
        const k = `${cx},${cz}`;
        let c = cells.get(k);
        if (!c) cells.set(k, (c = []));
        c.push(l);
      }
    }
  }
  /** Is there nothing built within `reach` m in front of the face (at its middle and both ends)? */
  const clear = (fc: Face, reach: number): boolean => {
    for (const s of [-fc.half + 0.5, 0, fc.half - 0.5]) {
      for (const o of [0.6, reach]) {
        const x = fc.cx + fc.ex * s + fc.nx * o;
        const z = fc.cz + fc.ez * s + fc.nz * o;
        for (const l of cells.get(`${Math.floor(x / 40)},${Math.floor(z / 40)}`) ?? []) {
          const a = (x - l.x) * l.ux + (z - l.z) * l.uz;
          const b = -(x - l.x) * l.uz + (z - l.z) * l.ux;
          if (Math.abs(a) < l.hx + 0.3 && Math.abs(b) < l.hz + 0.3) return false;
        }
      }
    }
    return true;
  };
  /**
   * Stone steps up to a door sill at `y` on face `fc` (`s` along it, `w` wide): 17 cm risers and
   * 30 cm treads down to the ground in front, at most nine of them (one block on level ground).
   */
  const stairs = (m: Mesher, fc: Face, s: number, w: number, y: number): void => {
    const at = (o: number): number => hm.heightAt(fc.cx + fc.nx * o + fc.ex * s, fc.cz + fc.nz * o + fc.ez * s);
    const n = Math.max(1, Math.min(9, Math.round((y - at(1.5)) / 0.17)));
    const rise = (y - Math.min(at(0.3 * n + 0.3), y - 0.17)) / n;
    for (let k = 0; k < n; k++) m.box(onFace(fc, s, 0, w, 0.3 * (k + 1) + 0.1), Math.min(at(0.3 * (k + 1)), y - rise * (k + 1)) - 0.4, y - rise * k, 3, 3);
  };
  /** A thin box (a door leaf) on face `fc`, its texture once across the front (or door `k` of `of`). */
  const leaf = (m: Mesher, fc: Face, s: number, out: number, w: number, y0: number, y1: number, k = 0, of = 1): void => {
    m.walls(onFace(fc, s, out, w, 0.08), y0, y1, w * of, y1 - y0, 0, 0, k / of);
  };

  // Buildings are merged per 300 m square and per material: each square is culled on its own, in
  // the view and in the shadow map.
  const chunks = new Map<string, Map<THREE.Material, Mesher>>();
  const mesher = (x: number, z: number, mat: THREE.Material): Mesher => {
    const k = `${Math.floor(x / 300)},${Math.floor(z / 300)}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = new Map()));
    let m = c.get(mat);
    if (!m) c.set(mat, (m = new Mesher()));
    return m;
  };
  const staticBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const solid = (l: Foot, y0: number, y1: number): void => {
    const a = Math.atan2(-l.uz, l.ux) / 2;
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(l.hx, (y1 - y0) / 2, l.hz)
        .setTranslation(l.x, (y0 + y1) / 2, l.z)
        .setRotation({ x: 0, y: Math.sin(a), z: 0, w: Math.cos(a) })
        .setFriction(0.8)
        .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
      staticBody,
    );
  };
  const towers: TowerSpec[] = [];
  const trees: [number, number, number, number][] = [];
  const rooftop = { ac: [] as THREE.Matrix4[], tank: [] as THREE.Matrix4[], mast: [] as THREE.Matrix4[] };
  /** Roof plant on `l` at `y`, clear of the stair housing at `avoid` (x, z) if there is one. */
  const clutterAt = (l: Foot, y: number, tall: boolean, avoid?: [number, number]): void => {
    const vx = -l.uz;
    const vz = l.ux;
    const at = (a: number, b: number): THREE.Vector3 => new THREE.Vector3(l.x + l.ux * a + vx * b, y, l.z + l.uz * a + vz * b);
    const free = (p: THREE.Vector3, r: number): boolean => !avoid || Math.hypot(p.x - avoid[0], p.z - avoid[1]) > r;
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-l.uz, l.ux));
    if (tall) {
      const p = at((rand() - 0.5) * l.hx, (rand() - 0.5) * l.hz);
      p.y += 7;
      rooftop.mast.push(new THREE.Matrix4().compose(p, yaw, new THREE.Vector3(1, 14, 1)));
      return;
    }
    const n = 1 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const p = at((rand() * 2 - 1) * (l.hx - 2), (rand() * 2 - 1) * (l.hz - 2));
      p.y += 0.6;
      if (free(p, 3.8)) rooftop.ac.push(new THREE.Matrix4().compose(p, yaw, new THREE.Vector3(2 + rand(), 1.2, 1.4 + rand())));
    }
    if (rand() < 0.35) {
      const p = at((rand() * 2 - 1) * (l.hx - 3), (rand() * 2 - 1) * (l.hz - 3));
      if (free(p, 4.6)) rooftop.tank.push(new THREE.Matrix4().compose(p, yaw, new THREE.Vector3(1, 1, 1)));
    }
  };

  // ---- the lots ----
  for (const l of plan.lots) {
    const top = l.ground + l.h;
    if (l.kind === 'house') {
      const wall = houseMats[l.facade % houseMats.length]!;
      // (Storeys counted from the highest ground, where the door is: on a slope the plinth shows
      // below.)
      mesher(l.x, l.z, wall).walls(l, l.base, top, 8, 3, (l.base - l.ground) / 3);
      const rise = Math.min(l.hx, l.hz) * 0.7;
      // Gabled or hipped, painted fascias along the eaves.
      const hip = rand() < 0.4;
      const roof = mesher(l.x, l.z, tileRoofs[l.facade % tileRoofs.length]!);
      if (hip) roof.hipped(l, top, rise, mesher(l.x, l.z, fasciaMat));
      else roof.pitched(l, top, rise, mesher(l.x, l.z, wall), mesher(l.x, l.z, fasciaMat));
      mesher(l.x, l.z, plinthMat).walls(l, l.base, l.ground + 0.5, 3, 3, 0, -0.05);
      // The front door between the ground floor's windows (they are 2 m in from each 8 m tile's
      // ends), a step up to it, a little canopy over it. On the street side, or any open side.
      const fs = faces(l);
      const front = [fs[1]!, fs[0]!, fs[2]!, fs[3]!].find((fc) => fc.half >= 3 && clear(fc, 2.5));
      if (front) {
        const sd = 2 * front.half >= 7 ? -front.half + 4 : 0;
        const y0 = l.ground + 0.2;
        leaf(mesher(l.x, l.z, houseDoorMat), front, sd, 0.02, 1.0, y0, y0 + 2.2, (l.facade + Math.round(l.z)) % DOORS, DOORS);
        stairs(mesher(l.x, l.z, plinthMat), front, sd, 1.6, y0);
        // (Under the eaves of a single storey, the roof shelters the door.)
        if (l.h > 3) mesher(l.x, l.z, fasciaMat).box(onFace(front, sd, 0, 1.8, 0.95), y0 + 2.4, y0 + 2.52, 2, 2);
      }
      // A chimney through the roof, off the ridge (not out over a hip's slope).
      if (rand() < 0.8) {
        const reach = hip ? Math.abs(l.hx - l.hz) + 0.5 * Math.min(l.hx, l.hz) : 0.6 * Math.max(l.hx, l.hz);
        const along = (rand() * 2 - 1) * reach;
        const deep = l.hx >= l.hz;
        const cx = l.x + (deep ? l.ux : -l.uz) * along + (deep ? -l.uz : l.ux) * 0.8;
        const cz = l.z + (deep ? l.uz : l.ux) * along + (deep ? l.ux : l.uz) * 0.8;
        const ch = { x: cx, z: cz, ux: l.ux, uz: l.uz, hx: 0.35, hz: 0.45 };
        mesher(l.x, l.z, wall).walls(ch, top + rise * 0.3, top + rise + 0.9, 8, 3, 0.1);
        mesher(l.x, l.z, trimMat).walls(ch, top + rise + 0.9, top + rise + 1.05, 4, 1.5, 0, -0.06);
        mesher(l.x, l.z, roofMat).top(ch, top + rise + 1.05, 2, -0.06);
      }
      solid(l, l.base, top + 1);
      continue;
    }
    if (l.kind === 'warehouse') {
      // (The cladding's tile starts at the ground, where its doors are.)
      const shed = shedMats[(l.facade + Math.round(l.x)) % shedMats.length]!;
      if (l.ground - l.base > 0.2) mesher(l.x, l.z, plinthMat).walls(l, l.base, l.ground, 3, 3, 0, -0.05);
      mesher(l.x, l.z, shed).walls(l, l.ground, top, 16, 12);
      mesher(l.x, l.z, shedRoof).top(l, top, 4);
      crown(l, top, 0, true);
      solid(l, l.base, top);
      continue;
    }
    const mat = facadeMats[l.facade]!;
    if (l.h >= TOWER_H) {
      // A high-rise: it can come down, like the big ones.
      const body = poly(l);
      const bands: Band[] = [{ y0: 0, y1: l.h, bottom: body, top: body }];
      if (l.setback) {
        const set = poly(l, l.setback.inset);
        bands.push({ y0: l.h, y1: l.h + l.setback.h, bottom: set, top: set });
      }
      towers.push({ name: `Tower ${towers.length}`, x: l.x, z: l.z, y: l.ground, facade: mat, bands });
      continue;
    }
    // Low and mid-rise buildings get shops on the ground floor (from the highest ground up; the
    // plinth below it on a slope is plain wall).
    const shopH = l.facade !== 0 && l.h <= 45 && l.district !== 'suburb' ? SHOP_H : 0;
    // A stone plinth from the lowest ground (none under shopfronts, which come down to the street).
    if (l.ground - l.base > 0.2 || !shopH) mesher(l.x, l.z, plinthMat).walls(l, l.base, l.ground + (shopH ? 0 : 0.9), 3, 3, 0, -0.06);
    if (shopH) {
      mesher(l.x, l.z, shopMats[Math.round(l.x + l.z) % 2 ? 1 : 0]!).walls(l, l.ground, l.ground + shopH, 16, SHOP_H);
      mesher(l.x, l.z, awningMat).awnings(l, l.ground + 3.3, 1.5, 0.75, () => rand() < 0.55, rand);
      course(l, l.ground + shopH - 0.1, 0.45, 0.22);
    }
    const from = l.ground + (shopH || 0.9);
    mesher(l.x, l.z, mat).walls(l, from, top, TILE_W, TILE_H, (from - l.ground) / TILE_H);
    mesher(l.x, l.z, flatRoof).top(l, top, 4);
    crown(l, top, 0, l.facade === 0);
    solid(l, l.base, top);
    const fs = faces(l);
    // Without shops, a glazed entrance in the middle bay of the street side (in place of that
    // bay's ground-floor window), a canopy over it, steps up to it on a slope.
    if (!shopH) {
      const fc = [fs[1]!, fs[0]!, fs[2]!, fs[3]!].find((q) => q.half >= 2.5 && clear(q, 3));
      if (fc) {
        const bays = Math.floor((2 * fc.half) / 4);
        const sd = -fc.half + 4 * Math.floor(bays / 2) + (bays ? 2 : fc.half);
        leaf(mesher(l.x, l.z, entranceMat), fc, sd, 0.07, 2.4, l.ground, l.ground + 3);
        mesher(l.x, l.z, trimMat).box(onFace(fc, sd, 0.06, 3.6, 1.7), l.ground + 3.05, l.ground + 3.3, 4, 1.5);
        stairs(mesher(l.x, l.z, plinthMat), fc, sd, 3.2, l.ground);
      }
    }
    // Balconies on some brick and concrete blocks: in front of the windows (centred in each 4 m
    // bay, from each face's left edge), from the first floor over the shops to the last full
    // storey, on the faces with room in front. Iron railings on the brick, parapets on the concrete.
    if ((l.facade === 2 || l.facade === 3) && rand() < 0.6) {
      const brick = l.facade === 2;
      const every = rand() < 0.5 ? 1 : 2;
      const w = brick ? 2.8 : 3.3;
      const dep = brick ? 1.0 : 1.3;
      for (const fc of fs) {
        if (!clear(fc, dep + 2)) continue;
        for (let j = 0; 4 * j + 4 <= 2 * fc.half - 0.3; j += every) {
          const sd = -fc.half + 4 * j + 2;
          for (let k = shopH ? 2 : 1; k * 3.5 + 3.5 <= l.h; k++) {
            const y = l.ground + k * 3.5;
            mesher(l.x, l.z, trimMat).box(onFace(fc, sd, 0, w, dep), y - 0.18, y, 4, 1.5);
            if (brick) {
              // Front and both ends, 1 m tall, thin (the bars drawn by the texture).
              const rail = mesher(l.x, l.z, railMat);
              rail.walls(onFace(fc, sd, dep - 0.04, w, 0.02), y, y + 1, 1, 1);
              for (const e of [-1, 1]) rail.walls({ x: fc.cx + fc.ex * (sd + e * (w / 2 - 0.02)) + fc.nx * (dep / 2), z: fc.cz + fc.ez * (sd + e * (w / 2 - 0.02)) + fc.nz * (dep / 2), ux: fc.nx, uz: fc.nz, hx: dep / 2, hz: 0.01 }, y, y + 1, 1, 1);
            } else {
              const t = mesher(l.x, l.z, trimMat);
              t.box(onFace(fc, sd, dep - 0.12, w, 0.12), y, y + 1.05, 4, 1.5);
              for (const e of [-1, 1]) t.box({ x: fc.cx + fc.ex * (sd + e * (w / 2 - 0.06)) + fc.nx * ((dep - 0.12) / 2), z: fc.cz + fc.ez * (sd + e * (w / 2 - 0.06)) + fc.nz * ((dep - 0.12) / 2), ux: fc.nx, uz: fc.nz, hx: (dep - 0.12) / 2, hz: 0.06 }, y, y + 1.05, 4, 1.5);
            }
          }
        }
      }
    }
    // The roof: the stair and lift housing (a door onto the roof), plant, a water tank.
    const roofY = l.setback ? top + l.setback.h : top;
    const roofF: Foot = l.setback ? { ...l, hx: l.hx - l.setback.inset, hz: l.hz - l.setback.inset } : l;
    let housing: [number, number] | undefined;
    if (Math.min(roofF.hx, roofF.hz) >= 5) {
      const a = (rand() * 2 - 1) * (roofF.hx - 3.5);
      const b = (rand() * 2 - 1) * (roofF.hz - 3.5);
      const st: Foot = { x: l.x + l.ux * a - l.uz * b, z: l.z + l.uz * a + l.ux * b, ux: l.ux, uz: l.uz, hx: 2, hz: 1.5 };
      housing = [st.x, st.z];
      const sh = l.h > 30 ? 4.2 : 3;
      mesher(l.x, l.z, trimMat).walls(st, roofY, roofY + sh, 4, 1.5);
      mesher(l.x, l.z, flatRoof).top(st, roofY + sh, 4);
      mesher(l.x, l.z, trimMat).walls(st, roofY + sh, roofY + sh + 0.25, 4, 1.5, 0, -0.08);
      mesher(l.x, l.z, trimMat).top(st, roofY + sh + 0.25, 4, -0.08);
      leaf(mesher(l.x, l.z, serviceDoorMat), faces(st)[1]!, 0, 0.0, 1, roofY, roofY + 2.2);
    }
    clutterAt(roofF, roofY, l.h > 60, housing);
    if (l.setback) {
      const st = top + l.setback.h;
      mesher(l.x, l.z, mat).walls(l, top, st, TILE_W, TILE_H, l.h / TILE_H, l.setback.inset);
      mesher(l.x, l.z, flatRoof).top(l, st, 4, l.setback.inset);
      crown(l, st, l.setback.inset, l.facade === 0);
    }
  }

  // ---- the landmarks ----
  for (const [k, [tx, cz]] of plan.twins.entries()) {
    // The twin towers, offset like the real ones, on a paved square with a few trees.
    const north = k === 0;
    towers.push(twinTower(north ? 'North Tower' : 'South Tower', tx, cz, CURB, wtcMat, north));
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) trees.push([tx + sx * 38, cz + sz * 38, CURB, 1]);
  }
  if (plan.landmark) {
    // The landmark: a 170 m glass tower stepping back twice, with a spire.
    const [cx, cz] = plan.landmark;
    const steps = [rect(21, 21), rect(16, 16), rect(10.5, 10.5)];
    towers.push({
      name: 'Landmark tower',
      x: cx,
      z: cz,
      y: CURB,
      facade: facadeMats[0]!,
      bands: [
        { y0: 0, y1: 122, bottom: steps[0]!, top: steps[0]! },
        { y0: 122, y1: 152, bottom: steps[1]!, top: steps[1]! },
        { y0: 152, y1: 171.5, bottom: steps[2]!, top: steps[2]! },
      ],
      spire: { r: 1.1, h: 36 },
    });
  }
  if (plan.plaza) {
    const [cx, cz] = plan.plaza;
    buildPlaza(physics, group, cx, cz, CURB);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      trees.push([cx + Math.cos(a) * 26, cz + Math.sin(a) * 26, CURB, 0.9 + rand() * 0.3]);
    }
  }
  if (plan.carPark) buildCarPark(physics, group, ...plan.carPark, CURB);
  for (const [x, z, y] of plan.trees) trees.push([x, z, y, 0.72 + rand() * 0.2]);

  for (const c of chunks.values()) {
    for (const [mat, m] of c) {
      if (!m.pos.length) continue;
      const mesh = new THREE.Mesh(m.geometry(), mat);
      mesh.castShadow = mat !== roofMat;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  const clutterMat = new THREE.MeshStandardMaterial({ color: 0x9a9ea4, roughness: 0.6, metalness: 0.3 });
  const skyscrapers = new Skyscrapers(physics, towers, {
    roof: roofMat,
    concrete: new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95 }),
    mast: clutterMat,
  });
  group.add(skyscrapers.group);

  // Small things only worth drawing from nearby: trees and rooftop clutter.
  const details = new THREE.Group();
  details.name = 'city-details';
  group.add(details);
  // Air-conditioning units (louvred sides, fans on top); water tanks in cedar staves with steel
  // hoops and a conical lid, on a steel stand.
  const ac = acUnitTextures();
  const acSide = new THREE.MeshStandardMaterial({ map: ac.side, roughness: 0.55, metalness: 0.35 });
  const acTop = new THREE.MeshStandardMaterial({ map: ac.top, roughness: 0.55, metalness: 0.35 });
  const staves = new THREE.MeshStandardMaterial({ map: tankStavesTexture(9), roughness: 0.9 });
  const lid = new THREE.MeshStandardMaterial({ color: 0x3e4440, roughness: 0.7, metalness: 0.3 });
  const legs = mergeGeometries([
    ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new THREE.BoxGeometry(0.16, 1.2, 0.16).translate(a! * 1.05, 0.6, b! * 1.05)),
    new THREE.BoxGeometry(2.4, 0.14, 0.14).translate(0, 1.13, -1.05),
    new THREE.BoxGeometry(2.4, 0.14, 0.14).translate(0, 1.13, 1.05),
    new THREE.BoxGeometry(0.14, 0.14, 2.4).translate(-1.05, 1.13, 0),
    new THREE.BoxGeometry(0.14, 0.14, 2.4).translate(1.05, 1.13, 0),
  ])!;
  for (const [list, geo, mat] of [
    [rooftop.ac, new THREE.BoxGeometry(1, 1, 1), [acSide, acSide, acTop, acSide, acSide, acSide]],
    [rooftop.tank, new THREE.CylinderGeometry(1.45, 1.5, 3, 16).translate(0, 2.7, 0), staves],
    [rooftop.tank, new THREE.ConeGeometry(1.62, 0.9, 16).translate(0, 4.65, 0), lid],
    [rooftop.tank, legs, clutterMat],
    [rooftop.mast, new THREE.CylinderGeometry(0.08, 0.25, 1, 6), clutterMat],
  ] as const) {
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(geo, mat as THREE.Material | THREE.Material[], list.length);
    list.forEach((m, k) => im.setMatrixAt(k, m));
    im.computeBoundingSphere();
    im.castShadow = true;
    details.add(im);
  }
  // ---- the elevated metro along the waterfront (no street tree in one of its piers) ----
  const metro = buildMetro(physics, roads, (x, z) => hm.heightAt(x, z));
  if (metro) group.add(metro.group);
  const piers = metro?.piers ?? [];
  for (let k = trees.length - 1; k >= 0; k--) {
    const [x, z] = trees[k]!;
    if (piers.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 4.5 * 4.5)) trees.splice(k, 1);
  }
  // The street trees join the island's trees (scanned broadleaves near, impostors far, colliders
  // from the tree pool).
  const streetTrees = new Float32Array(trees.length * 6);
  trees.forEach(([x, z, y, s], k) => streetTrees.set([x, y, z, s * 0.8, x * 7.3, 1], k * 6));
  // ---- street furniture: lamps along the pavements, traffic lights at the junctions ----
  const fur = new Furniture();
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.5, metalness: 0.6 });
  fur.defineMesh('pole', new THREE.CylinderGeometry(0.08, 0.11, 1, 8).translate(0, 0.5, 0), metal);
  fur.defineMesh('arm', new THREE.BoxGeometry(0.08, 0.08, 1).translate(0, 0, 0.5), metal);
  const head = lampHead(0.8);
  fur.defineMesh('lamp', head.housing, metal);
  fur.defineMesh('lens', head.lens, glowAtNight(new THREE.MeshStandardMaterial({ color: 0xfff3d6, emissive: 0xffe0a0, emissiveIntensity: 0.6 }), 0.5, 24), false);
  fur.defineMesh('tlbox', new THREE.BoxGeometry(0.34, 1.0, 0.28), new THREE.MeshStandardMaterial({ color: 0x1c1f22, roughness: 0.6 }));
  const lampColors = { red: 0xff2a1a, amber: 0xffa21a, green: 0x2aff6a } as const;
  const lampMats: Record<string, THREE.MeshBasicMaterial> = {};
  for (const grp of ['A', 'B']) {
    for (const [c, hex] of Object.entries(lampColors)) {
      const mat = new THREE.MeshBasicMaterial({ color: hex });
      lampMats[`${grp}${c}`] = mat;
      fur.defineMesh(`tl${grp}${c}`, new THREE.CircleGeometry(0.1, 12), mat, false);
    }
  }
  const streets = roads.filter((r) => isCityStreet(r.def.id));
  // Poles stand on the pavement beyond the road's collider (its shoulder ends 1.3 m out), their
  // bodies asleep until hit: the foot just clear of the ground's collider (any triangle of its
  // cell; touching a slope from the start would wake it and tip it over), the pole drawn down
  // into the ground, and never against a street tree.
  const POLE = 1.75;
  const footOf = (x: number, z: number): { y: number; sink: number } => {
    const y = cellTop(hm, x, z) + 0.04;
    return { y, sink: y - hm.heightAt(x, z) + 0.3 };
  };
  const byTree = (x: number, z: number): boolean => plan.trees.some(([tx, tz]) => Math.abs(tx - x) < 1.4 && Math.abs(tz - z) < 1.4);
  /** On a road's collider (asphalt and its 1.3 m shoulders), this street's or another's. */
  const onRoad = (x: number, z: number): boolean => roads.some((r) => r.nearest(x, z).dist < r.def.width / 2 + 1.5);
  /** A lamp post whose head hangs `head` m above the road. */
  const lamp = (x: number, z: number, head: number, armYaw: number): void => {
    if (byTree(x, z) || onRoad(x, z)) return;
    const { y, sink } = footOf(x, z);
    const h = Math.max(5, head - y);
    fur.place({
      x, y, z, yaw: armYaw, halfHeight: h / 2, radius: 0.13, mass: 140,
      parts: [
        { mesh: 'pole', local: local(0, -sink, 0, 0, 1, h + 0.1 + sink, 1) },
        { mesh: 'arm', local: local(0, h, 0, 0, 1, 1, 2.9) },
        { mesh: 'lamp', local: local(0, h, 2.6) },
        { mesh: 'lens', local: local(0, h, 2.6) },
      ],
    });
  };
  /** A traffic light facing the traffic travelling along (dx, dz). */
  const light = (x: number, z: number, dx: number, dz: number, grp: 'A' | 'B'): void => {
    if (byTree(x, z) || onRoad(x, z)) return;
    const { y, sink } = footOf(x, z);
    fur.place({
      x, y, z, yaw: Math.atan2(-dx, -dz), halfHeight: 2.2, radius: 0.12, mass: 160,
      parts: [
        { mesh: 'pole', local: local(0, -sink, 0, 0, 1.2, 4.4 + sink, 1.2) },
        { mesh: 'tlbox', local: local(0, 3.9, 0.12) },
        { mesh: `tl${grp}red`, local: local(0, 4.22, 0.27) },
        { mesh: `tl${grp}amber`, local: local(0, 3.9, 0.27) },
        { mesh: `tl${grp}green`, local: local(0, 3.58, 0.27) },
      ],
    });
  };
  /** Another road's asphalt within `reach` of (x, z) (junctions: no lamp in the way there). */
  const nearOther = (self: RoadLine, x: number, z: number, reach: number): boolean =>
    roads.some((r) => r !== self && r.nearest(x, z).dist < r.def.width / 2 + reach);

  // Junctions: where a street ends on another (non-roundabout) road. The through road (A) and the
  // street that runs into it (B) take turns; one light per approach, on its right (right-hand
  // traffic), a few metres before the junction.
  // (Two streets ending at the same place on it: one set of lights for the through road.)
  const junctions: [RoadLine, number][] = [];
  for (const s of streets) {
    if (s.closed) continue;
    const hw = s.def.width / 2;
    for (const end of [0, s.n - 1]) {
      const ex = s.x[end]!;
      const ez = s.z[end]!;
      const main = roads.find((r) => r !== s && r.nearest(ex, ez).dist < r.def.width / 2 + 2);
      if (!main || main.closed || main.def.edge || main.def.merge || (main.def.lanes ?? 1) >= 2) continue;
      const mhw = main.def.width / 2;
      // Into the junction along the street.
      const sgn = end === 0 ? -1 : 1;
      const back = Math.round((mhw + 4) / s.ds);
      const k = end === 0 ? Math.min(s.n - 1, back) : Math.max(0, s.n - 1 - back);
      const dx = s.tx[k]! * sgn;
      const dz = s.tz[k]! * sgn;
      // Right of the travel direction: -(left of the tangent) * sgn.
      light(s.x[k]! - s.leftX(k) * sgn * (hw + POLE), s.z[k]! - s.leftZ(k) * sgn * (hw + POLE), dx, dz, 'B');
      const q = main.nearest(ex, ez);
      if (junctions.some(([r, i]) => r === main && Math.abs(i - q.i) * main.ds < 20)) continue;
      junctions.push([main, q.i]);
      for (const dir of [1, -1]) {
        const j = main.closed ? main.wrap(q.i - dir * Math.round((hw + 4) / main.ds)) : Math.max(0, Math.min(main.n - 1, q.i - dir * Math.round((hw + 4) / main.ds)));
        light(main.x[j]! - main.leftX(j) * dir * (mhw + POLE), main.z[j]! - main.leftZ(j) * dir * (mhw + POLE), main.tx[j]! * dir, main.tz[j]! * dir, 'A');
      }
    }
  }
  // Lamps along every street, staggered from one side to the other.
  for (const s of streets) {
    const hw = s.def.width / 2;
    const step = Math.round(22 / s.ds);
    for (let i = step, side = 1; i < s.n - step; i += step, side = -side) {
      const x = s.x[i]! + s.leftX(i) * side * (hw + POLE);
      const z = s.z[i]! + s.leftZ(i) * side * (hw + POLE);
      if (nearOther(s, x, z, 14)) continue;
      // The arm reaches out over the road.
      lamp(x, z, s.y[i]! + 7.3, Math.atan2(-s.leftX(i) * side, -s.leftZ(i) * side));
    }
  }
  fur.finish(physics);
  details.add(fur.group);


  // Traffic-light cycle: the through roads (A) and the streets running into them (B) take turns.
  const on = (mat: THREE.MeshBasicMaterial, lit: boolean, hex: number): void => {
    mat.color.setHex(hex).multiplyScalar(lit ? 1 : 0.12);
  };
  const update = (t: number): void => {
    const c = t % 24;
    for (const [grp, offset] of [['A', 0], ['B', 12]] as const) {
      const p = (c - offset + 24) % 24;
      on(lampMats[`${grp}green`]!, p < 9, lampColors.green);
      on(lampMats[`${grp}amber`]!, p >= 9 && p < 11.5, lampColors.amber);
      on(lampMats[`${grp}red`]!, p >= 11.5, lampColors.red);
    }
    skyscrapers.update(t);
    metro?.update(t);
  };
  update(0);

  const square = (x: number, z: number, h: number): [number, number][] => [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];
  const landmarks = [...plan.twins.map(([x, z]) => square(x, z, 31.7)), ...(plan.landmark ? [square(...plan.landmark, 21)] : [])];
  // The metro's piers: no forest tree or grass there either.
  for (const [x, z] of piers) landmarks.push(square(x, z, 2.5));
  if (plan.carPark) {
    const [x0, z0, x1, z1] = plan.carPark;
    landmarks.push([[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
  }
  return { group, details, furniture: fur, bounds: plan.bounds, landmarks, update, skyscrapers, streetTrees };
}
