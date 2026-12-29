/**
 * How well known places are, from sources that say so: how often their Wikipedia articles are read (QRank), what Wikidata has on
 * them, and how much Overture makes of a town. All of it is kept in data/fame.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createGunzip } from 'node:zlib';
import { metersBetween } from '../src/graph.ts';
import { words } from '../src/words.ts';
import { overtureRows } from './fetch-region.ts';

const DIR = 'data/fame', QRANK = `${DIR}/qrank`, TOWNS = `${DIR}/towns.json`;
/** Page views are stored as their logarithm in this many parts, next to the number of the entry. */
const PARTS = 1000, ROOM = 2 ** 14;

export async function fetchFame() {
  mkdirSync(DIR, { recursive: true });
  if (!existsSync(TOWNS)) {
    writeFileSync(TOWNS, JSON.stringify(await overtureRows((release) => `
      SELECT names."primary" AS name, replace(region, 'US-', '') AS state, wikidata, cartography.prominence AS prominence,
        round((bbox.xmin + bbox.xmax) / 2, 4) AS lon, round((bbox.ymin + bbox.ymax) / 2, 4) AS lat
      FROM read_parquet('${release}/theme=divisions/type=division/*') WHERE country = 'US' AND subtype = 'locality' AND cartography.prominence >= 10`)));
  }
  if (existsSync(QRANK)) return;
  if (!existsSync(`${QRANK}.csv.gz`)) execFileSync('curl', ['-fL', '--retry', '3', '-o', `${QRANK}.csv.gz`, 'https://qrank.toolforge.org/download/qrank.csv.gz'], { stdio: 'inherit' });
  // 34 million lines such as "Q9202,3476272" become a sorted list of numbers.
  let list = new Float64Array(2 ** 26), n = 0, id = 0, views = 0, part = 0;
  for await (const chunk of createReadStream(`${QRANK}.csv.gz`).pipe(createGunzip()) as AsyncIterable<Buffer>) {
    for (const c of chunk) {
      if (c >= 48 && c <= 57) { if (part === 1) id = id * 10 + c - 48; else if (part === 2) views = views * 10 + c - 48; }
      else if (c === 81) { part = 1; id = 0; }
      else if (c === 44) { part = part === 1 ? 2 : 0; views = 0; }
      else if (c === 10) { if (part === 2 && views >= 100) list[n++] = id * ROOM + Math.round(Math.log10(views) * PARTS); part = 0; }
    }
  }
  list = list.slice(0, n).sort();
  writeFileSync(`${QRANK}.part`, new Uint8Array(list.buffer));
  renameSync(`${QRANK}.part`, QRANK);
}

