import { metersBetween } from '../src/graph.ts';
import type { NamedPlace } from '../src/places-file.ts';
import { words } from '../src/words.ts';

export interface OverturePlace {
  name: string; address: string | null; city: string | null; brand: string | null; category: string | null; group: string | null;
  phone: string | null; website: string | null;
  source: string; confidence: number; status: string | null; lon: number; lat: number;
}

/** The few kinds of "services and business" that people drive to. The rest is contractors, agents and offices. */
const SERVICES = ['bank_or_credit_union', 'storage_facility', 'shipping_or_delivery_service', 'laundry_service',
  'printing_service', 'rental_service', 'apartment', 'condominium', 'senior_living_facility'];
/**
 * What is worth listing, as a condition on the downloaded columns.
 * BrightQuery holds company registrations, not places. OpenStreetMap has the geographic entities, better placed.
 */
export const WORTH_LISTING = `confidence >= 0.7 AND coalesce(status, 'open') = 'open' AND source <> 'BrightQuery'
  AND "group" IS NOT NULL AND "group" <> 'geographic_entities'
  AND ("group" <> 'services_and_business' OR coalesce(category, '') IN (${SERVICES.map((s) => `'${s}'`).join(', ')}))`;

/** Kinds that people call something else. */
const CALLED: Record<string, string> = { fuel: 'gas station', aerodrome: 'airport', books: 'bookstore', cinema: 'movie theater' };
/** Other words to find a kind by. */
const ALSO: Record<string, string> = {
  'Gas station': 'fuel', Airport: 'aerodrome', Cafe: 'coffee shop', Supermarket: 'grocery store', Pharmacy: 'drugstore', 'Fast food': 'restaurant', Bank: 'atm',
  'Movie theater': 'cinema', Hairdresser: 'salon barber', Hotel: 'motel lodging', Alcohol: 'liquor store', 'Car repair': 'mechanic auto shop', Convenience: 'store', Doityourself: 'hardware store',
  'Charging station': 'ev charger', 'Post office': 'mail', 'Fitness centre': 'gym', Clothes: 'clothing store', Laundry: 'laundromat',
};
/** `cuisine` is what a restaurant serves, such as "pizza;italian". */
export const kindWords = (kind: string, cuisine = '') => [ALSO[kind], cuisine.replaceAll(/[;_]/g, ' ')].filter(Boolean).join(' ');
/** "fast_food" as "Fast food". */
export function readable(tag: string): string {
  const first = tag.split(';')[0], text = CALLED[first] ?? first.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** "AUSTIN, TX" as "Austin". */
export function cityName(text: string): string {
  const name = text.replace(/,.*$/, '').trim();
  return name === name.toUpperCase() || name === name.toLowerCase() ? name.toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase()) : name;
}

