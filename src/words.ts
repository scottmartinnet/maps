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
