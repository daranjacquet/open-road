/**
 * The stunt park's dressing: textures for its ramps (painted steel plate, hazard chevrons on the
 * lips), its pad (asphalt photo, a painted logo, tyre marks), the buses of the bus jump, the
 * floodlights' lamp heads; tyre stacks and a grandstand. The park's layout is in `sites.ts`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glowAtNight } from '../render/glow';
import { photo } from '../render/photo';
import { canvasTexture, rng } from './batch';

export interface StuntMaterials {
  /** Ramps: steel plate, 2 m a tile (their UVs are in metres). */
  ramp: THREE.MeshStandardMaterial;
  /** Yellow and black chevrons, 1 m a tile. */
  hazard: THREE.MeshStandardMaterial;
  /** The pad: asphalt, 4 m a tile (UVs in metres). */
  pad: THREE.MeshStandardMaterial;
  /** Paint on the pad (alpha). */
  logo: THREE.MeshStandardMaterial;
  skids: THREE.MeshStandardMaterial;
  line: THREE.MeshStandardMaterial;
  /** Bus faces: +x, -x (front, back), +y, -y, +z, -z (the sides). */
  bus: THREE.Material[];
  wheel: THREE.MeshStandardMaterial;
  /** Floodlight heads (lit at night), scaffolding, tyres, the grandstand's seats. */
  flood: THREE.MeshStandardMaterial;
  scaffold: THREE.MeshStandardMaterial;
  tyre: THREE.MeshStandardMaterial;
  seats: THREE.MeshStandardMaterial;
  banner: THREE.MeshStandardMaterial;
}

