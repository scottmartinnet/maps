import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Effort } from '../src/effort.ts';

test('the work on routes only ever goes forward, whatever the guess, and ends at the whole', () => {
  for (const steps of [[0, 0, 0], [5, 5, 5], [2000, 2100, 1500], [30, 400, 2]]) {
    const told: number[] = [], effort = new Effort([50_000], [0, 0, 0], (s) => told.push(s));
    for (const n of steps) { for (let i = 0; i < n; i++) effort.step(); effort.next(); }
    assert.ok(told.every((s, i) => s >= (told[i - 1] ?? 0) && s <= 1 + 1e-9));
    assert.ok(Math.abs(told.at(-1)! - 1) < 1e-9);
  }
});
test('a search is measured by the one before it between the same places', () => {
  let share = 0;
  const effort = new Effort([50_000], [0, 0], (s) => { share = s; });
  for (let i = 0; i < 1000; i++) effort.step();
  effort.next();
  for (let i = 0; i < 500; i++) effort.step();
  assert.ok(Math.abs(share - 0.75) < 0.001);
});
