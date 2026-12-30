/**
 * Works out which pictures make up one tile of the aerial view. In and around Austin they are those of the city, which come in tiles of the
 * Texas state plane: slightly turned from those of the map. Elsewhere they are those of the federal government.
 */
import proj4 from 'proj4';
import { AUSTIN } from './austin.ts';
import type { TileId } from './traffic-tile.ts';

type Spot = [number, number];
/** Turns pixels of a picture into pixels of the tile, in the order a canvas takes it. */
export type Matrix = [number, number, number, number, number, number];
/** Pictures side by side: `size` pixels each, `at` counted from the first. */
export interface Sheet { size: number; across: number; down: number; pictures: { url: string; at: Spot }[]; matrix: Matrix }

const AROUND = 2 * 20037508.342789244;
const TEXAS = proj4('EPSG:3857', '+proj=lcc +lat_0=29.6666666666667 +lon_0=-100.333333333333 +lat_1=31.8833333333333 +lat_2=30.1166666666667 +x_0=699999.999898399 +y_0=3000000 +datum=NAD83 +units=us-ft +no_defs');
/** From this zoom on, a tile is small enough to only be turned and stretched, not bent. */
const CITY_FROM = 12;
/** The city's tiles: where the first one starts, feet in a pixel of the largest, and the closest zoom. That one has all the detail of the pictures. */
export const CITY = 'https://maps.austintexas.gov/image/rest/services/MapTiled/AerialImagery/MapServer/tile', FIRST: Spot = [-124805500, 172281000], COARSE = 1600 / 3, CLOSEST = 10;
export const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile', USGS_CLOSEST = 16;
/** A survey of the whole country every other year. Its pixels are this many meters wide in some states, and twice as many in others. */
const SURVEY = 'https://apps.geo.fpac.usda.gov/geo-imagery/rest/services/naip/conus_naip/ImageServer/exportImage', SURVEY_PIXEL = 0.3;
const SIZE = 256;

/** The corner of a tile, in meters of the map. */
const corner = (z: number, x: number, y: number): Spot => [(x / 2 ** z - 0.5) * AROUND, (0.5 - y / 2 ** z) * AROUND];

