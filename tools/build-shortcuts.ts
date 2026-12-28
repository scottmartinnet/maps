/** Works out the shortcuts of a finished road file, on all processors. See src/shortcuts.ts. */
import { closeSync, openSync, writeSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { E7, Flag } from '../src/graph.ts';
import { PREFERENCES, avoiding } from '../src/preferences.ts';
import { ROOM, Roads } from '../src/roads.ts';
import { Router } from '../src/router.ts';
import { CHOICES, type Crossing, WAYS, type Way, blockOf, encodeShortcuts } from '../src/shortcuts.ts';
import { fileSource } from './open-pack.ts';

type Job = Pick<Crossing, 'block' | 'ins' | 'outs'>;

/** The main roads into and out of each block. */
function blocksOf(roads: Roads): Job[] {
  const blocks = new Map<number, Job>(), [file] = roads.files;
  const at = (block: number) => { let b = blocks.get(block); if (!b) blocks.set(block, b = { block, ins: [], outs: [] }); return b; };
  for (const key of file.tileKeys()) {
    const l = file.tile(key).layer(0), from = blockOf(key);
    for (let i = 0; l && i < l.roads; i++) {
      if (l.flags[i] & Flag.noThrough) continue;
      const to = blockOf(l.tileOf(l.to[i]).key);
      if (to === from) continue;
      const end = roads.end({ l, i }), way: Way = { junction: false, number: l.first + i, lon: roads.lon(end), lat: roads.lat(end), to };
      at(to).ins.push(way); at(from).outs.push(way);
    }
    roads.trim();
  }
  for (const [, number] of file.border()) {
    if (Math.floor(number / ROOM) % 4 !== 0) continue;
    const spot = { l: file.tile(Math.floor(number / ROOM / 4)).layer(0)!, i: number % ROOM }, b = at(blockOf(spot.l.tile.key));
    const way: Way = { junction: true, number, lon: spot.l.nodeLon[spot.i] / E7, lat: spot.l.nodeLat[spot.i] / E7, to: b.block };
    b.ins.push(way); b.outs.push(way);
  }
  for (const b of blocks.values()) if (b.ins.length > WAYS) throw new Error('Too many ways into one block');
  return [...blocks.values()].filter((b) => b.ins.length > 0 && b.outs.length > 0).sort((a, b) => a.block - b.block);
}

/** Connecting roads are looked for with and without tolls. Without highways, the main roads do. */
const LOOKED_FOR = CHOICES.filter((c) => !c.highway);

if (!isMainThread && workerData?.shortcuts) {
  const roads = new Roads({ roads: fileSource(workerData.shortcuts) }), router = new Router(roads, PREFERENCES), small = workerData.small ? new Set<number>() : undefined;
  router.leaveZone();
  parentPort!.on('message', ({ block, ins, outs }: Job) => {
    small?.clear();
    const costs = (small ? LOOKED_FOR : CHOICES).map((c) => {
      router.prefer(avoiding({ ...c, easy: false }, PREFERENCES));
      const all = new Float32Array(ins.length * outs.length);
      ins.forEach((w, i) => all.set(router.cross(block, w, outs, false, small).costs, i * outs.length));
      return all;
    });
    roads.finish();
    parentPort!.postMessage(small ? Float64Array.from(small) : costs);
  });
}

/** The same work for every block, on all processors, the largest blocks first. */
async function everyBlock<T>(jobs: Job[], roadsPath: string, small: boolean): Promise<T[]> {
  const done: T[] = [], waiting = jobs.map((_, i) => i).sort((a, b) => jobs[b].ins.length * jobs[b].outs.length - jobs[a].ins.length * jobs[a].outs.length);
  await Promise.all(Array.from({ length: Math.min(waiting.length, 8, availableParallelism()) }, () => new Promise<void>((finish, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { shortcuts: roadsPath, small } });
    let mine = -1;
    const next = () => { mine = waiting.shift() ?? -1; if (mine < 0) { void worker.terminate(); finish(); } else worker.postMessage(jobs[mine]); };
    worker.on('error', fail);
    worker.on('message', (result: T) => { done[mine] = result; next(); });
    next();
  })));
  return done;
}

/**
 * The smaller roads on the best ways across each block, such as a side street between two highways. Long trips need them as
 * much as the main roads.
 */
export async function connectingRoads(roadsPath: string): Promise<Set<number>> {
  const found = new Set<number>(), PIECE = 8;
  // A few ways in at a time, so that a busy block is shared by all processors.
  const jobs = blocksOf(new Roads({ roads: fileSource(roadsPath) })).flatMap((b) => Array.from({ length: Math.ceil(b.ins.length / PIECE) }, (_, i) => ({ ...b, ins: b.ins.slice(i * PIECE, (i + 1) * PIECE) })));
  for (const list of await everyBlock<Float64Array>(jobs, roadsPath, true)) for (const n of list) found.add(n);
  return found;
}

export async function buildShortcuts(roadsPath: string, path: string) {
  const jobs = blocksOf(new Roads({ roads: fileSource(roadsPath) }));
  const done: Crossing[] = (await everyBlock<Float32Array[]>(jobs, roadsPath, false)).map((costs, i) => ({ ...jobs[i], costs }));
  const file = openSync(path, 'w');
  for (const p of encodeShortcuts(done)) if (p.length > 0) writeSync(file, p);
  closeSync(file);
  return { blocks: done.length, ways: done.reduce((n, b) => n + b.ins.length, 0), most: Math.max(0, ...done.map((b) => b.ins.length)) };
}
