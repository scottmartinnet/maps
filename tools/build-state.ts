/**
 * Builds the roads and places of one state from what was downloaded: node tools/build-state.ts texas
 * With `roads` after it, the places stay as they were built before, and with `places` the roads do.
 */
import { closeSync, constants, copyFileSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createOSMStream } from 'osm-pbf-parser-node';
import { metersBetween } from '../src/graph.ts';
import { FORMAT } from '../src/pack.ts';
import { type NamedPlace, type Street, encodePlaces } from '../src/places-file.ts';
import { buildShortcuts, connectingRoads } from './build-shortcuts.ts';
import { acrossRoads, buildGraph, classify, thingAt, type OsmRelation, type OsmWay, type Tags } from './graph-builder.ts';
import { type OverturePlace, cityName, mergeOverture, phoneNumber, readable, webAddress } from './merge-places.ts';
import { Fame, factsAbout, fetchFame, isAbout, otherNames, townFame } from './fame.ts';
import { type Ring, contains, joinRings, simplify } from './outlines.ts';
import { Growing, NodeTable } from './node-table.ts';
import { OsmReader } from './osm-reader.ts';
import { KINDS, isAddress, isCrossing, isDoor, isNamed } from './osm-select.ts';
import { cutRoads, insideState } from './state-line.ts';
import { files, state as stateOf } from './regions.ts';
import { encodeRoads } from './tiles.ts';

const only = process.argv[3];
const state = stateOf(process.argv[2]), source = files(state.id);
/** Files of neighboring states overlap, so each keeps to its own side of the line. */
const within = insideState(state);
const input = source.osm, began = Date.now();
const progress = (text: string) => console.log(`${Math.round((Date.now() - began) / 1000)} s: ${text}`);

const ways: OsmWay[] = [], relations: OsmRelation[] = [], nodes = new NodeTable();
/** Where people cross. */
const crossings: Pick<OsmWay, 'refs' | 'tags'>[] = [];
const addresses: { tags: Tags; ref?: number; lon?: number; lat?: number }[] = [];
interface Named { tags: Tags; refs?: number[]; lon?: number; lat?: number; /** Closed rings of nodes. */ rings?: number[][]; /** Ways that make up the edge. */ edge?: number[]; /** The walls of a building. */ walls?: number[] }
const named: Named[] = [];
/** Edges of cities and neighborhoods, which are named elsewhere. */
const boundaries: Named[] = [];
/** The nodes of ways that can be a piece of an outline: way i has those from pieceStart[i]. Roads are in `ways`. */
const pieceIds = new Growing(Float64Array), pieceStart = new Growing(Uint32Array), pieceNodes = new Growing(Float64Array);
/** The first node of every way. Ways come in order of id, so this can be searched. */
const wayIds = new Growing(Float64Array), wayNodes = new Growing(Float64Array);
function firstNode(way: number): number | undefined {
  let lo = 0, hi = wayIds.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (wayIds.data[mid] < way) lo = mid + 1; else hi = mid; }
  return wayIds.data[lo] === way ? wayNodes.data[lo] : undefined;
}
const addressTags = (t: Tags): Tags => ({ 'addr:housenumber': t['addr:housenumber'], 'addr:street': t['addr:street'], 'addr:city': t['addr:city'], 'addr:postcode': t['addr:postcode'] });
/** Enough of an outline to find its middle. */
const some = (refs: number[]) => refs.filter((_, i) => i % Math.ceil(refs.length / 24) === 0);
let bbox: [number, number, number, number] = [0, 0, 0, 0], dataDate = '';

