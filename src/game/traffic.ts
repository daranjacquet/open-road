import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type RAPIER from '@dimforge/rapier3d-compat';
import { GROUP, groups, type Physics } from '../core/physics';
import { glowAtNight } from '../render/glow';
import { HIGHWAY } from '../world/roads';
import { surfaceOf, type RoadLine } from '../world/roadline';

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

interface Shape {
  /** Every part drawn per car; `paint` is the one repainted car by car (instance colours). */
  parts: THREE.InstancedMesh[];
  paint: THREE.InstancedMesh;
  half: [number, number, number];
}

/** The player's cars, simplified for traffic (scripts/build-traffic.mjs): saloon, 4x4, supercar. */
const MODELS = ['sedan', 'offroad', 'supercar'];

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
  /** Where it is (its pose, kept even without a body). */
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  /** A collider only near the player (out there the physics need not know about it). */
  body: RAPIER.RigidBody | null;
  /** Knocked out of its lane: a wreck the physics owns. */
  wreck: boolean;
  wreckAge: number;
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

/**
 * Road traffic round the player: cars on the highway (two lanes each way) and the paved roads
 * (right-hand traffic), easing off for bends, keeping their distance and braking for the player or
 * a wreck ahead. They appear out of sight and go when far behind. A car the player hits becomes a
 * wreck the physics owns (it is knocked about, then cleared once out of sight).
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
  private readonly m = new THREE.Matrix4();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly col = new THREE.Color();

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
      this.addShape({ parts: [paint, this.instanced(d.dark, dark), this.instanced(d.lights, this.lights)], paint, half: halves[k]! });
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
        // Parts joined by material (and attribute layout, so they merge).
        const byMat = new Map<string, { mat: THREE.MeshStandardMaterial; geos: THREE.BufferGeometry[] }>();
        const box = new THREE.Box3();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          // Back to floats (the file is quantised: moved as they are, the parts would clamp to ±1).
          const g = new THREE.BufferGeometry();
          for (const name of ['position', 'normal', 'uv']) {
            const a = mesh.geometry.getAttribute(name);
            if (!a) continue;
            const f = new Float32Array(a.count * a.itemSize);
            const get = [a.getX, a.getY, a.getZ].slice(0, a.itemSize);
            for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) f[i * a.itemSize + j] = get[j]!.call(a, i);
            g.setAttribute(name, new THREE.BufferAttribute(f, a.itemSize));
          }
          if (mesh.geometry.index) g.setIndex(Array.from(mesh.geometry.index.array));
          g.applyMatrix4(mesh.matrixWorld);
          g.computeBoundingBox();
          box.union(g.boundingBox!);
          const mat = mesh.material as THREE.MeshStandardMaterial;
          const key = `${mat.name}|${Object.keys(g.attributes).sort().join()}|${g.index ? 1 : 0}`;
          if (!byMat.has(key)) byMat.set(key, { mat, geos: [] });
          byMat.get(key)!.geos.push(g);
        });
        // Wheels on the road, centred.
        const cx = (box.min.x + box.max.x) / 2;
        const cz = (box.min.z + box.max.z) / 2;
        const size = box.getSize(new THREE.Vector3());
        const parts: THREE.InstancedMesh[] = [];
        let paint: THREE.InstancedMesh | undefined;
        for (const { mat, geos } of byMat.values()) {
          const g = (geos.length > 1 ? mergeGeometries(geos) : geos[0])!.translate(-cx, -box.min.y, -cz);
          if (mat.name === 'paint') {
            // Repainted car by car: the instance colour on white (on the texture's lightness, where
            // the paint is painted into it: the supercar's is green).
            mat.color.setHex(0xffffff);
            mat.roughness = 0.35;
            mat.metalness = 0.3;
            if (mat.map) {
              // Painted into the textures (the supercar: a dark base, the green in its specular
              // colour map): the paint is where that map is bright, repainted; the rest stays dark.
              mat.onBeforeCompile = (shader) => {
                shader.fragmentShader = shader.fragmentShader
                  .replace(
                    '#include <map_fragment>',
                    `#include <map_fragment>
                    #ifdef USE_SPECULAR_COLORMAP
                      float paintMask = smoothstep(0.04, 0.15, dot(texture2D(specularColorMap, vSpecularColorMapUv).rgb, vec3(0.3333)));
                      diffuseColor.rgb = mix(diffuseColor.rgb * 2.0, vec3(0.85), paintMask);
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
              mat.customProgramCacheKey = () => 'traffic-paint';
            }
          } else if (mat.name === 'lights') {
            // The lamps' own texture lights up at night (white heads, red tails).
            mat.emissive.setHex(0xffffff);
            mat.emissiveMap = mat.map;
            glowAtNight(mat, 0, 16);
          }
          const im = this.instanced(g, mat);
          if (mat.name === 'paint' && !paint) paint = im;
          parts.push(im);
        }
        if (!paint) return;
        const shape = this.addShape({ parts, paint, half: [size.x / 2, Math.max(0.4, (size.y - 0.3) / 2), size.z / 2] });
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
      const cruise = road === this.highway ? (lane === 1 ? 33 : 27) + Math.random() * 3 : 14 + Math.random() * 5;
      this.shapes[shape]!.paint.setColorAt(slot, this.col.setHex(PAINTS[Math.floor(Math.random() * PAINTS.length)]!));
      this.shapes[shape]!.paint.instanceColor!.needsUpdate = true;
      const pos = new THREE.Vector3();
      this.at(road, s, off, pos);
      this.cars.push({ road, s, dir, off, v: cruise * 0.8, cruise, shape, slot, pos, quat: new THREE.Quaternion(), body: null, wreck: false, wreckAge: 0 });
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
    const sh = this.shapes[c.shape]!;
    this.m.makeScale(0, 0, 0);
    for (const im of sh.parts) im.setMatrixAt(c.slot, this.m);
    // Slots handed out lowest first, so each shape draws only up to its highest one in use.
    this.free[c.shape]!.push(c.slot);
    this.free[c.shape]!.sort((a, b) => b - a);
    this.cars.splice(this.cars.indexOf(c), 1);
  }

  /** Sample i of a road and the point `off` m to its left. */
  private at(road: RoadLine, s: number, off: number, out: THREE.Vector3): number {
    const f = (road.closed ? ((s % road.length) + road.length) % road.length : Math.min(road.length - 0.01, Math.max(0, s))) / road.ds;
    const i = Math.floor(f);
    const j = road.closed ? road.wrap(i + 1) : Math.min(road.n - 1, i + 1);
    const t = f - i;
    const lx = road.leftX(i);
    const lz = road.leftZ(i);
    out.set(road.x[i]! + (road.x[j]! - road.x[i]!) * t + lx * off, road.y[i]! + (road.y[j]! - road.y[i]!) * t, road.z[i]! + (road.z[j]! - road.z[i]!) * t + lz * off);
    return i;
  }

  /** One fixed step: speeds, positions, the kinematic bodies; a car about to be hit turns into a wreck. */
  fixedUpdate(dt: number, player: RAPIER.RigidBody): void {
    const pp = player.translation();
    const pv = player.linvel();
    for (const c of this.cars) {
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
      for (const o of this.cars) {
        if (o === c || o.road !== road || o.dir !== c.dir || Math.abs(o.off - c.off) > 1.5) continue;
        let gap = (o.s - c.s) * c.dir;
        if (road.closed) gap = ((gap % road.length) + road.length) % road.length;
        if (gap > 0 && gap < 80) want = Math.min(want, Math.max(0, (gap - 9) * 0.7) + (o.wreck ? 0 : o.v * 0.5));
      }
      // The player (or a wreck) in the lane ahead.
      const i = this.at(road, c.s, c.off, this.p);
      const fx = road.tx[i]! * c.dir;
      const fz = road.tz[i]! * c.dir;
      const obstacles: { x: number; z: number }[] = [{ x: pp.x, z: pp.z }];
      for (const o of this.cars) if (o.wreck) obstacles.push(o.pos);
      for (const ob of obstacles) {
        const dx = ob.x - this.p.x;
        const dz = ob.z - this.p.z;
        const ahead = dx * fx + dz * fz;
        const side = Math.abs(dx * fz - dz * fx);
        if (ahead > 0 && ahead < 60 && side < 2.6) want = Math.min(want, Math.max(0, (ahead - 8) * 0.6));
      }
      c.v = want < c.v ? Math.max(want, c.v - BRAKE * dt) : Math.min(want, c.v + 2.2 * dt);
      c.s += c.dir * c.v * dt;
      if (road.closed) c.s = ((c.s % road.length) + road.length) % road.length;
      const k = this.at(road, c.s, c.off, this.p);
      const yaw = Math.atan2(road.tx[k]! * c.dir, road.tz[k]! * c.dir);
      const pitch = -Math.atan(road.slope(k) * c.dir);
      c.quat.setFromEuler(this.e.set(pitch, yaw, 0, 'YXZ'));
      c.pos.copy(this.p);
      if (!c.body) continue;
      c.body.setNextKinematicTranslation({ x: this.p.x, y: this.p.y, z: this.p.z });
      c.body.setNextKinematicRotation(c.quat);
      // About to be hit (the player's car within a metre of it, closing): from now on a wreck.
      const half = this.shapes[c.shape]!.half;
      const dx = pp.x - this.p.x;
      const dz = pp.z - this.p.z;
      const along = Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw));
      const across = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw));
      const closing = Math.hypot(pv.x - Math.sin(yaw) * c.v, pv.z - Math.cos(yaw) * c.v);
      // (The player's car is about 4.5 m by 1.9: overlapping in the next 60 ms, give or take.)
      if (Math.abs(pp.y - this.p.y) < 3 && along < half[2] + 2.3 + closing * 0.06 && across < half[0] + 1.05 && closing > 1.5) this.wreck(c, yaw);
    }
  }

  private wreck(c: Car, yaw: number): void {
    if (!c.body) return;
    c.wreck = true;
    c.body.setBodyType(this.physics.RAPIER.RigidBodyType.Dynamic, true);
    c.body.setLinvel({ x: Math.sin(yaw) * c.v, y: 0, z: Math.cos(yaw) * c.v }, true);
    c.body.setLinearDamping(0.3);
    c.body.setAngularDamping(0.8);
  }

  /** Per frame: spawn and clear round the player, draw every car where its body is. */
  update(dt: number, player: THREE.Vector3): void {
    const want = Math.round(MAX * this.density);
    for (const c of [...this.cars]) {
      if (c.wreck && c.body) {
        const b = c.body.translation();
        const r = c.body.rotation();
        c.pos.set(b.x, b.y, b.z);
        c.quat.set(r.x, r.y, r.z, r.w);
      }
      const t = c.pos;
      const near = Math.hypot(t.x - player.x, t.z - player.z);
      if (!c.body && near < SOLID) this.solid(c);
      else if (c.body && !c.wreck && near > UNSOLID) {
        this.physics.world.removeRigidBody(c.body);
        c.body = null;
      }
      const far = Math.hypot(t.x - player.x, t.z - player.z) > GONE;
      if (c.wreck) c.wreckAge += dt;
      const ended = !c.wreck && !c.road.closed && (c.s < 3 || c.s > c.road.length - 3);
      if (far || ended || (c.wreck && c.wreckAge > 90) || t.y < -50) this.remove(c);
    }
    while (this.cars.length > want) this.remove(this.cars[this.cars.length - 1]!);
    for (let k = 0; k < 3 && this.cars.length < want; k++) this.spawn(player.x, player.z);
    for (const c of this.cars) {
      this.m.compose(c.pos, c.quat, this.one);
      const sh = this.shapes[c.shape]!;
      for (const im of sh.parts) im.setMatrixAt(c.slot, this.m);
    }
    const used = this.shapes.map(() => 0);
    for (const c of this.cars) used[c.shape] = Math.max(used[c.shape]!, c.slot + 1);
    this.shapes.forEach((sh, k) => {
      for (const im of sh.parts) {
        im.count = used[k]!;
        im.instanceMatrix.needsUpdate = true;
      }
    });
  }

  get count(): number {
    return this.cars.length;
  }
}
