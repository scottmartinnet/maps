import * as maplibre from 'maplibre-gl';
import mapWorker from 'virtual:map-worker';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { FileSource, PMTiles } from 'pmtiles';
import { opened } from './back.ts';
import { MARKINGS_ZOOM, markingImage, markingLayers } from './marking-layers.ts';
import { placeImage, withIcons } from './place-icons.ts';
import { MEDIUM, NAMES, fontsReady, inOurFont, readable, shieldImage } from './place-names.ts';
import { colored, lineOffset, lineWidth, ordered, type RoadColors, widened } from './road-widths.ts';
import { type About, type Offer, aboutPicture, onMap, zoomFor } from './aerial-tile.ts';
import type { Made, Wanted } from './aerial-worker.ts';
import Darkroom from './aerial-worker.ts?worker&inline';
import { $, el, icon } from './dom.ts';
import { type Spot, smoothPlaces } from './curve.ts';
import { alertImage } from './alert-icons.ts';
import { SOURCES, type RoadAlert } from './alert-sources.ts';
import { bearing } from './drive.ts';
import { turnAngle } from './graph.ts';
import type { Box, Place } from './places.ts';
import { SMOOTH_FROM } from './smooth-tile.ts';
import type { Rough } from './smooth-worker.ts';
import Bender from './smooth-worker.ts?worker&inline';
import type { Units } from './store.ts';
import { APART, SHORT, STREET_NAMES, sizeOf } from './street-names.ts';
import type { Served, TileId } from './traffic-tile.ts';

type Point = [number, number];
/** Alerts are shown from this zoom on. */
export const ALERTS_ZOOM = 9;
type Line = { points: Point[]; label: string };
/** What is drawn on top of the background map, kept so that it can be drawn again on another one. */
const drawn = new Map<string, Shape[]>();

