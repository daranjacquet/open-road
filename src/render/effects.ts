import * as THREE from 'three';
import { clamp } from '../core/math';
import type { Scrape } from '../damage/CrushSystem';
import type { DamageModel, ImpactInfo } from '../damage/DamageModel';
import type { Vehicle } from '../vehicle/Vehicle';
import { ParticlePool } from './particles';
import { SmokeClouds } from './smoke';

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const RUT_DIRT = new THREE.Color(0x1c1208);
const RUT_GRASS = new THREE.Color(0x1d2810);

interface MarkOptions {
  /** Ring buffer size: the oldest quad is reused, so the cost never grows. */
  max: number;
  color: number;
  opacity: number;
  /** Shortest quad (m): fewer, longer quads where the marks are laid all the time. */
  minLen: number;
  /** Seconds before a mark has faded out (0: it stays until the ring buffer reuses it). */
  life: number;
}

/**
 * Tyre marks: a ring buffer of flat quads laid between successive contact points of a tyre, one
 * instanced mesh (one draw call). Each quad remembers when it was laid; with a lifetime the shader
 * fades it out, so old marks vanish before their slot is reused.
 */
class SkidMarks {
  readonly mesh: THREE.InstancedMesh;
  private cursor = 0;
  private readonly last: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private readonly has = [false, false, false, false];
  private readonly birth: THREE.InstancedBufferAttribute;
  private readonly time = { value: 0 };

