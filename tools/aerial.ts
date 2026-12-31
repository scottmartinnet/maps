/**
 * Adds to the sources of the aerial view, and checks them.
 *
 *     node tools/aerial.ts add <address of an ArcGIS service> <codes of its counties or states> [name]
 *     node tools/aerial.ts check [id…]     asks each for pictures the way the app does, and tells how many people they cover
 *     node tools/aerial.ts areas           draws the outlines anew, after changing an area by hand
 *
 * Codes are those of the census: 53 is Washington, 53033 is King County. What `add` finds out goes into src/aerial-sources.json, to be
 * looked over there: above all the date, the size of a pixel and the license. Other servers with ready-made tiles can be added by hand.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { type Areas, type Grid, type Ready, type Source, inside, onMap, ready, sheetOf } from '../src/aerial-tile.ts';
import type { TileId } from '../src/traffic-tile.ts';

const HERE = new URL('..', import.meta.url), SOURCES = new URL('src/aerial-sources.json', HERE), AREAS = new URL('src/aerial-areas.json', HERE), DATA = new URL('data/aerial/', HERE);
const SITE = 'https://maps.scottmartin.net', HALF = 20037508.342789244;
type Spot = [number, number];
interface Tract { county: string; people: number; lon: number; lat: number }

const get = (url: string, seconds = 12, origin = true) => fetch(url, { headers: { 'User-Agent': 'aerial-check', ...(origin && { Origin: SITE }) }, signal: AbortSignal.timeout(seconds * 1000) });
/** Its size, or 0 if it is no JPEG, PNG or WebP. Some servers do not say what they send, or send tiles in a format that browsers do not know. */
const isPicture = (data: ArrayBuffer) => (['ffd8', '8950', '5249'].includes(Buffer.from(data.slice(0, 2)).toString('hex')) ? data.byteLength : 0);
/** Does many things at once, but not many at the same server. */
export async function each<T, R>(items: T[], server: (item: T) => string, act: (item: T) => Promise<R>, atOnce = 80, there = 4): Promise<R[]> {
  const results: R[] = [], left = items.map((_, i) => i), busy = new Map<string, number>();
  const work = async () => {
    while (left.length > 0) {
      const k = left.findIndex((i) => (busy.get(server(items[i])) ?? 0) < there);
      if (k < 0) { await new Promise((r) => setTimeout(r, 20)); continue; }
      const [i] = left.splice(k, 1), host = server(items[i]);
      busy.set(host, (busy.get(host) ?? 0) + 1);
      results[i] = await act(items[i]);
      busy.set(host, busy.get(host)! - 1);
    }
  };
  await Promise.all(Array.from({ length: atOnce }, work));
  return results;
}
/** Where people live: the center of each part of a county that the census counts, about 4,000 people each. */
export async function tracts(): Promise<Tract[]> {
  const file = new URL('tracts.txt', DATA);
  if (!existsSync(file)) {
    await mkdir(DATA, { recursive: true });
    await writeFile(file, await (await get('https://www2.census.gov/geo/docs/reference/cenpop2020/tract/CenPop2020_Mean_TR.txt', 60)).text());
  }
  // Without the islands, as the maps are of the states.
  return (await readFile(file, 'utf8')).replace(/^\uFEFF/, '').trim().split('\n').slice(1).map((l) => l.trim().split(',')).filter(([state]) => Number(state) < 57)
    .map(([state, county, , people, lat, lon]) => ({ county: state + county, people: Number(people), lon: Number(lon), lat: Number(lat) }));
}
const within = (area: string | undefined, county: string) => area === undefined || area.split(' ').some((code) => county.startsWith(code));

