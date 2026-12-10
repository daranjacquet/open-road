/**
 * A physically modelled engine, sample by sample (it runs in an AudioWorklet; no DOM here, so the
 * tests can render it offline).
 *
 * Each cylinder fires once per 720° of crank: its exhaust valve opens on a burst of gas (a sharp
 * blowdown pulse, stronger with load, never quite the same twice). The pulses run down each bank's
 * pipe, which rings at its own lengths (a waveguide: the wave comes back from the open end inverted
 * and a little dulled); the banks meet in a silencer (low-pass, a body resonance). Unequal pipes or
 * an uneven firing order per bank give the burble of a boxer or a cross-plane V8; twelve even pulses
 * the smooth wail of a V12. Over that: the intake (induction roar, louder with the throttle open),
 * the valvetrain, a turbo (whistle, its blow-off valve when the throttle shuts), the gearbox's whine,
 * pops and crackles off the throttle at high revs, the rev limiter cutting the sparks, and on a
 * damaged engine, misfires and a knocking rod.
 */

export interface EngineProfile {
  /** When each cylinder fires, as a fraction of the 720° cycle, in firing order. */
  firing: number[];
  /** Which exhaust bank (pipe) each of those firings goes down. */
  bank: number[];
  /** Length (m) of each bank's pipe, ports to silencer. */
  pipes: number[];
  /** Per-cylinder strength spread (manufacturing, a lumpy cam): 0 = all alike. */
  spread: number;
  /** Cycle-to-cycle combustion scatter. */
  jitter: number;
  /** Silencer: low-pass cutoff (Hz) and resonance; tailpipe / body boom (Hz) and its gain (dB). */
  muffler: number;
  mufflerQ: number;
  body: number;
  bodyGain: number;
  /** Raspy, noisy combustion (0..1). */
  rasp: number;
  /** Induction roar level and the intake's length (m). */
  intake: number;
  intakePipe: number;
  /** Valvetrain and mechanical noise level. */
  mech: number;
  /** Turbo whistle level (0: naturally aspirated) and whether its blow-off flutters. */
  turbo: number;
  flutter: boolean;
  /** Chance a firing on the overrun at high revs backfires (pops and crackles). */
  pops: number;
  /** Gearbox whine level (straight-cut gears whine). */
  whine: number;
  /** Lumpy idle: how much the revs hunt round idle (a big cam). */
  lope: number;
  /** An aircraft's propeller: its blades and how loud their passing buzz is. */
  prop?: { blades: number; level: number };
  /** Saturation (loud engines clip a little) and output gain. */
  drive: number;
  gain: number;
}

/** The player's cars: a turbo flat-four rally saloon, a cross-plane V8 off-roader, a V12 supercar. */
export const ENGINES: Record<string, EngineProfile> = {
  sedan: {
    // Flat four, firing 1-3-2-4, unequal-length headers: cylinders 1 and 2 on the long pipes.
    firing: [0, 0.25, 0.5, 0.75],
    bank: [0, 1, 0, 1],
    pipes: [1.75, 1.32],
    spread: 0.08,
    jitter: 0.07,
    muffler: 2600,
    mufflerQ: 0.9,
    body: 95,
    bodyGain: 5,
    rasp: 0.55,
    intake: 0.35,
    intakePipe: 0.45,
    mech: 0.25,
    turbo: 0.5,
    flutter: true,
    pops: 0.12,
    whine: 0.55,
    lope: 0.15,
    drive: 1.6,
    gain: 0.9,
  },
  offroad: {
    // Cross-plane V8, firing 1-8-4-3-6-5-7-2 (left bank 1 3 5 7): each bank fires unevenly.
    firing: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875],
    bank: [0, 1, 1, 0, 1, 0, 0, 1],
    pipes: [2.3, 2.25],
    spread: 0.14,
    jitter: 0.09,
    muffler: 1300,
    mufflerQ: 1.1,
    body: 62,
    bodyGain: 7,
    rasp: 0.35,
    intake: 0.3,
    intakePipe: 0.55,
    mech: 0.35,
    turbo: 0,
    flutter: false,
    pops: 0.05,
    whine: 0.25,
    lope: 0.6,
    drive: 1.3,
    gain: 1.0,
  },
  supercar: {
    // 60° V12: twelve even firings alternating banks, short equal headers, a free-flowing silencer.
    firing: Array.from({ length: 12 }, (_, k) => k / 12),
    bank: Array.from({ length: 12 }, (_, k) => k % 2),
    pipes: [0.95, 0.97],
    spread: 0.05,
    jitter: 0.05,
    muffler: 4200,
    mufflerQ: 1.3,
    body: 140,
    bodyGain: 3,
    rasp: 0.4,
    intake: 0.55,
    intakePipe: 0.3,
    mech: 0.3,
    turbo: 0,
    flutter: false,
    pops: 0.09,
    whine: 0.3,
    lope: 0.1,
    drive: 1.8,
    gain: 0.75,
  },
  // The SR22's flat six (firing 1-4-5-2-3-6, even), short unsilenced stacks, a three-blade propeller.
  sr22: {
    firing: [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6],
    bank: [0, 1, 0, 1, 0, 1],
    pipes: [0.75, 0.8],
    spread: 0.1,
    jitter: 0.08,
    muffler: 5200,
    mufflerQ: 0.8,
    body: 110,
    bodyGain: 4,
    rasp: 0.6,
    intake: 0.2,
    intakePipe: 0.5,
    mech: 0.45,
    turbo: 0,
    flutter: false,
    pops: 0.03,
    whine: 0,
    lope: 0.25,
    prop: { blades: 3, level: 0.55 },
    drive: 1.5,
    gain: 0.9,
  },
};

