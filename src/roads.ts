/**
 * The road network, cut into tiles that are read from the file when a trip gets to them.
 *
 * Each tile has up to three layers: highways and main roads, middle roads, and local streets. Long trips need only the first
 * one far from both ends. A layer has a part for finding a way, and a part with names, shapes and signs that only the roads
 * actually taken need.
 *
 * A junction belongs to the most important layer among its roads, so that every road's junctions are in its own layer or a
 * more important one. Junctions and roads have a number made of file, tile, layer and place in the layer.
 *
 * There is a file for each state. They end at the state line, where a road is cut at a junction that both files have. A trip
 * goes on from the one to the other there.
 */
import { E6, E7, Flag, type Info, type Note } from './graph.ts';
import { Shortcuts } from './shortcuts.ts';
import { Sections, type Source, align } from './source.ts';

/** The first road class of each layer. */
export const LAYERS = [0, 3, 5];
export const layerOf = (roadClass: number) => (roadClass < LAYERS[1] ? 0 : roadClass < LAYERS[2] ? 1 : 2);
/** More than there are junctions or roads in one layer of one tile. */
export const ROOM = 2 ** 17;
/** More than there are numbers in one file. */
const FILE = 2 ** 42;

/** Tiles are a tenth of a degree, each with ten by ten cells for finding the roads near a spot. */
export const COLUMNS = 3600;
export const cellColumn = (lon: number) => Math.floor((lon + 180) * 100), cellRow = (lat: number) => Math.floor((lat + 90) * 100);
export const tileOfCell = (x: number, y: number) => Math.floor(y / 10) * COLUMNS + Math.floor(x / 10);
export const tileAt = (lon7: number, lat7: number) => Math.floor((lat7 + 90 * E7) / 1e6) * COLUMNS + Math.floor((lon7 + 180 * E7) / 1e6);
/** Tiles close together are close together in the file. Their order there is by this number. */
export function tileOrder(key: number): number {
  let x = key % COLUMNS, y = Math.floor(key / COLUMNS), order = 0;
  for (let bit = 1; x > 0 || y > 0; bit *= 4) { order += ((x & 1) + 2 * (y & 1)) * bit; x >>= 1; y >>= 1; }
  return order;
}

/** How many of each thing a layer has, at the start of its first part. `above` counts the junctions of more important layers, `main` those of the main one. */
const COUNTS = ['junctions', 'above', 'main', 'roads', 'arrivals', 'strays', 'bans', 'chains', 'near', 'timed', 'shut'] as const;
type Counts = Record<(typeof COUNTS)[number], number>;
/**
 * A reference inside a tile to a junction or road that may be in another tile: which of `near` it is, its layer, and its place there.
 */
export const refer = (near: number, layer: number, i: number) => (near * 4 + layer) * ROOM + i;

