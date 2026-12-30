/** How close the map gets during a drive, so that the car and the next turn are both in view. Knows nothing of the screen. */
import type { Drive } from './drive.ts';

/** Room around the car, in pixels. */
export interface Room { up: number; down: number; side: number }
/** With no turn near: from how far away to look at a road with this limit, in miles per hour. */
const CRUISE: [mph: number, zoom: number][] = [[25, 16.5], [40, 16.1], [55, 15.6], [70, 15.1]];
const CLOSEST = 17.5;
/** How much of the road after a turn is in view with it, and up to how far from it the car is still in it, in meters. */
const AFTER = 50;
/** A turn this soon after another, in meters, is in view along with it. */
const TOGETHER = 200;
/** Further along than this, in meters, a turn would not fit in view anyway. */
const FAR = 5000;
/** The world is this many meters around, and this many pixels at zoom 0. */
const AROUND = 40075016.7, TILE = 512;
/** The most that the zoom changes in a second, closer and away. */
const RATE = { closer: 0.6, away: 0.35 };

function cruising(mph: number): number {
  const after = CRUISE.findIndex(([v]) => v >= mph);
  if (after === 0) return CRUISE[0][1];
  if (after < 0) return CRUISE[CRUISE.length - 1][1];
  const [a, za] = CRUISE[after - 1], [b, zb] = CRUISE[after];
  return za + ((zb - za) * (mph - a)) / (b - a);
}
/** The best zoom for a car this far along, on a map turned to `bearing`. */
export function framing(drive: Drive, along: number, bearing: number, room: Room): number {
  const { route: { steps }, turns } = drive;
  // Without a posted limit, the usual pace is a little below it.
  const cruise = cruising(drive.stretch(along)?.mph || drive.pace(along) * 2.237 * 1.15);
  // The road going straight on under another name is nothing to look at.
  const next = steps.findIndex((s, i) => i > 0 && s.kind !== 'straight' && turns[i] + (s.kind === 'arrive' ? 1 : AFTER) > along);
  if (next < 0 || turns[next] - along > FAR) return cruise;
  const then = steps.findIndex((s, i) => i > next && s.kind !== 'straight'), last = then > 0 && turns[then] - turns[next] < TOGETHER ? then : next;
  const car = drive.spot(along), east = Math.cos((car.lat * Math.PI) / 180), turn = (bearing * Math.PI) / 180;
  // The whole way there has to fit, as a ramp may well lead around in a loop.
  let scale = 0;
  for (const [lon, lat] of drive.part(along, turns[last] + AFTER)) {
    const x = ((lon - car.lon) * AROUND * east) / 360, y = ((lat - car.lat) * AROUND) / 360;
    const up = x * Math.sin(turn) + y * Math.cos(turn), right = x * Math.cos(turn) - y * Math.sin(turn);
    scale = Math.max(scale, Math.abs(right) / Math.max(1, room.side), up > 0 ? up / Math.max(1, room.up) : -up / Math.max(1, room.down));
  }
  return scale === 0 ? CLOSEST : Math.min(CLOSEST, Math.max(cruise, Math.log2((AROUND * east) / TILE / scale)));
}
/** Gets from one zoom towards another within some seconds, without a jump. */
export const easing = (from: number, to: number, seconds: number) => Math.min(from + RATE.closer * seconds, Math.max(from - RATE.away * seconds, to));
