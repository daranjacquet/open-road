/**
 * A turbofan with an afterburner, sample by sample (on the audio thread, like the car engines).
 *
 * - Jet mixing noise (the roar): broadband, its peak rising with the exhaust's speed; lit, the
 *   afterburner makes it much louder and deeper, with a slow, lumpy rumble and its crackle (sparse,
 *   sharp pressure spikes: the tearing sound of a fighter at full reheat).
 * - The fan: its blade-passing tone, and at high power the buzz-saw (the blade tips go supersonic
 *   and each slightly different blade sends its own shock: every harmonic of the shaft's rate).
 * - The compressor's whine, highest of all, clearest from in front and at idle.
 * - Lighting the afterburner: a deep whoomp.
 *
 * `front` (0 behind the engine .. 1 ahead of it) shifts the mix: from behind, the roar; from in
 * front, the fan and compressor.
 */
import { Biquad } from './engineSynth';

export interface JetInput {
  /** Spool 0 (idle) .. 1 (military power); 0 with the engine dead too (with `running` false). */
  spool: number;
  running: boolean;
  /** Afterburner lit, and how hard (0..1). */
  reheat: number;
  /** 0: listening from behind the engine .. 1: from in front. */
  front: number;
}

class Rng {
  constructor(private s = 1) {}
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x >>> 0;
    return this.s / 4294967296;
  }
}

/** Harmonics of the shaft in the buzz-saw (each blade a little different). */
const SAW = 14;

export class JetSynth {
  private readonly rng: Rng;
  private input: JetInput = { spool: 0, running: true, reheat: 0, front: 0.3 };
  private spool = 0;
  private reheat = 0;
  private front = 0.3;
  private alive = 1;
  private wasLit = false;
  private whoomp = 0;
  private shaftPhase = 0;
  private bpfPhase = 0;
  private hpPhase = 0;
  private readonly sawAmp: Float32Array;
  private readonly sawPhase: Float32Array;
  private readonly roarBp: Biquad;
  private readonly roarLp: Biquad;
  private readonly bodyLp: Biquad;
  private readonly rumbleLp: Biquad;
  private readonly crackleLp: Biquad;
  private readonly whoompLp: Biquad;
  private readonly turbLp: Biquad;
  private readonly dc: Biquad;
  private rumbleMod = 0;
  private rumbleTarget = 0;
  private crackle = 0;
  private turb = 0;
  private k = 0;

  constructor(
    private readonly sr: number,
    seed = 1,
  ) {
    this.rng = new Rng(seed * 2654435761 || 1);
    this.sawAmp = new Float32Array(SAW);
    this.sawPhase = new Float32Array(SAW);
    for (let h = 0; h < SAW; h++) {
      this.sawAmp[h] = (0.4 + this.rng.next()) / Math.pow(h + 1, 0.55);
      this.sawPhase[h] = this.rng.next();
    }
    this.roarBp = new Biquad(sr, 'bandpass', 300, 0.55);
    this.roarLp = new Biquad(sr, 'lowpass', 3000, 0.6);
    this.bodyLp = new Biquad(sr, 'lowpass', 700, 0.7);
    this.rumbleLp = new Biquad(sr, 'lowpass', 90, 0.8);
    this.crackleLp = new Biquad(sr, 'lowpass', 6000, 0.7);
    this.whoompLp = new Biquad(sr, 'lowpass', 120, 1.2);
    this.turbLp = new Biquad(sr, 'lowpass', 30, 0.7);
    this.dc = new Biquad(sr, 'highpass', 18, 0.7);
  }

  set(input: JetInput): void {
    this.input = input;
  }

