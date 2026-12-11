import * as THREE from 'three';
import { glowAtNight } from '../render/glow';
import { photo } from '../render/photo';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import type { Heightmap } from './heightmap';
import { ISLAND, junctionSurface, ROAD_SINK, surfaceOf, type RoadLine, type SurfaceY } from './roadline';
import { DIRT, type SurfaceMap } from './surface';
import { GROUND_SAMPLE_GLSL, groundDetail } from './groundtex';
import { buildBarriers, rangesWhere, type BarrierRun } from './barriers';
import { isCityStreet, WALK } from './cityplan';
import { Furniture, local } from './furniture';
import { modelParts } from '../render/models';
import { buildSuspension, suspensionMaterials, suspensionOf, type SuspensionMaterials } from './suspension';

/** Gravel verge on each side of the asphalt (m). */
const SHOULDER = 1.3;
/** Samples per mesh piece (about 240 m): pieces are culled on their own. */
const PIECE = 120;
/** Ribbon pieces are merged per square this size (m) and per material. */
const RIBBON_CELL = 500;
/** Texture period along the road (m): one centre dash and its gap. */
const PERIOD = 12;

function roadTexture(painted: boolean): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  // Across: 1.3 m gravel | 8 m asphalt | 1.3 m gravel = 10.6 m over 256 px.
  const total = 8 + 2 * SHOULDER;
  const px = (m: number): number => Math.round((m / total) * w);
  const s0 = px(SHOULDER);
  const s1 = w - s0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gravel = x < s0 || x >= s1;
      const n = Math.random();
      let r: number;
      let gg: number;
      let b: number;
      if (gravel) {
        const v = 92 + n * 60;
        r = v * 1.05;
        gg = v * 0.95;
        b = v * 0.8;
      } else {
        const v = 78 + n * 26 + (Math.random() < 0.02 ? 30 : 0);
        r = gg = v;
        b = v * 1.04;
      }
      const o = (y * w + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = gg;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (painted) {
    g.fillStyle = 'rgba(236, 234, 222, 0.92)';
    const line = Math.max(3, px(0.15));
    g.fillRect(s0 + px(0.25), 0, line, h);
    g.fillRect(s1 - px(0.25) - line, 0, line, h);
    // Centre dash: 4 m painted, 8 m gap.
    g.fillRect(w / 2 - line / 2, 0, line, (h * 4) / PERIOD);
    // Wear: darker tyre tracks.
    g.fillStyle = 'rgba(0, 0, 0, 0.07)';
    for (const m of [1.2, 2.8]) {
      g.fillRect(s0 + px(m), 0, px(0.7), h);
      g.fillRect(s1 - px(m) - px(0.7), 0, px(0.7), h);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}

/** Width of a highway's asphalt (m): two carriageways and the central reserve. */
export const HIGHWAY_WIDTH = 24;
/**
 * Highway cross-section, from the centre line outwards (m): central reserve to 1.5 (its barrier
 * on the centre line), inner strip to 2.5, lanes 2.5-6 and 6-9.5, hard shoulder 9.5-12.
 */
export const HIGHWAY = { reserve: 1.5, inner: 2.5, lane: 3.5, shoulder: 9.5 };

/** Highway asphalt: darker, smoother, a solid line at each carriageway's edges, dashed lanes. */
function highwayTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  const total = HIGHWAY_WIDTH + 2 * SHOULDER;
  const px = (m: number): number => Math.round((m / total) * w);
  // Offset from the centre line (m) of a column.
  const offAt = (x: number): number => Math.abs(((x + 0.5) / w) * total - total / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = offAt(x);
      const n = Math.random();
      let r: number;
      let gg: number;
      let b: number;
      if (off > HIGHWAY_WIDTH / 2) {
        const v = 92 + n * 60;
        r = v * 1.05;
        gg = v * 0.95;
        b = v * 0.8;
      } else {
        // The central reserve is an older, coarser asphalt (the barrier on it stands out pale),
        // the carriageways a darker, finer one.
        const reserve = off < HIGHWAY.reserve;
        const v = (reserve ? 58 : 66) + n * (reserve ? 34 : 20) + (Math.random() < 0.015 ? 26 : 0);
        r = v * (reserve ? 1.03 : 1);
        gg = v;
        b = v * (reserve ? 0.95 : 1.05);
      }
      const o = (y * w + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = gg;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // Tyre tracks: darker and polished in the middle of each lane.
  g.fillStyle = 'rgba(0, 0, 0, 0.09)';
  for (const side of [-1, 1]) {
    for (const lane of [0, 1]) {
      const mid = HIGHWAY.inner + HIGHWAY.lane * (lane + 0.5);
      for (const k of [-0.85, 0.85]) {
        const at = total / 2 + side * (mid + k);
        g.fillRect(px(at - 0.35), 0, px(0.7), h);
      }
    }
  }
  g.fillStyle = 'rgba(240, 238, 228, 0.95)';
  const line = (at: number, width: number, dash?: number): void => {
    for (const side of [-1, 1]) {
      const x = px(total / 2 + side * at - width / 2);
      const lw = Math.max(2, px(width));
      // Dashes: `dash` m painted out of PERIOD.
      g.fillRect(x, 0, lw, dash ? (h * dash) / PERIOD : h);
    }
  };
  line(HIGHWAY.inner, 0.2);
  line(HIGHWAY.inner + HIGHWAY.lane, 0.15, 3);
  line(HIGHWAY.shoulder, 0.25);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}

export interface RoadMaterials {
  asphalt: THREE.MeshStandardMaterial;
  /** Asphalt without markings (aprons, access lanes). */
  plain: THREE.MeshStandardMaterial;
  gravel: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  rail: THREE.MeshStandardMaterial;
  /** Two-carriageway asphalt and markings. */
  highway: THREE.MeshStandardMaterial;
  /** City streets: asphalt with pavements (a kerb and slabs) instead of verges. */
  street: THREE.MeshStandardMaterial;
  /** An old town's streets: stone setts from wall to wall. */
  setts: THREE.MeshStandardMaterial;
  /** Guard rail posts, and the concrete safety barrier. */
  post: THREE.MeshStandardMaterial;
  barrier: THREE.MeshStandardMaterial;
  /** A street lamp's glowing head (sodium orange). */
  lamp: THREE.MeshStandardMaterial;
}

/**
 * Dirt road: the ground's dirt detail in world space (the same grain and pebbles as the terrain's
 * dirt), two compacted wheel tracks either side of a looser crown, and edges that fade into grass.
 * Each vertex carries `aRoad` = (offset from the centre line, half width), in metres.
 */
function dirtRoadMaterial(): THREE.MeshStandardMaterial {
  const ground = groundDetail();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  mat.name = 'dirt-road';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uGround'] = { value: ground.shade };
    shader.uniforms['uGroundSlope'] = { value: ground.slope };
    shader.uniforms['uGroundPatch'] = { value: ground.patch };
    shader.uniforms['uWet'] = ROAD_WET;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRoad;\nvarying vec3 vGW;\nvarying vec2 vRoad;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoad = aRoad;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uGround;
uniform sampler2D uGroundSlope;
uniform sampler2D uGroundPatch;
varying vec3 vGW;
varying vec2 vRoad;
vec3 gDetailN = vec3(0.0);`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `{
  vec2 w = vGW.xz;
  float gDist = distance(vGW, cameraPosition);
  ${GROUND_SAMPLE_GLSL}
  float gD = gShade.g;
  // Wheel tracks wander a little along the road.
  float o = abs(vRoad.x + 0.12 * sin(w.x * 0.31 + w.y * 0.27));
  float track = exp(-pow((o - 0.85) / 0.3, 2.0));
  float crown = exp(-pow(o / 0.4, 2.0));
  float verge = smoothstep(vRoad.y - 0.2, vRoad.y + 1.1, o);
  vec3 col = vec3(0.2, 0.135, 0.08) * (0.5 + 1.0 * mix(gD, 0.5, 0.45 * track)) * (0.9 + 0.2 * gShade.b);
  // Tracks packed lighter, a looser crown, damp darker patches.
  col *= (1.0 + 0.16 * track - 0.08 * crown) * (0.78 + 0.44 * gPatch.r);
  // Loose edges: darker dirt with tufts of grass coming through.
  vec3 tuft = vec3(0.14, 0.21, 0.07) * (0.6 + 0.8 * gShade.r);
  float grassy = clamp(verge * 1.3 + crown * 0.35, 0.0, 1.0) * smoothstep(0.42, 0.62, gShade.r);
  col = mix(col * (1.0 - 0.15 * verge), tuft, grassy);
  diffuseColor.rgb *= col;
  vec2 gs = mix(gSlope.zw * (1.0 - 0.55 * track), gSlope.xy, grassy);
  gDetailN = vec3(-gs.x, 0.0, -gs.y);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = normalize(normal + (viewMatrix * vec4(gDetailN, 0.0)).xyz);`,
      );
  };
  mat.customProgramCacheKey = () => 'dirt-road-v1';
  mat.userData.textures = [ground.shade, ground.slope, ground.patch];
  return mat;
}

/**
 * Asphalt in world space over its painted texture: the aggregate's grain up close (the ground's
 * millimetre detail), a patchwork of older, paler and newer, darker surfacing and the odd repair
 * further out, a rougher or more polished finish to match, and verges of packed gravel and dust
 * that go to grass at their outer edge, so the road runs into the land rather than lying on it.
 * Each vertex carries `aRoad` = (offset from the centre line, half width), in metres.
 */
/** How wet the roads are (0..1): darker, and glossy where water lies. Set by the weather. */
export const ROAD_WET = { value: 0 };

function asphaltDetail(mat: THREE.MeshStandardMaterial, key: string, urban = false, setts = false, surfaceId = 'asphalt_02', scale = 3.2): THREE.MeshStandardMaterial {
  const ground = groundDetail();
  // The surface's photo (Poly Haven, CC0) in world space: its grain and stones, and their relief.
  const surfacePhoto = photo(surfaceId, 'diff');
  const surfaceNormal = photo(surfaceId, 'nor');
  mat.name = key;
  if (urban) mat.defines = { URBAN: '' };
  if (setts) mat.defines = { SETTS: '' };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uGround'] = { value: ground.shade };
    shader.uniforms['uGroundSlope'] = { value: ground.slope };
    shader.uniforms['uGroundPatch'] = { value: ground.patch };
    shader.uniforms['uWet'] = ROAD_WET;
    shader.uniforms['uPhoto'] = { value: surfacePhoto };
    shader.uniforms['uPhotoN'] = { value: surfaceNormal };
    shader.uniforms['uPhotoScale'] = { value: scale };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRoad;\nvarying vec3 vGW;\nvarying vec2 vRoad;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoad = aRoad;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uGround;
uniform sampler2D uGroundSlope;
uniform sampler2D uGroundPatch;
uniform float uWet;
uniform sampler2D uPhoto;
uniform sampler2D uPhotoN;
uniform float uPhotoScale;
varying vec3 vGW;
varying vec2 vRoad;
vec3 gDetailN = vec3(0.0);
float aRough = 1.0;`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
{
  vec2 w = vGW.xz;
  float gDist = distance(vGW, cameraPosition);
  ${GROUND_SAMPLE_GLSL}
  float o = abs(vRoad.x);
  // Pieces without the attribute (junction patches) are all asphalt.
  float onRoad = vRoad.y < 0.5 ? 1.0 : 1.0 - smoothstep(vRoad.y - 0.05, vRoad.y + 0.3, o);
  // Paint keeps its colour (a little grain shows through).
  float paint = smoothstep(0.42, 0.58, dot(diffuseColor.rgb, vec3(0.3333)));
  float grain = (gShade.g - 0.5) * 0.42 + (gShade.b - 0.5) * 0.18;
  // Surfacing laid at different times: paler, older stretches and darker, newer ones, and
  // repairs (sharper-edged dark patches) here and there.
  float age = smoothstep(0.3, 0.7, gPatch.r);
  vec2 rp = texture2D(uGroundPatch, w / 41.0 + vec2(0.37, 0.11)).rg;
  float repair = smoothstep(0.8, 0.83, rp.g) * (1.0 - paint);
  float tone = (1.0 + grain * (1.0 - 0.7 * paint)) * mix(0.9, 1.12, age) * (1.0 - 0.2 * repair);
  vec3 asphalt = diffuseColor.rgb * tone * mix(vec3(1.0), vec3(1.03, 1.0, 0.95), age);
  // Verge: packed gravel and dust by the asphalt, grass coming through further out.
  vec3 dust = vec3(0.24, 0.2, 0.15) * (0.62 + 0.7 * gShade.g) * (0.85 + 0.3 * gPatch.g);
  vec3 tuft = vec3(0.13, 0.2, 0.07) * (0.6 + 0.8 * gShade.r);
  float out_ = clamp((o - vRoad.y) / ${SHOULDER.toFixed(2)}, 0.0, 1.0);
  float grassy = smoothstep(0.25, 0.85, out_ + 0.35 * (gShade.r - 0.5) + 0.3 * (gPatch.g - 0.5));
  vec3 verge = mix(dust, tuft, grassy);
#ifdef URBAN
  // A pavement: a pale granite kerb along the asphalt, then concrete slabs (1.2 m) to the edge.
  float kerb = 1.0 - smoothstep(0.2, 0.26, o - vRoad.y);
  vec2 sl = abs(fract(w / 1.2 + 0.5) - 0.5);
  float joint = 1.0 - smoothstep(0.012, 0.03, min(sl.x, sl.y));
  vec3 slab = vec3(0.5, 0.49, 0.46) * (0.86 + 0.28 * gShade.g) * (0.9 + 0.2 * gPatch.g) * (1.0 - 0.3 * joint);
  verge = mix(slab, vec3(0.64, 0.63, 0.6) * (0.9 + 0.2 * gShade.g), kerb);
  grassy = 0.0;
#endif
  // The photo's grain: the painted texture keeps its tone and markings, the photo adds its detail
  // (relative to its mean, so the road keeps the painted brightness).
  vec3 ph = texture2D(uPhoto, w / uPhotoScale).rgb;
  vec2 phN = texture2D(uPhotoN, w / uPhotoScale).xy * 2.0 - 1.0;
#ifdef SETTS
  // Old town setts: the photo as it is, stones right up to the walls.
  asphalt = ph * (0.9 + 0.2 * gPatch.g);
  onRoad = 1.0;
  paint = 0.0;
#else
  asphalt *= mix(1.0, dot(ph, vec3(0.3333)) * 3.4, (1.0 - paint) * 0.7);
#endif
  diffuseColor.rgb = mix(verge, asphalt, onRoad);
  // Older asphalt is rougher and greyer, newer and repaired darker and closer; paint is smooth.
  aRough = mix(1.0, mix(0.88 + 0.12 * age, 0.82, paint), onRoad);
  // Rain: darker, and glossy (puddles in the hollows where the patches say so).
  float puddle = smoothstep(0.55, 0.75, gPatch.r) * uWet;
  diffuseColor.rgb *= 1.0 - 0.38 * uWet - 0.12 * puddle;
  aRough *= 1.0 - 0.55 * uWet - 0.35 * puddle;
  vec2 gs = mix(mix(gSlope.zw * 0.5, gSlope.xy, grassy), phN * (1.0 - paint) * 0.6, onRoad);
  gDetailN = vec3(-gs.x, 0.0, -gs.y);
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * aRough, 0.0, 1.0);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = normalize(normal + (viewMatrix * vec4(gDetailN, 0.0)).xyz);`,
      );
  };
  mat.customProgramCacheKey = () => `asphalt-detail-v3-${key}`;
  mat.userData.textures = [ground.shade, ground.slope, ground.patch];
  return mat;
}

export function roadMaterials(): RoadMaterials {
  const m = {
    asphalt: asphaltDetail(new THREE.MeshStandardMaterial({ map: roadTexture(true), roughness: 0.9 }), 'asphalt'),
    plain: asphaltDetail(new THREE.MeshStandardMaterial({ map: roadTexture(false), roughness: 0.9 }), 'plain'),
    gravel: dirtRoadMaterial(),
    concrete: new THREE.MeshStandardMaterial({ color: 0xa3a19b, roughness: 0.9 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xc4c9ce, roughness: 0.32, metalness: 0.75, side: THREE.DoubleSide }),
    highway: asphaltDetail(new THREE.MeshStandardMaterial({ map: highwayTexture(), roughness: 0.82 }), 'highway', false, false, 'asphalt_06', 3.5),
    street: asphaltDetail(new THREE.MeshStandardMaterial({ map: roadTexture(true), roughness: 0.9 }), 'street', true),
    setts: asphaltDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), 'setts', false, true, 'cobblestone_floor_08', 2.2),
    post: new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.5, metalness: 0.6 }),
    barrier: new THREE.MeshStandardMaterial({ color: 0xd6d2c6, roughness: 0.75, vertexColors: true }),
    lamp: glowAtNight(new THREE.MeshStandardMaterial({ color: 0x3a3226, emissive: 0xffb050, emissiveIntensity: 1.6, roughness: 0.4 }), 0.4, 24),
  };
  // Seen from underneath (a ditch, under an embankment's edge), a road is solid, never a window.
  for (const k of ['asphalt', 'plain', 'gravel', 'highway', 'street', 'setts'] as const) m[k].side = THREE.DoubleSide;
  return m;
}

const _l = new THREE.Vector3();
const _t = new THREE.Vector3();
const _n = new THREE.Vector3();

/** Per sample, how far left (and right, negative) a road's cross-section may reach. */
interface Clip {
  left: Float32Array;
  right: Float32Array;
}

/**
 * A road forking off another at a slant (`merge`) runs along beside it: where the two overlap,
 * its ribbon stops at the other road's asphalt edge (its lines, verge and skirt would show on
 * that asphalt), and closes to nothing where it lies wholly on it.
 */
function mergeClip(road: RoadLine, before: RoadLine[]): Clip | undefined {
  if (!(road.def.merge || road.def.edge) || road.closed) return undefined;
  const last = road.n - 1;
  const ends = road.def.edge ? [0, last] : [last];
  const hw = road.def.width / 2;
  const host = before.find((o) => o.nearest(road.x[ends[0]!]!, road.z[ends[0]!]!).dist < o.def.width / 2 + hw + 1);
  if (!host) return undefined;
  const left = new Float32Array(road.n).fill(Infinity);
  const right = new Float32Array(road.n).fill(-Infinity);
  const hostHw = host.def.width / 2;
  const reach = hostHw + hw + SHOULDER + 1;
  const apart = (a: number, b: number): number => {
    const d = Math.abs(a - b);
    return host.closed ? Math.min(d, host.n - d) : d;
  };
  for (const e of ends) {
    const end = host.nearest(road.x[e]!, road.z[e]!);
    if (end.dist > hostHw + hw + 1) continue;
    const step = e === 0 ? 1 : -1;
    for (let i = e; i >= 0 && i <= last; i += step) {
      const q = host.nearest(road.x[i]!, road.z[i]!);
      // The same stretch of the other road, while the two are still close.
      if (apart(q.i, end.i) * host.ds > Math.abs(i - e) * road.ds + 40 || q.dist > reach + 30) break;
      if (q.dist > reach) continue;
      const side = (host.x[q.i]! - road.x[i]!) * road.leftX(i) + (host.z[q.i]! - road.z[i]!) * road.leftZ(i);
      if (side > 0) left[i] = side - hostHw;
      else right[i] = side + hostHw;
    }
  }
  return { left, right };
}

/**
 * Per sample of a highway, the sides (1 its left, 2 its right) where a slip road runs right
 * alongside it (its deceleration or acceleration lane and taper, see worldgen's `interchange`).
 */
function slipSides(highway: RoadLine, later: RoadLine[]): Uint8Array {
  const out = new Uint8Array(highway.n);
  const hw = highway.def.width / 2;
  for (const o of later) {
    if (!o.def.edge) continue;
    const reach = hw + o.def.width / 2 + 0.6;
    for (let i = 0; i < o.n; i++) {
      const q = highway.nearest(o.x[i]!, o.z[i]!);
      if (q.dist > reach) continue;
      const side = (o.x[i]! - highway.x[q.i]!) * highway.leftX(q.i) + (o.z[i]! - highway.z[q.i]!) * highway.leftZ(q.i) > 0 ? 1 : 2;
      for (let k = -1; k <= 1; k++) out[highway.wrap(q.i + k)] |= side;
    }
  }
  return out;
}

/** Visible ribbon of samples [a, b] (b may run past the last sample of a loop): verges, asphalt,
 * and skirts down to the ground. */
function pieceGeometry(road: RoadLine, a: number, b: number, surfaceY: SurfaceY, folded?: Uint8Array, clip?: Clip, dirt = false, slips?: Uint8Array): THREE.BufferGeometry {
  const hw = road.def.width / 2;
  // City streets: a pavement up to the building fronts instead of a verge.
  const shoulder = isCityStreet(road.def.id) ? WALK - 0.3 : SHOULDER;
  const total = road.def.width + 2 * shoulder;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const rd: number[] = [];
  const idx: number[] = [];
  const ds = road.ds;
  // A dirt track's loose edges go down under the ground, which banks up a little beside it
  // (carveRoads): worn into the ground, not lying on it.
  const edgeDy = dirt ? -ROAD_SINK - 0.1 : -ROAD_SINK + 0.02;
  // Cross-section, left to right: outer verge (sunk), asphalt edge, asphalt edge, outer verge. A
  // highway's also has columns just inside its edge lines, to leave a line out where a slip lane
  // runs alongside.
  const u = (off: number): number => (hw + shoulder - off) / total;
  // (Twice at the inside of a highway's edge line: the strip outside it may take other texture
  // coordinates, `plain`, the hard shoulder's asphalt beyond the line, where a slip lane runs.)
  const line = HIGHWAY.shoulder - 0.3;
  const beyond = (o: number): number => u(Math.sign(o) * (line + 0.6));
  const cols: { off: number; dy: number; u: number; plain?: number }[] = [
    { off: hw + shoulder, dy: edgeDy, u: 0 },
    { off: hw, dy: 0, u: u(hw), plain: slips ? u(hw - 0.2) : undefined },
    ...(slips
      ? [
          { off: line, dy: 0, u: u(line), plain: beyond(line) },
          { off: line, dy: 0, u: u(line) },
          { off: -line, dy: 0, u: u(-line) },
          { off: -line, dy: 0, u: u(-line), plain: beyond(-line) },
        ]
      : []),
    { off: -hw, dy: 0, u: u(-hw), plain: slips ? u(-hw + 0.2) : undefined },
    { off: -hw - shoulder, dy: edgeDy, u: 1 },
  ];
  const last = cols.length - 1;
  const per = cols.length + 4; // + skirt top and bottom on each side
  for (let s = a; s <= b; s++) {
    const i = road.wrap(s);
    const lx = road.leftX(i);
    const lz = road.leftZ(i);
    _t.set(road.tx[i]!, road.slope(i), road.tz[i]!).normalize();
    _l.set(lx, 0, lz);
    _n.crossVectors(_t, _l).normalize();
    const v = (s * ds) / PERIOD;
    // On the road it runs into, no verge and no skirt: they would show on that road's asphalt.
    const fold = !!folded?.[i];
    // A slip lane alongside (highway, per side): the asphalt runs on into it, no verge between
    // them and no edge line, plain asphalt from the lanes out.
    const slip = (off: number): boolean => !!slips && (slips[i]! & (off > 0 ? 1 : 2)) !== 0;
    // Beside the road it forks from, the cross-section stops at that road's asphalt edge.
    const cut = (off: number): number => (clip ? Math.max(Math.min(off, clip.left[i]!), clip.right[i]!) : off);
    for (const c of cols) {
      const open = slip(c.off) && Math.abs(c.off) > hw;
      const want = fold || open ? Math.sign(c.off) * hw : c.off;
      const off = cut(want);
      const dy = fold ? -0.005 : off !== want || open ? 0 : c.dy;
      pos.push(road.x[i]! + lx * off, surfaceY(i, Math.max(-hw, Math.min(hw, off))) + dy, road.z[i]! + lz * off);
      nor.push(_n.x, _n.y, _n.z);
      // Mapped by where the point really lies across the road: cut short, it loses its edge line
      // rather than squeezing the lines together.
      uv.push(c.plain !== undefined && slip(c.off) ? c.plain : off === want ? c.u : u(off), v);
      rd.push(off === want ? c.off : off, hw);
    }
    // Skirts hang 1.6 m below the outer verges, into the ground: no gap at the edge, nothing to
    // see through under the road from a ditch or the foot of an embankment.
    for (const [c, side] of [
      [cols[0]!, 1],
      [cols[last]!, -1],
    ] as const) {
      const open = slip(c.off);
      const want = fold || open ? Math.sign(c.off) * hw : c.off;
      const off = cut(want);
      const flat = fold || open || off !== want;
      const sx = road.x[i]! + lx * off;
      const sz = road.z[i]! + lz * off;
      const y = surfaceY(i, Math.max(-hw, Math.min(hw, off))) + (fold ? -0.005 : off !== want || open ? 0 : c.dy);
      pos.push(sx, y, sz, sx, flat ? y : y - 1.6, sz);
      nor.push(lx * side, 0, lz * side, lx * side, 0, lz * side);
      uv.push(c.u, v, c.u, v);
      rd.push(c.off, hw, c.off, hw);
    }
  }
  for (let i = 0; i < b - a; i++) {
    const p = i * per;
    const q = (i + 1) * per;
    for (let c = 0; c < cols.length - 1; c++) idx.push(p + c, p + c + 1, q + c, p + c + 1, q + c + 1, q + c);
    // Left skirt faces left, right skirt faces right.
    const k = cols.length;
    idx.push(p + k, q + k, p + k + 1, q + k, q + k + 1, p + k + 1);
    idx.push(p + k + 2, p + k + 3, q + k + 2, q + k + 2, p + k + 3, q + k + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aRoad', new THREE.Float32BufferAttribute(rd, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * Collision surface of samples [a, b], oriented upwards: the asphalt and its shoulders, as drawn
 * (a wheel on the verge stands on the verge, never drops through to the ground under it).
 */
function pieceCollider(physics: Physics, body: RAPIER.RigidBody, road: RoadLine, a: number, b: number, surfaceY: SurfaceY, clip?: Clip): RAPIER.Collider {
  const { RAPIER, world } = physics;
  const hw = road.def.width / 2;
  const cols = [
    { off: hw + SHOULDER, dy: -ROAD_SINK + 0.02 },
    { off: hw, dy: 0 },
    { off: -hw, dy: 0 },
    { off: -hw - SHOULDER, dy: -ROAD_SINK + 0.02 },
  ];
  const per = cols.length;
  const v = new Float32Array((b - a + 1) * per * 3);
  for (let s = a; s <= b; s++) {
    const i = road.wrap(s);
    let o = (s - a) * per * 3;
    for (const c of cols) {
      // As drawn: beside the road it forks from, it stops at that road's asphalt edge (a slip
      // road's taper adds no step on the highway's lane).
      const off = clip ? Math.max(Math.min(c.off, clip.left[i]!), clip.right[i]!) : c.off;
      v[o++] = road.x[i]! + road.leftX(i) * off;
      v[o++] = surfaceY(i, Math.sign(off) * Math.min(Math.abs(off), hw)) + (off === c.off ? c.dy : 0);
      v[o++] = road.z[i]! + road.leftZ(i) * off;
    }
  }
  const idx = new Uint32Array((b - a) * (per - 1) * 6);
  let o = 0;
  // A strip cut to nothing at both ends gives no triangles (they would have no area).
  const gone = (k: number): boolean => Math.hypot(v[k * 3]! - v[(k + 1) * 3]!, v[k * 3 + 2]! - v[(k + 1) * 3 + 2]!) < 0.01;
  // (Never all of it: a piece wholly on the other road keeps its degenerate strips.)
  const keepAll = Array.from({ length: (b - a) * (per - 1) }, (_, k) => Math.floor(k / (per - 1)) * per + (k % (per - 1))).every((k) => gone(k) && gone(k + per));
  for (let i = 0; i < b - a; i++) {
    const p = i * per;
    const q = p + per;
    for (let c = 0; c < per - 1; c++) {
      if (!keepAll && gone(p + c) && gone(q + c)) continue;
      idx.set([p + c, p + c + 1, q + c, p + c + 1, q + c + 1, q + c], o);
      o += 6;
    }
  }
  return world.createCollider(
    RAPIER.ColliderDesc.trimesh(v, idx.subarray(0, o), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(1).setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
    body,
  );
}

export interface BuiltRoads {
  group: THREE.Group;
  /** Guard rail and bridge segment count (stats). */
  rails: number;
  /** Street lamps: where their light hangs (for night lighting). */
  lamps: Lamp[];
  /** The lamp posts, which a car knocks over (synced by the map). */
  furniture: Furniture;
}

/**
 * Meshes and colliders for the country roads: ribbons with verges, trimesh driving surfaces,
 * bridges (deck, pillars) where the road crosses a gap, guard rails where the ground drops away.
 */
export function buildRoads(physics: Physics, roads: RoadLine[], hm: Heightmap, surface: SurfaceMap, mats: RoadMaterials): BuiltRoads {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'roads';
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const barriers: BarrierRun[] = [];
  const lamps: Lamp[] = [];
  const lanterns: Lantern[] = [];
  const pillars: THREE.Matrix4[] = [];
  const decks: THREE.BufferGeometry[] = [];
  const walls: number[] = [];
  let suspMats: SuspensionMaterials | undefined;

  // Where roads meet: the ends of every open road (they start or stop on another one, or in a
  // flat asphalt area).
  const junctions: [number, number][] = [];
  for (const road of roads) if (!road.closed) junctions.push([road.x[0]!, road.z[0]!], [road.x[road.n - 1]!, road.z[road.n - 1]!]);
  for (const road of roads) for (const c of road.crossings) junctions.push([road.x[c.i]!, road.z[c.i]!]);
  const surfaces: SurfaceY[] = [];

  // Ribbons, merged per square and per material once all are built (few draw calls, still culled).
  const pieces: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
  for (let r = 0; r < roads.length; r++) {
    const road = roads[r]!;
    const ds = road.ds;
    const before = roads.filter((_, k) => k < r);
    const surfaceY = junctionSurface(road, before);
    surfaces.push(surfaceY);
    // Its samples on an earlier road's asphalt or verge, where it starts or ends on that road.
    const folded = new Uint8Array(road.n);
    if (!road.closed) {
      for (const end of [0, road.n - 1]) {
        const main = before.find((o) => o.nearest(road.x[end]!, road.z[end]!).dist < 1);
        if (!main) continue;
        const reach = Math.ceil((main.def.width / 2 + SHOULDER + 2) / road.ds);
        for (let k = 0; k <= reach; k++) {
          const i = end === 0 ? k : road.n - 1 - k;
          if (i < 0 || i >= road.n) break;
          if (main.nearest(road.x[i]!, road.z[i]!).dist < main.def.width / 2 + SHOULDER) folded[i] = 1;
        }
      }
    }
    // And across an earlier road it crosses on the level.
    for (const c of road.crossings) {
      const o = c.other;
      const reach = Math.ceil((o.def.width / 2 + SHOULDER + 4) / road.ds);
      for (let i = Math.max(0, c.i - reach); i <= Math.min(road.n - 1, c.i + reach); i++) {
        if (o.nearest(road.x[i]!, road.z[i]!).dist < o.def.width / 2 + SHOULDER) folded[i] = 1;
      }
    }
    const clip = mergeClip(road, before);
    const highway = (road.def.lanes ?? 1) >= 2;
    const slips = highway ? slipSides(road, roads.slice(r + 1)) : undefined;
    // A loop's last piece runs back to its first sample. Pieces also break where the surface
    // changes (mixed asphalt and gravel roads).
    const last = road.closed ? road.n : road.n - 1;
    let a = 0;
    while (a < last) {
      const kind = surfaceOf(road, road.wrap(a));
      let b = Math.min(last, a + PIECE);
      for (let k = a + 1; k <= b; k++) {
        if (surfaceOf(road, road.wrap(k)) !== kind) {
          b = k;
          break;
        }
      }
      const gravel = kind === 'gravel';
      const paved = highway ? mats.highway : road.def.setts ? mats.setts : isCityStreet(road.def.id) ? mats.street : road.def.lines === false ? mats.plain : mats.asphalt;
      pieces.push({ geo: pieceGeometry(road, a, b, surfaceY, folded, clip, gravel, slips), mat: gravel ? mats.gravel : paved });
      const col = pieceCollider(physics, body, road, a, b, surfaceY, clip);
      // Gravel is open ground for the tyres: its grip comes from the surface map (dirt).
      if (gravel) physics.groundColliders.add(col.handle);
      a = b;
    }
    for (let i = 0; i < road.n; i++) if (surfaceOf(road, i) === 'gravel') surface.fillDisc(road.x[i]!, road.z[i]!, road.def.width / 2 + 1, DIRT);

    // Guard rails: both sides of bridges, and the side where the ground falls away; never across a
    // junction. A highway has them all along, and a concrete barrier on its central reserve.
    const hw = road.def.width / 2;
    const tun = road.tunnel;
    // Not in a tunnel (its walls), nor right at a junction.
    const clearOf = (i: number, r0: number): boolean =>
      !(tun && i >= tun[0] - 3 && i <= tun[1] + 3) && !junctions.some(([jx, jz]) => (road.x[i]! - jx) ** 2 + (road.z[i]! - jz) ** 2 < r0 * r0);
    const gap = 20 + (highway ? hw : 0);
    // Other roads close enough to touch this one (slip roads, junctions): no barrier where the
    // barrier would stand on them.
    const minX = Math.min(...road.x) - 60;
    const maxX = Math.max(...road.x) + 60;
    const minZ = Math.min(...road.z) - 60;
    const maxZ = Math.max(...road.z) + 60;
    const others = roads.filter((o) => o !== road && o.x.some((x, k) => x > minX && x < maxX && o.z[k]! > minZ && o.z[k]! < maxZ));
    // (Not a road passing over or under this one: a bridge's rails run on over the highway.)
    const onOther = (i: number, off: number): boolean => {
      const px = road.x[i]! + road.leftX(i) * off;
      const pz = road.z[i]! + road.leftZ(i) * off;
      return others.some((o) => {
        const q = o.nearest(px, pz);
        return q.dist < o.def.width / 2 + 1.5 && Math.abs(o.y[q.i]! - road.y[i]!) < 3;
      });
    };
    for (const side of [1, -1]) {
      const off = (hw + 0.7) * side;
      const need = (i: number): boolean => {
        if (!clearOf(i, gap)) return false;
        if (others.length && onOther(i, off)) return false;
        if (highway || road.bridge[i] === 1) return true;
        const drop = road.y[i]! - hm.heightAt(road.x[i]! + road.leftX(i) * (hw + 5) * side, road.z[i]! + road.leftZ(i) * (hw + 5) * side);
        return drop > (road.def.guardrails ? 1.2 : 2.2);
      };
      barriers.push({ road, surface: surfaceY, ranges: rangesWhere(road, need), off, kind: 'rail' });
    }
    if (highway) barriers.push({ road, surface: surfaceY, ranges: rangesWhere(road, (i) => clearOf(i, gap)), off: 0, kind: 'concrete' });
    if (road.def.lamps) lamps.push(...placeLamps(road, hm, (i) => clearOf(i, 24), [road, ...others]));
    if (road.def.setts) lanterns.push(...placeLanterns(road, hm, others));
    retainingWalls(road, surfaceY, hm, others, walls);

    // Bridges: a concrete deck under the road and pillars down to the ground (a suspension
    // bridge hangs from its towers instead).
    const susp = suspensionOf(road);
    if (susp) group.add(buildSuspension(physics, body, road, hm, susp, suspMats ??= suspensionMaterials()));
    let i = 0;
    while (i < road.n) {
      if (!road.bridge[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < road.n && road.bridge[j]) j++;
      const a = Math.max(0, i - 2);
      const b = Math.min(road.n - 1, j + 1);
      decks.push(deckGeometry(road, a, b));
      const spacing = Math.round(28 / ds);
      // Never a pier on a road below (the pier is a wall across the deck: none of it on the other
      // road's asphalt or shoulder); an overpass gets one in the highway's central reserve instead.
      const under = roads.filter((o) => o !== road);
      const below = (k: number): boolean =>
        under.some((o) => {
          const q = o.nearest(road.x[k]!, road.z[k]!);
          return q.dist < o.def.width / 2 + hw * 0.7 + 2.5 && o.y[q.i]! < road.y[k]! - 3;
        });
      // (Each pier: its sample, and which way its width runs: across the deck, or along the
      // highway in its central reserve, wherever the bridge crosses it at a slant.)
      const piers: { k: number; yaw: number }[] = [];
      for (let k = i + Math.round(spacing / 2); k < j; k += spacing) if (!below(k)) piers.push({ k, yaw: Math.atan2(road.tx[k]!, road.tz[k]!) });
      for (const o of road.def.overpass ? under.filter((h) => (h.def.lanes ?? 1) >= 2) : []) {
        let best = -1;
        let bd = 2;
        let at = 0;
        for (let k = i; k < j; k++) {
          const q = o.nearest(road.x[k]!, road.z[k]!);
          if (q.dist < bd) {
            bd = q.dist;
            best = k;
            at = q.i;
          }
        }
        // Width along the highway: a wall across its carriageways turned the deck's way.
        if (best >= 0) piers.push({ k: best, yaw: Math.atan2(o.leftX(at), o.leftZ(at)) });
      }
      for (const { k, yaw } of piers) {
        if (susp && k >= susp.start && k <= susp.end) continue;
        const top = road.y[k]! - 1.2;
        const ground = hm.heightAt(road.x[k]!, road.z[k]!) - 1;
        const h = top - ground;
        if (h < 1) continue;
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        pillars.push(new THREE.Matrix4().compose(new THREE.Vector3(road.x[k]!, ground + h / 2, road.z[k]!), q, new THREE.Vector3(hw * 1.2, h, 1.6)));
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(hw * 0.6, h / 2, 0.8)
            .setTranslation(road.x[k]!, ground + h / 2, road.z[k]!)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
          body,
        );
      }
      i = j;
    }
  }

  junctionFillets(roads, surfaces, physics, body, mats, group);
  roads.forEach((road, r) => {
    if (road.def.island) group.add(roundabout(road, r, roads, surfaces, hm, physics, body));
  });
  if (walls.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(walls, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mats.concrete);
    m.castShadow = true;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  if (decks.length) {
    for (const g of decks) {
      const m = new THREE.Mesh(g, mats.concrete);
      m.castShadow = true;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      group.add(m);
    }
  }
  if (pillars.length) {
    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mats.concrete, pillars.length);
    pillars.forEach((m, k) => pm.setMatrixAt(k, m));
    pm.computeBoundingSphere();
    pm.castShadow = true;
    pm.receiveShadow = true;
    group.add(pm);
  }
  const furniture = new Furniture();
  if (lamps.length || lanterns.length) {
    if (lamps.length) lampPosts(furniture, lamps, mats);
    if (lanterns.length) lanternPosts(furniture, lanterns);
    furniture.finish(physics);
    group.add(furniture.group);
  }
  {
    const cells = new Map<string, Map<THREE.Material, THREE.BufferGeometry[]>>();
    for (const p of pieces) {
      const c = p.geo.boundingSphere!.center;
      const k = `${Math.floor(c.x / RIBBON_CELL)},${Math.floor(c.z / RIBBON_CELL)}`;
      let cell = cells.get(k);
      if (!cell) cells.set(k, (cell = new Map()));
      let list = cell.get(p.mat);
      if (!list) cell.set(p.mat, (list = []));
      list.push(p.geo);
    }
    for (const cell of cells.values()) {
      for (const [mat, list] of cell) {
        const geo = list.length === 1 ? list[0]! : mergeGeometries(list)!;
        if (list.length > 1) for (const g of list) g.dispose();
        geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
      }
    }
  }
  const built = buildBarriers(physics, barriers, { rail: mats.rail, post: mats.post, concrete: mats.barrier });
  group.add(built);
  const rails = barriers.reduce((sum, b) => sum + b.ranges.reduce((t, [a, c]) => t + c - a, 0), 0);
  return { group, rails, lamps, furniture };
}

/**
 * Rounded asphalt corners where a road ends on another one (both sides of the mouth): a fan from
 * the corner to a curve tangent to the two road edges, at the main road's surface height.
 */
function junctionFillets(roads: RoadLine[], surfaces: SurfaceY[], physics: Physics, body: RAPIER.RigidBody, mats: RoadMaterials, group: THREE.Group): void {
  const { RAPIER, world } = physics;
  const R = 9;
  const N = 10;
  const asphalt: number[] = [];
  const gravel: number[] = [];
  roads.forEach((road, r) => {
    if (road.closed) return;
    for (const end of [0, road.n - 1]) {
      const main = roads.find((o, k) => k < r && o.nearest(road.x[end]!, road.z[end]!).dist < 1);
      if (!main) continue;
      const jx = road.x[end]!;
      const jz = road.z[end]!;
      // Direction from the spur into the junction, and the spur's half width.
      const s = end === 0 ? -1 : 1;
      const dx = road.tx[end]! * s;
      const dz = road.tz[end]! * s;
      const hw = road.def.width / 2;
      const m = main.nearest(jx, jz).i;
      const tx = main.tx[m]!;
      const tz = main.tz[m]!;
      // The main road's edge on the spur's side.
      const sideM = -(dx * main.leftX(m) + dz * main.leftZ(m)) >= 0 ? 1 : -1;
      // Where it carries on from the main road's end, a round joint: the two square ends leave
      // no notch on the outside of the bend.
      if (!main.closed && (m <= 2 || m >= main.n - 3)) {
        const out = surfaceOf(main, m) === 'gravel' ? gravel : asphalt;
        const rad = Math.min(hw, main.def.width / 2) + 0.2;
        const yJ = (x: number, z: number): number => {
          const along = (x - main.x[m]!) * main.tx[m]! + (z - main.z[m]!) * main.tz[m]!;
          return main.y[m]! + main.slope(m) * along - 0.03;
        };
        for (let k = 0; k < 16; k++) {
          const a0 = (k / 16) * Math.PI * 2;
          const a1 = ((k + 1) / 16) * Math.PI * 2;
          const x0 = jx + Math.sin(a0) * rad;
          const z0 = jz + Math.cos(a0) * rad;
          const x1 = jx + Math.sin(a1) * rad;
          const z1 = jz + Math.cos(a1) * rad;
          // Upward winding: (p0 - c) x (p1 - c) points up.
          out.push(jx, yJ(jx, jz), jz, x0, yJ(x0, z0), z0, x1, yJ(x1, z1), z1);
        }
      }
      const ex = jx + main.leftX(m) * (main.def.width / 2) * sideM;
      const ez = jz + main.leftZ(m) * (main.def.width / 2) * sideM;
      for (const side of [1, -1]) {
        const nx = dz * side;
        const nz = -dx * side;
        // Spur edge: (jx + nx hw) - d u. Main edge: e + t v. Corner = their intersection.
        const px = jx + nx * hw;
        const pz = jz + nz * hw;
        const det = -dx * tz + dz * tx;
        if (Math.abs(det) < 0.2) continue; // nearly parallel: no corner to round
        const u = ((ex - px) * tz - (ez - pz) * tx) / det;
        const cx = px - dx * u;
        const cz = pz - dz * u;
        // Along the main edge, away from the spur on this side.
        const away = tx * nx + tz * nz >= 0 ? 1 : -1;
        // Not past the main road's end (a road that ends where others carry on): nothing to round.
        if (!main.closed && ((m >= main.n - 3 && away > 0) || (m <= 2 && away < 0))) continue;
        // A corner far down a narrow wedge is the two roads' own overlap: no fillet either.
        if (u > 4 * R) continue;
        const ax = cx - dx * R;
        const az = cz - dz * R;
        // The far end on the main road's real edge (a ring's curves away from its tangent: the
        // fillet stood out into the grass as a fin).
        const kb = main.nearest(cx + tx * away * R, cz + tz * away * R).i;
        const bx = main.x[kb]! + main.leftX(kb) * (main.def.width / 2) * sideM;
        const bz = main.z[kb]! + main.leftZ(kb) * (main.def.width / 2) * sideM;
        // Height: the spur's surface along its edge, the main road's along its own, blended
        // in between by distance to each edge.
        const spurY = surfaces[r]!;
        const yAt = (x: number, z: number): number => {
          const k = main.nearest(x, z).i;
          const along = (x - main.x[k]!) * main.tx[k]! + (z - main.z[k]!) * main.tz[k]!;
          const lat = Math.abs((x - main.x[k]!) * main.leftX(k) + (z - main.z[k]!) * main.leftZ(k));
          const ym = main.y[k]! + main.slope(k) * along;
          const ks = road.nearest(x, z).i;
          const latS = (x - road.x[ks]!) * road.leftX(ks) + (z - road.z[ks]!) * road.leftZ(ks);
          const ys = spurY(ks, Math.sign(latS) * hw);
          const dm = Math.max(0, lat - main.def.width / 2);
          const dsp = Math.max(0, Math.abs(latS) - hw);
          const w = dm + dsp > 1e-3 ? dsp / (dm + dsp) : 0.5;
          return ys + (ym - ys) * w - 0.02;
        };
        const out = surfaceOf(road, end) === 'gravel' ? gravel : asphalt;
        let qx = ax;
        let qz = az;
        for (let k = 1; k <= N; k++) {
          const t = k / N;
          // Quadratic curve A -> B with control point C.
          const fx = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx;
          const fz = (1 - t) * (1 - t) * az + 2 * (1 - t) * t * cz + t * t * bz;
          // Upward winding.
          const cross = (qx - cx) * (fz - cz) - (qz - cz) * (fx - cx);
          const tri = cross < 0 ? [cx, cz, qx, qz, fx, fz] : [cx, cz, fx, fz, qx, qz];
          for (let v = 0; v < 6; v += 2) out.push(tri[v]!, yAt(tri[v]!, tri[v + 1]!), tri[v + 1]!);
          qx = fx;
          qz = fz;
        }
      }
    }
  });
  for (const [pos, mat] of [
    [asphalt, mats.asphalt],
    [gravel, mats.gravel],
  ] as const) {
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    // Plain asphalt (or gravel) from the road texture, away from the painted lines.
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let i = 0; i < pos.length / 3; i++) {
      uv[i * 2] = 0.32;
      uv[i * 2 + 1] = pos[i * 3]! / PERIOD + pos[i * 3 + 2]! / 37;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    // Dirt fillets: between the wheel tracks and the edge, as if 2.3 m off a 3 m half-width road.
    g.setAttribute('aRoad', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2).map((_, k) => (k % 2 ? 3 : 2.3)), 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    const idx = new Uint32Array(pos.length / 3).map((_, i) => i);
    world.createCollider(RAPIER.ColliderDesc.trimesh(Float32Array.from(pos), idx).setFriction(1).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
  }
}

/**
 * A roundabout's furniture: the central island's kerb and paved apron, a monument on a stepped
 * plinth in a flower bed, a ring of trees; at each road's mouth a kerbed splitter island between
 * the way in and the way out, and a give-way line across the way in (traffic keeps right).
 */
function roundabout(ring: RoadLine, r: number, roads: RoadLine[], surfaces: SurfaceY[], hm: Heightmap, physics: Physics, body: RAPIER.RigidBody): THREE.Group {
  const { RAPIER, world } = physics;
  const out = new THREE.Group();
  out.name = 'roundabout';
  const hw = ring.def.width / 2;
  const ringY = surfaces[r]!;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < ring.n; i++) {
    cx += ring.x[i]!;
    cz += ring.z[i]!;
  }
  cx /= ring.n;
  cz /= ring.n;
  // Which side of the ring the island is on.
  const inSide = (cx - ring.x[0]!) * ring.leftX(0) + (cz - ring.z[0]!) * ring.leftZ(0) > 0 ? 1 : -1;
  const kerbPos: number[] = [];
  const apronPos: number[] = [];
  const quad = (list: number[], a: number[], b: number[], c: number[], d: number[]): void => {
    // a b on one edge, c d on the next; upward or outward as given.
    list.push(...a, ...c, ...b, ...b, ...c, ...d);
  };
  // Cross-section, from the road outwards into the island: kerb foot, kerb top (both edges), apron.
  const o0 = hw + ISLAND.verge;
  const o1 = o0 + 0.3;
  const o2 = o0 + ISLAND.apron;
  const section = (i: number): number[][] => {
    const y = ringY(i, inSide * hw) - ROAD_SINK + 0.02;
    const at = (o: number, dy: number): number[] => [ring.x[i]! + ring.leftX(i) * o * inSide, y + dy, ring.z[i]! + ring.leftZ(i) * o * inSide];
    return [at(o0, 0), at(o0, ISLAND.kerb), at(o1, ISLAND.kerb), at(o2, ISLAND.kerb), at(o2, -0.6)];
  };
  // Upward / outward winding depends on which side the island is (the ring may run either way).
  const flip = inSide > 0;
  for (let s = 0; s < ring.n; s++) {
    const a = section(s);
    const b = section(ring.wrap(s + 1));
    const q = (list: number[], k: number, l: number): void => (flip ? quad(list, a[k]!, a[l]!, b[k]!, b[l]!) : quad(list, a[l]!, a[k]!, b[l]!, b[k]!));
    q(kerbPos, 0, 1); // kerb face, towards the road
    q(kerbPos, 1, 2); // kerb top
    q(apronPos, 2, 3); // apron
    q(apronPos, 3, 4); // apron's inner edge, down into the grass
  }
  const stone = new THREE.MeshStandardMaterial({ color: 0xc9c2b4, roughness: 0.85, flatShading: true });
  // (Two-sided: the strips are built for either way round the ring.)
  const kerb = new THREE.MeshStandardMaterial({ color: 0xd6d3cc, roughness: 0.8, side: THREE.DoubleSide });
  const setts = new THREE.MeshStandardMaterial({ color: 0x8e857a, roughness: 0.95, side: THREE.DoubleSide });
  const mesh = (pos: number[], mat: THREE.Material, collide: boolean): void => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.castShadow = true;
    m.matrixAutoUpdate = false;
    out.add(m);
    if (collide) {
      const idx = new Uint32Array(pos.length / 3).map((_, k) => k);
      world.createCollider(RAPIER.ColliderDesc.trimesh(Float32Array.from(pos), idx).setFriction(1).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
    }
  };
  mesh(kerbPos, kerb, true);
  mesh(apronPos, setts, true);

  let rad = Infinity;
  for (let i = 0; i < ring.n; i++) rad = Math.min(rad, Math.hypot(ring.x[i]! - cx, ring.z[i]! - cz));
  // The monument (a large roundabout's): a stepped plinth and an obelisk, in a round flower bed.
  const monument = rad > 40;
  const gy = hm.heightAt(cx, cz);
  const bed = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.4, 0.5, 40), new THREE.MeshStandardMaterial({ color: 0x7d3a4e, roughness: 1 }));
  bed.position.set(cx, gy - 0.1, cz);
  const lawn = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.2, 0.56, 32), new THREE.MeshStandardMaterial({ color: 0x5f8f45, roughness: 1 }));
  lawn.position.set(cx, gy - 0.1, cz);
  for (const m of [bed, lawn]) {
    m.receiveShadow = true;
    m.updateMatrix();
    m.matrixAutoUpdate = false;
  }
  out.add(bed, lawn);
  if (monument) {
    const steps = [
      [7, 0.5],
      [5.4, 0.5],
      [3.6, 2.2],
    ] as const;
    let top = gy;
    const parts: THREE.Mesh[] = [];
    for (const [w, h] of steps) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), stone);
      b.position.set(cx, top + h / 2, cz);
      top += h;
      parts.push(b);
    }
    const ob = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.25, 11, 4, 1), stone);
    ob.rotation.y = Math.PI / 4;
    ob.position.set(cx, top + 5.5, cz);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.78, 1.2, 4), stone);
    tip.rotation.y = Math.PI / 4;
    tip.position.set(cx, top + 11.6, cz);
    parts.push(ob, tip);
    for (const m of parts) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.updateMatrix();
      m.matrixAutoUpdate = false;
      out.add(m);
    }
    world.createCollider(RAPIER.ColliderDesc.cuboid(3.5, (top - gy) / 2 + 0.3, 3.5).setTranslation(cx, (top + gy) / 2 - 0.3, cz).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
    world.createCollider(RAPIER.ColliderDesc.cylinder(5.5, 1).setTranslation(cx, top + 5.5, cz).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
  }

  // A ring of round trees, halfway out.
  const treeR = (rad - o2 + 9) / 2;
  const nTrees = Math.max(6, Math.round((2 * Math.PI * treeR) / 14));
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.26, 2.6, 6), new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 1 }), nTrees);
  const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1), new THREE.MeshStandardMaterial({ color: 0x4f8a3a, roughness: 0.9, flatShading: true }), nTrees);
  const mtx = new THREE.Matrix4();
  for (let k = 0; k < nTrees; k++) {
    const a = (k / nTrees) * Math.PI * 2;
    const x = cx + Math.sin(a) * treeR;
    const z = cz + Math.cos(a) * treeR;
    const y = hm.heightAt(x, z);
    trunks.setMatrixAt(k, mtx.makeTranslation(x, y + 1.2, z));
    crowns.setMatrixAt(k, mtx.makeTranslation(x, y + 3.6, z));
    world.createCollider(RAPIER.ColliderDesc.cylinder(1.4, 0.24).setTranslation(x, y + 1.3, z).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), body);
  }
  for (const m of [trunks, crowns]) {
    m.castShadow = true;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    out.add(m);
  }

  // Splitter islands and give-way lines where roads come in.
  const islandPos: number[] = [];
  const paint: number[] = [];
  roads.forEach((road, k) => {
    if (road === ring || road.closed) return;
    for (const end of [0, road.n - 1]) {
      if (ring.nearest(road.x[end]!, road.z[end]!).dist > 1) continue;
      const sy = surfaces[k]!;
      const step = end === 0 ? 1 : -1;
      // Sample `m` metres out from the ring's centre line along this road.
      const sample = (m: number): number => Math.max(0, Math.min(road.n - 1, end + step * Math.round(m / road.ds)));
      // Left of the way in, seen driving towards the ring.
      const inL = (i: number): [number, number] => [-road.leftX(i) * step, -road.leftZ(i) * step];
      const start = hw + ISLAND.verge + 1.2;
      const len = 16;
      const left: number[][] = [];
      const right: number[][] = [];
      for (let m = 0; m <= len; m += 2) {
        const i = sample(start + m);
        const t = m / len;
        // Widest at the ring, tapering to a rounded nose.
        const w = 1.5 * (1 - t) + 0.3 * t;
        const [lx, lz] = inL(i);
        const y = sy(i, 0) + ISLAND.kerb - 0.02;
        left.push([road.x[i]! + lx * w, y, road.z[i]! + lz * w]);
        right.push([road.x[i]! - lx * w, y, road.z[i]! - lz * w]);
      }
      const n = left.length;
      const foot = (p: number[]): number[] => [p[0]!, p[1]! - ISLAND.kerb - 0.1, p[2]!];
      for (let j = 0; j + 1 < n; j++) {
        // Top (upward), then the kerb face on each side (outward).
        quad(islandPos, left[j]!, right[j]!, left[j + 1]!, right[j + 1]!);
        quad(islandPos, foot(left[j]!), left[j]!, foot(left[j + 1]!), left[j + 1]!);
        quad(islandPos, right[j]!, foot(right[j]!), right[j + 1]!, foot(right[j + 1]!));
      }
      // Ends: the face towards the ring, and the nose.
      quad(islandPos, right[0]!, left[0]!, foot(right[0]!), foot(left[0]!));
      quad(islandPos, left[n - 1]!, right[n - 1]!, foot(left[n - 1]!), foot(right[n - 1]!));
      // Give way: a dashed line across the way in (right of the island, driving in), at the ring.
      const gi = sample(hw + ISLAND.verge + 0.6);
      const [lx, lz] = inL(gi);
      const half = road.def.width / 2;
      for (let o = 1.8; o + 0.5 <= half - 0.3; o += 1) {
        const y = sy(gi, 0) + 0.025;
        const p = (lat: number, along: number): number[] => {
          const tx = -road.tx[gi]! * step;
          const tz = -road.tz[gi]! * step;
          return [road.x[gi]! - lx * lat + tx * along, y, road.z[gi]! - lz * lat + tz * along];
        };
        quad(paint, p(o, -0.15), p(o + 0.5, -0.15), p(o, 0.15), p(o + 0.5, 0.15));
      }
    }
  });
  mesh(islandPos, kerb, true);
  if (paint.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(paint, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.matrixAutoUpdate = false;
    out.add(m);
  }
  return out;
}

/**
 * Retaining walls: where the ground beside a road falls away faster than an embankment can (a
 * slip road climbing beside the highway it crosses, a fork on a steep hillside), a concrete wall
 * from the verge down into the ground instead of the 1.6 m skirt and a gap under it; and where a
 * road runs at the foot of a cliff (another road's embankment beside it), a wall holding the
 * ground up. Not on bridges or in tunnels, nor on another road's asphalt.
 */
function retainingWalls(road: RoadLine, surfaceY: SurfaceY, hm: Heightmap, others: RoadLine[], out: number[]): void {
  const hw = road.def.width / 2;
  // Just outside the skirt it hides.
  const off = hw + SHOULDER + 0.04;
  const tun = road.tunnel;
  const last = road.closed ? road.n : road.n - 1;
  for (const side of [1, -1]) {
    // Wall at sample i: x, z, its top and its foot (and whether it holds the ground up beside
    // the road, or the road up above the ground); undefined where none is needed.
    const at = (s: number): [number, number, number, number, boolean] | undefined => {
      const i = road.wrap(s);
      if (road.bridge[i] === 1 || (tun && i >= tun[0] - 2 && i <= tun[1] + 2)) return undefined;
      const lx = road.leftX(i) * side;
      const lz = road.leftZ(i) * side;
      const x = road.x[i]! + lx * off;
      const z = road.z[i]! + lz * off;
      const y = surfaceY(i, side * hw) - ROAD_SINK + 0.02;
      // The ground a little way out, where the skirt would leave a gap.
      const below = Math.min(hm.heightAt(x, z), hm.heightAt(x + lx * 1.5, z + lz * 1.5));
      // And a hillside rising steeper than a cutting (an embankment's foot against a cliff).
      const above = hm.heightAt(x + lx * 2, z + lz * 2);
      const fill = y - below > 0.6;
      const cut = !fill && above - y > 3;
      if (!fill && !cut) return undefined;
      // (Not standing on another road's asphalt: a junction, where the roads meet level.)
      if (others.some((o) => o.nearest(x, z).dist < o.def.width / 2 + 0.3)) return undefined;
      return fill ? [x, y, z, Math.max(below - 0.6, y - 14), true] : [x, Math.min(above + 0.4, y + 14), z, y - 0.3, false];
    };
    let prev = at(0);
    for (let s = 1; s <= last; s++) {
      const cur = at(s);
      if (prev && cur && prev[4] === cur[4]) {
        const [ax, at0, az, ab] = prev;
        const [bx, bt, bz, bb] = cur;
        // A fill wall faces out from the road, a cut wall faces the road.
        const outward = cur[4] ? side > 0 : side < 0;
        const quad = outward ? [ax, at0, az, bx, bt, bz, ax, ab, az, bx, bt, bz, bx, bb, bz, ax, ab, az] : [ax, at0, az, ax, ab, az, bx, bt, bz, bx, bt, bz, ax, ab, az, bx, bb, bz];
        out.push(...quad);
      }
      prev = cur;
    }
  }
}

/** Deck slab under a bridge span: sides and underside, 1.2 m deep, a little wider than the road. */
function deckGeometry(road: RoadLine, a: number, b: number): THREE.BufferGeometry {
  const hw = road.def.width / 2 + SHOULDER + 0.3;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = a; i <= b; i++) {
    const lx = road.leftX(i);
    const lz = road.leftZ(i);
    const y = road.y[i]! - ROAD_SINK;
    for (const [off, dy] of [
      [hw, 0],
      [hw, -1.2],
      [-hw, -1.2],
      [-hw, 0],
    ] as const) {
      pos.push(road.x[i]! + lx * off, y + dy, road.z[i]! + lz * off);
    }
  }
  for (let i = 0; i < b - a; i++) {
    const p = i * 4;
    const q = p + 4;
    // Left side (faces left), underside (faces down), right side (faces right).
    idx.push(p, q, p + 1, q, q + 1, p + 1);
    idx.push(p + 1, q + 1, p + 2, q + 1, q + 2, p + 2);
    idx.push(p + 2, q + 2, p + 3, q + 2, q + 3, p + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** A street lamp: the foot of its pole, and its head hanging over the road. */
export interface Lamp {
  /** Foot of the post (its body's origin). */
  x: number;
  y: number;
  z: number;
  /** The ground there, if below the foot: the pole is drawn down to it. */
  ground?: number;
  /** Head position. */
  hx: number;
  hy: number;
  hz: number;
  yaw: number;
}

const LAMP_HEIGHT = 7;

/**
 * A street lamp's head: a low domed housing (in `housing`'s material) and the diffuser under it
 * that lights up at night. The arm meets it at the back (z = 0); it reaches `len` m forward.
 */
export function lampHead(len = 0.72): { housing: THREE.BufferGeometry; lens: THREE.BufferGeometry } {
  const housing = new THREE.SphereGeometry(0.5, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.4, 0.16, len).translate(0, -0.02, len / 2 - 0.04);
  const lens = new THREE.CircleGeometry(0.5, 14).rotateX(Math.PI / 2).scale(0.3, 1, len * 0.8).translate(0, -0.025, len / 2 - 0.02);
  return { housing, lens };
}

/** A lantern on a post (old towns' streets): its foot, and the ground there. */
interface Lantern {
  x: number;
  y: number;
  z: number;
  ground: number;
  yaw: number;
}

/**
 * Lanterns along an old town's paved street, every ~24 m from one side to the other, just inside
 * the street's edge (those that stand in a wall go when the world settles), none at a junction.
 */
function placeLanterns(road: RoadLine, hm: Heightmap, others: RoadLine[]): Lantern[] {
  const out: Lantern[] = [];
  const hw = road.def.width / 2;
  if (hw < 2.8) return out;
  const step = Math.max(1, Math.round(24 / road.ds));
  let side = 1;
  for (let i = Math.round(8 / road.ds); i < road.n - Math.round(8 / road.ds); i += step) {
    side = -side;
    const off = (hw - 0.35) * side;
    const x = road.x[i]! + road.leftX(i) * off;
    const z = road.z[i]! + road.leftZ(i) * off;
    if (others.some((o) => o.nearest(x, z).dist < o.def.width / 2 + 2)) continue;
    out.push({ x, y: cellTop(hm, x, z) + 0.04, ground: hm.heightAt(x, z), z, yaw: Math.atan2(-road.leftX(i) * side, -road.leftZ(i) * side) });
  }
  return out;
}

/** Lantern posts (the street_lamp_01 model), knocked over like the lamp posts; none if it is not loaded. */
function lanternPosts(fur: Furniture, lanterns: Lantern[]): void {
  const parts = modelParts('street_lamp_01');
  if (!parts) return;
  const names = parts.map((p, k) => {
    let mat: THREE.Material = p.mat;
    if (/glass/.test(p.mat.name)) {
      const glass = p.mat.clone();
      glass.emissive.setHex(0xffc070);
      glass.transparent = false;
      glass.opacity = 1;
      mat = glowAtNight(glass, 0.2, 20);
    }
    fur.defineMesh(`lantern${k}`, p.geo, mat, !/glass/.test(p.mat.name));
    return `lantern${k}`;
  });
  for (const l of lanterns) {
    const sink = Math.max(0, l.y - l.ground);
    fur.place({
      x: l.x,
      y: l.y,
      z: l.z,
      yaw: l.yaw,
      halfHeight: 1.9,
      radius: 0.14,
      mass: 90,
      parts: names.map((mesh) => ({ mesh, local: local(0, -sink, 0) })),
    });
  }
}

/** The highest corner of the heightmap cell around (x, z), and of its neighbours' edges. */
export function cellTop(hm: Heightmap, x: number, z: number): number {
  let top = -Infinity;
  for (const dx of [-0.15, 0.15]) {
    for (const dz of [-0.15, 0.15]) {
      const ix = Math.floor((x + dx + hm.size / 2) / hm.cell);
      const iz = Math.floor((z + dz + hm.size / 2) / hm.cell);
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) top = Math.max(top, hm.get(ix + a, iz + b));
    }
  }
  return top;
}

/**
 * Lamps along a mountain road: on the outside of every hairpin, and every ~70 m on the side
 * where the ground falls away (behind the guard rail), the arm reaching over the asphalt.
 */
function placeLamps(road: RoadLine, hm: Heightmap, ok: (i: number) => boolean, near: RoadLine[]): Lamp[] {
  const out: Lamp[] = [];
  const hw = road.def.width / 2;
  const k = Math.round(10 / road.ds);
  const spacing = Math.round(70 / road.ds);
  let last = -Infinity;
  const add = (i: number, side: number): void => {
    const off = (hw + 1.7) * side;
    const x = road.x[i]! + road.leftX(i) * off;
    const z = road.z[i]! + road.leftZ(i) * off;
    // Not on a road (another, or another stretch of this one round a hairpin).
    if (near.some((o) => o.nearest(x, z).dist < o.def.width / 2 + SHOULDER + 0.2)) return;
    const reach = 1.9;
    out.push({
      x,
      // The post is a body that sleeps until hit: its foot clear of the ground's collider (any
      // triangle of the cell it stands in; touching a slope from the start would wake it and tip
      // it over), and the pole drawn down into the ground.
      y: cellTop(hm, x, z) + 0.04,
      ground: hm.heightAt(x, z),
      z,
      hx: x - road.leftX(i) * reach * side,
      hy: road.y[i]! + LAMP_HEIGHT - 0.2,
      hz: z - road.leftZ(i) * reach * side,
      yaw: Math.atan2(-road.leftX(i) * side, -road.leftZ(i) * side),
    });
    last = i;
  };
  for (let i = k; i + k < road.n; i++) {
    if (!ok(i) || i - last < Math.round(25 / road.ds)) continue;
    const a = i - k;
    const b = i + k;
    const turn = Math.atan2(road.tx[a]! * road.tz[b]! - road.tz[a]! * road.tx[b]!, road.tx[a]! * road.tx[b]! + road.tz[a]! * road.tz[b]!);
    if (Math.abs(turn) > 1.6) {
      // turn < 0 bends left (towards leftX, leftZ): its outside is on the right (-1), and vice versa.
      add(i, turn > 0 ? 1 : -1);
      // Past the apex before looking again.
      i += k * 2;
      continue;
    }
    if (i - last >= spacing) {
      const drop = (side: number): number => road.y[i]! - hm.heightAt(road.x[i]! + road.leftX(i) * (hw + 6) * side, road.z[i]! + road.leftZ(i) * (hw + 6) * side);
      add(i, drop(1) > drop(-1) ? 1 : -1);
    }
  }
  return out;
}

/**
 * Lamp posts: pole, arm and head on a body that sleeps until a car knocks it over (the same as
 * the city's), its foot on the ground beside the verge.
 */
export function lampPosts(fur: Furniture, lamps: Lamp[], mats: Pick<RoadMaterials, 'post' | 'lamp'>): void {
  fur.defineMesh('pole', new THREE.CylinderGeometry(0.07, 0.11, 1, 8).translate(0, 0.5, 0), mats.post);
  fur.defineMesh('arm', new THREE.BoxGeometry(0.08, 0.08, 1).translate(0, 0, 0.5), mats.post);
  const head = lampHead();
  fur.defineMesh('head', head.housing, mats.post);
  fur.defineMesh('lens', head.lens, mats.lamp, false);
  for (const l of lamps) {
    const h = l.hy + 0.15 - l.y;
    const reach = Math.hypot(l.hx - l.x, l.hz - l.z);
    const sink = Math.max(0, l.y - (l.ground ?? l.y)) + 0.3;
    fur.place({
      x: l.x,
      y: l.y,
      z: l.z,
      yaw: l.yaw,
      halfHeight: h / 2,
      radius: 0.12,
      mass: 140,
      parts: [
        { mesh: 'pole', local: local(0, -sink, 0, 0, 1, h + sink, 1) },
        { mesh: 'arm', local: local(0, h, 0, 0, 1, 1, reach + 0.1) },
        { mesh: 'head', local: local(0, h, reach - 0.1) },
        { mesh: 'lens', local: local(0, h, reach - 0.1) },
      ],
    });
  }
}
