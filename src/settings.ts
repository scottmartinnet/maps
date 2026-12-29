/** The settings screen: route options, installed maps, and saved places. */
import { engine, onProgress } from './client.ts';
import { $, el, icon } from './dom.ts';
import { type Catalog, FORMAT, type Pack, type Part, buildOf, packBytes, partBytes } from './pack.ts';
import { broken, plugin } from './live.ts';
import { add, remove } from './plugins.ts';
import { AVOIDABLE, type Avoid } from './preferences.ts';
import type { Store, Theme, Units } from './store.ts';
import { canReport, openReport, recorder } from './usage.ts';

const panel = $('#settings');
const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const button = (text: string, act: () => unknown, className = 'plain') => {
  const b = el('button', { type: 'button', className, textContent: text });
  b.onclick = act;
  return b;
};

/** `changed` runs after a preference or the saved places changed. */
export function prepareSettings(store: Store, active: Pack[], changed: () => void) {
  const maps = el('div'), note = el('p', { className: 'note', role: 'status' });
  /** On a computer, one press starts all the downloads of a map. Phones only allow one at a time. */
  const byHand = matchMedia('(pointer: coarse)').matches;
  let busy = false, message = '';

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
    const rows = list.sort((a, b) => a.name.localeCompare(b.name)).map((p) => {
      const lacking = lacks(p), used = active.find((a) => a.id === p.id);
      const state = lacking.length === 0 ? 'installed'
        : used ? 'a newer map is out' : lacking.length < p.parts.length ? `${p.parts.length - lacking.length} of ${p.parts.length} files added` : '';
      const row = el('div', { className: 'map' }, el('span', {}, p.name,
        el('small', { textContent: [size(packBytes(p)), `roads from ${day(p.dataDate)}`, state].filter(Boolean).join(' · ') })));
      if (busy) return row;
      const wanted = offered.includes(p) ? lacking : [];
      if (wanted.length > 0 && !byHand) row.append(button(used ? 'Update' : 'Download', () => download(wanted), used ? 'plain' : 'main'));
      if (mine.has(p.id)) row.append(button('Remove', () => removeMap(p)));
      if (byHand) row.append(...wanted.map(link));
      return row;
    });
    const rest = offered.filter((p) => !active.some((a) => a.id === p.id)), parts = rest.flatMap(lacks);
    if (!busy && !byHand && rest.length > 1) {
      rows.unshift(el('div', { className: 'map' }, el('span', {}, rest.length === offered.length ? 'Everything' : 'All the rest',
        el('small', { textContent: `${size(parts.reduce((n, p) => n + partBytes(p), 0))} in ${parts.length} files` })), button('Download', () => download(parts), 'main')));
    }
    maps.replaceChildren(...rows);
    if (!busy) note.textContent = message || (!catalog ? 'New maps cannot be reached right now.' : list.length === 0 ? 'No maps are on offer yet.' : '');
  }
  const mapFiles = el('input', { type: 'file', multiple: true, hidden: true }), bar = el('progress', { hidden: true, value: 0 });
  const addMaps = button('Add from files', () => mapFiles.click(), 'main');
  mapFiles.onchange = async () => {
    const files = [...(mapFiles.files ?? [])];
    mapFiles.value = '';
    if (files.length === 0) return;
    busy = addMaps.disabled = true;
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
    busy = addMaps.disabled = false;
    bar.hidden = true;
    if (complete) location.reload(); else void drawMaps();
  };
  async function removeMap(p: Pack) {
    if (!confirm(`Remove the map of ${p.name}? To use it again, it has to be downloaded again.`)) return;
    try { await engine.remove(p.id); message = ''; } catch (e) { message = (e as Error).message; }
    if (active.some((a) => a.id === p.id)) location.reload(); else void drawMaps();
  }

  function select<T extends string>(label: string, options: [T, string][], value: T, set: (v: T) => void) {
    const s = el('select', {}, ...options.map(([v, text]) => el('option', { value: v, textContent: text, selected: v === value })));
    s.onchange = () => { set(s.value as T); changed(); };
    return el('label', { className: 'select' }, label, s);
  }
  function drawTraffic() {
    const box = el('input', { type: 'checkbox', checked: store.traffic });
    box.onchange = () => { store.traffic = box.checked; changed(); };
    return el('label', { title: 'Needs a connection. The area of a trip and of the map in view is sent to the traffic source.' }, box, 'Use live traffic');
  }
  function drawAvoid() {
    const list = el('div', { className: 'avoid' });
    const option = (k: keyof Avoid, text: Node | string, fixed = false) => {
      const box = el('input', { type: 'checkbox', checked: store.avoid[k] || fixed, disabled: fixed });
      box.onchange = () => { store.avoid = { ...store.avoid, [k]: box.checked }; if (k === 'easy') list.replaceWith(drawAvoid()); changed(); };
      return el('label', {}, box, text);
    };
    list.append(option('easy', el('span', {}, 'Easy driving', el('small', { textContent: 'Ordinary streets with lights, and few turns. No highways, frontage roads or lefts across traffic without a light, unless there is no other way. Takes longer.' }))),
      ...(Object.keys(AVOIDABLE) as (keyof typeof AVOIDABLE)[]).map((k) => option(k, AVOIDABLE[k], k === 'highway' && store.avoid.easy)), ...(plugin ? [drawTraffic()] : []));
    return list;
  }

  const pluginNote = el('p', { className: 'note', role: 'status' });
  const pluginFile = el('input', { type: 'file', accept: '.js,text/javascript', hidden: true });
  pluginFile.onchange = async () => {
    const file = pluginFile.files?.[0];
    pluginFile.value = '';
    if (!file) return;
    try { await add(await file.text()); store.traffic = true; location.reload(); } catch (e) { pluginNote.textContent = (e as Error).message; }
  };
  function drawPlugin() {
    const there = plugin || broken;
    pluginNote.textContent = broken;
    return el('div', { className: 'map' }, el('span', {}, plugin?.name ?? (broken ? 'Plugin' : 'None'), el('small', { textContent: plugin ? 'Live traffic' : broken ? 'does not work' : 'A plugin adds live traffic' })),
      button(there ? 'Replace' : 'Add from a file', () => pluginFile.click()),
      ...(there ? [button('Remove', () => { remove(); location.reload(); })] : []));
  }

  const usageNote = el('p', { className: 'note', role: 'status' });
  async function tellUsage() {
    const n = await recorder.waiting();
    usageNote.textContent = [n > 0 ? `${n} ${n === 1 ? 'file' : 'files'} waiting to be sent.` : '', recorder.problem].filter(Boolean).join(' ');
  }
  function drawUsage(): Node[] {
    if (!canReport) return [];
    const box = el('input', { type: 'checkbox', checked: store.record });
    box.onchange = () => { store.record = box.checked; };
    return [el('h2', { textContent: 'Help improve this app' }),
      el('div', { className: 'avoid' }, el('label', {}, box, el('span', {}, 'Record usage data',
        el('small', { textContent: 'Sends the trips you drive to the makers of this app: where you went and when, the routes, the traffic and what was said. Your name is not asked for, but trips can show where you live.' })))),
      el('div', { className: 'row' }, button('Report a problem', openReport)), usageNote,
      el('p', { className: 'note', textContent: `This browser is known as ${store.device}.` })];
  }

  function backUp() {
    const url = URL.createObjectURL(new Blob([store.backup()], { type: 'application/json' }));
    el('a', { href: url, download: `maps-${new Date().toLocaleDateString('sv')}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const status = el('p', { className: 'note', role: 'status' });
  const choose = el('input', { type: 'file', accept: 'application/json', hidden: true });
  choose.onchange = async () => {
    const file = choose.files?.[0];
    choose.value = '';
    if (!file) return;
    try { store.restore(await file.text()); draw(); changed(); status.textContent = 'Restored.'; } catch (e) { status.textContent = (e as Error).message; }
  };

  function draw() {
    const close = button('', () => { panel.hidden = true; }, 'icon');
    close.ariaLabel = 'Close settings';
    close.append(icon('back'));
    status.textContent = '';
    panel.replaceChildren(
      el('header', {}, close, el('h1', { textContent: 'Settings' })),
      el('div', { className: 'body' },
        el('h2', { textContent: 'Route options' }), drawAvoid(),
        el('p', { className: 'note', textContent: 'If there is no other way, the route uses one anyway and says so.' }),
        el('h2', { textContent: 'Display' }),
        select<Units>('Distances', [['mi', 'Miles'], ['km', 'Kilometers']], store.units, (v) => { store.units = v; }),
        select<Theme>('Appearance', [['auto', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']], store.theme, (v) => { store.theme = v; }),
        el('h2', { textContent: 'Maps' }), maps, el('div', { className: 'row add' }, addMaps), bar, mapFiles, note,
        el('p', { className: 'note', textContent: 'Download a map, then add its files here. They are copied into this browser and work offline, so the downloads can be deleted. All maps are used together.' }),
        el('h2', { textContent: 'Plugin' }), drawPlugin(), pluginFile, pluginNote,
        el('p', { className: 'note', textContent: 'Kept in this browser. A plugin can see everything in this app, so only add one you trust.' }),
        ...drawUsage(),
        el('h2', { textContent: 'Places and settings' }),
        el('div', { className: 'row' }, button('Save a backup', backUp), button('Restore', () => choose.click()),
          button('Clear recent places', () => { store.clearRecents(); status.textContent = 'Cleared.'; })), choose, status),
    );
    void tellUsage();
    void drawMaps().catch((e) => { note.textContent = (e as Error).message; });
  }
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') panel.hidden = true; });
  return () => { panel.hidden = false; draw(); panel.querySelector('button')?.focus(); };
}
