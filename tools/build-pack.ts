/**
 * Builds the files to download for a region: npm run pack south-central [-- --fresh]
 * A state that was built already is taken as it is, unless what it is made of or the way it is built has changed: then use --rebuild.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { BACKGROUND, type Catalog, FORMAT, type Pack, type Part, STATE_FILES, encodeLabel } from '../src/pack.ts';
import { basemapOf, fetchBasemap, fetchState } from './fetch-region.ts';
import { files, region as regionOf } from './regions.ts';
import { fetchOutlines } from './state-line.ts';

const region = regionOf(process.argv[2]), fresh = process.argv.includes('--fresh'), rebuild = process.argv.includes('--rebuild');
await fetchOutlines();
const about: Pick<Pack, 'dataDate' | 'bbox'>[] = [];
for (const id of region.states) {
  await fetchState(id, fresh);
  const done = `data/states/${id}/about.json`, newer = Object.values(files(id)).some((f) => existsSync(done) && statSync(f).mtimeMs > statSync(done).mtimeMs);
  // On its own, so that its memory is free again for the next one.
  if (rebuild || newer || !existsSync(done)) execFileSync(process.execPath, ['--max-old-space-size=11000', 'tools/build-state.ts', id], { stdio: 'inherit' });
  about.push(JSON.parse(readFileSync(done, 'utf8')));
}
await fetchBasemap(region, fresh);

/** GitHub takes files of less than 2 GiB. */
const LARGEST = 2 ** 31 - 2 ** 21;
const root = 'data/packs';
type Made = { name: string; bytes: number; path: string };
const made = (path: string, name: string): Made => ({ name, bytes: statSync(path).size, path });
/** The files of each part. States stay whole, and the background map is apart, as it seldom changes together with the roads. */
const groups: Made[][] = [[]];
let room = LARGEST;
for (const id of region.states) {
  const list = STATE_FILES.map((f) => made(`data/states/${id}/${f}`, `${id}.${f}`)), bytes = list.reduce((n, f) => n + f.bytes, 0);
  if (bytes > room) { groups.push([]); room = LARGEST; }
  groups.at(-1)!.push(...list);
  room -= bytes;
}
groups.push([made(basemapOf(region), BACKGROUND)]);

const parts = await Promise.all(groups.map(async (group, i): Promise<Part> => {
  const sum = createHash('sha256');
  for (const f of group) { sum.update(`${f.name} ${f.bytes}\n`); for await (const chunk of createReadStream(f.path, { highWaterMark: 1 << 22 })) sum.update(chunk); }
  const hash = sum.digest('hex').slice(0, 16), last = i === groups.length - 1, number = groups.length > 2 ? ` ${i + 1}` : '';
  return {
    hash, name: last ? 'Background' : `Roads and places${number}`, file: `${region.id}-${last ? 'background' : `roads${number.replace(' ', '')}`}-${hash.slice(0, 8)}.maps`,
    files: group.map(({ name, bytes }) => ({ name, bytes })),
  };
}));
const edge = (k: number, pick: (...v: number[]) => number) => pick(...about.map((a) => a.bbox[k]));
const pack: Pack = {
  ...region, version: new Date().toISOString().replace(/\D/g, '').slice(0, 14), format: FORMAT,
  dataDate: about.map((a) => a.dataDate).sort()[0], bbox: [edge(0, Math.min), edge(1, Math.min), edge(2, Math.max), edge(3, Math.max)], parts,
};
mkdirSync(root, { recursive: true });
const file = `${root}/catalog.json`, others = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Catalog).packs ?? [] : [];
const catalog: Catalog = { from: 'packs/', packs: [...others.filter((p) => p.id !== region.id && p.format === FORMAT), pack] };
for (const [i, part] of parts.entries()) {
  const to = `${root}/${part.file}`;
  // Named by what is in it, so it need not be written twice.
  if (existsSync(to)) continue;
  writeFileSync(`${to}.new`, encodeLabel({ pack, hash: part.hash }));
  for (const f of groups[i]) await pipeline(createReadStream(f.path, { highWaterMark: 1 << 22 }), createWriteStream(`${to}.new`, { flags: 'a' }));
  renameSync(`${to}.new`, to);
}
writeFileSync(file, JSON.stringify(catalog));
const used = new Set(catalog.packs.flatMap((p) => p.parts.map((part) => part.file)));
for (const f of readdirSync(root)) if (f.endsWith('.maps') && !used.has(f)) rmSync(`${root}/${f}`);
console.log(`${pack.name}, ${pack.version}`);
for (const p of parts) console.log(`  ${p.file}  ${(statSync(`${root}/${p.file}`).size / 1e9).toFixed(2)} GB`);
