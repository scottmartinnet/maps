import { Effort } from './effort.ts';
import { BEARING, E6, E7, Flag, RoadClass, bearing, compass, metersBetween, turnAngle } from './graph.ts';
import { ARRIVES, COLUMNS, LAYERS, type Layer, LIGHT_STEP, ROOM, type Roads, type Spot, cellColumn, cellRow, tileOfCell } from './roads.ts';
import { type Block, type Way, blockOf, cornerOf, WAYS } from './shortcuts.ts';
import { BUSY, BUSY_ENOUGH, LIKELY_STOP, LIKELY_STOP_CROSSWALK, TIMING, cruising, openness } from './timing.ts';
import type { Rules } from './clock.ts';
import { metersToStretch } from './places.ts';
import type { Preferences } from './preferences.ts';
import type { TrafficMap } from './traffic.ts';
import { plainStreet } from './words.ts';

export type Reason = keyof Preferences;

/** A place on the network: a point part of the way along an edge. */
export interface Snap { edge: number; along: number; lon: number; lat: number; meters: number; /** Direction of the edge at that point. */ bearing?: number }

export interface Penalty { reason: Reason; seconds: number; lon: number; lat: number; onto: string }

export interface Lane { ways: string[]; use: boolean }

export interface Step {
  kind: 'start' | 'left' | 'right' | 'slight left' | 'slight right' | 'sharp left' | 'sharp right'
    | 'straight' | 'keep left' | 'keep right' | 'u-turn' | 'exit' | 'ramp' | 'merge' | 'roundabout' | 'turnaround' | 'arrive';
  name: string; meters: number; seconds: number; lon: number; lat: number; light: boolean;
  /** There is a stop sign before the turn. */
  stop?: boolean;
  /** Which exit of a roundabout to take. */
  nth?: number;
  /** Which way a roundabout is left, in degrees: 0 is straight on, and less is to the left. About 180 is almost at once, and about -180 all the way around. */
  turn?: number;
  /** Exit number, and where the sign says it goes. */
  exit?: string; toward?: string;
  /** Which of two decks of a freeway to take. */
  deck?: 'upper' | 'lower';
  /** Where a freeway splits and comes together again: how many seconds sooner this side gets there than the other. */
  saves?: number;
  /** The lanes before the turn, from the left, and whether each one is right for it. */
  lanes?: Lane[];
  /** Where in the route's points this step begins. */
  at: number;
  /** When arriving: the side of the road the place is on. */
  side?: 'left' | 'right';
  /** Setting off in a parking lot or driveway: which way its exit is. `toward` is the road to get to. */
  way?: string;
  /** This turn leads into the lot or driveway of the destination, and `name` is that of the destination. */
  into?: boolean;
  /** When arriving: this is home, where nobody needs to be told the address. */
  home?: boolean;
}

export interface Leg { edges: number[]; start: Snap; end: Snap }

/** What a part of a route is like to drive, up to where the next part begins. */
export interface Stretch {
  /** Where in the route's points it begins. */
  at: number;
  /** The posted speed limit, or 0 if it is not known. */
  mph: number;
  /** How many times longer than usual it takes in traffic. */
  slow: number;
  /** What kind of road it is (see RoadClass). */
  road: number;
}

export interface Halt { at: number; light: boolean; /** How long the wait is expected to be. */ seconds: number }

/** A street that leaves the route to one side. */
export interface Corner { at: number; side: 'left' | 'right' }

export interface Route {
  edges: number[];
  points: [number, number][];
  meters: number;
  /** Real driving time. */
  seconds: number;
  /** How much of that is due to traffic. */
  delay: number;
  /** Extra seconds from preferences, not part of the driving time. */
  penaltySeconds: number;
  penalties: Penalty[];
  steps: Step[];
  stretches: Stretch[];
  /** The traffic lights and stop signs on the way, and where in the route's points each one is. */
  halts: Halt[];
  /** The side streets close to the end, but no driveways or parking lots. */
  corners: Corner[];
  /** When the car is to be at each point, in seconds from the start. */
  clock: number[];
  /** For each leg, the point where it enters the parking lot or driveway at its end, which counts as arriving. Null if it ends on a street. */
  enters: (number | null)[];
  /** What each leg is made of, to work out its times again later. */
  legs: Leg[];
  /** Where in `points` each leg between stops ends, when there are several. */
  legEnds?: number[];
  /** Edges examined, to watch the speed of the search. */
  explored: number;
}

/** No road is driven faster than this. */
const FASTEST_MPS = cruising(90, true) * 0.44704;
const TURN = 45;
/** The road a step follows. It stays the same road for as long as it keeps its number, whatever its names along the way. */
interface Followed { step: Step; numbers: string[]; /** Meters under other names. */ otherwise: number }
/** Another road that a road goes on as, or another name of it, is worth telling when it lasts this many meters. */
const LASTING = 5000;
/** Things this many meters apart are as good as one: a bend and a turn, or a fork and a new name. */
const SHARP = 300;
/**
 * Minor roads far from both ends of a trip are left out of the search: nobody crosses the state on side streets.
 * For each road class, how far from the nearer end it still counts, in meters. Short trips are not affected.
 */
const REACH = [Infinity, Infinity, Infinity, 100000, 40000, 15000, 15000, 15000, 15000];

/** Blocks of the map this far from both ends, where only main roads count, are crossed with shortcuts. */
const FAR = REACH[LAYERS[1]];

/** Side of the cells roads are listed by, in degrees, roughly a kilometer. */
const CELL = 0.01;
/** Edge number `(slot of its layer) * ROOM + place` while searching, which fits in 32 bits. This is the most slots there can be. */
const SLOTS = 2 ** 14;

export class Router {
  readonly roads: Roads;
  private prefs!: Preferences;
  /** Seconds per meter, by road class and speed limit. */
  private readonly pace: Float64Array;
  /** Driveways, lots and private roads around the start and the destination of the current trip. Null for all there are. */
  private zone: Set<number> | null = new Set();
  private traffic: TrafficMap | null = null;
  /** Reads the times at which turns are banned and roads are closed. Without it they are open. */
  private readonly rules: Rules | null;
  /** When the routes from here on start, in milliseconds. */
  startsAt = 0;
  // Results of the last call to move(), kept here so the search allocates nothing.
  private moveSeconds = 0;
  private movePenalty = 0;
  private bends = false;
  /** How busy the cross traffic was in the last call to conflict(), leaving out oncoming traffic. */
  private crossed = 0;
  private readonly why: [Reason, number][] = [];
  /** Told about every so many steps of a search. */
  effort: Effort | null = null;
  /** The layers the current search works in, by slot. */
  private readonly slots: Layer[] = [];

  constructor(roads: Roads, prefs: Preferences, rules: Rules | null = null) {
    this.roads = roads;
    this.rules = rules;
    this.prefer(prefs);
    this.pace = Float64Array.from({ length: TIMING.speedFactor.length * 128 }, (_, i) => {
      const roadClass = i >> 7, mph = i % 128;
      return 1 / (cruising(mph, roadClass === RoadClass.motorway) * 0.44704 * TIMING.speedFactor[roadClass]);
    });
  }

  /** Driving time along an edge. Traffic only ever makes it longer, so the search stays exact. */
  private time(l: Layer, e: number): number {
    return this.freely(l, e) * (l.times === null ? 1 : l.times[e]) + l.midSignals[e] * TIMING.crossingSignal;
  }
  /** Driving time between lights on an empty road. */
  private freely(l: Layer, e: number): number { return l.meters[e] * this.pace[l.roadClass[e] * 128 + l.mph[e]]; }

  /** Changes the preferences for the routes from here on. */
  prefer(prefs: Preferences) {
    for (const [k, v] of Object.entries(prefs)) if (!(v >= 0)) throw new Error(`Preference ${k} must be zero or more`);
    this.prefs = prefs;
    this.bends = prefs.bend > 0;
  }
  /** For an unsure driver a road that bends sharply is a turn as well. A wide curve counts less the longer it is. */
  private bend(l: Layer, e: number): number {
    const size = Math.abs(turnAngle(l.bearingStart[e] * BEARING, l.bearingEnd[e] * BEARING));
    return size > TURN ? this.prefs.bend * Math.min(1, SHARP / l.meters[e]) : 0;
  }
  /** Whether going from edge a to edge b, so many seconds after the start, is a turn that is banned then, or onto a road that is closed then. */
  private barred(A: Layer, a: number, B: Layer, b: number, seconds: number): 'banned' | 'closed' | null {
    const { rules } = this, when = this.startsAt + seconds * 1000;
    if (!rules) return null;
    // Anywhere in the tile will do.
    const spot = ({ tile: { key } }: Layer): [number, number] => [((key % COLUMNS) + 0.5) / 10 - 180, (Math.floor(key / COLUMNS) + 0.5) / 10 - 90];
    for (const [to, rule] of A.timed?.get(a)?.bans ?? []) if (A.number(to) === B.first + b && rules.holds(rule, ...spot(A), when)) return 'banned';
    const shut = (l: Layer, i: number) => l.timed?.get(i)?.shut.some((rule) => rules.holds(rule, ...spot(l), when)) ?? false;
    return shut(B, b) && !shut(A, a) ? 'closed' : null;
  }
  /** Uses this traffic for the routes from here on, or none. */
  expect(traffic: TrafficMap | null) { this.traffic = traffic; }
  /** Works out the traffic in a layer, unless that was done already. */
  private ready(l: Layer): Layer {
    if (l.trafficOf !== this.traffic) {
      l.trafficOf = this.traffic;
      const slow = this.traffic?.on(this.roads, l);
      l.times = slow?.times ?? null; l.closed = slow?.closed ?? null;
    }
    return l;
  }
  private edge(number: number): Spot { const s = this.roads.spot(number); this.ready(s.l); return s; }

