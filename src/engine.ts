import { Corners } from './corners.ts';
import { Effort } from './effort.ts';
import { metersBetween, sideOf } from './graph.ts';
import type { Rules } from './clock.ts';
import { type Box, type Details, type Place, PlaceSearch } from './places.ts';
import { type Avoid, EASY, NO_PREFERENCES, PREFERENCES, avoiding } from './preferences.ts';
import { markingTile } from './markings.ts';
import type { Roads } from './roads.ts';
import { type Route, Router, type Snap } from './router.ts';
import { openness } from './timing.ts';
import { type Traffic, TrafficMap } from './traffic.ts';
import type { TileId } from './traffic-tile.ts';

export interface Choice { route: Route; note: string }
type Point = { lon: number; lat: number };

/** "30.27, -97.74" as a point, latitude first as is usual. */
export function coordinates(text: string): Point | null {
  const m = text.trim().match(/^\(?(-?\d{1,2}\.\d+)°?\s*[,\s]\s*(-?\d{1,3}\.\d+)°?\)?$/);
  return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? { lat: +m[1], lon: +m[2] } : null;
}

/** Everything that needs the installed map: finding places and working out routes. Runs away from the page. */
export class Engine {
  private readonly router: Router;
  private readonly places: PlaceSearch;
  private readonly corners: Corners;
  /** Without `rules`, turns and roads that are closed at certain times count as open. */
  constructor(roads: Roads, places: PlaceSearch, rules: Rules | null = null) {
    this.router = new Router(roads, NO_PREFERENCES, rules);
    this.places = places;
    this.corners = new Corners(roads);
  }

  /** To be called after each question. */
  finish() { this.router.roads.finish(); }

  /** What is painted on the roads of one tile. */
  markings(tile: TileId): Uint8Array { return markingTile(this.router.roads, tile); }

  find(query: string, limit: number, near: Point): Place[] {
    const at = coordinates(query);
    if (at) return [{ ...this.pointAt(at.lon, at.lat), detail: `${at.lat}, ${at.lon}` }];
    const corners = this.cornersOf(query, limit, near);
    return [...corners, ...this.places.find(query, limit - corners.length, near)];
  }
  private cornersOf(query: string, limit: number, near: Point): Place[] {
    let found = this.corners.find(query, near, limit);
    if (found.length === 0 && this.corners.isAsked(query)) {
      // "5th & lamar austin"
      const town = this.places.townLast(query, near), { lon, lat } = town?.place ?? near;
      if (town) found = this.corners.find(town.rest, town.place, limit).filter((c) => metersBetween(c.lon, c.lat, lon, lat) < town.reach);
    }
    return found.map((c) => ({ ...c, detail: this.places.cityAt(c.lon, c.lat), kind: 'Corner' }));
  }
  /** Everything that fits in this part of the map. If there is nothing, the closest elsewhere. */
  search(query: string, box: Box): Place[] {
    const near = { lon: (box[0] + box[2]) / 2, lat: (box[1] + box[3]) / 2 };
    if (coordinates(query) || /\bnear\b/i.test(query) || this.places.isPoint(query, near)) return this.find(query, 10, near);
    const corners = this.cornersOf(query, 10, near);
    if (corners.length > 0) return corners;
    const town = this.places.townAsked(query, near);
    if (town) return [town];
    const here = this.places.within(query, box);
    return here.length > 0 ? here : this.places.find(query, 10, near);
  }
  namedAt(name: string, lon: number, lat: number): Place | null { return this.places.namedAt(name, lon, lat); }
  details(name: string, lon: number, lat: number): Details | null { return this.places.details(name, lon, lat); }

  /** Places close to a route, in the order they are passed. */
  along(query: string, line: [number, number][]): { place: Place; at: number }[] { return this.places.along(query, line); }
  /** How much longer a trip takes with one more stop. Null if it cannot be reached. */
  detour(stops: Place[], leg: number, place: Place, avoid: Avoid): number | null {
    const { router } = this, [a, b, c] = [stops[leg], place, stops[leg + 1]].map((p) => this.spot(p));
    if (!a || !b || !c) return null;
    router.prefer(avoiding(avoid, PREFERENCES));
    router.startsAt = Date.now();
    const [direct, there, on] = [router.route(a, c), router.route(a, b), router.route(b, c)];
    return direct && there && on ? Math.max(0, there.seconds + on.seconds - direct.seconds) : null;
  }

  /** A point on the map as a place, named by its address or its road. */
  pointAt(lon: number, lat: number): Place {
    const address = this.places.addressAt(lon, lat);
    if (address) return address;
    const s = this.router.snap(lon, lat);
    const road = s && s.meters < 500 && this.router.isNamed(s.edge) ? `Near ${this.router.label(s.edge)}` : 'Point on the map';
    return { title: road, detail: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lon, lat };
  }

