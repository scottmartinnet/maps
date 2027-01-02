import { BEARING, E7, Flag, RoadClass, bearing, metersBetween } from '../src/graph.ts';
import { closures, directions, timedBan } from './conditions.ts';
import { type Graph, derive } from './network.ts';
import { Growing, type NodeTable } from './node-table.ts';

export type Tags = Record<string, string>;
export interface OsmWay { id: number; refs: number[]; tags: Tags }
export interface OsmNode { lon: number; lat: number; tags?: Tags }
export interface OsmRelation { id: number; tags: Tags; members: { type: string; ref: number; role: string }[] }

const CLASS: Record<string, number> = {
  motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6, living_street: 7, service: 8, road: 6,
};
/** Speeds assumed where no limit is recorded, in mph, by road class. */
const DEFAULT_MPH = [65, 55, 45, 40, 35, 30, 25, 10, 12];
/** The same for classes 0 to 5 by surroundings, from open country to a city (see BUILT_UP), for maps with too few posted limits to go by. */
const USUAL_MPH = [[65, 65, 65, 65, 60, 55], [55, 55, 55, 55, 45, 45], [55, 55, 50, 45, 40, 35], [50, 50, 45, 45, 40, 35], [40, 40, 40, 40, 35, 30], [35, 35, 30, 30, 30, 25]];
/** Surroundings are told apart by how many junctions there are per hundredth of a degree square, on average over the nine around a spot. */
const BUILT_UP = [5, 10, 20, 40, 80, Infinity];
/** It takes this many miles of roads with a posted limit to go by them. */
const ENOUGH_MILES = 100;
const DEFAULT_LINK_MPH = [45, 40, 30, 30, 25];
const NO_THROUGH = new Set(['private', 'residents', 'delivery', 'military', 'customers', 'destination']);
const LOTS = new Set(['parking_aisle', 'driveway', 'drive-through']);
const UNPAVED = new Set(['unpaved', 'gravel', 'fine_gravel', 'dirt', 'ground', 'grass', 'sand', 'earth', 'compacted', 'pebblestone', 'mud']);

interface Road { roadClass: number; flags: number; forward: boolean; backward: boolean; mph: [number, number]; /** Whether a limit is posted, by direction. */ posted: [boolean, boolean]; /** When it is closed, by direction (see conditions.ts). */ shut: [string[], string[]] }

export function parseMph(v: string | undefined): number | null {
  const m = v?.match(/^(\d+(?:\.\d+)?)\s*(mph)?/);
  if (!m) return null;
  const n = m[2] ? +m[1] : +m[1] / 1.609344;
  return n >= 3 && n <= 90 ? Math.round(n) : null;
}

/** How a car may use a way, or null if it may not. */
export function classify(t: Tags): Road | null {
  const link = t.highway?.endsWith('_link') ?? false;
  const roadClass = CLASS[link ? t.highway.slice(0, -5) : t.highway];
  if (roadClass === undefined || t.area === 'yes') return null;
  const access = t.motorcar ?? t.motor_vehicle ?? t.vehicle ?? t.access;
  // A permit is for staff, such as on the Capitol grounds. Private roads stay, because people live on them.
  const barred = access === 'no' || access === 'permit', shut = closures(t, barred), hours = directions(t);
  // One that is open at certain times can stay.
  if ((barred && !(shut[0].length && shut[1].length)) || t.hov === 'designated' || t.service === 'emergency_access') return null;

  let flags = 0;
  if (link) flags |= Flag.link;
  if (t.frontage_road === 'yes' || t.side_road === 'frontage_road'
    || (roadClass < RoadClass.residential && /\b(frontage|service|svc|svrd)\b/i.test(t.name ?? ''))) flags |= Flag.frontage;
  if (t.junction === 'roundabout' || t.junction === 'circular') flags |= Flag.roundabout;
  if (t.toll === 'yes') flags |= Flag.toll;
  if ((access && NO_THROUGH.has(access)) || LOTS.has(t.service)) flags |= Flag.noThrough;
  // Permissive: a private road, such as on a campus, whose owner lets others use it.
  if (roadClass === RoadClass.service || access === 'permissive') flags |= Flag.cutThrough;
  if (UNPAVED.has(t.surface)) flags |= Flag.unpaved;

  let forward = true, backward = true;
  if (t.oneway === '-1') forward = false;
  else if (['yes', 'true', '1'].includes(t.oneway) || (t.oneway !== 'no' && (roadClass === RoadClass.motorway || flags & Flag.roundabout))) backward = false;
  else if (t.oneway === 'reversible' && !hours?.reversible) return null;

  const known = parseMph(t.maxspeed);
  const fallback = (link && DEFAULT_LINK_MPH[roadClass]) || DEFAULT_MPH[roadClass];
  const limits = [parseMph(t['maxspeed:forward']) ?? known, parseMph(t['maxspeed:backward']) ?? known];
  return {
    roadClass, flags, forward, backward, mph: [limits[0] ?? fallback, limits[1] ?? fallback], posted: [limits[0] !== null, limits[1] !== null],
    shut: [[...shut[0], ...(hours?.closed[0] ?? [])], [...shut[1], ...(hours?.closed[1] ?? [])]],
  };
}

