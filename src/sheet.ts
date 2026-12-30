/** The panel on a phone: its height follows the finger, and settles at one of three sizes. On a wide screen it has none of this. */
import { $ } from './dom.ts';

export type Size = 'small' | 'half' | 'full';
const SIZES: Size[] = ['small', 'half', 'full'];
/** Pixels: what still counts as a press, and how far a drag has to go to end at the next size. */
const STILL = 6, FAR = 40;

const sheet = $('#sheet'), content = $('#content'), handle = $('#handle');
const narrow = () => innerWidth <= 700;
const size = (): Size => (sheet.classList.contains('small') ? 'small' : sheet.classList.contains('full') ? 'full' : 'half');

export function settle(to: Size) {
  sheet.classList.toggle('small', to === 'small');
  sheet.classList.toggle('full', to === 'full');
  sheet.style.removeProperty('height');
  sheet.style.removeProperty('--was');
  sheet.classList.remove('dragged');
}

/** How far up a drag has come, from where it began. */
function drag() {
  const from = sheet.offsetHeight, was = size();
  sheet.classList.add('dragged');
  return {
    to(up: number) { sheet.style.height = `${Math.max(60, from + up)}px`; },
    end(up: number) {
      const now = sheet.offsetHeight, i = SIZES.indexOf(was);
      // A long drag can pass the size in the middle: the closest one counts, but at least the next.
      const near = SIZES.map((s) => { settle(s); return Math.abs(sheet.offsetHeight - now); }), closest = near.indexOf(Math.min(...near));
      settle(SIZES[Math.abs(up) < FAR ? i : up > 0 ? Math.min(2, Math.max(closest, i + 1)) : Math.max(0, Math.min(closest, i - 1))]);
    },
    cancel() { settle(was); },
  };
}

let dragging = false;
handle.onpointerdown = (e) => {
  handle.setPointerCapture(e.pointerId);
  let d: ReturnType<typeof drag> | null = null;
  dragging = false;
  handle.onpointermove = (m) => {
    const up = e.clientY - m.clientY;
    if (!d && Math.abs(up) < STILL) return;
    d ??= drag();
    dragging = true;
    d.to(up);
  };
  const done = (act: () => void) => () => { handle.onpointermove = handle.onpointerup = handle.onpointercancel = null; act(); };
  handle.onpointerup = (u) => done(() => d?.end(e.clientY - u.clientY))();
  handle.onpointercancel = done(() => d?.cancel());
};
handle.onclick = () => {
  // The end of a drag is no press.
  if (dragging) { dragging = false; return; }
  settle(size() === 'half' ? 'small' : 'half');
};

// Its content moves the panel too, where it cannot scroll that way itself.
content.addEventListener('touchstart', (e: TouchEvent) => {
  if (!narrow() || e.touches.length !== 1 || (e.target as Element).closest('input, textarea, select')) return;
  const { clientX: x, clientY: y } = e.touches[0], stop = new AbortController(), { signal } = stop;
  let d: ReturnType<typeof drag> | null = null, up = 0;
  content.addEventListener('touchmove', (m: TouchEvent) => {
    if (m.touches.length !== 1) { d?.cancel(); stop.abort(); return; }
    up = y - m.touches[0].clientY;
    if (!d) {
      const side = Math.abs(x - m.touches[0].clientX);
      if (Math.max(side, Math.abs(up)) < 3) return;
      const grows = up > 0 && size() !== 'full' && content.scrollHeight > content.clientHeight + 1, shrinks = up < 0 && size() !== 'small' && content.scrollTop <= 0;
      if (side > Math.abs(up) || !(grows || shrinks)) { stop.abort(); return; }
      d = drag();
    }
    m.preventDefault();
    d.to(up);
  }, { passive: false, signal });
  content.addEventListener('touchend', () => { d?.end(up); stop.abort(); }, { signal });
  content.addEventListener('touchcancel', () => { d?.cancel(); stop.abort(); }, { signal });
}, { passive: true });
