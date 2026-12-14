/**
 * Facade textures for the city's buildings, one tile = 4 bays x 4 storeys = 16 m x 14 m, drawn at
 * 32 px a metre with what makes a wall read as built: window openings set back in the wall with
 * their reveals, frames and mullions, stone sills and lintels on the brick, aluminium on the
 * offices, a curtain wall of mullions and spandrels on the glass towers; inside, blinds and
 * curtains at random heights. Three maps from one layout:
 *
 * - colour (photo wall, frames, glass dark: it is the environment's reflection that lights it);
 * - normals (reveals facing in, sills facing up, lintels down, mullions raised);
 * - roughness (G) and metalness (B): glass smooth, frames satin, walls matte.
 */
import * as THREE from 'three';
import { drawPhoto } from '../render/photo';

export type Facade = 'glass' | 'office' | 'brick' | 'concrete';
export const TILE_W = 16;
export const TILE_H = 14;
/** Canvas size of one tile. */
const W = 512;
const H = 448;
const BAY = W / 4;
const STOREY = H / 4;

export interface FacadeMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  /** The windows (x, y, w, h) in a 256 x 224 tile, for the lit windows at night. */
  windows: [number, number, number, number][];
}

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

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return [c, c.getContext('2d')!];
}

function texture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Normal-map colour for a slope facing (nx, ny) (ny up), of strength k. */
const nrm = (nx: number, ny: number, k = 0.7): string => {
  const z = Math.sqrt(Math.max(0, 1 - (nx * k) ** 2 - (ny * k) ** 2));
  return `rgb(${Math.round((nx * k * 0.5 + 0.5) * 255)},${Math.round((ny * k * 0.5 + 0.5) * 255)},${Math.round((z * 0.5 + 0.5) * 255)})`;
};
const FLAT = nrm(0, 0);

/** Layout of one kind: the openings in a bay (x, y, w, h from the bay's top left, canvas px). */
function opening(kind: Facade): [number, number, number, number] {
  switch (kind) {
    case 'glass':
      return [0, 0, BAY, STOREY - 22];
    case 'office':
      return [10, 22, BAY - 20, 64];
    case 'brick':
      return [34, 20, 60, 70];
    default:
      return [26, 22, 76, 66];
  }
}

