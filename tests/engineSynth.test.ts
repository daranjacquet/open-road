import { describe, expect, it } from 'vitest';
import { ENGINES, EngineSynth, type EngineInput } from '../src/audio/engineSynth';

const SR = 48000;

function render(id: string, input: Partial<EngineInput>, seconds: number): Float32Array {
  const syn = new EngineSynth(ENGINES[id]!, SR, 3);
  syn.set({ rpm: 3000, throttle: 0.5, idleRpm: 800, redlineRpm: 7000, limiter: false, damage: 0, shaft: 0, whine: 0, ...input });
  const out = new Float32Array(Math.floor(SR * seconds));
  const blk = new Float32Array(128);
  for (let i = 0; i < out.length; i += 128) {
    syn.render(blk);
    out.set(blk.subarray(0, Math.min(128, out.length - i)), i);
  }
  return out.subarray(Math.floor(SR * 0.3)); // past the start-up transient
}

/** Power at `f` Hz (Goertzel). */
function power(x: Float32Array, f: number): number {
  const w = (2 * Math.PI * f) / SR;
  const c = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const s = x[i]! + c * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);

describe('engine synthesiser', () => {
  it('stays finite and bounded for every engine, idle to the limiter', () => {
    for (const id of Object.keys(ENGINES)) {
      for (const input of [{ rpm: 800, throttle: 0 }, { rpm: 6900, throttle: 1, limiter: true }, { rpm: 5000, throttle: 0, damage: 1 }]) {
        const x = render(id, input, 0.6);
        for (const v of x) expect(Number.isFinite(v) && Math.abs(v) <= 1).toBe(true);
        expect(rms(x)).toBeGreaterThan(0.002);
      }
    }
  });

  it('fires at the rate its cylinders give (rpm / 120 x cylinders)', () => {
    // V12 at 3000 rpm: 300 firings a second; a flat four at 3000 rpm: 100.
    for (const [id, f] of [
      ['supercar', 300],
      ['sedan', 100],
    ] as const) {
      const x = render(id, { rpm: 3000, throttle: 0.6 }, 1.5);
      const on = power(x, f);
      for (const off of [f * 0.71, f * 1.29, f * 1.61]) expect(on).toBeGreaterThan(power(x, off) * 4);
    }
  });

  it('a cross-plane V8 burbles: strong half-order beats between its banks', () => {
    // 1500 rpm: 100 firings a second, each bank's uneven pattern repeating at 12.5 Hz harmonics.
    const x = render('offroad', { rpm: 1500, throttle: 0.4, idleRpm: 650 }, 2);
    const half = power(x, 50);
    expect(half).toBeGreaterThan(power(x, 43.7) * 3);
  });

  it('is louder under load than on the overrun', () => {
    const wot = rms(render('sedan', { rpm: 5000, throttle: 1 }, 1));
    const off = rms(render('sedan', { rpm: 5000, throttle: 0 }, 1));
    expect(wot).toBeGreaterThan(off * 1.6);
  });

  it('renders many times faster than real time', () => {
    const t0 = performance.now();
    render('supercar', { rpm: 6000, throttle: 1 }, 2);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000 / 8);
  });
});
