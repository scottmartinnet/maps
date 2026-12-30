import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Box } from '../src/places.ts';
import { type TileId, boxOf, trafficTiles } from '../src/traffic-tile.ts';

const TILE: TileId = [12, 937, 1688], live = new AbortController().signal;
function setUp() {
  const s = { time: 1e6, works: true, asked: [] as [Box, number][], look: Promise.resolve() };
  const give = trafficTiles({
    ask: async (box, zoom) => { s.asked.push([box, zoom]); return s.works ? { within: 10, lines: [] } : null; },
    paint: async () => new Uint8Array([s.asked.length]), seen: () => s.look, now: () => s.time,
  });
  return { s, give };
}

test('a tile ends just before the next ones begin', () => {
  const [z, x, y] = TILE, a = boxOf(TILE), right = boxOf([z, x + 1, y]), below = boxOf([z, x, y + 1]);
  assert.ok(a[2] < right[0] && right[0] - a[2] < 1e-6);
  assert.ok(below[3] < a[1] && a[1] - below[3] < 1e-6);
});
test('asks for just the tile, at its own zoom, and is renewed after a while', async () => {
  const { s, give } = setUp(), { data, expires } = await give(TILE, live);
  assert.deepEqual(s.asked, [[boxOf(TILE), 12]]);
  assert.deepEqual([...data], [1]);
  assert.equal(expires.getTime() - s.time, 120_000);
});
test('without an answer the last one stays for a time, and it is tried again soon', async () => {
  const { s, give } = setUp();
  await give(TILE, live);
  s.works = false;
  s.time += 120_000;
  const kept = await give(TILE, live);
  assert.deepEqual([...kept.data], [1]);
  assert.equal(kept.expires.getTime() - s.time, 15_000);
  s.time += 600_000;
  assert.equal((await give(TILE, live)).data.length, 0);
});
test('nothing is asked for while no one looks, or for a tile that is out of view again', async () => {
  const { s, give } = setUp(), stop = new AbortController();
  let look = () => {};
  s.look = new Promise((done) => { look = done; });
  const [first, second] = [give(TILE, live), give([12, 938, 1688], stop.signal)];
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(s.asked.length, 0);
  stop.abort();
  look();
  await Promise.all([first, second]);
  assert.equal(s.asked.length, 1);
});