for await (const o of createOSMStream(input, { withInfo: false }) as AsyncIterable<any>) {
  // The first thing in the file is about the file.
  bbox = [o.bbox.left, o.bbox.bottom, o.bbox.right, o.bbox.top].map((v: number) => v / 1e9) as typeof bbox;
  dataDate = new Date(o.osmosis_replication_timestamp * 1000).toISOString().slice(0, 10);
  break;
}
// Nodes come first in the file, so go through it twice: the rest to learn which nodes matter, then those nodes.
const osm = new OsmReader(input);
for await (const part of osm.lines()) {
  for (const id of part.ids) {
    if (wayIds.length > 0 && id < wayIds.data[wayIds.length - 1]) throw new Error('Ways are not in order of id');
    wayIds.push(id);
  }
  for (const n of part.first) wayNodes.push(n);
  part.pieces.forEach((id, i) => { pieceIds.push(id); pieceStart.push(pieceNodes.length); for (let k = part.start[i]; k < part.start[i + 1]; k++) pieceNodes.push(part.nodes[k]); });
  for (const { id, refs, tags: t } of part.ways) {
    if (only !== 'places' && t.highway && classify(t)) { ways.push({ id, refs, tags: t }); refs.forEach((r) => nodes.note(r)); }
    if (only !== 'places' && isCrossing(t)) { crossings.push({ refs, tags: t }); refs.forEach((r) => nodes.note(r)); }
    if (isAddress(t)) { addresses.push({ tags: addressTags(t), ref: refs[0] }); nodes.note(refs[0]); }
    const closed = refs[0] === refs[refs.length - 1];
    if (isNamed(t)) {
      // A building is drawn on the map already.
      const whole = closed && !t.building;
      named.push({ tags: t, refs: some(refs), rings: whole ? [refs] : undefined, walls: whole ? undefined : refs });
      refs.forEach((r) => nodes.note(r));
    }
    if (t.boundary && closed && t.name) { boundaries.push({ tags: t, rings: [refs] }); refs.forEach((r) => nodes.note(r)); }
  }
  for (const o of part.relations) {
    const t = o.tags, edge = o.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.ref);
    if (t.type === 'restriction') relations.push(o);
    if (t.boundary === 'administrative' && t.name && t.admin_level === '8' && !t.place) boundaries.push({ tags: t, edge });
    else if (t.type !== 'restriction' && isNamed(t)) {
      const refs = edge.map((m) => firstNode(m)).filter((n) => n !== undefined);
      refs.forEach((r) => nodes.note(r));
      named.push({ tags: t, refs, edge: t.building ? undefined : edge });
    }
  }
}
progress('ways read');
{
  const wanted = new Map<number, number[] | null>();
  const outlined = [...named, ...boundaries].filter((x) => x.edge);
  for (const x of outlined) for (const id of x.edge!) wanted.set(id, null);
  pieceStart.push(pieceNodes.length);
  for (let i = 0; i < pieceIds.length; i++) if (wanted.has(pieceIds.data[i])) wanted.set(pieceIds.data[i], Array.from(pieceNodes.data.subarray(pieceStart.data[i], pieceStart.data[i + 1])));
  for (const w of ways) if (wanted.has(w.id)) wanted.set(w.id, w.refs);
  for (const x of outlined) {
    x.rings = joinRings(x.edge!.map((id) => wanted.get(id) ?? []));
    x.rings.forEach((ring) => ring.forEach((r) => nodes.note(r)));
  }
  for (const x of [pieceIds, pieceStart, pieceNodes]) x.clear();
}
nodes.seal();
const doors = new Map<number, { main: boolean; lon: number; lat: number }>();
progress(`${ways.length} roads, ${named.length} named outlines`);
for await (const list of osm.nodes(nodes)) for (const { id, lon, lat, tags } of list) {
  if (tags.highway || thingAt(tags)) nodes.tag(id, tags);
  if (isDoor(tags)) doors.set(id, { main: tags.entrance === 'main', lon, lat });
  if (isAddress(tags)) addresses.push({ tags: addressTags(tags), lon, lat });
  if (isNamed(tags)) named.push({ tags, lon, lat });
}
await osm.close();

progress('nodes read');

