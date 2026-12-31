/** Works out which aerial pictures make up a tile. Where they come from is in aerial-sources.json; `node tools/aerial.ts` adds to it and checks it. */
import proj4, { type Converter } from 'proj4';
import type { TileId } from './traffic-tile.ts';

type Spot = [number, number];
/** Turns pixels of a picture into pixels of the tile, in the order a canvas takes it. */
export type Matrix = [number, number, number, number, number, number];
/** Pictures side by side: `size` pixels each, `at` counted from the first. */
export interface Sheet { size: number; across: number; down: number; pictures: { url: string; at: Spot }[]; matrix: Matrix }
/** Tiles that are not those of web maps: in which projection, where the first one starts, and how much of the projection a pixel is at each level. */
export interface Grid { projection: string; from: Spot; size: number; first: number; levels: number[] }
export interface Source {
  id: string;
  /** Whose pictures they are. */
  name: string;
  /** When they were taken, ending in the year. Empty if not known. */
  taken: string;
  /** How many meters wide a pixel of the original is. */
  pixel: number;
  /** Where they are, as a key of aerial-areas.json: codes of states and counties, or the name of an outline of its own. Everywhere if left out. */
  area?: string;
  /** Ready-made tiles have {z}, {x} and {y} in their address. Pictures drawn on request have {box} and {size}. */
  url: string;
  /** The closest zoom of ready-made tiles in the grid of web maps. */
  closest?: number;
  grid?: Grid;
  /** The first zoom of the map it is used at, if the server is slow further out. */
  from?: number;
  /** The cache in front of the server leaves out that other sites may use a tile, for all but the first time an address is asked for. */
  fresh?: true;
  /** Where to ask for the date and the size of a pixel at a spot, if they differ. */
  dates?: string;
  /** What the publisher says about using them, and where. */
  license: string;
  terms?: string;
  /** Their web site, if neither the terms nor the service itself can be opened in a browser. */
  site?: string;
}
/** Outlines, each a list of rings: thousandths of a degree east and north of the first point, and then of the one before. */
export type Areas = Record<string, number[][]>;
/** A source ready to be used: its outline in meters of the map, and a box around it. */
export interface Ready extends Source { rings: Spot[][]; box: [number, number, number, number]; to?: Converter }

const AROUND = 2 * 20037508.342789244, SIZE = 256;
/** From this zoom on, a tile is small enough to only be turned and stretched, not bent. */
const FROM = 12;
const FOOT = 0.3048;

