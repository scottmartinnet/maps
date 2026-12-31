/** The whole road network of a region while its map is being built. The app never sees it: tiles.ts cuts it into the parts it loads. */
import type { Info, Note } from '../src/graph.ts';

interface Arrays {
  nodeLon: Int32Array; nodeLat: Int32Array;
  /** Traffic light group controlling the junction, 0 for none. */
  nodeSignal: Uint32Array;
  /** Edges leaving node n are firstOut[n] .. firstOut[n + 1] - 1. */
  firstOut: Uint32Array;
  to: Uint32Array;
  /** The same road in the other direction, -1 if one-way. */
  reverse: Int32Array;
  meters: Float32Array; mph: Uint8Array; roadClass: Uint8Array; flags: Uint16Array;
  /** Signals along the edge that belong to no junction. */
  midSignals: Uint8Array;
  /** Whether a road leads over a marked crosswalk right before its junction. */
  crosswalk: Uint8Array;
  /** Compass bearing, times BEARING for degrees, when leaving `from` and when arriving at `to`. */
  bearingStart: Uint8Array; bearingEnd: Uint8Array;
  /** Which of `labels` the road goes by. */
  label: Uint32Array;
  /**
   * The shape: geomCount steps east and north, beginning at geomStart, from the node where the drawn direction begins.
   * Both directions of a road share one shape.
   */
  geomStart: Uint32Array; geomCount: Uint16Array; geomLon: Int16Array; geomLat: Int16Array;
  /** Edges with something on their signs, in rising order, and which of `notes` it is. */
  notedEdge: Uint32Array; noteOf: Uint32Array;
  /** Banned moves: from edge banA[i] directly to edge banB[i]. */
  banA: Uint32Array; banB: Uint32Array;
  /** The same at certain times only: from, to, and which of `info.rules` says when. */
  timedBans: [a: number, b: number, rule: number][];
  /** Edges that are closed at certain times. */
  shut: [edge: number, rule: number][];
  /** Banned sequences of three or more edges, packed as count, edge, edge, ... */
  banChains: Uint32Array;
}
/** Follows from the rest. */
interface Derived {
  from: Uint32Array;
  /** Edges entering node n are inEdges[firstIn[n]] .. inEdges[firstIn[n + 1] - 1]. */
  firstIn: Uint32Array; inEdges: Uint32Array;
}
export function derive({ firstOut, to }: Pick<Arrays, 'firstOut' | 'to'>): Derived {
  const nodes = firstOut.length - 1, from = new Uint32Array(to.length), firstIn = new Uint32Array(nodes + 1), inEdges = new Uint32Array(to.length);
  for (let n = 0; n < nodes; n++) from.fill(n, firstOut[n], firstOut[n + 1]);
  for (let e = 0; e < to.length; e++) firstIn[to[e] + 1]++;
  for (let n = 0; n < nodes; n++) firstIn[n + 1] += firstIn[n];
  const next = firstIn.slice();
  for (let e = 0; e < to.length; e++) inEdges[next[to[e]]++] = e;
  return { from, firstIn, inEdges };
}
export interface Graph extends Arrays, Derived {
  labels: [name: string, ref: string][];
  notes: Note[];
  /** Junctions at the state line, where the map of the next state goes on: what OpenStreetMap calls each, and which one it is. */
  border: [id: number, node: number][];
  info: Info;
}
