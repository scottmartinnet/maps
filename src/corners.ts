import { metersBetween } from './graph.ts';
import { LAYERS, type Label, type RoadFile, type Roads, type Spot, type Tile } from './roads.ts';
import { eachWith } from './source.ts';
import { words } from './words.ts';

export interface Corner { title: string; lon: number; lat: number }
interface Street { road: Spot; /** Bit 1 if it is the first street asked for, bit 2 for the second. */ fits: number; name: string }
type Point = { lon: number; lat: number };

/** Finds where two streets meet, such as "lamar and 5th". Street names can be partial. */
export class Corners {
  private readonly roads: Roads;
  constructor(roads: Roads) { this.roads = roads; }

  /** Whether a search has two names as for a corner. */
  isAsked(query: string): boolean { const asked = namesIn(query); return asked.length === 2 && asked.every((w) => w.length > 0); }
  find(query: string, near: Point, limit: number): Corner[] {
    const asked = namesIn(query);
    if (!this.isAsked(query)) return [];
    // Only tiles with both streets matter, the closest first.
    const tiles = this.roads.files.flatMap((f) => {
      const [first, second] = asked.map((w) => this.tilesWith(f, w));
      return f.tileKeys().filter((_, i) => first[i] && second[i]).map((key) => ({ tile: f.tile(key), far: metersFromTile(near, key) }));
    }).sort((a, b) => a.far - b.far);
    for (const how of [this.meetings, this.crossings]) {
      const found: (Corner & { far: number })[] = [];
      for (const { tile, far } of tiles) {
        // Nothing further away can be among the closest.
        if (found.length >= limit && far > found[limit - 1].far) break;
        for (const c of how.call(this, this.streetsIn(tile, asked))) {
          // A wide junction is several points.
          const same = found.findIndex((f) => metersBetween(f.lon, f.lat, c.lon, c.lat) < (how === this.meetings ? 150 : 300)), d = metersBetween(near.lon, near.lat, c.lon, c.lat);
          if (same >= 0) { if (d < found[same].far) found[same] = { ...c, far: d }; } else found.push({ ...c, far: d });
        }
        found.sort((a, b) => a.far - b.far);
      }
      if (found.length > 0) return found.slice(0, limit).map(({ far: _, ...c }) => c);
    }
    return [];
  }
  /** By place in the directory: whether a tile has all of these words on its streets. */
  private tilesWith(file: RoadFile, asked: string[]): Uint8Array {
    const count = new Uint8Array(file.tileKeys().length);
    asked.forEach((w, i) => eachWith(file.words, 'word', w, i === asked.length - 1, (tile) => { if (count[tile] === i) count[tile] = i + 1; }));
    return count.map((c) => (c === asked.length ? 1 : 0));
  }
  /** The roads in a tile that fit either name. */
  private streetsIn(tile: Tile, asked: string[][]): Street[] {
    const list: Street[] = [];
    for (let k = 0; k < LAYERS.length; k++) {
      const l = tile.layer(k);
      if (!l) continue;
      const { labels, label } = l.cold;
      const fits = labels.map((x) => { const w = labelWords(x); return (matches(asked[0], w) ? 1 : 0) | (matches(asked[1], w) ? 2 : 0); });
      if (fits.some((f) => f > 0)) label.forEach((x, i) => { if (fits[x]) list.push({ road: { l, i }, fits: fits[x], name: labels[x][0] || labels[x][1].split(';')[0] }); });
    }
    return list;
  }
  /** Where the two share a junction. */
  private meetings(streets: Street[]): Corner[] {
    const at = new Map<number, { n: Spot; sides: [Set<string>, Set<string>] }>(), corners: Corner[] = [];
    for (const { road, fits, name } of streets) for (const n of [this.roads.start(road), this.roads.end(road)]) {
      const key = n.l.first + n.i;
      let j = at.get(key);
      if (!j) at.set(key, j = { n, sides: [new Set(), new Set()] });
      if (fits & 1) j.sides[0].add(name);
      if (fits & 2) j.sides[1].add(name);
    }
    for (const { n, sides } of at.values()) {
      // The two streets have to be different ones.
      const [a] = sides[0], b = [...sides[1]].find((x) => x !== a);
      if (a && b) corners.push({ title: `${a} & ${b}`, lon: this.roads.lon(n), lat: this.roads.lat(n) });
    }
    return corners;
  }
  /** Where one passes over the other without a way to turn. */
  private crossings(streets: Street[]): Corner[] {
    const CELL = 0.002, lines: { ax: number; ay: number; bx: number; by: number; name: string }[][] = [[], []], cells = new Map<string, number[]>();
    for (const { road, fits, name } of streets) {
      if (fits === 3) continue;
      const pts = this.roads.points(road);
      for (let i = 1; i < pts.length; i++) lines[fits - 1].push({ ax: pts[i - 1][0], ay: pts[i - 1][1], bx: pts[i][0], by: pts[i][1], name });
    }
    const reached = function* (s: (typeof lines)[number][number]) {
      const at = (v: number) => Math.floor(v / CELL);
      for (let x = at(Math.min(s.ax, s.bx)); x <= at(Math.max(s.ax, s.bx)); x++) for (let y = at(Math.min(s.ay, s.by)); y <= at(Math.max(s.ay, s.by)); y++) yield `${x},${y}`;
    };
    const [some, others] = lines, found: Corner[] = [];
    some.forEach((s, i) => { for (const key of reached(s)) { const list = cells.get(key); if (list) list.push(i); else cells.set(key, [i]); } });
    for (const o of others) for (const key of reached(o)) for (const i of cells.get(key) ?? []) {
      const s = some[i], dx = s.bx - s.ax, dy = s.by - s.ay, ex = o.bx - o.ax, ey = o.by - o.ay, d = dx * ey - dy * ex;
      if (d === 0) continue;
      const t = ((o.ax - s.ax) * ey - (o.ay - s.ay) * ex) / d, u = ((o.ax - s.ax) * dy - (o.ay - s.ay) * dx) / d;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) found.push({ title: `${s.name} & ${o.name}`, lon: s.ax + t * dx, lat: s.ay + t * dy });
    }
    return found;
  }
}
const namesIn = (query: string) => query.split(/\s+(?:and|at|near)\s+|\s*[&@\/]\s*/i).map((q) => roadWords(q));
/** The least distance from a point to a tile. */
function metersFromTile({ lon, lat }: Point, key: number): number {
  const west = (key % 3600) / 10 - 180, south = Math.floor(key / 3600) / 10 - 90, between = (v: number, lo: number) => Math.max(lo, Math.min(lo + 0.1, v));
  return metersBetween(lon, lat, between(lon, west), between(lat, south));
}
/** Words of a road's name, with the ways of writing a highway made alike. */
export function roadWords(name: string): string[] {
  return words(name.replace(/\b(?:ih|interstate(?: hwy| highway)?|i)[\s-]*(\d+)/gi, 'i$1').replace(/\b(?:us|u\.s\.)(?: hwy| highway)?[\s-]*(\d+)/gi, 'us$1'));
}
/** What a road can be found by. */
export const labelWords = ([name, ref]: Label) => [...roadWords(`${name} ${ref}`), ...(ref.match(/\d+/g) ?? [])];
/** Every word has to be there. Only the last one may be unfinished. */
const matches = (asked: string[], label: string[]) => asked.every((w, i) => label.some((l) => l === w || (i === asked.length - 1 && l.startsWith(w) && !/^\d+$/.test(w))));
