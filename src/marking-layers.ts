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
  BRANCH = 'M-5.58-5.42L-2.71-7.97-3.35-5.74C-2.11-5.8-1.18-5.56-.48-4.94L0-4.9V-1.59H-.48C-.52-3.1-1.17-4.03-2.71-4.14H-3.35L-3.03-1.91Z';
/** For bikes, and the chevrons over it in a lane they share with cars. How they are put together is from figures 9E-1 and 9E-9 of the Manual on Uniform Traffic Control Devices, 11th edition. */
const CHEVRON = 'M-1.67-7.33L0-9.33 1.67-7.33V-6.83L0-8.83-1.67-6.83Z';
const BIKE = 'M-.74,-3.73L-.55,-5.3L-.61,-5.61L-.49,-6L-.25,-6L-.24,-5.78L-.46,-5.78L-.5,-5.63L-.45,-5.34L-.52,-4.64L.38,-4.64L.39,-4.77C.32,-4.79 .19,-4.93 .16,-5.01C.14,-5.09 .16,-5.16 .19,-5.17C.37,-5.19 .63,-5.24 .68,-5.24C.73,-5.24 .74,-5.16 .71,-5.05C.67,-4.93 .64,-4.83 .52,-4.77L.48,-4.49L.69,-3.67C.79,-3.86 .91,-3.96 1.03,-3.96C1.38,-3.96 1.67,-3.07 1.67,-1.98C1.67,-.89 1.38,0 1.03,0C.74,0 .49,-.62 .41,-1.47L.22,-1.37C.21,-1.29 .19,-1.24 .17,-1.2L.2,-.69L.25,-.69L.25,-.55L.11,-.53L.11,-.68L.14,-.68L.1,-1.19C.04,-1.22 .01,-1.39 .02,-1.55L-.61,-3.78L-.64,-3.54C-.49,-3.16 -.39,-2.58 -.39,-1.98C-.39,-.89 -.68,0 -1.03,0C-1.38,0 -1.67,-.89 -1.67,-1.98C-1.67,-3.07 -1.38,-3.96 -1.03,-3.96C-.93,-3.96 -.82,-3.88 -.74,-3.73ZM.53,-1.54C.59,-.87 .8,-.38 1.03,-.38C1.32,-.38 1.55,-1.1 1.55,-1.98C1.55,-2.86 1.32,-3.58 1.03,-3.58C.94,-3.58 .84,-3.52 .76,-3.38L1.04,-2.22C1.07,-2.22 1.1,-2.12 1.1,-2.01C1.1,-1.89 1.07,-1.8 1.04,-1.8C1.02,-1.8 1.01,-1.81 1,-1.82ZM-.96,-2.02C-.84,-2.31 -.75,-2.59 -.68,-3.15C-.57,-2.86 -.51,-2.42 -.51,-1.98C-.51,-1.1 -.75,-.38 -1.03,-.38C-1.32,-.38 -1.55,-1.1 -1.55,-1.98C-1.55,-2.86 -1.32,-3.58 -1.03,-3.58C-.94,-3.58 -.85,-3.5 -.77,-3.36C-.82,-2.87 -.87,-2.61 -1.03,-2.22C-1.07,-2.22 -1.1,-2.12 -1.1,-2.01C-1.1,-1.89 -1.06,-1.8 -1.03,-1.8C-.99,-1.8 -.96,-1.89 -.96,-2.02ZM-.57,-4.16L-.55,-4.29L.34,-4.29L.1,-2.06L.09,-2.3L.12,-2.3L.12,-2.44L-0,-2.44L0,-2.31L.03,-2.31L.04,-2.05C.04,-2.05 -.56,-4.15 -.57,-4.16ZM.4,-1.8C.4,-1.85 .39,-1.93 .39,-1.98C.39,-2.53 .45,-3.06 .61,-3.51L.44,-4.11L.19,-1.74ZM.52,-1.88L.95,-2.1L.68,-3.21C.54,-2.83 .52,-2.36 .52,-1.88';
/** How wide a shaft is, and the pixels of a foot: a quarter larger than on the road, to be seen from above. */
const SHAFT = 0.96, FOOT = (48 / 5) * 0.3048 * 1.25;
/** Draws the pictures of these layers when they are first needed. Arrows are as high as 48 px, about 5 meters. */
export function markingImage(id: string): { data: ImageData; options: { sdf?: boolean; pixelRatio: number } } | null {
  const bike = id === 'lane-bike' || id === 'lane-shared', ratio = bike ? 8 : 4, canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!;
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
  const high = id === 'lane-shared' ? 33 : bike ? 62 : 48;
  size(bike ? 12 : 36, high);
  c.fillStyle = c.strokeStyle = '#fff'; c.lineWidth = SHAFT;
  // From here on in feet, up from the middle of the lower edge.
  c.translate(bike ? 6 : 18, high - 0.5); c.scale(FOOT, FOOT);
  /** `squeeze` is how wide it gets, and mirrored if that is negative. */
  const put = (shape: string, x = 0, y = 0, squeeze = 1, high = 1) => { c.save(); c.translate(x, y); c.scale(squeeze, high); c.fill(new Path2D(shape), 'evenodd'); c.restore(); };
  if (bike) {
    c.scale(0.92, 0.92);
    put(BIKE);
    // In a lane of their own an arrow follows, as high as the bike and as far from it.
    if (id === 'lane-shared') { put(CHEVRON); put(CHEVRON, 0, 1); } else put(THROUGH, 0, -12, 0.6, 6 / 9.5);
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
