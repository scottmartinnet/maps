/**
 * Puts the maps built on this computer on offer to everyone: npm run publish-maps
 * The files go to the dataset STORE on Hugging Face, which lets web pages read them, and the list of them to public/maps.json. Commit
 * and push that afterwards: only then does the site offer them. A map that has lost much since the last time is refused, unless with
 * --anyway. It needs the `hf` program (pip install huggingface_hub), signed in to an account that may write there.
 *
 * GitHub does the same every three months (.github/workflows/maps.yml), in two steps: --upload for the files of a region, where it was
 * built, and --list <catalog.json ...> for the list, once all are there.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { type Catalog, FORMAT, type Pack, downloadBytes } from '../src/pack.ts';
import { regionIds } from './regions.ts';

const STORE = 'scottmartinnet1/maps', LIST = 'public/maps.json', BUILT = 'data/packs/catalog.json';
const SITE = `https://huggingface.co/datasets/${STORE}/resolve/main/`;
const hf = (...args: string[]) => execFileSync('hf', args, { stdio: 'inherit' });
/** Several regions are uploaded at once, and now and then one is turned away. */
async function patiently(act: () => void) {
  for (let left = 5; ; left--) try { act(); return; } catch (e) { if (left === 0) throw e; await new Promise((go) => { setTimeout(go, 20_000 + Math.random() * 40_000); }); }
}
const read = (path: string): Pack[] => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Catalog).packs : []);
const filesOf = (packs: Pack[]) => packs.flatMap((p) => p.parts.map((part) => part.file));
/** The files in the store, and how large each is. */
async function uploaded(): Promise<Map<string, number>> {
  const answer = await fetch(`https://huggingface.co/api/datasets/${STORE}/tree/main`);
  if (!answer.ok) throw new Error(`${STORE} cannot be read: ${answer.status}`);
  return new Map((await answer.json() as { path: string; size: number }[]).map((f) => [f.path, f.size]));
}

/** The newest map of each region that this version of the app can use. */
export function newest(packs: Pack[]): Pack[] {
  return regionIds.flatMap((id) => packs.filter((p) => p.id === id && p.format === FORMAT).sort((a, b) => b.version.localeCompare(a.version)).slice(0, 1));
}
/** What a map has lost since the one before: files that are gone, or smaller by more than a tenth. Shortcuts are small and vary. */
export function losses(before: Pack | undefined, now: Pack): string[] {
  if (before?.format !== now.format) return [];
  const sizes = (p: Pack) => new Map(p.parts.flatMap((part) => part.files.map((f): [string, number] => [f.name, f.bytes]))), have = sizes(now);
  return [...sizes(before)].filter(([name, bytes]) => !name.endsWith('.shortcuts') && (have.get(name) ?? 0) < bytes * 0.9)
    .map(([name, bytes]) => `${name} was ${(bytes / 1e6).toFixed(1)} MB and is ${((have.get(name) ?? 0) / 1e6).toFixed(1)} MB`);
}

/**
 * The maps with the pieces that their files in the store really have. A file that did not change is not uploaded again, and the same
 * one, compressed again, could come in pieces of other sizes. Then those listed before are right. `there` has the size of each file.
 */
export function asStored(before: Pack[], built: Pack[], there: Map<string, number>): Pack[] {
  const had = new Map(before.flatMap((p) => p.parts.map((part) => [part.file, part])));
  return built.map((p) => ({ ...p, parts: p.parts.map((part) => {
    const right = [had.get(part.file), part].find((x) => x && downloadBytes(x) === there.get(part.file));
    if (!right) throw new Error(`${part.file} is not as it was built`);
    return right;
  }) }));
}

async function upload(packs: Pack[], anyway: boolean) {
  if (packs.length === 0) throw new Error('No maps are built yet. Use npm run pack <region> first.');
  const before = read(LIST), lost = packs.flatMap((p) => losses(before.find((b) => b.id === p.id), p));
  if (lost.length > 0 && !anyway) throw new Error(`Not published, as something seems to be missing: ${lost.join('; ')}`);
  const there = await uploaded(), listed = new Set(filesOf(before));
  for (const f of filesOf(packs)) if (!there.has(f) || !listed.has(f)) await patiently(() => hf('upload', STORE, `data/packs/${f}`, f, '--type', 'dataset', '--commit-message', f));
}
async function list(built: Pack[]) {
  const there = await uploaded(), whole = (p: Pack) => filesOf([p]).every((f) => there.has(f)), missing = filesOf(built).filter((f) => !there.has(f));
  if (missing.length > 0) throw new Error(`Not uploaded: ${missing.join(', ')}`);
  const before = read(LIST).filter(whole), packs = newest([...before, ...asStored(before, built, there)]);
  writeFileSync(LIST, JSON.stringify({ from: SITE, packs } satisfies Catalog));
  // The site offers the files of the list before until the new list is pushed. Those from earlier ones can go. What cannot be removed now goes the next time.
  const keep = new Set(filesOf([...packs, ...before])), old = [...there.keys()].filter((f) => f.endsWith('.maps') && !keep.has(f));
  try {
    if (old.length > 0) hf('repos', 'delete-files', STORE, ...old, '--type', 'dataset');
    hf('upload', STORE, 'tools/maps-card.md', 'README.md', '--type', 'dataset', '--commit-message', 'About these files');
  } catch (e) { console.log(`Could not tidy up: ${(e as Error).message}`); }
  console.log(`${LIST} is ready. Commit and push it to offer these maps.`);
}

if (import.meta.main) {
  const args = process.argv.slice(2), named = args.filter((a) => !a.startsWith('--'));
  if (!args.includes('--list')) await upload(read(BUILT), args.includes('--anyway'));
  if (!args.includes('--upload')) await list((named.length > 0 ? named : [BUILT]).flatMap(read));
}
