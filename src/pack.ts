/** An installable map: the roads and places of the states in a region, and its background map. */
export interface Pack {
  id: string; name: string;
  /** Each has the STATE_FILES, called "texas.roads" and so on. */
  states: string[];
  /** When it was built, which tells two builds of a region apart. */
  version: string;
  format: number;
  /** Date of the OpenStreetMap data. */
  dataDate: string;
  bbox: [west: number, south: number, east: number, north: number];
  parts: Part[];
}
/** What is downloaded as one file. A part that is the same in the next build has the same hash, and is not needed again. */
export interface Part {
  hash: string;
  /** What to call it, and what its download is called. */
  name: string; file: string;
  files: { name: string; bytes: number }[];
  /** How many bytes each piece of the download has. */
  chunks: number[];
}
/** The maps on offer. `from` is where the downloads are: their addresses start with it. */
export interface Catalog { from: string; packs: Pack[] }
export const STATE_FILES = ['roads', 'shortcuts', 'places'] as const;
export const BACKGROUND = 'map.pmtiles';
/** Raised when the files change in a way older versions of the app cannot read. */
export const FORMAT = 7;
export const partBytes = (p: Part) => p.files.reduce((n, f) => n + f.bytes, 0);
export const packBytes = (p: Pack) => p.parts.reduce((n, part) => n + partBytes(part), 0);
/** Names one build of a map. */
export const buildOf = (p: Pack) => `${p.id}@${p.version}`;

/**
 * A download holds a part's files one after the other, in pieces of CHUNK bytes (the last one may be shorter). Each piece is
 * compressed by itself with gzip, so that an install can go on where it stopped, and a damaged piece is noticed.
 */
export const CHUNK = 8e6;
export const downloadBytes = (p: Part) => p.chunks.reduce((n, c) => n + c, 0);
/** Where piece `k` of a part goes: into which files, from which byte on, and which bytes of the piece. */
export function places(p: Part, k: number): { name: string; at: number; from: number; to: number }[] {
  const start = k * CHUNK, end = Math.min(start + CHUNK, partBytes(p));
  let first = 0;
  return p.files.flatMap(({ name, bytes }) => {
    const a = Math.max(start, first), b = Math.min(end, first + bytes), at = a - first;
    first += bytes;
    return a < b ? [{ name, at, from: a - start, to: b - start }] : [];
  });
}
