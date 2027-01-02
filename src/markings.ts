/** What is painted on the roads: lanes, and the arrows on them. Made from the installed maps, in tiles like those of the background. */
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { type Spot, bend, joined, settle } from './curve.ts';
import { Flag, type Note, RoadClass } from './graph.ts';
import { LAYERS, type Layer, ROOM, type Roads, type Spot as Road, cellColumn, cellRow, tileOfCell } from './roads.ts';
import type { TileId } from './traffic-tile.ts';

const EXTENT = 8192, RAD = Math.PI / 180, AROUND = 40075016.7;
/** Lines are cut off this far outside of a tile, in its units, where their ends cannot be seen. */
const MARGIN = 400;
/** Roads this far outside of a tile still matter for what is in it, in degrees. */
const NEAR = 0.0015;
/**
 * A street keeps its width where a lane for turning is added, and the others get narrower. So a piece of it is as wide as those within
 * `SIGHT` meters. Longer ones than `PIECE` are not: they may well get wider somewhere. Lanes are not wider than `WIDEST`.
 */
const SIGHT = 150, PIECE = 300, WIDEST = 4.2;
/** Over this many meters, lanes move to where those of the next piece are. */
const MOVE = 18;
/** A freeway may begin this far away, in degrees, where its part of the map is another one. */
const LONG = 0.03;
/** Within this many meters, a street is at a freeway. */
const FREEWAY = 100;

/** The lanes of a road, from the left. `mid` are those for turning left from both directions. */
export interface Lanes { back: number; mid: number; on: number }
/**
 * The lanes on a road, by what is known about each direction. Where only the total is, both directions have that: then `2` may mean two
 * or four. Which one is meant depends on the kind of road, and was counted in OpenStreetMap. Null if it is not known well enough.
 */
export function lanesOf(roadClass: number, there: Note | null, back: Note | null | undefined): Lanes | null {
  const own = there?.facts?.['lanes:own'], other = back?.facts?.['lanes:own'], total = Number(there?.facts?.lanes);
  // Newer maps tell. 0 means that only the total is known, and that it is odd.
  if (own !== undefined && (back === undefined || other !== undefined)) {
    if (own === '0' || other === '0') return total === 5 || total === 7 ? { back: (total - 1) / 2, mid: 1, on: (total - 1) / 2 } : null;
    const lanes = { back: Number(other ?? 0), mid: back !== undefined && (there?.facts?.['lanes:both_ways'] || there?.facts?.['turn:lanes:both_ways']) ? 1 : 0, on: Number(own) };
    return lanes.on <= 12 && lanes.back <= 12 ? lanes : null;
  }
  const n = total, mid = there?.facts?.['lanes:both_ways'] || there?.facts?.['turn:lanes:both_ways'] ? 1 : 0;
  if (!Number.isInteger(n) || n < 1 || n > 12) return null;
  if (back === undefined) return { back: 0, mid: 0, on: n };
  const m = Number(back?.facts?.lanes);
  if (!Number.isInteger(m) || m < 1 || m > 12) return null;
  const listed = there?.lanes?.length === n || back?.lanes?.length === n, large = roadClass <= RoadClass.primary;
  if (n !== m || mid || listed || (large && n < 4)) return { back: m, mid, on: n };
  if (n === 1) return roadClass <= RoadClass.tertiary ? { back: 1, mid, on: 1 } : null;
  if (n % 2 === 0) return { back: n / 2, mid: 0, on: n / 2 };
  return n === 5 || n === 7 ? { back: (n - 1) / 2, mid: 1, on: (n - 1) / 2 } : null;
}
/** How wide a lane is, in meters. */
const laneWidth = (roadClass: number) => (roadClass <= RoadClass.trunk ? 3.6 : 3.3);
/** How wide roads are of which the lanes are not known. */
const PLAIN = [11, 11, 9, 9, 9, 8, 9, 7, 4];
/** What is beside the lanes, on one side: a lane for bikes, the space between it and the cars, and parked cars. In meters. `shared`: bikes go in the lane of the cars. */
export interface Beside { shared: boolean; bike: number; space: number; parked: number; how: string }
const BIKE = 1.6, SPACE = 0.7, PARKED: Record<string, number> = { parallel: 2.3, diagonal: 4.8, perpendicular: 5.2 };
function besideOf(facts: Record<string, string> | undefined, end = ''): Beside {
  const bike = facts?.[`bike${end}`], how = facts?.[`parking${end}`] ?? '';
  return { shared: bike === 'shared', bike: bike && bike !== 'shared' ? BIKE : 0, space: bike === 'buffer' ? SPACE : 0, parked: PARKED[how] ?? 0, how };
}
/** How wide a road is with so many lanes: freeways have more room beside them. */
const paved = (count: number, lane: number, roadClass: number, flags: number) => count * lane + (roadClass <= RoadClass.trunk && !(flags & Flag.link) ? 3 : 1.2);
const across = (b: Beside) => b.bike + b.space + b.parked;
/** What is painted across a road, and how far along it. */
export interface Across { look: string; at: number }
/** `long` is how long the road is. What is only on the way back is counted from the other end. */
export function acrossOn(there: Note | null, back: Note | null | undefined, long: number): Across[] {
  const found: Across[] = [];
  for (const [things, turned] of [[there?.things, false], [back?.things, true]] as const) for (const [thing, places] of Object.entries(things ?? {})) {
    // The direction people walk there may follow. It is not used: crossings are drawn straight across.
    const look = /^crossing:(zebra|ladder|lines)(?::\d+)?$/.exec(thing)?.[1] ?? (/^(hump|bump|table|cushion)$/.test(thing) ? 'hump' : undefined);
    if (look) for (const p of places) { const at = turned ? long - p : p; if (!found.some((f) => f.look === look && Math.abs(f.at - at) < 1.5)) found.push({ look, at }); }
  }
  return found;
}

