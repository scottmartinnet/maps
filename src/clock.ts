/** What the clock says somewhere else, and what holds there at that time. Times and dates are in OpenStreetMap's notation, such as "Mo-Fr 07:00-09:00". */
import OpeningHours from 'opening_hours';
import tzLookup from '@photostructure/tz-lookup';

const clocks = new Map<string, Intl.DateTimeFormat>();
/** A moment as the clock on the wall shows it at a place, put as if it were the time here. */
export function wallClock(lon: number, lat: number, when: Date): Date {
  const zone = tzLookup(lat, lon);
  let clock = clocks.get(zone);
  if (!clock) clocks.set(zone, clock = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const at = Object.fromEntries(clock.formatToParts(when).map((p) => [p.type, +p.value]));
  return new Date(at.year, at.month - 1, at.day, at.hour, at.minute, at.second);
}
/** Throws if it cannot be read. */
export const readTimes = (text: string, lon: number, lat: number) => new OpeningHours(text, { lat, lon, address: { country_code: 'us', state: '' } } as never);

/** Tells whether rules hold at a time. A rule is a list of times, with a "!" before it if it holds at all others. */
export class Rules {
  private readonly read = new Map<string, OpeningHours>();
  private readonly known = new Map<string, boolean>();
  /** `when` is in milliseconds. */
  holds(rule: string, lon: number, lat: number, when: number): boolean {
    // Within five minutes the answer is the same, except where sunset is meant.
    const spot = `${Math.round(lon)},${Math.round(lat)}`, key = `${rule} ${spot} ${Math.floor(when / 300_000)}`;
    let is = this.known.get(key);
    if (is !== undefined) return is;
    const not = rule.startsWith('!'), name = `${rule} ${spot}`;
    let times = this.read.get(name);
    if (!times) this.read.set(name, times = readTimes(not ? rule.slice(1) : rule, lon, lat));
    is = times.getState(wallClock(lon, lat, new Date(when))) !== not;
    if (this.known.size > 20000) this.known.clear();
    this.known.set(key, is);
    return is;
  }
}
