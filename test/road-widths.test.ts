import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { markingLayers } from '../src/marking-layers.ts';
import { NAMES, readable } from '../src/place-names.ts';
import { colored, lineOffset, lineWidth, ordered, widened } from '../src/road-widths.ts';

const plain = layers('map', namedFlavor('light'), { lang: 'en' }), at = (e: unknown, zoom: number): number => { const s = (e as number[]).slice(3), i = s.findIndex((v, k) => k % 2 === 0 && v === zoom); return s[i + 1]; };

test('roads get as wide as they are close up, with their edges around them', () => {
  const wide = plain.map(widened), of = (id: string) => (wide.find((l) => l.id === id)!.paint as Record<string, unknown>);
  for (const l of wide) for (const [key, v] of Object.entries(l)) assert.notEqual(v, undefined, `${l.id} ${key}`);
  for (const kind of ['highway', 'major', 'link', 'minor', 'minor_service']) {
    const road = of(`roads_${kind}`)['line-width'], zooms = (road as number[]).slice(3).filter((_, i) => i % 2 === 0);
    assert.deepEqual(zooms, zooms.toSorted((a, b) => a - b));
    assert.equal(at(road, 18), 4 * at(road, 16));
    // Never thinner closer up, for any kind of main road.
    const sizes = (road as unknown[]).slice(3).filter((_, i) => i % 2 === 1) as (number | unknown[])[];
    for (const pick of [(v: number | unknown[]) => (Array.isArray(v) ? v.at(-1) : v), (v: number | unknown[]) => (Array.isArray(v) ? v[3] : v), (v: number | unknown[]) => (Array.isArray(v) ? v[5] : v)]) { const all = sizes.map(pick) as number[]; assert.deepEqual(all, all.toSorted((a, b) => a - b), kind); }
    for (const l of wide) if (new RegExp(`^roads_(bridges_|tunnels_)?${kind}_casing`).test(l.id)) assert.equal(at(of(l.id)['line-gap-width'], 18), at(road, 18), l.id);
  }
  // Freeways are divided: at zoom 18 one side has 50 pixels, about 13 meters.
  assert.equal(at(of('roads_highway')['line-width'], 18), 50);
});
test('the lines of the traffic fit on the road close up, and have an edge', () => {
  const wide = new Map(plain.map((l) => [l.id, widened(l)]));
  for (const kind of ['highway', 'major', 'link', 'minor'] as const) for (const zoom of [16, 17, 18]) {
    const line = at(lineWidth(kind, true), zoom), road = at((wide.get(`roads_${kind}`)!.paint as Record<string, unknown>)['line-width'], zoom), twoWay = kind === 'major' || kind === 'minor';
    // The offset is per `side`, which is a half for the two directions of one road.
    const aside = twoWay ? (((lineOffset(kind) as unknown[]).slice(3) as unknown[]).reduce<number | null>((found, v, i, all) => (i % 2 === 1 && all[i - 1] === zoom ? (v as [string, number])[1] / 2 : found), null) ?? line / 2) : 0;
    assert.ok(aside + line / 2 <= road / 2, `${kind} ${zoom}: ${line} on ${road}`);
    assert.ok(at(lineWidth(kind, false), zoom) < line);
  }
  assert.equal(JSON.stringify(lineOffset('highway')).split('"far"').length > 1, true);
});
test('on the ground and on bridges, all edges are below all roads, and what is painted is above', () => {
  const c = { road: '#ccc', service: '#ddd', edge: '#aaa', white: '#fff', yellow: '#fe8', arrows: 1 }, all = ordered(plain.map((l) => colored(widened(readable(l, NAMES.day)), { highway: '#89a', main: '#abc', second: '#bcd', third: '#cde', minor: '#def', close: '#ccc' })), markingLayers(c)), ids = all.map((l) => l.id), at = (id: string) => { const i = ids.indexOf(id); assert.ok(i >= 0, id); return i; };
  assert.equal(new Set(ids).size, ids.length);
  for (const l of plain) at(l.id);
  for (const kind of ['link', 'major', 'highway']) {
    assert.ok(at(kind === 'link' ? 'roads_link_casing' : `roads_${kind}_casing_late`) < at('markings-edge-0') && at('markings-edge-0') < at('roads_link'));
    assert.ok(at(`roads_bridges_${kind}_casing`) < at('roads_bridges_minor') && at(`roads_bridges_${kind}`) < at('markings-road-1'));
    assert.ok(at(`roads_${kind}`) < at('markings-road-0'));
  }
  assert.ok(at('markings-paint-0') < at('roads_rail') && at('markings-paint-1') < at('markings-edge-2') && at('markings-paint-3') < at('markings-arrows'));
  const wrong = validateStyleMin({ version: 8, glyphs: 'x/{fontstack}/{range}', sprite: 'https://x.org/s', sources: { map: { type: 'vector', tiles: ['https://x.org/{z}/{x}/{y}'] }, markings: { type: 'vector', tiles: ['https://x.org/{z}/{x}/{y}'] } }, layers: all } as never);
  assert.deepEqual(wrong.map((e) => e.message), []);
});
