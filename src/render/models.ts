import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** A model's parts, one per material, in the model's own frame (built by scripts/build-polyhaven.mjs). */
export interface ModelPart {
  geo: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
}

const models = new Map<string, ModelPart[]>();

/**
 * Load models the world is built with (street lamps) before it is built, so the map can use them
 * synchronously. A model that fails to load is left out (the world is built without it).
 */
export async function preloadModels(ids: string[]): Promise<void> {
  if (typeof window === 'undefined') return;
  const loader = new GLTFLoader();
  await Promise.all(
    ids.map(async (id) => {
      try {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/models/${id}.glb`);
        gltf.scene.updateMatrixWorld(true);
        const byMat = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
          for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (!byMat.has(mat)) byMat.set(mat, []);
          byMat.get(mat)!.push(g);
        });
        models.set(
          id,
          [...byMat].map(([mat, geos]) => ({ mat, geo: geos.length > 1 ? mergeGeometries(geos)! : geos[0]! })),
        );
      } catch {
        // Built without it.
      }
    }),
  );
}

/** A preloaded model's parts (undefined if it is not loaded: outside a browser, or it failed). */
export function modelParts(id: string): ModelPart[] | undefined {
  return models.get(id);
}