/** What drives the engine, set per audio block. */
export interface EngineInput {
  rpm: number;
  /** Throttle 0..1 (the load the engine is under). */
  throttle: number;
  idleRpm: number;
  redlineRpm: number;
  /** The rev limiter is cutting the sparks. */
  limiter: boolean;
  /** Mechanical damage 0..1 (misfires, a knock). */
  damage: number;
  /** Gearbox output shaft speed (rpm): its whine; 0 in neutral. */
  shaft: number;
  /** How loud the gearbox's whine is (the low gears and reverse whine most). */
  whine: number;
}

/** A biquad filter (RBJ cookbook), direct form I. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(
    private readonly sr: number,
    type: 'lowpass' | 'highpass' | 'bandpass' | 'peak',
    f: number,
    q: number,
    db = 0,
  ) {
    this.set(type, f, q, db);
  }

  set(type: 'lowpass' | 'highpass' | 'bandpass' | 'peak', f: number, q: number, db = 0): void {
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
    const cw = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (type === 'lowpass') {
      b0 = (1 - cw) / 2;
      b1 = 1 - cw;
      b2 = b0;
      a0 = 1 + al;
      a1 = -2 * cw;
      a2 = 1 - al;
    } else if (type === 'highpass') {
      b0 = (1 + cw) / 2;
      b1 = -(1 + cw);
      b2 = b0;
      a0 = 1 + al;
      a1 = -2 * cw;
      a2 = 1 - al;
    } else if (type === 'bandpass') {
      b0 = al;
      b1 = 0;
      b2 = -al;
      a0 = 1 + al;
      a1 = -2 * cw;
      a2 = 1 - al;
    } else {
      const A = Math.pow(10, db / 40);
      b0 = 1 + al * A;
      b1 = -2 * cw;
      b2 = 1 - al * A;
      a0 = 1 + al / A;
      a1 = -2 * cw;
      a2 = 1 - al / A;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    // Flush denormals (a silent filter would otherwise crawl down through them).
    this.y1 = Math.abs(y) < 1e-20 ? 0 : y;
    return this.y1;
  }
}

/** Exhaust valve open for about 240° of the 720° cycle. */
const OPEN = 240 / 720;
/** Speed of sound in hot exhaust gas (m/s). */
const C_HOT = 480;
/** Blowdown pulse shape over the valve's opening (0..1): a sharp rise, a long fall. */
const SHAPE = new Float32Array(512);
for (let i = 0; i < SHAPE.length; i++) {
  const x = i / SHAPE.length;
  SHAPE[i] = (1 - Math.exp(-x * 45)) * Math.exp(-x * 4.5) * (1 - x) * 1.25;
}