  private penalize(reason: Reason, explain: boolean, share = 1) {
    const s = Math.round(this.prefs[reason] * share);
    this.movePenalty += s;
    if (explain && s > 0) this.why.push([reason, s]);
  }

  /** Cost of going from edge a, in layer A, to edge b through the junction n between them. False if not allowed. */
  private move(A: Layer, a: number, N: Layer, n: number, B: Layer, b: number, explain = false): boolean {
    this.moveSeconds = 0;
    this.movePenalty = 0;
    if (explain) this.why.length = 0;
    const flagsA = A.flags[a], flagsB = B.flags[b];
    // The other direction of a road is in the same layer, and leaves from where this one ends.
    const back = A.back[a] > 0 && A.index === B.index && A.tile.roads === B.tile.roads && B.firstOut[B.base[N.index] + n] + A.back[a] - 1 === b;
    if (back && (N.exits[n] > 1 || N.beyond?.has(n))) return false; // turning around only at a dead end
    if (flagsA & Flag.banned && this.isBanned(A, a, B.first + b)) return false;
    if (flagsB & Flag.noThrough && !this.inZone(B, b)) return false;

    const angle = turnAngle(A.bearingEnd[a] * BEARING, B.bearingStart[b] * BEARING);
    const left = angle < -TURN, right = angle > TURN;
    const sameRoundabout = (flagsA & flagsB & Flag.roundabout) !== 0;

    if (back) {
      this.moveSeconds += TIMING.uTurn;
      this.penalize('uTurn', explain);
    } else if ((left || right) && !sameRoundabout) {
      this.moveSeconds += TIMING.turnSlowdown;
      if (this.bends || this.arms(N, n) > 2) this.penalize('turn', explain);
    }

    if (N.lit[n]) {
      // A big junction is several nodes sharing one light. Wait only on the way in.
      if (!(flagsA & Flag.insideLight)) {
        const since = A.sinceLight[a] * LIGHT_STEP, linked = since > 0 && since <= TIMING.linkedLights;
        this.moveSeconds += (left ? TIMING.lightLeft : right ? TIMING.lightRight : TIMING.lightStraight) * (linked ? TIMING.linkedShare : 1);
        if (left) this.penalize('litLeft', explain);
      } else if (left) this.moveSeconds += TIMING.lightLeft - TIMING.lightStraight;
    } else if (!sameRoundabout) {
      if (flagsA & Flag.stop) this.moveSeconds += TIMING.stopSign;
      else if (!(flagsA & (Flag.yield | Flag.link) || (flagsA | flagsB) & Flag.roundabout)) this.moveSeconds += TIMING.stopSign * this.likelyStop(A, a, N, n);
      const busy = this.conflict(A, a, N, n, angle);
      if (busy > 0) {
        this.moveSeconds += busy * (left ? TIMING.gapLeft : right ? TIMING.gapRight : TIMING.gapStraight);
        if (left && this.crossed >= BUSY_ENOUGH) this.penalize('unprotectedLeft', explain);
        if (left) this.penalize('openLeft', explain, openness(busy)); else if (!right) this.penalize('openCrossing', explain, openness(this.crossed));
      }
    }

    const entering = flagsB & ~flagsA;
    if (entering & Flag.frontage) this.penalize('frontageRoad', explain);
    if (entering & Flag.toll) this.penalize('tollRoad', explain);
    if (B.roadClass[b] === RoadClass.motorway && !(flagsB & Flag.link) && !(A.roadClass[a] === RoadClass.motorway && !(flagsA & Flag.link))) this.penalize('highway', explain);
    if (entering & Flag.unpaved) this.penalize('unpaved', explain);
    if (entering & Flag.cutThrough && !this.inZone(B, b)) this.penalize('cutThrough', explain);
    if (B.closed?.[b] && !A.closed?.[a]) this.penalize('closedRoad', explain);
    return true;
  }
  private inZone(l: Layer, e: number): boolean { return this.zone === null || this.zone.has(l.first + e); }
  private isBanned(A: Layer, a: number, to: number): boolean {
    for (let i = A.banFrom.indexOf(a); i >= 0 && A.banFrom[i] === a; i++) if (A.number(A.banTo[i]) === to) return true;
    return false;
  }

  private leaving({ l, i }: Spot): number { return l.bearingStart[i] * BEARING; }
  private arriving({ l, i }: Spot): number { return l.bearingEnd[i] * BEARING; }

  /** Roads that leave a junction, also in the next state. */
  private exits(N: Layer, n: number): number {
    return (N.beyond?.get(n) ?? []).reduce((sum, next) => { const { l, i } = this.roads.spot(next); return sum + l.exits[i]; }, N.exits[n]);
  }
  /** Roads meeting at a node. Two is only a bend. */
  private arms(N: Layer, n: number): number {
    let arms = this.exits(N, n);
    for (let i = N.arrivalStart[n], end = N.arrivalStart[n + 1]; i < end; i++) if (N.arrivalKind[i] & ARRIVES.oneWay) arms++;
    return arms;
  }

  /** How likely there is a stop sign that nobody has mapped. None if another street here has one: then all of them are known. */
  private likelyStop(A: Layer, a: number, N: Layer, n: number): number {
    const mine = A.roadClass[a], came = A.bearingEnd[a] * BEARING;
    if (mine < RoadClass.secondary || mine > RoadClass.living) return 0;
    let streets = 0, biggest: number = RoadClass.service, on = false, crosswalk = false;
    // At the state line, each file has only the roads on its side.
    for (const { l, i: at } of [{ l: N, i: n }, ...(N.beyond?.get(n) ?? []).map((next) => this.roads.spot(next))]) {
      for (let i = l.arrivalStart[at], end = l.arrivalStart[at + 1]; i < end; i++) {
        const kind = l.arrivalKind[i], theirs = kind & 15;
        if (kind & ARRIVES.stop || theirs < RoadClass.primary) return 0;
        if (theirs >= RoadClass.service) continue;
        streets++;
        // This is the road itself, on its way in.
        if (kind & ARRIVES.crosswalk && theirs === mine && l.arrivalBearing[i] === A.bearingEnd[a]) crosswalk = true;
        const side = Math.abs(turnAngle(came + 180, l.arrivalBearing[i] * BEARING));
        if (side < 35) on = true;
        else if (side > 50 && side < 130) biggest = Math.min(biggest, theirs);
      }
    }
    if (streets < 3 || biggest === RoadClass.service) return 0;
    const least = (c: number) => Math.min(c, RoadClass.residential);
    return (crosswalk ? LIKELY_STOP_CROSSWALK : LIKELY_STOP)[!on ? 'ending' : streets > 3 ? 'crossing' : 'passing'][least(mine) - RoadClass.secondary][least(biggest) - RoadClass.primary];
  }

  /** How busy the traffic is that this move has to give way to, with no light. */
  private conflict(A: Layer, a: number, N: Layer, n: number, angle: number): number {
    const left = angle < -TURN, right = angle > TURN, mine = A.roadClass[a], came = A.bearingEnd[a] * BEARING;
    const mustYield = (A.flags[a] & (Flag.stop | Flag.yield)) !== 0, link = (A.flags[a] & Flag.link) !== 0;
    let worst = 0;
    this.crossed = 0;
    for (let i = N.arrivalStart[n], end = N.arrivalStart[n + 1]; i < end; i++) {
      const kind = N.arrivalKind[i], theirs = kind & 15;
      if (kind & ARRIVES.stop) continue;
      // Where it comes from, relative to straight ahead: 0 is head-on, positive from the right.
      const side = turnAngle(came + 180, N.arrivalBearing[i] * BEARING);
      const headOn = Math.abs(side) <= TURN;
      let gives: boolean;
      if (headOn) gives = left;
      else if (Math.abs(side) > 135) gives = false; // running alongside, or this very road
      else {
        // A link, such as through the median of a highway, gives way to the road it leads to.
        const iYield = mustYield || theirs < mine || (link && theirs === mine);
        gives = iYield && (side < 0 || !right);
      }
      if (!gives) continue;
      const busy = BUSY[theirs];
      worst = Math.max(worst, busy);
      if (!headOn) this.crossed = Math.max(this.crossed, busy);
    }
    return worst;
  }

