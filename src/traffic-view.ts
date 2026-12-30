/**
 * Which traffic to ask for so that it is there before the map gets to it. There are two pictures of it: one with the detail of the
 * view, a little larger than it, and one as if zoomed out, for moving further and zooming out. Knows nothing of the screen.
 */
import type { Box } from './places.ts';
import type { Traffic } from './traffic.ts';

export type TileId = [z: number, x: number, y: number];
/** The closest map tiles there are, and those from furthest away that show traffic. Closer views enlarge the closest. */
export const CLOSEST = 14, FURTHEST = 9;
const tileZoom = (zoom: number) => Math.min(CLOSEST, Math.floor(zoom));

const column = (lon: number, n: number) => ((lon + 180) / 360) * n, row = (lat: number, n: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
const west = (x: number, n: number) => (x / n) * 360 - 180, north = (y: number, n: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
export const boxOf = ([z, x, y]: TileId): Box => { const n = 2 ** z; return [west(x, n), north(y + 1, n), west(x + 1, n), north(y, n)]; };
/** The outer edge of all the map tiles that an area is in. */
export function tilesAround([w, s, e, n]: Box, z: number): Box {
  const size = 2 ** z;
  return [west(Math.floor(column(w, size)), size), north(Math.ceil(row(s, size)), size), west(Math.ceil(column(e, size)), size), north(Math.floor(row(n, size)), size)];
}
/** The same area with this much of its size more on each side. */
const grown = ([w, s, e, n]: Box, share: number): Box => { const x = (e - w) * share, y = (n - s) * share; return [w - x, s - y, e + x, n + y]; };
const HAIR = 1e-7;
const holds = (a: Box, b: Box) => a[0] <= b[0] + HAIR && a[1] <= b[1] + HAIR && a[2] >= b[2] - HAIR && a[3] >= b[3] - HAIR;
/** Just inside its edges, which would count as part of the next tiles as well. */
const within = ([w, s, e, n]: Box): Box => [w + HAIR, s + HAIR, e - HAIR, n - HAIR];
const touch = (a: Box, b: Box) => a[0] < b[2] - HAIR && b[0] < a[2] - HAIR && a[1] < b[3] - HAIR && b[1] < a[3] - HAIR;
const both = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** In milliseconds: how old each picture may be before it is asked for anew, and when newer traffic is better even if it is less detailed. */
const FRESH = 60_000, FRESH_AROUND = 120_000, OLD = 150_000;
/** While the map keeps moving into places that are not known, this long between questions. */
const APART = 400;
/** How much of the view each picture has beyond it on every side, and how much of that has to be left before there is a new one. */
const NEAR = { more: 0.2, left: 0.05 }, FAR = { more: 1, left: 0.6 };
/** How much further away the second one is seen from. */
const COARSER = 2;
/** Answers kept, for going back to where one was. */
const KEPT = 5, SERVED = 400;

interface Answer { id: number; box: Box; /** How far in the view was that it is for. From further away it can have less detail. */ zoom: number; at: number }
interface Waiting { box: Box; done: (id: number) => void }
export interface Surroundings {
  view(): { box: Box; zoom: number };
  /** With the detail that can be seen at this zoom. */
  ask(box: Box, zoom: number): Promise<Traffic | null>;
  /** To keep the traffic under a number, or let go of it. */
  keep(id: number, traffic: Traffic): void; drop(id: number): void;
  /** There is better traffic now for these tiles. */
  changed(tiles: TileId[]): void;
  /** Whether to ask for more than what is in view. */
  ahead(): boolean;
  now?(): number;
}

export class TrafficView {
  private readonly on: Surroundings;
  private answers: Answer[] = [];
  private readonly waiting = new Map<string, Waiting>();
  /** What each tile was last painted with, by its name. 0 is nothing. */
  private readonly served = new Map<string, number>();
  private last = 0;
  private askedAt = -Infinity;
  private busy = false;
  private more: 'no' | 'look' | 'renew' = 'no';
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(on: Surroundings) { this.on = on; }
  private now() { return this.on.now?.() ?? Date.now(); }

  /** Which traffic to paint a tile with, once there is some. 0 if there is none to be had. */
  tile(id: TileId, signal?: AbortSignal): Promise<number> {
    const name = id.join('/'), box = boxOf(id), known = this.best(box);
    const serve = (n: number) => { this.served.delete(name); this.served.set(name, n); if (this.served.size > SERVED) this.served.delete(this.served.keys().next().value!); return n; };
    if (known) return Promise.resolve(serve(known.id));
    return new Promise((done) => {
      const mine: Waiting = { box, done: (n) => done(serve(n)) };
      this.waiting.set(name, mine);
      signal?.addEventListener('abort', () => { if (this.waiting.get(name) === mine) this.waiting.delete(name); done(0); });
      this.hurry();
    });
  }
  /** The map has come to rest, or traffic is wanted again. With `renew`, however new it is. */
  async look(renew = false): Promise<void> {
    if (this.busy) { if (renew) this.more = 'renew'; else if (this.more === 'no') this.more = 'look'; return; }
    this.busy = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    try {
      const { box, zoom } = this.on.view(), z = tileZoom(zoom);
      if (z >= FURTHEST) {
        const ahead = this.on.ahead(), wanted = (more: number, tiles: number) => tilesAround(grown(box, ahead ? more : 0), tiles);
        let known = !renew && this.waiting.size === 0 && this.has(grown(box, ahead ? NEAR.left : 0), z, FRESH);
        known ||= await this.fetch([...this.waiting.values()].reduce((all, w) => both(all, w.box), wanted(NEAR.more, z)), z);
        // Nobody waits for this one, so it comes after. Not if the map has moved on, or there is no connection.
        if (known && ahead && this.more === 'no' && this.waiting.size === 0 && !this.has(grown(box, FAR.left), z - COARSER, FRESH_AROUND)) await this.fetch(wanted(FAR.more, z - 1), z - COARSER);
      }
    } finally { this.busy = false; }
    const { more } = this;
    this.more = 'no';
    if (more !== 'no') await this.look(more === 'renew'); else if (this.waiting.size > 0) this.hurry();
  }
  /** Traffic is not shown any more. */
  stop() {
    for (const w of [...this.waiting.values()]) w.done(0);
    this.waiting.clear(); this.served.clear();
    for (const a of this.answers) this.on.drop(a.id);
    this.answers = [];
  }

  private hurry() {
    if (!this.busy) this.timer ??= setTimeout(() => { this.timer = undefined; void this.look(); }, Math.max(30, this.askedAt + APART - this.now()));
  }
  private async fetch(box: Box, zoom: number): Promise<boolean> {
    // Those that come in the meantime may be elsewhere.
    const mine = [...this.waiting], at = this.askedAt = this.now(), traffic = await this.on.ask(within(box), zoom).catch(() => null);
    if (traffic) {
      const id = ++this.last;
      this.on.keep(id, traffic);
      this.answers.push({ id, box, zoom, at });
      while (this.answers.length > KEPT) this.on.drop(this.answers.shift()!.id);
    }
    for (const [name, w] of traffic ? [...this.waiting] : mine) {
      const known = this.best(w.box);
      if ((!known && traffic) || this.waiting.get(name) !== w) continue;
      this.waiting.delete(name);
      w.done(known?.id ?? 0);
    }
    if (traffic) this.compare();
    return traffic !== null;
  }
  /** Has the tiles in view painted again that could be better now. */
  private compare() {
    const { box, zoom } = this.on.view(), z = tileZoom(zoom), tiles: TileId[] = [];
    for (const [name, id] of this.served) {
      const tile = name.split('/').map(Number) as TileId, mine = boxOf(tile);
      if (tile[0] === z && touch(mine, box) && (this.best(mine)?.id ?? id) !== id) tiles.push(tile);
    }
    // They will be asked for again, which need not be said twice.
    for (const t of tiles) this.served.delete(t.join('/'));
    if (tiles.length > 0) this.on.changed(tiles);
  }
  private has(box: Box, zoom: number, age: number): boolean { const now = this.now(); return this.answers.some((a) => a.zoom >= zoom && now - a.at < age && holds(a.box, box)); }
  private best(box: Box): Answer | undefined {
    const now = this.now(), old = (a: Answer) => Number(now - a.at > OLD);
    return this.answers.filter((a) => holds(a.box, box)).sort((a, b) => old(a) - old(b) || b.zoom - a.zoom || b.at - a.at || b.id - a.id)[0];
  }
}
