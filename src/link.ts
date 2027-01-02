/**
 * The part of the address after the #, which tells what is on the screen. The site itself never gets to see it.
 *
 *     30.2672,-97.7431,15z                                                a part of the map
 *     place/Texas+Capitol@30.27467,-97.74035                              a place, or without a name a spot
 *     search/coffee@30.2672,-97.7431,14z                                  a search in a part of the map
 *     route/here/via@30.1,-98/The+Alamo@29.42597,-98.48614?avoid=tolls    a trip, in the order of driving
 *
 * `here` is where the device is that opens the link: where the one is that made it is not told.
 */
import type { Box, Place } from './places.ts';
import { AVOID, type Avoid } from './preferences.ts';

export type Point = { lon: number; lat: number };
/** A stop as a link tells it. */
export type Stop = 'here' | Point & { name: string; via?: boolean };
/** What a trip avoids, if that is not as usual. */
export type Avoided = Pick<Avoid, 'tollRoad' | 'highway'>;
export type Link = { at: 'map' } & Point & { zoom: number } | { at: 'place'; place: Point & { name: string } }
  | { at: 'search'; query: string; zoom: number } & Point | { at: 'route'; stops: Stop[]; avoid?: Avoided };

const AVOIDED = { tolls: 'tollRoad', highways: 'highway' } as const;
/** More stops than can be chosen in the app are not a link of ours. */
const MOST = { stops: 10, points: 60 };

/** As short as can be: about a meter. */
const round = (v: number, digits = 5) => String(Number(v.toFixed(digits)));
const spot = ({ lon, lat }: Point) => `@${round(lat)},${round(lon)}`;
const encode = (text: string) => encodeURIComponent(text).replaceAll('%20', '+').replaceAll('%2C', ',').replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
const decode = (text: string) => decodeURIComponent(text.replaceAll('+', ' '));

function write(stop: Stop): string { return stop === 'here' ? stop : (stop.via ? 'via' : encode(stop.name)) + spot(stop); }
/** What goes after the #. */
export function writeLink(link: Link): string {
  if (link.at === 'map') return `${spot(link).slice(1)},${round(link.zoom, 2)}z`;
  if (link.at === 'place') return `place/${write(link.place)}`;
  if (link.at === 'search') return `search/${encode(link.query)}${spot(link)},${round(link.zoom, 2)}z`;
  const { stops, avoid } = link, list = Object.entries(AVOIDED).filter(([, key]) => avoid?.[key]).map(([name]) => name);
  const usual = !avoid || (avoid.tollRoad === AVOID.tollRoad && avoid.highway === AVOID.highway);
  return `route/${stops.map(write).join('/')}${usual ? '' : `?avoid=${list.join() || 'none'}`}`;
}

const NUMBER = '(-?\\d{1,3}(?:\\.\\d+)?)', AT = new RegExp(`^${NUMBER},${NUMBER}(?:,(\\d{1,2}(?:\\.\\d+)?)z)?$`);
/** Gives back null for what is not a spot, or has a zoom where there should be none. */
function readSpot(text: string, zoomed: boolean): Point & { zoom: number } | null {
  const m = AT.exec(text);
  if (!m || (m[3] !== undefined) !== zoomed) return null;
  const lat = +m[1], lon = +m[2], zoom = Math.min(+(m[3] ?? 0), 22);
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lon, lat, zoom } : null;
}
function readStop(text: string, zoomed = false): Point & { name: string; zoom: number } | null {
  const cut = text.lastIndexOf('@'), at = cut < 0 ? null : readSpot(text.slice(cut + 1), zoomed);
  return at && { ...at, name: decode(text.slice(0, cut)) };
}
/** Reads what is after the #, with or without it. Gives back null if that is not a link. */
export function readLink(hash: string): Link | null {
  try {
    const text = hash.replace(/^#/, ''), map = readSpot(text, true);
    if (map) return { at: 'map', ...map };
    const [path, options = ''] = text.split('?'), [kind, ...parts] = path.split('/');
    if (kind === 'route') {
      const stops = parts.map((p): Stop | null => {
        if (p === 'here') return p;
        const s = readStop(p);
        return s && { name: p.startsWith('via@') ? '' : s.name, lon: s.lon, lat: s.lat, ...(p.startsWith('via@') && { via: true }) };
      });
      const real = stops.filter((s) => s !== null), isVia = (s?: Stop) => typeof s === 'object' && s.via === true, chosen = real.filter((s) => !isVia(s)).length;
      if (real.length < stops.length || chosen < 2 || chosen > MOST.stops || real.length > MOST.points || isVia(real[0]) || isVia(real.at(-1))) return null;
      const avoid = new URLSearchParams(options).get('avoid')?.split(',');
      return { at: 'route', stops: real, ...(avoid && { avoid: { tollRoad: avoid.includes('tolls'), highway: avoid.includes('highways') } }) };
    }
    const s = parts.length === 1 ? readStop(parts[0], kind === 'search') : null;
    if (!s) return null;
    const { name, lon, lat, zoom } = s;
    if (kind === 'place') return { at: 'place', place: { name, lon, lat } };
    return kind === 'search' && name.trim() ? { at: 'search', query: name, lon, lat, zoom } : null;
  } catch { return null; } // such as a % with nothing after it
}

/** The spots a link is about. */
export function spotsOf(link: Link): Point[] {
  return link.at === 'route' ? link.stops.filter((s) => s !== 'here') : [link.at === 'place' ? link.place : link];
}

// Parts of the map. How much is in view at a zoom depends on the screen, so for a link it is that of one this wide.
const WIDTH = 1000, TILE = 512;
/** The zoom that stands for how wide a part of the map is. */
export const zoomOf = ([w, , e]: Box) => Math.log2((360 * WIDTH) / (TILE * (e - w)));
/** The part of the map around a point that a zoom stands for. `shape` is how high it is for its width, in degrees. */
export function boxAt({ lon, lat }: Point, zoom: number, shape: number): Box {
  const x = (180 * WIDTH) / (TILE * 2 ** zoom), y = x * shape;
  return [lon - x, lat - y, lon + x, lat + y];
}

/** What the app itself calls a spot that has no name or address: that is no name to look for. */
const unnamed = ({ title, kind, street, detail }: Place) => !kind && !street && /^(Near |Point on the map$)/.test(title) && /^-?\d+\.\d+, -?\d+\.\d+$/.test(detail);
const spotOf = (p: Place) => ({ name: p.via || unnamed(p) ? '' : p.title, lon: p.lon, lat: p.lat });
/** As a stop of a trip. */
export const stopOf = (p: Place): Stop => (p.live ? 'here' : { ...spotOf(p), ...(p.via && { via: true }) });
export const linkTo = (p: Place): Link => ({ at: 'place', place: spotOf(p) });
