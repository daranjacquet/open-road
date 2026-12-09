import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import { TREE_STRIDE } from './vegetation-scatter';
import { WORLD_SIZE } from './layout';

/** Vertex colours, no UVs, indexed (shared vertices: the flat-shaded material needs no normals). */
function painted(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  return shaded(g, hex, hex);
}

/** Indexed, coloured from `low` at its foot to `high` at its top. */
function shaded(g: THREE.BufferGeometry, low: number, high: number): THREE.BufferGeometry {
  const ng = mergeVertices(g.deleteAttribute('uv').deleteAttribute('normal'));
  const pos = ng.getAttribute('position');
  const n = pos.count;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    y0 = Math.min(y0, pos.getY(i));
    y1 = Math.max(y1, pos.getY(i));
  }
  const a = new THREE.Color(low);
  const b = new THREE.Color(high);
  const c = new Float32Array(n * 3);
  const col = new THREE.Color();
  for (let i = 0; i < n; i++) {
    col.lerpColors(a, b, (pos.getY(i) - y0) / Math.max(1e-6, y1 - y0));
    c.set([col.r, col.g, col.b], i * 3);
  }
  ng.setAttribute('color', new THREE.BufferAttribute(c, 3));
  ng.computeVertexNormals();
  return ng;
}

/** A deterministic random sequence. */
function seq(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One tier of a conifer: a cone whose rim is ragged and droops (branch tips hanging), coloured from
 * the dark shade under the branches to the lighter needles at their tips and on top.
 */
function conifTier(r: number, h: number, y: number, rnd: () => number): THREE.BufferGeometry {
  const seg = 9;
  const g = new THREE.ConeGeometry(r, h, seg, 1, false).toNonIndexed();
  const pos = g.getAttribute('position');
  const jitter = Array.from({ length: seg + 1 }, () => [0.82 + 0.3 * rnd(), -0.15 - 0.35 * rnd()] as const);
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    if (py > -h / 2 + 1e-3) continue;
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    const l = Math.hypot(px, pz);
    if (l < 1e-3) {
      // The underside's centre: tucked up into the tier.
      pos.setY(i, py + h * 0.35);
      continue;
    }
    const k = Math.round(((Math.atan2(pz, px) / (Math.PI * 2) + 1) % 1) * seg) % seg;
    const [f, dy] = jitter[k]!;
    pos.setXYZ(i, px * f, py + dy * r * 0.3, pz * f);
  }
  return shaded(g.translate(0, y, 0), 0x1a3220, 0x36603a);
}

/** A lumpy ball of leaves: an icosphere pushed in and out, darker underneath. */
function canopyBlob(r: number, detail: number, x: number, y: number, z: number, rnd: () => number, low: number, high: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const pos = g.getAttribute('position');
  // Same displacement for the copies of a vertex (no cracks): keyed by its direction.
  const bumps = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let f = bumps.get(key);
    if (f === undefined) {
      f = 0.84 + 0.3 * rnd();
      bumps.set(key, f);
    }
    pos.setXYZ(i, pos.getX(i) * f, pos.getY(i) * f * 0.86, pos.getZ(i) * f);
  }
  return shaded(g.translate(x, y, z), low, high);
}

