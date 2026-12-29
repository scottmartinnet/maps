/** Recording how the app is used, if that is wanted, and reporting problems. Both go to the address in .env (see tools/usage-store). */
import { opened } from './back.ts';
import { createStore, del, get, keys, set } from 'idb-keyval';
import { el } from './dom.ts';
import { Recorder } from './recorder.ts';
import type { Store } from './store.ts';

const files = createStore('maps-usage', 'files');
let store: Store | null = null, about = (): object => ({}), shown = (): object => ({});

export const recorder = new Recorder({
  shelf: { keys: () => keys<string>(files), get: (k) => get(k, files), set: (k, v) => set(k, v, files), del: (k) => del(k, files) },
  where: import.meta.env.VITE_USAGE_STORE ?? '', device: () => store?.device ?? '', on: () => store?.record ?? false, about: () => about(),
});
/** `what` tells about the app, and `screen` what is on the screen. */
export function prepareUsage(s: Store, what: () => object, screen: () => object) {
  store = s;
  about = what;
  shown = screen;
  const put = () => void recorder.flush().then(() => recorder.send()).catch((e) => console.warn(e));
  put();
  setInterval(put, 60_000);
  addEventListener('online', put);
  // The page may not come back from this.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') put(); });
  addEventListener('error', (e) => recorder.note('error', { text: e.message, at: `${e.filename}:${e.lineno}` }));
  addEventListener('unhandledrejection', (e) => recorder.note('error', { text: String(e.reason?.stack ?? e.reason) }));
}
/** Reports need somewhere to go. */
export const canReport = !!import.meta.env.VITE_USAGE_STORE;

export function openReport() {
  // What counts is the moment of the press, not when the text is finished.
  const pressed = Date.now(), before = shown();
  const text = el('textarea', { rows: 4, placeholder: 'What is wrong?', ariaLabel: 'What is wrong?', required: true });
  const send = el('button', { className: 'plain main', textContent: 'Send' }), cancel = el('button', { type: 'button', className: 'plain', textContent: 'Cancel' });
  const note = el('p', { className: 'note', role: 'status', textContent: 'Your trip, the traffic and your positions of the last few minutes are sent with it to the makers of this app.' });
  const form = el('form', {}, el('h2', { textContent: 'Report a problem' }), text, note, el('div', { className: 'row' }, cancel, send));
  const box = el('dialog', { className: 'report' }, form);
  cancel.onclick = () => box.close();
  const closed = opened(() => box.close());
  box.onclose = () => { box.remove(); closed(); };
  // Not to the map or guidance behind it.
  box.onkeydown = (e) => e.stopPropagation();
  form.onsubmit = async (e) => {
    e.preventDefault();
    send.disabled = text.disabled = true;
    note.textContent = 'Sending…';
    try { note.textContent = await recorder.report(text.value.trim(), pressed, before) ? 'Sent. Thank you.' : 'Saved. It will be sent when there is a connection.'; } catch (x) {
      note.textContent = `It could not be saved: ${(x as Error).message}`;
      send.disabled = text.disabled = false;
      return;
    }
    send.remove();
    cancel.textContent = 'Close';
    setTimeout(() => box.close(), 2500);
  };
  document.body.append(box);
  box.showModal();
}
