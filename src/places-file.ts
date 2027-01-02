/** The list of addresses and places, arranged so that a search reads only what it needs. */
import { E6, E7, metersBetween } from './graph.ts';
import { category } from './categories.ts';
import { Sections, type Source, encodeSections, packTexts, textAt } from './source.ts';
import { cutUnit, hasType, listedBy, partsOf, streetWords } from './street-query.ts';
import { packLists } from './word-lists.ts';
import { indexWords } from './words.ts';

export interface NamedPlace {
  name: string; address: string;
  /** Neighborhood and city, as far as known. */
  area: string; city: string;
  /** Other names, separated by semicolons. */
  aliases: string;
  operator: string;
  /** How well known it is, from 0 to 1. Below 0 for what is seldom looked for, or comes from a less certain source. */
  fame: number;
  /** How well known the brand is that it belongs to, from 0 to 1. */
  brand: number;
  /** Such as "Coffee shop", and more words for it. */
  kind: string; also: string;
  phone: string; website: string;
  /** In OpenStreetMap's notation, such as "Mo-Fr 09:00-17:00". */
  hours: string;
  lon: number; lat: number;
  /** The edge of a park, city and so on, as closed rings. */
  outline?: [lon: number, lat: number][][];
  /** The entrance, if it is on the map. */
  door?: [lon: number, lat: number];
}
/** `state` is its code, such as "TX". `box` is what the places are in. */
export interface PlacesInfo { state: string; box: [west: number, south: number, east: number, north: number] }
export interface Street { name: string; city: string; list: [number: string, lon: number, lat: number][] }
/** Where addresses with a postal code are. */
export type PostalCode = [code: string, at: { lon: number; lat: number; city: string }[]];
/** What counts as a town, and what is only a part of one. */
export const TOWNS = new Set(['City', 'Town', 'Village']), SETTLED = new Set([...TOWNS, 'Hamlet', 'Suburb', 'Neighbourhood', 'Neighborhood', 'Quarter', 'Borough']);

/** Texts kept for each place, in this order, with a separator between them. */
const FIELDS = ['name', 'address', 'area', 'city', 'kind', 'phone', 'website', 'hours'] as const;
const SEPARATOR = '\0';
/** Where a place has a word, which is noted next to it in three bits. */
export const WORD = {
  address: 0,
  /** In the name, or the first word of it, or a hyphenated name written as one word. */
  name: 1, first: 3, joined: 7,
  /** Not in the name, but a word for its kind. Or both, such as the last word of "Newark Airport". */
  kind: 2, nameAndKind: 5,
  /** In another name it has, or all of one, such as "JFK". */
  alias: 4, wholeAlias: 6,
};
/** Places at least this well known are found from anywhere. */
export const FAMOUS = 0.3;
/** Comes before the first letters of a name where those are listed. */
export const LETTERS = '*';
const ARTICLES = new Set(['the', 'a']);

/** Addresses are also listed by cells of this many degrees, and places by blocks of this many. */
const ADDRESS_CELL = 0.01, BLOCK = 128;
/** A word that fewer places have may be a misspelled one. In a small state it takes less. */
const commonIn = (places: number) => Math.min(8, 1 + Math.floor(places / 2000));
const cellOf = (lon: number, lat: number, size: number) => [Math.floor((lon + 180) / size), Math.floor((lat + 90) / size)];
const cellKey = (x: number, y: number) => y * 40000 + x;
const keyOf = (p: { lon: number; lat: number }, size: number) => { const [x, y] = cellOf(p.lon, p.lat, size); return cellKey(x, y); };
const middle = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
/** How far along a line that winds through the whole map, so that what is close on the line is close on the map. */
function along({ lon, lat }: { lon: number; lat: number }): number {
  let x = Math.floor(((lon + 180) / 360) * 2 ** 18), y = Math.floor(((lat + 90) / 180) * 2 ** 18), d = 0;
  for (let s = 2 ** 17; s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0, ry = y & s ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) { if (rx === 1) { x = 2 ** 18 - 1 - x; y = 2 ** 18 - 1 - y; } [x, y] = [y, x]; }
  }
  return d;
}