maplibre.setWorkerUrl(URL.createObjectURL(new Blob([mapWorker], { type: 'text/javascript' })));
// By itself it often prepares the tiles one after another, and they show up like that too.
maplibre.setWorkerCount(Math.max(1, Math.min(4, navigator.hardwareConcurrency - 1 || 1)));
/** The background maps of all installed regions. Where two have the same tile, it is the same in both. */
let backgrounds: PMTiles[] = [];
let bender: Worker | null = null, sent = 0;
const bending = new Map<number, { data: Uint8Array; done: (made: Uint8Array) => void }>();
/** A tile with its roads bent. If that does not work, it is shown the way it is. */
function bent(tile: TileId, data: Uint8Array): Promise<Uint8Array> {
  if (tile[0] < SMOOTH_FROM) return Promise.resolve(data);
  if (!bender) {
    bender = new Bender();
    bender.onmessage = ({ data: { id, made } }) => { bending.get(id)?.done(made); bending.delete(id); };
    bender.onerror = (e) => { console.warn(e.message); for (const { data, done } of bending.values()) done(data); bending.clear(); };
  }
  return new Promise((done) => { bending.set(++sent, { data, done }); bender!.postMessage({ id: sent, tile, data } satisfies Rough); });
}
maplibre.addProtocol('installed', async ({ url }) => {
  const [z, x, y] = url.split('/').slice(-3).map(Number);
  // From far away it is the same everywhere, so that the edges of the installed maps do not show.
  for (const b of [...(z <= WORLD_ZOOM ? [await world] : []), ...backgrounds]) { const tile = await b?.getZxy(z, x, y); if (tile) return { data: await bent([z, x, y], new Uint8Array(tile.data)) }; }
  if (backgrounds.length > 0) { missing.add(`${z}/${x}/${y}`); showWorld(); }
  return { data: new Uint8Array() };
});
/** The aerial view: not shown, on its way under the map, or shown under its names, borders and roads. */
let aerial: 'off' | 'coming' | 'on' = 'off', wantsAerial = false, aerialFails = false, aerialSeen = false;
/** How many pixels a tile of it has: twice as many for a screen that shows them. */
const AERIAL = devicePixelRatio > 1 ? 1024 : 512, AERIAL_ZOOM = AERIAL > 512 ? 19 : 20;
let darkroom: Worker | null = null;
const developing = new Map<number, (made: Made) => void>();
/** Asks the worker that makes the pictures. No answer if it fails. */
function develop(wanted: Omit<Wanted, 'id'>, signal?: AbortSignal): Promise<Partial<Made>> {
  if (!darkroom) {
    darkroom = new Darkroom();
    darkroom.onmessage = ({ data }: MessageEvent<Made>) => { developing.get(data.id)?.(data); developing.delete(data.id); };
    darkroom.onerror = (e) => { console.warn(e.message); for (const [id, done] of developing) done({ id }); developing.clear(); };
  }
  const id = ++sent, post = (m: Wanted) => darkroom!.postMessage(m);
  return new Promise((done, fail) => {
    developing.set(id, done);
    signal?.addEventListener('abort', () => { if (!developing.delete(id)) return; post({ id }); fail(signal.reason); });
    post({ id, ...wanted });
  });
}
/** What is seen in each part of the tiles made last. */
const taken = new Map<string, Pick<Made, 'owners' | 'sources'>>(), TAKEN = 400;
maplibre.addProtocol('aerial', async ({ url }, { signal }) => {
  const tile = url.split('/').slice(-3).map(Number) as TileId, { made, owners, sources } = await develop({ tile, pixels: AERIAL, off: [...hidden] }, signal);
  // Without an answer to the first ones there is no connection, whatever the browser says.
  if (made) aerialSeen = true; else { if (!aerialSeen) { aerialFails = true; changeAerial(); } throw new Error('No aerial picture'); }
  taken.delete(tile.join());
  taken.set(tile.join(), { owners, sources });
  if (taken.size > TAKEN) taken.delete(taken.keys().next().value!);
  return { data: made };
});
/** Sources that are not to be shown, by hand. */
const hidden = new Set<string>();
let changes = 0;
const aerialTiles = () => [`aerial://${changes}/{z}/{x}/{y}`];
export const isHidden = (id: string) => hidden.has(id);
export function hideAerial(id: string, hide: boolean) {
  if (hide) hidden.add(id); else hidden.delete(id);
  changes++;
  map.getSource<maplibre.RasterTileSource>('aerial')?.setTiles(aerialTiles());
}
const aerialZoom = () => Math.max(0, Math.min(AERIAL_ZOOM, Math.round(map.getZoom())));
/** The source whose picture is seen at a spot. */
function seenAt({ lng, lat }: maplibre.LngLat): Offer | undefined {
  const z = aerialZoom(), { x, y } = maplibre.MercatorCoordinate.fromLngLat([lng, lat]), [u, v] = [x * 2 ** z, y * 2 ** z], tile = taken.get([z, Math.floor(u), Math.floor(v)].join());
  return tile?.sources?.[tile.owners![Math.floor((v % 1) * 16) * 16 + Math.floor((u % 1) * 16)]];
}
/** The sources whose pictures are on the screen, those with the most of it first. */
export function aerialSeenNow(): Offer[] {
  if (aerial !== 'on') return [];
  const { clientWidth, clientHeight } = map.getContainer(), found = new Map<string, { source: Offer; times: number }>();
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    const source = seenAt(map.unproject([((i + 0.5) / 24) * clientWidth, ((j + 0.5) / 24) * clientHeight]));
    if (source) found.set(source.id, { source, times: (found.get(source.id)?.times ?? 0) + 1 });
  }
  return [...found.values()].sort((a, b) => b.times - a.times).map((f) => f.source);
}
/** The sources with pictures of what is on the screen, also those not seen, the best first. None while the map is shown. */
export async function aerialHere(): Promise<Offer[]> {
  if (aerial !== 'on') return [];
  const b = map.getBounds();
  return (await develop({ view: { z: aerialZoom(), box: [...onMap(b.getWest(), b.getSouth()), ...onMap(b.getEast(), b.getNorth())] } })).sources ?? [];
}
/** Shows the aerial view, or the map again. It needs a connection, and is not for driving. */
export function showAerial(on: boolean) { wantsAerial = on; aerialFails = false; changeAerial(); }
for (const change of ['online', 'offline']) addEventListener(change, () => { aerialFails = false; changeAerial(); });
const hasAerial = () => wantsAerial && !aerialFails && !driving && navigator.onLine;
/** What is known about the picture seen at a spot, or null while the map is shown or it is on its way. */
export function aboutAerial(at: maplibre.LngLat): Promise<About> | null {
  const seen = aerial === 'on' && seenAt(at);
  return seen ? aboutPicture(seen, at.lng, at.lat, async (url) => (await fetch(url, { signal: AbortSignal.timeout(8000) })).json()) : null;
}
/** The map stays until the pictures are there, so that nothing is empty for a moment. */
function changeAerial() {
  if (!map.getSource('measure') || hasAerial() === (aerial !== 'off')) return;
  const seen = aerial === 'on';
  aerial = hasAerial() ? 'coming' : 'off';
  if (seen) melt(); else recolor();
  if (aerial === 'off') return;
  const began = performance.now(), look = () => {
    if (aerial !== 'coming') return;
    if (!aerialSeen || (!map.isSourceLoaded('aerial') && performance.now() - began < 4000)) { setTimeout(look, 50); return; }
    aerial = 'on';
    melt();
  };
  setTimeout(look, 50);
}
/** Changes the colors under a still copy of the map, which then fades away: names are placed anew, and would be gone for a moment. */
function melt() {
  const from = map.getCanvas(), copy = el('canvas', { className: 'melting', width: from.width, height: from.height });
  copy.style.width = from.style.width;
  copy.style.height = from.style.height;
  let copied = false;
  const begin = () => {
    if (copied) return;
    copied = true;
    // What is drawn can only be read right after.
    copy.getContext('2d')!.drawImage(from, 0, 0);
    // The last copy is still fading: the new one goes under it.
    from.after(copy);
    recolor();
    let frames = 0;
    // The change itself takes a frame or two. A copy does not move with the map.
    const look = () => { if (++frames > 2 && map.areTilesLoaded()) fade(); };
    const fade = () => { map.off('render', look); map.off('idle', fade); map.off('movestart', fade); clearTimeout(late); copy.style.opacity = '0'; setTimeout(() => copy.remove(), 350); }, late = setTimeout(fade, 500);
    map.on('render', look);
    map.on('idle', fade);
    map.on('movestart', fade);
  };
  map.once('render', begin);
  map.triggerRepaint();
  // Nothing is drawn while the page is not seen.
  if (document.hidden) { copied = true; recolor(); }
}
/** Tiles that no installed map has. */
const missing = new Set<string>();
let worldShown = true;
/** Closer up, shows the coarse map of the world only if some of what is in view is not on an installed map. Elsewhere it would be seen for a moment before the real one. */
function showWorld() {
  if (!map.getSource('world')) return;
  const z = Math.min(14, Math.floor(map.getZoom())), n = 2 ** z, b = map.getBounds();
  const a = maplibre.MercatorCoordinate.fromLngLat(b.getNorthWest()), c = maplibre.MercatorCoordinate.fromLngLat(b.getSouthEast());
  let wanted = backgrounds.length === 0 || z <= WORLD_ZOOM;
  for (let x = Math.floor(a.x * n); x <= c.x * n && !wanted; x++) for (let y = Math.floor(a.y * n); y <= c.y * n && !wanted; y++) wanted = missing.has(`${z}/${((x % n) + n) % n}/${y}`);
  if (wanted === worldShown) return;
  worldShown = wanted;
  for (const id of map.getLayersOrder()) if (id.startsWith('world_')) map.setLayoutProperty(id, 'visibility', wanted && (aerial !== 'on' || staysOver(map.getLayer(id)!)) ? 'visible' : 'none');
}
/** A coarse map of the whole world that comes with the app (see tools/build-world.ts), for wherever no map is installed. */
const WORLD_ZOOM = 5, world = fetch('world.pmtiles').then(async (r) => (r.ok ? new PMTiles(new FileSource(new File([await r.blob()], 'world'))) : null)).catch(() => null);
maplibre.addProtocol('world', async ({ url }) => {
  const [z, x, y] = url.split('/').slice(-3).map(Number), tile = await (await world)?.getZxy(z, x, y);
  return { data: tile ? new Uint8Array(tile.data) : new Uint8Array() };
});
/** Our own colors for the background map: pale and cool by day, deep blue by night. */
const DAY = {
  background: '#dfe6e8', earth: '#f1f4f3', buildings: '#dde4e6', park_a: '#d5e6d6', park_b: '#bddcc3', wood_a: '#d2e4d4', wood_b: '#b9d9c0', scrub_a: '#d9e7dc', scrub_b: '#c5dfcb',
  school: '#e8ebe6', hospital: '#f0e6e6', industrial: '#e6eaec', pedestrian: '#eceff0', water: '#a5cbe0', aerodrome: '#dbe3ee', runway: '#eef2f5', zoo: '#cfe3d3', highway: '#c3d0da', highway_casing_late: '#a4b6c4', highway_casing_early: '#a4b6c4', bridges_highway: '#c3d0da',
  major: '#ccd7df', bridges_major: '#ccd7df', link: '#ccd7df', bridges_link: '#ccd7df', major_casing_early: '#b9c6d0', major_casing_late: '#b9c6d0', link_casing: '#b9c6d0',
  minor_a: '#d6dfe5', minor_b: '#d6dfe5', bridges_minor: '#d6dfe5', minor_casing: '#c6d1d9', minor_service: '#e1e7ea', other: '#e1e7ea',
  roads_label_minor: '#3d4852', roads_label_major: '#3d4852',
};
const NIGHT = {
  background: '#0b141c', earth: '#111d28', buildings: '#0d1720', park_a: '#13272a', park_b: '#16302f', wood_a: '#12262a', wood_b: '#142b2c', scrub_a: '#12242a', scrub_b: '#13282b', zoo: '#142a2c',
  school: '#15222e', hospital: '#1c222f', industrial: '#14202b', pedestrian: '#15222d', aerodrome: '#172634', runway: '#24384a', military: '#15222d', beach: '#1b2a30', sand: '#1b2a30', water: '#1f3f5c', highway: '#3f566a', bridges_highway: '#3f566a',
  major: '#34495b', bridges_major: '#34495b', link: '#34495b', bridges_link: '#34495b', minor_a: '#2a3d4d', minor_b: '#2a3d4d', bridges_minor: '#2a3d4d', minor_service: '#1f2f3c', other: '#1f2f3c',
  roads_label_minor: '#dbe3ea', roads_label_major: '#dbe3ea', roads_label_minor_halo: '#0b141c', roads_label_major_halo: '#0b141c',
};
/** Roads by how important they are, and all of them close up. */
const ROADS: Record<'day' | 'night', RoadColors> = {
  day: { highway: '#8ba2b8', main: '#aebdca', second: '#bfccd6', third: '#ccd6de', minor: '#d9e1e6', close: '#c3d0da' },
  night: { highway: '#6f8ba5', main: '#4e677d', second: '#40566a', third: '#33475a', minor: '#223442', close: '#3a5063' },
};
export const dark = () => document.documentElement.hasAttribute('data-dark');
/**
 * What is left of the map over the pictures: borders, names, and roads as long as they are too small to be seen in the pictures themselves.
 * Each kind of road has its color, and how much it covers at which zoom.
 */
