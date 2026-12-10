import * as THREE from 'three';

/** Emissive materials that light up at night (street lamps, shop windows): their glow by day and by night. */
export const NIGHT_GLOW: { mat: THREE.MeshStandardMaterial; day: number; night: number }[] = [];

/** Register a material whose emissive intensity follows the night (0 day, 1 night). */
export function glowAtNight<T extends THREE.MeshStandardMaterial>(mat: T, day: number, night: number): T {
  NIGHT_GLOW.push({ mat, day, night });
  mat.emissiveIntensity = day;
  return mat;
}

/**
 * Lit windows for a facade texture: the facade tile (w x h px) repeated `reps` times each way, each
 * window lit warm with probability `lit`, the rest dark. Set as the emissive map (it tiles `reps`
 * times slower than the facade, so the lit windows do not repeat window after window).
 */
export function windowGlow(w: number, h: number, windows: [number, number, number, number][], reps: number, lit: number, seed: number): THREE.CanvasTexture {
  let a = seed >>> 0;
  const rnd = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const c = document.createElement('canvas');
  c.width = w * reps;
  c.height = h * reps;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < reps; i++) {
    for (let j = 0; j < reps; j++) {
      for (const [x, y, ww, hh] of windows) {
        if (rnd() > lit) continue;
        const v = 0.7 + rnd() * 0.3;
        g.fillStyle = rnd() < 0.2 ? `rgb(${Math.round(200 * v)},${Math.round(215 * v)},${Math.round(255 * v)})` : `rgb(${Math.round(255 * v)},${Math.round(205 * v)},${Math.round(130 * v)})`;
        g.fillRect(i * w + x, j * h + y, ww, hh);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / reps, 1 / reps);
  return t;
}