interface Numbered { number: string; lon: number; lat: number; /** Only known from a place that is there. */ borrowed: boolean }
/** One record for each street of a town, however its name is written, with the addresses of the places along it added. */
function joinStreets(streets: Street[], named: NamedPlace[]) {
  interface Joined { key: string; by: string; city: string; names: Map<string, number>; list: Numbered[]; byNumber?: Map<string, Numbered[]> }
  /** By name and town, and by name alone. */
  const all = new Map<string, Joined>(), inAnyTown = new Map<string, Joined[]>(), plain = new Map<string, { words: string[]; key: string } | null>();
  const keyOfStreet = (name: string) => {
    let k = plain.get(name);
    if (k === undefined) {
      const words = streetWords(cutUnit(name).rest), p = partsOf(words);
      plain.set(name, k = p.name.length === 0 ? null : { words, key: [p.name.join(' '), p.type, p.before, p.after].join('|') });
    }
    return k;
  };
  const put = (name: string, city: string, a: Numbered) => {
    const k = keyOfStreet(name);
    if (!k) return;
    const id = `${k.key}|${city}`, others = inAnyTown.get(k.key);
    // Towns are not always told the same way, so the address may be there under another one.
    if (a.borrowed && others?.some((o) => (o.byNumber ??= Map.groupBy(o.list, (x) => x.number)).get(a.number)?.some((x) => metersBetween(x.lon, x.lat, a.lon, a.lat) < 500))) return;
    let street = all.get(id);
    if (!street) {
      all.set(id, street = { key: id, by: listedBy(partsOf(k.words).name), city, names: new Map(), list: [] });
      if (others) others.push(street); else inAnyTown.set(k.key, [street]);
    }
    street.names.set(name, (street.names.get(name) ?? 0) + (a.borrowed ? 0.01 : 1));
    street.list.push(a);
    if (street.byNumber) { const same = street.byNumber.get(a.number); if (same) same.push(a); else street.byNumber.set(a.number, [a]); }
  };
  for (const s of streets) for (const [number, lon, lat] of s.list) put(s.name, s.city, { number: cutUnit(number).rest.toUpperCase() || number, lon, lat, borrowed: false });
  const real = new Set(inAnyTown.keys());
  for (const p of named) {
    if (!/^\d/.test(p.address)) continue;
    const m = cutUnit(p.address.split(',')[0]).rest.match(/^(\d+(?:-\d+)?[a-z]?)\s+(.+)$/i), k = m && keyOfStreet(m[2]);
    // What does not look like a street has to be known as one.
    if (m && k && k.words.length < 7 && (real.has(k.key) || hasType(k.words))) put(m[2], p.city, { number: m[1].toUpperCase(), lon: p.lon, lat: p.lat, borrowed: true });
  }
  return [...all.values()].sort((a, b) => (a.key < b.key ? -1 : 1)).map(({ names, byNumber: _, ...s }) => ({ ...s, name: cutUnit([...names].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0]).rest }));
}