/** What else is kept about a road. Things nearly all roads have in common are left out. */
const FACTS = ['lanes', 'change:lanes', 'hov', 'hov:lanes', 'hov:minimum', 'hov:conditional', 'hov:lanes:conditional', 'lanes:conditional',
  'maxheight', 'maxweight', 'maxweight:conditional', 'maxwidth', 'maxlength', 'maxspeed:advisory', 'maxspeed:variable', 'maxspeed:conditional',
  'surface', 'smoothness', 'lit', 'bridge', 'tunnel', 'covered', 'ford', 'toll:hov', 'toll:conditional', 'charge', 'seasonal', 'winter_service',
  'layer', 'destination', 'destination:ref', 'destination:street', 'destination:lanes', 'junction', 'junction:ref', 'placement', 'lanes:both_ways', 'turn:lanes:both_ways',
  'alt_name', 'loc_name', 'short_name', 'official_name', 'unsigned_ref', 'bridge:name', 'toll_method',
  'width', 'lane_markings', 'hazard', 'traffic_calming', 'motorroad', 'expressway', 'shoulder', 'access:conditional', 'motor_vehicle:conditional'];
const PLAIN = new Set(['no', 'none', 'default', 'below_default', 'asphalt', 'paved']);
/** By the beginning of a tag, which of those it may be about, to pass over the many tags that are not. */
const FACT_WORDS = new Set([...FACTS.map((k) => k.split(':')[0]), 'cycleway', 'parking']), FACT_PARTS = FACTS.map((k) => { const [base, when] = k.split(':conditional'); return { k, base, end: when === undefined ? '' : ':conditional' }; });
/** How many lanes go this way, without one for turning left from both directions. 0 if only the total is known, and does not tell. Null if nothing is. */
function lanesOneWay(t: Tags, back: boolean, oneWay: boolean): number | null {
  const number = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : null), all = number(t.lanes), own = number(t[`lanes:${back ? 'backward' : 'forward'}`]), other = number(t[`lanes:${back ? 'forward' : 'backward'}`]);
  if (oneWay) return own ?? all;
  if (own !== null) return own;
  if (all === null) return null;
  const mid = number(t['lanes:both_ways']) ?? (t['turn:lanes:both_ways'] ? 1 : 0), rest = all - mid - (other ?? 0);
  if (other !== null) return Math.max(0, rest);
  return rest > 0 && rest % 2 === 0 ? rest / 2 : 0;
}
/** The bike lane on one side of a road: "lane", "buffer" if a painted space is between it and the cars, or "shared" if bikes go in the lane of the cars. */
function bikeLane(t: Tags, side: string): string | null {
  const of = (end = '') => t[`cycleway:${side}${end}`] ?? t[`cycleway:both${end}`] ?? t[`cycleway${end}`];
  return of() === 'shared_lane' ? 'shared' : of() !== 'lane' ? null : (of(':buffer') ?? 'no') !== 'no' ? 'buffer' : 'lane';
}
/** How cars are parked on one side of a road: "parallel", "diagonal" or "perpendicular". */
function parking(t: Tags, side: string): string | null {
  const of = (end = '') => t[`parking:${side}${end}`] ?? t[`parking:both${end}`], how = of(':orientation') ?? 'parallel', ways = ['parallel', 'diagonal', 'perpendicular'];
  const older = t[`parking:lane:${side}`] ?? t['parking:lane:both'];
  if (['lane', 'street_side'].includes(of() ?? '')) return ways.includes(how) ? how : 'parallel';
  return of() === undefined && older && ways.includes(older) ? older : null;
}
/** What a crossing looks like, and the direction people go on it, such as "crossing:zebra:90". Null if nothing is painted. */
export function crossingAt(t: Tags): string | null {
  if (t.highway !== 'crossing' && !t.crossing && !t['crossing:markings']) return null;
  const painted = t['crossing:markings']?.split(';')[0], known = painted !== undefined || t.crossing !== undefined;
  const look = painted === undefined ? (['marked', 'zebra', 'uncontrolled', 'traffic_signals'].includes(t.crossing) ? 'zebra' : null)
    // Of those that only say there is something, most turn out to be stripes.
    : /^(zebra|yes)/.test(painted) ? 'zebra' : /^ladder/.test(painted) ? 'ladder' : /^(lines|dashes|dots|outline)/.test(painted) ? 'lines' : null;
  return known && look ? `crossing:${look}${t['crossing:way'] ? `:${t['crossing:way']}` : ''}` : null;
}
/** Tells the nodes on crossings which way people go there, and what is only known about the crossing as a whole. */
export function acrossRoads(crossings: Pick<OsmWay, 'refs' | 'tags'>[], nodes: NodeTable) {
  for (const { refs, tags } of crossings) refs.forEach((r, i) => {
    const a = nodes.get(refs[Math.max(0, i - 1)]), b = nodes.get(refs[Math.min(refs.length - 1, i + 1)]);
    if (!a || !b || (a.lon === b.lon && a.lat === b.lat)) return;
    const own = nodes.tagsOf(r) ?? {}, way = Math.round(bearing(a.lon, a.lat, b.lon, b.lat) / 5) * 5 % 180, more: Tags = { 'crossing:way': String(way) };
    for (const k of ['crossing', 'crossing:markings']) if (!own[k] && tags[k]) more[k] = tags[k];
    nodes.tag(r, { ...own, ...more });
  });
}
function factsOf(t: Tags, back: boolean, oneWay: boolean): Record<string, string> | undefined {
  const facts: Record<string, string> = {};
  let some = false;
  for (const k in t) if (FACT_WORDS.has(k.split(':', 1)[0])) { some = true; break; }
  if (!some) return undefined;
  for (const { k, base, end } of FACT_PARTS) {
    // Lists of lanes without a direction are only clear when there is one.
    const v = t[`${base}:${back ? 'backward' : 'forward'}${end}`] ?? (base.endsWith(':lanes') && !oneWay ? undefined : t[k]);
    if (v && v.length < 200 && (k === 'lit' || k === 'lane_markings' || !PLAIN.has(v))) facts[k] = v;
  }
  const own = lanesOneWay(t, back, oneWay);
  if (own !== null) facts['lanes:own'] = String(own);
  // Traffic keeps to the right. On a one-way road, the left side counts too.
  for (const [side, end] of oneWay ? [[back ? 'left' : 'right', ''], [back ? 'right' : 'left', ':left']] : [[back ? 'left' : 'right', '']]) {
    const bike = bikeLane(t, side), parked = parking(t, side);
    if (bike) facts[`bike${end}`] = bike;
    if (parked) facts[`parking${end}`] = parked;
  }
  return Object.keys(facts).length > 0 ? facts : undefined;
}
/** What a node on a road says there is, other than the signs that have their own place in the graph. */
export function thingAt(t: Tags): string | null {
  if (/level_crossing$/.test(t.railway ?? '')) return t.railway;
  if (t.highway === 'speed_camera' || t.highway === 'mini_roundabout') return t.highway;
  // Whether everyone stops or only the smaller road, and lights that are not the usual kind, such as a blinker.
  if (t.highway === 'stop' && (t.stop === 'all' || t.stop === 'minor')) return `stop:${t.stop}`;
  if (t.highway === 'traffic_signals' && t.traffic_signals && !['signal', 'traffic_lights'].includes(t.traffic_signals)) return `lights:${t.traffic_signals}`;
  if (t.traffic_calming && t.traffic_calming !== 'no') return t.traffic_calming;
  if (['toll_booth', 'gate', 'lift_gate', 'swing_gate', 'height_restrictor', 'border_control', 'cattle_grid'].includes(t.barrier)) return t.barrier;
  return t.ford && t.ford !== 'no' ? 'ford' : t.hazard ? `hazard:${t.hazard}` : null;
}

