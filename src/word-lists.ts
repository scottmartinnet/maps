/**
 * Which places have each word, arranged so that a search reads only what is close. Places that are near each other have numbers
 * near each other, and a long list is cut into chunks that each tell what area they cover and how well known the places in them are.
 */
import { E7 } from './graph.ts';
import { type Sections, packTexts, textAt } from './source.ts';

/** Places in a chunk. */
const CHUNK = 128;
export interface Spot { lon: number; lat: number; fame: number; brand: number }

/** `things` are in order of their numbers: the words of each, with three bits about it. */
export function packLists(name: string, things: Map<string, number>[], spots: Spot[]) {
  const lists = new Map<string, number[]>();
  things.forEach((words, id) => { for (const [word, bits] of words) { const l = lists.get(word); if (l) l.push(id, bits); else lists.set(word, [id, bits]); } });
  const order = [...lists.keys()].sort((a, b) => (a < b ? -1 : 1)), [starts, text] = packTexts(order);
  const at = new Uint32Array(order.length + 1), bytes: number[][] = [], long: number[] = [], first: number[] = [], chunkId: number[] = [], chunkAt: number[] = [], box: number[] = [], top: number[] = [];
  let size = 0;
  order.forEach((word, w) => {
    const list = lists.get(word)!, cut = list.length > CHUNK * 2, out: number[] = [];
    at[w] = size;
    if (cut) { long.push(w); first.push(chunkId.length); }
    for (let from = 0; from < list.length; from += CHUNK * 2) {
      const end = cut ? Math.min(list.length, from + CHUNK * 2) : list.length;
      let last = cut ? list[from] : 0;
      if (cut) {
        chunkId.push(last); chunkAt.push(size + out.length);
        const b = [Infinity, Infinity, -Infinity, -Infinity];
        let fame = 0, brand = 0;
        for (let i = from; i < end; i += 2) {
          const p = spots[list[i]];
          b[0] = Math.min(b[0], p.lon); b[1] = Math.min(b[1], p.lat); b[2] = Math.max(b[2], p.lon); b[3] = Math.max(b[3], p.lat);
          fame = Math.max(fame, p.fame); brand = Math.max(brand, p.brand);
        }
        box.push(...b.map((v) => Math.round(v * E7)));
        top.push(Math.ceil(fame * 100), Math.ceil(brand * 100));
      }
      for (let i = from; i < end; i += 2) {
        let v = (list[i] - last) * 8 + list[i + 1];
        last = list[i];
        for (; v > 127; v = Math.floor(v / 128)) out.push((v % 128) + 128);
        out.push(v);
      }
    }
    bytes.push(out);
    size += out.length;
  });
  at[order.length] = size;
  first.push(chunkId.length);
  const has = new Uint8Array(size);
  bytes.forEach((b, w) => has.set(b, at[w]));
  return {
    [`${name}Start`]: starts, [`${name}Text`]: text, [`${name}At`]: at, [`${name}Has`]: has,
    /** The words with more than one chunk, and where theirs begin. */
    [`${name}Long`]: Uint32Array.from(long), [`${name}First`]: Uint32Array.from(first),
    [`${name}ChunkId`]: Uint32Array.from(chunkId), [`${name}ChunkAt`]: Uint32Array.from(chunkAt), [`${name}Box`]: Int32Array.from(box), [`${name}Top`]: Uint8Array.from(top),
  };
}

/** Everything that has a word, or one beginning with it. */
export interface Found { begin: number; end: number; exact: boolean; bytes: number }
/** Part of one word's list. Without a box it can be anywhere. */
export interface Chunk { from: number; to: number; id: number; exact: boolean; box?: [west: number, south: number, east: number, north: number]; fame: number; brand: number }

