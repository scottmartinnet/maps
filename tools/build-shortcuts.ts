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

if (!isMainThread && workerData?.shortcuts) {
  const roads = new Roads({ roads: fileSource(workerData.shortcuts) }), router = new Router(roads, PREFERENCES);
  router.leaveZone();
  parentPort!.on('message', ({ block, ins, outs }: Job) => {
    const costs = CHOICES.map((c) => {
      router.prefer(avoiding(c, PREFERENCES));
      const all = new Float32Array(ins.length * outs.length);
      ins.forEach((w, i) => all.set(router.cross(block, w, outs).costs, i * outs.length));
      return all;
    });
    roads.finish();
    parentPort!.postMessage(costs);
  });
}

export async function buildShortcuts(roadsPath: string, path: string) {
  const jobs = blocksOf(new Roads({ roads: fileSource(roadsPath) })), done: Crossing[] = [], waiting = jobs.map((_, i) => i).sort((a, b) => jobs[b].ins.length - jobs[a].ins.length);
  await Promise.all(Array.from({ length: Math.min(waiting.length, 8, availableParallelism()) }, () => new Promise<void>((finish, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { shortcuts: roadsPath } });
    let mine = -1;
    const next = () => { mine = waiting.shift() ?? -1; if (mine < 0) { void worker.terminate(); finish(); } else worker.postMessage(jobs[mine]); };
    worker.on('error', fail);
    worker.on('message', (costs: Float32Array[]) => { done[mine] = { ...jobs[mine], costs }; next(); });
    next();
  })));
  const file = openSync(path, 'w');
  for (const p of encodeShortcuts(done)) if (p.length > 0) writeSync(file, p);
  closeSync(file);
  return { blocks: done.length, ways: done.reduce((n, b) => n + b.ins.length, 0), most: Math.max(0, ...done.map((b) => b.ins.length)) };
}
