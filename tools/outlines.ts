import { metersBetween } from '../src/graph.ts';

export type Ring = [lon: number, lat: number][];

/** Joins pieces of a boundary end to end into closed rings. Pieces that never close are left out. */
export function joinRings(pieces: number[][]): number[][] {
  const open = pieces.filter((p) => p.length > 1).map((p) => [...p]), rings: number[][] = [];
  while (open.length > 0) {
    let ring = open.pop()!;
    while (ring[0] !== ring[ring.length - 1]) {
      const end = ring[ring.length - 1], i = open.findIndex((p) => p[0] === end || p[p.length - 1] === end);
      if (i < 0) break;
      const [next] = open.splice(i, 1);
      ring = ring.concat((next[0] === end ? next : next.reverse()).slice(1));
    }
    if (ring.length > 3 && ring[0] === ring[ring.length - 1]) rings.push(ring);
  }
  return rings;
}

/** Drops points that make no visible difference. Null if the shape is too small to be worth drawing. */
export function simplify(ring: Ring): Ring | null {
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const [x, y] of ring) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const size = metersBetween(w, s, e, n);
  if (size < 80) return null;
  const allowed = Math.max(3, size / 400), kx = 111320 * Math.cos((s * Math.PI) / 180), ky = 110540;
  const keep = new Uint8Array(ring.length), spans: [number, number][] = [[0, ring.length - 1]];
  keep[0] = keep[ring.length - 1] = 1;
  while (spans.length > 0) {
    const [a, b] = spans.pop()!, [ax, ay] = ring[a], dx = (ring[b][0] - ax) * kx, dy = (ring[b][1] - ay) * ky, length = Math.hypot(dx, dy);
    let far = allowed, at = -1;
    for (let i = a + 1; i < b; i++) {
      const x = (ring[i][0] - ax) * kx, y = (ring[i][1] - ay) * ky;
      const d = length > 0 ? Math.abs(x * dy - y * dx) / length : Math.hypot(x, y);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; spans.push([a, at], [at, b]); }
  }
  const kept = ring.filter((_, i) => keep[i]);
  return kept.length > 3 ? kept : null;
}

export function contains(ring: Ring, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i], [x2, y2] = ring[j];
    if (y > lat !== y2 > lat && lon < ((x2 - x) * (lat - y)) / (y2 - y) + x) inside = !inside;
  }
  return inside;
}
