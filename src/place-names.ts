/** How the names of places and the numbers of highways look on the map: dark enough to read, and the larger ones first. */
import type { LayerSpecification } from 'maplibre-gl';

type Colors = { place: string; area: string; state: string; halo: string; number: string; shields: number };
export const NAMES: Record<'day' | 'night', Colors> = {
  day: { place: '#2c3843', area: '#5b6975', state: '#7a8792', halo: '#ffffff', number: '#2c3843', shields: 1 },
  night: { place: '#e3eaf0', area: '#a3b1bd', state: '#8393a1', halo: '#0b141c', number: '#1b252e', shields: 0.8 },
};
/**
 * The map draws its letters from the font of the page, as its style names no files with letters. It tells the weight from the first
 * name, which is no font, so that the next one is used. What that does not have, such as other scripts, comes from the device.
 */
const FONT = 'Figtree Variable';
export const MEDIUM = ['Medium', FONT];
/** The basemap's layers ask for other fonts, also deep in expressions. */
export const inOurFont = (layers: LayerSpecification[]) => JSON.parse(JSON.stringify(layers).replace(/"Noto Sans (Regular|Medium|Italic)"/g, `"$1","${FONT}"`)) as LayerSpecification[];
/** Loads the font before it is first drawn with: letters drawn without it would stay. Letters with accents are in a file of their own. */
export const fontsReady = () => Promise.all(['400', '500', 'italic 400'].map((look) => document.fonts.load(`${look} 16px '${FONT}'`, 'aāˇ'))).catch(() => null);
const LENGTH = ['length', ['get', 'shield_text']];
const LAYOUTS: Record<string, object> = {
  places_locality: { 'text-font': MEDIUM },
  places_subplace: { 'text-font': MEDIUM, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 9.5, 14, 11.5, 18, 16] },
  roads_shields: {
    'icon-image': ['concat', 'shield-', ['match', ['get', 'network'], 'US:I', 'interstate', 'US:US', 'us', 'other'], '-', LENGTH],
    // The interstates first, then the other highways through more than one state.
    'symbol-sort-key': ['match', ['get', 'network'], 'US:I', 0, 'US:US', 1, 2],
    'icon-size': 1, 'text-size': 10, 'text-font': MEDIUM,
  },
};
/** A layer of the map with its names as they should look. Others stay as they are. */
export function readable(l: LayerSpecification, colors: Colors): LayerSpecification {
  if (l.type !== 'symbol') return l;
  // Nobody calls an interstate by its other name, and its sign is there.
  if (l.id === 'roads_labels_major') return { ...l, filter: ['all', l.filter, ['!=', 'network', 'US:I']] } as LayerSpecification;
  const color = { places_locality: colors.place, places_subplace: colors.area, places_region: colors.state, places_country: colors.state }[l.id];
  if (l.id === 'roads_shields') return { ...l, layout: { ...l.layout, ...LAYOUTS[l.id] }, paint: { 'text-color': ['match', ['get', 'network'], 'US:I', '#ffffff', colors.number], 'icon-opacity': colors.shields } } as LayerSpecification;
  // States by their whole names, already from further out.
  const field = (l.layout as { 'text-field'?: unknown })['text-field'], whole = l.id === 'places_region' && Array.isArray(field) && field[0] === 'step' ? { 'text-field': field.with(3, 4), 'text-font': MEDIUM } : {};
  return color ? { ...l, layout: { ...l.layout, ...LAYOUTS[l.id], ...whole }, paint: { ...l.paint, 'text-color': color, 'text-halo-color': colors.halo, 'text-halo-width': 1.4 } } as LayerSpecification : l;
}

/** Draws the sign of a highway, as wide as its number needs. */
export function shieldImage(id: string): { data: ImageData; options: { pixelRatio: number } } | null {
  const [, kind, letters] = /^shield-(interstate|us|other)-(\d+)$/.exec(id) ?? [];
  if (!kind) return null;
  const ratio = 4, canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!, w = Math.max(kind === 'other' ? 16 : 18, 9 + 6.2 * Number(letters)), h = kind === 'other' ? 16 : 19;
  canvas.width = Math.ceil(w * ratio); canvas.height = h * ratio;
  c.scale(ratio, ratio);
  /** Half of the outline of a sign, from the middle of its top to its tip below, and the other half mirrored. */
  const outline = (inset: number) => {
    const x = (part: number) => inset + part * (w - 2 * inset), y = (part: number) => inset + part * (h - 2 * inset);
    c.beginPath();
    if (kind === 'other') { c.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, (h - 2 * inset) / 2); return; }
    c.moveTo(x(0.5), y(0.08));
    c.quadraticCurveTo(x(0.68), y(0.14), x(0.84), y(0));
    c.quadraticCurveTo(x(1.04), y(0.3), x(0.97), y(0.58)); c.quadraticCurveTo(x(0.88), y(0.86), x(0.5), y(1));
    c.quadraticCurveTo(x(0.12), y(0.86), x(0.03), y(0.58)); c.quadraticCurveTo(x(-0.04), y(0.3), x(0.16), y(0));
    c.quadraticCurveTo(x(0.32), y(0.14), x(0.5), y(0.08));
    c.closePath();
  };
  const fill = (color: string, inset: number) => { c.fillStyle = color; outline(inset); c.fill(); };
  fill('#ffffff', 0);
  if (kind === 'interstate') {
    fill('#3f6fb5', 1);
    c.save(); outline(1); c.clip(); c.fillStyle = '#c9505a'; c.fillRect(0, 0, w, h * 0.24); c.fillStyle = '#ffffff'; c.fillRect(0, h * 0.24, w, 0.8); c.restore();
  } else { fill('#5b6975', 0.8); fill('#ffffff', 1.8); }
  return { data: c.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: ratio } };
}
