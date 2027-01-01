import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Drive, type Fix } from '../src/drive.ts';
import type { Route, Step } from '../src/router.ts';
import { type Causes, TripLog } from '../src/trip-log.ts';

// 2 km north at 20 m/s, with a light halfway that is expected to take 30 s. The first 200 m may be a lot.
const N = 1 / 111195, at = (y: number): [number, number] => [0, y * N];
const step = (kind: Step['kind'], name: string, i: number, meters: number, seconds: number): Step => ({ kind, name, at: i, meters, seconds, light: false, lon: 0, lat: 0 });
const route: Route = {
  edges: [], points: [at(0), at(200), at(1000), at(2000)], meters: 2000, seconds: 130, delay: 0, penaltySeconds: 0, penalties: [], stretches: [{ at: 0, mph: 45, slow: 1, road: 4 }], legs: [], explored: 0,
  halts: [{ at: 2, light: true, seconds: 30 }], corners: [], clock: [0, 10, 80, 130], enters: [null],
  steps: [step('start', 'Main', 0, 200, 10), step('straight', 'Main Street', 1, 1800, 120), step('arrive', 'Shop', 3, 0, 0)],
};
const inLot: Route = { ...route, steps: [{ ...route.steps[0], name: '', way: 'north', toward: 'Main Street' }, ...route.steps.slice(1)] };
const fix = (y: number, speed: number): Fix => ({ lon: 0, lat: y * N, accuracy: 5, speed, heading: speed > 2 ? 0 : null });
/** Drives on at a speed up to somewhere, one second at a time. */
function car(first: Route) {
  const log = new TripLog(), state = { drive: new Drive(first), now: 1000, y: 0, log };
  const go = (speed: number) => { const p = state.drive.move(fix(state.y, speed), state.now); if (!log.underway) log.begin(state.now, state.drive, p); log.move(state.now, state.drive, p, speed); return p; };
  return Object.assign(state, {
    to(y: number, speed: number) { go(speed); while (state.y < y) { state.now++; state.y = Math.min(y, state.y + speed); if (go(speed).arrived) return; } },
    wait(seconds: number) { for (let i = 0; i < seconds; i++) { state.now++; go(0); } },
  });
}
const sum = (c: Causes) => c.lot + c.stops + c.driving + c.traffic + c.detours;

test('tells a long light from slow driving, and adds up', () => {
  const c = car(route);
  c.to(990, 10);
  c.wait(60);
  c.to(2000, 20);
  const s = c.log.summary()!;
  assert.ok(s.arrived && s.expected === 130 && s.times === 1);
  assert.ok(Math.abs(s.causes.stops - 30) <= 1, `${s.causes.stops}`);
  assert.ok(s.causes.driving > 35 && s.causes.driving < 52, `${s.causes.driving}`);
  assert.ok(Math.abs(sum(s.causes) - s.behind) < 1e-6 && Math.abs(s.seconds - s.expected - s.behind) < 1e-6);
  assert.ok(c.log.pace[4].seconds > c.log.pace[4].expected);
});
test('time in the lot is apart, with its stops and new routes', () => {
  const c = car(inLot);
  c.to(100, 5);
  c.wait(40);
  const p = c.drive.move(fix(100, 0), c.now);
  c.drive = new Drive({ ...inLot, clock: [0, 30, 100, 150], seconds: 150 }, true);
  c.log.turn('left', c.now, c.drive, { along: p.along, seconds: c.drive.left(p.along) });
  c.to(990, 20);
  c.to(2000, 20);
  const s = c.log.summary()!;
  assert.ok(s.causes.lot > 40 && s.causes.detours === 0 && s.marks.length === 0 && s.times === 0, JSON.stringify(s.causes));
  assert.ok(Math.abs(sum(s.causes) - (s.seconds - s.expected)) < 1e-6);
});
test('a new route keeps what was expected, and another trip does not', () => {
  const longer = new Drive({ ...route, clock: [0, 130, 200, 250], seconds: 250 }, true);
  for (const why of ['left', 'changed'] as const) {
    const c = car(route);
    c.to(100, 20);
    const was = c.log.summary()!;
    c.log.turn(why, c.now, longer, { along: 100, seconds: longer.left(100) });
    const s = c.log.summary()!, more = longer.left(100) - was.left;
    assert.deepEqual([s.expected - was.expected, s.behind - was.behind, s.causes.detours, s.marks[0].why].map((v) => (typeof v === 'number' ? Math.round(v) : v)), (why === 'left' ? [0, more, more, why] : [more, 0, 0, why]).map((v) => (typeof v === 'number' ? Math.round(v) : v)));
    assert.ok(Math.abs(sum(s.causes) - s.behind) < 1e-6);
  }
});
test('new times from the traffic count as traffic, and there is a summary on the way', () => {
  const c = car(route);
  assert.equal(c.log.summary(), null);
  c.to(100, 20);
  // Without a signal the car goes on along the route, which is no change in traffic.
  c.drive.coast(5);
  c.log.renew(c.drive);
  assert.ok(Math.abs(c.log.summary()!.causes.traffic) < 1e-6);
  c.drive.renew({ ...route, clock: [0, 10, 140, 190], seconds: 190 });
  c.log.renew(c.drive);
  const s = c.log.summary()!;
  assert.deepEqual([s.arrived, Math.round(s.causes.traffic), Math.round(s.behind - s.causes.driving - s.causes.stops)], [false, 60, 60]);
});
