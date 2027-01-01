/** What the voice says. When it says it is up to drive.ts. */
import { bearing } from './drive.ts';
import { ordinal, spoken, spokenDistance, spokenNumber } from './format.ts';
import { compass } from './graph.ts';
import type { Lane, Route, Step } from './router.ts';

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const road = (name: string) => spoken(name);

/** Which lanes to be in, such as "the left 2 lanes". Null if that cannot be said in a few words. */
export function laneWords(lanes: Lane[]): string | null {
  const good = lanes.flatMap((l, i) => (l.use ? [i] : [])), n = good.length, first = good[0], last = good[n - 1];
  if (n === 0 || n === lanes.length || last - first !== n - 1) return null;
  const some = (side: string) => (n === 1 ? `the ${side} lane` : `the ${side} ${n} lanes`);
  if (first === 0) return some('left');
  if (last === lanes.length - 1) return some('right');
  if (n === 1 && lanes.length === 3) return 'the middle lane';
  if (n === 1 && first === 1) return 'the second lane from the left';
  if (n === 1 && last === lanes.length - 2) return 'the second lane from the right';
  return null;
}
/** Lanes are worth a word when several will do, or when it is not the outer one that anyone would take for the turn. */
function lanesFor(s: Step): string | null {
  const words = s.lanes ? laneWords(s.lanes) : null;
  const obvious = (/left|u-turn/.test(s.kind) && words === 'the left lane') || (/right/.test(s.kind) && words === 'the right lane');
  return obvious ? null : words;
}

/** The turn itself, in small letters: "turn left onto Main Street". `short` leaves out where a sign says it goes. */
export function maneuver(route: Route, i: number, short = false): string {
  const s = route.steps[i], stays = s.name !== '' && route.steps[i - 1]?.name === s.name;
  const onto = s.into ? (s.name ? ` into ${road(s.name)}` : ' to arrive') : s.name === '' ? '' : stays ? ` to stay on ${road(s.name)}` : ` onto ${road(s.name)}`;
  const signs = s.toward?.split(' / ').filter((x) => x !== s.name).slice(0, 2).map(road).join(' and ');
  const toward = signs && !short ? ` toward ${signs}` : '';
  switch (s.kind) {
    case 'start': return '';
    case 'arrive': return '';
    case 'straight': return `continue${onto}`;
    case 'keep left': case 'keep right': {
      // Both sides go to the same place, so what matters is why to take this one.
      const saves = Math.round(s.saves ?? 0), minutes = Math.floor(saves / 60);
      if (saves > 0) return `stay ${s.kind.slice(5)}${s.deck ? ` for the ${s.deck} deck` : ''} to save ${minutes === 0 ? 'less than a minute' : `an estimated ${minutes} minute${minutes > 1 ? 's' : ''}`}`;
      return `${s.kind}${s.deck ? ` for the ${s.deck} deck of ${road(s.name)}` : onto}${toward}`;
    }
    case 'merge': return `merge${onto || ' onto the freeway'}`;
    case 'exit': return s.exit ? `take exit ${spokenNumber(s.exit)}${toward || (short || !s.name ? '' : ` for ${road(s.name)}`)}` : `take the exit${toward || (signs ? ` toward ${signs.split(' and ')[0]}` : onto)}`;
    case 'ramp': return `take the ramp${signs ? ` toward ${short ? signs.split(' and ')[0] : signs}` : onto}`;
    case 'roundabout': return s.nth ? `at the traffic circle, take the ${ordinal(s.nth)} exit${onto}` : `go around the roundabout${onto}`;
    case 'turnaround': return 'take the turnaround';
    case 'u-turn': return 'make a U-turn';
    default: return `${s.kind.includes(' ') ? `take a ${s.kind}` : `turn ${s.kind}`}${onto}`;
  }
}
/** The turn with the lanes for it, if they need saying. */
function withLanes(route: Route, i: number, short = false): string {
  const lanes = lanesFor(route.steps[i]), what = maneuver(route, i, short);
  // At a fork, the lanes say which way to keep.
  if (lanes && /^(keep|stay) \w+ (for|to (stay|save))/.test(what)) return `use ${lanes} ${what.replace(/^\w+ \w+ /, '')}`;
  return lanes && !what.startsWith('at the') ? `use ${lanes} to ${what}` : what;
}

/** What kind of stop there is right before a turn, if any. */
const haltAt = (s: Step) => (['exit', 'ramp', 'merge', 'roundabout', 'arrive'].includes(s.kind) ? null : s.light ? 'light' : s.stop ? 'stop sign' : null);
const destination = (s: Step, will: boolean) => {
  if (s.home) return will ? 'you will be home' : 'welcome home';
  const what = s.name ? road(s.name) : 'your destination';
  return s.side ? `${what} ${will ? 'will be' : 'is'} on the ${s.side}` : will ? `you will arrive at ${what}` : `you have arrived at ${what}`;
};

export const arrivedAt = (s: Step) => (s.home ? 'Welcome home' : `You have arrived at ${s.name ? road(s.name) : 'your destination'}`);

/** Ahead of a turn. `passed` is how many of the same kind of stop, a light or a stop sign, come before the one at the turn. */
export function ahead(route: Route, i: number, meters: number, passed: number): string {
  const s = route.steps[i], halt = haltAt(s), far = `In ${spokenDistance(meters)}`;
  if (s.kind === 'arrive') return `${far}, ${destination(s, true)}`;
  const what = withLanes(route, i);
  if (halt && meters < COUNTED) {
    if (passed === 0) return `At the next ${halt}, ${what}`;
    if (passed === 1) return `Go past this ${halt}, then at the next one, ${what}`;
  }
  return `${far}, ${what}`;
}
/** Lights further off than this, in meters, cannot be seen yet, so a distance says more. */
const COUNTED = 600;

/** At the turn. `then` also gives the one after it, which follows right away. */
export function atTurn(route: Route, i: number, then: boolean): string {
  const s = route.steps[i], halt = haltAt(s);
  if (s.kind === 'arrive') return upper(destination(s, false));
  const now = upper(halt ? `at the ${halt}, ${withLanes(route, i, true)}` : withLanes(route, i, true));
  return then ? `${now}. ${after(route, i + 1)}` : now;
}
/** A turn that comes right after another. */
function after(route: Route, i: number): string {
  const s = route.steps[i], halt = haltAt(s);
  return s.kind === 'arrive' ? `Then ${destination(s, true)}` : `Then ${halt ? `at the next ${halt}, ` : s.kind === 'roundabout' && s.nth ? 'at the traffic circle, ' : ''}you'll ${withLanes(route, i, true).replace('at the traffic circle, ', '')}`;
}

/** On setting off. `turn` is the way to turn from beside the road, such as out of a parking lot. */
export function setOff(route: Route, then: boolean, turn?: 'left' | 'right'): string {
  const { points, steps: [s] } = route, to = points.find((p) => p[0] !== points[0][0] || p[1] !== points[0][1]);
  // In a lot, it is up to the driver how to get out.
  if (s.way) return `Head ${s.way}${s.toward ? ` toward ${road(s.toward)}` : ''}`;
  const way = to ? ` ${compass(bearing(points[0], to))}` : '';
  const text = turn && s.name ? `Turn ${turn} onto ${road(s.name)}` : `Head${way}${s.name ? ` on ${road(s.name)}` : ''}`;
  return then ? `${text}. ${after(route, 1)}` : text;
}
/** At the beginning of a long stretch. */
export const carryOn = (name: string, meters: number) => `Continue${name ? ` on ${road(name)}` : ''} for ${spokenDistance(meters)}`;
