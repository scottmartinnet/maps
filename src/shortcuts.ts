/**
 * Ready-made answers for getting across a block of the map on main roads, so that a long trip only has to look closely at the
 * roads around its two ends.
 *
 * A block is one degree wide and high. For each way into a block, there is the cost of getting to each way out. A way in or out
 * is a road that crosses the edge of the block, or a junction where the road goes on in the file of the next state.
 */
import { E7 } from './graph.ts';
import { COLUMNS, type RoadFile } from './roads.ts';
import { Sections, type Source, encodeSections } from './source.ts';
import { NEVER, type Preferences } from './preferences.ts';

/** Tiles along each side of a block. */
const SIDE = 10;
export const blockOf = (tile: number) => Math.floor(Math.floor(tile / COLUMNS) / SIDE) * 360 + Math.floor((tile % COLUMNS) / SIDE);
/** Its southwest corner, in degrees. */
export const cornerOf = (block: number): [lon: number, lat: number] => [(block % 360) - 180, Math.floor(block / 360) - 90];
/** The most ways into one block. */
export const WAYS = 4096;

/** The costs are worked out for each choice in the settings. The rest of the preferences are as usual. */
export const CHOICES = [{ tollRoad: false, highway: false }, { tollRoad: true, highway: false }, { tollRoad: false, highway: true }, { tollRoad: true, highway: true }];
const choiceOf = (p: Preferences) => (p.tollRoad >= NEVER ? 1 : 0) + (p.highway >= NEVER ? 2 : 0);

/** The road or junction, numbered as in its own file, and where it comes in. For a way out: the block it leads to. */
export interface Way { junction: boolean; number: number; lon: number; lat: number; to: number }
export interface Crossing { block: number; ins: Way[]; outs: Way[]; /** By choice: the cost from each way in to each way out. */ costs: Float32Array[] }

export function encodeShortcuts(blocks: Crossing[]): Uint8Array[] {
  const starts = (of: (c: Crossing) => number) => { const s = new Float64Array(blocks.length + 1); blocks.forEach((c, i) => { s[i + 1] = s[i] + of(c); }); return s; };
  const ins = blocks.flatMap((c) => c.ins), outs = blocks.flatMap((c) => c.outs), costs = starts((c) => c.ins.length * c.outs.length * CHOICES.length);
  const all = new Float32Array(costs[blocks.length]);
  blocks.forEach((c, i) => c.costs.forEach((list, k) => all.set(list, costs[i] + k * list.length)));
  return encodeSections({}, {
    block: Int32Array.from(blocks, (c) => c.block), insStart: starts((c) => c.ins.length), outsStart: starts((c) => c.outs.length), costsStart: costs,
    in: Float64Array.from(ins, (w) => w.number), inJunction: Uint8Array.from(ins, (w) => +w.junction),
    inLon: Int32Array.from(ins, (w) => Math.round(w.lon * E7)), inLat: Int32Array.from(ins, (w) => Math.round(w.lat * E7)),
    out: Float64Array.from(outs, (w) => w.number), outJunction: Uint8Array.from(outs, (w) => +w.junction), outTo: Int32Array.from(outs, (w) => w.to),
    costs: all,
  });
}

/** One block of one state. */
export class Block {
  readonly file: RoadFile;
  readonly block: number;
  /** Roads and junctions, by number. For a road, where it comes in is its end. */
  readonly ins: Float64Array; readonly inJunction: Uint8Array; readonly inLon: Int32Array; readonly inLat: Int32Array;
  readonly outs: Float64Array; readonly outJunction: Uint8Array;
  /** The block each way out leads to. For a junction it is this one, in another state's file. */
  readonly outTo: Int32Array;
  private readonly places: [roads: Map<number, number>, junctions: Map<number, number>] = [new Map(), new Map()];
  private readonly costs: (Float32Array | undefined)[] = [];
  private readonly read: (from: number, to: number) => Float32Array;

  // Working space of a search, by way in.
  slot = -1;
  cost!: Float64Array; spent!: Float32Array; prev!: Int32Array; done!: Uint8Array;

  constructor(file: RoadFile, s: Sections, i: number) {
    const [a, b] = s.all('insStart').subarray(i, i + 2), [c, d] = s.all('outsStart').subarray(i, i + 2), first = s.all('costsStart')[i];
    const list = <T>(name: string, from: number, to: number) => s.part(name, from, to) as T;
    this.file = file; this.block = s.all('block')[i];
    this.ins = list<Float64Array>('in', a, b).map((n) => n + file.first); this.inJunction = list('inJunction', a, b);
    this.inLon = list('inLon', a, b); this.inLat = list('inLat', a, b);
    this.outs = list<Float64Array>('out', c, d).map((n) => n + file.first); this.outJunction = list('outJunction', c, d); this.outTo = list('outTo', c, d);
    this.ins.forEach((n, k) => this.places[this.inJunction[k]].set(n, k));
    this.read = (from, to) => list('costs', first + from, first + to);
  }
  /** Which way in a road or junction is. */
  placeOf(number: number, junction: boolean): number | undefined { return this.places[junction ? 1 : 0].get(number); }
  /** From way in i to way out k: costs[i * outs + k]. */
  costsFor(p: Preferences): Float32Array {
    const k = choiceOf(p), n = this.ins.length * this.outs.length;
    return (this.costs[k] ??= this.read(k * n, (k + 1) * n));
  }
}

export class Shortcuts {
  private readonly s: Sections;
  private readonly file: RoadFile;
  private readonly places: Map<number, number>;
  private readonly blocks = new Map<number, Block>();
  constructor(source: Source, file: RoadFile) {
    this.s = new Sections(source); this.file = file;
    this.places = new Map(Array.from(this.s.all('block'), (b, i) => [b, i]));
  }
  block(block: number): Block | null {
    const i = this.places.get(block);
    if (i === undefined) return null;
    let b = this.blocks.get(block);
    if (!b) this.blocks.set(block, b = new Block(this.file, this.s, i));
    return b;
  }
  /** Bytes in memory now, about. */
  held(): number { let n = 0; for (const b of this.blocks.values()) n += b.ins.length * (24 + b.outs.length * 4); return n; }
  forget() { this.blocks.clear(); }
}
