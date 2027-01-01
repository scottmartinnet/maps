import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sideOf } from '../src/graph.ts';
import { isNight } from '../src/sun.ts';
import { Drive, type Fix, around } from '../src/drive.ts';
import { setUnits, spoken, spokenDistance, stepText } from '../src/format.ts';
import { ahead, atTurn, laneWords } from '../src/speech.ts';
import type { Route, Step } from '../src/router.ts';

// 2 km north along A Street, then 1 km east along B Street. One degree of latitude is about 111 km.
const N = 1 / 111195, LAT = 30, E = N / Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [x * E, LAT + y * N];
const step = (kind: Step['kind'], name: string, i: number, meters: number, seconds: number): Step => ({ kind, name, at: i, meters, seconds, light: false, lon: 0, lat: 0 });
const route: Route = {
  edges: [], points: [at(0, 0), at(0, 1000), at(0, 2000), at(500, 2000), at(1000, 2000)], meters: 3000, seconds: 200, delay: 0, penaltySeconds: 0, penalties: [], stretches: [{ at: 0, mph: 30, slow: 1, road: 6 }, { at: 2, mph: 0, slow: 2, road: 6 }], clock: [0, 50, 100, 150, 200], enters: [null], legs: [], explored: 0,
  halts: [], corners: [], steps: [step('start', 'A Street', 0, 2000, 100), step('right', 'B Street', 2, 1000, 100), step('arrive', 'The Shop', 4, 0, 0)],
};
const fix = (x: number, y: number, heading: number | null = 0, speed = 15): Fix => ({ lon: at(x, y)[0], lat: at(x, y)[1], accuracy: 5, speed, heading });

