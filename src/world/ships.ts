/**
 * A container ship: a lofted hull (flat bottom, round bilges, the bow fining to a raked stem with a
 * flared deck, the forefoot rising, a transom stern), dark above the waterline, antifouling red
 * below; hatch covers under the container bays, a forecastle, the accommodation block aft with its
 * rows of windows and bridge wings, the funnel, the mast with its radar.
 */
import * as THREE from 'three';
import type { StaticBatch } from './batch';
import { canvasTexture } from './batch';

export interface ShipMaterials {
  hull: THREE.Material;
  bottom: THREE.Material;
  deck: THREE.Material;
  white: THREE.Material;
  windows: THREE.Material;
  funnel: THREE.Material;
  dark: THREE.Material;
}

export function shipMaterials(): ShipMaterials {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.15, ...o });
  // The superstructure's faces: white plating, five decks of windows, the bridge's band on top.
  const windows = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#ecebe6';
    g.fillRect(0, 0, 256, 256);
    for (let deck = 0; deck < 5; deck++) {
      const y = 256 - (deck + 1) * 44 + 14;
      for (let x = 10; x < 246; x += 22) {
        g.fillStyle = '#1c2a36';
        g.fillRect(x, y, 13, 14);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(x, y, 13, 3);
      }
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.fillRect(0, y + 22, 256, 2);
    }
    g.fillStyle = '#1a2733';
    g.fillRect(0, 6, 256, 22);
    g.fillStyle = 'rgba(80,60,40,0.12)';
    for (let i = 0; i < 40; i++) g.fillRect(Math.random() * 256, 30 + Math.random() * 200, 2, 10 + Math.random() * 30);
  });
  windows.colorSpace = THREE.SRGBColorSpace;
  const funnel = canvasTexture(64, 128, (g) => {
    g.fillStyle = '#d9d7d0';
    g.fillRect(0, 0, 64, 128);
    g.fillStyle = '#2c4a78';
    g.fillRect(0, 30, 64, 34);
    g.fillStyle = '#111';
    g.fillRect(0, 0, 64, 12);
  });
  funnel.colorSpace = THREE.SRGBColorSpace;
  return {
    hull: std({ color: 0x1f2f48, roughness: 0.55 }),
    bottom: std({ color: 0x7e2219, roughness: 0.7 }),
    deck: std({ color: 0x4d5a4f, roughness: 0.85 }),
    white: std({ color: 0xecebe6 }),
    windows: std({ map: windows, roughness: 0.4 }),
    funnel: std({ map: funnel, roughness: 0.5 }),
    dark: std({ color: 0x3a3e42, roughness: 0.7, metalness: 0.4 }),
  };
}

/** Half-beam (as a fraction of the full half-beam) at length fraction t (0 stern, 1 stem), height h (0 keel, 1 deck). */
function halfBeam(t: number, h: number): number {
  // Round bilges.
  let w = 1 - Math.pow(1 - Math.min(h / 0.2, 1), 2.4) * 0.75;
  // Fining towards the stem, fuller at the deck (flare); the transom narrower low down.
  const u = Math.min(1, Math.max(0, (t - 0.7) / 0.3));
  w *= 1 - Math.pow(u, 1.5 + 2.2 * h);
  const v = Math.min(1, Math.max(0, (0.08 - t) / 0.08));
  w *= 1 - v * 0.45 * (1 - h);
  return Math.max(0, w);
}

/** Lowest height fraction of the section at t: the forefoot rises towards the stem, the stern cut-up. */
function keelAt(t: number): number {
  const bow = Math.max(0, (t - 0.86) / 0.14);
  const stern = Math.max(0, (0.05 - t) / 0.05);
  return Math.min(0.95, bow * bow * 0.7 + stern * 0.35);
}

/**
 * The hull's shell between heights hA and hB (fractions of the depth), both sides, the transom's
 * slice of it; with the deck when hB is 1. Length along x (centred), beam along z, y from the keel.
 */
