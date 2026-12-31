/** Cuts a road network into the tiles the app loads. See src/roads.ts for what is in them. */
import { labelWords } from '../src/corners.ts';
import { E6, Flag, RoadClass, turnAngle, BEARING, type Note } from '../src/graph.ts';
import { ARRIVES, LIGHT_STEP, ROOM, type Label, cellColumn, cellRow, encodeCold, encodeHot, layerOf, refer, tileAt, tileOfCell, tileOrder } from '../src/roads.ts';
import { align, encodeSections, packWords } from '../src/source.ts';
import type { Graph } from './network.ts';

const TURN = 45;

/** Everything in one tile, by layer. */
class Tile {
  readonly key: number;
  readonly nodes: number[][] = [[], [], []];
  readonly roads: number[][] = [[], [], []];
  readonly strays: number[][] = [[], [], []];
  readonly cells: Map<number, number[]>[] = [new Map(), new Map(), new Map()];
  constructor(key: number) { this.key = key; }
}

/**
 * Where everything goes. A junction goes to the most important layer among its roads, and to the tile it is in. A road goes
 * with the junction it leaves.
 */
function arrange(g: Graph, roadLayer: Uint8Array) {
  const nodes = g.nodeLon.length, roads = g.to.length, nodeLayer = new Uint8Array(nodes).fill(3), nodeTile = new Int32Array(nodes);
  for (let e = 0; e < roads; e++) for (const n of [g.from[e], g.to[e]]) if (roadLayer[e] < nodeLayer[n]) nodeLayer[n] = roadLayer[e];
  for (let n = 0; n < nodes; n++) nodeTile[n] = tileAt(g.nodeLon[n], g.nodeLat[n]);
  const tiles = new Map<number, Tile>(), nodePlace = new Uint32Array(nodes), roadPlace = new Uint32Array(roads);
  const tile = (key: number) => { let t = tiles.get(key); if (!t) tiles.set(key, t = new Tile(key)); return t; };
  for (let n = 0; n < nodes; n++) if (nodeLayer[n] < 3) nodePlace[n] = tile(nodeTile[n]).nodes[nodeLayer[n]].push(n) - 1;
  for (const t of tiles.values()) {
    for (const list of t.nodes) for (const n of list) for (let e = g.firstOut[n]; e < g.firstOut[n + 1]; e++) {
      const to = t.roads[roadLayer[e]];
      roadPlace[e] = to.push(e) - 1;
      if (to.length >= ROOM) throw new Error('Too many roads in one tile');
    }
  }
  return { nodeLayer, nodeTile, tiles, tile, nodePlace, roadPlace };
}

