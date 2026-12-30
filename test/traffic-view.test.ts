import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Box } from '../src/places.ts';
import { type TileId, TrafficView, boxOf, tilesAround } from '../src/traffic-view.ts';

const Z = 12, X = 937, Y = 1688;
/** A view two tiles wide and high, that many tiles from the first one. */
const viewAt = (dx: number, dy = 0): Box => { const a = boxOf([Z, X + dx, Y + dy + 1]), b = boxOf([Z, X + dx + 1, Y + dy]); return [a[0] + 0.001, a[1] + 0.001, b[2] - 0.001, b[3] - 0.001]; };
function setUp({ ahead = true, works = true } = {}) {
  const s = { box: viewAt(0), zoom: Z + 0.3, time: 1e6, works, asked: [] as Box[], zooms: [] as number[], kept: new Set<number>(), changed: [] as TileId[] };
  const view: TrafficView = new TrafficView({
    view: () => ({ box: s.box, zoom: s.zoom }), ask: async (box, zoom) => { s.asked.push(box); s.zooms.push(zoom); return s.works ? { within: 10, lines: [] } : null; },
    keep: (id) => s.kept.add(id), drop: (id) => s.kept.delete(id), changed: (tiles) => { s.changed.push(...tiles); for (const t of tiles) void view.tile(t); }, ahead: () => ahead, now: () => s.time,
  });
  return { s, view };
}
const width = (b: Box) => (b[2] - b[0]) / (360 / 2 ** Z);

test('tiles have edges in common', () => {
  const a = boxOf([Z, X, Y]), b = boxOf([Z, X + 1, Y]);
  assert.ok(Math.abs(a[2] - b[0]) < 1e-9);
  tilesAround(viewAt(0), Z).forEach((v, i) => assert.ok(Math.abs(v - [a[0], boxOf([Z, X, Y + 1])[1], b[2], a[3]][i]) < 1e-9));
});
test('asks for the view with a margin, then once in less detail for much more around it', async () => {
  const { s, view } = setUp();
  const tile = view.tile([Z, X, Y]);
  await view.look();
  assert.equal(await tile, 1);
  assert.equal(s.asked.length, 2);
  assert.ok(Math.abs(width(s.asked[0]) - 4) < 1e-3 && width(s.asked[1]) >= 6 - 1e-3, `${s.asked.map(width)}`);
  assert.deepEqual(s.zooms, [Z, Z - 2]);
  await view.look();
  assert.equal(s.asked.length, 2);
  assert.deepEqual(s.changed, []);
});
test('tiles next to the view, further off and from further away are there at once', async () => {
  const { s, view } = setUp();
  await view.look();
  assert.equal(await view.tile([Z, X + 2, Y]), 1);
  assert.equal(await view.tile([Z, X + 3, Y]), 2);
  assert.equal(await view.tile([Z - 1, (X >> 1) + 2, Y >> 1]), 2);
  assert.equal(s.asked.length, 2);
  // Closer up as well.
  assert.equal(await view.tile([Z + 1, X * 2, Y * 2]), 1);
});
test('after moving there, it is asked for in full detail and painted again', async () => {
  const { s, view } = setUp();
  await view.look();
  await view.tile([Z, X + 3, Y]);
  s.box = viewAt(2);
  await view.look();
  assert.deepEqual(s.changed, [[Z, X + 3, Y]]);
});
test('only what is in view if nothing more is wanted, and nothing from far away', async () => {
  const { s, view } = setUp({ ahead: false });
  await view.look();
  assert.equal(s.asked.length, 1);
  s.zoom = 8.5;
  await view.look(true);
  assert.equal(s.asked.length, 1);
});
test('without an answer the tile stays empty, until there is one', async () => {
  const { s, view } = setUp({ works: false }), tile = view.tile([Z, X, Y]);
  await view.look();
  assert.equal(await tile, 0);
  assert.equal(s.asked.length, 1);
  s.works = true;
  await view.look();
  assert.deepEqual(s.changed, [[Z, X, Y]]);
});
test('a tile outside the view is asked for too, and one that is not wanted any more is not', async () => {
  const { s, view } = setUp({ ahead: false }), stop = new AbortController();
  const far = view.tile([Z, X + 5, Y]), gone = view.tile([Z, X + 40, Y], stop.signal);
  stop.abort();
  assert.equal(await gone, 0);
  assert.equal(await far, 1);
  assert.equal(s.asked.length, 1);
  assert.ok(Math.abs(width(s.asked[0]) - 6) < 1e-3);
});
test('traffic is renewed when asked, and little of it is kept', async () => {
  const { s, view } = setUp();
  await view.look();
  await view.tile([Z, X, Y]);
  for (let i = 0; i < 6; i++) { s.time += 120_000; await view.look(true); }
  assert.ok(s.kept.size <= 5, `${s.kept.size}`);
  assert.ok(s.changed.length >= 6);
  view.stop();
  assert.equal(s.kept.size, 0);
});
