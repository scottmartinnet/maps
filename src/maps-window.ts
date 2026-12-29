/** The window where maps are downloaded, added and removed. */
import { opened } from './back.ts';
import { engine, onProgress } from './client.ts';
import { el, icon } from './dom.ts';
import { currentPlace } from './location.ts';
import { type Catalog, FORMAT, type Pack, type Part, buildOf, packBytes, partBytes } from './pack.ts';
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

/** Gives back a function that opens it. `active` are the maps in use. */
export function prepareMaps(active: Pack[]): () => void {
  const box = el('dialog', { className: 'window' }), maps = el('div'), note = el('p', { className: 'note', role: 'status' });
  /** On a computer, one press starts all the downloads of a map. Phones only allow one at a time. */
  const byHand = matchMedia('(pointer: coarse)').matches;
  let busy = false, message = '';
  /** The region the device is in. */
  let here: string | null = null;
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
    const link = (part: Part) => el('a', { href: catalog!.from + part.file, download: part.file, textContent: `${part.name}, ${size(partBytes(part))}`, className: 'plain' });
    async function download(parts: Part[]) {
      message = 'When the downloads are finished, add the files here.';
      note.textContent = message;
      for (const p of parts) { link(p).click(); await new Promise((next) => { setTimeout(next, 1500); }); }
    }
    const list = [...offered, ...[...mine.values()].map((s) => s.pack).filter((p) => !offered.some((o) => o.id === p.id))];
    const rows = list.sort((a, b) => Number(b.id === here) - Number(a.id === here) || a.name.localeCompare(b.name)).map((p) => {
      const lacking = lacks(p), used = active.find((a) => a.id === p.id);
      const state = lacking.length === 0 ? 'installed'
        : used ? 'a newer map is out' : lacking.length < p.parts.length ? `${p.parts.length - lacking.length} of ${p.parts.length} files added` : '';
      const row = el('div', { className: 'map' }, el('span', {}, el('b', { textContent: p.name }), el('span', { textContent: statesIn(p) }),
        el('small', { textContent: [p.id === here ? 'You are here' : '', size(packBytes(p)), `roads from ${day(p.dataDate)}`, state].filter(Boolean).join(' · ') })));
      if (busy) return row;
      const wanted = offered.includes(p) ? lacking : [];
      if (wanted.length > 0 && !byHand) row.append(button(used ? 'Update' : 'Download', () => download(wanted), used ? 'plain' : 'main'));
      if (mine.has(p.id)) row.append(button('Remove', () => removeMap(p)));
      if (byHand) row.append(...wanted.map(link));
      return row;
    });
    const rest = offered.filter((p) => !active.some((a) => a.id === p.id)), parts = rest.flatMap(lacks);
    if (!busy && !byHand && rest.length > 1) {
      rows.push(el('div', { className: 'map' }, el('span', {}, el('b', { textContent: rest.length === offered.length ? 'Everything' : 'All the rest' }),
        el('small', { textContent: `${size(parts.reduce((n, p) => n + partBytes(p), 0))} in ${parts.length} files` })), button('Download', () => download(parts), 'main')));
    }
    const newer = offered.filter((p) => active.some((a) => a.id === p.id) && lacks(p).length > 0), changes = newer.flatMap(lacks);
    if (!busy && newer.length > 0) {
      rows.unshift(el('div', { className: 'map newer' }, el('span', {}, el('b', { textContent: newer.length === 1 ? 'A newer map is out' : `${newer.length} newer maps are out` }), el('span', { textContent: newer.map((p) => p.name).sort().join(', ') }),
        el('small', { textContent: `${size(changes.reduce((n, p) => n + partBytes(p), 0))} in ${changes.length} ${changes.length === 1 ? 'file' : 'files'}. The maps you have work until then.` })),
        ...(byHand ? [] : [button(newer.length === 1 ? 'Update' : 'Update all', () => download(changes), 'main')])));
    }
    maps.replaceChildren(...rows);
    if (!busy) note.textContent = message || (!catalog ? 'Could not check for newer maps. Is there a connection?' : list.length === 0 ? 'No maps are on offer yet.' : active.length > 0 && newer.length === 0 ? 'Your maps are up to date.' : '');
  }
  const mapFiles = el('input', { type: 'file', multiple: true, hidden: true }), bar = el('progress', { hidden: true, value: 0 });
  const addMaps = button('Add from files', () => mapFiles.click(), 'main');
  mapFiles.onchange = async () => {
    const files = [...(mapFiles.files ?? [])];
    mapFiles.value = '';
    if (files.length === 0) return;
    busy = addMaps.disabled = close.disabled = true;
    bar.hidden = false;
    note.textContent = 'Adding…';
    void drawMaps();
    onProgress((bytes, of) => { bar.max = of; bar.value = bytes; note.textContent = `Adding ${size(bytes)} of ${size(of)}. Keep this page open.`; });
    let complete = false;
    try {
      // Asks the browser not to clear the maps when space runs low.
      await navigator.storage.persist?.();
      await engine.add(files);
      complete = (await engine.stored()).some((s) => s.missing.length === 0 && !active.some((a) => buildOf(a) === buildOf(s.pack)));
      message = 'Added. The downloaded files are no longer needed.';
    } catch (e) { message = (e as Error).message; }
    busy = addMaps.disabled = close.disabled = false;
    bar.hidden = true;
    if (complete) location.reload(); else void drawMaps();
  };
  async function removeMap(p: Pack) {
    if (!confirm(`Remove the map of ${p.name}? To use it again, it has to be downloaded again.`)) return;
    try { await engine.remove(p.id); message = ''; } catch (e) { message = (e as Error).message; }
    if (active.some((a) => a.id === p.id)) location.reload(); else void drawMaps();
  }

  const close = button('', () => box.close(), 'icon');
  close.ariaLabel = 'Close';
  close.append(icon('close'));
  box.ariaLabel = 'Maps';
  box.append(el('header', {}, el('h2', { textContent: 'Maps' }), close),
    el('div', { className: 'body' }, el('p', { className: 'note', textContent: 'Download a map, then add its files here. They are copied into this browser and work offline, so the downloads can be deleted. All maps are used together.' }), maps),
    el('footer', {}, note, bar, el('div', { className: 'row' }, addMaps), mapFiles));
  // Adding goes on until it is done.
  box.oncancel = (e) => { if (busy) e.preventDefault(); };
  let closed = () => {};
  // Going back while files are being added leaves it open.
  const open = () => { closed = opened(() => { if (busy) open(); else box.close(); }); };
  box.onclose = () => closed();
  box.onclick = (e) => { if (e.target === box && !busy) box.close(); };
  box.onkeydown = (e) => e.stopPropagation();
  document.body.append(box);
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
  return () => {
    // Without a position, they are only in order of name. The list waits a moment for it, so that it does not change under the pointer.
    const found = findRegion().catch(() => {}), moment = new Promise((done) => { setTimeout(done, drawn ? 0 : 2000); });
    box.showModal();
    open();
    message = '';
    note.textContent = 'Checking for newer maps…';
    void Promise.race([found, moment]).then(() => { drawn = true; return drawMaps(); }).catch((e) => { note.textContent = (e as Error).message; });
  };
}
