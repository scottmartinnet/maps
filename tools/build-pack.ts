/**
 * Builds the files to download, for some regions or all of them: npm run pack [-- south-central --fresh]
 * This is all it takes, from nothing: what is missing is downloaded, and states that are not up to date are built.
 * If only the way they are built has changed, use --rebuild.
 */
import { type Hash, createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { BACKGROUND, CHUNK, type Catalog, FORMAT, type Pack, type Part, STATE_FILES } from '../src/pack.ts';
import { buildStates } from './build-states.ts';
import { basemapOf, fetchBasemap } from './fetch-region.ts';
import { type Region, region as regionOf, regionIds } from './regions.ts';

const root = 'data/packs';
type Made = { name: string; bytes: number; path: string };
const made = (path: string, name: string): Made => ({ name, bytes: statSync(path).size, path });
const zip = promisify(gzip);
/** The files one after the other, cut into pieces (see CHUNK). */
async function* piecesOf(group: Made[], sum: Hash): AsyncGenerator<Buffer> {
  let piece = Buffer.alloc(CHUNK), filled = 0;
  for (const f of group) {
    sum.update(`${f.name} ${f.bytes}\n`);
    for await (const read of createReadStream(f.path, { highWaterMark: 1 << 22 }) as AsyncIterable<Buffer>) {
      sum.update(read);
      for (let at = 0; at < read.length;) {
        const took = read.copy(piece, filled, at);
        at += took; filled += took;
        if (filled === CHUNK) { yield piece; piece = Buffer.alloc(CHUNK); filled = 0; }
      }
    }
  }
  if (filled > 0) yield piece.subarray(0, filled);
}
async function buildPack(region: Region) {
  const about: Pick<Pack, 'dataDate' | 'bbox'>[] = region.states.map((id) => JSON.parse(readFileSync(`data/states/${id}/about.json`, 'utf8')));
  /** The files of each part. The background map is apart, as it seldom changes together with the roads. */
  const groups: Made[][] = [region.states.flatMap((id) => STATE_FILES.map((f) => made(`data/states/${id}/${f}`, `${id}.${f}`))), [made(basemapOf(region), BACKGROUND)]];
  mkdirSync(root, { recursive: true });
  const parts: Part[] = [];
  for (const [i, group] of groups.entries()) {
    // With the format, as a file for an older version of the app is not the same, even with the same map in it.
    const sum = createHash('sha256').update(`${FORMAT}\n`), chunks: number[] = [], to = `${root}/${region.id}.new`, out = openSync(to, 'w');
    /** Several are compressed at once, and written in their order. */
    const under: Promise<Buffer>[] = [];
    const next = async () => { const piece = (await under.shift())!; writeSync(out, piece); chunks.push(piece.length); };
    for await (const piece of piecesOf(group, sum)) { under.push(zip(piece, { level: 9 })); if (under.length >= availableParallelism()) await next(); }
    while (under.length > 0) await next();
    closeSync(out);
    const hash = sum.digest('hex').slice(0, 16), name = i === 0 ? 'roads' : 'background', file = `${region.id}-${name}-${hash.slice(0, 8)}.maps`;
    renameSync(to, `${root}/${file}`);
    parts.push({ hash, name: i === 0 ? 'Roads and places' : 'Background', file, files: group.map(({ name, bytes }) => ({ name, bytes })), chunks });
  }
  const edge = (k: number, pick: (...v: number[]) => number) => pick(...about.map((a) => a.bbox[k]));
  const pack: Pack = {
    ...region, version: new Date().toISOString().replace(/\D/g, '').slice(0, 14), format: FORMAT,
    dataDate: about.map((a) => a.dataDate).sort()[0], bbox: [edge(0, Math.min), edge(1, Math.min), edge(2, Math.max), edge(3, Math.max)], parts,
  };
  const file = `${root}/catalog.json`, others = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Catalog).packs ?? [] : [];
  const catalog: Catalog = { from: 'packs/', packs: [...others.filter((p) => p.id !== region.id && p.format === FORMAT), pack] };
  writeFileSync(file, JSON.stringify(catalog));
  const used = new Set(catalog.packs.flatMap((p) => p.parts.map((part) => part.file)));
  for (const f of readdirSync(root)) if (f.endsWith('.maps') && !used.has(f)) rmSync(`${root}/${f}`);
  console.log(`${pack.name}, ${pack.version}`);
  for (const p of parts) console.log(`  ${p.file}  ${(statSync(`${root}/${p.file}`).size / 1e9).toFixed(2)} GB`);
}

const args = process.argv.slice(2), named = args.filter((a) => !a.startsWith('--')), fresh = args.includes('--fresh'), rebuild = args.includes('--rebuild');
const regions = (named.length > 0 ? named : regionIds).map(regionOf);
/** The background maps are only downloaded, so that can be done while the states are built. */
const backgrounds = (async () => { for (const r of regions) await fetchBasemap(r, fresh); })();
await Promise.all([buildStates(regions.flatMap((r) => r.states), { fresh, rebuild }), backgrounds]);
for (const r of regions) await buildPack(r);