// Outlines ----------------------------------------------------------------------------------------
/** Counties and states next to each other in one piece: the borders between them are in the outlines of both. */
export function merged(rings: Spot[][]): Spot[][] {
  const key = (p: Spot) => p.map((v) => v.toFixed(6)).join(), from = new Map<string, Spot[]>(), sides = new Set<string>();
  for (const ring of rings) ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; if (key(p) !== key(q)) sides.add(`${key(p)} ${key(q)}`); });
  for (const side of sides) {
    const [p, q] = side.split(' ');
    if (!sides.has(`${q} ${p}`)) from.set(p, [...(from.get(p) ?? []), q.split(',').map(Number) as Spot]);
  }
  const made: Spot[][] = [];
  for (const [start] of from) while (from.get(start)?.length) {
    const ring: Spot[] = [];
    for (let at = start; from.get(at)?.length;) { const to = from.get(at)!.pop()!; ring.push(to); at = key(to); if (at === start) break; }
    made.push(ring);
  }
  return made;
}
/** With fewer points, none of those left out further than `most` from the line. */
export function simpler(line: Spot[], most: number): Spot[] {
  const [a, b] = [line[0], line.at(-1)!], squeeze = Math.cos((a[1] * Math.PI) / 180), dx = (b[0] - a[0]) * squeeze, dy = b[1] - a[1], long = Math.hypot(dx, dy);
  let far = 0, at = 0;
  line.forEach((p, i) => {
    const x = (p[0] - a[0]) * squeeze, y = p[1] - a[1], off = long === 0 ? Math.hypot(x, y) : Math.abs(x * dy - y * dx) / long;
    if (off > far) { far = off; at = i; }
  });
  return far <= most ? [a, b] : [...simpler(line.slice(0, at + 1), most).slice(0, -1), ...simpler(line.slice(at), most)];
}
const flat = (ring: Spot[]) => {
  let [x, y] = [0, 0];
  return ring.flatMap((p) => { const [u, v] = p.map((d) => Math.round(d * 1000)), step = [u - x, v - y]; [x, y] = [u, v]; return step; });
};
async function outline(area: string): Promise<number[][]> {
  const rings: Spot[][] = [];
  for (const [layer, codes] of [[1, area.split(' ').filter((c) => c.length === 5)], [0, area.split(' ').filter((c) => c.length === 2)]] as [number, string[]][]) {
    for (let i = 0; i < codes.length; i += 12) {
      const some = codes.slice(i, i + 12), where = encodeURIComponent(`GEOID IN (${some.map((c) => `'${c}'`)})`);
      const { features } = await (await get(`https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/${layer}/query?where=${where}&outFields=GEOID&outSR=4326&geometryPrecision=6&f=json`, 90)).json();
      if (features?.length !== some.length) throw new Error(`The census does not know all of ${some}`);
      for (const f of features) for (const ring of f.geometry.rings) rings.push(ring.slice(0, -1));
    }
  }
  // Small islands and holes are within what the larger outlines get wrong. The largest one always stays.
  const size = (ring: Spot[]) => Math.abs(ring.reduce((sum, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return sum + x * v - u * y; }, 0)) / 2;
  const all = merged(rings).sort((a, b) => size(b) - size(a));
  return all.filter((r, i) => i === 0 || size(r) > 2e-4).map((r) => flat(simpler([...r, r[0]], 0.0015).slice(0, -1)));
}
export async function drawAreas(sources: Source[]) {
  const had: Areas = existsSync(AREAS) ? JSON.parse(await readFile(AREAS, 'utf8')) : {}, wanted = [...new Set(sources.flatMap((s) => s.area ?? []))].sort();
  const all = await each(wanted, () => '', async (area) => {
    if (had[area]) return had[area];
    if (!/^[\d ]+$/.test(area)) throw new Error(`There is no outline named ${area}`);
    for (let left = 3; ; left--) try { return await outline(area); } catch (e) { if (left === 0) throw e; }
  }, 8, 8);
  await writeFile(AREAS, `{\n${wanted.map((area, i) => `${JSON.stringify(area)}: ${JSON.stringify(all[i])}`).join(',\n')}\n}\n`);
}

