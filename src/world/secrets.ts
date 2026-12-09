/**
 * Secrets: golden tokens hidden round the island. Drive through one to find it; what has been found
 * is remembered (localStorage, by name, so it survives a change of layout).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const KEY = 'open-road:secrets';

export interface Secrets {
  group: THREE.Group;
  total: number;
  found(): number;
  /** The secret found at p (within reach), if any not yet found; it is then remembered. */
  take(p: { x: number; y: number; z: number }): string | null;
  /** Spin and bob the tokens still to find. */
  update(seconds: number): void;
}

export function createSecrets(list: readonly { name: string; x: number; y: number; z: number }[]): Secrets {
  const group = new THREE.Group();
  group.name = 'secrets';
  let found = new Set<string>();
  try {
    if (typeof localStorage !== 'undefined') found = new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);
  } catch {
    found = new Set();
  }
  const geo = mergeGeometries([new THREE.TorusGeometry(0.75, 0.16, 10, 28).toNonIndexed(), new THREE.OctahedronGeometry(0.42).toNonIndexed()])!;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffc83a, emissive: 0x7a5200, metalness: 0.85, roughness: 0.3 });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  group.add(mesh);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const zero = new THREE.Vector3(0, 0, 0);
  const p = new THREE.Vector3();
  const save = (): void => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify([...found]));
    } catch {
      // Private browsing: found for this session only.
    }
  };
  return {
    group,
    total: list.length,
    found: () => list.filter((s) => found.has(s.name)).length,
    take(at) {
      for (const s of list) {
        if (found.has(s.name)) continue;
        if ((s.x - at.x) ** 2 + (s.y - at.y) ** 2 + (s.z - at.z) ** 2 < 4 * 4) {
          found.add(s.name);
          save();
          return s.name;
        }
      }
      return null;
    },
    update(seconds) {
      list.forEach((s, i) => {
        if (found.has(s.name)) {
          m.compose(p.set(s.x, s.y, s.z), q.identity(), zero);
        } else {
          q.setFromEuler(e.set(0, seconds * 2 + i, 0));
          m.compose(p.set(s.x, s.y + 0.4 + Math.sin(seconds * 2.2 + i) * 0.2, s.z), q, one);
        }
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
