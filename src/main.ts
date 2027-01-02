import type { Choice } from './engine.ts';
import { back, closeAll, closeLast, opened, openViews, prepareBack, setViews } from './back.ts';
import { closeSuggestions, combobox, type Option } from './combobox.ts';
import { engine, routesWatched } from './client.ts';
import { $, el, icon, type IconName, onPointing } from './dom.ts';
import { arrival, REASONS, distance, duration, mainRoad, pixelSize, setUnits, stepIcon, stepText } from './format.ts';
import { Drive } from './drive.ts';
import { type Trip, guiding, laneRow, startDrive, startPreview, stopGuide, useSettings } from './guide.ts';
import { plugin, routesNow, underwayNow } from './live.ts';
import { closing } from './hours.ts';
import { onKeys } from './keys.ts';
import type { MapMouseEvent } from 'maplibre-gl';
import { Taps } from './tap.ts';
import { currentPlace, follow, lastPosition, onPosition, prepareLocation, pressLocate } from './location.ts';
import { metersBetween } from './graph.ts';
import { type Camera, type End, aboutAerial, appear, camera, dark, drawOutline, drawPlaces, drawRoutes, drawSlow, chooseOther, fit, focus, goTo, hit, include, map, marker, onResult, onRouteDrag, pointOut, prepareMap, recolor, sees, serveMarkings, setScale, showMenu, showRegion, showTraffic, viaMarker, visibleBox } from './map.ts';
import { type Avoided, type Link, boxAt, linkTo, readLink, spotsOf, stopOf, writeLink, zoomOf } from './link.ts';
import { prepareMaps } from './maps-panel.ts';
import { addPoint, measuring, stopMeasuring } from './measure.ts';
import { buildOf } from './pack.ts';
import { placeCard } from './place-card.ts';
import type { Box, Place } from './places.ts';
import { type Avoid, NEVER } from './preferences.ts';
import { regionAt, regionName } from './region-at.ts';
import type { Route, Step } from './router.ts';
import { prepareSettings } from './settings.ts';
import { asks, share, shareButton } from './share.ts';
import { darken } from './shell.ts';
import { settle } from './sheet.ts';
import { legsOf, size } from './steps.ts';
import { type Saved, Store } from './store.ts';
import { isNight } from './sun.ts';
import type { Traffic } from './traffic.ts';
import './traffic-layer.ts';
import { openAlert, showAlerts } from './alerts-layer.ts';
import { canReport, openReport, prepareUsage, recorder } from './usage.ts';
import { prepareAerial } from './aerial.ts';
import { forgetVoices, readySound } from './voice.ts';
import { words } from './words.ts';

const store = new Store(localStorage, sessionStorage);
forgetVoices();
const content = $('#content'), sheet = $('#sheet');
const query = $<HTMLInputElement>('#query');
/** By place in `ends`. Points the route was dragged through have none. */
let inputs: HTMLInputElement[] = [];
/** What a saved place is called: home, work, my own name, or its own. */
const savedTitle = (s: Saved) => (s.as === 'home' ? 'Home' : s.as === 'work' ? 'Work' : s.name || s.place.title);
for (const [id, name] of Object.entries({ clear: 'close', go: 'directions', menu: 'settings', tripMenu: 'settings', back: 'back', swap: 'swap' } as const)) $(`#${id}`).append(icon(name));

function show(...nodes: (Node | string)[]) {
  // What the mouse was on is gone.
  pointOut(null);
  content.replaceChildren(...nodes);
  sheet.hidden = nodes.length === 0;
  settle('half');
  content.scrollTop = 0;
}
/** The same for something that is about to be replaced. On a phone, the panel does not get smaller in the meantime. */
function showBriefly(...nodes: (Node | string)[]) {
  const was = sheet.offsetHeight;
  show(...nodes);
  sheet.style.setProperty('--was', `${was}px`);
}
// On a wide screen, the panel can make room for the map.
const foldButton = $('#fold');
function fold(away: boolean) {
  document.body.classList.toggle('folded', away);
  foldButton.replaceChildren(icon(away ? 'previous' : 'next'));
  foldButton.ariaLabel = foldButton.title = away ? 'Show the panel' : 'Hide the panel';
}
const folded = () => document.body.classList.contains('folded');
fold(false);
foldButton.onclick = () => fold(!folded());
// What goes right above the panel on a phone.
new ResizeObserver(() => document.documentElement.style.setProperty('--covered', `${$('#panel').offsetHeight}px`)).observe($('#panel'));

// What is on the screen ----------------------------------------------------------------------------
/** What can be open, one over the other. Going back closes the last one (see back.ts), and a reload keeps them. */
type View = Past & ({ at: 'start'; /** The map shows somewhere else than where the device is. Under it is the main screen with the map there. */ away?: boolean } | { at: 'saved' } | { at: 'results'; query: string; box: Box }
  | { at: 'place'; place: Place; found?: boolean }
  | { at: 'trip'; ends: (Place | null)[]; guiding?: boolean; /** What the link it came with avoids, if that is not what the settings say. */ avoid?: Avoided }
  /** Something a link is about, until it is looked up. It stays if a map for it has to be installed first. */
  | { at: 'link'; hash: string });
