/**
 * The engine synthesiser on the audio thread: one processor per engine heard (the player's car or
 * aircraft, the traffic nearby): a piston engine (`engineSynth.ts`) or a jet (`jetSynth.ts`). The game posts the engine's state (rpm, throttle...) each frame; 'off'
 * silences it without tearing it down, 'stop' ends it.
 */
import { EngineSynth, type EngineInput, type EngineProfile } from './engineSynth';
import { JetSynth, type JetInput } from './jetSynth';

// The AudioWorklet global scope (not in the DOM typings).
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class EngineProcessor extends AudioWorkletProcessor {
  private readonly synth: EngineSynth | JetSynth;
  private on = true;
  private alive = true;

  constructor(options: { processorOptions: { profile: EngineProfile | 'jet'; seed: number } }) {
    super();
    const { profile, seed } = options.processorOptions;
    this.synth = profile === 'jet' ? new JetSynth(sampleRate, seed) : new EngineSynth(profile, sampleRate, seed);
    this.port.onmessage = (e: MessageEvent<EngineInput | JetInput | 'off' | 'stop'>): void => {
      if (e.data === 'stop') this.alive = false;
      else if (e.data === 'off') this.on = false;
      else {
        this.on = true;
        (this.synth.set as (i: EngineInput | JetInput) => void)(e.data);
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const ch = outputs[0]?.[0];
    if (ch && this.on) this.synth.render(ch);
    return this.alive;
  }
}

registerProcessor('engine-synth', EngineProcessor);
