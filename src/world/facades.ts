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
