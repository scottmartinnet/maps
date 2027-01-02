/** How a trip went compared with what was expected, over the whole screen. Also during the trip, for what there is of it so far. */
import { opened } from './back.ts';
import { el, icon } from './dom.ts';
import { arrival, speed, speedUnit } from './format.ts';
import type { Causes, Mark, Sample, Summary } from './trip-log.ts';

const WHY: Record<Mark['why'], string> = { left: 'New route', faster: 'Faster route', changed: 'Trip changed' };
const MPH = 2.23694;
/** The height of a chart, and the room around it for numbers, in pixels. */
const HIGH = 150, EDGE = { left: 38, right: 10, top: 8, bottom: 20 };
/** Fewer points than pixels: this many pixels for each. */
const WIDE = 2;
/** Less than this, in seconds, is no difference worth a word. */
const SAME = 5;

/** Minutes and seconds, and hours if there are any. */
export function exactly(seconds: number): string {
  const s = Math.round(Math.abs(seconds)), two = (n: number) => String(n).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
const signed = (seconds: number) => `${Math.round(seconds) > 0 ? '+' : Math.round(seconds) < 0 ? '−' : ''}${exactly(seconds)}`;
export const compared = (behind: number) => (Math.abs(behind) < SAME ? 'as expected' : `${exactly(behind)} ${behind > 0 ? 'slower' : 'faster'} than expected`);

/** One point for each of so many parts of the trip. */
export function thin(samples: Sample[], most: number): Sample[] {
  const end = samples.at(-1)?.t ?? 0;
  if (samples.length <= most || end <= 0) return samples;
  const parts: Sample[][] = [];
  for (const s of samples) (parts[Math.min(most - 1, Math.floor((s.t / end) * most))] ??= []).push(s);
  return parts.filter(Boolean).map((p) => ({ ...p[p.length - 1], speed: p.reduce((n, s) => n + s.speed, 0) / p.length }));
}
/** Even steps that are easy to read, at most so many. */
const step = (size: number, most: number, steps: number[]) => steps.find((s) => size / s <= most) ?? Math.ceil(size / most / 3600) * 3600;
const SPEEDS = [5, 10, 20, 25, 50, 100], TIMES = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

function svg(name: string, attributes: Record<string, string | number>, ...inside: (Node | string)[]): SVGElement {
  const e = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, String(v));
  e.append(...inside);
  return e;
}

