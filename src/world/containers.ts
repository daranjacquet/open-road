/**
 * Shipping containers (ISO 40 ft: 12.19 x 2.59 x 2.44 m), modelled: corrugated side and end walls
 * in relief, the frame (posts, rails, corner castings), a corrugated roof, cargo doors with their
 * four locking bars, cams and handles; painted steel with grime streaking down from the roof and
 * rust at the edges, a line's name on each side. All of them in one instanced mesh near the camera
 * (about 2,000 triangles each) and a plain box beyond (normal-mapped ribs), swapped as it moves.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { canvasTexture } from './batch';

export const CONTAINER = { L: 12.19, H: 2.59, W: 2.44 } as const;

/** Paints in use on real fleets, a little weathered (sRGB). */
const PAINTS = [0x3f6d9e, 0x2c4a78, 0x8c3324, 0xa4462c, 0x2f6a43, 0x7f8589, 0xc2602b, 0xbe9a2c, 0xd2d2cc, 0x5e3a2a, 0x1d5e6e, 0x9a9f9c];
/** Invented lines (names on the sides): one atlas row each. */
const LINES = ['NORDA LINE', 'ALBAMAR', 'TRITON', 'MERIDIA', 'KAIROS', 'OSTRA', 'VELA CARGO', 'ISOLA'];
/** Within this distance (m) a container is drawn in full. */
const NEAR = 150;

/**
 * A trapezoid-ribbed wall in the x-y plane (x from x0 to x1, y from y0 to y1), its face towards +z
 * at z = 0, the troughs `depth` deep: real relief, flat-shaded.
 */
function ribbedWall(x0: number, x1: number, y0: number, y1: number, pitch: number, depth: number): THREE.BufferGeometry {
  const n = Math.max(1, Math.round((x1 - x0) / pitch));
  const p = (x1 - x0) / n;
  // Profile per pitch: crest, slope down, trough, slope up (fractions of the pitch).
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = x0 + i * p;
    for (const [f, z] of [
      [0, 0],
      [0.3, 0],
      [0.42, -depth],
      [0.88, -depth],
    ] as const) {
      xs.push(a + f * p);
      zs.push(z);
    }
  }
  xs.push(x1);
  zs.push(0);
  const pos: number[] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const [ax, az, bx, bz] = [xs[i]!, zs[i]!, xs[i + 1]!, zs[i + 1]!];
    pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.BufferGeometry => {
  const g = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed();
  g.translate(x, y, z);
  return g;
};
const bar = (r: number, h: number, x: number, y: number, z: number): THREE.BufferGeometry => {
  const g = new THREE.CylinderGeometry(r, r, h, 6, 1).toNonIndexed();
  g.translate(x, y, z);
  return g;
};

/**
 * UVs for the grime texture from the position: the long sides and the roof span u over the length,
 * the ends over the width; v up the height (the roof at the top of the texture).
 */
