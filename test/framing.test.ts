import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Drive } from '../src/drive.ts';
import { easing, framing } from '../src/framing.ts';
import type { Route, Step } from '../src/router.ts';

// 2 km north, then 1 km east.
const N = 1 / 111195, LAT = 30, E = N / Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [x * E, LAT + y * N];
const step = (kind: Step['kind'], i: number): Step => ({ kind, name: '', at: i, meters: 1000, seconds: 60, light: false, lon: 0, lat: 0 });
const drive = (mph: number, steps = [step('start', 0), step('right', 2), step('arrive', 4)]) => new Drive({
  edges: [], points: [at(0, 0), at(0, 1000), at(0, 2000), at(500, 2000), at(1000, 2000)], meters: 3000, seconds: 200, delay: 0, penaltySeconds: 0, penalties: [],
  stretches: [{ at: 0, mph, slow: 1, road: 6 }], legs: [], clock: [], enters: [], explored: 0, halts: [], corners: [], steps,
} as Route);
const room = { up: 450, down: 200, side: 180 };
/** Pixels between two spots this many meters apart. */
const pixels = (meters: number, zoom: number) => (meters * 512 * 2 ** zoom) / (40075016.7 * Math.cos((LAT * Math.PI) / 180));

test('gets closer to a turn the whole way, and keeps it in view', () => {
  const d = drive(30), zooms = Array.from({ length: 200 }, (_, i) => framing(d, i * 10, 0, room));
  zooms.forEach((z, i) => { if (i > 0) assert.ok(z >= zooms[i - 1] - 1e-6, `${i * 10} m`); });
  assert.ok(zooms[199] > zooms[0] + 0.8);
  const seen = zooms.findIndex((z) => z > zooms[0]);
  assert.ok(2000 - seen * 10 > 250, 'early enough');
  for (let i = seen; i < 200; i++) assert.ok(pixels(2000 - i * 10, zooms[i]) <= room.up + 1);
});
test('stays close until the turn is made, and then looks further ahead again', () => {
  const d = drive(30);
  assert.ok(framing(d, 2040, 90, room) > 17);
  assert.equal(framing(d, 2060, 90, room), framing(d, 100, 0, room));
});
test('looks further ahead on a fast road, and not at a new name', () => {
  assert.ok(framing(drive(70), 0, 0, room) < framing(drive(30), 0, 0, room));
  const d = drive(30, [step('start', 0), step('straight', 1), step('right', 2), step('arrive', 4)]);
  assert.equal(framing(d, 990, 0, room), framing(d, 0, 0, room));
});
test('never jumps', () => {
  assert.equal(easing(15, 17, 1), 15.6);
  assert.equal(easing(17, 15, 1), 16.65);
  assert.equal(easing(16, 16.1, 1), 16.1);
});