const OVER_ROADS: Record<string, { color: string; covers: number[]; wide?: number[] }> = {
  highway: { color: '#f7cf7d', covers: [5, 0.75, 12, 0.8, 14, 0.5, 17, 0.2, 18, 0] },
  major: { color: '#f3dba6', covers: [7, 0.55, 12, 0.6, 14, 0.35, 16, 0.12, 17, 0], wide: [7, 0.7, 10, 1.1, 12, 1.6, 15, 3, 18, 13] },
  link: { color: '#f3dba6', covers: [13, 0.5, 16, 0.15, 17, 0] },
  minor: { color: '#fff', covers: [12, 0, 13, 0.16, 15, 0.16, 16, 0] },
};
const OVER_NAMES: [RegExp, string][] = [[/water/, '#b5dcf5'], [/region/, '#dfe3e8']];
const STATES = ['==', ['get', 'kind_detail'], 4];
const PARKS = ['match', ['get', 'kind'], ['beach', 'forest', 'park', 'peak', 'zoo', 'garden'], '#a9e2ac', '#fff'];
const roadOver = (id: string) => OVER_ROADS[/roads_(?:bridges_)?(highway|major|link|minor)$/.exec(id)?.[1] ?? ''], isBorder = (id: string) => /boundaries(_country)?$/.test(id);
const staysOver = ({ id, type }: { id: string; type: string }) => type === 'symbol' || isBorder(id) || !!roadOver(id);
function overPictures(l: maplibre.LayerSpecification): maplibre.LayerSpecification {
  const byZoom = (stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops];
  if (l.type === 'symbol') {
    if (!l.paint?.['text-color'] || l.id.endsWith('roads_shields')) return l;
    const color = l.id.endsWith('pois') ? PARKS : OVER_NAMES.find(([id]) => id.test(l.id))?.[1] ?? '#fff';
    return { ...l, paint: { ...l.paint, 'text-color': color, 'text-halo-color': '#0b141c', 'text-halo-width': 1.6 } } as typeof l;
  }
  if (!staysOver(l)) return { ...l, layout: { ...l.layout, visibility: 'none' } } as typeof l;
  // The map of the world is too coarse to lie on the pictures closer up.
  const covers = (stops: number[]) => byZoom(l.id.startsWith('world_') ? [8, 0.6, 11, 0] : stops), road = roadOver(l.id), country = l.id.endsWith('country');
  const only = !road && !country ? { filter: STATES } : {};
  return { ...l, ...only, paint: road ? { ...(l.paint as object), 'line-color': road.color, 'line-opacity': covers(road.covers), ...(road.wide ? { 'line-width': byZoom(road.wide) } : {}) }
    : { 'line-color': '#fff', 'line-opacity': covers([0, country ? 0.8 : 0.5]), 'line-width': byZoom(country ? [3, 1, 8, 2] : [3, 0.7, 8, 1.5]) } } as typeof l;
}
/** Leaves out the borders of counties and cities, makes those of states and countries clearer, and draws rivers and creeks finer from far away. */
function calmer(l: maplibre.LayerSpecification, border: string): maplibre.LayerSpecification {
  if (isBorder(l.id)) return { ...l, ...(l.id === 'boundaries' && { filter: STATES }), paint: { ...l.paint, 'line-color': border, 'line-width': l.id === 'boundaries' ? 0.8 : 1.5 } } as typeof l;
  // Bigger roads have their lanes painted close up, and mostly another road beside them that goes the other way.
  if (l.id === 'roads_oneway') return { ...l, filter: ['all', ['==', ['get', 'oneway'], 'yes'], ['!=', ['get', 'kind'], 'highway'], ['!', ['has', 'is_link']]], layout: { ...l.layout, 'icon-image': dark() ? 'oneway-night' : 'oneway-day', 'icon-rotate': 0, 'symbol-spacing': 200, 'icon-size': 0.8 } } as typeof l;
  if (l.id === 'water_river') return { ...l, paint: { ...l.paint, 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 9, 0, 10, 0.4, 13, 1.2, 18, 12] } } as typeof l;
  return l;
}
let driving = false;
/** The street close up, with its lanes, is for looking around. A driver only gets the traffic lights. */
const marked = (id: string) => aerial !== 'on' && (!driving || id === 'markings-lights');
/** Buildings and built-up grounds, which are only blocks beside the road to a driver. Water and parks stay. */
const BLOCKS = /^(buildings|address_label|landuse_(hospital|industrial|school|pedestrian|pier|zoo|aerodrome|runway))$/;
function style(): maplibre.StyleSpecification {
  const night = dark() && aerial !== 'on', look = night ? 'dark' : 'light', flavor = { ...namedFlavor(look), ...(night ? NIGHT : DAY) };
  const [ground, ...plain] = layers('protomaps', flavor, { lang: 'en' });
  const time = night ? 'night' : 'day', drawn = (l: maplibre.LayerSpecification) => colored(widened(calmer(readable(l, NAMES[time]), NAMES[time].state)), ROADS[time]), dress = aerial === 'on' ? (l: maplibre.LayerSpecification) => overPictures(readable(l, NAMES[time])) : drawn;
  const near = plain.map((l) => withIcons(l, time)).map((l) => (l.id in STREET_NAMES && l.type === 'symbol' ? {
    ...l, minzoom: STREET_NAMES[l.id].from, paint: { ...l.paint, 'text-halo-width': 1.6 },
    layout: { ...l.layout, 'text-field': SHORT, 'text-font': MEDIUM, 'text-size': sizeOf(l.id, driving), 'symbol-spacing': APART },
  } : l) as typeof l);
  // Closer up, the world is only seen where nothing is drawn over it. Its names there give way to those of an installed map.
  const far = layers('world', flavor, { lang: 'en' }).slice(1).filter((l) => (l.maxzoom ?? 24) > WORLD_ZOOM + 1).map((l) => withIcons(l, time)).map(aerial === 'on' ? (l) => l : drawn)
    .map((l) => ({ ...l, id: `world_${l.id}`, minzoom: Math.max(l.minzoom ?? 0, WORLD_ZOOM + 1), layout: { ...l.layout, visibility: worldShown ? 'visible' : 'none' } }) as typeof l);
  const paint = markingLayers(night ? { road: ROADS.night.close, service: NIGHT.minor_service, edge: '#5a7389', white: '#8fa3b5', yellow: '#a08d4f', arrows: 0.6 } : { road: ROADS.day.close, service: DAY.minor_service, edge: '#a9bac7', white: '#fff', yellow: '#f5dc8c', arrows: 1 });
  const hidden = (list: maplibre.LayerSpecification[]) => list.map((l) => (marked(l.id) ? l : { ...l, layout: { ...l.layout, visibility: 'none' } }) as typeof l);
  const own = { below: hidden(paint.below), ground: hidden(paint.ground), bridges: hidden(paint.bridges), signs: hidden(paint.signs) };
  const clear = (l: maplibre.LayerSpecification) => (driving && BLOCKS.test(l.id) ? { ...l, layout: { ...l.layout, visibility: 'none' } } as typeof l : l);
  const over = inOurFont([...far, ...ordered(near.map(dress), own)]).map(clear);
  return {
    version: 8,
    // Round from far away. Closer up, by zoom 12, it has become the flat map.
    projection: { type: 'globe' },
    sources: {
      protomaps: { type: 'vector', tiles: ['installed://{z}/{x}/{y}'], maxzoom: 14 },
      markings: { type: 'vector', tiles: ['markings://{z}/{x}/{y}'], minzoom: MARKINGS_ZOOM, maxzoom: MARKINGS_ZOOM },
      world: { type: 'vector', tiles: ['world://{z}/{x}/{y}'], maxzoom: WORLD_ZOOM },
      aerial: { type: 'raster', tiles: aerialTiles(), tileSize: 512, maxzoom: AERIAL_ZOOM },
      // Few and coarse, so there right away while the others are on their way.
      'aerial-coarse': { type: 'raster', tiles: ['https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 13 },
    },
    layers: [ground, ...['aerial-coarse', 'aerial'].map((id) => ({ id, type: 'raster' as const, source: id, layout: { visibility: aerial === 'off' ? 'none' as const : 'visible' as const } })), ...over],
  };
}
// The keyboard of a phone makes the page shorter. The map keeps its height behind it, as it would otherwise move to a new middle.
let tall = 0, wide = 0, shorter = 0;
function keepHeight() {
  const set = () => { tall = innerHeight; wide = innerWidth; document.documentElement.style.setProperty('--tall', `${tall}px`); };
  clearTimeout(shorter);
  if (innerWidth !== wide || innerHeight >= tall) set();
  // The keyboard takes a moment to close after the field is left.
  else shorter = window.setTimeout(() => { if (!document.activeElement?.matches('input, textarea')) set(); }, 500);
}
keepHeight();
addEventListener('resize', keepHeight);
addEventListener('focusout', keepHeight);
/** The car being followed, and how far the map was from it to begin with, which wears off along the way. The map asks for it as soon as it is made. */
let chased: { pose: Pose; began: number; lon: number; lat: number; turn: number } | null = null;
export const map = new maplibre.Map({
  container: 'map', center: [-98, 39], zoom: 3.5, attributionControl: false, transformCameraUpdate: chasing, maxPitch: 0, pitchWithRotate: false, touchPitch: false,
  // Otherwise it cuts the tiles up close to the limit, and the ends of wide roads show at the cuts.
  zoomLevelsToOverscale: undefined, style: { version: 8, sources: {}, layers: [] },
});
map.on('move', showWorld);
map.setMissingStyleImageResolver((id) => { const made = markingImage(id) ?? shieldImage(id) ?? placeImage(id) ?? alertImage(id); if (made && !map.hasImage(id)) map.addImage(id, made.data, made.options); });
/** Names those whose pictures or map are on the screen. */
const credits = el('div', { className: 'maplibregl-ctrl maplibregl-ctrl-attrib' });
const link = (textContent: string, href: string) => el('a', { textContent, href, target: '_blank', rel: 'noopener' });
function credit() {
  const from = new Map(aerialSeenNow().map((s) => [s.name, s.site])), b = map.getBounds();
  const told = new Map<string, string>();
  if (drawn.get('alerts')?.length && map.getZoom() >= ALERTS_ZOOM) {
    for (const { name, site, box: [w, s, e, n] } of SOURCES) if (w < b.getEast() && e > b.getWest() && s < b.getNorth() && n > b.getSouth()) told.set(name, site);
  }
  for (const [name, site] of told) from.set(name === [...told.keys()][0] ? `Alerts: ${name}` : name, site);
  credits.replaceChildren(...[...from].flatMap(([name, site]) => [link(name, site), ' · ']), '© ', link('OpenStreetMap', 'https://www.openstreetmap.org/copyright'));
}
credit();
map.on('idle', credit);
map.addControl({ onAdd: () => credits, onRemove: () => credits.remove() }, 'bottom-right');
const scale = new maplibre.ScaleControl({ unit: 'imperial', maxWidth: 150 });
/** How large the aerial picture in the middle is drawn. At 100% each of its pixels is one of the screen, which is as sharp as it gets. Pressing it goes there. */
const size = el('button', { type: 'button', title: 'Show at 100%', hidden: true });
map.addControl({ onAdd: (m) => el('div', { className: 'maplibregl-ctrl scale' }, scale.onAdd(m), size), onRemove: () => scale.onRemove() }, 'bottom-right');
const sharpest = ({ pixel }: Offer) => zoomFor(pixel, map.getCenter().lat, devicePixelRatio);
function showSize() {
  const seen = aerial === 'on' && seenAt(map.getCenter()), percent = seen ? 100 * 2 ** (map.getZoom() - sharpest(seen)) : 0;
  size.hidden = !seen;
  if (seen) size.textContent = percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}
for (const change of ['move', 'idle'] as const) map.on(change, showSize);
size.onclick = async () => {
  const at = map.getCenter(), spot = onMap(at.lng, at.lat);
  // From further out another one may be seen than from close up. Close up, one that has nothing there is not seen.
  const there = (map.getZoom() >= 16 && seenAt(at)) || (await develop({ view: { z: 22, box: [...spot, ...spot] } })).sources?.find((s) => !hidden.has(s.id));
  if (there) map.easeTo({ center: at, zoom: sharpest(there) });
};
export const setScale = (units: Units) => scale.setUnit(units === 'km' ? 'metric' : 'imperial');
map.addControl(new maplibre.NavigationControl(), 'bottom-right');
// Its own icons look unlike those of the other buttons. The compass turns what is in it with the map.
for (const [button, name] of [['zoom-in', 'add'], ['zoom-out', 'less'], ['compass', 'compass']] as const) $(`.maplibregl-ctrl-${button} .maplibregl-ctrl-icon`).append(icon(name));

const lineFeature = (points: Point[], index: number) =>
  ({ type: 'Feature' as const, properties: { index }, geometry: { type: 'LineString' as const, coordinates: points } });
const placeFeature = (p: Place, index: number) =>
  ({ type: 'Feature' as const, properties: { index, title: p.title }, geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] } });