  /** Finds the service and private roads connected to the given edges without using a public road. */
  private zoneAround(ends: number[]): Set<number> {
    const zone = new Set<number>(), stack: Spot[] = [], { roads } = this;
    const add = (l: Layer, i: number) => {
      if (!(l.flags[i] & (Flag.noThrough | Flag.cutThrough)) || zone.has(l.first + i)) return;
      zone.add(l.first + i);
      stack.push({ l, i });
    };
    for (const e of ends) { const { l, i } = roads.spot(e); add(l, i); }
    while (stack.length > 0) {
      const e = stack.pop()!;
      for (const n of [roads.start(e), roads.end(e)]) {
        for (let k = n.l.index; k < LAYERS.length; k++) {
          const l = n.l.tile.layer(k);
          if (!l) continue;
          const at = l.base[n.l.index] + n.i;
          for (let i = l.firstOut[at]; i < l.firstOut[at + 1]; i++) {
            add(l, i);
            // And the ones that arrive from the other end.
            if (l.back[i] > 0) { const r = roads.reverse({ l, i })!; add(r.l, r.i); }
          }
          for (let i = l.strayAt.indexOf(at); i >= 0; i = l.strayAt.indexOf(at, i + 1)) { const s = l.stray[i]; add(l.layerOf(s), s % ROOM); }
        }
      }
    }
    return zone;
  }

  /** Best route between two places, or null if there is none. `heading` is the edge to set off along, if already under way. */
  route(start: Snap, end: Snap, heading?: number): Route | null {
    this.zone = this.zoneAround([start.edge, end.edge]);
    if (heading !== undefined) {
      const onward = this.search(start, end, undefined, false, heading);
      if (onward) return onward;
    }
    const route = this.search(start, end);
    if (route) return route;
    // Some places can only be reached through a road marked private: better that than no route.
    this.zone = null;
    return this.search(start, end) ?? this.search(start, end, undefined, true);
  }

  /** A sensible route that mostly differs from the ones given, or null. */
  alternative(start: Snap, end: Snap, others: Route[], heading?: number): Route | null {
    const used = new Set(others.flatMap((r) => r.edges));
    this.zone = this.zoneAround([start.edge, end.edge]);
    const route = this.search(start, end, used, false, heading);
    if (!route) return null;
    const total = (r: Route) => r.seconds + r.penaltySeconds;
    if (total(route) > 1.4 * Math.min(...others.map((r) => total(r)))) return null;
    const lengths = route.edges.map((e) => { const { l, i } = this.roads.spot(e); return l.meters[i]; });
    for (const other of others) {
      const theirs = new Set(other.edges);
      const shared = route.edges.reduce((sum, e, k) => sum + (theirs.has(e) ? lengths[k] : 0), 0);
      if (shared > 0.65 * route.meters) return null;
    }
    return route;
  }