const HOT = {
  /** The tiles referred to. The first is this one. */
  near: [Int32Array, (c: Counts) => c.near],
  nodeLon: [Int32Array, (c: Counts) => c.junctions], nodeLat: [Int32Array, (c: Counts) => c.junctions],
  /** Everything that arrives at junction n, in this layer or another: arrivalStart[n] up to arrivalStart[n + 1]. */
  arrivalStart: [Uint32Array, (c: Counts) => c.junctions + 1],
  /**
   * Roads leaving junction n of this layer are firstOut[above + n] .. firstOut[above + n + 1] - 1.
   * Those leaving junctions of the more important layers come before, first of the main layer and then of the middle one.
   */
  firstOut: [Uint32Array, (c: Counts) => c.above + c.junctions + 1],
  /** Where a road leads, as a reference. */
  to: [Uint32Array, (c: Counts) => c.roads],
  meters: [Float32Array, (c: Counts) => c.roads],
  /** One-way driveways and the like, which cannot be found from the junction they lead to: that junction, as counted in firstOut, and the road. */
  strayAt: [Uint32Array, (c: Counts) => c.strays], stray: [Uint32Array, (c: Counts) => c.strays],
  /** Banned moves: from road banFrom[i], in rising order, directly to banTo[i]. */
  banFrom: [Uint32Array, (c: Counts) => c.bans], banTo: [Uint32Array, (c: Counts) => c.bans],
  /** Banned sequences of three or more roads, which end on a road of this layer: count, reference, reference, ... */
  chains: [Uint32Array, (c: Counts) => c.chains],
  /** The same at certain times only, and which of the file's rules says when. */
  timedFrom: [Uint32Array, (c: Counts) => c.timed], timedTo: [Uint32Array, (c: Counts) => c.timed], timedRule: [Uint32Array, (c: Counts) => c.timed],
  /** Roads that are closed at certain times. */
  shutRoad: [Uint32Array, (c: Counts) => c.shut], shutRule: [Uint32Array, (c: Counts) => c.shut],
  flags: [Uint16Array, (c: Counts) => c.roads],
  mph: [Uint8Array, (c: Counts) => c.roads], roadClass: [Uint8Array, (c: Counts) => c.roads],
  /** Signals along the road that belong to no junction. */
  midSignals: [Uint8Array, (c: Counts) => c.roads],
  /** Compass bearing, times BEARING for degrees, when setting off and when arriving. */
  bearingStart: [Uint8Array, (c: Counts) => c.roads], bearingEnd: [Uint8Array, (c: Counts) => c.roads],
  /**
   * For a road that ends at a light: how far back everyone going straight along it passed another one, in steps of LIGHT_STEP meters.
   * 0 if some did not, or not for a long way.
   */
  sinceLight: [Uint8Array, (c: Counts) => c.roads],
  /** The same road in the other direction: which one it is, from 1, of those leaving the junction this one leads to. 0 if one-way. */
  back: [Uint8Array, (c: Counts) => c.roads],
  /** Whether there is a traffic light, and how many roads leave, in all layers. */
  lit: [Uint8Array, (c: Counts) => c.junctions], exits: [Uint8Array, (c: Counts) => c.junctions],
  /** An arriving road's bearing, and its class plus ARRIVES flags. */
  arrivalBearing: [Uint8Array, (c: Counts) => c.arrivals], arrivalKind: [Uint8Array, (c: Counts) => c.arrivals],
} as const;
export const ARRIVES = { stop: 16, oneWay: 32, /** Over a marked crosswalk, which usually has a sign that nobody has mapped. */ crosswalk: 64 };
export const LIGHT_STEP = 2;

type ColdCounts = Counts & { steps: number; listed: number; noted: number; text: number };
const COLD_COUNTS = ['steps', 'listed', 'noted', 'text'] as const;
const COLD = {
  /**
   * The shape: geomCount steps east and north, beginning at geomStart, from the junction where the drawn direction begins.
   * Both directions of a road share one shape if they are in the same tile.
   */
  geomStart: [Uint32Array, (c: ColdCounts) => c.roads],
  /** The roads touching cell c of the tile are cellRoads[cellStart[c]] .. cellRoads[cellStart[c + 1] - 1], as references. */
  cellStart: [Uint32Array, () => 101], cellRoads: [Uint32Array, (c: ColdCounts) => c.listed],
  /** Roads with something on their signs, in rising order, and which of `notes` it is. */
  notedRoad: [Uint32Array, (c: ColdCounts) => c.noted], noteOf: [Uint16Array, (c: ColdCounts) => c.noted],
  geomCount: [Uint16Array, (c: ColdCounts) => c.roads],
  geomLon: [Int16Array, (c: ColdCounts) => c.steps], geomLat: [Int16Array, (c: ColdCounts) => c.steps],
  /** Which of `labels` the road goes by. */
  label: [Uint16Array, (c: ColdCounts) => c.roads],
  /** Labels and notes. */
  text: [Uint8Array, (c: ColdCounts) => c.text],
} as const;

type Arrays<L extends Record<string, readonly [new (length: number) => unknown, unknown]>> = { -readonly [K in keyof L]: InstanceType<L[K][0]> };
export type Hot = Arrays<typeof HOT>;
export type ColdArrays = Arrays<typeof COLD>;
export type Label = [name: string, ref: string];
export interface Cold extends ColdArrays { labels: Label[]; notes: Note[] }