export function facadeMaps(kind: Facade, seed: number): FacadeMaps {
  const r = rng(seed);
  const [cc, g] = canvas();
  const [nc, n] = canvas();
  const [rc, q] = canvas();
  // Walls.
  if (kind === 'glass') {
    g.fillStyle = '#4f5d6b';
    g.fillRect(0, 0, W, H);
  } else if (kind === 'office') drawPhoto(g, 'white_plaster_rough_01', 0, 0, W, H, '#e4dccb', 4, 4);
  else if (kind === 'brick') drawPhoto(g, 'brick_wall_02', 0, 0, W, H, '#ffffff', 6, 5);
  else drawPhoto(g, 'concrete_wall_003', 0, 0, W, H, '#d6d2ca', 4, 4);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, W, H);
  // Roughness (G) and metalness (B): matte wall.
  q.fillStyle = kind === 'glass' ? 'rgb(0,90,180)' : 'rgb(0,235,0)';
  q.fillRect(0, 0, W, H);

  const frame = kind === 'office' || kind === 'glass' ? '#6d7378' : kind === 'brick' ? '#efeee8' : '#d8d6d0';
  const stone = kind === 'brick' ? '#cfc6b4' : '#bdb9b1';
  const windows: FacadeMaps['windows'] = [];
  const [ox, oy, ow, oh] = opening(kind);
  for (let fy = 0; fy < 4; fy++) {
    // Floor slab line: a shadowed groove on the plaster and concrete, spandrel on glass.
    if (kind === 'glass') {
      g.fillStyle = '#39434d';
      g.fillRect(0, fy * STOREY + STOREY - 22, W, 22);
      q.fillStyle = 'rgb(0,140,160)';
      q.fillRect(0, fy * STOREY + STOREY - 22, W, 22);
    } else if (kind !== 'brick') {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(0, fy * STOREY + STOREY - 4, W, 3);
      n.fillStyle = nrm(0, -1);
      n.fillRect(0, fy * STOREY + STOREY - 4, W, 2);
      n.fillStyle = nrm(0, 1);
      n.fillRect(0, fy * STOREY + STOREY - 2, W, 2);
    }
    for (let bx = 0; bx < 4; bx++) {
      const x = bx * BAY + ox;
      const y = fy * STOREY + oy;
      windows.push([x / 2, y / 2, ow / 2, oh / 2]);
      // Inside: dark glass, the sky's tint at the top; blinds or curtains part way down.
      const v = 34 + r() * 26;
      const grad = g.createLinearGradient(0, y, 0, y + oh);
      grad.addColorStop(0, `rgb(${v + 30},${v + 38},${v + 50})`);
      grad.addColorStop(1, `rgb(${v * 0.7},${v * 0.75},${v * 0.85})`);
      g.fillStyle = grad;
      g.fillRect(x, y, ow, oh);
      const blind = r();
      if (kind !== 'glass' && blind < 0.45) {
        const bh = oh * (0.15 + r() * 0.7);
        g.fillStyle = r() < 0.5 ? 'rgba(225,218,200,0.85)' : 'rgba(200,205,210,0.8)';
        g.fillRect(x + 2, y + 2, ow - 4, bh);
        g.fillStyle = 'rgba(0,0,0,0.08)';
        for (let k = y + 4; k < y + bh; k += 5) g.fillRect(x + 2, k, ow - 4, 1);
      } else if (kind !== 'glass' && blind < 0.6) {
        g.fillStyle = r() < 0.5 ? 'rgba(170,60,50,0.55)' : 'rgba(230,225,210,0.6)';
        g.fillRect(x + 2, y + 2, ow * 0.22, oh - 4);
        g.fillRect(x + ow * 0.78 - 2, y + 2, ow * 0.22, oh - 4);
      } else if (kind === 'glass' && blind < 0.3) {
        g.fillStyle = 'rgba(190,195,200,0.35)';
        g.fillRect(x, y, ow, oh * (0.2 + r() * 0.5));
      }
      // Glass: smooth, a little metallic (darker, mirror-like).
      q.fillStyle = kind === 'glass' ? 'rgb(0,12,190)' : 'rgb(0,20,120)';
      q.fillRect(x, y, ow, oh);
      // Frames and mullions (raised), the frame's colour and satin finish.
      const fw = kind === 'glass' ? 5 : 4;
      const bars: [number, number, number, number][] = [
        [x, y, ow, fw],
        [x, y + oh - fw, ow, fw],
        [x, y, fw, oh],
        [x + ow - fw, y, fw, oh],
      ];
      if (kind === 'glass') bars.push([x + ow / 2 - 3, y, 6, oh]);
      else if (kind === 'office') bars.push([x + ow / 3 - 2, y, 4, oh], [x + (2 * ow) / 3 - 2, y, 4, oh]);
      else bars.push([x + ow / 2 - 2, y, 4, oh], [x, y + oh * 0.3, ow, 4]);
      for (const [bx2, by, bw, bh] of bars) {
        g.fillStyle = frame;
        g.fillRect(bx2, by, bw, bh);
        q.fillStyle = kind === 'office' || kind === 'glass' ? 'rgb(0,110,200)' : 'rgb(0,130,0)';
        q.fillRect(bx2, by, bw, bh);
        // Raised: lit edge up/left, shaded down/right.
        n.fillStyle = bw > bh ? nrm(0, 1) : nrm(-1, 0);
        n.fillRect(bx2, by, bw > bh ? bw : 1, bw > bh ? 1 : bh);
        n.fillStyle = bw > bh ? nrm(0, -1) : nrm(1, 0);
        n.fillRect(bw > bh ? bx2 : bx2 + bw - 1, bw > bh ? by + bh - 1 : by, bw > bh ? bw : 1, bw > bh ? 1 : bh);
      }
      if (kind === 'glass') continue;
      // Reveals round the opening (set back in the wall): facing in from each side.
      const rv = kind === 'brick' ? 7 : 5;
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(x - rv, y - rv, ow + 2 * rv, rv);
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.fillRect(x - rv, y, rv, oh);
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(x + ow, y, rv, oh);
      n.fillStyle = nrm(0, -1, 0.9);
      n.fillRect(x - rv, y - rv, ow + 2 * rv, rv);
      n.fillStyle = nrm(1, 0, 0.9);
      n.fillRect(x - rv, y, rv, oh);
      n.fillStyle = nrm(-1, 0, 0.9);
      n.fillRect(x + ow, y, rv, oh);
      // Sill below (stone, catching the light; its front edge shaded) and, on brick, a lintel.
      const sy = y + oh;
      g.fillStyle = stone;
      g.fillRect(x - rv - 4, sy, ow + 2 * rv + 8, 7);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(x - rv - 4, sy + 7, ow + 2 * rv + 8, 3);
      n.fillStyle = nrm(0, 1, 0.9);
      n.fillRect(x - rv - 4, sy, ow + 2 * rv + 8, 4);
      n.fillStyle = nrm(0, -1, 0.9);
      n.fillRect(x - rv - 4, sy + 5, ow + 2 * rv + 8, 4);
      q.fillStyle = 'rgb(0,200,0)';
      q.fillRect(x - rv - 4, sy, ow + 2 * rv + 8, 9);
      if (kind === 'brick') {
        g.fillStyle = stone;
        g.fillRect(x - rv - 3, y - rv - 10, ow + 2 * rv + 6, 10);
        n.fillStyle = nrm(0, 1, 0.5);
        n.fillRect(x - rv - 3, y - rv - 10, ow + 2 * rv + 6, 2);
      }
    }
  }
  // Weathering: streaks under the sills, a darker base.
  g.fillStyle = 'rgba(40,35,30,0.05)';
  for (let k = 0; k < 120; k++) g.fillRect(r() * W, r() * H, 1 + r() * 2, 10 + r() * 50);
  const map = texture(cc, true);
  const normalMap = texture(nc, false);
  const roughnessMap = texture(rc, false);
  return { map, normalMap, roughnessMap, windows };
}

/** Generic trades for the shop signs (no brand). */
const TRADES = ['CAFÉ', 'BAR', 'PHARMACIE', 'BOULANGERIE', 'TABAC', 'FLEURS', 'PIZZERIA', 'OPTIQUE', 'LIBRAIRIE', 'ÉPICERIE', 'BOUCHERIE', 'MODE', 'BANQUE', 'COIFFURE'];

/**
 * Ground-floor shops, one tile = 16 m x 4.5 m (four shopfronts), 64 px a metre: stone pilasters, a
 * sign on the fascia, a glazed front in aluminium frames with its door and stallriser, the shop
 * lit warm inside (shelves, counters). Colour, normals, roughness/metalness and the night glow.
 */
