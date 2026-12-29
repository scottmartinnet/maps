/** Makes src/region-rows.json, by which the app knows what region a spot is in: node tools/build-region-rows.ts. Only needed again if the regions change. */
import { readFileSync, writeFileSync } from 'node:fs';
import type { RegionRows } from '../src/region-at.ts';
import { region, regionIds, state } from './regions.ts';
import { OUTLINES, fetchOutlines, insideState } from './state-line.ts';

await fetchOutlines();
const STEP = 0.02, WEST = -125.5, SOUTH = 24, EAST = -66, NORTH = 49.6;
const outlines = JSON.parse(readFileSync(OUTLINES, 'utf8')) as { state: string; geometry: { coordinates: unknown } }[];
const all = regionIds.flatMap((r, i) => [...new Set(region(r).states.map((s) => state(s).code))].filter((c) => c !== 'AK' && c !== 'HI').map((code) => {
  const box = [180, 90, -180, -90];
  const visit = (c: any) => { if (typeof c[0] !== 'number') { c.forEach(visit); return; } for (const k of [0, 1]) { box[k] = Math.min(box[k], c[k]); box[k + 2] = Math.max(box[k + 2], c[k]); } };
  for (const o of outlines) if (o.state === code) visit(o.geometry.coordinates);
  return { n: i + 1, box, has: insideState({ id: '', name: '', code }) };
}));
const rows: number[][] = [];
for (let lat = SOUTH + STEP / 2; lat < NORTH; lat += STEP) {
  const row: number[] = [], here = all.filter((s) => lat > s.box[1] && lat < s.box[3]);
  let now = 0, from = 0, last = here[0];
  for (let x = 0; WEST + (x + 0.5) * STEP < EAST; x++) {
    const lon = WEST + (x + 0.5) * STEP, on = (s: typeof last) => lon > s.box[0] && lon < s.box[2] && s.has(lon, lat);
    const hit = last && on(last) ? last : here.find(on);
    if (hit) last = hit;
    const n = hit?.n ?? 0;
    if (n !== now) { row.push(x - from, n); from = x; now = n; }
  }
  rows.push(row);
}
writeFileSync('src/region-rows.json', JSON.stringify({ step: STEP, west: WEST, south: SOUTH, ids: regionIds, rows } satisfies RegionRows));
