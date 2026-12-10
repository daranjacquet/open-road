// Turn the raw Poly Haven downloads (art/polyhaven/<id>/) into game-ready assets in public/assets/:
// - textures: colour, normal and AO/rough/metal maps, resized, WebP;
// - models: leaves and twigs (alpha-blended cards modelled leaf by leaf, tens of triangles each)
//   rebuilt as one flat card per leaf, thinned out to a budget and the survivors grown to keep the
//   crown full; trunks, rocks and props simplified; textures WebP; one GLB per model (its top-level
//   nodes are its variants). Usage: node scripts/build-polyhaven.mjs [id ...]
import { readFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const manifest = JSON.parse(readFileSync('scripts/assets.json', 'utf8'));
const only = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const OUT_T = 'public/assets/tex';
const OUT_M = 'public/assets/models';
mkdirSync(OUT_T, { recursive: true });
mkdirSync(OUT_M, { recursive: true });

/** Per model kind: triangles left for its leaves (whole model) and for its solid parts, texture size. */
const BUDGET = {
  tree: { leaves: 14000, solid: 3500, tex: 1024 },
  'bush tree': { leaves: 6000, solid: 2500, tex: 1024 },
  sapling: { leaves: 5000, solid: 1500, tex: 1024 },
  plant: { leaves: 6000, solid: 800, tex: 512 },
  rock: { leaves: 0, solid: 1800, tex: 1024 },
  stump: { leaves: 0, solid: 1500, tex: 512 },
  log: { leaves: 0, solid: 1500, tex: 512 },
  lamp: { leaves: 0, solid: 1000, tex: 512 },
  barrier: { leaves: 0, solid: 800, tex: 512 },
};

const kb = (p) => Math.round(statSync(p).size / 1024);

// ---- textures ----
for (const id of Object.keys(manifest.textures)) {
  if (only.length && !only.includes(id)) continue;
  for (const map of ['diff', 'nor', 'arm']) {
    const src = join('art/polyhaven', id, `${map}.jpg`);
    if (!existsSync(src)) continue;
    const dst = join(OUT_T, `${id}_${map}.webp`);
    await sharp(src).resize(1024, 1024).webp({ quality: map === 'nor' ? 90 : 82 }).toFile(dst);
  }
  console.log('texture', id, kb(join(OUT_T, `${id}_diff.webp`)), 'kB');
}

/** A rng with a seed (the same thinning every build). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The leaves of a primitive as islands of triangles (vertices joined by shared indices or equal
 * positions), each replaced by one card through its corners in texture space; then `keep` of the
 * cards kept at random, grown by `grow` about their middle.
 */
function cardLeaves(prim, keep, grow, rnd) {
  const pos = prim.getAttribute('POSITION').getArray();
  const nor = prim.getAttribute('NORMAL')?.getArray();
  const uv = prim.getAttribute('TEXCOORD_0').getArray();
  const idx = prim.getIndices().getArray();
  const n = pos.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const uni = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[a] = b;
  };
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`;
    const o = seen.get(k);
    if (o === undefined) seen.set(k, i);
    else uni(i, o);
  }
  for (let t = 0; t < idx.length; t += 3) {
    uni(idx[t], idx[t + 1]);
    uni(idx[t], idx[t + 2]);
  }
  const islands = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let l = islands.get(r);
    if (!l) islands.set(r, (l = []));
    l.push(i);
  }
  const P = [];
  const N = [];
  const U = [];
  const I = [];
  for (const verts of islands.values()) {
    if (rnd() > keep) continue;
    // Corners in texture space: the vertex nearest each corner of the island's UV box.
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const i of verts) {
      u0 = Math.min(u0, uv[i * 2]);
      u1 = Math.max(u1, uv[i * 2]);
      v0 = Math.min(v0, uv[i * 2 + 1]);
      v1 = Math.max(v1, uv[i * 2 + 1]);
    }
    const corner = (cu, cv) => {
      let best = verts[0];
      let bd = Infinity;
      for (const i of verts) {
        const d = (uv[i * 2] - cu) ** 2 + (uv[i * 2 + 1] - cv) ** 2;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return best;
    };
    const cs = [corner(u0, v0), corner(u1, v0), corner(u1, v1), corner(u0, v1)];
    let cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0;
    for (const i of verts) {
      cx += pos[i * 3] / verts.length;
      cy += pos[i * 3 + 1] / verts.length;
      cz += pos[i * 3 + 2] / verts.length;
      if (nor) {
        nx += nor[i * 3];
        ny += nor[i * 3 + 1];
        nz += nor[i * 3 + 2];
      }
    }
    const nl = Math.hypot(nx, ny, nz) || 1;
    const base = P.length / 3;
    const cuv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    cs.forEach((i, k) => {
      P.push(cx + (pos[i * 3] - cx) * grow, cy + (pos[i * 3 + 1] - cy) * grow, cz + (pos[i * 3 + 2] - cz) * grow);
      N.push(nx / nl, ny / nl, nz / nl);
      U.push(cuv[k][0], cuv[k][1]);
    });
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { P: new Float32Array(P), N: new Float32Array(N), U: new Float32Array(U), I: new Uint32Array(I), cards: I.length / 6, islands: islands.size };
}

/** Keep a share of a primitive's islands (whole), each grown about its middle. */
function thinIslands(prim, keep, grow, rnd) {
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices().getArray();
  const n = pos.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  for (let t = 0; t < idx.length; t += 3) {
    const a = find(idx[t]);
    for (const o of [idx[t + 1], idx[t + 2]]) {
      const b = find(o);
      if (b !== a) parent[b] = a;
    }
  }
  const kept = new Map();
  const out = [];
  for (let t = 0; t < idx.length; t += 3) {
    const r = find(idx[t]);
    let k = kept.get(r);
    if (k === undefined) kept.set(r, (k = rnd() < keep));
    if (k) out.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  // Grow each kept island about its middle.
  const sum = new Map();
  for (const i of new Set(out)) {
    const r = find(i);
    const s = sum.get(r) ?? [0, 0, 0, 0];
    s[0] += pos[i * 3];
    s[1] += pos[i * 3 + 1];
    s[2] += pos[i * 3 + 2];
    s[3]++;
    sum.set(r, s);
  }
  for (const i of new Set(out)) {
    const s = sum.get(find(i));
    for (let c = 0; c < 3; c++) pos[i * 3 + c] = s[c] / s[3] + (pos[i * 3 + c] - s[c] / s[3]) * grow;
  }
  prim.getAttribute('POSITION').setArray(pos);
  prim.getIndices().setArray(new Uint32Array(out));
}

const PLANTS = new Set(['tree', 'bush tree', 'sapling', 'plant']);

/** Drop the vertices no triangle uses any more (after thinning or simplifying). */
function compact(prim) {
  const idx = prim.getIndices().getArray();
  const n = prim.getAttribute('POSITION').getCount();
  const map = new Int32Array(n).fill(-1);
  let k = 0;
  for (const i of idx) if (map[i] < 0) map[i] = k++;
  for (const sem of prim.listSemantics()) {
    const a = prim.getAttribute(sem);
    const size = a.getElementSize();
    const src = a.getArray();
    const dst = new src.constructor(k * size);
    for (let i = 0; i < n; i++) if (map[i] >= 0) for (let c = 0; c < size; c++) dst[map[i] * size + c] = src[i * size + c];
    a.setArray(dst);
  }
  prim.getIndices().setArray(new Uint32Array(Array.from(idx, (i) => map[i])));
}

await MeshoptSimplifier.ready;
for (const [id, kind] of Object.entries(manifest.models)) {
  if (only.length && !only.includes(id)) continue;
  const b = BUDGET[kind];
  const isLeaf = (mat) => PLANTS.has(kind) && mat && (mat.getAlphaMode() !== 'OPAQUE' || /leaf|leaves|twig|needle/i.test(mat.getName()));
  const src = join('art/polyhaven', id, `${id}.gltf`);
  const doc = await io.read(src);
  const root = doc.getRoot();
  // Count leaf islands and solid triangles over the whole model to share out the budgets.
  let leafTris = 0;
  let solidTris = 0;
  for (const mesh of root.listMeshes()) {
    for (const p of mesh.listPrimitives()) {
      const t = p.getIndices().getCount() / 3;
      if (isLeaf(p.getMaterial())) leafTris += t;
      else solidTris += t;
    }
  }
  const rnd = rng(1234);
  let cardsTotal = 0;
  const sprigs = [];
  // First pass: how many leaf islands there are (cards before thinning).
  const cardsAll = [];
  for (const mesh of root.listMeshes()) {
    for (const p of mesh.listPrimitives()) {
      if (!isLeaf(p.getMaterial())) continue;
      const all = cardLeaves(p, 1, 1, () => 0);
      // Whole fronds or sprigs of many triangles each keep their shape: thinned out as they are.
      if (p.getIndices().getCount() / 3 / all.cards > 40) {
        p.getMaterial().setAlphaMode('MASK').setAlphaCutoff(0.45).setDoubleSided(true);
        sprigs.push(p);
        continue;
      }
      cardsAll.push([p, all.cards]);
      cardsTotal += all.cards;
    }
  }
  const keep = cardsTotal ? Math.min(1, b.leaves / 2 / cardsTotal) : 1;
  const grow = Math.min(2.2, 1 / Math.sqrt(keep));
  for (const [p] of cardsAll) {
    const c = cardLeaves(p, keep, grow, rnd);
    p.getAttribute('POSITION').setArray(c.P);
    p.getAttribute('NORMAL')?.setArray(c.N);
    p.getAttribute('TEXCOORD_0').setArray(c.U);
    for (const sem of p.listSemantics()) if (!['POSITION', 'NORMAL', 'TEXCOORD_0'].includes(sem)) p.setAttribute(sem, null);
    p.getIndices().setArray(c.I);
    // Cut-out leaves (alpha test) instead of blending: sorted and cheap, and they cast shadows.
    const m = p.getMaterial();
    m.setAlphaMode('MASK').setAlphaCutoff(0.45).setDoubleSided(true);
  }
  // Sprigs: whole islands kept at random to the leaf budget, grown a little about their middle.
  let sprigTris = 0;
  for (const p of sprigs) sprigTris += p.getIndices().getCount() / 3;
  if (sprigTris > b.leaves) {
    const k = b.leaves / sprigTris;
    const g = Math.min(1.6, 1 / Math.sqrt(k));
    for (const p of sprigs) thinIslands(p, k, g, rnd);
  }
  // Solid parts: welded and simplified to their share of the budget.
  await doc.transform(dedup(), weld());
  const ratio = solidTris ? Math.min(1, b.solid / solidTris) : 1;
  if (ratio < 1) {
    for (const mesh of root.listMeshes()) {
      for (const p of mesh.listPrimitives()) {
        if (isLeaf(p.getMaterial())) continue;
        const pos = p.getAttribute('POSITION').getArray();
        const idx = new Uint32Array(p.getIndices().getArray());
        const target = Math.max(36, Math.floor((idx.length * ratio) / 3) * 3);
        const [out] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.05, ['LockBorder']);
        let res = out;
        if (res.length > target * 1.6) res = MeshoptSimplifier.simplifySloppy(idx, pos, 3, null, target, 0.08)[0] ?? res;
        p.getIndices().setArray(res);
      }
    }
  }
  for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) compact(p);
  await doc.transform(
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [b.tex, b.tex], quality: 82 }),
    dedup(),
  );
  const dst = join(OUT_M, `${id}.glb`);
  await io.write(dst, doc);
  let tris = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) tris += p.getIndices().getCount() / 3;
  console.log('model', id, kind, `${Math.round(leafTris)}+${Math.round(solidTris)} -> ${tris} tris,`, `${cardsTotal} leaves keep ${(keep * 100).toFixed(1)}% x${grow.toFixed(2)},`, kb(dst), 'kB');
}