test('says each thing once and in time, and counts down', () => {
  const d = new Drive(route), said: string[] = [];
  for (let y = 0; y <= 2000; y += 15) { const p = d.move(fix(3, y)); if (p.say) said.push(p.say); }
  const half = new Drive(route).move(fix(0, 1000));
  assert.ok(Math.abs(half.toNext - 1000) < 2 && Math.abs(half.meters - 2000) < 2 && Math.abs(half.seconds - 150) < 1);
  let p = d.move(fix(10, 2000, 90));
  for (let x = 25; x <= 1000; x += 15) { p = d.move(fix(x, 1998, 90)); if (p.say) said.push(p.say); }
  assert.deepEqual(said, ['Head north on A Street', 'In half a mile, turn right onto B Street', 'Turn right onto B Street', 'In half a mile, you will arrive at The Shop', 'You have arrived at The Shop']);
  assert.ok(p.arrived);
});
test('notices leaving the route, but not one bad position', () => {
  const d = new Drive(route);
  d.move(fix(0, 500));
  assert.deepEqual([fix(300, 500), fix(0, 520), fix(100, 540, 90), fix(150, 540, 90), fix(200, 540, 90)].map((f) => d.move(f).lost), [false, false, false, false, true]);
});
test('entering the lot of a place is arriving, and its time does not count', () => {
  // The last 500 m lead into the lot and around it.
  const steps = [route.steps[0], { ...step('right', 'The Shop', 2, 1000, 100), into: true }, route.steps[2]], lot: Route = { ...route, steps, enters: [2] }, d = new Drive(lot), said: string[] = [];
  assert.ok(Math.abs(d.move(fix(0, 1000)).seconds - 50) < 1);
  for (let y = 1000; y <= 2000; y += 10) { const p = d.move(fix(0, y, 0, 10)); if (p.say) said.push(p.say); assert.ok(!p.arrived); }
  const p = d.move(fix(12, 2000, 90, 4));
  assert.deepEqual([p.arrived, p.seconds, p.say], [true, 0, 'You have arrived at The Shop']);
  assert.equal(said.at(-1), 'Turn right into The Shop');
  // After coming in by another way the car is there at once, but not when it sets off.
  const inside: Route = { ...route, enters: [0] };
  assert.deepEqual([new Drive(inside, true).move(fix(0, 50)).arrived, new Drive(inside).move(fix(0, 50)).arrived], [true, false]);
});
test('says where to head out of a lot, and then nothing until the road', () => {
  const start = { ...step('start', '', 0, 2000, 100), way: 'northeast', toward: 'B Street' }, d = new Drive({ ...route, steps: [start, route.steps[1], route.steps[2]] }), said: string[] = [];
  for (let y = 0; y <= 2000; y += 10) { const p = d.move(fix(0, y, 0, 5)); if (p.say) said.push(p.say); }
  assert.deepEqual(said, ['Head northeast toward B Street', 'Turn right onto B Street']);
});
test('counts driving back along the route as leaving it', () => {
  const d = new Drive(route);
  d.move(fix(0, 1000));
  assert.deepEqual([990, 970, 950].map((y) => d.move(fix(0, y, 180)).lost), [false, false, true]);
});
test('finds the route again further on after a detour', () => {
  const d = new Drive(route);
  d.move(fix(0, 100));
  const p = d.move(fix(500, 2000, 90));
  assert.equal(p.next, 2);
  assert.ok(Math.abs(p.meters - 500) < 2);
});
test('finds the car behind where it seemed to be, and announces the turn again', () => {
  const d = new Drive(route);
  d.move(fix(0, 1700));
  const early: (string | null)[] = [];
  // Standing at a light without a signal, while it seems to go on past the turn.
  for (let i = 0; i < 40; i++) early.push(d.coast(1)?.say ?? null);
  assert.ok(early.includes('Turn right onto B Street'));
  assert.ok(d.move({ ...fix(300, 2000, 90) }).along > 2290);
  const p = [0, 1, 2, 3].map(() => d.move(fix(0, 1705, null, 0))).at(-1)!;
  assert.ok(!p.lost && Math.abs(p.along - 1705) < 2);
  let again: string | null = null;
  for (let y = 1710; y <= 2000; y += 15) again = d.move(fix(0, y)).say ?? again;
  assert.equal(again, 'Turn right onto B Street');
});
test('has arrived for good, but only by a real position', () => {
  const d = new Drive(route);
  d.move(fix(800, 2000, 90));
  for (let i = 0; i < 60; i++) assert.ok(!d.coast(1)?.arrived);
  assert.ok(d.move(fix(980, 2000, 90)).arrived);
  for (let i = 0; i < 6; i++) { const p = d.move(fix(950, 1900 - i * 15, 180)); assert.ok(p.arrived && !p.lost && p.say === null); }
});
test('arrives when the car is parked near the end, but not at a light there', () => {
  const drive = (r: Route, x: number, y: number, seconds: number) => {
    const d = new Drive(r, true), said: string[] = [];
    for (let i = 0; i < 20; i++) d.move(fix(600 + i * 15, 2000, 90), i);
    for (let i = 0; i < seconds; i++) { const p = d.move(fix(x, y, null, 0), 20 + i); if (p.say) said.push(p.say); if (p.arrived) return [i, ...said]; }
    return null;
  };
  // In the lot beside it, at the curb, waiting at a light, and too far away.
  assert.deepEqual(drive(route, 910, 1978, 30), [5, 'You have arrived at The Shop']);
  assert.equal(drive(route, 910, 1998, 90)?.[0], 60);
  assert.equal(drive({ ...route, halts: [{ at: 4, light: true, seconds: 20 }] }, 910, 1998, 90), null);
  assert.equal(drive(route, 850, 1978, 90), null);
});
test('arrives on turning in at the place, but not into a side street or on the other side', () => {
  const turnIn = (r: Route, way: 1 | -1) => {
    const d = new Drive(r, true);
    for (let x = 600; x <= 900; x += 10) d.move(fix(x, 2000, 90, 10));
    // Slowing down, then turning, and still rolling.
    return [[905, 2, 65], [909, 6, 35], [911, 11, 10], [912, 16, 5]].map(([x, y, h]) => d.move(fix(x, 2000 + way * y, way > 0 ? h : 180 - h, 4)).say);
  };
  const on = (side: 'left' | 'right', corners: Route['corners'] = []): Route => ({ ...route, points: [...route.points.slice(0, 4), at(910, 2000), at(1000, 2000)], corners, steps: route.steps.map((s) => (s.kind === 'arrive' ? { ...s, at: 5, side } : s)) });
  assert.deepEqual(turnIn(on('left'), 1), [null, null, 'You have arrived at The Shop', null]);
  assert.deepEqual(turnIn(on('right'), 1), [null, null, null, null]);
  assert.equal(turnIn(on('right'), -1)[2], 'You have arrived at The Shop');
  assert.deepEqual(turnIn(on('left', [{ at: 4, side: 'left' }]), 1), [null, null, null, null]);
  assert.ok(turnIn(on('left', [{ at: 4, side: 'right' }]), 1)[2]);
});
test('says so on arriving, also at walking pace', () => {
  const d = new Drive(route, true), said: string[] = [];
  for (let x = 900; x <= 990; x += 3) { const p = d.move(fix(x, 2000, 90, 3)); if (p.say) said.push(p.say); }
  assert.equal(said.at(-1), 'You have arrived at The Shop');
});
test('goes home without a word until it is there', () => {
  const steps = route.steps.map((s) => (s.kind === 'arrive' ? { ...s, home: true } : s)), d = new Drive({ ...route, steps }), said: string[] = [];
  for (let y = 0; y <= 2000; y += 15) { const p = d.move(fix(3, y)); if (p.say) said.push(p.say); }
  for (let x = 10; x <= 1000; x += 15) { const p = d.move(fix(x, 1998, 90)); if (p.say) said.push(p.say); }
  assert.deepEqual(said, ['Head north on A Street', 'In half a mile, turn right onto B Street', 'Turn right onto B Street', 'Welcome home']);
});
test('says a turn that was announced with the one before only once more', () => {
  const near: Route = { ...route, points: [at(0, 0), at(0, 1000), at(0, 2000), at(150, 2000), at(150, 1000)], steps: [route.steps[0], { ...route.steps[1], meters: 150 }, step('right', 'C Street', 3, 1000, 90), step('arrive', '', 4, 0, 0)] };
  const d = new Drive(near, true), said: string[] = [];
  for (let y = 1500; y <= 2000; y += 8) { const p = d.move(fix(0, y, 0, 8)); if (p.say) said.push(p.say); }
  for (let x = 5; x <= 150; x += 5) { const p = d.move(fix(x, 2000, 90, 5)); if (p.say) said.push(p.say); }
  assert.deepEqual(said.slice(1), ["Turn right onto B Street. Then you'll turn right onto C Street", 'Turn right onto C Street']);
});
test('turns onto the road from a lot beside it, and waits for a good position', () => {
  const first = (x: number, accuracy = 5) => new Drive(route).move({ ...fix(x, 0, null, 3), accuracy }).say;
  assert.deepEqual([first(20), first(-20), first(4), first(20, 100)], ['Turn right onto A Street', 'Turn left onto A Street', 'Head north on A Street', null]);
});
test('says nothing until the car moves', () => {
  const d = new Drive(route), stand = [0, 1, 2].map(() => d.move(fix(0, 100, null, 0)).say);
  assert.deepEqual([...stand, d.move(fix(0, 103, 0, 3)).say], [null, null, null, 'Head north on A Street']);
  // Also right before a turn, and without a speed from the device.
  const near = new Drive(route);
  assert.deepEqual([near.move(fix(0, 1980, null, 0)).say, near.move(fix(0, 1985, 0, 4)).say], [null, 'Turn right onto B Street']);
  const blind = new Drive(route), at = (y: number) => blind.move({ ...fix(0, y), speed: null, heading: null }).say;
  assert.deepEqual([at(100), at(108), at(120)], [null, null, 'Head north on A Street']);
});
test('says which way to set off, but not to someone already driving', () => {
  assert.equal(new Drive(route).move(fix(0, 100)).say, 'Head north on A Street');
  assert.equal(new Drive(route, true).move(fix(0, 100)).say, null);
});
test('speaks of roads and distances the way people do', () => {
  assert.equal(spoken('Merge onto I 35 North'), 'Merge onto I-35 North');
  assert.equal(spoken('US 183 / FM 620'), 'U.S. one eighty-three and F M six twenty');
  assert.deepEqual([90, 400, 800, 1609, 2400, 8000].map(spokenDistance), ['300 feet', 'a quarter mile', 'half a mile', 'a mile', 'a mile and a half', '5 miles']);
  setUnits('km');
  assert.deepEqual([90, 400, 1000, 8000].map(spokenDistance), ['100 meters', '400 meters', '1 kilometer', '8 kilometers']);
  setUnits('mi');
  assert.equal(stepText({ ...step('exit', 'I 35', 0, 0, 0), exit: '234B', toward: 'I 35 / Airport Boulevard / Waco / Dallas' }), 'Take exit 234B to I 35 toward Airport Boulevard / Waco');
});
test('goes on along the route for a while without a signal, but not when standing still or off the route', () => {
  const d = new Drive(route);
  assert.equal(d.coast(1), null);
  d.move(fix(0, 100));
  const before = d.move(fix(0, 113)).along, p = d.coast(2)!;
  assert.ok(p.along - before > 10, `${p.along - before}`);
  for (let i = 0; i < 88; i++) d.coast(1);
  assert.equal(d.coast(1), null);
  d.move({ ...fix(0, 500), speed: 0 });
  assert.equal(d.coast(1), null);
});
test('knows the speed limit where the car is', () => {
  const d = new Drive(route);
  assert.equal(d.move(fix(0, 500)).mph, 30);
  assert.equal(d.move(fix(500, 2000, 90)).mph, 0);
});
test('takes on new times without saying anything again', () => {
  const d = new Drive(route), said = [d.move(fix(0, 1970)).say];
  d.renew({ ...route, seconds: 400, clock: route.clock.map((t) => t * 2), steps: route.steps.map((s) => ({ ...s, seconds: s.seconds * 2 })) });
  const p = d.move(fix(0, 1972));
  assert.ok(said[0] && p.say === null);
  assert.ok(p.seconds > 199, `${p.seconds}`);
});
test('tells the side of the road and when it is dark', () => {
  const line = [at(0, 0), at(0, 100)];
  assert.equal(sideOf(line, ...at(20, 105)), 'right');
  assert.equal(sideOf(line, ...at(-20, 105)), 'left');
  assert.equal(sideOf(line, ...at(0, 130)), undefined);
  // Austin, December 27: the sun sets at 5:37 PM and rises at 7:27 AM.
  const dark = (utc: string) => isNight(-97.74, 30.27, new Date(`2026-12-${utc}Z`));
  assert.deepEqual(['27T23:30', '27T23:45', '28T13:20', '28T13:35'].map(dark), [false, true, true, false]);
});
test('cuts a route anywhere, to shorten it under the car', () => {
  const d = new Drive(route), meters = (p: [number, number][]) => p.map(([x, y]) => [Math.round(x / E), Math.round((y - LAT) / N)]);
  assert.deepEqual(meters(d.part(500, 2250)), [[0, 500], [0, 1000], [0, 2000], [250, 2000]]);
  assert.deepEqual(d.part(700, 700), []);
  assert.deepEqual(meters(d.slowParts(0, Infinity)[0].points), [[0, 1000], [0, 2000], [500, 2000], [1000, 2000]]);
  assert.deepEqual(meters(d.slowParts(1500, 1700)[0].points), [[0, 1500], [0, 1700]]);
  assert.deepEqual(d.slowParts(0, 900), []);
});
test('cuts out the stretch around a turn', () => {
  const near = around(route.points, 2, 40, 55).map(([x, y]) => [Math.round(x / E), Math.round((y - LAT) / N)]);
  assert.deepEqual(near, [[0, 1960], [0, 2000], [55, 2000]]);
  assert.equal(around(route.points, 0).length, 2);
  assert.equal(around(route.points, 4).length, 2);
});