export interface BuildReport { timedBans: number; shut: number; nodes: number; edges: number; bans: number; chains: number; skippedRestrictions: number; isolated: number; lights: number }

export function buildGraph(
  ways: OsmWay[], osmNodes: NodeTable, relations: OsmRelation[], info: Graph['info'],
  /** Nodes at the state line. */
  border: ReadonlySet<number> = new Set(),
): { graph: Graph; report: BuildReport } {
  // 1. Keep the drivable ways and split them where they meet.
  const roads = ways.flatMap((w) => {
    const road = classify(w.tags);
    const refs = w.refs.every((r) => osmNodes.has(r)) ? w.refs : w.refs.filter((r) => osmNodes.has(r));
    return road && refs.length > 1 ? [{ id: w.id, tags: w.tags, refs, road }] : [];
  });
  // How often each node is used, up to 2, and its number in the graph. Both are by slot in the node table.
  const uses = new Uint8Array(osmNodes.size), nodeIndex = new Int32Array(osmNodes.size).fill(-1), nodeIds: number[] = [];
  for (const w of roads) {
    w.refs.forEach((r, i) => { const k = osmNodes.slot(r); uses[k] = i === 0 || i === w.refs.length - 1 ? 2 : Math.min(2, uses[k] + 1); });
  }
  for (const id of border) uses[osmNodes.slot(id)] = 2;
  const isVia = (m: OsmRelation['members'][number]) => m.role === 'via' && m.type === 'node' && osmNodes.has(m.ref);
  for (const r of relations) for (const m of r.members) if (isVia(m) && uses[osmNodes.slot(m.ref)]) uses[osmNodes.slot(m.ref)] = 2;
  const nodeOf = (id: number) => {
    const k = osmNodes.slot(id);
    if (nodeIndex[k] < 0) { nodeIndex[k] = nodeIds.length; nodeIds.push(id); }
    return nodeIndex[k];
  };
  const labelIndex = new Map<string, number>(), labels: Graph['labels'] = [];
  const labelOf = (name = '', ref = '') => {
    const key = `${name}\n${ref}`;
    let i = labelIndex.get(key);
    if (i === undefined) { i = labels.length; labelIndex.set(key, i); labels.push([name, ref]); }
    return i;
  };

  interface Edge {
    from: number; to: number; way: number;
    /** The way's nodes. This edge has `count` of them from `first`, driven backwards if `back`. */
    refs: number[]; first: number; back: boolean; roadClass: number; flags: number; mph: number; meters: number;
    label: number; tags: Tags; geom: number; steps: number; count: number; twin: Edge | null; id: number; mid: number; crosswalk?: boolean;
  }
  const edges: Edge[] = [], shutOf = new Map(roads.filter((w) => w.road.shut.flat().length > 0).map((w) => [w.id, w.road.shut]));
  const geomLon = new Growing(Int16Array), geomLat = new Growing(Int16Array);
  /** Adds a road's shape: whole steps from each point to the next, none longer than fits. */
  const addShape = (refs: number[]) => {
    const [[x, y], ...rest] = refs.map((r) => { const p = pos(r); return [Math.round(Math.round(p.lon * E7) / 10), Math.round(Math.round(p.lat * E7) / 10)]; });
    let lon = x, lat = y;
    for (const [tx, ty] of rest) {
      for (let parts = Math.ceil(Math.max(Math.abs(tx - lon), Math.abs(ty - lat)) / 32767) || 1; parts > 0; parts--) {
        const dx = Math.round((tx - lon) / parts), dy = Math.round((ty - lat) / parts);
        geomLon.push(dx); geomLat.push(dy);
        lon += dx; lat += dy;
      }
    }
  };
  const pos = (id: number) => osmNodes.get(id)!;
  /** Node k of an edge, in the direction of travel. */
  const refAt = (e: Edge, k: number) => e.refs[e.first + (e.back ? e.count - 1 - k : k)];

  for (const w of roads) {
    const { road } = w;
    const label = labelOf(w.tags.name, w.tags.ref?.split(';').map((r) => r.trim()).join(';'));
    for (let start = 0, i = 1; i < w.refs.length; i++) {
      if (uses[osmNodes.slot(w.refs[i])] < 2) continue;
      const refs = w.refs.slice(start, i + 1), first = start;
      start = i;
      const geom = geomLon.length;
      let meters = 0;
      for (let k = 1; k < refs.length; k++) {
        const q = pos(refs[k - 1]), p = pos(refs[k]);
        meters += metersBetween(q.lon, q.lat, p.lon, p.lat);
      }
      // A road usable only against its drawn direction is stored the way it is driven.
      addShape(road.forward ? refs : refs.toReversed());
      const steps = geomLon.length - geom;
      const make = (rev: boolean): Edge => ({
        from: nodeOf(refs[rev ? refs.length - 1 : 0]), to: nodeOf(refs[rev ? 0 : refs.length - 1]), way: w.id,
        refs: w.refs, first, back: rev, roadClass: road.roadClass,
        flags: road.flags | (rev ? Flag.geomReversed : 0) | (road.posted[rev ? 1 : 0] ? 0 : Flag.guessedSpeed), mph: road.mph[rev ? 1 : 0],
        meters: Math.max(meters, 0.1), label, tags: w.tags, geom, steps, count: refs.length, twin: null, id: -1, mid: 0,
      });
      const f = road.forward ? make(false) : null, b = road.backward ? make(true) : null;
      if (f && b) { f.twin = b; b.twin = f; }
      if (f) edges.push(f);
      if (b) edges.push(b);
      if (!f && b) b.flags &= ~Flag.geomReversed;
    }
  }
  edges.sort((a, b) => a.from - b.from);
  edges.forEach((e, i) => { e.id = i; });

  const nodeCount = nodeIds.length;
  const firstOut = new Uint32Array(nodeCount + 1), to = Uint32Array.from(edges, (e) => e.to);
  for (const e of edges) firstOut[e.from + 1]++;
  for (let i = 0; i < nodeCount; i++) firstOut[i + 1] += firstOut[i];
  const derived = derive({ firstOut, to }), { firstIn, inEdges } = derived;
  const out = (n: number) => edges.slice(firstOut[n], firstOut[n + 1]);
  const into = (n: number) => Array.from(inEdges.subarray(firstIn[n], firstIn[n + 1]), (i) => edges[i]);
  /** Whether roads really meet here, rather than one road passing through. */
  const isJunction = (n: number) => new Set([...out(n).map((e) => e.to), ...into(n).map((e) => e.from)]).size > 2;

  guessLimits(edges, nodeIds.map(pos));

  // A connector from a frontage road back to a frontage road is part of it.
  const leadsIn = new Set<number>(), leadsOut = new Set<number>();
  for (const e of edges) if (e.flags & Flag.frontage) { leadsIn.add(e.to); leadsOut.add(e.from); }
  for (const e of edges) {
    if (e.flags & Flag.link && e.roadClass !== RoadClass.motorway && leadsIn.has(e.from) && leadsOut.has(e.to)) e.flags |= Flag.frontage;
  }

  // 2. Traffic lights and stop signs. They are often drawn at the stop line, short of the junction.
  const lights = new Groups();
  const nodeSignal = new Uint32Array(nodeCount);
  for (const e of edges) {
    let walked = 0;
    let q = pos(refAt(e, 0));
    for (let k = 1; k < e.count; k++) {
      const r = refAt(e, k), p = pos(r);
      walked += metersBetween(q.lon, q.lat, p.lon, p.lat);
      q = p;
      const kind = p.tags?.highway;
      // One with a light of its own is not a place to stop for a sign.
      if (p.tags && k < e.count - 1 && e.meters - walked < 30 && p.tags.crossing !== 'traffic_signals' && crossingAt(p.tags)) e.crosswalk = true;
      if (!kind || !['traffic_signals', 'stop', 'give_way'].includes(kind)) continue;
      const left = e.meters - walked, last = k === e.count - 1;
      if (kind === 'traffic_signals' && last && isJunction(e.to)) { nodeSignal[e.to] = lights.add(r, p.lon, p.lat); continue; }
      // Which way does it face? Drawn direction if tagged, otherwise towards the nearer junction.
      const drawn = (e.flags & Flag.geomReversed) === 0;
      const facing = p.tags!['traffic_signals:direction'] ?? p.tags!.direction;
      const mine = !e.twin || facing === 'both' || (facing === 'forward' ? drawn : facing === 'backward' ? !drawn : left <= walked);
      if (!mine) continue;
      if (kind === 'traffic_signals') {
        if (left < 80 && isJunction(e.to)) nodeSignal[e.to] = lights.add(r, p.lon, p.lat);
        else e.mid++;
      } else if (last || left < 60) e.flags |= kind === 'stop' ? Flag.stop : Flag.yield;
    }
  }
  // One physical junction can be several nodes with several signals: give them one shared number.
  const lit: number[] = [];
  nodeSignal.forEach((s, n) => { if (s > 0) lit.push(n); });
  lit.forEach((n) => lights.join(nodeSignal[n], lights.add(-1 - n, pos(nodeIds[n]).lon, pos(nodeIds[n]).lat)));
  lights.joinNearby(40);
  for (const n of lit) nodeSignal[n] = lights.find(nodeSignal[n]);

  // 3. Turn restrictions.
  const byWay = new Map<number, Edge[]>();
  for (const r of relations) for (const m of r.members) if (m.type === 'way') byWay.set(m.ref, []);
  for (const e of edges) byWay.get(e.way)?.push(e);
  // Roads you cannot both reach and leave are no use as a start or destination.
  const edgeNodes = [...border].flatMap((id): Graph['border'] => { const n = nodeIndex[osmNodes.slot(id)]; return n < 0 ? [] : [[id, n]]; });
  const reach = (next: (n: number) => number[]) => {
    // What goes on in the next state is not cut off.
    const seen = new Uint8Array(nodeCount), stack = [edges.reduce((a, b) => (b.roadClass < a.roadClass ? b : a)).from, ...edgeNodes.map(([, n]) => n)];
    for (const n of stack) seen[n] = 1;
    while (stack.length > 0) for (const n of next(stack.pop()!)) if (!seen[n]) { seen[n] = 1; stack.push(n); }
    return seen;
  };
  const outward = reach((n) => out(n).map((e) => e.to)), inward = reach((n) => into(n).map((e) => e.from));
  const main = (n: number) => outward[n] === 1 && inward[n] === 1;
  const cutOff = edges.filter((e) => !main(e.from) || !main(e.to));
  if (cutOff.length < edges.length / 2) for (const e of cutOff) e.flags |= Flag.isolated;

  const bans = new Set<string>(), chains: number[][] = [], timed = new Map<string, [number, number, number]>(), rules: string[] = [], ruleIndex = new Map<string, number>();
  const ruleOf = (times: string) => { let i = ruleIndex.get(times); if (i === undefined) ruleIndex.set(times, i = rules.push(times) - 1); return i; };
  let skipped = 0;
  for (const r of relations) {
    const sometimes = timedBan(r.tags), rule = sometimes?.rule ?? r.tags['restriction:motorcar'] ?? r.tags.restriction;
    if (!rule) { skipped++; continue; }
    if (/motorcar|motor_vehicle/.test(r.tags.except ?? '')) continue;
    const role = (name: string) => r.members.filter((m) => m.role === name);
    const froms = role('from'), tos = role('to'), via = role('via');
    if (via.length === 1 && via[0].type === 'node') {
      const node = osmNodes.has(via[0].ref) ? nodeIndex[osmNodes.slot(via[0].ref)] : -1;
      if (node < 0) continue;
      const a = froms.flatMap((m) => (byWay.get(m.ref) ?? []).filter((e) => e.to === node));
      const b = new Set(tos.flatMap((m) => (byWay.get(m.ref) ?? []).filter((e) => e.from === node)));
      if (b.size === 0) continue;
      for (const x of a) for (const y of out(node)) {
        if (rule.startsWith('only_') ? !b.has(y) && y !== x.twin : b.has(y)) {
          if (sometimes) timed.set(`${x.id},${y.id},${sometimes.times}`, [x.id, y.id, ruleOf(sometimes.times)]); else bans.add(`${x.id},${y.id}`);
        }
      }
    } else if (!sometimes && via.length > 0 && via.every((m) => m.type === 'way') && rule.startsWith('no_')) {
      const order = [...via.map((m) => m.ref)], target = tos[0]?.ref;
      const walk = (path: Edge[], used: number) => {
        if (path.length > 12) return;
        for (const y of out(path[path.length - 1].to)) {
          if (y === path[path.length - 1].twin) continue;
          if (y.way === target && used > 0) chains.push([...path, y].map((e) => e.id));
          else if (order.includes(y.way) && !path.includes(y)) walk([...path, y], used + 1);
        }
      };
      for (const m of froms) for (const x of byWay.get(m.ref) ?? []) walk([x], 0);
    } else skipped++;
  }

  const shut = edges.flatMap((e): Graph['shut'] => shutOf.get(e.way)?.[e.back ? 1 : 0].map((times) => [e.id, ruleOf(times)]) ?? []);

  // 4. Signs, and other things worth knowing.
  const factsBy = new Map<Tags, (Record<string, string> | undefined)[]>();
  const thingsOn = (e: Edge): Record<string, number[]> | null => {
    let found: Record<string, number[]> | null = null;
    // A thing at a junction is noted once, by the roads that lead to it.
    for (let k = 1; k < e.count; k++) {
      const tags = osmNodes.tagsOf(refAt(e, k)), here = tags ? [thingAt(tags), crossingAt(tags)].filter((t) => t !== null) : [];
      if (here.length === 0) continue;
      let walked = 0;
      for (let i = 1; i <= k; i++) { const p = pos(refAt(e, i)), q = pos(refAt(e, i - 1)); walked += metersBetween(q.lon, q.lat, p.lon, p.lat); }
      for (const thing of here) ((found ??= {})[thing] ??= []).push(Math.round(walked * 10) / 10);
    }
    return found;
  };
  const noteIndex = new Map<string, number>(), notes: Graph['notes'] = [], notedEdge: number[] = [], noteIds: number[] = [];
  const signs = (text?: string) => text?.split(';').map((x) => x.trim()).filter(Boolean).slice(0, 2) ?? [];
  for (const e of edges) {
    const t = e.tags, note: Graph['notes'][number] = {};
    if (e.flags & Flag.link) {
      const junction = pos(refAt(e, 0)).tags;
      const exit = t['junction:ref'] ?? (junction?.highway === 'motorway_junction' ? junction.ref : undefined);
      if (exit) note.exit = exit.replaceAll(';', ', ');
    }
    // Where a freeway splits, each branch has its own sign.
    if (e.flags & Flag.link || e.roadClass === RoadClass.motorway) {
      const toward = [...signs(t['destination:ref']), ...signs(t['destination:street']), ...signs(t.destination)].slice(0, 3).join(' / ');
      if (toward) note.toward = toward;
    }
    const lanes = t[e.back ? 'turn:lanes:backward' : 'turn:lanes:forward'] ?? (e.twin ? undefined : t['turn:lanes']);
    if (lanes && /[a-z]/.test(lanes.replaceAll('none', ''))) note.lanes = lanes.split('|');
    // The pieces of a road have the same tags.
    let known = factsBy.get(t);
    if (!known) factsBy.set(t, known = []);
    const which = (e.back ? 1 : 0) + (e.twin ? 2 : 0);
    if (!(which in known)) known[which] = factsOf(t, e.back, !e.twin);
    const facts = known[which], things = thingsOn(e);
    if (facts) note.facts = facts;
    if (things) note.things = things;
    const key = JSON.stringify(note);
    if (key === '{}') continue;
    let i = noteIndex.get(key);
    if (i === undefined) { i = notes.length; noteIndex.set(key, i); notes.push(note); }
    notedEdge.push(e.id); noteIds.push(i);
  }

  // 5. Lanes behind buildings.
  const aisles = new Uint8Array(nodeCount), lots = new Set<string>(), LOT = 0.001;
  const lotOf = (n: number, dx = 0, dy = 0) => { const p = pos(nodeIds[n]); return `${Math.floor(p.lon / LOT) + dx},${Math.floor(p.lat / LOT) + dy}`; };
  for (const e of edges) if (e.tags.service === 'parking_aisle') for (const n of [e.from, e.to]) { aisles[n] = 1; lots.add(lotOf(n)); }
  const byLot = (n: number) => [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => lots.has(lotOf(n, dx, dy))));
  for (const e of edges) {
    if (e.roadClass !== RoadClass.service || e.tags.name) continue;
    if (e.tags.service === 'alley' || (!e.tags.service && !(aisles[e.from] && aisles[e.to]) && (byLot(e.from) || byLot(e.to)))) e.flags |= Flag.rear;
  }

  // 6. Pack.
  const n = edges.length;
  /** The compass direction when setting off, or when looking back from the end. */
  const heading = (e: Edge, fromEnd = false) => {
    const point = (k: number) => pos(refAt(e, fromEnd ? e.count - 1 - k : k)), a = point(0);
    let walked = 0, b = point(1);
    for (let i = 1; i < e.count; i++) {
      const p = point(i - 1);
      b = point(i);
      walked += metersBetween(p.lon, p.lat, b.lon, b.lat);
      if (walked >= 15) break;
    }
    return bearing(a.lon, a.lat, b.lon, b.lat);
  };
  const pairs = [...bans].map((k) => k.split(',').map(Number));
  const graph: Graph = {
    labels, notes, notedEdge: Uint32Array.from(notedEdge), noteOf: Uint32Array.from(noteIds), info: { ...info, rules }, timedBans: [...timed.values()], shut, border: edgeNodes, nodeSignal, firstOut, to, ...derived,
    nodeLon: Int32Array.from(nodeIds, (id) => Math.round(pos(id).lon * E7)), nodeLat: Int32Array.from(nodeIds, (id) => Math.round(pos(id).lat * E7)),
    reverse: Int32Array.from(edges, (e) => e.twin?.id ?? -1),
    meters: Float32Array.from(edges, (e) => e.meters), mph: Uint8Array.from(edges, (e) => e.mph),
    roadClass: Uint8Array.from(edges, (e) => e.roadClass), flags: Uint16Array.from(edges, (e) => e.flags),
    midSignals: Uint8Array.from(edges, (e) => e.mid), crosswalk: Uint8Array.from(edges, (e) => Number(e.crosswalk ?? false)),
    bearingStart: Uint8Array.from(edges, (e) => Math.round(heading(e) / BEARING)),
    bearingEnd: Uint8Array.from(edges, (e) => Math.round((heading(e, true) + 180) / BEARING)),
    label: Uint32Array.from(edges, (e) => e.label),
    geomStart: Uint32Array.from(edges, (e) => e.geom), geomCount: Uint16Array.from(edges, (e) => e.steps),
    geomLon: geomLon.done(), geomLat: geomLat.done(),
    banA: Uint32Array.from(pairs, (p) => p[0]), banB: Uint32Array.from(pairs, (p) => p[1]),
    banChains: Uint32Array.from(chains.flatMap((c) => [c.length, ...c])),
  };
  return {
    graph,
    report: { nodes: nodeCount, edges: n, bans: pairs.length, timedBans: timed.size, shut: shut.length, chains: chains.length, skippedRestrictions: skipped, isolated: cutOff.length, lights: new Set(lit.map((x) => nodeSignal[x])).size },
  };
}

