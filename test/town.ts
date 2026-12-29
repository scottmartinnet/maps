import { buildGraph, type OsmNode, type OsmRelation, type OsmWay, type Tags } from '../tools/graph-builder.ts';
import { NodeTable } from '../tools/node-table.ts';
import { PlaceSearch } from '../src/places.ts';
import { type NamedPlace, PlacesFile, type Street, encodePlaces } from '../src/places-file.ts';
import { Roads } from '../src/roads.ts';
import { bufferSource } from '../src/source.ts';
import { type Inside, cutRoads } from '../tools/state-line.ts';
import { encodeRoads } from '../tools/tiles.ts';

/** A small town on a grid. Node "x,y" sits x and y hundred metres east and north of the origin. */
export const LON = -97.7, LAT = 30.3, KX = 100 / 96115, KY = 100 / 110860;
type Streets = [string, string[], Tags?][];
export const town = (streets: Streets, signs: Record<string, Tags> = {}, rules: [string, string, string, string][] = []) => new Roads({ roads: whole(file(streets, signs, rules)) });
/** The same as a finished file. `within` keeps only one side of a state line. */
export function file(streets: Streets, signs: Record<string, Tags> = {}, rules: [string, string, string, string][] = [], within?: Inside, connecting?: Set<number>): Uint8Array[] {
  const ids = new Map<string, number>(), nodes = new Map<number, OsmNode>();
  const id = (k: string) => {
    if (!ids.has(k)) {
      const [x, y] = k.split(',').map(Number);
      ids.set(k, ids.size + 1);
      nodes.set(ids.size, { lon: LON + x * KX, lat: LAT + y * KY, tags: signs[k] });
    }
    return ids.get(k)!;
  };
  const ways: OsmWay[] = streets.map(([name, pts, tags], i) => ({ id: i + 1, refs: pts.map(id), tags: { highway: 'residential', name, ...tags } }));
  const wayId = (name: string) => ways.find((w) => w.tags.name === name)!.id;
  const relations: OsmRelation[] = rules.map(([restriction, from, via, to], i) => ({
    id: i + 1, tags: { type: 'restriction', [restriction.includes('@') ? 'restriction:conditional' : 'restriction']: restriction },
    members: [
      { type: 'way', ref: wayId(from), role: 'from' },
      ...(via.includes(',') ? [{ type: 'node', ref: id(via), role: 'via' }] : [{ type: 'way', ref: wayId(via), role: 'via' }]),
      { type: 'way', ref: wayId(to), role: 'to' },
    ],
  }));
  const table = new NodeTable();
  for (const i of nodes.keys()) table.note(i);
  table.seal();
  for (const [i, n] of nodes) table.set(i, n);
  const cut = within ? cutRoads(ways, table, within) : { ways, border: new Set<number>() };
  const { graph } = buildGraph(cut.ways, table, relations, { source: 'test', dataDate: '', bbox: [LON - 0.05, LAT - 0.05, LON + 0.05, LAT + 0.05] }, cut.border);
  return encodeRoads(graph, connecting);
}
/** Where a node of the town is. */
export const at = (k: string) => { const [x, y] = k.split(',').map(Number); return { lon: LON + x * KX, lat: LAT + y * KY }; };
export const whole = (parts: Uint8Array[]) => bufferSource(new Uint8Array(Buffer.concat(parts)));
/** A list of places to search in. */
export const listed = (streets: Street[], named: NamedPlace[]) => new PlaceSearch(new PlacesFile(whole(encodePlaces(streets, named))));
/** The same for several states. */
export const listedBy = (states: Record<string, [Street[], NamedPlace[]]>) => new PlaceSearch(...Object.entries(states).map(([code, [streets, named]]) => new PlacesFile(whole(encodePlaces(streets, named, code)))));
export const noPlaces = () => listed([], []);
