import { describe, expect, it } from 'vitest';
import { ENGINES, EngineSynth, type EngineInput } from '../src/audio/engineSynth';
import { JetSynth, type JetInput } from '../src/audio/jetSynth';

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

  it('a propeller buzzes at its blade-passing rate', () => {
    // SR22: three blades at 2400 rpm pass 120 times a second.
    const x = render('sr22', { rpm: 2400, throttle: 1, idleRpm: 700, redlineRpm: 2700 }, 1.5);
    expect(power(x, 120)).toBeGreaterThan(power(x, 97) * 4);
  });
});

function jet(input: Partial<JetInput>, seconds: number): Float32Array {
  const syn = new JetSynth(SR, 2);
  syn.set({ spool: 0, running: true, reheat: 0, front: 0.2, ...input });
  const out = new Float32Array(Math.floor(SR * seconds));
  const blk = new Float32Array(128);
  for (let i = 0; i < out.length; i += 128) {
    syn.render(blk);
    out.set(blk.subarray(0, Math.min(128, out.length - i)), i);
  }
  return out.subarray(Math.floor(SR * 0.5));
}

describe('jet synthesiser', () => {
  it('stays finite and bounded, idle to full reheat, running or not', () => {
    for (const input of [{ spool: 0 }, { spool: 1, reheat: 1 }, { spool: 0.5, running: false }, { spool: 1, front: 1 }]) {
      for (const v of jet(input, 1)) expect(Number.isFinite(v) && Math.abs(v) <= 1).toBe(true);
    }
  });

  it('gets louder with power, and louder again with the afterburner', () => {
    const idle = rms(jet({ spool: 0 }, 1.5));
    const mil = rms(jet({ spool: 1 }, 1.5));
    const ab = rms(jet({ spool: 1, reheat: 1 }, 1.5));
    expect(mil).toBeGreaterThan(idle * 2.5);
    expect(ab).toBeGreaterThan(mil * 1.4);
  });

  it('buzz-saws at full power from in front: the fan shaft\'s harmonics', () => {
    // Full spool: the shaft turns at 135 Hz.
    const x = jet({ spool: 1, front: 1 }, 2);
    expect(power(x, 135 * 3)).toBeGreaterThan(power(x, 135 * 3.5) * 3);
  });
});

