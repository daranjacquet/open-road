import type { Heightmap } from './heightmap';
import { PLACES, RESERVOIR, reservoirDistance, WATER_LEVEL } from './layout';
import { surfaceOf, type RoadLine } from './roadline';
import type { BuiltTrack } from './track';

/**
 * A top-down picture of the whole world, as seen from above: x to the right, -z up (the map's north).
 */
export interface Overview {
  canvas: HTMLCanvasElement;
  /** World metres per pixel. */
  scale: number;
  /** World half size (m): pixel (0, 0) is at (-half, -half). */
  half: number;
}

/** Shaded relief, water, forests and fields, one pixel per terrain cell (pure: runs in the worker). */
export function overviewPixels(hm: Heightmap, splat: Uint8Array): Uint8ClampedArray {
  const px = hm.n;
  const d = new Uint8ClampedArray(px * px * 4);
  for (let py = 0; py < px; py++) {
    const iz = py;
    for (let ix = 0; ix < px; ix++) {
      const k = hm.index(ix, iz);
      const h = hm.heights[k]!;
      const sx = hm.get(ix + 1, iz) - hm.get(ix - 1, iz);
      const sz = hm.get(ix, iz + 1) - hm.get(ix, iz - 1);
      // Light from the north-west.
      const shade = Math.min(1.25, Math.max(0.55, 1 + (-sx * 0.6 + sz * 0.6) / (2 * hm.cell) * 1.6));
      const o = (py * px + ix) * 4;
      const x = hm.coord(ix);
      const z = hm.coord(iz);
      let r: number;
      let gg: number;
      let b: number;
      const sea = h < WATER_LEVEL - 0.05;
      if (sea || (h < RESERVOIR.y - 0.05 && reservoirDistance(x, z) < 6)) {
        // Shallow water lighter, deep water darker.
        const depth = Math.min(1, Math.max(0, ((sea ? WATER_LEVEL : RESERVOIR.y) - h) / 28));
        d[o] = 70 - 40 * depth;
        d[o + 1] = 132 - 52 * depth;
        d[o + 2] = 150 - 30 * depth;
        d[o + 3] = 255;
        continue;
      }
      const t = Math.min(1, Math.max(0, h / 320));
      r = 92 + 70 * t;
      gg = 124 + 20 * t;
      b = 70 + 60 * t;
      const sp = k * 4;
      const forest = splat[sp + 3]! / 255;
      r += (40 - r) * forest * 0.75;
      gg += (78 - gg) * forest * 0.75;
      b += (40 - b) * forest * 0.75;
      if (splat[sp + 2]! > 10) {
        r = 170;
        gg = 156;
        b = 92;
      }
      const dirt = splat[sp]! / 255;
      r += (140 - r) * dirt;
      gg += (110 - gg) * dirt;
      b += (80 - b) * dirt;
      // Sand on the beaches, bare rock on the high summits.
      const sand = splat[sp + 1]! / 255;
      r += (222 - r) * sand;
      gg += (204 - gg) * sand;
      b += (150 - b) * sand;
      if (h > 380) {
        const rock = Math.min(1, (h - 380) / 80);
        r += (150 - r) * rock;
        gg += (144 - gg) * rock;
        b += (136 - b) * rock;
      }
      d[o] = r * shade;
      d[o + 1] = gg * shade;
      d[o + 2] = b * shade;
      d[o + 3] = 255;
    }
  }
  return d;
}

/** The overview picture: relief pixels, then the city, circuits and roads drawn on top. */
/** Built-up ground for the map: building footprints (corner lists) and paved squares (x0, z0, x1, z1). */
export interface Built {
  footprints: [number, number][][];
  paved: [number, number, number, number][];
}

export function drawOverview(hm: Heightmap, roads: RoadLine[], pixels: Uint8ClampedArray, tracks: BuiltTrack[], built: Built = { footprints: [], paved: [] }): Overview {
  const px = hm.n;
  const scale = hm.cell;
  const half = hm.half;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const g = canvas.getContext('2d')!;
  g.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, px, px), 0, 0);

  const P = (x: number, z: number): [number, number] => [(x + half) / scale, (z + half) / scale];
  const stroke = (pts: [number, number][], width: number, color: string, closed = false): void => {
    g.beginPath();
    pts.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))));
    if (closed) g.closePath();
    g.lineWidth = width;
    g.strokeStyle = color;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.stroke();
  };
  for (const t of tracks) {
    const pts: [number, number][] = [];
    for (let i = 0; i < t.line.n; i += 2) pts.push([t.line.x[i]!, t.line.z[i]!]);
    stroke(pts, t.line.def.width / scale + 1.5, '#2b2d31', true);
  }
  // Airfield: runway, taxiway, apron.
  g.fillStyle = '#4a4c52';
  const rect = (x0: number, z0: number, x1: number, z1: number): void => {
    const [a, b] = P(x0, z0);
    const [c, e] = P(x1, z1);
    g.fillRect(a, b, c - a, e - b);
  };
  const af = PLACES.airfield;
  rect(af.x0, af.z - 22, af.x1, af.z + 22);
  rect(af.x0 + 60, af.z + 58, af.x1 - 60, af.z + 74);
  const ax = af.x0 + (af.x1 - af.x0) * 0.55;
  rect(ax - 130, af.z + 74, ax + 130, af.z + 138);
  g.fillStyle = '#e8e8e2';
  rect(af.x0 + 20, af.z - 1, af.x1 - 20, af.z + 1);
  // The city and the villages: paved squares, then the buildings.
  g.fillStyle = '#b8b5ad';
  for (const [x0, z0, x1, z1] of built.paved) rect(x0, z0, x1, z1);
  g.fillStyle = '#7d7a74';
  for (const f of built.footprints) {
    g.beginPath();
    f.forEach(([x, z], i) => (i ? g.lineTo(...P(x, z)) : g.moveTo(...P(x, z))));
    g.closePath();
    g.fill();
  }
  for (const r of roads) {
    // One stroke per run of the same surface (mixed roads show their gravel stretches).
    let i = 0;
    while (i < r.n) {
      const kind = surfaceOf(r, i);
      const pts: [number, number][] = [];
      let j = i;
      for (; j < r.n && surfaceOf(r, j) === kind; j += 2) pts.push([r.x[j]!, r.z[j]!]);
      if (j < r.n) pts.push([r.x[j]!, r.z[j]!]);
      const gravel = kind === 'gravel';
      const whole = r.closed && i === 0 && j >= r.n;
      stroke(pts, r.def.width / scale + 2.5, gravel ? '#6f5a3e' : '#3b3c40', whole);
      stroke(pts, r.def.width / scale, gravel ? '#b49a70' : '#e9e2cc', whole);
      i = Math.max(j, i + 1);
    }
  }
  return { canvas, scale, half };
}