/** Roads in `connecting`, numbered as in the file made without them, go with the main roads whatever their class. */
export function encodeRoads(g: Graph, connecting: Set<number> = new Set()): Uint8Array[] {
  const roads = g.to.length, roadLayer = Uint8Array.from(g.roadClass, layerOf);
  if (connecting.size > 0) {
    const { nodeTile, roadPlace } = arrange(g, roadLayer), usual = roadLayer.slice();
    for (let e = 0; e < roads; e++) {
      if (!connecting.has((nodeTile[g.from[e]] * 4 + usual[e]) * ROOM + roadPlace[e])) continue;
      roadLayer[e] = 0;
      if (g.reverse[e] >= 0) roadLayer[g.reverse[e]] = 0;
    }
  }
  const { nodeLayer, nodeTile, tiles, tile, nodePlace, roadPlace } = arrange(g, roadLayer);
  // The roads a trip can start or end on, by the cells they pass through.
  for (let e = 0; e < roads; e++) {
    if (g.reverse[e] < 0 && g.flags[e] & (Flag.noThrough | Flag.cutThrough)) tile(nodeTile[g.to[e]]).strays[roadLayer[e]].push(e);
    if (g.flags[e] & (Flag.geomReversed | Flag.isolated) || g.roadClass[e] === RoadClass.motorway) continue;
    const cells = new Set<number>();
    let x = g.nodeLon[g.from[e]] / 10, y = g.nodeLat[g.from[e]] / 10;
    for (let i = g.geomStart[e], end = i + g.geomCount[e]; i < end; i++) {
      const dx = g.geomLon[i], dy = g.geomLat[i], parts = Math.ceil((Math.max(Math.abs(dx), Math.abs(dy)) / 10000) * 4) || 1;
      for (let k = 0; k <= parts; k++) cells.add(cellRow((y + (dy * k) / parts) / E6) * 36000 + cellColumn((x + (dx * k) / parts) / E6));
      x += dx; y += dy;
    }
    for (const c of cells) {
      const cx = c % 36000, cy = Math.floor(c / 36000), map = tile(tileOfCell(cx, cy)).cells[roadLayer[e]], key = (cy % 10) * 10 + (cx % 10), list = map.get(key);
      if (list) list.push(e); else map.set(key, [e]);
    }
  }

  const bans = new Map<number, number[]>(), chains = new Map<number, number[][]>(), noteOn = new Map<number, number>();
  g.banA.forEach((a, i) => { const list = bans.get(a); if (list) list.push(g.banB[i]); else bans.set(a, [g.banB[i]]); });
  for (let i = 0; i < g.banChains.length; i += g.banChains[i] + 1) {
    const chain = Array.from(g.banChains.subarray(i + 1, i + 1 + g.banChains[i])), last = chain[chain.length - 1], list = chains.get(last);
    if (list) list.push(chain); else chains.set(last, [chain]);
  }
  const timedBans = new Map<number, [number, number][]>(), shut = new Map<number, number[]>();
  for (const [a, b, rule] of g.timedBans) { const list = timedBans.get(a); if (list) list.push([b, rule]); else timedBans.set(a, [[b, rule]]); }
  for (const [e, rule] of g.shut) { const list = shut.get(e); if (list) list.push(rule); else shut.set(e, [rule]); }
  g.notedEdge.forEach((e, i) => noteOn.set(e, g.noteOf[i]));

  const leaving = (e: number) => g.bearingStart[e] * BEARING, arriving = (e: number) => g.bearingEnd[e] * BEARING;
  /** How far back everyone driving straight along road e passed another light, or Infinity if some did not. */
  const sinceLight = (e: number, light: number, walked: number): number => {
    const node = g.from[e], total = walked + g.meters[e];
    if (total > 254 * LIGHT_STEP) return Infinity;
    if (g.nodeSignal[node] && g.nodeSignal[node] !== light) return total;
    let most = -1;
    for (let i = g.firstIn[node]; i < g.firstIn[node + 1]; i++) {
      const before = g.inEdges[i];
      if (before === g.reverse[e] || Math.abs(turnAngle(arriving(before), leaving(e))) > TURN) continue;
      most = Math.max(most, sinceLight(before, light, total));
      if (most === Infinity) return most;
    }
    return most < 0 ? Infinity : most;
  };

  const order = [...tiles.values()].sort((a, b) => tileOrder(a.key) - tileOrder(b.key));
  /** By row: first parts and other parts of each layer in turn. */
  const parts: Uint8Array[][] = Array.from({ length: 6 }, () => []), none = new Uint8Array(0);
  const words = new Map<string, Set<number>>();
  order.forEach((t, place) => {
    for (let layer = 0; layer < 3; layer++) {
      const own = t.nodes[layer], mine = t.roads[layer], cells = t.cells[layer];
      if (own.length + mine.length + t.strays[layer].length + cells.size === 0) { parts[layer * 2].push(none); parts[layer * 2 + 1].push(none); continue; }
      const near = [t.key], nearIndex = new Map([[t.key, 0]]);
      const inTile = (key: number) => { let i = nearIndex.get(key); if (i === undefined) nearIndex.set(key, i = near.push(key) - 1); return i; };
      const junction = (n: number) => refer(inTile(nodeTile[n]), nodeLayer[n], nodePlace[n]);
      const road = (e: number) => refer(inTile(nodeTile[g.from[e]]), roadLayer[e], roadPlace[e]);
      const leavingFrom = t.nodes.slice(0, layer + 1).flat(), above = leavingFrom.length - own.length;
      const base = [0, t.nodes[0].length, t.nodes[0].length + t.nodes[1].length];

      const firstOut = new Uint32Array(leavingFrom.length + 1);
      leavingFrom.forEach((n, i) => {
        let count = 0;
        for (let e = g.firstOut[n]; e < g.firstOut[n + 1]; e++) if (roadLayer[e] === layer) count++;
        firstOut[i + 1] = firstOut[i] + count;
      });
      const arrivalStart = new Uint32Array(own.length + 1), arrivalBearing: number[] = [], arrivalKind: number[] = [];
      own.forEach((n, i) => {
        for (let k = g.firstIn[n]; k < g.firstIn[n + 1]; k++) {
          const e = g.inEdges[k];
          arrivalBearing.push(g.bearingEnd[e]);
          arrivalKind.push(g.roadClass[e] + (g.flags[e] & Flag.stop ? ARRIVES.stop : 0) + (g.reverse[e] < 0 ? ARRIVES.oneWay : 0) + (g.crosswalk[e] ? ARRIVES.crosswalk : 0));
        }
        arrivalStart[i + 1] = arrivalBearing.length;
      });
      const banFrom: number[] = [], banTo: number[] = [], ends: number[] = [], timed: [number, number, number][] = [], closed: [number, number][] = [];
      mine.forEach((e, i) => {
        for (const to of bans.get(e) ?? []) { banFrom.push(i); banTo.push(road(to)); }
        for (const [to, rule] of timedBans.get(e) ?? []) timed.push([i, road(to), rule]);
        for (const rule of shut.get(e) ?? []) closed.push([i, rule]);
        for (const chain of chains.get(e) ?? []) ends.push(chain.length, ...chain.map(road));
      });
      const to = Uint32Array.from(mine, (e) => junction(g.to[e]));
      const strayAt = Uint32Array.from(t.strays[layer], (e) => base[nodeLayer[g.to[e]]] + nodePlace[g.to[e]]), stray = Uint32Array.from(t.strays[layer], road);
      const back = Uint8Array.from(mine, (e) => {
        const r = g.reverse[e];
        if (r < 0) return 0;
        let which = 1;
        for (let k = g.firstOut[g.to[e]]; k < r; k++) if (roadLayer[k] === layer) which++;
        if (which > 255 || roadLayer[r] !== layer) throw new Error('A road and its other direction are too far apart');
        return which;
      });
      const listed = [...Array(100).keys()].map((c) => (cells.get(c) ?? []).map(road)), cellStart = new Uint32Array(101);
      listed.forEach((list, c) => { cellStart[c + 1] = cellStart[c] + list.length; });
      const counts = {
        junctions: own.length, above, main: layer === 0 ? 0 : t.nodes[0].length, roads: mine.length, arrivals: arrivalBearing.length,
        strays: stray.length, bans: banFrom.length, chains: ends.length, near: 0, timed: timed.length, shut: closed.length,
      };
      const flags = Uint16Array.from(mine, (e) => {
        const light = g.nodeSignal[g.to[e]];
        return g.flags[e] | (light && g.nodeSignal[g.from[e]] === light ? Flag.insideLight : 0) | (bans.has(e) ? Flag.banned : 0) | (chains.has(e) ? Flag.endsChain : 0);
      });
      counts.near = near.length;
      if (near.length >= 2 ** 13) throw new Error('Too many tiles around one tile');
      parts[layer * 2].push(encodeHot(counts, {
        near: Int32Array.from(near), nodeLon: Int32Array.from(own, (n) => g.nodeLon[n]), nodeLat: Int32Array.from(own, (n) => g.nodeLat[n]),
        arrivalStart, firstOut, to, meters: Float32Array.from(mine, (e) => g.meters[e]), strayAt, stray,
        banFrom: Uint32Array.from(banFrom), banTo: Uint32Array.from(banTo), chains: Uint32Array.from(ends),
        timedFrom: Uint32Array.from(timed, (t) => t[0]), timedTo: Uint32Array.from(timed, (t) => t[1]), timedRule: Uint32Array.from(timed, (t) => t[2]),
        shutRoad: Uint32Array.from(closed, (c) => c[0]), shutRule: Uint32Array.from(closed, (c) => c[1]),
        flags, mph: Uint8Array.from(mine, (e) => g.mph[e]), roadClass: Uint8Array.from(mine, (e) => g.roadClass[e]),
        midSignals: Uint8Array.from(mine, (e) => g.midSignals[e]),
        bearingStart: Uint8Array.from(mine, (e) => g.bearingStart[e]), bearingEnd: Uint8Array.from(mine, (e) => g.bearingEnd[e]),
        sinceLight: Uint8Array.from(mine, (e) => {
          const light = g.nodeSignal[g.to[e]], m = light ? sinceLight(e, light, 0) : Infinity;
          return m === Infinity ? 0 : Math.max(1, Math.ceil(m / LIGHT_STEP));
        }),
        back, lit: Uint8Array.from(own, (n) => (g.nodeSignal[n] ? 1 : 0)), 
        exits: Uint8Array.from(own, (n) => Math.min(255, g.firstOut[n + 1] - g.firstOut[n])),
        arrivalBearing: Uint8Array.from(arrivalBearing), arrivalKind: Uint8Array.from(arrivalKind),
      }));

      // Names, shapes and signs.
      const labels: Label[] = [], labelIndex = new Map<number, number>(), notes: Note[] = [], noteIndex = new Map<number, number>(), notedRoad: number[] = [], noteOf: number[] = [];
      const shapes = new Map<number, number>(), geomStart = new Uint32Array(mine.length), lon: number[] = [], lat: number[] = [];
      const label = Uint16Array.from(mine, (e, i) => {
        let start = shapes.get(g.geomStart[e]);
        if (start === undefined) {
          shapes.set(g.geomStart[e], start = lon.length);
          for (let k = g.geomStart[e], end = k + g.geomCount[e]; k < end; k++) { lon.push(g.geomLon[k]); lat.push(g.geomLat[k]); }
        }
        geomStart[i] = start;
        const note = noteOn.get(e);
        if (note !== undefined) {
          let at = noteIndex.get(note);
          if (at === undefined) noteIndex.set(note, at = notes.push(g.notes[note]) - 1);
          notedRoad.push(i); noteOf.push(at);
        }
        let at = labelIndex.get(g.label[e]);
        if (at === undefined) labelIndex.set(g.label[e], at = labels.push(g.labels[g.label[e]]) - 1);
        return at;
      });
      if (labels.length > 65535 || notes.length > 65535) throw new Error('Too many names in one tile');
      for (const l of labels) for (const w of labelWords(l)) { const at = words.get(w); if (at) at.add(place); else words.set(w, new Set([place])); }
      parts[layer * 2 + 1].push(encodeCold(counts, {
        geomStart, cellStart, cellRoads: Uint32Array.from(listed.flat()), notedRoad: Uint32Array.from(notedRoad), noteOf: Uint16Array.from(noteOf),
        geomCount: Uint16Array.from(mine, (e) => g.geomCount[e]), geomLon: Int16Array.from(lon), geomLat: Int16Array.from(lat), label,
      }, labels, notes));
    }
  });
  // Which tiles have each word of a street's name.
  const inTile = order.map(() => new Map<string, number>());
  for (const [w, places] of words) for (const p of places) inTile[p].set(w, 0);

  const all = parts.flat(), starts = new Uint32Array(all.length + 1);
  all.forEach((b, i) => { starts[i + 1] = starts[i] + align(b.length) / 8; });
  const border = g.border.filter(([, n]) => nodeLayer[n] < 3);
  return encodeSections(g.info, {
    borderId: Float64Array.from(border, ([id]) => id), borderAt: Float64Array.from(border, ([, n]) => (nodeTile[n] * 4 + nodeLayer[n]) * ROOM + nodePlace[n]),
    tiles: Int32Array.from(order, (t) => t.key), starts, ...packWords('word', inTile), parts: all });
}
