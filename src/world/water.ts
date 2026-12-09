import * as THREE from 'three';
import { RESERVOIR, reservoirDistance, WATER_LEVEL } from './layout';

export interface Water {
  mesh: THREE.Object3D;
  /** Scroll the ripples. */
  update(seconds: number): void;
  /** True when (x, y, z) is under the sea or the reservoir. */
  isUnder(x: number, y: number, z: number): boolean;
}

function rippleNormals(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const waves = [
    [3, 1, 0.9, 0.3],
    [-2, 4, 0.6, 1.7],
    [5, -3, 0.4, 2.9],
    [1, 6, 0.3, 0.8],
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, a, p] of waves) {
        const ph = ((x * kx! + y * ky!) / size) * Math.PI * 2 + p!;
        const c = Math.cos(ph) * a!;
        dx += c * kx!;
        dy += c * ky!;
      }
      const nx = -dx * 0.05;
      const ny = -dy * 0.05;
      const l = Math.hypot(nx, ny, 1);
      const o = (y * size + x) * 4;
      data[o] = Math.round(((nx / l) * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round(((ny / l) * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(((1 / l) * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A flat disc of water at height y, its rim traced by `radius(angle)` around (cx, cz). */
function waterDisc(cx: number, cz: number, y: number, seg: number, radius: (a: number) => number, rings = 1): THREE.BufferGeometry {
  const pos: number[] = [cx, y, cz];
  const uv: number[] = [cx / 5, cz / 5];
  for (let r = 1; r <= rings; r++) {
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      // Rings spaced geometrically: fine near the centre, coarse out to the horizon.
      const f = rings === 1 ? 1 : Math.pow(r / rings, 2.2);
      const d = radius(a) * f;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      pos.push(x, y, z);
      uv.push(x / 5, z / 5);
    }
  }
  const idx: number[] = [];
  for (let k = 0; k < seg; k++) idx.push(0, 1 + ((k + 1) % seg), 1 + k);
  for (let r = 1; r < rings; r++) {
    const a0 = 1 + (r - 1) * seg;
    const b0 = 1 + r * seg;
    for (let k = 0; k < seg; k++) {
      const k1 = (k + 1) % seg;
      idx.push(a0 + k, a0 + k1, b0 + k, a0 + k1, b0 + k1, b0 + k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** The sea round the island (out to the horizon) and the reservoir, with scrolling ripples. */
export function createWater(): Water {
  const normalMap = rippleNormals(128);
  const material = (color: number, opacity: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.16,
      metalness: 0.1,
      normalMap,
      normalScale: new THREE.Vector2(0.18, 0.18),
      envMapIntensity: 0.55,
      transparent: true,
      opacity,
    });
  const group = new THREE.Group();
  group.name = 'water';
  const sea = new THREE.Mesh(waterDisc(0, 0, WATER_LEVEL, 96, () => 40000, 24), material(0x0f3a4a, 0.9));
  sea.name = 'sea';
  const R = RESERVOIR;
  const lake = new THREE.Mesh(
    waterDisc(R.x, R.z, R.y, 96, (a) => {
      // Out along the ray until a few metres past the shore.
      let d = 10;
      while (d < 800 && reservoirDistance(R.x + Math.cos(a) * d, R.z + Math.sin(a) * d) < 6) d += 2;
      return d;
    }),
    material(0x14343d, 0.92),
  );
  lake.name = 'reservoir';
  for (const m of [sea, lake]) {
    m.receiveShadow = true;
    m.renderOrder = 2;
    group.add(m);
  }
  return {
    mesh: group,
    update(seconds) {
      normalMap.offset.set(seconds * 0.011, seconds * 0.007);
    },
    isUnder(x, y, z) {
      if (y < WATER_LEVEL) return true;
      return y < R.y && reservoirDistance(x, z) < 4;
    },
  };
}