/** Opening something moves the map, and closing it puts the map back. */
interface Past {
  /** How the map was when something was opened over this. */
  camera?: Camera;
  /** Whether the map has been moved by hand since anything was opened. Then it stays where it is. */
  touched?: boolean;
}
const START: View = { at: 'start' };
const fresh = history.state === null;
let stack = prepareBack<View>(wentBack, { address: (v) => (v.at === 'link' ? v.hash : ((link) => link && `#${writeLink(link)}`)(linkOf(v)) ?? ''), open: openLink });
if (stack[0]?.at !== 'start') stack = [START, ...stack];
if (fresh && readLink(location.hash)) stack = [START, { at: 'link', hash: location.hash }];
// Guidance needs a press to start with, for its voice.
{ const last = stack[stack.length - 1]; if (last.at === 'trip' && last.guiding) stack = [...stack.slice(0, -2), { ...last, guiding: false }]; }
let view = stack[stack.length - 1];
setViews(stack);
function setStack(next: View[]) { stack = next; setViews(next); }
/** The link to what a view shows, if there can be one. */
function linkOf(v: View): Link | null {
  if (v.at === 'place') return linkTo(v.place);
  if (v.at === 'results') { const [w, s, e, n] = v.box; return { at: 'search', query: v.query, lon: (w + e) / 2, lat: (s + n) / 2, zoom: zoomOf(v.box) }; }
  if (v.at !== 'trip') return null;
  const stops = v.ends.filter((p) => p !== null);
  return stops.length < v.ends.length ? null : { at: 'route', stops: stops.map(stopOf), avoid: { ...store.avoid, ...v.avoid } };
}
/** What the trip avoids: as in the settings, unless it came with a link that says otherwise. */
const avoid = (): Avoid => ({ ...store.avoid, ...(view.at === 'trip' && view.avoid) });
/** The settings count from here on, also for the trip under the guidance. */
function avoidAsSet() {
  setStack(stack.map((v) => (v.at === 'trip' ? { ...v, avoid: undefined } : v)));
  view = stack[stack.length - 1];
}
/** Everything is there to show a view with. */
let ready = false;
/** Opens a link in place of all that is open. */
function openLink(hash: string) {
  if (!readLink(hash) || (guiding() && !confirm('End these directions and open the link?'))) return;
  closeAll();
  panned = false;
  follow(false);
  setStack([ready && view.at === 'start' ? { ...START, camera: camera() } : stack[0], { at: 'link', hash }]);
  view = stack[1];
  if (ready) apply(view, true);
}
let trip = false;
/** The start, any stops on the way, and the destination, and points the route was dragged through. Empty ones are still to be chosen. */
let ends: (Place | null)[] = view.at === 'trip' ? view.ends : [null, null];
function setMode(directions: boolean) {
  trip = directions;
  $('#trip').hidden = !directions;
  $('#explore').hidden = directions;
}
/** Leaves alone the field being typed in. */
const fillInputs = () => inputs.forEach((input, i) => { if (input !== document.activeElement) input.value = ends[i]?.title ?? ''; });
/** Whether the map was moved by hand in this view. */
let panned = false;
/** The latest drive was a real one, and whether it got to its end. */
let driven = false, there = false;
/** Opens a view over the ones it belongs to, in place of any others. */
function go(to: View, replace = false, move = true) {
  const near = around !== null;
  closeAll();
  if (to.at !== 'start') fold(false);
  const list = view.at === 'results' || view.at === 'saved', last = stack.slice(0, -1), over = view.at === 'start' ? stack
    : replace ? last
    : to.at === 'trip' ? (view.at === 'trip' ? last : stack)
    : to.at === 'place' ? (list ? stack : last)
    // A search near a place comes back to that place.
    : near && view.at === 'place' ? stack : mainScreen();
  // Moving along a route is only looking at it.
  const touched = view.at !== 'start' && (view.touched || (panned && view.at !== 'trip'));
  if (over === stack) stack = [...last, { ...view, touched, camera: camera() }];
  panned = false;
  // The map now shows something else than where the device is.
  if (to.at !== 'start') follow(false);
  const next = { ...to, touched };
  setStack([...(over === stack || over === last ? over : stack.slice(0, over.length)), next]);
  apply(next, move);
}
const mainScreen = () => stack.filter((v) => v.at === 'start');
/** On the main screen, going back first returns the map to where the device is. */
function checkAway() {
  const here = lastPosition();
  if (view.at !== 'start' || !here || guiding()) return;
  const [w, s, e, n] = visibleBox(), away = here.lon < w || here.lon > e || here.lat < s || here.lat > n;
  if (away === (view.away ?? false)) return;
  setStack(away ? [stack[0], { at: 'start', away }] : [stack[0]]);
  view = stack[stack.length - 1];
}
/** Moves the map to where the device is. From far away it does so at once. */
function returnHere(here: { lon: number; lat: number }) {
  const { lon, lat } = camera(), [w, s, e, n] = visibleBox(), far = Math.abs(here.lon - lon) > 3 * (e - w) || Math.abs(here.lat - lat) > 3 * (n - s);
  if (far) void appear(() => focus(here.lon, here.lat, undefined, { north: true, animate: false })); else focus(here.lon, here.lat, undefined, { north: true });
}
/** Closes everything. */
function goHome(): Camera | null {
  const main = mainScreen(), { camera } = main[main.length - 1], stay = view.touched || panned;
  closeAll();
  panned = false;
  setStack(main);
  apply(main[main.length - 1], false);
  return stay ? null : camera ?? null;
}
/** Something was closed: shows what was under it, with the map as it was. */
function wentBack() {
  const before = view;
  stack = stack.slice(0, openViews());
  const next = stack[stack.length - 1];
  if (before.at === 'start') {
    view = next;
    const here = lastPosition();
    if (here) returnHere(here);
    return;
  }
  // Back from guidance: the trip is still there.
  if (guiding() && next.at === 'trip') {
    view = next;
    stopGuide();
    look();
    const here = driven ? lastPosition() : null, { from } = setting;
    if (there && here) {
      goHome();
      focus(here.lon, here.lat, 16, { north: true });
      return;
    }
    // Nothing came of it, so all is as it was.
    if (!here || (from && metersBetween(from.lon, from.lat, here.lon, here.lat) < THERE)) {
      ({ ends, choices, chosen, live, counted } = setting);
      keepEnds();
      drawMarkers();
      if (setting.stale) { void update(true); return; }
      render();
      const { camera } = setting;
      void appear(() => { if (camera) goTo(camera, false); else showAll(true); });
      return;
    }
    // It may start somewhere else by now, after a new route. The direction of travel no longer matters.
    ends = ends.map((p) => p && { ...p, heading: undefined });
    keepEnds();
    void update();
    focus(here.lon, here.lat, 16, { north: true });
    return;
  }
  const stay = (panned && before.at !== 'trip') || (next.at === 'start' && before.touched), { camera } = next;
  panned = false;
  apply(next, !stay && !camera, stay || camera !== undefined);
  if (camera && !stay) goTo(camera);
}
setMode(view.at === 'trip');
drawStops();
show('Loading the map…');
// The panel is shown once it has something in it, or if that takes long.
const filled = () => document.body.classList.remove('filling');
setTimeout(filled, 1000);

const failed = (e: unknown): never => { show(e instanceof Error ? e.message : String(e)); filled(); throw e; };
/** The maps in use: the newest complete build of each. */
const packs = (await engine.stored().catch(failed)).filter((s) => s.missing.length === 0).map((s) => s.pack)
  .filter((p, _, all) => !all.some((o) => o.id === p.id && o.version > p.version));
const pack = packs.length > 0;
store.map = packs.map(buildOf).join();
const mapsPanel = prepareMaps(packs);
let avoided = JSON.stringify(store.avoid);
const { show: openSettings, brief: briefSettings } = prepareSettings(store, mapsPanel, () => {
  if (avoided !== (avoided = JSON.stringify(store.avoid))) avoidAsSet();
  look();
  drawSaved();
  drawTraffic();
  showAlerts(store.alerts);
  // The trip under the guidance is shown again once that is over.
  if (guiding()) useSettings(); else refresh();
});
/** The settings that matter to a route, and those the guidance began with. */
const routing = () => JSON.stringify([avoid(), trafficOn()]);
let routedWith = '';
/** Applies the units and colors chosen in the settings. */
function look() {
  setUnits(store.units);
  setScale(store.units);
  // On the road, a bright screen after sunset is a nuisance.
  const { lng, lat } = map.getCenter(), night = store.theme === 'dark' || (store.theme === 'auto' && (matchMedia('(prefers-color-scheme: dark)').matches || (guiding() && isNight(lng, lat))));
  if (night === dark()) return;
  document.documentElement.toggleAttribute('data-dark', night);
  darken(night);
  recolor();
}
setUnits(store.units);
setScale(store.units);
darken(dark());
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', look);
$('#menu').onclick = $('#tripMenu').onclick = () => openSettings();
if (pack) engine.open(packs).catch(failed);
const last = store.view, [west, south, east, north] = pack && packs.every((p) => p.bbox[2] < -60) ? [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...packs.map((p) => p.bbox[k]))) : [-125, 24, -66, 50];
const linked = view.at === 'link' ? readLink(view.hash) : null, [target] = linked ? spotsOf(linked) : [];
if (target) map.jumpTo({ center: [target.lon, target.lat], zoom: linked && 'zoom' in linked ? linked.zoom : 15 });
else if (last) map.jumpTo({ center: [last.lon, last.lat], zoom: last.zoom });
else showRegion([west, south, east, north]);
prepareAerial(store);
serveMarkings((tile) => (pack ? engine.markings(tile).catch(() => new Uint8Array()) : Promise.resolve(new Uint8Array())));
await prepareMap(await engine.background(packs).catch(failed));
// It comes into view in one piece, along with the buttons on it.
void appear(() => {}, 2500).then(() => document.body.classList.remove('opening'));
// Older builds of the maps in use are no longer needed.
void engine.tidy().catch(() => {});
map.on('moveend', (e) => { if (e.originalEvent) panned = true; });
map.on('moveend', checkAway);
onPosition(checkAway);
map.on('moveend', () => { const c = map.getCenter(); store.view = { lon: c.lng, lat: c.lat, zoom: map.getZoom() }; });

