import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createPhysics, FIXED_DT, GROUP, groups } from '../src/core/physics';
import { CARS } from '../src/game/catalog';
import { GameCar } from '../src/game/GameCar';
import { readRelief } from './helpers/map';
import { loadModels } from './helpers/models';
import { Vehicle } from '../src/vehicle/Vehicle';
import { DRIFT, LIMIT, NO_ROADS, PADS, RACE, RESERVOIR, reservoirDistance, WATER_LEVEL } from '../src/world/layout';
import { roadSurfaces, surfaceOf, TUNNEL_COVER } from '../src/world/roadline';
import { createTerrainCollider } from '../src/world/terrain';
import { TrackLine } from '../src/world/track';
import { suspensionOf } from '../src/world/suspension';
import { buildTunnels, tunnelMaterials, tunnelsOf } from '../src/world/tunnel';
import { generateWorld, type World } from '../src/world/worldgen';

let world: World;
beforeAll(() => {
  const t0 = performance.now();
  world = generateWorld(undefined, { relief: readRelief() });
  console.log('world generated in', (performance.now() - t0).toFixed(0), 'ms');
}, 60_000);

describe('world generation', () => {
  it('is deterministic', () => {
    const again = generateWorld(undefined, { relief: readRelief() });
    let diff = 0;
    for (let i = 0; i < again.hm.heights.length; i += 97) diff = Math.max(diff, Math.abs(again.hm.heights[i]! - world.hm.heights[i]!));
    expect(diff).toBe(0);
  });

  it('keeps every road within its grade, inside the world and out of the water', () => {
    for (const r of world.roads) {
      expect(r.maxGradeOver(10), r.def.id).toBeLessThan((r.def.maxGrade ?? 0.09) + 0.012);
      for (let i = 0; i < r.n; i += 5) {
        expect(Math.abs(r.x[i]!), r.def.id).toBeLessThan(LIMIT - 60);
        expect(Math.abs(r.z[i]!), r.def.id).toBeLessThan(LIMIT - 60);
        expect(r.y[i]!, `${r.def.id} above the sea`).toBeGreaterThan(WATER_LEVEL + 1);
        if (reservoirDistance(r.x[i]!, r.z[i]!) < 4) expect(r.y[i]!, `${r.def.id} over the reservoir`).toBeGreaterThan(RESERVOIR.y + 1);
      }
    }
  });

  it('joins the roads end to end (no step where one meets another)', () => {
    for (const r of world.roads) {
      if (r.closed) continue;
      for (const end of [0, r.n - 1]) {
        for (const o of world.roads) {
          if (o === r) continue;
          const near = o.nearest(r.x[end]!, r.z[end]!);
          if (near.dist < 8) expect(Math.abs(o.y[near.i]! - r.y[end]!), `${r.def.id} meets ${o.def.id}`).toBeLessThan(0.3);
        }
      }
    }
  });

  it('keeps the ground flat under the airport, downtown, the port and the circuits', () => {
    const { hm } = world;
    const points: [number, number, number][] = [];
    for (const p of PADS.filter((q) => !q.natural && q.rect)) {
      const [x0, z0, x1, z1] = p.rect!;
      for (const fx of [0.1, 0.5, 0.9]) for (const fz of [0.1, 0.5, 0.9]) points.push([x0 + (x1 - x0) * fx, z0 + (z1 - z0) * fz, p.y]);
    }
    for (const def of [RACE, DRIFT]) {
      const line = new TrackLine(def);
      for (let i = 0; i < line.n; i += 25) {
        for (const off of [0, def.width / 2 + def.runoff]) points.push([line.x[i]! + line.leftX(i) * off, line.z[i]! + line.leftZ(i) * off, def.y ?? 0]);
      }
    }
    for (const [x, z, y] of points) {
      // Roads crossing a flat area sit a few centimetres on top of it, and their earthworks (an
      // embankment's foot) reach a little way in.
      if (world.roads.some((r) => r.nearest(x, z).dist < r.def.width / 2 + 40)) continue;
      expect(Math.abs(hm.heightAt(x, z) - y), `${x}, ${z}`).toBeLessThan(0.05);
    }
  });

  it('keeps the circuits and their run-off flat even where a road passes close by', () => {
    const { hm } = world;
    for (const def of [RACE, DRIFT]) {
      const line = new TrackLine(def);
      for (let i = 0; i < line.n; i += 2) {
        for (const off of [-1, -0.5, 0, 0.5, 1].map((f) => f * (def.width / 2 + def.runoff))) {
          const x = line.x[i]! + line.leftX(i) * off;
          const z = line.z[i]! + line.leftZ(i) * off;
          // Only a road's own ground (an access road at a gate) may differ.
          if (world.roads.some((r) => r.nearest(x, z).dist < r.def.width / 2 + 6)) continue;
          expect(Math.abs(hm.heightAt(x, z) - (def.y ?? 0)), `${def.id} ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeLessThan(0.05);
        }
      }
    }
  });

  it('never lets the ground poke through the asphalt, junctions included', () => {
    const { hm } = world;
    const surfaces = roadSurfaces(world.roads);
    let worst = -Infinity;
    let where = '';
    world.roads.forEach((r, ri) => {
      const hw = r.def.width / 2;
      for (let i = 0; i < r.n; i++) {
        // Underground: the hillside is over the road there (the tunnel's own walls and vault).
        if (r.tunnel && i >= r.tunnel[0] && i <= r.tunnel[1]) continue;
        for (const f of [-1, -0.5, 0, 0.5, 1]) {
          const off = f * hw;
          // A dirt track's edges may wear into the ground by a few centimetres (it banks up
          // beside it); its middle stays clear.
          const slack = surfaceOf(r, i) === 'gravel' && Math.abs(f) === 1 ? 0.04 : 0;
          const d = hm.heightAt(r.x[i]! + r.leftX(i) * off, r.z[i]! + r.leftZ(i) * off) - surfaces[ri]!(i, off) - slack;
          if (d > worst) {
            worst = d;
            where = `${r.def.id} sample ${i}/${r.n} offset ${off}`;
          }
        }
      }
    });
    console.log('highest ground relative to the asphalt', worst.toFixed(3), 'm at', where);
    expect(worst).toBeLessThan(0);
  });

  it('runs the tunnel road under the ridge, with rock over it all the way', () => {
    const r = world.roads.find((q) => q.def.id === 'tunnel')!;
    expect(r.tunnel).not.toBeNull();
    const [a, b] = r.tunnel!;
    expect((b - a) * r.ds).toBeGreaterThan(400);
    for (let i = a; i <= b; i++) expect(r.ground[i]! - r.y[i]!).toBeGreaterThan(TUNNEL_COVER - 0.5);
    // The portals' cuttings bite into the first few metres; past them the hillside is untouched.
    const inner = Math.round(30 / r.ds);
    for (let i = a + inner; i <= b - inner; i++) expect(world.hm.heightAt(r.x[i]!, r.z[i]!) - r.y[i]!).toBeGreaterThan(TUNNEL_COVER - 0.5);
    // Gentle inside, and the ground at each portal comes down to the road (a cutting into it).
    expect(Math.abs(r.y[b]! - r.y[a]!) / ((b - a) * r.ds)).toBeLessThan(0.065);
    for (const p of [a - 3, b + 3]) expect(world.hm.heightAt(r.x[p]!, r.z[p]!)).toBeLessThan(r.y[p]!);
  });

  it('matches the physics heightfield exactly', async () => {
    const physics = await createPhysics();
    createTerrainCollider(physics, world.hm);
    physics.world.step();
    const { RAPIER } = physics;
    let worst = 0;
    for (let k = 0; k < 400; k++) {
      const x = ((k * 7919) % 5800) - 2900 + 0.37;
      const z = ((k * 104729) % 5800) - 2900 + 0.61;
      const hit = physics.world.castRay(new RAPIER.Ray({ x, y: 1000, z }, { x: 0, y: -1, z: 0 }), 2000, true);
      expect(hit).not.toBeNull();
      worst = Math.max(worst, Math.abs(1000 - hit!.timeOfImpact - world.hm.heightAt(x, z)));
    }
    expect(worst).toBeLessThan(0.01);
  });
});

describe('driving the new roads', () => {
  it('a sedan climbs the steepest stretch of the touge from a standstill', async () => {
    const pass = world.roads.find((r) => r.def.id === 'touge')!;
    // Steepest 40 m uphill on a straight (the car drives with the wheel centred), away from
    // bridges (the heightfield is carved to the road there).
    let best = 0;
    let at = 0;
    const k = 20;
    for (let i = 5; i + k + 10 < pass.n; i++) {
      if (pass.bridge[i] || pass.bridge[i + k]) continue;
      const turn = Math.abs(
        Math.atan2(
          pass.tx[i - 5]! * pass.tz[i + k + 10]! - pass.tz[i - 5]! * pass.tx[i + k + 10]!,
          pass.tx[i - 5]! * pass.tx[i + k + 10]! + pass.tz[i - 5]! * pass.tz[i + k + 10]!,
        ),
      );
      if (turn > 0.15) continue;
      const g = (pass.y[i + k]! - pass.y[i]!) / (k * pass.ds);
      if (g > best) {
        best = g;
        at = i;
      }
    }
    const physics = await createPhysics();
    createTerrainCollider(physics, world.hm);
    const def = CARS.find((c) => c.id === 'sedan')!;
    const start = Math.max(0, at - 5);
    const yaw = Math.atan2(pass.tx[start]!, pass.tz[start]!);
    const car = new Vehicle(physics, def.cfg, pass.x[start]!, pass.z[start]!, yaw);
    car.placeAt(pass.x[start]!, pass.y[start]! + 0.9, pass.z[start]!, yaw);
    // 4 s: still on the straight (the wheel stays centred, so a bend would end the run).
    for (let i = 0; i < 120 * 4; i++) {
      car.fixedUpdate(FIXED_DT, { throttle: 0.7, brake: 0, steer: 0, handbrake: 0 });
      physics.step();
      car.afterPhysicsStep();
    }
    const p = car.body.translation();
    if (process.env.DBG)
      process.stdout.write(
        `climb at ${at}/${pass.n} grade ${best.toFixed(3)} rose ${(p.y - pass.y[start]!).toFixed(2)} speed ${car.speedKmh.toFixed(0)} off ${pass.nearest(p.x, p.z).dist.toFixed(1)} y-road ${(p.y - pass.y[pass.nearest(p.x, p.z).i]!).toFixed(2)}\n`,
      );
    expect(best).toBeGreaterThan(0.07);
    expect(p.y - pass.y[start]!).toBeGreaterThan(1.5);
    // 11 % at 70 % throttle: a family car pulls away up it.
    expect(car.speedKmh).toBeGreaterThan(20);
  }, 60_000);
});

describe('road quality', () => {
  it('never changes grade abruptly (rounded vertical curves)', () => {
    for (const r of world.roads) {
      const k = Math.round(10 / r.ds);
      let worst = 0;
      let at = 0;
      // Away from the junctions at the ends (there the road takes the other one's grade).
      const end = Math.round(24 / r.ds);
      for (let i = k + end; i + k + end < r.n; i++) {
        const d = Math.abs(r.slope(i + k) - r.slope(i - k));
        if (d > worst) {
          worst = d;
          at = i;
        }
      }
      // Over 20 m the grade changes by at most 5 points (a crest or a dip you drive through); a
      // rally stage, built steeper, keeps its crests a little sharper.
      const most = Math.max(0.05, (r.def.maxGrade ?? 0.08) * 0.55);
      expect(worst, `${r.def.id} at ${r.x[at]?.toFixed(0)},${r.z[at]?.toFixed(0)}`).toBeLessThan(most);
    }
  });

  it('has no corner tighter than a hairpin (and the highway only wide curves)', () => {
    for (const r of world.roads) {
      const k = Math.round(6 / r.ds);
      let tightest = Infinity;
      // The last metres into a junction turn onto the other road: not a corner of this one.
      const end = r.closed ? 0 : Math.round(60 / r.ds);
      for (let i = k + end; i + k + end < r.n; i++) {
        const ax = r.x[i - k]!,
          az = r.z[i - k]!,
          bx = r.x[i]!,
          bz = r.z[i]!,
          cx = r.x[i + k]!,
          cz = r.z[i + k]!;
        const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        const R = (Math.hypot(bx - ax, bz - az) * Math.hypot(cx - bx, cz - bz) * Math.hypot(cx - ax, cz - az)) / (2 * Math.abs(cross) || 1e-9);
        tightest = Math.min(tightest, R);
      }
      const least = (r.def.lanes ?? 1) >= 2 ? 200 : 9;
      expect(tightest, r.def.id).toBeGreaterThan(least);
    }
  });

  it('meets the ground at its edges: no drop beside the shoulder, no ridge over it', () => {
    for (const r of world.roads) {
      const hw = r.def.width / 2;
      let worst = 0;
      let at = '';
      let bad = 0;
      let count = 0;
      for (let i = 10; i < r.n - 10; i += 7) {
        // Bridges and their abutments, tunnels and their portals: walls, not earthworks.
        if (r.bridge.slice(Math.max(0, i - 8), i + 9).some((b) => b === 1)) continue;
        if (r.tunnel && i >= r.tunnel[0] - 15 && i <= r.tunnel[1] + 15) continue;
        // Junctions: other roads' surfaces and pads are allowed there.
        const px = r.x[i]!;
        const pz = r.z[i]!;
        if (world.roads.some((o) => o !== r && o.nearest(px, pz).dist < o.def.width / 2 + hw + 25)) continue;
        for (const side of [1, -1]) {
          const off = (hw + 2) * side;
          const g = world.hm.heightAt(px + r.leftX(i) * off, pz + r.leftZ(i) * off);
          const d = Math.abs(g - r.y[i]!);
          count++;
          if (d > 0.8) bad++;
          if (d > worst) {
            worst = d;
            at = `${px.toFixed(0)},${pz.toFixed(0)}`;
          }
        }
      }
      // A few spots where two roads' earthworks meet may be off by a little more.
      expect(bad, `${r.def.id}: worst ${worst.toFixed(2)} m at ${at}`).toBeLessThanOrEqual(Math.max(1, count * 0.02));
      expect(worst, `${r.def.id} at ${at}`).toBeLessThan(2.5);
    }
  });
});

describe('where roads meet', () => {
  it('a road crossing another away from their ends is either level with it or clear over or under it', () => {
    const bad: string[] = [];
    const roads = world.roads;
    for (let a = 0; a < roads.length; a++) {
      for (let b = a + 1; b < roads.length; b++) {
        const A = roads[a]!;
        const B = roads[b]!;
        let last = -99;
        for (let i = 0; i < A.n; i++) {
          let nn = B.nearest(A.x[i]!, A.z[i]!);
          if (nn.dist > 1.5 || i - last < 20) continue;
          // On to the very crossing (the closest sample), not the first within 1.5 m of it: on a
          // street climbing even 5 % that would be a few centimetres up or down the slope.
          while (i + 1 < A.n) {
            const next = B.nearest(A.x[i + 1]!, A.z[i + 1]!);
            if (next.dist >= nn.dist) break;
            nn = next;
            i++;
          }
          if (!A.closed && Math.min(i, A.n - 1 - i) * A.ds < 30) continue;
          if (!B.closed && Math.min(nn.i, B.n - 1 - nn.i) * B.ds < 30) continue;
          last = i;
          const level = B.crossings.some((c) => c.other === A && Math.abs(c.i - nn.i) < 10) || A.crossings.some((c) => c.other === B && Math.abs(c.i - i) < 10);
          const dy = Math.abs(A.y[i]! - B.y[nn.i]!);
          if (level ? dy > 0.05 : dy < 5) bad.push(`${A.def.id} x ${B.def.id} at ${A.x[i]!.toFixed(0)},${A.z[i]!.toFixed(0)}: ${dy.toFixed(1)} m apart`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('ground kept clear', () => {
  it('has no road across the towers that stand out of the massif', () => {
    for (const r of world.roads) {
      for (let i = 0; i < r.n; i++) {
        const inside = NO_ROADS.some(([x, z, rad]) => Math.hypot(r.x[i]! - x, r.z[i]! - z) < rad);
        expect(inside, `${r.def.id} sample ${i}`).toBe(false);
      }
    }
  });
});

describe('the roundabouts', () => {
  it('have a raised island inside the ring, level in the middle', () => {
    const rings = world.roads.filter((r) => r.def.island);
    expect(rings.length).toBeGreaterThan(1);
    for (const ring of rings) {
      let cx = 0;
      let cz = 0;
      for (let i = 0; i < ring.n; i++) {
        cx += ring.x[i]! / ring.n;
        cz += ring.z[i]! / ring.n;
      }
      // Past the apron, the grass stands above the ring, kerb high or more.
      for (let i = 0; i < ring.n; i += 8) {
        const dx = cx - ring.x[i]!;
        const dz = cz - ring.z[i]!;
        const l = Math.hypot(dx, dz);
        const o = ring.def.width / 2 + 6;
        expect(world.hm.heightAt(ring.x[i]! + (dx / l) * o, ring.z[i]! + (dz / l) * o)).toBeGreaterThan(ring.y[i]! + 0.05);
      }
      const mid = world.hm.heightAt(cx, cz);
      for (const [x, z] of [
        [8, 0],
        [0, 8],
        [-8, 0],
        [0, -8],
      ] as const)
        expect(Math.abs(world.hm.heightAt(cx + x, cz + z) - mid)).toBeLessThan(0.05);
    }
  });

  it('bring every road in square to the ring, never three road ends in one point', () => {
    for (const ring of world.roads.filter((r) => r.def.island)) {
      for (const road of world.roads) {
        if (road === ring || road.closed) continue;
        for (const end of [0, road.n - 1]) {
          const q = ring.nearest(road.x[end]!, road.z[end]!);
          if (q.dist > 1) continue;
          // The road's heading 20 m out, against the ring's radius there.
          const k = end === 0 ? Math.round(20 / road.ds) : road.n - 1 - Math.round(20 / road.ds);
          const cosA = Math.abs(road.tx[k]! * ring.leftX(q.i) + road.tz[k]! * ring.leftZ(q.i));
          expect(cosA, `${road.def.id} into ${ring.def.id}`).toBeGreaterThan(0.8);
        }
      }
    }
  });
});

describe('the suspension bridge', () => {
  it('crosses the strait straight, with a long main span between its towers', () => {
    const r = world.roads.find((q) => q.def.id === 'islet')!;
    const s = suspensionOf(r)!;
    expect(s).not.toBeNull();
    expect((s.t2 - s.t1) * r.ds).toBeGreaterThan(180);
    const h1 = Math.atan2(r.tx[s.start]!, r.tz[s.start]!);
    const h2 = Math.atan2(r.tx[s.end]!, r.tz[s.end]!);
    expect(Math.abs(h1 - h2)).toBeLessThan(0.15);
    // Over open water between the towers.
    for (let i = s.t1; i <= s.t2; i += 10) expect(r.ground[i]!).toBeLessThan(WATER_LEVEL);
  });
});

describe('the tunnel', () => {
  beforeAll(loadModels, 60_000);

  /**
   * A car with its crumple zones (they probe the world too) driven along the tunnel road from
   * sample `from` for `seconds`, the way the game does it: no contact with the hillside's
   * heightfield while in the tunnel's corridor.
   */
  async function drive(from: number, dir: 1 | -1, seconds: number): Promise<{ at: number; off: number; lift: number; speed: number; crushKJ: number }> {
    const physics = await createPhysics();
    const { RAPIER } = physics;
    createTerrainCollider(physics, world.hm);
    const tunnels = tunnelsOf(world.roads);
    buildTunnels(physics, tunnels, tunnelMaterials());
    const t = tunnels[0]!;
    const r = t.road;
    // The road itself: boxes under its samples (the game uses a trimesh).
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    for (let i = Math.max(0, t.a - 60); i < Math.min(r.n - 1, t.b + 60); i++) {
      const len = Math.hypot(r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!);
      const yaw = Math.atan2(r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!);
      // Tilted to the grade, so the boxes meet without steps.
      q.setFromEuler(e.set(-Math.atan2(r.y[i + 1]! - r.y[i]!, len), yaw, 0));
      physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(r.def.width / 2, 0.25, len / 2 + 0.05)
          .setTranslation((r.x[i]! + r.x[i + 1]!) / 2, (r.y[i]! + r.y[i + 1]!) / 2 - 0.25, (r.z[i]! + r.z[i + 1]!) / 2)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
        body,
      );
    }
    const def = CARS.find((c) => c.id === 'sedan')!;
    const yaw0 = Math.atan2(r.tx[from]! * dir, r.tz[from]! * dir);
    const car = new GameCar(physics, new THREE.Scene(), def, r.x[from]!, r.z[from]!, yaw0);
    const v = car.vehicle;
    v.placeAt(r.x[from]!, r.y[from]! + 0.9, r.z[from]!, yaw0);
    let idx = from;
    for (let k = 0; k < Math.round(seconds / FIXED_DT); k++) {
      const p = v.body.translation();
      v.setTerrainContact(!t.inside(p.x, p.y, p.z));
      // Keep to the road: steer towards a point ahead of the nearest sample (searched near the
      // last one, so a loop of the road further on does not confuse it).
      let bd = Infinity;
      for (let i = Math.max(0, idx - 8); i < Math.min(r.n, idx + 8); i++) {
        const d = (r.x[i]! - p.x) ** 2 + (r.z[i]! - p.z) ** 2;
        if (d < bd) {
          bd = d;
          idx = i;
        }
      }
      const ahead = Math.max(0, Math.min(r.n - 1, idx + 8 * dir));
      const rq = v.body.rotation();
      const heading = Math.atan2(2 * (rq.w * rq.y + rq.x * rq.z), 1 - 2 * (rq.y * rq.y + rq.x * rq.x));
      let err = Math.atan2(r.x[ahead]! - p.x, r.z[ahead]! - p.z) - heading;
      err = Math.atan2(Math.sin(err), Math.cos(err));
      car.fixedUpdate(FIXED_DT, { throttle: v.speedKmh < 80 ? 0.7 : 0, brake: 0, steer: Math.max(-1, Math.min(1, err * 2)), handbrake: 0 });
      physics.step();
      v.afterPhysicsStep();
    }
    const p = v.body.translation();
    const at = r.nearest(p.x, p.z);
    return { at: at.i, off: at.dist, lift: p.y - r.y[at.i]!, speed: v.speedKmh, crushKJ: (car.crush?.energy ?? 0) / 1000 };
  }

  it('lets a car drive in through either portal and out of the other, unharmed', async () => {
    const t = tunnelsOf(world.roads)[0]!;
    const r = t.road;
    const metres = (m: number): number => Math.round(m / r.ds);
    // In at the south portal, and out at the north one (from 120 m inside).
    for (const [from, dir, past] of [
      [t.a - metres(30), 1, t.a + metres(60)],
      [t.b - metres(120), 1, t.b + metres(25)],
      [t.b + metres(30), -1, t.b - metres(60)],
      [t.a + metres(120), -1, t.a - metres(25)],
    ] as const) {
      const run = await drive(from, dir, 9);
      console.log(
        'tunnel run from',
        from,
        dir > 0 ? 'on' : 'back',
        '->',
        run.at,
        'off',
        run.off.toFixed(1),
        'lift',
        run.lift.toFixed(2),
        run.speed.toFixed(0),
        'km/h, crush',
        run.crushKJ.toFixed(1),
        'kJ',
      );
      expect((run.at - past) * dir).toBeGreaterThan(0);
      expect(run.off).toBeLessThan(r.def.width / 2);
      expect(Math.abs(run.lift)).toBeLessThan(1.5);
      expect(run.speed).toBeGreaterThan(50);
      expect(run.crushKJ).toBeLessThan(1);
    }
  }, 120_000);
});

describe('rally stages', () => {
  it('times a run from the start gantry to the finish, and ignores a shortcut', async () => {
    const { StageTimer } = await import('../src/game/stage');
    for (const road of world.roads.filter((r) => r.def.stage)) {
      const st = road.def.stage!;
      const stage = { id: road.def.id, name: st.name, line: road, startI: Math.round(st.start * (road.n - 1)), finishI: Math.round(st.finish * (road.n - 1)) };
      // (A short hillclimb of a kilometre or so is a stage too.)
      expect(road.length, road.def.id).toBeGreaterThan(900);
      const timer = new StageTimer(stage, 'test');
      const v = 25; // m/s
      let t = 0;
      const drive = (from: number, to: number): void => {
        for (let s = from; s <= to; s += v / 60) {
          const p = road.at(s);
          t += 1 / 60;
          timer.update(p.x, p.z, t);
        }
      };
      const sStart = stage.startI * road.ds;
      const sFinish = stage.finishI * road.ds;
      drive(sStart - 50, sFinish + 20);
      expect(timer.state.last, road.def.id).not.toBeNull();
      expect(timer.state.last!).toBeCloseTo((sFinish - sStart) / v, 0);
      // Start again, then jump straight to the finish: no time.
      const before = timer.state.lap;
      drive(sStart - 30, sStart + 30);
      drive(sFinish - 20, sFinish + 20);
      expect(timer.state.lap).toBe(before);
    }
  });

  it('has hills and both asphalt and gravel on the rally stage', async () => {
    const { surfaceOf } = await import('../src/world/roadline');
    const stage = world.roads.find((r) => r.def.id === 'rally-south')!;
    const kinds = new Set<string>();
    let climb = 0;
    for (let i = 1; i < stage.n; i++) {
      kinds.add(surfaceOf(stage, i));
      climb += Math.max(0, stage.y[i]! - stage.y[i - 1]!);
    }
    expect([...kinds].sort()).toEqual(['asphalt', 'gravel']);
    expect(climb).toBeGreaterThan(40);
    expect(stage.length).toBeGreaterThan(2400);
  });
});
