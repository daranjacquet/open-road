import * as THREE from 'three';
import { GROUND_SAMPLE_GLSL, groundDetail } from './groundtex';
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
  dispose(): void;
}

/** Tunnel mouths the terrain shader can cut (two per tunnel). */
const MAX_HOLES = 4;
/** Paved squares the terrain draws as slabs (x0, z0, x1, z1). */
const MAX_PAVED = 4;
export type Paved = [number, number, number, number];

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
function terrainMaterial(hm: Heightmap, splat: THREE.DataTexture, holes: Hole[], paved: Paved[]): THREE.MeshStandardMaterial {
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
    uCell: { value: hm.cell },
    uHalf: { value: hm.half },
    uVerts: { value: hm.verts },
    uLast: { value: hm.verts - 1 },
    // Tunnel mouths: the ground is not drawn inside these boxes (centre; along axis; half sizes).
    uHoleC: { value: Array.from({ length: MAX_HOLES }, (_, k) => new THREE.Vector3(holes[k]?.x ?? 0, holes[k]?.y ?? -1e5, holes[k]?.z ?? 0)) },
    uHoleD: { value: Array.from({ length: MAX_HOLES }, (_, k) => new THREE.Vector2(holes[k]?.dx ?? 1, holes[k]?.dz ?? 0)) },
    uHoleS: { value: Array.from({ length: MAX_HOLES }, (_, k) => new THREE.Vector3(holes[k]?.ha ?? 0, holes[k]?.hl ?? 0, holes[k]?.hh ?? 0)) },
    // Paved squares (x0, z0, x1, z1): slabs instead of grass (the city's downtown floor).
    uPaved: { value: Array.from({ length: MAX_PAVED }, (_, k) => new THREE.Vector4(...(paved[k] ?? [0, 0, -1, -1]))) },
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
vec3 gDetailN = vec3(0.0);
uniform float uCell;
uniform float uHalf;
uniform float uVerts;
uniform vec3 uHoleC[${MAX_HOLES}];
uniform vec2 uHoleD[${MAX_HOLES}];
uniform vec3 uHoleS[${MAX_HOLES}];
uniform vec4 uPaved[${MAX_PAVED}];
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
  vec3 grass = mix(vec3(0.115, 0.2, 0.06), vec3(0.24, 0.29, 0.09), macro) * (0.85 + 0.3 * macro2) * (0.55 + 0.9 * gG);
  // Patches a metre or two across: drier, yellower grass and darker lush tufts.
  grass *= 0.8 + 0.4 * gPatch.g;
  grass = mix(grass, grass * vec3(1.3, 1.15, 0.6), smoothstep(0.58, 0.85, gPatch.r) * 0.6);
  grass = mix(grass, grass * vec3(0.7, 0.88, 0.8), smoothstep(0.42, 0.18, gPatch.g) * 0.5);
  grass = mix(grass, vec3(0.3, 0.28, 0.13) * (0.6 + 0.8 * gG), gShade.a * 0.6);
  vec3 forest = mix(vec3(0.085, 0.12, 0.05), vec3(0.13, 0.1, 0.06), smoothstep(0.45, 0.6, gD)) * (0.62 + 0.76 * mix(gG, gD, 0.5));
  float rows = 0.86 + 0.14 * sin(tW.x * 1.9 + macro2 * 3.0);
  vec3 crops = mix(vec3(0.5, 0.41, 0.16), vec3(0.2, 0.3, 0.08), smoothstep(0.35, 0.75, sp.b)) * rows * fine;
  vec3 dirt = vec3(0.24, 0.18, 0.12) * (0.5 + 1.0 * gD) * (0.9 + 0.2 * gShade.b) * (0.9 + 0.2 * macro2);
  // Damp, darker patches and lighter dry crusts.
  dirt *= 0.78 + 0.44 * gPatch.r;
  vec3 sand = vec3(0.42, 0.36, 0.25) * (0.8 + 0.4 * gShade.b) * (0.86 + 0.24 * det);
  float rockW = smoothstep(0.8, 0.64, tN.y);
  float rockDet = rockW > 0.0 ? texture2D(uDetail, vec2(tW.x + tW.y, vTWorld.y * 1.6) / 5.0).r : 0.5;
  vec3 rock = vec3(0.15, 0.142, 0.128) * (0.65 + 0.7 * rockDet) * (0.85 + 0.3 * macro);
  vec3 tc = grass;
  tc = mix(tc, forest, sp.a);
  tc = mix(tc, crops, smoothstep(0.02, 0.1, sp.b));
  tc = mix(tc, dirt, sp.r);
  tc = mix(tc, sand, sp.g);
  tc = mix(tc, rock, rockW);
  // Paved squares: 3 m concrete slabs.
  float paved = 0.0;
  for (int k = 0; k < ${MAX_PAVED}; k++) {
    vec2 pd = max(uPaved[k].xy - tW, tW - uPaved[k].zw);
    paved = max(paved, 1.0 - smoothstep(-0.4, 0.4, max(pd.x, pd.y)));
  }
  if (paved > 0.0) {
    vec2 sl = abs(fract(tW / 3.0 + 0.5) - 0.5);
    float joint = 1.0 - smoothstep(0.004, 0.012, min(sl.x, sl.y));
    vec3 slabs = vec3(0.5, 0.48, 0.45) * (0.86 + 0.28 * gShade.g) * (0.88 + 0.24 * gPatch.g) * (0.94 + 0.12 * macro2) * (1.0 - 0.3 * joint);
    tc = mix(tc, slabs, paved);
  }
  // High meadows: drier, stonier grass towards the summits (no snow on the island).
  float alpine = smoothstep(330.0, 450.0, vTWorld.y + macro * 40.0);
  tc = mix(tc, mix(tc, rock * 1.35, 0.5) * vec3(1.08, 1.0, 0.86), alpine * 0.75);
  float snow = 0.0;
  diffuseColor.rgb *= tc;
  // Bumps: dirt-like ground (dirt, sand, forest floor) takes the pebbles, the rest the grass.
  float wDirt = clamp(sp.r + 0.6 * sp.g + 0.5 * sp.a, 0.0, 1.0);
  vec2 gs = mix(gSlope.xy, gSlope.zw, wDirt) * (1.0 - rockW) * (1.0 - snow) * (1.0 - 0.6 * smoothstep(0.02, 0.1, sp.b)) * (1.0 - 0.7 * paved);
  gDetailN = vec3(-gs.x, 0.0, -gs.y);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
normal = normalize(normal + (viewMatrix * vec4(gDetailN, 0.0)).xyz);`,
      );
  };
  mat.customProgramCacheKey = () => 'terrain-v6';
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
export function createTerrainView(hm: Heightmap, splat: THREE.DataTexture, holes: Hole[] = [], paved: Paved[] = []): TerrainView {
  const group = new THREE.Group();
  group.name = 'terrain';
  const material = terrainMaterial(hm, splat, holes, paved);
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
    dispose() {
      for (const g of geos) g.dispose();
      material.dispose();
    },
  };
}
