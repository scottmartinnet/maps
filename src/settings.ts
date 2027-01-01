/** The settings window, with a tab for each subject. */
import { el, icon } from './dom.ts';
import { opened } from './back.ts';
import { broken, plugin } from './live.ts';
import type { MapsPanel } from './maps-panel.ts';
import { add, remove } from './plugins.ts';
import { KEYS } from './keys.ts';
import { AVOIDABLE, type Avoid } from './preferences.ts';
import { save } from './shell.ts';
import type { Store, Theme, Units } from './store.ts';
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
    list.append(...(Object.keys(AVOIDABLE) as (keyof typeof AVOIDABLE)[]).map((k) => option(k, AVOIDABLE[k], k === 'highway' && store.avoid.easy)), ...(plugin ? [drawTraffic()] : []),
      option('easy', el('span', {}, 'Easy driving', el('small', { textContent: 'Prefers ordinary streets with lights and avoids highways, frontage roads, and unprotected lefts.' }))));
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
        el('small', { textContent: 'Sends trip logs to the developers: GPS traces, routes, traffic, voice announcements' })))),
      el('div', { className: 'row' }, button('Report a problem', openReport)), usageNote,
      el('p', { className: 'note', textContent: `This device is known as ${store.device}.` })];
  }

  function backUp() {
    const name = `maps-${new Date().toLocaleDateString('sv')}.json`;
    if (save(name, store.backup())) return;
    const url = URL.createObjectURL(new Blob([store.backup()], { type: 'application/json' }));
    el('a', { href: url, download: name }).click();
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
  const voiceNote = el('p', { className: 'note', role: 'status' }), voiceBar = el('progress', { hidden: true, max: DOWNLOAD, ariaLabel: 'Preparing the voice' });
  /** How long it takes to make speech is not known, so then the bar only shows that something goes on. */
  function making() { voiceBar.hidden = false; voiceBar.removeAttribute('value'); voiceNote.textContent = 'Preparing the voice…'; }
  /** The voice being downloaded or made ready, if any. */
  let fetching = '';
  const voices = new Map(['', ...Object.values(VOICES).flat()].map((id) => {
    const b = button(id ? voiceName(id) : 'Built-in', () => { if (id === store.speaker && !announcer.problem) void listen(); else void useVoice(id); });
    return [id, b];
  }));
  const deleteVoices = button('Delete voices', async () => {
    store.speaker = '';
    await removeVoices();
    markVoices();
    voiceNote.textContent = 'Deleted.';
  });
  /** Shows which voice is in use, and whether there are any to delete. */
  function markVoices() {
    for (const [id, b] of voices) { b.ariaPressed = String(id === (fetching || store.speaker)); b.disabled = fetching !== '' && id !== fetching; }
    void installed().then((there) => { deleteVoices.hidden = !there || fetching !== ''; });
  }
  const drawVoice = (): Node[] => {
    markVoices();
    if (!fetching && store.speaker) voiceNote.textContent = announcer.problem;
    const kind = (name: string, ids: string[]) => [el('h2', { textContent: name }), el('div', { className: 'voices' }, ...ids.map((id) => voices.get(id)!))];
    return [...kind('This device', ['']), ...Object.entries(VOICES).flatMap(([name, ids]) => kind(name, ids)),
      el('div', { className: 'row' }, deleteVoices), el('div', { className: 'making' }, voiceBar, voiceNote)];
  };
  /** Goes up when something else is to be heard. */
  let turn = 0;
  /** Says something in the voice in use. */
  async function listen() {
    if (fetching) return;
    const mine = ++turn, now = () => mine === turn && !fetching;
    readySound();
    voiceNote.textContent = '';
    // Most often it was made before.
    const soon = setTimeout(() => { if (now()) making(); }, 200);
    await sample(() => { clearTimeout(soon); if (now()) { voiceBar.hidden = true; voiceNote.textContent = ''; } });
    if (now() && store.speaker) voiceNote.textContent = announcer.problem;
  }
  async function useVoice(id: string) {
    if (fetching) return;
    readySound();
    turn++;
    voiceBar.hidden = true;
    voiceNote.textContent = '';
    let problem = '';
    if (id) {
      fetching = id;
      markVoices();
      // Not for one that is there already.
      const soon = setTimeout(making, 200);
      try {
        await install(id, (bytes) => {
          clearTimeout(soon);
          if (bytes >= DOWNLOAD) { making(); return; }
          voiceBar.hidden = false;
          voiceBar.value = bytes;
          voiceNote.textContent = `Downloading ${Math.round(bytes / 1e6)} of ${Math.round(DOWNLOAD / 1e6)} MB. Keep this page open.`;
        }, announcer.problem !== '');
      } catch (e) { problem = `This voice could not be used: ${(e as Error).message}`; }
      clearTimeout(soon);
      fetching = '';
    }
    if (!problem) { store.speaker = id; announcer.renew(); changed(); }
    voiceBar.hidden = true;
    voiceNote.textContent = problem;
    markVoices();
    if (!problem && box.open && tab === 'Voice') void listen();
  }

  // The window
  const TABS: Record<string, () => Node[]> = {
    Routes: () => [drawAvoid()],
    Voice: drawVoice,
    Display: () => [select<Units>('Distances', [['mi', 'Miles'], ['km', 'Kilometers']], store.units, (v) => { store.units = v; }), appearance(),
      el('div', { className: 'keys' }, el('h2', { textContent: 'Keyboard' }), el('dl', {}, ...KEYS.flatMap(([key, what]) => [el('dt', {}, el('kbd', { textContent: key })), el('dd', { textContent: what })])))],
    Maps: () => [maps.node],
    Data: () => [el('h2', { textContent: 'Places and settings' }),
      el('div', { className: 'row' }, button('Save a backup', backUp), button('Restore', () => choose.click()),
        button('Clear recent places', () => { store.clearRecents(); status.textContent = 'Cleared.'; })), choose, status,
      el('h2', { textContent: 'Plugin' }), drawPlugin(), pluginFile, pluginNote,
      el('p', { className: 'note', textContent: 'Kept on this device.' }), ...drawUsage()],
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
