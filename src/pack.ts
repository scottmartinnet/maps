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
}
/** The maps on offer. `from` is where the downloads are: their addresses start with it. */
export interface Catalog { from: string; packs: Pack[] }
export const STATE_FILES = ['roads', 'shortcuts', 'places'] as const;
export const BACKGROUND = 'map.pmtiles';
/** Raised when the files change in a way older versions of the app cannot read. */
export const FORMAT = 6;
export const partBytes = (p: Part) => p.files.reduce((n, f) => n + f.bytes, 0);
export const packBytes = (p: Pack) => p.parts.reduce((n, part) => n + partBytes(part), 0);
/** Names one build of a map. */
export const buildOf = (p: Pack) => `${p.id}@${p.version}`;

/** A download starts with these letters, the length of the label, and the label. The part's files follow, one after the other. */
const MARK = 'MAPS';
export interface PartLabel { pack: Pack; hash: string }
export function encodeLabel(label: PartLabel): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(label)), out = new Uint8Array(8 + text.length);
  out.set(new TextEncoder().encode(MARK));
  new DataView(out.buffer).setUint32(4, text.length, true);
  out.set(text, 8);
  return out;
}
/** Reads the label of a downloaded file. Throws, in words for the user, if it is not a whole map file for this version of the app. */
export async function readLabel(file: File): Promise<{ pack: Pack; part: Part; start: number }> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer()), stranger = () => new Error(`${file.name} is not a map for this app.`);
  if (head.length < 8 || new TextDecoder().decode(head.subarray(0, 4)) !== MARK) throw stranger();
  const start = 8 + new DataView(head.buffer).getUint32(4, true), whole = () => new Error(`${file.name} is not complete. Download it again.`);
  if (file.size < start) throw whole();
  let label: PartLabel;
  try { label = JSON.parse(await file.slice(8, start).text()) as PartLabel; } catch { throw stranger(); }
  if (label.pack?.format !== FORMAT) throw new Error(`${file.name} was made for another version of this app.`);
  const part = label.pack.parts.find((p) => p.hash === label.hash);
  if (!part) throw stranger();
  if (file.size !== start + partBytes(part)) throw whole();
  return { pack: label.pack, part, start };
}
