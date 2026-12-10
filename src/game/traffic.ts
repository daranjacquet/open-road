import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import { glowAtNight } from '../render/glow';
import { straightenWheel } from '../render/car/glb';
import { HIGHWAY } from '../world/roads';
import { surfaceOf, type RoadLine } from '../world/roadline';
import type { Heard } from '../audio/audio';
import { carById } from './catalog';
import type { GameCar } from './GameCar';

/** Most cars on the roads at once (at full traffic). */
const MAX = 44;
/** They appear this far from the player (out of sight round it) and go beyond `GONE`. */
const SPAWN_MIN = 220;
const SPAWN_MAX = 700;
const GONE = 820;
/** Cars nearer than this to the player get a body to hit (and lose it beyond `UNSOLID`). */
const SOLID = 150;
const UNSOLID = 190;
/** Comfortable sideways acceleration in bends (m/s²) and braking (m/s²). */
const LAT = 2.6;
const BRAKE = 5;
/** A wreck is cleared this long after the crash (s), or once out of sight. */
const WRECK_LIFE = 90;

/** One wheel of a car model: its parts (one per material), where it hangs, spun about its axle. */
interface Wheel {
  parts: THREE.InstancedMesh[];
  at: THREE.Vector3;
}

interface Shape {
  /** Every part drawn per car; `paint` is the one repainted car by car (instance colours). */
  parts: THREE.InstancedMesh[];
  paint: THREE.InstancedMesh;
  half: [number, number, number];
  /** The player's car it is drawn from (a full, crushable car takes over a wreck of it). */
  id?: string;
  wheels: Wheel[];
  radius: number;
  /** Where the car's own origin (its chassis frame) is in the shape's frame (wheels on the road). */
  origin: THREE.Vector3;
}

/** The player's cars, simplified for traffic (scripts/build-traffic.mjs): saloon, 4x4, supercar. */
const MODELS = ['sedan', 'offroad', 'supercar'];

/**
 * Full cars (crumple zones, dents, parts coming off) that a traffic car turns into when it is about
 * to be hit. `take` returns null when none is ready (the wreck is then the simple box body).
 */
export interface WreckHost {
  take(id: string, paint: number): GameCar | null;
  give(car: GameCar): void;
}

interface Car {
  road: RoadLine;
  s: number;
  /** +1 along the road's drawing direction, -1 against it. */
  dir: number;
  /** Offset from the centre line, to the road's left (m). */
  off: number;
  v: number;
  cruise: number;
  shape: number;
  slot: number;
  paint: number;
  /** Wheel rotation (rad). */
  spin: number;
  /** Where it is (its pose, kept even without a body). */
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  /** Which way it is heading (on the ground). */
  fx: number;
  fz: number;
  /** A collider only near the player (out there the physics need not know about it). */
  body: RAPIER.RigidBody | null;
  /** Knocked out of its lane: a wreck the physics owns. */
  wreck: boolean;
  wreckAge: number;
  /** The full car standing in for it once wrecked (if one was ready). */
  full: GameCar | null;
}

const PAINTS = [0xd8d8d8, 0x1d1f24, 0x9a1b1b, 0x2a4f8f, 0x7d7f84, 0xf2f2ee, 0x3d5a3a, 0xc9a25a, 0x5a2a5e];

/** A low-poly car: body, cabin (dark glass) and wheels, head and tail lights; l long. */
function carShape(l: number, w: number, h: number, cabin: number, cabinH: number, back: number): { body: THREE.BufferGeometry; dark: THREE.BufferGeometry; lights: THREE.BufferGeometry } {
  const body = new THREE.BoxGeometry(w, h, l).translate(0, 0.35 + h / 2, 0);
  const roof = new THREE.BoxGeometry(w * 0.86, 0.06, cabin * 0.9).translate(0, 0.35 + h + cabinH, -back);
  const glass = new THREE.BoxGeometry(w * 0.88, cabinH, cabin).translate(0, 0.35 + h + cabinH / 2, -back);
  const wheels = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10).rotateZ(Math.PI / 2).translate(sx * (w / 2 - 0.1), 0.33, sz * (l / 2 - 0.75))));
  return { body: flat([body, roof]), dark: flat([glass, ...wheels]), lights: lamps(w, 0.35 + h * 0.73, l / 2, -l / 2) };
}

