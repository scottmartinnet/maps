import type { Place } from './places.ts';
import { AVOID, type Avoid } from './preferences.ts';
import type { Causes, Pace } from './trip-log.ts';

export type SavedAs = 'home' | 'work' | 'star';
export interface Saved {
  as: SavedAs; place: Place;
  /** My own name for it. */
  name?: string;
  note?: string; lists?: string[];
  /** When a drive there last began. */
  driven?: number;
}
export interface Trip { at: number; seconds: number; expected: number; stood: number; waits: number; causes: Causes; pace: Pace }
/** How many trips to remember. */
const TRIPS = 300;
const ORDER: SavedAs[] = ['home', 'work', 'star'];
export type Theme = 'auto' | 'light' | 'dark';
/** What guidance says out loud: everything, only what is out of the ordinary, or nothing. */
export type Voice = 'all' | 'alerts' | 'off';
export type Units = 'mi' | 'km';

const same = (a: Place, b: Place) => a.title === b.title && Math.abs(a.lon - b.lon) < 1e-4 && Math.abs(a.lat - b.lat) < 1e-4;
const isPlace = (p: any): p is Place => typeof p?.title === 'string' && typeof p.detail === 'string' && Number.isFinite(p.lon) && Number.isFinite(p.lat);

type Shelf = Pick<Storage, 'getItem' | 'setItem'>;

/** Preferences, saved and recent places, shared by all tabs, and the part of the map in view, which each tab has for itself. */
export class Store {
  private readonly shared: Shelf;
  private readonly tab: Shelf;
  constructor(shared: Shelf, tab: Shelf) { this.shared = shared; this.tab = tab; }

  private read<T>(key: string, empty: T, shelf = this.shared): T {
    try { return (JSON.parse(shelf.getItem(`maps.${key}`) ?? 'null') as T | null) ?? empty; } catch { return empty; }
  }
  private write(key: string, value: unknown, shelf = this.shared) { shelf.setItem(`maps.${key}`, JSON.stringify(value)); }

  /** The maps in use, each as id@version. */
  get map(): string { return this.read('map', ''); }
  set map(name: string) { this.write('map', name); }

  get avoid(): Avoid { return { ...AVOID, ...this.read('avoid', {}) }; }
  set avoid(avoid: Avoid) { this.write('avoid', avoid); }

  /** The part of the map last looked at. */
  get view(): { lon: number; lat: number; zoom: number } | null { return this.read('view', null, this.tab) ?? this.read('view', null); }
  set view(view: { lon: number; lat: number; zoom: number } | null) { this.write('view', view, this.tab); this.write('view', view); }

  get units(): Units { return this.read('units', 'mi'); }
  set units(units: Units) { this.write('units', units); }
  get theme(): Theme { return this.read('theme', 'auto'); }
  set theme(theme: Theme) { this.write('theme', theme); }
  /** Only matters where there is a source of traffic. */
  get traffic(): boolean { return this.read('traffic', false); }
  set traffic(traffic: boolean) { this.write('traffic', traffic); }
  /** Whether to ask for alerts about the roads and show them, where there is a source. */
  get alerts(): boolean { return this.read('alerts', true); }
  set alerts(alerts: boolean) { this.write('alerts', alerts); }
  /** Whether the map shows pictures from the air. */
  get aerial(): boolean { return this.read('aerial', false); }
  set aerial(aerial: boolean) { this.write('aerial', aerial); }
  /** Whether to record how the app is used. Only if asked to: it is where someone drives. */
  get record(): boolean { return this.read('record', false); }
  set record(record: boolean) { this.write('record', record); }
  /** A made-up name for this browser, which says nothing about who uses it. */
  get device(): string {
    const known = this.read('device', '');
    if (known) return known;
    const made = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
    this.write('device', made);
    return made;
  }
  get voice(): Voice { return this.read('voice', 'all'); }
  set voice(voice: Voice) { this.write('voice', voice); }
  /** While being guided, keep north at the top instead of the road ahead. */
  get northUp(): boolean { return this.read('northUp', false); }
  set northUp(northUp: boolean) { this.write('northUp', northUp); }

