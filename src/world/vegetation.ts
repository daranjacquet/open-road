import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import { IMPOSTORS, type ImpostorInfo } from './impostors.gen';
import { TREE_STRIDE } from './vegetation-scatter';
import { WORLD_SIZE } from './layout';

/**
 * A species of tree: one of the scanned trees (Poly Haven, CC0), how tall it grows here, and
 * whether a full model stands in for its impostor near the camera.
 */
interface Species {
  imp: ImpostorInfo;
  /** Scale from the scanned tree to this island's (before each tree's own scale). */
  scale: number;
  /** Model drawn near the camera (public/assets/models/<id>.glb), if any. */
  model?: string;
  /** Brightness of its impostor (the renders of some came out dark). */
  tint?: number;
}

const pick = (variant: string): ImpostorInfo => IMPOSTORS.find((i) => i.variant === variant)!;
/** Conifers (the mountains, the west) and broadleaves (the lowlands). */
const CONIFERS: Species[] = [
  { imp: pick('fir_tree_01_a'), scale: 0.85 },
  { imp: pick('fir_tree_01_b'), scale: 0.95 },
  { imp: pick('fir_tree_01_c'), scale: 0.9 },
  { imp: pick('pine_tree_01_a'), tint: 2.5, scale: 0.8 },
  { imp: pick('pine_tree_01_b'), tint: 2.5, scale: 0.9 },
  { imp: pick('pine_tree_01_c'), tint: 2.5, scale: 0.85 },
];
const BROADLEAVES: Species[] = [
  { imp: pick('jacaranda_tree'), scale: 0.62, model: 'jacaranda_tree' },
  { imp: pick('island_tree_01'), scale: 1.8, model: 'island_tree_01' },
  { imp: pick('island_tree_02'), scale: 2.2, model: 'island_tree_02' },
  { imp: pick('island_tree_03'), scale: 2.6, model: 'island_tree_03' },
  { imp: pick('island_tree_01'), scale: 2.2, model: 'island_tree_01' },
  { imp: pick('tree_small_02'), scale: 1.9, model: 'tree_small_02' },
];
/** Young trees and shrubs under and between the trees (impostors only, no collider). */
const UNDERSTORY: Species[] = [
  { imp: pick('fir_sapling_a'), scale: 2.4 },
  { imp: pick('fir_sapling_b'), scale: 2.6 },
  { imp: pick('fir_sapling_c'), scale: 2.8 },
  { imp: pick('pine_sapling_small_a'), tint: 1.4, scale: 2.4 },
  { imp: pick('pine_sapling_small_b'), tint: 1.4, scale: 2.6 },
  { imp: pick('pine_sapling_small_c'), tint: 1.4, scale: 2.5 },
  { imp: pick('searsia_burchellii_small'), scale: 1.2 },
  { imp: pick('searsia_lucida_a'), scale: 1.3 },
  { imp: pick('searsia_lucida_b'), scale: 1.4 },
  { imp: pick('searsia_lucida_c'), scale: 1.5 },
  { imp: pick('searsia_lucida_d'), scale: 1.6 },
];
const SPECIES = [...CONIFERS, ...BROADLEAVES, ...UNDERSTORY];
/** Understory plants are drawn out to this far (m). */
const FAR_UNDER = 700;

/** Models stand in for the impostors nearer than this (m); trees further than FAR are not drawn. */
const NEAR = 45;
const FAR = 2400;
/** Collider pool around the player. */
const POOL = 320;
const COLLIDE_RADIUS = 70;

/** Wind time shared by the tree materials (seconds). */
const windTime = { value: 0 };

export interface Vegetation {
  group: THREE.Group;
  count: number;
  /** Per frame: the near models refilled round the camera, colliders round the player. */
  update(camera: THREE.Vector3, player: THREE.Vector3, seconds?: number): void;
}

const IMPOSTOR_VERTEX = /* glsl */ `
uniform vec2 uRange;
uniform float uWind;
uniform float uFrames;
uniform vec2 uSize;
varying vec2 vImpUv;
`;

/**
 * Billboard of an impostor: the quad stands at the tree's foot, turned to face the camera about the
 * vertical, showing the view (of 8 round the tree) taken from nearest the camera's direction; it
 * sways a little at the top. In the shadow pass the "camera" is the sun: the silhouette it casts is
 * the tree as the sun sees it.
 */
