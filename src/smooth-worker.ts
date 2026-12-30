/** Bends the roads of the background map away from the page, so that moving the map stays smooth. */
import { smoothTile } from './smooth-tile.ts';
import type { TileId } from './traffic-tile.ts';

export interface Rough { id: number; tile: TileId; data: Uint8Array }
self.onmessage = ({ data: { id, tile, data } }: MessageEvent<Rough>) => {
  let made = data;
  try { made = smoothTile(data, tile); } catch (e) { console.warn(e); }
  (self as unknown as Worker).postMessage({ id, made }, [made.buffer]);
};