/** "+1 512-292-9020" as "(512) 292-9020". */
export function phoneNumber(text = ''): string {
  const digits = text.split(/[;,]/)[0].replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : '';
}
/** The address without what is only there to count visitors. */
export function webAddress(text = ''): string {
  const url = URL.parse(/^https?:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
  if (!text.trim() || !url || !url.hostname.includes('.')) return '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|y_source|fbclid|gclid|cid$|source$|ref$)/i.test(key)) url.searchParams.delete(key);
  return url.href.replace(/\/$/, '');
}

const FILLER = new Set(['the', 'and', 'of', 'at', 'a', 'in', 'inc', 'llc', 'co', 'company']);
const essence = (name: string, region: Set<string>) => new Set(words(name).filter((w) => !FILLER.has(w) && !region.has(w)));
function sameName(a: Set<string>, b: Set<string>): boolean {
  const small = Math.min(a.size, b.size);
  return small > 0 && [...a].filter((w) => b.has(w)).length / small >= 0.6;
}

/** Adds businesses from Overture to the OpenStreetMap places, which win where both list the same one. */
export function mergeOverture(
  named: NamedPlace[], extra: OverturePlace[], areaOf: (lon: number, lat: number) => string, cityOf: (lon: number, lat: number) => string, state: string[] = [],
  /** How well known a brand is, from 0 to 1. */
  brandFame: (name: string) => number = () => 0,
) {
  const CELL = 0.004, cells = new Map<string, { p: NamedPlace; is: Set<string>; own: boolean }[]>();
  const cell = (lon: number, lat: number, dx = 0, dy = 0) => `${Math.floor(lon / CELL) + dx},${Math.floor(lat / CELL) + dy}`;
  // "Austin Java" and "Java" are the same place in Austin.
  const locals = new Map<string, Set<string>>();
  const local = (city: string) => { let l = locals.get(city); if (!l) locals.set(city, l = new Set([...words(city), ...state])); return l; };
  const put = (p: NamedPlace, own: boolean) => {
    const key = cell(p.lon, p.lat), item = { p, is: essence(p.name, local(p.city)), own };
    const list = cells.get(key);
    if (list) list.push(item); else cells.set(key, [item]);
  };
  // The same house number and name close by is one place, even if the two positions are some way apart.
  const FAR = 0.02, doors = new Map<string, NamedPlace[]>();
  const door = (p: { address: string; lon: number; lat: number }, dx = 0, dy = 0) =>
    `${p.address.match(/^\d+/)?.[0]}|${Math.floor(p.lon / FAR) + dx},${Math.floor(p.lat / FAR) + dy}`;
  const enter = (p: NamedPlace) => { if (/^\d/.test(p.address)) { const list = doors.get(door(p)); if (list) list.push(p); else doors.set(door(p), [p]); } };
  for (const p of named) { put(p, false); enter(p); }
  const report = { alreadyListed: 0, repeats: 0, added: 0 };

  for (const o of extra.sort((a, b) => b.confidence - a.confidence)) {
    const city = o.city ? cityName(o.city) : cityOf(o.lon, o.lat), is = essence(o.name, local(city));
    const address = o.address && /\d/.test(o.address) ? o.address : '';
    let match: NamedPlace | null = null, own = false, exact = false;
    for (let dx = -1; dx <= 1 && !match; dx++) for (let dy = -1; dy <= 1 && !match; dy++) {
      for (const c of cells.get(cell(o.lon, o.lat, dx, dy)) ?? []) {
        if (metersBetween(o.lon, o.lat, c.p.lon, c.p.lat) < (c.own ? 60 : 250) && sameName(is, c.is)) { match = c.p; own = c.own; exact = c.is.size === is.size && [...is].every((w) => c.is.has(w)); break; }
      }
    }
    const phone = phoneNumber(o.phone ?? ''), website = webAddress(o.website ?? '');
    for (let dx = -1; dx <= 1 && !match && /^\d/.test(address); dx++) for (let dy = -1; dy <= 1 && !match; dy++) {
      match = doors.get(door({ address, lon: o.lon, lat: o.lat }, dx, dy))?.find((p) => metersBetween(o.lon, o.lat, p.lon, p.lat) < 1500 && sameName(is, essence(p.name, local(p.city)))) ?? null;
      own = match !== null;
    }
    if (match) {
      if (own) report.repeats++; else report.alreadyListed++;
      if (exact) { match.address ||= address; match.kind ||= readable(o.category ?? ''); match.phone ||= phone; match.website ||= website; }
      continue;
    }
    const p: NamedPlace = {
      name: o.name, address, area: areaOf(o.lon, o.lat), city, aliases: o.brand && o.brand !== o.name ? o.brand : '', operator: '',
      fame: address ? -0.05 : -0.12, brand: brandFame(o.brand ?? o.name), kind: readable(o.category ?? ''), also: kindWords(readable(o.category ?? '')), phone, website, hours: '', lon: o.lon, lat: o.lat,
    };
    named.push(p);
    put(p, true);
    enter(p);
    report.added++;
  }
  return report;
}
