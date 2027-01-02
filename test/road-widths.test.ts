import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { LayerSpecification } from 'maplibre-gl';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import type { Look } from '../src/base-map.ts';
import { markingLayers } from '../src/marking-layers.ts';
import { lineOffset, lineWidth } from '../src/road-widths.ts';

// Pictures come into the app as text, which is the work of Vite.
registerHooks({ load: (url, context, next) => (url.endsWith('?raw') ? { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(readFileSync(new URL(url.slice(0, -4)), 'utf8'))}` } : next(url, context)) });
const { leftOut, mapLayers } = await import('../src/base-map.ts');
const look = (more: Partial<Look> = {}): Look => ({ time: 'day', aerial: false, driving: false, ...more });
const wide = mapLayers('map', look()), at = (e: unknown, zoom: number): number => { const s = (e as number[]).slice(3), i = s.findIndex((v, k) => k % 2 === 0 && v === zoom); return s[i + 1]; };
const of = (id: string) => wide.find((l) => l.id === id)!.paint as Record<string, unknown>;

test('roads get as wide as they are close up, with their edges around them', () => {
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
  for (const kind of ['highway', 'major', 'link', 'minor'] as const) for (const zoom of [16, 17, 18]) {
    const line = at(lineWidth(kind, true), zoom), road = at(of(`roads_${kind}`)['line-width'], zoom), twoWay = kind === 'major' || kind === 'minor';
    // The offset is per `side`, which is a half for the two directions of one road.
    const aside = twoWay ? (((lineOffset(kind) as unknown[]).slice(3) as unknown[]).reduce<number | null>((found, v, i, all) => (i % 2 === 1 && all[i - 1] === zoom ? (v as [string, number])[1] / 2 : found), null) ?? line / 2) : 0;
    assert.ok(aside + line / 2 <= road / 2, `${kind} ${zoom}: ${line} on ${road}`);
    assert.ok(at(lineWidth(kind, false), zoom) < line);
  }
  assert.equal(JSON.stringify(lineOffset('highway')).split('"far"').length > 1, true);
});
test('on the ground and on bridges, all edges are below all roads, and what is painted is above', () => {
  const c = { road: '#ccc', service: '#ddd', edge: '#aaa', white: '#fff', yellow: '#fe8', arrows: 1 }, all = mapLayers('map', look(), markingLayers(c)), ids = all.map((l) => l.id), at = (id: string) => { const i = ids.indexOf(id); assert.ok(i >= 0, id); return i; };
  assert.equal(new Set(ids).size, ids.length);
  for (const kind of ['link', 'major', 'highway']) {
    assert.ok(at(`roads_${kind}_casing`) < at('markings-edge-0') && at('markings-edge-0') < at('roads_link'));
    assert.ok(at(`roads_bridges_${kind}_casing`) < at('roads_bridges_minor') && at(`roads_bridges_${kind}`) < at('markings-road-1'));
    assert.ok(at(`roads_${kind}`) < at('markings-road-0'));
  }
  assert.ok(at('markings-paint-0') < at('roads_rail') && at('markings-paint-1') < at('markings-edge-2') && at('markings-paint-3') < at('markings-arrows'));
});
const shown = (layers: LayerSpecification[]) => layers.filter((l) => l.layout?.visibility !== 'none').map((l) => l.id);
test('the layers are valid, and the same ones in every look', () => {
  const ids = wide.map((l) => l.id), c = { road: '#ccc', service: '#ddd', edge: '#aaa', white: '#fff', yellow: '#fe8', arrows: 1 };
  for (const time of ['day', 'night'] as const) for (const aerial of [false, true]) for (const driving of [false, true]) {
    const now = { time, aerial, driving }, plain = mapLayers('map', now), sources = Object.fromEntries(['map', 'markings'].map((s) => [s, { type: 'vector', tiles: ['https://x.org/{z}/{x}/{y}'] }]));
    assert.deepEqual(plain.map((l) => l.id), ids);
    assert.deepEqual(shown(plain), ids.filter((id) => !leftOut(id, now)));
    const wrong = validateStyleMin({ version: 8, glyphs: 'x/{fontstack}/{range}', sprite: 'https://x.org/s', sources, layers: mapLayers('map', now, markingLayers(c)) } as never);
    assert.deepEqual(wrong.map((e) => e.message), []);
  }
});
test('over the pictures only names, borders and roads are left', () => {
  const left = shown(mapLayers('map', look({ aerial: true })));
  for (const id of ['earth', 'water', 'buildings', 'roads_rail', 'roads_major_casing', 'roads_oneway']) assert.ok(!left.includes(id), id);
  for (const id of ['roads_highway', 'roads_bridges_minor', 'boundaries', 'places_locality', 'pois', 'roads_shields', 'water_label_lakes']) assert.ok(left.includes(id), id);
});
test('a place has its English name, and the one in its own letters below', () => {
  const made = createExpression((wide.find((l) => l.id === 'places_locality')!.layout as Record<string, unknown>)['text-field'], 'text-field');
  assert.equal(made.result, 'success');
  const named = (properties: Record<string, string>) => (made.value as { evaluate: (g: object, f: object) => string }).evaluate({ zoom: 8, isSupportedScript: (s: string) => !/[\u0600-\u06ff]/.test(s) }, { type: 1, properties });
  assert.equal(named({ name: 'Austin' }), 'Austin');
  assert.equal(named({ name: 'Москва', script: 'Cyrillic', 'name:en': 'Moscow' }), 'Moscow\nМосква');
  assert.equal(named({ name: 'Maroc', name2: 'ⵍⵎⴰⵖⵔⵉⴱ', script2: 'Tifinagh', name3: 'المغرب', script3: 'Arabic', 'name:en': 'Morocco' }), 'Morocco\nⵍⵎⴰⵖⵔⵉⴱ');
  assert.equal(named({ name: 'Москва', script: 'Cyrillic' }), 'Москва');
  assert.equal(named({}), '');
});
