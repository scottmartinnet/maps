/// <reference lib="webworker" />
import { Engine } from './engine.ts';
import { BACKGROUND, type Pack, STATE_FILES } from './pack.ts';
import { add, packFile, remove, stored, tidy } from './pack-store.ts';
import { type Box, type Place, PlaceSearch } from './places.ts';
import { PlacesFile } from './places-file.ts';
import type { Avoid } from './preferences.ts';
import { Roads } from './roads.ts';
import type { Route } from './router.ts';
import type { Source } from './source.ts';
import type { Traffic } from './traffic.ts';

let ready: Promise<Engine> | null = null;
const open = () => { if (!ready) throw new Error('No map is installed'); return ready; };
/** Reads parts of a file at once, which only a worker can do, so that a search can go on without waiting for its turn. */
function fileSource(file: File): Source {
  const reader = new FileReaderSync();
  return { read: (from, to) => new Uint8Array(reader.readAsArrayBuffer(file.slice(from, to))) };
}
async function load(packs: Pack[]): Promise<Engine> {
  const states = await Promise.all(packs.flatMap((p) => p.states.map(async (state) => {
    const [roads, shortcuts, places] = await Promise.all(STATE_FILES.map(async (f) => fileSource(await packFile(p, `${state}.${f}`))));
    return { roads, shortcuts, places };
  })));
  // Large, and not needed to begin with.
  const { Rules } = await import('./clock.ts');
  return new Engine(new Roads(...states), new PlaceSearch(...states.map((s) => new PlacesFile(s.places))), new Rules());
}

const api = {
  stored, tidy, remove,
  /** The background maps, which can be drawn at once. */
  background: (packs: Pack[]): Promise<File[]> => Promise.all(packs.map((p) => packFile(p, BACKGROUND))),
  /** Opens the rest of the maps. Questions asked in the meantime wait for it. */
  async open(packs: Pack[]) { ready = load(packs); await ready; },
  add: (files: File[]) => add(files, (progress, of) => postMessage({ progress, of })),
  find: async (query: string, limit: number, near: { lon: number; lat: number }) => (await open()).find(query, limit, near),
  namedAt: async (name: string, lon: number, lat: number) => (await open()).namedAt(name, lon, lat),
  details: async (name: string, lon: number, lat: number) => (await open()).details(name, lon, lat),
  search: async (query: string, box: Box) => (await open()).search(query, box),
  along: async (query: string, line: [number, number][]) => (await open()).along(query, line),
  detour: async (stops: Place[], leg: number, place: Place, avoid: Avoid) => (await open()).detour(stops, leg, place, avoid),
  pointAt: async (lon: number, lat: number) => (await open()).pointAt(lon, lat),
  underway: async (stops: Place[], route: Route, passed: number, avoid: Avoid, traffic: Traffic | null) => (await open()).underway(stops, route, passed, avoid, traffic),
  /** With a `watch`, tells how much of the work is done, under that number. */
  async routes(stops: Place[], avoid: Avoid, traffic: Traffic | null, watch?: number) {
    let told = 0;
    return (await open()).routes(stops, avoid, traffic, watch === undefined ? undefined : (share) => {
      const now = performance.now();
      if (now - told < 50) return;
      told = now;
      postMessage({ watch, share });
    });
  },
};
export type Api = typeof api;

onmessage = async ({ data: { id, method, args } }) => {
  try {
    postMessage({ id, result: await (api[method as keyof Api] as (...a: unknown[]) => unknown)(...args) });
    (await ready)?.finish();
  } catch (e) { postMessage({ id, error: e instanceof Error ? e.message : String(e) }); }
};
