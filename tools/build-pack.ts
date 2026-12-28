/**
 * Builds the map the app installs for a region: npm run pack south-central [-- --fresh]
 * A state that was built already is taken as it is, unless what it is made of or the way it is built has changed: then use --rebuild.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { type Catalog, FORMAT, type Pack, STATE_FILES } from '../src/pack.ts';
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

const root = 'data/packs', dir = `${root}/${region.id}`, names: string[] = [];
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
/** The same file under a second name, which takes no space. */
const add = (from: string, name: string) => { linkSync(from, `${dir}/${name}`); names.push(name); };
for (const id of region.states) for (const f of STATE_FILES) add(`data/states/${id}/${f}`, `${id}.${f}`);
add(basemapOf(region), 'map.pmtiles');
const edge = (k: number, pick: (...v: number[]) => number) => pick(...about.map((a) => a.bbox[k]));
const pack: Pack = {
  ...region, version: new Date().toISOString().replace(/\D/g, '').slice(0, 14), format: FORMAT,
  dataDate: about.map((a) => a.dataDate).sort()[0], bbox: [edge(0, Math.min), edge(1, Math.min), edge(2, Math.max), edge(3, Math.max)],
  files: names.map((name) => ({ name, bytes: statSync(`${dir}/${name}`).size })),
};
writeFileSync(`${dir}/pack.json`, JSON.stringify(pack));
const catalog: Catalog = readdirSync(root).filter((id) => existsSync(`${root}/${id}/pack.json`))
  .map((id) => JSON.parse(readFileSync(`${root}/${id}/pack.json`, 'utf8')) as Pack).filter((p) => p.format === FORMAT);
writeFileSync(`${root}/catalog.json`, JSON.stringify(catalog));
console.log(pack);