  /** `used` are roads to discourage, for finding an alternative. `close` are blocks not to take shortcuts across. */
  private search(start: Snap, end: Snap, used?: Set<number>, everywhere = false, heading?: number, close = new Set<number>()): Route | null {
    const { roads, slots } = this, heap = new Heap();
    const marks = new Map<Layer, number[]>();
    for (const e of used ?? []) { const { l, i } = roads.spot(e), list = marks.get(l); if (list) list.push(i); else marks.set(l, [i]); }
    /** Prepares a layer for this search, the first time the search gets to it. */
    const enter = (l: Layer) => {
      if (l.slot >= 0) return;
      if (slots.length === SLOTS) throw new Error('This trip is too long');
      this.ready(l);
      l.slot = slots.push(l) - 1;
      l.cost = new Float64Array(l.roads).fill(Infinity);
      l.spent = new Float32Array(l.roads);
      l.prev = new Int32Array(l.roads).fill(-1);
      l.done = new Uint8Array(l.roads);
      l.marked = null;
      const mine = marks.get(l);
      if (mine) { l.marked = new Uint8Array(l.roads); for (const i of mine) l.marked[i] = 1; }
      l.ahead = new Float32Array(l.junctions).fill(-1);
      l.minor = new Uint8Array(l.junctions);
    };
    const remaining = (N: Layer, node: number): number => {
      if (N.slot < 0) enter(N);
      if (N.ahead[node] < 0) {
        const lon = N.nodeLon[node] / E7, lat = N.nodeLat[node] / E7, left = metersBetween(lon, lat, end.lon, end.lat);
        const nearer = everywhere ? 0 : Math.min(left, metersBetween(lon, lat, start.lon, start.lat));
        let c = REACH.length - 1;
        while (REACH[c] < nearer) c--;
        N.minor[node] = c;
        // Rounded down a little, so that it is never more than the true time.
        N.ahead[node] = (left / FASTEST_MPS) * 0.99999;
      }
      return N.ahead[node];
    };
    // Far away, shortcuts across whole blocks take the place of roads, unless there is slow traffic. The search numbers their ways in from -2 downwards.
    const blocks: Block[] = [], nearness = new Map<number, boolean>(), wasUsed = (n: number, junction: number) => used !== undefined && junction === 0 && used.has(n);
    const isFar = (block: number): boolean => {
      let far = nearness.get(block);
      if (far === undefined) {
        const [west, south] = cornerOf(block);
        far = !everywhere && !close.has(block) && !this.traffic?.slowed.has(block) && [start, end].every((p) => metersBetween(p.lon, p.lat, Math.max(west, Math.min(west + 1, p.lon)), Math.max(south, Math.min(south + 1, p.lat))) > FAR);
        nearness.set(block, far);
      }
      return far;
    };
    const comeIn = (b: Block | null | undefined, number: number, junction: boolean, cost: number, spent: number, from: number) => {
      const i = b?.placeOf(number, junction);
      if (!b || i === undefined) return;
      if (b.slot < 0) { b.slot = blocks.push(b) - 1; b.cost = new Float64Array(b.ins.length).fill(Infinity); b.spent = new Float32Array(b.ins.length); b.prev = new Int32Array(b.ins.length).fill(-1); b.done = new Uint8Array(b.ins.length); }
      if (cost >= b.cost[i]) return;
      b.cost[i] = cost; b.spent[i] = spent; b.prev[i] = from;
      heap.push(-2 - (b.slot * WAYS + i), cost + (metersBetween(b.inLon[i] / E7, b.inLat[i] / E7, end.lon, end.lat) / FASTEST_MPS) * 0.99999);
    };
    const crossBlock = (code: number) => {
      const b = blocks[Math.floor((-2 - code) / WAYS)], i = (-2 - code) % WAYS;
      if (b.done[i]) return;
      b.done[i] = 1;
      const costs = b.costsFor(this.prefs), n = b.outs.length, came = b.cost[i], again = wasUsed(b.ins[i], b.inJunction[i]) ? 1.3 : 1;
      for (let k = 0; k < n; k++) {
        const out = b.outs[k], cost = came + costs[i * n + k] * again * (wasUsed(out, b.outJunction[k]) ? 1.3 : 1);
        if (cost === Infinity) continue;
        // The few preferences in it make little difference to the time of day.
        const spent = b.spent[i] + costs[i * n + k];
        if (b.outJunction[k]) for (const next of b.file.beyond.get(out - (out % ROOM))?.get(out % ROOM) ?? []) comeIn(roads.fileOf(next).shortcuts?.block(b.block), next, true, cost, spent, code);
        else if (isFar(b.outTo[k])) comeIn(b.file.shortcuts!.block(b.outTo[k]), out, false, cost, spent, code);
        else {
          const { l, i: e } = roads.spot(out);
          enter(l);
          if (cost >= l.cost[e]) continue;
          l.cost[e] = cost; l.spent[e] = spent; l.prev[e] = code;
          heap.push(l.slot * ROOM + e, cost + remaining(l.layerOf(l.to[e]), l.to[e] % ROOM));
        }
      }
    };
    const drive = (l: Layer, e: number) => (this.time(l, e) + (this.bends ? this.bend(l, e) : 0)) * (l.marked !== null && l.marked[e] ? 1.6 : 1);

    // The same spot seen from both directions of a two-way road.
    const sides = (s: Snap): { l: Layer; i: number; along: number }[] => {
      const spot = roads.spot(s.edge), back = roads.reverse(spot);
      return [{ ...spot, along: s.along }, ...(back ? [{ ...back, along: 1 - s.along }] : [])];
    };
    const goals = sides(end), [goal1, goal2 = goal1] = goals;
    let best = Infinity, bestFrom = -1, bestGoal = -1;

    for (const { l, i, along } of sides(start)) {
      if (heading !== undefined && l.first + i !== heading) continue;
      enter(l);
      l.cost[i] = l.spent[i] = (1 - along) * this.time(l, i);
      heap.push(l.slot * ROOM + i, l.cost[i] + remaining(l.layerOf(l.to[i]), l.to[i] % ROOM));
      const goal = goals.find((g) => g.l === l && g.i === i);
      if (goal && goal.along >= along && (goal.along - along) * this.time(l, i) < best) {
        best = (goal.along - along) * this.time(l, i); bestFrom = -1; bestGoal = l.slot * ROOM + i;
      }
    }

    let explored = 0, steps = 0;
    while (heap.size > 0) {
      const estimate = heap.topKey(), from = heap.pop();
      if (estimate >= best) break;
      if (++steps % Effort.STEPS === 0) this.effort?.step();
      if (from < 0) { explored++; crossBlock(from); continue; }
      const A = slots[Math.floor(from / ROOM)], a = from % ROOM;
      if (A.done[a]) continue;
      A.done[a] = 1;
      explored++;
      const came = A.cost[a], spent = A.spent[a], file = A.tile.roads;
      const goOn = (N: Layer, node: number) => {
        const minor = N.minor[node];
        for (let k = N.index; k < LAYERS.length && LAYERS[k] <= minor; k++) {
          const B = N.tile.layer(k);
          if (B === null) continue;
          enter(B);
          const at = B.base[N.index] + node;
          for (let b = B.firstOut[at], last = B.firstOut[at + 1]; b < last; b++) {
            const goal = goal1.i === b && goal1.l === B ? goal1 : goal2.i === b && goal2.l === B ? goal2 : null;
            if (goal === null && (B.done[b] || (k > 0 && B.roadClass[b] > minor))) continue;
            if (!this.move(A, a, N, node, B, b)) continue;
            if (B.flags[b] & Flag.endsChain && this.inBannedChain(from, B, b)) continue;
            if (A.timed || B.timed) {
              const barred = this.barred(A, a, B, b, spent + this.moveSeconds);
              if (barred === 'banned') continue;
              if (barred === 'closed') this.penalize('closedRoad', false);
            }
            const base = came + this.moveSeconds + this.movePenalty, time = drive(B, b);
            if (goal !== null && base + goal.along * time < best) {
              best = base + goal.along * time; bestFrom = from; bestGoal = B.slot * ROOM + b;
            }
            const total = base + time;
            if (total < B.cost[b]) {
              B.cost[b] = total;
              B.spent[b] = spent + this.moveSeconds + this.time(B, b);
              B.prev[b] = from;
              const to = B.to[b];
              heap.push(B.slot * ROOM + b, total + remaining(B.layerOf(to), to % ROOM));
            }
          }
        }
      };
      const N = A.layerOf(A.to[a]), node = A.to[a] % ROOM, block = blockOf(N.tile.key);
      if (file.shortcuts !== null && isFar(block)) { comeIn(file.shortcuts.block(block), A.first + a, false, came, spent, from); continue; }
      goOn(N, node);
      for (const next of N.beyond?.get(node) ?? []) { const n = roads.spot(next); remaining(n.l, n.i); goOn(n.l, n.i); }
    }
    // The way back from the destination, with the ways into blocks where shortcuts were taken.
    const path: ({ road: number } | { block: Block; way: number })[] = bestGoal < 0 ? [] : [{ road: bestGoal }];
    for (let e = bestFrom; e !== -1;) {
      if (e >= 0) { path.push({ road: e }); e = slots[Math.floor(e / ROOM)].prev[e % ROOM]; continue; }
      const block = blocks[Math.floor((-2 - e) / WAYS)], way = (-2 - e) % WAYS;
      path.push({ block, way });
      e = block.prev[way];
    }
    const items = path.reverse().map((p) => ('road' in p ? { ...p, road: slots[Math.floor(p.road / ROOM)].first + (p.road % ROOM) } : p));
    this.letGo();
    for (const b of blocks) { b.slot = -1; b.cost = b.spent = b.prev = b.done = new Uint8Array(0) as never; }
    if (items.length === 0) return null;
    const edges: number[] = [];
    items.forEach((p, k) => {
      const before = items[k - 1];
      if ('road' in p) { if (!before || 'road' in before) edges.push(p.road); return; }
      const next = items[k + 1];
      if ('road' in next) edges.push(...this.across(p.block, p.way, next.road, false));
      else {
        const number = next.block.ins[next.way], junction = next.block.inJunction[next.way] > 0;
        edges.push(...this.across(p.block, p.way, junction ? [...p.block.outs].find((o, i) => p.block.outJunction[i] && roads.fileOf(number).beyond.get(number - (number % ROOM))!.get(number % ROOM)!.includes(o))! : number, junction));
      }
      // Far more roads than the route has are read for this, so let them go along the way.
      if (k % 8 === 7) roads.trim();
    });
    // Shortcuts know nothing of the time. Where they run into something, look closely instead.
    const block = blocks.length > 0 ? this.barredAt(edges, start, isFar) : null;
    if (block !== null && close.size < 6) return this.search(start, end, used, everywhere, heading, close.add(block));
    return this.describe(edges, start, end, explored);
  }
  /** The first of some blocks where a route meets a turn or road that is closed when it gets there. */
  private barredAt(edges: number[], start: Snap, among: (block: number) => boolean): number | null {
    let block: number | null = null;
    this.follow(edges, start, (barred, e) => { const b = blockOf(e.l.tile.key); if (barred && block === null && among(b)) block = b; });
    return block;
  }
  /** Goes along some edges and tells what is closed at the time of getting there. */
  private follow(edges: number[], start: Snap, tell: (barred: 'banned' | 'closed', e: Spot, at: Spot) => void) {
    if (!this.rules) return;
    const path = edges.map((e) => this.edge(e));
    let seconds = path.length > 0 ? this.time(path[0].l, path[0].i) * (edges[0] === start.edge ? 1 - start.along : start.along) : 0;
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]], n = this.between(a, b);
      seconds += this.moveSeconds;
      const barred = a.l.timed || b.l.timed ? this.barred(a.l, a.i, b.l, b.i, seconds) : null;
      if (barred) tell(barred, b, n);
      seconds += this.time(b.l, b.i);
    }
  }
  /** Whether a route has a turn that will be banned by the time it gets there. */
  banned(edges: number[], start: Snap): boolean {
    let found = false;
    this.follow(edges, start, (barred) => { found ||= barred === 'banned'; });
    return found;
  }
  /** Lets go of the working space of a search. */
  private letGo() {
    const nothing = [new Float64Array(0), new Int32Array(0), new Uint8Array(0), new Float32Array(0)] as const;
    for (const l of this.slots) { l.slot = -1; [l.cost, l.prev, l.done, l.ahead] = nothing; l.minor = l.done; l.marked = null; }
    this.slots.length = 0;
  }

  /** The roads a shortcut stands for, without the one it begins on. */
  private across(b: Block, way: number, out: number, junction: boolean): number[] {
    const from: Way = { number: b.ins[way], junction: b.inJunction[way] > 0, lon: 0, lat: 0, to: 0 };
    return this.cross(b.block, from, [{ number: out, junction, lon: 0, lat: 0, to: 0 }], true).edges;
  }
  /**
   * The cost of getting from a way into a block to each way out, on main roads inside the block. With `wantEdges`, the roads to the first of them.
   * With `small`, middle roads count too, and those on the best ways are added to it.
   */
  cross(block: number, from: Way, outs: Way[], wantEdges = false, small?: Set<number>): { costs: Float32Array; edges: number[] } {
    const { roads, slots } = this, heap = new Heap(), costs = new Float32Array(outs.length).fill(Infinity), edges: number[] = [];
    const ends: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];
    outs.forEach((o, k) => ends[o.junction ? 1 : 0].set(o.number, k));
    let missing = outs.length;
    const enter = (l: Layer) => {
      if (l.slot >= 0) return;
      this.ready(l);
      l.slot = slots.push(l) - 1;
      l.cost = new Float64Array(l.roads).fill(Infinity); l.prev = new Int32Array(l.roads).fill(-1); l.done = new Uint8Array(l.roads);
    };
    const put = (l: Layer, i: number, cost: number, prev: number) => {
      enter(l);
      if (cost >= l.cost[i]) return;
      l.cost[i] = cost; l.prev[i] = prev;
      heap.push(l.slot * ROOM + i, cost);
    };
    const first = roads.spot(from.number);
    const layers = small ? 2 : 1, walked = new Set<number>();
    if (from.junction) for (let k = 0; k < layers; k++) {
      const l = first.l.tile.layer(k);
      if (l) for (let b = l.firstOut[first.i]; b < l.firstOut[first.i + 1]; b++) if (!(l.flags[b] & Flag.noThrough)) put(l, b, this.time(l, b), -1);
    }
    else put(first.l, first.i, 0, -1);
    /** Whether that was the last thing to find. */
    const found = (k: number | undefined, cost: number, e: number): boolean => {
      if (k === undefined || costs[k] < Infinity) return false;
      costs[k] = cost;
      if (wantEdges) for (let x = e; x >= 0; x = slots[Math.floor(x / ROOM)].prev[x % ROOM]) edges.push(slots[Math.floor(x / ROOM)].first + (x % ROOM));
      if (small) for (let x = e; x >= 0 && !walked.has(x); x = slots[Math.floor(x / ROOM)].prev[x % ROOM]) {
        const l = slots[Math.floor(x / ROOM)];
        walked.add(x);
        if (l.index > 0) small.add(l.first + (x % ROOM));
      }
      return --missing === 0;
    };
    while (heap.size > 0) {
      const from = heap.pop(), A = slots[Math.floor(from / ROOM)], a = from % ROOM;
      if (A.done[a]) continue;
      A.done[a] = 1;
      const N = A.layerOf(A.to[a]), node = A.to[a] % ROOM, cost = A.cost[a];
      if (A.prev[a] >= 0 || !(A === first.l && a === first.i)) { if (found(ends[0].get(A.first + a), cost, from)) break; }
      if (blockOf(N.tile.key) !== block) continue;
      if (found(ends[1].get(N.first + node), cost, from)) break;
      for (let k = N.index; k < layers; k++) {
        const B = N.tile.layer(k);
        if (B === null) continue;
        enter(B);
        const at = B.base[N.index] + node;
        for (let b = B.firstOut[at], last = B.firstOut[at + 1]; b < last; b++) {
          if (B.done[b] || !this.move(A, a, N, node, B, b) || (B.flags[b] & Flag.endsChain && this.inBannedChain(from, B, b))) continue;
          put(B, b, cost + this.moveSeconds + this.movePenalty + this.time(B, b), from);
        }
      }
    }
    this.letGo();
    edges.reverse();
    return { costs, edges: from.junction ? edges : edges.slice(1) };
  }
  /** For working out shortcuts: nothing but public roads. */
  leaveZone() { this.zone = new Set(); }

  /** What this router's preferences add up to along any given edges, such as another router's route. */
  price(edges: number[], start?: Snap): Penalty[] {
    const { roads } = this, list: Penalty[] = [], path = edges.map((e) => this.edge(e));
    this.zone = this.zoneAround([edges[0], edges[edges.length - 1]]);
    for (let i = 1; i < path.length; i++) {
      const n = this.between(path[i - 1], path[i], true);
      for (const [reason, seconds] of this.why) list.push({ reason, seconds, lon: this.roads.lon(n), lat: this.roads.lat(n), onto: this.nameOf(path[i]) });
    }
    if (start) this.follow(edges, start, (barred, e, n) => { if (barred === 'closed') list.push({ reason: 'closedRoad', seconds: this.prefs.closedRoad, lon: roads.lon(n), lat: roads.lat(n), onto: this.nameOf(e) }); });
    if (!this.bends) return list;
    path.forEach((e, i) => {
      const seconds = this.bend(e.l, e.i), from = i === 0 ? roads.start(e) : roads.end(path[i - 1]);
      if (seconds > 0) list.push({ reason: 'bend', seconds, lon: roads.lon(from), lat: roads.lat(from), onto: this.nameOf(e) });
    });
    for (const p of list) p.seconds = Math.round(p.seconds);
    return list.filter((p) => p.seconds > 0);
  }
  /** Works out the move from one edge to the next, and gives the junction between them. */
  private between(a: Spot, b: Spot, explain = false): Spot {
    let n = this.roads.end(a);
    // At a state line, the junction as the next file has it.
    if (a.l.tile.roads !== b.l.tile.roads) n = this.roads.start(b);
    this.move(a.l, a.i, n.l, n.i, b.l, b.i, explain);
    return n;
  }

  /** Whether going on to edge b would complete a banned sequence. `from` is the edge before, as the search numbers it. */
  private inBannedChain(from: number, B: Layer, b: number): boolean {
    const { slots } = this, { chains } = B;
    for (let c = 0; c < chains.length; c += chains[c] + 1) {
      if (B.number(chains[c + chains[c]]) !== B.first + b) continue;
      let e = from, i = c + chains[c] - 1;
      while (i > c && e >= 0 && slots[Math.floor(e / ROOM)].first + (e % ROOM) === B.number(chains[i])) { e = slots[Math.floor(e / ROOM)].prev[e % ROOM]; i--; }
      if (i === c) return true;
    }
    return false;
  }

  /** Adds up a finished route and works out its steps and the reasons behind its cost. */
  describe(edges: number[], start: Snap, end: Snap, explored: number): Route {
    const { roads } = this, path = edges.map((e) => this.edge(e));
    const at = (s: Snap, e: number) => (e === s.edge ? s.along : 1 - s.along);
    const points: [number, number][] = [[start.lon, start.lat]], clock = [0];
    /** Where each road begins: in the points, and after how many meters and seconds. */
    const begins: Begin[] = [];
    const penalties = this.price(edges, start);
    const penaltySeconds = penalties.reduce((t, p) => t + p.seconds, 0);
    const steps: Step[] = [], stretches: Stretch[] = [], halts: Halt[] = [], corners: Corner[] = [];
    let close = path.length;
    for (let m = 0; close > 0 && m < CLOSE; ) { const { l, i } = path[--close]; m += l.meters[i]; }
    let meters = 0, seconds = 0, delay = 0;

    let turnaroundEnds = -1, viaLink = false, slipping = false;
    let road!: Followed;
    /** What it goes on as, which counts once that has lasted for a while. */
    let next: Followed | null = null;
    const follow = (step: Step, e: Spot): Followed => ({ step, numbers: this.numbers(e, step.name), otherwise: 0 });
    /** Whether a road is still the one followed. Of several numbers that share a road, those that stay count. */
    const goesOn = (f: Followed, e: Spot, name: string) => {
      const all = this.numbers(e), shared = f.numbers.filter((n) => all.includes(n));
      if (shared.length > 0) f.numbers = shared;
      return shared.length > 0 || plainStreet(name) === plainStreet(f.step.name);
    };
    const add = (f: Followed, name: string, m: number, s: number) => {
      f.step.meters += m;
      f.step.seconds += s;
      if (!name || plainStreet(name) === plainStreet(f.step.name) || f.numbers.length === 0 || f.numbers.includes(f.step.name)) return;
      // A road of many names is better known by its number.
      f.otherwise += m;
      if (f.otherwise > LASTING) [f.step.name] = f.numbers;
    };
    path.forEach((e, i) => {
      const { l, i: k } = e, before = path[i - 1];
      const lo = i === 0 ? at(start, edges[i]) : 0, hi = i === edges.length - 1 ? at(end, edges[i]) : 1;
      const share = hi - lo;
      const node = i > 0 ? this.between(before, e) : null, waited = node ? this.moveSeconds : 0;
      if (node) {
        const from = before.l.flags[before.i], lit = node.l.lit[node.i] > 0, ring = (from & Flag.roundabout) !== 0;
        if (lit ? !(from & Flag.insideLight) : from & Flag.stop) halts.push({ at: points.length, light: lit, seconds: Math.max(0, waited - (Math.abs(turnAngle(this.arriving(before), this.leaving(e))) > TURN ? TIMING.turnSlowdown : 0)) });
        // Inside a big junction, a left waits once more at the same light.
        else if (lit && from & Flag.insideLight && halts.length > 0) halts[halts.length - 1].seconds += Math.max(0, waited - TIMING.turnSlowdown);
        if (i >= close) corners.push(...this.sides(before, node).map((side) => ({ at: points.length, side })));
        // Each way off a roundabout that is passed, and then the one taken.
        const round = steps[steps.length - 1];
        if (ring && round.kind === 'roundabout' && (!(l.flags[k] & Flag.roundabout) || this.exits(node.l, node.i) > 1)) round.nth = (round.nth ?? 0) + 1;
      }
      begins.push({ at: i === 0 ? 0 : points.length, meters, seconds });
      const slip = i === 0 ? null : this.slipLane(path, i);
      let kind = i === 0 ? 'start' : slip ?? this.instruction(before, e);
      if (slip) slipping = true;
      else if (slipping && !isLink(e)) { slipping = false; if (kind?.startsWith('slight')) kind = null; }
      const back = i > 0 ? this.turnaround(path, i) : -1;
      if (back >= 0) { kind = 'turnaround'; turnaroundEnds = back; }
      else if (i <= turnaroundEnds) kind = null;
      if (kind) {
        steps.push({
          kind, ...this.names(e), ...(i > 0 ? this.signs(before, e, kind, kind === 'roundabout' ? path.slice(i).find((x) => !(x.l.flags[x.i] & Flag.roundabout)) : e) : {}), ...(kind.startsWith('keep') ? { ...this.deck(before, e), ...this.sooner(path, i) } : {}), at: points.length, meters: 0, seconds: 0, light: node !== null && node.l.lit[node.i] > 0,
          ...(node && !node.l.lit[node.i] && before.l.flags[before.i] & Flag.stop ? { stop: true } : {}),
          lon: node ? roads.lon(node) : start.lon, lat: node ? roads.lat(node) : start.lat,
        });
      }
      const step = steps[steps.length - 1];
      // Turning onto a connector: use the name of the road it leads to.
      const link = isLink(e), { name } = this.names(e, step.name);
      if (kind) { viaLink = link; next = null; road = follow(step, e); }
      if (name && (!step.name || (viaLink && !link))) { step.name = name; viaLink = link; road = follow(step, e); }
      const mph = l.flags[k] & Flag.guessedSpeed ? 0 : l.mph[k], slow = l.times?.[k] ?? 1, latest = stretches.at(-1);
      if (latest?.mph !== mph || latest.slow !== slow || latest.road !== l.roadClass[k]) stretches.push({ at: i === 0 ? 0 : points.length, mph, slow, road: l.roadClass[k] });
      const m = l.meters[k] * share, s = this.time(l, k) * share;
      const same = link || !name || !step.name || goesOn(road, e, name);
      add(road, link || !same ? '' : name, m, s + waited);
      if (same) next = null;
      else if (!next || !goesOn(next, e, name)) {
        next = node && follow({ kind: 'straight', name, at: points.length, meters: 0, seconds: 0, light: false, lon: roads.lon(node), lat: roads.lat(node) }, e);
      }
      if (next) {
        add(next, name, m, s + waited);
        if (next.step.meters > LASTING) {
          // Going straight on at a fork right before it is the same moment to the driver.
          if (step.kind === 'straight' && step.meters - next.step.meters < SHARP) {
            step.name = next.step.name;
            road = { ...next, step };
          } else {
            step.meters -= next.step.meters;
            step.seconds -= next.step.seconds;
            steps.push(next.step);
            road = next;
          }
          next = null;
        }
      }
      meters += m;
      delay += this.freely(l, k) * (slow - 1) * share;
      seconds += s + waited;
      const shape = slice(roads.points(e), lo, hi), line: [number, number][] = [i === 0 ? points[0] : shape[0], ...shape, ...(i === path.length - 1 ? [[end.lon, end.lat] as [number, number]] : [])].filter(Boolean);
      const gone = [0];
      for (let j = 1; j < line.length; j++) gone.push(gone[j - 1] + metersBetween(...line[j - 1], ...line[j]));
      const long = gone[gone.length - 1];
      shape.forEach((_, j) => clock.push(seconds - s + (long > 0 ? (s * gone[j + 1]) / long : s)));
      points.push(...shape);
    });
    clock.push(seconds);
    points.push([end.lon, end.lat]);
    // A road that changes its name in the middle of a curve is a turn to the driver.
    for (const s of steps) {
      if (s.kind !== 'straight') continue;
      const bend = bendAt(points, s.at);
      if (Math.abs(bend) > 30) s.kind = bend < 0 ? 'slight left' : 'slight right';
    }
    for (const s of steps) {
      if (s.kind !== 'roundabout') continue;
      const ring = (e: Spot) => (e.l.flags[e.i] & Flag.roundabout) !== 0, first = begins.findIndex((b) => b.at === s.at), out = path.findIndex((e, i) => i > first && !ring(e));
      if (out < 0) continue;
      const before = path.findLastIndex((e, i) => i < first && ring(e)), after = path.findIndex((e, i) => i > out && ring(e));
      const turn = wayThrough(points, s.at, begins[out].at, before < 0 ? 0 : begins[before + 1].at, after < 0 ? points.length - 1 : begins[after].at);
      if (turn !== null) s.turn = turn;
    }
    const enters = this.lots(path, begins, steps, meters);
    steps.push({ kind: 'arrive', name: '', at: points.length - 1, meters: 0, seconds: 0, light: false, lon: end.lon, lat: end.lat });
    return { edges, points, meters, seconds, delay, penaltySeconds, penalties, steps, stretches, halts, corners, clock, enters: [enters], legs: [{ edges, start, end }], explored };
  }

  /** Whether this is a way in a parking lot or the like, which nobody knows by name. */
  private isLot(e: Spot): boolean {
    return (classOf(e) === RoadClass.service || (e.l.flags[e.i] & (Flag.noThrough | Flag.cutThrough)) !== 0) && !this.roads.label(e).some(Boolean);
  }
  /**
   * In a parking lot all there is to know is which road to get to, and nobody needs to be led to a parking space. So the steps in the
   * lots at both ends are taken together. Gives the point where the lot at the destination begins, if it does not go on for too long.
   */
  private lots(path: Spot[], begins: Begin[], steps: Step[], meters: number): number | null {
    const inside = path.map((e) => this.isLot(e));
    if (inside.every(Boolean)) return meters <= LOT ? 0 : null;
    // A short street without a name between a lot and the road belongs to it.
    const stub = (from: number, by: 1 | -1) => {
      if (from < 0 || from >= path.length || !inside[from]) return;
      let i = from, far = 0;
      while (inside[i]) i += by;
      for (const first = i; path[i] && !isLink(path[i]) && !this.roads.label(path[i]).some(Boolean); i += by) {
        far += path[i].l.meters[path[i].i];
        if (far > STUB) return;
        if (path[i + by] && this.roads.label(path[i + by]).some(Boolean)) { for (let k = first; k !== i + by; k += by) inside[k] = true; return; }
      }
    };
    stub(0, 1);
    stub(path.length - 1, -1);
    const out = inside.indexOf(false), last = inside.lastIndexOf(false);
    if (out > 0 && steps[0].at < begins[out].at) {
      const { at, meters: far, seconds } = begins[out], node = this.roads.start(path[out]), within = steps.filter((s) => s.at < at), lon = this.roads.lon(node), lat = this.roads.lat(node);
      const left = { meters: within.reduce((t, s) => t + s.meters, 0) - far, seconds: within.reduce((t, s) => t + s.seconds, 0) - seconds };
      steps.splice(0, within.length);
      // Straight on out of the lot.
      if (steps[0]?.at !== at) steps.unshift({ kind: 'straight', ...this.names(path[out]), at, ...left, light: node.l.lit[node.i] > 0, lon, lat });
      const first = within[0], toward = steps.find((s) => s.name)?.name;
      steps.unshift({ kind: 'start', name: '', at: first.at, meters: far, seconds, light: false, lon: first.lon, lat: first.lat, way: compass(bearing(first.lon, first.lat, lon, lat)), ...(toward ? { toward } : {}) });
    }
    const first = last + 1, close = begins.findIndex((b, i) => i >= first && meters - b.meters <= LOT);
    if (close < 0) return null;
    const { at } = begins[close], beyond = steps.findIndex((s) => s.at > at);
    if (beyond > 0) for (const s of steps.splice(beyond)) { steps[beyond - 1].meters += s.meters; steps[beyond - 1].seconds += s.seconds; }
    const turn = steps[steps.length - 1];
    if (close === first && turn.at === at) { turn.into = true; turn.name = ''; }
    return at;
  }

  /** What the signs say about going from a to b. `out` is where that leads: for a roundabout, the road after it. */
  private signs(a: Spot, b: Spot, kind: Step['kind'], out = b): Pick<Step, 'exit' | 'toward' | 'lanes'> {
    const there = this.roads.note(b), here = this.roads.note(a)?.lanes;
    const leaves = kind === 'exit' || kind === 'ramp' || kind.startsWith('keep');
    const signs = { exit: kind === 'exit' ? there?.exit : undefined, toward: leaves ? there?.toward?.split(' / ').filter((x) => !DECK_SIGN.test(x)).join(' / ') || undefined : undefined };
    if (!here || here.length < 2) return signs;
    const angle = turnAngle(this.arriving(a), this.leaving(out));
    const lanes = here.map((l) => ({ ways: l.split(';').map((w) => (w === '' || w === 'none' ? 'through' : w)), use: false }));
    // Where turning around has its own lane, it is that one and not the others to the left.
    const way = laneWays(kind, angle).find((ways) => lanes.some((l) => l.ways.some((w) => ways.includes(w)))) ?? [];
    for (const l of lanes) l.use = l.ways.some((w) => way.includes(w));
    return lanes.some((l) => l.use) && lanes.some((l) => !l.use) ? { ...signs, lanes } : signs;
  }

  /** What a road is called. Highways go by number: I-35 is officially "Purple Heart Trail". */
  label(e: number): string { return this.nameOf(this.roads.spot(e)); }
  isNamed(e: number): boolean { return this.roads.label(this.roads.spot(e)).some(Boolean); }
  private nameOf(e: Spot): string { return this.names(e).name || 'an unnamed road'; }
  /** The numbers a road has, or only the one it is called by. */
  private numbers(e: Spot, name = ''): string[] {
    const all = this.roads.label(e)[1].split(';').filter(Boolean);
    return all.includes(name) ? [name] : all;
  }
  /** `followed` is the name it went by so far, which stays where several highways share a road. */
  private names(e: Spot, followed = '') {
    const [name, all] = this.roads.label(e), refs = all.split(';'), ref = followed && refs.includes(followed) ? followed : refs[0];
    return { name: e.l.roadClass[e.i] === RoadClass.motorway ? ref || name : name || ref };
  }

  /** The turn made by a short connector between two ordinary roads, taken as a whole: it bends only after it has begun. */
  private slipLane(path: Spot[], i: number): Step['kind'] | null {
    const before = path[i - 1];
    if (!isLink(path[i]) || isLink(before) || classOf(before) <= RoadClass.trunk) return null;
    const { end, meters } = connector(path, i);
    if (end === path.length || meters > 250 || classOf(path[end]) === RoadClass.motorway || plainStreet(this.nameOf(before)) === plainStreet(this.nameOf(path[end]))) return null;
    const angle = turnAngle(this.arriving(before), this.leaving(path[end])), size = Math.abs(angle);
    return size > 135 ? null : size > TURN ? (angle < 0 ? 'left' : 'right') : angle < 0 ? 'slight left' : 'slight right';
  }

  /** If a connector starting at path[i] leads back the way we came, where it ends. Otherwise -1. */
  private turnaround(path: Spot[], i: number): number {
    if (!isLink(path[i]) || isLink(path[i - 1])) return -1;
    const { end, meters } = connector(path, i);
    if (end === path.length || meters > 400) return -1;
    return Math.abs(turnAngle(this.arriving(path[i - 1]), this.leaving(path[end]))) > 135 ? end : -1;
  }

  /** On which sides a street leaves a junction, for someone arriving on a road. */
  private sides(a: Spot, n: Spot): Corner['side'][] {
    const sides = new Set<Corner['side']>();
    for (let k = n.l.index; k < LAYERS.length; k++) {
      const l = n.l.tile.layer(k);
      if (!l) continue;
      const at = l.base[n.l.index] + n.i;
      for (let i = l.firstOut[at]; i < l.firstOut[at + 1]; i++) {
        if (l.roadClass[i] === RoadClass.service || l.flags[i] & (Flag.noThrough | Flag.cutThrough)) continue;
        const angle = turnAngle(this.arriving(a), this.leaving({ l, i }));
        if (Math.abs(angle) > TURN && Math.abs(angle) < 150) sides.add(angle < 0 ? 'left' : 'right');
      }
    }
    return [...sides];
  }
  /** The freeways that go on from the end of a road, other than its ramps unless asked for. */
  private branches(a: Spot, ramps = false): Spot[] {
    const n = this.roads.end(a), list: Spot[] = [];
    for (let k = n.l.index; k < LAYERS.length; k++) {
      const l = n.l.tile.layer(k);
      if (!l) continue;
      const at = l.base[n.l.index] + n.i;
      for (let i = l.firstOut[at]; i < l.firstOut[at + 1]; i++) if (l.roadClass[i] === RoadClass.motorway && (ramps || !(l.flags[i] & Flag.link))) list.push({ l, i });
    }
    return list;
  }
  /** The other branches where a freeway splits. Toll lanes beside it do not count for someone who does not take them. */
  private others(a: Spot, b: Spot): Spot[] {
    const toll = ({ l, i }: Spot) => (l.flags[i] & Flag.toll) !== 0;
    return this.branches(a).filter((e) => (e.l !== b.l || e.i !== b.i) && (toll(b) || !toll(e)));
  }
  /** Where a freeway splits in two, the side to keep to. */
  private fork(a: Spot, b: Spot): 'keep left' | 'keep right' | null {
    const freeway = (e: Spot) => classOf(e) === RoadClass.motorway && !isLink(e);
    if (!freeway(a) || !freeway(b)) return null;
    const [other] = this.others(a, b);
    if (!other) return null;
    // They part slowly, so what counts is where each one is a little further on.
    const [mine, theirs] = [b, other].map((e) => { const from = this.roads.points(e)[0], to = this.aLittleOn(e); return bearing(...from, ...to); });
    return turnAngle(theirs, mine) < 0 ? 'keep left' : 'keep right';
  }
  /** At a fork onto path[i], what that side saves if the others are the same highway and come back to this route before it leaves the freeway. */
  private sooner(path: Spot[], i: number): Pick<Step, 'saves'> {
    const { roads } = this, a = path[i - 1], b = path[i], numbers = this.numbers(b), id = ({ l, i: k }: Spot) => l.first + k;
    const same = (e: Spot) => classOf(e) === RoadClass.motorway && (isLink(e) || this.numbers(e).some((n) => numbers.includes(n)));
    const cost = (from: Spot, e: Spot) => { this.ready(e.l); this.between(from, e); return this.moveSeconds + this.time(e.l, e.i); };
    // When this route gets to each junction. The last road is left out: the trip ends somewhere along it.
    const mine = new Map<number, number>();
    let seconds = 0, meters = 0;
    for (let k = i; k < path.length - 1 && same(path[k]) && meters < REJOINS; k++) {
      seconds += cost(path[k - 1], path[k]);
      meters += path[k].l.meters[path[k].i];
      mine.set(id(roads.end(path[k])), seconds);
    }
    const heap = new Heap(), found: { e: Spot; seconds: number; meters: number }[] = [], seen = new Set<number>();
    const put = (from: Spot, e: Spot, seconds: number, meters: number) => {
      if (same(e) && meters < REJOINS && !seen.has(id(e))) heap.push(found.push({ e, seconds: seconds + cost(from, e), meters: meters + e.l.meters[e.i] }) - 1, found[found.length - 1].seconds);
    };
    for (const e of this.others(a, b)) put(a, e, 0, 0);
    while (heap.size > 0) {
      const { e, seconds, meters } = found[heap.pop()], there = mine.get(id(roads.end(e)));
      if (there !== undefined) return seconds > there ? { saves: seconds - there } : {};
      if (seen.has(id(e))) continue;
      seen.add(id(e));
      for (const next of this.branches(e, true)) put(e, next, seconds, meters);
    }
    return {};
  }
  private aLittleOn(e: Spot): [number, number] {
    const points = this.roads.points(e);
    let meters = 0;
    for (let i = 1; i < points.length; i++) { meters += metersBetween(...points[i - 1], ...points[i]); if (meters > 60) return points[i]; }
    return points[points.length - 1];
  }
  /** Of two branches of a freeway on top of each other, whether this is the upper or the lower one. Some signs say so. Otherwise the upper one is a bridge nearly all the way. */
  private deck(a: Spot, b: Spot): Pick<Step, 'deck'> {
    const { roads } = this, sign = roads.note(b)?.toward?.match(DECK_SIGN)?.[1].toLowerCase();
    if (sign) return { deck: sign as Step['deck'] };
    const other = this.branches(a).find((e) => e.l !== b.l || e.i !== b.i);
    if (!other || !this.numbers(b).some((n) => this.numbers(other).includes(n))) return {};
    const [mine, theirs] = [b, other].map((first) => {
      const points: [number, number][] = [];
      let meters = 0, bridge = 0, half: [number, number] | null = null;
      for (let e: Spot | undefined = first; e && meters < DECK; e = this.branches(e)[0]) {
        const m = e.l.meters[e.i];
        meters += m;
        if (roads.note(e)?.facts?.bridge) bridge += m;
        points.push(...roads.points(e));
        if (meters >= DECK / 2) half ??= points[points.length - 1];
      }
      return { points, half, bridge: bridge / meters };
    });
    const { half } = mine;
    if (!half || !theirs.points.some((p, i) => i > 0 && metersToStretch(...half, theirs.points[i - 1], p) < STACKED)) return {};
    const [low, high] = [mine.bridge, theirs.bridge].sort((x, y) => x - y);
    return high > 0.8 && low < 0.6 ? { deck: mine.bridge === high ? 'upper' : 'lower' } : {};
  }

  /** What to tell the driver when going from a to b, or null for nothing. */
  private instruction(a: Spot, b: Spot): Step['kind'] | null {
    const node = this.roads.end(a), back = a.l.back[a.i] > 0, motorwayB = classOf(b) === RoadClass.motorway;
    const angle = turnAngle(this.arriving(a), this.leaving(b)), size = Math.abs(angle);
    const linkA = isLink(a), linkB = isLink(b), wasFast = classOf(a) <= RoadClass.trunk && !linkA;
    const other = this.roads.reverse(a);
    if (other && other.l === b.l && other.i === b.i) return 'u-turn';
    if (b.l.flags[b.i] & Flag.roundabout) return a.l.flags[a.i] & Flag.roundabout ? null : 'roundabout';
    if (a.l.flags[a.i] & Flag.roundabout) return null;
    // With one way to go, only a real turn onto another road needs saying.
    if (this.exits(node.l, node.i) - (back ? 1 : 0) < 2 && (size <= TURN || this.arms(node.l, node.i) < 3)) return linkA && !linkB && motorwayB ? 'merge' : null;
    if (wasFast && linkB) return 'exit';
    if (linkB && !linkA && motorwayB && size <= TURN) return 'ramp';
    if (linkA && !linkB && motorwayB) return 'merge';
    const fork = this.fork(a, b);
    if (fork) return fork;
    const renamed = plainStreet(this.nameOf(a)) !== plainStreet(this.nameOf(b));
    if (size > 170) return 'u-turn';
    if (size > 125) return angle < 0 ? 'sharp left' : 'sharp right';
    if (size > TURN) return angle < 0 ? 'left' : 'right';
    if (size > 20 && (renamed || linkA || linkB)) return angle < 0 ? 'slight left' : 'slight right';
    // The same highway under another name is no news.
    const number = this.numbers(b), keeps = this.numbers(a).some((n) => number.includes(n));
    if (renamed && !keeps && !linkA && !linkB && (wasFast ? classOf(b) > RoadClass.trunk : this.roads.label(a)[0] !== '') && this.roads.label(b)[0]) return 'straight';
    return null;
  }

  /**
   * The nearest place on a road to a point, optionally preferring a road by name. `heading` is the direction of travel, if moving.
   * `front`: rather not the road behind a building. Null if there is none within about 10 km.
   */
  snap(lon: number, lat: number, street?: string, heading?: number, front = false): Snap | null {
    const { roads } = this, x = cellColumn(lon), y = cellRow(lat);
    const wanted = street ? plainStreet(street) : '';
    // The closest of all, and when after the front, those not at the rear: small lanes and streets.
    const none = { score: Infinity, s: null as Snap | null }, near = { all: none, lane: none, street: none };
    let rear = false;
    const look = (cx: number, cy: number) => {
      const c = (cy % 10) * 10 + (cx % 10);
      for (const tile of roads.tilesAt(tileOfCell(cx, cy))) for (let k = 0; k < LAYERS.length; k++) {
        const l = tile.layer(k);
        if (!l) continue;
        const { cellStart, cellRoads } = l.cold;
        for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
          const e = { l: l.layerOf(cellRoads[i]), i: cellRoads[i] % ROOM }, s = this.nearestOn(e, lon, lat);
          const named = wanted !== '' && s.meters < 200 && plainStreet(roads.label(e)[0]) === wanted;
          // Not the opposite side of a divided road, nor a street being crossed.
          const wrong = heading === undefined ? 0 : this.astray(s, heading) > TURN ? 40 : 0;
          const score = named ? s.meters - 1000 : s.meters + wrong, found = { score, s }, behind = (e.l.flags[e.i] & Flag.rear) !== 0;
          if (score < near.all.score) { near.all = found; rear = behind; }
          if (behind) continue;
          const kind = e.l.roadClass[e.i] === RoadClass.service ? 'lane' : 'street';
          if (score < near[kind].score) near[kind] = found;
        }
      }
    };
    // Rings of cells outwards. After ring r, everything within r cells has been seen.
    const width = CELL * 111320 * Math.cos((lat * Math.PI) / 180);
    for (let r = 0; r <= 11; r++) {
      for (let d = -r; d <= r; d++) {
        look(x + d, y - r);
        if (r > 0) look(x + d, y + r);
        if (Math.abs(d) < r) { look(x - r, y + d); look(x + r, y + d); }
      }
      if (r > 0 && near.all.score + (front && rear ? FRONT.lane : 0) <= r * width) break;
    }
    for (const kind of ['lane', 'street'] as const) if (front && rear && near[kind].score < near.all.score + FRONT[kind]) return near[kind].s;
    return near.all.s;
  }

  /** How far, in degrees, a direction of travel is from that of the road, whichever way it can be driven. */
  private astray(s: Snap, heading: number): number {
    const size = Math.abs(turnAngle(heading, s.bearing!));
    return this.isTwoWay(s.edge) ? Math.min(size, 180 - size) : size;
  }
  /** The edge being driven along at a spot, given the direction of travel. */
  facing(s: Snap, heading: number): number | undefined {
    if (Math.abs(turnAngle(heading, s.bearing!)) <= 90) return s.edge;
    const back = this.roads.reverse(this.roads.spot(s.edge));
    return back ? back.l.first + back.i : undefined;
  }
  private isTwoWay(e: number): boolean { const { l, i } = this.roads.spot(e); return l.back[i] > 0; }

  /** The point of an edge closest to a spot. */
  private nearestOn(road: Spot, lon: number, lat: number): Snap {
    const edge = road.l.first + road.i, node = this.roads.start(road), { geomStart, geomCount, geomLon, geomLat } = road.l.cold;
    // Meters per unit of the stored shape.
    const kx = (Math.cos((lat * Math.PI) / 180) * 111320) / E6, ky = 110540 / E6;
    // Distance from the spot to each point in turn.
    let ax = (Math.round(node.l.nodeLon[node.i] / 10) - lon * E6) * kx, ay = (Math.round(node.l.nodeLat[node.i] / 10) - lat * E6) * ky;
    let walked = 0, hit = 0, meters = Infinity, hx = 0, hy = 0, bearing = this.leaving(road);
    for (let i = geomStart[road.i], end = i + geomCount[road.i]; i < end; i++) {
      const dx = geomLon[i] * kx, dy = geomLat[i] * ky;
      const len = Math.hypot(dx, dy);
      const t = len > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0;
      const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(x, y);
      if (d < meters) { meters = d; hit = walked + t * len; hx = x; hy = y; if (len > 0) bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360; }
      walked += len;
      ax += dx; ay += dy;
    }
    return { edge, along: walked > 0 ? hit / walked : 0, lon: lon + hx / kx / E6, lat: lat + hy / ky / E6, meters, bearing };
  }
}

