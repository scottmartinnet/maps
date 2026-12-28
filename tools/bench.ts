/** Measures how long the app's work takes on some states: node tools/bench.ts texas oklahoma. Trips are random but the same every time. */
import { Engine } from '../src/engine.ts';
import { Flag, metersBetween } from '../src/graph.ts';
import type { PlaceSearch } from '../src/places.ts';
import { AVOID, PREFERENCES, avoiding } from '../src/preferences.ts';
import type { Roads } from '../src/roads.ts';
import { Router, type Snap } from '../src/router.ts';
import { openStates } from './open-pack.ts';

const states = process.argv.length > 2 ? process.argv.slice(2) : ['texas'], began = performance.now();
const show = (what: string, ms: number[], more = '') => {
  const s = ms.toSorted((a, b) => a - b), at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]);
  console.log(`${what.padEnd(26)} median ${String(at(0.5)).padStart(6)} ms, worst ${String(at(1)).padStart(6)} ms${more && `, ${more}`}`);
};
const time = (act: () => unknown) => { const t = performance.now(); act(); return performance.now() - t; };
let roads!: Roads, places!: PlaceSearch;
show('Open', [time(() => { ({ roads, places } = openStates(...states)); })]);
const engine = new Engine(roads, places), router = new Router(roads, avoiding(AVOID, PREFERENCES)), tiles = roads.files.flatMap((f) => f.tileKeys().map((key) => f.tile(key)));

const near = { lon: -97.74, lat: 30.28 };
for (const q of ['heb', 's', 'st', 'coffee', '100 main st', '100 main st dallas', '1801 e 51st', 'buc ees', 'dallas love field']) show(`Search "${q}"`, [0, 1, 2].map(() => time(() => engine.find(q, 7, near))));
show('Name a point', [0, 1, 2].map(() => time(() => engine.pointAt(near.lon, near.lat))));
show('Find the road at a point', [0, 1, 2].map(() => time(() => router.snap(near.lon, near.lat))));

let seed = 7;
const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
/** People go to and from where streets are, so any ordinary street will do. */
const spot = (): Snap => {
  for (;;) {
    const l = tiles[Math.floor(random() * tiles.length)].layer(random() < 0.3 ? 1 : 2);
    // Tiles with more streets are chosen more often.
    if (!l || random() * 20000 > l.roads) continue;
    const i = Math.floor(random() * l.roads);
    if (l.roadClass[i] > 6 || l.flags[i] & (Flag.isolated | Flag.noThrough)) continue;
    const n = roads.start({ l, i });
    return { edge: l.first + i, along: 0.5, lon: roads.lon(n), lat: roads.lat(n), meters: 0 };
  }
};
for (const [lo, hi, trips] of [[0, 25, 20], [25, 80, 15], [80, 300, 10], [300, 1500, 8]]) {
  const ms: number[] = [], explored: number[] = [];
  let none = 0;
  for (let tries = 0; ms.length < trips && tries < 20000 && performance.now() - began < 90000;) {
    const a = spot(), b = spot(), km = metersBetween(a.lon, a.lat, b.lon, b.lat) / 1000;
    tries++;
    if (km < lo || km >= hi) continue;
    let r: ReturnType<Router['route']> = null;
    ms.push(time(() => { r = router.route(a, b); }));
    roads.finish();
    if (r) explored.push((r as { explored: number }).explored); else none++;
  }
  if (ms.length > 0) show(`Route ${lo} to ${hi} km`, ms, `${ms.length} trips, ${none} without a route, median ${explored.sort((a, b) => a - b)[explored.length >> 1]} edges looked at`);
}
console.log({ readMB: Math.round(roads.tally.bytes / 1e6), reads: roads.tally.reads, heldMB: Math.round(roads.held() / 1e6), processMB: Math.round(process.memoryUsage().rss / 1e6) });
