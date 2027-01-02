import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORMAT, type Pack } from '../src/pack.ts';
import { asStored, losses, newest } from '../tools/publish.ts';

const pack = (id: string, version: string, sizes: Record<string, number> = {}, format = FORMAT): Pack => ({
  id, name: id, states: [], version, format, dataDate: '', bbox: [0, 0, 0, 0],
  parts: [{ hash: version, name: '', file: `${id}-${version}.maps`, files: Object.entries(sizes).map(([name, bytes]) => ({ name, bytes })), chunks: [] }],
});

test('the list has the newest map of each region, and keeps those that were not built again', () => {
  const list = newest([pack('plains', '1'), pack('northeast', '3'), pack('plains', '2'), pack('northeast', '1'), pack('pacific', '9', {}, FORMAT - 1)]);
  assert.deepEqual(list.map((p) => `${p.id} ${p.version}`), ['northeast 3', 'plains 2']);
});
test('a map that has lost much is noticed', () => {
  const before = pack('plains', '1', { 'iowa.roads': 100e6, 'iowa.places': 50e6, 'iowa.shortcuts': 100 });
  assert.deepEqual(losses(before, pack('plains', '2', { 'iowa.roads': 95e6, 'iowa.places': 60e6, 'iowa.shortcuts': 10 })), []);
  assert.deepEqual(losses(before, pack('plains', '2', { 'iowa.roads': 80e6 })), ['iowa.roads was 100.0 MB and is 80.0 MB', 'iowa.places was 50.0 MB and is 0.0 MB']);
  assert.deepEqual(losses(undefined, before), []);
});
test('the sizes of the pieces are those of the file in the store', () => {
  const before = pack('plains', '1'), again = { ...pack('plains', '1'), version: '2' };
  before.parts[0].chunks = [5];
  again.parts[0].chunks = [6];
  const pieces = (had: Pack[], size: number) => asStored(had, [again], new Map([['plains-1.maps', size]]))[0].parts[0].chunks;
  assert.deepEqual(pieces([before], 5), [5]);
  // Uploaded again, though it was listed.
  assert.deepEqual(pieces([before], 6), [6]);
  assert.deepEqual(pieces([], 6), [6]);
  assert.throws(() => pieces([before], 7), /plains-1/);
});
