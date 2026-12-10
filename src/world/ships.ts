/**
 * A container ship: a lofted hull (flat bottom, round bilges, the bow fining to a raked stem with a
 * flared deck, the forefoot rising, a transom stern), dark above the waterline, antifouling red
 * below; hatch covers under the container bays, a forecastle, the accommodation block aft with its
 * rows of windows and bridge wings, the funnel, the mast with its radar.
 */
import * as THREE from 'three';
import type { StaticBatch } from './batch';
import { canvasTexture, tiledBox } from './batch';

export interface ShipMaterials {
  hull: THREE.Material;
  bottom: THREE.Material;
  deck: THREE.Material;
  white: THREE.Material;
  /** The accommodation's plating, a deck (2.8 m) of windows a tile 8 m wide. */
  windows: THREE.Material;
  /** The bridge's deck: one band of tilted windows. */
  bridge: THREE.Material;
  funnel: THREE.Material;
  dark: THREE.Material;
  lifeboat: THREE.Material;
  railing: THREE.Material;
  /** The line's name along the hull, the ship's at the bow and on the transom. */
  line: THREE.Material;
  name: THREE.Material;
  stern: THREE.Material;
}

/** A canvas of w x h with its context. */
function sheet(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * Hull plating, a tile 16 m long x 14 m (the depth), 32 px a metre: strakes and butts welded
 * (raised lines in the normal map), rust weeping from the seams and the scuppers, scrapes where
 * the fenders and tugs pushed. Painted `paint`.
 */
function plating(paint: string, seed: number): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  let a = seed;
  const r = (): number => ((a = (a * 16807) % 2147483647) / 2147483647);
  const w = 512;
  const h = 448;
  const [cc, g] = sheet(w, h);
  const [nc, n] = sheet(w, h);
  g.fillStyle = paint;
  g.fillRect(0, 0, w, h);
  n.fillStyle = 'rgb(128,128,255)';
  n.fillRect(0, 0, w, h);
  // Uneven paint: touched-up patches a shade off.
  for (let k = 0; k < 14; k++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + r() * 0.05})`;
    g.fillRect(r() * w, r() * h, 30 + r() * 120, 20 + r() * 80);
  }
  // Welds: strakes every 2.4 m, butts every 8 m (offset strake to strake).
  for (let y = 0; y < h; y += 77) {
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(0, y, w, 2);
    n.fillStyle = 'rgb(128,170,235)';
    n.fillRect(0, y, w, 1);
    n.fillStyle = 'rgb(128,86,235)';
    n.fillRect(0, y + 1, w, 1);
    const off = (y / 77) % 2 ? 128 : 0;
    for (let x = off; x < w; x += 256) {
      g.fillRect(x, y, 2, 77);
      n.fillStyle = 'rgb(170,128,235)';
      n.fillRect(x, y, 1, 77);
    }
  }
  // Rust weeping down from the seams and scuppers, scrapes along the side.
  for (let k = 0; k < 26; k++) {
    const x = r() * w;
    const y = r() * h * 0.8;
    const len = 30 + r() * 160;
    const grad = g.createLinearGradient(0, y, 0, y + len);
    grad.addColorStop(0, `rgba(120,58,24,${0.25 + r() * 0.3})`);
    grad.addColorStop(1, 'rgba(120,58,24,0)');
    g.fillStyle = grad;
    g.fillRect(x, y, 1 + r() * 4, len);
  }
  for (let k = 0; k < 8; k++) {
    g.fillStyle = `rgba(150,140,130,${0.15 + r() * 0.2})`;
    g.fillRect(r() * w, h * (0.35 + r() * 0.4), 40 + r() * 140, 2 + r() * 5);
  }
  return { map: tex(cc), normalMap: tex(nc, false) };
}

/** A deck of the accommodation: 8 m x 2.8 m, three windows, the deck's edge, plating seams. */
function decks(bridge: boolean): THREE.CanvasTexture {
  const [c, g] = sheet(256, 90);
  g.fillStyle = '#ebeae4';
  g.fillRect(0, 0, 256, 90);
  if (bridge) {
    // Tilted bridge windows in a dark band, their frames, the sun visor above.
    g.fillStyle = '#1b2731';
    g.fillRect(0, 18, 256, 50);
    g.fillStyle = 'rgba(150,180,200,0.18)';
    g.fillRect(0, 18, 256, 12);
    g.fillStyle = '#e4e3dd';
    for (let x = 0; x < 256; x += 42) g.fillRect(x, 18, 4, 50);
    g.fillStyle = '#9c9b96';
    g.fillRect(0, 12, 256, 6);
  } else {
    for (let k = 0; k < 3; k++) {
      const x = 22 + k * 84;
      g.fillStyle = '#c8c7c0';
      g.fillRect(x - 3, 23, 46, 38);
      g.fillStyle = '#213039';
      g.fillRect(x, 26, 40, 32);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.fillRect(x, 26, 40, 8);
      if (k === 1 && Math.random() < 0.5) {
        g.fillStyle = 'rgba(230,224,206,0.7)';
        g.fillRect(x + 2, 28, 14, 28);
      }
    }
  }
  // The deck edge below, a seam, rust from the window corners.
  g.fillStyle = 'rgba(0,0,0,0.16)';
  g.fillRect(0, 84, 256, 3);
  g.fillStyle = 'rgba(0,0,0,0.07)';
  g.fillRect(127, 0, 2, 90);
  for (let k = 0; k < 4; k++) {
    g.fillStyle = 'rgba(130,70,30,0.18)';
    g.fillRect(Math.random() * 256, 60 + Math.random() * 10, 2, 12 + Math.random() * 14);
  }
  return tex(c);
}

/** Lettering on a transparent ground. */
function letters(lines: [string, number][], colour: string, w: number, h: number): THREE.CanvasTexture {
  const [c, g] = sheet(w, h);
  g.fillStyle = colour;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let y = 0;
  const total = lines.reduce((s, [, px]) => s + px * 1.15, 0);
  y = (h - total) / 2;
  for (const [text, px] of lines) {
    g.font = `bold ${px}px Helvetica, Arial, sans-serif`;
    g.fillText(text, w / 2, y + (px * 1.15) / 2, w - 8);
    y += px * 1.15;
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function shipMaterials(): ShipMaterials {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.15, ...o });
  const hull = plating('#22324c', 11);
  const bottom = plating('#7e2219', 12);
  const funnel = canvasTexture(128, 256, (g) => {
    g.fillStyle = '#e6e5df';
    g.fillRect(0, 0, 128, 256);
    g.fillStyle = '#22324c';
    g.fillRect(0, 70, 128, 90);
    // The line's mark: a white N in a ring.
    g.strokeStyle = '#e6e5df';
    g.lineWidth = 7;
    g.beginPath();
    g.arc(64, 115, 30, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#e6e5df';
    g.font = 'bold 40px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', 64, 117);
    g.fillStyle = '#111';
    g.fillRect(0, 0, 128, 22);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let k = 0; k < 10; k++) g.fillRect(Math.random() * 128, 22, 3, 30 + Math.random() * 40);
  });
  funnel.colorSpace = THREE.SRGBColorSpace;
  const railing = canvasTexture(64, 64, (g) => {
    g.fillStyle = '#e8e7e1';
    g.fillRect(0, 0, 64, 5);
    g.fillRect(0, 30, 64, 3);
    for (let x = 0; x < 64; x += 32) g.fillRect(x, 0, 4, 64);
  });
  railing.colorSpace = THREE.SRGBColorSpace;
  return {
    hull: std({ map: hull.map, normalMap: hull.normalMap, roughness: 0.55 }),
    bottom: std({ map: bottom.map, normalMap: bottom.normalMap, roughness: 0.7 }),
    deck: std({ color: 0x4d5a4f, roughness: 0.85 }),
    white: std({ color: 0xecebe6 }),
    windows: std({ map: decks(false), roughness: 0.45 }),
    bridge: std({ map: decks(true), roughness: 0.3 }),
    funnel: std({ map: funnel, roughness: 0.5 }),
    dark: std({ color: 0x3a3e42, roughness: 0.7, metalness: 0.4 }),
    lifeboat: std({ color: 0xf06a14, roughness: 0.5 }),
    railing: std({ map: railing, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5 }),
    line: std({ map: letters([['NORDA LINE', 230]], '#f1f0ea', 2048, 256), transparent: true, alphaTest: 0.3, roughness: 0.55 }),
    name: std({ map: letters([['NORDA ARIES', 150]], '#f1f0ea', 1024, 192), transparent: true, alphaTest: 0.3, roughness: 0.55 }),
    stern: std({ map: letters([['NORDA ARIES', 120], ['ISOLA', 80]], '#f1f0ea', 1024, 320), transparent: true, alphaTest: 0.3, roughness: 0.55 }),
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
  // UVs: along the length (16 m a tile) and up the side (the depth a tile); on the transom and
  // the flats, across the beam.
  const uv: number[] = [];
  for (let k = 0; k < pos.length; k += 3) uv.push(pos[k]! / 16 + Math.abs(pos[k + 2]!) * (pos[k] === -L / 2 ? 1 / 16 : 0), pos[k + 1]! / D);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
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
  // The names: the line's along both sides amidships, the ship's at the bow and on the transom.
  const side = (mat: THREE.Material, len: number, hgt: number, px: number, py: number): void => {
    for (const s of [1, -1]) b.add(new THREE.PlaneGeometry(len, hgt).rotateY(s > 0 ? 0 : Math.PI), mat, px, keel + py, z + s * (B / 2 + 0.06), 0, 0, 0, false);
  };
  side(m.line, 46, 5.6, x - 6, D * 0.66);
  side(m.name, 13, 2.4, x + L * 0.22, D * 0.86);
  b.add(new THREE.PlaneGeometry(10, 3.1).rotateY(-Math.PI / 2), m.stern, x - L / 2 - 0.06, keel + D * 0.8, z, 0, 0, 0, false);
  // Forecastle: bulwark in the hull's colour, the breakwater behind it, windlasses and bollards,
  // the anchors in their pockets, the foremast with its light.
  const bow = x + L / 2;
  // Where the hull's side is at length fraction t and height fraction h (the stem rakes forward).
  const hullAt = (t: number, h: number): [number, number] => [x + (t - 0.5) * L + (t > 0.9 ? h * 6 * (t - 0.9) * 10 : 0), (halfBeam(t, h) * B) / 2];
  const [fcx] = hullAt(0.885, 1);
  const fcw = hullAt(0.92, 1)[1] - 0.4;
  b.add(new THREE.BoxGeometry(12, 1.4, 2 * fcw), m.hull, fcx, deckY + 0.7, z);
  b.add(new THREE.BoxGeometry(12, 0.15, 2 * fcw - 0.4), m.deck, fcx, deckY + 1.45, z, 0, 0, 0, false);
  for (const s of [1, -1]) {
    b.add(new THREE.BoxGeometry(0.4, 2.6, fcw * 0.9).rotateY(s * 0.5), m.white, fcx - 8, deckY + 1.3, z + s * fcw * 0.4, 0, 0, 0, false);
    b.add(new THREE.CylinderGeometry(0.9, 0.9, 1.8, 14).rotateX(Math.PI / 2), m.dark, fcx - 2, deckY + 2.4, z + s * 3.2, 0, 0, 0, false);
    for (const dx of [3, 3.8]) b.add(new THREE.CylinderGeometry(0.35, 0.35, 0.8, 10), m.dark, fcx + dx, deckY + 1.9, z + s * (fcw - 1.6), 0, 0, 0, false);
    // Anchor in its pocket, flat on the hull's side where it fines towards the stem.
    const [ancx, ancz] = hullAt(0.93, 0.84);
    const slope = ((halfBeam(0.94, 0.84) - halfBeam(0.92, 0.84)) * B) / 2 / (0.02 * L);
    const yaw = s * Math.atan(slope);
    b.add(new THREE.CylinderGeometry(1.1, 1.1, 0.3, 14).rotateX(Math.PI / 2).rotateY(yaw), m.dark, ancx, deckY - 2.2, z + s * (ancz + 0.05), 0, 0, 0, false);
    b.add(new THREE.BoxGeometry(1.8, 1.5, 0.4).rotateY(yaw), m.dark, ancx, deckY - 3.3, z + s * (ancz + 0.05), 0, 0, 0, false);
  }
  b.add(new THREE.CylinderGeometry(0.25, 0.35, 9, 8), m.white, fcx + 4, deckY + 5.9, z);
  b.add(new THREE.BoxGeometry(0.3, 0.3, 3), m.white, fcx + 4, deckY + 8.5, z, 0, 0, 0, false);
  // Hatch covers under the bays.
  const bays: number[] = [];
  for (let bx = x - L / 2 + 34; bx < bow - 28; bx += 13) {
    bays.push(bx);
    b.add(new THREE.BoxGeometry(12.6, 0.8, B - 3), m.deck, bx, deckY + 0.4, z);
  }
  // Lashing bridges between bays.
  for (const bx of bays.slice(1)) b.add(new THREE.BoxGeometry(0.4, 2.6, B - 2), m.dark, bx - 6.5, deckY + 1.3, z, 0, 0, 0, false);
  // Accommodation aft: five decks of cabins, each with its walkway and railings; the bridge on
  // top, its wings out to the ship's sides; the monkey island with the radar mast.
  const ax = x - L / 2 + 15;
  const hw = B / 2 - 2.5;
  const DECK = 2.8;
  const rail = (len: number): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(len, 1.05);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * len);
    return g;
  };
  for (let k = 0; k < 5; k++) {
    const y0 = deckY + k * DECK;
    const geo = tiledBox(12, DECK, 2 * hw, 8, DECK);
    b.add(geo, m.windows, ax, y0 + DECK / 2, z);
    if (k > 0) {
      b.add(new THREE.BoxGeometry(13.6, 0.16, 2 * hw + 1.6), m.white, ax, y0, z, 0, 0, 0, false);
      b.add(rail(2 * hw + 1.6).rotateY(Math.PI / 2), m.railing, ax + 6.8, y0 + 0.6, z, 0, 0, 0, false);
      for (const s of [1, -1]) b.add(rail(13.6), m.railing, ax, y0 + 0.6, z + s * (hw + 0.8), 0, 0, 0, false);
    }
  }
  const by = deckY + 5 * DECK;
  b.add(tiledBox(9, DECK, B + 1.4, 8, DECK).translate(1.5, 0, 0), m.bridge, ax, by + DECK / 2, z);
  b.add(new THREE.BoxGeometry(10.4, 0.3, B + 2), m.white, ax + 1.5, by + DECK + 0.15, z);
  b.add(new THREE.BoxGeometry(2.2, 1.2, 2.2), m.white, ax, by + DECK + 0.9, z, 0, 0, 0, false);
  b.add(new THREE.CylinderGeometry(0.18, 0.18, 6, 8), m.white, ax, by + DECK + 3.8, z);
  b.add(new THREE.BoxGeometry(0.3, 0.3, 4), m.white, ax, by + DECK + 5.4, z, 0, 0, 0, false);
  for (const [dy, w] of [
    [2.2, 5],
    [4.0, 3.5],
  ] as const)
    b.add(new THREE.BoxGeometry(0.4, 0.25, w), m.dark, ax + 1.6, by + DECK + dy, z, 0, 0, 0, false);
  // The funnel behind, in the line's colours, its exhausts; the freefall lifeboat on its ramp.
  const fx = ax - 10;
  b.add(new THREE.BoxGeometry(6, 12, 7.5), m.funnel, fx, deckY + 10, z);
  b.add(new THREE.BoxGeometry(6.4, 0.4, 7.9), m.dark, fx, deckY + 16.2, z, 0, 0, 0, false);
  for (const [ox, oz, r] of [
    [-1, -1.6, 0.7],
    [-1, 1.6, 0.7],
    [1.4, 0, 0.45],
  ] as const)
    b.add(new THREE.CylinderGeometry(r, r, 2.4, 12), m.dark, fx + ox, deckY + 17.4, z + oz, 0, 0, 0, false);
  const boat = new THREE.CapsuleGeometry(1.5, 5.5, 6, 12).rotateZ(Math.PI / 2 - 0.5).scale(1, 0.85, 1);
  b.add(boat, m.lifeboat, x - L / 2 + 3.5, deckY + 6.5, z + hw - 1.5, 0, 0, 0, false);
  b.add(new THREE.BoxGeometry(8, 0.4, 3.4).rotateZ(-0.5), m.dark, x - L / 2 + 3.6, deckY + 4.9, z + hw - 1.5, 0, 0, 0, false);
  return bays;
}
