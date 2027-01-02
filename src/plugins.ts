/** A plugin: a JavaScript file from this device, kept in the browser, that adds a source of live traffic, and of road alerts if it has them. */
import type { RoadAlert } from './alert-sources.ts';
import type { Box } from './places.ts';
import type { Traffic } from './traffic.ts';

/** What a plugin is: a module whose default export gives the traffic in some areas, with a name to show. For a map it gets the `zoom`, and can leave out what is too small to see there. It can also export `alerts`, which gives those in an area. */
export interface Plugin { name: string; traffic: (areas: Box[], zoom?: number) => Promise<Traffic>; alerts?: (area: Box, signal: AbortSignal) => Promise<RoadAlert[]> }
const KEY = 'maps.plugin';
type Shelf = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Runs the code. Throws if it is not a plugin. */
export async function read(code: string): Promise<Plugin> {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    const found = await import(/* @vite-ignore */ url).catch((e) => { throw new Error(`This file does not run: ${(e as Error).message}`); });
    if (typeof found.default !== 'function') throw new Error('This file is not a plugin for this app.');
    return { name: typeof found.name === 'string' ? found.name : 'Plugin', traffic: found.default, ...(typeof found.alerts === 'function' && { alerts: found.alerts }) };
  } finally { URL.revokeObjectURL(url); }
}

/** Keeps a plugin, in place of any other, once it has shown that it runs. */
export async function add(code: string, shelf: Shelf = localStorage): Promise<void> {
  await read(code);
  shelf.setItem(KEY, code);
}
export const remove = (shelf: Shelf = localStorage) => shelf.removeItem(KEY);

/** The plugin that is kept, if any. One that no longer runs is `broken`, and the app goes on without it. */
export async function kept(shelf: Shelf = localStorage): Promise<{ plugin: Plugin | null; broken: string }> {
  const code = shelf.getItem(KEY);
  if (code === null) return { plugin: null, broken: '' };
  try { return { plugin: await read(code), broken: '' }; } catch (e) { return { plugin: null, broken: (e as Error).message }; }
}