/** How much further away, in meters, the front of a place may be than its rear: a lane by the parking lot, or a street. */
const FRONT = { lane: 25, street: 10 };
/** How far two branches of a freeway are followed to see whether one is above the other, and how close together they have to be, in meters. */
const DECK = 2500, STACKED = 30;
/** Branches of a freeway that have not come together again after this many meters are different ways to go. */
const REJOINS = 15000;
const DECK_SIGN = /\b(upper|lower) (?:level|deck)\b/i;
/** A lot longer than this, in meters, such as a private neighborhood, is not reached by entering it. */
const LOT = 400, STUB = 100;
interface Begin { at: number; meters: number; seconds: number }
/** How close to the end side streets are of interest, in meters. */
const CLOSE = 300;
/** How much a route turns around one of its points, from 35 m before it to 35 m after. */
function bendAt(points: [number, number][], at: number): number {
  const away = (step: 1 | -1) => {
    let i = at, meters = 0;
    for (; points[i + step] && meters < 35; i += step) meters += metersBetween(...points[i], ...points[i + step]);
    return i;
  };
  const a = away(-1), b = away(1);
  if (a === at || b === at) return 0;
  return turnAngle(bearing(...points[a], ...points[Math.min(a + 1, at)]), bearing(...points[Math.max(b - 1, at)], ...points[b]));
}
/**
 * Which way a roundabout is left that a route enters at one of its points and leaves at another, from the roads 40 m before and after it,
 * as they bend close to it. Looks no further than `first` and `last`.
 */
