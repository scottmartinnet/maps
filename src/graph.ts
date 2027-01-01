/** What roads are made of, and the geometry of the map. */

export const RoadClass = {
  motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4,
  unclassified: 5, residential: 6, living: 7, service: 8,
} as const;

export const Flag = {
  link: 1, frontage: 2, roundabout: 4, toll: 8, /** Private roads, driveways and parking aisles: only for trips that start or end there. */
  noThrough: 16, cutThrough: 32,
  unpaved: 64, stop: 128, yield: 256, guessedSpeed: 512, geomReversed: 1024,
  /** Cut off from the main network, such as a road inside an airport fence. */
  isolated: 2048,
  /** Both ends are at the same traffic light, inside one big junction. */
  insideLight: 4096,
  /** Some moves from here are banned, or a banned sequence ends here. */
  banned: 8192, endsChain: 16384,
  /** An alley, or a lane past a parking lot that no aisle opens onto: likely the rear of the buildings there. */
  rear: 32768,
} as const;

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
/** A direction in degrees as a word. */
export const compass = (degrees: number) => COMPASS[Math.round(degrees / 45) % 8];

/** Node positions are whole numbers of 1/E7 degrees. */
export const E7 = 1e7;
/** Road shapes are steps of 1/E6 degrees, about 10 cm. */
export const E6 = 1e6;
/** Bearings are kept in 256 parts of a circle. */
export const BEARING = 360 / 256;

/** What the signs along a road say. */
export interface Note {
  /** What else OpenStreetMap says about the road, in its own words, such as { lanes: "3", maxheight: "13'6\"" }. Most of it is not used yet. */
  facts?: Record<string, string>;
  /** What there is along the road, such as a railway crossing, and how many meters after its beginning. */
  things?: Record<string, number[]>;
  /** Exit number, such as "234B". */
  exit?: string;
  /** Where a ramp or a branch of a freeway leads, according to its sign. */
  toward?: string;
  /** What each lane is for at the end of the road, from the left, in OpenStreetMap's words, such as "through;right". */
  lanes?: string[];
}
export interface Info {
  /** The times at which turns are banned and roads are closed (see clock.ts). */
  rules?: string[];
  source: string; dataDate: string; bbox: [west: number, south: number, east: number, north: number] }

const RAD = Math.PI / 180;

export function metersBetween(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const s1 = Math.sin(((lat2 - lat1) * RAD) / 2), s2 = Math.sin(((lon2 - lon1) * RAD) / 2);
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(s1 * s1 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * s2 * s2)));
}

export function bearing(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * RAD), y = lat2 - lat1;
  return (Math.atan2(x, y) / RAD + 360) % 360;
}

/** Signed angle from bearing a to bearing b: negative is left, positive is right. */
export function turnAngle(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

/** Which side of the road a place is on, coming from the last stretch of a route. Undefined if it is on neither. */
export function sideOf(points: [number, number][], lon: number, lat: number): 'left' | 'right' | undefined {
  const [x, y] = points[points.length - 1], from = points.findLast((p) => metersBetween(p[0], p[1], x, y) > 8), away = metersBetween(x, y, lon, lat);
  if (!from || away < 6 || away > 200) return undefined;
  const angle = turnAngle(bearing(from[0], from[1], x, y), bearing(x, y, lon, lat));
  return Math.abs(angle) < 30 || Math.abs(angle) > 150 ? undefined : angle < 0 ? 'left' : 'right';
}
