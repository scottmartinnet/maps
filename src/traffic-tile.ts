/** The traffic of one map tile: asked for when the tile comes into view, as the map asks for it, and for no more than that. */
import type { Box } from './places.ts';
import type { Traffic } from './traffic.ts';

export type TileId = [z: number, x: number, y: number];
/** A tile ready to draw, and when the map should ask for it again if it is still in view. */
export interface Served { data: Uint8Array; expires: Date }

/** In milliseconds: how long traffic is shown before it is renewed, how soon it is tried again without an answer, and how long the last one is good enough until then. */
const FRESH = 120_000, AGAIN = 15_000, OLD = 600_000;
/** Tiles remembered for when there is no answer. */
const KEPT = 100;
const HAIR = 1e-7;

/** The area of a tile, just inside its edges, which would count as part of the next tiles as well. */
export function boxOf([z, x, y]: TileId): Box {
  const n = 2 ** z, west = (c: number) => (c / n) * 360 - 180, north = (r: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * r) / n))) * 180) / Math.PI;
  return [west(x) + HAIR, north(y + 1) + HAIR, west(x + 1) - HAIR, north(y) - HAIR];
}

export interface Source {
  /** With the detail that can be seen at this zoom. Null if there is no answer. */
  ask(box: Box, zoom: number): Promise<Traffic | null>;
  paint(id: TileId, traffic: Traffic): Promise<Uint8Array>;
  /** Resolves once someone is looking. */
  seen(): Promise<void>;
  now?(): number;
}
/** Gives the map its tiles of traffic. */
export function trafficTiles({ ask, paint, seen, now = Date.now }: Source): (id: TileId, signal: AbortSignal) => Promise<Served> {
  const last = new Map<string, { data: Uint8Array; at: number }>();
  return async (id, signal) => {
    const name = id.join('/'), served = (data: Uint8Array, wait: number) => ({ data, expires: new Date(now() + wait) }), nothing = new Uint8Array();
    await seen();
    if (signal.aborted) return served(nothing, AGAIN);
    const traffic = await ask(boxOf(id), id[0]);
    if (signal.aborted) return served(nothing, AGAIN);
    if (!traffic) { const before = last.get(name); return served(before && now() - before.at < OLD ? before.data.slice() : nothing, AGAIN); }
    const data = await paint(id, traffic);
    last.delete(name);
    last.set(name, { data: data.slice(), at: now() });
    if (last.size > KEPT) last.delete(last.keys().next().value!);
    return served(data, FRESH);
  };
}
