/* global fetch */
// Download the CC0 assets listed in scripts/assets.json from Poly Haven into art/polyhaven/<id>/
// (raw, not committed): textures as 1k JPG (colour, OpenGL normal, AO/rough/metal), models as glTF
// with 1k textures. Usage: node scripts/fetch-polyhaven.mjs [id ...]
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const UA = { 'User-Agent': 'open-road-asset-fetch' };
const manifest = JSON.parse(readFileSync('scripts/assets.json', 'utf8'));
const only = process.argv.slice(2);
const out = 'art/polyhaven';

async function get(url, file) {
  if (existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
}

async function files(id) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} files/${id}`);
  return res.json();
}

for (const id of Object.keys(manifest.textures)) {
  if (only.length && !only.includes(id)) continue;
  const f = await files(id);
  for (const [map, name] of [['Diffuse', 'diff'], ['nor_gl', 'nor'], ['arm', 'arm']]) {
    const e = f[map]?.['1k']?.jpg;
    if (e) await get(e.url, join(out, id, `${name}.jpg`));
  }
  console.log('texture', id);
}
for (const id of Object.keys(manifest.models)) {
  if (only.length && !only.includes(id)) continue;
  const f = await files(id);
  const g = f.gltf?.['1k']?.gltf;
  if (!g) {
    console.warn('no gltf', id);
    continue;
  }
  await get(g.url, join(out, id, `${id}.gltf`));
  for (const [rel, e] of Object.entries(g.include ?? {})) await get(e.url, join(out, id, rel));
  console.log('model', id);
}
