import { GENERAL } from './categories.ts';
import { E7, metersBetween } from './graph.ts';
import { LETTERS, type PlacesFile, SETTLED, TOWNS, WORD } from './places-file.ts';
import { lettersOff, textAt } from './source.ts';
import { STATES } from './states.ts';
import { type Fit, StreetQuery, cutUnit, streetWords } from './street-query.ts';
import { type Chunk, type Found, Lookup, WordLists } from './word-lists.ts';
import { indexWords } from './words.ts';

export interface Place {
  title: string; detail: string; lon: number; lat: number; street?: string;
  /** Such as "Coffee shop". */
  kind?: string;
  /** The device's own position, looked up again after a reload. */
  live?: boolean;
  /** The direction of travel, when under way. */
  heading?: number;
  /** A point the route was dragged through. It is not a stop. */
  via?: boolean;
  /** The home of whoever drives there. */
  home?: boolean;
}
export interface Details { phone: string; website: string; hours: string; outline: [number, number][][] }
const FILLERS = new Set(['at', 'in', 'near', 'the', 'and', 'of']);
export type Box = [west: number, south: number, east: number, north: number];

interface Point { lon: number; lat: number }
/** Lower scores are better. `named` tells whether every word asked for is in the name. */
interface Match { score: number; place: Place; named: boolean; /** For an address: how well the street fits, apart from where it is. */ fit?: number }
/** The same before its texts are read. */
interface Hit { score: number; state: StatePlaces; i: number; named: boolean; first: boolean; ofKind: boolean }

/**
 * How the search ranks. Everything is in points, and less is better. First how well the words fit, then how far off it is, measured
 * against how far its fame reaches: a coffee shop for a few kilometers, the Statue of Liberty for the whole country.
 */
const RANK = {
  /** For each word asked for, by where it was found: in the name, among the words for its kind, or in its address or city. */
  name: 0, kind: 0.3, address: 1.5,
  /** The word is only the beginning of the one found. The last word may just not be finished yet. */
  beginning: 1, unfinished: 0.5,
  /** For each word the name has beyond those, up to a few. */
  more: 0.4, most: 1.6,
  /** Taken off when the name is just what was asked for. */
  whole: 0.7,
  /** It is another name that fits: all of it, a few words of it, or only one word of it. */
  wholeAlias: -0.2, alias: 1, partOfAlias: 1.5,
  /** A word for a kind is only somewhere in the name of something else: Vulcan Gas Company has no gas. */
  notOfKind: 1.5,
  /** The name begins with something else. For a town that means it is another one: Long Beach is not a beach. */
  later: 0.5, otherTown: 4.5,
  /** What it takes off to be as famous as can be, or to be part of such a chain. Less when only asked for by kind. */
  fame: 4, brand: 2, fameOfKind: 1.5, brandOfKind: 0.5,
  /** The same for a chain while its first word is being typed: that is what most people are after. */
  brandBegun: 0.8,
  /** It is in the town asked for along with it. */
  inTown: 0.5,
  /** For each word that had to be corrected. */
  misspelled: 1.5, rare: 1, firstLetter: 0.5,
  /** A street, by its whole name or only by the main part of it. */
  street: -2, partOfStreet: 0.8,
  /** Found with two words as one, or one as two. */
  spaced: 0.5,
  /** The words are in the name just as they were asked for, one after the other. */
  phrase: 0.5,
  /** If nothing does better than this, the search may be misspelled. */
  poor: 1.5,
};
/** Points for being far off. Fame is from 0 to 1. */
const farness = (km: number, fame: number) => Math.log2(1 + km / (2 * 10 ** (3.7 * Math.max(0, fame))));
/** A distance that says a place is not around here, in meters. */
const AROUND = 50000;
/** A word is held to be a misspelled one if another much like it is this many times as common. */
const TIMES = 20;
/** More long lists than this are not worth looking through for each place. */
const WIDE = 150;
/** Places at least this well known have a list of their own. */
const FAMOUS = 0.3;
/** What is said about an address that is not on the map, and about a street. */
const NOT_EXACT = 'Approximate', STREET = 'Street', POSTAL = 'Postal code';
const withUnit = (p: Place, unit: string): Place => (unit ? { ...p, detail: [unit, p.detail].filter(Boolean).join(', ') } : p);
/** Points for an address that is far away. The right town matters more than how close it is. */
const farOff = (at: Point, near: Point | undefined, fit: Fit) => (near ? Math.min(metersBetween(near.lon, near.lat, at.lon, at.lat) / 15000, 8) * (fit.town ? 0.1 : 1) : 0);
/** How a place has a word that was asked for. WHOLE is a hyphenated name as one word, or all of another name. */
const HAS = 1, KIND = 2, NAME = 4, FIRST = 8, WHOLE = 16, EXACT = 32, ALIAS = 64;
const MARK = {
  [WORD.address]: HAS, [WORD.kind]: HAS | KIND, [WORD.alias]: HAS | ALIAS, [WORD.wholeAlias]: HAS | ALIAS | WHOLE,
  [WORD.name]: HAS | NAME, [WORD.nameAndKind]: HAS | NAME | KIND, [WORD.first]: HAS | NAME | FIRST, [WORD.joined]: HAS | NAME | FIRST | WHOLE,
} as Record<number, number>;

/** One word, and it is the beginning of the name and not all of its first word. */
const isBegun = (marks: number[]) => marks.length === 1 && (marks[0] & (NAME | FIRST | EXACT)) === (NAME | FIRST);

/** The better a word fits, the higher. */
const worth = (m: number) => (m & NAME ? 6 : m & ALIAS ? (m & WHOLE && m & EXACT ? 5.5 : 4) : m & KIND ? 2 : 0) + (m & EXACT ? 1 : 0);
const better = (a: number, b: number) => worth(a) > worth(b) || (worth(a) === worth(b) && (a & FIRST) > (b & FIRST));
const metersTo = ({ lon, lat }: Point, [w, s, e, n]: Box) => metersBetween(lon, lat, Math.max(w, Math.min(e, lon)), Math.max(s, Math.min(n, lat)));