interface Line {
  road: Road; roadClass: number; flags: number; there: Note | null; back: Note | null | undefined; lanes: Lanes | null;
  /** What the lanes are for, each direction from its own left, without the one in the middle. */
  uses: [on: string[] | undefined, back: string[] | undefined]; shared: boolean;
  /** In meters. */
  lane: number; wide: number;
  /** Beside the lanes, on the left and the right. */
  left: Beside; right: Beside;
  points: Spot[]; level: number; first: End; last: End;
  /** Where the road was mapped, and how far its lanes are moved to the right of that to meet others, in meters. `points` is both together. */
  base: Spot[]; slide: (way: number) => number;
}
interface End { line: Line; at: number; lit: boolean; /** The point before the end, so where the road leads from there. */ next: Spot; place: Spot; with?: End; /** How far the lanes move to the right to meet those of the next road, and where the edges of both are then, in meters. */ shift: number; edges?: [left: number, right: number]; /** How far each line between the lanes, from the left, goes to the right to meet those of the next road. */ to?: number[] }
const wayFrom = (e: End): Spot => { const x = e.next[0] - e.place[0], y = e.next[1] - e.place[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };

/** A line moved to its right by `by`, which may differ from point to point. `before` and `after` are where it goes on, so that it fits to the next one. */
function beside(points: Spot[], by: number | ((k: number) => number), before?: Spot, after?: Spot): Spot[] {
  return points.map((p, i) => {
    const a = points[i - 1] ?? before, c = points[i + 1] ?? after;
    const u = a ? [p[0] - a[0], p[1] - a[1]] : [c![0] - p[0], c![1] - p[1]], v = c ? [c[0] - p[0], c[1] - p[1]] : u;
    const ul = Math.hypot(u[0], u[1]) || 1, vl = Math.hypot(v[0], v[1]) || 1, x = u[0] / ul + v[0] / vl, y = u[1] / ul + v[1] / vl, l = Math.hypot(x, y) || 1;
    // Further out at a corner, but not without end.
    const more = Math.min(1.5, 2 / l) * (typeof by === 'number' ? by : by(i));
    return [p[0] - (y / l) * more, p[1] + (x / l) * more];
  });
}
/** Where a line is after some way, and which way it goes there. */
function along(points: Spot[], way: number): { at: Spot; x: number; y: number } {
  for (let i = 1; ; i++) {
    const [a, b] = [points[i - 1], points[i]], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (way <= l || i === points.length - 1) { const t = l ? way / l : 0; return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], x: (b[0] - a[0]) / (l || 1), y: (b[1] - a[1]) / (l || 1) }; }
    way -= l;
  }
}
/** How far a point is from a straight piece. */
function away(p: Spot, a: Spot, b: Spot): number {
  const x = b[0] - a[0], y = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)));
  return Math.hypot(a[0] + x * t - p[0], a[1] + y * t - p[1]);
}
const length = (points: Spot[]) => points.reduce((n, p, i) => (i === 0 ? 0 : n + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1])), 0);
/** The part of a line from one place on it to another. */
function part(points: Spot[], from: number, to: number): Spot[] {
  const made = [along(points, from).at];
  let way = 0;
  for (let i = 1; i < points.length - 1; i++) { way += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]); if (way > from && way < to) made.push(points[i]); }
  return [...made, along(points, to).at];
}

