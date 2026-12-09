/**
 * Not a test: renders the generated island as a shaded-relief PNG for design work.
 * Run with `PREVIEW=out.png npx vitest run tests/island-preview.test.ts`.
 */
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, it } from 'vitest';
import { generateWorld } from '../src/world/worldgen';

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe.runIf(process.env.PREVIEW)('island preview', () => {
  it('renders', () => {
    const only = process.env.PREVIEW_ROADS === undefined ? undefined : process.env.PREVIEW_ROADS.split(',').filter(Boolean);
    const world = generateWorld(undefined, { only, replan: !!process.env.PREVIEW_REPLAN });
    const { hm } = world;
    const px = Number(process.env.PREVIEW_PX ?? 8);
    // Optional crop: PREVIEW_CROP="x0,z0,size" (world metres).
    const [cx0, cz0, csize] = (process.env.PREVIEW_CROP ?? `${-hm.half},${-hm.half},${hm.size}`).split(',').map(Number) as [number, number, number];
    const w = Math.floor(csize / px);
    const rgb = new Uint8Array(w * w * 3);
    const n = { x: 0, y: 0, z: 0 };
    let top = 0;
    for (let j = 0; j < w; j++) {
      for (let i = 0; i < w; i++) {
        const x = cx0 + i * px + px / 2;
        const z = cz0 + j * px + px / 2;
        const y = hm.heightAt(x, z);
        top = Math.max(top, y);
        hm.normalAt(x, z, n);
        n.x *= 2.5;
        n.z *= 2.5;
        const light = Math.max(0.25, Math.min(1.2, 0.35 + 0.9 * (-n.x * 0.55 + n.y * 0.6 - n.z * 0.55)));
        let c: [number, number, number];
        if (y < 0) {
          const d = Math.min(1, -y / 30);
          c = [40 - 20 * d, 120 - 60 * d, 170 - 50 * d];
        } else if (y < 2) c = [214, 200, 150];
        else {
          // Hypsometric ramp: green lowlands, olive hills, brown and grey heights.
          const ramp: [number, number, number, number][] = [[0, 96, 150, 78], [60, 140, 160, 90], [150, 170, 150, 100], [300, 150, 120, 95], [450, 200, 195, 190]];
          let k = 0;
          while (k < ramp.length - 2 && y > ramp[k + 1]![0]) k++;
          const a = ramp[k]!;
          const b = ramp[k + 1]!;
          const t = Math.min(1, Math.max(0, (y - a[0]) / (b[0] - a[0])));
          c = [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
        }
        const ci = Number(process.env.PREVIEW_CONTOUR ?? 50);
        const contour = y > 0 && Math.abs(((y + ci / 2) % ci) - ci / 2) < 0.9 ? 0.7 : 1;
        const o = (j * w + i) * 3;
        for (let k = 0; k < 3; k++) rgb[o + k] = Math.max(0, Math.min(255, c[k]! * (y < 0 ? 1 : light) * contour));
      }
    }
    // Grid: a line every 250 m, darker every 1000 m (x = 0 and z = 0 darkest).
    for (let j = 0; j < w; j++) {
      for (let i = 0; i < w; i++) {
        const x = cx0 + i * px + px / 2;
        const z = cz0 + j * px + px / 2;
        const on = (v: number, m: number): boolean => Math.abs(((v % m) + m) % m) < px;
        const k = on(x, 1000) || on(z, 1000) ? 0.55 : on(x, 250) || on(z, 250) ? 0.82 : 1;
        const zero = Math.abs(x) < px || Math.abs(z) < px ? 0.3 : 1;
        const o = (j * w + i) * 3;
        for (let c = 0; c < 3; c++) rgb[o + c] = rgb[o + c]! * Math.min(k, zero === 1 ? k : zero);
      }
    }
    // PREVIEW_HIGHLIGHT="touge,rally-west": those roads in yellow, the others in red.
    const highlight = (process.env.PREVIEW_HIGHLIGHT ?? '').split(',');
    for (const r of world.roads) {
      const lit = highlight.includes(r.def.id);
      for (let k = 0; k < r.n; k++) {
        const i = Math.floor((r.x[k]! - cx0) / px);
        const j = Math.floor((r.z[k]! - cz0) / px);
        if (i < 0 || j < 0 || i >= w || j >= w) continue;
        const o = (j * w + i) * 3;
        rgb[o] = lit ? 255 : 230;
        rgb[o + 1] = lit ? 230 : 60;
        rgb[o + 2] = lit ? 0 : 40;
      }
    }
    writeFileSync(process.env.PREVIEW!, png(w, w, rgb));
    for (const pt of (process.env.PROBE ?? '').split(';').filter(Boolean)) {
      const [x, z] = pt.split(',').map(Number) as [number, number];
      process.stdout.write(`probe ${x},${z}: ${hm.heightAt(x, z).toFixed(1)} m\n`);
    }
    const hs = Array.from(hm.heights).filter((h) => h > 0).sort((a, b) => a - b);
    const q = (f: number): string => hs[Math.floor(hs.length * f)]!.toFixed(0);
    process.stdout.write(`highest ${top.toFixed(0)} m, land ${(hs.length / hm.heights.length * 100).toFixed(0)} %, p50 ${q(0.5)} p90 ${q(0.9)} p99 ${q(0.99)}\n`);
  });
});