// Traffic -----------------------------------------------------------------------------------------
const trafficOn = () => plugin !== null && store.traffic;
/** Whether the routes shown count traffic. */
let live = false;
/** The traffic the last routes were worked out with. */
let counted: Traffic | null = null;
const drawTraffic = () => showTraffic(trafficOn());
/** Marks the one that is home. */
const withHome = (stops: Place[]) => stops.map((p) => (store.savedAs(p).includes('home') ? { ...p, home: true } : p));
async function findRoutes(places: Place[], tell: (share: number) => void): Promise<Choice[]> {
  const stops = withHome(places);
  const answer = trafficOn() ? await routesNow(stops, avoid(), tell) : { found: await routesWatched(tell, stops, avoid(), null), live: false, traffic: null };
  ({ live, traffic: counted } = answer);
  recorder.note('routes', null, { stops, avoid: avoid(), choices: answer.found, traffic: counted });
  return answer.found;
}

// Places and search --------------------------------------------------------------------------------
const pin = marker('to'), area = $('#area');
/** What the red dots on the map stand for. */
let results: Place[] = [], pickResult = (_i: number) => {};
/** Their rows in the list. */
let resultRows: HTMLElement[] = [];
/** Search around this place instead of the middle of the map. */
let around: Place | null = null;

const drawSaved = () => { drawPlaces('saved', store.saved.map((s) => ({ ...s.place, title: savedTitle(s) }))); if (view.at === 'start') drawShortcuts(); };
function drawResults(found: Place[], pick: (i: number) => void, rows: HTMLElement[] = []) {
  results = found;
  resultRows = rows;
  rows.forEach((b, i) => onPointing(b, (on) => pointOut(on ? found[i] : null, found[i].title)));
  pickResult = pick;
  drawPlaces('results', found);
}
// The other way around: the row of the dot that the mouse is on.
onResult((i) => {
  resultRows.forEach((b, k) => b.classList.toggle('pointed', k === i));
  resultRows[i]?.scrollIntoView({ block: 'nearest' });
});
/** Shows a view. `move` brings what it is about onto the map. `still` leaves the map alone even if that is not in view. */
function apply(next: View, move: boolean, still = false) {
  view = next;
  if (guiding()) { stopGuide(); goTo({ ...camera(), bearing: 0 }); }
  closeSuggestions();
  asked++;
  pin.remove();
  drawOutline([]);
  area.hidden = true;
  searchNear(null);
  setOff = false;
  if (!(next.at === 'place' && next.found)) drawResults([], () => {});
  shortcuts.hidden = !pack || next.at !== 'start';
  if (!shortcuts.hidden) drawShortcuts();
  $('#clear').hidden = next.at === 'start' || next.at === 'trip';
  query.value = next.at === 'place' ? next.place.title : next.at === 'results' ? next.query : '';
  if (next.at === 'trip') {
    setMode(true);
    ends = next.ends;
    drawStops();
    void update(move);
    return;
  }
  setMode(false);
  ends = [null, null];
  drawMarkers();
  choices = [];
  drawRoutes([], 0, choose);
  if (next.at === 'start') render();
  if (next.at === 'saved') showSaved();
  if (next.at === 'link') void showLink(next.hash);
  if (next.at === 'results') void showResults(next, move, still);
  if (next.at === 'place') {
    const { place: p, found } = next;
    store.addRecent(p);
    pin.setLngLat([p.lon, p.lat]).addTo(map);
    show(...placeCard(p, store, { directions: directionsTo, nearby: searchNear, saved: drawSaved, back: found ? back : undefined }, move));
    const [w, s, e, n] = visibleBox();
    if (move) focus(p.lon, p.lat); else if (found && !still && (p.lon < w || p.lon > e || p.lat < s || p.lat > n)) focus(p.lon, p.lat, map.getZoom());
  }
}
/** Shows the same again, after a setting changed. */
function refresh() { if (trip) void update(); else apply(view, false, true); }
const openPlace = (place: Place, move = true, found = false) => go({ at: 'place', place, found }, false, move);

/** What a link says about a place may be older than the map. Then it is a spot with the name from the link. */
async function lookUp({ name, lon, lat }: { name: string; lon: number; lat: number }): Promise<Place> {
  const listed = name ? await engine.namedAt(name, lon, lat) : null;
  if (listed) return listed;
  const spot = await engine.pointAt(lon, lat);
  return !name || spot.title === name ? spot : { title: name, detail: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lon, lat };
}
/** The regions a link is about that have no map here. */
async function lacking(link: Link): Promise<string[]> {
  const rows = (await import('./region-rows.json')).default, ids = spotsOf(link).map(({ lon, lat }) => regionAt(rows, lon, lat));
  return [...new Set(ids.filter((id) => id !== null))].filter((id) => !packs.some((p) => p.id === id));
}
async function showLink(hash: string) {
  const link = readLink(hash)!, mine = asked;
  showBriefly('Opening the link…');
  const needed = await lacking(link).catch(() => []), [target] = spotsOf(link);
  if (mine !== asked) return;
  if (needed.length > 0 || !pack) {
    if (needed.length === 0) { render(); return; }
    mapsPanel.need(needed);
    const names = new Intl.ListFormat('en').format(needed.map(regionName)), many = needed.length > 1;
    const b = el('button', { type: 'button', className: 'plain main', textContent: many ? 'Get the maps' : 'Get the map' });
    b.onclick = () => openSettings('Maps');
    show(el('h1', { textContent: `This link needs the ${names} ${many ? 'maps' : 'map'}` }),
      el('p', { textContent: `Maps are stored on this device and work offline. The link opens once ${many ? 'they are' : 'it is'} installed.` }), el('div', { className: 'row start' }, b));
    focus(target.lon, target.lat, 6, { animate: false });
    return;
  }
  const main = stack[0], open = (next: View) => { setStack([main, next]); apply(next, true); };
  if (link.at === 'map') {
    setStack([main]);
    apply(main, false);
    focus(link.lon, link.lat, link.zoom, { animate: false });
  } else if (link.at === 'search') {
    const [w, s, e, n] = visibleBox();
    open({ at: 'results', query: link.query, box: boxAt(link, link.zoom, (n - s) / (e - w)) });
  } else if (link.at === 'place') {
    const place = await lookUp(link.place).catch(failed);
    if (mine === asked) open({ at: 'place', place });
  } else {
    const stops = await Promise.all(link.stops.map((s) => (s === 'here' ? null : s.via ? viaPoint(s.lon, s.lat) : lookUp(s)))).catch(failed);
    if (mine !== asked) return;
    const same = !link.avoid || (link.avoid.tollRoad === store.avoid.tollRoad && link.avoid.highway === store.avoid.highway);
    locating = stops.includes(null);
    open({ at: 'trip', ends: stops, avoid: same ? undefined : link.avoid });
    stops.forEach((p, i) => { if (!p) void useLocation(i); });
  }
}

