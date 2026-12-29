/**
 * Builds the states that are not up to date, as many at once as there are cores and memory for:
 *   npm run build-states [-- texas ohio --rebuild --fresh --memory 12 --jobs 6]
 * What they are made of is downloaded first if it is not there, or again with --fresh. Those that have it are built meanwhile.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { availableParallelism, platform, totalmem } from 'node:os';
import { FORMAT } from '../src/pack.ts';
import { fetchFame } from './fame.ts';
import { fetchState, save } from './fetch-region.ts';
import { files, region, regionIds } from './regions.ts';
import { fetchOutlines } from './state-line.ts';

const LOGS = 'data/log', PEAKS = 'data/peaks.json';
const aboutOf = (id: string) => `data/states/${id}/about.json`;
const sizeOf = (id: string) => Object.values(files(id)).reduce((n, f) => n + statSync(f).size, 0) / 1e6;

/** Built by this version of the tools, from what is there now. */
export function isCurrent(id: string): boolean {
  const about = aboutOf(id);
  return existsSync(about) && JSON.parse(readFileSync(about, 'utf8')).format === FORMAT && Object.values(files(id)).every((f) => statSync(f).mtimeMs <= statSync(about).mtimeMs);
}

export interface Job { id: string; /** The most memory it takes, in MB. */ needs: number }
/** The next one to start: the largest there is room for, as those take longest. One that is too large for any room goes alone. */
export function nextJob(waiting: Job[], running: Job[], memory: number, jobs: number): Job | undefined {
  if (running.length >= jobs) return undefined;
  const free = memory - running.reduce((n, j) => n + j.needs, 0), bySize = waiting.toSorted((a, b) => b.needs - a.needs);
  return bySize.find((j) => j.needs <= free) ?? (running.length === 0 ? bySize[0] : undefined);
}

/** Whether the system is short of memory already, whatever was expected. */
function short(): boolean {
  if (platform() !== 'darwin') return false;
  return Number(execFileSync('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8' })) > 1;
}

export interface Limits { rebuild?: boolean; fresh?: boolean; /** In MB. The rest is for everything else that is running. */ memory?: number; jobs?: number }
export async function buildStates(ids: string[], { rebuild, fresh, memory = totalmem() / 1e6 * 0.75, jobs = Math.max(1, availableParallelism() >> 1) }: Limits = {}) {
  // Before any of the builds would do it at the same time.
  await fetchOutlines();
  await fetchFame();
  mkdirSync(LOGS, { recursive: true });
  const peaks: Record<string, number> = existsSync(PEAKS) ? JSON.parse(readFileSync(PEAKS, 'utf8')) : {};
  // As measured the last time, with something to spare, or else by the size of what it is made of.
  const jobFor = (id: string): Job => ({ id, needs: Math.round(peaks[id] ? peaks[id] * 1.1 : 1200 + sizeOf(id) * 6) });
  const has = (id: string) => !fresh && Object.values(files(id)).every((f) => existsSync(f));
  const lacking = ids.filter((id) => !has(id)), waiting = ids.filter((id) => has(id) && (rebuild || !isCurrent(id))).map(jobFor);
  const all = waiting.length + lacking.length;
  if (all === 0) return;
  let left = all;
  const began = Date.now(), running = new Map<Job, ChildProcess>(), failed: string[] = [];
  const say = (text: string) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(5)} s  ${text}`);
  say(`${all} states, ${lacking.length} to download first, up to ${jobs} at once in ${(memory / 1000).toFixed(1)} GB`);
  const stop = () => { for (const p of running.values()) p.kill(); process.exit(1); };
  process.once('SIGINT', stop).once('SIGTERM', stop);
  await new Promise<void>((finished) => {
    const start = (job: Job) => {
      waiting.splice(waiting.indexOf(job), 1);
      const from = Date.now(), log = createWriteStream(`${LOGS}/${job.id}.log`);
      // On its own, so that its memory is free again for the next one. A few readers are enough when several run at once.
      const child = spawn(process.execPath, ['--max-old-space-size=11000', 'tools/build-state.ts', job.id], { stdio: ['ignore', 'pipe', 'pipe'], env: { READERS: all > 1 ? '3' : '', ...process.env } });
      running.set(job, child);
      let text = '';
      for (const out of [child.stdout, child.stderr]) out.on('data', (part: Buffer) => { text += part; log.write(part); });
      child.on('close', (code) => {
        log.end();
        running.delete(job);
        left--;
        const peak = Number(text.match(/peakMB: (\d+)/)?.[1]);
        if (code === 0 && peak) { peaks[job.id] = peak; save(PEAKS, JSON.stringify(peaks)); } else failed.push(job.id);
        say(`${all - left}/${all}  ${job.id} ${code === 0 ? `took ${Math.round((Date.now() - from) / 1000)} s, ${(peak / 1000).toFixed(1)} of ${(job.needs / 1000).toFixed(1)} GB` : `FAILED, see ${LOGS}/${job.id}.log`}; ${running.size} running`);
        fill();
      });
    };
    const fill = () => {
      if (left === 0) { clearInterval(again); finished(); return; }
      while (running.size === 0 || !short()) {
        const job = nextJob(waiting, [...running.keys()], memory, jobs);
        if (!job) return;
        start(job);
      }
    };
    // It may have been held back only because memory was short.
    const again = setInterval(fill, 5000);
    fill();
    // Two at a time, to go easy on the servers.
    const get = async () => {
      for (let id = lacking.shift(); id; id = lacking.shift()) {
        try { await fetchState(id, fresh); waiting.push(jobFor(id)); } catch (e) { left--; failed.push(id); say(`${id} FAILED to download: ${(e as Error).message}`); }
        fill();
      }
    };
    for (let i = 0; i < 2; i++) void get();
  });
  process.off('SIGINT', stop).off('SIGTERM', stop);
  if (failed.length > 0) throw new Error(`Not built: ${failed.join(', ')}`);
}

if (import.meta.main) {
  const args = process.argv.slice(2), ids: string[] = [], limits: Limits = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--rebuild') limits.rebuild = true;
    else if (args[i] === '--fresh') limits.fresh = true;
    else if (args[i] === '--memory') limits.memory = Number(args[++i]) * 1000;
    else if (args[i] === '--jobs') limits.jobs = Number(args[++i]);
    else ids.push(args[i]);
  }
  await buildStates(ids.length > 0 ? ids : regionIds.flatMap((r) => region(r).states), limits);
}
