/** The device's position: the blue dot, and a button that keeps the map on it. */
import * as maplibre from 'maplibre-gl';
import { el, icon } from './dom.ts';
import { focus, map, setData } from './map.ts';
import type { Place } from './places.ts';

const dot = el('div', { className: 'me' }, el('i'));
const marker = new maplibre.Marker({ element: dot, rotationAlignment: 'map' });
const button = el('button', { type: 'button', title: 'Your location', ariaLabel: 'Your location' }, icon('locate'));
let latest: GeolocationPosition | null = null, watch: number | null = null, following = false;

const problem = (e: GeolocationPositionError) => new Error(
  e.code === e.PERMISSION_DENIED ? 'This page is not allowed to see your location. You can change that in the browser’s site settings.' : 'Your location could not be found.');

/** A circle on the map, drawn as a many-sided shape so that it keeps its size in meters. */
function circle({ longitude, latitude, accuracy }: GeolocationCoordinates) {
  const ring = Array.from({ length: 49 }, (_, i): [number, number] => {
    const a = (i / 48) * 2 * Math.PI;
    return [longitude + (accuracy * Math.cos(a)) / (111320 * Math.cos((latitude * Math.PI) / 180)), latitude + (accuracy * Math.sin(a)) / 110540];
  });
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring] } };
}
function moved(p: GeolocationPosition) {
  latest = p;
  const { longitude, latitude, heading, speed } = p.coords;
  marker.setLngLat([longitude, latitude]).addTo(map);
  // The direction of travel means nothing when standing still.
  const facing = heading !== null && !Number.isNaN(heading) && (speed ?? 0) > 1;
  dot.classList.toggle('facing', facing);
  if (facing) marker.setRotation(heading);
  setData('accuracy', [circle(p.coords)]);
  for (const l of listeners) l(p.coords);
  if (following) focus(longitude, latitude);
}
const listeners = new Set<(at: GeolocationCoordinates) => void>();
/** Calls `act` with every new position, starting with the latest. Gives back a function that ends it. */
export function onMove(act: (at: GeolocationCoordinates) => void, failed: (e: Error) => void): () => void {
  follow(false);
  listeners.add(act);
  startWatching(failed);
  // However old: a device that is not moving does not report again.
  if (latest) act(latest.coords);
  return () => { listeners.delete(act); };
}
/** Tells of new positions, but does not ask for any. */
export const onPosition = (act: () => void) => { listeners.add(act); };
/** Where the device was last, if that is known. */
export const lastPosition = () => latest && { lon: latest.coords.longitude, lat: latest.coords.latitude };
/** Puts the dot somewhere else than the device says, such as on the road next to it. */
export function placeDot(lon: number, lat: number, heading: number) {
  marker.setLngLat([lon, lat]).setRotation(heading);
  dot.classList.add('facing');
}
/** Puts the dot back where the device is, or takes it away if that is not known. */
export function releaseDot() { dot.classList.remove('facing'); if (latest) moved(latest); else marker.remove(); }
/** Whether the map stays on the device's position. */
export function follow(on: boolean) {
  following = on;
  button.classList.toggle('on', on);
}
/** Starts the blue dot. Asks for permission if that has not been given. */
function startWatching(failed: (e: Error) => void = () => {}) {
  if (watch !== null) return;
  watch = navigator.geolocation.watchPosition(moved, (e) => {
    // Losing the signal for a moment is normal while driving. Being refused is final.
    if (e.code !== e.PERMISSION_DENIED && latest) return;
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = null;
    follow(false);
    failed(problem(e));
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

/** Where the device is now, as the start of a trip. */
export async function currentPlace(): Promise<Place> {
  // While being watched, a device that has not moved is still where it was.
  if (!latest || (watch === null && Date.now() - latest.timestamp > 30000)) {
    moved(await new Promise<GeolocationPosition>((done, fail) => {
      navigator.geolocation.getCurrentPosition(done, (e) => fail(problem(e)), { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
    }));
    startWatching();
  }
  const { longitude, latitude } = latest!.coords;
  return { title: 'Your location', detail: '', lon: longitude, lat: latitude, live: true };
}

/** Does what the button does. */
export const pressLocate = () => button.click();
/** Adds the button, and the dot at once if the page was allowed to see the position before. */
export async function prepareLocation(failed: (e: Error) => void) {
  map.addControl({
    onAdd: () => el('div', { className: 'maplibregl-ctrl maplibregl-ctrl-group locate' }, button),
    onRemove: () => button.parentElement?.remove(),
  }, 'bottom-right');
  button.onclick = (e) => {
    follow(!following);
    if (!following) return;
    if (latest) focus(latest.coords.longitude, latest.coords.latitude, undefined, { by: e });
    startWatching(failed);
  };
  map.on('dragstart', () => follow(false));
  const permission = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
  if (permission?.state === 'granted') startWatching();
}
