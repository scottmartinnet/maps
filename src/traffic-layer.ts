/** The colors of the traffic on the map. They come in tiles like the roads, which the map asks for while it moves and keeps for going back. */
import { trafficIn } from './live.ts';
import { roadTile, serveTraffic } from './map.ts';
import { trafficTiles } from './traffic-tile.ts';
import type { Message } from './traffic-worker.ts';

let worker: Worker | null = null, last = 0;
const painting = new Map<number, (made: Uint8Array) => void>();
function send(m: Message, move: Transferable[]) {
  if (!worker) {
    worker = new Worker(new URL('./traffic-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { painting.get(data.painted)?.(data.made); painting.delete(data.painted); };
    worker.onerror = (e) => { console.warn(e.message); for (const done of painting.values()) done(new Uint8Array()); painting.clear(); };
  }
  worker.postMessage(m, move);
}
serveTraffic(trafficTiles({
  ask: (box, zoom) => trafficIn([box], zoom),
  async paint(tile, traffic) {
    const roads = await roadTile(tile);
    if (!roads || traffic.lines.length === 0) return new Uint8Array();
    return new Promise((done) => { painting.set(++last, done); send({ paint: last, tile, roads, traffic }, [roads.buffer]); });
  },
  seen: () => new Promise((done) => {
    if (document.visibilityState === 'visible') done(); else document.addEventListener('visibilitychange', () => done(), { once: true });
  }),
}));
