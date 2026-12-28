import { E7, metersBetween } from './graph.ts';
import { FIRST_IN_NAME, IN_NAME, LAST_IN_NAME, type PlacesFile } from './places-file.ts';
import { eachIn, eachWith, wordsLike } from './source.ts';
import { STATES } from './states.ts';
import { plainStreet, words } from './words.ts';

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
}
export interface Details { phone: string; website: string; hours: string; outline: [number, number][][] }
const FILLERS = new Set(['at', 'in', 'near', 'the', 'and', 'of']), SETTLED = new Set(['City', 'Town', 'Village', 'Hamlet', 'Suburb', 'Neighbourhood', 'Neighborhood']);
export type Box = [west: number, south: number, east: number, north: number];

interface Point { lon: number; lat: number }
/** Lower scores are better. `named` tells whether every word asked for is in the name. */
interface Match { score: number; place: Place; named: boolean }

/** Close by counts most; past an hour's drive, only a little. */
const farness = (km: number) => Math.min(km / 8, 4) + Math.min(km / 200, 3);
/** A distance that says a place is not around here, in meters. */
const AROUND = 50000;
/** Words that so many bytes of places have are too common to look for far away: they are found nearby. */
const COMMON = 150000;

/** The addresses and named places of one state. */
class StatePlaces {
  private readonly f: PlacesFile;
  readonly code: string;
  constructor(file: PlacesFile) { this.f = file; this.code = file.s.info.state; }
  /** How far a spot is from here, or less, in meters. */
  metersFrom({ lon, lat }: Point): number { const [w, s, e, n] = this.f.s.info.box; return metersBetween(lon, lat, Math.max(w, Math.min(e, lon)), Math.max(s, Math.min(n, lat))); }
  touches([w, s, e, n]: Box): boolean { const b = this.f.s.info.box; return b[0] < e && b[2] > w && b[1] < n && b[3] > s; }
  private inState(city: string): string { return [city, this.code].filter(Boolean).join(', '); }

