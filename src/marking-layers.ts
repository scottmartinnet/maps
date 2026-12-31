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

/** Draws the pictures of these layers when they are first needed. Arrows are as high as 48 px, about 5 meters. */
export function markingImage(id: string): { data: ImageData; options: { sdf?: boolean; pixelRatio: number } } | null {
  const bike = id === 'lane-bike', ratio = bike ? 10 : 4, canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!;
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
  const ways = id.slice(5).split('-');
  if (bike) {
    // About 1.2 meters wide, so that it stays inside its lane.
    size(12, 16); c.scale(0.4, 0.4);
    c.strokeStyle = '#fff'; c.lineWidth = 2.6; c.lineJoin = c.lineCap = 'round';
    // The bike from its side, and below it, as on the road, the way to go.
    for (const x of [7, 23]) { c.beginPath(); c.arc(x, 31, 5, 0, 7); c.stroke(); }
    c.beginPath(); c.moveTo(7, 31); c.lineTo(12, 23); c.lineTo(20, 23); c.lineTo(23, 31); c.moveTo(12, 23); c.lineTo(15, 31); c.lineTo(20, 23); c.lineTo(19, 20); c.moveTo(7, 31); c.lineTo(15, 31); c.stroke();
    for (const y of [4, 10]) { c.beginPath(); c.moveTo(8, y + 5); c.lineTo(15, y); c.lineTo(22, y + 5); c.stroke(); }
    return done();
  }
  size(36, 48);
  c.fillStyle = c.strokeStyle = '#fff'; c.lineWidth = 3.4; c.lineJoin = 'round';
  const head = (x: number, y: number, angle: number) => { c.save(); c.translate(x, y); c.rotate(angle); c.beginPath(); c.moveTo(0, -9); c.lineTo(5.5, 1); c.lineTo(-5.5, 1); c.fill(); c.restore(); };
  c.beginPath(); c.moveTo(18, 47); c.lineTo(18, ways.includes('through') ? 12 : 26);
  c.stroke();
  if (ways.includes('through')) head(18, 11, 0);
  for (const [way, side] of [['left', -1], ['right', 1]] as const) if (ways.includes(way)) {
    c.beginPath(); c.moveTo(18, 32); c.quadraticCurveTo(18, 20, 18 + side * 8, 20); c.stroke();
    head(18 + side * 7, 20, (side * Math.PI) / 2);
  }
  if (ways.includes('reverse')) { c.beginPath(); c.moveTo(18, 27); c.arc(12.5, 26, 5.5, 0, Math.PI, true); c.lineTo(7, 30); c.stroke(); head(7, 30, Math.PI); }
  return done();
}