function wayThrough(points: [number, number][], enters: number, leaves: number, first: number, last: number): number | null {
  const away = (from: number, step: 1 | -1, end: number) => {
    let i = from, meters = 0;
    for (; i !== end && meters < 40; i += step) meters += metersBetween(...points[i], ...points[i + step]);
    return meters > 3 ? points[i] : null;
  };
  const from = away(enters, -1, first), to = away(leaves, 1, last);
  if (!from || !to) return null;
  const turn = turnAngle(bearing(...from, ...points[enters]), bearing(...points[leaves], ...to));
  if (Math.abs(turn) < 120) return turn;
  // Turning back and leaving at once look the same from there. How far the circle was followed tells them apart.
  let around = 0, came: number | null = null;
  for (let i = enters; i < leaves; i++) {
    if (metersBetween(...points[i], ...points[i + 1]) < 0.5) continue;
    const goes = bearing(...points[i], ...points[i + 1]);
    if (came !== null) around -= turnAngle(came, goes);
    came = goes;
  }
  return around > 180 ? (turn > 0 ? turn - 360 : turn) : turn < 0 ? turn + 360 : turn;
}
const isLink = ({ l, i }: Spot) => (l.flags[i] & Flag.link) !== 0;
const classOf = ({ l, i }: Spot) => l.roadClass[i];
/** Where the connector that starts at path[i] ends, and how long it is. */
function connector(path: Spot[], i: number): { end: number; meters: number } {
  let end = i, meters = 0;
  for (; end < path.length && isLink(path[end]); end++) meters += path[end].l.meters[path[end].i];
  return { end, meters };
}

