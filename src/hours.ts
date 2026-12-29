/** Opening hours in OpenStreetMap's notation, such as "Mo-Fr 08:00-17:00; PH off", put into words. */
export interface Hours { open: boolean; line: string; week: [day: string, times: string][] }

const time = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined });
const day = (d: Date, weekday: 'long' | 'short' = 'long') => d.toLocaleDateString([], { weekday });
const midnight = (d: Date, days = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** Null when the notation cannot be read. The library for it is large, so it is loaded only when needed. */
export async function readHours(text: string, lon: number, lat: number, moment = new Date()): Promise<Hours | null> {
  const { readTimes, wallClock } = await import('./clock.ts');
  try {
    const hours = readTimes(text, lon, lat), now = wallClock(lon, lat, moment);
    const open = hours.getState(now), change = hours.getNextChange(now);
    const week = Array.from({ length: 7 }, (_, i): [string, string] => {
      const from = midnight(now, i), to = midnight(now, i + 1);
      const times = hours.getOpenIntervals(midnight(now, i - 1), midnight(now, i + 2))
        // Late hours belong to the day they began.
        .flatMap(([a, b]) => (a <= from && b >= to ? ['Open 24 hours'] : a < from || a >= to ? [] : [`${time(a)} – ${time(b)}`]));
      return [day(from), times.join(', ') || 'Closed'];
    });
    const soon = change && +change - +now < 7 * 86400000;
    const when = !soon ? '' : `${time(change)}${change < midnight(now, 1) || (open && change < midnight(now, 2) && change.getHours() < 6) ? '' : ` ${day(change, 'short')}`}`;
    return { open, line: when ? `${open ? 'closes' : 'opens'} ${when}` : '', week };
  } catch { return null; }
}

/** Minutes after arriving from which it is worth saying that a place closes. */
const SOON = 30;
/** What to know about the hours of a place for someone who gets there at this time. Empty if it stays open, or if the hours cannot be read. */
export async function closing(text: string, lon: number, lat: number, arriving: Date): Promise<string> {
  const { readTimes, wallClock } = await import('./clock.ts');
  try {
    const hours = readTimes(text, lon, lat), at = wallClock(lon, lat, arriving), change = hours.getNextChange(at), minutes = (a: Date, b: Date) => Math.max(1, Math.round((+b - +a) / 60000));
    // Such as by appointment.
    if (hours.getUnknown(at)) return '';
    if (hours.getState(at)) return change && minutes(at, change) <= SOON ? `Closes ${time(change)}, ${minutes(at, change)} min after you arrive` : '';
    const closed = hours.getOpenIntervals(new Date(+at - 12 * 3600000), at).at(-1)?.[1];
    if (closed && minutes(closed, at) < 120) return `Closes ${time(closed)}, ${minutes(closed, at)} min before you arrive`;
    if (!change) return 'Closed when you arrive';
    return `Closed when you arrive. Opens ${time(change)}${change < midnight(at, 1) ? '' : ` ${day(change, 'short')}`}`;
  } catch { return ''; }
}
