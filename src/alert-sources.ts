/** Who tells about trouble on the roads. Each source has its own format; to add one, write a `read` for it and put it on the list. */
import type { Box } from './places.ts';

/** What kind of trouble it is decides on the picture and on what is said. */
export type AlertKind = 'crash' | 'closure' | 'hazard' | 'stalled' | 'animals' | 'fire';
export interface RoadAlert {
  id: string; kind: AlertKind; lon: number; lat: number;
  /** In a few words, such as "Crash". */
  title: string;
  /** The address or crossing. */
  where: string;
  /** When it was reported, in milliseconds, if that is known. */
  since?: number;
  /** Only for cars that go about this way, in degrees. */
  heading?: number;
  /** The stretch of road that is closed. Without it there is no telling a closed road from one that is only crossed there, so then no one is warned on the way. */
  path?: [number, number][];
}
export interface AlertSource {
  name: string; site: string;
  /** Where it has alerts. Nobody is asked about anywhere else. */
  box: Box;
  /** All that are of concern now. The same for everyone, so that the source does not learn where someone is. Only one that is `local` gets to know the area. */
  read(signal: AbortSignal, area: Box): Promise<RoadAlert[]>;
  /** It tells only about the area it is asked for. */
  local?: boolean;
  /** How often to ask, in milliseconds, for one that is large and seldom changes. */
  every?: number;
}

type Found = [AlertKind, string];
const CLOSED = /^(?:(?:road|roadway|bridge|highway)(?: is)? )?(?:closed|blocked)\b|both directions (?:closed|blocked)|^seasonal closure/i;
/** What the words of an agency are about, or null if that is no trouble on the road, such as road work, a closed lane or a closed ramp, which would seem to be on the road beside it. */
export function classify(text: string): Found | null {
  const closed = text.split(/[,.]\s*/).some((part) => CLOSED.test(part)), has = (words: RegExp) => words.test(text);
  if (has(/crash|collision|accident|overturn|jackknife|hit (?:&|and) run/i)) return ['crash', 'Crash'];
  if (has(/\bramp|rest area|intermittent|no lanes blocked/i)) return null;
  const water = has(/flood|high.?water|water over/i);
  if (closed) return ['closure', water ? 'Closed, high water' : has(/season|winter/i) ? 'Closed for the season' : has(/bridge (?:is )?closed/i) ? 'Bridge closed' : 'Road closed'];
  if (has(/(?:vehicle|car|truck) fire|fire.{0,12}vehicle/i)) return ['fire', 'Vehicle fire'];
  if (has(/stalled|disabled|abandoned/i)) return ['stalled', 'Stalled vehicle'];
  if (has(/livestock|animal|cattle|\bdeer\b/i)) return ['animals', 'Animals on the road'];
  if (water) return ['hazard', 'High water'];
  if (has(/rock.?(?:fall|slide)|mud.?slide|land.?slide|mudRock/i)) return ['hazard', 'Rockfall'];
  if (has(/hazmat|hazardous material|spill/i)) return ['hazard', 'Spill'];
  if (has(/debris|obstruct/i)) return ['hazard', 'Debris'];
  if (has(/downed|tree|power line|wires/i)) return ['hazard', 'Something down on the road'];
  if (has(/washout|sunken|sinkhole|pothole/i)) return ['hazard', 'Damaged road'];
  return has(/hazard/i) ? ['hazard', 'Road hazard'] : null;
}
/** The one direction some words are about, in degrees. */
export function headingOf(text: string): number | undefined {
  const ways = new Set([...text.matchAll(/\b(?:([nsew])b|(north|south|east|west)(?:bound)?)\b/gi)].map((m) => 'nesw'.indexOf((m[1] ?? m[2])[0].toLowerCase()) * 90));
  return ways.size === 1 && !/both/i.test(text) ? [...ways][0] : undefined;
}
/** When a clock in some time zone showed this, in milliseconds. `text` is like "2027-01-02T00:53:36". */
export function zoned(text: string, timeZone: string): number {
  const as = Date.parse(`${text.slice(0, 19)}Z`);
  if (Number.isNaN(as)) return NaN;
  const shown = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' }).format(as);
  return 2 * as - Date.parse(`${shown.replace(' ', 'T')}Z`);
}
/** An alert, without what is not known of it. */
const alert = (id: string, [kind, title]: Found, [lon, lat]: [number, number], where: string, more: { since?: number; heading?: number; path?: [number, number][] } = {}): RoadAlert => ({
  id, kind, lon, lat, title, where, ...(more.since && { since: more.since }), ...(more.heading !== undefined && { heading: more.heading }), ...(more.path && { path: more.path }),
});