/** The best ones so far. */
class Best {
  readonly list: Hit[] = [];
  private readonly size: number;
  constructor(size: number) { this.size = size; }
  /** What has this score or more does not get in any more. */
  get limit(): number { return this.list.length < this.size ? Infinity : this.list[this.size - 1].score; }
  add(hit: Hit) {
    if (hit.score >= this.limit) return;
    const twice = this.list.findIndex((h) => h.i === hit.i && h.state === hit.state);
    if (twice >= 0) { if (this.list[twice].score <= hit.score) return; this.list.splice(twice, 1); }
    let lo = 0, hi = this.list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.list[mid].score > hit.score) hi = mid; else lo = mid + 1; }
    this.list.splice(lo, 0, hit);
    if (this.list.length > this.size) this.list.pop();
  }
}
/** The words that count. "heb at mueller" asks for the same as "heb mueller". */
function telling(query: string): string[] {
  const all = [...new Set(indexWords(query.replaceAll('-', '')))], some = all.filter((w) => !FILLERS.has(w));
  const list = some.length > 0 ? some : all;
  // One more letter says nothing yet.
  return list.length > 1 && /^[a-z]$/.test(list.at(-1)!) ? list.slice(0, -1) : list;
}

/** The addresses and named places of one state. */
class StatePlaces {
  private readonly f: PlacesFile;
  readonly code: string;
  private readonly lists: WordLists;
  private readonly famous: WordLists;
  private readonly streetLists: WordLists;
  constructor(file: PlacesFile) {
    this.f = file; this.code = file.s.info.state;
    this.lists = new WordLists(file.s, 'word'); this.famous = new WordLists(file.s, 'famousWord'); this.streetLists = new WordLists(file.s, 'street');
  }
  /** How far a spot is from here, or less, in meters. */
  metersFrom(at: Point): number { return metersTo(at, this.f.s.info.box); }
  touches([w, s, e, n]: Box): boolean { const b = this.f.s.info.box; return b[0] < e && b[2] > w && b[1] < n && b[3] > s; }
  private inState(city: string): string { return [city, this.code].filter(Boolean).join(', '); }
  private lon(i: number): number { return this.f.s.get('placeLon', i) / E7; }
  private lat(i: number): number { return this.f.s.get('placeLat', i) / E7; }
  /** The neighborhood is only told where there is no city. It can be searched for all the same. */
  placeOf(i: number): Place {
    const t = this.f.texts(i);
    return {
      title: t.name, detail: [t.address, t.city || t.area, this.code].filter((x, k, all) => x && all.indexOf(x) === k).join(', '),
      lon: this.lon(i), lat: this.lat(i), kind: t.kind,
    };
  }
  private address(i: number, { name, city } = this.f.street(this.f.streetOf(i))): Place {
    return { title: `${this.f.houseNumber(i)} ${name}`, detail: this.inState(city), lon: this.f.s.get('addressLon', i) / E7, lat: this.f.s.get('addressLat', i) / E7, street: name };
  }

  private indexOf(name: string, lon: number, lat: number): number {
    const reach = 0.004;
    let best = -1, nearest = Infinity;
    for (const i of this.f.placesIn(lon - reach, lat - reach, lon + reach, lat + reach)) {
      const off = Math.max(Math.abs(this.lon(i) - lon), Math.abs(this.lat(i) - lat));
      if (off < reach && off < nearest && this.f.texts(i).name === name) { best = i; nearest = off; }
    }
    return best;
  }
  /** The listed place with this name at this spot on the map, if there is one. */
  namedAt(name: string, lon: number, lat: number): Place | null {
    const i = this.indexOf(name, lon, lat);
    return i < 0 ? null : this.placeOf(i);
  }
  /** The entrance of a listed place, or its middle if that is all there is. Null if it is not listed. */
  doorOf(name: string, lon: number, lat: number): { lon: number; lat: number } | null {
    const i = this.indexOf(name, lon, lat);
    return i < 0 ? null : this.f.texts(i).door ?? { lon: this.lon(i), lat: this.lat(i) };
  }
  /** What else is known about a listed place. */
  details(name: string, lon: number, lat: number): Details | null {
    const i = this.indexOf(name, lon, lat);
    if (i < 0) return null;
    const { phone, website, hours, outline } = this.f.texts(i);
    return { phone, website, hours, outline: outline ? this.f.rings(outline) : [] };
  }

  /** The address with the least distance, by the measure given, if that is below `most`. The box has to be `reach` degrees to each side. */
  private closest(lon: number, lat: number, reach: number, most: number, measure: (x: number, y: number) => number): number {
    const { s } = this.f;
    let best = -1, nearest = most;
    for (const i of this.f.spotsIn(lon - reach, lat - reach, lon + reach, lat + reach)) {
      const d = measure(s.get('spotLon', i) / E7, s.get('spotLat', i) / E7);
      if (d < nearest) { nearest = d; best = i; }
    }
    return best < 0 ? -1 : s.get('spotAddress', best);
  }
  /** The closest street address, or null if there is none within 60 m. */
  addressAt(lon: number, lat: number): Place | null {
    const i = this.closest(lon, lat, 0.001, 60, (x, y) => metersBetween(lon, lat, x, y));
    return i < 0 ? null : { ...this.address(i), lon, lat };
  }
  /** The city of the closest address within about a kilometer. */
  cityAt(lon: number, lat: number): string {
    const i = this.closest(lon, lat, 0.01, 0.01, (x, y) => Math.abs(x - lon) + Math.abs(y - lat));
    return i < 0 ? '' : this.inState(this.f.street(this.f.streetOf(i)).city);
  }

