import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORMAT, type Pack, encodeLabel, readLabel } from '../src/pack.ts';

const pack: Pack = {
  id: 'here', name: 'Here', states: ['a'], version: '1', format: FORMAT, dataDate: '2026-01-01', bbox: [0, 0, 1, 1],
  parts: [{ hash: 'r', name: 'Roads and places', file: 'r.maps', files: [{ name: 'a.roads', bytes: 3 }, { name: 'a.places', bytes: 2 }] }],
};
const file = (label: Uint8Array | string, rest = 'abcde') => new File([label as BlobPart, rest], 'some download (1).maps');

test('knows a downloaded map by its label, whatever it is called', async () => {
  const { part, start } = await readLabel(file(encodeLabel({ pack, hash: 'r' })));
  assert.equal(part.hash, 'r');
  assert.equal(await file(encodeLabel({ pack, hash: 'r' })).slice(start).text(), 'abcde');
});
test('refuses what is not a whole map for this version of the app', async () => {
  const label = encodeLabel({ pack, hash: 'r' });
  await assert.rejects(readLabel(file(label, 'abc')), /not complete/);
  await assert.rejects(readLabel(file(label.slice(0, 40), '')), /not complete/);
  await assert.rejects(readLabel(file('', 'a photo or anything')), /not a map/);
  await assert.rejects(readLabel(file('', '')), /not a map/);
  await assert.rejects(readLabel(file(encodeLabel({ pack, hash: 'other' }))), /not a map/);
  await assert.rejects(readLabel(file(encodeLabel({ pack: { ...pack, format: FORMAT - 1 }, hash: 'r' }))), /another version/);
});
