/**
 * Ship-to-shore container cranes, modelled after the real ones: four box-section legs on rail
 * bogies, sill and portal beams, a twin-girder boom running from the backreach over the quay out
 * past the ship, the A-frame with its forestays and backstays, the machinery house at the back,
 * the trolley with the operator's cab under it, the spreader hanging on its ropes, walkways with
 * handrails, floodlights, hazard paint at the feet.
 */
import * as THREE from 'three';
import type { StaticBatch } from './batch';
import { canvasTexture } from './batch';

export interface CraneMaterials {
  paint: THREE.Material;
  blue: THREE.Material;
  dark: THREE.Material;
  glass: THREE.Material;
  hazard: THREE.Material;
  lamp: THREE.Material;
}

export function craneMaterials(): CraneMaterials {
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.2, ...o });
  // Black and yellow chevrons, for the legs' feet and the bogies.
  const stripes = canvasTexture(64, 64, (g) => {
    g.fillStyle = '#e0b21c';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#1b1b1b';
    for (let k = -64; k < 128; k += 32) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k + 16, 0);
      g.lineTo(k + 16 + 64, 64);
      g.lineTo(k + 64, 64);
      g.fill();
    }
  });
  stripes.colorSpace = THREE.SRGBColorSpace;
  return {
    paint: std({ color: 0xe9e8e2 }),
    blue: std({ color: 0x2b5c9a, roughness: 0.5 }),
    dark: std({ color: 0x3a3d40, roughness: 0.6, metalness: 0.5 }),
    glass: std({ color: 0x1a2630, roughness: 0.05, metalness: 0.6 }),
    hazard: std({ map: stripes, roughness: 0.6 }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xfff4d6 }),
  };
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _y = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3(1, 1, 1);

/**
 * A ship-to-shore crane standing at (x, y, z), the boom pointing along yaw's +z (out over the
 * water), rails 16 m apart under it (z -7 and +7 locally). Returns the legs' centres (for colliders).
 */
