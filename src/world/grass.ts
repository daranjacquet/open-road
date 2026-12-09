import * as THREE from 'three';
import type { Heightmap } from './heightmap';

/**
 * Grass in relief around the camera: tufts of blades on a grid that follows it, placed, coloured
 * and swayed on the GPU. Each tuft belongs to a world cell (it stays put as the camera moves) and
 * grows where the baked density says so; it stands on the terrain's own triangles. Two rings: fine
 * tufts near, sparser and simpler ones further out, both shrinking into the ground at their edge
 * (the terrain's grass shading carries on beyond).
 */
export interface Grass {
  group: THREE.Group;
  /** `press`: where the player's car stands (the grass lies flat under it). */
  update(seconds: number, camera: THREE.Camera, press: THREE.Vector3): void;
  dispose(): void;
}

interface Ring {
  /** Grid spacing (m) and tufts per side. */
  spacing: number;
  n: number;
  /** Blades per tuft and segments per blade. */
  blades: number;
  segments: number;
  /** Fade in from x to y (m), out from z to w. */
  range: [number, number, number, number];
  shadows: boolean;
}

const RINGS: Ring[] = [
  { spacing: 0.5, n: 88, blades: 6, segments: 3, range: [-1, 0, 15, 20.5], shadows: true },
  { spacing: 1.15, n: 100, blades: 4, segments: 1, range: [13, 19, 38, 55], shadows: false },
];

/** Blade height (m) for a full tuft on thick grass. */
const BLADE = 0.42;

