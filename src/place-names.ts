/** The font of the names on the map, and the signs of highways. */
/**
 * The map draws its letters from the font of the page, as its style names no files with letters. It tells the weight from the first
 * name, which is no font, so that the next one is used. What that does not have, such as other scripts, comes from the device.
 */
const FONT = 'Figtree Variable';
export const REGULAR = ['Regular', FONT], MEDIUM = ['Medium', FONT], ITALIC = ['Italic', FONT];
/** Loads the font before it is first drawn with: letters drawn without it would stay. Letters with accents are in a file of their own. */
export const fontsReady = () => Promise.all(['400', '500', 'italic 400'].map((look) => document.fonts.load(`${look} 16px '${FONT}'`, 'aāˇ'))).catch(() => null);
const LENGTH = ['length', ['get', 'shield_text']];
export const SHIELDS = {
  'icon-image': ['concat', 'shield-', ['match', ['get', 'network'], 'US:I', 'interstate', 'US:US', 'us', 'other'], '-', LENGTH],
  // The interstates first, then the other highways through more than one state.
  'symbol-sort-key': ['match', ['get', 'network'], 'US:I', 0, 'US:US', 1, 2],
  // The map centers letters with their tails, which numbers do not have, so these would be too low. On an interstate they belong in the middle of the blue.
  'text-field': ['get', 'shield_text'], 'icon-size': 1, 'text-size': 11, 'text-font': MEDIUM, 'text-offset': ['match', ['get', 'network'], 'US:I', ['literal', [0, 0.02]], ['literal', [0, -0.07]]],
};

/**
 * Draws the sign of a highway, as wide as its number needs. The shapes are those of Standard Highway Signs by the Federal Highway
 * Administration (M1-1 and M1-4, as used on guide signs), in inches from the middle of a sign of 24 by 24, `more` being what each half of
 * a wider one adds. The word above the number of an interstate is left out, as it could not be read. Other highways have the plain circle.
 */
export function shieldImage(id: string): { data: ImageData; options: { pixelRatio: number } } | null {
  const [, kind, letters] = /^shield-(interstate|us|other)-(\d+)$/.exec(id) ?? [];
  if (!kind) return null;
  const ratio = 4, size = kind === 'other' ? 17 : 21, inch = size / 24, w = Math.max(size, 8 + 6.2 * Number(letters)), more = (w / inch - 24) / 2;
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!;
  canvas.width = Math.ceil((w + 2) * ratio); canvas.height = (size + 2) * ratio;
  c.translate(canvas.width / 2, canvas.height / 2); c.scale(inch * ratio, inch * ratio);
  c.lineJoin = 'round';
  /** Fills a shape within an edge of this many pixels. */
  const draw = (shape: Path2D, color: string, edge: string, width: number) => { c.strokeStyle = edge; c.lineWidth = 2 * width / inch; c.stroke(shape); c.fillStyle = color; c.fill(shape); };
  if (kind === 'interstate') {
    const shape = new Path2D();
    shape.addPath(new Path2D('M0-11.4A15.9 15.9 0 0 1-8.6-11.3A14.4 14.4 0 0 0 0 11.4A14.4 14.4 0 0 0 8.6-11.3A15.9 15.9 0 0 1 0-11.4Z'), new DOMMatrix([1 + more / 12, 0, 0, 1, 0, 0]));
    draw(shape, '#003f87', '#ffffff', 1);
    c.clip(shape); c.fillStyle = '#af1e2d'; c.fillRect(-w, -12, 2 * w, 5); c.fillStyle = '#ffffff'; c.fillRect(-w, -7, 2 * w, 0.9);
  } else if (kind === 'us') {
    const half = (s: number) => { const x = (at: number) => s * (at + more); return [x(7), x(6.1), x(4.8), x(3.5) - s * more / 2, x(11.6), x(10.8), x(10.2), x(8.7), x(5.2)].map((n) => n.toFixed(2)); };
    const [r, l] = [half(1), half(-1)];
    draw(new Path2D(`M0-11.6C${0.9 + more / 4}-10.8 ${2.3 + more / 4}-10.3 ${r[3]}-10.3C${r[2]}-10.3 ${r[1]}-10.8 ${r[0]}-11.6L${r[4]}-7.2C${r[5]}-5.9 ${r[6]}-4.4 ${r[6]}-2.8C${r[6]}-.6 ${r[4]} 1 ${r[4]} 3.2C${r[4]} 6.7 ${r[7]} 9.6 ${r[8]} 9.6H4.2C2.6 9.6 1 10.4 0 11.6C-1 10.4-2.6 9.6-4.2 9.6H${l[8]}C${l[7]} 9.6 ${l[4]} 6.7 ${l[4]} 3.2C${l[4]} 1 ${l[6]}-.6 ${l[6]}-2.8C${l[6]}-4.4 ${l[5]}-5.9 ${l[4]}-7.2L${l[0]}-11.6C${l[1]}-10.8 ${l[2]}-10.3 ${l[3]}-10.3C${-2.3 - more / 4}-10.3 ${-0.9 - more / 4}-10.8 0-11.6Z`), '#ffffff', '#1f1a17', 0.9);
  } else {
    const round = new Path2D(); round.ellipse(0, 0, 11 + more, 11, 0, 0, 7);
    draw(round, '#ffffff', '#1f1a17', 0.9);
  }
  return { data: c.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: ratio } };
}