export function stuntMaterials(): StuntMaterials {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.8, ...o });
  const r = rng(77);
  // Steel plate painted grey-blue: diamond tread, a weld seam every 2 m, bolt rows, the paint worn
  // and tyre-blackened down the middle.
  const plate = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#7d868f';
    g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 10) {
      for (let x = (y / 10) % 2 ? 5 : 0; x < 256; x += 10) {
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fillRect(x, y, 6, 2);
        g.fillStyle = 'rgba(0,0,0,0.18)';
        g.fillRect(x + 1, y + 2, 6, 1);
      }
    }
    g.fillStyle = '#3b4148';
    g.fillRect(0, 0, 256, 3);
    g.fillRect(0, 0, 3, 256);
    g.fillStyle = '#9aa1a8';
    for (let x = 12; x < 256; x += 24) {
      g.fillRect(x, 8, 3, 3);
      g.fillRect(8, x, 3, 3);
    }
    for (let k = 0; k < 30; k++) {
      g.fillStyle = `rgba(20,20,22,${0.05 + r() * 0.12})`;
      g.fillRect(60 + r() * 136, 0, 4 + r() * 18, 256);
    }
    for (let k = 0; k < 40; k++) {
      g.fillStyle = `rgba(160,90,50,${0.05 + r() * 0.1})`;
      g.beginPath();
      g.arc(r() * 256, r() * 256, 2 + r() * 8, 0, Math.PI * 2);
      g.fill();
    }
  });
  plate.repeat.set(0.5, 0.5);
  const chevrons = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#f2c018';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#17181a';
    for (let k = -2; k < 4; k++) {
      g.beginPath();
      g.moveTo(k * 64, 128);
      g.lineTo(k * 64 + 32, 128);
      g.lineTo(k * 64 + 160, 0);
      g.lineTo(k * 64 + 128, 0);
      g.fill();
    }
  });
  const asphalt = photo('asphalt_02', 'diff', 0.25);
  const asphaltN = photo('asphalt_02', 'nor', 0.25);
  // The logo in the middle of the pad: a ring, the name across it, stars.
  const logo = canvasTexture(1024, 1024, (g) => {
    g.clearRect(0, 0, 1024, 1024);
    g.strokeStyle = 'rgba(245,245,240,0.92)';
    g.lineWidth = 34;
    g.beginPath();
    g.arc(512, 512, 470, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 10;
    g.beginPath();
    g.arc(512, 512, 410, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(214,40,32,0.9)';
    g.fillRect(90, 420, 844, 184);
    g.fillStyle = 'rgba(245,245,240,0.95)';
    g.font = 'bold 150px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('STUNT PARK', 512, 518, 800);
    g.font = 'bold 70px Helvetica, Arial, sans-serif';
    g.fillText('OPEN ROAD', 512, 300);
    g.fillText('★  ★  ★', 512, 730);
  }, false);
  // Tyre marks: donuts and arcs of black rubber (alpha).
  const skids = canvasTexture(512, 512, (g) => {
    g.clearRect(0, 0, 512, 512);
    const rs = rng(5);
    for (let k = 0; k < 9; k++) {
      const cx = 256 + (rs() - 0.5) * 160;
      const cy = 256 + (rs() - 0.5) * 160;
      const rad = 70 + rs() * 140;
      const a0 = rs() * Math.PI * 2;
      const a1 = a0 + 1 + rs() * 5;
      for (const off of [0, 26]) {
        g.strokeStyle = `rgba(12,12,12,${0.25 + rs() * 0.3})`;
        g.lineWidth = 9 + rs() * 6;
        g.beginPath();
        g.arc(cx, cy, rad + off, a0, a1);
        g.stroke();
      }
    }
  }, false);
  // A city bus: white with an orange band, tinted windows, two doors, its number; the front with
  // the windscreen, the destination and the lights; the back with the engine grille.
  const side = canvasTexture(1024, 256, (g) => {
    g.fillStyle = '#f1f2ee';
    g.fillRect(0, 0, 1024, 256);
    g.fillStyle = '#e8641e';
    g.fillRect(0, 168, 1024, 30);
    g.fillStyle = '#1c242c';
    g.fillRect(40, 40, 944, 100);
    g.fillStyle = 'rgba(190,210,225,0.25)';
    g.fillRect(40, 40, 944, 30);
    g.fillStyle = '#c9ccc8';
    for (let x = 40; x < 984; x += 118) g.fillRect(x, 40, 5, 100);
    for (const d of [70, 560]) {
      g.fillStyle = '#20282f';
      g.fillRect(d, 36, 110, 220);
      g.fillStyle = '#8d959b';
      g.fillRect(d + 53, 36, 4, 220);
    }
    // Wheel arches.
    g.fillStyle = '#121314';
    for (const x of [222, 802]) {
      g.beginPath();
      g.arc(x, 256, 62, Math.PI, 0);
      g.fill();
    }
    g.fillStyle = '#e8641e';
    g.font = 'bold 40px Helvetica, Arial, sans-serif';
    g.fillText('7', 420, 236);
  });
  const end = (front: boolean): THREE.CanvasTexture =>
    canvasTexture(256, 256, (g) => {
      g.fillStyle = '#f1f2ee';
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#e8641e';
      g.fillRect(0, 168, 256, 30);
      if (front) {
        g.fillStyle = '#1c242c';
        g.fillRect(14, 50, 228, 112);
        g.fillStyle = '#05070a';
        g.fillRect(30, 12, 196, 30);
        g.fillStyle = '#ffa63a';
        g.font = 'bold 20px Helvetica, Arial, sans-serif';
        g.textAlign = 'center';
        g.fillText('7  STUNT PARK', 128, 34);
        g.fillStyle = '#fff6dc';
        for (const x of [20, 206]) g.fillRect(x, 208, 30, 16);
      } else {
        g.fillStyle = '#1c242c';
        g.fillRect(40, 40, 176, 70);
        g.fillStyle = '#5d6266';
        for (let y = 120; y < 160; y += 7) g.fillRect(40, y, 176, 3);
        g.fillStyle = '#c4271c';
        for (const x of [20, 206]) g.fillRect(x, 206, 30, 18);
      }
    });
  // A floodlight head: a grid of round lamps in a frame (glowing at night).
  const flood = canvasTexture(256, 128, (g) => {
    g.fillStyle = '#3d4146';
    g.fillRect(0, 0, 256, 128);
    for (let x = 0; x < 6; x++) {
      for (let y = 0; y < 2; y++) {
        const grad = g.createRadialGradient(24 + x * 42, 34 + y * 60, 2, 24 + x * 42, 34 + y * 60, 19);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(1, '#b9c0c6');
        g.fillStyle = grad;
        g.beginPath();
        g.arc(24 + x * 42, 34 + y * 60, 18, 0, Math.PI * 2);
        g.fill();
      }
    }
  }, false);
  const floodGlow = canvasTexture(256, 128, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#fff8e8';
    for (let x = 0; x < 6; x++) for (let y = 0; y < 2; y++) {
      g.beginPath();
      g.arc(24 + x * 42, 34 + y * 60, 16, 0, Math.PI * 2);
      g.fill();
    }
  }, false);
  // Plastic seats in rows: red and white blocks.
  const seats = canvasTexture(128, 64, (g) => {
    for (let x = 0; x < 128; x += 16) {
      g.fillStyle = (x / 16) % 4 < 2 ? '#c8261d' : '#e9e8e2';
      g.fillRect(x, 0, 16, 64);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x + 14, 0, 2, 64);
    }
  });
  const banner = canvasTexture(1024, 128, (g) => {
    g.fillStyle = '#d6281f';
    g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#f5f3ee';
    g.font = 'bold 86px Helvetica, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('MEGA RAMP  ·  22 M', 512, 68);
  }, false);
  return {
    ramp: std({ map: plate, roughness: 0.6, metalness: 0.35 }),
    hazard: std({ map: chevrons, roughness: 0.6 }),
    pad: std({ map: asphalt, normalMap: asphaltN, color: 0xffffff, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2 }),
    logo: std({ map: logo, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.7 }),
    skids: std({ map: skids, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.9 }),
    line: std({ color: 0xf2f2ec, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.7 }),
    bus: [std({ map: end(true), roughness: 0.4 }), std({ map: end(false), roughness: 0.4 }), std({ color: 0xdcdedb, roughness: 0.5 }), std({ color: 0x1a1b1c }), std({ map: side, roughness: 0.4 }), std({ map: side, roughness: 0.4 })],
    wheel: std({ color: 0x18191a, roughness: 0.9 }),
    flood: glowAtNight(std({ map: flood, emissive: 0xffffff, emissiveMap: floodGlow, roughness: 0.4, metalness: 0.4 }), 0, 3),
    scaffold: std({ color: 0xa3a9ae, roughness: 0.45, metalness: 0.6 }),
    tyre: std({ color: 0x1b1c1d, roughness: 0.95 }),
    seats: std({ map: seats, roughness: 0.6 }),
    banner: std({ map: banner, roughness: 0.7 }),
  };
}

