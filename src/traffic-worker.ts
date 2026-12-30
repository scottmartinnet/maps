/** Paints the traffic on the roads of one map tile at a time, away from the page so that moving the map stays smooth. */
import { VectorTile } from '@mapbox/vector-tile';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { PbfReader } from 'pbf';
import type { TileId } from './traffic-view.ts';
import { type RoadShape, paint } from './traffic-paint.ts';
import { type Traffic, TrafficMap } from './traffic.ts';

const known = new Map<number, TrafficMap>(), SIZE = 4096;
const ROADS = new Set(['highway', 'major_road', 'minor_road']);

/** The roads as the background map draws them there. */
function roadsOf(tile: Uint8Array, [z, x, y]: TileId): RoadShape[] {
  const layer = tile.length > 0 ? new VectorTile(new PbfReader(tile)).layers.roads : undefined, found: RoadShape[] = [];
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer!.feature(i), p = f.properties;
    if (!ROADS.has(String(p.kind))) continue;
    const { geometry: g } = f.toGeoJSON(x, y, z), lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    const kind = p.is_link ? 'link' : String(p.kind).replace('_road', ''), on = `${p.is_tunnel ? 'roads_tunnels' : p.is_bridge ? 'roads_bridges' : 'roads'}_${kind}`;
    // Only the closest tiles say which roads are one-way.
    for (const points of lines) found.push({ points: points as [number, number][], layer: on, ways: p.oneway === 'yes' || p.kind === 'highway' ? 1 : z >= 14 ? 2 : undefined });
  }
  return found;
}
export function paintTile(roads: Uint8Array, id: TileId, traffic: TrafficMap): Uint8Array {
  const [z, x, y] = id, n = 2 ** z, middle = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))), pixel = (78271.5 * Math.cos(middle)) / n;
  const place = ([lon, lat]: [number, number]): [number, number] =>
    [Math.round((((lon + 180) / 360) * n - x) * SIZE), Math.round((((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n - y) * SIZE)];
  const features = paint(roadsOf(roads, id), traffic, pixel).map(({ points, ...tags }) => ({ type: 2 as const, tags, geometry: [points.map(place)] }));
  return features.length === 0 ? new Uint8Array() : fromGeojsonVt({ traffic: { features } } as never, { version: 2, extent: SIZE });
}

export type Message = { keep: number; traffic: Traffic } | { drop: number } | { paint: number; tile: TileId; roads: Uint8Array; with: number };
if (typeof self !== 'undefined' && 'postMessage' in self) self.onmessage = ({ data }: MessageEvent<Message>) => {
  if ('keep' in data) known.set(data.keep, new TrafficMap(data.traffic));
  else if ('drop' in data) known.delete(data.drop);
  else {
    const traffic = known.get(data.with);
    let made = new Uint8Array() as Uint8Array;
    try { if (traffic) made = paintTile(data.roads, data.tile, traffic); } catch (e) { console.warn(e); }
    (self as unknown as Worker).postMessage({ painted: data.paint, made }, [made.buffer]);
  }
};