export class WordLists {
  private readonly s: Sections;
  private readonly name: string;
  constructor(s: Sections, name: string) { this.s = s; this.name = name; }
  /** A few numbers in a row. */
  private some(list: string, from: number, to: number): ArrayLike<number> {
    const name = this.name + list;
    return to - from > 1000 ? this.s.part(name, from, to) : Array.from({ length: to - from }, (_, i) => this.s.get(name, from + i));
  }
  private first(w: string): number {
    let lo = 0, hi = this.s.length(`${this.name}Start`) - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (textAt(this.s, this.name, mid) < w) lo = mid + 1; else hi = mid; }
    return lo;
  }
  /** `unfinished` also finds the words that begin with it. Null if there are none. */
  find(word: string, unfinished = false): Found | null {
    const count = this.s.length(`${this.name}Start`) - 1;
    if (count < 1) return null;
    const begin = this.first(word), exact = begin < count && textAt(this.s, this.name, begin) === word, end = unfinished ? this.first(`${word}\uffff`) : begin + (exact ? 1 : 0);
    return begin === end ? null : { begin, end, exact, bytes: this.s.get(`${this.name}At`, end) - this.s.get(`${this.name}At`, begin) };
  }
  /** The lists of what was found. Words that few places have are next to each other, so they come as one piece with several lists. */
  split({ begin, end, exact }: Found): { short: { at: ArrayLike<number>; exact: boolean }[]; long: Chunk[][] } {
    const { s, name } = this, at = this.some('At', begin, end + 1), all = s.all(`${name}Long`), short: { at: ArrayLike<number>; exact: boolean }[] = [], long: Chunk[][] = [];
    let k = 0;
    for (let hi = all.length; k < hi;) { const mid = (k + hi) >> 1; if (all[mid] < begin) k = mid + 1; else hi = mid; }
    let from = begin;
    const flush = (to: number) => { for (let w = from; w < to;) { const n = exact && w === begin ? w + 1 : to; short.push({ at: Array.prototype.slice.call(at, w - begin, n - begin + 1), exact: exact && w === begin }); w = n; } };
    for (; k < all.length && all[k] < end; k++) {
      const w = all[k], a = s.get(`${name}First`, k), b = s.get(`${name}First`, k + 1);
      flush(w);
      from = w + 1;
      const ids = this.some('ChunkId', a, b), ats = this.some('ChunkAt', a, b), boxes = this.some('Box', a * 4, b * 4), tops = this.some('Top', a * 2, b * 2);
      long.push(Array.from({ length: b - a }, (_, i) => ({
        from: ats[i], to: i + 1 < b - a ? ats[i + 1] : at[w + 1 - begin], id: ids[i], exact: exact && w === begin, fame: tops[i * 2] / 100, brand: tops[i * 2 + 1] / 100,
        box: [boxes[i * 4] / E7, boxes[i * 4 + 1] / E7, boxes[i * 4 + 2] / E7, boxes[i * 4 + 3] / E7],
      })));
    }
    flush(end);
    return { short: short.filter((x) => x.at.length > 1), long };
  }
  /** Goes through a chunk. */
  each({ from, to, id, exact }: Pick<Chunk, 'from' | 'to' | 'id' | 'exact'>, act: (id: number, bits: number, exact: boolean) => void) { this.decode(this.s.few(`${this.name}Has`, from, to), 0, to - from, id, exact, act); }
  eachShort({ at, exact }: { at: ArrayLike<number>; exact: boolean }, act: (id: number, bits: number, exact: boolean) => void) {
    const bytes = this.s.few(`${this.name}Has`, at[0], at[at.length - 1]);
    for (let w = 0; w < at.length - 1; w++) this.decode(bytes, at[w] - at[0], at[w + 1] - at[0], 0, exact, act);
  }
  private decode(bytes: ArrayLike<number>, i: number, stop: number, id: number, exact: boolean, act: (id: number, bits: number, exact: boolean) => void) {
    while (i < stop) {
      let v = 0, scale = 1;
      while (bytes[i] > 127) { v += (bytes[i++] - 128) * scale; scale *= 128; }
      v += bytes[i++] * scale;
      id += Math.floor(v / 8);
      act(id, v % 8, exact);
    }
  }
  /** Everything at once, for short lists. */
  all(found: Found, act: (id: number, bits: number, exact: boolean) => void) { const { short, long } = this.split(found); short.forEach((x) => this.eachShort(x, act)); long.flat().forEach((c) => this.each(c, act)); }
}

/** Tells how a place has what was found, reading only the chunks that are asked about. `better` picks one of two ways. */
export class Lookup {
  private readonly lists: WordLists;
  private readonly known = new Map<number, number>();
  private readonly long: { ids: number[]; chunks: Chunk[]; read: Uint8Array }[];
  private readonly note: (id: number, bits: number, exact: boolean) => void;
  constructor(lists: WordLists, found: Found, mark: (bits: number, exact: boolean) => number, better: (a: number, b: number) => boolean) {
    this.lists = lists;
    this.note = (id, bits, exact) => { const m = mark(bits, exact), old = this.known.get(id); if (m !== 0 && (old === undefined || better(m, old))) this.known.set(id, m); };
    const { short, long } = lists.split(found);
    short.forEach((x) => lists.eachShort(x, this.note));
    this.long = long.map((chunks) => ({ ids: chunks.map((c) => c.id), chunks, read: new Uint8Array(chunks.length) }));
  }
  /** 0 if it does not have it. */
  get(id: number): number {
    for (const { ids, chunks, read } of this.long) {
      let lo = 0, hi = ids.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (ids[mid] <= id) lo = mid + 1; else hi = mid; }
      if (lo > 0 && !read[lo - 1]) { read[lo - 1] = 1; this.lists.each(chunks[lo - 1], this.note); }
    }
    return this.known.get(id) ?? 0;
  }
}