/** Both charts have the same times below them, and the same line at the finger. */
function charts(s: Summary, width: number, clock: (t: number) => string): Node[] {
  const points = thin(s.samples, Math.floor((width - EDGE.left - EDGE.right) / WIDE)), end = Math.max(1, s.seconds), right = width - EDGE.right, floor = HIGH - EDGE.bottom;
  const x = (t: number) => EDGE.left + (t / end) * (right - EDGE.left);
  const path = (list: [number, number][]) => list.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('');
  const every = step(end, Math.max(2, Math.floor(width / 110)), TIMES), times: Node[] = [];
  for (let t = every - (s.began % every); t < end; t += every) if (x(t) > EDGE.left + 20 && x(t) < right - 24) times.push(svg('text', { x: x(t), y: HIGH - 4, 'text-anchor': 'middle' }, clock(t)));
  const grid = (y: number, text: string, zero = false) => [svg('line', { class: zero ? 'zero' : 'grid', x1: EDGE.left, x2: right, y1: y, y2: y }), svg('text', { x: EDGE.left - 6, y: y + 4, 'text-anchor': 'end' }, text)];
  const still: Node[] = [];
  for (let i = 0; i < s.samples.length; i++) {
    let j = i;
    while (s.samples[j + 1]?.speed < 1 && s.samples[i].speed < 1) j++;
    if (s.samples[j].t - s.samples[i].t >= 3) still.push(svg('rect', { class: 'still', x: x(s.samples[i].t), width: Math.max(1, x(s.samples[j].t) - x(s.samples[i].t)), y: EDGE.top, height: floor - EDGE.top }));
    i = j;
  }

  // Speed
  const fast = points.map((p) => speed(p.speed * MPH)), limits = points.map((p) => (p.mph ? speed(p.mph) : 0)), most = Math.max(20, ...fast, ...limits) * 1.08, by = step(most, 4, SPEEDS);
  const up = (v: number) => floor - (v / most) * (floor - EDGE.top);
  const limit: string[] = [];
  limits.forEach((v, i) => {
    const before = limits[i - 1] ?? 0;
    if (v) limit.push(`${before ? 'L' : 'M'}${x(points[i].t).toFixed(1)} ${up(before || v).toFixed(1)}L${x(points[i].t).toFixed(1)} ${up(v).toFixed(1)}`);
  });
  const lines: Node[] = [];
  for (let v = 0; v < most; v += by) lines.push(...grid(up(v), String(v), v === 0));
  const first = [...still, ...lines, svg('path', { class: 'limit', d: limit.join('') }), svg('path', { class: 'speed', d: path(points.map((p, i) => [x(p.t), up(fast[i])])) })];

  // Ahead or behind
  const low = Math.min(-15, ...points.map((p) => p.behind)) * 1.1, high = Math.max(15, ...points.map((p) => p.behind)) * 1.1, apart = step(high - low, 4, TIMES);
  const at = (v: number) => EDGE.top + ((high - v) / (high - low)) * (floor - EDGE.top), marks: Node[] = [];
  const area = (edge: (v: number) => number) => path([[x(points[0]?.t ?? 0), at(0)], ...points.map((p): [number, number] => [x(p.t), at(edge(p.behind))]), [x(points.at(-1)?.t ?? 0), at(0)]]);
  for (let v = Math.ceil(low / apart) * apart; v <= high; v += apart) marks.push(...grid(at(v), exactly(v), v === 0));
  const second = [...still.map((n) => n.cloneNode()), svg('path', { class: 'behind', d: area((v) => Math.max(0, v)) }), svg('path', { class: 'ahead', d: area((v) => Math.min(0, v)) }), ...marks,
    svg('path', { class: 'total', d: path(points.map((p) => [x(p.t), at(p.behind)])) }),
    ...s.marks.flatMap(({ t, why }) => { const late = x(t) > width * 0.7; return [svg('line', { class: 'mark', x1: x(t), x2: x(t), y1: EDGE.top, y2: floor }), svg('text', { class: 'event', x: x(t) + (late ? -5 : 5), y: EDGE.top + 11, 'text-anchor': late ? 'end' : 'start' }, WHY[why])]; })];

  const told = el('p', { className: 'told' }), rest = 'Touch a chart for the numbers at a moment.';
  told.textContent = rest;
  const cursors: SVGElement[] = [];
  const draw = (label: string, inside: Node[]) => {
    const cursor = svg('line', { class: 'cursor', x1: 0, x2: 0, y1: EDGE.top, y2: floor, visibility: 'hidden' });
    cursors.push(cursor);
    const chart = svg('svg', { viewBox: `0 0 ${width} ${HIGH}`, width, height: HIGH, role: 'img', 'aria-label': label }, ...inside, ...times.map((n) => n.cloneNode(true)), cursor) as SVGSVGElement;
    const point = (e: PointerEvent) => {
      const t = ((e.clientX - chart.getBoundingClientRect().left - EDGE.left) / (right - EDGE.left)) * end;
      const i = points.reduce((best, p, k) => (Math.abs(p.t - t) < Math.abs(points[best].t - t) ? k : best), 0), p = points[i];
      if (!p) return;
      for (const c of cursors) { c.setAttribute('x1', String(x(p.t))); c.setAttribute('x2', String(x(p.t))); c.setAttribute('visibility', 'visible'); }
      told.textContent = [clock(p.t), `${fast[i]} ${speedUnit()}`, limits[i] ? `limit ${limits[i]}` : '', Math.abs(p.behind) < 1 ? 'on time' : `${exactly(p.behind)} ${p.behind > 0 ? 'behind' : 'ahead'}`].filter(Boolean).join(' · ');
    };
    chart.onpointermove = chart.onpointerdown = point;
    chart.onpointerleave = () => { for (const c of cursors) c.setAttribute('visibility', 'hidden'); told.textContent = rest; };
    return chart;
  };
  const key = (name: string, text: string) => el('span', { className: `key ${name}` }, text);
  return [
    el('h3', {}, `Speed, ${speedUnit()}`, key('speed', 'You'), ...(limit.length > 0 ? [key('limit', 'Limit')] : []), ...(still.length > 0 ? [key('still', 'Standing')] : [])),
    draw(`Speed over time, up to ${Math.max(0, ...fast)} ${speedUnit()}`, first),
    el('h3', {}, 'Against the prediction', key('behind', 'Behind'), key('ahead', 'Ahead')),
    draw(`Time behind or ahead of the prediction. At the end ${compared(s.behind)}.`, second), told,
  ];
}

