/** Reading parts of the installed map files, so that only what is needed is ever in memory. */

/** Gives the bytes from one position up to another. */
export interface Source { read(from: number, to: number): Uint8Array }

export const bufferSource = (bytes: Uint8Array): Source => ({ read: (from, to) => bytes.subarray(from, to) });

export const align = (n: number) => Math.ceil(n / 8) * 8;
type Numbers = Int8Array | Uint8Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;
const TYPES = { Int8Array, Uint8Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array };
type TypeName = keyof typeof TYPES;
const typeName = (a: Numbers) => a.constructor.name as TypeName;

type Table = Record<string, [type: TypeName, offset: number, length: number]>;

/** A file of named lists of numbers: a short header, then the lists. The parts are to be written one after the other. */
export function encodeSections(info: unknown, lists: Record<string, Numbers | Uint8Array[]>): Uint8Array[] {
  const table: Table = {}, parts: Uint8Array[] = [];
  let offset = 0;
  const add = (b: Uint8Array) => { parts.push(b); offset += b.length; };
  for (const [name, list] of Object.entries(lists)) {
    const start = offset;
    if (Array.isArray(list)) list.forEach(add); else add(new Uint8Array(list.buffer, list.byteOffset, list.byteLength));
    table[name] = [Array.isArray(list) ? 'Uint8Array' : typeName(list), start, Array.isArray(list) ? offset - start : list.length];
    if (offset % 8) add(new Uint8Array(align(offset) - offset));
  }
  const head = new TextEncoder().encode(JSON.stringify({ info, table })), first = new Uint8Array(align(4 + head.length));
  new DataView(first.buffer).setUint32(0, head.length, true);
  first.set(head, 4);
  return [first, ...parts];
}

/** Single numbers are read in pages of this many. The ones used last, of all files together, are kept up to this many bytes. */
const PAGE = 4096, KEEP = 16e6;
const pages = new Map<string, Numbers>();
let kept = 0, files = 0;
function keep(key: string, page: Numbers) {
  pages.set(key, page);
  kept += page.byteLength;
  for (const [k, p] of pages) { if (kept <= KEEP) break; pages.delete(k); kept -= p.byteLength; }
}

export class Sections<Info = unknown> {
  readonly info: Info;
  private readonly source: Source;
  private readonly table: Table;
  private readonly start: number;
  private readonly id = files++;
  private readonly whole = new Map<string, Numbers>();
  // The page used last, which is mostly the one needed next.
  private lastName = '';
  private lastPage = -1;
  private last: Numbers | null = null;

  constructor(source: Source) {
    const first = source.read(0, 4), length = new DataView(first.buffer, first.byteOffset).getUint32(0, true);
    const head: { info: Info; table: Table } = JSON.parse(new TextDecoder().decode(source.read(4, 4 + length)));
    this.source = source; this.info = head.info; this.table = head.table; this.start = align(4 + length);
  }

  length(name: string): number { return this.table[name]?.[2] ?? 0; }
  /** Part of a list, read straight from the file. */
  part(name: string, from: number, to: number): Numbers {
    if (!this.table[name]) return new Uint8Array(0);
    const [type, offset] = this.table[name], Type = TYPES[type], at = this.start + offset, size = Type.BYTES_PER_ELEMENT;
    const bytes = this.source.read(at + from * size, at + to * size);
    // A view needs its numbers to begin at a multiple of their size.
    return bytes.byteOffset % size === 0 ? new Type(bytes.buffer as ArrayBuffer, bytes.byteOffset, to - from) : new Type(bytes.slice().buffer);
  }
  /** A whole list, kept from then on. Only for short ones. */
  all(name: string): Numbers {
    let list = this.whole.get(name);
    if (!list) this.whole.set(name, list = this.part(name, 0, this.length(name)));
    return list;
  }
  /** One number. Cheap when the ones asked for are close together. */
  get(name: string, i: number): number {
    const page = Math.floor(i / PAGE);
    if (page !== this.lastPage || name !== this.lastName) {
      const key = `${this.id} ${name}${page}`;
      let p = pages.get(key);
      if (p) { pages.delete(key); pages.set(key, p); } // back in as the latest
      else keep(key, p = this.part(name, page * PAGE, Math.min(this.length(name), (page + 1) * PAGE)));
      this.last = p; this.lastPage = page; this.lastName = name;
    }
    return this.last![i % PAGE];
  }
  /** A few numbers in a row, or bytes, through the pages. */
  few(name: string, from: number, to: number): Uint8Array {
    if (to - from > PAGE / 4) return this.part(name, from, to) as Uint8Array;
    const out = new Uint8Array(to - from);
    for (let i = from; i < to; i++) out[i - from] = this.get(name, i);
    return out;
  }
}

const decoder = new TextDecoder();
/** Texts in one list of bytes: text i runs from starts[i] to starts[i + 1]. */
export function packTexts(list: string[]): [starts: Uint32Array, bytes: Uint8Array] {
  const encoder = new TextEncoder(), encoded = list.map((t) => encoder.encode(t)), starts = new Uint32Array(list.length + 1);
  encoded.forEach((b, i) => { starts[i + 1] = starts[i] + b.length; });
  const bytes = new Uint8Array(starts[list.length]);
  encoded.forEach((b, i) => bytes.set(b, starts[i]));
  return [starts, bytes];
}
export const textAt = (s: Sections, name: string, i: number) => decoder.decode(s.few(`${name}Text`, s.get(`${name}Start`, i), s.get(`${name}Start`, i + 1)));

