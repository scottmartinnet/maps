/** The list of addresses and places, arranged so that a search reads only what it needs. */
import { E6, E7 } from './graph.ts';
import { Sections, type Source, encodeSections, packTexts, packWords, textAt } from './source.ts';
import { plainStreet, words } from './words.ts';

export interface NamedPlace {
  name: string; address: string;
  /** Neighborhood and city, as far as known. */
  area: string; city: string;
  /** Other names, separated by semicolons. */
  aliases: string;
  /** Ranks it: 1 for a landmark, below 0 for a less certain source. */
  known: number;
  /** Such as "Coffee shop". */
  kind: string;
  phone: string; website: string;
  /** In OpenStreetMap's notation, such as "Mo-Fr 09:00-17:00". */
  hours: string;
  lon: number; lat: number;
  /** The edge of a park, city and so on, as closed rings. */
  outline?: [lon: number, lat: number][][];
  /** The entrance, if it is on the map. */
  door?: [lon: number, lat: number];
  /** How many people live there, for a city, town or village. */
  people?: number;
}
/** `state` is its code, such as "TX". `box` is what the places are in. */
export interface PlacesInfo { state: string; box: [west: number, south: number, east: number, north: number] }
export interface Street { name: string; city: string; list: [number: string, lon: number, lat: number][] }

/** Texts kept for each place, in this order, with a separator between them. */
const FIELDS = ['name', 'address', 'area', 'city', 'kind', 'phone', 'website', 'hours'] as const;
const SEPARATOR = '\0';
/** What is noted about a word of a place, next to which place has it. Words that are not of the name have none of these. */
export const IN_NAME = 1, FIRST_IN_NAME = 2, LAST_IN_NAME = 4;

/** Places are listed by cells of this many degrees, and addresses by smaller ones. */
const PLACE_CELL = 0.1, ADDRESS_CELL = 0.01;
const cellOf = (lon: number, lat: number, size: number) => [Math.floor((lon + 180) / size), Math.floor((lat + 90) / size)];
const cellKey = (x: number, y: number) => y * 40000 + x;
const keyOf = (p: { lon: number; lat: number }, size: number) => { const [x, y] = cellOf(p.lon, p.lat, size); return cellKey(x, y); };