function rng(seed: number): () => number {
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
 * One tuft: blades leaning out from a small clump, each a tapered strip (y already scaled by the
 * blade's own height, up to about 1.2). `aTip` runs 0 at the root to 1 at the tip.
 */
function tuftGeometry(ring: Ring, n: number, spacing: number, seed: number): THREE.InstancedBufferGeometry {
  const rnd = rng(seed);
  const pos: number[] = [];
  const tip: number[] = [];
  const idx: number[] = [];
  const spread = Math.min(0.28, spacing * 0.45);
  for (let b = 0; b < ring.blades; b++) {
    const a = rnd() * Math.PI * 2;
    const r = spread * Math.sqrt(rnd());
    const ox = Math.cos(a) * r;
    const oz = Math.sin(a) * r;
    const yaw = rnd() * Math.PI * 2;
    const h = 0.65 + 0.55 * rnd();
    // Far blades are wider: fewer of them cover the same ground.
    const w = (ring.segments > 1 ? 0.03 : 0.07) * (0.8 + 0.4 * rnd());
    const lean = (0.15 + 0.3 * rnd()) * h;
    const lx = Math.cos(a) * lean;
    const lz = Math.sin(a) * lean;
    const sx = Math.cos(yaw);
    const sz = Math.sin(yaw);
    const base = pos.length / 3;
    const s = ring.segments;
    for (let k = 0; k < s; k++) {
      const t = k / s;
      const half = w * (1 - t * 0.85);
      const bend = t * t;
      for (const side of [-1, 1]) {
        pos.push(ox + sx * half * side + lx * bend, t * h, oz + sz * half * side + lz * bend);
        tip.push(t);
      }
    }
    pos.push(ox + lx, h, oz + lz);
    tip.push(1);
    for (let k = 0; k < s - 1; k++) {
      const a0 = base + k * 2;
      idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
    }
    const last = base + (s - 1) * 2;
    idx.push(last, last + 1, base + s * 2);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aTip', new THREE.Float32BufferAttribute(tip, 1));
  g.setIndex(idx);
  const cells = new Float32Array(n * n * 2);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cells.set([i, j], (i * n + j) * 2);
  g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  g.instanceCount = n * n;
  return g;
}

const VERTEX_HEAD = /* glsl */ `
uniform highp sampler2D uHeight;
uniform sampler2D uGrass;
uniform sampler2D uMacro;
uniform float uCell;
uniform float uHalf;
uniform float uVerts;
uniform int uLast;
uniform vec2 uOrigin;
uniform float uSpacing;
uniform float uN;
uniform vec4 uRange;
uniform vec2 uCamDir;
uniform float uTime;
uniform vec2 uPress;
attribute vec2 aCell;
attribute float aTip;
varying vec3 vGrassCol;
float gH(int ix, int iz) { return texelFetch(uHeight, ivec2(clamp(iz, 0, uLast), clamp(ix, 0, uLast)), 0).r; }
float gHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}`;

const VERTEX_BODY = /* glsl */ `
vec3 gPos = vec3(0.0);
vec3 objectNormal = vec3(0.0, 1.0, 0.0);
vGrassCol = vec3(0.0);
{
  vec2 cell = uOrigin + aCell - floor(uN * 0.5);
  vec2 root = (cell + vec2(gHash(cell), gHash(cell + 71.7))) * uSpacing;
  vec2 toR = root - cameraPosition.xz;
  float d = length(toR);
  float k = smoothstep(uRange.x, uRange.y, d) * (1.0 - smoothstep(uRange.z, uRange.w, d));
  // Behind the camera (beyond the car's own length): nothing to draw.
  bool seen = d < 4.0 || dot(toR, uCamDir) > -0.25 * d;
  if (k > 0.0 && seen) {
    float gx = clamp((root.x + uHalf) / uCell, 0.0, float(uLast) - 0.001);
    float gz = clamp((root.y + uHalf) / uCell, 0.0, float(uLast) - 0.001);
    float dens = texture2D(uGrass, vec2(gz + 0.5, gx + 0.5) / uVerts).r;
    float pick = gHash(cell + 13.1);
    if (pick < dens) {
      int ix = int(gx);
      int iz = int(gz);
      float fx = gx - float(ix);
      float fz = gz - float(iz);
      float h00 = gH(ix, iz);
      float h10 = gH(ix + 1, iz);
      float h01 = gH(ix, iz + 1);
      float h11 = gH(ix + 1, iz + 1);
      // The terrain's own triangles (split from (x1, z0) to (x0, z1)), as the collider.
      float y = fx + fz <= 1.0 ? h00 + (h10 - h00) * fx + (h01 - h00) * fz : h11 + (h01 - h11) * (1.0 - fx) + (h10 - h11) * (1.0 - fz);
      vec3 n = normalize(vec3(-(h10 - h00 + h11 - h01) * 0.5, uCell, -(h01 - h00 + h11 - h10) * 0.5));
      float size = ${BLADE.toFixed(2)} * k * mix(0.45, 1.0, dens) * (0.7 + 0.6 * gHash(cell + 5.3));
      // Flattened under the car, pushed out from it around.
      float under = 1.0 - smoothstep(1.6, 2.8, distance(root, uPress));
      size *= 1.0 - 0.75 * under;
      float yaw = gHash(cell + 3.7) * 6.2832;
      float c = cos(yaw);
      float s = sin(yaw);
      vec2 p = vec2(c * position.x - s * position.z, s * position.x + c * position.z);
      // Wind: a slow sway in gusts that sweep across the field, bending each blade from its root.
      float gust = 0.5 + 0.5 * sin(uTime * 0.9 - dot(root, vec2(0.045, 0.03)));
      float sway = sin(uTime * 2.3 + root.x * 0.7 + root.y * 0.5) * 0.35 + gust * 0.8;
      vec2 away = normalize(root - uPress + 1e-4);
      vec2 bend = (vec2(0.85, 0.53) * sway * (1.0 - under) + away * under * 2.0) * aTip * aTip * size * 0.5;
      gPos = vec3(root.x + p.x + bend.x, y - 0.03 + position.y * size, root.y + p.y + bend.y);
      objectNormal = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.35));
      // The terrain's grass colour at the root, darker down in the tuft, lighter and drier at the tips.
      vec2 macro = textureLod(uMacro, root / 310.0, 0.0).rg;
      vec3 col = mix(vec3(0.115, 0.2, 0.06), vec3(0.24, 0.29, 0.09), macro.r) * (0.85 + 0.3 * macro.g);
      float dry = step(0.9, gHash(cell + 29.9)) + 0.4 * smoothstep(0.6, 0.85, macro.g);
      col = mix(col, vec3(0.3, 0.28, 0.13), clamp(dry, 0.0, 1.0) * 0.6);
      vGrassCol = col * mix(0.5, 1.05, aTip) * (0.85 + 0.3 * gHash(cell + 41.0));
    }
  }
}`;

export function createGrass(hm: Heightmap, density: Uint8Array, heights: THREE.DataTexture, macro: THREE.DataTexture): Grass {
  const group = new THREE.Group();
  group.name = 'grass';
  const tex = new THREE.DataTexture(density, hm.verts, hm.verts, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  const time = { value: 0 };
  const camDir = { value: new THREE.Vector2(0, 1) };
  const press = { value: new THREE.Vector2(1e6, 1e6) };
  const rings = RINGS.map((ring, r) => {
    const origin = { value: new THREE.Vector2() };
    const uniforms = {
      uHeight: { value: heights },
      uGrass: { value: tex },
      uMacro: { value: macro },
      uCell: { value: hm.cell },
      uHalf: { value: hm.half },
      uVerts: { value: hm.verts },
      uLast: { value: hm.verts - 1 },
      uOrigin: origin,
      uSpacing: { value: ring.spacing },
      uN: { value: ring.n },
      uRange: { value: new THREE.Vector4(...ring.range) },
      uCamDir: camDir,
      uTime: time,
      uPress: press,
    };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    mat.name = `grass-${r}`;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
        .replace('#include <beginnormal_vertex>', VERTEX_BODY)
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol;')
        .replace('#include <map_fragment>', 'diffuseColor.rgb *= vGrassCol;');
    };
    mat.customProgramCacheKey = () => 'grass-v2';
    const geo = tuftGeometry(ring, ring.n, ring.spacing, 4021 + r * 17);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = ring.shadows;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.name = `grass-${r}`;
    group.add(mesh);
    return { ring, origin, mesh, mat, geo };
  });
  const dir = new THREE.Vector3();
  return {
    group,
    update(seconds, camera, car) {
      time.value = seconds;
      press.value.set(car.x, car.z);
      camera.getWorldDirection(dir);
      const l = Math.hypot(dir.x, dir.z);
      if (l > 1e-3) camDir.value.set(dir.x / l, dir.z / l);
      const p = camera.position;
      for (const r of rings) r.origin.value.set(Math.floor(p.x / r.ring.spacing), Math.floor(p.z / r.ring.spacing));
    },
    dispose() {
      tex.dispose();
      for (const r of rings) {
        r.geo.dispose();
        r.mat.dispose();
      }
    },
  };
}