export function shopMaps(seed: number): FacadeMaps & { glow: THREE.CanvasTexture } {
  const r = rng(seed);
  const w = 1024;
  const h = 288;
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [nc, n] = mk();
  const [rc, q] = mk();
  const [ec, e] = mk();
  // Signs without repeats within the tile.
  const trades = [...TRADES].sort(() => r() - 0.5);
  drawPhoto(g, 'rustic_stone_wall', 0, 0, w, h, '#cfc8bb', 4, 1);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, w, h);
  q.fillStyle = 'rgb(0,230,0)';
  q.fillRect(0, 0, w, h);
  e.fillStyle = '#000';
  e.fillRect(0, 0, w, h);
  const paints = ['#1f3b2f', '#5a1e1e', '#1d2c45', '#2b2b2b', '#6b4a22', '#244f5a'];
  const windows: FacadeMaps['windows'] = [];
  for (let s = 0; s < 4; s++) {
    const x0 = s * 256 + 18;
    const sw = 220;
    // Fascia with the sign.
    const paint = paints[Math.floor(r() * paints.length)]!;
    g.fillStyle = paint;
    g.fillRect(x0, 22, sw, 40);
    g.fillStyle = '#efe6cf';
    g.font = 'bold 26px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(trades[s]!, x0 + sw / 2, 43, sw - 20);
    n.fillStyle = nrm(0, 1, 0.6);
    n.fillRect(x0, 22, sw, 2);
    n.fillStyle = nrm(0, -1, 0.6);
    n.fillRect(x0, 60, sw, 2);
    // The glazed front: inside lit warm, shelves, a counter; frames; the door on one side.
    const gy = 72;
    const gh = h - gy - 26;
    const inside = g.createLinearGradient(0, gy, 0, gy + gh);
    const warm = 150 + r() * 60;
    inside.addColorStop(0, `rgb(${warm},${warm * 0.88},${warm * 0.68})`);
    inside.addColorStop(1, `rgb(${warm * 0.45},${warm * 0.38},${warm * 0.3})`);
    g.fillStyle = inside;
    g.fillRect(x0, gy, sw, gh);
    g.fillStyle = 'rgba(60,40,25,0.5)';
    for (let k = 0; k < 4; k++) g.fillRect(x0 + 8, gy + 30 + k * 34, sw - 70, 5);
    for (let k = 0; k < 22; k++) {
      g.fillStyle = `hsla(${r() * 360},45%,55%,0.7)`;
      g.fillRect(x0 + 10 + r() * (sw - 80), gy + 12 + Math.floor(r() * 4) * 34, 6 + r() * 10, 16);
    }
    e.fillStyle = `rgb(${warm},${warm * 0.85},${warm * 0.6})`;
    e.fillRect(x0, gy, sw, gh);
    windows.push([x0 / 2, gy / 2, sw / 2, gh / 2]);
    q.fillStyle = 'rgb(0,15,60)';
    q.fillRect(x0, gy, sw, gh);
    // Reflection on the glass, frames and the door.
    const refl = g.createLinearGradient(x0, gy, x0 + sw, gy + gh);
    refl.addColorStop(0, 'rgba(255,255,255,0.22)');
    refl.addColorStop(0.5, 'rgba(255,255,255,0.03)');
    refl.addColorStop(1, 'rgba(255,255,255,0.12)');
    g.fillStyle = refl;
    g.fillRect(x0, gy, sw, gh);
    const frame = r() < 0.5 ? '#2a2c2e' : paint;
    const door = s % 2 === 0 ? x0 + sw - 62 : x0;
    const bars: [number, number, number, number][] = [
      [x0, gy, sw, 6],
      [x0, gy + gh - 6, sw, 6],
      [x0, gy, 6, gh],
      [x0 + sw - 6, gy, 6, gh],
      [door + (s % 2 === 0 ? 0 : 56), gy, 6, gh],
      [x0, gy + 52, sw, 4],
    ];
    for (const [bx, by, bw, bh] of bars) {
      g.fillStyle = frame;
      g.fillRect(bx, by, bw, bh);
      q.fillStyle = 'rgb(0,100,180)';
      q.fillRect(bx, by, bw, bh);
      e.fillStyle = '#000';
      e.fillRect(bx, by, bw, bh);
    }
    // Stallriser under the glass, the door's handle.
    g.fillStyle = paint;
    g.fillRect(x0, gy + gh, sw, 26);
    g.fillStyle = '#c9b27a';
    g.fillRect(door + (s % 2 === 0 ? 10 : 44), gy + gh / 2, 3, 26);
    // The opening set back from the stone: reveals.
    n.fillStyle = nrm(0, -1, 0.9);
    n.fillRect(x0, gy - 4, sw, 4);
    n.fillStyle = nrm(1, 0, 0.9);
    n.fillRect(x0 - 4, gy, 4, gh + 26);
    n.fillStyle = nrm(-1, 0, 0.9);
    n.fillRect(x0 + sw, gy, 4, gh + 26);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x0, gy - 4, sw, 4);
  }
  // Pilasters between the shops: raised edges.
  for (const px of [0, 256, 512, 768, 1024]) {
    n.fillStyle = nrm(-1, 0, 0.5);
    n.fillRect(px - 18, 0, 2, h);
    n.fillStyle = nrm(1, 0, 0.5);
    n.fillRect(px + 16, 0, 2, h);
  }
  const tex = (c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => texture(c, srgb);
  return { map: tex(cc, true), normalMap: tex(nc, false), roughnessMap: tex(rc, false), glow: tex(ec, true), windows };
}

/** Awning cloth: stripes, a scalloped hem (alpha). */
export function awningTexture(seed: number): THREE.CanvasTexture {
  const r = rng(seed);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  const pairs = [
    ['#8c1f1f', '#efe9dc'],
    ['#1f4d2c', '#efe9dc'],
    ['#1e3a66', '#efe9dc'],
    ['#b8862a', '#f2ede0'],
    ['#2d2d2d', '#d8d2c4'],
  ];
  // Four cloths a texture (rows), picked per awning by its v.
  for (let k = 0; k < 4; k++) {
    const [a, b] = pairs[Math.floor(r() * pairs.length)]!;
    const y = k * 32;
    for (let x = 0; x < 256; x += 16) {
      g.fillStyle = (x / 16) % 2 ? a : b;
      g.fillRect(x, y, 16, 26);
    }
    for (let x = 0; x < 256; x += 16) {
      g.fillStyle = (x / 16) % 2 ? a : b;
      g.beginPath();
      g.arc(x + 8, y + 26, 8, 0, Math.PI);
      g.fill();
    }
  }
  const t = texture(c, true);
  return t;
}

/**
 * A house's wall, one tile = 8 m x 3 m (a storey, two windows), 64 px a metre: rendered plaster
 * in the house's colour, windows set back with white frames and a cross bar, louvred shutters
 * folded back, stone sills.
 */
