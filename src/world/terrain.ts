import * as THREE from 'three';
import { GROUND_SAMPLE_GLSL, groundDetail } from './groundtex';
import { photoArray } from '../render/photo';

/** The ground's photo layers, in the order the terrain shader reads them. */
const GROUND_LAYERS = ['acg_grass001', 'acg_grass004', 'forest_leaves_02', 'brown_mud_02', 'coast_sand_01', 'rock_face_03', 'farm_soil', 'stone_tiles_02', 'asphalt_02', 'concrete_wall_003'];
import { GROUP, groups, type Physics } from '../core/physics';
import type { Heightmap } from './heightmap';
import type { Hole } from './tunnel';

/** Cells per chunk side (512 m chunks over a 1536-cell grid: 12 x 12 chunks). */
const CHUNK = 128;
/** Per level of detail: distance it is used up to (m), how far it sinks, how deep its skirt hangs. */
const LODS = [
  { upTo: 380, sink: 0, skirt: 3 },
  { upTo: 950, sink: 0.25, skirt: 8 },
  { upTo: 1750, sink: 0.9, skirt: 20 },
  { upTo: 3400, sink: 2.5, skirt: 50 },
  { upTo: Infinity, sink: 6, skirt: 110 },
];
/** Chunks further than this (m) are not drawn (the fog is opaque well before). */
const DRAW_DISTANCE = 7600;

export interface TerrainView {
  group: THREE.Group;
  material: THREE.MeshStandardMaterial;
  /** The heights (R float per vertex, column-major: x along rows) and the macro colour noise the
   * ground is shaded with (for what grows on it). */
  heightTexture: THREE.DataTexture;
  macroNoise: THREE.DataTexture;
  /** Pick each chunk's level of detail and cull it against the camera. */
  update(camera: THREE.Camera): void;
  /** The paved areas to paint (replaces the previous ones; up to 24). */
  pave(list: Pavement[]): void;
  dispose(): void;
}

/** Tunnel mouths the terrain shader can cut (two per tunnel). */
const MAX_HOLES = 4;
/**
 * Paved ground the terrain paints itself (squares, forecourts, car parks, the port): a rectangle
 * centred on x, z, `hw` x `hd` half sizes, turned by `yaw` (as the places' boxes are), of a kind.
 * Painted, not laid over: a separate mesh just above the ground fought with it (patches of grass
 * coming through where the terrain's triangles bulged above the mesh's, worse up close).
 */
export interface Pavement {
  x: number;
  z: number;
  hw: number;
  hd: number;
  yaw?: number;
  kind: PaveKind;
}
/** Stone slabs (squares), asphalt (car parks), concrete slabs with joints (the port). */
export const PAVE = { slabs: 0, asphalt: 1, concrete: 2 } as const;
export type PaveKind = (typeof PAVE)[keyof typeof PAVE];
const MAX_PAVE = 24;
/** An axis-aligned rectangle (x0, z0, x1, z1) as a pavement. */
export function paveRect([x0, z0, x1, z1]: [number, number, number, number], kind: PaveKind): Pavement {
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, hw: (x1 - x0) / 2, hd: (z1 - z0) / 2, kind };
}