/** The corner of a tile, in meters of the map. */
const corner = (z: number, x: number, y: number): Spot => [(x / 2 ** z - 0.5) * AROUND, (0.5 - y / 2 ** z) * AROUND];
export const onMap = (lon: number, lat: number): Spot => [(lon / 360) * AROUND, (Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * AROUND];

/** The zoom at which this many meters are one pixel of a screen with `dense` pixels to each of the page. */
export const zoomFor = (meters: number, lat: number, dense: number) => Math.log2((AROUND * Math.cos((lat * Math.PI) / 180)) / (512 * dense * meters));

export function inside([x, y]: Spot, rings: Spot[][]): boolean {
  let is = false;
  for (const ring of rings) ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) is = !is;
  });
  return is;
}
export function ready(source: Source, areas: Areas): Ready {
  const rings = (source.area === undefined ? [] : areas[source.area]).map((flat) => {
    let east = 0, north = 0;
    return Array.from({ length: flat.length / 2 }, (_, i) => onMap((east += flat[2 * i]) / 1000, (north += flat[2 * i + 1]) / 1000));
  });
  const box: Ready['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of rings.flat()) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  return { ...source, rings, box, ...(source.grid && { to: proj4('EPSG:3857', source.grid.projection) }) };
}
const year = ({ taken }: Source) => Number(/\d{4}$/.exec(taken)?.[0] ?? 0);
/** Clearly sharper ones first, among equals the newest. */
const step = ({ pixel }: Source) => Math.round(2 * Math.log2(pixel / (FOOT / 2)));
export const best = (a: Source, b: Source) => step(a) - step(b) || year(b) - year(a) || a.pixel - b.pixel;

/** Whether an outline has all of a box, a part of it, or nothing. */
function covers({ area, rings, box }: Ready, west: number, south: number, east: number, north: number): 'all' | 'part' | 'none' {
  if (area === undefined) return 'all';
  if (box[0] > east || box[2] < west || box[1] > north || box[3] < south) return 'none';
  const cut = rings.some((ring) => ring.some(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    return Math.min(ax, bx) < east && Math.max(ax, bx) > west && Math.min(ay, by) < north && Math.max(ay, by) > south;
  }));
  return cut ? 'part' : inside([west, south], rings) ? 'all' : 'none';
}
/** The pictures of a source for a tile of `pixels` across. */
export function sheetOf(source: Ready, [z, x, y]: TileId, pixels: number): Sheet {
  const [west, north] = corner(z, x, y), wide = AROUND / 2 ** z;
  if (source.url.includes('{box}')) {
    const size = Math.min(pixels, Math.ceil((wide * Math.cos(2 * Math.atan(Math.exp(((north - wide / 2) / AROUND) * 2 * Math.PI)) - Math.PI / 2)) / source.pixel)), s = pixels / size;
    const url = source.url.replace('{box}', [west, north - wide, west + wide, north].map((v) => v.toFixed(2)).join()).replace('{size}', `${size},${size}`);
    return { size, across: 1, down: 1, pictures: [{ url, at: [0, 0] }], matrix: [s, 0, 0, s, 0, 0] };
  }
  const grid = source.grid ?? { from: [-AROUND / 2, AROUND / 2], size: SIZE, first: 0, levels: Array.from({ length: source.closest! + 1 }, (_, i) => AROUND / SIZE / 2 ** i) };
  const to = (p: Spot) => (source.to ? source.to.forward(p) as Spot : p);
  // The tile in the grid: from its first corner, along the top, and down the side.
  const from = to([west, north]), right = to([west + wide, north]), below = to([west, north - wide]);
  const [ax, ay, dx, dy] = [right[0] - from[0], right[1] - from[1], below[0] - from[0], below[1] - from[1]];
  const xs = [0, ax, dx, ax + dx].map((v) => v + from[0]), ys = [0, ay, dy, ay + dy].map((v) => v + from[1]);
  // The first level about as fine as the tile.
  const enough = (Math.hypot(ax, ay) / pixels) * 1.3, fine = grid.levels.findIndex((l) => l <= enough), level = fine < 0 ? grid.levels.length - 1 : fine;
  const unit = grid.levels[level], span = unit * grid.size, hair = span * 1e-6;
  const col = Math.floor((Math.min(...xs) + hair - grid.from[0]) / span), row = Math.floor((grid.from[1] - Math.max(...ys) + hair) / span);
  const across = Math.floor((Math.max(...xs) - hair - grid.from[0]) / span) - col + 1, down = Math.floor((grid.from[1] - Math.min(...ys) - hair) / span) - row + 1;
  const pictures = Array.from({ length: across * down }, (_, i): Sheet['pictures'][number] => {
    const at: Spot = [i % across, Math.floor(i / across)];
    return { url: source.url.replace('{z}', `${grid.first + level}`).replace('{y}', `${row + at[1]}`).replace('{x}', `${col + at[0]}`), at };
  });
  // From the grid to pixels of the tile.
  const all = (ax * dy - ay * dx) / pixels, a = dy / all, b = -ay / all, c = -dx / all, d = ax / all, sx = grid.from[0] + col * span - from[0], sy = grid.from[1] - row * span - from[1];
  return { size: grid.size, across, down, pictures, matrix: [a * unit, b * unit, -c * unit, -d * unit, a * sx + c * sy, b * sx + d * sy] };
}
/** Where someone can read about the pictures of a source. */
export const siteOf = ({ site, terms, url }: Source) => site ?? terms ?? /^.*?\/(Map|Image)Server/.exec(url)?.[0] ?? new URL(url).origin;
/** The sources with pictures of any of a box, in meters of the map, at a zoom. */
export const sourcesIn = (sources: Ready[], z: number, [west, south, east, north]: Ready['box']) =>
  sources.filter((s) => (s.area === undefined || z >= (s.from ?? FROM)) && covers(s, west, south, east, north) !== 'none');