/** The words of the city's police and the county's sheriff. What is not on a road is left out, and so is a crash that everyone has driven away from. */
const AUSTIN: Record<string, [AlertKind, string] | null> = {
  'crash urgent': ['crash', 'Crash'], 'crash service': ['crash', 'Crash'], collision: ['crash', 'Crash'], 'collision with injury': ['crash', 'Crash'],
  'traffic fatality': ['crash', 'Crash'], 'auto/ ped': ['crash', 'Crash'],
  'collision/private property': null, 'collisn/ lvng scn': null, 'blocked driv/ hwy': null,
  'traffic hazard': ['hazard', 'Road hazard'], 'trfc hazd/ debris': ['hazard', 'Road hazard'], 'obstruct hwy': ['hazard', 'Road obstruction'],
  'stalled vehicle': ['stalled', 'Stalled vehicle'], 'loose livestock': ['animals', 'Loose livestock'], 'vehicle fire': ['fire', 'Vehicle fire'],
};
const WAYS: Record<string, [string, number]> = { NB: ['northbound', 0], EB: ['eastbound', 90], SB: ['southbound', 180], WB: ['westbound', 270] };
const KEPT = /^(FM|RM|US|SR|CR|N|S|E|W|NE|NW|SE|SW)$/;
/** An address of a dispatcher, such as "6406 N Ih 35 Svrd Sb", the way the map writes it. */
export function tidy(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/-blk\b/i, ' block of').replace(/^(\d+)-\d+ /, '$1 ').replace(/ \/ /g, ' at ').replace(/\bMc (?=[A-Z])/gi, 'Mc')
    .replace(/\b(?:IH|INT) ?(\d+)/gi, 'I-$1').replace(/\bSH (\d+)/gi, 'TX $1').replace(/(\b(?:US|TX) \d+) Hwy\b/gi, '$1').replace(/(\b[FR]M \d+) Rd\b/gi, '$1')
    .split(' ').map((w) => {
      const upper = w.toUpperCase();
      if (WAYS[upper]) return WAYS[upper][0];
      if (upper === 'SVRD') return 'frontage road';
      if (KEPT.test(upper) || /^(I-|TX$)/.test(upper)) return upper;
      if (/^(at|block|of|to|in|and|the|from|on|near|before|after|over|between|both|directions|(north|south|east|west)bound)$/i.test(w)) return w.toLowerCase();
      if (/^(sr|us|i|nf)-\d/i.test(w)) return upper;
      return /^\d[^/]*$/.test(w) ? w.toLowerCase() : w.toLowerCase().replace(/(^|[/(-])[a-z]/g, (c) => c.toUpperCase());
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
    return [{ id: r.traffic_report_id ?? `${lon} ${lat} ${since}`, kind, lon, lat, title, where: tidy(address), since, ...(way && { heading: way[1] }) }];
  });
}

/** Answers that are not what was asked for, such as an error in words, count as none at all. */
async function json(url: string, signal: AbortSignal) {
  const answer = await fetch(url, { signal, referrerPolicy: 'no-referrer' });
  if (!answer.ok) throw new Error(`${new URL(url).host} answered ${answer.status}`);
  return answer.json();
}


/** The layers of ArcGIS, which many agencies use. */
type Row = Record<string, string | number | null>;
interface Feature { attributes: Row; geometry?: { x?: number; y?: number; paths?: [number, number][][] } }
const query = (where: string, fields: string) => `query?${new URLSearchParams({ where, outFields: fields, outSR: '4326', f: 'json' })}`;
async function layer(url: string, where: string, fields: string, signal: AbortSignal): Promise<Feature[]> {
  const { features } = await json(`https://${url}/${query(where, fields)}`, signal);
  if (!Array.isArray(features)) throw new Error(`${url} has changed`);
  return features;
}
const words = (v: string | number | null | undefined) => String(v ?? '').trim();
/** Some of the points of a line: enough to tell whether a route follows it. */
const MOST = 60;
export function thin(line: [number, number][]): [number, number][] {
  const step = Math.max(1, Math.ceil(line.length / MOST));
  return line.filter((_, i) => i % step === 0 || i === line.length - 1).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}