/** Tree models: [kind][near, far]. Origin at the foot, about 10 m tall at scale 1. */
function treeGeometries(): THREE.BufferGeometry[][] {
  const bark = 0x4b3826;
  const rnd = seq(7);
  const tiers: THREE.BufferGeometry[] = [painted(new THREE.CylinderGeometry(0.15, 0.27, 3.2, 6, 1, true).translate(0, 1.6, 0), bark)];
  const T = 5;
  for (let k = 0; k < T; k++) {
    const f = k / (T - 1);
    tiers.push(conifTier(2.7 - 2.0 * f, 3.2 - 0.9 * f, 3.0 + f * 6.2, rnd));
  }
  const conifer = mergeGeometries(tiers)!;
  const coniferFar = mergeGeometries([
    shaded(new THREE.ConeGeometry(2.5, 5.5, 5, 1, true).translate(0, 4.4, 0), 0x1b3521, 0x2c5232),
    shaded(new THREE.ConeGeometry(1.7, 4.4, 5, 1, true).translate(0, 7.9, 0), 0x22422a, 0x36603a),
  ])!;
  const broad = mergeGeometries([
    painted(new THREE.CylinderGeometry(0.17, 0.34, 4.2, 6, 1, true).translate(0, 2.1, 0), bark),
    painted(new THREE.CylinderGeometry(0.07, 0.14, 2.2, 5, 1, true).rotateZ(0.75).translate(0.75, 4.2, 0), bark),
    canopyBlob(2.5, 1, 0.2, 5.4, 0.1, rnd, 0x2c4d1f, 0x5a8a37),
    canopyBlob(1.9, 1, 1.5, 6.4, -0.7, rnd, 0x2f5221, 0x5f9139),
    canopyBlob(1.7, 1, -1.3, 6.1, 0.9, rnd, 0x2a4a1e, 0x56853a),
    canopyBlob(1.5, 0, 0.1, 7.5, 0.2, rnd, 0x355a25, 0x6a9a40),
  ])!;
  // Far away: a few triangles each (tens of thousands of them are drawn).
  const broadFar = mergeGeometries([
    shaded(new THREE.OctahedronGeometry(3.0, 0).scale(1, 0.85, 1).translate(0.2, 5.2, 0), 0x2c4d1f, 0x5a8a37),
    shaded(new THREE.OctahedronGeometry(2.0, 0).rotateY(0.6).translate(0.6, 7.0, 0.3), 0x355a25, 0x6a9a40),
  ])!;
  return [
    [conifer, coniferFar],
    [broad, broadFar],
  ];
}

/** Wind time shared by the tree materials (seconds). */
const windTime = { value: 0 };

/** Draw only the instances whose distance to the camera is within [uRange.x, uRange.y). */
function rangedMaterial(range: THREE.Vector2): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  m.onBeforeCompile = (shader) => {
    shader.uniforms['uRange'] = { value: range };
    shader.uniforms['uWind'] = windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uRange;\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
#ifdef USE_INSTANCING
{
  vec3 tp = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float td = distance(tp.xz, cameraPosition.xz);
  if (td < uRange.x || td >= uRange.y) transformed = vec3(0.0);
  // A slow sway in the wind, growing towards the crown (the trunk's foot stays put).
  float tw = max(transformed.y - 1.5, 0.0) / 8.0;
  vec2 sway = vec2(sin(uWind * 0.9 + tp.x * 0.05 + tp.z * 0.03), cos(uWind * 0.7 + tp.z * 0.05)) * (0.6 + 0.4 * sin(uWind * 0.31 + tp.x * 0.01));
  transformed.xz += sway * tw * tw * 0.25;
}
#endif`,
      );
  };
  m.customProgramCacheKey = () => 'ranged-tree-v2';
  return m;
}

/** Trees nearer than this are drawn with the detailed model. */
const NEAR = 170;
/** Detailed trees nearer than this cast shadows (the shadow map only covers the car's surroundings). */
const SHADOW = 70;
/** Trees further than this are not drawn. */
const FAR = 2400;
/** Side of the blocks the far trees are grouped in (each block is culled on its own). */
const BLOCK = 512;
/** Collider pool around the player. */
const POOL = 320;
const COLLIDE_RADIUS = 70;

export interface Vegetation {
  group: THREE.Group;
  count: number;
  /** Per frame: near/far split around the camera, block culling, colliders around the player. */
  update(camera: THREE.Vector3, player: THREE.Vector3, seconds?: number): void;
}

/**
 * All the scattered trees. Far models sit in static instanced meshes, one per 512 m block and kind,
 * culled against the camera like any mesh (the shader drops those near the camera); the detailed
 * models of the trees around the camera are refilled as it moves, the nearest ones casting shadows.
 * Colliders come from a small pool that follows the player.
 */
