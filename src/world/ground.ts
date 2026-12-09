import * as THREE from 'three';
import type { Surface } from '../core/physics';
import { ASPHALT, DIRT, type SurfaceMap } from './surface';

export type { Surface } from '../core/physics';

export { SURFACE_GRIP } from '../core/physics';

/** Surface under (x, z): the painted raster (roads, circuits, city, places), grass elsewhere. */
export function surfaceLookup(raster: SurfaceMap | null): (x: number, z: number) => Surface {
  return (x, z) => {
    const c = raster?.get(x, z);
    if (c === ASPHALT) return 'asphalt';
    if (c === DIRT) return 'dirt';
    return 'grass';
  };
}

export function tileTexture(draw: (g: CanvasRenderingContext2D, s: number) => void, size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function noiseFill(g: CanvasRenderingContext2D, s: number, base: [number, number, number], amp: number): void {
  const img = g.createImageData(s, s);
  for (let i = 0; i < s * s; i++) {
    const n = (Math.random() - 0.5) * amp;
    img.data[i * 4] = base[0] + n;
    img.data[i * 4 + 1] = base[1] + n;
    img.data[i * 4 + 2] = base[2] + n;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}


