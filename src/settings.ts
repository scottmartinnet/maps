/** The settings screen: route options, installed maps, and saved places. */
import { engine, onProgress } from './client.ts';
import { $, el, icon } from './dom.ts';
import { type Catalog, FORMAT, type Pack, buildOf, packBytes } from './pack.ts';
import { broken, plugin } from './live.ts';
import { add, remove } from './plugins.ts';
import { AVOIDABLE, type Avoid } from './preferences.ts';
import type { Store, Theme, Units } from './store.ts';

/** Where maps are installed from. */
const SOURCE: string = import.meta.env.VITE_PACKS ?? '/packs';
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
  let busy: { pack: Pack; bar: HTMLProgressElement; text: HTMLElement } | null = null, message = '';

  async function drawMaps() {
    const have = await engine.installed();
    const offered = await fetch(`${SOURCE}/catalog.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() as Promise<Catalog> : null)).catch(() => null);
    const usable = (offered ?? []).filter((p) => p.format === FORMAT);
    const list = [...have, ...usable.filter((p) => !have.some((h) => h.id === p.id))].sort((a, b) => a.name.localeCompare(b.name));
    // A region comes before a piece of it.
    const rows = list.sort((a, b) => +Boolean(a.within) - +Boolean(b.within)).map((p) => {
      const mine = have.find((h) => h.id === p.id && h.format === FORMAT) ?? have.find((h) => h.id === p.id), offer = usable.find((o) => o.id === p.id);
      const covered = have.find((h) => h.id === p.within && h.format === FORMAT);
      const more = covered ? `part of ${covered.name}, which is installed` : mine && mine.format !== FORMAT ? 'made for an older version of this app' : `roads from ${day(p.dataDate)}`;
      const row = el('div', { className: 'map' }, el('span', {}, p.name,
        el('small', { textContent: `${size(packBytes(p))} · ${more}${mine && active.some((a) => a.id === p.id) ? ' · installed' : ''}` })));
      if (busy) {
        if (busy.pack.id === p.id) row.append(button('Pause', () => engine.pause()), busy.bar, busy.text);
        return row;
      }
      if (mine && offer && offer.version !== mine.version) row.append(button('Update', () => install([offer])));
      if (!mine && offer && !covered) row.append(button('Install', () => install([offer]), 'main'));
      if (mine) row.append(button('Remove', () => removeMap(mine)));
      return row;
    });
    const missing = usable.filter((p) => !p.within && !have.some((h) => buildOf(h) === buildOf(p)));
    if (!busy && missing.length > 1) {
      const all = usable.filter((p) => !p.within).length === missing.length;
      rows.unshift(el('div', { className: 'map' }, el('span', {}, all ? 'Everything' : 'All the rest', el('small', { textContent: size(missing.reduce((n, p) => n + packBytes(p), 0)) })), button('Install', () => install(missing), 'main')));
    }
    maps.replaceChildren(...rows);
    note.textContent = message || (!offered ? 'New maps cannot be reached right now.' : list.length === 0 ? 'No maps are on offer yet.' : '');
  }
  async function install(packs: Pack[]) {
    message = '';
    let done = 0;
    try {
      // Asks the browser not to clear the maps when space runs low.
      await navigator.storage.persist?.();
      for (const p of packs) {
        busy = { pack: p, bar: el('progress', { max: packBytes(p), value: 0 }), text: el('small', { textContent: 'Starting…' }) };
        void drawMaps();
        onProgress((bytes) => { if (busy) { busy.bar.value = bytes; busy.text.textContent = `${size(bytes)} of ${size(packBytes(p))}`; } });
        await engine.install(p, SOURCE);
        done++;
      }
    } catch (e) { message = (e as Error).message === 'Paused' ? 'Paused. Install again to go on from here.' : (e as Error).message; }
    busy = null;
    if (done === packs.length) location.reload(); else void drawMaps();
  }
  async function removeMap(p: Pack) {
    if (!confirm(`Remove the map of ${p.name}? It can be installed again.`)) return;
    try { await engine.remove(p.id); } catch (e) { message = (e as Error).message; }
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
        el('h2', { textContent: 'Maps' }), maps, note,
        el('p', { className: 'note', textContent: 'Maps are stored in this browser and work offline. All that are installed are used together.' }),
        el('h2', { textContent: 'Plugin' }), drawPlugin(), pluginFile, pluginNote,
        el('p', { className: 'note', textContent: 'Kept in this browser. A plugin can see everything in this app, so only add one you trust.' }),
        el('h2', { textContent: 'Places and settings' }),
        el('div', { className: 'row' }, button('Save a backup', backUp), button('Restore', () => choose.click()),
          button('Clear recent places', () => { store.clearRecents(); status.textContent = 'Cleared.'; })), choose, status),
    );
    void drawMaps().catch((e) => { note.textContent = (e as Error).message; });
  }
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') panel.hidden = true; });
  return () => { panel.hidden = false; draw(); panel.querySelector('button')?.focus(); };
}
