import type * as THREE from 'three';

/**
 * Adaptive render quality, a ladder of steps from the sharpest to the lightest:
 *
 * 1. the pixel ratio, from the screen's (up to 1.5) down to one pixel per CSS pixel;
 * 2. then the "lite" effects (`onLite`: ambient occlusion off, a coarser shadow map), cheaper than
 *    blurring the picture;
 * 3. only then below one pixel per CSS pixel, to 0.75 at the very least.
 *
 * It steps down when frames run long and the graphics card is what holds them up, back up when
 * there is headroom. When the CPU's own work (physics, game, draw calls) fills the frame, fewer
 * pixels would not make it faster, only blurrier, and far things would shimmer: it stays put.
 * Changes are rare (at most every 1.5 s) because each one reallocates buffers.
 */
export class AdaptiveResolution {
  /** Current pixel ratio. */
  ratio: number;
  /** The lighter effects are on. */
  lite = false;
  /** Set to a number to pin the ratio (garage "Resolution" setting); null = automatic. */
  fixed: number | null = null;
  /** Called when the lighter effects go on or off. */
  onLite: (on: boolean) => void = () => {};
  /** The ladder (best first): pixel ratios, with the lite effects from `liteFrom` on. */
  private readonly steps: { ratio: number; lite: boolean }[];
  private step = 0;
  private avg = 1 / 60;
  private cpu = 0;
  private since = 0;

  constructor(
    private readonly renderer: Pick<THREE.WebGLRenderer, 'setPixelRatio'>,
    readonly max = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 1.5),
  ) {
    const floor = Math.min(1, max);
    const steps: { ratio: number; lite: boolean }[] = [];
    for (let r = max; r > floor + 0.01; r -= 0.15) steps.push({ ratio: Math.round(r * 100) / 100, lite: false });
    steps.push({ ratio: floor, lite: false }, { ratio: floor, lite: true });
    for (const r of [0.85, 0.75]) if (r < floor) steps.push({ ratio: r, lite: true });
    this.steps = steps;
    this.ratio = max;
    renderer.setPixelRatio(this.ratio);
  }

  /** The lowest pixel ratio it goes to. */
  get min(): number {
    return this.steps[this.steps.length - 1]!.ratio;
  }

  /** Call once per frame with the frame duration and the CPU time the last frame took (s). */
  sample(frameDt: number, cpu = 0): void {
    if (this.fixed !== null) {
      if (this.ratio !== this.fixed) {
        this.ratio = this.fixed;
        this.renderer.setPixelRatio(this.ratio);
      }
      this.setLite(false);
      return;
    }
    // Ignore throttled or stalled frames (background tab, breakpoints).
    if (frameDt <= 0 || frameDt > 0.2) return;
    this.avg += (frameDt - this.avg) * 0.05;
    this.cpu += (cpu - this.cpu) * 0.05;
    this.since += frameDt;
    if (this.since < 1.5) return;
    const gpuBound = this.cpu < this.avg * 0.7;
    if (this.avg > 1 / 50 && gpuBound && this.step < this.steps.length - 1) this.go(this.step + 1);
    else if (this.avg < 1 / 75 && this.step > 0) this.go(this.step - 1);
  }

  private go(step: number): void {
    this.step = step;
    const s = this.steps[step]!;
    if (s.ratio !== this.ratio) {
      this.ratio = s.ratio;
      this.renderer.setPixelRatio(this.ratio);
    }
    this.setLite(s.lite);
    this.since = 0;
  }

  private setLite(on: boolean): void {
    if (on === this.lite) return;
    this.lite = on;
    this.onLite(on);
  }
}