  /** The streets that fit. `loose` also finds misspelled ones. */
  private *streets(q: StreetQuery, loose: boolean): Generator<{ s: number; name: string; city: string; fit: Fit }> {
    const { f } = this, ids = new Set<number>();
    for (const { key, unfinished } of q.keys) {
      const found = this.streetLists.find(key, unfinished);
      if (found) this.streetLists.all(found, (s) => ids.add(s));
      else if (loose) this.streetsLike(key).forEach((s) => ids.add(s));
    }
    for (const s of ids) {
      const { name, city } = f.street(s), fit = q.fit(name, city, loose, (town) => this.kmFrom(town, { lon: f.s.get('streetLon', s) / E7, lat: f.s.get('streetLat', s) / E7 }));
      if (fit) yield { s, name, city, fit };
    }
  }
  /** The ones listed by a word a letter or two off. */
  private streetsLike(key: string): number[] {
    const some = this.streetLists.find(key[0], true), most = key.length > 7 ? 2 : 1, found: number[] = [];
    if (!some || key.length < 4 || /\d/.test(key)) return [];
    const add = (w: number) => this.streetLists.all({ begin: w, end: w + 1, exact: true, bytes: 0 }, (s) => found.push(s));
    for (let w = some.begin; w < some.end; w++) { const t = textAt(this.f.s, 'street', w); if (Math.abs(t.length - key.length) <= most && lettersOff(key, t, false, most) <= most) add(w); }
    return found;
  }
  /** Towns and parts of towns with this very name, by what it is listed as. */
  private readonly towns = new Map<string, number[]>();
  private townsNamed(name: string): number[] {
    let list = this.towns.get(name);
    if (list) return list;
    if (this.towns.size > 200) this.towns.clear();
    const { s } = this.f;
    let lo = 0, hi = Math.max(0, s.length('townStart') - 1);
    while (lo < hi) { const mid = (lo + hi) >> 1; if (textAt(s, 'town', mid) < name) lo = mid + 1; else hi = mid; }
    const is = lo < s.length('townStart') - 1 && textAt(s, 'town', lo) === name;
    list = is ? Array.from({ length: s.get('townFirst', lo + 1) - s.get('townFirst', lo) }, (_, k) => s.get('town', s.get('townFirst', lo) + k)) : [];
    this.towns.set(name, list);
    return list;
  }
  /** From the closest town with this name, as `streetWords` has it. */
  private kmFrom(town: string, at: Point): number { return Math.min(Infinity, ...this.townsNamed(indexWords(town).join(' ')).map((i) => metersBetween(this.lon(i), this.lat(i), at.lon, at.lat) / 1000)); }
  /** Towns with this very name and how well known they are, and parts of towns. */
  settlements(name: string): { place: Place; size: number; isTown: boolean }[] {
    return this.townsNamed(indexWords(name).join(' ')).map((i) => { const place = this.placeOf(i); return { place, size: this.f.s.get('fame', i), isTown: TOWNS.has(place.kind!) }; });
  }

