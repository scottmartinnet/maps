/**
 * Adds to the sources of the aerial view, and checks them.
 *
 *     node tools/aerial.ts add <address of an ArcGIS service> <codes of its counties or states> [name]
 *     node tools/aerial.ts trace <id…>     finds where the pictures of a source end, for those that do not have all of their counties
 *     node tools/aerial.ts score           tells how many people live within the outlines, at each sharpness
 *     node tools/aerial.ts check [id…]     asks each for pictures the way the app does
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

const load = async (): Promise<Source[]> => JSON.parse(await readFile(SOURCES, 'utf8'));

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
  return packed(rings, 0.0015);
}
/** The outline of all of them together. Small islands and holes are within what the larger outlines get wrong. The largest one always stays. */
function packed(rings: Spot[][], most: number): number[][] {
  const size = (ring: Spot[]) => Math.abs(ring.reduce((sum, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return sum + x * v - u * y; }, 0)) / 2;
  const all = merged(rings).sort((a, b) => size(b) - size(a));
  return all.filter((r, i) => i === 0 || size(r) > 2e-4).map((r) => flat(simpler([...r, r[0]], most).slice(0, -1)));
}
/** Looks for pictures on a grid within the outline a source has, first a wide one, and gives it the outline of the squares that have any. */
async function trace(ids: string[]) {
  const all = await load(), areas: Areas = JSON.parse(await readFile(AREAS, 'utf8')), own: Areas = {};
  await Promise.all(ids.map(async (id) => {
    const source = all.find((s) => s.id === id);
    if (!source?.area) throw new Error(`There is no source ${id}`);
    const it = ready(source, areas), away = (x: number, y: number): Spot => [(x / HALF) * 180, (Math.atan(Math.sinh((y / HALF) * Math.PI)) * 180) / Math.PI];
    let [west, south] = away(it.box[0], it.box[1]), [east, north] = away(it.box[2], it.box[3]), found: Spot[] = [], step = 0;
    for (const many of [500, 3000]) {
      step = Math.max(0.008, Math.sqrt(((east - west) * (north - south)) / many));
      const spots: Spot[] = [];
      for (let i = 0; west + i * step < east; i++) for (let j = 0; south + j * step < north; j++) {
        const at: Spot = [west + (i + 0.5) * step, south + (j + 0.5) * step];
        if (inside(onMap(...at), it.rings)) spots.push(at);
      }
      const looks = await each(spots, () => '', ([lon, lat]) => look(it, { lon, lat }), 6, 6);
      // No answer in time is no sign that there is nothing.
      found = spots.filter((_, i) => looks[i].good || !/^(4|empty|no picture)/.test(looks[i].wrong ?? ''));
      if (found.length === 0) throw new Error(`${id} has no pictures there`);
      const xs = found.map((f) => f[0]), ys = found.map((f) => f[1]);
      [west, east, south, north] = [Math.min(...xs) - step, Math.max(...xs) + step, Math.min(...ys) - step, Math.max(...ys) + step];
      if (many === 3000) console.log(`${id}: ${found.length} of ${spots.length} squares, ${step.toFixed(3)} degrees wide`);
    }
    // Corners are worked out the same way for neighbors, so that they match.
    const [x0, y0] = found[0], line = (from: number, k: number) => from + (k - 0.5) * step;
    own[id] = packed(found.map(([x, y]) => {
      const [i, j] = [Math.round((x - x0) / step), Math.round((y - y0) / step)];
      return [[line(x0, i), line(y0, j)], [line(x0, i + 1), line(y0, j)], [line(x0, i + 1), line(y0, j + 1)], [line(x0, i), line(y0, j + 1)]] as Spot[];
    }), step * 0.6);
  }));
  for (const id of ids) all.find((s) => s.id === id)!.area = id;
  await writeFile(AREAS, JSON.stringify({ ...areas, ...own }));
  await drawAreas(all);
  await save(all);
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
/** One line for each attribute, so that they are easy to read and changes easy to see. */
export const save = (sources: Source[]) => writeFile(SOURCES, `[\n${sources.map((s) => `  {\n${Object.entries(s).filter(([, v]) => v !== undefined).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n  }`).join(',\n')}\n]\n`);

// Checking ----------------------------------------------------------------------------------------
const SHARP: [string, number][] = [['3 inches', 0.077], ['6 inches', 0.16], ['1 foot', 0.32], ['2 feet', 0.62]];
const outlined = async (ids: string[] = []) => {
  const areas: Areas = JSON.parse(await readFile(AREAS, 'utf8'));
  return (await load()).filter((s) => s.area !== undefined && (ids.length === 0 || ids.includes(s.id))).map((s) => ready(s, areas));
};
const places = new WeakMap<Tract, Spot>();
const placeOf = (t: Tract): Spot => { let p = places.get(t); if (!p) places.set(t, p = onMap(t.lon, t.lat)); return p; };
/** Those within its outline. The sides of the outline are sorted into bands from south to north, so that each place is only held against a few. */
function theirs({ box: [west, south, east, north], rings }: Ready, people: Tract[]): Tract[] {
  const BANDS = 500, bandOf = (y: number) => Math.min(BANDS - 1, Math.floor(((y - south) / (north - south)) * BANDS)), bands: [Spot, Spot][][] = Array.from({ length: BANDS }, () => []);
  for (const ring of rings) ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; for (let k = bandOf(Math.min(a[1], b[1])); k <= bandOf(Math.max(a[1], b[1])); k++) bands[k].push([a, b]); });
  return people.filter((t) => {
    const at = placeOf(t);
    return at[0] > west && at[0] < east && at[1] > south && at[1] < north && bands[bandOf(at[1])].filter(([a, b]) => a[1] > at[1] !== b[1] > at[1] && at[0] < ((b[0] - a[0]) * (at[1] - a[1])) / (b[1] - a[1]) + a[0]).length % 2 === 1;
  });
}
/** Counts the people within the outlines. */
async function score() {
  const people = await tracts(), everyone = sum(people), has = new Map<Tract, Ready[]>(), only = new Map<Ready, number[]>(), full = SHARP.map(() => 0);
  for (const source of await outlined()) for (const t of theirs(source, people)) has.set(t, [...(has.get(t) ?? []), source]);
  for (const [t, sources] of has) SHARP.forEach(([, most], i) => {
    const sharp = sources.filter((s) => s.pixel <= most), part = (100 * t.people) / everyone;
    if (sharp.length > 0) full[i] += part;
    if (sharp.length === 1) { const own = only.get(sharp[0]) ?? SHARP.map(() => 0); own[i] += part; only.set(sharp[0], own); }
  });
  console.log('People whose home is shown at this much a pixel or finer:');
  SHARP.forEach(([name], i) => console.log(`  ${name.padEnd(9)} ${full[i].toFixed(1)}%`));
  console.log('\nWhat only one source has, at 6 inches and 1 foot:');
  for (const [s, own] of [...only].sort(([, a], [, b]) => b[1] + b[2] - a[1] - a[2]).slice(0, 15)) console.log(`  ${`${own[1].toFixed(1)}%`.padStart(6)} ${`${own[2].toFixed(1)}%`.padStart(6)}  ${s.name}, ${s.taken || 'latest'}`);
}
/** Tells which sources do not answer well, or are not where their outline says. */
async function check(ids: string[]) {
  const people = await tracts(), chosen = await outlined(ids);
  const looks = chosen.flatMap((source) => {
    const its = theirs(source, people), some = Math.min(its.length, Math.max(8, Math.min(32, Math.round(its.length / 100))));
    return Array.from({ length: some }, (_, i) => ({ source, first: i === 0, at: its[Math.floor(((i + 0.5) / some) * its.length)] }));
  });
  const answers = await each(looks, (l) => new URL(l.source.url.replace(/[{}]/g, '')).host, async ({ source, at, first }) => look(source, at, first));
  for (const source of chosen) {
    const own = answers.filter((_, i) => looks[i].source === source), good = own.filter((a) => a.good), middle = good.map((a) => a.ms).sort((a, b) => a - b)[good.length >> 1] ?? 0;
    const wrong = [...new Set(own.flatMap((o) => o.wrong ?? []))], closest = served(source, looks.find((l) => l.source === source)?.at.lat ?? 40);
    if (source.pixel < 0.94 * closest) wrong.unshift(`its closest tiles have ${closest} meters a pixel`);
    if (ids.length > 0 || good.length < own.length * 0.8 || wrong.some((w) => /^(its|other)/.test(w)) || middle > 1500) console.log(`${source.id}: ${good.length} of ${own.length} pictures, ${(middle / 1000).toFixed(1)} s${wrong.length ? `; ${wrong.slice(0, 3).join(', ')}` : ''}`);
  }
  console.log(`${chosen.length} sources checked`);
}
const sum = (t: Tract[]) => t.reduce((n, { people }) => n + people, 0);
/** What takes longer than this counts as missing: the app gives up soon after. */
const LATE = 5000;
/** Asks for a picture like the app, close up. */
async function look(source: Ready, { lon, lat }: { lon: number; lat: number }, first = false, again = false): Promise<{ good: boolean; ms: number; wrong?: string }> {
  const { size: wide, pictures: [{ url }] } = sheetOf(source, tileAt(lon, lat, 18), 512), little = source.url.includes('{box}') ? Math.max(4000, wide * wide * 0.033) : 4000;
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
      return size <= little ? { good: false, ms, wrong: 'empty' } : ms > LATE && again ? { good: false, ms, wrong: 'slow' } : ms > LATE ? look(source, { lon, lat }, false, true) : { good: true, ms };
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
  else if (what === 'trace' && rest.length > 0) await trace(rest);
  else if (what === 'score') await score();
  else if (what === 'areas') await drawAreas(await load());
  else console.log('node tools/aerial.ts add <address> <codes> [name] | trace <id…> | score | check [id…] | areas');
}
