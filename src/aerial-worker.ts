/** Puts together the tiles of the aerial view away from the page, so that moving the map stays smooth. */
import { CITY, type Sheet, cityOf, countryOf } from './aerial-tile.ts';
import type { TileId } from './traffic-tile.ts';

/** Without a tile, it is no longer needed. */
export interface Wanted { id: number; tile?: TileId; pixels?: number }
/** `made` is null if there was no answer. */
export interface Made { id: number; made: ImageBitmap | null }

/** Tiles worked on at once, so that those in view are not behind many that no longer are. */
const AT_ONCE = 6;
/** Pictures kept: the next tile needs some of the same. */
const KEPT = 120;
const pictures = new Map<string, Promise<ImageBitmap | null>>();
/** Null where the source has none. Fails without a connection. */
function picture(url: string): Promise<ImageBitmap | null> {
  let found = pictures.get(url);
  if (found) pictures.delete(url);
  else {
    found = (url.startsWith(CITY) ? fromCity(url) : fetch(url)).then(async (r) => {
      if (r.status >= 500) throw new Error(`${r.status} from ${url}`);
      return r.ok && r.headers.get('content-type')?.startsWith('image/') ? createImageBitmap(await r.blob()) : null;
    });
    found.catch(() => pictures.delete(url));
  }
  pictures.set(url, found);
  if (pictures.size > KEPT) pictures.delete(pictures.keys().next().value!);
  return found;
}
/** Tiles of the city kept on the device, about 20 KB each. */
const STORED = 3000;
const shelf = caches.open('aerial').catch(() => null);
let stored = 0;
/**
 * The cache in front of the city's server leaves out that other sites may use a tile, for all but the first time an address is asked for.
 * So each time it is a new address, and tiles are kept here instead, to not ask for them again.
 */
async function fromCity(url: string): Promise<Response> {
  const kept = await shelf, known = await kept?.match(url);
  if (known) return known;
  const r = await fetch(`${url}?${crypto.randomUUID()}`);
  // Without room for it, it is only shown.
  if (r.ok && kept) void kept.put(url, r.clone()).then(() => (++stored % 200 === 1 ? tidy(kept) : undefined)).catch(() => {});
  return r;
}
async function tidy(kept: Cache) { const all = await kept.keys(); for (const old of all.slice(0, Math.max(0, all.length - STORED))) await kept.delete(old); }
/** A sheet in one piece, so that no lines show between its pictures once it is turned. `whole` is false if some are missing. */
async function joined({ size, across, down, pictures: parts }: Sheet) {
  const got = await Promise.allSettled(parts.map((p) => picture(p.url)));
  const canvas = new OffscreenCanvas(size * across, size * down), pen = canvas.getContext('2d')!;
  let some = false, whole = true;
  got.forEach((g, i) => {
    if (g.status === 'fulfilled' && g.value) { pen.drawImage(g.value, parts[i].at[0] * size, parts[i].at[1] * size, size, size); some = true; } else whole = false;
  });
  return { canvas, some, whole, failed: got.some((g) => g.status === 'rejected') };
}
async function make(tile: TileId, pixels: number): Promise<ImageBitmap | null> {
  const city = cityOf(tile, pixels), canvas = new OffscreenCanvas(pixels, pixels), pen = canvas.getContext('2d')!;
  const own = city && joined(city.sheet), sheets = !city || city.outline || !(await own!).whole ? countryOf(tile, pixels) : [];
  const parts = [...sheets.map((sheet) => ({ sheet, drawn: joined(sheet), outline: undefined })), ...(city ? [{ ...city, drawn: own! }] : [])];
  pen.imageSmoothingQuality = 'high';
  let some = false, failed = false;
  for (const { sheet, drawn, outline } of parts) {
    const p = await drawn;
    failed ||= p.failed;
    if (!p.some) continue;
    some = true;
    pen.save();
    if (outline) { pen.beginPath(); for (const at of outline) pen.lineTo(...at); pen.clip(); }
    pen.setTransform(...sheet.matrix);
    pen.drawImage(p.canvas, 0, 0);
    pen.restore();
  }
  return some || !failed ? canvas.transferToImageBitmap() : null;
}
const waiting = new Map<number, Required<Wanted>>();
let busy = 0;
function next() {
  // The last ones asked for are the most likely to be in view.
  while (busy < AT_ONCE && waiting.size > 0) {
    const { id, tile, pixels } = [...waiting.values()].at(-1)!;
    waiting.delete(id);
    busy++;
    make(tile, pixels).catch((e) => { console.warn(e); return null; }).then((made) => {
      busy--;
      (self as unknown as Worker).postMessage({ id, made } satisfies Made, made ? [made] : []);
      next();
    });
  }
}
self.onmessage = ({ data }: MessageEvent<Wanted>) => {
  if (data.tile) waiting.set(data.id, data as Required<Wanted>); else waiting.delete(data.id);
  next();
};