  /** How long the last trips took, and what was expected, to learn how someone drives. They stay on this device. */
  get trips(): Trip[] { return this.read('trips', []); }
  addTrip(trip: Trip) { this.write('trips', [...this.trips, trip].slice(-TRIPS)); }

  get recents(): Place[] { return this.read('recents', []); }
  addRecent(p: Place) {
    if (!p.live) this.write('recents', [p, ...this.recents.filter((r) => !same(r, p))].slice(0, 20));
  }
  /** Brings what is told about the recent and saved places up to date with the maps. `find` gives the place as it is now, if it is still listed. */
  async renew(find: (p: Place) => Promise<Place | null>) {
    const now = new Map<string, Place>(), key = (p: Place) => `${p.title} ${p.lon} ${p.lat}`;
    for (const p of [...this.recents, ...this.saved.map((s) => s.place)]) {
      // Addresses and points are not listed.
      const listed = p.street || !p.kind || now.has(key(p)) ? null : await find(p);
      if (listed) now.set(key(p), listed);
    }
    const fresh = (p: Place): Place => { const n = now.get(key(p)); return n ? { ...p, detail: n.detail, kind: n.kind } : p; };
    this.write('recents', this.recents.map(fresh));
    this.write('saved', this.saved.map((s) => ({ ...s, place: fresh(s.place) })));
  }
  clearRecents() { this.write('recents', []); }

  /** Home and work always come first, then the others, the one driven to last before the rest. */
  get saved(): Saved[] {
    return this.read<Saved[]>('saved', []).toSorted((a, b) => ORDER.indexOf(a.as) - ORDER.indexOf(b.as) || (b.driven ?? 0) - (a.driven ?? 0));
  }
  /** A drive to these places begins. */
  driveTo(places: Place[], now = Date.now()) {
    this.write('saved', this.saved.map((s) => (places.some((p) => same(s.place, p)) ? { ...s, driven: now } : s)));
  }
  savedAs(p: Place): SavedAs[] { return this.saved.filter((s) => same(s.place, p)).map((s) => s.as); }
  named(as: 'home' | 'work'): Place | undefined { return this.saved.find((s) => s.as === as)?.place; }
  /** Saves a place, or removes it if it is already saved that way. There is one home and one work. */
  toggle(p: Place, as: SavedAs) {
    const others = this.saved.filter((s) => s.as !== as || (as === 'star' && !same(s.place, p)));
    this.write('saved', this.savedAs(p).includes(as) ? others : [...others, { as, place: p }]);
  }

  /** What was noted about a place saved with a star. */
  star(p: Place): Saved | undefined { return this.saved.find((s) => s.as === 'star' && same(s.place, p)); }
  describe(p: Place, more: Pick<Saved, 'name' | 'note' | 'lists'>) {
    this.write('saved', this.saved.map((s) => (s.as === 'star' && same(s.place, p) ? { ...s, ...more } : s)));
  }
  /** The names of my lists. A list exists as long as something is on it. */
  get lists(): string[] { return [...new Set(this.saved.flatMap((s) => s.lists ?? []))].sort((a, b) => a.localeCompare(b)); }

  /** Saved places and preferences as a file. */
  backup(): string { return JSON.stringify({ app: 'maps', saved: this.saved, avoid: this.avoid, units: this.units, theme: this.theme }, null, 2); }
  /** Puts back a backup in place of the current saved places and preferences. */
  restore(text: string) {
    let b: any = null;
    try { b = JSON.parse(text); } catch { /* reported below */ }
    if (b?.app !== 'maps' || !Array.isArray(b.saved) || !b.saved.every((s: any) => ['home', 'work', 'star'].includes(s?.as) && isPlace(s.place))) {
      throw new Error('That file is not a backup from this app.');
    }
    this.write('saved', b.saved);
    this.avoid = { ...AVOID, ...b.avoid };
    this.units = b.units === 'km' ? 'km' : 'mi';
    this.theme = ['light', 'dark'].includes(b.theme) ? b.theme : 'auto';
  }
}