/** The lane markings that suit a turn. If no lane has the first ones, the next ones count. */
function laneWays(kind: Step['kind'], angle: number): string[][] {
  const slightly = angle < 0 ? ['slight_left', 'left'] : ['slight_right', 'right'];
  if (kind === 'u-turn') return [['reverse'], ['left']];
  if (kind === 'turnaround') return [['reverse'], slightly];
  if (kind === 'roundabout') return Math.abs(angle) > 150 ? [['reverse'], ['left']] : Math.abs(angle) < 45 ? [['through']] : [slightly];
  if (kind.startsWith('keep')) return [kind === 'keep left' ? ['slight_left', 'left'] : ['slight_right', 'right']];
  if (kind === 'exit' || kind === 'ramp' || kind.startsWith('slight')) return [slightly];
  if (kind.endsWith('left')) return [['left', 'sharp_left']];
  if (kind.endsWith('right')) return [['right', 'sharp_right']];
  return [['through']];
}

/** The part of a line between two fractions of its length. */
function slice(pts: [number, number][], lo: number, hi: number): [number, number][] {
  if (lo <= 0 && hi >= 1) return pts;
  const len = pts.slice(1).map((p, i) => metersBetween(pts[i][0], pts[i][1], p[0], p[1]));
  const total = len.reduce((x, y) => x + y, 0);
  let walked = 0;
  return pts.filter((_, i) => {
    if (i > 0) walked += len[i - 1];
    return walked >= lo * total && walked <= hi * total;
  });
}

/** Binary heap of edge numbers, smallest key first. */
class Heap {
  private keys: number[] = [];
  private items: number[] = [];
  get size() { return this.items.length; }
  topKey() { return this.keys[0]; }
  push(item: number, key: number) {
    const { keys, items } = this;
    let i = items.length;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p]; items[i] = items[p]; i = p;
    }
    keys[i] = key; items[i] = item;
  }
  pop(): number {
    const { keys, items } = this;
    const top = items[0], key = keys.pop()!, item = items.pop()!;
    const n = items.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c]; items[i] = items[c]; i = c;
      }
      keys[i] = key; items[i] = item;
    }
    return top;
  }
}