export interface Layer { source: Ready; sheet: Sheet; outline?: Spot[][] }
/** What there is for a tile, in the order of the sources. With an outline, it has only that part. */
export function layersOf(sources: Ready[], tile: TileId, pixels: number): Layer[] {
  const [z, x, y] = tile, [west, north] = corner(z, x, y), wide = AROUND / 2 ** z, box: Ready['box'] = [west, north - wide, west + wide, north];
  return sourcesIn(sources, z, box).map((source) => ({
    source, sheet: sheetOf(source, tile, pixels),
    ...(covers(source, ...box) === 'part' && { outline: source.rings.map((ring) => ring.map(([a, b]): Spot => [((a - west) / wide) * pixels, ((north - b) / wide) * pixels])) }),
  }));
}

/** Blocks of this many pixels are looked at as one. */
const BLOCK = 16;
/** So many blocks next to each other are no roof or shadow. */
const HOLE = 40;
/**
 * Clears the parts of a picture that have nothing in them: servers fill them with plain white or black, in places next to real pictures.
 * Gives back whether all of it is there, and whether any is.
 */
export function clearEmpty(data: Uint8ClampedArray, width: number, height: number): { whole: boolean; some: boolean; cleared: boolean } {
  const across = Math.ceil(width / BLOCK), down = Math.ceil(height / BLOCK), kind = new Uint8Array(across * down);
  const plain = (bx: number, by: number) => {
    let seen = 0;
    for (let y = by * BLOCK; y < Math.min(height, (by + 1) * BLOCK); y += 3) for (let x = bx * BLOCK; x < Math.min(width, (bx + 1) * BLOCK); x += 3) {
      const i = 4 * (y * width + x), [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const now = data[i + 3] < 8 ? 1 : Math.min(r, g, b) >= 253 ? 2 : Math.max(r, g, b) <= 2 ? 3 : 0;
      if (now === 0 || (seen !== 0 && seen !== now)) return 0;
      seen = now;
    }
    return seen;
  };
  for (let i = 0; i < kind.length; i++) kind[i] = plain(i % across, Math.floor(i / across));
  const done = new Uint8Array(kind.length);
  let empty = 0, cleared = false;
  for (let i = 0; i < kind.length; i++) {
    if (kind[i] === 0 || done[i]) continue;
    const all = [i];
    done[i] = 1;
    for (let k = 0; k < all.length; k++) {
      const x = all[k] % across, y = Math.floor(all[k] / across);
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const j = v * across + u;
        if (u >= 0 && v >= 0 && u < across && v < down && !done[j] && kind[j] === kind[i]) { done[j] = 1; all.push(j); }
      }
    }
    if (kind[i] !== 1 && all.length < Math.min(HOLE, kind.length)) continue;
    empty += all.length;
    if (kind[i] === 1) continue;
    cleared = true;
    for (const at of all) for (let y = Math.floor(at / across) * BLOCK; y < Math.min(height, (Math.floor(at / across) + 1) * BLOCK); y++) {
      const start = 4 * (y * width + (at % across) * BLOCK);
      data.fill(0, start, Math.min(4 * (y + 1) * width, start + 4 * BLOCK));
    }
  }
  return { whole: empty === 0, some: empty < kind.length, cleared };
}

/** What is told about a source. */
export interface Offer extends Pick<Source, 'id' | 'name' | 'taken' | 'pixel' | 'dates'> { site: string }
/** Where a picture is from, when it was taken, and how many meters wide its pixels are. */
export interface About { from: string; taken: string; pixel: number; site: string }
/** Finds out about the picture of a source at a spot. `ask` gets an address and gives back what is there. */
export async function aboutPicture({ name, taken, pixel, dates, site }: Offer, lon: number, lat: number, ask: (url: string) => Promise<any>): Promise<About> {
  const plain = { from: name, taken: taken || 'date unknown', pixel, site };
  if (!dates) return plain;
  const found = await ask(`${dates}?geometry=${lon.toFixed(5)},${lat.toFixed(5)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&where=Category%3D1&outFields=Name,QQDATE&returnGeometry=false&f=json`);
  if (!Array.isArray(found?.features)) throw new Error('No answer about the picture');
  // The name ends in the size of a pixel in centimeters and the date.
  for (const { attributes: { Name, QQDATE } } of found.features) {
    const size = /_(\d{3})_\d{8}/.exec(Name)?.[1];
    if (size && QQDATE) return { from: name, taken: new Date(QQDATE).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }), pixel: Number(size) / 100, site };
  }
  return plain;
}
