/** The button that changes between the map and pictures from the air, and beside it whose pictures there are here, to leave some out. */
import type { Offer } from './aerial-tile.ts';
import { el, icon } from './dom.ts';
import { pixelSize } from './format.ts';
import { aerialHere, aerialSeenNow, hideAerial, isHidden, map, showAerial } from './map.ts';
import type { Store } from './store.ts';

export function prepareAerial(store: Store) {
  const button = el('button', { type: 'button', title: 'Aerial view', ariaLabel: 'Aerial view' }, icon('layers'));
  const list = el('div'), sources = el('div', { className: 'sources' }, list), box = el('div', { className: 'maplibregl-ctrl maplibregl-ctrl-group aerial' }, button, sources);
  const show = () => { button.classList.toggle('on', store.aerial); button.ariaPressed = String(store.aerial); sources.classList.toggle('off', !store.aerial); showAerial(store.aerial); };
  button.onclick = (e) => {
    // Nothing hovers with a finger: the first press opens the list, and only one while it is open turns the pictures off.
    const finger = (e as PointerEvent).pointerType === 'touch', open = sources.classList.contains('open');
    if (finger) sources.classList.toggle('open', !open);
    if (finger && store.aerial && !open) return;
    store.aerial = !store.aerial;
    show();
  };
  addEventListener('pointerdown', (e) => { if (!box.contains(e.target as Node)) sources.classList.remove('open'); });

  const row = ({ id, name, taken, pixel }: Offer, seen: boolean) => {
    // The one of the whole country is under all others, and stays.
    const check = el('input', { type: 'checkbox', checked: !isHidden(id), disabled: id === 'usgs' });
    check.onchange = () => hideAerial(id, !check.checked);
    return el('label', { className: seen ? 'seen' : '', title: seen ? '' : 'Not on the screen now' }, check, el('span', {}, name, el('small', { textContent: [taken, pixelSize(pixel)].filter(Boolean).join(' · ') })));
  };
  let shown = '';
  map.on('idle', async () => {
    const seen = new Set(aerialSeenNow().map((s) => s.id)), here = await aerialHere(), now = JSON.stringify(here.map(({ id }) => [id, seen.has(id), isHidden(id)]));
    // The same list stays, so that nothing changes under the mouse or loses the focus.
    if (now === shown) return;
    shown = now;
    const at = [...list.children].findIndex((l) => l.contains(document.activeElement));
    list.replaceChildren(...here.map((s) => row(s, seen.has(s.id))));
    if (at >= 0) list.children[at]?.querySelector('input')?.focus();
  });
  // The pictures are not on the device.
  const connected = () => { box.hidden = !navigator.onLine; };
  for (const change of ['online', 'offline']) addEventListener(change, connected);
  map.addControl({ onAdd: () => box, onRemove: () => box.remove() }, 'bottom-right');
  connected();
  show();
}
