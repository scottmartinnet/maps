/** Measuring a distance over the map: each click adds a point. */
import type * as maplibre from 'maplibre-gl';
import { opened } from './back.ts';
import { $, el } from './dom.ts';
import { distance } from './format.ts';
import { metersBetween } from './graph.ts';
import { dot, drawMeasure, map } from './map.ts';

const box = $('#measure');
let points: [number, number][] = [], dots: maplibre.Marker[] = [];
export const measuring = () => points.length > 0;

function draw() {
  dots.forEach((d) => d.remove());
  dots = points.map((p, i) => {
    const d = dot('point').setLngLat(p).addTo(map);
    d.on('drag', () => { const { lng, lat } = d.getLngLat(); points[i] = [lng, lat]; show(); });
    return d;
  });
  show();
}
function show() {
  drawMeasure(points);
  box.hidden = !measuring();
  document.body.classList.toggle('measuring', measuring());
  const meters = points.slice(1).reduce((t, p, i) => t + metersBetween(points[i][0], points[i][1], p[0], p[1]), 0);
  const button = (text: string, act: () => void) => { const b = el('button', { type: 'button', className: 'plain', textContent: text }); b.onclick = act; return b; };
  box.replaceChildren(el('span', { textContent: points.length < 2 ? 'Click where to measure to' : distance(meters) }),
    ...(points.length > 1 ? [button('Undo', () => { points.pop(); draw(); })] : []), button('Done', stopMeasuring));
}
let closed = () => {};
export function addPoint(lon: number, lat: number) {
  if (!measuring()) closed = opened(stopMeasuring);
  points.push([lon, lat]);
  draw();
}
export function stopMeasuring() { points = []; draw(); closed(); }
