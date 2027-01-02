/** Follows a route: where along it the car is, when it has left it, and what to say when. Knows nothing of the screen. */
import { type Spot, bendPlaces } from './curve.ts';
import { metersBetween, turnAngle } from './graph.ts';
import { metersToStretch } from './places.ts';
import type { Route } from './router.ts';
import { ahead, arrivedAt, atTurn, carryOn, setOff } from './speech.ts';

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
/** Without a speed from the device, this far from where it stood, in meters, the car has moved. */
const AWAY = 15;
/** Close enough to a stop, in meters. */
const ARRIVED = 30;
/** This far into the lot or driveway of the destination, in meters, and no further beside its way than `aside`, the car has arrived. */
const ENTERED = { far: 10, aside: 20 };
/**
 * Few drive up to the very point where the route ends. Turning off the road within `near` meters of it, on the side the place is on,
 * is arriving: by `least` to `most` degrees and at least `off` meters, unless there is a side street within `corner` meters.
 */
const TURNED_IN = { least: 40, most: 135, off: 8, corner: 15 };
/**
 * Standing still within `near` meters of the end is arriving too: after `aside` seconds if the car has
 * left the road by at least `off` meters, as in a parking lot, or after `curb` seconds on it, if no light is what it waits for.
 */
const PARKED = { near: 120, left: 250, off: 12, aside: 5, curb: 60 };
/** From this far beside the road, in meters, setting off begins with a turn onto it. */
const BESIDE = 12;
/** A position this bad, in meters, may be on another street. */
const ROUGH = 50;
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
/** Which piece a distance from the start is on, by where the pieces begin. */
function piece(starts: number[], along: number): number {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= along) lo = mid; else hi = mid - 1; }
  return Math.max(0, Math.min(lo, starts.length - 2));
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class Drive {
  route: Route;
  /** Meters from the start to each point, and to each step. */
  private far: number[] = [];
  private starts: number[] = [];
  /** The route as it is drawn, with its bends: the points, how far along they are, and the direction from each on, counted on beyond a full turn. */
  private line: Spot[] = [];
  private lineFar: number[] = [];
  private lineWay: number[] = [];
  private last: Fix | null = null;
  private coasted = 0;
  private segment = 0;
  private strays = 0;
  private readonly said = new Set<string>();
  /** The trip is over. Whatever way the car takes from here, such as around a parking lot, is its own business. */
  private over = false;
  /** How far along the car was when it last went the way the road goes. */
  private straight = 0;
  /** Since when the car has been standing still near the end. */
  private still: number | null = null;

  /** Where the car was first, until it moves. Before that there is nothing to say. */
  private stood: Fix | null = null;
  private moved = false;
  private readonly underway: boolean;

  /** `underway`: the car is moving already, so there is no need to say which way to set off. */
  constructor(route: Route, underway = false) {
    this.route = route;
    this.underway = underway;
    if (underway) { this.said.add('start'); this.moved = true; }
    this.renew(route);
  }

  /** The same route with new times. */
  renew(route: Route) {
    this.route = route;
    const p = route.points;
    this.far = [0];
    for (let i = 1; i < p.length; i++) this.far.push(this.far[i - 1] + metersBetween(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
    this.starts = route.steps.map((s) => this.far[Math.min(s.at, p.length - 1)]);
    const { points: settled, added: between } = bendPlaces(p);
    this.line = settled.slice(0, 1);
    this.lineFar = [0];
    between.forEach((added, i) => {
      // Points on top of each other have no direction.
      if (this.far[i + 1] === this.far[i]) return;
      // The curve is a little longer than the straight piece, but as far along at both ends.
      const all = [settled[i], ...added, settled[i + 1]], long = all.slice(1).map((q, k) => metersBetween(all[k][0], all[k][1], q[0], q[1])), whole = long.reduce((a, b) => a + b, 0);
      let gone = 0;
      added.forEach((q, k) => { gone += long[k]; this.line.push(q); this.lineFar.push(this.far[i] + ((this.far[i + 1] - this.far[i]) * gone) / whole); });
      this.line.push(settled[i + 1]);
      this.lineFar.push(this.far[i + 1]);
    });
    this.lineWay = [];
    for (let i = 1; i < this.line.length; i++) {
      const way = bearing(this.line[i - 1], this.line[i]), last = this.lineWay[i - 2];
      this.lineWay.push(last === undefined ? way : last + turnAngle(((last % 360) + 360) % 360, way));
    }
  }

  /** The spot this many meters from the start, and the direction of the road there. */
  spot(along: number): { lon: number; lat: number; bearing: number; i: number } {
    const { far, line, lineFar } = this;
    let i = piece(far, along);
    while (i > 0 && far[i + 1] === far[i]) i--;
    const k = piece(lineFar, along), a = line[k], b = line[k + 1] ?? a, length = lineFar[k + 1] - lineFar[k], t = length > 0 ? clamp((along - lineFar[k]) / length, 0, 1) : 0;
    return { lon: a[0] + (b[0] - a[0]) * t, lat: a[1] + (b[1] - a[1]) * t, bearing: bearing(a, b), i };
  }
  /**
   * Which way the road goes around a spot: the average from `reach` meters before it to as many after, where what is close counts most.
   * It turns steadily, also where the road turns a corner.
   */
  heading(along: number, reach: number): number {
    const { lineFar, lineWay } = this, last = lineWay.length - 1;
    if (last < 0) return 0;
    // How much of the average lies before a distance from the start.
    const share = (at: number) => { const x = clamp((at - along) / reach, -1, 1); return x < 0 ? (1 + x) ** 2 / 2 : 1 - (1 - x) ** 2 / 2; };
    let sum = 0, before = 0;
    for (let i = Math.min(last, piece(lineFar, along - reach)); i <= last && before < 1; i++) {
      const until = i === last ? 1 : share(lineFar[i + 1]);
      sum += lineWay[i] * (until - before);
      before = until;
    }
    return ((sum % 360) + 360) % 360;
  }
  /** The route between two distances from the start, with a point exactly at each end. */
  part(from: number, to: number): [number, number][] {
    const a = this.spot(clamp(from, 0, this.length)), b = this.spot(clamp(to, 0, this.length));
    return to <= from ? [] : [[a.lon, a.lat], ...this.line.slice(piece(this.lineFar, from) + 1, piece(this.lineFar, to) + 1), [b.lon, b.lat]];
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
    if (this.along + last.speed! * seconds > Math.min(this.length - ARRIVED, this.entry(-1))) return null;
    const { lon, lat, bearing } = this.spot(this.along + last.speed! * seconds), coasted = this.coasted + seconds;
    const p = this.move({ ...last, lon, lat, heading: bearing });
    this.coasted = coasted;
    return p;
  }
  private along = 0;
  /** How far along the car is in the lot at the end of a leg, if there is one. */
  private entry(leg: number): number {
    const at = this.route.enters.at(leg) ?? null;
    // Already there. That is no arrival on setting off, but it is after coming in by another way.
    return at === null || (at === 0 && !this.underway) ? Infinity : this.far[at] + (at === 0 ? 0 : ENTERED.far);
  }
  /** When the car is to be at a distance from the start, in seconds. */
  private due(along: number): number {
    const { far, route: { clock } } = this, i = piece(far, along), long = far[i + 1] - far[i];
    return clock[i] + (clock[i + 1] - clock[i]) * (long > 0 ? clamp((along - far[i]) / long, 0, 1) : 1);
  }
  /** What is expected from there on, up to entering the lot at the end. What happens in it is not part of the trip. */
  left(along: number): number {
    const { enters, clock, seconds } = this.route, at = enters.at(-1) ?? 0;
    return Math.max(0, (at > 0 ? clock[at] : seconds) - this.due(along));
  }
  /** Where the car leaves the lot it starts in, or null if it starts on a street. */
  get exit(): number | null { const { steps } = this.route; return steps[0].way && steps[1] ? this.starts[1] : null; }
  /** How long the lights and stop signs between two distances are expected to take. */
  waits(from: number, to: number): number { return this.route.halts.reduce((t, h) => (this.far[h.at] > from && this.far[h.at] <= to ? t + h.seconds : t), 0); }

  /** `now` is in seconds. */
  move(fix: Fix, now = performance.now() / 1000): Progress {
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
    const parked = !this.over && ((!off && match.aside <= ENTERED.aside && along >= this.entry(-1)) || this.turnedIn(fix, off, match.aside, along) || this.parked(fix, now, match.aside, along));
    if ((!off && left < ARRIVED) || parked) this.over = true;
    const arrived = this.over;
    if (next < 0 || arrived) next = steps.length - 1;
    const toNext = Math.max(0, starts[next] - along), length = starts[next] - starts[next - 1];
    const seconds = arrived ? 0 : this.left(along);
    const share = far[this.segment + 1] > far[this.segment] ? (along - far[this.segment]) / (far[this.segment + 1] - far[this.segment]) : 0;
    // Someone standing still is not going another way, and someone turning in at the end is about to park.
    const speed = fix.speed ?? 0, lost = this.strays >= 3 && !arrived && (fix.speed === null || speed >= MOVING) && !(speed < 7 && this.atEnd(fix, left));
    return {
      next, toNext, meters: left, seconds, arrived, lost,
      lon: off ? fix.lon : a[0] + (b[0] - a[0]) * share, lat: off ? fix.lat : a[1] + (b[1] - a[1]) * share,
      bearing: off && fix.heading !== null ? fix.heading : bearing(a, b),
      passed: legEnds ? legEnds.filter((end, i) => far[Math.min(end, points.length) - 1] <= along + ARRIVED || this.entry(i) <= along).length : 0,
      along, mph: off ? 0 : this.stretch(along)?.mph ?? 0,
      say: parked ? this.parking() : off ? null : this.speak(next, toNext, fix, length),
    };
  }
  private atEnd(fix: Fix, left: number): boolean {
    const [lon, lat] = this.route.points[this.route.points.length - 1];
    return left < PARKED.left && metersBetween(fix.lon, fix.lat, lon, lat) < PARKED.near;
  }
  /** Whether the car has turned off the road into the place, such as its driveway or parking lot. */
  private turnedIn(fix: Fix, off: boolean, aside: number, along: number): boolean {
    if (off || fix.heading === null || (fix.speed ?? 0) < MOVING) return false;
    // In a bend the car may be a little behind or ahead of the road.
    const angle = [-15, 0, 15].map((m) => turnAngle(this.spot(along + m).bearing, fix.heading!)).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)), size = Math.abs(angle);
    if (size < TURNED_IN.least) { this.straight = along; return false; }
    if (size > TURNED_IN.most || aside < Math.max(TURNED_IN.off, fix.accuracy) || !this.atEnd(fix, this.length - along)) return false;
    const { far, starts, route: { steps, corners } } = this, side = angle < 0 ? 'left' : 'right', place = steps[steps.length - 1].side;
    if (place && place !== side && along > starts[steps.length - 2]) return false;
    return !corners.some((c) => c.side === side && far[c.at] > this.straight - TURNED_IN.corner && far[c.at] < along + TURNED_IN.corner);
  }
  /** Whether the car has come to rest near the end. `aside` is how far it is from the road. */
  private parked(fix: Fix, now: number, aside: number, along: number): boolean {
    const { far, route: { halts } } = this;
    if ((fix.speed ?? 0) >= MOVING || !this.atEnd(fix, this.length - along)) { this.still = null; return false; }
    this.still ??= now;
    const seconds = now - this.still;
    if (seconds >= PARKED.aside && aside > Math.max(PARKED.off, fix.accuracy)) return true;
    return seconds >= PARKED.curb && fix.accuracy < 35 && !halts.some((h) => h.light && far[h.at] > along - 20);
  }
  private parking(): string | null {
    const { steps } = this.route, last = steps[steps.length - 1], key = `${last.at} now`;
    if (this.said.has(key)) return null;
    this.said.add(key);
    return arrivedAt(last);
  }
  /** Which way to turn from beside the road to get onto it, if the car is clearly on one side. */
  private onto(fix: Fix): 'left' | 'right' | undefined {
    const [a, b] = this.route.points.filter((p, i, all) => i === 0 || p[0] !== all[0][0] || p[1] !== all[0][1]), away = metersBetween(a[0], a[1], fix.lon, fix.lat);
    if (!b || away < Math.max(BESIDE, fix.accuracy)) return undefined;
    const angle = turnAngle(bearing(a, b), bearing(a, [fix.lon, fix.lat]));
    return Math.abs(angle) < 45 || Math.abs(angle) > 135 ? undefined : angle < 0 ? 'left' : 'right';
  }

  /** The car is further back than it seemed. Turns after this were announced too early, so they are announced again. */
  private unsay(along: number) {
    this.starts.forEach((at, i) => { if (at > along) this.said.delete(`${this.route.steps[i].at} now`); });
  }

  /** How far along the route comes closest to a spot. Null if that is further from it than `within` meters. */
  goesBy(at: { lon: number; lat: number }, within: number): number | null {
    const { off, along } = this.nearest({ ...at, accuracy: 0, speed: null, heading: null }, 0, Infinity);
    return off > within ? null : along;
  }
  /** The closest point of the route between a segment and a distance from the start. */
  private nearest(fix: Fix, from: number, until: number) {
    const { route: { points }, far } = this, best = { i: from, off: Infinity, aside: Infinity, along: far[from] };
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
      best.aside = off;
      best.along = far[i] + Math.min(length, Math.sqrt(Math.max(0, fromA * fromA - off * off)));
    }
    return best;
  }

  private setsOff(fix: Fix): boolean {
    const from = this.stood ??= fix;
    return this.moved ||= fix.speed === null ? metersBetween(from.lon, from.lat, fix.lon, fix.lat) > Math.max(AWAY, from.accuracy, fix.accuracy) : fix.speed >= MOVING;
  }
  /** What to say now, once each: well ahead, to get ready, and at the turn itself. */
  private speak(next: number, toNext: number, fix: Fix, length: number): string | null {
    const { route, route: { steps }, starts, said, along } = this, step = steps[next], id = step.at, v = Math.max(fix.speed ?? 13, 5), at = SPEAK;
    const once = (key: string) => !said.has(key) && said.add(key) !== undefined;
    const follows = (i: number) => steps[i + 1] !== undefined && steps[i + 1].kind !== 'straight' && !steps[i + 1].home && starts[i + 1] - starts[i] < (steps[i + 1].kind === 'merge' ? at.ramp : at.together);
    const fast = v > at.fast, now = step.kind === 'arrive' ? v * at.arrive : Math.max(at.closest, v * at.turn);
    // A road that only changes its name, or a ramp that was announced with where it leads.
    const quiet = step.kind === 'straight' || (step.kind === 'merge' && said.has(`${id} then`));
    if (!this.setsOff(fix)) return null;
    // Which way to set off cannot be told from a rough position.
    if (next === 1 && fix.accuracy > ROUGH && !said.has('start')) return null;
    if (toNext <= now || this.over) {
      if (!once(`${id} now`) || quiet) return null;
      said.add(`${id} ready`).add(`${id} early`).add(`${id} follow`);
      const then = step.kind !== 'arrive' && !step.into && follows(next);
      if (then) said.add(`${steps[next + 1].at} then`);
      return atTurn(route, next, then);
    }
    if (next === 1 && once('start')) { said.add(`${id} follow`); return setOff(route, false, this.onto(fix)); }
    // Nobody needs to be told where home is, nor how to get out of a parking lot.
    if (step.home || steps[next - 1].way || steps[next - 1].into) return null;
    if (toNext <= (fast ? at.readyFast : at.ready.find((m) => m + at.room <= length) ?? at.ready[at.ready.length - 1])) {
      // Not when the turn itself is announced a moment later, or was along with the one before.
      if (!once(`${id} ready`) || quiet || said.has(`${id} then`) || toNext < now + v * at.apart) return null;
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