const IMPOSTOR_BODY = /* glsl */ `
vec3 tOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
float tScale = length(instanceMatrix[0].xyz);
vec3 tToCam = cameraPosition - tOrigin;
float tDist = length(tToCam.xz);
vec3 transformed = vec3(0.0);
vImpUv = vec2(0.0);
if (tDist >= uRange.x && tDist < uRange.y) {
  // Direction of the camera in the tree's own frame: which view to show.
  vec3 local = (inverse(instanceMatrix) * vec4(cameraPosition, 1.0)).xyz;
  float a = atan(local.x, local.z);
  float k = mod(floor(a / (6.2831853 / uFrames) + 0.5), uFrames);
  vec2 side = normalize(vec2(tToCam.z, -tToCam.x) + 1e-5);
  float sway = sin(uWind * 0.9 + tOrigin.x * 0.05 + tOrigin.z * 0.03) * 0.012 * position.y * position.y;
  vec3 world = tOrigin + vec3(side.x, 0.0, side.y) * position.x * uSize.x * tScale + vec3(0.0, position.y * uSize.y * tScale, 0.0);
  world.xz += vec2(sway) * uSize.y * tScale;
  transformed = (inverse(modelMatrix) * vec4(world, 1.0)).xyz;
  vImpUv = vec2((k + position.x + 0.5) / uFrames, position.y);
}
`;

/**
 * Cut-out foliage keeps its coverage with distance: the further mip levels average the leaves'
 * alpha with the gaps between them, under the cut-off, so far crowns went thin and sparkled as they
 * moved. The alpha is scaled up with the mip level the texture is read at.
 */
const KEEP_COVERAGE = (uv: string): string => /* glsl */ `{
  vec2 texel = ${uv} * vec2(textureSize(map, 0));
  vec2 ddx = dFdx(texel);
  vec2 ddy = dFdy(texel);
  float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
  sampledDiffuseColor.a *= 1.0 + lod * 0.3;
}`;

function impostorMaterials(sp: Species, near: number, far = FAR): { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  const tex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}assets/impostors/${sp.imp.file}`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const uniforms = {
    uRange: { value: new THREE.Vector2(near, far) },
    uWind: windTime,
    uFrames: { value: sp.imp.frames },
    uSize: { value: new THREE.Vector2(sp.imp.frameW * sp.scale, sp.imp.frameH * sp.scale) },
  };
  const patch = (shader: THREE.WebGLProgramParametersWithUniforms, lit: boolean): void => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${IMPOSTOR_VERTEX}`)
      .replace('#include <begin_vertex>', IMPOSTOR_BODY)
      // (Not the instance matrix again: the vertex is already placed.)
      .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * modelMatrix * vec4(transformed, 1.0);\ngl_Position = projectionMatrix * mvPosition;')
      .replace('#include <worldpos_vertex>', '#if defined( USE_SHADOWMAP ) || defined( USE_ENVMAP ) || NUM_SPOT_LIGHT_COORDS > 0\nvec4 worldPosition = modelMatrix * vec4(transformed, 1.0);\n#endif');
    if (!lit) {
      // Into the shadow map only the trees under it (it spans ±110 m round the car): the light's
      // "camera" sees thousands more across the island, each costing a matrix inverse per vertex.
      shader.vertexShader = shader.vertexShader.replace(
        'if (tDist >= uRange.x && tDist < uRange.y) {',
        'vec3 tFwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);\nif (tDist >= uRange.x && tDist < uRange.y && length(cross(tOrigin - cameraPosition, tFwd)) < 180.0) {',
      );
    }
    if (lit) {
      // Lit as a rounded crown: its normal leans towards the camera and up.
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(vec3(0.0, 0.8, 0.0) + normalize(cameraPosition - (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz) * 0.6);');
      shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = normalMatrix * objectNormal;');
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vImpUv;')
      .replace('#include <map_fragment>', `vec4 sampledDiffuseColor = texture2D(map, vImpUv);\n${KEEP_COVERAGE('vImpUv')}\ndiffuseColor *= sampledDiffuseColor;`)
      .replace('#include <alphamap_fragment>', '');
  };
  // (Greener and a shade darker than their renders: lit from above by the blue sky they came out
  // pale blue-grey beside the models that take over near the camera.)
  const t = (sp.tint ?? 1.15) * 0.8;
  const mat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(t * 0.92, t, t * 0.78), alphaTest: 0.5, roughness: 0.9, side: THREE.DoubleSide, alphaToCoverage: true });
  mat.onBeforeCompile = (s) => patch(s, true);
  mat.customProgramCacheKey = () => 'impostor-v1';
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.5 });
  depth.onBeforeCompile = (s) => patch(s, false);
  depth.customProgramCacheKey = () => 'impostor-depth-v2';
  return { mat, depth };
}