  constructor(private readonly o: MarkOptions) {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    this.birth = new THREE.InstancedBufferAttribute(new Float32Array(o.max).fill(-1e6), 1);
    this.birth.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBirth', this.birth);
    const mat = new THREE.MeshBasicMaterial({ color: o.color, transparent: true, opacity: o.opacity, depthWrite: false });
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -6;
    if (o.life > 0) {
      const time = this.time;
      const life = o.life.toFixed(2);
      mat.onBeforeCompile = (sh) => {
        sh.uniforms['uTime'] = time;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aBirth;\nuniform float uTime;\nvarying float vAge;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAge = uTime - aBirth;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vAge;')
          .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(${life} * 0.4, ${life}, vAge);`);
      };
    }
    this.mesh = new THREE.InstancedMesh(geo, mat, o.max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (o.life > 0) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(o.max * 3).fill(1), 3);
  }

  /** Advance the fade clock. */
  tick(dt: number): void {
    this.time.value += dt;
  }

  /** Lay the next stretch of mark for one wheel, tinted by `tint` (fading marks only). */
  add(wheel: number, x: number, y: number, z: number, width: number, tint?: THREE.Color): void {
    if (this.has[wheel]) {
      const a = this.last[wheel]!;
      const dx = x - a.x;
      const dy = y - a.y;
      const dz = z - a.z;
      const len = Math.hypot(dx, dz);
      if (len > 2.5) {
        a.set(x, y, z); // a jump or a teleport: start a new trail
      } else if (len > this.o.minLen) {
        // Lay the quad along the slope as well as the heading, so it hugs hills.
        _z.set(dx, dy, dz).normalize();
        _x.crossVectors(UP, _z).normalize();
        _y.crossVectors(_z, _x);
        _m.makeBasis(_x.multiplyScalar(width), _y, _z.multiplyScalar(Math.hypot(len, dy) * 1.15));
        _p.set((x + a.x) / 2, (y + a.y) / 2 + 0.03, (z + a.z) / 2);
        _m.setPosition(_p);
        const i = this.cursor;
        this.mesh.setMatrixAt(i, _m);
        if (this.o.life > 0) {
          this.mesh.setColorAt(i, tint ?? _c.setScalar(1));
          this.birth.setX(i, this.time.value);
          this.birth.needsUpdate = true;
          this.mesh.instanceColor!.needsUpdate = true;
        }
        this.cursor = (i + 1) % this.o.max;
        this.mesh.count = Math.min(this.mesh.count + 1, this.o.max);
        this.mesh.instanceMatrix.needsUpdate = true;
        a.set(x, y, z);
      }
    } else {
      this.last[wheel]!.set(x, y, z);
      this.has[wheel] = true;
    }
  }

  lift(wheel: number): void {
    this.has[wheel] = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/** Visual effects: crash sparks and debris dust, engine smoke, tyre smoke and dust, skid marks. */
export class Effects {
  readonly group = new THREE.Group();
  private readonly sparks = new ParticlePool({ capacity: 900, additive: true, gravity: -9.8, drag: 0.6, sizeScale: 600 });
  private readonly smoke = new ParticlePool({ capacity: 1400, gravity: 0.6, drag: 0.8, sizeScale: 600 });
  private readonly skids = new SkidMarks({ max: 3000, color: 0x050505, opacity: 0.55, minLen: 0.12, life: 0 });
  /** Ruts in dirt, gravel and grass: laid whenever a tyre rolls there, gone after half a minute. */
  private readonly ruts = new SkidMarks({ max: 4000, color: 0xffffff, opacity: 0.72, minLen: 0.35, life: 30 });
  /** Tyre smoke: big lingering clouds when the tyres slide on asphalt (drifts, burnouts, lock-ups). */
  private readonly tyreSmoke = new SmokeClouds(1800);
  private smokeCarry = 0;
  private wheelSmoke = [0, 0, 0, 0];
  /** Set by impacts, read by the camera rig (metres of shake). */
  shake = 0;

  constructor(
    private readonly vehicle: Vehicle,
    private readonly damage: DamageModel,
  ) {
    this.group.add(this.skids.mesh, this.ruts.mesh, this.tyreSmoke.mesh, this.smoke.points, this.sparks.points);
    this.group.renderOrder = 5;
    damage.addImpactListener((i) => this.impact(i));
  }

  private impact(i: ImpactInfo): void {
    const e = i.energy;
    const n = Math.min(Math.floor(e / 2500) + 1, 8);
    const k = clamp(i.speed / 12, 0.3, 1.5);
    for (let s = 0; s < n; s++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.8;
      this.sparks.spawn(
        i.point.x, i.point.y, i.point.z,
        i.normal.x * 3 * k * Math.random() + Math.cos(a) * r * 4 * k,
        1 + Math.random() * 4 * k,
        i.normal.z * 3 * k * Math.random() + Math.sin(a) * r * 4 * k,
        0.35 + Math.random() * 0.5, 0.07, 0.03, 1, 0.65 + Math.random() * 0.25, 0.2, 1,
      );
    }
    const puffs = Math.min(Math.floor(e / 14000), 2);
    for (let s = 0; s < puffs; s++) {
      this.smoke.spawn(
        i.point.x, i.point.y, i.point.z,
        (Math.random() - 0.5) * 2 + i.normal.x * 1.5, 0.5 + Math.random() * 1.5, (Math.random() - 0.5) * 2 + i.normal.z * 1.5,
        0.9 + Math.random() * 0.8, 0.5, 2.2, 0.55, 0.52, 0.5, 0.35,
      );
    }
    this.shake = Math.min(0.5, this.shake + Math.sqrt(e) / 3000);
  }

  /** Sparks where metal slides over something hard (once per physics step). */
  scrape(scrapes: readonly Scrape[], hard: (s: Scrape) => boolean): void {
    for (const s of scrapes) {
      if (Math.random() > s.speed * 0.025 || !hard(s)) continue;
      this.sparks.spawn(
        s.point.x, s.point.y, s.point.z,
        (Math.random() - 0.5) * 3, 0.4 + Math.random() * 1.8, (Math.random() - 0.5) * 3,
        0.25 + Math.random() * 0.35, 0.06, 0.03, 1, 0.6 + Math.random() * 0.3, 0.2, 1,
      );
    }
  }

  /** Shards when a window goes. */
  glassBurst(p: THREE.Vector3): void {
    for (let i = 0; i < 40; i++) {
      this.sparks.spawn(
        p.x + (Math.random() - 0.5) * 0.6, p.y + (Math.random() - 0.5) * 0.2, p.z + (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 5, 1 + Math.random() * 3, (Math.random() - 0.5) * 5,
        0.6 + Math.random() * 0.8, 0.05, 0.03, 0.75, 0.9, 1, 0.8,
      );
    }
    this.shake = Math.min(0.5, this.shake + 0.06);
  }

  update(dt: number, viewportHeight: number): void {
    const v = this.vehicle;

    // Engine smoke from the front of the car once the engine is hurt.
    const eng = this.damage.engine;
    if (eng > 0.3) {
      const rate = 6 + eng * 30;
      this.smokeCarry += rate * dt;
      while (this.smokeCarry >= 1) {
        this.smokeCarry -= 1;
        _v.set((Math.random() - 0.5) * 0.4, 0.2, 1.1).applyQuaternion(v.currQuat).add(v.currPos);
        const dark = clamp((eng - 0.5) * 2, 0, 1);
        const c = 0.85 - dark * 0.7;
        this.smoke.spawn(_v.x, _v.y + 0.35, _v.z, (Math.random() - 0.5) * 0.6, 1.2 + Math.random(), (Math.random() - 0.5) * 0.6, 1.6 + Math.random() * 0.8, 0.35, 1.8, c, c, c, 0.5);
      }
    }

    // Tyre smoke, dust, skid marks and ruts.
    this.ruts.tick(dt);
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i]!;
      if (!w.hit) {
        this.skids.lift(i);
        this.ruts.lift(i);
        continue;
      }
      // How hard the patch slides over the ground: wheelspin, lock-up or a sideways tyre.
      const slide = w.slideSpeed;
      const sliding = slide > 2.2 && (v.speed > 1.5 || Math.abs(w.omega) > 8);
      if (sliding && w.surface === 'asphalt') {
        this.skids.add(i, w.contactPoint.x, w.contactPoint.y, w.contactPoint.z, w.width * 0.85);
        const k = clamp((slide - 2.2) / 9, 0, 1.4);
        this.wheelSmoke[i]! += dt * (12 + 55 * k);
        const lv = v.body.linvel();
        while (this.wheelSmoke[i]! >= 1) {
          this.wheelSmoke[i]! -= 1;
          // Out of the back of the tyre, carried a little by the car, then left hanging in the air.
          this.tyreSmoke.spawn(
            w.contactPoint.x + (Math.random() - 0.5) * 0.4, w.contactPoint.y + 0.25 + Math.random() * 0.15, w.contactPoint.z + (Math.random() - 0.5) * 0.4,
            lv.x * 0.35 + (Math.random() - 0.5) * 1.6, 0.25 + Math.random() * 0.5, lv.z * 0.35 + (Math.random() - 0.5) * 1.6,
            2.4 + Math.random() * 1.8, 0.7 + Math.random() * 0.3, 3.4 + k * 2.4 + Math.random() * 0.8, 0.3 + 0.35 * Math.min(k, 1), 0.9 + Math.random() * 0.1,
          );
        }
      } else {
        this.skids.lift(i);
      }
      if (w.surface === 'asphalt') this.ruts.lift(i);
      else if (v.speed > 0.8 || Math.abs(w.omega) > 4) {
        // Brown ruts in dirt, flattened dark green in grass; a sliding or spinning tyre digs darker.
        const dig = 1 - 0.4 * clamp(slide / 8, 0, 1);
        _c.copy(w.surface === 'dirt' ? RUT_DIRT : RUT_GRASS).multiplyScalar(dig);
        this.ruts.add(i, w.contactPoint.x, w.contactPoint.y, w.contactPoint.z, w.width * 0.9, _c);
      }
      if (!(sliding && w.surface === 'asphalt')) {
        if (w.surface !== 'asphalt' && v.speed > 6) {
          this.wheelSmoke[i]! += dt * clamp(v.speed / 8, 0, 6);
          while (this.wheelSmoke[i]! >= 1) {
            this.wheelSmoke[i]! -= 1;
            const dust = w.surface === 'dirt' ? [0.62, 0.5, 0.36] : [0.45, 0.55, 0.32];
            this.smoke.spawn(w.contactPoint.x, w.contactPoint.y + 0.05, w.contactPoint.z, (Math.random() - 0.5) * 1.5, 0.5 + Math.random() * 0.8, (Math.random() - 0.5) * 1.5, 0.8 + Math.random() * 0.6, 0.3, 1.3, dust[0]!, dust[1]!, dust[2]!, 0.22);
          }
        }
      }
    }

    this.sparks.update(dt, viewportHeight);
    this.smoke.update(dt, viewportHeight);
    this.tyreSmoke.update(dt);
  }

  dispose(): void {
    this.sparks.dispose();
    this.smoke.dispose();
    this.tyreSmoke.dispose();
    this.skids.dispose();
    this.ruts.dispose();
  }
}
