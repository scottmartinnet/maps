/** The settings screen: route options, installed maps, and saved places. */
import { $, el, icon } from './dom.ts';
import type { Pack } from './pack.ts';
import { opened } from './back.ts';
import { broken, plugin } from './live.ts';
import { add, remove } from './plugins.ts';
import { AVOIDABLE, type Avoid } from './preferences.ts';
import type { Store, Theme, Units } from './store.ts';
import { canReport, openReport, recorder } from './usage.ts';

const panel = $('#settings');
const button = (text: string, act: () => unknown, className = 'plain') => {
  const b = el('button', { type: 'button', className, textContent: text });
  b.onclick = act;
  return b;
};

/** `changed` runs after a preference or the saved places changed. */
export function prepareSettings(store: Store, active: Pack[], openMaps: () => void, changed: () => void) {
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

  let closed = () => {};
  function hide() { panel.hidden = true; closed(); }
  function draw() {
    const close = button('', hide, 'icon');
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
        el('h2', { textContent: 'Maps' }),
        el('div', { className: 'map' }, el('span', {}, active.map((p) => p.name).sort().join(', ') || 'None'), button('Choose maps', openMaps, 'main')),
        el('h2', { textContent: 'Plugin' }), drawPlugin(), pluginFile, pluginNote,
        el('p', { className: 'note', textContent: 'Kept in this browser. A plugin can see everything in this app, so only add one you trust.' }),
        ...drawUsage(),
        el('h2', { textContent: 'Places and settings' }),
        el('div', { className: 'row' }, button('Save a backup', backUp), button('Restore', () => choose.click()),
          button('Clear recent places', () => { store.clearRecents(); status.textContent = 'Cleared.'; })), choose, status),
    );
    void tellUsage();
  }
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  return () => { if (panel.hidden) closed = opened(() => { panel.hidden = true; }); panel.hidden = false; draw(); panel.querySelector('button')?.focus(); };
}
