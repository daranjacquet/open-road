import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import type { Heightmap } from './heightmap';
import type { RoadLine } from './roadline';
import { WATER_LEVEL } from './layout';

/** Where a kind of rock or plant grows. */
type Habitat = 'cliff' | 'alpine' | 'forest' | 'edge' | 'meadow' | 'coast';

interface Kind {
  model: string;
  /** Which top-level node of the model (its variants). */
  variant: number;
  scale: [number, number];
  habitats: Habitat[];
  /** Big enough to stop a car (a collider near the player). */
  solid?: boolean;
  plant?: boolean;
}

const v = (model: string, n: number, scale: [number, number], habitats: Habitat[], extra: Partial<Kind> = {}): Kind[] =>
  Array.from({ length: n }, (_, variant) => ({ model, variant, scale, habitats, ...extra }));

/** Scanned rocks and plants (Poly Haven, CC0): every variant of every model. */
const KINDS: Kind[] = [
  ...v('boulder_01', 1, [0.8, 1.6], ['cliff', 'meadow', 'alpine'], { solid: true }),
  ...v('namaqualand_boulder_02', 1, [0.7, 1.4], ['cliff', 'coast', 'alpine'], { solid: true }),
  ...v('namaqualand_boulder_03', 1, [0.6, 1.2], ['cliff', 'alpine', 'meadow'], { solid: true }),
  ...v('namaqualand_boulder_04', 1, [0.6, 1.2], ['cliff', 'coast'], { solid: true }),
  ...v('namaqualand_boulder_05', 1, [0.8, 1.8], ['cliff', 'alpine', 'forest', 'coast'], { solid: true }),
  ...v('rock_moss_set_01', 6, [0.8, 1.4], ['forest', 'cliff'], { solid: true }),
  ...v('rock_moss_set_02', 7, [0.8, 1.4], ['forest', 'cliff', 'edge'], { solid: true }),
  ...v('rock_07', 1, [4, 7], ['alpine', 'meadow', 'edge']),
  ...v('rock_09', 1, [5, 9], ['alpine', 'coast', 'edge']),
  ...v('stone_01', 1, [6, 12], ['alpine', 'meadow']),
  ...v('tree_stump_01', 1, [0.8, 1.3], ['forest'], { solid: true }),
  ...v('dead_tree_trunk', 1, [0.8, 1.2], ['forest']),
  ...v('fern_02', 4, [2.0, 3.4], ['forest', 'edge'], { plant: true }),
  ...v('nettle_plant', 6, [1.4, 2.2], ['forest', 'edge', 'meadow'], { plant: true }),
  ...v('shrub_02', 4, [1.2, 2.2], ['edge', 'meadow'], { plant: true }),
  ...v('shrub_04', 1, [1.4, 2.6], ['edge', 'forest'], { plant: true }),
];

/** Rocks round the camera out to this far (m), plants nearer; refilled every few metres. */
const ROCK_R = 320;
const PLANT_R = 95;
const ROCK_CELL = 13;
const PLANT_CELL = 3.6;
const COLLIDE_R = 60;
const POOL = 60;

export interface Nature {
  group: THREE.Group;
  update(camera: THREE.Vector3, player: THREE.Vector3): void;
}

