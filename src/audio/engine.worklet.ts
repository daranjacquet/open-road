/**
 * The engine synthesiser on the audio thread: one processor per engine heard (the player's car,
 * the traffic nearby). The game posts the engine's state (rpm, throttle...) each frame; 'off'
 * silences it without tearing it down, 'stop' ends it.
 */
import { EngineSynth, type EngineInput, type EngineProfile } from './engineSynth';

// The AudioWorklet global scope (not in the DOM typings).
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class EngineProcessor extends AudioWorkletProcessor {
  private readonly synth: EngineSynth;
  private on = true;
  private alive = true;

  constructor(options: { processorOptions: { profile: EngineProfile; seed: number } }) {
    super();
    this.synth = new EngineSynth(options.processorOptions.profile, sampleRate, options.processorOptions.seed);
    this.port.onmessage = (e: MessageEvent<EngineInput | 'off' | 'stop'>): void => {
      if (e.data === 'stop') this.alive = false;
      else if (e.data === 'off') this.on = false;
      else {
        this.on = true;
        this.synth.set(e.data);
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