type Layout = Record<string, readonly [{ BYTES_PER_ELEMENT: number; new (b: ArrayBuffer, at: number, n: number): ArrayBufferView }, (c: never) => number]>;
function encodeLayer(counts: Record<string, number>, names: readonly string[], layout: Layout, lists: Record<string, ArrayBufferView>): Uint8Array {
  const sizes = Object.entries(layout).map(([k, [, count]]) => {
    const list = lists[k] as unknown as { length: number; byteLength: number };
    if (list.length !== count(counts as never)) throw new Error(`Wrong length: ${k}`);
    return align(list.byteLength);
  });
  const start = align(names.length * 4), out = new Uint8Array(sizes.reduce((a, b) => a + b, start));
  names.forEach((n, i) => new DataView(out.buffer).setUint32(i * 4, counts[n], true));
  let at = start;
  Object.keys(layout).forEach((k, i) => { const l = lists[k]; out.set(new Uint8Array(l.buffer, l.byteOffset, l.byteLength), at); at += sizes[i]; });
  return out;
}
function decodeLayer(bytes: Uint8Array, names: readonly string[], layout: Layout, known: Record<string, number> = {}) {
  const buffer = bytes.buffer as ArrayBuffer, view = new DataView(buffer, bytes.byteOffset), counts = { ...known }, lists: Record<string, unknown> = {};
  names.forEach((n, i) => { counts[n] = view.getUint32(i * 4, true); });
  let at = bytes.byteOffset + align(names.length * 4);
  for (const [k, [Type, count]] of Object.entries(layout)) {
    const n = count(counts as never);
    lists[k] = new Type(buffer, at, n);
    at += align(n * Type.BYTES_PER_ELEMENT);
  }
  return { counts, lists };
}
export const encodeHot = (counts: Counts, lists: Hot) => encodeLayer(counts, COUNTS, HOT as unknown as Layout, lists);
export function encodeCold(counts: Counts, lists: Omit<ColdArrays, 'text'>, labels: Label[], notes: Note[]): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify([labels, notes]));
  return encodeLayer({ ...counts, steps: lists.geomLon.length, listed: lists.cellRoads.length, noted: lists.notedRoad.length, text: text.length }, COLD_COUNTS, COLD as unknown as Layout, { ...lists, text });
}

/** One layer of one tile, with the space a search needs to work in it. */
export class Layer {
  readonly tile: Tile;
  readonly index: number;
  /** Where in firstOut the junctions of each layer begin. */
  readonly base: [number, number, number];
  readonly roads: number;
  readonly junctions: number;
  /** The number of this layer's first road or junction. */
  readonly first: number;
  /** When it was last used, to know what can go. */
  used = 0;
  readonly bytes: number;

  // From the file.
  readonly nodeLon: Int32Array; readonly nodeLat: Int32Array; readonly arrivalStart: Uint32Array; readonly firstOut: Uint32Array;
  readonly to: Uint32Array; readonly meters: Float32Array; readonly flags: Uint16Array; readonly mph: Uint8Array; readonly roadClass: Uint8Array;
  readonly midSignals: Uint8Array; readonly bearingStart: Uint8Array; readonly bearingEnd: Uint8Array; readonly sinceLight: Uint8Array;
  readonly back: Uint8Array; readonly lit: Uint8Array; readonly exits: Uint8Array; readonly arrivalBearing: Uint8Array; readonly arrivalKind: Uint8Array;
  readonly strayAt: Uint32Array; readonly stray: Uint32Array; readonly banFrom: Uint32Array; readonly banTo: Uint32Array; readonly chains: Uint32Array;
  private readonly near: Int32Array;
  /** By road, for those where the time matters: the moves banned at times, as references, and the times it is closed. Null if there are none. */
  readonly timed: Map<number, { bans: [to: number, rule: string][]; shut: string[] }> | null = null;
  /** By junction at the state line: what the same junction is in the files next to this one, as numbers. */
  readonly beyond: Map<number, number[]> | null;
  private readonly tiles: (Tile | undefined)[] = [];
  private rest: Cold | null = null;

  /** Traffic on the roads here, worked out when first needed: how many times longer than usual each takes, and whether it is closed. */
  times: Float32Array | null = null;
  closed: Uint8Array | null = null;
  trafficOf: unknown = null;

  // Working space of the search. By road: the cost of getting to its end, the road before, and whether it is settled.
  slot = -1;
  cost!: Float64Array; prev!: Int32Array; done!: Uint8Array;
  /** The seconds it takes to get there. The cost has the preferences on top. */
  spent!: Float32Array;
  /** Roads to discourage, for finding an alternative. */
  marked: Uint8Array | null = null;
  /** By junction: the least time still needed from there, and the least important road class worth following there. */
  ahead!: Float32Array; minor!: Uint8Array;