  /** The address, and if the map does not have it, where it has to be going by the numbers next to it, which counts as less certain. */
  findAddresses(number: string, q: StreetQuery, near?: Point, loose = false): Match[] {
    const { f } = this, wanted = /^\d{1,9}$/.test(number) ? +number : NaN, found: Match[] = [], numberAt = (i: number) => f.s.get('number', i);
    const add = (place: Place, fit: Fit, name: string, more = 0) => {
      // Half a name fits something everywhere, and so does a guess, so then only what is around here counts.
      if ((fit.part || loose || !fit.typed) && !fit.town && near && metersBetween(near.lon, near.lat, place.lon, place.lat) > AROUND) return;
      found.push({ score: fit.score + more + farOff(place, near, fit) + name.length / 1000, named: true, fit: fit.score, place: withUnit(place, fit.unit) });
    };
    for (const { s, name, city, fit } of this.streets(q, loose)) {
      const from = f.s.get('firstAddress', s), end = f.s.get('firstAddress', s + 1);
      // The ones with letters come first.
      if (Number.isNaN(wanted)) { for (let i = from; i < end && numberAt(i) < 0; i++) if (f.houseNumber(i) === number.toUpperCase()) { add(this.address(i, { name, city }), fit, name); break; } continue; }
      let lo = from, hi = end;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (numberAt(mid) < wanted) lo = mid + 1; else hi = mid; }
      if (lo < end && numberAt(lo) === wanted) {
        // A name can come back further along.
        const same: Place[] = [];
        for (let i = lo; i < end && numberAt(i) === wanted; i++) same.push(this.address(i, { name, city }));
        // Around here the closest, and elsewhere the one that is listed the most times.
        const off = (p: Place) => (near ? metersBetween(near.lon, near.lat, p.lon, p.lat) : Infinity), some = same.slice(0, 40), least = Math.min(...some.map(off));
        const times = (p: Place) => some.filter((o) => metersBetween(o.lon, o.lat, p.lon, p.lat) < 300).length;
        add(some.reduce((a, b) => ((least < AROUND ? off(b) < off(a) : times(b) > times(a)) ? b : a)), fit, name);
        continue;
      }
      // Only on the very street asked for: with West Main Street for Main Street it would be a guess on top of a guess.
      if (fit.score >= 0.6 || !(fit.typed || fit.town || fit.direction)) continue;
      let at: Point | null = null;
      // Mostly all numbers on one side of a street are even and on the other odd.
      for (const step of [2, 1]) {
        const isSide = (i: number) => numberAt(i) > 0 && (numberAt(i) - wanted) % step === 0;
        let below = lo - 1, above = lo;
        while (below >= from && !isSide(below)) below--;
        while (above < end && !isSide(above)) above++;
        const a = below < from ? null : this.address(below, { name, city }), b = above >= end ? null : this.address(above, { name, city }), low = a ? numberAt(below) : -Infinity, high = b ? numberAt(above) : Infinity;
        if (a && b && high - low <= 1000 && metersBetween(a.lon, a.lat, b.lon, b.lat) < 1200) { const t = (wanted - low) / (high - low); at = { lon: a.lon + (b.lon - a.lon) * t, lat: a.lat + (b.lat - a.lat) * t }; }
        else if (a && wanted - low <= 20) at = a;
        else if (b && high - wanted <= 20) at = b;
        if (at) break;
      }
      if (at) add({ title: `${number} ${name}`, detail: this.inState(city), lon: at.lon, lat: at.lat, street: name, kind: NOT_EXACT }, fit, name, 1);
    }
    return found;
  }
  /** Streets by name, without a number. */
  findStreets(q: StreetQuery, near?: Point): Match[] {
    const { s: file } = this.f, found: Match[] = [];
    for (const { s, name, city, fit } of this.streets(q, false)) {
      // Without "Street" or the like it has to be said some other way that a street is meant.
      if (fit.unit || fit.score > 2 || (!fit.typed && !fit.direction && fit.score > 1.2)) continue;
      const count = file.get('firstAddress', s + 1) - file.get('firstAddress', s), size = Math.min(1, Math.log10(1 + count) / 3);
      // One word, and hardly any addresses: most likely the rest of the name is missing.
      if (count < 20 && !name.includes(' ')) continue;
      const meters = near ? metersTo(near, [0, 1, 2, 3].map((k) => file.get('streetBox', s * 4 + k) / E7) as Box) : 0;
      if (meters > AROUND && !fit.town) continue;
      // The road beside a highway is not what its name asks for.
      const beside = /\b(?:service|frontage) r/i.test(name);
      found.push({ score: (beside ? 1 : 0) + (fit.typed && !beside ? RANK.street : RANK.partOfStreet) + fit.score - size + (fit.town ? 0 : farness(meters / 1000, size / 4)), named: fit.typed, place: { title: name, detail: this.inState(city), lon: file.get('streetLon', s) / E7, lat: file.get('streetLat', s) / E7, kind: STREET } });
    }
    return found;
  }
  postalCode(code: string): Place | null {
    const { s } = this.f;
    let lo = 0, hi = s.length('zip');
    while (lo < hi) { const mid = (lo + hi) >> 1; if (s.get('zip', mid) < +code) lo = mid + 1; else hi = mid; }
    return lo < s.length('zip') && s.get('zip', lo) === +code ? { title: code, detail: this.inState(textAt(s, 'zip', lo)), lon: s.get('zipLon', lo) / E7, lat: s.get('zipLat', lo) / E7, kind: POSTAL } : null;
  }

  /** How a place has a word, going by its texts. */
  private markOf(i: number, word: string): number {
    const t = this.f.texts(i), name = indexWords(t.name), k = name.findIndex((w) => w.startsWith(word));
    if (k >= 0) return HAS | NAME | (k === 0 ? FIRST : 0);
    return indexWords(t.kind).some((w) => w.startsWith(word)) ? HAS | KIND : indexWords(`${t.address} ${t.area} ${t.city}`).some((w) => w.startsWith(word)) ? HAS : 0;
  }
  /**
   * The places that fit a search, and how well, apart from where they are: lower is better.
   * Every word has to match the start of a word in the name, or failing that in the kind, address or city.
   * `bound` is the best that a place in a chunk can do. Those are read in that order until none can be below `limit`.
   * `short` is for a letter or two: only names count, and the word is not the beginning of another.
   */
  private *matching(asked: string[], famous: boolean, bound: (c: Chunk) => number, limit: () => number, short = false): Generator<{ i: number; score: number; named: boolean; first: boolean; ofKind: boolean; fame: number; reach: number }> {
    if (asked.length === 0) return;
    const f = this.f, lists = famous ? this.famous : this.lists, isLetters = asked[0].startsWith(LETTERS), found = asked.map((w, k) => lists.find(w, k === asked.length - 1 && !short));
    if (found.some((l) => l === null)) return;
    const mark = (bits: number, exact: boolean) => (short && (bits === WORD.address || bits === WORD.kind) ? 0 : MARK[bits] | (exact && !isLetters ? EXACT : 0));
    // The word that the fewest places have goes first, and only those can fit.
    const rarest = found.map((_, k) => k).sort((a, b) => found[a]!.bytes - found[b]!.bytes)[0], { short: few, long } = lists.split(found[rarest]!);
    const others = found.map((l, k): { get(id: number): number } | null => {
      if (k === rarest && (l!.end - l!.begin === 1 || long.length > WIDE)) return null;
      return k === asked.length - 1 && l!.end - l!.begin > 1 && lists.split(l!).long.length > WIDE ? { get: (id) => this.markOf(famous ? f.s.get('famous', id) : id, asked[k]) } : new Lookup(lists, l as Found, mark, better);
    });
    const general = asked.every((w) => GENERAL.has(w)), seen = new Set<number>(), some: [id: number, mark: number][] = [];
    const note = (id: number, bits: number, exact: boolean) => { const m = mark(bits, exact); if (m !== 0) some.push([id, m]); };
    const chunks = long.flat().map((c) => ({ c, best: bound(c) })).filter((x) => x.best < Infinity).sort((a, b) => a.best - b.best), marks = asked.map(() => 0);
    few.forEach((x) => lists.eachShort(x, note));
    for (let next = 0; ; next++) {
      one: for (const [which, m] of some) {
        if (seen.has(which)) continue;
        seen.add(which);
        for (let k = 0; k < asked.length; k++) { marks[k] = others[k] ? others[k]!.get(which) : m; if (marks[k] === 0) continue one; }
        const i = famous ? f.s.get('famous', which) : which, fame = f.s.get('fame', i) / 100;
        // Those were in the other list.
        if (!famous && fame >= FAMOUS) continue;
        yield { i, fame, ...this.fit(i, marks, fame, general) };
      }
      if (next >= chunks.length || chunks[next].best >= limit()) return;
      some.length = 0;
      lists.each(chunks[next].c, note);
    }
  }
  /** How well a place fits that has the words in these ways. */
  private fit(i: number, marks: number[], fame: number, general: boolean): { score: number; named: boolean; first: boolean; ofKind: boolean; reach: number } {
    const { s } = this.f, brand = s.get('brand', i) / 100;
    let score = 0, joined = false, named = true, inName = 0, inAlias = 0, whole = false, ofKind = true;
    for (const [k, m] of marks.entries()) {
      score += (m & (NAME | ALIAS) ? RANK.name : m & KIND ? RANK.kind : RANK.address) + (m & EXACT ? 0 : k === marks.length - 1 ? RANK.unfinished : RANK.beginning);
      joined ||= (m & NAME) !== 0 && (m & WHOLE) !== 0;
      whole ||= (m & ALIAS) !== 0 && (m & WHOLE) !== 0;
      named &&= (m & (NAME | ALIAS)) !== 0;
      ofKind &&= (m & KIND) !== 0;
      if (m & NAME) inName++; else if (m & ALIAS) inAlias++;
    }
    const first = whole || inAlias > 1 || marks.some((m) => m & FIRST);
    // Any one will do, so what else it is called says nothing.
    if (ofKind) score -= RANK.brandOfKind * brand;
    else if (inName > 0) {
      // A hyphenated name is listed in parts and as one word: "buc ees" is all of "Buc-ee's", and so is "bucees".
      const more = Math.max(0, s.get(joined ? 'nameWords' : 'nameParts', i) - inName - inAlias);
      score += Math.min(more * RANK.more, RANK.most) - (more === 0 && marks.every((m) => (m & (NAME | EXACT)) === (NAME | EXACT)) ? RANK.whole : 0);
      if (!first) score += RANK.later;
      if (general && marks.every((m) => (m & KIND) === 0) && !(first && marks.every((m) => m & EXACT))) score += RANK.notOfKind;
    } else if (general && !whole) score += RANK.notOfKind;
    else if (inAlias > 0) score += whole ? RANK.wholeAlias : inAlias > 1 ? RANK.alias : RANK.partOfAlias;
    if (!ofKind && (inName > 0 || whole)) score -= RANK.brand * brand + (isBegun(marks) ? RANK.brandBegun * brand : 0);
    // Any airport will do for "airport", so then a famous one far away is not what is meant.
    const anyWillDo = fame > 0 && (ofKind || !named || (inName === 0 && !whole && inAlias === 1));
    score -= (anyWillDo ? RANK.fameOfKind : RANK.fame) * fame;
    return { score, named, first, ofKind, reach: ofKind ? fame / 2 : fame };
  }

  /** Adds the ones that are better than what is there. `near` counts for how far off they are. */
  collect(asked: string[], best: Best, near: Point | undefined, famous: boolean) {
    // A letter or two fit nearly every address, so then only how names begin counts.
    if (asked.length === 1 && /^[a-z0-9]{1,2}$/.test(asked[0])) {
      this.add([LETTERS + asked[0]], best, near, famous, true);
      // Or it is all of a name, such as "LA".
      this.add(asked, best, near, famous, true);
      return;
    }
    this.add(asked, best, near, famous, false);
  }
  private add(asked: string[], best: Best, near: Point | undefined, famous: boolean, short: boolean) {
    /** No place does better than this with its name, and then there is how well known it is. */
    const top = -RANK.whole, ofBrand = RANK.brand + (asked.length === 1 ? RANK.brandBegun : 0), least = (meters: number, fame: number, brand: number) => top - ofBrand * brand - RANK.fame * fame + farness(meters / 1000, fame);
    const limit = () => best.limit;
    if (!famous && near && least(this.metersFrom(near), FAMOUS, 1) >= limit()) return;
    // The famous ones in a chunk are in the other list.
    const bound = (c: Chunk) => (near ? least(metersTo(near, c.box!), famous ? c.fame : Math.min(c.fame, FAMOUS), c.brand) : top - ofBrand * c.brand - RANK.fame * c.fame);
    for (const { i, score, named, first, ofKind, reach } of this.matching(asked, famous, bound, limit, short)) {
      best.add({ state: this, i, named, first, ofKind, score: near ? score + farness(metersBetween(near.lon, near.lat, this.lon(i), this.lat(i)) / 1000, reach) : score });
    }
  }
  private *all(query: string, bound: (c: Chunk) => number) { for (const famous of [true, false]) yield* this.matching(telling(query), famous, bound, () => Infinity); }

  /** How many places have a word, or something like that. */
  commonness(word: string, unfinished: boolean): number { return this.lists.find(word, unfinished)?.bytes ?? 0; }
  /** Whether something well known has this very word. */
  isKnown(word: string): boolean { return this.famous.find(word) !== null; }
  /** The common word most like one: the fewest letters off, and then the one most places have. */
  likeWord(word: string, unfinished: boolean): { word: string; off: number; count: number } | null {
    const allowed = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0, { s } = this.f;
    if (allowed === 0 || /\d/.test(word) || s.length('commonCount') === 0) return null;
    let found: { word: string; off: number; count: number } | null = null;
    for (const [k, w] of textAt(s, 'common', 0).split(' ').entries()) {
      if (w === word || w.length < word.length - allowed || (!unfinished && w.length > word.length + allowed)) continue;
      // The first letter is seldom wrong. They are in order, the most common first.
      const more = w[0] === word[0] ? 0 : RANK.firstLetter, off = lettersOff(word, w, unfinished, allowed) + more;
      if (off <= allowed + more && off < (found?.off ?? Infinity)) found = { word: w, off, count: s.get('commonCount', k) };
    }
    return found;
  }

  /** All that fits inside the box, the best and most central first. */
  within(query: string, box: Box): Match[] {
    const [w, s, e, n] = box, x = (w + e) / 2, y = (s + n) / 2, found: { score: number; i: number }[] = [];
    for (const { i, score } of this.all(query, ({ box: b }) => (b![0] < e && b![2] > w && b![1] < n && b![3] > s ? 0 : Infinity))) {
      const lon = this.lon(i), lat = this.lat(i);
      if (lon > w && lon < e && lat > s && lat < n) found.push({ i, score: score + metersBetween(x, y, lon, lat) / 4000 });
    }
    return found.sort((a, b) => a.score - b.score).slice(0, MOST).map((b) => ({ score: b.score, place: this.placeOf(b.i), named: true }));
  }

  /** What fits within `reach` meters of a line, in the order it is passed. `at` is the closest point of the line. */
  along(query: string, line: [number, number][], reach = 2500): (Match & { at: number; off: number })[] {
    const CELL = 0.03, cells = new Map<string, number[]>();
    line.forEach(([lon, lat], k) => {
      // Points can be far apart, so the stretch in between counts for its ends.
      const [lon2, lat2] = line[k + 1] ?? [lon, lat], parts = Math.ceil(Math.max(Math.abs(lon2 - lon), Math.abs(lat2 - lat)) / CELL) || 1;
      for (let p = 0; p < parts; p++) {
        const key = `${Math.floor((lon + ((lon2 - lon) * p) / parts) / CELL)},${Math.floor((lat + ((lat2 - lat) * p) / parts) / CELL)}`, list = cells.get(key);
        if (list) list.push(k); else cells.set(key, [k]);
      }
    });
    const found: { i: number; score: number; at: number; off: number }[] = [];
    const isBy = ([w, s, e, n]: Box) => { for (const key of cells.keys()) { const [x, y] = key.split(',').map(Number); if ((x + 2) * CELL > w && (x - 1) * CELL < e && (y + 2) * CELL > s && (y - 1) * CELL < n) return true; } return false; };
    for (const { i, score } of this.all(query, (c) => (isBy(c.box!) ? 0 : Infinity))) {
      const lon = this.lon(i), lat = this.lat(i), x = Math.floor(lon / CELL), y = Math.floor(lat / CELL);
      let at = -1, off = reach;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const k of cells.get(`${x + dx},${y + dy}`) ?? []) {
        const d = metersToStretch(lon, lat, line[k], line[k + 1] ?? line[k]);
        if (d < off) { off = d; at = k; }
      }
      if (at >= 0) found.push({ i, at, off, score: score + off / 500 });
    }
    return found.sort((a, b) => a.score - b.score).slice(0, MOST).map(({ i, at, off, score }) => ({ place: this.placeOf(i), at, off, score, named: true }));
  }
}
/** The most places to list for an area. */
const MOST = 50;

