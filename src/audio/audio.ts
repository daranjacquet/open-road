import { bindings } from '../core/bindings';
import * as THREE from 'three';
import { clamp } from '../core/math';
import type { ImpactInfo } from '../damage/DamageModel';
import type { VehicleConfig } from '../vehicle/types';
import type { Vehicle } from '../vehicle/Vehicle';
import type { Aircraft } from '../vehicle/aircraft/Aircraft';
import { ENGINES, type EngineInput } from './engineSynth';
import type { JetInput } from './jetSynth';
import engineWorklet from './engine.worklet.ts?worker&url';

/** The car the player drives, as the audio hears it. */
export interface CarSound {
  def: { id: string };
  vehicle: Vehicle;
  damage: { engine: number };
  crush: { scrapes: readonly { speed: number }[] };
}

/** A traffic car near the listener. */
export interface Heard {
  /** Stable identity (the same car from frame to frame). */
  key: object;
  /** Engine model (a key of `ENGINES`) and its car's config (gearbox, wheels, revs). */
  model: string;
  cfg: VehicleConfig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** Road speed (m/s). */
  v: number;
}

/** Where the listener is: the camera, its mode (inside the car or not), and how far under a vault. */
export interface Listening {
  camera: THREE.Camera;
  /** 'hood': in the cabin; 'bumper': out front; 'chase': behind the car. */
  inside: 'chase' | 'hood' | 'bumper';
  /** 0..1: in a tunnel (the sound rings). */
  shelter: number;
  traffic: readonly Heard[];
}

const SOUND = 343;
/** Traffic engines heard at once (the nearest). */
const VOICES = 3;

/** One engine on the audio thread, its level, and (for traffic) where it is. */
interface Voice {
  node: AudioWorkletNode;
  model: string;
  gain: GainNode;
}

interface TrafficVoice {
  voice: Voice | null;
  key: object | null;
  road: BiquadFilterNode;
  roadGain: GainNode;
  panner: PannerNode;
  out: GainNode;
  gear: number;
  prevV: number;
  accel: number;
  /** Fading out: its car went (out of earshot or wrecked). */
  fade: number;
}

/**
 * Procedural audio (Web Audio). Each engine is synthesised cylinder by cylinder on the audio thread
 * (`engineSynth.ts`): a turbo flat-four, a cross-plane V8, a V12. Over it: tyres by surface
 * (asphalt roar; on dirt a low rumble, the gravel's crunch, stones knocking the floor and, when
 * the wheels slide, gravel thrown into the arches; grass swish), squeal from slip, wind, metal scraping, layered crash
 * sounds (thump, crumpling metal, debris, glass), landings and the suspension bottoming out, gear
 * changes, the nearest traffic in 3D with the Doppler shift, and the echo under a tunnel. No audio
 * files. M toggles mute.
 */