  /** Where a stop is on the road: for a listed place, at its door or else at the front if that can be told. */
  private spot({ title, lon, lat, street, heading }: Place): Snap | null {
    const listed = street || heading !== undefined ? null : this.places.doorOf(title, lon, lat), at = listed ?? { lon, lat };
    return this.router.snap(at.lon, at.lat, street, heading, listed !== null);
  }

  /** Routes through all the stops in order: the best, and others worth offering. The traffic given also counts for detours asked about later. `tell` hears how much of the work is done, from 0 to 1. */
  routes(stops: Place[], avoid: Avoid, traffic: Traffic | null = null, tell?: (share: number) => void, now = Date.now()): Choice[] {
    const { router } = this, legs = stops.slice(1).map((p, i) => metersBetween(stops[i].lon, stops[i].lat, p.lon, p.lat)), each = legs.map((_, i) => i);
    router.expect(traffic && new TrafficMap(traffic));
    router.startsAt = now;
    if (tell) router.effort = new Effort(legs, single(stops) ? [0, 0, 0] : oneAnswer(stops) ? each : [...each, ...each], tell);
    try { return this.choose(stops, avoid).map((c) => ({ ...c, route: arriving(c.route, stops) })); } finally { router.effort = null; }
  }
  private choose(stops: Place[], avoid: Avoid): Choice[] {
    const { heading } = stops[0];
    if (single(stops)) return this.between(stops[0], stops[1], avoid);
    const { router } = this, spots = stops.map((p) => this.spot(p));
    router.prefer(avoiding(avoid, PREFERENCES));
    const legs: Route[] = [], starts: number[] = [], now = router.startsAt;
    for (let i = 1; i < stops.length; i++) {
      starts.push(now + legs.reduce((t, l) => t + l.seconds, 0) * 1000);
      router.startsAt = starts[i - 1];
      const from = spots[i - 1], to = spots[i];
      // Drive on through a point the route was dragged to, without turning around there.
      const leg = from && to && router.route(from, to, stops[i - 1].via ? legs.at(-1)?.edges.at(-1) : i === 1 && heading !== undefined ? router.facing(from, heading) : undefined);
      if (!leg) return [];
      router.effort?.next();
      legs.push(leg);
    }
    const count = stops.filter((p) => !p.via).length - 1;
    const choices: Choice[] = [{ route: join(legs, stops), note: count > 1 ? `${avoid.easy ? 'Easiest' : 'Best for you'} · ${count} stops` : '' }];
    // A dragged route is the one that was asked for, and someone already driving needs one answer.
    if (oneAnswer(stops)) return choices;
    // Another way for one of the legs, whichever costs the least.
    const others = legs.flatMap((leg, i) => {
      router.startsAt = starts[i];
      const other = router.alternative(spots[i]!, spots[i + 1]!, [leg]);
      router.effort?.next();
      return other ? [{ i, other, more: total(other) - total(leg) }] : [];
    }).sort((a, b) => a.more - b.more).slice(0, 2);
    for (const { i, other } of others) choices.push({ route: join(legs.toSpliced(i, 1, other), stops), note: `Another way to ${stops[i + 1].title}` });
    return choices;
  }

  /**
   * For someone under way: the rest of their route with the times of now, and up to two other ways to the next stop, each with the rest of the trip.
   * `passed` is how many legs are behind. `banned`: a turn on the way will be banned by the time they get there.
   */
  underway(stops: Place[], route: Route, passed: number, avoid: Avoid, traffic: Traffic | null, now = Date.now()): { same: Route; others: Choice[]; banned: boolean } {
    const { router } = this;
    router.expect(traffic && new TrafficMap(traffic));
    router.prefer(avoiding(avoid, PREFERENCES));
    router.startsAt = now;
    const again = route.legs.map((l) => router.describe(l.edges, l.start, l.end, 0));
    const names = [stops[0], ...Array.from({ length: passed }, () => stops[0]), ...stops.slice(1)];
    const same = arriving(join(again, names), names);
    const [from, to] = stops, a = this.spot(from), leg = route.legs[passed];
    if (!a || !leg) return { same, others: [], banned: false };
    const facing = from.heading === undefined ? undefined : router.facing(a, from.heading);
    const at = leg.edges.indexOf(facing ?? a.edge), rest = at < 0 ? null : router.describe(leg.edges.slice(at), a, leg.end, 0), banned = rest !== null && router.banned(rest.edges, a);
    const best = router.route(a, leg.end, facing);
    if (!best || !rest) return { same, others: [], banned };
    const others: Route[] = best.edges.join() === rest.edges.join() ? [] : [best];
    const other = router.alternative(a, leg.end, [rest, ...others], facing);
    if (other) others.push(other);
    const later = again.slice(passed + 1);
    return { same, others: others.map((r) => ({ route: arriving(join([r, ...later], stops), stops), note: to.title })), banned };
  }

