import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Step } from '../src/router.ts';
import { legsOf } from '../src/steps.ts';

const step = (name: string, km: number, more: Partial<Step> = {}): Step => ({ kind: 'right', name, meters: km * 1000, seconds: km * 60, lon: 0, lat: 0, light: false, at: 0, ...more });
const end = (name: string) => step(name, 0, { kind: 'arrive' });
const titles = (steps: Step[]) => legsOf(steps).map((l) => l.parts.map((p) => p.title));

test('a long leg is told by its big roads, with nothing left out', () => {
  const steps = [step('A St', 1), step('B St', 1), step('', 0.2), step('I 35', 50), step('I 35', 1), step('', 0.3), step('I 35', 20), step('', 0.4, { exit: '155' }), step('I 10', 30), step('C St', 1), step('D St', 1), end('Town')];
  const [leg] = legsOf(steps);
  assert.deepEqual(leg.parts.map((p) => p.title), ['Get to I 35', 'Follow I 35 to exit 155', 'Follow I 10', 'Drive to Town']);
  assert.deepEqual(leg.parts.flatMap((p) => p.steps), steps.slice(0, -1));
});
test('a short leg, or one with few steps, is a plain list', () => {
  assert.deepEqual(titles([...Array.from({ length: 12 }, () => step('A St', 1)), end('Town')]), [['']]);
  assert.deepEqual(titles([step('A St', 1), step('I 35', 90), end('Town')]), [['']]);
  assert.deepEqual(titles([...Array.from({ length: 12 }, () => step('A St', 5)), end('Town')]), [['']]);
});
test('each stop ends a leg with its own size', () => {
  const legs = legsOf([step('A St', 2), end('Shop'), step('B St', 3), step('C St', 1), end('Town')]);
  assert.deepEqual(legs.map((l) => [l.end.name, l.meters, l.seconds]), [['Shop', 2000, 120], ['Town', 4000, 240]]);
  assert.deepEqual(legsOf([end('Here')]).map((l) => l.meters), [0]);
});
test('starting on the big road itself needs no way to get there', () => {
  assert.equal(titles([step('US 290', 60), ...Array.from({ length: 9 }, () => step('A St', 1)), end('Town')])[0][0], 'Follow US 290');
});
