/** Downloads what the maps are made of. All of it stays in data, and what is there already is not downloaded again. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:os';
import { dirname } from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';
import { WORTH_LISTING } from './merge-places.ts';
import { NORTH, type Region, files, state as stateOf } from './regions.ts';

/** Halves of a state have a name of their own there. */
const HALVES: Record<string, string> = { 'california-north': 'california/norcal', 'california-south': 'california/socal' };
/** Zoom 14 is the most detailed background map stored. Closer views enlarge it. */
const ZOOM = '14';
const GEOFABRIK = 'https://download.geofabrik.de/north-america/us';

export const basemapOf = (region: Region) => `data/basemap/${region.id}.pmtiles`;

export function run(command: string, args: string[]): Promise<void> {
  return new Promise((done, failed) => {
    spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'] }).on('error', failed)
      .on('close', (code) => { if (code === 0) done(); else failed(new Error(`${command} ${args.at(-1)}: ended with ${code}`)); });
  });
}
/** So that a file is either whole or not there. */
export function save(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, text);
  renameSync(`${path}.part`, path);
}
export async function download(url: string, path: string) {
  console.log(`Downloading ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  // Also when there is no connection, which curl does not try again by itself. It waits longer each time, for two minutes in all.
  await run('curl', ['-fL', '--silent', '--show-error', '--retry', '7', '--retry-all-errors', '-o', `${path}.part`, url]);
  renameSync(`${path}.part`, path);
}
/** Files that were looked at in this run. Both halves of a state need some of the same. */
const looked = new Map<string, Promise<void>>();
function need(path: string, fresh: boolean, get: () => Promise<void>): Promise<void> {
  let got = looked.get(path);
  if (!got) looked.set(path, got = !fresh && existsSync(path) ? Promise.resolve() : get());
  return got;
}

const outlineOf = (id: string) => `data/regions/${id}.poly`;
const fetchOutline = (id: string) => need(outlineOf(id), false, () => download(`${GEOFABRIK}/${HALVES[id] ?? id}.poly`, outlineOf(id)));
/** Downloads what OpenStreetMap has of a state. */
async function fetchOsm(id: string, fresh = false) {
  const { osm } = files(id);
  await need(osm, fresh, () => download(`${GEOFABRIK}/${HALVES[id] ?? id}-latest.osm.pbf`, osm));
  if (HALVES[id]) await need(NORTH, fresh, () => download(`${GEOFABRIK}/california/norcal.poly`, NORTH));
}
/** Downloads all that is needed from Geofabrik for some states. */
export async function fetchGeofabrik(ids: string[]) {
  for (const id of ids) { await fetchOutline(id); await fetchOsm(id); }
}
/** Downloads whatever a state still needs, or everything again if `fresh`. */
export async function fetchState(id: string, fresh = false) {
  const f = files(id);
  await fetchOsm(id, fresh);
  await need(f.overture, fresh, () => overture(f.overture, stateOf(id).code));
}

/** The program that cuts up background maps, and what each download of it has to add up to. */
export const PMTILES = 'data/bin/pmtiles', VERSION = '1.31.2';
const BUILDS: Record<string, [file: string, sha256: string]> = {
  'darwin arm64': [`go-pmtiles-${VERSION}_Darwin_arm64.zip`, '40528f7f616fcbf91207cd48c8fc023d213f6d86c0cbf1f748732803d1880f3d'],
  'darwin x64': [`go-pmtiles-${VERSION}_Darwin_x86_64.zip`, '1f0dc02eee6c58312dd6c509faee1b5c32f0596568af1bf51f1b034e7a88a65b'],
  'linux arm64': [`go-pmtiles_${VERSION}_Linux_arm64.tar.gz`, 'f8bd47e7ea866863489cad588fbaf2f31f42e5821f7a03f009b3769f05801cb1'],
  'linux x64': [`go-pmtiles_${VERSION}_Linux_x86_64.tar.gz`, '3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f'],
};
async function fetchPmtiles() {
  if (existsSync(PMTILES)) return;
  const build = BUILDS[`${platform()} ${arch()}`];
  if (!build) throw new Error(`Put the pmtiles program for this system at ${PMTILES}: https://github.com/protomaps/go-pmtiles/releases`);
  const [file, sum] = build, path = `data/bin/${file}`;
  await download(`https://github.com/protomaps/go-pmtiles/releases/download/v${VERSION}/${file}`, path);
  if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sum) { rmSync(path); throw new Error(`${file} is not what it should be`); }
  await run('tar', ['-xf', path, '-C', 'data/bin', 'pmtiles']);
  rmSync(path);
}

