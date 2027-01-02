/** Maps kept in the browser's private file storage. Runs in the worker. */
import { FORMAT, type Pack, type Part, buildOf, downloadBytes, places } from './pack.ts';
import type { Source } from './source.ts';

/**
 * Each build of a map is described by a file such as "texas@20261227.json". Each part has a folder named by its hash, so that
 * builds share the parts that are the same. A folder without WHOLE is unfinished, and has in DONE how many pieces are there.
 */
const WHOLE = 'whole', DONE = 'done';
const root = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('packs', { create: true });
/** Only one tab at a time changes what is stored. */
const LOCK = 'maps';

export interface Stored { pack: Pack; /** The hashes of the parts still to be added. */ missing: string[]; /** Bytes of their downloads that are there already. */ arrived: number }

const names = async (dir: FileSystemDirectoryHandle) => { const list: string[] = []; for await (const n of dir.keys()) list.push(n); return list; };
async function write(dir: FileSystemDirectoryHandle, name: string, text: string) {
  const file = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
  try { file.truncate(0); file.write(new TextEncoder().encode(text)); file.flush(); } finally { file.close(); }
}
async function isWhole(dir: FileSystemDirectoryHandle, hash: string): Promise<boolean> {
  try { await (await dir.getDirectoryHandle(hash)).getFileHandle(WHOLE); return true; } catch { return false; }
}
/** How many pieces of an unfinished part are there. */
const piecesIn = async (folder: FileSystemDirectoryHandle | null) => Number(await folder?.getFileHandle(DONE).then(async (f) => (await f.getFile()).text()).catch(() => 0) ?? 0);
/** Bytes of the first `k` pieces of a download. */
const sizeOf = (p: Part, k: number) => (k === 0 ? [] : p.chunks).slice(0, k).reduce((n, c) => n + c, 0);
/** All builds of which something is stored. */
export async function stored(): Promise<Stored[]> {
  const dir = await root();
  const packs = await Promise.all((await names(dir)).filter((n) => n.endsWith('.json')).map(async (n) => {
    try { return JSON.parse(await (await (await dir.getFileHandle(n)).getFile()).text()) as Pack; } catch { return null; }
  }));
  const list = await Promise.all(packs.filter((p) => p?.format === FORMAT).map(async (pack) => {
    const whole = await Promise.all(pack!.parts.map((part) => isWhole(dir, part.hash)));
    const lacking = pack!.parts.filter((_, i) => !whole[i]);
    const arrived = await Promise.all(lacking.map(async (p) => sizeOf(p, await piecesIn(await dir.getDirectoryHandle(p.hash).catch(() => null)))));
    return { pack: pack!, missing: lacking.map((p) => p.hash), arrived: arrived.reduce((n, b) => n + b, 0) };
  }));
  return list.sort((a, b) => a.pack.name.localeCompare(b.pack.name));
}
async function handleOf(p: Pack, name: string): Promise<FileSystemFileHandle> {
  const part = p.parts.find((x) => x.files.some((f) => f.name === name));
  if (!part) throw new Error(`The map of ${p.name} has no ${name}`);
  return (await (await root()).getDirectoryHandle(part.hash)).getFileHandle(name);
}
export const packFile = async (p: Pack, name: string): Promise<File> => (await handleOf(p, name)).getFile();
/** For reading parts of a file at once, which only a worker can do, so that a search can go on without waiting for its turn. */
export async function packSource(p: Pack, name: string): Promise<Source> {
  const file = await handleOf(p, name);
  try {
    // About ten times as fast as the other way. Browsers that do not know this mode open a file for one tab only.
    const open = await (file.createSyncAccessHandle as (how: { mode: string }) => Promise<FileSystemSyncAccessHandle>).call(file, { mode: 'read-only' });
    return { read(from, to) {
      const bytes = new Uint8Array(to - from), got = open.read(bytes, { at: from });
      return got === bytes.length ? bytes : bytes.slice(0, got);
    } };
  } catch {
    const whole = await file.getFile(), reader = new FileReaderSync();
    return { read: (from, to) => new Uint8Array(reader.readAsArrayBuffer(whole.slice(from, to))) };
  }
}

/** Of each map, keeps the newest build that is complete and the newest one of all, which may still be waiting for a part. */
async function sweep(unwanted = '') {
  const dir = await root(), kept: Pack[] = [], newest = (list: Stored[]) => list.sort((a, b) => (a.pack.version < b.pack.version ? 1 : -1))[0]?.pack;
  for (const builds of Map.groupBy(await stored(), (s) => s.pack.id).values()) {
    if (builds[0].pack.id !== unwanted) for (const p of [newest(builds.filter((b) => b.missing.length === 0)), newest(builds)]) if (p) kept.push(p);
  }
  const keep = new Set(kept.flatMap((p) => [`${buildOf(p)}.json`, ...p.parts.map((part) => part.hash)]));
  for (const n of await names(dir)) if (!keep.has(n)) {
    // One that is still open goes the next time. Until then it is not whole, whatever is left of it.
    if (!n.endsWith('.json')) await dir.getDirectoryHandle(n).then((d) => d.removeEntry(WHOLE)).catch(() => {});
    await dir.removeEntry(n, { recursive: true }).catch(() => {});
  }
}
/** Removes what is no longer needed, unless another tab is busy with the maps. */
export const tidy = () => navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => { if (lock) await sweep(); });
export const remove = (id: string) => navigator.locks.request(LOCK, () => sweep(id));

