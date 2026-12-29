import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AVOID } from '../src/preferences.ts';
import { Engine } from '../src/engine.ts';
import { TrafficMap, type TrafficLine } from '../src/traffic.ts';
import { paint } from '../src/traffic-paint.ts';
import { at, noPlaces, town } from './town.ts';

const line = (level: number, ...ks: string[]): TrafficLine => ({ level, points: ks.map((k) => { const p = at(k); return [p.lon, p.lat]; }) });
const place = (k: string) => ({ title: k, detail: '', ...at(k) });
/** Two ways from west to east: straight along South, or around by North. */
const g = town([['First', ['8,0', '8,-2']], ['Second', ['16,0', '16,-2']], ['Third', ['0,3', '0,5']], ['Fourth', ['24,3', '24,5']], ['South', ['0,0', '8,0', '16,0', '24,0']], ['Up', ['0,0', '0,3']], ['North', ['0,3', '24,3']], ['Down', ['24,3', '24,0']]]);
const drive = (...lines: TrafficLine[]) => {
  const engine = new Engine(g, noPlaces());
  return (a: string, b: string) => engine.routes([place(a), place(b)], AVOID, { within: 10, lines })[0].route;
};
const names = (r: { steps: { name: string }[] }) => r.steps.slice(0, -1).map((s) => s.name);

test('traffic counts only in the direction it goes', () => {
  const go = drive(line(3, '8,0', '16,0')), slow = go('9,0', '15,0'), back = go('15,0', '9,0');
  assert.ok(slow.delay > 20, `${slow.delay}`);
  assert.equal(back.delay, 0);
  assert.ok(Math.abs(slow.seconds - slow.delay - back.seconds) < 0.01);
});
test('takes another way around a jam', () => {
  assert.deepEqual(names(drive()('1,0', '23,0')), ['South']);
  assert.ok(names(drive(line(4, '0,0', '24,0'))('1,0', '23,0')).includes('North'));
});
test('keeps off a closed road, unless the trip ends there', () => {
  const go = drive(line(5, '8,0', '16,0'), line(5, '16,0', '8,0'));
  assert.ok(names(go('1,0', '23,0')).includes('North'));
  assert.deepEqual(names(go('1,0', '12,0')), ['South']);
});
test('leaves alone crossing roads, and roads it knows little about', () => {
  const map = new TrafficMap({ within: 10, lines: [line(4, '8,-0.5', '8,1'), line(5, '0,3', '5,3')] });
  for (const key of g.files[0].tileKeys()) for (const k of [0, 1, 2]) {
    const l = g.files[0].tile(key).layer(k);
    if (l) assert.equal(map.on(g, l), null);
  }
});
test('under way: new times for the rest of the route, and another way around the trouble', () => {
  const engine = new Engine(g, noPlaces()), stops = [place('1,0'), place('23,0')], [{ route }] = engine.routes(stops, AVOID);
  const from = { ...place('4,0'), heading: 90 }, calm = engine.underway([from, stops[1]], route, 0, AVOID, null);
  assert.deepEqual(calm.same.edges, route.edges);
  assert.ok(Math.abs(calm.same.seconds - route.seconds) < 0.01);
  const jam = engine.underway([from, stops[1]], route, 0, AVOID, { within: 10, lines: [line(4, '8,0', '16,0')] });
  assert.ok(jam.same.delay > 60 && jam.same.points.length === route.points.length);
  assert.ok(jam.same.stretches.some((s) => s.slow > 3));
});
test('under way with several stops, the later ones stay', () => {
  const engine = new Engine(g, noPlaces()), stops = [place('1,0'), place('12,0'), place('12,3')], [{ route }] = engine.routes(stops, AVOID);
  const { same } = engine.underway([{ ...place('14,0'), heading: 90 }, stops[2]], route, 1, AVOID, null);
  assert.deepEqual(same.steps.filter((s) => s.kind === 'arrive').at(-1)!.name, '12,3');
  assert.equal(same.legs.length, 2);
});

const shape = (ways: 1 | 2 | undefined, ...ks: string[]) => ({ points: ks.map((k): [number, number] => { const p = at(k); return [p.lon, p.lat]; }), layer: 'roads_major', ways });
const painted = (road: ReturnType<typeof shape>, ...lines: TrafficLine[]) => paint([road], new TrafficMap({ within: 10, lines }), 1).map(({ level, share, side }) => ({ level, share, side }));
test('a road takes the color of its traffic, each half its own', () => {
  assert.deepEqual(painted(shape(1, '0,0', '8,0'), line(3, '0,0', '8,0')), [{ level: 3, share: 1, side: 0 }]);
  assert.deepEqual(painted(shape(2, '0,0', '8,0'), line(3, '0,0', '8,0'), line(1, '8,0', '0,0')), [{ level: 3, share: 0.5, side: 0.25 }, { level: 1, share: 0.5, side: -0.25 }]);
  // Known one way only, along a road that was drawn the other way.
  assert.deepEqual(painted(shape(2, '8,0', '0,0'), line(4, '0,0', '8,0')), [{ level: 4, share: 0.5, side: -0.25 }]);
  assert.deepEqual(painted(shape(undefined, '8,0', '0,0'), line(4, '0,0', '8,0')), [{ level: 4, share: 1, side: 0 }]);
  assert.deepEqual(painted(shape(1, '0,0', '8,0')), []);
});
test('the color changes where the traffic does', () => {
  assert.deepEqual(painted(shape(1, '0,0', '16,0'), line(1, '0,0', '8,0'), line(4, '8,0', '16,0')).map((p) => p.level), [1, 4]);
});