export function stsCrane(b: StaticBatch, m: CraneMaterials, x: number, y: number, z: number, yaw: number): [number, number][] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  /** Local (along the quay, up, out to sea) to world. */
  const w = (lx: number, ly: number, lz: number, out: THREE.Vector3): THREE.Vector3 => out.set(x + lx * c + lz * s, y + ly, z - lx * s + lz * c);
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, lx: number, ly: number, lz: number, shadow = true): void => {
    w(lx, ly, lz, _a);
    b.add(geo, mat, _a.x, _a.y, _a.z, yaw, 0, 0, shadow);
  };
  const box = (sx: number, sy: number, sz: number, mat: THREE.Material, lx: number, ly: number, lz: number, shadow = true): void =>
    put(new THREE.BoxGeometry(sx, sy, sz), mat, lx, ly, lz, shadow);
  /** A member from one local point to another, of a square (or round, when `round`) section. */
  const member = (p: [number, number, number], q: [number, number, number], size: number, mat: THREE.Material, round = false): void => {
    w(...p, _a);
    w(...q, _b);
    const len = _d.subVectors(_b, _a).length();
    const geo = round ? new THREE.CylinderGeometry(size / 2, size / 2, len, 6, 1) : new THREE.BoxGeometry(size, len, size);
    _q.setFromUnitVectors(_y, _d.normalize());
    _m.compose(_a.add(_b).multiplyScalar(0.5), _q, _s);
    b.add(geo.applyMatrix4(_m), mat, 0, 0, 0, 0, 0, 0, true);
  };

  const legX = 8.5;
  const legZ = 8;
  const portal = 36;
  const boomY = 38.5;
  const back = -26;
  const tip = 56;
  const legs: [number, number][] = [];
  // Bogies: two a leg, four wheels each, on the rails; the equaliser beam over them.
  for (const lx of [-legX, legX]) {
    for (const lz of [-legZ, legZ]) {
      for (const bx of [-1.6, 1.6]) {
        box(2.6, 0.9, 0.9, m.hazard, lx + bx, 1.0, lz);
        for (const wx of [-0.75, 0.75]) put(new THREE.CylinderGeometry(0.42, 0.42, 0.5, 14).rotateX(Math.PI / 2), m.dark, lx + bx + wx, 0.42, lz);
      }
      box(5.6, 0.8, 1.1, m.paint, lx, 1.85, lz);
      // The leg: a tapering box section, hazard paint at its foot.
      box(1.5, 3, 1.5, m.hazard, lx, 3.75, lz);
      box(1.4, portal - 5.2, 1.4, m.paint, lx, 5.25 + (portal - 5.2) / 2 - 0.1, lz);
      w(lx, 0, lz, _a);
      legs.push([_a.x, _a.z]);
    }
    // Sill beam (low, along the rails is the portal; across, the sill ties the two legs).
    box(1.2, 1.6, legZ * 2, m.paint, lx, 13, 0);
    // Diagonal braces between sill and portal.
    member([lx, 13.8, -legZ + 0.7], [lx, portal - 1, 0], 0.5, m.paint);
    member([lx, 13.8, legZ - 0.7], [lx, portal - 1, 0], 0.5, m.paint);
  }
  // Portal beams along the quay, on top of the legs, both sides; the cross beams under the boom.
  for (const lz of [-legZ, legZ]) box(legX * 2 + 1.4, 2.2, 1.6, m.paint, 0, portal, lz);
  for (const lx of [-legX, legX]) box(1.6, 2.2, legZ * 2, m.paint, lx, portal, 0);
  // The boom: two box girders from the backreach to the tip, the tip tapering; rails and
  // walkways on top with handrails; a hinge at the waterside legs (the boom raises for ships).
  for (const gx of [-3.4, 3.4]) {
    box(1.3, 2.6, tip - back, m.paint, gx, boomY, (tip + back) / 2);
    box(1.6, 0.2, tip - back, m.dark, gx, boomY + 1.4, (tip + back) / 2);
    for (const hx of [gx - 0.75, gx + 0.75]) {
      box(0.06, 0.06, tip - back, m.dark, hx, boomY + 2.45, (tip + back) / 2, false);
      for (let tz = back + 1; tz < tip; tz += 3) box(0.05, 1.0, 0.05, m.dark, hx, boomY + 1.95, tz, false);
    }
    // Girder webs: diagonal stiffeners along the sides (seen from below, from the quay).
    for (let tz = back + 2; tz < tip - 2; tz += 4) member([gx, boomY - 1.2, tz], [gx, boomY + 1.2, tz + 4], 0.18, m.paint);
  }
  // Cross ties between the girders.
  for (let tz = back + 2; tz < tip; tz += 9) box(6.8, 0.6, 0.6, m.paint, 0, boomY + 1, tz);
  box(8.4, 3, 1.4, m.paint, 0, boomY, tip);
  // Machinery house at the back: blue, with louvres and a roof walkway.
  box(11, 6.5, 15, m.blue, 0, boomY + 4.6, back + 8);
  for (let ly = boomY + 2.4; ly < boomY + 7.4; ly += 0.7) {
    box(11.05, 0.12, 6, m.dark, 0, ly, back + 11);
  }
  box(11.6, 0.3, 15.6, m.paint, 0, boomY + 8, back + 8);
  // A-frame: two inclined legs a side rising to the apex; forestays to the boom, backstays.
  const apexY = 66;
  const apexZ = 4;
  for (const gx of [-3.4, 3.4]) {
    member([gx, boomY + 1.3, -legZ], [gx, apexY, apexZ], 1.1, m.paint);
    member([gx, boomY + 1.3, legZ + 2], [gx, apexY, apexZ], 1.1, m.paint);
    for (const fz of [24, 40, tip - 1]) member([gx, apexY - 0.5, apexZ], [gx, boomY + 1.4, fz], 0.25, m.dark, true);
    member([gx, apexY - 0.5, apexZ], [gx, boomY + 2, back + 2], 0.3, m.dark, true);
  }
  box(8.2, 1.4, 1.4, m.paint, 0, apexY, apexZ);
  // Trolley out over the ship, the cab under it, the spreader on four ropes.
  const tz = 33;
  box(6.4, 1.8, 6, m.paint, 0, boomY - 2, tz);
  box(2.4, 2.4, 2.8, m.paint, 2.8, boomY - 4.4, tz + 1.5);
  box(2.45, 1.5, 2.85, m.glass, 2.8, boomY - 4.8, tz + 1.5, false);
  const spreadY = 16;
  box(12.4, 0.55, 2.4, m.hazard, 0, spreadY, tz);
  box(4, 1.2, 2, m.dark, 0, spreadY + 0.8, tz);
  for (const rx of [-1.4, 1.4]) for (const rz of [-0.8, 0.8]) member([rx, boomY - 3, tz + rz], [rx * 0.8, spreadY + 1.4, tz + rz * 0.8], 0.06, m.dark, true);
  // Floodlights under the boom and on the portal.
  for (const fz of [-12, 6, 20, 46]) for (const gx of [-3.4, 3.4]) box(0.6, 0.25, 0.4, m.lamp, gx, boomY - 1.45, fz, false);
  // A stair tower up one landside leg.
  for (let sy = 4; sy < portal - 1; sy += 3) {
    box(1.8, 0.12, 1.4, m.dark, -legX - 1.7, sy, -legZ, false);
    member([-legX - 2.5, sy, -legZ - 0.6], [-legX - 0.9, sy + 3, -legZ - 0.6], 0.08, m.dark);
  }
  box(0.08, portal - 4, 0.08, m.dark, -legX - 2.6, portal / 2 + 2, -legZ - 0.7, false);
  return legs;
}
