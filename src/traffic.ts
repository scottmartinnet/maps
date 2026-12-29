/** Traffic from an optional source, matched to our own roads. */
import { E7, Flag, bearing, metersBetween, turnAngle } from './graph.ts';
import { type Layer, ROOM, type Roads, tileAt } from './roads.ts';
import { blockOf } from './shortcuts.ts';
import { SLOWER } from './timing.ts';

export const CLOSED = 5;
/** How traffic moves along a line, in the direction of its points: 1 free, 2 slower, 3 slow, 4 jammed, 5 closed. */
export interface TrafficLine { level: number; points: [number, number][] }
/** `within` is how far, in meters, a line may be from the road it is about. */
export interface Traffic { within: number; lines: TrafficLine[] }
/** By road of a layer: how many times longer than usual it takes, and whether it is closed. */
export interface Slowdown { times: Float32Array; closed: Uint8Array }

/** Roads are compared with the traffic at points this far apart, in meters. */
const SPACING = 25;
/** The most a line and its road may differ in direction, in degrees. */
const ASKEW = 30;

interface Stretch { a: [number, number]; b: [number, number]; way: number; level: number }

/** Traffic arranged by place, to look up what it means for the roads as they are loaded. */
export class TrafficMap {
  private readonly within: number;
  /** Small cells, each listing the stretches of traffic in or near it. */
  private readonly size: number;
  private readonly cells = new Map<number, number[]>();
  private readonly stretches: Stretch[] = [];
  /** Blocks of the map (see shortcuts.ts) where something is slow or closed, so that how long it usually takes to cross them does not hold. */
  readonly slowed = new Set<number>();

  constructor({ within, lines }: Traffic) {
    this.within = within;
    const size = this.size = Math.max(0.001, within / 90000), { cells, stretches } = this;
    for (const { level, points } of lines) {
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        if (a[0] === b[0] && a[1] === b[1]) continue;
        if (level > 1) for (const [lon, lat] of [a, b]) this.slowed.add(blockOf(tileAt(lon * E7, lat * E7)));
        const id = stretches.push({ a, b, way: bearing(a[0], a[1], b[0], b[1]), level }) - 1;
        const parts = Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / size) + 1, near = new Set<number>();
        for (let k = 0; k <= parts; k++) {
          const lon = a[0] + ((b[0] - a[0]) * k) / parts, lat = a[1] + ((b[1] - a[1]) * k) / parts;
          for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) near.add(this.cell(lon, lat, dx, dy));
        }
        for (const c of near) { const list = cells.get(c); if (list) list.push(id); else cells.set(c, [id]); }
      }
    }
  }
  private cell(lon: number, lat: number, dx = 0, dy = 0): number { return (Math.floor(lon / this.size) + dx) * 1e6 + Math.floor(lat / this.size) + dy; }
  /** The traffic at a point, for someone going that way, and how far off it is in meters. Level 0 if it is not known. */
  nearest(lon: number, lat: number, way: number): { level: number; off: number } {
    const kx = Math.cos((lat * Math.PI) / 180) * 111320, ky = 110540;
    let level = 0, least = this.within;
    for (const id of this.cells.get(this.cell(lon, lat)) ?? []) {
      const s = this.stretches[id];
      if (Math.abs(turnAngle(s.way, way)) > ASKEW) continue;
      const [ax, ay, bx, by] = [(s.a[0] - lon) * kx, (s.a[1] - lat) * ky, (s.b[0] - lon) * kx, (s.b[1] - lat) * ky], [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))), off = Math.hypot(ax + t * dx, ay + t * dy);
      if (off < least) { least = off; level = s.level; }
    }
    return { level, off: least };
  }

  /** What the traffic means for each road of a layer. A road only counts if traffic is known along at least half of it. Null if there is none here. */
  on(roads: Roads, l: Layer): Slowdown | null {
    let found: Slowdown | null = null;
    const near = (m: Layer, n: number) => this.cells.has(this.cell(m.nodeLon[n] / E7, m.nodeLat[n] / E7));
    for (let at = 0; at + 1 < l.firstOut.length; at++) {
      if (l.firstOut[at] === l.firstOut[at + 1]) continue;
      const from = roads.junctionAt(l, at), here = near(from.l, from.i);
      for (let i = l.firstOut[at]; i < l.firstOut[at + 1]; i++) {
        if (l.flags[i] & (Flag.noThrough | Flag.cutThrough) || !(here || near(l.layerOf(l.to[i]), l.to[i] % ROOM))) continue;
        const m = this.along(roads.points({ l, i }));
        if (!m) continue;
        found ??= { times: new Float32Array(l.roads).fill(1), closed: new Uint8Array(l.roads) };
        found.times[i] = m.time;
        if (m.closed) found.closed[i] = 1;
      }
    }
    return found;
  }
  private along(p: [number, number][]): { time: number; closed: boolean } | null {
    let samples = 0, known = 0, shut = 0, sum = 0;
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]], parts = Math.ceil(metersBetween(a[0], a[1], b[0], b[1]) / SPACING), way = bearing(a[0], a[1], b[0], b[1]);
      for (let k = 0; k < parts; k++) {
        const t = (k + 0.5) / parts, { level } = this.nearest(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, way);
        samples++;
        if (level === 0) continue;
        known++;
        if (level === CLOSED) shut++;
        sum += SLOWER[level] ?? 1;
      }
    }
    return known === 0 || known * 2 < samples ? null : { time: Math.max(1, sum / known), closed: shut * 2 >= known };
  }
}
