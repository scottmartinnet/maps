/** How the names of streets look on the map. There they are shortened, so that more of them fit. */
import type { ExpressionSpecification } from 'maplibre-gl';

const KINDS = {
  Street: 'St', Avenue: 'Ave', Boulevard: 'Blvd', Road: 'Rd', Drive: 'Dr', Lane: 'Ln', Court: 'Ct', Place: 'Pl', Circle: 'Cir', Parkway: 'Pkwy',
  Highway: 'Hwy', Expressway: 'Expy', Freeway: 'Fwy', Terrace: 'Ter', Trail: 'Trl', Square: 'Sq', Cove: 'Cv',
};
const SIDES = { North: 'N', South: 'S', East: 'E', West: 'W', Northeast: 'NE', Northwest: 'NW', Southeast: 'SE', Southwest: 'SW' };

type Part = unknown[] | string | number;
const kinds = Object.entries(KINDS), sides = Object.entries(SIDES);
const NAME: Part = ['to-string', ['coalesce', ['get', 'name:en'], ['get', 'name'], '']];
/** The name up to this many letters before its end. */
const upTo = (left: number, from: Part = 0): Part => ['slice', NAME, from, ['-', ['length', NAME], left]];
/** Whether the name has this word at its end, or `left` letters before it. */
const endsWith = (word: string, left = 0): Part => ['==', ['slice', NAME, ['-', ['length', NAME], word.length + 1 + left], ['-', ['length', NAME], left]], ` ${word}`];
/**
 * "East 45th Street" is "E 45th St", and "K Street Northwest" is "K St NW". "North Street" is "North St", as there is nothing else to call it.
 * A variable is worked out again wherever it is used. This one is only used once for each name.
 */
function short(): ExpressionSpecification {
  const atStart = (then: (word: string, letter: string) => Part, or: Part): Part => ['case', ...sides.flatMap(([word, letter]) => {
    const rest = ['slice', NAME, word.length + 1];
    return [['all', ['==', ['slice', NAME, 0, word.length + 1], `${word} `], ['>=', ['index-of', ' ', rest], 0], ...kinds.map(([kind]) => ['!=', ['slice', rest, 0, kind.length], kind])], then(word, letter)];
  }), or];
  const from = ['var', 'from'];
  const kind = (left: number): Part => ['case', ...kinds.flatMap(([word, less]) => [endsWith(word, left), ['concat', upTo(left + word.length, from), less]]), upTo(left, from)];
  return ['let', 'from', atStart((word) => word.length + 1, 0), ['concat', atStart((_, letter) => `${letter} `, ''), ['case', ...sides.flatMap(([word, letter]) => [endsWith(word), ['concat', kind(word.length + 1), ` ${letter}`]]), kind(0)]]] as unknown as ExpressionSpecification;
}
/** How far apart the same name is repeated along a street, in pixels. */
export const APART = 500;
export const SHORT = short();

/** The layers with the names of streets: from which zoom on, and how large at which zoom. */
export const STREET_NAMES: Record<string, { from: number; sizes: [zoom: number, size: number][] }> = {
  roads_labels_minor: { from: 14, sizes: [[14, 11], [15, 12.5], [17, 15]] },
  roads_labels_major: { from: 11, sizes: [[11, 12], [14, 13.5], [17, 17]] },
};
/** On the road they are read from further away. */
const DRIVING = 2.5;
export const sizeOf = (id: string, driving: boolean) =>
  ['interpolate', ['linear'], ['zoom'], ...STREET_NAMES[id].sizes.flatMap(([zoom, size]) => [zoom, size + (driving ? DRIVING : 0)])] as ExpressionSpecification;
