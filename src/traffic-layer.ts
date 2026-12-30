/** The colors of the traffic on the map. They come in tiles like the roads, so that both show up together. */
import { trafficIn } from './live.ts';
import { map, refreshTraffic, roadTile, serveTraffic, showTrafficLayers } from './map.ts';
import { type TileId, TrafficView } from './traffic-view.ts';
import type { Message } from './traffic-worker.ts';

let worker: Worker | null = null, last = 0;
const painting = new Map<number, (made: Uint8Array) => void>();
function send(m: Message, move: Transferable[] = []) {
  if (!worker) {
    worker = new Worker(new URL('./traffic-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { painting.get(data.painted)?.(data.made); painting.delete(data.painted); };
    worker.onerror = (e) => { console.warn(e.message); for (const done of painting.values()) done(new Uint8Array()); painting.clear(); };
  }
  worker.postMessage(m, move);
}
const view = new TrafficView({
  view() { const b = map.getBounds(); return { box: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: map.getZoom() }; },
  ask: (box, zoom) => trafficIn([box], zoom),
  keep: (id, traffic) => send({ keep: id, traffic }), drop: (id) => send({ drop: id }),
  changed: refreshTraffic,
  ahead: () => document.visibilityState === 'visible' && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData,
});
serveTraffic(async (id: TileId, signal) => {
  const [using, roads] = await Promise.all([view.tile(id, signal), roadTile(id)]);
  if (using === 0 || !roads || signal.aborted) return new Uint8Array();
  return new Promise((done) => { painting.set(++last, done); send({ paint: last, tile: id, roads, with: using }, [roads.buffer]); });
});

let settled = 0, shown = false;
map.on('moveend', () => { if (!shown) return; clearTimeout(settled); settled = window.setTimeout(() => void view.look(), 400); });
/** Shows the traffic, as it is now, or hides it. */
export function showTraffic(on: boolean) {
  showTrafficLayers(on);
  if (on) void view.look(shown); else if (shown) { clearTimeout(settled); view.stop(); }
  shown = on;
}
