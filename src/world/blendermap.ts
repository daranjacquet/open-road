/**
 * The map drawn in Blender (art/map/, see docs/BLENDER-MAP.md), laid over the world plan: the
 * relief, and the roads redrawn or added there. `blender-map.json` is written by Blender's export
 * script and holds only what differs from the plan (an untouched map leaves the world as it is);
 * the relief is a separate binary file in public/map/, fetched before the world is built.
 *
 * Everything else stays with the code: flat areas, circuits, the reservoir, interchanges, carving
 * the roads in, junctions, traffic, the minimap.
 */
import data from './blender-map.json';
import type { RoadDef, RoadSurface } from './roadline';

/** A road as Blender exports it: its points (world x, z, in metres) and what was set on it. */
export interface MapRoad {
  id: string;
  points: [number, number][];
  name?: string;
  width?: number;
  closed?: boolean;
  maxGrade?: number;
  smoothing?: number;
  lanes?: number;
  surface?: RoadSurface;
  lines?: boolean;
  guardrails?: boolean;
  lamps?: boolean;
  noBridges?: boolean;
}

/** The relief file: `n` x `n` heights `step` m apart from (-half, -half), x major, as uint16 (h = offset + v * scale). */
export interface ReliefFile {
  file: string;
  n: number;
  step: number;
  offset: number;
  scale: number;
}

export interface BlenderMap {
  version: 1;
  terrain: ReliefFile | null;
  roads: MapRoad[];
}

/** The natural relief on a regular grid (before flat areas and roads): `heights[i * n + j]`, i along x. */
export interface Relief {
  n: number;
  step: number;
  heights: Float32Array;
}

export const BLENDER_MAP = data as BlenderMap;

/** A new road's settings where Blender set none. */
const NEW_ROAD = { width: 7, maxGrade: 0.1, smoothing: 30 } as const;

/** The settings Blender may change, and the type each must have. */
const SETTINGS: Record<string, 'string' | 'number' | 'boolean'> = {
  name: 'string',
  width: 'number',
  closed: 'boolean',
  maxGrade: 'number',
  smoothing: 'number',
  lanes: 'number',
  surface: 'string',
  lines: 'boolean',
  guardrails: 'boolean',
  lamps: 'boolean',
  noBridges: 'boolean',
};

/** Why a map's road would not build (an empty list when it is fine). */
export function roadProblems(r: MapRoad): string[] {
  const out: string[] = [];
  if (typeof r.id !== 'string' || !r.id) out.push('a road has no id');
  if (!Array.isArray(r.points) || r.points.length < 2) out.push(`${r.id}: fewer than 2 points`);
  else if (r.points.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) out.push(`${r.id}: a point is not [x, z]`);
  for (const [k, t] of Object.entries(SETTINGS)) {
    const v = (r as unknown as Record<string, unknown>)[k];
    if (v !== undefined && typeof v !== t) out.push(`${r.id}: ${k} should be a ${t}`);
  }
  if (r.width !== undefined && !(r.width >= 3 && r.width <= 40)) out.push(`${r.id}: width ${r.width} m (3 to 40)`);
  if (r.surface !== undefined && r.surface !== 'asphalt' && r.surface !== 'gravel') out.push(`${r.id}: surface ${r.surface} (asphalt or gravel)`);
  return out;
}

/**
 * The plan's roads with the map's laid over: a road redrawn in Blender takes its points (and is no
 * longer planned: its line is the one drawn), a new one goes last (it joins the roads it ends on).
 */
export function applyMapRoads(base: RoadDef[], map: BlenderMap = BLENDER_MAP): RoadDef[] {
  const out = base.map((d) => d);
  for (const r of map.roads) {
    const problems = roadProblems(r);
    if (problems.length) {
      console.warn(`[map] Road skipped: ${problems.join('; ')}`);
      continue;
    }
    const settings: Partial<RoadDef> = {};
    for (const k of Object.keys(SETTINGS)) {
      const v = (r as unknown as Record<string, unknown>)[k];
      if (v !== undefined) (settings as Record<string, unknown>)[k] = v;
    }
    const points = r.points.map((p) => [p[0], p[1]] as [number, number]);
    const k = out.findIndex((d) => d.id === r.id);
    if (k >= 0) out[k] = { ...out[k]!, ...settings, points, plan: undefined, drawn: undefined, drawnHead: undefined };
    else out.push({ ...NEW_ROAD, name: r.id, ...settings, id: r.id, points });
  }
  return out;
}

/** Heights from the relief file's bytes. */
export function decodeRelief(buf: ArrayBuffer, f: ReliefFile): Relief {
  const raw = new Uint16Array(buf);
  if (raw.length !== f.n * f.n) throw new Error(`[map] ${f.file}: ${raw.length} heights, expected ${f.n * f.n}`);
  const heights = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) heights[k] = f.offset + raw[k]! * f.scale;
  return { n: f.n, step: f.step, heights };
}

/** The Blender relief, if the map has one (fetched from public/map/ next to the page; undefined if it fails). */
export async function fetchRelief(map: BlenderMap = BLENDER_MAP): Promise<Relief | undefined> {
  const f = map.terrain;
  if (!f) return undefined;
  try {
    const res = await fetch(new URL(`${import.meta.env.BASE_URL}map/${f.file}`, document.baseURI));
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    return decodeRelief(await res.arrayBuffer(), f);
  } catch (err) {
    console.warn('[map] Blender relief unavailable, using the generated one.', err);
    return undefined;
  }
}

/** The relief read bilinearly at world (x, z) (clamped at the grid's edges). */
export function reliefField(r: Relief): (x: number, z: number) => number {
  const { n, step, heights: v } = r;
  const half = ((n - 1) * step) / 2;
  const max = n - 1.0001;
  return (x, z) => {
    let gx = (x + half) / step;
    let gz = (z + half) / step;
    gx = gx < 0 ? 0 : gx > max ? max : gx;
    gz = gz < 0 ? 0 : gz > max ? max : gz;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const o = i * n + j;
    return (v[o]! + (v[o + n]! - v[o]!) * fx) * (1 - fz) + (v[o + 1]! + (v[o + n + 1]! - v[o + 1]!) * fx) * fz;
  };
}