function hash(a: number, b: number, s: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(s, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Rocks, stumps, logs, ferns, nettles and shrubs (scanned, Poly Haven CC0) scattered by the lie of
 * the land: boulders on cliffs and steep slopes, stones up on the bare summits and along the shore,
 * mossy rocks, stumps, fallen trunks and ferns in the woods, shrubs and nettles at the woods' edges
 * and here and there in the meadows; never on a road or in town. Each variant is one instanced
 * mesh, refilled round the camera; the big ones get a collider near the player.
 */
export function createNature(physics: Physics, hm: Heightmap, splat: Uint8Array, roads: RoadLine[], blocked: (x: number, z: number) => boolean): Nature {
  const group = new THREE.Group();
  group.name = 'nature';
  // Roads and their verges, on a 4 m grid.
  const v = hm.verts;
  const onRoad = new Uint8Array(v * v);
  for (const r of roads) {
    const reach = r.def.width / 2 + 5;
    const k = Math.ceil(reach / hm.cell);
    for (let i = 0; i < r.n; i += 2) {
      const ix = Math.round((r.x[i]! + hm.half) / hm.cell);
      const iz = Math.round((r.z[i]! + hm.half) / hm.cell);
      for (let a = -k; a <= k; a++) for (let b = -k; b <= k; b++) if (ix + a >= 0 && iz + b >= 0 && ix + a < v && iz + b < v) onRoad[(ix + a) * v + iz + b] = 1;
    }
  }
  const n = { x: 0, y: 1, z: 0 };
  /** What grows at (x, z), by the slope, height, ground cover. */
  const habitat = (x: number, z: number): Habitat | null => {
    const ix = Math.round((x + hm.half) / hm.cell);
    const iz = Math.round((z + hm.half) / hm.cell);
    if (ix < 1 || iz < 1 || ix >= v - 1 || iz >= v - 1) return null;
    const k = ix * v + iz;
    if (onRoad[k] || blocked(x, z)) return null;
    const h = hm.heights[k]!;
    if (h < WATER_LEVEL + 0.5) return null;
    hm.normalAt(x, z, n);
    const forest = splat[k * 4 + 3]! / 255;
    const sand = splat[k * 4 + 1]! / 255;
    if (splat[k * 4 + 2]! > 5) return null;
    if (n.y < 0.78) return 'cliff';
    if (h > 330) return 'alpine';
    if (sand > 0.4) return 'coast';
    if (forest > 0.45) return 'forest';
    if (forest > 0.12) return 'edge';
    return 'meadow';
  };
  // Chance per cell of something in each habitat (rocks; plants).
  const ROCK_P: Record<Habitat, number> = { cliff: 0.8, alpine: 0.45, coast: 0.25, forest: 0.18, edge: 0.07, meadow: 0.03 };
  const PLANT_P: Record<Habitat, number> = { cliff: 0, alpine: 0, coast: 0, forest: 0.55, edge: 0.3, meadow: 0.025 };
  const byHabitat = (plant: boolean): Map<Habitat, number[]> => {
    const m = new Map<Habitat, number[]>();
    KINDS.forEach((kd, i) => {
      if (!!kd.plant !== plant) return;
      for (const hb of kd.habitats) {
        if (!m.has(hb)) m.set(hb, []);
        m.get(hb)!.push(i);
      }
    });
    return m;
  };
  const rockKinds = byHabitat(false);
  const plantKinds = byHabitat(true);

  // Models: loaded in the background, one instanced mesh per variant and material.
  const parts: { mesh: THREE.InstancedMesh; kind: number }[][] = KINDS.map(() => []);
  const radius: number[] = KINDS.map(() => 1);
  const loader = new GLTFLoader();
  const models = [...new Set(KINDS.map((k) => k.model))];
  for (const model of models) {
    loader.load(`${import.meta.env.BASE_URL}assets/models/${model}.glb`, (gltf) => {
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.children.forEach((root, variant) => {
        const kind = KINDS.findIndex((k) => k.model === model && k.variant === variant);
        if (kind < 0) return;
        const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
        root.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const g = mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (!byMat.has(mat)) byMat.set(mat, []);
          byMat.get(mat)!.push(g.index ? g.toNonIndexed() : g);
        });
        const plant = !!KINDS[kind]!.plant;
        const cap = plant ? 900 : 300;
        for (const [mat, geos] of byMat) {
          if (plant || mat.transparent || mat.alphaTest > 0) {
            mat.transparent = false;
            mat.alphaTest = 0.45;
            mat.alphaToCoverage = true;
            mat.side = THREE.DoubleSide;
          }
          const geo = mergeGeometries(geos)!;
          geo.computeBoundingSphere();
          radius[kind] = Math.max(radius[kind]!, geo.boundingSphere!.radius);
          const mesh = new THREE.InstancedMesh(geo, mat, cap);
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = !plant;
          mesh.receiveShadow = true;
          mesh.name = `nature-${model}-${variant}`;
          group.add(mesh);
          parts[kind]!.push({ mesh, kind });
        }
      });
      last.set(1e9, 0, 0);
    });
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const placed: { x: number; y: number; z: number; r: number }[] = [];
  const scatter = (cx: number, cz: number, R: number, cell: number, plant: boolean): void => {
    const pool = plant ? plantKinds : rockKinds;
    const P = plant ? PLANT_P : ROCK_P;
    const c0 = Math.floor((cx - R) / cell);
    const c1 = Math.floor((cx + R) / cell);
    const d0 = Math.floor((cz - R) / cell);
    const d1 = Math.floor((cz + R) / cell);
    const seed = plant ? 11 : 3;
    for (let a = c0; a <= c1; a++) {
      for (let b = d0; b <= d1; b++) {
        const x = (a + 0.15 + 0.7 * hash(a, b, seed)) * cell;
        const z = (b + 0.15 + 0.7 * hash(a, b, seed + 1)) * cell;
        if ((x - cx) ** 2 + (z - cz) ** 2 > R * R) continue;
        const hb = habitat(x, z);
        if (!hb || hash(a, b, seed + 2) > P[hb]) continue;
        const list = pool.get(hb);
        if (!list?.length) continue;
        const kind = list[Math.floor(hash(a, b, seed + 3) * list.length)]!;
        const kd = KINDS[kind]!;
        const ps = parts[kind]!;
        if (!ps.length) continue;
        const sc = kd.scale[0] + (kd.scale[1] - kd.scale[0]) * hash(a, b, seed + 4);
        // Sunk into the ground (a rock half buried, a plant at its foot), tilted with the slope.
        hm.normalAt(x, z, n);
        const y = hm.heightAt(x, z) - (plant ? 0.05 : radius[kind]! * sc * 0.25);
        e.set(Math.atan2(n.z, n.y) * (plant ? 0.3 : 0.8), hash(a, b, seed + 5) * 6.28, -Math.atan2(n.x, n.y) * (plant ? 0.3 : 0.8), 'YXZ');
        m.compose(p.set(x, y, z), q.setFromEuler(e), s.setScalar(sc));
        for (const part of ps) if (part.mesh.count < part.mesh.instanceMatrix.count) part.mesh.setMatrixAt(part.mesh.count++, m);
        if (kd.solid && radius[kind]! * sc > 0.6) placed.push({ x, y, z, r: radius[kind]! * sc * 0.7 });
      }
    }
  };

  const { RAPIER, world } = physics;
  const pool: RAPIER.RigidBody[] = [];
  for (let i = 0; i < POOL; i++) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -2000 - i * 4, 0));
    world.createCollider(RAPIER.ColliderDesc.ball(1).setFriction(0.9).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
    pool.push(body);
  }
  const last = new THREE.Vector3(1e9, 0, 0);
  const refill = (cx: number, cz: number, px: number, pz: number): void => {
    for (const ps of parts) for (const part of ps) part.mesh.count = 0;
    placed.length = 0;
    scatter(cx, cz, ROCK_R, ROCK_CELL, false);
    scatter(cx, cz, PLANT_R, PLANT_CELL, true);
    for (const ps of parts) for (const part of ps) part.mesh.instanceMatrix.needsUpdate = true;
    // Colliders: the big rocks nearest the player (a ball as big as each).
    const near = placed.filter((r) => (r.x - px) ** 2 + (r.z - pz) ** 2 < COLLIDE_R * COLLIDE_R).slice(0, POOL);
    pool.forEach((body, i) => {
      const r = near[i];
      if (!r) {
        body.setTranslation({ x: 0, y: -2000 - i * 4, z: 0 }, false);
        return;
      }
      body.setTranslation({ x: r.x, y: r.y, z: r.z }, false);
      body.collider(0).setRadius(r.r);
    });
  };

  return {
    group,
    update(camera, player) {
      if ((camera.x - last.x) ** 2 + (camera.z - last.z) ** 2 > 12 * 12) {
        last.copy(camera);
        refill(camera.x, camera.z, player.x, player.z);
      }
    },
  };
}
