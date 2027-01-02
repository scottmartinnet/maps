import {
  type IconNode, ArrowLeft, ArrowUpDown, Briefcase, ChartLine, Check, ChevronLeft, ChevronRight, ChevronUp, Clock, Copy,
  Flag, Globe, GripHorizontal, House, Layers, List, Locate, Maximize, Minus, NavigationVertical, Phone, Play, Plus, Route,
  Search, Settings2, Share, Star, Volume, Volume2, VolumeX, X,
} from 'lucide';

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

/** Line drawings on a 24 by 24 grid: Lucide for what buttons do, and our own for turns, as paths. */
const ICONS = {
  close: X,
  copy: Copy,
  done: Check,
  back: ArrowLeft,
  add: Plus,
  less: Minus,
  grip: GripHorizontal,
  swap: ArrowUpDown,
  settings: Settings2,
  directions: Route,
  clock: Clock,
  star: Star,
  home: House,
  work: Briefcase,
  search: Search,
  phone: Phone,
  web: Globe,
  list: List,
  sound: Volume2,
  quiet: VolumeX,
  overview: Maximize,
  compass: NavigationVertical,
  play: Play,
  chart: ChartLine,
  up: ChevronUp,
  report: Flag,
  share: Share,
  next: ChevronRight,
  previous: ChevronLeft,
  layers: Layers,
  locate: Locate,
  /** The speaker of `sound`, with an exclamation mark. */
  alerts: [...Volume, ['path', { d: 'M18 8v5M18 16.5h.01' }]] as IconNode,
  parking: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9.5 17V7.5H13a2.8 2.8 0 0 1 0 5.6H9.5',
  pin: 'M12 21.5s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12zM12 7.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  /** A pin to one side of the road. */
  pinLeft: 'M19 21V4M16 7l3-3 3 3M8 19s5-5.2 5-9a5 5 0 0 0-10 0c0 3.8 5 9 5 9zM8 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
  pinRight: 'M5 21V4M2 7l3-3 3 3M16 19s5-5.2 5-9a5 5 0 0 0-10 0c0 3.8 5 9 5 9zM16 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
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
  const make = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: object) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
    return e;
  };
  const drawing = ICONS[name], svg = make('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.append(...(typeof drawing === 'string' ? [make('path', { d: drawing })] : drawing.map(([tag, a]) => make(tag as 'path', a))));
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
