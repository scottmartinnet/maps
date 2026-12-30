/** Bends the roads of one tile of the background map, see curve.ts. The rest of the tile stays as it is. */
import { VectorTile } from '@mapbox/vector-tile';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { PbfReader } from 'pbf';
import { type Spot, bend, joined, onGrid, settle } from './curve.ts';
import type { TileId } from './traffic-tile.ts';

/** From this zoom on the bends can be seen. */
export const SMOOTH_FROM = 14;
/** Finer than the tiles are, so that there is room for the points in between. */
export const EXTENT = 8192;
const LINE = 2, LAYERS = 3;
/** The next tile does not know the whole of a road here. So its points stay where they are at the edge, and this far from it, in meters, they are free to move. */
const EDGE = 40;
/** Lines that go on in each other bend by less than this, as a cosine. */
const ON = Math.cos((55 * Math.PI) / 180);

/** The layers of a tile one by one, as they are written in it. */
function layersOf(tile: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const found: { name: string; bytes: Uint8Array }[] = [], pbf = new PbfReader(tile);
  while (pbf.pos < pbf.length) {
    const from = pbf.pos, tag = pbf.readVarint();
    if (tag >> 3 !== LAYERS) { pbf.skip(tag); continue; }
    const end = pbf.readVarint() + pbf.pos;
    let name = '';
    while (pbf.pos < end) { const t = pbf.readVarint(); if (t >> 3 === 1) name = pbf.readString(); else pbf.skip(t); }
    found.push({ name, bytes: tile.subarray(from, end) });
  }
  return found;
}
export function smoothTile(tile: Uint8Array, [z, , y]: TileId): Uint8Array {
  const all = layersOf(tile), layer = all.some((l) => l.name === 'roads') ? new VectorTile(new PbfReader(tile)).layers.roads : undefined;
  if (!layer) return tile;
  const n = 2 ** z, middle = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))), meter = (EXTENT * n) / (40075016.7 * Math.cos(middle)), scale = EXTENT / layer.extent;
  const features = Array.from({ length: layer.length }, (_, i) => {
    const f = layer.feature(i);
    return { type: f.type, tags: f.properties, lines: f.loadGeometry().map((line) => line.map((p): Spot => [p.x * scale, p.y * scale])) };
  });
  // Many roads are cut up where something about them changes. There the curve goes on in the next one.
  interface End { at: Spot; next: Spot; line: Line; last: boolean; with?: End }
  interface Line { points: Spot[]; first?: End; last?: End }
  const lines: Line[][] = features.map((f) => f.lines.map((points) => ({ points }))), ends = new Map<string, End[]>();
  features.forEach((f, i) => { if (f.type === LINE) for (const line of lines[i]) if (line.points.length > 1) {
    const { points } = line, n = points.length;
    line.first = { at: points[0], next: points[1], line, last: false };
    line.last = { at: points[n - 1], next: points[n - 2], line, last: true };
    for (const end of [line.first, line.last]) { const at = `${end.at[0]},${end.at[1]}`, list = ends.get(at); if (list) list.push(end); else ends.set(at, [end]); }
  } });
  for (const list of ends.values()) {
    const pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => {
      const ux = a.at[0] - a.next[0], uy = a.at[1] - a.next[1], vx = b.next[0] - b.at[0], vy = b.next[1] - b.at[1];
      return { a, b, same: a.line === b.line ? -1 : (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)) };
    }));
    // The straightest first. Each goes on in one other.
    for (const { a, b, same } of pairs.sort((p, q) => q.same - p.same)) if (same > ON && !a.with && !b.with) { a.with = b; b.with = a; }
  }
  const beyond = (end?: End): Spot | undefined => { const other = end?.with; return other && other.line.points[other.last ? other.line.points.length - 2 : 1]; };
  const loose = ([x, y]: Spot) => Math.max(0, Math.min(1, Math.min(x, y, EXTENT - x, EXTENT - y) / (EDGE * meter)));
  const real = lines.flat().filter((l) => l.first), rough = real.map((l) => l.points);
  const settled = real.map((l) => settle(l.points, meter, beyond(l.first), beyond(l.last), loose));
  real.forEach((l, i) => { l.points = settled[i]; });
  const curves = real.map((l) => bend(l.points, meter, beyond(l.first), beyond(l.last), 0.01));
  // A street that ends at another one still ends there where that one was moved.
  const moved = new Map<string, Spot>(), key = (p: Spot) => `${p[0]},${p[1]}`;
  real.forEach((l, i) => rough[i].forEach((p, k) => { if ((k > 0 || l.first?.with) && (k < rough[i].length - 1 || l.last?.with)) moved.set(key(p), curves[i].points[k]); }));
  real.forEach((l, i) => {
    const { points } = curves[i], n = points.length - 1;
    if (!l.first?.with) points[0] = moved.get(key(rough[i][0])) ?? points[0];
    if (!l.last?.with) points[n] = moved.get(key(rough[i][n])) ?? points[n];
    l.points = onGrid(joined(curves[i]), meter);
  });
  const roads = features.map(({ type, tags }, i) => ({ type, tags, geometry: lines[i].map((l) => l.points) }));
  const made = fromGeojsonVt({ roads: { features: roads } } as never, { version: 2, extent: EXTENT }), rest = all.filter((l) => l.name !== 'roads');
  const whole = new Uint8Array(made.length + rest.reduce((sum, l) => sum + l.bytes.length, 0));
  let at = 0;
  for (const part of [...rest.map((l) => l.bytes), made]) { whole.set(part, at); at += part.length; }
  return whole;
}