/** Freeways are not in the cells, as no trip begins on one. So they are listed here, with the box around each. */
const freeways = new WeakMap<Layer, { i: number; box: number[] }[]>();
function freewaysIn(roads: Roads, l: Layer) {
  let list = freeways.get(l);
  if (!list) {
    freeways.set(l, list = []);
    for (let i = 0; i < l.roads; i++) if (l.roadClass[i] === RoadClass.motorway) {
      const points = roads.points({ l, i }), lon = points.map((p) => p[0]), lat = points.map((p) => p[1]);
      list.push({ i, box: [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)] });
    }
  }
  return list;
}
/** The part of an area near the tile. */
function clip(ring: Spot[]): Spot[] {
  for (const k of [0, 1] as const) for (const [limit, way] of [[-MARGIN, 1], [EXTENT + MARGIN, -1]]) {
    const made: Spot[] = [];
    ring.forEach((b, i) => {
      const a = ring.at(i - 1)!, from = (a[k] - limit) * way, to = (b[k] - limit) * way;
      if (from * to < 0) { const t = from / (from - to); made.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      if (to >= 0) made.push(b);
    });
    ring = made;
  }
  return ring;
}
/** An area with its points in the order that makes it one, and not a hole in another. */
function turned(ring: Spot[]): Spot[] {
  const area = ring.reduce((n, p, i) => n + (i === 0 ? 0 : ring[i - 1][0] * p[1] - p[0] * ring[i - 1][1]), 0);
  return area < 0 ? ring.toReversed() : ring;
}

const sizeOf = (l: Lanes) => l.back + l.mid + l.on;
/** Where the lanes of a road begin, from its middle, in meters. */
const beginOf = ({ lanes, lane, left, right }: Line) => (across(left) - across(right) - (lanes ? lanes.back + lanes.mid + lanes.on : 0) * lane) / 2;

export function markingTile(roads: Roads, [z, x, y]: TileId): Uint8Array {
  const n = 2 ** z, lonOf = (px: number) => (px / n) * 360 - 180, latOf = (py: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) / RAD;
  const west = lonOf(x) - NEAR, east = lonOf(x + 1) + NEAR, north = latOf(y) + NEAR, south = latOf(y + 1) - NEAR;
  const meter = (EXTENT * n) / (AROUND * Math.cos(latOf(y + 0.5) * RAD)), onTile = ([lon, lat]: [number, number]): Spot => [
    ((lon + 180) / 360 * n - x) * EXTENT, ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2 * n - y) * EXTENT,
  ];

  // The roads around here, each once, in one of its directions.
  const seen = new Set<number>(), lines: Line[] = [], ends = new Map<number, End[]>();
  const add = (road: Road, main = false) => {
    const { l, i } = road, number = l.first + i;
    if (seen.has(number) || (main && l.roadClass[i] > RoadClass.tertiary)) return;
    const other = roads.reverse(road);
    seen.add(number);
    if (other) seen.add(other.l.first + other.i);
    const roadClass = l.roadClass[i], flags = l.flags[i], there = roads.note(road), facts = there?.facts;
    if (facts?.tunnel) return;
    const points = roads.points(road).map(onTile).filter((p, k, all) => k === 0 || p[0] !== all[k - 1][0] || p[1] !== all[k - 1][1]);
    if (points.length < 2) return;
    const back = other ? roads.note(other) : undefined, lanes = roadClass === RoadClass.service ? null : lanesOf(roadClass, there, back), lane = laneWidth(roadClass);
    const count = lanes ? lanes.back + lanes.mid + lanes.on : 0;
    const right = besideOf(facts), left = other ? besideOf(back?.facts) : besideOf(facts, ':left'), more = across(left) + across(right);
    let wide = lanes ? paved(count, lane, roadClass, flags) + more : flags & Flag.link ? 5.5 : Math.max(PLAIN[roadClass], more ? 6.6 + more : 0);
    // Along most smaller streets cars are parked, whether or not anyone wrote it down.
    if (roadClass >= RoadClass.residential && other) wide = Math.max(wide, PLAIN[roadClass]);
    const told = Number(facts?.width);
    if (lanes && told > count * 2.7 + more && told < count * 6 + more) wide = told;
    const line = { road, roadClass, flags, there, back, lanes, uses: [there?.lanes, back?.lanes], shared: false, lane, wide, left, right, points, base: points, slide: () => 0, level: facts?.bridge ? Math.max(1, Math.min(3, parseInt(facts.layer ?? '1', 10) || 1)) : 0 } as unknown as Line;
    const from = roads.start(road), to = roads.end(road), m = points.length;
    line.first = { line, at: 0, lit: from.l.lit[from.i] > 0, place: points[0], next: points[1], shift: 0 };
    line.last = { line, at: 1, lit: to.l.lit[to.i] > 0, place: points[m - 1], next: points[m - 2], shift: 0 };
    for (const [end, node] of [[line.first, from], [line.last, to]] as const) { const at = node.l.first + node.i, list = ends.get(at); if (list) list.push(end); else ends.set(at, [end]); }
    lines.push(line);
  };
  // Further away only the larger ones, for how wide the street is here.
  const deg = (SIGHT + PIECE) / 111195, wider = deg / Math.cos(latOf(y + 0.5) * RAD);
  const near = [cellColumn(west), cellColumn(east), cellRow(south), cellRow(north)], box = [cellColumn(lonOf(x) - wider), cellColumn(lonOf(x + 1) + wider), cellRow(latOf(y + 1) - deg), cellRow(latOf(y) + deg)];
  const collect = (cx: number, cy: number, main: boolean) => {
    const c = (cy % 10) * 10 + (cx % 10);
    for (const tile of roads.tilesAt(tileOfCell(cx, cy))) for (let k = 0; k < LAYERS.length; k++) {
      const l = tile.layer(k);
      if (!l) continue;
      const { cellStart, cellRoads } = l.cold;
      for (let i = cellStart[c]; i < cellStart[c + 1]; i++) add({ l: l.layerOf(cellRoads[i]), i: cellRoads[i] % ROOM }, main);
    }
  };
  const isNear = (cx: number, cy: number) => cx >= near[0] && cx <= near[1] && cy >= near[2] && cy <= near[3];
  for (const main of [false, true]) for (let cx = box[0]; cx <= box[1]; cx++) for (let cy = box[2]; cy <= box[3]; cy++) if (isNear(cx, cy) !== main) collect(cx, cy, main);
  const from = [west, south].map((v) => v - LONG), to = [east, north].map((v) => v + LONG), keys = new Set<number>();
  for (let cx = cellColumn(from[0]); cx <= cellColumn(to[0]); cx++) for (let cy = cellRow(from[1]); cy <= cellRow(to[1]); cy++) keys.add(tileOfCell(cx, cy));
  for (const key of keys) for (const tile of roads.tilesAt(key)) {
    const l = tile.layer(0);
    if (l) for (const { i, box: [w, s, e, n] } of freewaysIn(roads, l)) if (w < east && e > west && s < north && n > south) add({ l, i });
  }
  // At each junction, the straightest go on in each other.
  for (const list of ends.values()) {
    const pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => { const u = wayFrom(a), v = wayFrom(b); return { a, b, same: a.line === b.line ? -1 : -(u[0] * v[0] + u[1] * v[1]) }; }));
    for (const { a, b, same } of pairs.sort((p, q) => q.same - p.same)) if (same > Math.cos(55 * RAD) && !a.with && !b.with) { a.with = b; b.with = a; }
  }

  // With a lane for turning left in both directions, it is mostly the same one. Only at freeways there tend to be two, next to each other.
  const large = lines.filter((l) => l.roadClass === RoadClass.motorway || (l.flags & Flag.frontage) !== 0);
  for (const line of lines) {
    const { lanes, uses: [on, back], points, lane } = line;
    if (!lanes || lanes.mid || !lanes.back || on?.length !== lanes.on || back?.length !== lanes.back || lanes.on + lanes.back < 3 || on[0] !== 'left' || back[0] !== 'left') continue;
    const [x, y] = along(points, length(points) / 2).at;
    if (line.level > 0 || large.some((f) => f !== line && f.points.some((p, i) => i > 0 && away([x, y], f.points[i - 1], p) < FREEWAY * meter))) continue;
    line.shared = true;
    line.lanes = { back: lanes.back - 1, mid: 1, on: lanes.on - 1 };
    line.uses = [on.slice(1), back.slice(1)];
    line.wide -= lane;
  }

  // Pieces of a road of which the lanes are not known are like the pieces before and after them. So are very short ones that differ from both.
  for (let round = 0; round < 3; round++) for (const line of lines) {
    if (line.roadClass > RoadClass.tertiary || line.flags & (Flag.roundabout | Flag.insideLight)) continue;
    const long = length(line.points) / meter, [a, b] = [line.first, line.last].map((e) => {
      const o = e.with, l = o?.line.lanes;
      if (!o || !l || o.line.roadClass !== line.roadClass || (o.line.back === undefined) !== (line.back === undefined) || (o.line.flags & Flag.link) !== (line.flags & Flag.link)) return null;
      return o.at === e.at ? { back: l.on, mid: l.mid, on: l.back } : l;
    });
    const size = sizeOf, same = a && b && a.back === b.back && a.mid === b.mid && a.on === b.on;
    const lanes = line.lanes ? (same && long < 20 ? a : null) : a && b ? (size(a) < size(b) ? a : b) : long < 60 ? a ?? b : null;
    if (!lanes || (line.lanes && size(lanes) === size(line.lanes))) continue;
    line.lanes = lanes; line.uses = [undefined, undefined]; line.shared = false;
    line.wide = paved(size(lanes), line.lane, line.roadClass, line.flags) + across(line.left) + across(line.right);
  }
  // The same width along the street, shared by its lanes.
  const own = new Map(lines.map((l) => [l, l.wide])), street = (l: Line) => l.roadClass > RoadClass.trunk && l.roadClass <= RoadClass.tertiary && !(l.flags & (Flag.link | Flag.roundabout));
  for (const line of lines) if (street(line) && length(line.points) < PIECE * meter) {
    const mine = own.get(line)!, most = mine + 1.25 * laneWidth(line.roadClass);
    for (const end of [line.first, line.last]) {
      let far = 0;
      for (let at = end.with; at && far < SIGHT; at = (at.at === 0 ? at.line.last : at.line.first).with) {
        const o = at.line, wide = own.get(o)!;
        if (o === line || o.roadClass !== line.roadClass || !street(o) || (o.back === undefined) !== (line.back === undefined) || wide > most) break;
        line.wide = Math.max(line.wide, wide);
        far += length(o.points) / meter;
      }
    }
    if (line.lanes) line.lane = Math.max(line.lane, Math.min(WIDEST, (line.wide - across(line.left) - across(line.right) - 1.2) / (line.lanes.back + line.lanes.mid + line.lanes.on)));
  }
  /** Where each line between the lanes at the end of a road is on the next road, which has fewer lanes: the lanes for turning begin there. */
  const meet = (end: End, next: End) => {
    const { line } = end, L = line.lanes!, other = next.line, turn = next.at === end.at ? -1 : 1, o = other.lanes!, O = turn > 0 ? o : { back: o.on, mid: o.mid, on: o.back }, size = O.back + O.mid + O.on;
    const start = turn > 0 ? beginOf(other) : -(beginOf(other) + size * other.lane), place = (k: number) => start + k * other.lane + turn * next.shift - end.shift;
    const only = (l: string, way: string) => l !== '' && l.split(';').every((w) => w.endsWith(way) || (way === 'left' && w === 'reverse'));
    // How many lanes only turn left, and only right, of those in one direction.
    const count = (list: string[] | undefined, n: number) => { if (list?.length !== n) return [0, 0]; let a = 0, b = 0; while (a < n && only(list[a], 'left')) a++; while (b < n - a && only(list[n - 1 - b], 'right')) b++; return [a, b]; };
    const on = count(line.uses[0], L.on), back = count(line.uses[1], L.back), mid = O.mid > 0 && !L.mid, mine = mid && (on[0] > 0 || back[0] === 0), its = mid && !mine;
    /** The lines of one direction, from the middle of the road: which one it is on the next road. */
    const lanes = (n: number, m: number, left: number) => { const added = Math.min(Math.max(0, n - m), left); return Array.from({ length: n }, (_, k) => (k + 1 <= added ? 0 : Math.min(k + 1 - added, m))); };
    const a = O.back + (its ? 1 : 0), b = mine ? O.back : O.back + O.mid;
    const to = [...lanes(L.back, a, back[0]).reverse().map((k) => a - k), a, ...(L.mid ? [b] : []), ...lanes(L.on, size - b, on[0]).map((k) => b + k)], begin = beginOf(line);
    end.to = to.map((k, i) => place(k) - (begin + i * line.lane));
  };
  // Where the lanes change, those that go on should meet: the line in the middle, or, on a one-way road, the side where nothing is added.
  for (const line of lines) for (const end of [line.first, line.last]) {
    const next = end.with;
    if (!next || end.edges || line.roadClass === RoadClass.service || next.line.roadClass === RoadClass.service) continue;
    const other = next.line, turn = next.at === end.at ? -1 : 1, L = line.lanes, O = other.lanes;
    let off = 0;
    if (L && O && (line.back === undefined) === (other.back === undefined)) {
      const mine = beginOf(line), its = beginOf(other);
      if (line.back === undefined) {
        // As wide as before, so the road itself goes straight on.
        const same = street(line) && Math.abs(line.wide - other.wide) < 0.5, more = L.on > O.on ? line : other, [uses] = more.uses, only = (l: string | undefined, way: string) => !!l && l.split(';').every((w) => w.endsWith(way));
        off = same || L.on === O.on ? 0 : only(uses?.[0], 'left') && !only(uses?.at(-1), 'right') ? mine + L.on * line.lane - (its + O.on * other.lane) : mine - its;
      } else {
        // As wide as before, so the road itself goes straight on.
        const wide = Math.abs(line.wide - other.wide) < 0.5, a = mine + L.back * line.lane, b = its + O.back * other.lane;
        // The lanes for turning may only change sides. Then the line in the middle crosses over.
        if (wide && !L.mid && !O.mid && sizeOf(L) === sizeOf(O) && Math.abs(a - turn * b) > 0.1) {
          const only = (l: Line, at: number, by: number) => Array.from({ length: sizeOf(l.lanes!) + 1 }, (_, k) => (k === at ? by : 0));
          end.to = only(line, L.back, (turn * b - a) / 2); next.to = only(other, O.back, (turn * a - b) / 2);
        }
        const lines = (l: Line, { back, mid }: Lanes, from: number) => [from + back * l.lane, from + (back + mid) * l.lane];
        if (!wide) for (const a of lines(line, L, mine)) for (const b of lines(other, O, its)) if (off === 0 || Math.abs(a - turn * b) < Math.abs(off)) off = a - turn * b || 1e-6;
      }
    }
    off = Math.max(-7, Math.min(7, off));
    // Most of the way there is on the longer one, as a short one would have to turn sharply.
    const [m, k] = [line, other].map((l) => Math.min(40, length(l.points) / meter)), share = m / (m + k || 1);
    end.shift = -off * share; next.shift = turn * off * (1 - share);
    if (L && O && (line.back === undefined) === (other.back === undefined) && sizeOf(L) !== sizeOf(O) && street(line) && street(other)) { if (sizeOf(L) > sizeOf(O)) meet(end, next); else meet(next, end); }
    // The edges of the narrower one, from the middle of each.
    const [w, o] = [line.wide / 2, other.wide / 2], [l, q] = Math.abs(w - o) < 0.1 ? [(end.shift - w + turn * next.shift - o) / 2, (end.shift + w + turn * next.shift + o) / 2] : w < o ? [end.shift - w, end.shift + w] : [turn * next.shift - o, turn * next.shift + o];
    end.edges = [l, q]; next.edges = turn > 0 ? [l, q] : [-q, -l];
  }

  const surface: unknown[] = [], blocks: unknown[] = [], edges: unknown[] = [], paint: unknown[] = [], arrows: unknown[] = [], lights: unknown[] = [];
  const inside = (p: Spot, by = 0) => p[0] >= -by && p[1] >= -by && p[0] < EXTENT + by && p[1] < EXTENT + by;
  const round = (p: Spot): Spot => [Math.round(p[0]), Math.round(p[1])];
  /** The pieces of a line near this tile. */
  const cut = (points: Spot[]) => {
    const made: Spot[][] = [];
    let last: Spot[] | null = null;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      // Clip the piece to the box.
      let s = 0, t = 1;
      for (const k of [0, 1]) {
        const d = b[k] - a[k], low = (-MARGIN - a[k]) / d, high = (EXTENT + MARGIN - a[k]) / d;
        if (d === 0) { if (a[k] < -MARGIN || a[k] > EXTENT + MARGIN) t = -1; continue; }
        s = Math.max(s, Math.min(low, high)); t = Math.min(t, Math.max(low, high));
      }
      if (s >= t) { last = null; continue; }
      const on = (k: number): Spot => round([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
      if (!last || s > 0) made.push(last = [on(s)]);
      last.push(on(t));
      if (t < 1) last = null;
    }
    return made.filter((l) => l.length > 1);
  };
  const draw = (into: unknown[], points: Spot[][], tags: Record<string, unknown>) => { const geometry = points.flatMap(cut); if (geometry.length) into.push({ type: 2, tags, geometry }); };

  /** How far before the end of a road its markings stop, in meters, for the roads it meets there. */
  const clear = (end: End): number => {
    const { line } = end, others = (ends.get(nodeOf(end)) ?? []).filter((o) => o !== end && o !== end.with && o.line.roadClass !== RoadClass.service), u = wayFrom(end);
    const stops = end.at === 1 ? line.flags & Flag.stop : ((other) => other && other.l.flags[other.i] & Flag.stop)(roads.reverse(line.road));
    let most = 0;
    for (const o of others) {
      const v = wayFrom(o), cos = u[0] * v[0] + u[1] * v[1], sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      // It goes on past small streets, and past a ramp that joins or leaves.
      const small = o.line.roadClass > RoadClass.tertiary || (o.line.flags & Flag.link) !== 0;
      if (end.with && !end.lit && !stops && small && (end.with.line.flags & Flag.link) === (line.flags & Flag.link)) continue;
      if (sin < 0.05 && cos < 0) continue;
      const far = cos > 0.8 ? (o.line.wide + line.wide) / 2 / Math.max(sin, 0.08) : (o.line.wide / 2 + (line.wide / 2) * Math.abs(cos)) / Math.max(sin, 0.4);
      // Before a light there is room for people to cross.
      most = Math.max(most, Math.min(80, far + (end.lit && cos < 0.8 ? 4.5 : 0.5)));
    }
    return most;
  };
  const nodes = new Map<End, number>();
  for (const [at, list] of ends) for (const e of list) nodes.set(e, at);
  function nodeOf(end: End) { return nodes.get(end)!; }

  // Every road sees the next one as it has settled, so that both end in the same place.
  for (const line of lines) line.points = settle(line.points, meter, line.first.with?.next, line.last.with?.next);
  for (const { first, last, points } of lines) { first.next = points[1]; last.next = points[points.length - 2]; }
  for (const line of lines) {
    const before = line.first.with?.next, after = line.last.with?.next;
    line.points = line.base = joined(bend(line.points, meter, before, after, 0.05));
    // Both roads at a joint must see the same way there, so each has a point as close to its end as `beyond` looks.
    const close = 0.5 * meter, whole = length(line.base);
    if (whole > 2.5 * close) line.base = [line.base[0], ...part(line.base, close, whole - close), line.base[line.base.length - 1]];
    const [a, b] = [line.first.shift, line.last.shift], total = length(line.points), reach = Math.min(total * 0.45, 40 * meter);
    if (Math.max(Math.abs(a), Math.abs(b)) < 0.05 || total < 0.1 * meter) continue;
    const ease = (way: number) => { const t = Math.max(0, 1 - way / reach); return t * t * (3 - 2 * t); }, steps = Math.max(1, Math.ceil(reach / (4 * meter))), near = Array.from({ length: steps }, (_, k) => (reach * k) / steps);
    line.base = [...near.map((way) => along(line.base, way).at), ...part(line.base, reach, total - reach), ...near.toReversed().map((way) => along(line.base, total - way).at)].filter((p, k, all) => k === 0 || Math.hypot(p[0] - all[k - 1][0], p[1] - all[k - 1][1]) > 0.02 * meter);
    line.slide = (way) => a * ease(way) + b * ease(total - way);
  }
  /** The next point beyond the end of a road, on the one that goes on there, as it is drawn. */
  const beyond = (end: End): Spot | undefined => {
    const next = end.with, far = next && length(next.line.base);
    return next && far ? along(next.line.base, next.at === 0 ? Math.min(far, 0.5 * meter) : Math.max(0, far - 0.5 * meter)).at : undefined;
  };
  /**
   * The line `by` meters to the right of the middle of a road, over a part of it. What is to the side is measured from where the road was
   * mapped, and not from where its lanes were moved to: on a short road those would lean, and its edges would not meet those of the next.
   */
  const aside = (line: Line, from: number, to: number, by: (way: number) => number, at: number[] = []): Spot[] => {
    const total = length(line.base), stops = [from, ...at.filter((w) => w > from && w < to), to];
    const piece = stops.slice(1).flatMap((w, k) => part(line.base, stops[k], w)).filter((p, k, all) => k === 0 || Math.hypot(p[0] - all[k - 1][0], p[1] - all[k - 1][1]) > 0.02 * meter);
    if (piece.length < 2) return [];
    let way = from;
    const ways = piece.map((p, k) => (k > 0 ? way += Math.hypot(p[0] - piece[k - 1][0], p[1] - piece[k - 1][1]) : from));
    const made = beside(piece, (k) => (line.slide(ways[k]) + by(ways[k])) * meter, from <= 0 ? beyond(line.first) : undefined, to >= total - 0.01 ? beyond(line.last) : undefined);
    // On the inside of a bend, some points come to be behind those before them. Without them the line does not fold. Both its ends stay.
    const kept = [0], back = (a: number, b: number) => (made[b][0] - made[a][0]) * (piece[b][0] - piece[a][0]) + (made[b][1] - made[a][1]) * (piece[b][1] - piece[a][1]) <= 0;
    for (let k = 1; k < made.length; k++) {
      if (k === made.length - 1) while (kept.length > 1 && back(kept[kept.length - 1], k)) kept.pop();
      else if (back(kept[kept.length - 1], k)) continue;
      kept.push(k);
    }
    return kept.map((k) => made[k]);
  };
  for (const line of lines) line.points = aside(line, 0, length(line.base), () => 0);
  /** The pieces of a line at the edge of a road that are not on another road, such as a ramp that joins there. */
  const joining = lines.filter((l) => l.roadClass <= RoadClass.trunk || l.flags & Flag.link);
  const apart = (points: Spot[], own: Line): Spot[][] => {
    const total = length(points), step = 4 * meter, made: Spot[][] = [], by = joining.filter((l) => l !== own && l.level === own.level && l !== own.first.with?.line && l !== own.last.with?.line);
    const [u, v] = [points[0], points[points.length - 1]], against = (l: Line) => { const [p, q] = [l.points[0], l.points[l.points.length - 1]]; return l.back === undefined && own.back === undefined && !(l.flags & Flag.link) && !(own.flags & Flag.link) && (q[0] - p[0]) * (v[0] - u[0]) + (q[1] - p[1]) * (v[1] - u[1]) < 0; };
    // The other side of a freeway may be drawn a little over this one, but there is a wall between them.
    const near = by.filter((l) => !against(l) && l.points.some((p, i) => i > 0 && points.some((q) => away(q, l.points[i - 1], p) < 40 * meter || away(p, points[0], points[points.length - 1]) < 40 * meter)));
    if (near.length === 0) return [points];
    let since = -1;
    for (let way = 0; way < total; way += step) {
      const { at } = along(points, Math.min(total, way + step / 2)), on = near.some((l) => l.points.some((p, i) => i > 0 && away(at, l.points[i - 1], p) < (l.wide / 2 - 0.3) * meter));
      if (!on && since < 0) since = way;
      if (on && since >= 0) { made.push(part(points, since, way)); since = -1; }
    }
    if (since >= 0) made.push(part(points, since, total));
    return made;
  };
  /** How far the lanes go on in the same way after the end of a road, in meters, up to where it does not matter any more. */
  const rest = (end: End, list: string[]): number => {
    const key = list.join('|');
    let far = 0;
    for (let at = end.with; at && far < 60 && !at.lit; at = (at.at === 0 ? at.line.last : at.line.first).with) {
      if (at.line.uses[at.at]?.join('|') !== key) break;
      far += length(at.line.points) / meter;
    }
    return far;
  };
  for (const line of lines) {
    const { points, base, lanes, level, lane, roadClass, flags } = line, total = length(base);
    if (points.length < 2 || points.every((p) => p[0] < -MARGIN) || points.every((p) => p[1] < -MARGIN) || points.every((p) => p[0] > EXTENT + MARGIN) || points.every((p) => p[1] > EXTENT + MARGIN)) continue;
    /** At each end, how much further in the left and right edges are than on the rest of the road, in meters, and over which part of it. */
    const reach = [line.first, line.last].map((end) => {
      // At a crossing, the other road is over it.
      const { edges: at, shift } = clear(end) > 4 && street(line) ? { shift: 0 } as End : end;
      const left = at ? at[0] - shift + line.wide / 2 : 0, right = at ? shift + line.wide / 2 - at[1] : 0, most = Math.max(Math.abs(left), Math.abs(right));
      return { left, right, long: most > 0.25 ? Math.min(total * 0.45, 5 * most * meter) : 0 };
    });
    const narrower = (way: number, side: 'left' | 'right') => reach.reduce((n, e, i) => n + (e.long ? e[side] * Math.max(0, 1 - (i ? total - way : way) / e.long) : 0), 0);
    if (lanes || level > 0 || across(line.left) + across(line.right) > 0 || line.first.with?.line.lanes || line.last.with?.line.lanes) {
      // Where the next road is narrower, this one gets there bit by bit.
      const [a, b] = reach, edge = (way: -1 | 1): Spot[] => {
        const by = (at: number) => way * (line.wide / 2 - narrower(at, way < 0 ? 'left' : 'right'));
        return [...(a.long ? aside(line, 0, a.long, by).slice(0, -1) : []), ...aside(line, a.long, total - b.long, by), ...(b.long ? aside(line, total - b.long, total, by).slice(1) : [])];
      };
      const left = edge(-1), right = edge(1), m = left.length - 1;
      if (m < 1 || right.length < 2) continue;
      // A little into the next one, so that no gap shows between them.
      const [f, l] = [along(base, 0), along(base, total)], longer = (list: Spot[]): Spot[] => { const [p, q] = [list[0], list[list.length - 1]], o = 0.3 * meter; return [[p[0] - f.x * o, p[1] - f.y * o], ...list, [q[0] + l.x * o, q[1] + l.y * o]]; };
      const ring = clip([...longer(left), ...longer(right).toReversed()]).map(round);
      const tags = { level, kind: roadClass === RoadClass.service ? 'service' : 'road' };
      if (ring.length > 2) surface.push({ type: 3, tags, geometry: [turned([...ring, ring[0]])] });
      draw(edges, [left, right], { level });
    }
    const long = total / meter, count = lanes ? lanes.back + lanes.mid + lanes.on : 0, { left, right } = line, reverse = line.back === undefined ? null : roads.reverse(line.road);
    // From the middle of the road to where the lanes begin.
    const core = lanes ? count * lane : line.wide - across(left) - across(right) - 1.2, begin = (across(left) - across(right) - core) / 2;
    /** A point on the road, some way along it and to its right, in meters. */
    const spot = (way: number, by: number): Spot => { const { at, x: dx, y: dy } = along(base, way * meter), off = (by + line.slide(way * meter)) * meter; return [at[0] - dy * off, at[1] + dx * off]; };
    const block = (corners: Spot[]) => { if (corners.some((p) => inside(p, MARGIN / 2))) blocks.push({ type: 3, tags: { level }, geometry: [turned([...corners, corners[0]].map(round))] }); };
    /** A stripe across the road, `thick` meters along it. */
    const stripe = (way: number, from: number, to: number, thick: number) => block([spot(way - thick / 2, from), spot(way - thick / 2, to), spot(way + thick / 2, to), spot(way + thick / 2, from)]);
    const crossed = acrossOn(line.there, line.back, long), out = line.wide / 2 - 0.4;
    for (const { look, at } of crossed) {
      const place = Math.max(0.01, Math.min(long - 0.01, at));
      if (look === 'zebra' || look === 'ladder') for (let by = -out + 0.3; by <= out - 0.3; by += 1.2) block([spot(place - 1.5, by - 0.3), spot(place - 1.5, by + 0.3), spot(place + 1.5, by + 0.3), spot(place + 1.5, by - 0.3)]);
      if (look !== 'zebra') for (const end of [-1, 1]) stripe(place + end * (look === 'hump' ? 0.8 : 1.5), -out, out, 0.3);
    }
    if (flags & (Flag.insideLight | Flag.roundabout)) continue;
    // Everything else ends before the roads this one meets, and before a crossing there.
    const near = (way: number) => crossed.filter((c) => c.look !== 'hump' && Math.abs(way - c.at) < Math.min(35, long / 2)).reduce<number | null>((best, c) => (best === null || Math.abs(way - c.at) < Math.abs(way - best) ? c.at : best), null);
    const first = near(0), final = near(long), from = first === null ? clear(line.first) : first + 3.2, to = final === null ? long - clear(line.last) : final - 3.2;
    if (to - from < 4) continue;
    const small = roadClass >= RoadClass.service, half = lanes ? begin + lanes.back * lane : 0;
    // Where to stop: for those who come to the end, on the right, and for the others at the beginning, on the left.
    const room = to - from > 8;
    if (!small && room && (line.last.lit || flags & Flag.stop)) stripe(to + 0.4, half + (lanes ? lanes.mid * lane : 0) + 0.2, begin + core + across(right) - right.parked, 0.5);
    if (!small && room && reverse && (line.first.lit || reverse.l.flags[reverse.i] & Flag.stop)) stripe(from - 0.4, begin - across(left) + left.parked, half - 0.2, 0.5);
    /** A picture for bikes, where it is painted again and again. */
    const bikes = (icon: string, way: number, by: number, back: boolean) => {
      const { x: dx, y: dy } = along(base, way * meter), p = spot(way, by);
      if (inside(p)) arrows.push({ type: 1, tags: { level, icon, turn: Math.round((Math.atan2(dx, -dy) / RAD + (back ? 180 : 0) + 360) % 360) }, geometry: [round(p)] });
    };
    // In the middle of the outer lane, also on streets without lines, but not among the arrows before a crossing. If a one-way street only says that it is shared, that is once.
    for (const [b, way] of [[left, -1], [right, 1]] as const) {
      if (!b.shared || (way < 0 && !reverse && right.shared)) continue;
      const back = way < 0 && reverse !== null, room = lanes ? lane : Math.min(3.6, core / (reverse ? 2 : 1)), by = (way < 0 ? begin : begin + core) - (way * room) / 2;
      for (let far = 12; far < to - from - (line.uses[back ? 1 : 0] ? 65 : 6); far += 75) bikes('lane-shared', back ? to - far : from + far, by, back);
    }
    if (line.there?.facts?.lane_markings === 'no') continue;
    /** How far the lines between lanes go to the side at each end, over how many meters. Not at a crossing: all lanes go up to it. */
    const moves = [line.first, line.last].map((e) => ({ to: clear(e) > 4 ? undefined : e.to, last: e.at === 1 })).filter((m) => m.to), over = Math.min(MOVE, moves.length > 1 ? long / 2 : long);
    const stops = moves.flatMap(({ last }) => Array.from({ length: 9 }, (_, k) => (last ? long - (over * (9 - k)) / 9 : (over * (k + 1)) / 9) * meter));
    /** Where the line on the right of the first `k` lanes is, some way along the road. */
    const side = (k: number) => (way: number) => begin + k * lane + moves.reduce((n, { to, last }) => { const t = Math.max(0, 1 - (last ? long - way : way) / over); return n + to![k] * t * t * (3 - 2 * t); }, 0);
    /** How wide a lane is there. */
    const roomOf = (k: number, way: number) => side(k + 1)(way) - side(k)(way);
    /** The part of a line along the road where the road is wide enough for it, and the lanes on both sides of it, if it is between two. */
    const shifted = (by: number | ((way: number) => number), k?: number) => {
      const place = typeof by === 'number' ? () => by : by;
      const fits = (way: number) => Math.abs(place(way)) <= line.wide / 2 - narrower(way * meter, place(way) < 0 ? 'left' : 'right') + 0.1 && (k === undefined || Math.min(roomOf(k - 1, way), roomOf(k, way)) > 2);
      let [a, b] = [from, to];
      while (a < b && !fits(a)) a++;
      while (b > a && !fits(b)) b--;
      return aside(line, a * meter, Math.max(a + 0.1, b) * meter, (way) => place(way / meter), typeof by === 'number' ? [] : stops);
    };
    type By = Parameters<typeof shifted>[0];
    const solid = (by: By, color: string, k?: number) => draw(paint, [shifted(by, k)], { level, color });
    const dashes = (by: By, color: string, k?: number) => {
      // Ten feet long and thirty apart, as nearly everywhere in the country.
      const whole = shifted(by, k), total = length(whole) / meter, [dash, gap] = [3, 9.2], parts = Math.max(1, Math.round((total + gap) / (dash + gap))), step = total / parts;
      draw(paint, Array.from({ length: parts }, (_, k) => part(whole, (k * step + (step - dash) / 2) * meter, (k * step + (step + dash) / 2) * meter)), { level, color });
    };
    for (const [b, way, edge] of [[left, -1, begin], [right, 1, begin + core]] as const) {
      if (b.bike || b.parked) solid(edge, 'white');
      if (b.space) solid(edge + way * b.space, 'white');
      const bike = edge + way * (b.space + b.bike / 2), kerb = edge + way * (b.space + b.bike);
      if (b.bike && b.parked) solid(kerb, 'white');
      if (b.bike) for (let k = from + 12; k < to - 6; k += 70) bikes('lane-bike', k, bike, way < 0 && reverse !== null);
      if (b.parked > 3) {
        // Cars leave these backwards, so they lean the way the traffic goes.
        const lean = b.how === 'diagonal' ? (way < 0 && line.back !== undefined ? -0.6 : 0.6) * b.parked : 0, stalls: Spot[][] = [];
        for (let k = from + 3; k < to - 3 - Math.abs(lean); k += b.how === 'diagonal' ? 3.2 : 2.7) stalls.push([spot(k, kerb), spot(k + lean, kerb + way * b.parked)]);
        draw(paint, stalls, { level, color: 'white' });
      }
    }
    if (!lanes) continue;
    const { back, mid, on } = lanes;
    if (roadClass <= RoadClass.trunk && !back) for (const [by, color] of [[begin, 'yellow'], [begin + count * lane, 'white']] as const) draw(paint, apart(shifted(by), line), { level, color });
    // Small streets have no line in the middle, unless they were painted for bikes.
    if (roadClass >= RoadClass.residential && count === 2 && back === 1 && !left.bike && !right.bike) continue;
    const turning = (list: string[] | undefined, size: number) => (list?.length === size ? list.map((l) => l !== '' && !/none|through|merge/.test(l)) : Array.from({ length: size }, () => false));
    // From the left. The lanes of the other direction are listed from their own left.
    const turns = [...turning(line.uses[1], back).reverse(), ...Array.from({ length: mid }, () => false), ...turning(line.uses[0], on)];
    for (let k = 1; k < count; k++) {
      if (k === back || (mid && k === back + mid)) solid(side(k), 'yellow');
      else if (turns[k - 1] !== turns[k]) solid(side(k), 'white', k);
      else dashes(side(k), 'white', k);
      // Around a lane for turning from both directions the lines are broken on the inside: one may cross them to get there.
      if (mid && (k === back || k === back + mid)) dashes((way) => side(k)(way) + (k === back ? 0.35 : -0.35), 'yellow');
    }
    /** An arrow on lane `k`, `way` meters along the road, if the lane is as wide as it there. */
    const arrow = (icon: string, k: number, way: number, reverse: boolean) => {
      if (roomOf(k, way) < 2.5) return;
      const { x: dx, y: dy } = along(base, way * meter), p = spot(way, (side(k)(way) + side(k + 1)(way)) / 2);
      if (inside(p)) arrows.push({ type: 1, tags: { level, icon: `lane-${icon}`, turn: Math.round((Math.atan2(dx, -dy) / RAD + (reverse ? 180 : 0) + 360) % 360) }, geometry: [round(p)] });
    };
    for (const [list, size, reverse] of [[line.uses[0], on, false], [line.uses[1], back, true]] as const) {
      // On a freeway they say where the lane leads, and are mostly on the signs only.
      if (!list || list.length !== size || to - from < 12 || (roadClass === RoadClass.motorway && !(flags & Flag.link))) continue;
      list.forEach((l, k) => {
        const icon = arrowOf(l);
        if (!icon) return;
        const own = reverse ? back - k - 1 : back + mid + k;
        // Three at most, on the way to where the lanes are used.
        const later = rest(reverse ? line.first : line.last, list);
        for (const d of [7, 32, 57]) if (d >= later && d - later < Math.max(7.1, to - from - 5)) arrow(icon, own, reverse ? from + Math.max(d - later, 5) : to - Math.max(d - later, 5), reverse);
      });
    }
    if (line.shared) { arrow('left', back, Math.max((from + to) / 2, to - 6), false); arrow('left', back, Math.min((from + to) / 2, from + 6), true); } else if (mid && to - from > 25) for (let k = 0, n = Math.max(1, Math.round((to - from) / 100)), step = (to - from) / n; k < n; k++) {
      const way = from + (k + 0.5) * step;
      arrow('left', back, way + 4, true);
      arrow('left', back, way - 4, false);
    }
  }
  // One light for each crossing, though every road has its own.
  const spots = [...ends.values()].filter((list) => list[0].lit).map((list) => list[0].place), taken = new Set<Spot>();
  for (const p of spots) {
    if (taken.has(p)) continue;
    const group = [p];
    taken.add(p);
    for (const g of group) for (const q of spots) if (!taken.has(q) && Math.hypot(q[0] - g[0], q[1] - g[1]) < 32 * meter) { taken.add(q); group.push(q); }
    const middle: Spot = [group.reduce((s, q) => s + q[0], 0) / group.length, group.reduce((s, q) => s + q[1], 0) / group.length];
    if (inside(middle)) lights.push({ type: 1, tags: {}, geometry: [round(middle)] });
  }
  return fromGeojsonVt({ surface: { features: surface }, edges: { features: edges }, blocks: { features: blocks }, paint: { features: paint }, arrows: { features: arrows }, lights: { features: lights } } as never, { version: 2, extent: EXTENT });
}
/** The arrow for a lane, by the ways it goes, such as "left;through". Null if it has none. */
export function arrowOf(lane: string): string | null {
  const ways = lane.split(';').map((w) => w.replace(/^slight_|^sharp_/, '')).filter((w) => ['left', 'through', 'right', 'reverse'].includes(w));
  return ways.length ? [...new Set(ways)].sort().join('-') : null;
}