  /** The best route first, then others worth offering. None if a place is off the map or cannot be reached. */
  private between(from: Place, to: Place, avoid: Avoid): Choice[] {
    const { router } = this, a = this.spot(from), b = this.spot(to);
    if (!a || !b) return [];
    const mine = avoiding(avoid, PREFERENCES), plain = avoiding({ ...avoid, easy: false }, NO_PREFERENCES);
    router.prefer(mine);
    const best = router.route(a, b);
    if (!best) return [];
    router.effort?.next();
    router.prefer(plain);
    const quick = router.route(a, b)!;
    router.effort?.next();
    router.prefer(mine);
    if (avoid.easy) {
      const other = router.alternative(a, b, [best]), longer = Math.round((best.seconds - quick.seconds) / 60);
      return [best, ...(other ? [other] : [])].map((route, i) => ({ route, note: [i === 0 ? 'Easiest' : '', openLefts(route), i === 0 && longer > 0 ? `${longer} min longer than the fastest` : ''].filter(Boolean).join(' · ') }));
    }
    const same = best.edges.join() === quick.edges.join();
    const choices: Choice[] = [{ route: best, note: same ? 'Fastest, and best for you' : 'Best for you' }];
    if (!same) choices.push({ route: { ...quick, penalties: router.price(quick.edges, a) }, note: 'Fastest' });
    const other = router.alternative(a, b, choices.map((c) => c.route));
    if (other) choices.push({ route: other, note: '' });
    return choices;
  }
}

/** Says on arrival which place it is, and on which side of the road. Not at home: that is known. */
function arriving(route: Route, stops: Place[]): Route {
  const places = stops.slice(1).filter((p) => !p.via);
  let next = 0;
  const steps = route.steps.map((s) => {
    // A place picked on the map has no name to go by.
    if (s.into) { const to = places[next]; return { ...s, name: to && !to.home && (to.kind || to.street) ? to.title : '' }; }
    if (s.kind !== 'arrive') return s;
    const place = places[next++];
    if (place?.home) return { ...s, name: place.title, home: true };
    return place ? { ...s, name: place.title, side: sideOf(route.points.slice(Math.max(0, s.at - 20), s.at + 1), place.lon, place.lat) } : s;
  });
  return { ...route, steps };
}

/** What is left of the lefts that an unsure driver dreads. Those over a quiet street do not count. */
function openLefts(r: Route): string {
  const n = r.penalties.filter((p) => p.reason === 'openLeft' && p.seconds >= EASY.openLeft * openness(2)).length;
  return n === 0 ? 'no lefts across traffic without a light' : `${n} left${n > 1 ? 's' : ''} across traffic without a light`;
}

/** A trip that is answered with the best way, the fastest one and another. */
const single = (stops: Place[]) => stops.length === 2 && stops[0].heading === undefined;
/** Other ways are of no use to someone already driving, or who dragged the route to where they want it. */
const oneAnswer = (stops: Place[]) => stops[0].heading !== undefined || stops.some((p) => p.via);
const total = (r: Route) => r.seconds + r.penaltySeconds;

/** One route out of the legs between stops. The legs themselves stay as they are. */
function join(legs: Route[], stops: Place[]): Route {
  const all: Route = { edges: [], points: [], meters: 0, seconds: 0, delay: 0, penaltySeconds: 0, penalties: [], steps: [], stretches: [], halts: [], corners: [], legs: [], explored: 0, legEnds: [], clock: [], enters: [] };
  legs.forEach((leg, i) => {
    const steps = leg.steps.map((s) => ({ ...s, at: s.at + all.points.length }));
    steps[steps.length - 1].name = stops[i + 1].title;
    if (stops[i].via) {
      all.steps.pop();
      const last = all.steps[all.steps.length - 1], first = steps.shift()!;
      last.meters += first.meters; last.seconds += first.seconds;
    }
    all.steps.push(...steps);
    all.stretches.push(...leg.stretches.map((s) => ({ ...s, at: s.at + all.points.length })));
    all.halts.push(...leg.halts.map((h) => ({ ...h, at: h.at + all.points.length })));
    all.corners.push(...leg.corners.map((c) => ({ ...c, at: c.at + all.points.length })));
    all.clock.push(...leg.clock.map((t) => t + all.seconds));
    all.enters.push(...leg.enters.map((at) => (at === null ? null : at + all.points.length)));
    all.edges.push(...leg.edges);
    all.legs.push(...leg.legs);
    all.points.push(...leg.points);
    all.penalties.push(...leg.penalties);
    for (const key of ['meters', 'seconds', 'delay', 'penaltySeconds', 'explored'] as const) all[key] += leg[key];
    all.legEnds!.push(all.points.length);
  });
  return all;
}