/** The parts of the file, to be written one after the other. */
export function encodePlaces(streets: Street[], named: NamedPlace[], state = ''): Uint8Array[] {
  const e7 = (v: number) => Math.round(v * E7);
  /** The different cells in rising order, and where the things in each begin. */
  const cells = (keys: number[]): [Int32Array, Uint32Array] => {
    const starts = keys.flatMap((k, i) => (k === keys[i - 1] ? [] : [i]));
    return [Int32Array.from(starts, (i) => keys[i]), Uint32Array.from([...starts, keys.length])];
  };

  const places = named.map((p) => ({ p, key: keyOf(p, PLACE_CELL) })).sort((a, b) => a.key - b.key).map((x) => x.p);
  const [placeCell, placeCellStart] = cells(places.map((p) => keyOf(p, PLACE_CELL)));
  const names = places.map((p) => words(`${p.name} ${p.aliases}`));
  const placeWords = places.map((p, i) => {
    const found = new Map<string, number>();
    for (const w of words(`${p.address} ${p.area} ${p.city} ${p.kind}`)) found.set(w, 0);
    names[i].forEach((w, k, all) => found.set(w, (found.get(w) ?? 0) | IN_NAME | (k === 0 ? FIRST_IN_NAME : 0) | (k === all.length - 1 ? LAST_IN_NAME : 0)));
    return found;
  });
  // An outline is a list of rings, each as how many points it has and then the points, in 1/E6 degrees.
  const rings: number[] = [];
  const texts = places.map((p) => {
    const from = rings.length;
    for (const ring of p.outline ?? []) { rings.push(ring.length); for (const [x, y] of ring) rings.push(Math.round(x * E6), Math.round(y * E6)); }
    const rest = [...(rings.length > from ? [from, rings.length] : ['', '']), ...(p.door ?? []).map((x) => x.toFixed(6))];
    return [...FIELDS.map((f) => p[f]), ...(rest.some((x) => x !== '') ? rest : [])].join(SEPARATOR);
  });
  const [placeStart, placeText] = packTexts(texts);

  // Streets of the same name are next to each other, and their addresses too.
  const plain = new Map(streets.map((s) => [s, plainStreet(s.name)]));
  const sorted = streets.toSorted((a, b) => (plain.get(a)! < plain.get(b)! ? -1 : plain.get(a)! > plain.get(b)! ? 1 : a.city < b.city ? -1 : 1));
  const [streetStart, streetText] = packTexts(sorted.map((s) => [s.name, s.city].join(SEPARATOR)));
  const firstAddress = new Uint32Array(sorted.length + 1), odd: string[] = [], oddIndex = new Map<string, number>();
  const addresses = sorted.flatMap((s, i) => { firstAddress[i + 1] = firstAddress[i] + s.list.length; return s.list; });
  const number = Int32Array.from(addresses, ([t]) => {
    if (/^[1-9]\d{0,8}$/.test(t)) return +t;
    let i = oddIndex.get(t);
    if (i === undefined) oddIndex.set(t, i = odd.push(t) - 1);
    return -1 - i;
  });
  const [oddStart, oddText] = packTexts(odd);
  const spots = addresses.map(([, lon, lat], i) => ({ i, lon, lat, key: keyOf({ lon, lat }, ADDRESS_CELL) })).sort((a, b) => a.key - b.key);
  const [spotCell, spotCellStart] = cells(spots.map((x) => x.key));

  const settled = places.map((p) => (p.people ? Math.round(Math.log10(Math.max(10, p.people)) * 10) : 0));
  const famous = places.flatMap((p, i) => (settled[i] >= 30 || p.known >= 1 ? [i] : [])), whole: PlacesInfo['box'] = [180, 90, -180, -90];
  for (const { lon, lat } of [...places, ...spots]) { whole[0] = Math.min(whole[0], lon); whole[1] = Math.min(whole[1], lat); whole[2] = Math.max(whole[2], lon); whole[3] = Math.max(whole[3], lat); }
  return encodeSections({ state, box: whole } satisfies PlacesInfo, {
    ...packWords('word', placeWords),
    /** Cities, towns and landmarks, which are found from anywhere: which places they are, and the words of their names. */
    famous: Uint32Array.from(famous),
    ...packWords('famousWord', famous.map((i) => new Map([...placeWords[i]].filter(([, bits]) => bits & IN_NAME)))),
    /** For a settlement, the size of its population: ten times the logarithm. */
    settled: Uint8Array.from(settled),
    placeLon: Int32Array.from(places, (p) => e7(p.lon)), placeLat: Int32Array.from(places, (p) => e7(p.lat)),
    /** In tenths. */
    known: Int8Array.from(places, (p) => Math.round(p.known * 10)),
    /** How many words the name itself has, and how many with the other names. */
    nameWords: Uint8Array.from(places, (p) => words(p.name.replaceAll('-', '')).length), allNameWords: Uint8Array.from(names, (w) => w.length),
    placeCell, placeCellStart, placeStart, placeText, rings: Int32Array.from(rings),
    ...packWords('street', sorted.map((s) => new Map(plain.get(s)!.split(' ').map((w) => [w, 0])))),
    streetNameStart: streetStart, streetNameText: streetText,
    /** The house number, or for one with letters, -1 minus which of the odd ones it is. */
    number, firstAddress, addressLon: Int32Array.from(addresses, (a) => e7(a[1])), addressLat: Int32Array.from(addresses, (a) => e7(a[2])), oddStart, oddText,
    /** The addresses again, by where they are. */
    spotCell, spotCellStart, spotLon: Int32Array.from(spots, (x) => e7(x.lon)), spotLat: Int32Array.from(spots, (x) => e7(x.lat)), spotAddress: Uint32Array.from(spots, (x) => x.i),
  });
}

/** The installed list. Everything is looked up in the file when asked for, with a small part kept in memory. */
export class PlacesFile {
  readonly s: Sections<PlacesInfo>;
  readonly places: number;
  constructor(source: Source) { this.s = new Sections(source); this.places = this.s.length('known'); }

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
  /** The places in the cells that touch a box. */
  *placesIn(west: number, south: number, east: number, north: number): Generator<number> { yield* this.inCells('placeCell', PLACE_CELL, west, south, east, north); }
  /** The same for addresses, as places in the lists that begin with "spot". */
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
