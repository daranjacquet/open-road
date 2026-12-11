import { beforeAll, describe, expect, it } from 'vitest';
import { CITY_AREA, corners, planCity, WALK, type CityPlan } from '../src/world/cityplan';
import { WATER_LEVEL } from '../src/world/layout';
import { generateWorld, type World } from '../src/world/worldgen';
import { readRelief } from './helpers/map';

describe('the city on the bay', () => {
  let world: World;
  let plan: CityPlan;
  beforeAll(() => {
    world = generateWorld(undefined, { relief: readRelief() });
    plan = planCity(world.roads, world.hm);
  }, 120_000);

  it('has the twin towers, the landmark, a plaza and a car park on the downtown floor', () => {
    expect(plan.twins).toHaveLength(2);
    const [x0, z0, x1, z1] = plan.floor.rect;
    for (const [x, z] of [...plan.twins, plan.landmark!, plan.plaza!]) {
      expect(x > x0 && x < x1 && z > z0 && z < z1, `${x}, ${z}`).toBe(true);
      expect(world.hm.heightAt(x, z)).toBeCloseTo(plan.floor.y, 1);
    }
    expect(plan.carPark).toBeDefined();
    expect(plan.lots.length).toBeGreaterThan(500);
  });

  it('keeps every building off the roads (a pavement in front), out of the water and inside the city', () => {
    for (const l of plan.lots) {
      for (const [x, z] of [...corners(l), [l.x, l.z] as [number, number]]) {
        expect(x >= CITY_AREA.x0 && x <= CITY_AREA.x1 && z >= CITY_AREA.z0 && z <= CITY_AREA.z1).toBe(true);
        expect(world.hm.heightAt(x, z)).toBeGreaterThan(WATER_LEVEL + 1);
        for (const r of world.roads) {
          if (Math.abs(r.x[0]! - x) > 4000) continue;
          const q = r.nearest(x, z);
          // (The raster is 2 m: a corner may be up to a cell's diagonal closer.)
          expect(q.dist - r.def.width / 2, `${r.def.id} at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeGreaterThan(WALK - 1.5);
        }
      }
    }
  });

  it('never puts two buildings in the same place', () => {
    const area = (pts: [number, number][]): [number, number, number, number] => [
      Math.min(...pts.map((p) => p[0])),
      Math.min(...pts.map((p) => p[1])),
      Math.max(...pts.map((p) => p[0])),
      Math.max(...pts.map((p) => p[1])),
    ];
    const inside = (p: [number, number], poly: [number, number][]): boolean => {
      let s = 0;
      for (let a = 0; a < 4; a++) {
        const [ax, az] = poly[a]!;
        const [bx, bz] = poly[(a + 1) % 4]!;
        const c = (bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax);
        if (c !== 0) s += Math.sign(c);
      }
      return Math.abs(s) === 4;
    };
    const boxes = plan.lots.map((l) => corners(l, -0.1));
    for (let a = 0; a < boxes.length; a++) {
      const ba = area(boxes[a]!);
      for (let b = a + 1; b < boxes.length; b++) {
        const bb = area(boxes[b]!);
        if (ba[2] < bb[0] || bb[2] < ba[0] || ba[3] < bb[1] || bb[3] < ba[1]) continue;
        // A corner of one inside the other, or the centres inside each other.
        const hit = boxes[a]!.some((p) => inside(p, boxes[b]!)) || boxes[b]!.some((p) => inside(p, boxes[a]!)) || inside([plan.lots[a]!.x, plan.lots[a]!.z], boxes[b]!);
        expect(hit, `lots ${a} and ${b}`).toBe(false);
      }
    }
  });
});
