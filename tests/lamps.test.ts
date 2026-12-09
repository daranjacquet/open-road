import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createPhysics, GROUP, groups } from '../src/core/physics';
import { Furniture } from '../src/world/furniture';
import { lampPosts } from '../src/world/roads';

describe('road lamp posts', () => {
  it('stay standing on a hillside until something hits them', async () => {
    const physics = await createPhysics();
    const { RAPIER, world } = physics;
    // A 35 % slope, the post's foot just clear of its highest point (as placed beside a road).
    const slope = Math.atan(0.35);
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation({ x: 0, y: 0, z: Math.sin(slope / 2), w: Math.cos(slope / 2) }));
    world.createCollider(RAPIER.ColliderDesc.cuboid(50, 1, 50).setTranslation(0, -1, 0).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), ground);
    const fur = new Furniture();
    const mat = new THREE.MeshStandardMaterial();
    lampPosts(fur, [{ x: 0, y: 0.2 * 0.35 + 0.04, z: 0, hx: 0, hy: 9.8, hz: 1.9, yaw: 0 }], { post: mat, lamp: mat });
    fur.finish(physics);
    for (let k = 0; k < 600; k++) physics.step();
    fur.update();
    const m = new THREE.Matrix4();
    fur.meshes.get('pole')!.getMatrixAt(0, m);
    expect(new THREE.Vector3(0, 1, 0).transformDirection(m).y).toBeGreaterThan(0.99);
  });

  it('stand still until hit, then fall over', async () => {
    const physics = await createPhysics();
    const { RAPIER, world } = physics;
    const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(100, 1, 100).setCollisionGroups(groups(GROUP.WORLD, 0xffff)), ground);
    const fur = new Furniture();
    const mat = new THREE.MeshStandardMaterial();
    lampPosts(fur, [{ x: 0, y: 0.02, z: 0, hx: 1.9, hy: 9.8, hz: 0, yaw: Math.PI / 2 }], { post: mat, lamp: mat });
    fur.finish(physics);
    expect(fur.count).toBe(1);
    const pole = fur.meshes.get('pole')!;
    const top = (): THREE.Vector3 => {
      const m = new THREE.Matrix4();
      pole.getMatrixAt(0, m);
      return new THREE.Vector3(0, 1, 0).applyMatrix4(m);
    };
    for (let k = 0; k < 60; k++) physics.step();
    fur.update();
    expect(top().y).toBeGreaterThan(9.5);
    // A 1.5 t block at 50 km/h into the post.
    const car = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(-6, 0.8, 0).setLinvel(14, 0, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(2, 0.7, 0.9).setMass(1500).setCollisionGroups(groups(GROUP.CHASSIS, 0xffff)), car);
    for (let k = 0; k < 180; k++) {
      physics.step();
      fur.update();
    }
    expect(top().y).toBeLessThan(4);
  });
});
