/** The part of the settings where maps are installed and removed. */
import { engine, onProgress } from './client.ts';
import { el } from './dom.ts';
import { currentPlace } from './location.ts';
import { type Catalog, FORMAT, type Pack, buildOf, downloadBytes, packBytes } from './pack.ts';
import { regionAt } from './region-at.ts';
import { STATES } from './states.ts';

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const button = (text: string, act: () => unknown, className = 'plain') => {
  const b = el('button', { type: 'button', className, textContent: text });
  b.onclick = act;
  return b;
};

/** By the name used for its files. California comes in two parts. */
const NAMES = new Map(Object.values(STATES).map((name) => [name.toLowerCase().replaceAll(' ', '-'), name]));
const statesIn = (p: Pack) => [...new Set(p.states.map((id) => NAMES.get(id.replace(/^(california)-.*/, '$1')) ?? id))].sort((a, b) => a.localeCompare(b)).join(', ');

export interface MapsPanel {
  node: HTMLElement;
  /** To be called when it comes on the screen. */
  show(): void;
  /** Puts the maps that a link needs first. */
  need(ids: string[]): void;
}
/** `active` are the maps in use. */
export function prepareMaps(active: Pack[]): MapsPanel {
  const maps = el('div'), note = el('p', { className: 'note', role: 'status' });
  let busy = false, message = '';
  /** The region the device is in. */
  let here: string | null = null;
  let needed: string[] = [];
  /** The list is on the screen. */
  let drawn = false;

  async function drawMaps() {
    const have = await engine.stored(), catalog = await fetch('maps.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() as Promise<Catalog> : null)).catch(() => null);
    const offered = (catalog?.packs ?? []).filter((p) => p.format === FORMAT);
    /** The newest of what is stored, and the parts that are there. */
    const mine = new Map(have.toSorted((a, b) => (a.pack.version < b.pack.version ? -1 : 1)).map((s) => [s.pack.id, s]));
    const there = new Set(have.flatMap((s) => s.pack.parts.map((p) => p.hash).filter((h) => !s.missing.includes(h))));
    const lacks = (p: Pack) => p.parts.filter((part) => !there.has(part.hash));
    const arrived = (p: Pack) => (mine.get(p.id)?.pack.version === p.version ? mine.get(p.id)!.arrived : 0);
    const toGet = (packs: Pack[]) => size(packs.reduce((n, p) => n + lacks(p).reduce((m, part) => m + downloadBytes(part), 0) - arrived(p), 0));
    const list = [...offered, ...[...mine.values()].map((s) => s.pack).filter((p) => !offered.some((o) => o.id === p.id))];
    const rows = list.sort((a, b) => Number(needed.includes(b.id)) - Number(needed.includes(a.id)) || Number(b.id === here) - Number(a.id === here) || a.name.localeCompare(b.name)).map((p) => {
      const lacking = lacks(p), used = active.find((a) => a.id === p.id);
      const state = lacking.length === 0 ? 'installed'
        : used ? 'a newer map is out' : mine.has(p.id) ? 'not complete' : '';
      const row = el('div', { className: 'map' }, el('span', {}, el('b', { textContent: p.name }), el('span', { textContent: statesIn(p) }),
        el('small', { textContent: [needed.includes(p.id) ? 'The link needs it' : '', p.id === here ? 'You are here' : '', lacking.length > 0 && offered.includes(p) ? `${toGet([p])} to download` : '', `${size(packBytes(p))} on the device`, `roads from ${day(p.dataDate)}`, state].filter(Boolean).join(' · ') })));
      if (busy) return row;
      if (offered.includes(p) && lacking.length > 0) row.append(button(used ? 'Update' : mine.get(p.id)?.pack.version === p.version ? 'Continue' : 'Install', () => install([p], catalog!.from), used ? 'plain' : 'main'));
      if (mine.has(p.id)) row.append(button('Remove', () => removeMap(p)));
      return row;
    });
    const rest = offered.filter((p) => !active.some((a) => a.id === p.id));
    if (!busy && rest.length > 1) {
      rows.push(el('div', { className: 'map' }, el('span', {}, el('b', { textContent: rest.length === offered.length ? 'Everything' : 'All the rest' }),
        el('small', { textContent: `${toGet(rest)} to download` })), button('Install', () => install(rest, catalog!.from), 'plain')));
    }
    const newer = offered.filter((p) => active.some((a) => a.id === p.id) && lacks(p).length > 0);
    if (!busy && newer.length > 0) {
      rows.unshift(el('div', { className: 'map newer' }, el('span', {}, el('b', { textContent: newer.length === 1 ? 'A newer map is out' : `${newer.length} newer maps are out` }), el('span', { textContent: newer.map((p) => p.name).sort().join(', ') }),
        el('small', { textContent: `${toGet(newer)} to download. The maps you have work until then.` })),
        button(newer.length === 1 ? 'Update' : 'Update all', () => install(newer, catalog!.from), 'main')));
    }
    maps.replaceChildren(...rows);
    if (!busy) note.textContent = message || (!catalog ? 'Could not check for newer maps. Is there a connection?' : catalog.packs.some((p) => p.format > FORMAT) ? 'The newest maps need the newest version of this app. Close it everywhere and open it again.' : list.length === 0 ? 'No maps are on offer yet.' : active.length > 0 && newer.length === 0 ? 'Your maps are up to date.' : '');
  }
  const bar = el('progress', { hidden: true, value: 0 }), stop = button('Stop', () => { stop.disabled = true; void engine.stop(); });
  stop.hidden = true;
  async function install(packs: Pack[], from: string) {
    if (busy) return;
    busy = true;
    bar.hidden = stop.hidden = stop.disabled = false;
    bar.value = 0;
    note.textContent = 'Installing…';
    void drawMaps();
    // A phone that goes to sleep would end the download.
    let awake: WakeLockSentinel | null = null;
    const stayAwake = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { if (busy) awake = l; else void l.release(); }).catch(() => {}); };
    document.addEventListener('visibilitychange', stayAwake);
    stayAwake();
    onProgress((bytes, of) => { bar.max = of; bar.value = bytes; note.textContent = `Installing: ${size(bytes)} of ${size(of)}. Keep the app open.`; });
    let complete = false;
    try {
      // Asks the browser not to clear the maps when space runs low.
      await navigator.storage.persist?.();
      await engine.install(packs, new URL(from, location.href).href);
      message = 'Installed.';
    } catch (e) { message = (e as Error).message; }
    try { complete = (await engine.stored()).some((s) => s.missing.length === 0 && !active.some((a) => buildOf(a) === buildOf(s.pack))); } catch { /* told above */ }
    busy = false;
    document.removeEventListener('visibilitychange', stayAwake);
    void (awake as WakeLockSentinel | null)?.release();
    bar.hidden = stop.hidden = true;
    // What is being looked at or driven is not interrupted. The new map is used from the next time on.
    if (complete && (active.length === 0 || node.offsetParent !== null) && !document.body.classList.contains('guiding')) location.reload(); else void drawMaps();
  }
  async function removeMap(p: Pack) {
    if (!confirm(`Remove the map of ${p.name}? To use it again, it has to be downloaded again.`)) return;
    try { await engine.remove(p.id); message = ''; } catch (e) { message = (e as Error).message; }
    if (active.some((a) => a.id === p.id)) location.reload(); else void drawMaps();
  }

  const node = el('div', {}, note, el('div', { className: 'installing' }, bar, stop), maps);
  async function findRegion() {
    const { lon, lat } = await currentPlace(), rows = (await import('./region-rows.json')).default, found = regionAt(rows, lon, lat);
    if (found === here) return;
    here = found;
    if (!drawn) return;
    await drawMaps();
    // The rows have moved: a press right now was meant for another one.
    maps.inert = true;
    setTimeout(() => { maps.inert = false; }, 800);
  }
  return { node, need(ids) { needed = ids; }, show() {
    // While maps are being installed, it tells how far that is.
    if (busy) return;
    // Without a position, they are only in order of name. The list waits a moment for it, so that it does not change under the pointer.
    const found = findRegion().catch(() => {}), moment = new Promise((done) => { setTimeout(done, drawn ? 0 : 2000); });
    message = '';
    note.textContent = 'Checking for newer maps…';
    void Promise.race([found, moment]).then(() => { drawn = true; return drawMaps(); }).catch((e) => { note.textContent = (e as Error).message; });
  } };
}
