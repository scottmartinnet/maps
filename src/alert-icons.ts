/** The pictures of alerts: a symbol on a diamond, like the warning signs along the road. Crashes and closed roads are red. The symbols are those of Maki and Temaki. */
import animals from '@mapbox/maki/icons/slaughterhouse.svg?raw';
import closure from '@mapbox/maki/icons/roadblock.svg?raw';
import fire from '@mapbox/maki/icons/fire-station.svg?raw';
import hazard from '@mapbox/maki/icons/caution.svg?raw';
import stalled from '@mapbox/maki/icons/car-repair.svg?raw';
import crash from '@rapideditor/temaki/icons/junk_car.svg?raw';
import type { AlertKind } from './alert-sources.ts';

const SYMBOLS: Record<AlertKind, string> = { crash, closure, hazard, stalled, animals, fire };
/** Of the picture with its edge, and of the symbol, which is drawn for 15 by 15, in pixels. */
const SIZE = 34, SYMBOL = 1.02;
const canvases = new Map<AlertKind, HTMLCanvasElement>();
const RATIO = 4;
function draw(kind: AlertKind): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!;
  canvas.width = canvas.height = SIZE * RATIO;
  c.scale(RATIO, RATIO); c.translate(SIZE / 2, SIZE / 2);
  const diamond = (color: string, side: number) => { c.save(); c.rotate(Math.PI / 4); c.fillStyle = color; c.beginPath(); c.roundRect(-side / 2, -side / 2, side, side, 3.5); c.fill(); c.restore(); };
  const red = kind === 'crash' || kind === 'closure';
  diamond(red ? '#ffffff' : '#1f1a0c', 24); diamond(red ? '#c5221f' : '#fdbb16', 21.5);
  c.scale(SYMBOL, SYMBOL); c.translate(-7.5, -7.5); c.fillStyle = red ? '#ffffff' : '#1f1a0c';
  for (const path of new DOMParser().parseFromString(SYMBOLS[kind], 'image/svg+xml').querySelectorAll('path')) c.fill(new Path2D(path.getAttribute('d')!), path.getAttribute('fill-rule') === 'evenodd' ? 'evenodd' : 'nonzero');
  return canvas;
}
const drawn = (kind: AlertKind) => canvases.get(kind) ?? (canvases.set(kind, draw(kind)), canvases.get(kind)!);

/** For the map, drawn when it is first needed. */
export function alertImage(id: string): { data: ImageData; options: { pixelRatio: number } } | null {
  const kind = id.replace('alert-', '') as AlertKind;
  if (id === kind || !Object.hasOwn(SYMBOLS, kind)) return null;
  const canvas = drawn(kind);
  return { data: canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: RATIO } };
}
/** For a sign beside the map. */
export function alertPicture(kind: AlertKind): HTMLImageElement {
  const image = new Image(SIZE, SIZE);
  image.src = drawn(kind).toDataURL();
  image.alt = '';
  return image;
}