function placeRow(p: Place, name: IconName, title: string, end = '') {
  const b = el('button', { type: 'button' }, icon(name), el('span', {}, el('b', { textContent: title }), el('small', { textContent: [p.kind, p.detail].filter(Boolean).join(' · ') })), el('em', { textContent: end }));
  return b;
}
function searchFor(text: string) {
  const near = around, seen = visibleBox(), { lon, lat } = near ?? { lon: (seen[0] + seen[2]) / 2, lat: (seen[1] + seen[3]) / 2 };
  // At least a few miles across, however close the map is.
  const x = near ? 0.04 : Math.max(0.04, (seen[2] - seen[0]) / 2), y = near ? 0.035 : Math.max(0.035, (seen[3] - seen[1]) / 2), box: Box = [lon - x, lat - y, lon + x, lat + y];
  query.blur();
  go({ at: 'results', query: text, box });
}
async function showResults({ query: text, box }: { query: string; box: Box }, move: boolean, still: boolean) {
  if (!pack) { render(); return; }
  showBriefly('Searching…');
  const mine = asked, found = await engine.search(text, box).catch(failed);
  if (mine !== asked) return;
  if (found.length === 1) { go({ at: 'place', place: found[0] }, true, move); return; }
  if (found.length === 0) { show(`Nothing found for “${text}” on the installed maps.`); return; }
  const pick = (i: number) => openPlace(found[i], false, true), center = { lon: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 };
  const rows = found.map((p, i) => {
    const b = placeRow(p, 'pin', p.title, distance(metersBetween(center.lon, center.lat, p.lon, p.lat)));
    b.onclick = () => pick(i);
    return b;
  });
  drawResults(found, pick, rows);
  show(el('ol', { className: 'rows found' }, ...rows.map((b) => el('li', {}, b))));
  const outside = found.some((p) => p.lon < box[0] || p.lon > box[2] || p.lat < box[1] || p.lat > box[3]);
  if (move || (outside && !still)) fit(found.map((p) => [p.lon, p.lat]));
}
// After moving the map by hand, the same search can be done where it is now.
map.on('moveend', (e) => { if (view.at === 'results' && e.originalEvent) area.hidden = false; });
area.onclick = () => { if (view.at === 'results') go({ ...view, box: visibleBox() }, true, false); };

function searchNear(p: Place | null) {
  around = p;
  query.placeholder = p ? `Search near ${p.title}` : 'Search';
  if (!p) return;
  query.value = '';
  query.focus();
}
/** Closer than this, in meters, is being there. */
const THERE = 300;
/** Home, work and the other saved places, except where the device is now. */
function headings(kinds: Saved['as'][] = ['home', 'work']): Saved[] {
  const at = lastPosition();
  return store.saved.filter((s) => kinds.includes(s.as) && !(at && metersBetween(at.lon, at.lat, s.place.lon, s.place.lat) < THERE));
}
/** The ones listed on the main screen. */
let headed = '';
const quick = () => headings(['home', 'work', 'star']), heading = () => quick().map((s) => `${s.as} ${savedTitle(s)}`).join();
onPosition(() => { if (view.at === 'start' && heading() !== headed) drawShortcuts(); });
const shortcuts = $('#shortcuts');
/** Buttons over the map that drive to a saved place at once: as many as fit in two rows. */
function drawShortcuts() {
  headed = heading();
  shortcuts.replaceChildren(...quick().map((s) => {
    const b = el('button', { type: 'button', className: 'card' }, icon(s.as), el('span', { textContent: savedTitle(s) }));
    b.onclick = () => void driveTo(s.place);
    return b;
  }));
  fitShortcuts();
}
function fitShortcuts() {
  const all = [...shortcuts.children] as HTMLElement[], rows = new Set<number>();
  for (const b of all) b.hidden = false;
  // Read first, as hiding one moves the others.
  const tops = all.map((b) => b.offsetTop);
  all.forEach((b, i) => { rows.add(tops[i]); b.hidden = rows.size > 2; });
}
addEventListener('resize', fitShortcuts);
/** With nothing chosen: the places most likely to be wanted. */
function showHome() {
  const row = (p: Place, name: IconName, title: string) => { const b = placeRow(p, name, title); b.onclick = () => openPlace(p); return el('li', {}, b); };
  const group = (title: string, rows: Node[]) => (rows.length > 0 ? [el('h2', { textContent: title }), el('ol', { className: 'rows found' }, ...rows)] : []);
  const known = new Set(store.saved.map((s) => s.place.title));
  const home = el('div', { className: 'home' }, ...group('Saved', store.saved.map((s) => row(s.place, s.as, savedTitle(s)))),
    ...group('Recent', store.recents.filter((p) => !known.has(p.title)).slice(0, 8).map((p) => row(p, 'clock', p.title))));
  if (home.childElementCount === 0) home.append(el('p', { textContent: `Search for a place, or ${matchMedia('(pointer: coarse)').matches ? 'press and hold' : 'click'} the map.` }));
  show(home);
}
function showSaved() {
  const saved = store.saved, row = (s: Saved) => {
    const b = placeRow(s.place, s.as === 'home' || s.as === 'work' ? s.as : 'star', savedTitle(s));
    if (s.note) b.querySelector('small')!.append(el('br'), s.note);
    b.onclick = () => openPlace(s.place);
    return el('li', {}, b);
  };
  const group = (title: string, list: Saved[]) => (list.length === 0 ? [] : [el('h2', { textContent: title }), el('ol', { className: 'rows found' }, ...list.map(row))]);
  show(el('h1', { textContent: 'Saved places' }), ...group('Home and work', saved.filter((s) => s.as !== 'star')),
    ...store.lists.flatMap((list) => group(list, saved.filter((s) => s.lists?.includes(list)))),
    ...group(store.lists.length > 0 ? 'Not on a list' : 'Saved', saved.filter((s) => s.as === 'star' && !s.lists?.length)));
}

/** `all` lists every saved place, for choosing the end of a trip. */
async function options(text: string, near: { lon: number; lat: number }, pick: (p: Place) => void, all: boolean): Promise<Option[]> {
  const option = (p: Place, name: IconName, title = p.title, detail = [p.kind, p.detail].filter(Boolean).join(' · ')): Option =>
    ({ icon: name, title, detail, pick: () => pick(p) });
  const mine = (s: Saved) => option(s.place, s.as === 'star' ? 'star' : s.as, savedTitle(s), savedTitle(s) === s.place.title ? undefined : s.place.title);
  if (text) {
    // My own names first, so that "home" goes home.
    const own = store.saved.filter((s) => savedTitle(s).toLowerCase().split(' ').some((_, i, w) => w.slice(i).join(' ').startsWith(text.toLowerCase()))).slice(0, 3);
    // Then the places chosen before.
    const typed = words(text), again = typed.length === 0 ? [] : store.recents.filter((p) => { const w = words(p.title); return typed.every((t) => w.some((x) => x.startsWith(t))); }).slice(0, 2);
    const found = pack ? await engine.find(text, 7, near) : [], top = [...own.map((s) => s.place), ...again];
    const other = (list: Place[]) => (p: Place) => !list.some((q) => q.title === p.title && metersBetween(q.lon, q.lat, p.lon, p.lat) < 20);
    return [...own.map(mine), ...again.filter(other(own.map((s) => s.place))).map((p) => option(p, 'clock')), ...found.filter(other(top)).map((p) => option(p, 'pin'))];
  }
  const shown = new Set(store.saved.map((s) => s.place.title));
  return [...(all ? store.saved.map(mine) : headings().map((s): Option => ({ ...mine(s), pick: () => { query.blur(); void driveTo(s.place); } }))),
    ...(all || store.saved.length === 0 ? [] : [{ icon: 'list' as const, title: 'Saved places', detail: '', pick: () => { query.blur(); go({ at: 'saved' }); } }]),
    ...store.recents.filter((p) => !shown.has(p.title)).slice(0, 6).map((p) => option(p, 'clock'))];
}
const middle = () => ({ lon: map.getCenter().lng, lat: map.getCenter().lat });
combobox(query, (text) => options(text, around ?? middle(), (p) => { query.blur(); openPlace(p); }, false),
  () => { query.value = view.at === 'place' ? view.place.title : view.at === 'results' ? view.query : ''; }, searchFor);
