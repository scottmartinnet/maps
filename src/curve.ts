/**
 * Roads are stored as straight pieces between points, which were set by hand and then rounded. This first moves the points a little, so
 * that the road does not wobble, and then rounds each of them off, from the middle of the piece before it to the middle of the one after
 * (a quadratic B-spline). Such a curve never bends the other way first, as one through all the points would. Corners stay corners.
 */
export type Spot = [x: number, y: number];

/** A turn sharper than this, in degrees, is a corner. One of less than `straight` cannot be seen. */
const CORNER = 55, STRAIGHT = 1;
/** How far the curve may cut a point off, in meters, and how far the straight parts it is drawn with may be from it. */
const OFF = 1.5, FINE = 0.15;
/** How far a point may be moved, in meters, and in how many rounds. */
const LOOSE = 1, ROUNDS = 24;
const RAD = Math.PI / 180;

/**
 * Moves the points as if the road were a springy strip that is held only loosely at each of them. `loose` is how far each may move, in
 * meters, if that is not the same everywhere.
 */
export function settle(points: Spot[], meter: number, before?: Spot, after?: Spot, loose: (p: Spot) => number = () => LOOSE): Spot[] {
  if (points.length < 3) return points;
  const all = [...(before ? [before] : []), ...points, ...(after ? [after] : [])], first = before ? 1 : 0, n = all.length;
  const x = all.map((p) => p[0]), y = all.map((p) => p[1]), long = all.map((p, i) => (i > 0 ? Math.hypot(p[0] - x[i - 1], p[1] - y[i - 1]) : 0));
  // How firmly the strip is kept straight at each point: not at all at a corner.
  const firm = all.map((_, i) => {
    const u = long[i], v = long[i + 1];
    if (i === 0 || i === n - 1 || !u || !v) return 0;
    const ux = x[i] - x[i - 1], uy = y[i] - y[i - 1], vx = x[i + 1] - x[i], vy = y[i + 1] - y[i];
    return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) / RAD > CORNER ? 0 : 1 / (u + v);
  });
  const room = points.map((p, i) => (i > 0 && i < points.length - 1 && firm[i + first] > 0 ? loose(p) * meter : 0));
  for (let round = 0; round < ROUNDS; round++) for (let k = 1; k < points.length - 1; k++) {
    if (!(room[k] > 0)) continue;
    const i = k + first;
    let up = 0, right = 0, down = 0;
    for (let j = i - 1; j <= i + 1; j++) {
      if (firm[j] === 0) continue;
      const u = 1 / long[j], v = 1 / long[j + 1], c = j < i ? v : j > i ? u : -u - v;
      right += firm[j] * c * ((x[j + 1] - x[j]) * v - (x[j] - x[j - 1]) * u);
      up += firm[j] * c * ((y[j + 1] - y[j]) * v - (y[j] - y[j - 1]) * u);
      down += firm[j] * c * c;
    }
    const dx = x[i] - right / down - points[k][0], dy = y[i] - up / down - points[k][1], less = Math.min(1, room[k] / (Math.hypot(dx, dy) || 1));
    x[i] = points[k][0] + dx * less;
    y[i] = points[k][1] + dy * less;
  }
  return points.map((p, k) => (room[k] > 0 ? [x[k + first], y[k + first]] : p));
}

