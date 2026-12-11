import * as THREE from 'three';
import type { Physics } from '../core/physics';
import type { Vehicle } from '../vehicle/Vehicle';

/** What the keys ask of the ghost this frame (-1..1 each, `fast` held or not). */
export interface NoClipMove {
  forward: number;
  turn: number;
  up: number;
  fast: boolean;
}

const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const SPEED = 25;
const FAST = 4;
const TURN_RATE = 1.9;

/**
 * No clip: the player's car becomes a ghost. Its body turns kinematic with its colliders switched
 * off (nothing touches it, it touches nothing), and the keys move it directly: no tyres, no
 * inertia, straight up and down. Leaving drops it back into the physics, upright, at rest.
 */
export class NoClip {
  active = false;
  private yaw = 0;
  private readonly pos = new THREE.Vector3();

  constructor(private readonly physics: Physics) {}

  enter(v: Vehicle): void {
    if (this.active) return;
    this.active = true;
    const body = v.body;
    const t = body.translation();
    const r = body.rotation();
    this.pos.set(t.x, t.y, t.z);
    // Heading only: the ghost flies level whatever the car was doing.
    _q.set(r.x, r.y, r.z, r.w);
    const fx = 2 * (_q.x * _q.z + _q.w * _q.y);
    const fz = 1 - 2 * (_q.x * _q.x + _q.y * _q.y);
    this.yaw = Math.atan2(fx, fz);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    body.setBodyType(this.physics.RAPIER.RigidBodyType.KinematicPositionBased, true);
    for (let i = 0; i < body.numColliders(); i++) body.collider(i).setEnabled(false);
    _q.setFromAxisAngle(_up, this.yaw);
    body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    for (const w of v.wheels) {
      w.hit = false;
      w.omega = 0;
    }
  }

  /** Back to driving, dropped onto the ground if the ghost was under it. */
  exit(v: Vehicle, groundHeight: (x: number, z: number) => number): void {
    if (!this.active) return;
    this.active = false;
    const body = v.body;
    for (let i = 0; i < body.numColliders(); i++) body.collider(i).setEnabled(true);
    body.setBodyType(this.physics.RAPIER.RigidBodyType.Dynamic, true);
    const g = groundHeight(this.pos.x, this.pos.z);
    v.placeAt(this.pos.x, Math.max(this.pos.y, Number.isFinite(g) ? g + 1 : this.pos.y), this.pos.z, this.yaw);
  }

  /** One fixed step of ghost flight. */
  step(v: Vehicle, dt: number, m: NoClipMove): void {
    if (!this.active) return;
    v.ghostStep();
    const speed = SPEED * (m.fast ? FAST : 1);
    this.yaw += m.turn * TURN_RATE * dt;
    this.pos.x += Math.sin(this.yaw) * m.forward * speed * dt;
    this.pos.z += Math.cos(this.yaw) * m.forward * speed * dt;
    this.pos.y += m.up * speed * 0.6 * dt;
    _q.setFromAxisAngle(_up, this.yaw);
    v.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y, z: this.pos.z });
    v.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
  }
}
