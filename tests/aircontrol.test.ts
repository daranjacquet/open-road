import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FIXED_DT } from '../src/core/physics';
import { CARS } from '../src/game/catalog';
import { makeSim } from './helpers/sim';

/** Pitch (nose up +) and bank (right side down +) of a car, in degrees. */
function attitude(q: THREE.Quaternion): { pitch: number; bank: number } {
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const l = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  return { pitch: Math.asin(f.y) * 57.3, bank: Math.asin(l.y) * 57.3 };
}

describe('cars in the air (keys turn them, like in action games)', () => {
  for (const def of CARS) {
    it(`${def.id}: W tips the nose down, S lifts it, A/D roll it; no key, no turning`, async () => {
      const fly = async (input: { throttle: number; brake: number; steer: number }, steps = 144) => {
        const { physics, car } = await makeSim(def.cfg, 0, 0, 0);
        car.placeAt(0, 60, 0, 0);
        for (let i = 0; i < steps; i++) {
          car.fixedUpdate(FIXED_DT, { ...input, handbrake: 0 });
          physics.step();
          car.afterPhysicsStep();
        }
        return attitude(car.currQuat);
      };
      const still = await fly({ throttle: 0, brake: 0, steer: 0 });
      const down = await fly({ throttle: 1, brake: 0, steer: 0 });
      const up = await fly({ throttle: 0, brake: 1, steer: 0 });
      const left = await fly({ throttle: 0, brake: 0, steer: 1 });
      const right = await fly({ throttle: 0, brake: 0, steer: -1 });
      console.log(def.id, '1.2 s:', JSON.stringify({ still, down, up, left, right }, (_k, v) => (typeof v === 'number' ? Math.round(v) : v)));
      expect(Math.abs(still.pitch)).toBeLessThan(2);
      expect(down.pitch).toBeLessThan(-35);
      expect(up.pitch).toBeGreaterThan(35);
      expect(left.bank).toBeLessThan(-35);
      expect(right.bank).toBeGreaterThan(35);
    });
  }

  it('a held key starts slowly and builds up (a tap only nudges the car)', async () => {
    const def = CARS[0]!;
    const { physics, car } = await makeSim(def.cfg, 0, 0, 0);
    car.placeAt(0, 80, 0, 0);
    const pitchAt: number[] = [];
    for (let i = 1; i <= 120; i++) {
      car.fixedUpdate(FIXED_DT, { throttle: 0, brake: 1, steer: 0, handbrake: 0 });
      physics.step();
      car.afterPhysicsStep();
      if (i % 30 === 0) pitchAt.push(attitude(car.currQuat).pitch);
    }
    // Degrees turned in each quarter second.
    const gained = pitchAt.map((p, i) => p - (i ? pitchAt[i - 1]! : 0));
    console.log('pitch each 0.25 s:', gained.map((g) => g.toFixed(1)).join(' '));
    expect(pitchAt[0]!).toBeLessThan(5);
    expect(gained[2]!).toBeGreaterThan(gained[0]! * 2.5);
    expect(gained[3]!).toBeGreaterThan(gained[1]!);
  });

  it('no turning while the body rests on something, unless the car is on its roof', async () => {
    const def = CARS[0]!;
    const run = async (upsideDown: boolean, steer: number): Promise<{ pitch: number; bank: number }> => {
      const { physics, car } = await makeSim(def.cfg, 0, 0, 0);
      const { RAPIER, world } = physics;
      // A narrow block under the belly, high enough for the wheels to hang free.
      const b = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, 1, 0));
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 1, 0.3), b);
      car.placeAt(0, 3, 0, 0);
      if (upsideDown) car.orient({ x: 0, y: 0, z: 1, w: 0 });
      for (let i = 0; i < 120; i++) {
        car.fixedUpdate(FIXED_DT, { throttle: 0, brake: steer === 0 ? 1 : 0, steer, handbrake: 0 });
        physics.step();
        car.afterPhysicsStep();
      }
      return attitude(car.currQuat);
    };
    const perched = await run(false, 0);
    const roof = await run(true, 1);
    const roofStill = await run(true, 0.01);
    console.log('perched, S held:', perched.pitch.toFixed(0), '· on its roof, A held:', roof.bank.toFixed(0), 'no key:', roofStill.bank.toFixed(0));
    expect(Math.abs(perched.pitch)).toBeLessThan(10);
    expect(Math.abs(roof.bank - roofStill.bank)).toBeGreaterThan(20);
  });
});

describe('keys held over a jump', () => {
  it('a key already held at takeoff turns nothing until it is pressed again', async () => {
    const def = CARS[0]!;
    const { physics, car } = await makeSim(def.cfg, 0, 0, 0);
    car.placeAt(0, 1, 0, 0);
    const step = (throttle: number, n: number): void => {
      for (let i = 0; i < n; i++) {
        car.fixedUpdate(FIXED_DT, { throttle, brake: 0, steer: 0, handbrake: 0 });
        physics.step();
        car.afterPhysicsStep();
      }
    };
    // Flat out on the ground, then thrown up high with the key still down.
    step(1, 120);
    const p = car.body.translation();
    car.body.setTranslation({ x: p.x, y: 60, z: p.z }, true);
    car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    step(1, 60);
    const held = attitude(car.currQuat);
    // Let go, press again: now it tips the nose down.
    step(0, 2);
    step(1, 144);
    const pressed = attitude(car.currQuat);
    console.log(def.id, 'held at takeoff:', held.pitch.toFixed(0), 'pressed again:', pressed.pitch.toFixed(0));
    expect(Math.abs(held.pitch)).toBeLessThan(8);
    expect(pressed.pitch).toBeLessThan(held.pitch - 30);
  });
});

describe('garage air drag', () => {
  it('less drag, higher top speed (the gearing follows)', async () => {
    const { applyTune, stockTune, suggestFinalDrive } = await import('../src/vehicle/tuning');
    const def = CARS.find((c) => c.id === 'sedan')!;
    const top = async (drag: number): Promise<number> => {
      const t = { ...stockTune(def.cfg), drag };
      t.finalDrive = suggestFinalDrive(def.cfg, t);
      const { physics, car } = await makeSim(applyTune(def.cfg, t), 0, 0, 0);
      for (let i = 0; i < 120 * 40; i++) {
        car.fixedUpdate(FIXED_DT, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
        physics.step();
        car.afterPhysicsStep();
      }
      return car.speedKmh;
    };
    const stock = await top(def.cfg.aero.cdA);
    const slippery = await top(def.cfg.aero.cdA * 0.4);
    console.log(`sedan after 40 s flat out: stock drag ${stock.toFixed(0)} km/h, 40 % drag ${slippery.toFixed(0)} km/h`);
    expect(slippery).toBeGreaterThan(stock + 20);
  }, 60_000);
});
