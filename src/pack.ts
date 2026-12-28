/** An installable map: the roads and places of the states in a region, and its background map. */
export interface Pack {
  id: string; name: string;
  /** Each has the STATE_FILES, called "texas.roads" and so on. */
  states: string[];
  /** The region it is a piece of. Then it is only used if that one is not installed. */
  within?: string;
  /** When it was built, which tells two builds of a region apart. */
  version: string;
  format: number;
  /** Date of the OpenStreetMap data. */
  dataDate: string;
  bbox: [west: number, south: number, east: number, north: number];
  files: { name: string; bytes: number }[];
}
export type Catalog = Pack[];
export const STATE_FILES = ['roads', 'shortcuts', 'places'] as const;
export const BACKGROUND = 'map.pmtiles';
/** Raised when the files change in a way older versions of the app cannot read. */
export const FORMAT = 4;
export const packBytes = (p: Pack) => p.files.reduce((n, f) => n + f.bytes, 0);
/** Names one build of a map. */
export const buildOf = (p: Pack) => `${p.id}@${p.version}`;
