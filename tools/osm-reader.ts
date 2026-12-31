/** Reads an OpenStreetMap file with several workers at once. The file is a row of blocks: first all nodes, then ways, then relations. */
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { inflateSync } from 'node:zlib';
import { parse } from 'osm-pbf-parser-node';
import { Blob, BlobHeader } from 'osm-pbf-parser-node/proto/fileformat.js';
import { PrimitiveBlock } from 'osm-pbf-parser-node/proto/osmformat.js';
import { type OsmNode, type OsmRelation, type OsmWay, type Tags, classify, thingAt } from './graph-builder.ts';
import { NodeTable, type SharedNodes } from './node-table.ts';
import { isAddress, isCrossing, isDoor, isNamed } from './osm-select.ts';

/** The parser comes with its own version of this. */
const Pbf = createRequire(import.meta.resolve('osm-pbf-parser-node'))('pbf') as new (b: Uint8Array) => unknown;

type Span = [at: number, bytes: number];
/** From one block of ways and relations. */
export interface Lines {
  /** Ways that are a road, an address, a named place or a boundary. */
  ways: OsmWay[];
  relations: OsmRelation[];
  /** Every way and its first node. */
  ids: Float64Array; first: Float64Array;
  /** Ways that can be a piece of an outline, and their nodes: way i has those from start[i]. */
  pieces: Float64Array; start: Uint32Array; nodes: Float64Array;
}
export interface TaggedNode extends OsmNode { id: number; tags: Tags }

function blocks(path: string): Span[] {
  const file = openSync(path, 'r'), size = statSync(path).size, list: Span[] = [];
  for (let at = 0; at < size;) {
    const length = Buffer.alloc(4);
    readSync(file, length, 0, 4, at);
    const head = Buffer.alloc(length.readUInt32BE());
    readSync(file, head, 0, head.length, at + 4);
    const { type, datasize } = BlobHeader.read(new Pbf(head));
    at += 4 + head.length;
    if (type === 'OSMData') list.push([at, datasize]);
    at += datasize;
  }
  closeSync(file);
  return list;
}
function unpack(file: number, [at, bytes]: Span): Buffer {
  const b = Buffer.alloc(bytes);
  readSync(file, b, 0, bytes, at);
  return inflateSync(Blob.read(new Pbf(b)).zlib_data);
}

function linesOf(block: Buffer): Lines {
  const ways: OsmWay[] = [], relations: OsmRelation[] = [], ids: number[] = [], first: number[] = [], pieces: number[] = [], start = [0], nodes: number[] = [];
  for (const o of parse(block, { withTags: true, withInfo: false }) as any[]) {
    const t: Tags = o.tags ?? {};
    if (o.type === 'way') {
      ids.push(o.id); first.push(o.refs[0]);
      if ((t.highway && classify(t)) || isAddress(t) || isNamed(t) || isCrossing(t) || (t.boundary && t.name)) ways.push({ id: o.id, refs: o.refs, tags: t });
      if (!t.building && !t.highway) { pieces.push(o.id); for (const r of o.refs) nodes.push(r); start.push(nodes.length); }
    } else if (o.type === 'relation' && (t.type === 'restriction' || t.name)) relations.push({ id: o.id, tags: t, members: o.members });
  }
  return { ways, relations, ids: Float64Array.from(ids), first: Float64Array.from(first), pieces: Float64Array.from(pieces), start: Uint32Array.from(start), nodes: Float64Array.from(nodes) };
}
/** Sets the positions of the nodes that were noted, and gives the ones that are places or addresses themselves, or have something to say about a road. */
function placeNodes(block: Buffer, table: NodeTable): TaggedNode[] {
  const data = PrimitiveBlock.read(new Pbf(block)), found: TaggedNode[] = [], scale = (data.granularity || 100) / 100;
  const text = (i: number) => data.stringtable.s[i].toString('utf8');
  for (const { dense, nodes } of data.primitivegroup) {
    if (nodes?.length) throw new Error('Only files with dense nodes can be read');
    if (!dense) continue;
    const { id: ids, lat: lats, lon: lons, keys_vals: tags } = dense;
    for (let i = 0, k = 0, id = 0, lat = 0, lon = 0; i < ids.length; i++) {
      id += ids[i]; lat += lats[i]; lon += lons[i];
      const x = Math.round(lon * scale + data.lon_offset / 100), y = Math.round(lat * scale + data.lat_offset / 100), noted = table.place(id, x, y);
      if (tags.length === 0) continue;
      if (tags[k] !== 0) {
        const t: Tags = {};
        for (; tags[k] !== 0; k += 2) t[text(tags[k])] = text(tags[k + 1]);
        if ((noted && (t.highway || thingAt(t) || isDoor(t))) || isAddress(t) || isNamed(t)) found.push({ id, lon: x / 1e7, lat: y / 1e7, tags: t });
      }
      k++;
    }
  }
  return found;
}

type Task = { spans: Span[]; nodes?: SharedNodes };
if (!isMainThread) {
  const file = openSync(workerData.path, 'r');
  parentPort!.on('message', ({ spans, nodes }: Task) => {
    const table = nodes && new NodeTable(nodes);
    parentPort!.postMessage(spans.map((s) => (table ? placeNodes(unpack(file, s), table) : linesOf(unpack(file, s)))));
  });
}

export class OsmReader {
  private readonly nodeBlocks: Span[];
  private readonly otherBlocks: Span[];
  private readonly workers: Worker[];
  constructor(path: string) {
    const all = blocks(path), file = openSync(path, 'r');
    // The first block without nodes.
    let lo = 0, hi = all.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((parse(unpack(file, all[mid]), { withTags: false }) as any[])[0].type === 'node') lo = mid + 1; else hi = mid; }
    closeSync(file);
    this.nodeBlocks = all.slice(0, lo); this.otherBlocks = all.slice(lo);
    this.workers = Array.from({ length: Number(process.env.READERS) || Math.min(8, availableParallelism()) }, () => new Worker(new URL(import.meta.url), { workerData: { path } }));
  }
  /** Has the workers go through the blocks, a few at a time, and gives the answers in the order of the file. */
  private async *each<T>(spans: Span[], nodes?: SharedNodes): AsyncGenerator<T> {
    const FEW = 8, jobs: Span[][] = [], answers: Promise<T[]>[] = [], done: ((v: T[]) => void)[] = [];
    for (let i = 0; i < spans.length; i += FEW) { jobs.push(spans.slice(i, i + FEW)); answers.push(new Promise((r) => done.push(r))); }
    let next = 0;
    let failed!: (e: Error) => void;
    const failure = new Promise<never>((_, no) => { failed = no; });
    failure.catch(() => {});
    for (const w of this.workers) {
      const go = () => {
        if (next === jobs.length) return;
        const job = next++;
        w.once('message', (list: T[]) => { done[job](list); go(); });
        w.postMessage({ spans: jobs[job], nodes } satisfies Task);
      };
      w.once('error', failed);
      go();
    }
    for (let i = 0; i < answers.length; i++) { yield* await Promise.race([answers[i], failure]); delete answers[i]; }
    for (const w of this.workers) w.off('error', failed);
  }
  /** Ways come before relations, both in order of id. */
  lines(): AsyncGenerator<Lines> { return this.each(this.otherBlocks); }
  /** After all nodes that matter are noted. */
  nodes(table: NodeTable): AsyncGenerator<TaggedNode[]> { return this.each(this.nodeBlocks, table.shared); }
  async close() { await Promise.all(this.workers.map((w) => w.terminate())); }
}