/** A small, fast, seedable random source (the tests are repeatable). */
class Rng {
  constructor(private s = 1) {}
  next(): number {
    // xorshift32
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x >>> 0;
    return this.s / 4294967296;
  }
  /** Roughly normal, mean 0, deviation 1. */
  gauss(): number {
    return (this.next() + this.next() + this.next() - 1.5) * 2;
  }
}

class Pipe {
  private readonly buf: Float32Array;
  private i = 0;
  private lp = 0;
  constructor(
    sr: number,
    length: number,
    private readonly reflect: number,
  ) {
    this.buf = new Float32Array(Math.max(2, Math.round(((2 * length) / C_HOT) * sr)));
  }
  run(x: number): number {
    const back = this.buf[this.i]!;
    // Losses: the wave comes back a little duller each time.
    this.lp += (back - this.lp) * 0.45;
    const y = x - this.reflect * this.lp;
    this.buf[this.i] = y;
    this.i = (this.i + 1) % this.buf.length;
    return y;
  }
}

export class EngineSynth {
  private readonly p: EngineProfile;
  private readonly n: number;
  private readonly rng: Rng;
  /** Crank position in the 720° cycle (0..1). */
  private phase = 0;
  private rpm = 0;
  private thr = 0;
  private prevThr = 0;
  /** Each cylinder's strength this cycle and its fixed character. */
  private readonly amp: Float32Array;
  private readonly char: Float32Array;
  private readonly lastX: Float32Array;
  /** Each firing a hair early or late (combustion never times quite the same: no buzz). */
  private readonly late: Float32Array;
  private readonly lateNext: Float32Array;
  private readonly pipes: Pipe[];
  private readonly bankIn: Float32Array;
  private readonly crack: Float32Array;
  private readonly muffler: Biquad;
  private readonly bodyPeak: Biquad;
  private readonly dc: Biquad;
  private readonly intakeRes: Biquad;
  private readonly raspLp: Biquad;
  private readonly mechHp: Biquad;
  private readonly knockRes: Biquad;
  private readonly bovBp: Biquad;
  private readonly hissBp: Biquad;
  private brightLp = 0;
  private bright = 0.3;
  private boost = 0;
  private bov = 0;
  private bovT = 0;
  private knock = 0;
  private turboPhase = 0;
  private whinePhase = 0;
  private propPhase = 0;
  private readonly washBp: Biquad;
  private lopeT = 0;
  private env = 0;
  private lastHalf = 0;
  /** Last block's input, eased sample by sample (no zipper noise). */
  private input: EngineInput = { rpm: 0, throttle: 0, idleRpm: 800, redlineRpm: 7000, limiter: false, damage: 0, shaft: 0, whine: 0 };

  constructor(
    profile: EngineProfile,
    private readonly sr: number,
    seed = 1,
  ) {
    this.p = profile;
    this.n = profile.firing.length;
    this.rng = new Rng(seed * 2654435761 || 1);
    this.amp = new Float32Array(this.n);
    this.char = new Float32Array(this.n);
    this.lastX = new Float32Array(this.n).fill(1);
    this.late = new Float32Array(this.n);
    this.lateNext = new Float32Array(this.n);
    for (let k = 0; k < this.n; k++) this.char[k] = 1 + profile.spread * this.rng.gauss();
    this.pipes = profile.pipes.map((l) => new Pipe(sr, l, 0.62));
    this.bankIn = new Float32Array(profile.pipes.length);
    this.crack = new Float32Array(profile.pipes.length);
    this.muffler = new Biquad(sr, 'lowpass', profile.muffler, profile.mufflerQ);
    this.bodyPeak = new Biquad(sr, 'peak', profile.body, 1.2, profile.bodyGain);
    this.dc = new Biquad(sr, 'highpass', 24, 0.7);
    this.intakeRes = new Biquad(sr, 'bandpass', 343 / (4 * profile.intakePipe), 3);
    this.raspLp = new Biquad(sr, 'lowpass', 2200, 0.7);
    this.mechHp = new Biquad(sr, 'highpass', 3800, 0.8);
    this.knockRes = new Biquad(sr, 'bandpass', 2350, 14);
    this.bovBp = new Biquad(sr, 'bandpass', 2100, 1.6);
    this.hissBp = new Biquad(sr, 'bandpass', 4200, 1.2);
    this.washBp = new Biquad(sr, 'bandpass', 900, 0.7);
  }

