/** How wide roads and the lines of the traffic on them are drawn. */

export type Kind = 'highway' | 'major' | 'link' | 'minor' | 'minor_service';
type Stops = [zoom: number, pixels: number][];
/** From here on, roads are about as wide as they really are, twice as many pixels at each zoom. Further out they are too thin for that. */
const REAL = 16, CLOSEST = 22;
/**
 * From far away, freeways and main highways stand out and streets are hairlines. Closer up they near their real width: 12 meters on one side of
 * a freeway, 9 on a main road, 8 on a street.
 */
const WIDTHS: Record<Kind, Stops> = {
  highway: [[4, 0.6], [6, 1.2], [9, 1.9], [11, 2.6], [13, 3.4], [14, 4], [15, 6], [REAL, 12.5]], major: [[5, 0], [6, 0.5], [9, 1.3], [11, 1.7], [13, 2.3], [14, 2.8], [15, 4.6], [REAL, 9.5]],
  link: [[10, 0], [11, 0.7], [13, 1.2], [14, 1.6], [15, 2.8], [REAL, 5.5]], minor: [[11, 0], [12, 0.4], [13, 0.8], [14, 1.4], [15, 3], [REAL, 8]], minor_service: [[13, 0], [14, 0.6], [15, 1.5], [REAL, 3.5]],
};
/** Of the main roads, the lesser ones are thinner from far away: how much of the width they have. They are all the same close up. */
const LESSER: [kinds: string[], stops: Stops][] = [[['secondary', 'secondary_link'], [[9, 0.3], [11, 0.5], [13, 0.7], [15, 1]]], [['tertiary', 'tertiary_link'], [[10, 0.2], [11, 0.35], [13, 0.5], [15, 1]]]];
const share = (stops: Stops, zoom: number) => { const i = stops.findIndex(([z]) => z >= zoom); if (i < 0) return stops.at(-1)![1]; if (i === 0) return stops[0][1]; const [a, from] = stops[i - 1], [b, to] = stops[i]; return from + ((to - from) * (zoom - a)) / (b - a); };
const lesser = (stops: Stops): [number, unknown][] => stops.map(([z, w]) => [z, z >= 15 || !w ? w : ['match', ['get', 'kind_detail'], ...LESSER.flatMap(([kinds, by]) => [kinds, Math.round(w * share(by, z) * 100) / 100]), w]]);
const onward = (stops: Stops): Stops => [...stops, ...Array.from({ length: CLOSEST - REAL }, (_, i): [number, number] => [REAL + i + 1, stops.at(-1)![1] * 2 ** (i + 1)])];
const byZoom = (stops: [number, unknown][]) => stops.flat();

export const roadWidth = (kind: Kind) => ['interpolate', ['exponential', 1.6], ['zoom'], ...byZoom(kind === 'major' ? lesser(onward(WIDTHS.major)) : onward(WIDTHS[kind]))];
/** The same for the edges of all kinds. */
export const edgeWidth = ['interpolate', ['linear'], ['zoom'], 13, 0, 15, 1, 16, 1, 20, 1.5];

/**
 * The lines of the traffic, one for each direction. They hardly get wider closer up, so that they cover a road from far away, where
 * they are what matters, and are a line on it close up, where the road and what is around it matter too.
 */
const LINES: Record<Exclude<Kind, 'minor_service'>, Stops> = {
  highway: [[9, 1.8], [11, 3], [13, 4], [15, 5.5], [16, 7], [17, 9], [18, 12], [20, 17]],
  major: [[9, 1.1], [11, 1.4], [13, 1.9], [14, 2.4], [15, 3], [16, 3.8], [17, 5], [18, 6.5], [20, 10]],
  link: [[13, 1.2], [15, 2.2], [16, 3], [17, 4], [18, 5.5], [20, 9]],
  minor: [[13, 1.2], [15, 2.2], [16, 3], [17, 4], [18, 5.5], [20, 9]],
};
/** How much of a line is its edge, on both sides together. */
const EDGE = (zoom: number) => (zoom < 13 ? 0.6 : zoom < 16 ? 1.1 : 1.6);
const interpolate = (stops: [number, unknown][]) => ['interpolate', ['linear'], ['zoom'], ...stops.flat()];
/** From here on, the two halves of a freeway are drawn far enough apart for both lines. */
const APART = 15;
/** The paint of a line: `edge` for the darker one below. */
export const lineWidth = (kind: keyof typeof LINES, edge: boolean) => interpolate(LINES[kind].map(([z, w]) => [z, edge ? w : w - EDGE(z)]));
/** Close up, the line of a direction is this far from the middle of the road, in pixels: 2.4 meters, on the first lane beyond one for turning left. */
const ASIDE: Stops = Array.from({ length: CLOSEST - 16 }, (_, i) => [17 + i, 4.7 * 2 ** i]);
/** `side` is how far a line is to the right of the middle of the road, half for one line beside another. `far` is the same from far away. */
export const lineOffset = (kind: keyof typeof LINES) => interpolate([
  ...LINES[kind].filter(([z]) => z < 17).map(([z, w]): [number, unknown] => [z, ['*', w, ['get', kind === 'highway' && z < APART ? 'far' : 'side']]]),
  ...ASIDE.map(([z, px]): [number, unknown] => [z, ['*', 2 * px, ['get', 'side']]]),
]);