  constructor(tile: Tile, index: number, bytes: Uint8Array) {
    const { counts, lists } = decodeLayer(bytes, COUNTS, HOT as unknown as Layout), h = lists as unknown as Hot, c = counts as Counts;
    this.tile = tile; this.index = index; this.bytes = bytes.length;
    this.first = tile.roads.first + (tile.key * 4 + index) * ROOM;
    this.beyond = tile.roads.beyond.get(this.first) ?? null;
    this.base = index === 0 ? [0, 0, 0] : index === 1 ? [0, c.above, 0] : [0, c.main, c.above];
    this.roads = c.roads; this.junctions = c.junctions;
    this.nodeLon = h.nodeLon; this.nodeLat = h.nodeLat; this.arrivalStart = h.arrivalStart; this.firstOut = h.firstOut;
    this.to = h.to; this.meters = h.meters; this.flags = h.flags; this.mph = h.mph; this.roadClass = h.roadClass;
    this.midSignals = h.midSignals; this.bearingStart = h.bearingStart; this.bearingEnd = h.bearingEnd; this.sinceLight = h.sinceLight;
    this.back = h.back; this.lit = h.lit; this.exits = h.exits; this.arrivalBearing = h.arrivalBearing; this.arrivalKind = h.arrivalKind;
    this.strayAt = h.strayAt; this.stray = h.stray; this.banFrom = h.banFrom; this.banTo = h.banTo; this.chains = h.chains; this.near = h.near;
    if (c.timed + c.shut === 0) return;
    const timed = this.timed = new Map(), rules = tile.roads.info.rules!;
    const of = (i: number) => { let t = timed.get(i); if (!t) timed.set(i, t = { bans: [], shut: [] }); return t; };
    h.timedFrom.forEach((i, k) => of(i).bans.push([h.timedTo[k], rules[h.timedRule[k]]]));
    h.shutRoad.forEach((i, k) => of(i).shut.push(rules[h.shutRule[k]]));
  }
  /** Names, shapes and signs. */
  get cold(): Cold { return (this.rest ??= this.tile.roads.readCold(this)); }
  get hasCold(): boolean { return this.rest !== null; }
  /** The tile a reference points into. */
  tileOf(reference: number): Tile {
    const n = Math.floor(reference / (4 * ROOM));
    return (this.tiles[n] ??= this.tile.roads.tile(this.near[n]));
  }
  /** The layer a reference points into. The place there is `reference % ROOM`. */
  layerOf(reference: number): Layer { return this.tileOf(reference).layer(Math.floor(reference / ROOM) % 4)!; }
  /** The number of the junction or road a reference points to, which means the same everywhere. */
  number(reference: number): number { return this.tile.roads.first + (this.near[Math.floor(reference / (4 * ROOM))] * 4 + (Math.floor(reference / ROOM) % 4)) * ROOM + (reference % ROOM); }
}

export class Tile {
  readonly key: number;
  readonly roads: RoadFile;
  /** Where it is in the directory of the file, or -1 if there are no roads there. */
  readonly place: number;
  readonly layers: [Layer | null, Layer | null, Layer | null] = [null, null, null];
  constructor(roads: RoadFile, key: number, place: number) { this.roads = roads; this.key = key; this.place = place; }
  /** Read if it is not here yet. Null if there is nothing in it. */
  layer(index: number): Layer | null {
    const l = this.layers[index];
    if (l) { l.used = clock.now; return l; }
    return this.place < 0 ? null : this.roads.read(this, index);
  }
}

/** A road or a junction: its layer and its place there. */
export interface Spot { l: Layer; i: number }

/** Counts the questions asked, to tell what was used last. */
const clock = { now: 1 };

/** The most the roads that were read may take, in bytes. The least recently used go first. */
const KEEP = 48e6;
/** Tiles of the two smaller layers are read this many at a time, since the ones around are mostly needed next. */
const GROUP = 16;
/** So many of those are kept while one question is being answered. */
const GROUPS = 24;

/** The files of one state: its roads, and what makes long trips quick. */
export interface RoadSource { roads: Source; shortcuts?: Source }

/** The roads of one state. */
export class RoadFile {
  readonly info: Info;
  /** The number everything in this file is counted from. */
  readonly first: number;
  /** For watching how much is read. */
  readonly tally = { reads: 0, bytes: 0 };
  /** By the first number of a layer: which of its junctions other files have too, and what those are called there. */
  readonly beyond = new Map<number, Map<number, number[]>>();
  private readonly file: Sections<Info>;
  private readonly tiles = new Map<number, Tile>();
  private readonly places: Map<number, number>;
  /** By place in the directory and layer: where each part begins in `parts`, in steps of 8 bytes. */
  private readonly starts: Uint32Array;
  private readonly groups = new Map<number, Uint8Array>();