// Adding ------------------------------------------------------------------------------------------
const projections = new Map<string, Promise<string>>();
async function projection(of: { wkid?: number; latestWkid?: number; wkt?: string }): Promise<string> {
  const id = of.latestWkid ?? of.wkid;
  if (!id) return of.wkt!;
  if (!projections.has(`${id}`)) projections.set(`${id}`, get(`https://epsg.io/${id}.proj4`, 20).then(async (r) => (await r.text()).trim()));
  const text = await projections.get(`${id}`)!;
  if (!text.startsWith('+proj')) throw new Error(`No projection ${id}: ${text.slice(0, 60)}`);
  // A shift between datums is of about a meter, and not all servers count it the same way.
  return text.replace(/\+towgs84=\S+ /, '');
}
const plain = (text?: string | null) => (text ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
/** What can be found out about a service, as far as the app needs it. */
export async function describe(url: string, area: string, people: Tract[], name?: string): Promise<Source> {
  const about = await (await get(`${url}?f=json`, 25)).json(), tiles = about.tileInfo;
  if (about.error) throw new Error(about.error.message);
  const last = url.split('/').at(-2)!, dated = /20[12]\d(?!.*20[12]\d)/.exec(last)?.[0] ?? '', item = about.serviceItemId ? await (await get(`https://www.arcgis.com/sharing/rest/content/items/${about.serviceItemId}?f=json`, 20)).json().catch(() => null) : null;
  const terms = plain(item?.licenseInfo), credit = plain(about.copyrightText);
  const source: Source = {
    id: last.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name: name ?? last, taken: dated, pixel: /(^|\D)3_?in/i.test(url) ? 0.0762 : 0.1524, area,
    url: `${url}/${url.endsWith('ImageServer') ? 'exportImage' : 'export'}?bbox={box}&bboxSR=3857&imageSR=3857&size={size}&format=${url.endsWith('ImageServer') ? 'jpgpng' : 'jpg'}&f=image`,
    license: terms.slice(0, 300) || `No terms stated${credit && `. Credit: ${credit}`}`, ...(item?.id && { terms: `https://www.arcgis.com/home/item.html?id=${item.id}` }),
  };
  if (!tiles) return source;
  const { x, y } = tiles.origin, wkid = tiles.spatialReference.latestWkid ?? tiles.spatialReference.wkid, lods: { level: number; resolution: number }[] = tiles.lods;
  const usual = wkid === 3857 && tiles.rows === 256 && Math.abs(x + HALF) < 1 && Math.abs(y - HALF) < 1 && lods.every((l) => Math.abs(l.resolution / (HALF / 128 / 2 ** l.level) - 1) < 1e-4);
  const grid: Grid | undefined = usual ? undefined : { projection: wkid === 3857 ? 'EPSG:3857' : await projection(tiles.spatialReference), from: [x, y], size: tiles.rows, first: lods[0].level, levels: lods.map((l) => l.resolution) };
  // The service lists levels that it has no tiles for.
  const there = people.filter((t) => within(area, t.county)), spots = Array.from({ length: 5 }, (_, i) => there[Math.floor(((i + 0.5) / 5) * there.length)]);
  const tried = await Promise.all(lods.map(async ({ level }, index) => {
    const ends: Source = { ...source, url: `${url}/tile/{z}/{y}/{x}`, ...(grid ? { grid: { ...grid, levels: grid.levels.slice(0, index + 1) } } : { closest: level }) };
    if (served(ends, spots[0].lat) > 1.5) return { ends, found: 0 };
    const found = await Promise.all(spots.map(async ({ lon, lat }) => {
      const r = await get(sheetOf(ready({ ...ends, area: undefined }, {}), tileAt(lon, lat, 23), 256).pictures[0].url).catch(() => null);
      return r?.ok && isPicture(await r.arrayBuffer()) > 2500;
    }));
    return { ends, found: found.filter(Boolean).length };
  }));
  // The closest ones may only be there for some places.
  const most = Math.max(...tried.map((t) => t.found)), chosen = tried.findLast((t) => t.found >= Math.max(2, most * 0.8))?.ends;
  if (!chosen) return source;
  // From far away the pictures of the country are used, so the first levels are not needed.
  if (chosen.grid) { const first = Math.max(0, chosen.grid.levels.findLastIndex((_, i) => served({ ...chosen, grid: { ...chosen.grid!, levels: chosen.grid!.levels.slice(0, i + 1) } }, spots[0].lat) >= 9)); chosen.grid = { ...chosen.grid, first: chosen.grid.first + first, levels: chosen.grid.levels.slice(first) }; }
  return { ...chosen, pixel: Math.max(chosen.pixel, served(chosen, spots[0].lat)) };
}
/** How many meters wide a pixel of the closest ready-made tiles is. They can be coarser than the pictures were. */
export function served({ closest, grid }: Source, lat: number): number {
  const squeeze = Math.cos((lat * Math.PI) / 180);
  if (closest !== undefined) return Math.round(((2 * HALF * squeeze) / 256 / 2 ** closest) * 1000) / 1000;
  if (!grid) return 0;
  const unit = grid.projection === 'EPSG:3857' ? squeeze : grid.projection.includes('longlat') ? 111320 : grid.projection.includes('us-ft') ? 0.3048006 : /units=ft/.test(grid.projection) ? 0.3048 : 1;
  return Math.round(grid.levels.at(-1)! * unit * 1000) / 1000;
}
export const tileAt = (lon: number, lat: number, z: number): TileId => { const [x, y] = onMap(lon, lat); return [z, Math.floor((x / (2 * HALF) + 0.5) * 2 ** z), Math.floor((0.5 - y / (2 * HALF)) * 2 ** z)]; };
/** One line for each, so that changes are easy to see. */
export const save = (sources: Source[]) => writeFile(SOURCES, `[\n${sources.map((s) => `  ${JSON.stringify(s)}`).join(',\n')}\n]\n`);
const load = async (): Promise<Source[]> => JSON.parse(await readFile(SOURCES, 'utf8'));

// Checking ----------------------------------------------------------------------------------------
const SHARP: [string, number][] = [['3 inches', 0.077], ['6 inches', 0.16], ['1 foot', 0.32], ['2 feet', 0.62]];
async function check(ids: string[]) {
  const all = await load(), areas: Areas = JSON.parse(await readFile(AREAS, 'utf8')), people = await tracts(), counties = Map.groupBy(people, (t) => t.county);
  const chosen = all.filter((s) => s.area !== undefined && (ids.length === 0 || ids.includes(s.id))).map((s) => ready(s, areas));
  const largest = [...counties].map(([county, t]) => ({ county, t, size: sum(t) })).sort((a, b) => b.size - a.size);
  // Those of a state are looked at in some of its counties, as they are much the same everywhere.
  const looks = chosen.flatMap((source) => {
    const its = largest.filter(({ county }) => (source.area === 'austin' ? county === '48453' : within(source.area, county))), each = its.length > 4 ? 2 : 4;
    return its.filter((_, i) => i % Math.ceil(its.length / 16) === 0).flatMap(({ county, t }) => {
      const inIt = t.filter((s) => inside(onMap(s.lon, s.lat), source.rings));
      return Array.from({ length: Math.min(each, inIt.length) }, (_, i) => ({ source, county, first: i === 0, at: inIt[Math.floor(((i + 0.5) / each) * inIt.length)] }));
    });
  });
  const answers = await each(looks, (l) => new URL(l.source.url.replace(/[{}]/g, '')).host, async ({ source, at, first }) => look(source, at, first));
  const share = new Map<string, number>();
  for (const source of chosen) {
    const own = looks.flatMap((l, i) => (l.source === source ? [{ county: l.county, ...answers[i] }] : [])), good = own.filter((a) => a.good), times = good.map((a) => a.ms).sort((a, b) => a - b);
    for (const [county, some] of Map.groupBy(own, (o) => o.county)) share.set(`${source.id} ${county}`, some.filter((s) => s.good).length / some.length);
    share.set(source.id, good.length / own.length);
    const wrong = [...new Set(own.flatMap((o) => o.wrong ?? []))], middle = times[times.length >> 1] ?? 0;
    if (source.pixel < 0.94 * served(source, looks.find((l) => l.source === source)?.at.lat ?? 40)) wrong.unshift(`its closest tiles have ${served(source, looks.find((l) => l.source === source)!.at.lat)} meters a pixel`);
    if (good.length < own.length * 0.7 || wrong.some((w) => w.startsWith('its')) || middle > 1500 || wrong.some((w) => w.startsWith('other'))) console.log(`${source.id}: ${good.length} of ${own.length} pictures, ${(middle / 1000).toFixed(1)} s${wrong.length ? `; ${wrong.slice(0, 3).join(', ')}` : ''}`);
  }
  if (ids.length > 0) return;
  // For each sharpness, the source that covers the most of a county counts. Without it, it would be the next one.
  const everyone = sum(people), full = SHARP.map(() => 0), adds = new Map(chosen.map((s) => [s, SHARP.map(() => 0)]));
  for (const [county, t] of counties) {
    const there = chosen.filter((s) => (s.area === 'austin' ? county === '48453' : within(s.area, county))).map((s) => ({ s, share: share.get(`${s.id} ${county}`) ?? share.get(s.id) ?? 0 })).sort((a, b) => b.share - a.share), part = sum(t) / everyone;
    SHARP.forEach(([, most], i) => {
      const [first, second] = there.filter(({ s }) => s.pixel <= most);
      if (!first) return;
      full[i] += part * first.share;
      adds.get(first.s)![i] += part * (first.share - (second?.share ?? 0));
    });
  }
  console.log(`\n${chosen.length} sources. People whose home is shown at this much a pixel or finer:`);
  SHARP.forEach(([name], i) => console.log(`  ${name.padEnd(9)} ${(100 * full[i]).toFixed(1)}%`));
  console.log('\nWhat would be lost without the largest ones, at 6 inches and 1 foot:');
  for (const [s, a] of [...adds].sort(([, a], [, b]) => b[1] + b[2] - a[1] - a[2]).slice(0, 15)) console.log(`  ${`${(100 * a[1]).toFixed(1)}%`.padStart(6)} ${`${(100 * a[2]).toFixed(1)}%`.padStart(6)}  ${s.name}, ${s.taken || 'latest'}`);
}
const sum = (t: Tract[]) => t.reduce((n, { people }) => n + people, 0);
/** What takes longer than this counts as missing: the app gives up soon after. */
const LATE = 5000;
/** Asks for a picture like the app, close up. */
async function look(source: Ready, { lon, lat }: Tract, first = false, again = false): Promise<{ good: boolean; ms: number; wrong?: string }> {
  const { url } = sheetOf(source, tileAt(lon, lat, 18), 512).pictures[0];
  // A cache may keep the answer that another site got, which says nothing about this one.
  if (first && !source.fresh && !source.url.includes('{box}')) await get(url, 5, false).then((r) => r.arrayBuffer()).catch(() => {});
  for (; ; again = true) {
    const began = performance.now();
    try {
      const r = await get(source.fresh ? `${url}?${crypto.randomUUID()}` : url), size = isPicture(await r.arrayBuffer()), ms = performance.now() - began, open = r.headers.get('access-control-allow-origin');
      if (!r.ok) return { good: false, ms, wrong: `${r.status}` };
      if (open !== '*' && open !== SITE) return { good: false, ms, wrong: 'other sites may not use it' };
      if (size === 0) return { good: false, ms, wrong: 'no picture' };
      // A picture with nothing in it is much smaller.
      return size <= 4000 ? { good: false, ms, wrong: 'empty' } : ms > LATE && again ? { good: false, ms, wrong: 'slow' } : ms > LATE ? look(source, { lon, lat } as Tract, false, true) : { good: true, ms };
    } catch (e) { if (again) return { good: false, ms: performance.now() - began, wrong: (e as Error).name === 'TimeoutError' ? 'no answer in time' : `${(e as Error).cause ?? e}`.slice(0, 80) }; }
  }
}

if (import.meta.main) {
  const [what, ...rest] = process.argv.slice(2);
  if (what === 'add' && rest.length >= 2) {
    const codes = rest.slice(1).filter((r) => /^\d+$/.test(r)), name = rest.slice(1).filter((r) => !/^\d+$/.test(r)).join(' ') || undefined, all = await load();
    const source = await describe(rest[0].replace(/\/+$/, ''), codes.join(' '), await tracts(), name);
    while (all.some((s) => s.id === source.id)) source.id += '-2';
    const next = [...all, source];
    await drawAreas(next);
    await save(next);
    console.log(source);
    await check([source.id]);
  } else if (what === 'check') await check(rest);
  else if (what === 'areas') await drawAreas(await load());
  else console.log('node tools/aerial.ts add <address> <codes> [name] | check [id…] | areas');
}