  private lon(i: number): number { return this.f.s.get('placeLon', i) / E7; }
  private lat(i: number): number { return this.f.s.get('placeLat', i) / E7; }
  private named(i: number): Place {
    const t = this.f.texts(i);
    return {
      title: t.name, detail: [t.address, t.area, t.city, this.code].filter((x, k, all) => x && all.indexOf(x) === k).join(', '),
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
    return i < 0 ? null : this.named(i);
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

  findAddresses(query: string, near?: Point): Match[] {
    const m = plainStreet(query).match(/^(\d+\w?)\s+(.+)$/);
    if (!m) return [];
    const f = this.f, [, number, rest] = m, plainNumber = /^\d+$/.test(number) ? +number : NaN;
    // The city may follow the street: "100 main st dallas tx".
    const asked = rest.replace(/ [a-z]{2} \d{5}$| \d{5}$/, '').split(' ');
    const splits = asked.map((_, k) => ({ street: asked.slice(0, asked.length - k).join(' '), town: asked.slice(asked.length - k).join(' ') }))
      .flatMap((x) => (/ [a-z]{2}$/.test(x.town) ? [x, { ...x, town: x.town.slice(0, -3) }] : [x]));
    const found: Match[] = [];
    // The first word belongs to the street in any case.
    const streets: number[] = [];
    eachWith(f.s, 'street', asked[0], asked.length === 1, (street) => { streets.push(street); });
    for (const s of new Set(streets)) {
      const street = f.street(s), town = street.city.toLowerCase(), plain = plainStreet(street.name);
      let score = Infinity;
      for (const x of splits) {
        if (x.town && !town.startsWith(x.town)) continue;
        // Only the last word typed can be unfinished.
        const typed = x.town ? `${x.street} ` : x.street;
        score = Math.min(score, (x.town && town !== x.town ? 0.5 : 0) + (plain === x.street ? 0 : plain.startsWith(typed) ? 1 : `${plain} `.includes(` ${typed}`) ? 2 : Infinity));
      }
      if (score === Infinity) continue;
      for (let i = f.s.get('firstAddress', s), end = f.s.get('firstAddress', s + 1); i < end; i++) {
        const n = f.s.get('number', i);
        if (n < 0 ? f.houseNumber(i).toLowerCase() !== number : n !== plainNumber) continue;
        const place = this.address(i, street);
        // The right town matters more than the exact name.
        if (near) score += Math.min(metersBetween(near.lon, near.lat, place.lon, place.lat) / 15000, 8);
        found.push({ score: score + plain.length / 1000, place, named: true });
        break;
      }
    }
    return found;
  }

  /**
   * The places that fit a search, and how well: lower is better.
   * Every word has to match the start of a word in the name, or failing that in the address, city or kind.
   * `famous` looks only at cities, towns and landmarks. `rare` gives up on words that very many places have.
   */
  private *matching(query: string, { famous = false, rare = false } = {}): Generator<{ i: number; score: number; named: boolean }> {
    const f = this.f, index = famous ? 'famousWord' : 'word', all = [...new Set(words(query.replaceAll('-', '')))];
    // "heb at mueller" asks for the same as "heb mueller".
    const telling = all.filter((w) => !FILLERS.has(w)), asked = telling.length > 0 ? telling : all;
    if (asked.length === 0) return;
    const lists = asked.map((w) => wordsLike(f.s, index, w, true)!);
    if (lists.some((l) => l === null) || (rare && Math.min(...lists.map((l) => l.bytes)) > COMMON)) return;
    // A letter or two fit nearly every address, so then only names count.
    const onlyNames = asked.length === 1 && asked[0].length < 3;
    // By word asked for: how each place has it. The word that the fewest places have goes first, and only those can fit.
    const HAS = 1, STARTS_NAME = 2, ENDS_NAME = 4, IN_THE_NAME = 8, EXACT = 16;
    const marks: Marks[] = [];
    let before: Marks | null = null;
    for (const k of lists.map((_, i) => i).sort((a, b) => lists[a].bytes - lists[b].bytes)) {
      const mark = marks[k] = new Marks(famous ? f.s.length('famous') : f.places, lists[k].bytes), only: Marks | null = before;
      // The very word comes first. Where it is in the name, words that only begin with it do not matter.
      eachIn(f.s, index, lists[k], (i, bits, exact) => {
        if ((only && only.get(i) === 0) || (onlyNames && !(bits & IN_NAME))) return;
        const m = mark.get(i);
        mark.set(i, m | HAS | (bits & FIRST_IN_NAME ? STARTS_NAME : 0) | (bits & LAST_IN_NAME && !(m & EXACT) ? ENDS_NAME : 0) | (bits & IN_NAME ? IN_THE_NAME | (exact ? EXACT : 0) : 0));
      });
      before = mark;
    }
    next: for (const which of before!.keys()) {
      let score = 0, joined = false, named = true;
      for (const mark of marks) {
        const m = mark.get(which);
        if (m === 0) continue next;
        score += m & EXACT ? 0 : m & IN_THE_NAME ? 1 : 2;
        joined ||= (m & ENDS_NAME) !== 0;
        named &&= (m & IN_THE_NAME) !== 0;
      }
      const i = famous ? f.s.get('famous', which) : which;
      // A hyphenated name is listed in parts and then as one word: "buc ees" is all of "Buc-ee's", and so is "bucees".
      const own = f.s.get('nameWords', i), parts = f.s.get('allNameWords', i), length = joined || parts <= own ? own : parts - 1;
      if (score === 0 && length === asked.length) score -= 2;
      if (marks[0].get(which) & STARTS_NAME) score -= 1;
      yield { i, named, score: score + Math.max(0, Math.min(length - asked.length, 6)) * 0.3 - (f.s.get('known', i) / 10) * 3 };
    }
  }

  findNamed(query: string, limit: number, near?: Point, how: { famous?: boolean; rare?: boolean } = {}): Match[] {
    const pool = limit + 30, best: { score: number; i: number; named: boolean }[] = [];
    for (const { i, score: fit, named } of this.matching(query, how)) {
      // Cities are looked for from anywhere, the more so the larger they are, and landmarks to some extent.
      const settled = this.f.s.get('settled', i) / 10;
      let score = fit - Math.max(0, settled - 3);
      if (near) score += farness(metersBetween(near.lon, near.lat, this.lon(i), this.lat(i)) / 1000) * Math.max(0, 1 - settled / 6) * (this.f.s.get('known', i) >= 10 ? 0.6 : 1);
      if (best.length === pool && score >= best[pool - 1].score) continue;
      const at = best.findIndex((b) => b.score > score);
      best.splice(at < 0 ? best.length : at, 0, { score, i, named });
      if (best.length > pool) best.pop();
    }
    // Asking for something in Dallas does not mean Lake Dallas.
    const asked = ` ${words(query).join(' ')}`;
    return best.map((b) => {
      const t = this.f.texts(b.i), city = words(t.city).join(' ');
      let { score } = b;
      if (city && asked.endsWith(` ${city}`)) score -= 3;
      // The name of a city alone means the city.
      if (SETTLED.has(t.kind) && ` ${words(t.name).join(' ')}` === asked) score -= 7;
      return { score, named: b.named, place: this.named(b.i) };
    });
  }
  /** Cities, towns and villages with this very name, and how large they are. */
  settlements(name: string): { place: Place; size: number }[] {
    const asked = words(name).join(' '), found: { place: Place; size: number }[] = [];
    for (const { i } of this.matching(name, { famous: true })) {
      const size = this.f.s.get('settled', i);
      if (size > 0 && words(this.f.texts(i).name).join(' ') === asked) found.push({ place: this.named(i), size });
    }
    return found;
  }

  /** All that fits inside the box, the best and most central first. */
  within(query: string, box: Box): Match[] {
    const [w, s, e, n] = box, x = (box[0] + box[2]) / 2, y = (box[1] + box[3]) / 2, found: { score: number; i: number }[] = [];
    for (const { i, score } of this.matching(query)) {
      const lon = this.lon(i), lat = this.lat(i);
      if (lon > w && lon < e && lat > s && lat < n) found.push({ i, score: score + metersBetween(x, y, lon, lat) / 4000 });
    }
    return found.sort((a, b) => a.score - b.score).slice(0, MOST).map((b) => ({ score: b.score, place: this.named(b.i), named: true }));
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
    for (const { i, score } of this.matching(query)) {
      const lon = this.lon(i), lat = this.lat(i), x = Math.floor(lon / CELL), y = Math.floor(lat / CELL);
      let at = -1, off = reach;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const k of cells.get(`${x + dx},${y + dy}`) ?? []) {
        const d = metersToStretch(lon, lat, line[k], line[k + 1] ?? line[k]);
        if (d < off) { off = d; at = k; }
      }
      if (at >= 0) found.push({ i, at, off, score: score + off / 500 });
    }
    return found.sort((a, b) => a.score - b.score).slice(0, MOST).map(({ i, at, off, score }) => ({ place: this.named(i), at, off, score, named: true }));
  }
}
/** The most places to list for an area. */
const MOST = 50;

/** A number for some of the things that are counted from 0 up to `size`. */
class Marks {
  private readonly few: Map<number, number> | null;
  private readonly many: Uint8Array;
  constructor(size: number, bytes: number) { this.few = bytes * 8 < size ? new Map() : null; this.many = new Uint8Array(this.few ? 0 : size); }
  get(i: number): number { return this.few ? this.few.get(i) ?? 0 : this.many[i]; }
  set(i: number, v: number) { if (this.few) this.few.set(i, v); else this.many[i] = v; }
  *keys(): Generator<number> { if (this.few) yield* this.few.keys(); else for (let i = 0; i < this.many.length; i++) if (this.many[i] > 0) yield i; }
}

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

