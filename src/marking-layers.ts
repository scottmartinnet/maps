/** How the lanes and what is painted on them are drawn, close up. */
import type { LayerSpecification } from 'maplibre-gl';

/** The only zoom there are tiles for. Closer views enlarge them. */
export const MARKINGS_ZOOM = 16;
/** Bridges are drawn by how high they are, those over others last. */
const LEVELS = [1, 2, 3];
const SOURCE = 'markings', FROM = 17;
/** In meters, whatever the zoom, but never too thin to see. */
const LINE = ['interpolate', ['exponential', 2], ['zoom'], FROM, 0.8, 18, 1, 19, 1.4, 20, 2.4, 22, 9.6];
const SIZE = ['interpolate', ['exponential', 2], ['zoom'], FROM, 0.19, FROM + 5, 0.19 * 32];
const APPEAR = ['interpolate', ['linear'], ['zoom'], FROM, 0, FROM + 0.4, 1];

export interface MarkingColors { road: string; service: string; edge: string; white: string; yellow: string; /** How much the arrows cover. */ arrows: number }
const base = { source: SOURCE, minzoom: MARKINGS_ZOOM } as const;
const at = (level: number) => ['==', ['get', 'level'], level];
function surface(level: number, edge: boolean, c: MarkingColors): LayerSpecification {
  const all = { ...base, id: `markings-${edge ? 'edge' : 'road'}-${level}`, 'source-layer': edge ? 'edges' : 'surface', filter: at(level) };
  // Half of the edge is below the road.
  return (edge ? { ...all, type: 'line', layout: { 'line-join': 'round' }, paint: { 'line-color': c.edge, 'line-width': 2.4 } }
    : { ...all, type: 'fill', paint: { 'fill-color': ['match', ['get', 'kind'], 'service', c.service, c.road], 'fill-antialias': false } }) as unknown as LayerSpecification;
}
const painted = (level: number, c: MarkingColors) => [
  { ...base, id: `markings-blocks-${level}`, type: 'fill', minzoom: FROM - 0.5, 'source-layer': 'blocks', filter: at(level), paint: { 'fill-color': c.white, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], FROM - 0.5, 0, FROM, 0.9] } },
  {
    ...base, id: `markings-paint-${level}`, type: 'line', minzoom: FROM, 'source-layer': 'paint', filter: at(level), layout: { 'line-join': 'round' },
    paint: { 'line-color': ['match', ['get', 'color'], 'yellow', c.yellow, c.white], 'line-width': LINE, 'line-opacity': APPEAR },
  },
] as unknown as LayerSpecification[];
/** What goes below all roads on the ground, on top of them, and on top of all bridges. */
export const markingLayers = (c: MarkingColors): { below: LayerSpecification[]; ground: LayerSpecification[]; bridges: LayerSpecification[]; signs: LayerSpecification[] } => ({
  below: [surface(0, true, c)],
  ground: [surface(0, false, c), ...painted(0, c)],
  bridges: LEVELS.flatMap((level) => [surface(level, true, c), surface(level, false, c), ...painted(level, c)]),
  signs: [
    {
      ...base, id: 'markings-arrows', type: 'symbol', minzoom: FROM, 'source-layer': 'arrows',
      layout: { 'icon-image': ['get', 'icon'], 'icon-size': SIZE, 'icon-rotate': ['get', 'turn'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-padding': 0 },
      paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], FROM, 0, FROM + 0.4, c.arrows] },
    },
    { ...base, id: 'markings-lights', type: 'symbol', 'source-layer': 'lights', layout: { 'icon-image': 'lights', 'icon-size': ['interpolate', ['linear'], ['zoom'], 16, 0.7, 19, 1.1], 'icon-padding': 4 } },
  ] as unknown as LayerSpecification[],
});

/**
 * What is painted on the roads of the country, in feet, from "Standard Highway Signs" of the Federal Highway Administration, chapter 10.
 * It has no arrows for turning around, or to both sides: those are put together from the others.
 */
const THROUGH = 'M-1.59-4.44L0-9.5 1.59-4.44 .48-5.39V0H-.48V-5.39Z', HEAD = 'M-1.59 5.06L0 0 1.59 5.06 .48 4.11H-.48Z',
  TURN = 'M-5.57-5.44L-2.69-8-3.34-5.76-2.69-5.75C-.79-5.61 .22-4.6 .48-2.88V0H-.48V-1.93C-.67-3.27-1.34-4.1-2.69-4.17H-3.34L-3.01-1.93Z',
  BRANCH = 'M-5.58-5.42L-2.71-7.97-3.35-5.74C-2.11-5.8-1.18-5.56-.48-4.94L0-4.9V-1.59H-.48C-.52-3.1-1.17-4.03-2.71-4.14H-3.35L-3.03-1.91Z',
  RIDER = 'M.17-5.23L-.33-4.62-.72-3.72-.51-3.4-.13-4.26 .09-3.48-.48-3.09-.36-1.94-.02-2.19-.08-2.76 .22-2.97-.27-.96 .03-.72 .72-3.36ZM-.34-5.59V-5.56C-.34-5.42-.36-5.2-.17-5.2 .02-5.2 .01-5.42 0-5.56V-5.59H.1C.1-5.82-.04-6-.17-6-.3-6-.43-5.82-.43-5.59Z',
  WHEEL = 'M0-2.56C-.47-2.56-.58-1.9-.58-1.27S-.41 0 0 0 .6-.68 .6-1.26 .43-2.56 0-2.56ZM0-2.04C-.21-2.04-.33-1.65-.33-1.27S-.2-.55-.02-.55 .33-.85 .33-1.27 .2-2.04 0-2.04Z';