  readonly shortcuts: Shortcuts | null;
  constructor({ roads, shortcuts }: RoadSource, which: number) {
    this.file = new Sections(roads);
    this.info = this.file.info;
    this.first = which * FILE;
    this.starts = this.file.part('starts', 0, this.file.length('starts')) as Uint32Array;
    this.places = new Map(Array.from(this.file.part('tiles', 0, this.file.length('tiles')), (key, i) => [key, i]));
    this.shortcuts = shortcuts ? new Shortcuts(shortcuts, this) : null;
  }
  get words(): Sections { return this.file; }
  /** The tiles there are, by their place in the file. */
  tileKeys(): number[] { return [...this.places.keys()]; }
  has(key: number): boolean { return this.places.has(key); }
  tile(key: number): Tile {
    let t = this.tiles.get(key);
    if (!t) this.tiles.set(key, t = new Tile(this, key, this.places.get(key) ?? -1));
    return t;
  }
  /** The junctions at the state line: what OpenStreetMap calls them, and their numbers. */
  *border(): Generator<[id: number, number: number]> {
    const n = this.file.length('borderId'), ids = this.file.part('borderId', 0, n), at = this.file.part('borderAt', 0, n);
    for (let i = 0; i < n; i++) yield [ids[i], this.first + at[i]];
  }

  private get count() { return this.places.size; }
  /** The bytes from one part to another. The file has all first parts of a layer in a row, then all its other parts. */
  private bytes(from: number, to: number): Uint8Array {
    const b = this.file.part('parts', this.starts[from] * 8, this.starts[to] * 8) as Uint8Array;
    this.tally.reads++; this.tally.bytes += b.length;
    return b;
  }
  private partOf(row: number, place: number, index: number): Uint8Array {
    const at = row * this.count + place;
    if (index === 2) return this.bytes(at, at + 1);
    const first = row * this.count + place - (place % GROUP), key = first;
    let g = this.groups.get(key);
    if (!g) {
      this.groups.set(key, g = this.bytes(first, Math.min(first + GROUP, (row + 1) * this.count)));
      if (this.groups.size > GROUPS) this.groups.delete(this.groups.keys().next().value!);
    }
    // A copy, so that what was read along with it can go.
    return g.slice((this.starts[at] - this.starts[first]) * 8, (this.starts[at + 1] - this.starts[first]) * 8);
  }
  read(tile: Tile, index: number): Layer | null {
    const bytes = this.partOf(index * 2, tile.place, index);
    if (bytes.length === 0) return null;
    const l = new Layer(tile, index, bytes);
    l.used = clock.now;
    return (tile.layers[index] = l);
  }
  readCold(l: Layer): Cold {
    const bytes = this.partOf(l.index * 2 + 1, l.tile.place, l.index);
    const lists = decodeLayer(bytes, COLD_COUNTS, COLD as unknown as Layout, { roads: l.roads }).lists as unknown as ColdArrays;
    const [labels, notes] = JSON.parse(new TextDecoder().decode(lists.text));
    return { ...lists, labels, notes };
  }
  *layers(): Generator<Layer> { for (const t of this.tiles.values()) for (const l of t.layers) if (l) yield l; }
  /** Bytes read along with what was asked for. */
  spare(): number { let n = 0; for (const g of this.groups.values()) n += g.length; return n; }
  forget() { this.groups.clear(); }
}

/** The roads of all installed maps. */
export class Roads {
  readonly files: RoadFile[];

  constructor(...states: RoadSource[]) {
    this.files = states.map((s, i) => new RoadFile(s, i));
    if (states.length > 1) this.join();
  }
  /** Finds the junctions that several files have. */
  private join() {
    const known = new Map<number, number[]>();
    for (const f of this.files) for (const [id, number] of f.border()) { const list = known.get(id); if (list) list.push(number); else known.set(id, [number]); }
    for (const list of known.values()) for (const number of list.length > 1 ? list : []) {
      const place = number % ROOM, { beyond } = this.files[Math.floor(number / FILE)];
      let layer = beyond.get(number - place);
      if (!layer) beyond.set(number - place, layer = new Map());
      layer.set(place, list.filter((x) => x !== number));
    }
  }