export function houseMaps(wall: string, seed: number): FacadeMaps {
  const r = rng(seed);
  const w = 512;
  const h = 192;
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [nc, n] = mk();
  const [rc, q] = mk();
  drawPhoto(g, 'white_plaster_rough_01', 0, 0, w, h, wall, 4, 1.5);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, w, h);
  q.fillStyle = 'rgb(0,235,0)';
  q.fillRect(0, 0, w, h);
  const shutter = ['#3f6b4a', '#2f5a7a', '#7a4a2a', '#8a8a82', '#a3532f'][Math.floor(r() * 5)]!;
  const windows: FacadeMaps['windows'] = [];
  for (let k = 0; k < 2; k++) {
    const ww = 72;
    const wh = 92;
    const x = k * 256 + 128 - ww / 2;
    const y = 40;
    windows.push([x / 2, y / 2, ww / 2, wh / 2]);
    // Glass with a curtain, the frame and its cross bar.
    g.fillStyle = '#2c3640';
    g.fillRect(x, y, ww, wh);
    g.fillStyle = 'rgba(235,230,215,0.6)';
    g.fillRect(x + 4, y + 4, ww * 0.3, wh - 8);
    q.fillStyle = 'rgb(0,20,110)';
    q.fillRect(x, y, ww, wh);
    g.fillStyle = '#f1efe8';
    for (const [bx, by, bw, bh] of [
      [x, y, ww, 5],
      [x, y + wh - 5, ww, 5],
      [x, y, 5, wh],
      [x + ww - 5, y, 5, wh],
      [x + ww / 2 - 2, y, 4, wh],
      [x, y + wh * 0.4, ww, 4],
    ] as const) {
      g.fillRect(bx, by, bw, bh);
      q.fillStyle = 'rgb(0,120,0)';
      q.fillRect(bx, by, bw, bh);
      g.fillStyle = '#f1efe8';
    }
    // Reveals.
    n.fillStyle = nrm(0, -1, 0.9);
    n.fillRect(x - 5, y - 5, ww + 10, 5);
    n.fillStyle = nrm(1, 0, 0.9);
    n.fillRect(x - 5, y, 5, wh);
    n.fillStyle = nrm(-1, 0, 0.9);
    n.fillRect(x + ww, y, 5, wh);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(x - 5, y - 5, ww + 10, 5);
    // Shutters, louvred, either side.
    for (const sx of [x - 5 - ww / 2, x + ww + 5]) {
      g.fillStyle = shutter;
      g.fillRect(sx, y - 2, ww / 2, wh + 4);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let ly = y + 4; ly < y + wh; ly += 7) g.fillRect(sx + 3, ly, ww / 2 - 6, 2);
      for (let ly = y + 4; ly < y + wh; ly += 7) {
        n.fillStyle = nrm(0, 1, 0.6);
        n.fillRect(sx + 3, ly + 2, ww / 2 - 6, 2);
      }
      q.fillStyle = 'rgb(0,150,0)';
      q.fillRect(sx, y - 2, ww / 2, wh + 4);
    }
    // Sill.
    g.fillStyle = '#d6cfc0';
    g.fillRect(x - 8, y + wh, ww + 16, 8);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x - 8, y + wh + 8, ww + 16, 3);
    n.fillStyle = nrm(0, 1, 0.9);
    n.fillRect(x - 8, y + wh, ww + 16, 4);
  }
  // A shadow line under the eaves at the tile's top, damp at its foot.
  g.fillStyle = 'rgba(0,0,0,0.08)';
  g.fillRect(0, 0, w, 6);
  return { map: texture(cc, true), normalMap: texture(nc, false), roughnessMap: texture(rc, false), windows };
}

/**
 * A warehouse's cladding, one tile = 16 m x 12 m (32 px a metre): profiled steel sheet (ribs every
 * 25 cm, in relief), a roller door with its slats and guides, a personnel door, a band of
 * translucent panels high up, rust and grime at the foot.
 */