type Shape = { type: string; coordinates: any };
/** Where a shape is best marked, and the line it follows, if any. Areas, such as those of a weather warning, are not on a road. */
function onRoad(shape: Shape): { at: [number, number]; path?: [number, number][] } | null {
  if (shape.type === 'Point') return { at: shape.coordinates };
  if (shape.type === 'MultiPoint') return { at: shape.coordinates[0] };
  const lines: [number, number][][] = shape.type === 'LineString' ? [shape.coordinates] : shape.type === 'MultiLineString' ? shape.coordinates : [];
  if (lines.length === 0) return null;
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a));
  return { at: longest[longest.length >> 1], path: thin(longest) };
}

/** Eight states share this system. Its words are like "I-25 southbound: Two right lanes closed, due to a crash". */
interface StateEvent { id: string; geometry: Shape; tooltip: string; startTime?: { time: number }; active?: boolean }
export function readState(events: StateEvent[], now = Date.now()): RoadAlert[] {
  return events.flatMap((e) => {
    const text = e.tooltip.replace(/<[^>]*>/g, '').replace(/,(?:\s*,)+/g, ',').replace(/\s+/g, ' ').trim(), since = e.startTime?.time;
    // Massachusetts begins with the place, as a sentence.
    const [, where, what] = (e.tooltip.startsWith('<div') ? /^(.+?)\. (.+)$/ : /^(.+?): (.+)$/).exec(text) ?? [], found = what ? classify(what) : null, place = onRoad(e.geometry);
    if (!found || !place || e.active === false || (since ?? 0) > now || /\bramp\b/i.test(where)) return [];
    const along = /^Road closed ((?:from|at) [^.]+)/.exec(what)?.[1];
    return [alert(e.id, found, place.at, along ? `${where} ${along}` : where, { since, heading: headingOf(where), path: found[0] === 'closure' ? place.path : undefined })];
  });
}
/** `about` are the kinds of events to get. All of them would be several megabytes. */
const state = (code: string, name: string, site: string, box: Box, about: string[], every?: number): AlertSource => ({
  name, site, box, every,
  read: async (signal) => (await Promise.all(about.map(async (a) => readState(await json(`https://${code}tg.carsprogram.org/events_v1/api/eventMapFeatures?eventClassifications=${a}`, signal))))).flat(),
});

/** Sentences like "Pothole on I-75 Southbound at SR 31. Right lane blocked.", which Arizona and Georgia have. */
export function read511(features: Feature[], now = Date.now()): RoadAlert[] {
  return features.flatMap(({ attributes: a, geometry: g }) => {
    const said = words(a.Description), where = / on (.+?)\.(?:\s|$)/.exec(said)?.[1], closed = a.EventType === 'closures', at: [number, number] = [g?.x ?? 0, g?.y ?? 0];
    if (!where || !at[0] || Number(a.StartDate) > now || (a.PlannedEndDate && Number(a.PlannedEndDate) < now) || /\bramp\b/i.test(said)) return [];
    const found: Found | null = closed ? classify(`Road closed, ${said}`) : classify(said), way = words(a.DirectionOfTravel);
    return found ? [alert(words(a.ID), found, at, tidy(where.replace(/\bat (?=before|after|near)/i, '').replace(/^the (?:left|right) shoulder on /i, '').replace(/ \((?:mp|exit) [^)]*\)/i, '')), { since: Number(a.StartDate), heading: headingOf(/^[nsew]$/i.test(way) ? `${way}b` : way) })] : [];
  });
}
const FIELDS_511 = 'ID,Description,DirectionOfTravel,EventType,StartDate,PlannedEndDate';