/** The kinds of sound with their own volume. */
export const SOUND_KINDS = ['engine', 'tyres', 'impacts', 'wind', 'traffic'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  /** The player's car (engine, tyres, wind, scraping) and the traffic, each into the echo too. */
  private carBus!: GainNode;
  private trafficBus!: GainNode;
  private echoSend!: GainNode;
  private noiseBuf!: AudioBuffer;
  private crunchBuf!: AudioBuffer;
  private debrisBuf!: AudioBuffer;
  private glassBuf!: AudioBuffer;
  muted = false;
  /** When the last pane's glass was heard (s, audio clock): a crash breaking four is one sound. */
  private lastGlass = -10;
  private pendingImpact = 0;
  private lastImpact = 0;
  private started = false;
  private workletReady = false;
  private readonly bank = new Map<string, AudioBuffer>();
  private readonly lastPlayed = new Map<readonly string[], string>();
  /** When the last heavy and medium crash recordings started (s, audio clock): not every 60 ms. */
  private lastHeavy = -10;
  private lastMedium = -10;
  /** The aircraft's engine (a jet, or a piston engine and its propeller). */
  private aircraftEngine: Voice | null = null;
  private wasOnGround = true;

  // The player's engine: its voice through the cabin filter (muffled from inside).
  private engine: Voice | null = null;
  private engineLp!: BiquadFilterNode;
  private engineOut!: GainNode;
  // Tyres and the air.
  private roadLp!: BiquadFilterNode;
  private roadGain!: GainNode;
  private dirtLp!: BiquadFilterNode;
  private dirtGain!: GainNode;
  private crunchSrc!: AudioBufferSourceNode;
  private crunchLp!: BiquadFilterNode;
  private crunchGain!: GainNode;
  private sprayGain!: GainNode;
  /** When the tyres were last updated (s, audio clock): stones knock at a rate, not per frame. */
  private lastTyres = 0;
  private grassGain!: GainNode;
  private squealBp!: BiquadFilterNode;
  private squealBp2!: BiquadFilterNode;
  private squealGain!: GainNode;
  private windLp!: BiquadFilterNode;
  private windGain!: GainNode;
  private scrapeGain!: GainNode;
  private readonly traffic: TrafficVoice[] = [];
  // Car state from the last frame (landings, gear changes).
  private airborne = 0;
  private lastVy = 0;
  private lastGear: number | null = null;
  private lastThump = 0;
  private lastCarId = '';
  private readonly lastCam = new THREE.Vector3();
  private readonly camVel = new THREE.Vector3();
  private lastFrame = 0;

  // Aircraft (and the fallback car engine if the audio thread is unavailable).
  private legacyGain!: GainNode;
  private legacyFilter!: BiquadFilterNode;
  private osc1!: OscillatorNode;
  private osc2!: OscillatorNode;
  private legacyNoise!: GainNode;
  private hornGain!: GainNode;

  constructor() {
    const start = (): void => {
      if (this.started) return;
      this.started = true;
      this.init();
    };
    window.addEventListener('keydown', start, { once: true });
    window.addEventListener('pointerdown', start, { once: true });
    window.addEventListener('keydown', (e) => {
      if (bindings.matches('mute', e)) this.toggleMute();
    });
  }

  private init(): void {
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = (this.ctx = new Ctor({ latencyHint: 'interactive' }));
      // Master: a gentle limiter so a big crash over a screaming engine never clips.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -9;
      limiter.knee.value = 6;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.2;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.6 * this.vol;
      this.master.connect(limiter).connect(ctx.destination);

      this.noiseBuf = this.makeNoise(2);
      this.crunchBuf = this.makeCrunch(3, 1100);
      this.debrisBuf = this.makeGrains(1.3, 0.0016, 700, 5200, 200, 1800, 0, 2.6);
      this.glassBuf = this.makeGlass();

      // The echo under a tunnel's vault.
      const echo = ctx.createConvolver();
      echo.buffer = this.makeEcho(2.6);
      this.echoSend = ctx.createGain();
      this.echoSend.gain.value = 0;
      this.echoSend.connect(echo).connect(this.master);
      this.carBus = ctx.createGain();
      this.carBus.connect(this.master);
      this.carBus.connect(this.echoSend);
      this.trafficBus = ctx.createGain();
      this.trafficBus.connect(this.master);
      this.trafficBus.connect(this.echoSend);
      // One volume per kind of sound (pause menu), each feeding the car bus.
      for (const k of ['engine', 'tyres', 'impacts', 'wind'] as const) {
        const g = ctx.createGain();
        g.connect(this.carBus);
        this.cats[k] = g;
      }
      this.cats.traffic = this.trafficBus;
      this.applyGain();

      this.engineLp = ctx.createBiquadFilter();
      this.engineLp.type = 'lowpass';
      this.engineLp.frequency.value = 14000;
      this.engineLp.Q.value = 0.5;
      this.engineOut = ctx.createGain();
      this.engineLp.connect(this.engineOut).connect(this.cats.engine!);

      // Road roar: rumble rising with speed.
      this.roadLp = ctx.createBiquadFilter();
      this.roadLp.type = 'lowpass';
      this.roadLp.Q.value = 0.8;
      this.roadGain = ctx.createGain();
      this.roadGain.gain.value = 0;
      this.loop(this.noiseBuf).connect(this.roadLp).connect(this.roadGain).connect(this.cats.tyres!);
      // Dirt, in three layers. The tyres rumbling over loose ground (low, lumpy)...
      this.dirtLp = ctx.createBiquadFilter();
      this.dirtLp.type = 'lowpass';
      this.dirtLp.Q.value = 0.7;
      const dirtLp2 = ctx.createBiquadFilter();
      dirtLp2.type = 'lowpass';
      dirtLp2.frequency.value = 420;
      this.dirtGain = ctx.createGain();
      this.dirtGain.gain.value = 0;
      this.loop(this.noiseBuf).connect(this.dirtLp).connect(dirtLp2).connect(this.dirtGain).connect(this.cats.tyres!);
      // ...the gravel crunching under the tread (dull grains of noise, no ringing; speed changes
      // how loud and how dense, hardly the pitch)...
      const crunchHp = ctx.createBiquadFilter();
      crunchHp.type = 'highpass';
      crunchHp.frequency.value = 220;
      this.crunchLp = ctx.createBiquadFilter();
      this.crunchLp.type = 'lowpass';
      this.crunchLp.Q.value = 0.5;
      this.crunchGain = ctx.createGain();
      this.crunchGain.gain.value = 0;
      this.crunchSrc = this.loop(this.crunchBuf);
      this.crunchSrc.connect(crunchHp).connect(this.crunchLp).connect(this.crunchGain).connect(this.cats.tyres!);
      // ...and, when the wheels slide or spin, gravel thrown into the wheel arches (a hiss).
      const sprayBp = ctx.createBiquadFilter();
      sprayBp.type = 'bandpass';
      sprayBp.frequency.value = 2200;
      sprayBp.Q.value = 0.7;
      this.sprayGain = ctx.createGain();
      this.sprayGain.gain.value = 0;
      const spray = this.loop(this.crunchBuf);
      spray.playbackRate.value = 1.3;
      spray.connect(sprayBp).connect(this.sprayGain).connect(this.cats.tyres!);
      // (Stones knocking the floor pan are one-shots, from `tyres`.)
      // Grass: a soft swish.
      const grassBp = ctx.createBiquadFilter();
      grassBp.type = 'bandpass';
      grassBp.frequency.value = 700;
      grassBp.Q.value = 0.6;
      this.grassGain = ctx.createGain();
      this.grassGain.gain.value = 0;
      this.loop(this.noiseBuf).connect(grassBp).connect(this.grassGain).connect(this.cats.tyres!);
      // Squeal: two narrow bands of the rubber's stick-slip, their pitch wavering.
      this.squealBp = ctx.createBiquadFilter();
      this.squealBp.type = 'bandpass';
      this.squealBp.Q.value = 28;
      this.squealBp2 = ctx.createBiquadFilter();
      this.squealBp2.type = 'bandpass';
      this.squealBp2.Q.value = 22;
      this.squealGain = ctx.createGain();
      this.squealGain.gain.value = 0;
      const sq = this.loop(this.noiseBuf);
      sq.connect(this.squealBp).connect(this.squealGain);
      sq.connect(this.squealBp2).connect(this.squealGain);
      this.squealGain.connect(this.cats.tyres!);
      for (const [rate, depth] of [
        [6.3, 38],
        [2.1, 55],
      ] as const) {
        const lfo = ctx.createOscillator();
        lfo.frequency.value = rate;
        const d = ctx.createGain();
        d.gain.value = depth;
        lfo.connect(d);
        d.connect(this.squealBp.frequency);
        d.connect(this.squealBp2.frequency);
        lfo.start();
      }
      // Wind, gusting.
      this.windLp = ctx.createBiquadFilter();
      this.windLp.type = 'lowpass';
      this.windLp.Q.value = 1.4;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0;
      const gust = ctx.createOscillator();
      gust.frequency.value = 0.23;
      const gustDepth = ctx.createGain();
      gustDepth.gain.value = 120;
      gust.connect(gustDepth).connect(this.windLp.frequency);
      gust.start();
      this.loop(this.noiseBuf).connect(this.windLp).connect(this.windGain).connect(this.cats.wind!);
      // Metal scraping over the ground: a few inharmonic plate modes and a grind.
      this.scrapeGain = ctx.createGain();
      this.scrapeGain.gain.value = 0;
      const scrape = this.loop(this.noiseBuf);
      for (const [f, q, g] of [
        [1850, 16, 0.9],
        [3150, 18, 0.7],
        [5200, 14, 0.5],
        [420, 1.2, 0.5],
      ] as const) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = q;
        const pg = ctx.createGain();
        pg.gain.value = g;
        scrape.connect(bp).connect(pg).connect(this.scrapeGain);
      }
      this.scrapeGain.connect(this.cats.tyres!);

      // The traffic: an engine (when the audio thread is up) and its tyres, placed in 3D.
      for (let i = 0; i < VOICES; i++) {
        const panner = new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 6, rolloffFactor: 1.1, maxDistance: 400 });
        const out = ctx.createGain();
        out.gain.value = 0;
        out.connect(panner).connect(this.trafficBus);
        const road = ctx.createBiquadFilter();
        road.type = 'lowpass';
        road.Q.value = 0.7;
        const roadGain = ctx.createGain();
        roadGain.gain.value = 0;
        this.loop(this.noiseBuf, Math.random() * 2).connect(road).connect(roadGain).connect(out);
        this.traffic.push({ voice: null, key: null, road, roadGain, panner, out, gear: 0, prevV: 0, accel: 0, fade: 0 });
      }

      this.initLegacy(ctx);
      this.loadBank();
      void ctx.audioWorklet
        ?.addModule(engineWorklet)
        .then(() => {
          this.workletReady = true;
        })
        .catch(() => {
          /* no audio thread: the simple engine plays instead */
        });
    } catch {
      this.ctx = null; // no audio available: the game runs silently
    }
  }

  /** Aircraft engines (piston drone, jet roar), the stall horn; the car's engine if no worklet. */
  private initLegacy(ctx: AudioContext): void {
    this.legacyFilter = ctx.createBiquadFilter();
    this.legacyFilter.type = 'lowpass';
    this.legacyFilter.Q.value = 2;
    this.legacyGain = ctx.createGain();
    this.legacyGain.gain.value = 0;
    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'square';
    const g1 = ctx.createGain();
    g1.gain.value = 0.55;
    const g2 = ctx.createGain();
    g2.gain.value = 0.25;
    this.osc1.connect(g1).connect(this.legacyFilter);
    this.osc2.connect(g2).connect(this.legacyFilter);
    this.legacyNoise = ctx.createGain();
    this.legacyNoise.gain.value = 0;
    this.loop(this.noiseBuf).connect(this.legacyNoise).connect(this.legacyFilter);
    this.legacyFilter.connect(this.legacyGain).connect(this.cats.engine ?? this.master);
    this.osc1.start();
    this.osc2.start();
    // Stall warning horn: a steady reedy tone, silent until the wing nears the stall.
    const horn = ctx.createOscillator();
    horn.type = 'square';
    horn.frequency.value = 2300;
    const hf = ctx.createBiquadFilter();
    hf.type = 'bandpass';
    hf.frequency.value = 2300;
    hf.Q.value = 3;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    horn.connect(hf).connect(this.hornGain).connect(this.master);
    horn.start();
  }

  // ---- Sound material, made once -------------------------------------------------------------

  private loop(buf: AudioBuffer, offset = Math.random()): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.start(0, offset % buf.duration);
    return src;
  }

  private makeNoise(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  /**
   * Grains: tiny ringing clicks (stones, bits of metal) at `density` per sample, each ringing at
   * `fLo`..`fHi` Hz for `dLo`..`dHi` samples, over a `rumble` of brown noise; `fall` thins them out
   * over the buffer (debris settling).
   */
  private makeGrains(seconds: number, density: number, fLo: number, fHi: number, dLo: number, dHi: number, rumble: number, fall: number): AudioBuffer {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const b = ctx.createBuffer(1, Math.floor(sr * seconds), sr);
    const d = b.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < d.length; i++) {
      brown = brown * 0.985 + (Math.random() * 2 - 1) * 0.06;
      d[i] = brown * rumble;
    }
    for (let i = 0; i < d.length; i++) {
      const t = i / d.length;
      if (Math.random() > density * Math.exp(-t * fall)) continue;
      const f = fLo * Math.pow(fHi / fLo, Math.random());
      const len = dLo + Math.random() * (dHi - dLo);
      const a = Math.pow(Math.random(), 1.6) * (Math.random() < 0.5 ? -1 : 1);
      const w = (2 * Math.PI * f) / sr;
      for (let k = 0; k < len * 4 && i + k < d.length; k++) d[i + k]! += a * Math.exp(-k / len) * Math.sin(w * k);
    }
    this.normalise(d, 0.9);
    return b;
  }

  /**
   * Gravel crunching: `perSecond` grains of noise, each a stone giving way under the tread, 1 to
   * 6 ms long (dull clicks, no ringing tone), mostly soft with a few harder ones, wrapping round
   * so the buffer loops seamlessly, softened at the top.
   */
  private makeCrunch(seconds: number, perSecond: number): AudioBuffer {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const b = ctx.createBuffer(1, Math.floor(sr * seconds), sr);
    const d = b.getChannelData(0);
    const n = d.length;
    for (let g = Math.floor(perSecond * seconds); g > 0; g--) {
      const at = Math.floor(Math.random() * n);
      const len = sr * (0.001 + Math.pow(Math.random(), 2) * 0.005);
      const a = 0.08 + Math.pow(Math.random(), 2.5) * 0.92;
      for (let k = 0; k < len * 3; k++) d[(at + k) % n]! += a * (Math.random() * 2 - 1) * Math.exp(-k / len);
    }
    let lp = 0;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) d[i] = lp += (d[i]! - lp) * 0.35;
    this.normalise(d, 0.9);
    return b;
  }

  /** Glass breaking: a crack, then shards tinkling down. */
  private makeGlass(): AudioBuffer {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const b = ctx.createBuffer(1, Math.floor(sr * 1.1), sr);
    const d = b.getChannelData(0);
    let prev = 0;
    for (let i = 0; i < sr * 0.04; i++) {
      const n = Math.random() * 2 - 1;
      d[i] = (n - prev) * Math.exp(-i / (sr * 0.012));
      prev = n;
    }
    for (let s = 0; s < 160; s++) {
      const at = Math.floor(Math.pow(Math.random(), 2.2) * sr * 0.9);
      const f = 2500 + Math.random() * 7000;
      const len = sr * (0.01 + Math.random() * 0.07);
      const a = 0.15 + Math.random() * 0.5;
      const w = (2 * Math.PI * f) / sr;
      for (let k = 0; k < len * 4 && at + k < d.length; k++) d[at + k]! += a * Math.exp(-k / len) * Math.sin(w * k);
    }
    this.normalise(d, 0.9);
    return b;
  }

  /** A tunnel's echo: early reflections off the walls, then a long, darkening tail (stereo). */
  private makeEcho(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const b = ctx.createBuffer(2, Math.floor(sr * seconds), sr);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        // Highs die first: the smoothing grows with time.
        lp += (Math.random() * 2 - 1 - lp) * Math.max(0.04, 0.9 * Math.exp(-t * 2.2));
        d[i] = lp * Math.exp(-t / 0.55) * Math.min(1, t / 0.02);
      }
      for (let r = 0; r < 7; r++) {
        const at = Math.floor(sr * (0.011 + r * 0.013 + Math.random() * 0.01));
        d[at] = d[at]! + (Math.random() < 0.5 ? -1 : 1) * (0.7 - r * 0.07);
      }
      this.normalise(d, 0.5);
    }
    return b;
  }

  private normalise(d: Float32Array, to: number): void {
    let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]!));
    if (peak > 0) for (let i = 0; i < d.length; i++) d[i]! *= to / peak;
  }

  /** The crash recordings (CC0, see public/assets/audio/SOURCES.md), fetched in the background. */
  private loadBank(): void {
    const ctx = this.ctx!;
    for (const name of BANK) {
      fetch(`${import.meta.env.BASE_URL}assets/audio/${name}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => this.bank.set(name, buf))
        .catch(() => {
          /* missing: the synthesised crash plays instead */
        });
    }
  }

  /**
   * One recording from `names` (not the last one played from them, when there is a choice), at
   * `level`, sped up or slowed by `rate` (slower sounds bigger), after `delay` s, through a
   * low-pass at `bright` Hz. False if none is loaded.
   */
  private play(names: readonly string[], level: number, rate: number, delay = 0, bright = 20000): boolean {
    const ctx = this.ctx!;
    const loaded = names.filter((n) => this.bank.has(n));
    if (!loaded.length) return false;
    const pool = loaded.length > 1 ? loaded.filter((n) => n !== this.lastPlayed.get(names)) : loaded;
    const name = pool[Math.floor(Math.random() * pool.length)]!;
    this.lastPlayed.set(names, name);
    const src = ctx.createBufferSource();
    src.buffer = this.bank.get(name)!;
    src.playbackRate.value = rate;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = bright;
    lp.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.value = level;
    src.connect(lp).connect(g).connect(this.cats.impacts!);
    src.start(ctx.currentTime + delay);
    return true;
  }

  // ---- Engines ---------------------------------------------------------------------------------

  private voice(model: string, out: AudioNode): Voice | null {
    if (!this.workletReady || !this.ctx) return null;
    const profile = model === 'jet' ? 'jet' : (ENGINES[model] ?? ENGINES['sedan']!);
    const node = new AudioWorkletNode(this.ctx, 'engine-synth', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { profile, seed: 1 + Math.floor(Math.random() * 1e6) },
    });
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    node.connect(gain).connect(out);
    return { node, model, gain };
  }

  private drop(v: Voice): void {
    v.node.port.postMessage('stop');
    v.node.disconnect();
    v.gain.disconnect();
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.applyGain();
  }

  /** Master volume, 0..1 (pause menu). */
  get volume(): number {
    return this.vol;
  }
  set volume(v: number) {
    this.vol = Math.min(Math.max(v, 0), 1);
    this.applyGain();
  }
  private vol = 1;

  /** Silence everything while the game is paused (the sound context stops). */
  setPaused(paused: boolean): void {
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  private applyGain(): void {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6 * this.vol, this.ctx.currentTime, 0.05);
    for (const k of SOUND_KINDS) this.cats[k]?.gain.setTargetAtTime(this.levels[k], this.ctx.currentTime, 0.05);
  }

  /** Volume of one kind of sound, 0..1. */
  level(kind: SoundKind): number {
    return this.levels[kind];
  }
  setLevel(kind: SoundKind, v: number): void {
    this.levels[kind] = Math.min(Math.max(v, 0), 1);
    this.applyGain();
  }
  private readonly levels: Record<SoundKind, number> = { engine: 1, tyres: 1, impacts: 1, wind: 1, traffic: 1 };
  private readonly cats: Partial<Record<SoundKind, GainNode>> = {};

  /** Queue an impact; played (merged) from `update` so a 100 ms crash is one big sound, not 100 clicks. */
  impact(i: ImpactInfo): void {
    this.pendingImpact += i.energy;
  }

  /** Queue an impact by its energy (J): an aircraft part hitting something. */
  impactEnergy(energy: number): void {
    this.pendingImpact += energy;
  }

  /** Per frame, driving: the player's car, the traffic round the camera, the echo. */
  update(car: CarSound, view: Listening, now: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const v = car.vehicle;
    // A non-finite value would make setTargetAtTime throw every frame: skip the frame instead.
    if (!Number.isFinite(v.rpm) || !Number.isFinite(v.speed) || !Number.isFinite(v.throttleCmd)) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;
    const dt = this.frameDt(now);
    this.listen(view, dt);
    this.legacyGain.gain.setTargetAtTime(0, t, 0.05);
    this.hornGain.gain.setTargetAtTime(0, t, 0.03);

    // The engine (a new car: a new engine).
    if (car.def.id !== this.lastCarId || (!this.engine && this.workletReady)) {
      if (this.engine) this.drop(this.engine);
      this.engine = this.voice(car.def.id, this.engineLp);
      this.lastCarId = car.def.id;
      this.lastGear = null;
    }
    const e = v.cfg.engine;
    const shifting = v.gearState.shiftTimer > 0;
    const gear = v.gear;
    const shaft = gear === 0 ? 0 : (Math.abs(v.vLong) / v.cfg.wheel.radius) * (60 / (2 * Math.PI)) * v.cfg.gearbox.finalDrive;
    const input: EngineInput = {
      rpm: v.rpm,
      throttle: shifting ? 0.03 : v.throttleCmd,
      idleRpm: e.idleRpm,
      redlineRpm: e.redlineRpm,
      limiter: v.limiter,
      damage: car.damage.engine,
      shaft,
      whine: gear < 0 ? 1.4 : gear === 0 ? 0 : 1 / Math.pow(gear, 0.6),
    };
    if (this.engine) {
      this.engine.node.port.postMessage(input);
      this.engine.gain.gain.setTargetAtTime(1, t, 0.05);
    } else {
      this.legacyEngine(v, t);
    }
    // From the cabin the exhaust is muffled; out front you hear the intake.
    const inside = view.inside;
    this.engineLp.frequency.setTargetAtTime(inside === 'hood' ? 2400 : inside === 'bumper' ? 7000 : 14000, t, 0.1);
    this.engineOut.gain.setTargetAtTime(inside === 'hood' ? 0.85 : 1, t, 0.1);

    this.tyres(car, view, t);
    this.bumps(car, now);
    if (this.lastGear !== null && gear !== this.lastGear && v.speed > 0.5) this.clunk(car.def.id === 'sedan' ? 0.9 : 0.5);
    this.lastGear = gear;
    this.flushImpacts(now);
    this.trafficSounds(view, dt, t);
  }

  /** The fallback engine: two oscillators at the firing rate through a revs-tracking low-pass. */
  private legacyEngine(v: Vehicle, t: number): void {
    const e = v.cfg.engine;
    const rpmN = clamp((v.rpm - e.idleRpm) / (e.redlineRpm - e.idleRpm), 0, 1);
    const f = (v.rpm / 60) * 3;
    this.osc1.frequency.setTargetAtTime(f, t, 0.03);
    this.osc2.frequency.setTargetAtTime(f * 2.01, t, 0.03);
    this.legacyFilter.frequency.setTargetAtTime(260 + rpmN * 1800 + v.throttleCmd * 900, t, 0.05);
    this.legacyGain.gain.setTargetAtTime(0.1 + 0.18 * v.throttleCmd + 0.08 * rpmN, t, 0.05);
    this.legacyNoise.gain.setTargetAtTime(0.05 + 0.12 * v.throttleCmd, t, 0.08);
  }

  /** Tyres on each surface, squeal, wind, scraping metal. */
  private tyres(car: CarSound, view: Listening, t: number): void {
    const v = car.vehicle;
    const s = v.speed;
    let asphalt = 0;
    let dirt = 0;
    let grass = 0;
    let touching = 0;
    let slip = 0;
    let slide = 0;
    for (const w of v.wheels) {
      if (!w.hit || w.detached) continue;
      touching++;
      if (w.surface === 'asphalt') {
        asphalt++;
        slip = Math.max(slip, Math.hypot(w.slipRatio, Math.tan(w.slipAngle) * 1.2));
      } else if (w.surface === 'dirt') dirt++;
      else grass++;
      slide = Math.max(slide, w.slideSpeed);
    }
    const n = Math.max(1, touching);
    const roll = clamp(s / 30, 0, 1.7);
    const inside = view.inside === 'hood';
    this.roadGain.gain.setTargetAtTime((asphalt / n) * (0.015 + 0.11 * Math.pow(roll, 1.3)) * (inside ? 1.2 : 1), t, 0.08);
    this.roadLp.frequency.setTargetAtTime(160 + s * 11, t, 0.1);
    // Dirt: the rumble and the crunch grow with speed; sliding or spinning in it adds the spray.
    const spray = clamp(slide / 8, 0, 1);
    const onDirt = dirt / n;
    const pace = Math.min(1, s / 25);
    this.dirtGain.gain.setTargetAtTime(onDirt * (0.05 + 0.3 * pace + 0.12 * spray) * (inside ? 1.25 : 1), t, 0.08);
    this.dirtLp.frequency.setTargetAtTime(110 + Math.min(s, 40) * 5, t, 0.1);
    this.crunchGain.gain.setTargetAtTime(onDirt * (s > 0.5 ? 0.04 + 0.2 * Math.sqrt(pace) + 0.1 * spray : 0) * (inside ? 0.7 : 1), t, 0.06);
    this.crunchSrc.playbackRate.setTargetAtTime(0.8 + 0.4 * pace, t, 0.15);
    this.crunchLp.frequency.setTargetAtTime((inside ? 1100 : 1500) + 1000 * pace, t, 0.1);
    this.sprayGain.gain.setTargetAtTime(onDirt * spray * spray * 0.14, t, 0.05);
    // A stone flicked up against the floor pan now and then, more often the faster you go.
    const dt = clamp(t - this.lastTyres, 0, 0.1);
    this.lastTyres = t;
    if (onDirt > 0 && s > 3 && Math.random() < dt * onDirt * (1 + 7 * pace)) this.stone(0.35 + Math.random() * 0.65);
    this.grassGain.gain.setTargetAtTime((grass / n) * (Math.min(1, s / 25) * 0.16 + spray * 0.1), t, 0.08);
    // Squeal (asphalt only): knobbly off-road tyres moan lower and softer.
    const knobbly = car.def.id === 'offroad';
    const sq = s > 2 ? clamp((slip - 0.18) * 1.5, 0, 1) : 0;
    const base = (knobbly ? 620 : 900) + Math.min(s, 40) * 6 + slip * 220;
    this.squealBp.frequency.setTargetAtTime(base, t, 0.06);
    this.squealBp2.frequency.setTargetAtTime(base * 1.47, t, 0.06);
    this.squealGain.gain.setTargetAtTime(sq * sq * (knobbly ? 0.5 : 0.85) * (asphalt / n), t, 0.04);
    // Wind: quieter from the cabin.
    this.windGain.gain.setTargetAtTime(clamp((s / 55) ** 2, 0, 1.4) * 0.28 * (inside ? 0.55 : 1), t, 0.12);
    this.windLp.frequency.setTargetAtTime(380 + s * 22, t, 0.2);
    // Metal on the ground.
    let scrape = 0;
    for (const c of car.crush.scrapes) scrape = Math.max(scrape, c.speed);
    this.scrapeGain.gain.setTargetAtTime(clamp(scrape / 12, 0, 1) * 0.35, t, scrape > 0 ? 0.02 : 0.08);
  }

  /** Landings and the suspension bottoming out. */
  private bumps(car: CarSound, now: number): void {
    const v = car.vehicle;
    let touching = 0;
    let bottom = 0;
    for (const w of v.wheels) {
      if (w.hit && !w.detached) touching++;
      bottom = Math.max(bottom, w.bottomSpeed);
    }
    const vy = v.body.linvel().y;
    if (touching === 0) this.airborne += 1;
    else {
      if (this.airborne > 12 && this.lastVy < -2) this.thump(clamp(-this.lastVy / 9, 0.2, 1));
      this.airborne = 0;
    }
    if (bottom > 1.2 && now - this.lastThump > 180) {
      this.lastThump = now;
      this.thump(clamp(bottom / 6, 0.15, 1));
    }
    this.lastVy = vy;
  }

  private flushImpacts(now: number): void {
    if (this.pendingImpact > 0 && now - this.lastImpact > 60) {
      this.crash(this.pendingImpact);
      this.pendingImpact = 0;
      this.lastImpact = now;
    }
  }

  private frameDt(now: number): number {
    const dt = this.lastFrame > 0 ? clamp((now - this.lastFrame) / 1000, 1e-3, 0.1) : 1 / 60;
    this.lastFrame = now;
    return dt;
  }

  /** The listener at the camera; the echo under a vault. */
  private listen(view: Listening, dt: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const cam = view.camera;
    const p = cam.getWorldPosition(_p);
    this.camVel.lerp(_v.copy(p).sub(this.lastCam).divideScalar(dt), 0.3);
    if (this.lastCam.distanceToSquared(p) > 400) this.camVel.set(0, 0, 0);
    this.lastCam.copy(p);
    const fwd = cam.getWorldDirection(_f);
    const up = _u.set(0, 1, 0).applyQuaternion(cam.getWorldQuaternion(_q));
    const l = ctx.listener;
    if (l.positionX) {
      l.positionX.setTargetAtTime(p.x, t, 0.02);
      l.positionY.setTargetAtTime(p.y, t, 0.02);
      l.positionZ.setTargetAtTime(p.z, t, 0.02);
      l.forwardX.setTargetAtTime(fwd.x, t, 0.02);
      l.forwardY.setTargetAtTime(fwd.y, t, 0.02);
      l.forwardZ.setTargetAtTime(fwd.z, t, 0.02);
      l.upX.setTargetAtTime(up.x, t, 0.02);
      l.upY.setTargetAtTime(up.y, t, 0.02);
      l.upZ.setTargetAtTime(up.z, t, 0.02);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
    }
    this.echoSend.gain.setTargetAtTime(view.shelter * 0.5, t, 0.15);
  }

  /** The nearest traffic: engines on a made-up automatic gearbox, tyres, in 3D, Doppler-shifted. */
  private trafficSounds(view: Listening, dt: number, t: number): void {
    const heard = view.traffic;
    // Keep each voice on its car; hand free voices to the cars not heard yet.
    for (const tv of this.traffic) {
      if (tv.key && !heard.some((h) => h.key === tv.key)) {
        tv.key = null;
        tv.fade = 1;
      }
    }
    for (const h of heard) {
      if (this.traffic.some((tv) => tv.key === h.key)) continue;
      const tv = this.traffic.find((x) => !x.key);
      if (!tv) break;
      tv.key = h.key;
      tv.fade = 0;
      tv.prevV = h.v;
      tv.accel = 0;
      tv.gear = 0;
      if (!tv.voice || tv.voice.model !== h.model) {
        if (tv.voice) this.drop(tv.voice);
        tv.voice = this.voice(h.model, tv.out);
      }
    }
    const lp = this.lastCam;
    for (const tv of this.traffic) {
      const h = tv.key ? heard.find((x) => x.key === tv.key) : undefined;
      if (!h) {
        tv.out.gain.setTargetAtTime(0, t, 0.15);
        if (tv.fade > 0) {
          tv.fade -= dt * 2;
          if (tv.fade <= 0 && tv.voice) tv.voice.node.port.postMessage('off');
        }
        continue;
      }
      // Doppler: the source's and the listener's speeds along the line between them.
      const dx = h.x - lp.x;
      const dy = h.y - lp.y;
      const dz = h.z - lp.z;
      const dist = Math.max(0.5, Math.hypot(dx, dy, dz));
      const away = (h.vx * dx + h.vz * dz) / dist;
      const toward = (this.camVel.x * dx + this.camVel.y * dy + this.camVel.z * dz) / dist;
      const doppler = clamp((SOUND + toward) / (SOUND + away), 0.7, 1.4);
      tv.panner.positionX.setTargetAtTime(h.x, t, 0.03);
      tv.panner.positionY.setTargetAtTime(h.y + 0.5, t, 0.03);
      tv.panner.positionZ.setTargetAtTime(h.z, t, 0.03);
      tv.out.gain.setTargetAtTime(0.9, t, 0.3);
      // Its engine: an automatic gearbox, shifting up early when cruising, later when pulling.
      tv.accel += ((h.v - tv.prevV) / dt - tv.accel) * Math.min(1, dt * 3);
      tv.prevV = h.v;
      const thr = h.v < 0.5 ? 0 : tv.accel > 0.15 ? clamp(0.3 + tv.accel * 0.35, 0, 1) : tv.accel < -0.6 ? 0 : 0.22;
      const g = h.cfg.gearbox;
      const e = h.cfg.engine;
      const wheelRpm = (h.v / h.cfg.wheel.radius) * (60 / (2 * Math.PI));
      const rpmIn = (k: number): number => wheelRpm * g.ratios[k]! * g.finalDrive;
      if (rpmIn(tv.gear) > (thr > 0.5 ? 4300 : 2600) && tv.gear < g.ratios.length - 1) tv.gear++;
      else if (tv.gear > 0 && rpmIn(tv.gear) < 1300) tv.gear--;
      const rpm = Math.max(e.idleRpm, rpmIn(tv.gear));
      if (tv.voice) {
        tv.voice.gain.gain.setTargetAtTime(0.8, t, 0.1);
        tv.voice.node.port.postMessage({
          rpm: rpm * doppler,
          throttle: thr,
          idleRpm: e.idleRpm,
          redlineRpm: e.redlineRpm,
          limiter: false,
          damage: 0,
          shaft: wheelRpm * g.finalDrive * doppler,
          whine: 0.3,
        } satisfies EngineInput);
      }
      tv.road.frequency.setTargetAtTime((180 + h.v * 12) * doppler, t, 0.05);
      tv.roadGain.gain.setTargetAtTime(0.02 + clamp(h.v / 30, 0, 1.5) ** 1.3 * 0.22, t, 0.1);
    }
  }

  /**
   * Aircraft: the jet (roar, fan, compressor, afterburner) or the piston engine and its propeller,
   * synthesised like the cars' engines, louder behind the jet's nozzle and muffled from the cockpit;
   * wind over the airframe, the tyres on the runway, the stall horn, and the crash sounds of parts
   * hitting things. `pose` is the aircraft's (for where the listener is round it).
   */
  updateAircraft(ac: Aircraft, now: number, stallWarning: boolean, view?: Listening, pose?: { pos: THREE.Vector3; quat: THREE.Quaternion }, cockpit = false): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const st = ac.state;
    if (!Number.isFinite(st.rpm) || !Number.isFinite(st.airspeed)) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;
    const dt = this.frameDt(now);
    // The car is parked: its engine, tyres and scraping fall silent.
    this.engine?.gain.gain.setTargetAtTime(0, t, 0.1);
    for (const g of [this.dirtGain, this.crunchGain, this.sprayGain, this.grassGain, this.squealGain, this.scrapeGain]) g.gain.setTargetAtTime(0, t, 0.05);
    const e = ac.cfg.engine;
    const jet = e.kind === 'jet';
    const running = !ac.propBroken && ac.engineHealth > 0;
    const rpmN = clamp((st.rpm - e.idleRpm) / (e.maxRpm - e.idleRpm), 0, 1);
    const throttle = running ? ac.controls.throttle : 0;
    const model = jet ? 'jet' : 'sr22';
    if ((!this.aircraftEngine || this.aircraftEngine.model !== model) && this.workletReady) {
      if (this.aircraftEngine) this.drop(this.aircraftEngine);
      this.aircraftEngine = this.voice(model, this.engineLp);
    }
    // Where the listener is round the aircraft: ahead of it (the intake, the fan) or behind (the nozzle).
    let front = cockpit ? 0.75 : 0.3;
    if (pose && view && !cockpit) {
      const to = _v.copy(view.camera.getWorldPosition(_p)).sub(pose.pos).normalize();
      front = clamp(0.5 + 0.5 * to.dot(_f.set(0, 0, 1).applyQuaternion(pose.quat)), 0, 1);
    }
    const voice = this.aircraftEngine;
    if (voice) {
      this.legacyGain.gain.setTargetAtTime(0, t, 0.05);
      if (jet) {
        voice.node.port.postMessage({ spool: running ? rpmN : 0, running, reheat: st.afterburner ? clamp((ac.controls.throttle - 0.85) / 0.15, 0.3, 1) : 0, front } satisfies JetInput);
      } else {
        voice.node.port.postMessage({ rpm: st.rpm, throttle, idleRpm: e.idleRpm, redlineRpm: e.maxRpm, limiter: false, damage: running ? 1 - ac.engineHealth : 0, shaft: 0, whine: 0 } satisfies EngineInput);
      }
      voice.gain.gain.setTargetAtTime(running || st.rpm > 100 ? (jet ? 1.1 : 1) : 0, t, 0.2);
    } else {
      this.legacyAircraft(ac, t, running, rpmN, throttle);
    }
    // From the cockpit, the canopy takes the edge off; outside, the open air.
    this.engineLp.frequency.setTargetAtTime(cockpit ? 1800 : 16000, t, 0.15);
    this.engineOut.gain.setTargetAtTime(cockpit ? 0.7 : 1, t, 0.15);
    const v = st.airspeed;
    this.windLp.frequency.setTargetAtTime(300 + v * 9, t, 0.2);
    this.windGain.gain.setTargetAtTime(clamp((v / 70) ** 2, 0, 1.2) * (cockpit ? 0.22 : 0.3), t, 0.15);
    // Rolling on the runway: the tyres' rumble.
    this.roadGain.gain.setTargetAtTime(st.onGround ? clamp(v / 40, 0, 1.4) * 0.12 : 0, t, 0.08);
    this.roadLp.frequency.setTargetAtTime(140 + v * 8, t, 0.1);
    if (st.onGround && !this.wasOnGround && st.vs < -1.5) this.thump(clamp(-st.vs / 6, 0.2, 1));
    this.wasOnGround = st.onGround;
    this.hornGain.gain.setTargetAtTime(stallWarning && !this.muted ? 0.05 : 0, t, 0.03);
    this.flushImpacts(now);
    if (view) {
      this.listen(view, dt);
      this.trafficSounds(view, dt, t);
    }
  }

  /** Without the audio thread: oscillators for the jet's rumble and whine, or the propeller's drone. */
  private legacyAircraft(ac: Aircraft, t: number, running: boolean, rpmN: number, throttle: number): void {
    const st = ac.state;
    if (ac.cfg.engine.kind === 'jet') {
      const spool = running ? rpmN : 0;
      this.osc1.frequency.setTargetAtTime(42 + spool * 30, t, 0.2);
      this.osc2.frequency.setTargetAtTime(1400 + spool * 2600, t, 0.3);
      this.legacyFilter.frequency.setTargetAtTime(900 + spool * 3200, t, 0.2);
      this.legacyGain.gain.setTargetAtTime(running ? 0.05 + 0.07 * spool : 0, t, 0.2);
      this.legacyNoise.gain.setTargetAtTime(running ? 0.1 + 0.25 * spool + (st.afterburner ? 0.3 : 0) : 0, t, 0.25);
    } else {
      const f = Math.max(8, (st.rpm / 60) * 3);
      this.osc1.frequency.setTargetAtTime(f, t, 0.05);
      this.osc2.frequency.setTargetAtTime(f * 2.0, t, 0.05);
      this.legacyFilter.frequency.setTargetAtTime(220 + rpmN * 900 + throttle * 700, t, 0.08);
      this.legacyGain.gain.setTargetAtTime(running ? 0.12 + 0.2 * throttle + 0.08 * rpmN : 0, t, 0.08);
      this.legacyNoise.gain.setTargetAtTime(running ? 0.08 + 0.22 * throttle * rpmN : 0.02 * rpmN, t, 0.1);
    }
  }

  /** Silence the aircraft-only sounds (back in a car). */
  leaveAircraft(): void {
    if (!this.ctx) return;
    this.hornGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    this.legacyGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    if (this.aircraftEngine) {
      this.drop(this.aircraftEngine);
      this.aircraftEngine = null;
    }
  }

  // ---- One-shots -------------------------------------------------------------------------------

  /** A short tyre chirp (a wheel touching the runway at speed), 0..1. */
  chirp(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1300;
    bp.Q.value = 6;
    this.burst(this.noiseBuf, bp, clamp(strength, 0.05, 1) * 0.35, 0.25, t, this.master);
  }

  /**
   * Glass shattering (a window giving way): one sound for a crash however many panes go (within
   * half a second), under the metal, dulled, a beat after the hit.
   */
  glass(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    if (t - this.lastGlass < 0.5) return;
    this.lastGlass = t;
    const delay = 0.04 + Math.random() * 0.05;
    if (this.play(GLASS, 0.2, 0.85 + Math.random() * 0.15, delay, 4500)) return;
    const src = ctx.createBufferSource();
    src.buffer = this.glassBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.2;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 4500;
    const g = ctx.createGain();
    g.gain.value = 0.16;
    src.connect(lp).connect(g).connect(this.cats.impacts!);
    src.start(t + delay);
  }

  /** A part torn off: a clank and bits falling. */
  detach(name: string): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    this.clunk(name === 'wheel' ? 1 : 0.7);
    const wheel = name === 'wheel';
    if (this.play(wheel ? WHEEL_OFF : DEBRIS, wheel ? 0.55 : 0.4, 0.85 + Math.random() * 0.3, 0.03)) return;
    this.debris(wheel ? 0.5 : 0.3, ctx.currentTime + 0.04);
  }

  /** A noise (or any buffer) burst through `filter`, decaying over `decay` s. */
  private burst(buf: AudioBuffer, filter: AudioNode, level: number, decay: number, t: number, out: AudioNode, rate = 1): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
    src.connect(filter).connect(g).connect(out);
    src.start(t, Math.random() * (buf.duration - decay - 0.05 > 0 ? buf.duration - decay - 0.05 : 0));
    src.stop(t + decay + 0.05);
  }

  /**
   * The car's body taking the hit: a deep boom of low noise (heard even on small speakers, where
   * the thud's sine is not), longer and lower the harder the hit.
   */
  private boom(loud: number, t: number): void {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380 - loud * 160;
    lp.Q.value = 1.2;
    this.burst(this.noiseBuf, lp, 0.9 * loud, 0.18 + loud * 0.35, t, this.cats.impacts!);
  }

  /** A falling-pitch sine (a body's thud). */
  private thud(f0: number, f1: number, level: number, decay: number, t: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
    o.connect(g).connect(this.cats.impacts!);
    o.start(t);
    o.stop(t + decay + 0.02);
  }

  /** Landing or bottoming out: the body's thud and the suspension's knock. */
  private thump(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    this.thud(70, 34, 0.55 * strength, 0.28, t);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    this.burst(this.noiseBuf, lp, 0.5 * strength, 0.2, t, this.cats.impacts!);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 820;
    bp.Q.value = 4;
    this.burst(this.noiseBuf, bp, 0.25 * strength, 0.06, t, this.cats.impacts!);
  }

  /** A gear going in (or a part coming loose): a short mechanical clunk. */
  private clunk(level: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 3;
    this.burst(this.noiseBuf, bp, 0.12 * level, 0.045, t, this.cats.impacts!);
    this.thud(190, 120, 0.1 * level, 0.06, t);
  }

  /** A stone knocking the underside: a short, hollow tok, never loud. */
  private stone(level: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 700 + Math.random() * 1300;
    bp.Q.value = 2.5;
    this.burst(this.noiseBuf, bp, 0.16 * level, 0.03 + Math.random() * 0.04, t, this.cats.tyres!);
  }

  private debris(level: number, t: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.debrisBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const g = ctx.createGain();
    g.gain.value = level;
    src.connect(g).connect(this.cats.impacts!);
    src.start(t);
  }

  /**
   * A crash, by the energy the crumple zones took (J), from recordings: a knock of metal for a
   * light one; sheet metal crunching for a harder one; for a big one a whole crash over a slam of
   * heavy metal and debris raining down, dulled so the metal and the weight lead (the windows'
   * glass is its own, quieter sound). Slower playback for harder hits
   * (bigger, deeper), a random take each time, never the same twice in a row. Under it all, the
   * body's thud (synthesised). Until the recordings are in, the synthesised crash.
   */
  private crash(energy: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const loud = clamp(Math.sqrt(energy) / 450, 0.06, 1);
    if (!this.bank.size) {
      this.synthCrash(loud, t);
      return;
    }
    this.thud(85 + loud * 50, 34, 0.75 * loud, 0.3 + loud * 0.25, t);
    this.boom(loud, t);
    const vary = (): number => 0.92 + Math.random() * 0.16;
    // A pile-up (a rollover crushing on and on) sounds as one long crash, not a heavy one every frame.
    let tier = loud > 0.55 ? 2 : loud > 0.22 ? 1 : 0;
    if (tier === 2 && t - this.lastHeavy < 0.6) tier = 1;
    if (tier === 1 && t - this.lastMedium < 0.16) tier = 0;
    if (tier === 2) {
      this.lastHeavy = this.lastMedium = t;
      // Metal first: the crash recording dulled, the crunching sheet metal and the slam over it,
      // bits falling after.
      this.play(CRASH, 0.6 + 0.2 * loud, (0.98 - 0.14 * loud) * vary(), 0, 6500);
      this.play(CRUNCH, 0.75 * loud, 0.82 * vary(), 0.02, 7000);
      this.play(SLAM, 0.6 * loud, (0.88 - 0.12 * loud) * vary(), 0.01, 3000);
      this.play(DEBRIS, 0.35 * loud, vary(), 0.14 + Math.random() * 0.15, 5000);
    } else if (tier === 1) {
      this.lastMedium = t;
      this.play(CRUNCH, 0.5 + 0.5 * loud, (1 - 0.2 * loud) * vary(), 0, 6000);
      this.play(HIT, 0.3 + 0.35 * loud, 0.9 * vary(), 0, 1800 + 4000 * loud);
      if (loud > 0.4) this.play(DEBRIS, 0.2 * loud, vary(), 0.08 + Math.random() * 0.1, 4500);
    } else {
      // A knock: a dull bonk of the panel, not a bright clang.
      this.play(HIT, 0.15 + 1.1 * loud, (1 - 0.3 * loud) * vary(), 0, 900 + 3500 * loud);
    }
  }

  /** The synthesised crash: thump, a crack of noise, struck plate modes, debris. */
  private synthCrash(loud: number, t: number): void {
    const ctx = this.ctx!;
    this.thud(85 + loud * 50, 34, 0.8 * loud, 0.3 + loud * 0.25, t);
    this.boom(loud, t);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500 + loud * 1500;
    this.burst(this.noiseBuf, lp, 0.7 * loud, 0.15 + loud * 0.3, t, this.cats.impacts!);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    this.burst(this.noiseBuf, hp, 0.15 * loud, 0.06 + loud * 0.05, t, this.cats.impacts!);
    const f0 = 260 + Math.random() * 420;
    for (const [ratio, q, decay] of [
      [1, 9, 0.55],
      [2.76, 12, 0.4],
      [5.4, 15, 0.28],
      [8.93, 18, 0.18],
    ] as const) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f0 * ratio * (0.95 + Math.random() * 0.1);
      bp.Q.value = q;
      this.burst(this.noiseBuf, bp, 1.6 * loud, decay * (0.4 + loud * 0.8), t + Math.random() * 0.015, this.cats.impacts!);
    }
    if (loud > 0.3) this.debris(0.6 * loud, t + 0.05 + Math.random() * 0.05);
  }
}

/** The recordings, by role (files in public/assets/audio). */
const CRASH = ['crash-heavy-1', 'crash-heavy-2'] as const;
const CRUNCH = ['crunch-1', 'crunch-2', 'crunch-3', 'crunch-4', 'crunch-5'] as const;
const HIT = ['hit-1', 'hit-2', 'hit-door'] as const;
const SLAM = ['slam-barrier'] as const;
const DEBRIS = ['debris-1', 'debris-2', 'debris-3'] as const;
const GLASS = ['glass-1', 'glass-2'] as const;
const WHEEL_OFF = ['debris-1', 'hit-2'] as const;
const BANK = [...CRASH, ...CRUNCH, ...HIT, ...SLAM, ...DEBRIS, ...GLASS];

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _q = new THREE.Quaternion();