$('#explore').onsubmit = $('#trip').onsubmit = (e) => e.preventDefault();
/** Closes a search or a place. */
function close() {
  const was = goHome();
  if (was) goTo(was);
}
$('#clear').onclick = () => { close(); query.focus(); };
$('#go').onclick = () => { if (view.at === 'place') void directionsTo(view.place); else void directionsTo(null); };

// Directions ---------------------------------------------------------------------------------------
function endAt(i: number): End { return i === 0 ? 'from' : i === ends.length - 1 ? 'to' : 'stop'; }
const viaPoint = (lon: number, lat: number): Place => ({ title: 'Via point', detail: '', lon, lat, via: true });
let markers: ReturnType<typeof marker>[] = [];
function drawMarkers() {
  markers.forEach((m) => m.remove());
  markers = trip ? ends.flatMap((p, i) => {
    if (!p || p.live) return [];
    if (p.via) {
      const m = viaMarker().setLngLat([p.lon, p.lat]).addTo(map);
      const change = (...by: Place[]) => { ends = ends.toSpliced(i, 1, ...by); setStops(ends); };
      m.on('dragend', () => { const at = m.getLngLat(); change(viaPoint(at.lng, at.lat)); });
      m.getElement().onclick = (e) => { e.stopPropagation(); change(); };
      return [m];
    }
    const m = marker(endAt(i), true).setLngLat([p.lon, p.lat]).addTo(map);
    m.on('dragend', async () => { const at = m.getLngLat(); setEnd(i, await engine.pointAt(at.lng, at.lat)); });
    return [m];
  }) : [];
}
/** How far along the work on the routes is. */
const finding = el('progress', { value: 0, ariaLabel: 'Finding routes' });
let choices: Choice[] = [], chosen = 0, asked = 0, working = false, locating = false;

/** Changes to a trip are not something new to go back from. */
function keepEnds() {
  view = { ...view, at: 'trip', ends };
  setStack([...stack.slice(0, -1), view]);
}
/** Changes the list of stops itself: adding, removing or reordering. */
function setStops(stops: (Place | null)[], move = false) {
  setOff = false;
  ends = stops;
  keepEnds();
  drawStops();
  void update(move);
}
async function useLocation(i: number): Promise<boolean> {
  inputs[i].value = 'Finding your location…';
  locating = true;
  const before = ends[i];
  if (!before) render();
  try {
    const here = await currentPlace();
    locating = false;
    // Another start may have been chosen in the meantime.
    if (ends[i] === before) setEnd(i, here, true);
    return true;
  } catch (e) {
    locating = false;
    if (ends[i] !== before) return true;
    setEnd(i, null, true);
    show((e as Error).message);
    return false;
  }
}

function setEnd(i: number, p: Place | null, move = false) {
  // It may have taken a while to find, and the trip may have been left since.
  if (!trip) return;
  if (!p?.live) setOff = false;
  ends = ends.with(i, p);
  if (p) store.addRecent(p);
  // A different trip starts without the detours of the last one. A new position is still the same trip.
  if (!p?.live && ends.some((x) => x?.via)) { setStops(ends.filter((x) => !x?.via), move); return; }
  keepEnds();
  fillInputs();
  void update(move);
}
/** Whether to start driving as soon as the route is there. Not if the trip is changed or left before. */
let setOff = false;
/** Drives to a place from here, without looking at the route first. */
async function driveTo(p: Place) {
  // Browsers only let a page speak that has spoken on a press, and the route takes a moment.
  readySound();
  locating = true;
  go({ at: 'trip', ends: [null, p] });
  setOff = true;
  if (!await useLocation(0)) setOff = false;
}
/** A new trip from the current location, as nearly all are. */
async function directionsTo(p: Place | null) {
  if (p) store.addRecent(p);
  // Known from the start, so that nothing is asked for or moved before the position is there.
  locating = true;
  go({ at: 'trip', ends: [null, p] });
  if (!p) inputs[1].focus();
  if (await useLocation(0) || !trip) return;
  // Without a position, start from home.
  const home = store.named('home');
  if (home && home.title !== p?.title) setEnd(0, home, true); else if (p) inputs[0].focus();
}
$('#back').onclick = back;
$('#swap').onclick = () => setStops(ends.toReversed(), true);
onRouteDrag((from, to, done) => {
  const r = choices[chosen]?.route;
  if (!dragged) {
    if (!r) return;
    // The leg it was picked up from is the one with the closest point.
    let at = 0, nearest = Infinity;
    r.points.forEach(([x, y], i) => { const d = metersBetween(from.lng, from.lat, x, y); if (d < nearest) { nearest = d; at = i; } });
    const leg = r.legEnds ? r.legEnds.findIndex((end) => at < end) : 0;
    dragged = { stops: ends, leg };
  }
  const { stops, leg } = dragged, next = stops.toSpliced(leg + 1, 0, viaPoint(to.lng, to.lat));
  if (done) { dragged = null; setStops(next); } else void preview(next as Place[]);
});
/** The trip as it was when the route was picked up, and the leg being dragged. */
let dragged: { stops: (Place | null)[]; leg: number } | null = null, previewing = false;
/** Shows where a dragged route would go. Skips positions that come while one is still being worked out. */
async function preview(stops: Place[]) {
  if (previewing) return;
  previewing = true;
  const found = await engine.routes(stops, avoid(), null).catch(() => []);
  previewing = false;
  if (dragged && found.length > 0) { choices = found; chosen = 0; render(); }
}
$('#add').append(icon('add'), 'Add destination');
$('#add').onclick = () => { setStops([...ends, null]); inputs[inputs.length - 1].focus(); };

/** One field for each stop. */
function drawStops() {
  const shown = ends.flatMap((p, i) => (p?.via ? [] : [i])), many = shown.length > 2;
  inputs = [];
  const rows = shown.map((i, place) => {
    const name = i === 0 ? 'Start' : many ? `Destination ${place}` : 'Destination';
    const input = el('input', { placeholder: i === 0 ? 'Choose start' : 'Choose destination', ariaLabel: name, spellcheck: false });
    const row = el('div', { className: 'field' }, el('i', { className: `dot ${endAt(i)}` }), input);
    combobox(input, (text) => stopOptions(i, input, text), () => { if (input.value !== 'Finding your location…') input.value = ends[i]?.title ?? ''; });
    if (many) {
      const remove = el('button', { type: 'button', className: 'icon', ariaLabel: `Remove ${name.toLowerCase()}` }, icon('close'));
      remove.onclick = () => setStops(ends.filter((p, k) => k !== i && !p?.via), true);
      const grip = el('button', { type: 'button', className: 'icon grip', ariaLabel: `Move ${name.toLowerCase()}. Use the arrow keys.` }, icon('grip'));
      const moveTo = (to: number) => { const list = shown.map((k) => ends[k]); list.splice(to, 0, ...list.splice(place, 1)); setStops(list, true); };
      grip.onkeydown = (e) => {
        const to = place + (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0);
        if (to === place || to < 0 || to >= shown.length) return;
        e.preventDefault();
        moveTo(to);
        $('#stops').children[to].querySelector<HTMLElement>('.grip')?.focus();
      };
      grip.onpointerdown = (e) => {
        grip.setPointerCapture(e.pointerId);
        row.classList.add('moving');
        let to = place;
        grip.onpointermove = (m) => {
          // The row's place among the others follows the pointer.
          const others = rows.filter((o) => o !== row);
          to = others.filter((o) => { const b = o.getBoundingClientRect(); return b.top + b.height / 2 < m.clientY; }).length;
          rows.forEach((o, k) => { o.style.order = String(o === row ? to * 2 - 1 : others.indexOf(rows[k]) * 2); });
        };
        grip.onpointerup = grip.onpointercancel = () => {
          grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
          if (to !== place) moveTo(to); else row.classList.remove('moving');
        };
      };
      row.append(grip, remove);
    }
    inputs[i] = input;
    return row;
  });
  $('#stops').replaceChildren(...rows);
  fillInputs();
}
async function stopOptions(i: number, input: HTMLInputElement, text: string): Promise<Option[]> {
  const pick = (p: Place) => {
    setEnd(i, p, true);
    const open = ends.indexOf(null);
    if (open < 0) input.blur(); else inputs[open].focus();
  };
  const live: Option = { icon: 'locate', title: 'Your location', detail: '', pick: () => { input.blur(); void useLocation(i); } };
  const near = ends[i === 0 ? ends.length - 1 : 0] ?? middle();
  return [...(text || ends.some((p) => p?.live) ? [] : [live]), ...await options(text, near, pick, true)];
}