function grimeUV(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const { L, H, W } = CONTAINER;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    if (ny > nx && ny > nz) {
      uv[i * 2] = x / L + 0.5;
      uv[i * 2 + 1] = 0.97 + (z / W) * 0.03;
    } else if (nx > nz) {
      uv[i * 2] = (z / W + 0.5) * (W / L);
      uv[i * 2 + 1] = (y / H + 0.5) * 0.92;
    } else {
      uv[i * 2] = x / L + 0.5;
      uv[i * 2 + 1] = (y / H + 0.5) * 0.92;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** The full container, centred on the origin, length along x. */
export function containerGeometry(): THREE.BufferGeometry {
  const { L, H, W } = CONTAINER;
  const hl = L / 2;
  const hh = H / 2;
  const hw = W / 2;
  const parts: THREE.BufferGeometry[] = [];
  const post = 0.16;
  const rail = 0.15;
  // Frame: corner posts, bottom and top side rails, end rails, corner castings (slightly proud).
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(box(post, H, post, sx * (hl - post / 2), 0, sz * (hw - post / 2)));
      parts.push(box(0.18, 0.12, 0.17, sx * (hl - 0.085), -hh + 0.06, sz * (hw - 0.08)));
      parts.push(box(0.18, 0.12, 0.17, sx * (hl - 0.085), hh - 0.06, sz * (hw - 0.08)));
    }
    parts.push(box(0.12, rail, W - 2 * post, sx * (hl - 0.06), -hh + rail / 2, 0));
    parts.push(box(0.1, 0.12, W - 2 * post, sx * (hl - 0.05), hh - 0.06, 0));
  }
  for (const sz of [-1, 1]) {
    parts.push(box(L - 2 * post, rail + 0.02, 0.12, 0, -hh + (rail + 0.02) / 2, sz * (hw - 0.06)));
    parts.push(box(L - 2 * post, 0.11, 0.1, 0, hh - 0.055, sz * (hw - 0.05)));
  }
  // Long sides: ribs 0.278 m apart, 36 mm deep, between the rails.
  const y0 = -hh + rail + 0.02;
  const y1 = hh - 0.11;
  for (const sz of [-1, 1]) {
    const wall = ribbedWall(-hl + post, hl - post, y0, y1, 0.278, 0.036);
    if (sz < 0) wall.rotateY(Math.PI);
    wall.translate(0, 0, sz * (hw - 0.012));
    parts.push(wall);
  }
  // Front end (x = -L/2): ribbed across the width.
  {
    const wall = ribbedWall(-hw + post, hw - post, y0, y1, 0.33, 0.045);
    wall.rotateY(-Math.PI / 2);
    wall.translate(-hl + 0.02, 0, 0);
    parts.push(wall);
  }
  // Cargo doors (x = +L/2): two leaves, faintly ribbed, four locking bars with their guides, cams
  // in keepers on the rails, handles at waist height, four hinges a leaf.
  {
    const dx = hl - 0.03;
    for (const side of [-1, 1]) {
      // (Turned a quarter, the wall's x runs to -z: this leaf's span picked accordingly.)
      const leaf = side > 0 ? ribbedWall(-(hw - post - 0.004), -0.004, y0, y1, 0.3, 0.02) : ribbedWall(0.004, hw - post - 0.004, y0, y1, 0.3, 0.02);
      leaf.rotateY(Math.PI / 2);
      leaf.translate(dx, 0, 0);
      parts.push(leaf);
      for (const bz of [0.32, 0.88]) {
        const z = side * bz;
        parts.push(bar(0.017, y1 - y0 + 0.1, dx + 0.06, (y0 + y1) / 2, z));
        for (const gy of [y0 + 0.35, (y0 + y1) / 2, y1 - 0.35]) parts.push(box(0.05, 0.06, 0.08, dx + 0.035, gy, z));
        parts.push(box(0.07, 0.1, 0.07, dx + 0.06, -hh + 0.1, z));
        parts.push(box(0.07, 0.1, 0.07, dx + 0.06, hh - 0.1, z));
        parts.push(box(0.03, 0.04, 0.28, dx + 0.1, -hh + 1.05, z - side * 0.12));
      }
      for (const hy of [y0 + 0.25, -0.4, 0.4, y1 - 0.25]) parts.push(box(0.06, 0.12, 0.09, dx + 0.02, hy, side * (hw - 0.03)));
    }
  }
  // Roof: a sheet just under the top rails with shallow ribs across.
  {
    const roof = ribbedWall(-hl + post, hl - post, -hw + 0.05, hw - 0.05, 0.6, 0.02);
    roof.rotateX(-Math.PI / 2);
    roof.translate(0, hh - 0.03, 0);
    parts.push(roof);
  }
  // Floor underneath, and the forklift pockets' cross members.
  parts.push(box(L - 0.2, 0.04, W - 0.2, 0, -hh + 0.03, 0));
  const all = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    return g;
  }));
  return grimeUV(all);
}

/** A plain box for far away, with the same UV layout. */
function farGeometry(): THREE.BufferGeometry {
  const { L, H, W } = CONTAINER;
  return grimeUV(new THREE.BoxGeometry(L, H, W).toNonIndexed());
}

/**
 * Weathering, shared by every container (multiplied with its paint): grime streaking down from the
 * roof seams, a darker band at the bottom, rust bleeding from the edges, scuffs; a lighter, faded
 * roof strip at the top of the texture.
 */
function grimeTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const tex = canvasTexture(w, h, (g) => {
    g.fillStyle = '#e4e4e4';
    g.fillRect(0, 0, w, h);
    // Faded paint towards the top (the sun), a dirty band along the bottom.
    const top = g.createLinearGradient(0, 0, 0, h);
    top.addColorStop(0, 'rgba(255,255,255,0.18)');
    top.addColorStop(0.35, 'rgba(255,255,255,0)');
    top.addColorStop(0.8, 'rgba(40,30,20,0)');
    top.addColorStop(1, 'rgba(40,30,20,0.35)');
    g.fillStyle = top;
    g.fillRect(0, 0, w, h);
    // Streaks from the roof.
    for (let i = 0; i < 260; i++) {
      const x = rnd() * w;
      const len = (0.2 + rnd() * 0.7) * h;
      const gr = g.createLinearGradient(0, h * 0.03, 0, len);
      const a = 0.05 + rnd() * 0.12;
      gr.addColorStop(0, `rgba(45,35,25,${a})`);
      gr.addColorStop(1, 'rgba(45,35,25,0)');
      g.fillStyle = gr;
      g.fillRect(x, h * 0.03, 1 + rnd() * 3, len);
    }
    // Rust: spots, heavier near the bottom and the ends.
    for (let i = 0; i < 700; i++) {
      const x = rnd() < 0.3 ? (rnd() < 0.5 ? rnd() * 40 : w - rnd() * 40) : rnd() * w;
      const y = h * (1 - Math.pow(rnd(), 2.2) * 0.9);
      const r = 0.6 + rnd() * 2.6;
      g.fillStyle = `rgba(${110 + rnd() * 40},${50 + rnd() * 20},${20 + rnd() * 10},${0.25 + rnd() * 0.4})`;
      g.beginPath();
      g.ellipse(x, y, r * (1 + rnd()), r, 0, 0, Math.PI * 2);
      g.fill();
      if (rnd() < 0.3) {
        g.fillStyle = `rgba(100,50,20,${0.1 + rnd() * 0.15})`;
        g.fillRect(x, y, 1, 6 + rnd() * 30);
      }
    }
    // Scuffs and scrapes (forklifts, twistlocks).
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = `rgba(${rnd() < 0.5 ? '230,230,225' : '40,35,30'},${0.08 + rnd() * 0.15})`;
      g.lineWidth = 1 + rnd() * 2;
      const x = rnd() * w;
      const y = h * (0.3 + rnd() * 0.65);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 8);
      g.stroke();
    }
    // The roof strip (v 0.97..1 is the texture's top 3 %): sun-bleached, dirty.
    g.fillStyle = 'rgba(200,195,185,0.5)';
    g.fillRect(0, 0, w, h * 0.03);
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** The lines' names, white, one per row (alpha only where the letters are). */
function linesTexture(): THREE.CanvasTexture {
  const w = 1024;
  const row = 128;
  const tex = canvasTexture(w, row * LINES.length, (g) => {
    g.clearRect(0, 0, w, row * LINES.length);
    g.fillStyle = '#f2f2ee';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    LINES.forEach((name, i) => {
      g.font = `bold ${row * 0.62}px Arial, Helvetica, sans-serif`;
      const m = g.measureText(name);
      const sx = Math.min(1, (w * 0.92) / m.width);
      g.save();
      g.translate(w / 2, row * (i + 0.5));
      g.scale(sx, 1);
      g.fillText(name, 0, 0);
      g.restore();
    });
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Ribs for the far boxes: a normal map of vertical trapezoid corrugations along u. */
function ribNormals(): THREE.DataTexture {
  const w = 256;
  const data = new Uint8Array(w * 4 * 4);
  for (let x = 0; x < w; x++) {
    const f = ((x / w) * 44) % 1;
    const nx = f < 0.3 ? 0 : f < 0.42 ? 0.6 : f < 0.88 ? 0 : -0.6;
    for (let y = 0; y < 4; y++) {
      const i = (y * w + x) * 4;
      data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = 128;
      data[i + 2] = 230;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, w, 4);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A line's name on a long side: a quad just off the wall, its row in the atlas per instance. */
function nameGeometry(): THREE.BufferGeometry {
  const { H, W } = CONTAINER;
  const parts: THREE.BufferGeometry[] = [];
  for (const sz of [-1, 1]) {
    const q = new THREE.PlaneGeometry(6.4, 0.8);
    if (sz < 0) q.rotateY(Math.PI);
    q.translate(0, H * 0.16, sz * (W / 2 + 0.004));
    parts.push(q);
  }
  return mergeGeometries(parts);
}

export interface ContainerYard {
  /** Add a container: centre, heading (its length along the heading's x), paint (any integer). */
  add(x: number, y: number, z: number, yaw: number, paint: number): void;
  /** Build the meshes (after the last `add`). */
  build(group: THREE.Group): void;
  /** Swap containers between the full and plain meshes as the camera moves. */
  update(camera: THREE.Vector3): void;
}

/** All the island's containers. */
export function createContainerYard(): ContainerYard {
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const yaws: number[] = [];
  const paints: number[] = [];
  let near: THREE.InstancedMesh | null = null;
  let far: THREE.InstancedMesh | null = null;
  let names: THREE.InstancedMesh | null = null;
  const nameRow: Float32Array[] = [];
  const last = new THREE.Vector3(Infinity, 0, 0);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const c = new THREE.Color();
  const colours = PAINTS.map((h) => new THREE.Color(h));

  const place = (mesh: THREE.InstancedMesh, slot: number, i: number): void => {
    q.setFromAxisAngle(up, yaws[i]!);
    m.compose(p.set(xs[i]!, ys[i]!, zs[i]!), q, one);
    mesh.setMatrixAt(slot, m);
    mesh.setColorAt(slot, c.copy(colours[paints[i]! % colours.length]!));
  };

  return {
    add(x, y, z, yaw, paint) {
      xs.push(x);
      ys.push(y);
      zs.push(z);
      yaws.push(yaw);
      paints.push(Math.abs(Math.floor(paint)));
    },
    build(group) {
      const n = xs.length;
      if (!n) return;
      const grime = grimeTexture();
      const mat = new THREE.MeshStandardMaterial({ map: grime, roughness: 0.62, metalness: 0.15 });
      const farMat = new THREE.MeshStandardMaterial({ map: grime, normalMap: ribNormals(), normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.62, metalness: 0.15 });
      farMat.normalMap!.repeat.set(1, 1);
      near = new THREE.InstancedMesh(containerGeometry(), mat, n);
      far = new THREE.InstancedMesh(farGeometry(), farMat, n);
      for (const mesh of [near, far]) {
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        group.add(mesh);
      }
      near.name = 'containers';
      far.name = 'containers-far';
      // Names: on half the containers (a line's own), the row per instance.
      const nameMat = new THREE.MeshStandardMaterial({ map: linesTexture(), transparent: true, alphaTest: 0.4, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1 });
      const rows = new Float32Array(n);
      nameRow.push(rows);
      const nameGeo = nameGeometry();
      nameGeo.setAttribute('aRow', new THREE.InstancedBufferAttribute(rows, 1));
      nameMat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\nattribute float aRow;`)
          .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = vec2(vMapUv.x, (vMapUv.y + aRow) / ${LINES.length}.0);`);
      };
      nameMat.customProgramCacheKey = () => 'container-names-v1';
      names = new THREE.InstancedMesh(nameGeo, nameMat, n);
      names.count = 0;
      names.frustumCulled = false;
      names.name = 'container-names';
      group.add(names);
    },
    update(camera) {
      if (!near || !far || !names) return;
      if (camera.distanceToSquared(last) < 64) return;
      last.copy(camera);
      let nn = 0;
      let nf = 0;
      let nm = 0;
      const rows = nameRow[0]!;
      for (let i = 0; i < xs.length; i++) {
        const d2 = (xs[i]! - camera.x) ** 2 + (zs[i]! - camera.z) ** 2;
        if (d2 < NEAR * NEAR) {
          place(near, nn++, i);
          if (paints[i]! % 3 !== 0) {
            q.setFromAxisAngle(up, yaws[i]!);
            names.setMatrixAt(nm, m.compose(p.set(xs[i]!, ys[i]!, zs[i]!), q, one));
            // (Atlas rows count from the bottom; a line keeps its paint: both from the same number.)
            rows[nm++] = LINES.length - 1 - (paints[i]! % LINES.length);
          }
        } else place(far, nf++, i);
      }
      near.count = nn;
      far.count = nf;
      names.count = nm;
      for (const mesh of [near, far, names]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      (names.geometry.getAttribute('aRow') as THREE.InstancedBufferAttribute).needsUpdate = true;
    },
  };
}