export function readKentucky(features: Feature[]): RoadAlert[] {
  return features.flatMap(({ attributes: a, geometry: g }) => {
    // The list goes back a day. What is not over was seen just now.
    const over = Number(a.updateTS) - Number(a.EndDate) > 600_000, found = classify(`${words(a.Source_Type)}, ${words(a.Description)}`), road = words(a.RoadName).replace(/ NC$/, '');
    if (over || !found || !g?.x || !g.y || /\bramp\b/i.test(road)) return [];
    const where = [tidy(road), words(a.City) || `${words(a.County)} County`].join(', ');
    return [alert(words(a.EventId), found, [g.x, g.y], where, { since: Number(a.DurationMin) < 1400 ? Number(a.BeginDate) : undefined, heading: headingOf(road) })];
  });
}
export function readOregon(features: Feature[]): RoadAlert[] {
  return features.flatMap(({ attributes: a, geometry: g }) => {
    const found = /^(RW|MS)$/.test(words(a.attributes_eventTypeId)) ? null : classify(`${words(a.attributes_eventSubTypeName)}, ${words(a.attributes_comments)}`);
    return found && g?.x && g.y ? [alert(words(a.attributes_incidentId), found, [g.x, g.y], words(a.attributes_beginMarker), { heading: headingOf(words(a.attributes_incidentDirection)) })] : [];
  });
}
export function readCarolina(features: Feature[], now = Date.now()): RoadAlert[] {
  return features.flatMap(({ attributes: a, geometry: g }) => {
    const text = `${words(a.EventSubType)}, ${words(a.Location)}`, found = classify(a.EventType === 'closures' ? `Road closed, ${text}` : text);
    if (!found || !g?.x || !g.y || Number(a.StartDateTime) > now || (a.EndDateTime && Number(a.EndDateTime) < now)) return [];
    return [alert(words(a.Id), found, [g.x, g.y], `${words(a.Road)}, ${words(a.CountyName)} County`, { since: Number(a.StartDateTime), heading: headingOf(words(a.Direction)) })];
  });
}
export function readOhio(rows: { Id: string; Latitude: number; Longitude: number; Location: string; Category: string; Description: string; RoadStatus: string }[]): RoadAlert[] {
  return rows.flatMap((r) => {
    const closed = r.RoadStatus === 'Closed' && /both directions/i.test(r.Description), found = classify(closed ? `${r.Category}, road closed, ${r.Description}` : `${r.Category}, ${r.Description}`);
    const both = /both directions/i.test(r.Description);
    return found ? [alert(r.Id, found, [r.Longitude, r.Latitude], r.Location.replace(/\.$/, ''), { heading: both ? undefined : headingOf(r.Location) })] : [];
  });
}
/** Iowa writes each of its events twice. */
export function readIowa(features: Feature[]): RoadAlert[] {
  const once = new Map<string, RoadAlert>();
  for (const { attributes: a, geometry: g } of features) {
    const found = classify(`${words(a.phrase)}, ${words(a.cause)}`), day = words(a.IssueDate), hour = words(a.IssueTime).padStart(6, '0'), road = words(a.Route);
    const since = zoned(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T${hour.slice(0, 2)}:${hour.slice(2, 4)}:${hour.slice(4)}`, 'America/Chicago');
    if (found && g?.x && g.y) once.set(words(a.ID), alert(words(a.ID), found, [g.x, g.y], road, { since, heading: headingOf(road) }));
  }
  return [...once.values()];
}
export function readWashington(features: Feature[]): RoadAlert[] {
  return features.flatMap(({ attributes: a, geometry: g }) => {
    const line = g?.paths?.reduce((p, q) => (q.length > p.length ? q : p)), at: [number, number] | undefined = line ? line[line.length >> 1] : g?.x && g.y ? [g.x, g.y] : undefined;
    const found = classify(Number(a.RoadClosedFlag) === 1 ? `Road closed, ${words(a.HeadlineMessage)}` : words(a.HeadlineMessage)), way = words(a.RoadDirection);
    if (!found || !at) return [];
    return [alert(words(a.OBJECTID), found, at, `${words(a.Road)} ${way.toLowerCase()}`.replace('both directions', 'in both directions'), { heading: headingOf(way), path: line && found[0] === 'closure' ? thin(line) : undefined })];
  });
}
export function readDelaware(list: { id: string; timestamp: string; type: { code: string; name: string }; where: { location: string; lon: number; lat: number } }[]): RoadAlert[] {
  return list.flatMap(({ id, timestamp, type, where: { location, lon, lat } }) => {
    const shut = /\bclosed\b/i.test(location) && !/\blanes?\b|\bturn\b|ferry|shoulder/i.test(location), found = classify(shut ? `Road closed, ${location}` : `${type.name}, ${location}`);
    return found && lon && lat ? [alert(id, found, [lon, lat], tidy(location.replace(/:? ?(?:is )?(?:road )?closed/i, '').replace(/ due to .*|\.$/i, '')), { since: Date.parse(timestamp), heading: headingOf(location.replace('/', ' ')) })] : [];
  });
}
/** Only closures that the crew on the road has confirmed. Most of the list is planned work. */
interface Closure { location: { travelFlowDirection: string; begin: Record<string, string>; end: Record<string, string> }; closure: Record<string, any> }
export function readCaltrans(list: { lcs: Closure }[]): RoadAlert[] {
  return list.flatMap(({ lcs: { location: { travelFlowDirection: way, begin: b, end: e }, closure: c } }) => {
    const on = c.typeOfClosure === 'Full' && c.code1097.isCode1097 === 'true' && c.code1098.isCode1098 !== 'true', from: [number, number] = [Number(b.beginLongitude), Number(b.beginLatitude)], to: [number, number] = [Number(e.endLongitude), Number(e.endLatitude)];
    if (!on || !/^(Mainline|Conventional Hwy)$/.test(c.facility) || !from[0]) return [];
    return [alert(`${c.closureID} ${c.logNumber}`, ['closure', 'Road closed'], from, `${b.beginRoute} at ${b.beginLocationName}, ${b.beginNearbyPlace}`, { since: Number(c.code1097.code1097Timestamp.code1097Epoch) * 1000, heading: headingOf(way), path: to[0] ? [from, to] : undefined })];
  });
}
/** The districts whose lists are about a megabyte or less. That of Los Angeles has ten. */
const caltrans = ([district, box]: [number, Box]): AlertSource => ({
  name: 'Caltrans', site: 'https://cwwp2.dot.ca.gov/documentation/lcs/lcs.htm', box, every: 1800_000,
  read: async (signal) => readCaltrans((await json(`https://cwwp2.dot.ca.gov/data/d${district}/lcs/lcsStatusD${String(district).padStart(2, '0')}.json`, signal)).data),
});
/** Dispatchers of a city. `rows` gives for each call its words, where it is and when it came in. */
const calls = (rows: { id: string; said: string; at: [number, number]; where: string; since: number }[], lasts = Infinity, now = Date.now()): RoadAlert[] =>
  rows.flatMap(({ id, said, at, where, since }) => {
    const found = classify(said) ?? (/traffic (?:problem|hazard)/i.test(said) ? ['hazard', 'Road hazard'] as Found : null);
    return found && at[0] && at[1] && now - since < lasts ? [alert(id, found, at, tidy(where), { since })] : [];
  });

export const SOURCES: AlertSource[] = [
  {
    name: 'City of Austin', site: 'https://data.austintexas.gov/d/dx9v-zd7x', box: [-98.2, 30, -97.35, 30.65],
    read: async (signal) => readAustin(await json("https://data.austintexas.gov/resource/dx9v-zd7x.json?$where=traffic_report_status='ACTIVE'&$order=published_date DESC&$limit=500", signal)),
  },
  {
    name: 'City of Fort Worth', site: 'https://data.fortworthtexas.gov', box: [-97.6, 32.55, -97.03, 33.05],
    read: async (signal) => calls((await layer('services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/CFW_Current_Traffic_Accidents/FeatureServer/0', '1=1', 'ID,Description,Address,CreationTime', signal))
      .map(({ attributes: a, geometry: g }) => ({ id: words(a.ID), said: words(a.Description), at: [g?.x ?? 0, g?.y ?? 0], where: words(a.Address), since: Number(a.CreationTime) }))),
  },
  {
    name: 'Arizona DOT', site: 'https://www.az511.gov', box: [-114.9, 31.3, -109, 37.05],
    read: async (signal) => read511(await layer('services6.arcgis.com/clPWQMwZfdWn4MQZ/arcgis/rest/services/ADOT_Traffic_Events/FeatureServer/0', "EventType IN ('closures','accidentsAndIncidents')", FIELDS_511, signal)),
  },
  ...([[1, [-124.5, 38.7, -122.3, 42.05]], [2, [-123.9, 39.6, -119.9, 42.05]], [3, [-122.5, 38, -119.8, 40.2]], [5, [-122.4, 34.3, -119.4, 37.3]], [6, [-121, 34.7, -117.9, 37.8]], [9, [-119.7, 34.8, -115.6, 38.8]], [10, [-121.7, 36.7, -119.2, 38.9]], [11, [-117.7, 32.5, -114.4, 33.5]]] as [number, Box][]).map(caltrans),
  {
    name: 'San Francisco police', site: 'https://data.sf.gov/d/gnap-fj3t', box: [-122.53, 37.7, -122.35, 37.84],
    read: async (signal) => calls((await json(`https://data.sf.gov/resource/gnap-fj3t.json?${new URLSearchParams({ $where: "call_type_final in('518','518HR','519','519HR','586') and close_datetime is null", $order: 'received_datetime DESC', $limit: '200' })}`, signal) as any[])
      .map((r) => ({ id: r.id, said: r.call_type_final === '586' ? 'Traffic hazard' : 'Crash', at: r.intersection_point?.coordinates ?? [0, 0], where: (r.intersection_name ?? '').replace('\\', '/'), since: zoned(r.received_datetime, 'America/Los_Angeles') })), 3 * 3600_000),
  },
  {
    name: 'Ventura County', site: 'https://www.vcpublicworks.org', box: [-119.5, 34, -118.6, 34.95],
    read: async (signal) => (await layer('services5.arcgis.com/LU8yNTyyh8FrdvWy/arcgis/rest/services/ActiveRoadClosures/FeatureServer/0', "RoadStatus='Closed'", 'OBJECTID,RoadName,From_,To_', signal))
      .flatMap(({ attributes: a, geometry: g }) => (g?.x && g.y ? [alert(words(a.OBJECTID), ['closure', 'Road closed'], [g.x, g.y], `${words(a.RoadName)} from ${words(a.From_)} to ${words(a.To_)}`)] : [])),
  },
  state('co', 'Colorado DOT', 'https://www.cotrip.org', [-109.1, 36.9, -102, 41.05], ['roadReports']),
  {
    name: 'DelDOT', site: 'https://deldot.gov/map/', box: [-75.8, 38.4, -75, 39.85],
    read: async (signal) => readDelaware((await json('https://tmc.deldot.gov/json/advisory.json', signal)).advisories),
  },
  {
    name: 'Georgia DOT', site: 'https://511ga.org', box: [-85.65, 30.35, -80.8, 35.05],
    read: async (signal) => read511(await layer('services1.arcgis.com/2iUE8l8JKrP2tygQ/arcgis/rest/services/GDOT_511_Events_Public_View/FeatureServer/0', "EventType IN ('closures','accidentsAndIncidents')", FIELDS_511, signal)),
  },
  {
    name: 'Illinois DOT', site: 'https://www.gettingaroundillinois.com', box: [-91.55, 36.95, -87.4, 42.55],
    read: async (signal) => (await layer('services2.arcgis.com/aIrBD8yn1TDTEXoz/arcgis/rest/services/ClosureIncidents/FeatureServer/0', "ConstructionType='ROAD CLOSED'", 'ID,Location,StartDate', signal))
      .flatMap(({ attributes: a, geometry: g }) => (g?.x && g.y && !/ramp/i.test(words(a.Location)) ? [alert(words(a.ID), ['closure', 'Road closed'], [g.x, g.y], tidy(words(a.Location).replace(/(?<!\bI)-/g, ', ')), { since: Number(a.StartDate) })] : [])),
  },
  state('in', 'Indiana DOT', 'https://511in.org', [-88.15, 37.7, -84.75, 41.8], ['incidents']),
  {
    name: 'Iowa DOT', site: 'https://511ia.org', box: [-96.7, 40.35, -90.1, 43.55],
    read: async (signal) => readIowa(await layer('services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/CARS511_Iowa_View/FeatureServer/0', "STYLE IN ('closure','priority_closure') OR cause LIKE '%crash%'", 'ID,phrase,cause,Route,IssueDate,IssueTime', signal)),
  },
  state('ks', 'Kansas DOT', 'https://www.kandrive.gov', [-102.1, 36.95, -94.55, 40.05], ['roadReports', 'roadClosures'], 600_000),
  {
    name: 'Kentucky Transportation Cabinet', site: 'https://goky.ky.gov', box: [-89.6, 36.45, -81.9, 39.2],
    read: async (signal) => readKentucky(await layer('services2.arcgis.com/CcI36Pduqd0OR4W9/arcgis/rest/services/kytc_incidents_reports_24hr/FeatureServer/0', "KYTC_Type<>'Work Zone'", 'EventId,Source_Type,Description,RoadName,City,County,updateTS,BeginDate,EndDate,DurationMin', signal)),
  },
  {
    name: 'Las Vegas police', site: 'https://opendata-lvmpd.hub.arcgis.com', box: [-115.5, 35.8, -114.8, 36.45],
    read: async (signal) => calls((await layer('services.arcgis.com/jjSk6t82vIntwDbs/arcgis/rest/services/LVMPD_Traffic_CFS_view/FeatureServer/6', '1=1', 'event_number,event_description,location,latitude,longitude,event_date', signal))
      .map(({ attributes: a }) => ({ id: words(a.event_number), said: words(a.event_description), at: [Number(a.longitude), Number(a.latitude)], where: words(a.location), since: Number(a.event_date) }))),
  },
  state('ma', 'MassDOT', 'https://mass511.com', [-73.55, 41.2, -69.85, 42.9], ['roadReports']),
  state('mn', 'Minnesota DOT', 'https://511mn.org', [-97.3, 43.45, -89.45, 49.45], ['roadReports', 'incidents']),
  state('ne', 'Nebraska DOT', 'https://www.511.nebraska.gov', [-104.1, 39.95, -95.3, 43.05], ['roadReports']),
  {
    name: 'Charlotte-Mecklenburg police', site: 'https://cmpdinfo.charlottenc.gov', box: [-81.1, 35, -80.55, 35.52],
    read: async (signal) => calls((await json('https://cmpdinfo.charlottenc.gov/api/v2.1/traffic', signal) as any[])
      .map((r) => ({ id: r.eventNo, said: r.typeDescription, at: [r.longitude, r.latitude], where: r.address.replace(' & ', ' / '), since: zoned(r.eventDateTime, 'America/New_York') }))),
  },
  {
    name: 'North Carolina DOT', site: 'https://drivenc.gov', box: [-84.35, 33.8, -75.4, 36.6],
    read: async (signal) => readCarolina(await layer('services.arcgis.com/NuWFvHYDMVmmxMeM/arcgis/rest/services/NCDOT_TIMSIncidentsByIncidentType/FeatureServer/0', "EventType<>'roadwork'", 'Id,Road,EventType,EventSubType,Location,CountyName,Direction,StartDateTime,EndDateTime', signal)),
  },
  { name: 'Ohio DOT', site: 'https://www.ohgo.com', box: [-84.85, 38.4, -80.5, 42], read: async (signal) => readOhio(await json('https://api.ohgo.com/roadmarkers/incidents', signal)) },
  {
    name: 'Oregon DOT', site: 'https://tripcheck.com', box: [-124.6, 41.95, -116.4, 46.3],
    read: async (signal) => readOregon(await layer('services.arcgis.com/uUvqNMGPm7axC2dD/arcgis/rest/services/ODOT_Traffic_Incidents/FeatureServer/0', '1=1', 'attributes_incidentId,attributes_eventTypeId,attributes_eventSubTypeName,attributes_comments,attributes_beginMarker,attributes_incidentDirection', signal)),
  },
  state('tn', 'Tennessee DOT', 'https://smartway.tn.gov', [-90.35, 34.95, -81.6, 36.7], ['roadReports']),
  {
    name: 'Seattle fire department', site: 'https://data.seattle.gov/d/kzjm-xkqj', box: [-122.46, 47.48, -122.22, 47.75],
    // Nothing tells when a call is over.
    read: async (signal) => calls((await json(`https://data.seattle.gov/resource/kzjm-xkqj.json?${new URLSearchParams({ $where: "type like 'MVI%' or type='Car Fire'", $order: 'datetime DESC', $limit: '40' })}`, signal) as any[])
      .map((r) => ({ id: r.incident_number, said: r.type === 'Car Fire' ? 'Vehicle fire' : 'Crash', at: [Number(r.longitude), Number(r.latitude)], where: r.address, since: zoned(r.datetime, 'America/Los_Angeles') })), 3600_000),
  },
  {
    name: 'Washington State DOT', site: 'https://wsdot.com/travel/real-time/map/', box: [-124.8, 45.5, -116.9, 49.05],
    read: async (signal) => (await Promise.all([0, 1, 2].map(async (n) => readWashington(await layer(`data.wsdot.wa.gov/arcgis/rest/services/TravelInformation/TravelInfoRoadAlerts/FeatureServer/${n}`, "RoadClosedFlag=1 OR EventCategoryDescription='Incident'", 'OBJECTID,Road,RoadDirection,HeadlineMessage,RoadClosedFlag', signal)).map((a) => ({ ...a, id: `${n} ${a.id}` }))))).flat(),
  },
];