/** Brings all routes into view. */
function showAll(atOnce = false) {
  const points = [...choices.flatMap((c) => c.route.points), ...ends.flatMap((p): [number, number][] => (p ? [[p.lon, p.lat]] : []))];
  if (atOnce) fit(points, true); else include(points);
}
/** Works out the routes for the current ends. */
async function update(move = false) {
  drawMarkers();
  drawResults([], () => {});
  const mine = ++asked, stops = ends.filter((p) => p !== null);
  $('#add').hidden = stops.length < ends.length || stops.filter((p) => !p.via).length >= 10;
  choices = [];
  chosen = 0;
  working = trip && stops.length === ends.length;
  render();
  if (working) {
    let problem = '';
    const found = await findRoutes(stops, (share) => { if (mine === asked) finding.value = share; }).catch((e: Error) => { problem = e.message; return []; });
    // The trip changed while this one was worked out.
    if (mine !== asked) return;
    choices = found;
    working = false;
    render();
    if (problem) show(problem);
  }
  if (setOff && working === false && choices.length > 0) { setOff = false; guide(drive(choices[chosen].route, false), false); return; }
  if (!move || !trip) return;
  // With the position still to come, the routes follow in a moment, and the map moves once, for them.
  if (choices.length > 0) showAll(); else if (stops[0] && !locating && !sees(camera(), stops[0])) focus(stops[0].lon, stops[0].lat, 14);
}

function render() {
  // Something else than a search along the route is shown from here on.
  if (closeAlong) { const close = closeAlong; closeAlong = null; close(); drawResults([], () => {}); }
  drawRoutes(choices.map((c) => ({ points: c.route.points, label: duration(c.route.seconds) })), chosen, choose);
  const shown = choices[chosen]?.route;
  const ahead = shown && new Drive(shown);
  drawSlow(ahead ? ahead.slowParts(0, Infinity) : []);
  if (!pack) {
    const b = el('button', { type: 'button', className: 'plain main', textContent: 'Choose a map' });
    b.onclick = () => openSettings('Maps');
    show(el('h1', { textContent: 'Add a map to begin' }),
      el('p', { textContent: 'Maps are stored on this device and work offline.' }), el('div', { className: 'row start' }, b));
    return;
  }
  if (!trip) { showHome(); return; }
  if (locating && ends.at(-1) && ends.includes(null)) { showBriefly('Finding your location…'); return; }
  if (ends.includes(null)) { show(`Choose a ${ends[0] || locating ? 'destination' : 'start'}: search, or click the map.`); return; }
  if (working) { finding.value = 0; showBriefly(el('div', { className: 'finding' }, 'Finding routes…', finding)); return; }
  if (choices.length === 0) { show(`No route found between these places on the installed maps.`); return; }
  const routes = choices.map((c) => c.route);
  show(el('div', { className: 'routes' }, ...choices.map(({ route, note }, i) => {
    const b = el('button', { type: 'button', className: i === chosen ? 'on' : '' },
      el('span', { className: 'time' }, duration(route.seconds), el('small', { textContent: distance(route.meters) })),
      el('span', {}, `via ${mainRoad(route, routes.filter((r) => r !== route)) || 'unnamed roads'}`, el('small', { textContent: [note, route.delay >= 60 ? `${duration(route.delay)} of traffic` : '', `arrive ${arrival(route.seconds)}`].filter(Boolean).join(' · ') })));
    b.ariaPressed = String(i === chosen);
    b.onclick = () => choose(i);
    return b;
  })), ...asLinked(), hoursAtStops(routes[chosen]), tools(routes[chosen]), ...warnings(routes[chosen]), ...details(routes[chosen]));
}
/** Tells that the trip does not go by the settings. */
function asLinked(): Node[] {
  if (view.at !== 'trip' || !view.avoid) return [];
  const { tollRoad, highway } = view.avoid, mine = el('button', { type: 'button', className: 'link', textContent: 'Use my settings' });
  mine.onclick = () => { avoidAsSet(); void update(true); };
  return [el('p', { className: 'note' }, `As in the link, this ${tollRoad || highway ? `avoids ${[tollRoad && 'tolls', highway && 'highways'].filter(Boolean).join(' and ')}` : 'does not avoid tolls or highways'}.`), mine];
}
function choose(i: number) { chosen = i; render(); }
/** Says so if a stop is closed on arriving there, or closes soon after. It is filled in when that is known. */
function hoursAtStops(r: Route): Node {
  const box = el('div'), stops = ends.slice(1).filter((p) => p && !p.via) as Place[], now = Date.now();
  let seconds = 0, k = 0;
  for (const s of r.steps) {
    seconds += s.seconds;
    if (s.kind !== 'arrive') continue;
    const p = stops[k++], at = new Date(now + seconds * 1000), line = el('p', { className: 'warning', hidden: true });
    box.append(line);
    // An address has no hours.
    if (!p || p.street || p.live) continue;
    void engine.details(p.title, p.lon, p.lat).then(async (d) => {
      const text = d?.hours ? await closing(d.hours, p.lon, p.lat, at) : '';
      line.hidden = !text;
      line.textContent = `${p.title}: ${text}.`;
    }).catch(() => {});
  }
  return box;
}

