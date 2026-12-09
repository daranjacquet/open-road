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
  // Many short-crested waves every way (whole numbers of waves across, so it tiles): a few long
  // straight crests would line up into stripes running to the horizon.
  const waves: number[][] = [];
  let seed = 12345;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  while (waves.length < 22) {
    const kx = Math.round((rnd() * 2 - 1) * 11);
    const ky = Math.round((rnd() * 2 - 1) * 11);
    const k = Math.hypot(kx, ky);
    if (k < 2) continue;
    waves.push([kx, ky, 2.2 / k, rnd() * Math.PI * 2]);
  }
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
      const nx = -dx * 0.06;
      const ny = -dy * 0.06;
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
  t.anisotropy = 8;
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

/** The terrain the water lies over: its heights texture (R float, column-major) and grid. */
export interface WaterBed {
  heights: THREE.DataTexture;
  cell: number;
  half: number;
  verts: number;
}

/**
 * Water shading on top of the standard material (lit, fogged, sky reflections): its colour and
 * opacity from the depth of the bed below (turquoise and clear over the sand, deep blue further
 * out), surf that comes and goes along the shore, and two layers of ripples that calm with distance
 * (no sparkle on the horizon).
 */
function waterMaterial(bed: WaterBed, level: number, normalMap: THREE.Texture, time: { value: number }, deep: number, shallow: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.12,
    metalness: 0.05,
    normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    envMapIntensity: 0.42,
    transparent: true,
  });
  const uniforms = {
    uBed: { value: bed.heights },
    uCell: { value: bed.cell },
    uHalf: { value: bed.half },
    uLast: { value: bed.verts - 1 },
    uLevel: { value: level },
    uTime: time,
    uDeep: { value: new THREE.Color(deep) },
    uShallow: { value: new THREE.Color(shallow) },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWXZ = (modelMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform highp sampler2D uBed;
uniform float uCell;
uniform float uHalf;
uniform int uLast;
uniform float uLevel;
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
varying vec2 vWXZ;
float wFoam = 0.0;
float wDepth = 50.0;
float wBed(int ix, int iz) { return texelFetch(uBed, ivec2(clamp(iz, 0, uLast), clamp(ix, 0, uLast)), 0).r; }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float gx = clamp((vWXZ.x + uHalf) / uCell, 0.0, float(uLast) - 0.001);
  float gz = clamp((vWXZ.y + uHalf) / uCell, 0.0, float(uLast) - 0.001);
  int ix = int(gx);
  int iz = int(gz);
  float fx = gx - float(ix);
  float fz = gz - float(iz);
  float b = mix(mix(wBed(ix, iz), wBed(ix + 1, iz), fx), mix(wBed(ix, iz + 1), wBed(ix + 1, iz + 1), fx), fz);
  // Off the terrain's grid: open sea.
  vec2 outside = max(abs(vWXZ) - uHalf, 0.0);
  wDepth = max(uLevel - b, 0.0) + (outside.x + outside.y) * 0.05;
  float dk = 1.0 - exp(-wDepth / 4.0);
  diffuseColor.rgb = mix(uShallow, uDeep, dk);
  // Clear over the sand, opaque a few metres down.
  diffuseColor.a = mix(0.45, 0.95, 1.0 - exp(-wDepth / 1.6));
  // Surf: bands that run in to the beach and fade, broken up by the ripples.
  float wave = 0.5 + 0.5 * sin(uTime * 1.3 - wDepth * 9.0 + sin(vWXZ.x * 0.05 + vWXZ.y * 0.04) * 3.0);
  float edge = 1.0 - smoothstep(0.0, 0.25, wDepth);
  float broken = texture2D(normalMap, vWXZ / 3.5 + uTime * 0.02).r;
  wFoam = clamp(edge * smoothstep(0.6, 0.95, wave) * smoothstep(0.42, 0.62, broken + edge * 0.15), 0.0, 0.85);
  // The wet line where the water meets the sand.
  wFoam = max(wFoam, (1.0 - smoothstep(0.0, 0.06, wDepth)) * 0.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.88, 0.86), wFoam);
  diffuseColor.a = max(diffuseColor.a, wFoam * 0.95);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.8, wFoam);',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `{
  // Two layers of ripples crossing, flattened with distance (they would only sparkle out there).
  vec3 n1 = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
  // (Turned against the first so their periods never line up into a grid.)
  vec3 n2 = texture2D(normalMap, mat2(0.8, -0.6, 0.6, 0.8) * vNormalMapUv * 0.37 + vec2(-uTime * 0.006, uTime * 0.009)).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(normalMap, mat2(-0.28, 0.96, -0.96, -0.28) * vNormalMapUv * 0.083 + vec2(uTime * 0.003, uTime * 0.002)).xyz * 2.0 - 1.0;
  vec3 mapN = normalize(vec3(n1.xy * 0.8 + n2.xy * 1.1 + n3.xy * 1.2, 1.0));
  float far = 1.0 - smoothstep(25.0, 260.0, length(vViewPosition));
  mapN.xy *= normalScale * (0.15 + 0.85 * far) * (1.0 - wFoam * 0.7);
  normal = normalize(tbn * mapN);
}`,
      );
  };
  m.customProgramCacheKey = () => 'water-v5';
  return m;
}

/** The sea round the island (out to the horizon) and the reservoir, with scrolling ripples. */
export function createWater(bed: WaterBed): Water {
  const normalMap = rippleNormals(128);
  const time = { value: 0 };
  const group = new THREE.Group();
  group.name = 'water';
  const sea = new THREE.Mesh(waterDisc(0, 0, WATER_LEVEL, 96, () => 40000, 24), waterMaterial(bed, WATER_LEVEL, normalMap, time, 0x06283a, 0x14807e));
  sea.name = 'sea';
  const R = RESERVOIR;
  const lake = new THREE.Mesh(
    waterDisc(R.x, R.z, R.y, 96, (a) => {
      // Out along the ray until a few metres past the shore.
      let d = 10;
      while (d < 800 && reservoirDistance(R.x + Math.cos(a) * d, R.z + Math.sin(a) * d) < 6) d += 2;
      return d;
    }),
    waterMaterial(bed, R.y, normalMap, time, 0x0f3038, 0x3c7a62),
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
      time.value = seconds;
      normalMap.offset.set(seconds * 0.011, seconds * 0.007);
    },
    isUnder(x, y, z) {
      if (y < WATER_LEVEL) return true;
      return y < R.y && reservoirDistance(x, z) < 4;
    },
  };
}
