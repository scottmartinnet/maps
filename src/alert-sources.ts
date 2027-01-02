/** Who tells about trouble on the roads. Each source has its own format; to add one, write a `read` for it and put it on the list. */
import type { Box } from './places.ts';

/** What kind of trouble it is decides on the picture and on what is said. */
export type AlertKind = 'crash' | 'hazard' | 'stalled' | 'animals' | 'fire';
export interface RoadAlert {
  id: string; kind: AlertKind; lon: number; lat: number;
  /** In a few words, such as "Crash". */
  title: string;
  /** The address or crossing. */
  where: string;
  /** When it was reported, in milliseconds. */
  since: number;
  /** Only for cars that go about this way, in degrees. */
  heading?: number;
}
export interface AlertSource {
  name: string; site: string;
  /** Where it has alerts. Nobody is asked about anywhere else. */
  box: Box;
  /** All that are of concern now. The same for everyone, so that the source does not learn where someone is. */
  read(signal: AbortSignal): Promise<RoadAlert[]>;
}

/** The words of the city's police and the county's sheriff. What is not on a road is left out, and so is a crash that everyone has driven away from. */
const AUSTIN: Record<string, [AlertKind, string] | null> = {
  'crash urgent': ['crash', 'Crash'], 'crash service': ['crash', 'Crash'], collision: ['crash', 'Crash'], 'collision with injury': ['crash', 'Crash'],
  'traffic fatality': ['crash', 'Crash'], 'auto/ ped': ['crash', 'Crash'],
  'collision/private property': null, 'collisn/ lvng scn': null, 'blocked driv/ hwy': null,
  'traffic hazard': ['hazard', 'Road hazard'], 'trfc hazd/ debris': ['hazard', 'Road hazard'], 'obstruct hwy': ['hazard', 'Road obstruction'],
  'stalled vehicle': ['stalled', 'Stalled vehicle'], 'loose livestock': ['animals', 'Loose livestock'], 'vehicle fire': ['fire', 'Vehicle fire'],
};
const WAYS: Record<string, [string, number]> = { NB: ['northbound', 0], EB: ['eastbound', 90], SB: ['southbound', 180], WB: ['westbound', 270] };
const KEPT = /^(FM|RM|US|N|S|E|W|NE|NW|SE|SW)$/;
/** An address of theirs, such as "6406 N Ih 35 Svrd Sb", the way the map writes it. */
export function austinAddress(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/-blk\b/i, ' block of').replace(/^(\d+)-\d+ /, '$1 ').replace(/ \/ /g, ' at ').replace(/\bMc (?=[A-Z])/gi, 'Mc')
    .replace(/\bIH (\d+)/gi, 'I-$1').replace(/\bSH (\d+)/gi, 'TX $1').replace(/(\b(?:US|TX) \d+) Hwy\b/gi, '$1').replace(/(\b[FR]M \d+) Rd\b/gi, '$1')
    .split(' ').map((w) => {
      const upper = w.toUpperCase();
      if (WAYS[upper]) return WAYS[upper][0];
      if (upper === 'SVRD') return 'frontage road';
      if (KEPT.test(upper) || /^(I-|TX$)/.test(upper)) return upper;
      if (/^(at|block|of|to)$/i.test(w)) return w.toLowerCase();
      return /\d/.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(' ');
}
export function readAustin(rows: Record<string, string | undefined>[]): RoadAlert[] {
  return rows.flatMap((r) => {
    const said = (r.issue_reported ?? '').trim(), known = AUSTIN[said.toLowerCase()], lon = Number(r.longitude), lat = Number(r.latitude), since = Date.parse(r.published_date ?? '');
    if (known === null || !said || !lon || !lat || Number.isNaN(since)) return [];
    // A word that is new to us is still of use.
    const [kind, title] = known ?? ['hazard', said.charAt(0).toUpperCase() + said.slice(1).toLowerCase()], address = r.address ?? '';
    // At a crossing it is about one of the roads only, and there is no telling which.
    const way = /\/| to /i.test(address) ? undefined : WAYS[/\b([NSEW]B)$/i.exec(address.trim())?.[1].toUpperCase() ?? ''];
    return [{ id: r.traffic_report_id ?? `${lon} ${lat} ${since}`, kind, lon, lat, title, where: austinAddress(address), since, ...(way && { heading: way[1] }) }];
  });
}

/** Answers that are not what was asked for, such as an error in words, count as none at all. */
async function json(url: string, signal: AbortSignal) {
  const answer = await fetch(url, { signal, referrerPolicy: 'no-referrer' });
  if (!answer.ok) throw new Error(`${new URL(url).host} answered ${answer.status}`);
  return answer.json();
}

export const SOURCES: AlertSource[] = [
  {
    name: 'City of Austin', site: 'https://data.austintexas.gov/d/dx9v-zd7x', box: [-98.2, 30, -97.35, 30.65],
    read: async (signal) => readAustin(await json("https://data.austintexas.gov/resource/dx9v-zd7x.json?$where=traffic_report_status='ACTIVE'&$order=published_date DESC&$limit=500", signal)),
  },
];
