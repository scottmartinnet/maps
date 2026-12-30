/** Traffic: asks the plugin, if there is one, and routes with the answer. */
import { engine, routesWatched } from './client.ts';
import { metersBetween } from './graph.ts';
import type { Box, Place } from './places.ts';
import { kept } from './plugins.ts';
import type { Avoid } from './preferences.ts';
import type { Route } from './router.ts';
import type { Traffic } from './traffic.ts';

const PATIENCE = 8000;
/** The source of traffic, if one was added. */
export const { plugin, broken } = await kept();

/** Null without a connection, or if the source takes too long. */
export async function trafficIn(areas: Box[], zoom?: number): Promise<Traffic | null> {
  if (!plugin) return null;
  const late = new Promise<null>((done) => { setTimeout(() => done(null), PATIENCE); });
  return Promise.race([plugin.traffic(areas, zoom).catch((e) => { console.warn(e); return null; }), late]);
}

/** Side of the squares traffic is asked for in, in degrees: about a kilometer. */
const SQUARE = 0.01;
/** The squares some routes pass through, and those up to `reach` squares away. */
export function squaresAlong(lines: [number, number][][], reach: number): Set<string> {
  const squares = new Set<string>();
  for (const line of lines) {
    line.forEach((b, i) => {
      const a = line[i - 1] ?? b, parts = Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / SQUARE) || 1;
      for (let k = 0; k <= parts; k++) {
        const x = Math.floor((a[0] + ((b[0] - a[0]) * k) / parts) / SQUARE), y = Math.floor((a[1] + ((b[1] - a[1]) * k) / parts) / SQUARE);
        for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) squares.add(`${x + dx},${y + dy}`);
      }
    });
  }
  return squares;
}
const boxes = (squares: Set<string>) => [...squares].map((s): Box => {
  const [x, y] = s.split(',').map(Number);
  // A little less than the square, so that it does not touch the next one.
  return [(x + 0.01) * SQUARE, (y + 0.01) * SQUARE, (x + 0.99) * SQUARE, (y + 0.99) * SQUARE];
});

/** Traffic is asked for this far along a route, in meters. Beyond, it will have changed by the time one gets there. */
const AHEAD = 150000;
function begin(line: [number, number][]): [number, number][] {
  let meters = 0;
  const end = line.findIndex((p, i) => i > 0 && (meters += metersBetween(...line[i - 1], ...p)) > AHEAD);
  return end < 0 ? line : line.slice(0, end);
}

/** Roads whose traffic is not known look free, so a new route is checked in turn, at most this many times. */
const ROUNDS = 4;
/** Asks for routes with the traffic along them, and again for as long as the answer goes where the traffic was not known. */
async function settle<T>(first: T, ask: (now: Traffic) => Promise<T>, lines: (found: T) => [number, number][][]): Promise<{ found: T; live: boolean; traffic: Traffic | null }> {
  let found = first, live = false, traffic: Traffic | null = null;
  const known = new Set<string>(), ahead = () => lines(found).map(begin);
  for (let round = 0; round < ROUNDS; round++) {
    if ([...squaresAlong(ahead(), 0)].every((s) => known.has(s))) break;
    for (const s of squaresAlong(ahead(), 1)) known.add(s);
    const now = await trafficIn(boxes(known));
    if (!now) break;
    found = await ask(now);
    traffic = now;
    live = true;
  }
  return { found, live, traffic };
}
/** How much of the work is done when each round of routes is over: the one without traffic, and those with it. Few trips need the last ones. */
const DONE = [0.4, 0.85, 0.94, 0.98, 1];
/** Routes with traffic. `live` says whether the traffic was known. `tell` hears how much of the work is done, from 0 to 1. */
export const routesNow = async (stops: Place[], avoid: Avoid, tell: (share: number) => void) => {
  let round = 0;
  const ask = (now: Traffic | null) => { const from = round > 0 ? DONE[round - 1] : 0, to = DONE[round++]; return routesWatched((s) => tell(from + (to - from) * s), stops, avoid, now); };
  return settle(await ask(null), ask, (found) => found.map((c) => c.route.points));
};
/** The rest of a route being driven, and other ways to go, with traffic. */
export const underwayNow = async (stops: Place[], route: Route, passed: number, avoid: Avoid) =>
  settle(await engine.underway(stops, route, passed, avoid, null), (now) => engine.underway(stops, route, passed, avoid, now), (found) => [found.same, ...found.others.map((c) => c.route)].map((r) => r.points));