test('words a turn by its lights, stop signs, lanes and what follows', () => {
  const lanes = (text: string) => [...text].map((c) => ({ ways: ['through'], use: c === 'x' }));
  assert.deepEqual(['x..', '..x', 'xx..', '.x.', '.x...', 'x.x', 'xxx', '..xx'].map((t) => laneWords(lanes(t))),
    ['the left lane', 'the right lane', 'the left 2 lanes', 'the middle lane', 'the second lane from the left', null, null, 'the right 2 lanes']);
  const on = (...steps: Partial<Step>[]): Route => ({ ...route, steps: [step('start', 'A Street', 0, 0, 0), ...steps.map((s) => ({ ...step('left', '', 2, 0, 0), ...s }))] });
  const lit = on({ name: 'B Street', light: true }, { kind: 'right', name: 'C Street', stop: true });
  assert.equal(ahead(lit, 1, 300, 0), 'At the next light, turn left onto B Street');
  assert.equal(ahead(lit, 1, 300, 1), 'Go past this light, then at the next one, turn left onto B Street');
  assert.equal(ahead(lit, 1, 300, 2), 'In 1,000 feet, turn left onto B Street');
  assert.equal(ahead(lit, 1, 1600, 0), 'In a mile, turn left onto B Street');
  assert.equal(atTurn(lit, 1, true), "At the light, turn left onto B Street. Then at the next stop sign, you'll turn right onto C Street");
  assert.equal(atTurn(on({ name: 'A Street', lanes: lanes('x..') }), 1, false), 'Turn left to stay on A Street');
  assert.equal(atTurn(on({ name: 'B Street', lanes: lanes('xx.') }), 1, false), 'Use the left 2 lanes to turn left onto B Street');
  assert.equal(ahead(on({ kind: 'exit', exit: '237A', name: 'Airport Boulevard', lanes: lanes('...x') }), 1, 800, 0), 'In half a mile, use the right lane to take exit two thirty-seven-A for Airport Boulevard');
  assert.deepEqual(['US 290', 'FM 1325', 'SH 130', 'US 183', 'FM 1100', 'RM 2000', 'CR 105', 'I 35', 'Loop 1', 'East 183rd Street', 'CR 300', 'OK 3', 'NY 495'].map(spoken),
    ['U.S. two ninety', 'F M thirteen twenty-five', 'Highway one thirty', 'U.S. one eighty-three', 'F M eleven hundred', 'R M two thousand', 'C R one oh five', 'I-35', 'Loop 1', 'East 183rd Street', 'C R three hundred', 'Highway 3', 'Highway four ninety-five']);
  const round = on({ kind: 'right' }, { kind: 'roundabout', nth: 2, name: 'B Street' });
  assert.equal(atTurn(round, 1, true), "Turn right. Then at the traffic circle, you'll take the second exit onto B Street");
  assert.equal(atTurn(on({ kind: 'arrive', side: 'left' }), 1, false), 'Your destination is on the left');
  const home = on({ kind: 'arrive', name: '12 Elm Street', home: true });
  assert.equal(atTurn(home, 1, false), 'Welcome home');
  assert.equal(ahead(home, 1, 800, 0), 'In half a mile, you will be home');
});
test('says what one side of a split freeway saves, if anything', () => {
  const say = (more: object) => {
    const steps = [step('start', 'I 35', 0, 5000, 200), { ...step('keep left', 'I 35', 1, 5000, 200), ...more }, step('arrive', '', 2, 0, 0)];
    return ahead({ steps } as never, 1, 805, 0);
  };
  assert.equal(say({ saves: 190 }), 'In half a mile, stay left to save an estimated 3 minutes');
  assert.equal(say({ saves: 70, deck: 'lower', toward: 'Dean Keeton Street' }), 'In half a mile, stay left for the lower deck to save an estimated 1 minute');
  const lanes = [true, true, false, false].map((use) => ({ ways: [], use }));
  assert.equal(say({ saves: 190, lanes }), 'In half a mile, use the left 2 lanes to save an estimated 3 minutes');
  assert.equal(say({ saves: 40, deck: 'lower' }), 'In half a mile, stay left for the lower deck to save less than a minute');
  assert.equal(say({ saves: 0.3, deck: 'lower' }), 'In half a mile, keep left for the lower deck of I-35');
});