export function shedMaps(colour: string, seed: number): FacadeMaps {
  const r = rng(seed);
  const w = 512;
  const h = 384;
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [nc, n] = mk();
  const [rc, q] = mk();
  g.fillStyle = colour;
  g.fillRect(0, 0, w, h);
  q.fillStyle = 'rgb(0,140,90)';
  q.fillRect(0, 0, w, h);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, w, h);
  // Ribs: a trapezoid profile every 8 px.
  for (let x = 0; x < w; x += 8) {
    n.fillStyle = nrm(-1, 0, 0.7);
    n.fillRect(x, 0, 1, h);
    n.fillStyle = nrm(1, 0, 0.7);
    n.fillRect(x + 3, 0, 1, h);
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(x + 1, 0, 2, h);
    g.fillStyle = 'rgba(0,0,0,0.1)';
    g.fillRect(x + 3, 0, 1, h);
  }
  // Translucent panels high up (10 to 11 m).
  g.fillStyle = 'rgba(225,232,226,0.8)';
  g.fillRect(0, h - 11 * 32, w, 32);
  q.fillStyle = 'rgb(0,60,0)';
  q.fillRect(0, h - 11 * 32, w, 32);
  // Roller door: 5 m x 5.5 m, slats, guides, a kerb and bollards' shadow.
  const dx = 3 * 32;
  const dw = 5 * 32;
  const dh = 5.5 * 32;
  const dy = h - dh;
  g.fillStyle = '#9aa0a4';
  g.fillRect(dx, dy, dw, dh);
  for (let y = dy; y < h; y += 6) {
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(dx, y, dw, 1);
    n.fillStyle = nrm(0, -1, 0.6);
    n.fillRect(dx, y, dw, 1);
    n.fillStyle = nrm(0, 1, 0.6);
    n.fillRect(dx, y + 1, dw, 1);
  }
  q.fillStyle = 'rgb(0,120,150)';
  q.fillRect(dx, dy, dw, dh);
  g.fillStyle = '#3a3d40';
  g.fillRect(dx - 6, dy - 14, dw + 12, 14);
  g.fillRect(dx - 6, dy, 6, dh);
  g.fillRect(dx + dw, dy, 6, dh);
  n.fillStyle = nrm(0, -1, 0.9);
  n.fillRect(dx - 6, dy, dw + 12, 3);
  // Yellow kerb marks either side of the door.
  g.fillStyle = '#d8b02a';
  g.fillRect(dx - 14, h - 32, 8, 32);
  g.fillRect(dx + dw + 6, h - 32, 8, 32);
  // Personnel door with its canopy.
  const px = 11 * 32;
  g.fillStyle = '#2f4f6f';
  g.fillRect(px, h - 2.2 * 32, 1 * 32, 2.2 * 32);
  g.fillStyle = '#c9c9c4';
  g.fillRect(px + 25, h - 1.2 * 32, 3, 10);
  g.fillStyle = '#3a3d40';
  g.fillRect(px - 6, h - 2.4 * 32, 1 * 32 + 12, 6);
  // Grime and rust at the foot, streaks from the gutter.
  const foot = g.createLinearGradient(0, h - 40, 0, h);
  foot.addColorStop(0, 'rgba(60,45,30,0)');
  foot.addColorStop(1, 'rgba(60,45,30,0.4)');
  g.fillStyle = foot;
  g.fillRect(0, h - 40, w, 40);
  for (let k = 0; k < 80; k++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '110,60,30' : '40,35,30'},${0.05 + r() * 0.1})`;
    g.fillRect(r() * w, 0, 1 + r() * 3, 20 + r() * 140);
  }
  return { map: texture(cc, true), normalMap: texture(nc, false), roughnessMap: texture(rc, false), windows: [] };
}

/**
 * A village house's wall, one tile = 4 m x `storey` m (a floor, one window), 64 px a metre: old
 * lime plaster in the house's colour, worn through to the stone in patches, a window set back in a
 * stone surround with its sill, louvred shutters folded back (or half closed), rain streaks under
 * the sill, damp at the foot. `windows` in a 128 px wide tile (for windowGlow at that size).
 */
export function villageMaps(wall: string, shutter: string, seed: number, storey = 3, stone = false): FacadeMaps {
  const r = rng(seed);
  const w = 256;
  const h = Math.round(storey * 64);
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [nc, n] = mk();
  const [rc, q] = mk();
  drawPhoto(g, stone ? 'rustic_stone_wall' : 'white_plaster_rough_01', 0, 0, w, h, wall, 2, storey / 2);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, w, h);
  q.fillStyle = 'rgb(0,240,0)';
  q.fillRect(0, 0, w, h);
  // Plaster worn through to the stone: patches with a lip (the plaster's edge stands proud).
  for (let k = 0; k < 2; k++) {
    if (stone || r() < 0.35) continue;
    const px = r() * w;
    const py = r() * h;
    const pw = 24 + r() * 40;
    const ph = 14 + r() * 26;
    // (Ragged: a few overlapping blobs, half see-through, so the patch has no clean outline.)
    g.save();
    g.globalAlpha = 0.5;
    g.beginPath();
    for (let b = 0; b < 4; b++) g.ellipse(px + (r() - 0.5) * pw * 0.6, py + (r() - 0.5) * ph * 0.5, (pw / 3) * (0.6 + r() * 0.6), (ph / 3) * (0.6 + r() * 0.6), r() * 3, 0, Math.PI * 2);
    g.clip();
    drawPhoto(g, 'rustic_stone_wall', px - pw, py - ph, pw * 2, ph * 2, '#a89c88', 1, 1);
    g.restore();
    n.strokeStyle = nrm(0, 1, 0.5);
    n.lineWidth = 2;
    n.beginPath();
    n.ellipse(px, py, pw / 2, ph / 2, 0, Math.PI, Math.PI * 2);
    n.stroke();
  }
  // Blotches of damp and sun-bleach.
  for (let k = 0; k < 30; k++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '255,245,225' : '70,55,35'},${r() * 0.06})`;
    g.beginPath();
    g.arc(r() * w, r() * h, 6 + r() * 24, 0, Math.PI * 2);
    g.fill();
  }
  // The window: 1.1 m x 1.7 m, its stone surround 12 cm wide.
  const ww = 70;
  const wh = Math.min(108, h - 70);
  const x = (w - ww) / 2;
  const y = Math.round(h * 0.25);
  const st = 8;
  g.fillStyle = '#d8ccb4';
  g.fillRect(x - st, y - st, ww + 2 * st, wh + st);
  g.fillStyle = 'rgba(0,0,0,0.08)';
  for (let k = 0; k < 6; k++) g.fillRect(x - st, y - st + k * ((wh + st) / 6), ww + 2 * st, 1);
  n.fillStyle = nrm(0, 1, 0.4);
  n.fillRect(x - st, y - st, ww + 2 * st, 2);
  n.fillStyle = nrm(-1, 0, 0.4);
  n.fillRect(x - st, y - st, 2, wh + st);
  n.fillStyle = nrm(1, 0, 0.4);
  n.fillRect(x + ww + st - 2, y - st, 2, wh + st);
  // Reveals (the wall's depth), then the glass behind a frame with its glazing bars.
  g.fillStyle = '#8f8574';
  g.fillRect(x, y, ww, wh);
  n.fillStyle = nrm(0, -1, 0.9);
  n.fillRect(x, y, ww, 7);
  n.fillStyle = nrm(1, 0, 0.9);
  n.fillRect(x, y, 6, wh);
  n.fillStyle = nrm(-1, 0, 0.9);
  n.fillRect(x + ww - 6, y, 6, wh);
  const gx = x + 6;
  const gy = y + 7;
  const gw = ww - 12;
  const gh = wh - 7;
  const glass = g.createLinearGradient(0, gy, 0, gy + gh);
  glass.addColorStop(0, '#3a4650');
  glass.addColorStop(1, '#1d242a');
  g.fillStyle = glass;
  g.fillRect(gx, gy, gw, gh);
  if (r() < 0.6) {
    g.fillStyle = 'rgba(236,230,214,0.55)';
    g.fillRect(gx + 2, gy + 2, gw * (0.2 + r() * 0.2), gh - 4);
  }
  q.fillStyle = 'rgb(0,25,110)';
  q.fillRect(gx, gy, gw, gh);
  const frame = r() < 0.5 ? '#efe9dc' : '#6b4a2f';
  g.fillStyle = frame;
  for (const [bx, by, bw, bh] of [
    [gx, gy, gw, 4],
    [gx, gy + gh - 4, gw, 4],
    [gx, gy, 4, gh],
    [gx + gw - 4, gy, 4, gh],
    [gx + gw / 2 - 2, gy, 4, gh],
    [gx, gy + gh / 3, gw, 3],
    [gx, gy + (2 * gh) / 3, gw, 3],
  ] as const) {
    g.fillRect(bx, by, bw, bh);
    q.fillStyle = 'rgb(0,150,0)';
    q.fillRect(bx, by, bw, bh);
  }
  // Louvred shutters: folded back against the wall, or one half closed over the window.
  const louvre = (sx: number, sw: number): void => {
    g.fillStyle = shutter;
    g.fillRect(sx, y - 2, sw, wh + 2);
    for (let ly = y + 3; ly < y + wh - 2; ly += 6) {
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(sx + 3, ly, sw - 6, 2);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(sx + 3, ly + 2, sw - 6, 1);
      n.fillStyle = nrm(0, 1, 0.7);
      n.fillRect(sx + 3, ly + 2, sw - 6, 2);
      n.fillStyle = nrm(0, -1, 0.5);
      n.fillRect(sx + 3, ly, sw - 6, 1);
    }
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(sx, y - 2, 2, wh + 2);
    g.fillRect(sx + sw - 2, y - 2, 2, wh + 2);
    // Faded paint.
    for (let k = 0; k < 20; k++) {
      g.fillStyle = `rgba(255,255,255,${r() * 0.08})`;
      g.fillRect(sx + r() * sw, y + r() * wh, 2 + r() * 6, 1 + r() * 4);
    }
    q.fillStyle = 'rgb(0,170,0)';
    q.fillRect(sx, y - 2, sw, wh + 2);
  };
  const half = ww / 2;
  if (r() < 0.25) {
    louvre(x, half);
    louvre(x + ww + st + 2, half);
  } else {
    louvre(x - st - 2 - half, half);
    louvre(x + ww + st + 2, half);
  }
  // The sill: stone, standing out, its shadow and the streaks the rain leaves below.
  g.fillStyle = '#d2c6ae';
  g.fillRect(x - st - 4, y + wh, ww + 2 * st + 8, 8);
  n.fillStyle = nrm(0, 1, 0.95);
  n.fillRect(x - st - 4, y + wh, ww + 2 * st + 8, 3);
  n.fillStyle = nrm(0, -1, 0.8);
  n.fillRect(x - st - 4, y + wh + 6, ww + 2 * st + 8, 2);
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.fillRect(x - st - 4, y + wh + 8, ww + 2 * st + 8, 3);
  for (let k = 0; k < 7; k++) {
    const sx = x - st + r() * (ww + 2 * st);
    const grad = g.createLinearGradient(0, y + wh + 10, 0, y + wh + 10 + 30 + r() * 30);
    grad.addColorStop(0, 'rgba(50,40,30,0.16)');
    grad.addColorStop(1, 'rgba(50,40,30,0)');
    g.fillStyle = grad;
    g.fillRect(sx, y + wh + 10, 2 + r() * 3, 60);
  }
  // Shadow under the floor above (a string course), damp at the tile's foot.
  g.fillStyle = 'rgba(0,0,0,0.1)';
  g.fillRect(0, 0, w, 4);
  const foot = g.createLinearGradient(0, h - 18, 0, h);
  foot.addColorStop(0, 'rgba(60,50,35,0)');
  foot.addColorStop(1, 'rgba(60,50,35,0.12)');
  g.fillStyle = foot;
  g.fillRect(0, h - 18, w, 18);
  return { map: texture(cc, true), normalMap: texture(nc, false), roughnessMap: texture(rc, false), windows: [[gx / 2, gy / 2, gw / 2, gh / 2]] };
}