  render(out: Float32Array): void {
    const inp = this.input;
    const sr = this.sr;
    // Spool and reheat already follow the engine's own lag; this only smooths the block steps.
    const kS = 1 - Math.exp(-1 / (0.05 * sr));
    // Combustion: a running engine has a roar even at idle; a dead one only windmills down.
    const aliveTarget = inp.running ? 1 : 0;
    const lit = inp.reheat > 0.01;
    if (lit && !this.wasLit) this.whoomp = 1;
    this.wasLit = lit;
    // Roar filter: the peak climbs with the exhaust speed; reheat drops it and widens it.
    this.roarBp.set('bandpass', 180 + 420 * this.spool - 120 * this.reheat, 0.5 - 0.15 * this.reheat);
    this.roarLp.set('lowpass', 1400 + 3200 * this.spool * (1 - 0.5 * inp.front) + 1500 * this.reheat, 0.6);
    for (let s = 0; s < out.length; s++) {
      this.spool += (inp.spool - this.spool) * kS;
      this.reheat += (inp.reheat - this.reheat) * kS;
      this.front += (inp.front - this.front) * kS;
      this.alive += (aliveTarget - this.alive) * (1 / (1.5 * sr));
      const sp = this.spool;
      const rh = this.reheat;
      const fr = this.front;
      const back = 1 - fr;
      const n = this.rng.next() * 2 - 1;
      // Slow turbulence riding on everything (no two seconds alike).
      this.turb = this.turbLp.run(this.rng.next() * 2 - 1);

      // Roar.
      const roarLevel = this.alive * (0.24 + 0.5 * sp * sp + 0.75 * rh) * (0.35 + 0.65 * back);
      let y = this.roarLp.run(this.roarBp.run(n)) * roarLevel * (1 + this.turb * 6);
      y += this.bodyLp.run(n) * roarLevel * 0.25;

      // Afterburner: lumpy low rumble and crackle.
      if (rh > 0.001) {
        if ((this.k++ & 1023) === 0) this.rumbleTarget = this.rng.next();
        this.rumbleMod += (this.rumbleTarget - this.rumbleMod) * 0.0006;
        y += this.rumbleLp.run(n) * rh * (1.1 + 0.9 * this.rumbleMod) * (0.4 + 0.6 * back);
        // Sparse, sharp, positive spikes (shock-like), more of them the harder it burns.
        if (this.rng.next() < (40 + 260 * rh) / sr) this.crackle = (0.3 + Math.pow(this.rng.next(), 3) * 1.6) * rh;
        y += this.crackleLp.run(this.crackle) * (0.5 + 0.5 * back);
        this.crackle *= 0.86;
      }
      if (this.whoomp > 1e-4) {
        y += this.whoompLp.run(n) * this.whoomp * 5;
        this.whoomp *= 1 - 2.2 / sr;
      }

      // The fan shaft (N1): 40..135 Hz; its buzz-saw at high power, its blade-passing tone.
      const f1 = (40 + 95 * sp) * (this.alive * 0.85 + 0.15) * (1 + this.turb * 0.04);
      this.shaftPhase += f1 / sr;
      if (this.shaftPhase > 1) this.shaftPhase -= 1;
      const saw = Math.max(0, Math.min(1, (sp - 0.55) / 0.35));
      if (saw > 0) {
        let b = 0;
        for (let h = 0; h < SAW; h++) b += Math.sin(2 * Math.PI * ((this.shaftPhase * (h + 1) + this.sawPhase[h]!) % 1)) * this.sawAmp[h]!;
        y += b * saw * 0.045 * (0.5 + 0.8 * fr);
      }
      this.bpfPhase += (f1 * 28) / sr;
      if (this.bpfPhase > 1) this.bpfPhase -= 1;
      y += (Math.sin(2 * Math.PI * this.bpfPhase) + 0.35 * Math.sin(4 * Math.PI * this.bpfPhase)) * (0.006 + 0.03 * sp) * (0.3 + 1.2 * fr) * (1 + this.turb * 8);

      // Compressor (N2): a high whine, 5.5..9.5 kHz.
      this.hpPhase += ((5500 + 4000 * sp) * (this.alive * 0.9 + 0.1)) / sr;
      if (this.hpPhase > 1) this.hpPhase -= 1;
      y += Math.sin(2 * Math.PI * this.hpPhase) * (0.012 + 0.01 * (1 - sp)) * (0.2 + 1.3 * fr) * (0.1 + 0.9 * this.alive);

      y = this.dc.run(y) * 0.8;
      out[s] = Math.tanh(y * 1.3) / 1.3;
    }
  }
}