const CAUSES: [keyof Causes, string][] = [['lot', 'Leaving the parking lot'], ['stops', 'Lights and stops'], ['driving', 'Driving'], ['traffic', 'Changes in traffic'], ['detours', 'Other routes']];
/** What made the difference, as bars to both sides of the middle. */
function causes(s: Summary): Node {
  const shown = CAUSES.filter(([k]) => k === 'stops' || k === 'driving' || Math.abs(s.causes[k]) >= 1), most = Math.max(30, ...shown.map(([k]) => Math.abs(s.causes[k])));
  const note = (k: keyof Causes) => (k !== 'stops' ? '' : s.times === 0 ? `No stops, ${exactly(s.waits)} expected` : `${exactly(s.stood)} at ${s.times} ${s.times === 1 ? 'stop' : 'stops'}, ${exactly(s.waits)} expected`);
  return el('dl', { className: 'causes' }, ...shown.flatMap(([k, name]) => {
    const v = s.causes[k], bar = el('i', { className: v > 0 ? 'behind' : 'ahead' });
    bar.style.width = `${(Math.abs(v) / most) * 50}%`;
    bar.style[v > 0 ? 'left' : 'right'] = '50%';
    return [el('dt', {}, name, el('small', { textContent: note(k) })), el('dd', {}, el('span', {}, bar), el('b', { textContent: signed(v) }))];
  }));
}

let close: (() => void) | null = null;
export function closeSummary() { close?.(); }
/** At the end of a trip, the summary is what says so, and closing it ends the drive. `told` is more to say or do there. */
export interface Arrival { title: string; told: Node[]; done: () => void }
/** `now` gives the trip as it is at the moment, or null if it has not begun. `name` is where it goes. */
export function openSummary(now: () => Summary | null, name: string, end: Arrival | null = null) {
  closeSummary();
  const title = el('h2'), body = el('div', { className: 'body' }), leave = end ? el('button', { type: 'button', className: 'plain main', textContent: 'Done' }) : el('button', { type: 'button', className: 'icon', ariaLabel: 'Close the summary' }, icon('close'));
  const box = el('dialog', { className: 'window trip', ariaLabel: 'Trip summary' }, el('header', {}, title, leave), body);
  const told = end && end.told.length > 0 ? [el('div', { className: 'there' }, ...end.told)] : [];
  let held = false;
  const draw = () => {
    const s = now();
    title.textContent = end?.title ?? (s?.arrived ? (name ? `Arrived at ${name}` : 'Arrived') : 'Trip so far');
    if (!s || s.samples.length === 0) { body.replaceChildren(...told, ...(end ? [] : [el('p', { className: 'note', textContent: 'The trip has not begun yet.' })])); return; }
    const clock = (t: number) => arrival(0, new Date((s.began + t) * 1000)), at = body.scrollTop;
    body.replaceChildren(...told,
      el('p', { className: 'result' }, el('strong', { textContent: exactly(s.seconds) }), el('span', { textContent: s.arrived ? compared(s.behind) : Math.abs(s.behind) < SAME ? 'on time so far' : `${exactly(s.behind)} ${s.behind > 0 ? 'behind' : 'ahead'} so far` }),
        el('small', { textContent: s.arrived ? `${exactly(s.expected)} expected · ${clock(0)} to ${clock(s.seconds)}` : `Set off ${clock(0)} · arrive ${clock(s.seconds + s.left)}, ${clock(s.expected)} expected` })),
      ...charts(s, Math.max(260, body.clientWidth - 2 * parseFloat(getComputedStyle(body).paddingLeft)), clock), el('h3', {}, 'What made the difference'), causes(s));
    body.scrollTop = at;
  };
  // It goes on with the trip, but not under a finger.
  const timer = setInterval(() => { if (!held && !end && !now()?.arrived) draw(); }, 1000);
  body.onpointerdown = () => { held = true; };
  body.onpointerup = body.onpointercancel = () => { held = false; };
  const resized = () => draw();
  addEventListener('resize', resized);
  // The event that it is closed only comes later, when another one may be open.
  const shut = () => {
    if (!box.isConnected) return;
    clearInterval(timer);
    removeEventListener('resize', resized);
    close = null;
    box.close();
    box.remove();
    closed();
    end?.done();
  };
  const closed = opened(shut);
  close = leave.onclick = box.onclose = shut;
  box.onkeydown = (e) => e.stopPropagation();
  document.body.append(box);
  box.showModal();
  draw();
}