/** What Wikidata has on something: where it is, its code as an airport, and what else it is called. */
export interface Fact { lon?: number; lat?: number; label: string; iata?: string; also: string[] }
/** Looks up entries such as "Q9202". Those of a state are kept in a file of their own. */
export async function factsAbout(state: string, ids: string[]): Promise<Map<string, Fact>> {
  const path = `${DIR}/facts-${state}.json`, known = new Map<string, Fact>(existsSync(path) ? Object.entries(JSON.parse(readFileSync(path, 'utf8'))) : []);
  const missing = [...new Set(ids)].filter((q) => /^Q\d+$/.test(q) && !known.has(q)), SOME = 400;
  for (let i = 0; i < missing.length; i += SOME) {
    const some = missing.slice(i, i + SOME);
    for (const [q, fact] of await ask(some)) known.set(q, fact);
    // Also those that are gone, so that they are not asked for again.
    for (const q of some) if (!known.has(q)) known.set(q, { label: '', also: [] });
    if (i % (SOME * 25) === 0 || i + SOME >= missing.length) writeFileSync(path, JSON.stringify(Object.fromEntries(known)));
  }
  return known;
}
async function ask(ids: string[]): Promise<[string, Fact][]> {
  const query = `SELECT ?i (SAMPLE(?c) AS ?at) (SAMPLE(?l) AS ?label) (SAMPLE(?a) AS ?iata) (GROUP_CONCAT(DISTINCT ?k; separator="|") AS ?also) WHERE {
    VALUES ?i { ${ids.map((q) => `wd:${q}`).join(' ')} } OPTIONAL { ?i wdt:P625 ?c } OPTIONAL { ?i wdt:P238 ?a }
    OPTIONAL { ?i rdfs:label ?l FILTER(LANG(?l) = "en") } OPTIONAL { ?i skos:altLabel ?k FILTER(LANG(?k) = "en") } } GROUP BY ?i`;
  for (let tries = 0; ; tries++) {
    const answer = await fetch('https://query.wikidata.org/sparql', {
      method: 'POST', headers: { accept: 'application/sparql-results+json', 'user-agent': 'offline-maps-build/1.0' }, body: new URLSearchParams({ query }), signal: AbortSignal.timeout(90_000),
    }).catch((e: Error) => e);
    if (answer instanceof Response && answer.ok) {
      const { results: { bindings } } = await answer.json() as { results: { bindings: Record<string, { value: string }>[] } };
      return bindings.map((b) => {
        const at = b.at?.value.match(/^Point\((\S+) (\S+)\)/);
        return [b.i.value.replace(/^.*\//, ''), { ...(at && { lon: +at[1], lat: +at[2] }), label: b.label?.value ?? '', ...(b.iata && { iata: b.iata.value }), also: b.also?.value.split('|').filter(Boolean) ?? [] }];
      });
    }
    if (tries === 5) throw new Error(`Wikidata does not answer: ${answer instanceof Response ? answer.status : answer.message}`);
    const wait = answer instanceof Response ? Number(answer.headers.get('retry-after')) || 0 : 0;
    await new Promise((next) => { setTimeout(next, Math.max(wait, 5 * 2 ** tries) * 1000); });
  }
}

/** From 0 to 1: a hundred page views a year are nothing, ten million are as famous as it gets. */
export const popularity = (views: number) => scale(Math.log10(Math.max(1, views)));
const scale = (log: number) => Math.min(1, Math.max(0, (log - 2) / 5));

export class Fame {
  private readonly list: Float64Array;
  constructor(list = numbersIn(QRANK)) { this.list = list; }
  /** How popular an entry of Wikidata is, from 0 to 1. */
  of(entry: string | undefined): number {
    const id = /^Q\d+$/.test(entry ?? '') ? Number(entry!.slice(1)) : NaN, { list } = this;
    if (!id) return 0;
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < id * ROOM) lo = mid + 1; else hi = mid; }
    return Math.floor(list[lo] / ROOM) === id ? scale((list[lo] % ROOM) / PARTS) : 0;
  }
}
function numbersIn(path: string): Float64Array { const b = readFileSync(path); return new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }

/**
 * Whether an entry is about this place, and not about its owner or its subject: a warehouse is not the company, a plane on display
 * not the model. It has to be here, and be called something like it.
 */
export function isAbout(fact: Fact | undefined, p: { name: string; lon: number; lat: number }, radius = 0): boolean {
  if (fact?.lon === undefined || fact.lat === undefined || metersBetween(p.lon, p.lat, fact.lon, fact.lat) > Math.max(3000, radius * 2)) return false;
  const mine = new Set(words(p.name));
  return [fact.label, ...fact.also].some((n) => { const theirs = new Set(words(n)), both = [...mine].filter((w) => theirs.has(w)).length; return both > 0 && both >= Math.min(mine.size, theirs.size) * 0.6; });
}
/** The other names worth searching for. "Austin, Texas" says no more than "Austin". */
export function otherNames({ label, iata, also }: Fact, name: string): string[] {
  const known = new Set([words(name).join(' ')]), kept: string[] = [];
  for (const n of [iata ?? '', label, ...also]) {
    const plain = words(n).join(' ');
    if (!plain || known.has(plain) || n.length > 45 || n.startsWith(`${label},`) || n.startsWith(`${name},`)) continue;
    known.add(plain);
    if (kept.push(n) === 12) break;
  }
  return kept;
}

/** The prominence of towns, from 0 to 1, by their entry or by name and place. */
export function townFame(state: string): (name: string, lon: number, lat: number, entry?: string) => number {
  interface Town { name: string; state: string; wikidata: string | null; prominence: number; lon: number; lat: number }
  const towns = (JSON.parse(readFileSync(TOWNS, 'utf8')) as Town[]).filter((t) => t.state === state);
  const byEntry = new Map(towns.map((t) => [t.wikidata, t])), byName = Map.groupBy(towns, (t) => t.name);
  return (name, lon, lat, entry) => {
    const t = (entry && byEntry.get(entry)) || byName.get(name)?.find((x) => metersBetween(lon, lat, x.lon, x.lat) < 12000);
    return t ? t.prominence / 100 : 0;
  };
}
