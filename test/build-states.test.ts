import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextJob } from '../tools/build-states.ts';

const job = (id: string, needs: number) => ({ id, needs });
test('starts the largest state there is room for', () => {
  const waiting = [job('small', 2), job('large', 8), job('middle', 5)];
  assert.equal(nextJob(waiting, [], 12, 6)?.id, 'large');
  assert.equal(nextJob(waiting.filter((j) => j.id !== 'large'), [job('large', 8)], 12, 6)?.id, 'small');
  assert.equal(nextJob([job('middle', 5)], [job('large', 8)], 12, 6), undefined);
  assert.equal(nextJob(waiting, [job('a', 1), job('b', 1)], 12, 2), undefined);
});
test('a state too large for the memory goes alone', () => {
  assert.equal(nextJob([job('large', 20)], [], 12, 6)?.id, 'large');
  assert.equal(nextJob([job('large', 20)], [job('small', 1)], 12, 6), undefined);
});
