import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CONTAINER, containerGeometry } from '../src/world/containers';
import { PAVE, paveRect } from '../src/world/terrain';

describe('port models', () => {
  it('a container is modelled to ISO 40 ft size, with its UVs', () => {
    const g = containerGeometry();
    g.computeBoundingBox();
    const size = g.boundingBox!.getSize(new THREE.Vector3());
    // (The doors' locking bars and cams stand proud of the length, as on the real ones.)
    expect(size.x).toBeGreaterThan(CONTAINER.L - 0.01);
    expect(size.x).toBeLessThan(CONTAINER.L + 0.12);
    expect(size.y).toBeCloseTo(CONTAINER.H, 1);
    expect(size.z).toBeGreaterThan(CONTAINER.W - 0.05);
    expect(size.z).toBeLessThan(CONTAINER.W + 0.05);
    expect(g.getAttribute('uv').count).toBe(g.getAttribute('position').count);
    // Detailed but bounded: under 3,000 triangles.
    expect(g.getAttribute('position').count / 3).toBeLessThan(3000);
  });

  it("the walls' faces point outwards", () => {
    const g = containerGeometry();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    let out = 0;
    let all = 0;
    for (let i = 0; i < p.count; i++) {
      // Vertices on the long sides' outer skin.
      if (Math.abs(Math.abs(p.getZ(i)) - (CONTAINER.W / 2 - 0.012)) < 0.002 && Math.abs(p.getX(i)) < 5) {
        all++;
        if (Math.sign(n.getZ(i)) === Math.sign(p.getZ(i))) out++;
      }
    }
    expect(all).toBeGreaterThan(100);
    expect(out / all).toBeGreaterThan(0.95);
  });

  it('an axis-aligned rectangle becomes a pavement', () => {
    expect(paveRect([10, 20, 30, 60], PAVE.concrete)).toEqual({ x: 20, z: 40, hw: 10, hd: 20, kind: PAVE.concrete });
  });
});