  set(input: EngineInput): void {
    this.input = input;
  }

  /** Render `out.length` samples (added to nothing: overwrites `out`). */
  render(out: Float32Array): void {
    const p = this.p;
    const inp = this.input;
    const sr = this.sr;
    const n = this.n;
    const span = Math.max(1, inp.redlineRpm - inp.idleRpm);
    const overrunHigh = inp.throttle < 0.08 && inp.rpm > inp.idleRpm + span * 0.4;
    // Throttle snapped shut on boost: the blow-off valve vents.
    if (p.turbo > 0 && this.prevThr > 0.55 && inp.throttle < 0.2 && this.boost > 0.35) {
      this.bov = this.boost;
      this.bovT = 0;
    }
    this.prevThr = inp.throttle;
    const kRpm = 1 - Math.exp(-1 / (0.012 * sr));
    const kThr = 1 - Math.exp(-1 / (0.03 * sr));
    const boostTarget = p.turbo > 0 ? Math.min(1, Math.max(0, (inp.rpm - inp.idleRpm - 1500) / 2800)) * Math.min(1, inp.throttle * 1.3) : 0;
    const boostRate = (boostTarget > this.boost ? 1.1 : 3.5) / sr;
    for (let s = 0; s < out.length; s++) {
      this.rpm += (inp.rpm - this.rpm) * kRpm;
      this.thr += (inp.throttle - this.thr) * kThr;
      const rpmN = Math.min(1.1, Math.max(0, (this.rpm - inp.idleRpm) / span));
      // A big cam hunts round idle.
      this.lopeT += 1 / sr;
      const lope = p.lope * Math.max(0, 1 - rpmN * 4) * (Math.sin(this.lopeT * 4.1) * 0.6 + Math.sin(this.lopeT * 1.7) * 0.4) * 0.035;
      const rpm = Math.max(60, this.rpm * (1 + lope));
      this.phase += rpm / 60 / 2 / sr;
      if (this.phase >= 1) this.phase -= 1;
      // Load: a light idle load, the throttle on top; off the throttle the pulses are thin.
      const load = 0.16 + 0.84 * this.thr;
      this.bright += ((0.18 + 0.7 * this.thr + 0.25 * rpmN) - this.bright) * 0.001;

      // Each cylinder's blowdown pulse into its bank.
      this.bankIn.fill(0);
      let envSum = 0;
      for (let k = 0; k < n; k++) {
        let x = this.phase - p.firing[k]! - this.late[k]!;
        if (x < 0) x += 1;
        if (x < 0) x += 1;
        // Mid-cycle (far from its firing), the next firing's timing scatter takes over.
        if (x > 0.5 && x < 0.9 && this.late[k] !== this.lateNext[k]) {
          x += this.late[k]! - this.lateNext[k]!;
          this.late[k] = this.lateNext[k]!;
        }
        x /= OPEN;
        if (x < this.lastX[k]!) this.fire(k, load, rpmN, overrunHigh, inp);
        this.lastX[k] = x;
        if (x < 1) {
          const v = SHAPE[(x * SHAPE.length) | 0]! * this.amp[k]!;
          this.bankIn[p.bank[k]!]! += v;
          envSum += v;
        }
      }
      this.env += (Math.abs(envSum) - this.env) * 0.01;
      // Rough, noisy combustion riding on the pulses.
      const noise = this.rng.next() * 2 - 1;
      const rasp = 1 + p.rasp * this.raspLp.run(noise) * 2.2;
      let exhaust = 0;
      for (let b = 0; b < this.pipes.length; b++) {
        // Backfires: a crack of burning gas in the pipe.
        const c = this.crack[b]!;
        let ex = this.bankIn[b]! * rasp;
        if (c > 1e-4) {
          ex += c * (this.rng.next() * 2 - 1);
          this.crack[b] = c * 0.9965;
        }
        exhaust += this.pipes[b]!.run(ex);
      }
      // Brighter (sharper pulses) under load and with revs.
      this.brightLp += (exhaust - this.brightLp) * Math.min(1, this.bright);
      let y = this.bodyPeak.run(this.muffler.run(this.brightLp));

      // Intake: induction roar pulsed by the cylinders, through the intake's own resonance.
      const intake = this.intakeRes.run(noise * (0.25 + envSum * 0.9)) * p.intake * (0.15 + this.thr) * (0.3 + rpmN) * 0.9;
      // Valvetrain: a fine ticking that rises with the revs.
      const mech = this.mechHp.run(noise) * p.mech * 0.05 * (0.25 + this.env * 3) * (0.3 + rpmN * rpmN);
      y += intake + mech;

      // Turbo: spools with revs under load; a whistle and a hiss; the blow-off valve.
      if (p.turbo > 0) {
        this.boost += Math.max(-boostRate, Math.min(boostRate, boostTarget - this.boost));
        this.turboPhase += (2000 + 5200 * this.boost + 60 * Math.sin(this.lopeT * 23)) / sr;
        if (this.turboPhase > 1) this.turboPhase -= 1;
        const b2 = this.boost * this.boost;
        y += (Math.sin(this.turboPhase * 2 * Math.PI) * 0.018 + this.hissBp.run(noise) * 0.06) * p.turbo * b2;
        if (this.bov > 0.01) {
          this.bovT += 1 / sr;
          // Flutter: the compressor surging (the stu-tu-tu of a rally car lifting).
          const flutter = p.flutter ? 0.55 + 0.45 * Math.sin(this.bovT * 2 * Math.PI * 22) : 1;
          y += this.bovBp.run(noise) * this.bov * 0.5 * p.turbo * flutter;
          this.bov *= 1 - 3.2 / sr;
        }
      }

      // A worn engine knocks once a revolution.
      const half = this.phase < 0.5 ? 0 : 1;
      if (half !== this.lastHalf) {
        this.lastHalf = half;
        if (inp.damage > 0.35) this.knock = (inp.damage - 0.35) * (0.6 + 0.4 * this.thr);
      }
      if (this.knock > 1e-4) {
        y += this.knockRes.run(noise * this.knock) * 1.4;
        this.knock *= 0.993;
      }

      // Gearbox whine.
      if (inp.shaft > 1 && inp.whine > 0) {
        this.whinePhase += (inp.shaft / 60) * 19 / sr;
        if (this.whinePhase > 1) this.whinePhase -= 1;
        y += Math.sin(this.whinePhase * 2 * Math.PI) * 0.012 * p.whine * inp.whine * (0.4 + this.thr);
      }

      // Propeller: each blade sweeping past (a buzz rich in harmonics) and the air it throws back.
      if (p.prop) {
        this.propPhase += ((rpm / 60) * p.prop.blades) / sr;
        if (this.propPhase > 1) this.propPhase -= 1;
        const d = this.propPhase - 0.5;
        const blade = Math.exp(-(d * d) / 0.006) - 0.19;
        const spin = Math.min(1.2, rpm / Math.max(1, inp.redlineRpm));
        const push = spin * spin * (0.35 + 0.65 * this.thr) * p.prop.level;
        y += blade * push * 0.5 + this.washBp.run(noise) * push * (0.6 + blade) * 0.35;
      }

      y = this.dc.run(y) * p.gain;
      // Loud engines clip a little (soft).
      const d = p.drive;
      out[s] = Math.tanh(y * d) / d;
    }
  }

  /** Cylinder `k` fires: how strong this time (misfires, the limiter, backfires on the overrun). */
  private fire(k: number, load: number, rpmN: number, overrunHigh: boolean, inp: EngineInput): void {
    const p = this.p;
    let a = load * this.char[k]! * (1 + p.jitter * this.rng.gauss());
    // A lumpy cam: the idle shakes.
    a *= 1 + p.lope * 0.25 * Math.max(0, 1 - rpmN * 3) * this.rng.gauss();
    const r = this.rng.next();
    if (inp.limiter && r < 0.65) a *= 0.05;
    else if (r < inp.damage * inp.damage * 0.25) a *= 0.05;
    else if (overrunHigh && r < p.pops * (0.4 + rpmN)) {
      // Unburnt fuel lighting in the pipe.
      this.crack[p.bank[k]!] = 0.6 + this.rng.next() * 1.4;
    }
    this.amp[k] = Math.max(0, a);
    // About ±1° of crank (the next firing only: the detection above stays monotonic).
    this.lateNext[k] = Math.max(-0.0025, Math.min(0.0025, p.jitter * 0.02 * this.rng.gauss()));
  }
}
