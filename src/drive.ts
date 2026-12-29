/** Follows a route: where along it the car is, when it has left it, and what to say when. Knows nothing of the screen. */
import { metersBetween, turnAngle } from './graph.ts';
import { metersToStretch } from './places.ts';
import type { Route } from './router.ts';
import { ahead, atTurn, carryOn, setOff } from './speech.ts';

/** A position from the device. Speed is in meters per second, heading in degrees. */
export interface Fix { lon: number; lat: number; accuracy: number; speed: number | null; heading: number | null }
export interface Progress {
  /** The step coming up, and how far away it is. */
  next: number; toNext: number;
  /** What is left of the trip. */
  meters: number; seconds: number;
  /** The position on the route, or the real one when off it, and the direction of the road there. */
  lon: number; lat: number; bearing: number;
  /** The car has left the route. */
  lost: boolean;
  arrived: boolean;
  /** How many legs are behind, including those to points the route was dragged through. */
  passed: number;
  say: string | null;
  /** Meters from the start of the route. */
  along: number;
  /** The posted speed limit here, or 0 if it is not known. */
  mph: number;
}

/** Slower than this, the direction the device reports means little. */
export const MOVING = 2;
/** Close enough to a stop, in meters. */
const ARRIVED = 30;
/** Without a signal, how long to go on along the route at the last speed, in seconds. */
const COASTING = 90;
/** How far back the car may really be, in meters: about as far as it can seem to go in that time. */
const BEHIND = 3000;
/** When to speak, in meters, or seconds at the present speed. */
const SPEAK = {
  /** At the turn. Never closer than this many meters. */
  turn: 9, closest: 40, arrive: 4,
  /** To get ready on streets: the first of these that leaves `room` after the turn before. */
  ready: [765, 425, 310], room: 90,
  /** To get ready from this speed (meters per second), on a freeway. */
  fast: 22, readyFast: 906,
  /** Well ahead, on a stretch at least this long. */
  early: 3250, long: 5000,
  /** After merging, this far on before saying how long to continue. */
  settled: 1000,
  /** A turn this soon after another is said along with it. */
  together: 200, ramp: 1000,
  /** At least this many seconds between getting ready and the turn. */
  apart: 6,
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Drive {
  route: Route;
  /** Meters from the start to each point, and to each step. */
  private far: number[] = [];
  private starts: number[] = [];
  private last: Fix | null = null;
  private coasted = 0;
  private segment = 0;
  private strays = 0;
  private readonly said = new Set<string>();
  /** The trip is over. Whatever way the car takes from here, such as around a parking lot, is its own business. */
  private over = false;

  /** `underway`: the car is moving already, so there is no need to say which way to set off. */
  constructor(route: Route, underway = false) {
    this.route = route;
    if (underway) this.said.add('start');
    this.renew(route);
  }

  /** The same route with new times. */
  renew(route: Route) {
    this.route = route;
    const p = route.points;
    this.far = [0];
    for (let i = 1; i < p.length; i++) this.far.push(this.far[i - 1] + metersBetween(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
    this.starts = route.steps.map((s) => this.far[Math.min(s.at, p.length - 1)]);
  }

  /** The spot this many meters from the start, and the direction of the road there. */
  spot(along: number): { lon: number; lat: number; bearing: number; i: number } {
    const { far, route: { points } } = this;
    let lo = 0, hi = points.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (far[mid] <= along) lo = mid; else hi = mid - 1; }
    let i = Math.max(0, Math.min(lo, points.length - 2));
    while (i > 0 && far[i + 1] === far[i]) i--;
    const [a, b] = [points[i], points[i + 1]], length = far[i + 1] - far[i], t = length > 0 ? clamp((along - far[i]) / length, 0, 1) : 0;
    return { lon: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, bearing: bearing(a, b), i };
  }
  /** The route between two distances from the start, with a point exactly at each end. */
  part(from: number, to: number): [number, number][] {
    const a = this.spot(clamp(from, 0, this.length)), b = this.spot(clamp(to, 0, this.length));
    return to <= from ? [] : [[a.lon, a.lat], ...this.route.points.slice(a.i + 1, b.i + 1), [b.lon, b.lat]];
  }
  /** Where each step begins, in meters from the start. */
  get turns(): readonly number[] { return this.starts; }
  /** The slow stretches between two distances. */
  slowParts(from: number, to: number): { slow: number; points: [number, number][] }[] {
    const { route: { stretches }, far } = this;
    return stretches.flatMap((s, i) => {
      if (s.slow < 1.2) return [];
      const points = this.part(Math.max(from, far[Math.max(0, s.at - 1)]), Math.min(to, far[(stretches[i + 1]?.at ?? far.length) - 1]));
      return points.length > 1 ? [{ slow: s.slow, points }] : [];
    });
  }
  /** How far from the start a point of the route is, in meters. */
  at(point: number): number { return this.far[point]; }
  get length(): number { return this.far[this.far.length - 1]; }
  /** How fast this part of the route is driven on average, in meters per second. */
  pace(along: number): number {
    const i = Math.max(0, this.starts.findLastIndex((s) => s <= along)), { meters, seconds } = this.route.steps[i];
    return seconds > 0 && meters > 0 ? clamp(meters / seconds, 4, 35) : 10;
  }
  /** Which stretch of the route a spot is on. */
  stretch(along: number) { const { i } = this.spot(along); return this.route.stretches.findLast((s) => s.at <= i + 1); }

  /** Goes on along the route without a position, such as in a tunnel. Gives nothing if there is no telling where the car is. */
  coast(seconds: number): Progress | null {
    const { last } = this;
    if (!last || this.strays > 0 || (last.speed ?? 0) < MOVING || this.coasted + seconds > COASTING) return null;
    // It may just as well be waiting at the last light. Only a real position tells that it has arrived.
    if (this.along + last.speed! * seconds > this.length - ARRIVED) return null;
    const { lon, lat, bearing } = this.spot(this.along + last.speed! * seconds), coasted = this.coasted + seconds;
    const p = this.move({ ...last, lon, lat, heading: bearing });
    this.coasted = coasted;
    return p;
  }
  private along = 0;

  move(fix: Fix): Progress {
    this.last = fix;
    this.coasted = 0;
    const { route: { points, steps, legEnds }, far, starts } = this;
    const limit = clamp(fix.accuracy, 35, 100), total = far[far.length - 1];
    // The stretch just ahead comes first: a route can pass the same spot twice.
    let match = this.nearest(fix, this.segment, this.along + 600);
    if (match.off > limit) {
      const anywhere = this.nearest(fix, this.segment, Infinity);
      if (anywhere.off <= limit) match = anywhere;
      else {
        // Or it never got as far as it seemed, such as when it stood at a light without a signal.
        const back = this.nearest(fix, far.findIndex((m) => m >= far[this.segment] - BEHIND), far[this.segment]);
        if (back.off <= limit) match = back;
      }
    }
    const off = match.off > limit;
    this.strays = off ? this.strays + 1 : 0;
    if (!off) this.segment = match.i;
    const along = off ? far[this.segment] : match.along;
    if (along < this.along - 50) this.unsay(along);
    this.along = along;
    const [a, b] = [points[this.segment], points[this.segment + 1] ?? points[this.segment]];

    let next = starts.findIndex((s, i) => i > 0 && s > along + 5);
    const left = total - along;
    if (!off && left < ARRIVED) this.over = true;
    const arrived = this.over;
    if (next < 0 || arrived) next = steps.length - 1;
    const toNext = Math.max(0, starts[next] - along), current = steps[next - 1], length = starts[next] - starts[next - 1];
    const seconds = steps.slice(next).reduce((t, s) => t + s.seconds, 0) + (length > 0 ? current.seconds * Math.min(1, toNext / length) : 0);
    const share = far[this.segment + 1] > far[this.segment] ? (along - far[this.segment]) / (far[this.segment + 1] - far[this.segment]) : 0;
    return {
      next, toNext, meters: left, seconds, arrived, lost: this.strays >= 3 && !arrived,
      lon: off ? fix.lon : a[0] + (b[0] - a[0]) * share, lat: off ? fix.lat : a[1] + (b[1] - a[1]) * share,
      bearing: off && fix.heading !== null ? fix.heading : bearing(a, b),
      passed: legEnds ? legEnds.filter((end) => far[Math.min(end, points.length) - 1] <= along + ARRIVED).length : 0,
      along, mph: off ? 0 : this.stretch(along)?.mph ?? 0,
      say: off ? null : this.speak(next, toNext, fix.speed ?? 13, length),
    };
  }

  /** The car is further back than it seemed. Turns after this were announced too early, so they are announced again. */
  private unsay(along: number) {
    this.starts.forEach((at, i) => { if (at > along) this.said.delete(`${this.route.steps[i].at} now`); });
  }

  /** The closest point of the route between a segment and a distance from the start. */
  private nearest(fix: Fix, from: number, until: number) {
    const { route: { points }, far } = this, best = { i: from, off: Infinity, along: far[from] };
    let least = Infinity;
    for (let i = from; i < points.length - 1 && far[i] <= until; i++) {
      const [a, b] = [points[i], points[i + 1]], off = metersToStretch(fix.lon, fix.lat, a, b);
      if (off >= least) continue;
      // Not a stretch that goes the other way, such as the opposite side of the road.
      const against = fix.heading !== null && (fix.speed ?? 0) > MOVING && far[i + 1] - far[i] > 1 && Math.abs(turnAngle(fix.heading, bearing(a, b))) > 100;
      const score = off + (against ? 60 : 0);
      if (score >= least) continue;
      least = score;
      const length = far[i + 1] - far[i], fromA = metersBetween(a[0], a[1], fix.lon, fix.lat);
      best.i = i;
      best.off = score;
      best.along = far[i] + Math.min(length, Math.sqrt(Math.max(0, fromA * fromA - off * off)));
    }
    return best;
  }

  /** What to say now, once each: well ahead, to get ready, and at the turn itself. */
  private speak(next: number, toNext: number, speed: number, length: number): string | null {
    const { route, route: { steps }, starts, said, along } = this, step = steps[next], id = step.at, v = Math.max(speed, 5), at = SPEAK;
    const once = (key: string) => !said.has(key) && said.add(key) !== undefined;
    const follows = (i: number) => steps[i + 1] !== undefined && steps[i + 1].kind !== 'straight' && starts[i + 1] - starts[i] < (steps[i + 1].kind === 'merge' ? at.ramp : at.together);
    const fast = v > at.fast, now = step.kind === 'arrive' ? v * at.arrive : Math.max(at.closest, v * at.turn);
    // A road that only changes its name, or a ramp that was announced with where it leads.
    const quiet = step.kind === 'straight' || (step.kind === 'merge' && said.has(`${id} then`));
    if (toNext <= now) {
      if (!once(`${id} now`) || quiet) return null;
      said.add(`${id} ready`).add(`${id} early`).add(`${id} follow`);
      const then = step.kind !== 'arrive' && follows(next);
      if (then) said.add(`${steps[next + 1].at} then`);
      return atTurn(route, next, then);
    }
    if (next === 1 && once('start')) { said.add(`${id} follow`); return setOff(route, false); }
    if (toNext <= (fast ? at.readyFast : at.ready.find((m) => m + at.room <= length) ?? at.ready[at.ready.length - 1])) {
      // Not when the turn itself is announced a moment later.
      if (!once(`${id} ready`) || quiet || toNext < now + v * at.apart) return null;
      said.add(`${id} early`).add(`${id} follow`);
      return ahead(route, next, toNext, this.passes(next, along));
    }
    const settled = steps[next - 1].kind !== 'merge' || length - toNext >= at.settled;
    if (settled && length > at.long && toNext > at.early * 1.2 && once(`${id} follow`)) return carryOn(steps[next - 1].name, toNext);
    if (fast && length > at.long && toNext <= at.early && once(`${id} early`)) return ahead(route, next, toNext, Infinity);
    return null;
  }
  /** How many lights or stop signs come before the one at a step, whichever it has. */
  private passes(next: number, along: number): number {
    const { route: { steps, halts }, starts, far } = this, light = steps[next].light;
    return halts.filter((h) => h.light === light && far[h.at] > along + 10 && far[h.at] < starts[next] - (light ? 60 : 10)).length;
  }
}

/** The part of a route around a step: the last meters before it and the first after. */
export function around(points: [number, number][], at: number, before = 40, after = 55): [number, number][] {
  const walk = (step: 1 | -1, meters: number) => {
    const path: [number, number][] = [];
    let left = meters;
    for (let i = at; left > 0 && points[i + step]; i += step) {
      const [a, b] = [points[i], points[i + step]], length = metersBetween(a[0], a[1], b[0], b[1]);
      if (length === 0) continue;
      const t = Math.min(1, left / length);
      path.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      left -= length;
    }
    return path;
  };
  return [...walk(-1, before).reverse(), points[at], ...walk(1, after)];
}
export function bearing([ax, ay]: [number, number], [bx, by]: [number, number]): number {
  return ((Math.atan2((bx - ax) * Math.cos((ay * Math.PI) / 180), by - ay) * 180) / Math.PI + 360) % 360;
}