/** A wrought-iron balcony railing (alpha): top rail, bars, a scroll now and then. 1 m a tile. */
export function railingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1f1d1b';
  g.fillRect(0, 0, 128, 8);
  g.fillRect(0, 120, 128, 8);
  for (let x = 4; x < 128; x += 16) g.fillRect(x, 0, 4, 128);
  g.strokeStyle = '#1f1d1b';
  g.lineWidth = 3;
  for (const cx of [32, 96]) {
    g.beginPath();
    g.arc(cx - 4, 64, 10, 0, Math.PI * 2);
    g.stroke();
  }
  return texture(c, true);
}

/** Profiled steel roofing, 4 m a tile, the ribs across v (they run along u: round an arch). */
export function ribbedSheet(colour: string, seed: number): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const r = rng(seed);
  const s = 256;
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [nc, n] = mk();
  g.fillStyle = colour;
  g.fillRect(0, 0, s, s);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, s, s);
  for (let y = 0; y < s; y += 16) {
    n.fillStyle = nrm(0, 1, 0.7);
    n.fillRect(0, y, s, 3);
    n.fillStyle = nrm(0, -1, 0.7);
    n.fillRect(0, y + 6, s, 3);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(0, y, s, 3);
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.fillRect(0, y + 6, s, 3);
  }
  // Laps between sheets, streaks of grime and rust down the slope.
  g.fillStyle = 'rgba(0,0,0,0.15)';
  for (let x = 0; x < s; x += 64) g.fillRect(x, 0, 2, s);
  for (let k = 0; k < 40; k++) {
    g.fillStyle = `rgba(${r() < 0.4 ? '120,70,35' : '40,38,35'},${0.04 + r() * 0.08})`;
    g.fillRect(r() * s, r() * s, 6 + r() * 30, 1 + r() * 4);
  }
  return { map: texture(cc, true), normalMap: texture(nc, false) };
}

/**
 * A hangar's sliding door leaf, one tile = the whole leaf (8.6 m x 6.6 m), 48 px a metre: steel
 * panels ribbed upright, a row of windows high up, the bottom rail and guide, a wicket door on some.
 */