/** A line with its curves: for each of its points the one on the curve, and those to add between each two. */
export interface Bent { points: Spot[]; added: Spot[][] }
/** `meter` is the size of a meter. `before` and `after` are where the line goes on beyond its ends, if it does. */
export function bend(points: Spot[], meter: number, before?: Spot, after?: Spot, fine = FINE): Bent {
  const rounded = points.map((p, i): { from: Spot[]; at: Spot; to: Spot[] } => {
    const a = points[i - 1] ?? before, c = points[i + 1] ?? after, sharp = { from: [], at: p, to: [] };
    if (!a || !c) return sharp;
    const ux = p[0] - a[0], uy = p[1] - a[1], vx = c[0] - p[0], vy = c[1] - p[1], u = Math.hypot(ux, uy), v = Math.hypot(vx, vy);
    if (u === 0 || v === 0) return sharp;
    const turn = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    if (turn / RAD > CORNER || turn / RAD < STRAIGHT) return sharp;
    const most = (2 * OFF * meter) / Math.sin(turn / 2),
      // Where the line ends and goes on in another one, the curve is as long on both sides, so that its middle does not slide along the road.
      near = i === 0 || i === points.length - 1 ? Math.min(u, v) / 2 : Infinity, s = Math.min(u / 2, most, near) / u, t = Math.min(v / 2, most, near) / v;
    const b: Spot = [p[0] - ux * s, p[1] - uy * s], d: Spot = [p[0] + vx * t, p[1] + vy * t], off = Math.hypot(b[0] + d[0] - 2 * p[0], b[1] + d[1] - 2 * p[1]) / 4 / meter;
    // As many parts on either side.
    const half = Math.max(1, Math.ceil(Math.sqrt(off / fine) / 2)), on = (k: number): Spot => {
      const w = k / (2 * half), z = 1 - w;
      return [z * z * b[0] + 2 * z * w * p[0] + w * w * d[0], z * z * b[1] + 2 * z * w * p[1] + w * w * d[1]];
    };
    return { from: Array.from({ length: half }, (_, k) => on(k)), at: on(half), to: Array.from({ length: half }, (_, k) => on(half + 1 + k)) };
  });
  return {
    points: rounded.map((r) => r.at),
    added: rounded.slice(1).map((r, i) => {
      const { to } = rounded[i], [x, y] = to[to.length - 1] ?? [NaN, NaN], [first] = r.from;
      // One curve begins in the middle of the piece, where the other ends.
      return first && Math.hypot(first[0] - x, first[1] - y) < 0.01 * meter ? [...to, ...r.from.slice(1)] : [...to, ...r.from];
    }),
  };
}
/** The whole line. */
export const joined = ({ points, added }: Bent): Spot[] => points.flatMap((p, i) => (i === 0 ? [p] : [...added[i - 1], p]));
export const smooth = (points: Spot[], meter: number, before?: Spot, after?: Spot, fine?: number): Spot[] => joined(bend(points, meter, before, after, fine));
/**
 * The line in whole numbers, with as few points as it can do with. Rounding alone would make a curve wobble again, as its points are close
 * together. So of those that would do, it takes the one with the least to round.
 */
export function onGrid(line: Spot[], meter: number): Spot[] {
  const round = ([x, y]: Spot): Spot => [Math.round(x), Math.round(y)], n = line.length, made = [round(line[0])];
  for (let i = 0; i < n - 1;) {
    let best = i + 1, least = Infinity;
    for (let j = i + 1; j < n; j++) {
      const a = line[i], b = line[j], x = b[0] - a[0], y = b[1] - a[1], long = Math.hypot(x, y) || 1;
      let off = 0;
      for (let k = i + 1; k < j; k++) off = Math.max(off, Math.abs((line[k][0] - a[0]) * y - (line[k][1] - a[1]) * x) / long);
      if (off > FINE * meter) break;
      if (j === n - 1) { best = j; break; }
      const c = line[j + 1], p = line[j - 1], [rx, ry] = round(b), wx = c[0] - p[0], wy = c[1] - p[1];
      // Only what is to the side of the road counts. Further on is a little better.
      const wrong = Math.abs((rx - b[0]) * wy - (ry - b[1]) * wx) / (Math.hypot(wx, wy) || 1) / Math.sqrt(long);
      if (wrong <= least) { least = wrong; best = j; }
    }
    made.push(round(line[best]));
    i = best;
  }
  return made;
}
/** Both for places on the earth. */
export function bendPlaces(points: Spot[]): Bent {
  // Where two roads of a route meet, both have the point. On top of each other they would have no direction.
  const own: Spot[] = [], at = points.map((p) => { const last = own[own.length - 1]; if (!last || last[0] !== p[0] || last[1] !== p[1]) own.push(p); return own.length - 1; });
  if (own.length < 3) return { points, added: points.slice(1).map(() => []) };
  const east = Math.cos(points[0][1] * RAD), meter = 1 / 111195, back = ([x, y]: Spot): Spot => [x / east, y];
  const made = bend(settle(own.map(([lon, lat]) => [lon * east, lat]), meter), meter), places = made.points.map(back), added = made.added.map((list) => list.map(back));
  return { points: at.map((k) => places[k]), added: at.slice(1).map((k, i) => (k === at[i] ? [] : added[k - 1])) };
}
export const smoothPlaces = (points: Spot[]): Spot[] => joined(bendPlaces(points));
