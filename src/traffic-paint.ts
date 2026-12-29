/** Works out which color the traffic gives each part of the roads on the map. */
import { bearing, metersBetween } from './graph.ts';
import type { TrafficMap } from './traffic.ts';

type Point = [number, number];
/** A road as the map draws it. `ways`: in how many directions it is driven, if that is known. */
export interface RoadShape { points: Point[]; layer: string; ways?: 1 | 2 }
/** A part of a road with the same traffic. `share` is how much of the road's width it takes, `side` how far its middle is to the right of the road's, in widths. `far` is the same from far away, where the two halves of a freeway would cover each other. */
export interface Painted { points: Point[]; layer: string; level: number; share: number; side: number; far: number }

/** Meters between the places where the traffic is looked up. From further away, this many pixels. */
const SPACING = 25, PIXELS = 6;
/** If the traffic one way is this much closer, in meters, that of the other way belongs to the other half of a divided road. */
const DIVIDED = 7;

/** `pixel` is its size on the ground, in meters. */
export function paint(roads: RoadShape[], traffic: TrafficMap, pixel: number): Painted[] {
  const found: Painted[] = [], spacing = Math.max(SPACING, pixel * PIXELS);
  for (const { points, layer, ways } of roads) {
    // First the traffic along the road, in both directions.
    const parts: { a: Point; b: Point; on: number; back: number }[] = [];
    let ahead = 0, against = 0, both = 0;
    for (let i = 1; i < points.length; i++) {
      const [p, q] = [points[i - 1], points[i]], n = Math.ceil(metersBetween(p[0], p[1], q[0], q[1]) / spacing), way = bearing(p[0], p[1], q[0], q[1]);
      const at = (t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (let k = 0; k < n; k++) {
        const [lon, lat] = at((k + 0.5) / n), on = traffic.nearest(lon, lat, way), back = traffic.nearest(lon, lat, (way + 180) % 360);
        parts.push({ a: at(k / n), b: at((k + 1) / n), on: on.level, back: back.level });
        if (on.level && back.level && ways !== 1 && Math.abs(on.off - back.off) < DIVIDED) both++;
        else if (on.level && (!back.level || on.off <= back.off)) ahead++;
        else if (back.level) against++;
      }
    }
    const halves = ways === 2 || both > ahead + against;
    const sides: ['on' | 'back', number, number][] = halves ? [['on', 0.5, 0.25], ['back', 0.5, -0.25]] : ahead >= against ? [['on', 1, 0]] : [['back', 1, 0]];
    for (const [way, share, side] of sides) {
      const far = halves ? side : way === 'on' ? 0.5 : -0.5;
      let line: Painted | null = null;
      parts.forEach((part, i) => {
        // A single place without an answer is a gap in the matching, not in the traffic.
        const level = part[way] || (parts[i - 1]?.[way] === parts[i + 1]?.[way] ? parts[i - 1]?.[way] ?? 0 : 0);
        if (level && line?.level === level) line.points.push(part.b);
        else if (level) found.push(line = { points: [part.a, part.b], layer, level, share, side, far });
        else line = null;
      });
    }
  }
  return found;
}