/** A tile in feet of the state plane: from its first corner, along the top, and down the side. */
function inTexas([z, x, y]: TileId) {
  const [from, right, below] = [corner(z, x, y), corner(z, x + 1, y), corner(z, x, y + 1)].map((p) => TEXAS.forward(p) as Spot);
  return { from, across: [right[0] - from[0], right[1] - from[1]] as Spot, down: [below[0] - from[0], below[1] - from[1]] as Spot };
}
function inside([x, y]: Spot, ring: Spot[]): boolean {
  let is = false;
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) is = !is;
  });
  return is;
}
/** The city's pictures for a tile of `pixels` across, and their outline if they do not fill it. Null where there are none. */
export function cityOf(tile: TileId, pixels: number): { sheet: Sheet; outline?: Spot[] } | null {
  if (tile[0] < CITY_FROM) return null;
  const { from, across, down } = inTexas(tile);
  const corners = [0, 1, 2, 3].map((i): Spot => [from[0] + (i & 1) * across[0] + (i >> 1) * down[0], from[1] + (i & 1) * across[1] + (i >> 1) * down[1]]);
  const [xs, ys] = [0, 1].map((k) => corners.map((c) => c[k])), west = Math.min(...xs), east = Math.max(...xs), south = Math.min(...ys), north = Math.max(...ys);
  const cut = AUSTIN.some(([ax, ay], i) => {
    const [bx, by] = AUSTIN[(i + 1) % AUSTIN.length];
    return Math.min(ax, bx) < east && Math.max(ax, bx) > west && Math.min(ay, by) < north && Math.max(ay, by) > south;
  });
  if (!cut && !inside(from, AUSTIN)) return null;
  // The first level about as fine as the tile.
  const level = Math.max(0, Math.min(CLOSEST, Math.ceil(Math.log2(COARSE / ((Math.hypot(...across) / pixels) * 1.3))))), foot = COARSE / 2 ** level, wide = foot * SIZE;
  const col = Math.floor((west - FIRST[0]) / wide), row = Math.floor((FIRST[1] - north) / wide), cols = Math.floor((east - FIRST[0]) / wide) - col + 1, rows = Math.floor((FIRST[1] - south) / wide) - row + 1;
  const pictures = Array.from({ length: cols * rows }, (_, i) => ({ url: `${CITY}/${level}/${row + Math.floor(i / cols)}/${col + (i % cols)}`, at: [i % cols, Math.floor(i / cols)] as Spot }));
  // From feet to pixels of the tile.
  const all = (across[0] * down[1] - across[1] * down[0]) / pixels, a = down[1] / all, b = -across[1] / all, c = -down[0] / all, d = across[0] / all;
  const place = ([x, y]: Spot): Spot => [a * (x - from[0]) + c * (y - from[1]), b * (x - from[0]) + d * (y - from[1])];
  const start = place([FIRST[0] + col * wide, FIRST[1] - row * wide]);
  return { sheet: { size: SIZE, across: cols, down: rows, pictures, matrix: [a * foot, b * foot, -c * foot, -d * foot, ...start] }, ...(cut && { outline: AUSTIN.map(place) }) };
}
/** How far one pixel of the closest tiles of the USGS is from the next, on the map. */
const USGS_PIXEL = AROUND / 2 ** USGS_CLOSEST / SIZE;
/** The pictures of the federal government for a tile, the finer ones last. */
export function countryOf([z, x, y]: TileId, pixels: number): Sheet[] {
  const level = Math.min(USGS_CLOSEST, z + Math.log2(pixels / SIZE)), n = 2 ** (level - z), found: Sheet[] = [];
  if (n >= 1) {
    const pictures = Array.from({ length: n * n }, (_, i) => ({ url: `${USGS}/${level}/${y * n + Math.floor(i / n)}/${x * n + (i % n)}`, at: [i % n, Math.floor(i / n)] as Spot })), s = pixels / (n * SIZE);
    found.push({ size: SIZE, across: n, down: n, pictures, matrix: [s, 0, 0, s, 0, 0] });
  } else {
    const s = pixels / (n * SIZE), left = Math.floor(x * n), top = Math.floor(y * n);
    found.push({ size: SIZE, across: 1, down: 1, pictures: [{ url: `${USGS}/${level}/${top}/${left}`, at: [0, 0] }], matrix: [s, 0, 0, s, (left / n - x) * pixels, (top / n - y) * pixels] });
  }
  const meters = AROUND / 2 ** z;
  if (meters / pixels < USGS_PIXEL * 0.9) {
    const size = Math.min(pixels, Math.ceil(meters / SURVEY_PIXEL)), [west, north] = corner(z, x, y), s = pixels / size;
    const url = `${SURVEY}?bbox=${[west, north - meters, west + meters, north].map((v) => v.toFixed(2))}&bboxSR=3857&imageSR=3857&size=${size},${size}&format=jpgpng&f=image`;
    found.push({ size, across: 1, down: 1, pictures: [{ url, at: [0, 0] }], matrix: [s, 0, 0, s, 0, 0] });
  }
  return found;
}

/** Where a picture is from, when it was taken, and how many meters wide its pixels are. */
export interface About { from: string; taken: string; pixel: number }
/** Finds out about the best picture there is of a spot, which is the one seen close up. `ask` gets an address and gives back what is there. */
export async function aboutPicture(lon: number, lat: number, ask: (url: string) => Promise<any>): Promise<About> {
  if (inside(TEXAS.forward(proj4('EPSG:4326', 'EPSG:3857', [lon, lat])) as Spot, AUSTIN)) return { from: 'City of Austin', taken: 'January 2025', pixel: 0.1524 };
  const found = await ask(`${SURVEY.replace('exportImage', 'query')}?geometry=${lon.toFixed(5)},${lat.toFixed(5)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&where=Category%3D1&outFields=Name,QQDATE&returnGeometry=false&f=json`);
  // An answer without pictures means that the survey has none there. Anything else is no answer.
  if (!Array.isArray(found?.features)) throw new Error('No answer about the picture');
  // The name ends in the size of a pixel in centimeters and the date.
  for (const { attributes: { Name, QQDATE } } of found.features) {
    const size = /_(\d{3})_\d{8}/.exec(Name)?.[1];
    if (size && QQDATE) return { from: 'USDA', taken: new Date(QQDATE).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }), pixel: Number(size) / 100 };
  }
  return { from: 'USGS', taken: 'date unknown', pixel: USGS_PIXEL * Math.cos((lat * Math.PI) / 180) };
}
