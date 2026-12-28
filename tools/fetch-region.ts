/** Downloads what the maps are made of. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { DuckDBInstance } from '@duckdb/node-api';
import { WORTH_LISTING } from './merge-places.ts';
import { NORTH, type Region, files, state as stateOf } from './regions.ts';

/** Halves of a state have a name of their own there. */
const HALVES: Record<string, string> = { 'california-north': 'california/norcal', 'california-south': 'california/socal' };
/** Zoom 14 is the most detailed background map stored. Closer views enlarge it. */
const ZOOM = '14';
const GEOFABRIK = 'https://download.geofabrik.de/north-america/us';
const AUSTIN = [-97.99, 30.10, -97.54, 30.71];

export const basemapOf = (region: Region) => `data/basemap/${region.id}.pmtiles`;

function download(url: string, path: string) {
  console.log(`Downloading ${path}`);
  execFileSync('curl', ['-fL', '--progress-bar', '--retry', '3', '-o', `${path}.part`, url], { stdio: 'inherit' });
  renameSync(`${path}.part`, path);
}

/** Downloads whatever a state still needs, or everything again if `fresh`. */
export async function fetchState(id: string, fresh = false) {
  const f = files(id);
  for (const dir of ['osm', 'overture']) mkdirSync(`data/${dir}`, { recursive: true });
  const missing = (path: string) => fresh || !existsSync(path);
  if (missing(f.osm)) download(id === 'austin' ? 'https://download.bbbike.org/osm/bbbike/Austin/Austin.osm.pbf' : `${GEOFABRIK}/${HALVES[id] ?? id}-latest.osm.pbf`, f.osm);
  if (HALVES[id] && missing(NORTH)) download(`${GEOFABRIK}/california/norcal.poly`, NORTH);
  if (missing(f.overture)) await overture(f.overture, stateOf(id).code, id === 'austin' ? AUSTIN : undefined);
}

/** Cuts the background map of a region out of the newest daily build of the Protomaps world map. */
export async function fetchBasemap(region: Region, fresh = false) {
  const path = basemapOf(region);
  if (!fresh && existsSync(path)) return;
  for (const dir of ['basemap', 'regions']) mkdirSync(`data/${dir}`, { recursive: true });
  let part = `--bbox=${AUSTIN.join(',')}`;
  if (region.id !== 'austin') {
    const shapes = region.states.flatMap((id) => {
      const outline = `data/regions/${id}.poly`;
      if (!existsSync(outline)) download(`${GEOFABRIK}/${HALVES[id] ?? id}.poly`, outline);
      return polygons(readFileSync(outline, 'utf8'));
    });
    writeFileSync(`data/regions/${region.id}.geojson`, JSON.stringify({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: shapes } }));
    part = `--region=data/regions/${region.id}.geojson`;
  }
  for (let back = 0; back < 7; back++) {
    const day = new Date(Date.now() - back * 86400000).toISOString().slice(0, 10).replaceAll('-', '');
    const url = `https://build.protomaps.com/${day}.pmtiles`;
    if (!(await fetch(url, { method: 'HEAD' })).ok) continue;
    console.log(`Cutting ${path} out of ${url}`);
    execFileSync('data/bin/pmtiles', ['extract', '--quiet', url, `${path}.part`, part, `--maxzoom=${ZOOM}`], { stdio: 'inherit' });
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
export async function overture(path: string, code: string, box?: number[]) {
  console.log(`Downloading ${path}`);
  const [west, south, east, north] = box ?? boxOf(code);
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
  writeFileSync(path, JSON.stringify(rows));
  console.log({ places: rows.length });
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