/** For what has no use in being tried again. */
class Final extends Error {}
const full = () => new Final('There is no room for more. What has arrived is kept.');
/** Milliseconds to wait before trying again, each time nothing arrives. */
const WAITS = [1000, 2000, 4000, 8000, 15000, 30000];
/** A connection that brings nothing for this long is dead. */
const SILENCE = 30000;
let stopper = new AbortController();
/** Ends the install. What has arrived is kept. */
export const stop = () => stopper.abort();

async function unzip(piece: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([piece]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
/** The pieces of a download from number `k` on, still compressed. */
async function* fetchPieces(url: string, chunks: number[], k: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const from = chunks.slice(0, k).reduce((n, c) => n + c, 0), dead = new AbortController();
  let timer = setTimeout(() => dead.abort(), SILENCE);
  try {
    const answer = await fetch(url, { headers: { Range: `bytes=${from}-` }, cache: 'no-store', signal: AbortSignal.any([dead.signal, stopper.signal]) });
    if (answer.status === 404) throw new Final('This map is no longer on offer. Open the app again to see the newest ones.');
    if (answer.status !== 206 && !(answer.ok && from === 0)) throw new Error(`The server answered ${answer.status}`);
    let piece = new Uint8Array(chunks[k]), filled = 0;
    const reader = answer.body!.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      clearTimeout(timer);
      for (let at = 0; at < value.length;) {
        const take = Math.min(value.length - at, piece.length - filled);
        piece.set(value.subarray(at, at + take), filled);
        at += take; filled += take;
        if (filled < piece.length) continue;
        yield piece;
        if (++k === chunks.length) return;
        piece = new Uint8Array(chunks[k]); filled = 0;
      }
      timer = setTimeout(() => dead.abort(), SILENCE);
    }
  } finally { clearTimeout(timer); dead.abort(); }
}
async function installPart(folder: FileSystemDirectoryHandle, part: Part, url: string, arrived: (bytes: number) => void) {
  let k = await piecesIn(folder);
  arrived(sizeOf(part, k));
  const files = new Map<string, FileSystemSyncAccessHandle>();
  try {
    for (const { name } of part.files) files.set(name, await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle());
    for (let tries = 0; k < part.chunks.length;) {
      try {
        for await (const piece of fetchPieces(url, part.chunks, k)) {
          const bytes = await unzip(piece);
          for (const { name, at, from, to } of places(part, k)) {
            const file = files.get(name)!;
            let wrote = 0;
            try { wrote = file.write(bytes.subarray(from, to), { at }); } catch (e) { throw (e as Error).name === 'QuotaExceededError' ? full() : e; }
            if (wrote !== to - from) throw full();
            file.flush();
          }
          await write(folder, DONE, String(++k));
          tries = 0;
          arrived(piece.length);
        }
      } catch (e) {
        if (stopper.signal.aborted) throw new Error('Stopped. What has arrived is kept.');
        if (e instanceof Final) throw e;
      }
      if (k === part.chunks.length) break;
      if (tries === WAITS.length) throw new Error('The connection was lost. What has arrived is kept.');
      await new Promise((go) => { setTimeout(go, WAITS[tries++]); });
    }
  } finally { for (const f of files.values()) f.close(); }
  await write(folder, WHOLE, '');
}
/** Downloads maps from the address `from` and installs them, from where it stopped the last time. Whether they fit shows only while writing: browsers do not tell how much room there really is. */
export const install = (packs: Pack[], from: string, progress: (bytes: number, of: number) => void) => navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
  if (!lock) throw new Error('Maps are already being installed in another tab.');
  stopper = new AbortController();
  const dir = await root(), wanted: Part[] = [];
  for (const pack of packs) {
    await write(dir, `${buildOf(pack)}.json`, JSON.stringify(pack));
    for (const part of pack.parts) if (!await isWhole(dir, part.hash)) wanted.push(part);
  }
  const total = wanted.reduce((n, p) => n + downloadBytes(p), 0);
  let done = 0;
  for (const part of wanted) await installPart(await dir.getDirectoryHandle(part.hash, { create: true }), part, from + part.file, (bytes) => progress(done += bytes, total));
});