/** The heightfield collider: the open ground everywhere (its grip comes from the surface map). */
export function createTerrainCollider(physics: Physics, hm: Heightmap): void {
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const collider = world.createCollider(
    RAPIER.ColliderDesc.heightfield(hm.n, hm.n, hm.heights, { x: hm.size, y: 1, z: hm.size }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
      .setFriction(1.0)
      .setRestitution(0)
      .setCollisionGroups(groups(GROUP.TERRAIN, 0xffff)),
    body,
  );
  physics.groundColliders.add(collider.handle);
  physics.groundHeight = (x, z) => hm.heightAt(x, z);
}

/**
 * One chunk grid per level of detail, shared by every chunk: flat in x/z, the vertex shader reads
 * the height from a texture. Same triangle split as the physics heightfield. A skirt hangs from
 * the border so neighbours at another level of detail never show a crack.
 */
function chunkGeometry(level: number, cell: number): THREE.BufferGeometry {
  const step = 1 << level;
  const q = CHUNK / step;
  const s = step * cell;
  const { sink, skirt } = LODS[level]!;
  const pos: number[] = [];
  const idx: number[] = [];
  const v = q + 1;
  for (let i = 0; i <= q; i++) for (let j = 0; j <= q; j++) pos.push(i * s, -sink, j * s);
  const at = (i: number, j: number): number => i * v + j;
  for (let i = 0; i < q; i++) {
    for (let j = 0; j < q; j++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i, j + 1);
      const d = at(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
  }
  // Skirt: a copy of the border pushed down, stitched to it, drawn from both sides.
  const border: number[] = [];
  for (let j = 0; j < q; j++) border.push(at(0, j));
  for (let i = 0; i < q; i++) border.push(at(i, q));
  for (let j = q; j > 0; j--) border.push(at(q, j));
  for (let i = q; i > 0; i--) border.push(at(i, 0));
  const base = pos.length / 3;
  for (const b of border) pos.push(pos[b * 3]!, -sink - skirt, pos[b * 3 + 2]!);
  for (let k = 0; k < border.length; k++) {
    const a = border[k]!;
    const b = border[(k + 1) % border.length]!;
    const a2 = base + k;
    const b2 = base + ((k + 1) % border.length);
    idx.push(a, b, a2, b, b2, a2, a, a2, b, b, a2, b2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aStep', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(step), 1));
  g.setIndex(idx);
  return g;
}

/**
 * Tiling noise, two octaves in one texture: R at the texture's scale, G the same noise `k` times
 * finer (one texture read gives both).
 */
function noiseTexture(size: number, seed: number, smooth: boolean, k: number): THREE.DataTexture {
  const data = new Uint8Array(size * size);
  let a = seed >>> 0;
  const rnd = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  if (!smooth) {
    for (let i = 0; i < data.length; i++) data[i] = 70 + rnd() * 130;
  } else {
    // Smooth tiling value noise: a few octaves of a wrapped lattice.
    const acc = new Float32Array(size * size);
    let amp = 1;
    let norm = 0;
    for (let cells = 4; cells <= 32; cells *= 2) {
      const lat = new Float32Array(cells * cells).map(() => rnd());
      const k = size / cells;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const gx = x / k;
          const gy = y / k;
          const x0 = Math.floor(gx);
          const y0 = Math.floor(gy);
          const fx = gx - x0;
          const fy = gy - y0;
          const ux = fx * fx * (3 - 2 * fx);
          const uy = fy * fy * (3 - 2 * fy);
          const l = (i: number, j: number): number => lat[(j % cells) * cells + (i % cells)]!;
          const v = l(x0, y0) * (1 - ux) * (1 - uy) + l(x0 + 1, y0) * ux * (1 - uy) + l(x0, y0 + 1) * (1 - ux) * uy + l(x0 + 1, y0 + 1) * ux * uy;
          acc[y * size + x] += v * amp;
        }
      }
      norm += amp;
      amp *= 0.5;
    }
    for (let i = 0; i < data.length; i++) data[i] = Math.round((acc[i]! / norm) * 255);
  }
  const rg = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      rg[(y * size + x) * 2] = data[y * size + x]!;
      rg[(y * size + x) * 2 + 1] = data[((y * k) % size) * size + ((x * k) % size)]!;
    }
  }
  const t = new THREE.DataTexture(rg, size, size, THREE.RGFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/**
 * Terrain material: a standard (lit, shadowed, fogged) material whose vertex shader displaces the
 * flat chunk grids from the height texture, and whose colour mixes grass, forest floor, fields,
 * dirt, sand, rock on steep slopes and stony meadows on the summits.
 */
function terrainMaterial(hm: Heightmap, splat: THREE.DataTexture, holes: Hole[]): THREE.MeshStandardMaterial {
  const ground = groundDetail();
  const heightTex = new THREE.DataTexture(hm.heights, hm.verts, hm.verts, THREE.RedFormat, THREE.FloatType);
  heightTex.magFilter = heightTex.minFilter = THREE.NearestFilter;
  heightTex.generateMipmaps = false;
  heightTex.needsUpdate = true;
  const uniforms = {
    uHeight: { value: heightTex },
    uSplat: { value: splat },
    uDetail: { value: noiseTexture(256, 11, false, 3) },
    uNoise: { value: noiseTexture(256, 23, true, 5) },
    uGround: { value: ground.shade },
    uGroundSlope: { value: ground.slope },
    uGroundPatch: { value: ground.patch },
    uLayers: { value: photoArray(GROUND_LAYERS, 'diff') },
    uLayersN: { value: photoArray(GROUND_LAYERS, 'nor') },
    uCell: { value: hm.cell },
    uHalf: { value: hm.half },
    uVerts: { value: hm.verts },
    uLast: { value: hm.verts - 1 },
    // Tunnel mouths: the ground is not drawn inside these boxes (centre; along axis; half sizes).
    uHoleC: { value: Array.from({ length: MAX_HOLES }, (_, k) => new THREE.Vector3(holes[k]?.x ?? 0, holes[k]?.y ?? -1e5, holes[k]?.z ?? 0)) },
    uHoleD: { value: Array.from({ length: MAX_HOLES }, (_, k) => new THREE.Vector2(holes[k]?.dx ?? 1, holes[k]?.dz ?? 0)) },
    uHoleS: { value: Array.from({ length: MAX_HOLES }, (_, k) => new THREE.Vector3(holes[k]?.ha ?? 0, holes[k]?.hl ?? 0, holes[k]?.hh ?? 0)) },
    // Paved areas: centre and half sizes; cos, sin of the heading and the kind (see Pavement).
    uPaveA: { value: Array.from({ length: MAX_PAVE }, () => new THREE.Vector4(0, 0, -1, -1)) },
    uPaveB: { value: Array.from({ length: MAX_PAVE }, () => new THREE.Vector4(1, 0, 0, 0)) },
    uPaveN: { value: 0 },
  };
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  mat.name = 'terrain';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform highp sampler2D uHeight;
uniform float uCell;
uniform float uHalf;
uniform int uLast;
attribute float aStep;
varying vec3 vTWorld;
varying vec3 vTNormal;
float tH(int ix, int iz) { return texelFetch(uHeight, ivec2(clamp(iz, 0, uLast), clamp(ix, 0, uLast)), 0).r; }`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `vec4 tBase = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
int tix = int(floor((tBase.x + uHalf) / uCell + 0.5));
int tiz = int(floor((tBase.z + uHalf) / uCell + 0.5));
int tk = int(aStep);
float tY = tH(tix, tiz);
vec3 objectNormal = normalize(vec3(tH(tix - tk, tiz) - tH(tix + tk, tiz), 2.0 * float(tk) * uCell, tH(tix, tiz - tk) - tH(tix, tiz + tk)));
vTNormal = objectNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `vec3 transformed = vec3(position.x, tY + position.y, position.z);
vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform sampler2D uSplat;
uniform sampler2D uDetail;
uniform sampler2D uNoise;
uniform sampler2D uGround;
uniform sampler2D uGroundSlope;
uniform sampler2D uGroundPatch;
uniform highp sampler2DArray uLayers;
uniform highp sampler2DArray uLayersN;
vec3 gDetailN = vec3(0.0);
vec4 tLayer(float l, vec2 uv, float k) {
  vec4 a = texture(uLayers, vec3(uv, l));
  vec4 b = texture(uLayers, vec3(mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.37 + 0.31, l));
  return mix(a, b, k * 0.6 + 0.2);
}
vec2 tLayerN(float l, vec2 uv, float k) {
  vec2 a = texture(uLayersN, vec3(uv, l)).xy * 2.0 - 1.0;
  vec2 b = texture(uLayersN, vec3(mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.37 + 0.31, l)).xy * 2.0 - 1.0;
  return mix(a, mat2(0.8, 0.6, -0.6, 0.8) * b, k * 0.6 + 0.2);
}
uniform float uCell;
uniform float uHalf;
uniform float uVerts;
uniform vec3 uHoleC[${MAX_HOLES}];
uniform vec2 uHoleD[${MAX_HOLES}];
uniform vec3 uHoleS[${MAX_HOLES}];
uniform vec4 uPaveA[${MAX_PAVE}];
uniform vec4 uPaveB[${MAX_PAVE}];
uniform int uPaveN;
varying vec3 vTWorld;
varying vec3 vTNormal;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
for (int k = 0; k < ${MAX_HOLES}; k++) {
  vec3 hd = vTWorld - uHoleC[k];
  float ha = dot(hd.xz, uHoleD[k]);
  float hl = hd.x * uHoleD[k].y - hd.z * uHoleD[k].x;
  if (abs(ha) < uHoleS[k].x && abs(hl) < uHoleS[k].y && abs(hd.y) < uHoleS[k].z) discard;
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `{
  vec3 tN = normalize(vTNormal);
  vec2 tW = vTWorld.xz;
  vec4 sp = texture2D(uSplat, vec2((tW.y + uHalf) / uCell + 0.5, (tW.x + uHalf) / uCell + 0.5) / uVerts);
  vec2 macroS = texture2D(uNoise, tW / 310.0).rg;
  float macro = macroS.r;
  float macro2 = macroS.g;
  vec2 detS = texture2D(uDetail, tW / 6.0).rg;
  float det = detS.r;
  float det2 = detS.g;
  float fine = 0.82 + 0.22 * det + 0.14 * det2;
  // Close-up relief: grass blades and clumps, dirt grain and pebbles (mean 0.5: no shift far away).
  vec2 w = tW;
  float gDist = distance(vTWorld, cameraPosition);
  ${GROUND_SAMPLE_GLSL}
  float gG = gShade.r;
  float gD = gShade.g;
  // Photo ground (Poly Haven, CC0) from one array: each layer sampled twice, at its scale and much
  // larger and turned, mixed by a slow noise, so no tile repeats in a grid; tinted by the macro noise.
  float tMix = smoothstep(0.3, 0.7, macro2);
  vec3 nAcc = vec3(0.0);
  float nW = 0.0;
  #define LAYER(L, S) tLayer(float(L), tW / S, tMix)
  vec4 cLush = LAYER(0, 2.6);
  vec4 cDry = LAYER(1, 2.6);
  // (The dry grass photo is close to orange: toned down towards straw.)
  cDry.rgb = mix(vec3(dot(cDry.rgb, vec3(0.3, 0.55, 0.15))), cDry.rgb, 0.75);
  vec3 grass = mix(cLush.rgb, cDry.rgb, clamp(smoothstep(0.55, 0.85, macro) * 0.8 + smoothstep(0.6, 0.9, gPatch.r) * 0.5, 0.0, 1.0));
  grass *= (0.85 + 0.3 * macro2) * (0.88 + 0.24 * gPatch.g);
  vec3 forest = LAYER(2, 3.5).rgb * 0.9;
  vec3 soil = LAYER(6, 3.2).rgb;
  // (The tilled soil's photo is a strong orange: a little less saturated.)
  soil = mix(vec3(dot(soil, vec3(0.3, 0.55, 0.15))), soil, 0.7);
  // Furrows: flattened to their mean where they get finer than a few pixels (far off they made
  // moiré bands that crawled as the camera moved).
  float rowPhase = tW.x * 1.9 + macro2 * 3.0;
  float rows = smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(rowPhase));
  rows = mix(rows, 0.5, smoothstep(0.4, 1.2, fwidth(rowPhase)));
  vec3 cropTint = mix(vec3(0.88, 0.8, 0.6), vec3(0.5, 0.66, 0.3), smoothstep(0.35, 0.75, sp.b));
  vec3 crops = mix(soil, soil * cropTint * 1.25, rows * 0.45);
  vec3 dirt = LAYER(3, 3.0).rgb * (0.9 + 0.2 * macro2);
  vec3 sand = LAYER(4, 3.5).rgb;
  float rockW = smoothstep(0.8, 0.64, tN.y);
  // Rock: projected on the three axes (steep faces stay unstretched).
  vec3 rock = vec3(0.5);
  if (rockW > 0.0 || vTWorld.y > 300.0) {
    vec3 bw = pow(abs(tN), vec3(4.0));
    bw /= bw.x + bw.y + bw.z;
    rock = tLayer(5.0, vTWorld.zy / 6.0, tMix).rgb * bw.x + tLayer(5.0, vTWorld.xz / 6.0, tMix).rgb * bw.y + tLayer(5.0, vTWorld.xy / 6.0, tMix).rgb * bw.z;
  }
  rock *= 0.85 + 0.3 * macro;
  vec3 tc = grass;
  // (The forest floor only where the woods are thick: thin cover is grass with the odd tree.)
  tc = mix(tc, forest, smoothstep(0.3, 0.75, sp.a));
  tc = mix(tc, crops, smoothstep(0.02, 0.1, sp.b));
  tc = mix(tc, dirt, sp.r);
  tc = mix(tc, sand, sp.g);
  tc = mix(tc, rock, rockW);
  // Paved areas (the strongest one here): slabs, asphalt or concrete.
  float paved = 0.0;
  float pKind = 0.0;
  vec2 pL = vec2(0.0);
  for (int k = 0; k < ${MAX_PAVE}; k++) {
    if (k >= uPaveN) break;
    vec2 pd = tW - uPaveA[k].xy;
    vec2 l = vec2(pd.x * uPaveB[k].x - pd.y * uPaveB[k].y, pd.x * uPaveB[k].y + pd.y * uPaveB[k].x);
    vec2 e = abs(l) - uPaveA[k].zw;
    float w = 1.0 - smoothstep(-0.25, 0.25, max(e.x, e.y));
    if (w > paved) {
      paved = w;
      pKind = uPaveB[k].z;
      pL = l;
    }
  }
  vec2 nPave = vec2(0.0);
  if (paved > 0.0) {
    vec3 pc;
    if (pKind < 0.5) {
      pc = LAYER(7, 2.5).rgb;
      nPave = tLayerN(7.0, tW / 2.5, tMix);
    } else if (pKind < 1.5) {
      pc = LAYER(8, 5.0).rgb * (0.92 + 0.16 * macro2);
      nPave = tLayerN(8.0, tW / 5.0, tMix);
    } else {
      // Cast concrete in 6 m slabs: each its own shade, dark joints (fading out below a pixel).
      vec2 cell = floor(pL / 6.0);
      float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
      // (The photo is a stained wall: greyed, its stains halved, at a larger scale.)
      float pl = dot(LAYER(9, 7.0).rgb, vec3(0.3, 0.55, 0.15));
      pl = mix(0.26, pl * 0.62, 0.45);
      pc = vec3(pl) * vec3(1.0, 0.975, 0.93) * (0.88 + 0.14 * h) * (0.94 + 0.12 * macro2);
      vec2 jd = abs(fract(pL / 6.0 + 0.5) - 0.5) * 6.0;
      vec2 jw = fwidth(pL);
      float joint = 1.0 - smoothstep(0.03, 0.03 + jw.x * 1.5, jd.x) * smoothstep(0.03, 0.03 + jw.y * 1.5, jd.y);
      joint *= 1.0 - smoothstep(0.08, 0.3, max(jw.x, jw.y));
      pc *= 1.0 - 0.45 * joint;
      // Weathering: darker tyre-worn and oil-stained patches.
      pc *= 1.0 - 0.18 * smoothstep(0.55, 0.85, texture2D(uNoise, pL / 40.0).r);
      nPave = tLayerN(9.0, tW / 7.0, tMix) * 0.5;
    }
    tc = mix(tc, pc, paved);
  }
  // High meadows: drier, stonier grass towards the summits (no snow on the island).
  float alpine = smoothstep(330.0, 450.0, vTWorld.y + macro * 40.0);
  tc = mix(tc, mix(cDry.rgb, rock, 0.45), alpine * 0.75);
  // Relief from the layers' normal maps, weighted as the colours were.
  float wForest = sp.a * (1.0 - rockW);
  vec2 nGrass = tLayerN(0.0, tW / 2.6, tMix);
  vec2 nGround = tLayerN(sp.a > sp.r ? 2.0 : 3.0, tW / 3.2, tMix);
  vec2 nRock = tLayerN(5.0, (abs(tN.x) > abs(tN.z) ? vTWorld.zy : vTWorld.xy) / 6.0, tMix);
  vec2 tn = mix(mix(nGrass, nGround, clamp(wForest + sp.r + sp.g, 0.0, 1.0)), nRock, rockW);
  tn = mix(tn, nPave * 0.6, paved);
  float snow = 0.0;
  diffuseColor.rgb *= tc;
  // (Strong near, fading with distance where mipmaps flatten them anyway.)
  vec2 gs = tn * 0.9 * (1.0 - smoothstep(30.0, 140.0, gDist)) * (1.0 - snow);
  gDetailN = vec3(gs.x, 0.0, -gs.y);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
normal = normalize(normal + (viewMatrix * vec4(gDetailN, 0.0)).xyz);`,
      );
  };
  mat.customProgramCacheKey = () => 'terrain-v8';
  mat.userData.uniforms = uniforms;
  mat.userData.textures = [heightTex, splat, uniforms.uDetail.value, uniforms.uNoise.value, ground.shade, ground.slope, ground.patch];
  return mat;
}

/** Ground colours painted per terrain vertex: R dirt, G sand, B field crop (hue), A forest floor. */
export function splatTexture(hm: Heightmap, data: Uint8Array): THREE.DataTexture {
  const t = new THREE.DataTexture(data, hm.verts, hm.verts, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** The visible terrain: 8 x 8 chunks, each drawn at the level of detail its distance calls for. */
export function createTerrainView(hm: Heightmap, splat: THREE.DataTexture, holes: Hole[] = []): TerrainView {
  const group = new THREE.Group();
  group.name = 'terrain';
  const material = terrainMaterial(hm, splat, holes);
  const geos = LODS.map((_, l) => chunkGeometry(l, hm.cell));
  const per = hm.n / CHUNK;
  const span = CHUNK * hm.cell;
  const chunks: { mesh: THREE.Mesh; box: THREE.Box3; level: number }[] = [];
  for (let cx = 0; cx < per; cx++) {
    for (let cz = 0; cz < per; cz++) {
      const [lo, hi] = hm.range(cx * CHUNK, cz * CHUNK, (cx + 1) * CHUNK, (cz + 1) * CHUNK);
      const x0 = hm.coord(cx * CHUNK);
      const z0 = hm.coord(cz * CHUNK);
      const mesh = new THREE.Mesh(geos[3]!, material);
      mesh.position.set(x0, 0, z0);
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.name = `terrain-${cx}-${cz}`;
      group.add(mesh);
      chunks.push({ mesh, box: new THREE.Box3(new THREE.Vector3(x0, lo - 60, z0), new THREE.Vector3(x0 + span, hi + 1, z0 + span)), level: 3 });
    }
  }
  const frustum = new THREE.Frustum();
  const m = new THREE.Matrix4();
  const update = (camera: THREE.Camera): void => {
    camera.updateMatrixWorld();
    m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(m);
    const cp = camera.position;
    for (const c of chunks) {
      const dx = Math.max(c.box.min.x - cp.x, 0, cp.x - c.box.max.x);
      const dz = Math.max(c.box.min.z - cp.z, 0, cp.z - c.box.max.z);
      const d = Math.hypot(dx, dz);
      const visible = d < DRAW_DISTANCE && frustum.intersectsBox(c.box);
      c.mesh.visible = visible;
      if (!visible) continue;
      // The shadow map only covers the car's surroundings: chunks beyond skip the shadow lookups.
      c.mesh.receiveShadow = d < 160;
      let level = 0;
      while (d > LODS[level]!.upTo) level++;
      if (level !== c.level) {
        c.level = level;
        c.mesh.geometry = geos[level]!;
      }
    }
  };
  const [heightTexture, , , macroNoise] = material.userData.textures as THREE.DataTexture[];
  return {
    group,
    material,
    heightTexture: heightTexture!,
    macroNoise: macroNoise!,
    update,
    pave(list) {
      const u = material.userData.uniforms as { uPaveA: { value: THREE.Vector4[] }; uPaveB: { value: THREE.Vector4[] }; uPaveN: { value: number } };
      if (list.length > MAX_PAVE) console.warn(`[terrain] ${list.length} paved areas, ${MAX_PAVE} drawn`);
      const n = Math.min(list.length, MAX_PAVE);
      for (let k = 0; k < n; k++) {
        const p = list[k]!;
        const yaw = p.yaw ?? 0;
        u.uPaveA.value[k]!.set(p.x, p.z, p.hw, p.hd);
        u.uPaveB.value[k]!.set(Math.cos(yaw), Math.sin(yaw), p.kind, 0);
      }
      u.uPaveN.value = n;
    },
    dispose() {
      for (const g of geos) g.dispose();
      material.dispose();
    },
  };
}