/** The parts of the file, to be written one after the other. */
export function encodePlaces(streets: Street[], named: NamedPlace[], state = '', codes: PostalCode[] = []): Uint8Array[] {
  const e7 = (v: number) => Math.round(v * E7);
  /** The different cells in rising order, and where the things in each begin. */
  const cells = (keys: number[]): [Int32Array, Uint32Array] => {
    const starts = keys.flatMap((k, i) => (k === keys[i - 1] ? [] : [i]));
    return [Int32Array.from(starts, (i) => keys[i]), Uint32Array.from([...starts, keys.length])];
  };

  const places = named.map((p) => { const c = category(p.kind, p.name); return { p: { ...p, kind: c.name, also: `${p.also} ${c.words}` }, key: along(p) }; }).sort((a, b) => a.key - b.key).map((x) => x.p);
  const blocks = Array.from({ length: Math.ceil(places.length / BLOCK) }, (_, b) => {
    const some = places.slice(b * BLOCK, (b + 1) * BLOCK), lon = some.map((p) => p.lon), lat = some.map((p) => p.lat);
    return [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)].map(e7);
  });
  /** The words of a name, without "the". A hyphenated one has its parts first, and is then one word again. */
  const nameWords = (name: string) => { const all = indexWords(name), rest = all.filter((w) => !ARTICLES.has(w)); return rest.length > 0 ? rest : all; };
  const hyphens = (name: string) => new Set(name.split(/\s+/).filter((w) => w.includes('-')).flatMap((w) => indexWords(w).slice(-1)));
  const placeWords = places.map((p) => {
    const found = new Map<string, number>();
    // Who runs it is not another name for it.
    for (const w of indexWords(`${p.address} ${p.area} ${p.city} ${p.operator}`)) found.set(w, WORD.address);
    const kinds = new Set(indexWords(`${p.kind} ${p.also}`));
    for (const w of kinds) found.set(w, WORD.kind);
    for (const n of p.aliases.split(';').filter(Boolean)) {
      const all = nameWords(n), whole = nameWords(n.replaceAll('-', '')).length === 1 ? all.at(-1) : '';
      for (const w of all) if (found.get(w) !== WORD.wholeAlias) found.set(w, w === whole ? WORD.wholeAlias : WORD.alias);
    }
    // The name last, since it says the most.
    const joined = hyphens(p.name), all = nameWords(p.name);
    for (const w of all) found.set(w, joined.has(w) ? WORD.joined : w === all[0] ? WORD.first : kinds.has(w) ? WORD.nameAndKind : WORD.name);
    // For a letter or two, which begin too many words to go through each.
    for (const n of [1, 2]) if (all[0]?.length >= n) found.set(LETTERS + all[0].slice(0, n), WORD.first);
    return found;
  });
  // The words to correct a misspelled one to.
  const counts = new Map<string, number>();
  for (const found of placeWords) for (const w of found.keys()) if (/^[a-z]{3,}$/.test(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  const common = [...counts].filter(([, n]) => n >= commonIn(places.length)).sort((a, b) => b[1] - a[1]), [commonStart, commonText] = packTexts([common.map(([w]) => w).join(' ')]);
  // An outline is a list of rings, each as how many points it has and then the points, in 1/E6 degrees.
  const rings: number[] = [];
  const texts = places.map((p) => {
    const from = rings.length;
    for (const ring of p.outline ?? []) { rings.push(ring.length); for (const [x, y] of ring) rings.push(Math.round(x * E6), Math.round(y * E6)); }
    const rest = [...(rings.length > from ? [from, rings.length] : ['', '']), ...(p.door ?? []).map((x) => x.toFixed(6))];
    return [...FIELDS.map((f) => p[f]), ...(rest.some((x) => x !== '') ? rest : [])].join(SEPARATOR);
  });
  const [placeStart, placeText] = packTexts(texts);

  // Streets of the same name are next to each other, and the addresses of each are in order, with the ones that are not plain numbers first.
  const sorted = joinStreets(streets, named), odd: string[] = [], oddIndex = new Map<string, number>();
  const numberOf = (t: string) => {
    if (/^[1-9]\d{0,8}$/.test(t)) return +t;
    let i = oddIndex.get(t);
    if (i === undefined) oddIndex.set(t, i = odd.push(t) - 1);
    return -1 - i;
  };
  const [streetStart, streetText] = packTexts(sorted.map((s) => [s.name, s.city].join(SEPARATOR)));
  const firstAddress = new Uint32Array(sorted.length + 1), streetBox: number[] = [], streetLon: number[] = [], streetLat: number[] = [];
  const addresses: (Numbered & { n: number })[] = [];
  sorted.forEach((s, i) => {
    const list = s.list.map((a) => ({ ...a, n: numberOf(a.number) })).sort((a, b) => a.n - b.n)
      // Some are listed twice, as a point and as a building.
      .filter((a, k, all) => k === 0 || all[k - 1].n !== a.n || Math.abs(all[k - 1].lon - a.lon) + Math.abs(all[k - 1].lat - a.lat) > 0.0004), box = [Infinity, Infinity, -Infinity, -Infinity];
    firstAddress[i + 1] = firstAddress[i] + list.length;
    for (const { lon, lat } of list) { box[0] = Math.min(box[0], lon); box[1] = Math.min(box[1], lat); box[2] = Math.max(box[2], lon); box[3] = Math.max(box[3], lat); }
    streetBox.push(...box.map(e7));
    // On the street, and not in the middle of a bend.
    const x = middle(list.map((a) => a.lon)), y = middle(list.map((a) => a.lat));
    const at = list.reduce((a, b) => (Math.hypot(a.lon - x, a.lat - y) <= Math.hypot(b.lon - x, b.lat - y) ? a : b));
    streetLon.push(at.lon); streetLat.push(at.lat);
    for (const a of list) addresses.push(a);
    s.list = [];
  });
  const number = Int32Array.from(addresses, (a) => a.n);
  const [oddStart, oddText] = packTexts(odd);
  const spots = addresses.flatMap(({ lon, lat, borrowed }, i) => (borrowed ? [] : [{ i, lon, lat, key: keyOf({ lon, lat }, ADDRESS_CELL) }])).sort((a, b) => a.key - b.key);
  const [spotCell, spotCellStart] = cells(spots.map((x) => x.key));

  const famous = places.flatMap((p, i) => (p.fame >= FAMOUS ? [i] : [])), whole: PlacesInfo['box'] = [180, 90, -180, -90];
  for (const list of [places, spots]) for (const { lon, lat } of list) { whole[0] = Math.min(whole[0], lon); whole[1] = Math.min(whole[1], lat); whole[2] = Math.max(whole[2], lon); whole[3] = Math.max(whole[3], lat); }
  const towns = Map.groupBy(places.flatMap((p, i) => (SETTLED.has(p.kind) ? [i] : [])), (i) => indexWords(places[i].name).join(' ')), townNames = [...towns.keys()].sort((a, b) => (a < b ? -1 : 1));
  const [townStart, townText] = packTexts(townNames), townFirst = new Uint32Array(townNames.length + 1);
  townNames.forEach((n, i) => { townFirst[i + 1] = townFirst[i] + towns.get(n)!.length; });
  const zips = codes.flatMap(([code, at]) => {
    const lon = middle(at.map((a) => a.lon)), lat = middle(at.map((a) => a.lat)), close = at.filter((a) => metersBetween(a.lon, a.lat, lon, lat) < 30000);
    // Some have the wrong code.
    if (close.length < 2 || close.length < at.length / 2) return [];
    return [{ code: +code, lon, lat, city: [...Map.groupBy(close, (a) => a.city)].sort((a, b) => b[1].length - a[1].length)[0][0] }];
  }).sort((a, b) => a.code - b.code);
  const [zipStart, zipText] = packTexts(zips.map((z) => z.city));
  return encodeSections({ state, box: whole } satisfies PlacesInfo, {
    ...packLists('word', placeWords, places),
    /** Cities, towns and landmarks, which are found from anywhere: which places they are, and their words. */
    famous: Uint32Array.from(famous), ...packLists('famousWord', famous.map((i) => placeWords[i]), famous.map((i) => places[i])),
    /** The most common words, in one text, and how many places have each. */
    commonStart, commonText, commonCount: Uint32Array.from(common, ([, n]) => n),
    /** Towns and parts of towns by their whole name. */
    townStart, townText, townFirst, town: Uint32Array.from(townNames.flatMap((n) => towns.get(n)!)),
    zip: Int32Array.from(zips, (z) => z.code), zipLon: Int32Array.from(zips, (z) => e7(z.lon)), zipLat: Int32Array.from(zips, (z) => e7(z.lat)), zipStart, zipText,
    placeLon: Int32Array.from(places, (p) => e7(p.lon)), placeLat: Int32Array.from(places, (p) => e7(p.lat)), blockBox: Int32Array.from(blocks.flat()),
    /** In hundredths. */
    fame: Int8Array.from(places, (p) => Math.round(p.fame * 100)), brand: Uint8Array.from(places, (p) => Math.round(p.brand * 100)),
    /** How many words the name has, with hyphenated ones as one, and with their parts apart. */
    nameWords: Uint8Array.from(places, (p) => nameWords(p.name.replaceAll('-', '')).length), nameParts: Uint8Array.from(places, (p) => nameWords(p.name.replaceAll('-', ' ')).length),
    placeStart, placeText, rings: Int32Array.from(rings),
    ...packLists('street', sorted.map((s) => new Map([[s.by, 0]])), sorted.map((_, i) => ({ lon: streetLon[i], lat: streetLat[i], fame: 0, brand: 0 }))),
    streetNameStart: streetStart, streetNameText: streetText, streetBox: Int32Array.from(streetBox), streetLon: Int32Array.from(streetLon, e7), streetLat: Int32Array.from(streetLat, e7),
    /** The house number, or for one with letters, -1 minus which of the odd ones it is. */
    number, firstAddress, addressLon: Int32Array.from(addresses, (a) => e7(a.lon)), addressLat: Int32Array.from(addresses, (a) => e7(a.lat)), oddStart, oddText,
    /** The addresses again, by where they are. */
    spotCell, spotCellStart, spotLon: Int32Array.from(spots, (x) => e7(x.lon)), spotLat: Int32Array.from(spots, (x) => e7(x.lat)), spotAddress: Uint32Array.from(spots, (x) => x.i),
  });
}

/** The installed list. Everything is looked up in the file when asked for, with a small part kept in memory. */
export class PlacesFile {
  readonly s: Sections<PlacesInfo>;
  readonly places: number;
  constructor(source: Source) { this.s = new Sections(source); this.places = this.s.length('fame'); }

  texts(place: number): Record<(typeof FIELDS)[number], string> & { outline?: [from: number, to: number]; door?: { lon: number; lat: number } } {
    const t = textAt(this.s, 'place', place).split(SEPARATOR);
    const fields = Object.fromEntries(FIELDS.map((f, i) => [f, t[i]])) as Record<(typeof FIELDS)[number], string>;
    const [from, to, lon, lat] = t.slice(FIELDS.length);
    return { ...fields, ...(from && { outline: [+from, +to] as [number, number] }), ...(lon && { door: { lon: +lon, lat: +lat } }) };
  }
  /** The rings around a place. */
  rings([from, to]: [number, number]): [number, number][][] {
    const v = this.s.part('rings', from, to), rings: [number, number][][] = [];
    for (let i = 0; i < v.length;) rings.push(Array.from({ length: v[i++] }, () => [v[i++] / E6, v[i++] / E6]));
    return rings;
  }
  street(i: number): { name: string; city: string } { const [name, city] = textAt(this.s, 'streetName', i).split(SEPARATOR); return { name, city }; }
  houseNumber(address: number): string { const n = this.s.get('number', address); return n < 0 ? textAt(this.s, 'odd', -1 - n) : String(n); }
  /** The street an address belongs to. */
  streetOf(address: number): number {
    let lo = 0, hi = this.s.length('firstAddress') - 2;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.s.get('firstAddress', mid) <= address) lo = mid; else hi = mid - 1; }
    return lo;
  }
  /** The places in the blocks that touch a box. */
  *placesIn(west: number, south: number, east: number, north: number): Generator<number> {
    const box = this.s.all('blockBox'), [w, s, e, n] = [west, south, east, north].map((v) => v * E7);
    for (let b = 0; b * 4 < box.length; b++) if (box[b * 4] <= e && box[b * 4 + 2] >= w && box[b * 4 + 1] <= n && box[b * 4 + 3] >= s) for (let i = b * BLOCK; i < Math.min(this.places, (b + 1) * BLOCK); i++) yield i;
  }
  /** The addresses in the cells that touch a box, as places in the lists that begin with "spot". */
  *spotsIn(west: number, south: number, east: number, north: number): Generator<number> { yield* this.inCells('spotCell', ADDRESS_CELL, west, south, east, north); }
  private *inCells(name: string, size: number, west: number, south: number, east: number, north: number): Generator<number> {
    const { s } = this, count = s.length(name), [x1, y1] = cellOf(west, south, size), [x2, y2] = cellOf(east, north, size);
    for (let y = y1; y <= y2; y++) {
      let lo = 0, hi = count;
      const first = cellKey(x1, y), last = cellKey(x2, y);
      while (lo < hi) { const mid = (lo + hi) >> 1; if (s.get(name, mid) < first) lo = mid + 1; else hi = mid; }
      for (; lo < count && s.get(name, lo) <= last; lo++) for (let i = s.get(`${name}Start`, lo), end = s.get(`${name}Start`, lo + 1); i < end; i++) yield i;
    }
  }
}
