/** Trouble on the roads: what is known of it now, and what of it lies ahead on a route. */
import type { AlertKind, AlertSource, RoadAlert } from './alert-sources.ts';
import type { Drive } from './drive.ts';
import { spokenDistance } from './format.ts';
import { turnAngle } from './graph.ts';
import type { Box } from './places.ts';

/** In milliseconds: how often to ask, how soon again without an answer, and how long to wait for one. */
const EVERY = 120_000, AGAIN = 30_000, PATIENCE = 15_000;
/** Without a connection, what was known counts this long, in milliseconds. */
const LASTS = 900_000;
/** An alert this old, in milliseconds, was forgotten. Few are on for more than two hours. */
const OLD = 8 * 3600_000;
const touch = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** Keeps the alerts of the sources whose area is looked at. `changed` hears when there are others than before. */
export class Alerts {
  private readonly known = new Map<AlertSource, { asked: number; at: number; alerts: RoadAlert[] }>();
  private readonly sources: AlertSource[];
  private readonly changed: (now: readonly RoadAlert[]) => void;
  private shown = '[]';
  /** The same list for as long as nothing changes. */
  now: readonly RoadAlert[] = [];
  constructor(sources: AlertSource[], changed: (now: readonly RoadAlert[]) => void) { this.sources = sources; this.changed = changed; }

  /** Asks the sources for an area, unless they were just asked. To be called often. */
  async look(area: Box, time = Date.now()): Promise<void> {
    await Promise.all(this.sources.filter((s) => touch(s.box, area)).map(async (s) => {
      const last = this.known.get(s) ?? { asked: -Infinity, at: -Infinity, alerts: [] };
      if (time - last.asked < (last.at === last.asked ? EVERY : AGAIN)) return;
      this.known.set(s, { ...last, asked: time });
      const alerts = await s.read(AbortSignal.timeout(PATIENCE)).catch((e) => { console.warn(e); return null; });
      if (alerts) this.known.set(s, { asked: time, at: time, alerts });
    }));
    this.refresh(time);
  }
  /** Who an alert is from. */
  sourceOf(a: RoadAlert): AlertSource | undefined { return [...this.known].find(([, { alerts }]) => alerts.some((b) => b.id === a.id))?.[0]; }
  clear() { this.known.clear(); this.refresh(Date.now()); }
  private refresh(time: number) {
    const now = [...this.known.values()].flatMap(({ at, alerts }) => (time - at > LASTS ? [] : alerts.filter((a) => time - a.since < OLD)));
    const shown = JSON.stringify(now);
    if (shown === this.shown) return;
    this.shown = shown;
    this.now = now;
    this.changed(now);
  }
}

/** An alert this close to the route, in meters, is on it. Most are given as the middle of a block. */
const BESIDE = 30;
/** The sign comes up this far ahead, in meters. It is said from `least` on, or earlier if that is less than so many seconds away. */
const AHEAD = 2400, SAY = { least: 800, seconds: 40 };
/** Closer than `there`, in meters, it is in view, and `behind` it is over. Two of a kind within `same` are most likely one that was reported twice. */
const NEAR = { there: 60, behind: 30, same: 300 };
/** The alerts on a route, by how far along they are. */
export function alertsOn(drive: Drive, alerts: readonly RoadAlert[]): { alert: RoadAlert; along: number }[] {
  return alerts.flatMap((alert) => {
    const along = drive.goesBy(alert, BESIDE);
    // Those for the other direction are on the other side of the road. Roads are named for where they lead, and wind on the way there.
    const other = along !== null && alert.heading !== undefined && Math.abs(turnAngle(drive.spot(along).bearing, alert.heading)) > 110;
    return along === null || other ? [] : [{ alert, along }];
  }).sort((a, b) => a.along - b.along);
}

const SPOKEN: Record<AlertKind, string> = { crash: 'Crash', hazard: 'Hazard', stalled: 'Stalled vehicle', animals: 'Loose livestock', fire: 'Vehicle fire' };
/** Warns of what is ahead during a drive, of each alert once. */
export class Lookout {
  private readonly said = new Set<string>();
  private seen: { drive: Drive; alerts: readonly RoadAlert[]; on: ReturnType<typeof alertsOn> } | null = null;

  /** The next alert, if it is near. `say` is given once, and not while something else is being said. `speed` is in meters per second. */
  next(drive: Drive, alerts: readonly RoadAlert[], along: number, speed: number, quiet: boolean): { alert: RoadAlert; meters: number; say: string | null } | null {
    if (this.seen?.drive !== drive || this.seen.alerts !== alerts) this.seen = { drive, alerts, on: alertsOn(drive, alerts) };
    const first = this.seen.on.find((a) => a.along - along > -NEAR.behind);
    if (!first || first.along - along > AHEAD) return null;
    const { alert } = first, meters = Math.max(0, first.along - along), soon = meters > NEAR.there && meters <= Math.max(SAY.least, speed * SAY.seconds);
    if (!soon || !quiet || this.said.has(alert.id)) return { alert, meters, say: null };
    for (const a of this.seen.on) if (a.alert.kind === alert.kind && Math.abs(a.along - first.along) < NEAR.same) this.said.add(a.alert.id);
    return { alert, meters, say: `${SPOKEN[alert.kind]} reported ahead, in ${spokenDistance(meters)}` };
  }
}

/** How long ago something was reported. */
export function ago(since: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - since) / 60_000)), hours = Math.round(minutes / 60);
  return minutes < 1 ? 'just now' : minutes < 90 ? `${minutes} min ago` : `${hours} hours ago`;
}
