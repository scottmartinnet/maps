/**
 * Scores the search against tools/search-set.txt: node tools/score-search.ts [-v] [--from=data/states] [states]
 * -v lists what went wrong. --letters also counts how much has to be typed, which takes a minute. A search counts in full if the right place is first, and in part if it is further down.
 */
import { readFileSync } from 'node:fs';
import { metersBetween } from '../src/graph.ts';
import { PlaceSearch } from '../src/places.ts';
import { PlacesFile } from '../src/places-file.ts';
import { fileSource } from './open-pack.ts';

const flags = process.argv.slice(2).filter((a) => a.startsWith('-')), named = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const root = flags.find((f) => f.startsWith('--from='))?.slice(7) ?? 'data/states', states = named.length > 0 ? named : ['texas', 'new-york', 'wyoming', 'california-south'];
const search = new PlaceSearch(...states.map((s) => new PlacesFile(fileSource(`${root}/${s}/places`))));

type Point = { lon: number; lat: number };
const point = (t: string): Point => { const [lat, lon] = t.split(',').map(Number); return { lat, lon }; };
const from = new Map<string, Point>(), groups = new Map<string, { n: number; first: number; three: number; score: number }>(), ms: number[] = [], letters: number[] = [];
const wrong: string[] = [];
for (const line of readFileSync(new URL('search-set.txt', import.meta.url), 'utf8').split('\n')) {
  if (!line || line.startsWith('#')) continue;
  if (line.startsWith('@')) { const [name, at] = line.slice(1).split(' '); from.set(name, point(at)); continue; }
  // A pattern can have a "|" of its own.
  const parts = line.split('|'), [group, start, text] = parts, [where, km] = parts.slice(-2), pattern = new RegExp(parts.slice(3, -2).join('|'), 'i');
  const near = from.get(start)!, right = where === '.' ? near : point(where);
  const find = (q: string) => search.find(q, 6, near);
  const place = (list: ReturnType<typeof find>) => list.findIndex((p) => (pattern.test(p.title) || pattern.test(p.kind ?? '')) && metersBetween(p.lon, p.lat, right.lon, right.lat) < +km * 1000);
  const began = performance.now(), found = find(text), rank = place(found);
  ms.push(performance.now() - began);
  const g = groups.get(group) ?? { n: 0, first: 0, three: 0, score: 0 };
  groups.set(group, g);
  g.n++;
  if (rank === 0) g.first++;
  if (rank >= 0 && rank < 3) g.three++;
  if (rank >= 0) g.score += 1 / (rank + 1);
  if (rank !== 0) wrong.push(`${group.padEnd(9)}${start.padEnd(9)}"${text}" ${rank < 0 ? 'not there' : `is number ${rank + 1}`}. First: ${found.slice(0, 3).map((p) => `${p.title} (${p.kind || '-'}, ${p.detail.split(', ').slice(-2).join(' ')})`).join('; ') || 'nothing'}`);
  // How much has to be typed until it is among the six shown.
  if (flags.includes('--letters') && ['famous', 'landmark', 'city', 'local'].includes(group)) { let n = 2; while (n < text.length && place(find(text.slice(0, n))) < 0) n++; letters.push(n / text.length); }
}
const row = (name: string, g: { n: number; first: number; three: number; score: number }) => console.log(`${name.padEnd(10)}${String(g.n).padStart(4)}  first ${String(Math.round((g.first / g.n) * 100)).padStart(3)}%  top 3 ${String(Math.round((g.three / g.n) * 100)).padStart(3)}%  score ${(g.score / g.n).toFixed(3)}`);
for (const [name, g] of groups) row(name, g);
row('all', [...groups.values()].reduce((a, b) => ({ n: a.n + b.n, first: a.first + b.first, three: a.three + b.three, score: a.score + b.score })));
ms.sort((a, b) => a - b);
if (letters.length > 0) console.log(`Typed until shown: ${Math.round((letters.reduce((a, b) => a + b, 0) / letters.length) * 100)}% of the letters.`);
console.log(`Time: median ${ms[ms.length >> 1].toFixed(0)} ms, slowest ${ms.at(-1)!.toFixed(0)} ms.`);
if (flags.includes('-v')) console.log(`\n${wrong.join('\n')}`);
