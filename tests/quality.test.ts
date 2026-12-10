import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../src/render/quality';

function make(max = 1.5): { q: AdaptiveResolution; lite: boolean[] } {
  const q = new AdaptiveResolution({ setPixelRatio: () => {} }, max);
  const lite: boolean[] = [];
  q.onLite = (on) => lite.push(on);
  return { q, lite };
}

/** `seconds` of frames of `frame` s, `cpu` s of which the CPU's own work. */
function run(q: AdaptiveResolution, seconds: number, frame: number, cpu: number): void {
  for (let t = 0; t < seconds; t += frame) q.sample(frame, cpu);
}

describe('AdaptiveResolution', () => {
  it('holds the resolution when the CPU is what makes frames slow', () => {
    const { q } = make();
    run(q, 20, 1 / 30, 0.03);
    expect(q.ratio).toBe(1.5);
    expect(q.lite).toBe(false);
  });

  it('steps down to one pixel per CSS pixel, then lighter effects, before going blurrier', () => {
    const { q, lite } = make();
    const seen: [number, boolean][] = [];
    for (let i = 0; i < 40; i++) {
      run(q, 1.6, 1 / 30, 0.008);
      const last = seen[seen.length - 1];
      if (!last || last[0] !== q.ratio || last[1] !== q.lite) seen.push([q.ratio, q.lite]);
    }
    expect(seen).toEqual([
      [1.35, false],
      [1.2, false],
      [1.05, false],
      [1, false],
      [1, true],
      [0.85, true],
      [0.75, true],
    ]);
    expect(lite).toEqual([true]);
    expect(q.min).toBe(0.75);
  });

  it('climbs back up with headroom, the effects back before the sharpness', () => {
    const { q, lite } = make();
    run(q, 60, 1 / 30, 0.008);
    expect(q.ratio).toBe(0.75);
    run(q, 60, 1 / 120, 0.004);
    expect(q.ratio).toBe(1.5);
    expect(q.lite).toBe(false);
    expect(lite).toEqual([true, false]);
  });

  it('a pinned ratio wins and keeps the full effects', () => {
    const { q } = make();
    run(q, 60, 1 / 30, 0.008);
    q.fixed = 1.25;
    q.sample(1 / 60, 0);
    expect(q.ratio).toBe(1.25);
    expect(q.lite).toBe(false);
  });
});