/** A tree's species: conifers up high and in the west, broadleaves below (by a hash of its index). */
function speciesOf(trees: Float32Array, t: number): number {
  const o = t * TREE_STRIDE;
  const h = Math.abs(Math.sin(t * 12.9898 + trees[o]! * 0.013) * 43758.5453) % 1;
  if (trees[o + 5]! === 0) return Math.floor(h * CONIFERS.length);
  // Olives (Montalto's groves): the gnarled island trees.
  if (trees[o + 5]! === 2) return CONIFERS.length + 1 + Math.floor(h * 3);
  return CONIFERS.length + Math.floor(h * BROADLEAVES.length);
}

/**
 * Every scattered tree, as scanned trees (Poly Haven, CC0): impostors (8 views of the full-detail
 * tree) for all of them out to FAR, one instanced quad per species, and near the camera the
 * broadleaves' full models (thinned leaves, simplified wood) in their place. Colliders come from a
 * small pool that follows the player.
 */
export function createVegetation(
  physics: Physics,
  trees: Float32Array,
  heightAt: (x: number, z: number) => number,
  /** Ground nothing grows on (roads, runways, car parks): no understory there. */
  bare: (x: number, z: number, r: number) => boolean = () => false,
): Vegetation {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'vegetation';
  const count = trees.length / TREE_STRIDE;
  const kinds = Array.from({ length: count }, (_, t) => speciesOf(trees, t));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const treeMatrix = (t: number): THREE.Matrix4 => {
    const o = t * TREE_STRIDE;
    const sc = trees[o + 3]!;
    q.setFromAxisAngle(up, trees[o + 4]!);
    // Sunk a little so the trunk meets sloping ground.
    return m.compose(p.set(trees[o]!, trees[o + 1]! - 0.3, trees[o + 2]!), q, s.setScalar(sc));
  };

  // The understory: beside most trees (not the olives) a young tree or a shrub, 2 to 6 m off.
  const under: number[][] = UNDERSTORY.map(() => []);
  for (let t = 0; t < count; t++) {
    const o = t * TREE_STRIDE;
    if (trees[o + 5]! === 2) continue;
    const h1 = Math.abs(Math.sin(t * 78.233 + 1.7) * 43758.5453) % 1;
    if (h1 > 0.75) continue;
    const h2 = Math.abs(Math.sin(t * 39.425 + 0.3) * 24634.634) % 1;
    const a = h2 * Math.PI * 2;
    const r = 2 + h1 * 5;
    const x = trees[o]! + Math.cos(a) * r;
    const z = trees[o + 2]! + Math.sin(a) * r;
    if (bare(x, z, 2.5)) continue;
    // Saplings under the conifers, shrubs under the broadleaves.
    const k = trees[o + 5]! === 0 ? Math.floor(h2 * 6) : 6 + Math.floor(((h2 * 7.31) % 1) * 5);
    under[k]!.push(x, heightAt(x, z) - 0.1, z, 0.7 + h1 * 0.7, h2 * 9);
  }

  // Impostors: one instanced quad per species, every tree of it.
  const quad = new THREE.PlaneGeometry(1, 1, 1, 4).translate(0, 0.5, 0);
  SPECIES.forEach((sp, k) => {
    const list: number[] = [];
    for (let t = 0; t < count; t++) if (kinds[t] === k) list.push(t);
    const u = k - CONIFERS.length - BROADLEAVES.length;
    const extra = u >= 0 ? under[u]! : [];
    if (!list.length && !extra.length) return;
    const { mat, depth } = impostorMaterials(sp, sp.model ? NEAR : 0, u >= 0 ? FAR_UNDER : FAR);
    const mesh = new THREE.InstancedMesh(quad, mat, list.length + extra.length / 5);
    mesh.customDepthMaterial = depth;
    list.forEach((t, i) => mesh.setMatrixAt(i, treeMatrix(t)));
    for (let i = 0; i < extra.length / 5; i++) {
      q.setFromAxisAngle(up, extra[i * 5 + 4]!);
      mesh.setMatrixAt(list.length + i, m.compose(p.set(extra[i * 5]!, extra[i * 5 + 1]!, extra[i * 5 + 2]!), q, s.setScalar(extra[i * 5 + 3]!)));
    }
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.name = `trees-${sp.imp.variant}`;
    group.add(mesh);
  });

  // Near models: loaded in the background, refilled round the camera.
  const CAP = 400;
  const near: { k: number; parts: THREE.InstancedMesh[] }[] = [];
  const loader = new GLTFLoader();
  SPECIES.forEach((sp, k) => {
    if (!sp.model) return;
    loader.load(`${import.meta.env.BASE_URL}assets/models/${sp.model}.glb`, (gltf) => {
      // One instanced mesh per material, the variant's parts at the origin, scaled to the island.
      const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
      gltf.scene.updateMatrixWorld(true);
      const root = gltf.scene.children[0]!;
      const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const g = mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)).scale(sp.scale, sp.scale, sp.scale);
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (!byMat.has(mat)) byMat.set(mat, []);
        byMat.get(mat)!.push(g);
      });
      const parts: THREE.InstancedMesh[] = [];
      for (const [mat, geos] of byMat) {
        mat.side = THREE.DoubleSide;
        if (mat.alphaTest > 0 || mat.transparent) {
          mat.transparent = false;
          mat.alphaTest = 0.45;
          mat.alphaToCoverage = true;
          // Leaves: matte. Their roughness map (black round the leaves, and low on them) made
          // every leaf a silvery mirror of the sky; without it they are the green of their picture.
          const leaf = mat as THREE.MeshStandardMaterial;
          leaf.roughnessMap = null;
          leaf.metalnessMap = null;
          leaf.color.multiplyScalar(0.8);
          leaf.normalScale.multiplyScalar(0.4);
          leaf.envMapIntensity = 0.3;
          leaf.roughness = 0.85;
          leaf.metalness = 0;
          leaf.onBeforeCompile = (sh) => {
            sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `vec4 sampledDiffuseColor = texture2D(map, vMapUv);\n${KEEP_COVERAGE('vMapUv')}\ndiffuseColor *= sampledDiffuseColor;`);
          };
          leaf.customProgramCacheKey = () => 'leaf-coverage-v1';
        }
        const geo = mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)))!;
        const im = new THREE.InstancedMesh(geo, mat, CAP);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = true;
        im.receiveShadow = true;
        im.name = `tree-model-${sp.model}`;
        group.add(im);
        parts.push(im);
      }
      near.push({ k, parts });
      lastNear.set(1e9, 0, 0);
    });
  });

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
  const around = (cx: number, cz: number, r: number, each: (t: number) => boolean | void): void => {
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
          if ((trees[o]! - cx) ** 2 + (trees[o + 2]! - cz) ** 2 > r * r) continue;
          if (each(t) === false) return;
        }
      }
    }
  };

  const lastNear = new THREE.Vector3(1e9, 0, 0);
  const fillNear = (cx: number, cz: number): void => {
    for (const n of near) for (const im of n.parts) im.count = 0;
    // (A little past the impostors' edge: the camera moves up to 6 m between refills.)
    around(cx, cz, NEAR + 8, (t) => {
      const n = near.find((x) => x.k === kinds[t]);
      if (!n) return;
      const mtx = treeMatrix(t);
      for (const im of n.parts) {
        if (im.count >= CAP) continue;
        im.setMatrixAt(im.count++, mtx);
      }
    });
    for (const n of near) for (const im of n.parts) im.instanceMatrix.needsUpdate = true;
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
    around(cx, cz, COLLIDE_RADIUS, (t) => {
      if (used >= POOL) return false;
      const o = t * TREE_STRIDE;
      pool[used++]!.setTranslation({ x: trees[o]!, y: trees[o + 1]! - 0.3, z: trees[o + 2]! }, false);
    });
    for (let i = used; i < POOL; i++) pool[i]!.setTranslation({ x: 0, y: -1000 - i * 4, z: 0 }, false);
  };

  return {
    group,
    count,
    update(camera, player, seconds = 0) {
      windTime.value = seconds;
      // (The near models' ring is 45 m: refilled every 6 m of camera travel.)
      if ((camera.x - lastNear.x) ** 2 + (camera.z - lastNear.z) ** 2 > 6 * 6) {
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
