import type { OsmNode, Tags } from './graph-builder.ts';

export interface SharedNodes { slots: SharedArrayBuffer; lon: SharedArrayBuffer; lat: SharedArrayBuffer }
/**
 * Positions of OpenStreetMap nodes by id. A state needs tens of millions, more than a Map can hold.
 * First note the ids that matter, then set their positions.
 */
export class NodeTable {
  private noted = new Growing(Float64Array);
  private slots!: Float64Array;
  private lon!: Int32Array;
  private lat!: Int32Array;
  private mask!: number;
  private readonly tags = new Map<number, Tags>();

  constructor(shared: SharedNodes = { slots: new SharedArrayBuffer(8), lon: new SharedArrayBuffer(4), lat: new SharedArrayBuffer(4) }) { this.use(shared); }
  private use({ slots, lon, lat }: SharedNodes) {
    this.slots = new Float64Array(slots); this.lon = new Int32Array(lon); this.lat = new Int32Array(lat);
    this.mask = this.slots.length - 1;
  }
  /** For other workers to set positions in the same table. */
  get shared(): SharedNodes { return { slots: this.slots.buffer as SharedArrayBuffer, lon: this.lon.buffer as SharedArrayBuffer, lat: this.lat.buffer as SharedArrayBuffer }; }

  note(id: number) { this.noted.push(id); }
  /** Call when all ids are noted. */
  seal() {
    const ids = this.noted.data.subarray(0, this.noted.length).sort();
    let unique = 0;
    for (let i = 0; i < ids.length; i++) if (i === 0 || ids[i] !== ids[i - 1]) ids[unique++] = ids[i];
    let size = 1024;
    while (size < unique * 1.5) size *= 2;
    this.use({ slots: new SharedArrayBuffer(size * 8), lon: new SharedArrayBuffer(size * 4), lat: new SharedArrayBuffer(size * 4) });
    this.lon.fill(NONE);
    for (let i = 0; i < unique; i++) this.slots[this.find(ids[i])] = ids[i];
    this.noted = new Growing(Float64Array);
  }
  /** Number of slots. Other tables about nodes can be kept by slot. */
  get size() { return this.slots.length; }
  slot(id: number): number { return this.find(id); }
  private find(id: number): number {
    // Mixes all bits, since neighboring ids are common.
    let i = Math.imul(id | 0, 0x9e3779b1) ^ Math.floor(id / 4294967296);
    i = Math.imul(i ^ (i >>> 15), 0x85ebca6b);
    i = (i ^ (i >>> 13)) & this.mask;
    while (this.slots[i] !== 0 && this.slots[i] !== id) i = (i + 1) & this.mask;
    return i;
  }
  set(id: number, node: OsmNode) {
    if (this.place(id, Math.round(node.lon * 1e7), Math.round(node.lat * 1e7)) && node.tags) this.tag(id, node.tags);
  }
  /** Sets a position, in 1/1e7 degrees. False if the node was not noted. */
  place(id: number, lon: number, lat: number): boolean {
    const i = this.find(id);
    if (this.slots[i] !== id) return false;
    this.lon[i] = lon;
    this.lat[i] = lat;
    return true;
  }
  /** Lets go of the memory. */
  clear() { this.use({ slots: new SharedArrayBuffer(8), lon: new SharedArrayBuffer(4), lat: new SharedArrayBuffer(4) }); this.tags.clear(); }
  tagsOf(id: number): Tags | undefined { return this.tags.get(id); }
  tag(id: number, tags: Tags) { this.tags.set(id, tags); }
  has(id: number): boolean {
    const i = this.find(id);
    return this.slots[i] === id && this.lon[i] !== NONE;
  }
  get(id: number): OsmNode | undefined {
    const i = this.find(id);
    if (this.slots[i] !== id || this.lon[i] === NONE) return undefined;
    return { lon: this.lon[i] / 1e7, lat: this.lat[i] / 1e7, tags: this.tags.get(id) };
  }
}
const NONE = -2147483648;

/** A typed array that grows as values are added. */
export class Growing<T extends Int16Array | Int32Array | Uint32Array | Float64Array> {
  data: T;
  length = 0;
  private readonly Type: new (length: number) => T;
  constructor(Type: new (length: number) => T) { this.Type = Type; this.data = new Type(1 << 16); }
  push(value: number) {
    if (this.length === this.data.length) {
      const bigger = new this.Type(this.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = value;
  }
  /** Lets go of the memory. */
  clear() { this.data = new this.Type(0); this.length = 0; }
  done(): T { return this.data.slice(0, this.length) as T; }
}
