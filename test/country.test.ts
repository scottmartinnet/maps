/** What it takes to go from one state into the next, and far. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { NamedPlace } from '../src/places-file.ts';
import { PREFERENCES } from '../src/preferences.ts';
import { Roads } from '../src/roads.ts';
import { Rules } from '../src/clock.ts';
import { Router } from '../src/router.ts';
import { bufferSource } from '../src/source.ts';
import { CLOSED, TrafficMap } from '../src/traffic.ts';
import { buildShortcuts, connectingRoads } from '../tools/build-shortcuts.ts';
import type { Tags } from '../tools/graph-builder.ts';
import { inside } from '../tools/state-line.ts';
import { KX, LON, at, file, listedBy, town, whole } from './town.ts';

const go = (roads: Roads, from: string, to: string) => {
  const router = new Router(roads, PREFERENCES), snap = (k: string) => { const p = at(k); return router.snap(p.lon, p.lat)!; };
  const route = router.route(snap(from), snap(to));
  return { route: route!, names: route?.edges.map((e) => router.label(e)).filter((n, i, all) => n !== all[i - 1]) };
};
const west = (x: number) => (lon: number) => lon < LON + x * KX, east = (x: number) => (lon: number) => lon >= LON + x * KX;

test('tells which side of an outline a spot is on', () => {
  const within = inside([[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]], [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6], [0.4, 0.4]]]);
  assert.deepEqual([[0.1, 0.1], [0.5, 0.5], [0.999, 0.5], [1.001, 0.5], [0.3, 0.999]].map(([x, y]) => within(x, y)), [true, false, true, false, true]);
});
test('goes from one state into the next as if they were one', () => {
  // Main crosses the line at 3, wiggles along it, and Back is the longer way around.
  const streets: [string, string[], Tags?][] = [
    ['Main', ['0,0', '2,0', '4,0', '6,0'], { highway: 'primary' }], ['Low', ['2,0', '2,-3', '5,-3', '2.5,-4', '6,-4']], ['Up', ['6,-4', '6,0', '6,2']], ['One Way', ['6,2', '0,2'], { oneway: 'yes' }], ['Side', ['0,2', '0,0']],
  ];
  const one = town(streets), two = new Roads(...[west(3), east(3)].map((side) => ({ roads: whole(file(streets, {}, [], side)) })));
  for (const [a, b] of [['1,0', '5,0'], ['5,0', '1,0'], ['2,-2', '6,1'], ['6,1', '1,2'], ['0,1', '5.5,-4'], ['2.8,0', '3.2,0']]) {
    const x = go(one, a, b), y = go(two, a, b);
    assert.deepEqual(y.names, x.names, `${a} to ${b}`);
    assert.ok(Math.abs(x.route.meters - y.route.meters) < 2 && Math.abs(x.route.seconds - y.route.seconds) < 8, `${a} to ${b}: ${x.route.meters} m ${x.route.seconds} s, ${y.route.meters} m ${y.route.seconds} s`);
    assert.deepEqual(y.route.steps.map((s) => s.kind), x.route.steps.map((s) => s.kind));
  }
});
test('gives a highway that changes its name a step, unless it is only for a moment or shared', () => {
  const highway = (ref: string, from: number, to: number): [string, string[], Tags] => ['', [`${from},0`, `${to},0`], { highway: 'motorway', ref, oneway: 'yes' }];
  // An exit where the name changes, so that there is a junction.
  const ways = [highway('NJ 17', 0, 60), highway('I 87', 60, 160), highway('US 6;I 87', 160, 260), highway('I 87', 260, 360), highway('NY 5', 360, 380), highway('I 87', 380, 460)];
  const { route } = go(town([['On', ['-5,0', '0,0']], ['Off', ['460,0', '465,0']], ...ways, ...[60, 160, 260, 360, 380].map((x): [string, string[], Tags] => ['', [`${x},0`, `${x + 5},-5`], { highway: 'motorway_link', oneway: 'yes' }])]), '-4,0', '464,0');
  assert.deepEqual(route.steps.map((s) => [s.kind, s.name, Math.round(s.meters / 100)]), [['start', 'On', 4], ['straight', 'NJ 17', 60], ['straight', 'I 87', 404], ['arrive', '', 0]]);
});
test('finds the same way with shortcuts as without, also over a state line', async () => {
  // Three freeways 500 km long, 40 km apart, with roads between them. Which one is faster changes along the way.
  const xs = Array.from({ length: 26 }, (_, i) => i * 200), streets: [string, string[], Tags?][] = [];
  [0, 400, 800].forEach((y, row) => xs.slice(1).forEach((x, i) => streets.push([`Row ${row}`, [`${x - 200},${y}`, `${x},${y}`], { highway: 'trunk', maxspeed: `${45 + ((i * 7 + row * 11) % 5) * 8} mph` }])));
  xs.forEach((x, i) => [0, 400].forEach((y) => { if ((i + y / 400) % 3 === 0) streets.push([`Rung ${i}`, [`${x},${y}`, `${x},${y + 400}`], { highway: 'primary', maxspeed: '55 mph' }]); }));
  const dir = mkdtempSync(join(tmpdir(), 'maps-'));
  try {
    const states = await Promise.all([west(2500), east(2500)].map(async (side, i) => {
      const roads = join(dir, `${i}`), shortcuts = join(dir, `${i}s`);
      writeFileSync(roads, Buffer.concat(file(streets, {}, [], side)));
      await buildShortcuts(roads, shortcuts);
      return { roads: bufferSource(new Uint8Array(readFileSync(roads))), shortcuts: bufferSource(new Uint8Array(readFileSync(shortcuts))) };
    }));
    const plain = town(streets), quick = new Roads(...states);
    for (const [a, b] of [['10,0', '4990,800'], ['4990,400', '10,400'], ['300,800', '3100,0'], ['2300,0', '2700,800']]) {
      const x = go(plain, a, b), y = go(quick, a, b);
      assert.deepEqual(y.names, x.names, `${a} to ${b}`);
      assert.ok(Math.abs(x.route.meters - y.route.meters) < 10, `${a} to ${b}: ${x.route.meters}, ${y.route.meters}`);
    }
    assert.ok(quick.files.every((f) => f.shortcuts!.held() > 0));
  } finally { rmSync(dir, { recursive: true }); }
});
test('uses a small street between two highways in the middle of a long trip', async () => {
  // Two highways 250 km long, end to end but for a street of 300 m. The other way between them is 40 km around.
  const highway = { highway: 'primary', maxspeed: '55 mph' }, xs = Array.from({ length: 25 }, (_, i) => i * 100);
  const streets: [string, string[], Tags?][] = [
    ...xs.map((x): [string, string[], Tags] => ['One', [`${x},0`, `${x + 100},0`], highway]), ...xs.map((x): [string, string[], Tags] => ['Two', [`${x + 2500},3`, `${x + 2600},3`], highway]),
    ['Around', ['2500,0', '2500,-200', '2700,-200', '2700,3'], highway], ['Street', ['2500,0', '2500,3'], { highway: 'tertiary' }],
  ];
  const dir = mkdtempSync(join(tmpdir(), 'maps-'));
  try {
    const path = join(dir, 'roads');
    writeFileSync(path, Buffer.concat(file(streets)));
    const found = await connectingRoads(path);
    assert.ok(!go(new Roads({ roads: whole(file(streets)) }), '50,0', '4950,3').names!.includes('Street'));
    writeFileSync(path, Buffer.concat(file(streets, {}, [], undefined, found)));
    await buildShortcuts(path, `${path}s`);
    const read = (p: string) => bufferSource(new Uint8Array(readFileSync(p)));
    assert.deepEqual(go(new Roads({ roads: read(path), shortcuts: read(`${path}s`) }), '50,0', '4950,3').names, ['One', 'Street', 'Two']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('goes around a jam in the middle of a long trip', async () => {
  // Two highways 500 km long, 30 km apart, joined every 50 km. The upper one is a little slower.
  const xs = Array.from({ length: 11 }, (_, i) => i * 500), highway = (mph: number) => ({ highway: 'trunk', maxspeed: `${mph} mph` });
  const streets: [string, string[], Tags?][] = [
    ...xs.slice(1).flatMap((x): [string, string[], Tags][] => [['Low', [`${x - 500},0`, `${x},0`], highway(60)], ['High', [`${x - 500},300`, `${x},300`], highway(50)]]),
    ...xs.map((x): [string, string[], Tags] => ['Rung', [`${x},0`, `${x},300`], highway(60)]),
  ];
  const dir = mkdtempSync(join(tmpdir(), 'maps-'));
  try {
    const path = join(dir, 'roads'), read = (p: string) => bufferSource(new Uint8Array(readFileSync(p)));
    writeFileSync(path, Buffer.concat(file(streets)));
    await buildShortcuts(path, `${path}s`);
    const router = new Router(new Roads({ roads: read(path), shortcuts: read(`${path}s`) }), PREFERENCES), snap = (k: string) => { const p = at(k); return router.snap(p.lon, p.lat)!; };
    const names = () => router.route(snap('50,0'), snap('4950,0'))!.edges.map((e) => router.label(e)).filter((n, i, all) => n !== all[i - 1]);
    assert.deepEqual(names(), ['Low']);
    // Closed for 60 km, 200 km from either end.
    const line = Array.from({ length: 61 }, (_, i) => at(`${2200 + i * 10},0`)).map((p): [number, number] => [p.lon, p.lat]);
    router.expect(new TrafficMap({ within: 30, lines: [{ level: CLOSED, points: line }] }));
    assert.deepEqual(names(), ['Low', 'Rung', 'High', 'Rung', 'Low']);
    router.expect(new TrafficMap({ within: 30, lines: [{ level: 1, points: line }] }));
    assert.deepEqual(names(), ['Low']);
  } finally { rmSync(dir, { recursive: true }); }
});
test('goes around a road that is closed at that time in the middle of a long trip', async () => {
  const xs = Array.from({ length: 11 }, (_, i) => i * 500), highway = (mph: number, more: Tags = {}) => ({ highway: 'trunk', maxspeed: `${mph} mph`, ...more });
  const streets: [string, string[], Tags?][] = [
    ...xs.slice(1).flatMap((x): [string, string[], Tags][] => [['Low', [`${x - 500},0`, `${x},0`], highway(60, x === 2500 ? { 'access:conditional': 'no @ (Nov-May)' } : {})], ['High', [`${x - 500},300`, `${x},300`], highway(50)]]),
    ...xs.map((x): [string, string[], Tags] => ['Rung', [`${x},0`, `${x},300`], highway(60)]),
  ];
  const dir = mkdtempSync(join(tmpdir(), 'maps-'));
  try {
    const path = join(dir, 'roads'), read = (p: string) => bufferSource(new Uint8Array(readFileSync(p)));
    writeFileSync(path, Buffer.concat(file(streets)));
    await buildShortcuts(path, `${path}s`);
    const router = new Router(new Roads({ roads: read(path), shortcuts: read(`${path}s`) }), PREFERENCES, new Rules()), snap = (k: string) => { const p = at(k); return router.snap(p.lon, p.lat)!; };
    const names = () => router.route(snap('50,0'), snap('4950,0'))!.edges.map((e) => router.label(e)).filter((n, i, all) => n !== all[i - 1]);
    router.startsAt = +new Date('2027-07-01T12:00:00Z');
    assert.deepEqual(names(), ['Low']);
    router.startsAt = +new Date('2027-01-11T12:00:00Z');
    assert.deepEqual(names(), ['Low', 'Rung', 'High', 'Rung', 'Low']);
  } finally { rmSync(dir, { recursive: true }); }
});
test('searches near first, and finds cities and landmarks in every state', () => {
  const place = (name: string, x: number, more: Partial<NamedPlace> = {}): NamedPlace => ({ name, address: '', area: '', city: '', aliases: '', operator: '', fame: 0, brand: 0, kind: '', also: '', phone: '', website: '', hours: '', ...at(`${x},0`), ...more });
  const search = listedBy({
    TX: [[{ name: 'Main Street', city: 'Austin', list: [['100', LON, 30.3]] }], [place('Austin', 0, { kind: 'City', fame: 0.88 }), place('Springfield Pizza', 5), place('Corner Cafe', 6)]],
    IL: [[{ name: 'Main Street', city: 'Springfield', list: [['100', LON + 8000 * KX, 30.3]] }], [place('Springfield', 8000, { kind: 'City', fame: 0.75 }), place('Corner Cafe', 8010, { city: 'Springfield' }), place('Great Arch', 8100, { fame: 0.8, kind: 'Monument' })]],
    MO: [[], [place('Springfield', 5000, { kind: 'City', fame: 0.72 })]],
  });
  const find = (text: string) => search.find(text, 6, at('0,0')).map((p) => `${p.title}, ${p.detail}`);
  assert.match(find('100 main st')[0], /Austin/);
  assert.match(find('corner cafe')[0], /TX/);
  assert.deepEqual(find('springfield il').slice(0, 1).map((t) => /IL/.test(t)), [true]);
  assert.ok(find('springfield').some((t) => /MO/.test(t)) && find('springfield').some((t) => /IL/.test(t)));
  assert.match(find('great arch')[0], /IL/);
});
