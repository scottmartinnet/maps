import {
  type IconNode, ArrowLeft, ArrowUpDown, Briefcase, ChartLine, Check, ChevronLeft, ChevronRight, ChevronUp, Clock, Copy,
  Flag, Globe, GripHorizontal, House, Layers, List, Locate, MapPin, Maximize, Minus, NavigationVertical, Phone, Play, Plus,
  Route, Search, Settings2, Share, Star, Volume, Volume2, VolumeX, X,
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

/** A ring with a dot in it. */
const point = (cx: number, cy: number, r: number, dot: number): IconNode => [['circle', { cx, cy, r }], ['circle', { cx, cy, r: dot, fill: 'currentColor', stroke: 'none' }]];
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
  pin: MapPin,
  /** The destination as it is marked on the map, and the same to one side of the road. */
  arrive: point(12, 12, 8, 3.2),
  arriveLeft: [...point(7, 12, 5, 1.8), ['path', { d: 'M19 21V4M16 7l3-3 3 3' }]] as IconNode,
  arriveRight: [...point(17, 12, 5, 1.8), ['path', { d: 'M5 21V4M2 7l3-3 3 3' }]] as IconNode,
  start: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  straight: 'M12 21V4M6.5 9.5L12 4l5.5 5.5',
  left: 'M17 21v-8a4 4 0 0 0-4-4H5M10 4L5 9l5 5',
  right: 'M7 21v-8a4 4 0 0 1 4-4h8M14 4l5 5-5 5',
  slightLeft: 'M15 21v-4.7a8 8 0 0 0-2.34-5.64L7 5M7 12V5h7',
  slightRight: 'M9 21v-4.7a8 8 0 0 1 2.34-5.64L17 5M17 12V5h-7',
  sharpLeft: 'M18 21V8.5a3.5 3.5 0 0 0-5.97-2.47L5 13.06M5 7v6.06h6.06',
  sharpRight: 'M6 21V8.5a3.5 3.5 0 0 1 5.97-2.47L19 13.06M19 7v6.06h-6.06',
  turnaround: 'M17 21V9a5 5 0 0 0-10 0v9M3 14l4 4 4-4',
  /** Two roads become one. */
  merge: 'M12 13V4M7.5 8.5L12 4l4.5 4.5M12 13c0 4.5-5.5 3.5-5.5 8M12 13c0 4.5 5.5 3.5 5.5 8',
  /** Around, for when the way out is not known. */
  roundabout: [['circle', { cx: 12, cy: 10, r: 6.5, opacity: 0.35 }], ['path', { d: 'M12 22.5v-6A6.5 6.5 0 0 0 18.25 8.2M14.95 11.5l3.3-3.3 3.3 3.3' }]] as IconNode,
};
export type IconName = keyof typeof ICONS | `roundabout ${number}`;

/** A roundabout with the way through it, coming from below. `turn` is the way out in degrees: 0 is straight on, and less is to the left. */
function roundabout(turn: number): IconNode {
  // Ways in and out that are almost the same would be drawn over each other.
  const way = (Math.max(-140, Math.min(140, turn)) * Math.PI) / 180, [x, y] = [Math.sin(way), -Math.cos(way)], ring = 4.5, tip = 10.5;
  const at = (out: number, aside = 0) => `${(12 + x * out - y * aside).toFixed(2)} ${(12 + y * out + x * aside).toFixed(2)}`;
  return [
    ['circle', { cx: 12, cy: 12, r: ring, opacity: 0.35 }],
    ['path', { d: `M12 22.5V${12 + ring}A${ring} ${ring} 0 ${turn < 0 ? 1 : 0} 0 ${at(ring)}L${at(tip)}M${at(tip - 3, -3)}L${at(tip)}L${at(tip - 3, 3)}` }],
  ];
}

export function icon(name: IconName): SVGSVGElement {
  const make = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: object) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
    return e;
  };
  const drawing = name.startsWith('roundabout ') ? roundabout(Number(name.split(' ')[1])) : ICONS[name as keyof typeof ICONS], svg = make('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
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