const dir = `data/states/${state.id}`, part = `${dir}.part`;
rmSync(part, { recursive: true, force: true });
mkdirSync(part, { recursive: true });
const write = (name: string, parts: Uint8Array[]) => {
  const file = openSync(`${part}/${name}`, 'w');
  for (const p of parts) if (p.length > 0) writeSync(file, p);
  closeSync(file);
};
/** Its own function, so that the memory is free again before the places. */
async function buildRoads() {
  acrossRoads(crossings, nodes);
  crossings.length = 0;
  const cut = cutRoads(ways, nodes, within);
  progress('roads cut');
  ways.length = 0;
  const { graph, report } = buildGraph(cut.ways, nodes, relations, { source: state.name, dataDate, bbox }, cut.border);
  relations.length = 0;
  progress('roads built');
  write('roads', encodeRoads(graph));
  const connecting = await connectingRoads(`${part}/roads`);
  progress('connecting roads found');
  if (connecting.size > 0) write('roads', encodeRoads(graph, connecting));
  progress('roads written');
  return { ...report, border: graph.border.length, connecting: connecting.size };
}
const report = only === 'places' ? {} : await buildRoads();
/** Once everything else is written. */
async function finish(counts: Record<string, number>) {
  nodes.clear();
  if (only === 'places') for (const f of ['roads', 'shortcuts']) copyFileSync(`${dir}/${f}`, `${part}/${f}`, constants.COPYFILE_FICLONE);
  const shortcuts = only === 'places' ? {} : await buildShortcuts(`${part}/roads`, `${part}/shortcuts`);
  writeFileSync(`${part}/about.json`, JSON.stringify({ dataDate, bbox, format: FORMAT }));
  // All of it on the disk before it counts as built, even if the power goes out.
  for (const f of readdirSync(part)) { const file = openSync(`${part}/${f}`, 'r+'); fsyncSync(file); closeSync(file); }
  rmSync(dir, { recursive: true, force: true });
  renameSync(part, dir);
  progress('done');
  console.log({ ...report, ...shortcuts, ...counts, bbox, dataDate, peakMB: Math.round(process.resourceUsage().maxRSS / 1e3) });
}
if (only === 'roads') {
  copyFileSync(`${dir}/places`, `${part}/places`);
  await finish({});
  process.exit();
}

// Places -------------------------------------------------------------------------------------------
const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
const shape = (rings: number[][] = []): Ring[] | undefined => {
  const found = rings.map((ring) => simplify(ring.map((r) => nodes.get(r)).filter((n) => n !== undefined).map((n) => [n.lon, n.lat])));
  const kept = found.filter((x) => x !== null);
  return kept.length > 0 ? kept : undefined;
};
/** The main entrance of a building, or whichever one is closest to its middle. */
const doorIn = (walls: number[] = [], x: number, y: number): [number, number] | undefined => {
  const all = [...new Set(walls)].flatMap((r) => doors.get(r) ?? []), main = all.filter((d) => d.main);
  const [best] = (main.length > 0 ? main : all).sort((a, b) => metersBetween(x, y, a.lon, a.lat) - metersBetween(x, y, b.lon, b.lat));
  return best && [best.lon, best.lat];
};
/** Half of the way across. The files of a state can have only a piece of something large, so an outline is not always there to tell. */
const radiusOf = (at: { lon: number; lat: number }[]) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { lon, lat } of at) { box[0] = Math.min(box[0], lon); box[1] = Math.min(box[1], lat); box[2] = Math.max(box[2], lon); box[3] = Math.max(box[3], lat); }
  return metersBetween(box[0], box[1], box[2], box[3]) / 2;
};
const located = named.flatMap(({ tags, refs, lon, lat, rings, walls }) => {
  if (lon !== undefined && lat !== undefined) return [{ tags, lon, lat, outline: undefined, door: undefined, radius: 0 }];
  const at = [...new Set(refs)].map((r) => nodes.get(r)).filter((n) => n !== undefined);
  if (at.length === 0) return [];
  // The median, so that a far-off second campus does not pull the point out of the main one.
  const x = median(at.map((n) => n.lon)), y = median(at.map((n) => n.lat));
  return [{ tags, outline: shape(rings), lon: x, lat: y, door: doorIn(walls, x, y), radius: radiusOf(at) }];
});

