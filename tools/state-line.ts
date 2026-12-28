/** Which spots are in which state, by the outlines from Overture. */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import type { OsmWay } from './graph-builder.ts';
import type { NodeTable } from './node-table.ts';
import { overtureRows, polygons } from './fetch-region.ts';
import { NORTH, type State } from './regions.ts';

export const OUTLINES = 'data/divisions/states.json';
interface Outline { state: string; kind: 'land' | 'maritime'; geometry: { type: string; coordinates: number[][][][] | number[][][] } }
export type Inside = (lon: number, lat: number) => boolean;

/** Rows of this many degrees, and squares of the same size that are looked at only once if no line runs through them. */
const STEP = 0.02;

export function insideState({ code: state, half }: State): Inside {
  const all = (JSON.parse(readFileSync(OUTLINES, 'utf8')) as Outline[]).filter((o) => o.state === state);
  // With the waters along the coast where there are any, for the bridges.
  const outline = all.find((o) => o.kind === 'maritime') ?? all[0];
  if (!outline) throw new Error(`No outline for ${state}`);
  const whole = inside((outline.geometry.type === 'MultiPolygon' ? outline.geometry.coordinates : [outline.geometry.coordinates]).flat() as [number, number][][]);
  if (!half) return whole;
  const north = inside(polygons(readFileSync(NORTH, 'utf8')).flat().map((ring) => [...ring, ring[0]]) as [number, number][][]);
  return (lon, lat) => whole(lon, lat) && north(lon, lat) === (half === 'north');
}
/** Whether a spot is within an odd number of rings. */
export function inside(rings: [number, number][][]): Inside {
  const rows = new Map<number, [number, number, number, number][]>(), lined = new Set<number>(), known = new Map<number, boolean>();
  const square = (x: number, y: number) => y * 100000 + x + 50000, at = (v: number) => Math.floor(v / STEP);
  for (const ring of rings) for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    for (let y = at(Math.min(ay, by)); y <= at(Math.max(ay, by)); y++) { const list = rows.get(y); if (list) list.push([ax, ay, bx, by]); else rows.set(y, [[ax, ay, bx, by]]); }
    // Every square within the box of the line, which is short.
    const parts = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / STEP) || 1;
    for (let k = 0; k <= parts; k++) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) lined.add(square(at(ax + ((bx - ax) * k) / parts) + dx, at(ay + ((by - ay) * k) / parts) + dy));
  }
  const exact = (lon: number, lat: number) => {
    let odd = false;
    for (const [ax, ay, bx, by] of rows.get(at(lat)) ?? []) if (ay > lat !== by > lat && lon < ax + ((lat - ay) / (by - ay)) * (bx - ax)) odd = !odd;
    return odd;
  };
  return (lon, lat) => {
    const key = square(at(lon), at(lat));
    if (lined.has(key)) return exact(lon, lat);
    let v = known.get(key);
    if (v === undefined) known.set(key, v = exact(lon, lat));
    return v;
  };
}

/**
 * Cuts roads off at the state line. Where a road crosses it, one of the two nodes on either side becomes the junction that both
 * states end at: the one with the lower number, so that both choose the same. Gives the roads that are left, and those nodes.
 */
export function cutRoads(ways: OsmWay[], nodes: NodeTable, within: Inside): { ways: OsmWay[]; border: Set<number> } {
  const border = new Set<number>(), kept: OsmWay[] = [];
  for (const w of ways) {
    const refs = w.refs.filter((r) => nodes.has(r)), mine = refs.map((r) => { const p = nodes.get(r)!; return within(p.lon, p.lat); });
    if (mine.every(Boolean)) { kept.push(w); continue; }
    let run: number[] = [];
    const end = () => { if (run.length > 1) kept.push({ ...w, refs: run }); run = []; };
    refs.forEach((r, i) => {
      const before = refs[i - 1], cut = i > 0 && mine[i] !== mine[i - 1] ? Math.min(r, before) : 0;
      if (cut) border.add(cut);
      if (mine[i]) { if (cut === before && cut) run = [before]; run.push(r); } else { if (cut === r) run.push(r); end(); }
    });
    end();
  }
  return { ways: kept, border };
}

/** Downloads the outlines of all states. */
export async function fetchOutlines() {
  if (existsSync(OUTLINES)) return;
  mkdirSync('data/divisions', { recursive: true });
  const rows = await overtureRows((release) => `SELECT region, class, ST_AsGeoJSON(geometry) AS shape FROM read_parquet('${release}/theme=divisions/type=division_area/*') WHERE country = 'US' AND subtype = 'region'`);
  writeFileSync(OUTLINES, JSON.stringify(rows.map((r) => ({ state: r.region.replace('US-', ''), kind: r.class, geometry: JSON.parse(r.shape) }))));
}
