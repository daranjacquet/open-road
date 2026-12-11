import { readFileSync } from 'node:fs';
import { BLENDER_MAP, decodeRelief, type Relief } from '../../src/world/blendermap';

/** The relief drawn in Blender, read from public/map/ as the game fetches it (undefined if none). */
export function readRelief(): Relief | undefined {
  const f = BLENDER_MAP.terrain;
  if (!f) return undefined;
  const buf = readFileSync(new URL(`../../public/map/${f.file}`, import.meta.url));
  return decodeRelief(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, f);
}
