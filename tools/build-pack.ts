/**
 * Builds the files to download, for some regions or all of them: npm run pack [-- south-central --fresh]
 * This is all it takes, from nothing: what is missing is downloaded, and states that are not up to date are built.
 * If only the way they are built has changed, use --rebuild.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { BACKGROUND, type Catalog, FORMAT, type Pack, type Part, STATE_FILES, encodeLabel } from '../src/pack.ts';
import { buildStates } from './build-states.ts';
import { basemapOf, fetchBasemap } from './fetch-region.ts';
import { type Region, region as regionOf, regionIds } from './regions.ts';

/** GitHub takes files of less than 2 GiB. */
const LARGEST = 2 ** 31 - 2 ** 21;
const root = 'data/packs';
type Made = { name: string; bytes: number; path: string };
const made = (path: string, name: string): Made => ({ name, bytes: statSync(path).size, path });
async function buildPack(region: Region) {
  const about: Pick<Pack, 'dataDate' | 'bbox'>[] = region.states.map((id) => JSON.parse(readFileSync(`data/states/${id}/about.json`, 'utf8')));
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
  for (const g of groups) if (g.reduce((n, f) => n + f.bytes, 0) > LARGEST) throw new Error(`${region.name}: ${g.map((f) => f.name).join(', ')} is too large for one file on GitHub`);

  const parts = await Promise.all(groups.map(async (group, i): Promise<Part> => {
    // With the format, as a file for an older version of the app is not the same, even with the same map in it.
    const sum = createHash('sha256').update(`${FORMAT}\n`);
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
}

const args = process.argv.slice(2), named = args.filter((a) => !a.startsWith('--')), fresh = args.includes('--fresh'), rebuild = args.includes('--rebuild');
const regions = (named.length > 0 ? named : regionIds).map(regionOf);
/** The background maps are only downloaded, so that can be done while the states are built. */
const backgrounds = (async () => { for (const r of regions) await fetchBasemap(r, fresh); })();
await Promise.all([buildStates(regions.flatMap((r) => r.states), { fresh, rebuild }), backgrounds]);
for (const r of regions) await buildPack(r);