const drive = (r: Route, simulated: boolean) => () => {
  recorder.pretend = simulated;
  driven = !simulated;
  if (!simulated) { store.driveTo(ends.slice(1).filter((p) => p !== null)); drawSaved(); }
  recorder.note('drive', { stops: ends, avoid: avoid(), chosen, choices, traffic: counted });
  const { lon, lat } = ends[0]!;
  startDrive(r, store, underway, [lon, lat], simulated);
};
/** How everything was when guidance began. */
let setting: { /** Null if the routes were never shown. */ camera: Camera | null; ends: typeof ends; choices: Choice[]; chosen: number; live: boolean; /** The routes were made with other settings than those of now. */ stale?: boolean; counted: Traffic | null; from: { lon: number; lat: number } | null };
function guide(start: () => void, seen = true) {
  readySound();
  driven = there = false;
  setting = { camera: seen ? camera() : null, ends, choices, chosen, live, counted, from: lastPosition() };
  routedWith = routing();
  closeAll();
  setStack([...stack, { ...view, at: 'trip', ends, guiding: true }]);
  start();
  look();
}
/** What can be done with a route. Following it only makes sense from where the device is. */
function tools(r: Route): Node {
  const button = (name: IconName, text: string, act: () => void, className = 'plain') => {
    const b = el('button', { type: 'button', className }, icon(name), text);
    b.onclick = act;
    return b;
  };
  return el('div', { className: 'tools' },
    ...(ends[0]?.live ? [button('locate', 'Start', () => guide(drive(r, false)), 'plain main')] : []),
    button('list', 'Steps', () => guide(() => startPreview(r, underway.leave))),
    button('play', 'Simulate', () => guide(drive(r, true))),
    shareButton(() => linkOf(view)!, `Directions to ${ends.at(-1)!.title}`, 'plain'),
    ...(ends.filter((p) => !p?.via).length < 10 ? [button('search', 'Add a stop on the way', () => showAlong(r))] : []),
    ...(canReport ? [button('report', 'Report a problem', openReport)] : []));
}
/** Goes on from a position on the way, along a route to the stops still ahead. */
function goOn(from: Place, later: (Place | null)[], choice: Choice) {
  ends = [from, ...later];
  setStack([...stack.slice(0, -1), { ...view, at: 'trip', ends, guiding: true }]);
  choices = [choice];
  chosen = 0;
  drawMarkers();
}
async function newWay(from: Place, later: (Place | null)[]): Promise<Choice | null> {
  const [best] = await findRoutes([from, ...later] as Place[], () => {});
  // The drive may be over by now.
  if (!best || !guiding()) return null;
  recorder.note('new route', { stops: [from, ...later], avoid: avoid(), choice: best, traffic: counted });
  goOn(from, later, best);
  return best;
}
/** The trip while it is being driven. */
const underway: Trip = {
  reroute: (from, passed) => newWay(from, ends.slice(1 + passed)),
  async look(from, passed, route) {
    const stops = withHome([from, ...ends.slice(1 + passed)] as Place[]);
    const { found, live, traffic } = trafficOn() ? await underwayNow(stops, route, passed, avoid())
      : { found: await engine.underway(stops, route, passed, avoid(), null), live: false, traffic: null };
    // The traffic of every minute would be a lot to send. How it slows this route says most of it.
    recorder.note('look', { live, seconds: found.same.seconds, delay: found.same.delay, stretches: found.same.stretches, others: found.others.map(({ route: { seconds, meters }, note }) => ({ seconds, meters, note })) }, { stops, others: found.others, traffic });
    return { ...found, live };
  },
  options: briefSettings,
  changed() {
    if (routing() === routedWith) return false;
    routedWith = routing();
    return setting.stale = true;
  },
  take(other, from, passed) {
    recorder.note('take', { from, choice: other });
    goOn(from, ends.slice(1 + passed), other);
  },
  // With the stop go the points the route was dragged through to get there.
  skip(from, passed) { const later = ends.slice(1 + passed); return newWay(from, later.slice(later.findIndex((p) => !p?.via) + 1)); },
  park(lon, lat) {
    const old = store.saved.find((s) => s.as === 'star' && s.name === PARKED), place: Place = { title: PARKED, detail: new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), lon, lat };
    if (old) store.toggle(old.place, 'star');
    store.toggle(place, 'star');
    store.describe(place, { name: PARKED });
    drawSaved();
  },
  arrived() { there = driven; },
  leave: back,
};
const PARKED = 'Parked car';
let closeAlong: (() => void) | null = null;
/** Searches along the route. Each place found comes with the time it adds. */
function showAlong(r: Route) {
  const mine = asked, field = el('input', { placeholder: 'Search along the route', ariaLabel: 'Search along the route', enterKeyHint: 'search' });
  const form = el('form', { className: 'along', autocomplete: 'off' }, field), list = el('div'), leave = el('button', { type: 'button', className: 'link' }, icon('back'), 'Back to the route');
  leave.onclick = () => { closeAlong?.(); render(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (!text) return;
    list.textContent = 'Searching…';
    const found = await engine.along(text, r.points);
    if (mine !== asked || !list.isConnected) return;
    if (found.length === 0) { list.textContent = `Nothing found for “${text}” near this route.`; return; }
    // The leg it belongs to is the first one that ends after it.
    const leg = (i: number) => (r.legEnds ? Math.max(0, r.legEnds.findIndex((end) => found[i].at < end)) : 0);
    const pick = (i: number) => setStops(ends.toSpliced(leg(i) + 1, 0, found[i].place), true);
    const rows = found.map(({ place }, i) => { const b = placeRow(place, 'pin', place.title, '…'); b.onclick = () => pick(i); return b; });
    drawResults(found.map((f) => f.place), pick, rows);
    list.replaceChildren(el('ol', { className: 'rows found' }, ...rows.map((b) => el('li', {}, b))));
    fit([...r.points, ...found.map((f): [number, number] => [f.place.lon, f.place.lat])]);
    const stops = ends as Place[];
    for (const [i, { place }] of found.entries()) {
      const more = await engine.detour(stops, leg(i), place, avoid()).catch(() => null);
      if (mine !== asked || !rows[i].isConnected) return;
      rows[i].querySelector('em')!.textContent = more === null ? 'No way there' : more < 45 ? 'On the way' : `+${duration(more)}`;
    }
  };
  show(leave, form, list);
  closeAlong = opened(() => { closeAlong = null; drawResults([], () => {}); if (mine === asked && list.isConnected) render(); });
  field.focus();
}

/** Says so when something to avoid could not be avoided. */
function warnings(r: Route): Node[] {
  const forced = new Set(r.penalties.filter((p) => p.seconds >= NEVER).map((p) => REASONS[p.reason].toLowerCase()));
  return forced.size === 0 ? [] : [el('p', { className: 'warning', textContent: `No way around: ${[...forced].join(', ')}.` })];
}
function details(r: Route): Node[] {
  const row = (lead: Node | string, text: string, end: string, lon: number, lat: number) => {
    const b = el('button', { type: 'button' }, lead, el('span', { textContent: text }), el('em', { textContent: end }));
    b.onclick = () => { settle('half'); focus(lon, lat, 17); };
    onPointing(b, (on) => pointOut(on ? { lon, lat } : null, text, lead instanceof Node ? lead.cloneNode(true) : undefined));
    return el('li', {}, b);
  };
  const stepRow = (s: Step) => {
    const li = row(icon(stepIcon(s)), stepText(s), s.kind === 'arrive' ? '' : distance(s.meters), s.lon, s.lat);
    // Only if some of them are wrong.
    if (s.lanes?.some((l) => !l.use)) li.querySelector('span')!.append(laneRow(s));
    return li;
  };
  const list = (steps: Step[]) => el('ol', { className: 'rows' }, ...steps.map(stepRow)), legs = legsOf(r.steps);
  const measures = ({ meters, seconds }: { meters: number; seconds: number }) => `${duration(seconds)} · ${distance(meters)}`;
  const penalties = r.penalties.filter((p) => p.seconds < NEVER), cost = penalties.reduce((t, p) => t + p.seconds, 0);
  return [
    ...legs.flatMap(({ parts, end, ...leg }) => [
      ...(legs.length > 1 ? [el('h2', { className: 'leg' }, end.home ? 'Home' : end.name || 'Destination', el('small', { textContent: measures(leg) }))] : []),
      ...parts.map(({ title, steps }) => (title ? el('details', { className: 'part' }, el('summary', {}, icon('next'), el('span', {}, title, el('small', { textContent: measures(size(steps)) }))), list(steps)) : list(steps))),
      list([end]),
    ]),
    el('details', {}, el('summary', { textContent: `Preference cost: ${cost} s` }),
      el('ol', { className: 'rows' }, ...penalties.map((p) => row('', `${REASONS[p.reason]}: ${p.onto}`, `+${p.seconds} s`, p.lon, p.lat)))),
    el('p', { className: 'note', textContent: live ? `Traffic as of ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Quiet streets have none on record.` : trafficOn() ? 'Traffic cannot be reached right now. Times do not include it.' : 'Times do not include traffic.' }),
  ];
}

/** Two presses within this many milliseconds are one double press. */
const TWICE = 300;
// Map clicks ---------------------------------------------------------------------------------------
async function placeUnder(point: { x: number; y: number }, lon: number, lat: number): Promise<Place | null> {
  const h = hit([point.x, point.y]);
  if (h?.layer === 'saved') return store.saved[h.index].place;
  if (h?.layer === 'results') return results[h.index];
  if (h?.layer === 'pois' && h.title) return await engine.namedAt(h.title, h.lon, h.lat) ?? { title: h.title, detail: '', lon: h.lon, lat: h.lat };
  return trip ? engine.pointAt(lon, lat) : null;
}
/** A press counts once it is clear that it is not the first of two, which zoom. */
let press = { timer: 0, at: 0, point: { x: 0, y: 0 } };
const taps = new Taps();
{
  const spots = (touches: TouchList) => Array.from(touches, (t) => ({ x: t.clientX, y: t.clientY }));
  // Before the map gets them: it stops gliding at a touch.
  const on = (type: 'touchstart' | 'touchmove' | 'touchend', act: (e: TouchEvent) => void) => map.getContainer().addEventListener(type, act, { capture: true, passive: true });
  on('touchstart', (e) => taps.down(spots(e.touches), e.timeStamp));
  // A pan right after a tap takes the tap back.
  on('touchmove', (e) => { taps.slide(spots(e.touches)); if (taps.slipped) clearTimeout(press.timer); });
  on('touchend', (e) => taps.up(spots(e.changedTouches), e.timeStamp));
  map.on('move', (e) => { if (e.originalEvent) taps.moved(performance.now()); });
}
map.on('click', (e) => {
  const by = taps.click(e.originalEvent.timeStamp);
  if (by === 'slip') return;
  const { point } = e, now = Date.now(), again = now - press.at < TWICE && Math.hypot(point.x - press.point.x, point.y - press.point.y) < 40;
  if (again) clearTimeout(press.timer);
  press = { at: now, point, timer: again ? 0 : window.setTimeout(() => void pressed(e, by === 'tap'), TWICE) };
});
// The second one may also be held and dragged.
map.on('zoomstart', (e) => { if (e.originalEvent) clearTimeout(press.timer); });
async function pressed(e: MapMouseEvent, finger: boolean) {
  if (!pack) return;
  const { lng, lat } = e.lngLat, h = hit(e.point);
  if (h?.layer === 'alerts' && !measuring()) { openAlert(h.id); return; }
  if (guiding()) { if (h?.layer === 'others') chooseOther(h.index); return; }
  if (measuring()) { addPoint(lng, lat); return; }
  if (h?.layer === 'results') { pickResult(h.index); return; }
  if (trip) {
    const open = ends.indexOf(null);
    if (open >= 0) setEnd(open, await placeUnder(e.point, lng, lat)); else if (h?.layer === 'others') choose(h.index);
    return;
  }
  const p = await placeUnder(e.point, lng, lat);
  if (p) openPlace(p, false);
  else if (view.at === 'place') close();
  // A finger on an empty spot most often was to move the map. A long press asks what is there.
  else if (!finger) openPlace(await engine.pointAt(lng, lat), false);
}
map.on('contextmenu', (e) => {
  if (!pack || guiding()) return;
  const { lng, lat } = e.lngLat, at = () => engine.pointAt(lng, lat);
  const end = (i: number) => async () => {
    const p = await at();
    if (trip) setEnd(i, p, ends[i === 0 ? 1 : 0] !== null); else if (i === 0) go({ at: 'trip', ends: [p, null] }, false, false); else void directionsTo(p);
  };
  const spot = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
  showMenu(e.lngLat, [[spot, () => navigator.clipboard.writeText(spot), 'Copied'], ['Directions from here', end(0)], ['Directions to here', end(ends.length - 1)],
    ...(trip ? (ends.includes(null) ? [] : [['Add a stop here', async () => setStops([...ends, await at()], true)] as [string, () => void]]) : [['What is here?', async () => openPlace(await at(), false)] as [string, () => void],
      ['Search nearby', async () => { const p = await at(); openPlace(p, false); searchNear(p); }] as [string, () => void]]),
    ...(trip ? [] : [['Share this view', shareView, asks ? undefined : 'Link copied'] as [string, () => unknown, string?]]),
    ['Measure distance', () => { stopMeasuring(); addPoint(lng, lat); }]], aboutPicture(e.lngLat));
});
/** The part of the map that is not under the panel. */
function shareView() {
  const [w, s, e, n] = visibleBox();
  return share({ at: 'map', lon: (w + e) / 2, lat: (s + n) / 2, zoom: map.getZoom() }, 'Map');
}
/** Tells about the picture under a spot, in the aerial view. */
function aboutPicture(at: MapMouseEvent['lngLat']): Node | undefined {
  const about = aboutAerial(at);
  if (!about) return undefined;
  const line = el('a', { className: 'about', textContent: 'Aerial picture…', target: '_blank', rel: 'noopener' });
  about.then(({ from, taken, pixel, site }) => { line.href = site; line.title = 'Open their web site'; line.replaceChildren(`${from}, ${taken}`, el('br'), pixelSize(pixel)); }, () => { line.textContent = 'No answer about this picture'; });
  return line;
}

const zoomKey = (by: 1 | -1) => () => {
  // The map does this itself when it has the focus.
  if (document.activeElement === map.getCanvas()) return false;
  if (by > 0) map.zoomIn(); else map.zoomOut();
};
const besides = (act: () => void) => () => { if (guiding() || !pack) return false; act(); };
onKeys({
  '/': besides(() => {
    fold(false);
    const open = ends.indexOf(null);
    (trip ? inputs[open < 0 ? inputs.length - 1 : open] : query).focus();
  }),
  d: besides(() => { if (!trip) $('#go').click(); }),
  p: besides(() => fold(!folded())),
  l: besides(pressLocate),
  '+': zoomKey(1), '=': zoomKey(1), '-': zoomKey(-1),
  // On the main screen, it only closes what is open over the map.
  escape: () => { if (guiding()) return false; if (!closeLast() && view.at !== 'start') back(); },
  '?': besides(() => openSettings('Display')),
});

drawSaved();
addEventListener('storage', (e: StorageEvent) => {
  if (e.key === 'maps.saved') { drawSaved(); if (view.at === 'start') render(); }
  if (e.key === 'maps.traffic') drawTraffic();
  if (e.key === 'maps.alerts') showAlerts(store.alerts);
  if (e.key === 'maps.avoid') avoidAsSet();
  if ((e.key === 'maps.avoid' || e.key === 'maps.traffic') && trip) void update();
  if (e.key === 'maps.units' || e.key === 'maps.theme') { look(); refresh(); }
  // Another tab changed the maps. Old files are gone, so start again with the new ones.
  if (e.key === 'maps.map' && e.newValue !== JSON.stringify(packs.map(buildOf).join())) location.reload();
});
drawTraffic();
showAlerts(store.alerts);
prepareUsage(store, () => ({ app: __BUILD__, maps: store.map, device: navigator.userAgent, settings: { avoid: store.avoid, units: store.units, voice: store.voice, traffic: trafficOn() } }), () => {
  const { lng, lat } = map.getCenter();
  return { view, ends, chosen, live, guiding: guiding(), text: content.innerText.slice(0, 2000), map: { lon: lng, lat, zoom: map.getZoom() }, screen: [innerWidth, innerHeight] };
});
void prepareLocation((e) => show(e.message));
ready = true;
apply(view, !last || view.at === 'trip');
filled();
ends.forEach((p, i) => { if (p?.live) void useLocation(i); });
if (pack) void store.renew((p) => engine.namedAt(p.title, p.lon, p.lat)).then(() => { if (view.at === 'start') render(); }).catch((e) => console.warn(e));
