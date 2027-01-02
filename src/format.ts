import { STATES } from './states.ts';
import type { IconName } from './dom.ts';
import type { Lane, Reason, Route, Step } from './router.ts';
import type { Units } from './store.ts';

export const REASONS: Record<Reason, string> = {
  unprotectedLeft: 'Left with no light', turn: 'Turn', uTurn: 'Turning around', frontageRoad: 'Frontage road',
  tollRoad: 'Toll road', highway: 'Freeway', cutThrough: 'Cutting through', unpaved: 'Unpaved road', closedRoad: 'Closed road',
  openLeft: 'Left across traffic, no light', openCrossing: 'Crossing traffic, no light', litLeft: 'Left at a light', bend: 'Sharp bend',
};

export function duration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}
/** When a trip ends, by the clock. The day is given unless it is today. */
export function arrival(seconds: number, now = new Date()): string {
  const end = new Date(now.getTime() + seconds * 1000), today = end.toDateString() === now.toDateString();
  return end.toLocaleTimeString([], { weekday: today ? undefined : 'short', hour: 'numeric', minute: '2-digit' });
}
/** A place's address as someone would write it down. Without a number in front, the title belongs to it. */
export const addressOf = ({ title, detail }: { title: string; detail: string }) => (/^-?\d/.test(detail) ? detail : [title, detail].filter(Boolean).join(', '));
let metric = false;
/** A speed, given in miles per hour. */
export const speed = (mph: number): number => Math.round(metric ? mph * 1.609344 : mph);
export const speedUnit = () => (metric ? 'km/h' : 'mph');
export function setUnits(units: Units) { metric = units === 'km'; }
export function distance(meters: number): string {
  if (metric) return meters < 950 ? `${Math.max(10, Math.round(meters / 10) * 10)} m` : `${(meters / 1000).toFixed(meters < 9950 ? 1 : 0)} km`;
  const miles = meters / 1609.344;
  return miles < 0.1 ? `${Math.max(10, Math.round((meters * 3.28084) / 10) * 10)} ft` : `${miles.toFixed(miles < 10 ? 1 : 0)} mi`;
}
/** The width of a pixel of a picture. */
export function pixelSize(meters: number): string {
  const [size, unit] = metric ? (meters < 1 ? [meters * 100, 'cm'] : [meters, 'm']) : meters < 0.3 ? [meters * 39.3701, 'inches'] : [meters * 3.28084, 'feet'], round = Math.round(size);
  return `${round.toLocaleString('en-US')} ${round === 1 && unit === 'feet' ? 'foot' : unit} per pixel`;
}
/** A distance the way someone in the passenger seat would say it. */
export function spokenDistance(meters: number): string {
  if (metric) {
    if (meters < 950) return `${Math.max(50, Math.round(meters / 50) * 50)} meters`;
    const km = meters < 4750 ? Math.round(meters / 500) / 2 : Math.round(meters / 1000);
    return km === 1 ? '1 kilometer' : `${km} kilometers`;
  }
  const miles = meters / 1609.344;
  if (miles < 0.21) return `${Math.max(50, Math.round((meters * 3.28084) / 100) * 100).toLocaleString('en-US')} feet`;
  if (miles < 0.9) return miles < 0.375 ? 'a quarter mile' : miles < 0.625 ? 'half a mile' : 'three quarters of a mile';
  const rounded = miles < 2.75 ? Math.round(miles * 2) / 2 : Math.round(miles);
  return rounded === 1 ? 'a mile' : rounded === 1.5 ? 'a mile and a half' : `${rounded} miles`;
}
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const pair = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : ''));
/** Road, exit and house numbers are said in pairs: 290 is "two ninety", 1325 "thirteen twenty-five", 237A "two thirty-seven-A". */
export const spokenNumber = (text: string) => text.replace(/(?<![\d,.])(\d{1,2})(\d\d)([A-Z]?)\b(?![,.]\d)/g, (_, a: string, b: string, letter: string) => {
  const head = Number(a), rest = Number(b);
  const end = rest ? ` ${rest < 10 ? 'oh ' : ''}${pair(rest)}` : head % 10 ? ' hundred' : '';
  return `${end || head < 10 ? pair(head) : `${pair(head / 10)} thousand`}${end}${letter && `-${letter}`}`;
});
/** Such as "OK 3" or "ME 9", which a voice would read as words. */
const STATE_ROAD = new RegExp(`\\b(?:SH|SR|${Object.keys(STATES).join('|')}) (\\d)`, 'g');
/** Road names as they are said. */
export const spoken = (text: string) => spokenNumber(text.replace(/\bI (\d)/g, 'I-$1').replace(/\bUS (\d)/g, 'U.S. $1').replace(STATE_ROAD, 'Highway $1')
  .replace(/\b(FM|RM|CR) (\d)/g, (_, k: string, n: string) => `${k[0]} ${k[1]} ${n}`).replace(/ [\/&] /g, ' and '));

