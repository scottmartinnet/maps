/** Streets as people write them: which part is the name, and whether two ways to write one mean the same. */
import { lettersOff } from './source.ts';

const DIRECTIONS: Record<string, string> = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
const TYPES: Record<string, string> = {
  street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', court: 'ct', place: 'pl', circle: 'cir', trail: 'trl', parkway: 'pkwy', highway: 'hwy',
  cove: 'cv', terrace: 'ter', expressway: 'expy', alley: 'aly', square: 'sq', plaza: 'plz', freeway: 'fwy', crossing: 'xing', point: 'pt', ridge: 'rdg', turnpike: 'tpke',
  loop: 'loop', way: 'way', pass: 'pass', path: 'path', run: 'run', bend: 'bnd', row: 'row', walk: 'walk', pike: 'pike',
};
/** Other ways to shorten those. */
const ALSO: Record<string, string> = { av: 'ave', str: 'st', pky: 'pkwy', blv: 'blvd', boul: 'blvd', trce: 'trace', tr: 'trl', expwy: 'expy', terr: 'ter', crt: 'ct', lp: 'loop', saint: 'st', fort: 'ft', mount: 'mt' };
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n < 4 ? n : 0]}`;
const SHORT = new Map([...Object.entries(DIRECTIONS), ...Object.entries(TYPES), ...Object.entries(ALSO), ...ORDINALS.map((w, i): [string, string] => [w, ordinal(i + 1)])]);
const isDirection = new Set(Object.values(DIRECTIONS)), isType = new Set(Object.values(TYPES));
/** What the word for a kind of street is when spelled out. */
const LONG = new Map(Object.entries(TYPES).map(([long, short]) => [short, long]));

const UNIT = /(?:\b(?:apartment|apt|unit|suite|ste|room|building|bldg|floor|lot|trailer|trlr)\b\.?\s*#?\s*|#\s*)(?:[a-z]?-?\d+[a-z]?(?:-\w+)?|[a-z](?:-?\d+)?)(?![\w])|\bfl\.? ?\d{1,3}(?!\d)|\b\d+(?:st|nd|rd|th) floor\b/gi;
/** Takes the apartment or suite out of an address. */
export function cutUnit(text: string): { rest: string; unit: string } {
  const units: string[] = [];
  const rest = text.replace(UNIT, (u) => { units.push(u.trim().replace(/^[a-z]/, (c) => c.toUpperCase())); return ' '; });
  return { rest: rest.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, ''), unit: units.join(', ') };
}

/** The words of a street or town, each way of writing one as the same: "Interstate Highway 35" and "IH-35" are both "i 35". */
export function streetWords(text: string): string[] {
  const plain = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return plain.split(' ').map((w) => SHORT.get(w) ?? w).join(' ')
    .replace(/\b(?:interstate(?: hwy)?|i ?h|i) ?(?=\d{1,3}\b)/g, 'i ')
    .replace(/\b(?:farm to market(?: rd)?|f m|fm|ranch to market(?: rd)?|ranch rd|rm|rr) ?(?=\d{1,4}\b)/g, 'fm ')
    .replace(/\b(?:(?:u ?s|state|texas|tx|ny|ca|wy)(?: (?:hwy|route|rte|rt))?|sh|sr|route|rte|hwy) ?(?=\d{1,3}\b)/g, 'hwy ')
    .replace(/\b(?:county rd|cr) ?(?=\d{1,4}\b)/g, 'cr ')
    .replace(/\bmlk\b/g, 'martin luther king').replace(/ jr\b/g, '')
    .replace(/ (?:[ns]b )?(?:frontage|service|svc|access) rd\b/g, '')
    .split(' ').filter(Boolean);
}
export interface Parts { before: string; name: string[]; type: string; after: string }
export function partsOf(words: string[]): Parts {
  let name = words, before = '', after = '', type = '';
  if (name.length > 1 && isDirection.has(name[0]) && !(name.length === 2 && isType.has(name[1]))) { before = name[0]; name = name.slice(1); }
  if (name.length > 1 && isDirection.has(name.at(-1)!) && !isType.has(name[0])) { after = name.at(-1)!; name = name.slice(0, -1); }
  if (name.length > 1 && isType.has(name.at(-1)!)) { type = name.at(-1)!; name = name.slice(0, -1); }
  return { before, name, type, after };
}
/** Words that begin the names of very many streets, and say little by themselves. */
const DULL = new Set(['i', 'hwy', 'fm', 'cr', 'ave', 'st', 'mt', 'ft', 'the', 'old', 'la', 'el']);
/** What a street is listed by: the first word of its name, or the first two. */
export const listedBy = (name: string[]) => name.slice(0, DULL.has(name[0]) ? 2 : 1).join(' ');
/** Whether it ends with a word such as "Road". */
export const hasType = (words: string[]) => words.length > 1 && partsOf(words).type !== '';
/** How a street and its town were asked for. Lower scores are better. `typed` tells whether all of its name is there, with its "Street" or "Road". */
export interface Fit { score: number; unit: string; typed: boolean; town: boolean; direction: boolean; /** Only the beginning of the name was asked for. */ part: boolean }

/** What a search asks for, to be held against many streets. */
export class StreetQuery {
  readonly words: string[];
  /** How far a spot is from a town with this name, in kilometers. */
  private readonly kmFrom: (town: string) => number;
  private readonly known = new Map<string, Parts>();
  constructor(text: string, kmFrom: (town: string) => number = () => Infinity) { this.words = streetWords(text); this.kmFrom = kmFrom; }
  /** Whether it has a word such as "Road" after something else. */
  get hasType(): boolean { return this.words.some((w, i) => i > 0 && isType.has(w)); }
  /** What the street may be listed by. A direction at the beginning can also be its name. */
  get keys(): { key: string; unfinished: boolean }[] {
    const from = isDirection.has(this.words[0]) && this.words.length > 1 ? [1, 0] : [0];
    return from.map((n) => { const key = listedBy(this.words.slice(n)); return { key, unfinished: key.split(' ').length + n === this.words.length }; });
  }

  /** `loose` lets words be misspelled. `kmFrom` is for a street with a place known to be at a certain spot. */
  fit(street: string, city: string, loose = false, kmFrom = this.kmFrom): Fit | null {
    let p = this.known.get(street);
    if (!p) this.known.set(street, p = partsOf(streetWords(cutUnit(street).rest)));
    if (p.name.length === 0) return null;
    const q = this.words, town = streetWords(city).join(' ');
    let best: Fit | null = null;
    // A direction at the beginning can also be the name, such as in "North Street".
    for (const skip of isDirection.has(q[0]) && q.length > 1 ? [1, 0] : [0]) {
      let i = skip, score = 0, part = false, direction = skip > 0;
      const asked = skip ? q[0] : '';
      for (const [k, w] of p.name.entries()) {
        const t = q[i], last = i === q.length - 1;
        if (t === undefined) { if (k === 0) { score = Infinity; break; } score += 1; part = true; break; }
        if (t === w) { i++; continue; }
        if (last && w.startsWith(t)) { i++; score += 0.5; part = true; continue; }
        if (loose && !/\d/.test(t) && t.length > 3 && lettersOff(t, w, false, 2) <= (t.length > 7 ? 2 : 1)) { i++; score += 1.5; continue; }
        score = Infinity;
        break;
      }
      if (score === Infinity) continue;
      const whole = i >= skip + p.name.length, next = q[i];
      let typed = whole && !p.type;
      if (next !== undefined && whole) {
        if (next === p.type) { i++; typed = true; }
        else if (i === q.length - 1 && p.type && (LONG.get(p.type)!.startsWith(next) || p.type.startsWith(next))) { i++; typed = true; score += 0.1; }
        else if (isType.has(next)) { i++; score += p.type ? 1.5 : 0.7; }
        else if (p.type) score += 0.5;
      } else if (p.type) score += 0.5;
      const has = p.before || p.after;
      let given = asked;
      if (!given && q[i] !== undefined && q[i] === has) { given = q[i++]; direction = true; }
      if (given !== has) score += given && has ? 3 : given ? 1 : 0.6;
      const rest = this.rest(q.slice(i), town, kmFrom);
      if (!rest) continue;
      score += rest.score;
      if (!best || score < best.score) best = { score, unit: rest.unit, typed, town: rest.town, direction, part };
    }
    return best;
  }
  /** What comes after the street: nothing, the town, or the number of an apartment and then those. */
  private rest(words: string[], city: string, kmFrom: (town: string) => number): { score: number; unit: string; town: boolean } | null {
    const town = words.join(' ');
    if (!town) return { score: 0, unit: '', town: false };
    if (city && town === city) return { score: 0, unit: '', town: true };
    if (city && city.startsWith(town)) return { score: 0.3, unit: '', town: true };
    // The address can be listed under the next town, or none.
    const km = kmFrom(town);
    if (km < 25) return { score: 0.8 + km / 25, unit: '', town: true };
    const [a, b] = words, two = b !== undefined && /^[a-z]$/.test(a) && /^\d+$/.test(b), n = two ? 2 : 1;
    if (!two && !/^(?:\d+[a-z]?|[a-z]\d*)$/.test(a)) return null;
    if (words.length > n && /\d/.test(words[n])) return null;
    const after = this.rest(words.slice(n), city, kmFrom);
    return after && !after.unit ? { ...after, score: after.score + 0.2, unit: `Unit ${words.slice(0, n).join('').toUpperCase()}` } : null;
  }
}
