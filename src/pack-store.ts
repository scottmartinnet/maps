/** Maps kept in the browser's private file storage. Runs in the worker. */
import { createSHA256 } from 'hash-wasm';
import { FORMAT, type Pack, buildOf, partBytes, readLabel } from './pack.ts';
import type { Source } from './source.ts';

/**
 * Each build of a map is described by a file such as "texas@20261227.json". Each part has a folder named by its hash, so that
 * builds share the parts that are the same. A folder without WHOLE is unfinished.
 */
const WHOLE = 'whole', CHUNK = 8e6;
const root = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('packs', { create: true });
/** Only one tab at a time changes what is stored. */
const LOCK = 'maps';

export interface Stored { pack: Pack; /** The hashes of the parts still to be added. */ missing: string[] }

const names = async (dir: FileSystemDirectoryHandle) => { const list: string[] = []; for await (const n of dir.keys()) list.push(n); return list; };
async function write(dir: FileSystemDirectoryHandle, name: string, text: string) {
  const file = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
  try { file.truncate(0); file.write(new TextEncoder().encode(text)); file.flush(); } finally { file.close(); }
}
async function isWhole(dir: FileSystemDirectoryHandle, hash: string): Promise<boolean> {
  try { await (await dir.getDirectoryHandle(hash)).getFileHandle(WHOLE); return true; } catch { return false; }
}
/** All builds of which something is stored. */
export async function stored(): Promise<Stored[]> {
  const dir = await root();
  const packs = await Promise.all((await names(dir)).filter((n) => n.endsWith('.json')).map(async (n) => {
    try { return JSON.parse(await (await (await dir.getFileHandle(n)).getFile()).text()) as Pack; } catch { return null; }
  }));
  const list = await Promise.all(packs.filter((p) => p?.format === FORMAT).map(async (pack) => {
    const whole = await Promise.all(pack!.parts.map((part) => isWhole(dir, part.hash)));
    return { pack: pack!, missing: pack!.parts.filter((_, i) => !whole[i]).map((p) => p.hash) };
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

const full = () => new Error('There is no room for more. The files added so far are kept.');
/**
 * Copies downloaded files into the browser. All are looked at before the first is copied. Whether they fit shows only while writing:
 * browsers do not tell how much room there really is.
 */
export const add = (files: File[], progress: (bytes: number, of: number) => void) => navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
  if (!lock) throw new Error('Maps are already being added in another tab.');
  const dir = await root(), read = await Promise.all(files.map(async (file) => ({ file, ...await readLabel(file) })));
  const found = [...new Map(read.map((r) => [r.part.hash, r])).values()], there = await Promise.all(found.map((f) => isWhole(dir, f.part.hash)));
  const wanted = found.filter((_, i) => !there[i]), total = wanted.reduce((n, w) => n + partBytes(w.part), 0);
  for (const { pack } of found) await write(dir, `${buildOf(pack)}.json`, JSON.stringify(pack));
  let done = 0, told = 0;
  for (const { file, part, start } of wanted) {
    const folder = await dir.getDirectoryHandle(part.hash, { create: true });
    // The same sum as in tools/build-pack.ts. A download that is not finished can have its full size already, with gaps in it.
    const sum = (await createSHA256()).init().update(`${FORMAT}\n`);
    let from = start;
    for (const { name, bytes } of part.files) {
      sum.update(`${name} ${bytes}\n`);
      const out = await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle();
      try {
        out.truncate(0);
        for (let at = 0; at < bytes; at += CHUNK) {
          const chunk = new Uint8Array(await file.slice(from + at, from + Math.min(at + CHUNK, bytes)).arrayBuffer());
          sum.update(chunk);
          let wrote = 0;
          try { wrote = out.write(chunk, { at }); } catch (e) { throw (e as Error).name === 'QuotaExceededError' ? full() : e; }
          if (wrote !== chunk.length) throw full();
          done += chunk.length;
          if (performance.now() - told > 200) { told = performance.now(); progress(done, total); }
        }
        out.flush();
      } finally { out.close(); }
      from += bytes;
    }
    if (!sum.digest('hex').startsWith(part.hash)) {
      await dir.removeEntry(part.hash, { recursive: true });
      throw new Error(`${file.name} is not complete. Wait until its download is finished, or download it again.`);
    }
    await write(folder, WHOLE, '');
  }
});
