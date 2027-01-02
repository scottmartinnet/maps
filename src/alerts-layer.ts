/** The alerts on the map. They are asked for where the map is, and around the car during a drive. */
import { type AlertSource, SOURCES } from './alert-sources.ts';
import { alertPicture } from './alert-icons.ts';
import { Alerts, ago } from './alerts.ts';
import { el } from './dom.ts';
import { ALERTS_ZOOM, drawAlerts, map, showMenu } from './map.ts';
import { plugin } from './live.ts';
import type { Box } from './places.ts';

/** Those of a plugin come last, so that what an agency knows of the same trouble is kept. */
const added: AlertSource[] = plugin?.alerts ? [{ name: plugin.name, site: '', box: [-180, -90, 180, 90], local: true, read: (signal, area) => plugin!.alerts!(area, signal) }] : [];
export const alerts = new Alerts([...SOURCES, ...added], (now) => drawAlerts(now));
let on = false;
/** How far around the car to ask, in degrees. */
const AROUND = 0.1;
function look(area: Box) { if (on && navigator.onLine) void alerts.look(area); }
export const lookForAlerts = (lon: number, lat: number) => look([lon - AROUND, lat - AROUND, lon + AROUND, lat + AROUND]);
function lookHere() {
  if (document.visibilityState !== 'visible' || map.getZoom() < ALERTS_ZOOM) return;
  const b = map.getBounds();
  look([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
}
map.on('moveend', lookHere);
for (const change of ['visibilitychange', 'online'] as const) (change === 'online' ? window : document).addEventListener(change, lookHere);
setInterval(lookHere, 30_000);

export function showAlerts(show: boolean) {
  on = show;
  if (on) lookHere(); else alerts.clear();
}
/** Tells about an alert that was pressed on the map. */
export function openAlert(id: string) {
  const a = alerts.now.find((x) => x.id === id);
  if (!a) return;
  const from = alerts.sourceOf(a);
  showMenu([a.lon, a.lat], [], el('div', { className: 'alert' }, alertPicture(a.kind), el('div', {}, el('strong', { textContent: a.title }), ...(a.where ? [el('span', { textContent: a.where })] : []),
    el('small', {}, ...(a.since === undefined ? [] : [`Reported ${ago(a.since)} · `]), from?.site ? el('a', { href: from.site, target: '_blank', rel: 'noopener', textContent: from.name }) : from?.name ?? ''))), 16);
}