export function hangarDoorMaps(seed: number, wicket: boolean): FacadeMaps {
  const r = rng(seed);
  const w = 412;
  const h = 316;
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [nc, n] = mk();
  const [rc, q] = mk();
  g.fillStyle = '#b9bdbf';
  g.fillRect(0, 0, w, h);
  n.fillStyle = FLAT;
  n.fillRect(0, 0, w, h);
  q.fillStyle = 'rgb(0,120,160)';
  q.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 12) {
    n.fillStyle = nrm(-1, 0, 0.6);
    n.fillRect(x, 0, 2, h);
    n.fillStyle = nrm(1, 0, 0.6);
    n.fillRect(x + 5, 0, 2, h);
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect(x + 5, 0, 2, h);
  }
  // Frame round the leaf, a mid rail.
  g.fillStyle = '#8b9093';
  for (const [x, y, bw, bh] of [
    [0, 0, w, 8],
    [0, h - 14, w, 14],
    [0, 0, 8, h],
    [w - 8, 0, 8, h],
    [0, 150, w, 6],
  ] as const) {
    g.fillRect(x, y, bw, bh);
    n.fillStyle = nrm(0, 1, 0.5);
    n.fillRect(x, y, bw, 2);
    n.fillStyle = nrm(0, -1, 0.5);
    n.fillRect(x, y + bh - 2, bw, 2);
  }
  // A band of wired-glass windows.
  for (let x = 20; x + 50 < w; x += 64) {
    g.fillStyle = '#4c5961';
    g.fillRect(x, 40, 50, 34);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(x + 4, 44, 20, 26);
    q.fillStyle = 'rgb(0,30,120)';
    q.fillRect(x, 40, 50, 34);
    n.fillStyle = nrm(0, -1, 0.8);
    n.fillRect(x, 40, 50, 3);
  }
  if (wicket) {
    const x = w / 2 - 24;
    g.strokeStyle = '#6f7477';
    g.lineWidth = 3;
    g.strokeRect(x, h - 14 - 100, 48, 100);
    g.fillStyle = '#d6d8d4';
    g.fillRect(x + 38, h - 70, 4, 12);
  }
  // Grime at the foot, scuffs.
  const foot = g.createLinearGradient(0, h - 60, 0, h);
  foot.addColorStop(0, 'rgba(50,45,40,0)');
  foot.addColorStop(1, 'rgba(50,45,40,0.35)');
  g.fillStyle = foot;
  g.fillRect(0, h - 60, w, 60);
  for (let k = 0; k < 30; k++) {
    g.fillStyle = `rgba(60,50,40,${r() * 0.1})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 10 + r() * 50);
  }
  return { map: texture(cc, true), normalMap: texture(nc, false), roughnessMap: texture(rc, false), windows: [] };
}

/** A control tower cab's glazing round 8 sides (u = once round): frames, tilted panes, consoles. */
export function cabGlazing(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const w = 1024;
  const h = 128;
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return [c, c.getContext('2d')!];
  };
  const [cc, g] = mk();
  const [rc, q] = mk();
  const glass = g.createLinearGradient(0, 0, 0, h);
  glass.addColorStop(0, '#2b3a44');
  glass.addColorStop(0.7, '#23313a');
  glass.addColorStop(1, '#151c21');
  g.fillStyle = glass;
  g.fillRect(0, 0, w, h);
  // Consoles and screens seen through the lower glass.
  for (let k = 0; k < 24; k++) {
    g.fillStyle = `rgba(${120 + Math.random() * 80},${180 + Math.random() * 60},255,0.35)`;
    g.fillRect(k * 43 + 10, h - 34, 14, 9);
  }
  q.fillStyle = 'rgb(0,10,200)';
  q.fillRect(0, 0, w, h);
  g.fillStyle = '#d9dcda';
  q.fillStyle = 'rgb(0,110,40)';
  for (let k = 0; k < 8; k++) {
    g.fillRect(k * 128 - 4, 0, 8, h);
    q.fillRect(k * 128 - 4, 0, 8, h);
  }
  g.fillRect(0, 0, w, 7);
  g.fillRect(0, h - 10, w, 10);
  q.fillRect(0, 0, w, 7);
  q.fillRect(0, h - 10, w, 10);
  return { map: texture(cc, true), roughnessMap: texture(rc, false) };
}

/** A sign's lettering on a transparent ground (alpha), `px` tall letters. */
export function letteringTexture(text: string, colour: string, w = 1024, h = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = colour;
  g.font = `bold ${Math.round(h * 0.72)}px Helvetica, Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 4, w - 20);
  const t = texture(c, true);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** A plain canvas of `w` x `h` px. */
function sized(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/**
 * A block's entrance, 2.4 m x 3 m at 64 px a metre: a glazed double door with a transom in a dark
 * aluminium frame, push bars, the lobby behind (a lit ceiling, a floor); `glow` lights the glass
 * at night. Roughness (G) and metalness (B) like the facades.
 */
export function entranceMaps(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const w = 154;
  const h = 192;
  const [cc, g] = sized(w, h);
  const [rc, q] = sized(w, h);
  const [ec, e] = sized(w, h);
  // Frame.
  g.fillStyle = '#34383d';
  g.fillRect(0, 0, w, h);
  q.fillStyle = 'rgb(0,90,200)';
  q.fillRect(0, 0, w, h);
  e.fillStyle = '#000';
  e.fillRect(0, 0, w, h);
  const pane = (x: number, y: number, pw: number, ph: number): void => {
    // The lobby: a warm ceiling, pale walls, a darker floor.
    const grad = g.createLinearGradient(0, y, 0, y + ph);
    grad.addColorStop(0, '#d8ccb0');
    grad.addColorStop(0.45, '#a49a88');
    grad.addColorStop(1, '#5c574f');
    g.fillStyle = grad;
    g.fillRect(x, y, pw, ph);
    // The sky's reflection across the top.
    g.fillStyle = 'rgba(190,205,220,0.22)';
    g.fillRect(x, y, pw, ph * 0.3);
    q.fillStyle = 'rgb(0,25,40)';
    q.fillRect(x, y, pw, ph);
    const eg = e.createLinearGradient(0, y, 0, y + ph);
    eg.addColorStop(0, '#ffe2b0');
    eg.addColorStop(1, '#6b5638');
    e.fillStyle = eg;
    e.fillRect(x, y, pw, ph);
  };
  // Transom over the doors, then the two leaves (a stile between them).
  pane(7, 7, w - 14, 30);
  pane(7, 45, (w - 14) / 2 - 4, h - 52);
  pane(w / 2 + 4, 45, (w - 14) / 2 - 4, h - 52);
  // Push bars in brushed steel.
  g.fillStyle = '#b8bcc0';
  g.fillRect(18, 118, (w - 14) / 2 - 26, 4);
  g.fillRect(w / 2 + 12, 118, (w - 14) / 2 - 26, 4);
  q.fillStyle = 'rgb(0,60,255)';
  q.fillRect(18, 118, w - 36, 4);
  // Kick plates.
  g.fillStyle = '#5a5f65';
  g.fillRect(7, h - 22, w - 14, 15);
  e.fillStyle = '#000';
  e.fillRect(7, h - 22, w - 14, 15);
  return { map: texture(cc, true), roughnessMap: texture(rc, false), glow: texture(ec, true) };
}

/**
 * Front doors, 1 m x 2.2 m each at 96 px a metre, side by side, one per colour: painted, six
 * raised panels (the top two glazed), a brass knob and letter plate, the frame in white.
 */
export function houseDoorTexture(colours: string[]): THREE.CanvasTexture {
  const [c, g] = sized(96 * colours.length, 212);
  colours.forEach((colour, k) => {
    g.save();
    g.translate(k * 96, 0);
    houseDoor(g, colour);
    g.restore();
  });
  return texture(c, true);
}

function houseDoor(g: CanvasRenderingContext2D, colour: string): void {
  const w = 96;
  const h = 212;
  g.fillStyle = '#eeeae0';
  g.fillRect(0, 0, w, h);
  g.fillStyle = colour;
  g.fillRect(8, 8, w - 16, h - 8);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const x = 16 + col * 36;
      const y = 18 + row * 62;
      const ph = row === 0 ? 44 : 54;
      if (row === 0) {
        g.fillStyle = '#2a333b';
        g.fillRect(x, y, 28, ph);
        g.fillStyle = 'rgba(200,210,220,0.25)';
        g.fillRect(x, y, 28, ph * 0.4);
        continue;
      }
      // A raised panel: light from above, shade below.
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.fillRect(x, y, 28, 3);
      g.fillRect(x, y, 3, ph);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x, y + ph - 3, 28, 3);
      g.fillRect(x + 25, y, 3, ph);
    }
  }
  // Knob and letter plate.
  g.fillStyle = '#c9a24a';
  g.beginPath();
  g.arc(w - 20, 118, 4, 0, Math.PI * 2);
  g.fill();
  g.fillRect(w / 2 - 12, 136, 24, 6);
}

