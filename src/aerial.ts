/** The button that changes between the map and pictures from the air. */
import { el, icon } from './dom.ts';
import { map, showAerial } from './map.ts';
import type { Store } from './store.ts';

export function prepareAerial(store: Store) {
  const button = el('button', { type: 'button', title: 'Aerial view', ariaLabel: 'Aerial view' }, icon('layers'));
  const box = el('div', { className: 'maplibregl-ctrl maplibregl-ctrl-group aerial' }, button);
  const show = () => { button.classList.toggle('on', store.aerial); button.ariaPressed = String(store.aerial); showAerial(store.aerial); };
  button.onclick = () => { store.aerial = !store.aerial; show(); };
  // The pictures are not on the device.
  const connected = () => { box.hidden = !navigator.onLine; };
  for (const change of ['online', 'offline']) addEventListener(change, connected);
  map.addControl({ onAdd: () => box, onRemove: () => box.remove() }, 'bottom-right');
  connected();
  show();
}