/**
 * Most country roads have no limit recorded. They get the one usually posted on the same kind of road in surroundings like
 * theirs, on the same map.
 */
function guessLimits(edges: { from: number; to: number; roadClass: number; flags: number; mph: number; meters: number }[], at: OsmNode[]) {
  const cells = new Map<number, number>(), cellOf = (p: OsmNode) => Math.floor((p.lat + 90) * 100) * 36000 + Math.floor((p.lon + 180) * 100);
  for (const p of at) { const c = cellOf(p); cells.set(c, (cells.get(c) ?? 0) + 1); }
  const around = new Map<number, number>();
  for (const c of cells.keys()) {
    let n = 0;
    for (const dy of [-36000, 0, 36000]) for (const dx of [-1, 0, 1]) n += cells.get(c + dy + dx) ?? 0;
    around.set(c, n / 9);
  }
  const kindOf = (e: (typeof edges)[number]) => {
    const n = (around.get(cellOf(at[e.from]))! + around.get(cellOf(at[e.to]))!) / 2;
    return e.roadClass * BUILT_UP.length + BUILT_UP.findIndex((x) => n < x);
  };
  const counts = (e: (typeof edges)[number]) => e.roadClass < USUAL_MPH.length && !(e.flags & Flag.link);
  const posted = USUAL_MPH.flatMap((row) => row.map(() => new Float64Array(100)));
  for (const e of edges) if (counts(e) && !(e.flags & Flag.guessedSpeed)) posted[kindOf(e)][e.mph] += e.meters / 1609.344;
  const usual = posted.map((miles, kind) => {
    const all = miles.reduce((a, b) => a + b, 0);
    let sum = 0;
    return all < ENOUGH_MILES ? USUAL_MPH.flat()[kind] : miles.findIndex((m) => (sum += m) >= all / 2);
  });
  for (const e of edges) if (counts(e) && e.flags & Flag.guessedSpeed) e.mph = usual[kindOf(e)];
}

/** Groups points that lie close together. Group numbers start at 1. */
class Groups {
  private readonly parent = [0];
  private readonly at: [number, number][] = [[0, 0]];
  private readonly known = new Map<number, number>();
  add(key: number, lon: number, lat: number): number {
    const old = this.known.get(key);
    if (old !== undefined) return old;
    const i = this.parent.length;
    this.parent.push(i); this.at.push([lon, lat]); this.known.set(key, i);
    return i;
  }
  find(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]];
    return i;
  }
  join(a: number, b: number) { this.parent[this.find(a)] = this.find(b); }
  joinNearby(meters: number) {
    const size = meters / 90000, cells = new Map<string, number[]>();
    for (let i = 1; i < this.at.length; i++) {
      const [lon, lat] = this.at[i], x = Math.floor(lon / size), y = Math.floor(lat / size);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const j of cells.get(`${x + dx},${y + dy}`) ?? []) {
          if (metersBetween(lon, lat, ...this.at[j]) <= meters) this.join(i, j);
        }
      }
      const key = `${x},${y}`, cell = cells.get(key);
      if (cell) cell.push(i); else cells.set(key, [i]);
    }
  }
}
