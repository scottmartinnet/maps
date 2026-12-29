/** The page's side of the worker: the same functions, each giving a promise. */
import type { Api } from './worker.ts';

type Remote = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> };
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
/** Those who want to know how much of the work on some routes is done. */
const watches = new Map<number, (share: number) => void>();
const waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>();
let last = 0, progress = (_bytes: number, _of: number) => {};

worker.onmessage = ({ data }) => {
  if ('share' in data) { watches.get(data.watch)?.(data.share); return; }
  if ('progress' in data) { progress(data.progress, data.of); return; }
  const w = waiting.get(data.id);
  waiting.delete(data.id);
  if ('error' in data) w?.fail(new Error(data.error)); else w?.done(data.result);
};
worker.onerror = (e) => { for (const w of waiting.values()) w.fail(new Error(e.message || 'The map engine stopped')); waiting.clear(); };

export const engine = new Proxy({} as Remote, {
  get: (_, method) => (...args: unknown[]) => new Promise((done, fail) => {
    waiting.set(++last, { done, fail });
    worker.postMessage({ id: last, method, args });
  }),
});
/** Routes, telling meanwhile how much of the work is done, from 0 to 1. */
export async function routesWatched(tell: (share: number) => void, ...[stops, avoid, traffic]: Parameters<Api['routes']>) {
  const watch = ++last;
  watches.set(watch, tell);
  try { return await engine.routes(stops, avoid, traffic, watch); } finally { watches.delete(watch); }
}
export function onProgress(act: (bytes: number, of: number) => void) { progress = act; }
