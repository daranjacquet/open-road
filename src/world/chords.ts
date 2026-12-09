import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export interface P3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Splits a polyline into chords that stay within `tol` (m) of every point they skip and are at
 * most `maxLen` long: [first, last] index pairs, end to end. A wall or rail laid along a road as one
 * box per chord instead of one per sample keeps its shape and costs Rapier far fewer colliders (each
 * fixed collider costs every world step, even far away and asleep).
 */
export function chords(pts: P3[], tol: number, maxLen: number): [number, number][] {
  const out: [number, number][] = [];
  let a = 0;
  while (a < pts.length - 1) {
    let b = a + 1;
    while (b + 1 < pts.length && fits(pts, a, b + 1, tol, maxLen)) b++;
    out.push([a, b]);
    a = b;
  }
  return out;
}

function fits(pts: P3[], a: number, b: number, tol: number, maxLen: number): boolean {
  const A = pts[a]!;
  const B = pts[b]!;
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const dz = B.z - A.z;
  const len2 = dx * dx + dy * dy + dz * dz;
  if (len2 > maxLen * maxLen) return false;
  for (let k = a + 1; k < b; k++) {
    const P = pts[k]!;
    const t = Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy + (P.z - A.z) * dz) / (len2 || 1)));
    if (Math.hypot(A.x + dx * t - P.x, A.y + dy * t - P.y, A.z + dz * t - P.z) > tol) return false;
  }
  return true;
}

const _yaw = new THREE.Quaternion();
const _pitch = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

/**
 * A box from `a` to `b` (its length along local z, `extra` added at each end), `hx` across and
 * `hy` up from the line (the line is its bottom face's centre line). Turned in yaw and pitched with
 * the slope, never rolled.
 */
export function boxAlong(R: typeof RAPIER, a: P3, b: P3, hx: number, hy: number, extra = 0): RAPIER.ColliderDesc {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const flat = Math.hypot(dx, dz);
  const len = Math.hypot(flat, dy);
  _yaw.setFromAxisAngle(Y, Math.atan2(dx, dz));
  _pitch.setFromAxisAngle(X, -Math.atan2(dy, flat));
  const q = _yaw.multiply(_pitch);
  // The bottom centre line rises along the box's own up axis by hy.
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  return R.ColliderDesc.cuboid(hx, hy, len / 2 + extra)
    .setTranslation((a.x + b.x) / 2 + up.x * hy, (a.y + b.y) / 2 + up.y * hy, (a.z + b.z) / 2 + up.z * hy)
    .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
}