/** Gets the background map of a region. */
export async function fetchBasemap(region: Region, fresh = false) {
  const path = basemapOf(region);
  if (!fresh && existsSync(path)) return;
  const shapes: number[][][][] = [];
  for (const id of region.states) {
    await fetchOutline(id);
    shapes.push(...polygons(readFileSync(outlineOf(id), 'utf8')));
  }
  const shape = `data/regions/${region.id}.geojson`;
  save(shape, JSON.stringify({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: shapes } }));
  await cut(path, [`--region=${shape}`, `--maxzoom=${ZOOM}`]);
}
/** Cuts a part out of the newest daily build of the Protomaps world map. */
export async function cut(path: string, options: string[]) {
  await fetchPmtiles();
  mkdirSync(dirname(path), { recursive: true });
  for (let back = 0; back < 7; back++) {
    const day = new Date(Date.now() - back * 86400000).toISOString().slice(0, 10).replaceAll('-', '');
    const url = `https://build.protomaps.com/${day}.pmtiles`;
    if (!(await fetch(url, { method: 'HEAD' })).ok) continue;
    console.log(`Cutting ${path} out of ${url}`);
    await run(PMTILES, ['extract', '--quiet', url, `${path}.part`, ...options]);
    renameSync(`${path}.part`, path);
    return;
  }
  throw new Error('No recent background map found');
}
/** The outer rings in one of Geofabrik's outline files: a name, a line for each point, and END. */
export function polygons(text: string): number[][][][] {
  return text.split(/\nEND\s*/).flatMap((block) => {
    const points = block.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
    return points.length > 3 && !/^!/m.test(block) ? [[points]] : [];
  });
}

/** Asks for rows of Overture's newest release. The question names a file as `${release}/theme=...`. */
export async function overtureRows(question: (release: string) => string): Promise<any[]> {
  const bucket = 'overturemaps-us-west-2';
  const list = await (await fetch(`https://${bucket}.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/`)).text();
  const release = [...list.matchAll(/release\/([\d.-]+)\//g)].map((m) => m[1]).sort().at(-1);
  if (!release) throw new Error('No Overture release found');
  const db = await (await DuckDBInstance.create()).connect();
  await db.run("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'");
  return (await db.runAndReadAll(question(`s3://${bucket}/release/${release}`))).getRowObjectsJson();
}
export async function overture(path: string, code: string) {
  console.log(`Downloading ${path}`);
  const [west, south, east, north] = boxOf(code);
  const rows = await overtureRows((release) => `
    WITH places AS (
      SELECT names."primary" AS name, addresses[1].freeform AS address, addresses[1].locality AS city, brand."names"."primary" AS brand,
        basic_category AS category, phones[1] AS phone, websites[1] AS website, taxonomy.hierarchy[1] AS "group", sources[1].dataset AS source, confidence,
        operating_status AS status, round((bbox.xmin + bbox.xmax) / 2, 6) AS lon, round((bbox.ymin + bbox.ymax) / 2, 6) AS lat
      FROM read_parquet('${release}/theme=places/type=place/*')
      WHERE bbox.xmin BETWEEN ${west} AND ${east} AND bbox.ymin BETWEEN ${south} AND ${north}
        AND names."primary" IS NOT NULL AND addresses[1].region IN ('${code}', 'US-${code}')
    ) SELECT * FROM places WHERE ${WORTH_LISTING}
  `);
  save(path, JSON.stringify(rows));
}
function boxOf(code: string): number[] {
  const box = [180, 90, -180, -90];
  const visit = (c: any) => {
    if (typeof c[0] !== 'number') { c.forEach(visit); return; }
    for (const k of [0, 1]) { box[k] = Math.min(box[k], c[k]); box[k + 2] = Math.max(box[k + 2], c[k]); }
  };
  for (const o of JSON.parse(readFileSync('data/divisions/states.json', 'utf8'))) if (o.state === code) visit(o.geometry.coordinates);
  return box;
}
