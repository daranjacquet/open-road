/* global fetch, Buffer */
// The crash sound bank: CC0 recordings from Freesound and BigSoundBank, downloaded, decoded,
// cut at their main hit, trimmed, normalised and encoded to mono MP3 in public/assets/audio.
// macOS: needs `afconvert` (built in) and `lame` (brew install lame). Sources: public/assets/audio/SOURCES.md.
//   node scripts/build-sfx.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = 'public/assets/audio';
const FS = 'https://cdn.freesound.org/previews';
const BSB = 'https://bigsoundbank.com/UPLOAD/mp3';
const SOURCES = {
  'fs237375': `${FS}/237/237375_1502374-hq.mp3`,
  'fs420356': `${FS}/420/420356_7614679-hq.mp3`,
  'fs592388': `${FS}/592/592388_11537497-hq.mp3`,
  'fs151624': `${FS}/151/151624_71257-hq.mp3`,
  'fs726486': `${FS}/726/726486_11865776-hq.mp3`,
  'fs675475': `${FS}/675/675475_2524442-hq.mp3`,
  'bsb1524': `${BSB}/1524.mp3`,
  'bsb2358': `${BSB}/2358.mp3`,
  'bsb0235': `${BSB}/0235.mp3`,
  'bsb1771': `${BSB}/1771.mp3`,
  'bsb1778': `${BSB}/1778.mp3`,
  'bsb0148': `${BSB}/0148.mp3`,
  'bsb0387': `${BSB}/0387.mp3`,
};
/** [source, from s, to s, name, fade-out s, onset threshold (fraction of the peak)] */
const CUTS = [
  ['fs237375', 0, 4.4, 'crash-heavy-1', 0.4, 0.3],
  ['fs420356', 0, 2.6, 'crash-heavy-2', 0.35, 0.3],
  ['fs592388', 0, 2.6, 'crash-medium-1', 0.3, 0.3],
  ['fs151624', 0, 0.6, 'hit-1', 0.08, 0.3],
  ['fs726486', 0, 2.2, 'hit-2', 0.3, 0.3],
  ['bsb1524', 2.3, 2.85, 'hit-door', 0.12, 0.3],
  ['bsb2358', 1.8, 3.3, 'slam-barrier', 0.3, 0.3],
  ['bsb0235', 0, 1.2, 'debris-1', 0.15, 0.3],
  ['bsb1771', 0, 1.1, 'debris-2', 0.15, 0.3],
  ['bsb1778', 0, 4.4, 'debris-3', 0.5, 0.3],
  ['bsb0148', 0, 1.9, 'glass-1', 0.2, 0.3],
  ['bsb0387', 0, 1.5, 'glass-2', 0.2, 0.3],
];

function readWav(p) {
  const b = readFileSync(p);
  let o = 12;
  let sr = 44100;
  while (o < b.length) {
    const id = b.toString('ascii', o, o + 4);
    const sz = b.readUInt32LE(o + 4);
    if (id === 'fmt ') sr = b.readUInt32LE(o + 12);
    if (id === 'data') {
      const x = new Float32Array(sz / 2);
      for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(o + 8 + i * 2) / 32768;
      return { x, sr };
    }
    o += 8 + sz + (sz & 1);
  }
  throw new Error(`no audio in ${p}`);
}

function writeWav(p, x, sr) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  writeFileSync(p, b);
}

/** Cut [a, b] s, start just before the first sample above `onset` x peak, fade, normalise to -1 dBFS. */
function cut({ x, sr }, a, b, fadeOut, onset) {
  let y = x.slice(Math.floor(a * sr), Math.min(x.length, Math.floor(b * sr)));
  let peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  let on = 0;
  while (on < y.length && Math.abs(y[on]) < peak * onset) on++;
  y = y.slice(Math.max(0, on - Math.floor(0.004 * sr)));
  let end = y.length;
  while (end > 0 && Math.abs(y[end - 1]) < peak * 0.003) end--;
  y = y.slice(0, end);
  const fi = Math.floor(0.002 * sr);
  const fo = Math.floor(fadeOut * sr);
  for (let i = 0; i < fi && i < y.length; i++) y[i] *= i / fi;
  for (let i = 0; i < fo && i < y.length; i++) y[y.length - 1 - i] *= i / fo;
  const mean = y.reduce((s, v) => s + v, 0) / y.length;
  for (let i = 0; i < y.length; i++) y[i] -= mean;
  peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  for (let i = 0; i < y.length; i++) y[i] *= 0.89 / peak;
  return y;
}

/** The crumpling foley's five strongest onsets, 1.1 s each, at least 1.6 s apart. */
function crunches({ x, sr }) {
  const hop = Math.floor(0.02 * sr);
  const env = [];
  for (let i = 0; i + hop < x.length; i += hop) {
    let s = 0;
    for (let k = 0; k < hop; k++) s += x[i + k] ** 2;
    env.push(Math.sqrt(s / hop));
  }
  const rise = env.map((v, i) => (i < 5 ? 0 : v - Math.max(...env.slice(i - 5, i))));
  const picks = [];
  for (const [, i] of rise.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0])) {
    const t = i * 0.02;
    if (t > 16 || picks.some((p) => Math.abs(p - t) < 1.6)) continue;
    picks.push(t);
    if (picks.length === 5) break;
  }
  return picks.sort((p, q) => p - q);
}

const tmp = mkdtempSync(join(tmpdir(), 'sfx-'));
mkdirSync(OUT, { recursive: true });
const wav = {};
for (const [id, url] of Object.entries(SOURCES)) {
  const r = await fetch(url, { headers: { 'User-Agent': 'open-road-build' } });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const mp3 = join(tmp, `${id}.mp3`);
  writeFileSync(mp3, Buffer.from(await r.arrayBuffer()));
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@44100', '-c', '1', mp3, join(tmp, `${id}.wav`)]);
  wav[id] = readWav(join(tmp, `${id}.wav`));
}
const encode = (name, y) => {
  const w = join(tmp, `${name}.wav`);
  writeWav(w, y, 44100);
  execFileSync('lame', ['--quiet', '-m', 'm', '-V', '4', w, join(OUT, `${name}.mp3`)]);
  console.log(name, (y.length / 44100).toFixed(2), 's');
};
for (const [id, a, b, name, fade, onset] of CUTS) encode(name, cut(wav[id], a, b, fade, onset));
crunches(wav['fs675475']).forEach((t, k) => encode(`crunch-${k + 1}`, cut(wav['fs675475'], Math.max(0, t - 0.03), t + 1.1, 0.25, 0.0056)));
