/** Puts together the tiles of the aerial view away from the page, so that moving the map stays smooth. */
import areas from './aerial-areas.json';
import sources from './aerial-sources.json';
import { type Areas, type Layer, type Offer, type Ready, type Sheet, type Source, best, clearEmpty, layersOf, ready, siteOf, sourcesIn } from './aerial-tile.ts';
import type { TileId } from './traffic-tile.ts';

/** A tile to make without the sources that are `off`; or the question which sources have pictures of a box, in meters of the map, at a zoom. With neither, it is no longer needed. */
export interface Wanted { id: number; tile?: TileId; pixels?: number; off?: string[]; view?: { z: number; box: Ready['box'] } }
/** `made` is null if there was no answer. `owners` has a number for each of 16 by 16 parts of the tile: the place in `sources` of the one seen there, or 255. */
export interface Made { id: number; made?: ImageBitmap | null; owners?: Uint8Array; sources?: Offer[] }
const offer = (s: Ready): Offer => ({ id: s.id, name: s.name, taken: s.taken, pixel: s.pixel, dates: s.dates, site: siteOf(s) });

const all: Ready[] = (sources as Source[]).map((s) => ready(s, areas as Areas)).sort(best);

/** Tiles worked on at once, so that those in view are not behind many that no longer are. */
const AT_ONCE = 6;
/** Pictures kept: the next tile needs some of the same. */
const KEPT = 120;
/** So many milliseconds are enough for a picture. Another source is there sooner. */
const PATIENCE = 7000;
/** After failing this often in a row, a source is left out for a minute. */
const FAILS = 4, REST = 60_000;
const troubled = new Map<string, { fails: number; until: number }>();
const pictures = new Map<string, Promise<ImageBitmap | null>>();
/** Null where the source has none. Fails without a connection. */
function picture(source: Ready, url: string): Promise<ImageBitmap | null> {
  let found = pictures.get(url);
  if (found) pictures.delete(url);
  else {
    found = (source.fresh ? fromShelf(url) : get(url)).then(async (r) => {
      if (r.status >= 500 || r.status === 429) throw new Error(`${r.status} from ${url}`);
      // Some say that there is none in a text, and some do not say that what they send is a picture.
      const made = r.ok && !/^(text|application\/json)/.test(r.headers.get('content-type') ?? '') ? await r.blob().then((b) => (b.size > 0 ? createImageBitmap(b) : null)) : null;
      troubled.delete(source.id);
      return made;
    });
    found.catch(() => {
      pictures.delete(url);
      const fails = (troubled.get(source.id)?.fails ?? 0) + 1;
      troubled.set(source.id, { fails, until: fails >= FAILS ? Date.now() + REST : 0 });
    });
  }
  pictures.set(url, found);
  if (pictures.size > KEPT) pictures.delete(pictures.keys().next().value!);
  return found;
}
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(PATIENCE) });
/** Tiles kept on the device, about 20 KB each. */
const STORED = 3000;
const shelf = caches.open('aerial').catch(() => null);
let stored = 0;
/** For servers that only let other sites use a tile the first time its address is asked for: it is a new one each time, and tiles are kept here, to not ask for them again. */
async function fromShelf(url: string): Promise<Response> {
  const kept = await shelf, known = await kept?.match(url);
  if (known) return known;
  const r = await get(`${url}?${crypto.randomUUID()}`);
  // Without room for it, it is only shown.
  if (r.ok && kept) void kept.put(url, r.clone()).then(() => (++stored % 200 === 1 ? tidy(kept) : undefined)).catch(() => {});
  return r;
}
async function tidy(kept: Cache) { const all = await kept.keys(); for (const old of all.slice(0, Math.max(0, all.length - STORED))) await kept.delete(old); }
/** A sheet in one piece, so that no lines show between its pictures once it is turned. `whole` is false if some of it is missing. */
async function joined(source: Ready, { size, across, down, pictures: parts }: Sheet) {
  const got = await Promise.allSettled(parts.map((p) => picture(source, p.url)));
  const canvas = new OffscreenCanvas(size * across, size * down), pen = canvas.getContext('2d', { willReadFrequently: source.area !== undefined })!;
  let some = false, whole = true;
  got.forEach((g, i) => {
    if (g.status === 'fulfilled' && g.value) { pen.drawImage(g.value, parts[i].at[0] * size, parts[i].at[1] * size, size, size); some = true; } else whole = false;
  });
  if (some && source.area !== undefined) {
    const image = pen.getImageData(0, 0, canvas.width, canvas.height), is = clearEmpty(image.data, canvas.width, canvas.height);
    if (is.cleared) pen.putImageData(image, 0, 0);
    ({ some } = is);
    whole &&= is.whole;
  }
  return { canvas, some, whole, failed: got.some((g) => g.status === 'rejected') };
}
/** Each tile is told apart in this many parts across. */
const PARTS = 16;
async function make(tile: TileId, pixels: number, off: string[] = []): Promise<Omit<Made, 'id'>> {
  const canvas = new OffscreenCanvas(pixels, pixels), pen = canvas.getContext('2d')!, parts: (Layer & { drawn: ReturnType<typeof joined> })[] = [];
  for (const layer of layersOf(all.filter((s) => !off.includes(s.id)), tile, pixels)) {
    if ((troubled.get(layer.source.id)?.until ?? 0) > Date.now()) continue;
    const drawn = joined(layer.source, layer.sheet);
    parts.push({ ...layer, drawn });
    // What it leaves out is seen through it, so the next one is only needed if there is something.
    if (!layer.outline && (await drawn).whole) break;
  }
  const small = new OffscreenCanvas(PARTS, PARTS).getContext('2d', { willReadFrequently: true })!, owners = new Uint8Array(PARTS ** 2).fill(255), sources: Offer[] = [];
  let failed = parts.length === 0;
  // From the top down, each one behind those before.
  for (const { source, sheet, drawn, outline } of parts) {
    const p = await drawn;
    failed ||= p.failed;
    if (!p.some) continue;
    for (const [to, scale] of [[pen, 1], [small, PARTS / pixels]] as const) {
      to.save();
      to.globalCompositeOperation = 'destination-over';
      to.imageSmoothingQuality = 'high';
      to.scale(scale, scale);
      if (outline) { to.beginPath(); for (const ring of outline) { ring.forEach((at, i) => (i === 0 ? to.moveTo(...at) : to.lineTo(...at))); to.closePath(); } to.clip('evenodd'); }
      to.transform(...sheet.matrix);
      to.drawImage(p.canvas, 0, 0);
      to.restore();
    }
    const { data } = small.getImageData(0, 0, PARTS, PARTS);
    let seen = false;
    owners.forEach((o, i) => { if (o === 255 && data[4 * i + 3] > 127) { owners[i] = sources.length; seen = true; } });
    if (seen) sources.push(offer(source));
  }
  return { made: sources.length > 0 || !failed ? canvas.transferToImageBitmap() : null, owners, sources };
}
const waiting = new Map<number, Wanted & { tile: TileId; pixels: number }>();
let busy = 0;
const post = (m: Made, moved: Transferable[] = []) => (self as unknown as Worker).postMessage(m, moved);
function next() {
  // The last ones asked for are the most likely to be in view.
  while (busy < AT_ONCE && waiting.size > 0) {
    const { id, tile, pixels, off } = [...waiting.values()].at(-1)!;
    waiting.delete(id);
    busy++;
    make(tile, pixels, off).catch((e) => { console.warn(e); return { made: null }; }).then((m) => {
      busy--;
      post({ id, ...m }, m.made ? [m.made] : []);
      next();
    });
  }
}
self.onmessage = ({ data }: MessageEvent<Wanted>) => {
  const { id, tile, pixels, view } = data;
  if (view) post({ id, sources: sourcesIn(all, view.z, view.box).map(offer) });
  else if (tile && pixels) waiting.set(id, { ...data, tile, pixels });
  else waiting.delete(id);
  next();
};
