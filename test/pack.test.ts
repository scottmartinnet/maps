import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHUNK, type Part, downloadBytes, places } from '../src/pack.ts';

const part: Part = { hash: 'r', name: '', file: 'r.maps', files: [{ name: 'a', bytes: CHUNK + 10 }, { name: 'b', bytes: 5 }, { name: 'none', bytes: 0 }, { name: 'c', bytes: CHUNK }], chunks: [7, 8, 9] };

test('the pieces of a download fill its files, each byte once', () => {
  assert.deepEqual(places(part, 0), [{ name: 'a', at: 0, from: 0, to: CHUNK }]);
  assert.deepEqual(places(part, 1), [{ name: 'a', at: CHUNK, from: 0, to: 10 }, { name: 'b', at: 0, from: 10, to: 15 }, { name: 'c', at: 0, from: 15, to: CHUNK }]);
  assert.deepEqual(places(part, 2), [{ name: 'c', at: CHUNK - 15, from: 0, to: 15 }]);
  assert.equal(downloadBytes(part), 24);
});
