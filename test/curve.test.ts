import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Spot, bend, bendPlaces, joined, settle } from '../src/curve.ts';
import { Drive } from '../src/drive.ts';
import { turnAngle } from '../src/graph.ts';
import type { Route } from '../src/router.ts';

const smooth = (points: Spot[], meter: number, before?: Spot, after?: Spot) => joined(bend(points, meter, before, after));
const RAD = Math.PI / 180, N = 1 / 111195, LAT = 30, E = N / Math.cos(LAT * RAD);
/** A quarter of a circle in pieces of 15 degrees, in meters. */
const arc = (radius: number): Spot[] => Array.from({ length: 7 }, (_, i) => [radius - radius * Math.cos(i * 15 * RAD), radius * Math.sin(i * 15 * RAD)]);
const way = ([ax, ay]: Spot, [bx, by]: Spot) => Math.atan2(bx - ax, by - ay) / RAD;
const turns = (p: Spot[]) => p.slice(2).map((c, i) => Math.abs(way(p[i + 1], c) - way(p[i], p[i + 1])));

const off = (p: Spot, q: Spot) => Math.hypot(p[0] - q[0], p[1] - q[1]);
test('bends straight pieces into a curve', () => {
  const rough = arc(60), fine = smooth(rough, 1);
  for (const p of rough) assert.ok(Math.min(...fine.map((q) => off(p, q))) < 1.51);
  assert.ok(Math.max(...turns(fine)) < 9 && Math.max(...turns(rough)) > 14.9);
  for (const [x, y] of fine) assert.ok(Math.abs(Math.hypot(x - 60, y) - 60) < 1.1);
});
test('points that were rounded do not make the road wobble', () => {
  // A wide bend with a point every 8 meters, each up to half a meter off.
  const real = Array.from({ length: 40 }, (_, i): Spot => [300 - 300 * Math.cos((i * 8) / 300), 300 * Math.sin((i * 8) / 300)]), rough = real.map(([x, y]): Spot => [Math.round(x), Math.round(y)]);
  const settled = settle(rough, 1), most = (p: Spot[]) => Math.max(...turns(p));
  assert.ok(most(rough) > 7 && most(settled) < 2.5, `${most(rough)} ${most(settled)}`);
  settled.forEach((p, i) => assert.ok(off(p, rough[i]) < 1.001));
  assert.deepEqual([settled[0], settled[39]], [rough[0], rough[39]]);
});
test('goes on in the next line', () => {
  const rough = arc(60), [a, b] = [rough.slice(0, 4), rough.slice(3)];
  const both = [...smooth(a, 1, undefined, b[1]), ...smooth(b, 1, a[a.length - 2]).slice(1)];
  assert.ok(Math.max(...turns(both)) < 9);
});
test('never bends the other way first', () => {
  const fine = smooth([[0, 0], [0, 100], [10, 120], [30, 130], [130, 130]], 1), ways = fine.slice(1).map((p, i) => way(fine[i], p));
  assert.ok(ways.every((w, i) => i === 0 || w > ways[i - 1] - 1e-9), ways.join());
});
test('leaves corners and straight roads alone', () => {
  const corner: Spot[] = [[0, 0], [0, 100], [100, 100]];
  assert.deepEqual(smooth(corner, 1), corner);
  const long: Spot[] = [[0, 0], [0, 1000], [3, 1015], [10, 1028]];
  for (const [x] of smooth(long, 1).filter(([, y]) => y < 950)) assert.ok(Math.abs(x) < 1.01);
});
test('a point that is there twice changes nothing', () => {
  const places = arc(60).map(([x, y]): Spot => [x * E, LAT + y * N]), { points, added } = bendPlaces([...places.slice(0, 4), ...places.slice(3)]), once = bendPlaces(places);
  assert.deepEqual([points.length, added.length, added[3]], [8, 7, []]);
  assert.deepEqual([points.filter((_, i) => i !== 4), added.filter((_, i) => i !== 3)], [once.points, once.added]);
});

const drive = (meters: Spot[]) => new Drive({ points: meters.map(([x, y]) => [x * E, LAT + y * N]), steps: [], stretches: [] } as unknown as Route);
test('the map turns steadily, in a curve and at a corner', () => {
  for (const [name, points, most] of [['curve', [[0, -200], ...arc(60), [260, 60]], 1.8], ['corner', [[0, 0], [0, 200], [200, 200]], 7], ['turnaround', [[0, 0], [0, 200], [12, 200], [12, 0]], 13]] as [string, Spot[], number][]) {
    const d = drive(points), ways = Array.from({ length: Math.floor(d.length) }, (_, m) => d.heading(m, 14)), steps = ways.slice(1).map((w, i) => turnAngle(ways[i], w));
    console.log(name, 'most degrees a meter:', Math.max(...steps).toFixed(2));
    assert.ok(Math.max(...steps) < most && Math.min(...steps) > -0.4, name);
    // Neither does the turning itself start or stop at once.
    assert.ok(Math.max(...steps.slice(1).map((s, i) => Math.abs(s - steps[i]))) < most / 5, name);
  }
});
