export const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** Calls `act` while the mouse is on something, or the keyboard, with whether it is. A finger only presses. */
export function onPointing(e: HTMLElement, act: (on: boolean) => void) {
  e.onpointerenter = (p) => { if (p.pointerType === 'mouse') act(true); };
  e.onpointerleave = (p) => { if (p.pointerType === 'mouse') act(false); };
  e.onfocus = () => { if (e.matches(':focus-visible')) act(true); };
  e.onblur = () => act(false);
}

/** Line drawings on a 24 by 24 grid. */
const ICONS = {
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  done: 'M5 12.5l5 5L19.5 7',
  back: 'M20 12H5M11 6l-6 6 6 6',
  add: 'M12 5v14M5 12h14',
  grip: 'M5 9h14M5 15h14',
  swap: 'M8 4v15M4 8l4-4 4 4M16 20V5M12 16l4 4 4-4',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  directions: 'M6 16.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5',
  pin: 'M12 21.5s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12zM12 7.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  /** A pin to one side of the road. */
  pinLeft: 'M19 21V4M16 7l3-3 3 3M8 19s5-5.2 5-9a5 5 0 0 0-10 0c0 3.8 5 9 5 9zM8 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
  pinRight: 'M5 21V4M2 7l3-3 3 3M16 19s5-5.2 5-9a5 5 0 0 0-10 0c0 3.8 5 9 5 9zM16 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3.5 2',
  star: 'M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.7l6.2-.9z',
  home: 'M4 11l8-7 8 7v9h-5.5v-6h-5v6H4z',
  work: 'M3.5 8h17v11.5h-17zM9 8V4.5h6V8M3.5 13h17',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21',
  phone: 'M6 3.5h3l1.5 5-2.2 1.6a12 12 0 0 0 5.6 5.6l1.6-2.2 5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4 5.7a2 2 0 0 1 2-2.2z',
  web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9S9 6 12 3',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  sound: 'M4 9.5v5h4l5 4v-13l-5 4zM16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  quiet: 'M4 9.5v5h4l5 4v-13l-5 4zM16.5 9.5l5 5M21.5 9.5l-5 5',
  alerts: 'M4 9.5v5h4l5 4v-13l-5 4zM18.5 7v6M18.5 16.5h.01',
  overview: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 14c2-5 4 1 6-4',
  compass: 'M12 3l4.5 17-4.5-3-4.5 3z',
  play: 'M8 5l11 7-11 7z',
  chart: 'M4 4v16h16M8 15l4-5 3 3 5-7',
  up: 'M5 15l7-7 7 7',
  report: 'M5 21V4.5c5-3 9 3 14 0v9.5c-5 3-9-3-14 0',
  parking: 'M5 3.5h14v17H5zM10 17V7.5h3a2.7 2.7 0 0 1 0 5.4h-3',
  share: 'M12 15V3.5M7.5 8L12 3.5 16.5 8M8 11.5H5v9h14v-9h-3',
  next: 'M9 5l7 7-7 7',
  previous: 'M15 5l-7 7 7 7',
  layers: 'M12 3.5l9 5-9 5-9-5zM3 13l9 5 9-5',
  locate: 'M12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22',
  start: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  straight: 'M12 21V4M6.5 9.5L12 4l5.5 5.5',
  left: 'M17 21v-8a4 4 0 0 0-4-4H5M10 4L5 9l5 5',
  right: 'M7 21v-8a4 4 0 0 1 4-4h8M14 4l5 5-5 5',
  slightLeft: 'M15 21v-8L7 5M7 12V5h7',
  slightRight: 'M9 21v-8l8-8M17 12V5h-7',
  sharpLeft: 'M16 21V6L6 16M6 9v7h7',
  sharpRight: 'M8 21V6l10 10M18 9v7h-7',
  turnaround: 'M17 21V9a5 5 0 0 0-10 0v9M3 14l4 4 4-4',
  /** Two roads become one. */
  merge: 'M12 13V4M7.5 8.5L12 4l4.5 4.5M12 13c0 4.5-5.5 3.5-5.5 8M12 13c0 4.5 5.5 3.5 5.5 8',
  roundabout: 'M12 21v-5M12 6a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM16 7l4-4M15 3h5v5',
};
export type IconName = keyof typeof ICONS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** A button that copies a text. `shown` is what it reads, or nothing for only the sign. */
export function copier(text: string, what: string, shown = ''): HTMLButtonElement {
  const label = `Copy the ${what}`, words = el('span', { textContent: shown }), sign = el('i', {}, icon('copy'));
  const b = el('button', { type: 'button', className: 'copy', title: label, ariaLabel: shown ? `${shown}. ${label}` : label }, ...(shown ? [words] : []), sign);
  let timer = 0;
  b.onclick = async () => {
    const ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
    sign.replaceChildren(icon(ok ? 'done' : 'close'), ok ? 'Copied' : 'Not allowed by the browser');
    clearTimeout(timer);
    timer = window.setTimeout(() => sign.replaceChildren(icon('copy')), 1200);
  };
  return b;
}