function hullPart(L: number, B: number, D: number, hA: number, hB: number): THREE.BufferGeometry {
  const nt = 64;
  const nh = 10;
  const pos: number[] = [];
  const at = (t: number, f: number, side: number): [number, number, number] => {
    const k = keelAt(t);
    const h = Math.max(k, hA + (hB - hA) * f);
    // The stem rakes forward with height.
    const x = (t - 0.5) * L + (t > 0.9 ? h * 6 * (t - 0.9) * 10 : 0);
    return [x, h * D, side * halfBeam(t, h) * (B / 2)];
  };
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  for (let i = 0; i < nt; i++) {
    const t0 = i / nt;
    const t1 = (i + 1) / nt;
    for (let j = 0; j < nh; j++) {
      const f0 = j / nh;
      const f1 = (j + 1) / nh;
      // Starboard (+z) faces outwards; port mirrored with the winding reversed.
      quad(at(t0, f0, 1), at(t1, f0, 1), at(t1, f1, 1), at(t0, f1, 1));
      quad(at(t0, f0, -1), at(t0, f1, -1), at(t1, f1, -1), at(t1, f0, -1));
    }
    if (hA === 0) quad(at(t0, 0, -1), at(t1, 0, -1), at(t1, 0, 1), at(t0, 0, 1));
    if (hB === 1) quad(at(t0, 1, 1), at(t1, 1, 1), at(t1, 1, -1), at(t0, 1, -1));
  }
  for (let j = 0; j < nh; j++) quad(at(0, j / nh, -1), at(0, j / nh, 1), at(0, (j + 1) / nh, 1), at(0, (j + 1) / nh, -1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * A container ship of length L and beam B, its deck at `deckY`, waterline at `waterY`, centred on
 * (x, z), the bow towards +x. Returns the deck's container bays' centres along x (for the cargo).
 */
export function containerShip(b: StaticBatch, m: ShipMaterials, x: number, z: number, L: number, B: number, deckY: number, waterY: number): number[] {
  const D = 14;
  const keel = deckY - D;
  const split = Math.min(0.95, Math.max(0.05, (waterY + 0.6 - keel) / D));
  b.add(hullPart(L, B, D, 0, split), m.bottom, x, keel, z, 0, 0, 0, false);
  b.add(hullPart(L, B, D, split, 1), m.hull, x, keel, z);
  // Bulwark round the forecastle, mooring winches, the deck plating's walkways.
  const bow = x + L / 2;
  b.add(new THREE.BoxGeometry(18, 1.6, B * 0.72), m.white, bow - 16, deckY + 0.8, z);
  for (const wz of [-4, 4]) b.add(new THREE.CylinderGeometry(0.7, 0.7, 1.6, 10).rotateX(Math.PI / 2), m.dark, bow - 20, deckY + 2.2, z + wz);
  // Hatch covers under the bays.
  const bays: number[] = [];
  for (let bx = x - L / 2 + 34; bx < bow - 28; bx += 13) {
    bays.push(bx);
    b.add(new THREE.BoxGeometry(12.6, 0.8, B - 3), m.deck, bx, deckY + 0.4, z);
  }
  // Lashing bridges between bays.
  for (const bx of bays.slice(1)) b.add(new THREE.BoxGeometry(0.4, 2.6, B - 2), m.dark, bx - 6.5, deckY + 1.3, z, 0, 0, 0, false);
  // Accommodation aft: the block (windows on every face), the bridge wider with its wings, the
  // funnel behind, the mast with a radar scanner.
  const ax = x - L / 2 + 15;
  b.add(new THREE.BoxGeometry(14, 16, B - 4), m.windows, ax, deckY + 8, z);
  b.add(new THREE.BoxGeometry(12, 0.4, B + 1.5), m.white, ax + 1, deckY + 16.2, z);
  b.add(new THREE.BoxGeometry(3, 2.6, B + 1.5), m.windows, ax + 5.5, deckY + 14.9, z, 0, 0, 0, false);
  b.add(new THREE.BoxGeometry(9, 9, 7), m.funnel, ax - 9, deckY + 14, z);
  b.add(new THREE.BoxGeometry(1, 4, 1), m.dark, ax + 1, deckY + 18.6, z);
  b.add(new THREE.BoxGeometry(4.5, 0.3, 0.5), m.dark, ax + 1, deckY + 20.4, z, 0, 0, 0, false);
  return bays;
}