const inOrder = (list: Match[]) => list.sort((a, b) => a.score - b.score);

/** Finds addresses and named places in all installed maps. Nothing leaves the device. */
export class PlaceSearch {
  private readonly states: StatePlaces[];
  constructor(...files: PlacesFile[]) { this.states = files.map((f) => new StatePlaces(f)); }

  /** The first answer from the states around a spot. */
  private at<T>(lon: number, lat: number, ask: (s: StatePlaces) => T | null): T | null {
    for (const s of this.states) if (s.metersFrom({ lon, lat }) < 2000) { const found = ask(s); if (found) return found; }
    return null;
  }
  namedAt(name: string, lon: number, lat: number): Place | null { return this.at(lon, lat, (s) => s.namedAt(name, lon, lat)); }
  doorOf(name: string, lon: number, lat: number): Point | null { return this.at(lon, lat, (s) => s.doorOf(name, lon, lat)); }
  details(name: string, lon: number, lat: number): Details | null { return this.at(lon, lat, (s) => s.details(name, lon, lat)); }
  addressAt(lon: number, lat: number): Place | null { return this.at(lon, lat, (s) => s.addressAt(lon, lat)); }
  cityAt(lon: number, lat: number): string { return this.at(lon, lat, (s) => s.cityAt(lon, lat)) ?? ''; }