/** How wide a shaft is, and the pixels of a foot: a quarter larger than on the road, to be seen from above. */
const SHAFT = 0.96, FOOT = (48 / 5) * 0.3048 * 1.25;
/** Draws the pictures of these layers when they are first needed. Arrows are as high as 48 px, about 5 meters. */
export function markingImage(id: string): { data: ImageData; options: { sdf?: boolean; pixelRatio: number } } | null {
  const bike = id === 'lane-bike', ratio = bike ? 8 : 4, canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!;
  const size = (w: number, h: number) => { canvas.width = w * ratio; canvas.height = h * ratio; c.scale(ratio, ratio); };
  const done = () => ({ data: c.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: ratio } });
  if (id === 'lights') {
    size(12, 22);
    c.fillStyle = '#fff'; c.beginPath(); c.roundRect(0, 0, 12, 22, 4); c.fill();
    c.fillStyle = '#5b6b78'; c.beginPath(); c.roundRect(1, 1, 10, 20, 3); c.fill();
    ['#ff8a80', '#ffd666', '#7bd88f'].forEach((color, i) => { c.fillStyle = color; c.beginPath(); c.arc(6, 5 + i * 6, 2.1, 0, 7); c.fill(); });
    return done();
  }
  if (id.startsWith('oneway-')) {
    size(20, 9);
    c.strokeStyle = id === 'oneway-night' ? '#9db1c3' : '#71879b'; c.lineWidth = 1.6; c.lineCap = c.lineJoin = 'round';
    c.beginPath(); c.moveTo(2, 4.5); c.lineTo(18, 4.5); c.moveTo(14, 1.2); c.lineTo(18, 4.5); c.lineTo(14, 7.8); c.stroke();
    return done();
  }
  if (!id.startsWith('lane-')) return null;
  size(bike ? 12 : 36, 48);
  c.fillStyle = c.strokeStyle = '#fff'; c.lineWidth = SHAFT;
  // From here on in feet, up from the middle of the lower edge.
  c.translate(bike ? 6 : 18, 47.5); c.scale(FOOT, FOOT);
  /** `squeeze` is how wide it gets, and mirrored if that is negative. */
  const put = (shape: string, x = 0, y = 0, squeeze = 1, high = 1) => { c.save(); c.translate(x, y); c.scale(squeeze, high); c.fill(new Path2D(shape), 'evenodd'); c.restore(); };
  if (bike) {
    c.scale(0.92, 0.92);
    put(RIDER); put(WHEEL, 1.06); put(WHEEL, -1.07);
    // The arrow for a bike is as high as the symbol, and narrow.
    put(THROUGH, 0, -7.4, 0.6, 6 / 9.5);
    return done();
  }
  const ways = id.slice(5).split('-'), has = (way: string) => ways.includes(way), both = has('left') && has('right');
  /** A hook to the left that ends in the head of an arrow. */
  const hook = (x: number, wide: number, y: number, head: number) => {
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x, y); c.arc(x - wide / 2, y, wide / 2, 0, Math.PI, true); c.lineTo(x - wide, y + 1.6); c.stroke();
    put(HEAD, x - wide, y + 0.5 + 5 * head, 0.9, -head);
  };
  if (has('reverse') && ways.length === 1) { hook(1.5, 3, -7, 1); return done(); }
  // In the middle of the lane, whichever way it points.
  const x = both || !(has('left') || has('right')) ? 0 : (has('left') ? 1 : -1) * (has('through') ? 2 : 2.5);
  if (has('reverse')) { c.scale(0.73, 0.73); hook(x, 2.6, -5, 0.75); c.fillRect(x - SHAFT / 2, -6, SHAFT, 6); c.translate(0, -5.2); }
  for (const [way, side] of [['left', 1], ['right', -1]] as const) if (has(way)) put(has('through') ? BRANCH : TURN, x, 0, side * (both ? 0.72 : 1));
  if (has('through')) put(THROUGH, x, 0, 1, has('left') || has('right') ? 12.75 / 9.5 : 1); else if (both) c.fillRect(-SHAFT / 2, -3, SHAFT, 3);
  return done();
}
