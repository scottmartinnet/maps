/**
 * Puts the maps built on this computer on offer to everyone: npm run publish-maps
 * The files go to the release "maps" of this repository on GitHub, and the list of them to public/maps.json. Commit and push that
 * afterwards: only then does the site offer them. A map that has lost much since the last time is refused, unless with --anyway.
 *
 * GitHub does the same every three months (.github/workflows/maps.yml), in two steps: --upload for the files of a region, where it was
 * built, and --list <catalog.json ...> for the list, once all are there.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { type Catalog, FORMAT, type Pack } from '../src/pack.ts';
import { regionIds } from './regions.ts';

const RELEASE = 'maps', LIST = 'public/maps.json', BUILT = 'data/packs/catalog.json';
const gh = (...args: string[]) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const read = (path: string): Pack[] => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Catalog).packs : []);
const filesOf = (packs: Pack[]) => packs.flatMap((p) => p.parts.map((part) => part.file));
const uploaded = () => new Set(gh('release', 'view', RELEASE, '--json', 'assets', '--jq', '.assets[] | select(.state == "uploaded") | .name').split('\n').filter(Boolean));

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

function upload(packs: Pack[], anyway: boolean) {
  if (packs.length === 0) throw new Error('No maps are built yet. Use npm run pack <region> first.');
  const before = read(LIST), lost = packs.flatMap((p) => losses(before.find((b) => b.id === p.id), p));
  if (lost.length > 0 && !anyway) throw new Error(`Not published, as something seems to be missing: ${lost.join('; ')}`);
  const releases = gh('release', 'list', '--json', 'tagName', '--jq', '.[].tagName').split('\n');
  if (!releases.includes(RELEASE)) gh('release', 'create', RELEASE, '--title', 'Maps', '--notes', 'Map files for the app. Get them from its settings. Map data © OpenStreetMap contributors (ODbL) and Overture Maps Foundation.');
  const there = uploaded();
  for (const f of filesOf(packs)) {
    if (there.has(f)) continue;
    console.log(`Uploading ${f}`);
    gh('release', 'upload', RELEASE, `data/packs/${f}`, '--clobber');
  }
}
function list(built: Pack[]) {
  const before = read(LIST), packs = newest([...before, ...built]), there = uploaded(), missing = filesOf(packs).filter((f) => !there.has(f));
  if (missing.length > 0) throw new Error(`Not uploaded: ${missing.join(', ')}`);
  const from = `https://github.com/${gh('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner')}/releases/download/${RELEASE}/`;
  writeFileSync(LIST, JSON.stringify({ from, packs } satisfies Catalog));
  // The site offers the files of the list before until the new list is pushed. Those from earlier ones can go. One that GitHub fails to remove goes the next time.
  const keep = new Set(filesOf([...packs, ...before]));
  for (const f of there) if (!keep.has(f)) try { gh('release', 'delete-asset', RELEASE, f, '--yes'); } catch { console.log(`Could not remove ${f}`); }
  console.log(`${LIST} is ready. Commit and push it to offer these maps.`);
}

if (import.meta.main) {
  const args = process.argv.slice(2), named = args.filter((a) => !a.startsWith('--'));
  if (!args.includes('--list')) upload(read(BUILT), args.includes('--anyway'));
  if (!args.includes('--upload')) list((named.length > 0 ? named : [BUILT]).flatMap(read));
}
