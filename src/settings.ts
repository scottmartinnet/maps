/** The settings window, with a tab for each subject. */
import { el, icon } from './dom.ts';
import { opened } from './back.ts';
import { broken, plugin } from './live.ts';
import type { MapsPanel } from './maps-panel.ts';
import { add, remove } from './plugins.ts';
import { KEYS } from './keys.ts';
import { AVOIDABLE, type Avoid } from './preferences.ts';
import type { Store, Theme, Units, Voice } from './store.ts';
import { canReport, openReport, recorder } from './usage.ts';
import { DOWNLOAD } from './voice-files.ts';
import { announcer, install, installed, readySound, removeVoices, sample } from './voice.ts';
import { VOICES, voiceName } from './voices.ts';

const button = (text: string, act: () => unknown, className = 'plain') => {
  const b = el('button', { type: 'button', className, textContent: text });
  b.onclick = act;
  return b;
};

/** `changed` runs after a preference or the saved places changed. */
export function prepareSettings(store: Store, maps: MapsPanel, changed: () => void) {
  function select<T extends string>(label: string, options: [T, string][], value: T, set: (v: T) => void) {
    const s = el('select', {}, ...options.map(([v, text]) => el('option', { value: v, textContent: text, selected: v === value })));
    s.onchange = () => { set(s.value as T); changed(); };
    return el('label', { className: 'select' }, label, s);
  }
  const appearance = () => select<Theme>('Appearance', [['auto', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']], store.theme, (v) => { store.theme = v; });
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
    try { store.restore(await file.text()); changed(); status.textContent = 'Restored.'; } catch (e) { status.textContent = (e as Error).message; }
  };

  // The voice
  const voiceNote = el('p', { className: 'note', role: 'status' }), voiceBar = el('progress', { hidden: true, max: DOWNLOAD, value: 0 });
  /** The voice being downloaded, if any. */
  let fetching = '';
  function drawVoice(): Node[] {
    const speaker = el('select', { disabled: fetching !== '' }, el('option', { value: '', textContent: 'Built-in' }),
      ...Object.entries(VOICES).map(([kind, ids]) => { const g = el('optgroup', { label: kind }); g.append(...ids.map((id) => el('option', { value: id, textContent: voiceName(id) }))); return g; }));
    speaker.value = fetching || store.speaker;
    speaker.onchange = () => void useVoice(speaker.value);
    const listen = button('Listen', async () => {
      // Puts it in order, if something is wrong with it.
      if (store.speaker && announcer.problem) { void useVoice(store.speaker); return; }
      readySound();
      listen.disabled = true;
      await sample();
      listen.disabled = false;
      voiceNote.textContent = store.speaker ? announcer.problem : '';
    });
    listen.disabled = fetching !== '';
    if (!fetching && store.speaker && announcer.problem) voiceNote.textContent = announcer.problem;
    const remove = button('Delete voices', async () => {
      store.speaker = '';
      await removeVoices();
      drawTab();
      voiceNote.textContent = 'Deleted.';
    });
    remove.hidden = true;
    if (!fetching) void installed().then((there) => { remove.hidden = !there; });
    return [el('label', { className: 'select' }, 'Voice', speaker),
      select<Voice>('Say', [['all', 'Everything'], ['alerts', 'Only alerts'], ['off', 'Nothing']], store.voice, (v) => { store.voice = v; }),
      el('div', { className: 'row' }, listen, remove), voiceBar, voiceNote,
      el('p', { className: 'note', textContent: `The built-in voice is the one of this device. The others sound more natural. They need a download of ${Math.round(DOWNLOAD / 1e6)} MB, once for all of them with the same accent, and then work offline. This device makes their speech ahead of time and keeps it for other trips. What is not ready in time is said by the built-in voice.` })];
  }
  async function useVoice(id: string) {
    readySound();
    voiceNote.textContent = '';
    if (!id) { store.speaker = ''; announcer.renew(); changed(); return; }
    fetching = id;
    drawTab();
    voiceNote.textContent = 'Preparing the voice…';
    let problem = '';
    try {
      await install(id, (bytes) => {
        voiceBar.hidden = bytes >= DOWNLOAD;
        voiceBar.value = bytes;
        voiceNote.textContent = bytes >= DOWNLOAD ? 'Preparing the voice…' : `Downloading ${Math.round(bytes / 1e6)} of ${Math.round(DOWNLOAD / 1e6)} MB. Keep this page open.`;
      });
      store.speaker = id;
      announcer.renew();
      changed();
    } catch (e) { problem = `This voice could not be used: ${(e as Error).message}`; }
    fetching = '';
    voiceBar.hidden = true;
    voiceNote.textContent = problem;
    drawTab();
    if (!problem && box.open && tab === 'Voice') void sample();
  }

  // The window
  const TABS: Record<string, () => Node[]> = {
    Routes: () => [drawAvoid(), el('p', { className: 'note', textContent: 'If there is no other way, the route uses one anyway and says so.' })],
    Voice: drawVoice,
    Display: () => [select<Units>('Distances', [['mi', 'Miles'], ['km', 'Kilometers']], store.units, (v) => { store.units = v; }), appearance(),
      el('div', { className: 'keys' }, el('h2', { textContent: 'Keyboard' }), el('dl', {}, ...KEYS.flatMap(([key, what]) => [el('dt', {}, el('kbd', { textContent: key })), el('dd', { textContent: what })])))],
    Maps: () => [maps.node,
      el('h2', { textContent: 'Plugin' }), drawPlugin(), pluginFile, pluginNote,
      el('p', { className: 'note', textContent: 'Kept in this browser. A plugin can see everything in this app, so only add one you trust.' })],
    Data: () => [el('h2', { textContent: 'Places and settings' }),
      el('div', { className: 'row' }, button('Save a backup', backUp), button('Restore', () => choose.click()),
        button('Clear recent places', () => { store.clearRecents(); status.textContent = 'Cleared.'; })), choose, status, ...drawUsage()],
  };
  let tab = 'Routes';
  const box = el('dialog', { className: 'window settings', ariaLabel: 'Settings' }), body = el('div', { className: 'body', role: 'tabpanel', id: 'setting' });
  const tabs = el('div', { className: 'tabs', role: 'tablist' }, ...Object.keys(TABS).map((name) => {
    const b = button(name, () => openTab(name), '');
    b.role = 'tab';
    b.setAttribute('aria-controls', 'setting');
    return b;
  }));
  tabs.onkeydown = (e) => {
    const names = Object.keys(TABS), by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    openTab(names[(names.indexOf(tab) + by + names.length) % names.length]);
    tabs.querySelector<HTMLElement>('[aria-selected=true]')?.focus();
  };
  function openTab(name: string) {
    tab = name;
    status.textContent = '';
    if (!fetching) voiceNote.textContent = '';
    drawTab();
    body.scrollTop = 0;
    if (tab === 'Data') void tellUsage();
    if (tab === 'Maps') maps.show();
  }
  function drawTab() {
    for (const b of tabs.querySelectorAll('button')) { const on = b.textContent === tab; b.ariaSelected = String(on); b.tabIndex = on ? 0 : -1; }
    body.ariaLabel = tab;
    body.replaceChildren(...TABS[tab]());
  }
  /** Not while maps are being added: that goes on until it is done. */
  const leave = () => { if (!maps.busy()) box.close(); };
  const close = button('', leave, 'icon');
  close.ariaLabel = 'Close settings';
  close.append(icon('close'));
  box.append(el('header', {}, el('h2', { textContent: 'Settings' }), close), tabs, body);
  let closed = () => {};
  // Going back meanwhile leaves it open.
  const open = () => { closed = opened(() => { if (maps.busy()) open(); else box.close(); }); };
  box.onclose = () => closed();
  box.oncancel = (e) => { if (maps.busy()) e.preventDefault(); };
  box.onclick = (e) => { if (e.target === box) leave(); };
  // Not to the map behind it.
  box.onkeydown = (e) => e.stopPropagation();
  document.body.append(box);
  const show = (at = tab) => {
    if (box.open) return;
    open();
    openTab(at);
    box.showModal();
    tabs.querySelector<HTMLElement>('[aria-selected=true]')?.focus();
  };
  /** `brief` is what is of use during a drive. */
  return { show, brief: (): Node[] => [drawAvoid(), appearance()] };
}