/** A steel service door, 1 m x 2.2 m: grey paint, a vision panel, a lever, scuffs at the foot. */
export function serviceDoorTexture(): THREE.CanvasTexture {
  const w = 96;
  const h = 212;
  const [c, g] = sized(w, h);
  g.fillStyle = '#5c6166';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#7d8388';
  g.fillRect(7, 7, w - 14, h - 7);
  g.fillStyle = '#2b3136';
  g.fillRect(30, 30, 36, 50);
  g.fillStyle = '#c3c6c8';
  g.fillRect(w - 26, 112, 14, 5);
  g.fillStyle = 'rgba(40,35,30,0.35)';
  g.fillRect(7, h - 26, w - 14, 19);
  return texture(c, true);
}

/**
 * A rooftop air-conditioning unit: `side` (louvred panels in a galvanised casing, a maker's plate)
 * and `top` (two fans under round grilles). One texture per face of the box.
 */
export function acUnitTextures(): { side: THREE.CanvasTexture; top: THREE.CanvasTexture } {
  const [sc, s] = sized(128, 64);
  s.fillStyle = '#a9adb0';
  s.fillRect(0, 0, 128, 64);
  for (let k = 0; k < 2; k++) {
    const x0 = 8 + k * 60;
    s.fillStyle = '#5d6266';
    s.fillRect(x0, 8, 52, 44);
    s.fillStyle = '#c4c8ca';
    for (let y = 10; y < 52; y += 5) s.fillRect(x0 + 2, y, 48, 2);
  }
  s.fillStyle = '#e8e8e2';
  s.fillRect(10, 55, 14, 5);
  s.fillStyle = 'rgba(90,70,50,0.25)';
  s.fillRect(0, 58, 128, 6);
  const [tc, t] = sized(128, 128);
  t.fillStyle = '#b3b7ba';
  t.fillRect(0, 0, 128, 128);
  for (const cy of [32, 96]) {
    t.fillStyle = '#26292c';
    t.beginPath();
    t.arc(64, cy, 27, 0, Math.PI * 2);
    t.fill();
    // Blades, then the grille's rings and spokes over them.
    t.fillStyle = '#3d4246';
    for (let k = 0; k < 4; k++) {
      t.save();
      t.translate(64, cy);
      t.rotate((k * Math.PI) / 2 + 0.3);
      t.beginPath();
      t.ellipse(12, 0, 12, 5, 0.4, 0, Math.PI * 2);
      t.fill();
      t.restore();
    }
    t.strokeStyle = '#9aa0a4';
    t.lineWidth = 1.5;
    for (const r of [8, 15, 22, 27]) {
      t.beginPath();
      t.arc(64, cy, r, 0, Math.PI * 2);
      t.stroke();
    }
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      t.beginPath();
      t.moveTo(64, cy);
      t.lineTo(64 + Math.cos(a) * 27, cy + Math.sin(a) * 27);
      t.stroke();
    }
  }
  return { side: texture(sc, true), top: texture(tc, true) };
}

/** A wooden water tank's staves (weathered cedar, one stave every 6 px), with steel hoops. */
export function tankStavesTexture(seed: number): THREE.CanvasTexture {
  const r = rng(seed);
  const [c, g] = sized(256, 128);
  for (let x = 0; x < 256; x += 6) {
    const v = 95 + r() * 40;
    g.fillStyle = `rgb(${v},${v * 0.78},${v * 0.6})`;
    g.fillRect(x, 0, 6, 128);
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.fillRect(x, 0, 1, 128);
  }
  // Grey weathering running down.
  for (let k = 0; k < 40; k++) {
    g.fillStyle = `rgba(150,150,145,${0.1 + r() * 0.15})`;
    g.fillRect(r() * 256, 0, 2 + r() * 6, 30 + r() * 98);
  }
  for (const y of [12, 40, 66, 90, 112]) {
    g.fillStyle = '#2e2b29';
    g.fillRect(0, y, 256, 3);
    g.fillStyle = 'rgba(140,70,30,0.4)';
    g.fillRect(0, y + 3, 256, 2);
  }
  return texture(c, true);
}