  /** The tile in every file that has it. */
  tilesAt(key: number): Tile[] { return this.files.flatMap((f) => (f.has(key) ? [f.tile(key)] : [])); }
  fileOf(number: number): RoadFile { return this.files[Math.floor(number / FILE)]; }
  spot(number: number): Spot {
    const at = Math.floor((number % FILE) / ROOM), l = this.fileOf(number).tile(Math.floor(at / 4)).layer(at % 4);
    if (!l) throw new Error('That road is not on this map');
    return { l, i: number % ROOM };
  }
  get tally() { return this.files.reduce((n, { tally }) => ({ reads: n.reads + tally.reads, bytes: n.bytes + tally.bytes }), { reads: 0, bytes: 0 }); }

  /** Lets go of what has not been used for longest, if there is too much. Not while a search or a route is being worked on. */
  trim() {
    const all = this.files.flatMap((f) => [...f.layers()]), size = (l: Layer) => l.bytes * (l.hasCold ? 2 : 1);
    let total = all.reduce((n, l) => n + size(l), 0);
    for (const l of all.sort((a, b) => a.used - b.used)) {
      if (total <= KEEP) break;
      l.tile.layers[l.index] = null;
      total -= size(l);
    }
    for (const f of this.files) f.forget();
  }
  /** To be called after each question. */
  finish() {
    this.trim();
    if (this.files.reduce((n, f) => n + (f.shortcuts?.held() ?? 0), 0) > KEEP / 2) for (const f of this.files) f.shortcuts?.forget();
    clock.now++;
  }
  /** What is in memory now, in bytes. */
  held(): number {
    let n = 0;
    for (const f of this.files) { for (const l of f.layers()) n += l.bytes * (l.hasCold ? 2 : 1); n += f.spare() + (f.shortcuts?.held() ?? 0); }
    return n;
  }

  // Finding the way around ----------------------------------------------------------------------------------------------

  /** The junction a road leads to. */
  end({ l, i }: Spot): Spot { const r = l.to[i]; return { l: l.layerOf(r), i: r % ROOM }; }
  /** The junction a road leaves from. */
  start({ l, i }: Spot): Spot {
    let lo = 0, hi = l.firstOut.length - 2;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (l.firstOut[mid] <= i) lo = mid; else hi = mid - 1; }
    return this.junctionAt(l, lo);
  }
  /** The junction at a place in a layer's firstOut. */
  junctionAt(l: Layer, at: number): Spot {
    let layer = l.index;
    while (layer > 0 && at < l.base[layer]) layer--;
    return { l: layer === l.index ? l : l.tile.layer(layer)!, i: at - l.base[layer] };
  }
  /** The same road in the other direction. */
  reverse(road: Spot): Spot | null {
    const back = road.l.back[road.i];
    if (back === 0) return null;
    const n = this.end(road), l = n.l.tile.layer(road.l.index)!;
    return { l, i: l.firstOut[l.base[n.l.index] + n.i] + back - 1 };
  }
  lon({ l, i }: Spot): number { return l.nodeLon[i] / E7; }
  lat({ l, i }: Spot): number { return l.nodeLat[i] / E7; }
  label({ l, i }: Spot): Label { const c = l.cold; return c.labels[c.label[i]]; }
  note({ l, i }: Spot): Note | null {
    const { notedRoad, noteOf, notes } = l.cold;
    let lo = 0, hi = notedRoad.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (notedRoad[mid] < i) lo = mid + 1; else hi = mid; }
    return notedRoad[lo] === i ? notes[noteOf[lo]] : null;
  }
  /** Points of a road in the direction of travel. */
  points(road: Spot): [number, number][] {
    const { l, i } = road, back = (l.flags[i] & Flag.geomReversed) !== 0, n = back ? this.end(road) : this.start(road), c = l.cold;
    let lon = Math.round(n.l.nodeLon[n.i] / 10), lat = Math.round(n.l.nodeLat[n.i] / 10);
    const pts: [number, number][] = [[lon / E6, lat / E6]];
    for (let k = c.geomStart[i], end = k + c.geomCount[i]; k < end; k++) {
      lon += c.geomLon[k]; lat += c.geomLat[k];
      pts.push([lon / E6, lat / E6]);
    }
    return back ? pts.reverse() : pts;
  }
}
