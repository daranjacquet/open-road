/**
 * Traffic cars: the player's car models (public/models/<id>.glb) flattened, joined by material and
 * simplified for the road traffic (dozens on screen at once), written to
 * public/assets/models/traffic-<id>.glb. Run: node scripts/build-traffic.mjs
 */
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, dequantize, flatten, join, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

/** Triangles per car, all materials together (the supercar's curved body needs more). */
const BUDGET = { sedan: 6000, offroad: 8000, supercar: 11000 };
const OUT = 'public/assets/models';

await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
mkdirSync(OUT, { recursive: true });

const count = (doc) => {
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return t;
};

for (const id of ['sedan', 'offroad', 'supercar']) {
  const doc = await io.read(`public/models/${id}.glb`);
  for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName === 'EXT_meshopt_compression') ext.dispose();
  const before = count(doc);
  // The wheels are modelled at the origin (the game hangs them on the axles). The spinning parts
  // stay apart, named `wheel_<tag>`, with where they hang (suspension settled under the car's
  // weight) and their radius in their extras; the brake calipers go onto the body there.
  const cfg = JSON.parse(readFileSync(`src/vehicle/cars/${id}.json`, 'utf8'));
  const hang = (tag) => {
    const s = tag[0] === 'F' ? cfg.suspensionFront : cfg.suspensionRear;
    const len = Math.max(s.minLen, s.maxLen - (cfg.mass * 9.81) / 4 / s.k);
    const [x, y, z] = cfg.wheels[tag];
    return [x, y - len, z];
  };
  for (const n of doc.getRoot().listNodes()) {
    const tag = n.getExtras()?.wheel;
    const name = n.getName();
    n.setExtras({});
    if (tag && cfg.wheels[tag] && !/^caliper/.test(name)) {
      n.setName(`wheel_${tag}`);
      n.getMesh()?.setName(`wheel_${tag}`);
      n.setExtras({ wheel: tag, at: hang(tag), radius: cfg.wheel.radius });
    } else {
      if (tag && cfg.wheels[tag]) n.setTranslation(n.getTranslation().map((v, i) => v + hang(tag)[i]));
      n.setName('');
      n.getMesh()?.setName('');
    }
  }
  await doc.transform(dequantize(), flatten(), join({ keepNamed: true }), weld());
  const ratio = Math.min(1, BUDGET[id] / count(doc));
  await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.008, lockBorder: false }), prune(), dedup());
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [256, 256], quality: 80 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const dst = `${OUT}/traffic-${id}.glb`;
  await io.write(dst, doc);
  console.log(id, before, '->', count(doc), 'tris,', Math.round(statSync(dst).size / 1024), 'kB');
}
