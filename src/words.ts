/** Street name reduced to a comparable form: "East 6th Street" and "E 6th St" match. */
export function plainStreet(name: string): string {
  return name.toLowerCase().replace(/[.,']/g, '').split(/\s+/).map((w) => SHORT[w] ?? w).join(' ').trim();
}
const SHORT: Record<string, string> = {
  street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', court: 'ct', place: 'pl',
  circle: 'cir', trail: 'trl', parkway: 'pkwy', highway: 'hwy', cove: 'cv', terrace: 'ter', expressway: 'expy', junior: 'jr', senior: 'sr',
  north: 'n', south: 's', east: 'e', west: 'w',
  __proto__: null as never,
};

/** Words of a name. Hyphenated names count both ways: "H-E-B" is "heb" and "h e b". */
export function words(text: string): string[] {
  const plain = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’.]/g, '').replace(/&/g, ' and ').replace(/\bbbq\b/g, 'barbecue');
  const joined = plain.split(/[^a-z0-9-]+/).filter((w) => w.includes('-')).map((w) => w.replaceAll('-', ''));
  return [...plainStreet(plain.replace(/[^a-z0-9]+/g, ' ').replace(/\bsaint\b/g, 'st')).split(' '), ...joined].filter(Boolean);
}

/** Ways to say the same. */
const SAME: Record<string, string> = {
  centre: 'center', theatre: 'theater', mount: 'mt', fort: 'ft', brewing: 'brewery', colour: 'color', grey: 'gray', jewellery: 'jewelry', nite: 'night',
  two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12',
  first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th',
  __proto__: null as never,
};
/** A word without its plural, and with one spelling for those that have several. Not for showing. */
function stem(w: string): string {
  const same = SAME[w];
  if (same || w.length < 4 || !w.endsWith('s') || /(?:ss|us|is|[^z]as)$/.test(w)) return same ?? w;
  const one = w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.replace(/(ch|sh|x)es$/, '$1').replace(/s$/, '');
  return SAME[one] ?? one;
}
/** The words that places are listed by, and looked for. */
export const indexWords = (text: string) => words(text).map(stem);