  /** What fits best, with the famous from anywhere, and the others the better the closer they are. */
  private named(query: string, limit: number, near?: Point, states = this.states): Match[] {
    const asked = telling(query), best = new Best(limit + 30), phrase = ` ${indexWords(query).join(' ')}`;
    const order = near ? [...states].sort((a, b) => a.metersFrom(near) - b.metersFrom(near)) : states;
    for (const famous of [true, false]) for (const s of order) s.collect(asked, best, near, famous);
    return inOrder(best.list.map(({ state, i, named, first, ofKind, score }) => {
      const place = state.placeOf(i), name = ` ${indexWords(place.title).join(' ')}`;
      // For a town that means it is another one: Long Beach is not a beach.
      if (SETTLED.has(place.kind!) && !first) score += RANK.otherTown;
      if (!ofKind && asked.length > 1 && name.includes(phrase)) score -= RANK.phrase;
      return { score, named, place };
    }));
  }

  /** Best matches first. */
  find(text: string, limit = 6, near?: Point): Place[] {
    const query = aroundHere(text);
    if (query.length < 2) return [];
    const addresses = this.addresses(query, limit, near);
    if (addresses.length >= limit) return addresses;
    const beside = this.beside(query, limit, near);
    if (beside.length > 0) return beside;
    const code = /^\d{5}$/.test(query) ? this.postalCode(query) : null, found = [...(code ? [{ score: -5, named: true, place: code }] : []), ...this.named(query, limit, near)];
    // The state last, such as in "springfield il", or the city, such as in "pizza chicago".
    const { rest, state } = stateIn(query), there = state ? this.states.filter((s) => s.code === state) : this.states;
    // Or all of a street, also if the house number is not known there.
    const street = new StreetQuery(cutUnit(rest).rest.replace(/^\d+(?:-\d+)?[a-z]?\s+(?=.*[a-z])/i, '').replace(/[\s,]+\d{5}$/, '')), numbered = /^\d+(?:-\d+)?[a-z]?\s/i.test(query);
    const isShort = !/[a-z0-9]{3}/i.test(query);
    if (addresses.length === 0 && !isShort && !/^\d+$/.test(query) && (!numbered || street.hasType || /^(?:i|fm|hwy|cr)$/.test(street.words[0]))) for (const s of there) if (state || !near || s.metersFrom(near) < AROUND) found.push(...s.findStreets(street, near));
    if (state) found.push(...this.named(rest, limit, undefined, there).map((m) => ({ ...m, score: m.score - 1.5 })));
    const isPoor = () => addresses.length === 0 && !found.some((m) => m.named && m.score < RANK.poor);
    if (addresses.length === 0) found.push(...this.inTown(rest, limit, there, near));
    // More than one place with just this name, however far away, and it is spelled right.
    const asked = indexWords(query).join(' '), isName = new Set(found.filter((m) => indexWords(m.place.title).join(' ') === asked).map((m) => m.place)).size > 1;
    if (isPoor() && !isName && !isShort) found.push(...this.misspelled(rest, limit, near), ...this.respaced(rest, limit, near));
    return distinct([...addresses, ...inOrder(found).map((m) => m.place)]).slice(0, limit);
  }
  /** Whether it is an address or a whole street that is asked for, rather than places of some name or kind. */
  isPoint(text: string, near?: Point): boolean {
    const numbered = /^\s*\d/.test(text);
    if (!numbered && !new StreetQuery(text).hasType) return false;
    const [first] = this.find(text, 1, near);
    return first !== undefined && (first.kind === STREET || first.kind === POSTAL || (numbered && first.street !== undefined));
  }
  private postalCode(code: string): Place | null { for (const s of this.states) { const at = s.postalCode(code); if (at) return at; } return null; }
  private addresses(query: string, limit: number, near?: Point): Place[] {
    const { rest: whole, unit } = cutUnit(query), m = whole.toLowerCase().match(/^(\d+(?:-\d+)?[a-z]?)[\s,]+(.*[a-z].*)$/);
    if (!m) return [];
    const [, number] = m, all = m[2].replace(/[\s,]+(?:usa|united states)$/, ''), code = all.match(/[\s,]+(\d{5})(?:-\d{4})?$/), text = code ? all.slice(0, code.index) : all;
    const from = (code && this.postalCode(code[1])) || near;
    // New York is a city too, so what looks like a state is tried both ways.
    const { rest, state } = stateIn(text), tries = [{ q: new StreetQuery(text), of: null as string | null }, ...(state ? [{ q: new StreetQuery(rest), of: state }] : [])];
    const order = this.states.map((s) => ({ s, far: from ? s.metersFrom(from) : 0 })).sort((a, b) => a.far - b.far);
    const look = (loose: boolean) => tries.flatMap(({ q, of }) => {
      const found: Match[] = [];
      for (const { s, far } of order) if (of ? s.code === of || s.code === '' : far < AROUND || found.length < limit) found.push(...s.findAddresses(number, q, from, loose));
      return found;
    });
    const isSure = (x: Match) => x.place.kind !== NOT_EXACT;
    let found = look(false);
    if (found.length === 0 && tries[0].q.hasType) found = look(true);
    // A guess is only worth showing if there is nothing better.
    const sure = Math.min(Infinity, ...found.filter(isSure).map((x) => x.score)), fits = Math.min(...found.map((x) => x.fit ?? 0));
    found = found.filter((x) => (isSure(x) || x.score < sure) && (x.fit ?? 0) < fits + 2);
    return distinct(inOrder(found).map((x) => (unit ? withUnit(x.place, unit) : x.place))).slice(0, limit);
  }
  /** For "coffee near zilker park": coffee around there, where being close counts for more. */
  private beside(query: string, limit: number, near?: Point): Place[] {
    const m = query.match(/^(.+?)\s+(?:near|nearby|by|around|close to|next to)\s+(.{3,})$/i), there = m && this.find(m[2], 1, near)[0];
    if (!m || !there) return [];
    const off = (p: Place) => metersBetween(p.lon, p.lat, there.lon, there.lat);
    return distinct(inOrder(this.named(m[1], limit, there).filter((x) => off(x.place) < 10000).map((x) => ({ ...x, score: x.score + off(x.place) / 2000 }))).map((x) => x.place)).slice(0, limit);
  }
  /** The town with this name that is most likely meant, or the part of one around here. `reach` is how far it goes, in meters. */
  private townNamed(name: string, states: StatePlaces[], near?: Point): { place: Place; reach: number } | null {
    const all = states.flatMap((s) => s.settlements(name)), off = ({ place }: { place: Place }) => (near ? metersBetween(near.lon, near.lat, place.lon, place.lat) : Infinity);
    const [there] = [...all.filter((x) => off(x) < AROUND).sort((a, b) => off(a) - off(b)), ...all.filter((x) => x.isTown).sort((a, b) => b.size - a.size)];
    return there ? { place: there.place, reach: there.isTown ? 20000 : 4000 } : null;
  }
  /** Splits "5th & lamar austin tx" into what is asked for and the town it is in, if it ends with one. */
  townLast(text: string, near?: Point): { rest: string; place: Place; reach: number } | null {
    const { rest, state } = stateIn(text), asked = rest.split(' '), states = state ? this.states.filter((s) => s.code === state) : this.states;
    for (let k = 1; k < asked.length; k++) { const there = this.townNamed(asked.slice(k).join(' '), states, near); if (there) return { rest: asked.slice(0, k).join(' '), ...there }; }
    return null;
  }
  /** The town or part of one that a search is the whole name of, if that is what is most likely meant by it. */
  townAsked(text: string, near?: Point): Place | null {
    const [first] = this.find(text, 1, near), name = (t: string) => `${indexWords(t).join(' ')}${/s\W*$/i.test(t) ? ' -s' : ''}`; // springs are not the town of Spring
    return first && SETTLED.has(first.kind!) && [text, stateIn(text).rest].some((t) => name(t) === name(first.title)) ? first : null;
  }
  /** For "pizza chicago" or "whole foods downtown": what is asked for in a town, the largest with that name, or in a part of one around here. */
  private inTown(query: string, limit: number, states: StatePlaces[], near?: Point): Match[] {
    const asked = query.split(/\s+/);
    for (let k = 1; k < asked.length; k++) {
      const what = asked.slice(0, k).join(' ').replace(/ (?:in|at)$/i, ''), there = this.townNamed(asked.slice(k).join(' '), states, near);
      if (!there) continue;
      return this.named(what, limit, there.place).filter((m) => metersBetween(m.place.lon, m.place.lat, there.place.lon, there.place.lat) < there.reach).map((m) => ({ ...m, score: m.score + RANK.inTown }));
    }
    return [];
  }
  /** The same with the words that hardly any place has replaced by the ones most like them, if there are any. */
  private misspelled(query: string, limit: number, near?: Point): Match[] {
    const asked = telling(query);
    let more = 0;
    const right = asked.map((w, i) => {
      const last = i === asked.length - 1, has = Math.max(0, ...this.states.map((s) => s.commonness(w, last)));
      if (has > 0 && this.states.some((s) => s.isKnown(w))) return w;
      const like = this.states.flatMap((s) => s.likeWord(w, last) ?? []).filter((c) => c.count * 2 > has * TIMES).sort((a, b) => a.off - b.off || b.count - a.count);
      if (like.length === 0) return w;
      more += RANK.misspelled + (has > 0 ? RANK.rare : 0);
      return like[0].word;
    });
    return more === 0 ? [] : this.named(right.join(' '), limit, near).map((m) => ({ ...m, score: m.score + more }));
  }
  /** The same with two words as one, or one as two: "mc donalds", "homedepot". */
  private respaced(query: string, limit: number, near?: Point): Match[] {
    const asked = query.toLowerCase().split(/\s+/), has = (w: string, last = false) => { const [one] = indexWords(w); return one ? Math.max(0, ...this.states.map((s) => s.commonness(one, last))) : 0; }, tries: string[] = [];
    asked.forEach((w, i) => {
      const put = (n: number, ...by: string[]) => tries.push(asked.toSpliced(i, n, ...by).join(' ')), last = i === asked.length - 1;
      if (!last && has(w + asked[i + 1]) > 0) put(2, w + asked[i + 1]);
      if (!/^[a-z]{6,}$/.test(w)) return;
      const [cut] = Array.from({ length: w.length - 5 }, (_, k) => k + 3).map((k) => ({ k, n: Math.min(has(w.slice(0, k)), has(w.slice(k), last)) })).sort((a, b) => b.n - a.n);
      if (cut.n > 0) put(1, w.slice(0, cut.k), w.slice(cut.k));
      // An initial: "pterrys".
      if (has(w.slice(1)) > 0) put(1, w[0], w.slice(1));
    });
    return tries.flatMap((q) => this.named(q, limit, near)).map((m) => ({ ...m, score: m.score + RANK.spaced }));
  }