/** Finds the settlement a point belongs to: the closest, measured against how far each kind reaches in meters. */
function belongs(CELL: number, reach: Record<string, number>) {
  const known = new Map<string, string>(), blocks = new Map<string, typeof located>();
  // Blocks of the map wide enough that nothing further off than the next one can matter.
  const far = Math.max(...Object.values(reach)) / 70000, block = (lon: number, lat: number, dx = 0, dy = 0) => `${Math.floor(lon / far) + dx},${Math.floor(lat / far) + dy}`;
  for (const p of located) if (reach[p.tags.place]) { const k = block(p.lon, p.lat), list = blocks.get(k); if (list) list.push(p); else blocks.set(k, [p]); }
  return (lon: number, lat: number): string => {
    const x = Math.floor(lon / CELL), y = Math.floor(lat / CELL), key = `${x},${y}`;
    let name = known.get(key);
    if (name === undefined) {
      let nearest = 1;
      name = '';
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) for (const p of blocks.get(block(lon, lat, dx, dy)) ?? []) {
        const share = metersBetween((x + 0.5) * CELL, (y + 0.5) * CELL, p.lon, p.lat) / reach[p.tags.place];
        if (share < nearest) { nearest = share; name = p.tags.name; }
      }
      known.set(key, name);
    }
    return name;
  };
}
const areaOf = belongs(0.002, { neighbourhood: 2500, suburb: 2500, quarter: 2500 });
const cityOf = belongs(0.01, { city: 25000, town: 8000, village: 4000, hamlet: 2000 });

const streets = new Map<string, Street>(), codes = new Map<string, { lon: number; lat: number; city: string }[]>();
for (const p of addresses) {
  const at = p.ref === undefined ? p : nodes.get(p.ref);
  if (at?.lon === undefined || at.lat === undefined || !within(at.lon, at.lat)) continue;
  const name = p.tags['addr:street'], city = p.tags['addr:city'] ? cityName(p.tags['addr:city']) : cityOf(at.lon, at.lat), key = `${name}|${city}`;
  let street = streets.get(key);
  if (!street) streets.set(key, street = { name, city, list: [] });
  street.list.push([p.tags['addr:housenumber'], at.lon, at.lat]);
  const code = p.tags['addr:postcode']?.slice(0, 5) ?? '', list = codes.get(code);
  if (list) list.push({ lon: at.lon, lat: at.lat, city }); else if (/^\d{5}$/.test(code)) codes.set(code, [{ lon: at.lon, lat: at.lat, city }]);
}
const places: NamedPlace[] = [], same = new Map<string, NamedPlace[]>();
const settlements = new Map<string, NamedPlace[]>();
await fetchFame();
const fame = new Fame(), townOf = townFame(state.code), facts = await factsAbout(state.id, located.flatMap(({ tags: t }) => (t.wikidata ? [t.wikidata] : [])));
progress('facts looked up');
/** Brands by name, and how well known they are. */
const brands = new Map<string, number>();
for (const { tags: t } of located) if (t.brand && t['brand:wikidata']) brands.set(t.brand, Math.max(brands.get(t.brand) ?? 0, fame.of(t['brand:wikidata'])));
/** Things that come with a place, and are seldom what is looked for. */
const isMinor = (t: Tags) => ['parking', 'parking_entrance', 'bicycle_parking', 'shelter'].includes(t.amenity) || ['helipad', 'hangar', 'terminal', 'gate', 'apron', 'navigationaid'].includes(t.aeroway) || !!t.railway || !!t.landuse
  || (!!t.building && !KINDS.some((k) => k !== 'building' && t[k])) || t.tourism === 'artwork';