/** Lists which things have each word. The words are in alphabetical order, so those beginning alike are next to each other. */
export function packWords(name: string, things: Iterable<Map<string, number>>): Record<string, Numbers> {
  // By word: the things that have it, each as the step from the one before times 8, plus three bits about it.
  const lists = new Map<string, { last: number; bytes: number[] }>();
  let id = 0;
  for (const words of things) {
    for (const [word, bits] of words) {
      let list = lists.get(word);
      if (!list) lists.set(word, list = { last: 0, bytes: [] });
      let v = (id - list.last) * 8 + bits;
      list.last = id;
      for (; v > 127; v = Math.floor(v / 128)) list.bytes.push((v % 128) + 128);
      list.bytes.push(v);
    }
    id++;
  }
  const order = [...lists.keys()].sort((a, b) => (a < b ? -1 : 1)), [starts, text] = packTexts(order), at = new Uint32Array(order.length + 1);
  order.forEach((w, i) => { at[i + 1] = at[i] + lists.get(w)!.bytes.length; });
  const bytes = new Uint8Array(at[order.length]);
  order.forEach((w, i) => bytes.set(lists.get(w)!.bytes, at[i]));
  return { [`${name}Start`]: starts, [`${name}Text`]: text, [`${name}At`]: at, [`${name}Has`]: bytes };
}
/** Goes through everything that has the word, or if `unfinished` a word beginning with it. `exact` tells whether it is the very word. */
export function eachWith(s: Sections, name: string, word: string, unfinished: boolean, act: (id: number, bits: number, exact: boolean) => void) {
  const found = wordsLike(s, name, word, unfinished);
  if (found) eachIn(s, name, found, act);
}
/** Where in the list of words those are, and how many bytes long the lists of who has them. Null if there are none. */
export interface Found { begin: number; end: number; exact: boolean; bytes: number }
export function wordsLike(s: Sections, name: string, word: string, unfinished: boolean): Found | null {
  const first = (w: string) => {
    let lo = 0, hi = s.length(`${name}Start`) - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (textAt(s, name, mid) < w) lo = mid + 1; else hi = mid; }
    return lo;
  };
  if (s.length(`${name}Start`) < 2) return null;
  const begin = first(word), exact = begin < s.length(`${name}Start`) - 1 && textAt(s, name, begin) === word, end = unfinished ? first(`${word}\uffff`) : begin + (exact ? 1 : 0);
  return begin === end ? null : { begin, end, exact, bytes: s.get(`${name}At`, end) - s.get(`${name}At`, begin) };
}
export function eachIn(s: Sections, name: string, { begin, end, exact }: Found, act: (id: number, bits: number, exact: boolean) => void) {
  const at = s.part(`${name}At`, begin, end + 1), bytes = s.part(`${name}Has`, at[0], at[end - begin]);
  for (let w = begin, i = 0; w < end; w++) {
    for (let id = 0, stop = at[w + 1 - begin] - at[0]; i < stop;) {
      let v = 0, scale = 1;
      while (bytes[i] > 127) { v += (bytes[i++] - 128) * scale; scale *= 128; }
      v += bytes[i++] * scale;
      id += Math.floor(v / 8);
      act(id, v % 8, exact && w === begin);
    }
  }
}
/** The word most like one that is not there: the fewest letters off, and then the one most things have. Its first letter has to be right. */
export function closestWord(s: Sections, name: string, word: string, unfinished: boolean): string | null {
  const allowed = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
  if (allowed === 0 || /\d/.test(word) || s.length(`${name}Start`) < 2) return null;
  // Words are in alphabetical order, so those with this letter are together.
  const range = wordsLike(s, name, word[0], true);
  if (!range) return null;
  const starts = s.part(`${name}Start`, range.begin, range.end + 1), at = s.part(`${name}At`, range.begin, range.end + 1), text = decoder.decode(s.part(`${name}Text`, starts[0], starts[range.end - range.begin]));
  // All words are plain letters and digits, so a byte is a letter.
  let best: string | null = null, least = allowed + 1, most = 0;
  for (let i = 0; i < range.end - range.begin; i++) {
    const from = starts[i] - starts[0], length = starts[i + 1] - starts[i];
    if (length < word.length - allowed || (!unfinished && length > word.length + allowed)) continue;
    const w = text.slice(from, from + length), off = lettersOff(word, w, unfinished, least), has = at[i + 1] - at[i];
    if (off < least || (off === least && off <= allowed && has > most)) { best = w; least = off; most = has; }
  }
  return best;
}
/** How many letters are wrong, missing, too many or swapped. `unfinished` lets the second word go on. Not exact above `most`. */
export function lettersOff(a: string, b: string, unfinished = false, most = Infinity): number {
  let before: number[] = [], row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
      least = Math.min(least, next[j]);
    }
    if (least > most) return least;
    before = row;
    row = next;
  }
  return unfinished ? Math.min(...row) : row[b.length];
}