type Shape = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'LineString'; coordinates: Point[] } | { type: 'Point'; coordinates: number[] } | { type: 'Polygon'; coordinates: Point[][] } };
export function setData(id: string, features: Shape[]) {
  drawn.set(id, features);
  if (id === 'chosen') placeNames();
  (map.getSource(id) as maplibre.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
}

/** With a route on the map, the names of streets go beside them: on the route they would be hard to read, and cut it into pieces. */
function placeNames() {
  const beside = (drawn.get('chosen') ?? []).length > 0;
  for (const id in STREET_NAMES) if (map.getLayer(id)) map.setLayoutProperty(id, 'text-offset', beside ? [0, 1.05] : [0, 0]);
}
/** Makes the map simpler during a drive, and the names of streets larger. */
export function forDriving(on: boolean) {
  driving = on;
  changeAerial();
  for (const id of map.getLayersOrder()) {
    if (id.startsWith('markings-')) map.setLayoutProperty(id, 'visibility', marked(id) ? 'visible' : 'none');
    else if (BLOCKS.test(id) && aerial !== 'on') map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
  }
  for (const id in STREET_NAMES) if (map.getLayer(id)) map.setLayoutProperty(id, 'text-size', sizeOf(id, on));
}

/** Draws the background maps and gets ready for routes and places on top. */
export async function prepareMap(files: File[]) {
  backgrounds = files.map((f) => new PMTiles(new FileSource(f)));
  worldShown = files.length === 0 || map.getZoom() < WORLD_ZOOM + 1;
  for (const id of ['saved', 'results', 'others', 'pois', 'chosen', 'alerts']) {
    map.on('mouseenter', id, () => { if (!map.getCanvas().style.cursor) map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', id, () => { if (map.getCanvas().style.cursor === 'pointer') map.getCanvas().style.cursor = ''; });
  }
  await drawMap();
}
/** The colors of our own layers that differ between light and dark. */
function colors(): Record<string, Record<string, unknown>> {
  const night = dark() || aerial === 'on', names = { 'text-color': night ? '#e8eaed' : '#202124', 'text-halo-color': night ? '#202124' : '#fff' };
  return {
    outline: { 'line-color': night ? '#ff9f5a' : '#ea5b0c' },
    others: { 'line-color': night ? '#5d7387' : '#8fa5b7' }, 'others-casing': { 'line-color': night ? '#374b5c' : '#6c8599' },
    chosen: { 'line-color': night ? '#ff7a2e' : '#ea5b0c' },
    near: { 'line-color': ['step', ['get', 'slow'], night ? '#ff7a2e' : '#ea5b0c', 1.2, '#f2b632', 2, '#c92a2a', 3, '#74102f'] },
    traffic: { 'line-color': ['match', ['get', 'level'], 1, night ? '#356f7b' : '#83b9c0', 2, '#e9b22c', 3, '#d8432f', 4, '#8a1538', night ? '#8b97a3' : '#4b5563'] },
    'traffic-edge': { 'line-color': ['match', ['get', 'level'], 1, night ? '#1d4a55' : '#4f8e97', 2, '#b07f0f', 3, '#9c2a1c', 4, '#560c22', night ? '#5b6771' : '#2f3741'] },
    measure: { 'line-color': night ? '#fff' : '#202124' },
    'saved-names': names, 'results-names': names,
  };
}
/** Changes between light and dark. What is drawn stays there, so that the map is not empty for a moment. */
export function recolor() {
  // Not drawn yet, so the right colors are still to come.
  if (!map.getSource('measure')) return;
  const own = colors();
  map.setStyle(style(), { transformStyle: (before, after) => {
    const plain = new Map(after.layers.map((l) => [l.id, l]));
    return { ...after, sources: before!.sources, layers: before!.layers.map((l) => plain.get(l.id) ?? { ...l, paint: { ...l.paint, ...own['source' in l && l.source === 'traffic' ? (l.id.startsWith('traffic-edge') ? 'traffic-edge' : 'traffic') : l.id] } } as typeof l) };
  } });
  placeNames();
}
/** Draws everything, for the first time. */
async function drawMap() {
  await fontsReady();
  if (hasAerial()) aerial = 'on';
  map.setStyle(style(), { diff: false });
  await new Promise<void>((done) => { map.once('style.load', () => done()); });
  const labels = map.getStyle().layers.find((l) => l.type === 'symbol' && l.source === 'protomaps')?.id, own = colors();
  // The route goes under the names of streets.
  const names = map.getLayer('roads_labels_minor') ? 'roads_labels_minor' : labels;
  placeNames();
  const source = (id: string) => map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: drawn.get(id) ?? [] } });
  source('outline');
  map.addLayer({ id: 'outline-fill', type: 'fill', source: 'outline', paint: { 'fill-color': '#ea5b0c', 'fill-opacity': 0.06 } }, labels);
  map.addLayer({ id: 'outline', type: 'line', source: 'outline', paint: { ...own.outline, 'line-width': 2, 'line-dasharray': [3, 2] } }, labels);
  source('accuracy');
  map.addLayer({ id: 'accuracy', type: 'fill', source: 'accuracy', paint: { 'fill-color': '#1a73e8', 'fill-opacity': 0.12 } }, labels);
  for (const id of ['others', 'chosen']) {
    source(id);
    const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
    const under = id === 'chosen' ? names : labels;
    map.addLayer({ id: `${id}-casing`, type: 'line', source: id, layout, paint: { 'line-color': '#9c3a05', ...own[`${id}-casing`], 'line-width': 9 } }, under);
    map.addLayer({ id, type: 'line', source: id, layout, paint: { ...own[id], 'line-width': 6 } }, under);
  }
  source('near');
  const near = { type: 'line', source: 'near', layout: { 'line-join': 'round' } } as const;
  // The edge goes under the rest of the route, so that the two parts look like one.
  map.addLayer({ id: 'near-casing', ...near, paint: { 'line-color': '#9c3a05', 'line-width': 9 } }, 'chosen');
  source('slow');
  map.addLayer({
    id: 'slow', type: 'line', source: 'slow', layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: { 'line-color': ['step', ['get', 'slow'], '#f2b632', 2, '#c92a2a', 3, '#74102f'], 'line-width': 6 },
  }, names);
  map.addLayer({ id: 'near', ...near, paint: { ...own.near, 'line-width': 6 } }, names);
  // Right on top of each kind of road, also where another one crosses over it. Between the two directions, and around both, is a darker edge.
  // The closest tiles there are, and those from furthest away that show traffic. Closer views enlarge the closest.
  map.addSource('traffic', { type: 'vector', tiles: ['traffic://{z}/{x}/{y}'], minzoom: 9, maxzoom: 14 });
  // Below what is drawn over all roads on the ground, or on bridges. So where roads meet, one does not cover the traffic on the other.
  const over = { roads_tunnels: 'roads_pier', roads: 'roads_rail', roads_bridges: 'markings-arrows' };
  for (const { kind, part, id } of PAINTED) {
    const next = over[part];
    for (const edge of [true, false]) map.addLayer({
      id: `traffic-${edge ? 'edge-' : ''}${id}`, type: 'line', source: 'traffic', 'source-layer': 'traffic', filter: ['==', ['get', 'layer'], id], layout: { visibility: 'none', 'line-join': 'round', 'line-sort-key': ['get', 'level'] },
      paint: {
        ...(edge ? own['traffic-edge'] : own.traffic),
        'line-width': lineWidth(kind, edge) as unknown as number,
        'line-offset': lineOffset(kind) as unknown as number,
        'line-dasharray': ['match', ['get', 'level'], 5, ['literal', [2, 1]], ['literal', [1]]],
      },
    }, next);
  }
  source('turn');
  for (const [id, color, width] of [['turn-casing', '#14304a', 13], ['turn', '#fff', 7]] as const) {
    map.addLayer({ id, type: 'line', source: 'turn', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width } });
  }
  source('measure');
  map.addLayer({ id: 'measure', type: 'line', source: 'measure', paint: { ...own.measure, 'line-width': 3 } });
  source('alerts');
  map.addLayer({ id: 'alerts', type: 'symbol', source: 'alerts', minzoom: ALERTS_ZOOM, layout: { 'icon-image': ['concat', 'alert-', ['get', 'kind']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  for (const [id, color] of [['saved', '#f9ab00'], ['results', '#ea5b0c']]) {
    source(id);
    map.addLayer({ id, type: 'circle', source: id, paint: { 'circle-radius': 7, 'circle-color': color, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({
      id: `${id}-names`, type: 'symbol', source: id,
      layout: { 'text-field': ['get', 'title'], 'text-font': MEDIUM, 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true, 'text-max-width': 9 },
      paint: { ...own[`${id}-names`], 'text-halo-width': 1.5 },
    });
  }
}

let bubbles: maplibre.Marker[] = [];
/** Routes, once bent like the roads they are on. */
const curves = new WeakMap<Point[], Point[]>();
function curved(points: Point[]): Point[] {
  let made = curves.get(points);
  if (!made) curves.set(points, made = smoothPlaces(points as Spot[]));
  return made;
}
/** Draws the routes with a time on each. Clicking another one chooses it. */
export function drawRoutes(rough: Line[], chosen: number, choose: (i: number) => void) {
  const routes = rough.map((r) => ({ ...r, points: curved(r.points) }));
  setData('others', routes.flatMap((r, i) => (i === chosen ? [] : [lineFeature(r.points, i)])));
  setData('chosen', routes[chosen] ? [lineFeature(routes[chosen].points, chosen)] : []);
  bubbles.forEach((b) => b.remove());
  bubbles = routes.map((r, i) => {
    // Put the time on the middle of the part this route does not share.
    const shared = new Set(routes.filter((o) => o !== r).flatMap((o) => o.points.map(String)));
    const own = r.points.filter((p) => !shared.has(String(p)));
    const spots = own.length > 0 ? own : r.points;
    const button = el('button', { type: 'button', className: `bubble${i === chosen ? ' chosen' : ''}`, textContent: r.label });
    button.onclick = (e) => { e.stopPropagation(); choose(i); };
    return new maplibre.Marker({ element: button, anchor: 'bottom' }).setLngLat(spots[spots.length >> 1]).addTo(map);
  });
}
type Slow = { slow: number; points: Point[] };
const slowFeature = ({ slow, points }: Slow) => ({ type: 'Feature' as const, properties: { slow }, geometry: { type: 'LineString' as const, coordinates: points } });
/** Marks the parts of the chosen route where traffic is slow. */
export const drawSlow = (parts: Slow[]) => setData('slow', parts.map(slowFeature));
/** What is left of the route being driven, apart from the part right in front of the car. */
export const drawAhead = (points: Point[]) => setData('chosen', points.length > 1 ? [lineFeature(points, 0)] : []);
let pointed: maplibre.Marker[] = [];
/** Points out a spot, with a label, while the mouse is on it in a list. Null takes it away. */
export function pointOut(at: { lon: number; lat: number } | null, text = '', sign?: Node) {
  pointed.forEach((m) => m.remove());
  pointed = !at ? [] : [
    new maplibre.Marker({ element: el('div', { className: 'spot' }) }),
    new maplibre.Marker({ element: el('div', { className: 'turn next pointed' }, ...(sign ? [sign] : []), el('span', { textContent: text })), anchor: 'bottom-left', offset: [10, -10] }),
  ].map((m) => m.setLngLat([at.lon, at.lat]).addTo(map));
}
/** Tells which search result the mouse is on, or -1. */
export function onResult(act: (i: number) => void) {
  let last = -1;
  const tell = (i: number) => { if (i !== last) act(last = i); };
  map.on('mousemove', 'results', (e) => tell(Number(e.features?.[0]?.properties.index ?? -1)));
  map.on('mouseleave', 'results', () => tell(-1));
}
/** The part right in front of the car. It is small, so it can be drawn anew for every frame. */
export const drawNear = (points: Point[], slow: Slow[]) => setData('near', points.length > 1 ? [{ slow: 1, points }, ...slow].map(slowFeature) : []);
let pickOther = (_i: number) => {};
/** Shows other ways to go next to the route being driven, each with how it compares. */
export function drawOthers(routes: Line[], choose: (i: number) => void) {
  pickOther = choose;
  setData('others', routes.map((r, i) => lineFeature(curved(r.points), i)));
  bubbles.forEach((b) => b.remove());
  bubbles = routes.map((r, i) => {
    const own = r.points.filter((p) => !(drawn.get('chosen') ?? []).some((f) => f.geometry.type === 'LineString' && f.geometry.coordinates.some((q) => q[0] === p[0] && q[1] === p[1])));
    const spots = own.length > 0 ? own : r.points, b = el('button', { type: 'button', className: 'bubble', textContent: r.label });
    b.onclick = (e) => { e.stopPropagation(); choose(i); };
    // Early on the way there, so that it is in view while there is still time to decide.
    return new maplibre.Marker({ element: b, anchor: 'bottom' }).setLngLat(spots[Math.floor(spots.length * 0.3)]).addTo(map);
  });
}
export const chooseOther = (i: number) => pickOther(i);
let turns: maplibre.Marker[] = [];
/** Names the next turns on the map itself. */
export function drawTurns(list: { lon: number; lat: number; text: string; icon: Node }[]) {
  turns.forEach((t) => t.remove());
  turns = list.map((t, i) => new maplibre.Marker({ element: el('div', { className: `turn${i === 0 ? ' next' : ''}` }, t.icon, el('span', { textContent: t.text })), anchor: 'bottom-left', offset: [10, -10] }).setLngLat([t.lon, t.lat]).addTo(map));
}
/** Which kinds of roads show traffic, and the layers of the background map that draw them. */
const PAINTED = (['minor', 'major', 'link', 'highway'] as const).flatMap((kind) => (['roads', 'roads_tunnels', 'roads_bridges'] as const).map((part) => ({ kind, part, id: `${part}_${kind}` })));
/** Whether the traffic is on the map. */
export function showTraffic(on: boolean) { for (const { id } of PAINTED) for (const line of [`traffic-edge-${id}`, `traffic-${id}`]) if (map.getLayer(line)) map.setLayoutProperty(line, 'visibility', on ? 'visible' : 'none'); }
/** `give` has the traffic of a tile. The map asks while it moves, for the tiles that come into view, and again when they expire. */
export function serveTraffic(give: (id: TileId, signal: AbortSignal) => Promise<Served>) {
  maplibre.addProtocol('traffic', ({ url }, { signal }) => give(url.split('/').slice(-3).map(Number) as TileId, signal));
}
/** `give` has what is painted on the roads of a tile. */
export function serveMarkings(give: (id: TileId) => Promise<Uint8Array>) {
  maplibre.addProtocol('markings', async ({ url }) => ({ data: await give(url.split('/').slice(-3).map(Number) as TileId) }));
}
/** A tile of an installed background map, as it is drawn. */
export async function roadTile([z, x, y]: TileId): Promise<Uint8Array | null> {
  for (const b of backgrounds) { const tile = await b.getZxy(z, x, y); if (tile) return bent([z, x, y], new Uint8Array(tile.data)); }
  return null;
}
export const drawPlaces = (id: 'saved' | 'results', places: Place[]) => setData(id, places.map(placeFeature));
export const drawAlerts = (alerts: readonly RoadAlert[]) =>
  setData('alerts', alerts.map(({ id, kind, lon, lat }) => ({ type: 'Feature', properties: { id, kind }, geometry: { type: 'Point', coordinates: [lon, lat] } })));
export const drawOutline = (rings: Point[][]) =>
  setData('outline', rings.map((ring) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } })));
const head = new maplibre.Marker({ element: el('div', { className: 'head' }), rotationAlignment: 'map' });
/** A white arrow over the route, showing where a turn is and which way it goes. */
export function drawTurn(path: Point[]) {
  setData('turn', path.length > 1 ? [lineFeature(path, 0)] : []);
  if (path.length < 2) { head.remove(); return; }
  const [from, to] = path.slice(-2);
  head.setLngLat(to).setRotation(bearing(from, to)).addTo(map);
}
export const drawMeasure = (points: Point[]) => setData('measure', points.length > 1 ? [lineFeature(points, 0)] : []);

/** What lies under a click: one of our own marks, a route, or a place named on the background map. */
export function hit(point: maplibre.PointLike): { layer: string; index: number; id: string; title: string; lon: number; lat: number } | null {
  const { x, y } = maplibre.Point.convert(point);
  const found = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: ['saved', 'results', 'alerts', 'pois', 'others'].filter((l) => map.getLayer(l)) })[0];
  if (!found) return null;
  const [lon, lat] = found.geometry.type === 'Point' ? found.geometry.coordinates : [0, 0];
  return { layer: found.layer.id, index: Number(found.properties.index), id: String(found.properties.id ?? ''), title: String(found.properties.name ?? found.properties.title ?? ''), lon, lat };
}

const narrow = () => innerWidth <= 700;
/** The part of the map not covered by the panel. */
function padding(): maplibre.PaddingOptions {
  // On a wide screen the panel is beside the map, not over it.
  if (!narrow()) return { left: 60, right: 70, top: 80, bottom: 60 };
  return { left: 40, right: 60, top: 70, bottom: Math.min($('#panel').offsetHeight, tall * 0.65) + 30 };
}
/** `atOnce`: turned north, and without a move there. */
export function fit(points: Point[], atOnce = false) {
  const box = new maplibre.LngLatBounds();
  for (const p of points) box.extend(p);
  map.fitBounds(box, { padding: padding(), maxZoom: 16, ...(atOnce && { bearing: 0, linear: true, animate: false }) });
}
/** Brings all of it into view in one steady move, or leaves the map alone if it is there already and not small. */
export function include(points: Point[]) {
  const box = new maplibre.LngLatBounds();
  for (const p of points) box.extend(p);
  const best = map.cameraForBounds(box, { padding: padding(), maxZoom: 16 }), now = camera();
  if (best?.zoom !== undefined && best.zoom - now.zoom < 1.5 && points.every(([lon, lat]) => sees({ lon, lat }))) return;
  // From elsewhere, the map first zooms out to show the way there.
  const seen = map.getBounds(), apart = box.getWest() > seen.getEast() || box.getEast() < seen.getWest() || box.getSouth() > seen.getNorth() || box.getNorth() < seen.getSouth();
  map.fitBounds(box, { padding: padding(), maxZoom: 16, bearing: map.getBearing(), linear: !apart });
}
/** The part of the map in view that the panel does not cover. */
export function visibleBox(): Box {
  const p = padding(), { clientWidth: w, clientHeight: h } = map.getContainer();
  const left = p.left ?? 0, right = w - (p.right ?? 0), top = p.top ?? 0, bottom = h - (p.bottom ?? 0), xs = [left, (left + right) / 2, right], ys = [top, (top + bottom) / 2, bottom];
  // On the globe, and on a turned map, what reaches furthest is not always in a corner.
  const spots = xs.flatMap((x) => ys.map((y) => map.unproject([x, y]))), lons = spots.map((s) => s.lng), lats = spots.map((s) => s.lat);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}
/** How far below the middle of the map a moving car is, as a share of its height. */
export const BELOW = 0.2;
/** Where a moving car is and which way it goes, at a time in milliseconds. At `Infinity`, where it is on the way to. */
export type Pose = (at: number) => { lon: number; lat: number; bearing: number };
/** How long the map follows the car after each new position, in milliseconds: a little longer than it takes for the next one to come. */
export const STRIDE = 1100;
const below = () => map.getContainer().clientHeight * BELOW;
/**
 * Keeps a moving car in the lower part of the map, so that more of the road ahead is in view. In between, every frame is made for where
 * the car is just then. The events have `chasing`, unlike those of moving the map by hand.
 */
export function chase(pose: Pose, zoom: number, animate = true) {
  const { clientWidth, clientHeight } = map.getContainer(), began = performance.now(), to = pose(Infinity), now = pose(began), seen = map.unproject([clientWidth / 2, clientHeight / 2 + below()]);
  chased = animate ? { pose, began, lon: seen.lng - now.lon, lat: seen.lat - now.lat, turn: turnAngle(now.bearing, (map.getBearing() + 360) % 360) } : null;
  map.easeTo({ center: [to.lon, to.lat], bearing: to.bearing, zoom, offset: [0, below()], duration: STRIDE, easing: (t) => t, animate }, { chasing: true });
}
/** The map is moved by something else from here on. */
export const letGo = () => { chased = null; };
function chasing({ zoom }: { zoom: number }) {
  if (!chased) return {};
  const at = performance.now(), { lon, lat, bearing } = chased.pose(at), left = Math.max(0, 1 - (at - chased.began) / STRIDE), way = bearing + chased.turn * left;
  // The middle of the map is that far ahead of the car.
  const car = maplibre.MercatorCoordinate.fromLngLat([lon + chased.lon * left, lat + chased.lat * left]), ahead = below() / (512 * 2 ** zoom), turn = (way * Math.PI) / 180;
  return { center: new maplibre.MercatorCoordinate(car.x + Math.sin(turn) * ahead, car.y - Math.cos(turn) * ahead).toLngLat(), bearing: way };
}
/** `by` is the press that asked for it, which makes it count as moving the map by hand. `north` also turns the map north. */
export function focus(lon: number, lat: number, zoom = Math.max(map.getZoom(), 15), { by, north, animate = true }: { by?: Event; north?: boolean; animate?: boolean } = {}) {
  const p = padding();
  map.easeTo({ center: [lon, lat], zoom, ...(north && { bearing: 0 }), animate, offset: [((p.left ?? 0) - (p.right ?? 0)) / 2, ((p.top ?? 0) - (p.bottom ?? 0)) / 2] }, by && { originalEvent: by });
}
/** What part of the map is in view, and how. */
export interface Camera { lon: number; lat: number; zoom: number; bearing: number }
export function camera(): Camera { const { lng, lat } = map.getCenter(); return { lon: lng, lat, zoom: map.getZoom(), bearing: map.getBearing() }; }
export const goTo = ({ lon, lat, zoom, bearing }: Camera, animate = true) => { map.easeTo({ center: [lon, lat], zoom, bearing, animate }); };
/** Goes to a very different part of the map, or one much larger: on the way there most of it would be empty. So it fades in as soon as it is drawn. */
export async function appear(go: () => void, patience = 600) {
  const { classList } = map.getContainer(), began = performance.now();
  classList.add('away');
  go();
  do await new Promise((next) => { setTimeout(next, 40); }); while (!['protomaps', 'world', ...(aerial === 'on' ? ['aerial'] : [])].every((id) => map.isSourceLoaded(id)) && performance.now() - began < patience);
  classList.remove('away');
}
/** Whether a spot is in view: not under the panel, and not on the far side of the globe. */
export function sees({ lon, lat }: { lon: number; lat: number }): boolean {
  const p = padding(), { clientWidth: w, clientHeight: h } = map.getContainer(), { x, y } = map.project([lon, lat]);
  return x > (p.left ?? 0) && x < w - (p.right ?? 0) && y > (p.top ?? 0) && y < h - (p.bottom ?? 0) && !beyond(lon, lat);
}
/** The globe as it is now, in pixels: its radius, and how far the eye is from its middle. */
function globe() {
  const distance = map.getContainer().clientHeight / 2 / Math.tan((map.getVerticalFieldOfView() * Math.PI) / 360);
  const radius = (256 * 2 ** map.getZoom()) / Math.PI / Math.cos((map.getCenter().lat * Math.PI) / 180);
  return { radius, distance, eye: distance + radius };
}
function beyond(lon: number, lat: number): boolean {
  // Closer up, the edge of the globe is never in view.
  if (map.getZoom() >= 10) return false;
  const c = map.getCenter(), rad = Math.PI / 180, { radius, eye } = globe();
  return Math.sin(c.lat * rad) * Math.sin(lat * rad) + Math.cos(c.lat * rad) * Math.cos(lat * rad) * Math.cos((lon - c.lng) * rad) < radius / eye;
}
/** Around the globe is space, and next to it a glow. The style sheet has its colors, and needs to know how large the globe is. */
function showSpace() {
  const box = map.getContainer(), { radius, distance, eye } = globe(), seen = (distance * radius) / Math.sqrt(eye ** 2 - radius ** 2);
  const space = seen < Math.hypot(box.clientWidth, box.clientHeight) / 2;
  box.classList.toggle('space', space);
  box.classList.toggle('pictures', aerial === 'on');
  if (space) box.style.setProperty('--globe', `${seen.toFixed(1)}px`);
}
for (const change of ['move', 'resize', 'styledata'] as const) map.on(change, showSpace);
/** The first place of a trip, the last, or one in between. They look like the ends of the route in the app's icon. */
export type End = 'from' | 'stop' | 'to';
export const marker = (end: End, draggable = false) => new maplibre.Marker({ element: el('div', { className: `pin ${end}` }), draggable });

let menu: maplibre.Popup | null = null;
/** An item with `done` stays for a moment, to say so. `note` goes below them, and with an `offset`, in pixels, it all goes above or beside what is at the spot. */
export function showMenu(at: maplibre.LngLatLike, items: [text: string, act: () => unknown, done?: string][], note?: Node, offset = 0) {
  menu?.remove();
  const box = el('div', { className: 'menu' }, ...items.map(([text, act, done]) => {
    const b = el('button', { type: 'button', textContent: text });
    b.onclick = async () => {
      const mine = menu;
      if (!done) { mine?.remove(); act(); return; }
      try { await act(); b.textContent = done; } catch { b.textContent = 'Not allowed by the browser'; }
      setTimeout(() => mine?.remove(), 900);
    };
    return b;
  }), ...(note ? [note] : []));
  // Towards the middle of the map, so that all of it can be seen.
  const { x, y } = map.project(at), { clientWidth, clientHeight } = map.getContainer();
  const placed = offset ? { offset, maxWidth: '300px' } : { anchor: `${y > clientHeight * 0.6 ? 'bottom' : 'top'}-${x > clientWidth * 0.6 ? 'right' : 'left'}` as const };
  menu = new maplibre.Popup({ closeButton: false, ...placed }).setLngLat(at).setDOMContent(box).addTo(map);
  const mine = menu, closed = opened(() => mine.remove());
  mine.on('close', closed);
}

/** Shows a whole region. */
export const showRegion = ([west, south, east, north]: [number, number, number, number]) => map.fitBounds([west, south, east, north], { padding: padding(), animate: false });

/** A small round mark that can be dragged. */
export const dot = (className: string, title = '') => new maplibre.Marker({ element: el('button', { type: 'button', className, title }), draggable: true });
export const viaMarker = () => dot('via', 'Drag to move, click to remove');

/** Lets the chosen route be dragged elsewhere. `act` gets where it was picked up and where it is now. */
export function onRouteDrag(act: (from: maplibre.LngLat, to: maplibre.LngLat, done: boolean) => void) {
  const start = (e: maplibre.MapLayerMouseEvent | maplibre.MapLayerTouchEvent) => {
    if ('button' in e.originalEvent ? e.originalEvent.button !== 0 : e.originalEvent.touches.length !== 1) return;
    e.preventDefault(); // keeps the map still
    const from = e.lngLat, at = e.point, dot = viaMarker(), touch = e.type === 'touchstart';
    const [moving, ending] = touch ? ['touchmove', 'touchend'] as const : ['mousemove', 'mouseup'] as const;
    let last = from, moved = false;
    const move = (m: maplibre.MapMouseEvent | maplibre.MapTouchEvent) => {
      if (!moved && m.point.dist(at) < 5) return;
      moved = true;
      last = m.lngLat;
      dot.setLngLat(last).addTo(map);
      act(from, last, false);
    };
    map.on(moving, move);
    // On the window, so that letting go outside the map counts too.
    addEventListener(ending, () => {
      map.off(moving, move);
      dot.remove();
      if (moved) act(from, last, true);
    }, { once: true });
  };
  map.on('mousedown', 'chosen', start);
  map.on('touchstart', 'chosen', start);
}