/** By its entry in Wikidata: what is about the same thing is one place. */
const entries = new Map<string, { place: NamedPlace; radius: number }>();
/** How far out settlements go that are only a point on the map, in meters. */
const WIDE: Record<string, number> = { city: 8000, borough: 5000, suburb: 5000, town: 3000 };
/** Adds what one says about a place to another, which keeps what it has. */
function join(to: NamedPlace, from: NamedPlace) {
  for (const k of ['address', 'operator', 'kind', 'also', 'phone', 'website', 'hours'] as const) to[k] ||= from[k];
  to.aliases = [...new Set([...to.aliases.split(';'), ...from.aliases.split(';'), from.name].filter((n) => n && n !== to.name))].join(';');
  to.fame = Math.max(to.fame, from.fame);
  to.brand = Math.max(to.brand, from.brand);
  to.outline ??= from.outline;
  to.door ??= from.door;
}
for (const { tags: t, lon: x, lat: y, outline, door, radius } of located) {
  const fact = facts.get(t.wikidata), about = !t.brand && isAbout(fact, { name: t.name, lon: x, lat: y }, Math.max(radius, WIDE[t.place] ?? 0));
  // The files of several states can each have a piece of a large park. Where it is has to be the same for all of them.
  // The points of a smaller one can lie mostly to one side. At an airport they are at the terminals, which is just right.
  const middle = about && radius > 700 && !t.aeroway && outline?.some((ring) => contains(ring, fact!.lon!, fact!.lat!)) && within(fact!.lon!, fact!.lat!);
  const [lon, lat] = middle || (about && radius > 5000) ? [fact!.lon!, fact!.lat!] : [x, y];
  if (!within(lon, lat)) continue;
  const settled = ['city', 'town', 'village', 'hamlet'].includes(t.place);
  const area = settled ? '' : areaOf(lon, lat), city = t['addr:city'] ? cityName(t['addr:city']) : cityOf(lon, lat);
  const address = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const aliases = [t.alt_name, t.short_name, t.official_name, t.old_name, t.brand, t.iata, ...(about ? otherNames(fact!, t.name) : [])].filter((n) => n && n !== t.name).join(';');
  const known = Math.max(about ? fame.of(t.wikidata) : 0, settled ? townOf(t.name, lon, lat, t.wikidata) : 0);
  const key = KINDS.find((k) => t[k]) ?? 'boundary';
  const kind = /\bNational Park$/.test(t.name) && (t.boundary || t.leisure) ? 'National park' : readable(t[key] === 'yes' ? (key === 'building' || key === 'landuse' ? '' : key) : t[key]);
  const place: NamedPlace = {
    name: t.name, address, area: area === t.name ? '' : area, city: city === t.name ? '' : city, aliases, operator: t.operator ?? '', fame: known > 0 ? known : isMinor(t) ? -0.2 : 0, brand: fame.of(t['brand:wikidata']),
    kind, also: (t.cuisine ?? '').replaceAll(/[;_]/g, ' '), phone: phoneNumber(t.phone ?? t['contact:phone']), website: webAddress(t.website ?? t['contact:website']), hours: t.opening_hours ?? '', lon, lat, outline, door,
  };
  const twin = about ? entries.get(t.wikidata) : undefined;
  if (twin) {
    // The point put on the map for a settlement is at its heart, which its outline may not say.
    const heart = !t.place ? undefined : radius === 0 ? { lon, lat } : twin.radius === 0 ? { lon: twin.place.lon, lat: twin.place.lat } : undefined;
    // The larger one says best what it is.
    if (radius > twin.radius) { const old = { ...twin.place }; Object.assign(twin.place, place); twin.radius = radius; join(twin.place, old); } else join(twin.place, place);
    if (heart) Object.assign(twin.place, heart);
    continue;
  }
  // The same place is often drawn twice, as a point and as a building.
  // A city is not the same as its train station, even if both are called Austin.
  const group = t.place ? settlements : same, twins = group.get(t.name) ?? [];
  group.set(t.name, twins);
  const other = twins.find((n) => metersBetween(lon, lat, n.lon, n.lat) < (t.place ? 3000 : 150));
  if (other) { join(other, place); if (about) entries.set(t.wikidata, { place: other, radius }); continue; }
  if (about) entries.set(t.wikidata, { place, radius });
  twins.push(place);
  places.push(place);
}
for (const { tags: t, rings } of boundaries) {
  const outline = shape(rings), mine = settlements.get(t.name)?.find((p) => outline?.some((ring) => contains(ring, p.lon, p.lat)));
  if (mine) mine.outline ??= outline;
}
console.log({ outlines: places.filter((p) => p.outline).length, doors: places.filter((p) => p.door).length });
progress('places named');
const listed: OverturePlace[] = JSON.parse(readFileSync(source.overture, 'utf8'));
console.log(mergeOverture(places, state.half ? listed.filter((p) => within(p.lon, p.lat)) : listed, areaOf, cityOf, [state.code.toLowerCase(), state.name.toLowerCase()], (b) => brands.get(b) ?? 0));
progress('places built');

// The files ----------------------------------------------------------------------------------------
write('places', encodePlaces([...streets.values()], places, state.code, [...codes]));
progress('places written');
const counts = { addresses: addresses.length, streets: streets.size, named: places.length };
for (const list of [addresses, named, boundaries, located, places, listed]) list.length = 0;
for (const map of [streets, same, settlements, doors]) map.clear();
await finish(counts);
