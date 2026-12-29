/** Reads tags that only hold at certain times, such as "no @ (Mo-Fr 07:00-09:00)". */
import { readTimes } from '../src/clock.ts';
import type { Tags } from './graph-builder.ts';

/** Only times and dates. Not the weather, the weight of a truck, or whether children are around. */
const TIMES = /^(?:24\/7|\d{1,2}:\d{2}|\d+|[-+:,; ]|\[-?\d\]|days?|\b(?:mo|tu|we|th|fr|sa|su|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ph|sunrise|sunset|dawn|dusk|off|week)\b)+$/i;
const known = new Map<string, string | null>();
/** The times in a form that can be read later, or null if they are something else. */
export function timesOf(text: string): string | null {
  let times = known.get(text);
  if (times !== undefined) return times;
  // Nobody knows the holidays of every school.
  times = text.replace(/[,;]?\s*\bSH\b(\s+off)?/gi, '').trim().replace(/^\((.*)\)$/, '$1').trim();
  if (!times || !TIMES.test(times)) times = null;
  else try { readTimes(times, -97.7, 30.3).getState(new Date(2027, 0, 1)); } catch { times = null; }
  known.set(text, times);
  return times;
}
/** The parts of a conditional tag: what holds, and when. */
export function conditions(tag: string | undefined): { value: string; times: string }[] {
  return [...(tag ?? '').matchAll(/([^@;]+)@\s*(\((?:[^()]|\([^()]*\))*\)|[^;(]+)/g)].flatMap(([, value, when]) => {
    const times = timesOf(when);
    return times ? [{ value: value.trim(), times }] : [];
  });
}
const SHUT = new Set(['no', 'private', 'permit']), OPEN = new Set(['yes', 'designated', 'permissive']);
const WHO = ['motorcar', 'motor_vehicle', 'vehicle', 'access'];
/** When each direction of a road is closed to cars, as rules (see src/clock.ts). `shut`: at all other times than those it is said to be open. */
export function closures(t: Tags, shut: boolean): [forward: string[], backward: string[]] {
  const by = (way: string) => {
    // The tag that says most about cars counts.
    const key = WHO.flatMap((w) => [`${w}:${way}:conditional`, `${w}:conditional`]).find((k) => t[k]), said = conditions(key && t[key]);
    const open = said.filter((c) => OPEN.has(c.value)).map((c) => c.times);
    if (shut) return open.length === 1 ? [`!${open[0]}`] : [];
    return said.filter((c) => SHUT.has(c.value)).map((c) => c.times);
  };
  return [by('forward'), by('backward')];
}
/** When a road can be driven each way, if that changes with the time of day. Null if it does not, or it is not known. */
export function directions(t: Tags): { reversible: boolean; closed: [forward: string[], backward: string[]] } | null {
  const said = conditions(t['oneway:conditional']), forward = said.filter((c) => c.value === 'yes').map((c) => c.times), backward = said.filter((c) => c.value === '-1').map((c) => c.times);
  if (forward.length + backward.length === 0) return null;
  // One that is not open either way at other times, and one that is two-way then.
  if (t.oneway === 'reversible') return forward.length < 2 && backward.length < 2 ? { reversible: true, closed: [[`!${forward[0] ?? NEVER}`], [`!${backward[0] ?? NEVER}`]] } : null;
  return !t.oneway || t.oneway === 'no' ? { reversible: false, closed: [backward, forward] } : null;
}
const NEVER = '24/7 off';

/** When a turn is banned that is not banned all day: the ban and its times. */
export function timedBan(t: Tags): { rule: string; times: string } | null {
  const [said] = conditions(t['restriction:motorcar:conditional'] ?? t['restriction:conditional']);
  if (said) return /^(no|only)_/.test(said.value) ? { rule: said.value, times: said.times } : null;
  // The way it used to be written.
  if (!t.restriction || !(t.hour_on || t.day_on)) return null;
  const day = (d = '') => d.slice(0, 2), days = t.day_on ? `${day(t.day_on)}-${day(t.day_off ?? t.day_on)} ` : '', hours = t.hour_on && t.hour_off ? `${t.hour_on}-${t.hour_off}` : '00:00-24:00';
  const times = timesOf(days + hours);
  return times ? { rule: t.restriction, times } : null;
}
