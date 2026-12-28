/**
 * Puts the maps built on this computer on offer to everyone: npm run publish-maps
 * The files go to the release "maps" of this repository on GitHub, and the list of them to public/maps.json. Commit and push that
 * afterwards: only then does the site offer them.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Catalog } from '../src/pack.ts';

const RELEASE = 'maps', LIST = 'public/maps.json';
const gh = (...args: string[]) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const read = (path: string): Catalog => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Catalog : { from: '', packs: [] });
const filesOf = (c: Catalog) => c.packs.flatMap((p) => p.parts.map((part) => part.file));

const built = read('data/packs/catalog.json'), before = read(LIST);
const next: Catalog = { from: '', packs: built.packs };
if (next.packs.length === 0) throw new Error('No maps are built yet. Use npm run pack <region> first.');
const repo = gh('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner');
next.from = `https://github.com/${repo}/releases/download/${RELEASE}/`;
const releases = gh('release', 'list', '--json', 'tagName', '--jq', '.[].tagName').split('\n');
if (!releases.includes(RELEASE)) gh('release', 'create', RELEASE, '--title', 'Maps', '--notes', 'Map files for the app. Get them from its settings. Map data © OpenStreetMap contributors (ODbL) and Overture Maps Foundation.');
const there = new Set(gh('release', 'view', RELEASE, '--json', 'assets', '--jq', '.assets[] | select(.state == "uploaded") | .name').split('\n').filter(Boolean));
for (const f of filesOf(next)) {
  if (there.has(f)) continue;
  console.log(`Uploading ${f}`);
  gh('release', 'upload', RELEASE, `data/packs/${f}`, '--clobber');
}
// The site offers the files of the list before until the new list is pushed. Those from earlier ones can go.
const keep = new Set([...filesOf(next), ...filesOf(before)]);
for (const f of there) if (!keep.has(f)) gh('release', 'delete-asset', RELEASE, f, '--yes');
writeFileSync(LIST, JSON.stringify(next));
console.log(`${LIST} is ready. Commit and push it to offer these maps.`);