/** A tyre lying flat (0.7 m across, 0.25 m deep), centred on the origin. */
export function tyreGeometry(): THREE.BufferGeometry {
  return new THREE.TorusGeometry(0.24, 0.12, 6, 14).rotateX(Math.PI / 2).scale(1, 1.05, 1);
}

/**
 * A city bus (12 m long along x, 2.55 m wide, 3.2 m tall from its wheels), its origin on the
 * ground under its middle: the body (one material per face) and the wheels.
 */
export function busMesh(mat: StuntMaterials): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(12, 2.85, 2.55).translate(0, 1.775, 0), mat.bus);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  const wheels = mergeGeometries([-1, 1].flatMap((e) => [-1, 1].map((s) => new THREE.CylinderGeometry(0.5, 0.5, 0.3, 16).rotateX(Math.PI / 2).translate(e * 3.4, 0.5, s * 1.13))))!;
  const w = new THREE.Mesh(wheels, mat.wheel);
  w.castShadow = true;
  g.add(w);
  return g;
}

/**
 * A grandstand `len` m long, rows of seats stepping up and back from the front (local -z) under a
 * roof on columns; origin on the ground at the middle of its front. Returns the geometries per
 * material, to batch.
 */
export function grandstand(len: number, rows: number): { concrete: THREE.BufferGeometry; seats: THREE.BufferGeometry; steel: THREE.BufferGeometry; depth: number; height: number } {
  const step = 0.85;
  const rise = 0.45;
  const concrete: THREE.BufferGeometry[] = [];
  const seats: THREE.BufferGeometry[] = [];
  const steel: THREE.BufferGeometry[] = [];
  for (let k = 0; k < rows; k++) {
    const top = 0.9 + k * rise;
    // The terrace (down to the ground), a seat row on it.
    concrete.push(new THREE.BoxGeometry(len, top, step).translate(0, top / 2, k * step + step / 2));
    seats.push(new THREE.BoxGeometry(len - 0.6, 0.42, 0.45).translate(0, top + 0.21, k * step + step * 0.6));
  }
  const depth = rows * step;
  const height = 0.9 + rows * rise;
  // The back wall, the roof and its columns, the front rail.
  concrete.push(new THREE.BoxGeometry(len, height + 2.6, 0.3).translate(0, (height + 2.6) / 2, depth + 0.15));
  steel.push(new THREE.BoxGeometry(len + 1, 0.25, depth + 2.2).rotateX(-0.06).translate(0, height + 2.8, depth / 2 - 0.6));
  for (let x = -len / 2 + 1; x <= len / 2 - 1 + 1e-6; x += (len - 2) / Math.max(1, Math.round((len - 2) / 8))) {
    steel.push(new THREE.BoxGeometry(0.3, height + 2.7, 0.3).translate(x, (height + 2.7) / 2, depth - 0.2));
  }
  steel.push(new THREE.BoxGeometry(len, 0.08, 0.08).translate(0, 1.9, -0.05));
  for (let x = -len / 2; x <= len / 2 + 1e-6; x += 2) steel.push(new THREE.BoxGeometry(0.06, 1, 0.06).translate(x, 1.4, -0.05));
  const merge = (list: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeGeometries(list.map((q) => q.toNonIndexed()))!;
  return { concrete: merge(concrete), seats: merge(seats), steel: merge(steel), depth, height };
}
