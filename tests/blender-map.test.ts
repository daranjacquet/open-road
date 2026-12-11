import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyMapRoads, BLENDER_MAP, decodeRelief, reliefField, roadProblems, type BlenderMap } from '../src/world/blendermap';
import { PADS, PLACES, PLANNED_ROADS, ROADS, WATER_LEVEL, WORLD_SIZE } from '../src/world/layout';
import type { RoadDef } from '../src/world/roadline';
import { BAKED_ROUTES } from '../src/world/routes.baked';
import { generateWorld, naturalRelief } from '../src/world/worldgen';
import { readRelief } from './helpers/map';

const map = (roads: BlenderMap['roads']): BlenderMap => ({ version: 1, terrain: null, roads });

describe('the map drawn in Blender', () => {
  it('redraws a road: its points, no longer planned, the rest of its settings kept', () => {
    const base = PLANNED_ROADS.find((d) => d.id === 'harbour')!;
    const out = applyMapRoads(PLANNED_ROADS, map([{ id: 'harbour', points: [[747, -2480], [700, -2800], [573, -3120]], width: 9 }]));
    const r = out.find((d) => d.id === 'harbour')!;
    expect(r.points).toEqual([[747, -2480], [700, -2800], [573, -3120]]);
    expect(r.plan).toBeUndefined();
    expect(r.width).toBe(9);
    expect(r.ramps).toBe(base.ramps);
    expect(out.indexOf(r)).toBe(PLANNED_ROADS.indexOf(base));
    // The plan itself is left as it was.
    expect(base.plan).toBeDefined();
  });

  it('adds a new road last, with defaults, and skips a broken one', () => {
    const out = applyMapRoads(PLANNED_ROADS, map([
      { id: 'my-road', points: [[0, 0], [100, 50]] },
      { id: 'bad', points: [[0, 0]] },
    ]));
    expect(out).toHaveLength(PLANNED_ROADS.length + 1);
    const r = out[out.length - 1]!;
    expect(r).toMatchObject({ id: 'my-road', name: 'my-road', width: 7 });
    expect(roadProblems({ id: 'x', points: [[0, 0], [1, 1]], width: 100 })).toHaveLength(1);
    expect(roadProblems({ id: 'x', points: [[0, 0], [1, 1]], surface: 'mud' as never })).toHaveLength(1);
  });

  it('reads the relief file: uint16 heights, bilinear between them', () => {
    const f = { file: 't.bin', n: 3, step: 10, offset: -200, scale: 0.01 };
    const raw = new Uint16Array([20000, 20100, 20200, 20000, 20000, 20000, 20000, 20000, 21000]);
    const r = decodeRelief(raw.buffer, f);
    expect(r.heights[1]).toBeCloseTo(1, 5);
    const at = reliefField(r);
    // Grid from -10 to 10: (i, j) = (0, 1) is x = -10, z = 0.
    expect(at(-10, 0)).toBeCloseTo(1, 4);
    expect(at(-10, -5)).toBeCloseTo(0.5, 4);
    expect(at(10, 10)).toBeCloseTo(10, 2);
    expect(() => decodeRelief(new Uint16Array(4).buffer, f)).toThrow();
  });

  it('builds the same world from the generated relief given as a grid', () => {
    const relief = naturalRelief(WORLD_SIZE);
    const a = generateWorld(undefined, { relief, only: [] });
    const b = generateWorld(undefined, { only: [] });
    let diff = 0;
    for (let k = 0; k < a.hm.heights.length; k += 31) diff = Math.max(diff, Math.abs(a.hm.heights[k]! - b.hm.heights[k]!));
    expect(diff).toBe(0);
  }, 60_000);

  it('has a valid map file, its relief file present and the right size', () => {
    expect(BLENDER_MAP.version).toBe(1);
    for (const r of BLENDER_MAP.roads) expect(roadProblems(r), r.id).toEqual([]);
    const f = BLENDER_MAP.terrain;
    if (!f) return;
    const path = new URL(`../public/map/${f.file}`, import.meta.url);
    expect(existsSync(path), f.file).toBe(true);
    expect(statSync(path).size).toBe(f.n * f.n * 2);
    expect((f.n - 1) * f.step).toBe(WORLD_SIZE);
  });
});

/**
 * What Blender's map starts from (`npm run map:source`, read by art/map/create_map.py): the
 * generated relief and the one in use (Blender's, if any) as float32 grids, the roads as drawn and
 * as planned, landmarks.
 */
describe.runIf(process.env.MAP_SOURCE)('map source for Blender', () => {
  it('writes art/map/source/', () => {
    const dir = new URL('../art/map/source/', import.meta.url);
    mkdirSync(dir, { recursive: true });
    const base = naturalRelief(WORLD_SIZE);
    const current = readRelief() ?? base;
    writeFileSync(new URL('base.f32', dir), new Uint8Array(base.heights.buffer));
    writeFileSync(new URL('current.f32', dir), new Uint8Array(current.heights.buffer));
    const world = generateWorld(undefined, { relief: current });
    const shown = (d: RoadDef): [number, number][] => (d.plan && BAKED_ROUTES[d.id] ? BAKED_ROUTES[d.id]! : d.points);
    const keys = ['name', 'width', 'closed', 'maxGrade', 'smoothing', 'lanes', 'surface', 'lines', 'guardrails', 'lamps', 'noBridges'] as const;
    const settings = (d: RoadDef): Record<string, unknown> => Object.fromEntries(keys.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
    const round = (v: number): number => Math.round(v * 1000) / 1000;
    const roads = ROADS.map((d) => {
      const planned = PLANNED_ROADS.find((p) => p.id === d.id);
      const line = world.roads.find((r) => r.def.id === d.id);
      const pts = shown(d).map(([x, z]) => {
        const y = line ? line.y[line.nearest(x, z).i]! : world.hm.heightAt(x, z);
        return [round(x), round(z), round(y)];
      });
      return {
        id: d.id,
        points: pts,
        settings: settings(d),
        base: planned ? { points: shown(planned).map(([x, z]) => [round(x), round(z)]), settings: settings(planned) } : null,
        kind: (d.lanes ?? 1) >= 2 ? 'highway' : d.surface === 'gravel' || d.sections?.some((s) => s[1] === 'gravel') ? 'gravel' : d.stage ? 'stage' : 'road',
      };
    });
    const landmarks = [
      ...Object.entries(PLACES).map(([name, p]) => ({ name, x: 'x' in p ? p.x : (p.x0 + p.x1) / 2, z: p.z })),
      ...PADS.map((p) => ({ name: `zone ${p.name}`, x: p.rect ? (p.rect[0] + p.rect[2]) / 2 : p.disc![0], z: p.rect ? (p.rect[1] + p.rect[3]) / 2 : p.disc![1] })),
    ].map((l) => ({ ...l, y: round(world.hm.heightAt(l.x, l.z)) }));
    const source = { size: WORLD_SIZE, n: base.n, step: base.step, waterLevel: WATER_LEVEL, roads, landmarks };
    writeFileSync(new URL('source.json', dir), JSON.stringify(source));
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of current.heights) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    console.log(`map source: ${base.n}x${base.n} relief (${lo.toFixed(1)} to ${hi.toFixed(1)} m), ${roads.length} roads, ${landmarks.length} landmarks`);
  }, 120_000);
});
