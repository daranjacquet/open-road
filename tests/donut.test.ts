import { describe, expect, it } from 'vitest';
import { CARS } from '../src/game/catalog';
import { FIXED_DT } from '../src/core/physics';
import { makeSim } from './helpers/sim';
import { drive, Keys } from './helpers/feel';

describe('standing donuts', () => {
  for (const def of CARS) {
    it(`${def.id}: floored at full lock from a standstill, spins on the spot without rolling over`, async () => {
      const { physics, car } = await makeSim(def.cfg);
      drive(physics, car, 1, () => ({}));
      const k = new Keys();
      const p0 = car.body.translation();
      const x0 = p0.x;
      const z0 = p0.z;
      let yaw = 0;
      let minUp = 1;
      let maxR = 0;
      drive(physics, car, 8, (_t, c) => {
        yaw += c.yawRate * FIXED_DT;
        const r = c.body.rotation();
        minUp = Math.min(minUp, 1 - 2 * (r.x * r.x + r.z * r.z));
        const p = c.body.translation();
        maxR = Math.max(maxR, Math.hypot(p.x - x0, p.z - z0));
        return { throttle: 1, steer: k.step(1) };
      });
      expect(minUp).toBeGreaterThan(0.85);
      expect(yaw / (2 * Math.PI)).toBeGreaterThan(2); // turns, to the left
      expect(maxR).toBeLessThan(12);
      // Let go of the wheel: the car drives off straight, the donut is over.
      const k2 = new Keys();
      drive(physics, car, 3, () => ({ throttle: 0.6, steer: k2.step(0) }));
      expect(Math.abs(car.yawRate)).toBeLessThan(0.3);
    }, 30_000);
  }

  it('a moving start at full lock does not turn into a donut', async () => {
    const { physics, car } = await makeSim(CARS[0]!.cfg);
    drive(physics, car, 20, (_t, c) => ({ throttle: Math.min(Math.max((40 - c.speedKmh) * 0.2, 0), 1) }));
    const k = new Keys();
    const s = drive(physics, car, 2, () => ({ throttle: 1, steer: k.step(1) }));
    expect(s.spun).toBe(false);
  });
});

describe('manual reverse', () => {
  it('reverse can be selected while still rolling forward: it brakes, then backs up', async () => {
    const { physics, car } = await makeSim(CARS[0]!.cfg);
    car.manual = true;
    drive(physics, car, 6, () => ({ throttle: 1 }));
    expect(car.speedKmh).toBeGreaterThan(20);
    while (car.gear > -1) car.shiftDown();
    expect(car.gear).toBe(-1);
    // The driven wheels turn backwards at once, though the car still rolls forward, the engine on
    // the limiter.
    let maxRpm = 0;
    drive(physics, car, 0.5, () => ((maxRpm = Math.max(maxRpm, car.rpm)), { throttle: 1 }));
    expect(maxRpm).toBeGreaterThan(car.cfg.engine.redlineRpm * 0.97);
    expect(car.vLong).toBeGreaterThan(2);
    const back = car.wheels.filter((w) => w.omega < -1).length;
    expect(back).toBeGreaterThanOrEqual(2);
    drive(physics, car, 8, () => ({ throttle: 1 }));
    expect(car.gear).toBe(-1);
    expect(car.vLong).toBeLessThan(-2);
    // And the other way: first gear while rolling back spins the wheels forwards.
    car.shiftUp();
    car.shiftUp();
    expect(car.gear).toBe(1);
    maxRpm = 0;
    drive(physics, car, 0.4, () => ((maxRpm = Math.max(maxRpm, car.rpm)), { throttle: 1 }));
    expect(maxRpm).toBeGreaterThan(car.cfg.engine.redlineRpm * 0.97);
    expect(car.vLong).toBeLessThan(0);
    expect(car.wheels.filter((w) => w.omega > 1).length).toBeGreaterThanOrEqual(2);
  });
});
