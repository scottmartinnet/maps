/** Opens states built on this computer the way the app does, for trying things out in the terminal. */
import { openSync, readSync } from 'node:fs';
import { PlaceSearch } from '../src/places.ts';
import { PlacesFile } from '../src/places-file.ts';
import { Roads } from '../src/roads.ts';
import type { Source } from '../src/source.ts';

export function fileSource(path: string): Source {
  const file = openSync(path, 'r');
  return { read: (from, to) => { const b = new Uint8Array(to - from); readSync(file, b, 0, to - from, from); return b; } };
}
export function openStates(...states: string[]): { roads: Roads; places: PlaceSearch } {
  const at = (state: string, name: string) => fileSource(`data/states/${state}/${name}`);
  return {
    roads: new Roads(...states.map((s) => ({ roads: at(s, 'roads'), shortcuts: at(s, 'shortcuts') }))),
    places: new PlaceSearch(...states.map((s) => new PlacesFile(at(s, 'places')))),
  };
}