  /**
   * Best matches first. Addresses and businesses are looked for around `near`, and further away only as far as it takes to find
   * enough. Cities, towns and landmarks are found from anywhere.
   */
  find(query: string, limit = 6, near?: Point): Place[] {
    if (query.trim().length < 2) return [];
    const states = this.states.map((s) => ({ s, far: near ? s.metersFrom(near) : 0 })).sort((a, b) => a.far - b.far);
    const addresses = this.addresses(query, limit, states, near);
    if (addresses.length >= limit) return addresses.slice(0, limit);
    const found: Match[] = [];
    for (const { s, far } of states) if (far < AROUND) found.push(...s.findNamed(query, limit, near)); else found.push(...s.findNamed(query, limit, near, { famous: true }));
    // The state last, such as in "springfield il", or the city, such as in "pizza chicago".
    const { rest, state } = stateIn(query);
    if (state) for (const { s } of states) if (s.code === state) found.push(...s.findNamed(rest, limit, near).map((m) => ({ ...m, score: m.score - 1.5 - farness(Infinity) / 2 })));
    found.push(...this.inCity(rest, limit, state, near));
    for (const { s, far } of states) {
      if (found.filter((m) => m.named).length >= limit) break;
      if (far >= AROUND) found.push(...s.findNamed(query, limit, near, { rare: true }));
    }
    const seen = new Set<string>(), list: Place[] = [];
    for (const { place } of inOrder(found)) {
      const key = `${place.title}|${place.lon}|${place.lat}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(place);
    }
    return [...addresses, ...list].slice(0, limit);
  }
  private addresses(query: string, limit: number, states: { s: StatePlaces; far: number }[], near?: Point): Place[] {
    if (!/^\s*\d+\w?\s+\S/.test(query)) return [];
    const { state } = stateIn(query), found: Match[] = [];
    for (const { s, far } of states) {
      if (state ? s.code !== state && s.code !== '' : far >= AROUND && found.length >= limit) continue;
      found.push(...s.findAddresses(query, near));
    }
    return inOrder(found).slice(0, limit).map((m) => m.place);
  }
  /** For "pizza chicago": pizza in Chicago. Only for cities further off, since around here the city is looked at like any other word. */
  private inCity(query: string, limit: number, state: string | null, near?: Point): Match[] {
    const asked = query.trim().split(/\s+/);
    for (let k = 1; k < asked.length; k++) {
      const what = asked.slice(0, k).join(' ').replace(/ (?:in|near|at)$/i, ''), name = asked.slice(k).join(' ');
      const [city] = this.states.filter((s) => !state || s.code === state).flatMap((s) => s.settlements(name)).sort((a, b) => b.size - a.size);
      if (!city) continue;
      if (near && metersBetween(near.lon, near.lat, city.place.lon, city.place.lat) < AROUND) return [];
      return this.states.filter((s) => s.metersFrom(city.place) < 1000).flatMap((s) => s.findNamed(what, limit, city.place)).map((m) => ({ ...m, score: m.score + 1 }));
    }
    return [];
  }

  /** All that fits inside the box, the best and most central first. */
  within(query: string, box: Box, limit = MOST): Place[] {
    return inOrder(this.states.flatMap((s) => (s.touches(box) ? s.within(query, box) : []))).slice(0, limit).map((m) => m.place);
  }
  /** What fits within `reach` meters of a line, in the order it is passed. `at` is the closest point of the line. */
  along(query: string, line: [number, number][], limit = 25): { place: Place; at: number; off: number }[] {
    const some = line.filter((_, i) => i % 50 === 0 || i === line.length - 1);
    return this.states.filter((s) => some.some(([lon, lat]) => s.metersFrom({ lon, lat }) < 5000)).flatMap((s) => s.along(query, line))
      .sort((a, b) => a.score - b.score).slice(0, limit).sort((a, b) => a.at - b.at).map(({ place, at, off }) => ({ place, at, off }));
  }
}
/** Takes the state off the end of a search: "springfield il", "buffalo new york 14201". */
function stateIn(query: string): { rest: string; state: string | null } {
  const text = query.trim().replace(/,/g, ' ').replace(/\s+\d{5}$/, '').replace(/\s+/g, ' '), low = text.toLowerCase();
  for (const [code, name] of Object.entries(STATES)) {
    for (const end of [` ${code.toLowerCase()}`, ` ${name.toLowerCase()}`]) if (low.endsWith(end) && low.length > end.length + 1) return { rest: text.slice(0, -end.length), state: code };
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
