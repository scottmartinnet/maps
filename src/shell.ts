/**
 * The Android app around this page, if there is one (see android/). It does what a page cannot: positions, speech and the next turn
 * in a notification while the screen is off or another app is in front. In a browser all of this does nothing.
 */
import { type IconName, icon } from './dom.ts';

type Told = { is: 'position'; at: number; lon: number; lat: number; accuracy: number; speed: number | null; heading: number | null }
  | { is: 'refused' } | { is: 'allowed'; yes: boolean } | { is: 'said'; id: number } | { is: 'small'; on: boolean } | { is: 'leave' }
  | { is: 'open'; hash: string };
interface Port { postMessage(text: string): void; onmessage: ((e: MessageEvent<string>) => void) | null }

const port = (globalThis as { MapsShell?: Port }).MapsShell ?? null;
/** Whether the page is in the app. */
export const inShell = port !== null;
const tell = (what: object) => port?.postMessage(JSON.stringify(what));

// Positions ---------------------------------------------------------------------------------------
const watching = new Map<number, { moved: PositionCallback; failed?: PositionErrorCallback | null }>();
let last = 0, asking: ((yes: boolean) => void)[] = [];
const error = (code: number, message: string): GeolocationPositionError => ({ code, message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
const native: Pick<Geolocation, 'watchPosition' | 'clearWatch' | 'getCurrentPosition'> = {
  watchPosition(moved, failed) {
    watching.set(++last, { moved, failed });
    tell({ do: 'watch' });
    return last;
  },
  clearWatch(id) { if (watching.delete(id) && watching.size === 0) tell({ do: 'unwatch' }); },
  getCurrentPosition(done, failed, options) {
    const over = () => { clearTimeout(timer); native.clearWatch(id); };
    const id = native.watchPosition((p) => { over(); done(p); }, (e) => { over(); failed?.(e); });
    const timer = setTimeout(() => { over(); failed?.(error(3, 'No position in time')); }, options?.timeout ?? 15_000);
  },
};
export const geolocation = port ? native : navigator.geolocation;
/** Whether the position may be used without asking. */
export async function mayLocate(): Promise<boolean> {
  if (port) return new Promise((done) => { asking.push(done); tell({ do: 'allowed' }); });
  return (await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null))?.state === 'granted';
}

// Speech ------------------------------------------------------------------------------------------
const saying = new Map<number, () => void>();
/** Says something in the voice of the device. Done when it is over. */
export const speak = (text: string) => new Promise<void>((done) => { saying.set(++last, done); tell({ do: 'say', id: last, text }); });
export const hush = () => tell({ do: 'hush' });
/** Other sound, such as music, is softer while something is said. */
export const soften = (on: boolean) => tell({ do: 'soften', on });

// Guidance ----------------------------------------------------------------------------------------
export interface Notice { title: string; /** How far to the turn, as short as can be. */ far: string; text: string; icon: IconName; /** How much of the trip is done, in percent. */ done: number }
let shown = '', leave: (() => void) | null = null;
/** Shows the next turn in the notification. `end` is called if the drive is ended from there. */
export function notice(n: Notice, end: () => void) {
  if (!port) return;
  leave = end;
  const key = JSON.stringify(n);
  if (key === shown) return;
  shown = key;
  tell({ do: 'guide', ...n, icon: picture(n.icon) });
}
/** Guidance is over. */
export function endNotice() {
  if (shown === '') return;
  shown = '';
  leave = null;
  tell({ do: 'end' });
}
const pictures = new Map<IconName, string>();
/** An icon as it is over the map, as a PNG in base 64. */
function picture(name: IconName): string {
  let made = pictures.get(name);
  if (made === undefined) {
    const canvas = document.createElement('canvas'), c = canvas.getContext('2d')!;
    canvas.width = canvas.height = 144;
    c.fillStyle = '#16304a';
    c.beginPath(); c.roundRect(0, 0, 144, 144, 32); c.fill();
    c.translate(18, 18); c.scale(4.5, 4.5);
    c.strokeStyle = c.fillStyle = '#ff9f5a'; c.lineWidth = 2.2; c.lineCap = c.lineJoin = 'round';
    for (const part of icon(name).children) {
      const of = (key: string) => Number(part.getAttribute(key)), path = new Path2D(part.getAttribute('d') ?? undefined);
      if (part.tagName === 'circle') path.arc(of('cx'), of('cy'), of('r'), 0, 2 * Math.PI);
      c.globalAlpha = of('opacity') || 1;
      if (part.hasAttribute('fill')) c.fill(path); else c.stroke(path);
    }
    pictures.set(name, made = canvas.toDataURL('image/png').split(',')[1]);
  }
  return made;
}
/** Saves a file, which a page in an app cannot. False if it is not in one. */
export function save(name: string, text: string): boolean { tell({ do: 'save', name, text }); return inShell; }

/** Lets the device ask who or what to pass a link to. */
export const pass = (title: string, url: string) => tell({ do: 'share', title, url });

/** The bars of the device are dark when the page is. */
export const darken = (on: boolean) => tell({ do: 'dark', on });

// Android would keep the zoom that the page had in the small window.
if (port) document.querySelector<HTMLMetaElement>('meta[name=viewport]')!.content += ', minimum-scale=1, maximum-scale=1';
if (port) port.onmessage = ({ data }) => {
  const m = JSON.parse(data) as Told;
  switch (m.is) {
    case 'position': {
      const { lon: longitude, lat: latitude, accuracy, speed, heading, at: timestamp } = m, coords = { longitude, latitude, accuracy, speed, heading, altitude: null, altitudeAccuracy: null };
      const p: GeolocationPosition = { timestamp, coords: { ...coords, toJSON: () => coords }, toJSON: () => ({ timestamp, coords }) };
      for (const w of [...watching.values()]) w.moved(p);
      break;
    }
    case 'refused': for (const w of [...watching.values()]) w.failed?.(error(1, 'Not allowed')); break;
    case 'allowed': for (const done of asking) done(m.yes); asking = []; break;
    case 'said': saying.get(m.id)?.(); saying.delete(m.id); break;
    case 'small': document.body.classList.toggle('small', m.on); break;
    case 'leave': leave?.(); break;
    // As if it was followed in the page (see back.ts).
    case 'open': location.hash = m.hash; break;
  }
};
