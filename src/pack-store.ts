/** Installed maps, kept in the browser's private file storage. Runs in the worker. */
import { type Pack, buildOf, packBytes } from './pack.ts';

/** Each build has its own folder. `pack.json` is written last, so a folder without it is unfinished. */
const root = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('packs', { create: true });

async function folders(): Promise<[string, FileSystemDirectoryHandle][]> {
  const list: [string, FileSystemDirectoryHandle][] = [];
  for await (const [name, h] of (await root()).entries()) if (h.kind === 'directory') list.push([name, h as FileSystemDirectoryHandle]);
  return list;
}
export async function installed(): Promise<Pack[]> {
  const read = async ([, dir]: [string, FileSystemDirectoryHandle]) => {
    try { return JSON.parse(await (await (await dir.getFileHandle('pack.json')).getFile()).text()) as Pack; } catch { return null; }
  };
  return (await Promise.all((await folders()).map(read))).filter((p) => p !== null).sort((a, b) => a.name.localeCompare(b.name));
}
export async function packFile(p: Pack, name: string): Promise<File> {
  return (await (await (await root()).getDirectoryHandle(buildOf(p))).getFileHandle(name)).getFile();
}
export async function remove(id: string, except = '') {
  const dir = await root();
  for (const [name] of await folders()) if (name.startsWith(`${id}@`) && name !== except) await dir.removeEntry(name, { recursive: true });
}

/** Downloads a map, going on from where an earlier try stopped. */
export async function install(p: Pack, from: string, progress: (bytes: number) => void, signal: AbortSignal) {
  const dir = await (await root()).getDirectoryHandle(buildOf(p), { create: true });
  const files: FileSystemSyncAccessHandle[] = [];
  try {
    for (const { name } of p.files) {
      try { files.push(await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle()); } catch {
        throw new Error('This map is already being installed or used in another tab.');
      }
    }
    // A file longer than it should be is not a part of this one.
    files.forEach((f, i) => { if (f.getSize() > p.files[i].bytes) f.truncate(0); });
    let have = files.reduce((n, f) => n + f.getSize(), 0), told = 0;
    const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
    if (packBytes(p) - have > quota - usage) throw new Error('There is not enough storage left in this browser for this map.');
    for (const [i, { name, bytes }] of p.files.entries()) {
      const file = files[i];
      let at = file.getSize();
      if (at === bytes) continue;
      const r = await fetch(`${from}/${p.id}/${name}`, { headers: { Range: `bytes=${at}-` }, signal, cache: 'no-store' });
      if (r.status !== 206) throw new Error('The map could not be downloaded.');
      // The build on offer may have changed since the list was read.
      if (Number(r.headers.get('content-range')?.split('/')[1]) !== bytes) throw new Error('This map has just been updated. Try again.');
      const reader = r.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        file.write(value, { at });
        at += value.length;
        have += value.length;
        if (performance.now() - told > 200) { told = performance.now(); progress(have); }
      }
      if (at !== bytes) throw new Error('The download stopped early. Install again to go on from here.');
      file.flush();
    }
  } finally { files.forEach((f) => f.close()); }
  const mark = await (await dir.getFileHandle('pack.json', { create: true })).createSyncAccessHandle();
  mark.truncate(0);
  mark.write(new TextEncoder().encode(JSON.stringify(p)));
  mark.close();
}