export function createVegetation(physics: Physics, trees: Float32Array): Vegetation {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'vegetation';
  const count = trees.length / TREE_STRIDE;
  const geos = treeGeometries();
  const shadowMat = rangedMaterial(new THREE.Vector2(0, SHADOW));
  const nearMat = rangedMaterial(new THREE.Vector2(SHADOW, NEAR));
  const farMat = rangedMaterial(new THREE.Vector2(NEAR, FAR));

  // Spatial grid (64 m cells) for near queries.
  const G = 64;
  const half = WORLD_SIZE / 2;
  const gn = Math.ceil((2 * half) / G);
  const cellOf = (x: number, z: number): number => Math.min(gn - 1, Math.max(0, Math.floor((x + half) / G))) * gn + Math.min(gn - 1, Math.max(0, Math.floor((z + half) / G)));
  const start = new Int32Array(gn * gn + 1);
  for (let t = 0; t < count; t++) start[cellOf(trees[t * TREE_STRIDE]!, trees[t * TREE_STRIDE + 2]!) + 1]++;
  for (let i = 0; i < gn * gn; i++) start[i + 1] += start[i]!;
  const order = new Int32Array(count);
  const fill = start.slice(0, gn * gn);
  for (let t = 0; t < count; t++) order[fill[cellOf(trees[t * TREE_STRIDE]!, trees[t * TREE_STRIDE + 2]!)]++] = t;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const treeMatrix = (t: number): THREE.Matrix4 => {
    const o = t * TREE_STRIDE;
    const sc = trees[o + 3]!;
    q.setFromAxisAngle(up, trees[o + 4]!);
    // Sunk a little so the trunk meets sloping ground.
    return m.compose(p.set(trees[o]!, trees[o + 1]! - 0.3, trees[o + 2]!), q, s.set(sc, sc * (0.9 + 0.25 * ((t * 0.618) % 1)), sc));
  };
  const tint = (t: number): THREE.Color => {
    const k = 0.78 + 0.4 * ((t * 0.7548) % 1);
    return col.setRGB(k, k * (0.95 + 0.1 * ((t * 0.5698) % 1)), k * 0.92);
  };

  // Far: every tree, static, in blocks.
  const per = Math.ceil((2 * half) / BLOCK);
  const blocks: { mesh: THREE.InstancedMesh; cx: number; cz: number }[] = [];
  const lists: number[][] = Array.from({ length: per * per * 2 }, () => []);
  for (let t = 0; t < count; t++) {
    const o = t * TREE_STRIDE;
    const bx = Math.min(per - 1, Math.max(0, Math.floor((trees[o]! + half) / BLOCK)));
    const bz = Math.min(per - 1, Math.max(0, Math.floor((trees[o + 2]! + half) / BLOCK)));
    lists[(bx * per + bz) * 2 + trees[o + 5]!]!.push(t);
  }
  lists.forEach((list, k) => {
    if (!list.length) return;
    const kind = k % 2;
    const b = Math.floor(k / 2);
    const mesh = new THREE.InstancedMesh(geos[kind]![1]!, farMat, list.length);
    list.forEach((t, i) => {
      mesh.setMatrixAt(i, treeMatrix(t));
      mesh.setColorAt(i, tint(t));
    });
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    mesh.name = `trees-far-${kind}`;
    group.add(mesh);
    blocks.push({ mesh, cx: (Math.floor(b / per) + 0.5) * BLOCK - half, cz: ((b % per) + 0.5) * BLOCK - half });
  });

  // Near: refilled around the camera; the nearest ones cast shadows.
  const CAP = 2200;
  const near = [shadowMat, nearMat].flatMap((mat, ring) =>
    [0, 1].map((kind) => {
      const mesh = new THREE.InstancedMesh(geos[kind]![0]!, mat, CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = ring === 0;
      mesh.receiveShadow = ring === 0;
      mesh.name = `trees-near-${ring}-${kind}`;
      mesh.setColorAt(0, col.setRGB(1, 1, 1));
      group.add(mesh);
      return mesh;
    }),
  );
  const lastNear = new THREE.Vector3(1e9, 0, 0);
  const fillNear = (cx: number, cz: number): void => {
    const r = NEAR + 30;
    const rs = SHADOW + 30;
    for (const mesh of near) mesh.count = 0;
    const c0 = Math.max(0, Math.floor((cx - r + half) / G));
    const c1 = Math.min(gn - 1, Math.floor((cx + r + half) / G));
    const d0 = Math.max(0, Math.floor((cz - r + half) / G));
    const d1 = Math.min(gn - 1, Math.floor((cz + r + half) / G));
    for (let a = c0; a <= c1; a++) {
      for (let b = d0; b <= d1; b++) {
        const cell = a * gn + b;
        for (let k = start[cell]!; k < start[cell + 1]!; k++) {
          const t = order[k]!;
          const o = t * TREE_STRIDE;
          const d2 = (trees[o]! - cx) ** 2 + (trees[o + 2]! - cz) ** 2;
          if (d2 > r * r) continue;
          // Ring 0 (shadows) covers [0, 70) m, ring 1 [70, 170) m, each with 30 m of slack for
          // the camera moving until the next refill; the shader trims each ring exactly.
          const kind = trees[o + 5]!;
          for (let ring = 0; ring < 2; ring++) {
            if (ring === 0 && d2 > rs * rs) continue;
            if (ring === 1 && d2 < (SHADOW - 30) ** 2) continue;
            const mesh = near[ring * 2 + kind]!;
            if (mesh.count >= CAP) continue;
            mesh.setMatrixAt(mesh.count, treeMatrix(t));
            mesh.setColorAt(mesh.count, tint(t));
            mesh.count++;
          }
        }
      }
    }
    for (const mesh of near) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  };

  // Collider pool following the player.
  const pool: RAPIER.RigidBody[] = [];
  for (let i = 0; i < POOL; i++) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1000 - i * 4, 0));
    world.createCollider(RAPIER.ColliderDesc.cylinder(1.6, 0.3).setTranslation(0, 1.6, 0).setFriction(0.8).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
    pool.push(body);
  }
  const lastCol = new THREE.Vector3(1e9, 0, 0);
  const fillColliders = (cx: number, cz: number): void => {
    let used = 0;
    const r = COLLIDE_RADIUS;
    const c0 = Math.max(0, Math.floor((cx - r + half) / G));
    const c1 = Math.min(gn - 1, Math.floor((cx + r + half) / G));
    const d0 = Math.max(0, Math.floor((cz - r + half) / G));
    const d1 = Math.min(gn - 1, Math.floor((cz + r + half) / G));
    for (let a = c0; a <= c1 && used < POOL; a++) {
      for (let b = d0; b <= d1 && used < POOL; b++) {
        const cell = a * gn + b;
        for (let k = start[cell]!; k < start[cell + 1]! && used < POOL; k++) {
          const o = order[k]! * TREE_STRIDE;
          if ((trees[o]! - cx) ** 2 + (trees[o + 2]! - cz) ** 2 > r * r) continue;
          pool[used++]!.setTranslation({ x: trees[o]!, y: trees[o + 1]! - 0.3, z: trees[o + 2]! }, false);
        }
      }
    }
    for (let i = used; i < POOL; i++) pool[i]!.setTranslation({ x: 0, y: -1000 - i * 4, z: 0 }, false);
  };

  return {
    group,
    count,
    update(camera, player, seconds = 0) {
      windTime.value = seconds;
      for (const b of blocks) {
        const dx = Math.max(Math.abs(camera.x - b.cx) - BLOCK / 2, 0);
        const dz = Math.max(Math.abs(camera.z - b.cz) - BLOCK / 2, 0);
        b.mesh.visible = dx * dx + dz * dz < FAR * FAR;
      }
      if ((camera.x - lastNear.x) ** 2 + (camera.z - lastNear.z) ** 2 > 20 * 20) {
        lastNear.copy(camera);
        fillNear(camera.x, camera.z);
      }
      if ((player.x - lastCol.x) ** 2 + (player.z - lastCol.z) ** 2 > 12 * 12) {
        lastCol.copy(player);
        fillColliders(player.x, player.z);
      }
    },
  };
}