const TURN_ICONS: Record<Step['kind'], IconName> = {
  start: 'start', arrive: 'arrive', left: 'left', right: 'right', 'slight left': 'slightLeft', 'slight right': 'slightRight',
  'sharp left': 'sharpLeft', 'sharp right': 'sharpRight', straight: 'straight', 'keep left': 'slightLeft', 'keep right': 'slightRight', 'u-turn': 'turnaround', turnaround: 'turnaround',
  exit: 'slightRight', ramp: 'slightRight', merge: 'merge', roundabout: 'roundabout',
};
const LANE_ICONS: Record<string, IconName> = {
  left: 'left', right: 'right', slight_left: 'slightLeft', slight_right: 'slightRight', sharp_left: 'sharpLeft', sharp_right: 'sharpRight', reverse: 'turnaround',
};
/** One arrow for a lane: the one for this turn if it has several. */
export const laneIcon = (l: Lane, kind: Step['kind']): IconName => {
  const mine = l.use ? l.ways.find((w) => w.replace('_', ' ') === kind || LANE_ICONS[w] === TURN_ICONS[kind]) : undefined;
  return LANE_ICONS[mine ?? l.ways[0]] ?? 'straight';
};
export const stepIcon = (s: Step): IconName => {
  if (s.kind === 'arrive' && s.side) return s.side === 'left' ? 'arriveLeft' : 'arriveRight';
  return s.kind === 'roundabout' && s.turn !== undefined ? `roundabout ${Math.round(s.turn / 15) * 15}` : TURN_ICONS[s.kind];
};

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
export const ordinal = (n: number) => ORDINALS[n - 1] ?? `${n}th`;

export function stepText(s: Step): string {
  const road = s.name || 'an unnamed road';
  switch (s.kind) {
    case 'start': return s.way ? `Head ${s.way}${s.toward ? ` toward ${s.toward}` : ''}` : `Start on ${road}`;
    case 'arrive': return s.home ? 'Arrive home' : s.name ? `Arrive at ${s.name}` : 'Arrive';
    case 'straight': return `Continue onto ${road}`;
    case 'exit': case 'ramp': {
      // Signs can list many places. The first two will do.
      const toward = s.toward?.split(' / ').filter((x) => x !== s.name).slice(0, 2).join(' / ');
      return `Take ${s.exit ? `exit ${s.exit}` : `the ${s.kind}`}${s.name ? ` to ${road}` : ''}${toward ? ` toward ${toward}` : ''}`;
    }
    case 'merge': return `Merge onto ${road}`;
    case 'keep left': case 'keep right': {
      const toward = s.toward?.split(' / ').filter((x) => x !== s.name).slice(0, 2).join(' / ');
      return `K${s.kind.slice(1)} ${s.deck ? `for the ${s.deck} deck of` : 'on'} ${road}${toward ? ` toward ${toward}` : ''}`;
    }
    case 'roundabout': return s.nth ? `At the roundabout, take the ${ordinal(s.nth)} exit onto ${road}` : `Go around the roundabout to ${road}`;
    case 'turnaround': return 'Take the turnaround';
    case 'u-turn': return `Turn around on ${road}`;
    default: return `${s.kind.startsWith('slight') ? s.kind.replace('slight', 'Bear') : `Turn ${s.kind}`}${s.into ? (s.name ? ` into ${s.name}` : ' to arrive') : ` onto ${road}`}${s.light ? ' at the light' : ''}`;
  }
}

/** The road a route is known by: its longest one, preferring roads the other routes do not use. */
export function mainRoad(route: Route, others: Route[]): string {
  const longest = (steps: Step[]) => {
    const total = new Map<string, number>();
    for (const s of steps) if (s.name) total.set(s.name, (total.get(s.name) ?? 0) + s.meters);
    return [...total].sort((a, b) => b[1] - a[1])[0];
  };
  const theirs = new Set(others.flatMap((r) => r.steps.map((s) => s.name)));
  const own = longest(route.steps.filter((s) => !theirs.has(s.name)));
  const any = longest(route.steps);
  return (own && any && own[1] > 0.15 * route.meters ? own : any)?.[0] ?? '';
}