const flat = (g: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeGeometries(g.map((x) => (x.index ? x.toNonIndexed() : x)))!;

/** Head lamps (white-yellow) at `front`, tail lamps (red) at `back`, `y` up, on a car `w` wide. */
function lamps(w: number, y: number, front: number, back: number): THREE.BufferGeometry {
  const g = flat([-1, 1].flatMap((sx) => [new THREE.BoxGeometry(0.34, 0.14, 0.05).translate(sx * (w / 2 - 0.3), y, front + 0.01), new THREE.BoxGeometry(0.3, 0.12, 0.05).translate(sx * (w / 2 - 0.27), y + 0.03, back - 0.01)]));
  const pos = g.getAttribute('position');
  const c = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) c.set(pos.getZ(i) > 0 ? [1, 0.92, 0.75] : [0.9, 0.05, 0.03], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** A mesh's geometry in floats (the files are quantised: moved as they are, parts would clamp to ±1). */
function floatGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = src.getAttribute(name);
    if (!a) continue;
    const f = new Float32Array(a.count * a.itemSize);
    const get = [a.getX, a.getY, a.getZ].slice(0, a.itemSize);
    for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) f[i * a.itemSize + j] = get[j]!.call(a, i);
    g.setAttribute(name, new THREE.BufferAttribute(f, a.itemSize));
  }
  if (src.index) g.setIndex(Array.from(src.index.array));
  return g;
}

/**
 * Paint painted into the textures (the supercar: a dark base, the green in its specular colour map):
 * the paint is where that map is bright, `paint` (GLSL) there; the rest stays dark, and the map only
 * sets how shiny it is. Added to whatever the material's shader already does.
 */
export function maskPaint(mat: THREE.MeshStandardMaterial, paint: string): void {
  const before = mat.onBeforeCompile.bind(mat);
  const key = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        #ifdef USE_SPECULAR_COLORMAP
          float paintMask = smoothstep(0.04, 0.15, dot(texture2D(specularColorMap, vSpecularColorMapUv).rgb, vec3(0.3333)));
          diffuseColor.rgb = mix(diffuseColor.rgb * 2.0, ${paint}, paintMask);
        #else
          diffuseColor.rgb = vec3(min(1.0, dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) * 2.2));
        #endif`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        THREE.ShaderChunk.lights_physical_fragment.replace(
          'specularColorFactor *= texture2D( specularColorMap, vSpecularColorMapUv ).rgb;',
          'specularColorFactor *= vec3(dot(texture2D( specularColorMap, vSpecularColorMapUv ).rgb, vec3(0.3333)));',
        ),
      );
  };
  mat.customProgramCacheKey = () => `${key()}-masked`;
  mat.needsUpdate = true;
}

/** The traffic paint: white under the instance colour; where it is painted into the textures, masked. */
function tuneTrafficMaterial(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData['traffic']) return;
  mat.userData['traffic'] = true;
  if (mat.name === 'paint') {
    mat.color.setHex(0xffffff);
    mat.roughness = 0.35;
    mat.metalness = 0.3;
    if (mat.map) maskPaint(mat, 'vec3(0.85)');
  } else if (mat.name === 'lights') {
    // The lamps' own texture lights up at night (white heads, red tails).
    mat.emissive.setHex(0xffffff);
    mat.emissiveMap = mat.map;
    glowAtNight(mat, 0, 16);
  }
}

/**
 * Road traffic round the player: cars on the highway (two lanes each way) and the paved roads
 * (right-hand traffic), easing off for bends, keeping their distance, giving way to cars crossing
 * their path and braking for the player or a wreck ahead. At the end of a road they carry on along
 * the road it meets (or turn back at a dead end). They appear out of sight and go when far behind.
 * A car the player is about to hit becomes a full car (crumple zones, dents, parts) if one is ready,
 * else a box the physics owns; either way it is cleared once out of sight.
 */
