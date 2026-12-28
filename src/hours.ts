/** Opening hours in OpenStreetMap's notation, such as "Mo-Fr 08:00-17:00; PH off", put into words. */
export interface Hours { open: boolean; line: string; week: [day: string, times: string][] }

const time = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined });
const day = (d: Date, weekday: 'long' | 'short' = 'long') => d.toLocaleDateString([], { weekday });
const midnight = (d: Date, days = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** Null when the notation cannot be read. The library for it is large, so it is loaded only when needed. */
export async function readHours(text: string, lon: number, lat: number, now = new Date()): Promise<Hours | null> {
  const { default: OpeningHours } = await import('opening_hours');
  try {
    const hours = new OpeningHours(text, { lat, lon, address: { country_code: 'us', state: '' } } as never);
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
