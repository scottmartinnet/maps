/** The steps of a route as a list: by leg, and on a long one by the big roads it takes. */
import type { Step } from './router.ts';

/** Steps shown as one until they are opened. Without a title they are just listed. */
export interface Part { title: string; steps: Step[] }
/** From one stop to the next. The last step is the arrival there. */
export interface LegSteps { parts: Part[]; meters: number; seconds: number; end: Step }

/** A leg this long, in meters, with more steps than this is shown in parts. */
const LONG = 40_000, MANY = 8;
/** A road driven for this many meters, and this share of the leg, has a part of its own. */
const BIG = 8000, SHARE = 0.01;

const sum = (steps: Step[], key: 'meters' | 'seconds') => steps.reduce((t, s) => t + s[key], 0);
export const size = (steps: Step[]) => ({ meters: sum(steps, 'meters'), seconds: sum(steps, 'seconds') });

/** Without the arrival. */
function partsOf(steps: Step[], end: Step): Part[] {
  const meters = sum(steps, 'meters'), big = steps.flatMap((s, i) => (s.name && s.meters >= Math.max(BIG, meters * SHARE) ? [i] : []));
  if (meters < LONG || steps.length <= MANY || big.length === 0) return [{ title: '', steps }];
  const parts: Part[] = [];
  /** Up to which step they are all in a part. */
  let done = 0;
  if (big[0] > 0) { parts.push({ title: `Get to ${steps[big[0]].name}`, steps: steps.slice(0, big[0]) }); done = big[0]; }
  big.forEach((first, k) => {
    // Already in the part before, as it is the same road.
    if (first < done) return;
    const { name } = steps[first];
    let last = first;
    for (const i of big.slice(k + 1)) { if (steps[i].name !== name) break; last = i; }
    while (steps[last + 1]?.name === name) last++;
    // What leads from one big road to the next belongs to the next.
    const exit = steps[last + 1]?.exit;
    parts.push({ title: `Follow ${name}${exit ? ` to exit ${exit}` : ''}`, steps: steps.slice(done, last + 1) });
    done = last + 1;
  });
  if (done < steps.length) parts.push({ title: `Drive to ${end.home ? 'your home' : end.name || 'the destination'}`, steps: steps.slice(done) });
  return parts;
}

export function legsOf(steps: Step[]): LegSteps[] {
  const legs: LegSteps[] = [];
  let from = 0;
  steps.forEach((s, i) => {
    if (s.kind !== 'arrive') return;
    const own = steps.slice(from, i);
    legs.push({ parts: partsOf(own, s), ...size(own), end: s });
    from = i + 1;
  });
  return legs;
}