export class Traffic {
  private readonly cars: Car[] = [];
  private readonly shapes: Shape[] = [];
  /** The shape each kind of car (saloon, 4x4, van or supercar) is drawn with: boxes until its model is in. */
  private readonly kind: number[] = [0, 1, 0, 2];
  private readonly roads: RoadLine[];
  private readonly highway: RoadLine;
  private readonly free: number[][] = [];
  private readonly lights: THREE.MeshStandardMaterial;
  private readonly group = new THREE.Group();
  private density = 0.5;
  /** Where full cars for the wrecks come from (set by the game). */
  host: WreckHost | null = null;
  private readonly m = new THREE.Matrix4();
  private readonly mw = new THREE.Matrix4();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly col = new THREE.Color();
  /** Road tangent and left at the last `at()` (interpolated between the samples). */
  private tx = 0;
  private tz = 1;
  private slope = 0;

  constructor(
    private readonly physics: Physics,
    scene: THREE.Scene,
    roads: RoadLine[],
  ) {
    this.highway = roads.find((r) => (r.def.lanes ?? 1) >= 2)!;
    // Two-way paved roads long enough to drive: not the timed stages (no one in the way of a run),
    // not the old towns' streets, slip roads, roundabouts or tracks.
    this.roads = roads.filter(
      (r) =>
        r !== this.highway &&
        !r.closed &&
        !r.def.edge &&
        !r.def.stage &&
        !r.def.setts &&
        !r.def.interchange &&
        r.def.width >= 6 &&
        r.length > 250 &&
        Array.from({ length: 8 }, (_, k) => surfaceOf(r, Math.floor((r.n - 1) * (k / 7)))).every((sf) => sf === 'asphalt'),
    );
    const body = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.3, metalness: 0.3 });
    this.lights = glowAtNight(new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffffff, vertexColors: true, roughness: 0.4 }), 0.05, 16);
    const halves: [number, number, number][] = [[0.9, 0.62, 2.2], [0.88, 0.7, 2.05], [0.98, 0.95, 2.45]];
    [carShape(4.4, 1.8, 0.72, 2.3, 0.55, 0.25), carShape(4.1, 1.75, 0.8, 1.9, 0.62, 0.4), carShape(4.9, 1.95, 1.25, 2.6, 0.7, 0.6)].forEach((d, k) => {
      const paint = this.instanced(d.body, body);
      this.addShape({ parts: [paint, this.instanced(d.dark, dark), this.instanced(d.lights, this.lights)], paint, half: halves[k]!, wheels: [], radius: 0.33, origin: new THREE.Vector3() });
    });
    this.loadModels();
    scene.add(this.group);
  }

  private instanced(g: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(g, mat, MAX);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = mat !== this.lights && !(mat as THREE.MeshStandardMaterial).transparent;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < MAX; i++) mesh.setMatrixAt(i, this.m);
    this.group.add(mesh);
    return mesh;
  }

  private addShape(shape: Shape): number {
    for (let i = 0; i < MAX; i++) shape.paint.setColorAt(i, this.col.setHex(0xffffff));
    this.shapes.push(shape);
    this.free.push(Array.from({ length: MAX }, (_, i) => MAX - 1 - i));
    return this.shapes.length - 1;
  }

  /** Every instanced mesh of a shape (body parts and wheels). */
  private *meshesOf(sh: Shape): Generator<THREE.InstancedMesh> {
    yield* sh.parts;
    for (const w of sh.wheels) yield* w.parts;
  }

  /**
   * The player's car models, in the background: each replaces its box stand-in for the cars that
   * appear from then on (a model kind for kind: saloon, 4x4, supercar; the van stays a box until
   * the 4x4 is in, then takes it too).
   */
  private loadModels(): void {
    if (typeof window === 'undefined') return;
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    MODELS.forEach((id, k) => {
      loader.load(`${import.meta.env.BASE_URL}assets/models/traffic-${id}.glb`, (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        // Body parts joined by material (and attribute layout, so they merge); each wheel apart, its
        // hub on the origin and its axle along x, hung where the build put it.
        const byMat = new Map<string, { mat: THREE.MeshStandardMaterial; geos: THREE.BufferGeometry[] }>();
        const wheelMeshes = new Map<string, { at: THREE.Vector3; meshes: THREE.Mesh[] }>();
        let radius = 0.33;
        const box = new THREE.Box3();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          let node: THREE.Object3D | null = mesh;
          while (node && !node.userData['wheel']) node = node.parent;
          const g = floatGeometry(mesh.geometry).applyMatrix4(mesh.matrixWorld);
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (node) {
            const tag = node.userData['wheel'] as string;
            if (!wheelMeshes.has(tag)) wheelMeshes.set(tag, { at: new THREE.Vector3(...(node.userData['at'] as [number, number, number])), meshes: [] });
            radius = (node.userData['radius'] as number) ?? radius;
            // Its own world transform taken out (the wheel's node may sit off the origin).
            g.translate(-node.getWorldPosition(this.v).x, -this.v.y, -this.v.z);
            wheelMeshes.get(tag)!.meshes.push(new THREE.Mesh(g, mat));
            return;
          }
          g.computeBoundingBox();
          box.union(g.boundingBox!);
          const key = `${mat.name}|${Object.keys(g.attributes).sort().join()}|${g.index ? 1 : 0}`;
          if (!byMat.has(key)) byMat.set(key, { mat, geos: [] });
          byMat.get(key)!.geos.push(g);
        });
        for (const { at, meshes } of wheelMeshes.values()) {
          straightenWheel(meshes);
          box.expandByPoint(this.v.copy(at).setY(at.y - radius));
        }
        // Wheels on the road, centred.
        const origin = new THREE.Vector3(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
        const size = box.getSize(new THREE.Vector3());
        const parts: THREE.InstancedMesh[] = [];
        let paint: THREE.InstancedMesh | undefined;
        for (const { mat, geos } of byMat.values()) {
          const g = (geos.length > 1 ? mergeGeometries(geos) : geos[0])!.translate(origin.x, origin.y, origin.z);
          tuneTrafficMaterial(mat);
          const im = this.instanced(g, mat);
          if (mat.name === 'paint' && !paint) paint = im;
          parts.push(im);
        }
        if (!paint) return;
        const wheels: Wheel[] = [...wheelMeshes.values()].map(({ at, meshes }) => ({
          at: at.clone().add(origin),
          parts: meshes.map((mesh) => {
            const mat = mesh.material as THREE.MeshStandardMaterial;
            tuneTrafficMaterial(mat);
            return this.instanced(mesh.geometry, mat);
          }),
        }));
        const shape = this.addShape({ parts, paint, half: [size.x / 2, Math.max(0.4, (size.y - 0.3) / 2), size.z / 2], id, wheels, radius, origin });
        this.kind[k] = shape;
        if (id === 'offroad') this.kind[3] = shape;
      });
    });
  }

  set level(v: number) {
    this.density = Math.min(1, Math.max(0, v));
  }

  /** Lane offset (to the road's left) for direction `dir` and lane `k` (0 the right-hand lane). */
  private laneOff(road: RoadLine, dir: number, k: number): number {
    if (road === this.highway) {
      // Lanes 2.5-6 m (fast) and 6-9.5 m (slow) out from the centre line.
      const off = k === 0 ? HIGHWAY.shoulder - HIGHWAY.lane / 2 : HIGHWAY.inner + HIGHWAY.lane / 2;
      return -dir * off;
    }
    return -dir * Math.min(1.9, road.def.width / 4);
  }

  private cruiseOn(road: RoadLine, lane: number): number {
    return road === this.highway ? (lane === 1 ? 33 : 27) + Math.random() * 3 : 14 + Math.random() * 5;
  }

  private spawn(px: number, pz: number): void {
    for (let tries = 0; tries < 12; tries++) {
      const onHighway = Math.random() < 0.4;
      const road = onHighway ? this.highway : this.roads[Math.floor(Math.random() * this.roads.length)];
      if (!road) return;
      const s = Math.random() * road.length;
      const i = Math.min(road.n - 1, Math.floor(s / road.ds));
      const d = Math.hypot(road.x[i]! - px, road.z[i]! - pz);
      if (d < SPAWN_MIN || d > SPAWN_MAX || road.tunnel || road.bridge[i]) continue;
      if (!road.closed && (s < 30 || s > road.length - 30)) continue;
      const dir = Math.random() < 0.5 ? 1 : -1;
      const lane = onHighway && Math.random() < 0.45 ? 1 : 0;
      const off = this.laneOff(road, dir, lane);
      if (this.cars.some((c) => c.road === road && c.dir === dir && Math.abs(c.off - off) < 1 && Math.abs(c.s - s) < 50)) continue;
      // Saloons mostly, then 4x4s, vans and the odd supercar.
      const r = Math.random();
      const shape = this.kind[r < 0.05 ? 2 : r < 0.15 ? 3 : r < 0.5 ? 1 : 0] ?? 2;
      const slot = this.free[shape]!.pop();
      if (slot === undefined) return;
      const cruise = this.cruiseOn(road, lane);
      const paint = PAINTS[Math.floor(Math.random() * PAINTS.length)]!;
      this.shapes[shape]!.paint.setColorAt(slot, this.col.setHex(paint));
      this.shapes[shape]!.paint.instanceColor!.needsUpdate = true;
      const pos = new THREE.Vector3();
      this.at(road, s, off, pos);
      const car: Car = { road, s, dir, off, v: cruise * 0.8, cruise, shape, slot, paint, spin: 0, pos, quat: new THREE.Quaternion(), fx: 0, fz: 1, body: null, wreck: false, wreckAge: 0, full: null };
      this.pose(car, pos);
      this.cars.push(car);
      return;
    }
  }

  private solid(c: Car): void {
    const half = this.shapes[c.shape]!.half;
    const { RAPIER, world } = this.physics;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(c.pos.x, c.pos.y, c.pos.z).setRotation(c.quat));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(...half)
        .setTranslation(0, half[1] + 0.3, 0)
        .setDensity(1300 / (8 * half[0] * half[1] * half[2]))
        .setFriction(0.6)
        .setCollisionGroups(groups(GROUP.PROP, 0xffff)),
      body,
    );
    c.body = body;
  }

  private remove(c: Car): void {
    if (c.body) this.physics.world.removeRigidBody(c.body);
    if (c.full) this.host?.give(c.full);
    const sh = this.shapes[c.shape]!;
    this.m.makeScale(0, 0, 0);
    for (const im of this.meshesOf(sh)) im.setMatrixAt(c.slot, this.m);
    // Slots handed out lowest first, so each shape draws only up to its highest one in use.
    this.free[c.shape]!.push(c.slot);
    this.free[c.shape]!.sort((a, b) => b - a);
    this.cars.splice(this.cars.indexOf(c), 1);
  }

  /**
   * The point `off` m to the left of a road at `s`, the road's direction and slope there, all
   * interpolated between its samples (so a car turns smoothly through a bend). Returns the sample.
   */
  private at(road: RoadLine, s: number, off: number, out: THREE.Vector3): number {
    const f = (road.closed ? ((s % road.length) + road.length) % road.length : Math.min(road.length - 0.01, Math.max(0, s))) / road.ds;
    const i = Math.min(road.n - 1, Math.floor(f));
    const j = road.closed ? road.wrap(i + 1) : Math.min(road.n - 1, i + 1);
    const t = f - i;
    let tx = road.tx[i]! + (road.tx[j]! - road.tx[i]!) * t;
    let tz = road.tz[i]! + (road.tz[j]! - road.tz[i]!) * t;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    this.tx = tx;
    this.tz = tz;
    this.slope = road.slope(i) + (road.slope(j) - road.slope(i)) * t;
    // The road's left is its tangent turned a quarter to the left (as `leftX`, `leftZ`).
    const lx = road.leftX(i) * (1 - t) + road.leftX(j) * t;
    const lz = road.leftZ(i) * (1 - t) + road.leftZ(j) * t;
    const ll = Math.hypot(lx, lz) || 1;
    out.set(road.x[i]! + (road.x[j]! - road.x[i]!) * t + (lx / ll) * off, road.y[i]! + (road.y[j]! - road.y[i]!) * t, road.z[i]! + (road.z[j]! - road.z[i]!) * t + (lz / ll) * off);
    return i;
  }

  /** A car's pose from the last `at()`: heading along the road, pitched with its slope. */
  private pose(c: Car, p: THREE.Vector3): void {
    c.fx = this.tx * c.dir;
    c.fz = this.tz * c.dir;
    const yaw = Math.atan2(c.fx, c.fz);
    const pitch = -Math.atan(this.slope * c.dir);
    c.quat.setFromEuler(this.e.set(pitch, yaw, 0, 'YXZ'));
    c.pos.copy(p);
  }

  /** (ox, oy, oz) in `c`'s lane ahead, within `reach` m (how far ahead, or -1); not on a bridge above or a road below. */
  private static ahead(c: Car, ox: number, oy: number, oz: number, reach: number): number {
    if (Math.abs(oy - c.pos.y) > 3) return -1;
    const dx = ox - c.pos.x;
    const dz = oz - c.pos.z;
    const along = dx * c.fx + dz * c.fz;
    const side = Math.abs(dx * c.fz - dz * c.fx);
    return along > 0 && along < reach && side < 2.6 ? along : -1;
  }

  /** One fixed step: speeds, positions, the kinematic bodies; a car about to be hit turns into a wreck. */
  fixedUpdate(dt: number, player: RAPIER.RigidBody): void {
    const pp = player.translation();
    const pv = player.linvel();
    const cars = this.cars;
    for (let n = 0; n < cars.length; n++) {
      const c = cars[n]!;
      if (c.wreck) continue;
      const road = c.road;
      // Ease off for the bend ahead (curvature over the next stretch) and for whatever is ahead.
      const look = Math.max(20, c.v * 2.5);
      const i0 = Math.round(c.s / road.ds);
      const i1 = Math.round((c.s + c.dir * look) / road.ds);
      const a0 = Math.atan2(road.tz[road.wrap(i0)]!, road.tx[road.wrap(i0)]!);
      const a1 = Math.atan2(road.tz[road.wrap(i1)]!, road.tx[road.wrap(i1)]!);
      let turn = Math.abs(a1 - a0);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const radius = look / Math.max(turn, 1e-3);
      let want = Math.min(c.cruise, Math.sqrt(LAT * radius));
      for (let k = 0; k < cars.length; k++) {
        const o = cars[k]!;
        if (o === c) continue;
        if (o.road === road && !o.wreck) {
          // Following in the same lane.
          if (o.dir !== c.dir || Math.abs(o.off - c.off) > 1.5) continue;
          let gap = (o.s - c.s) * c.dir;
          if (road.closed) gap = ((gap % road.length) + road.length) % road.length;
          if (gap > 0 && gap < 80) want = Math.min(want, Math.max(0, (gap - 9) * 0.7) + o.v * 0.5);
          continue;
        }
        // A wreck, or a car on another road crossing the way (at a junction): give way, unless it
        // is giving way to this one too (then the first in the list goes).
        const d = Traffic.ahead(c, o.pos.x, o.pos.y, o.pos.z, o.wreck ? 60 : 30);
        if (d < 0) continue;
        if (!o.wreck && k > n && Traffic.ahead(o, c.pos.x, c.pos.y, c.pos.z, 30) >= 0) continue;
        want = Math.min(want, Math.max(0, (d - 8) * 0.6));
      }
      // The player in the lane ahead.
      const dp = Traffic.ahead(c, pp.x, pp.y, pp.z, 60);
      if (dp >= 0) want = Math.min(want, Math.max(0, (dp - 8) * 0.6));
      c.v = want < c.v ? Math.max(want, c.v - BRAKE * dt) : Math.min(want, c.v + 2.2 * dt);
      c.s += c.dir * c.v * dt;
      if (road.closed) c.s = ((c.s % road.length) + road.length) % road.length;
      this.at(road, c.s, c.off, this.p);
      this.pose(c, this.p);
      if (!c.body) continue;
      c.body.setNextKinematicTranslation({ x: this.p.x, y: this.p.y, z: this.p.z });
      c.body.setNextKinematicRotation(c.quat);
      // About to be hit (the player's car within a metre of it, closing): from now on a wreck.
      const half = this.shapes[c.shape]!.half;
      const dx = pp.x - this.p.x;
      const dz = pp.z - this.p.z;
      const along = Math.abs(dx * c.fx + dz * c.fz);
      const across = Math.abs(dx * c.fz - dz * c.fx);
      const closing = Math.hypot(pv.x - c.fx * c.v, pv.z - c.fz * c.v);
      // (The player's car is about 4.5 m by 1.9: overlapping in the next 60 ms, give or take.)
      if (Math.abs(pp.y - this.p.y) < 3 && along < half[2] + 2.3 + closing * 0.06 && across < half[0] + 1.05 && closing > 1.5) this.wreck(c);
    }
  }

  /**
   * Knocked out of its lane: a full car takes over if one is ready (it crumples, dents and sheds
   * parts like the player's), else its box body turns dynamic.
   */
  private wreck(c: Car): void {
    if (!c.body) return;
    c.wreck = true;
    const sh = this.shapes[c.shape]!;
    const full = sh.id ? this.host?.take(sh.id, c.paint) : null;
    if (full) {
      this.physics.world.removeRigidBody(c.body);
      c.body = null;
      c.full = full;
      // Its chassis where the drawn car's was, at its speed; the crumple zones live at once.
      this.v.copy(sh.origin).applyQuaternion(c.quat).add(c.pos);
      full.vehicle.placeAt(this.v.x, this.v.y, this.v.z, 0);
      full.vehicle.orient(c.quat);
      full.vehicle.carryOn(c.fx * c.v, 0, c.fz * c.v);
      full.crush.grace = 2;
      this.m.makeScale(0, 0, 0);
      for (const im of this.meshesOf(sh)) im.setMatrixAt(c.slot, this.m);
      return;
    }
    c.body.setBodyType(this.physics.RAPIER.RigidBodyType.Dynamic, true);
    c.body.setLinvel({ x: c.fx * c.v, y: 0, z: c.fz * c.v }, true);
    c.body.setLinearDamping(0.3);
    c.body.setAngularDamping(0.8);
  }

  /**
   * At the end of its road: on along a road it meets there (either way, unless it starts or ends
   * there), else back the way it came (a dead end). False if neither (it goes).
   */
  private carryOn(c: Car): boolean {
    const end = c.dir > 0 ? c.road.n - 1 : 0;
    const ex = c.road.x[end]!;
    const ez = c.road.z[end]!;
    const next: { road: RoadLine; i: number }[] = [];
    for (const r of [this.highway, ...this.roads]) {
      if (r === c.road) continue;
      const near = r.nearest(ex, ez);
      if (near.dist < r.def.width / 2 + 3) next.push({ road: r, i: near.i });
    }
    const pick = next[Math.floor(Math.random() * next.length)];
    if (pick) {
      const { road, i } = pick;
      const dir = road.closed ? (Math.random() < 0.5 ? 1 : -1) : i < 10 ? 1 : i > road.n - 11 ? -1 : Math.random() < 0.5 ? 1 : -1;
      c.road = road;
      c.dir = dir;
      c.s = i * road.ds + dir * 4;
      c.off = this.laneOff(road, dir, 0);
      c.cruise = this.cruiseOn(road, 0);
      c.v = Math.min(c.v, 8);
      return true;
    }
    if (c.road.closed) return false;
    c.dir = -c.dir;
    c.off = -c.off;
    c.v = 0;
    return true;
  }

  /** Per frame: spawn and clear round the player, draw every car where its body is. */
  update(dt: number, player: THREE.Vector3): void {
    const want = Math.round(MAX * this.density);
    for (const c of [...this.cars]) {
      if (c.full) {
        const b = c.full.vehicle.body.translation();
        const r = c.full.vehicle.body.rotation();
        c.pos.set(b.x, b.y, b.z);
        c.quat.set(r.x, r.y, r.z, r.w);
      } else if (c.wreck && c.body) {
        const b = c.body.translation();
        const r = c.body.rotation();
        c.pos.set(b.x, b.y, b.z);
        c.quat.set(r.x, r.y, r.z, r.w);
      }
      const t = c.pos;
      const near = Math.hypot(t.x - player.x, t.z - player.z);
      if (!c.body && !c.full && near < SOLID) this.solid(c);
      else if (c.body && !c.wreck && near > UNSOLID) {
        this.physics.world.removeRigidBody(c.body);
        c.body = null;
      }
      if (c.wreck) c.wreckAge += dt;
      else c.spin += (c.v * dt) / this.shapes[c.shape]!.radius;
      const ended = !c.wreck && !c.road.closed && (c.dir > 0 ? c.s > c.road.length - 3 : c.s < 3);
      if (near > GONE || (ended && !this.carryOn(c)) || (c.wreck && (c.wreckAge > WRECK_LIFE || (c.full && near > SPAWN_MAX))) || t.y < -50) this.remove(c);
    }
    while (this.cars.length > want) {
      // Fewer cars wanted: the furthest go first (never a wreck in view).
      let far: Car | undefined;
      let fd = -1;
      for (const c of this.cars) {
        const d = Math.hypot(c.pos.x - player.x, c.pos.z - player.z) + (c.wreck ? -1e4 : 0);
        if (d > fd) {
          fd = d;
          far = c;
        }
      }
      this.remove(far!);
    }
    for (let k = 0; k < 3 && this.cars.length < want; k++) this.spawn(player.x, player.z);
    for (const c of this.cars) {
      if (c.full) continue;
      const sh = this.shapes[c.shape]!;
      this.mw.compose(c.pos, c.quat, this.one);
      for (const im of sh.parts) im.setMatrixAt(c.slot, this.mw);
      for (const w of sh.wheels) {
        this.m.compose(w.at, this.q.setFromAxisAngle(this.v.set(1, 0, 0), c.spin), this.one).premultiply(this.mw);
        for (const im of w.parts) im.setMatrixAt(c.slot, this.m);
      }
    }
    const used = this.shapes.map(() => 0);
    for (const c of this.cars) used[c.shape] = Math.max(used[c.shape]!, c.slot + 1);
    this.shapes.forEach((sh, k) => {
      for (const im of this.meshesOf(sh)) {
        im.count = used[k]!;
        im.instanceMatrix.needsUpdate = true;
      }
    });
  }

  /**
   * The nearest cars still on the road within `range` m of (x, y, z), nearest first, at most
   * `max` (for their engines and tyres to be heard). Fills and returns `out`.
   */
  audible(x: number, y: number, z: number, out: Heard[], max: number, range = 150): Heard[] {
    out.length = 0;
    const near: { c: Car; d: number }[] = [];
    for (const c of this.cars) {
      if (c.wreck) continue;
      const d = Math.hypot(c.pos.x - x, c.pos.y - y, c.pos.z - z);
      if (d < range) near.push({ c, d });
    }
    near.sort((a, b) => a.d - b.d);
    for (const { c } of near.slice(0, max)) {
      const model = this.shapes[c.shape]!.id ?? 'sedan';
      out.push({ key: c, model, cfg: carById(model).cfg, x: c.pos.x, y: c.pos.y, z: c.pos.z, vx: c.fx * c.v, vz: c.fz * c.v, v: c.v });
    }
    return out;
  }

  get count(): number {
    return this.cars.length;
  }
}
