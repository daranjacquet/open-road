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