  /** All that fits inside the box, the best and most central first. */
  within(text: string, box: Box, limit = MOST): Place[] {
    const query = aroundHere(text);
    return distinct(inOrder(this.states.flatMap((s) => (s.touches(box) ? s.within(query, box) : []))).map((m) => m.place)).slice(0, limit);
  }
  /** What fits within `reach` meters of a line, in the order it is passed. `at` is the closest point of the line. */
  along(query: string, line: [number, number][], limit = 25): { place: Place; at: number; off: number }[] {
    const some = line.filter((_, i) => i % 50 === 0 || i === line.length - 1);
    return this.states.filter((s) => some.some(([lon, lat]) => s.metersFrom({ lon, lat }) < 5000)).flatMap((s) => s.along(query, line))
      .sort((a, b) => a.score - b.score).slice(0, limit).sort((a, b) => a.at - b.at).map(({ place, at, off }) => ({ place, at, off }));
  }
}
/** Without the same place twice: some are listed again a few steps away, or with the street written another way. */
function distinct(list: Place[]): Place[] {
  const kept: { p: Place; name: string }[] = [];
  for (const p of list) {
    const name = p.street ? streetWords(p.title).join(' ') : p.title;
    if (!kept.some((k) => k.name === name && metersBetween(k.p.lon, k.p.lat, p.lon, p.lat) < (p.street ? 400 : 200))) kept.push({ p, name });
  }
  return kept.map((k) => k.p);
}
/** All searches are for around here unless they say otherwise. */
const aroundHere = (text: string) => text.trim().replace(/\s+(?:near ?by|near me|close to me|around (?:me|here)|near here|closest|nearest)$/i, '').replace(/^(?:the )?(?:nearest|closest)\s+(?=\S)/i, '');
/** Takes the state off the end of a search: "springfield il", "buffalo new york 14201". */
function stateIn(query: string): { rest: string; state: string | null } {
  const text = query.trim().replace(/,/g, ' ').replace(/\s+\d{5}$/, '').replace(/\s+/g, ' '), low = text.toLowerCase();
  for (const [code, name] of Object.entries(STATES)) {
    for (const end of [` ${code.toLowerCase()}`, ` ${name.toLowerCase()}`]) if (low.endsWith(end) && low.length > end.length + 1 && !low.endsWith(` of${end}`)) return { rest: text.slice(0, -end.length), state: code };
  }
  return { rest: text, state: null };
}

/** Distance from a spot to a straight stretch of road. */
export function metersToStretch(lon: number, lat: number, [ax, ay]: [number, number], [bx, by]: [number, number]): number {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  const x = (ax - lon) * kx, y = (ay - lat) * ky, dx = (bx - ax) * kx, dy = (by - ay) * ky, square = dx * dx + dy * dy;
  const t = square > 0 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / square)) : 0;
  return Math.hypot(x + t * dx, y + t * dy);
}
