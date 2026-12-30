import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Matrix, aboutPicture, cityOf, countryOf } from '../src/aerial-tile.ts';
import type { TileId } from '../src/traffic-tile.ts';

const over = (lon: number, lat: number, z: number): TileId => {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [z, Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)];
};
const place = ([a, b, c, d, e, f]: Matrix, x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];

test('the pictures of the city cover a tile downtown, a little turned', () => {
  const tile = over(-97.7431, 30.2672, 18), { sheet, outline } = cityOf(tile, 1024)!;
  assert.equal(outline, undefined);
  assert.equal(sheet.pictures.length, sheet.across * sheet.down);
  const [a, b] = sheet.matrix, turn = (Math.atan2(b, a) * 180) / Math.PI;
  assert.ok(Math.abs(turn) > 1 && Math.abs(turn) < 1.6, `${turn}`);
  // All four corners of the tile are on the sheet.
  const wide = sheet.across * sheet.size, high = sheet.down * sheet.size, [p, q, r] = [place(sheet.matrix, 0, 0), place(sheet.matrix, wide, 0), place(sheet.matrix, 0, high)];
  for (const [x, y] of [[0, 0], [1024, 0], [0, 1024], [1024, 1024]]) {
    const u = ((x - p[0]) * (q[0] - p[0]) + (y - p[1]) * (q[1] - p[1])) / Math.hypot(q[0] - p[0], q[1] - p[1]) ** 2, v = ((x - p[0]) * (r[0] - p[0]) + (y - p[1]) * (r[1] - p[1])) / Math.hypot(r[0] - p[0], r[1] - p[1]) ** 2;
    assert.ok(u >= -1e-6 && u <= 1 + 1e-6 && v >= -1e-6 && v <= 1 + 1e-6, `${u} ${v}`);
  }
});
test('a spot is where the server of the city says it is', () => {
  // The middle of Congress Avenue and 5th Street, in degrees and in feet of the state plane, as given by the server.
  const z = 18, tile = over(-97.7431, 30.2672, z), { sheet } = cityOf(tile, 1024)!, [, row, col] = sheet.pictures[0].url.match(/\/10\/(\d+)\/(\d+)$/)!.map(Number);
  const foot = 1600 / 3 / 1024, x = (3114226.2178 + 124805500) / foot - col * 256, y = (172281000 - 10070436.1326) / foot - row * 256;
  const n = 2 ** z, r = (30.2672 * Math.PI) / 180, want = [(((-97.7431 + 180) / 360) * n - tile[1]) * 1024, (((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n - tile[2]) * 1024], got = place(sheet.matrix, x, y);
  // Four pixels are half a meter.
  assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 4, `${got} ${want}`);
});
test('at the edge of what the city has, only that part is theirs, and further out nothing', () => {
  assert.ok(cityOf(over(-98.17, 30.268, 13), 512)?.outline);
  assert.equal(cityOf(over(-95.37, 29.76, 16), 512), null);
  assert.equal(cityOf(over(-97.7431, 30.2672, 9), 512), null);
});
test('neighboring tiles meet', () => {
  const [z, x, y] = over(-97.7431, 30.2672, 12), foot = (t: TileId, px: number, py: number) => {
    const { sheet } = cityOf(t, 1024)!, [a, b, c, d, e, f] = sheet.matrix, all = a * d - b * c, [, level, row, col] = sheet.pictures[0].url.match(/\/(\d+)\/(\d+)\/(\d+)$/)!.map(Number), size = 1600 / 3 / 2 ** level;
    return [(((px - e) * d - (py - f) * c) / all + col * 256) * size, (((py - f) * a - (px - e) * b) / all + row * 256) * size];
  };
  const [p, q] = [foot([z, x, y], 1024, 1024), foot([z, x + 1, y], 0, 1024)], pixel = (40075016.7 / 2 ** z / 1024) * 3.28 * 0.86;
  assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 2 * pixel, `${Math.hypot(p[0] - q[0], p[1] - q[1]) / pixel} pixels`);
});
test('elsewhere, one picture of the survey close up, over a larger one', () => {
  const tile = over(-95.37, 29.76, 18), [base, fine] = countryOf(tile, 1024);
  assert.equal(base.pictures.length, 1);
  assert.match(base.pictures[0].url, /\/16\//);
  assert.ok(fine.size < 1024 && fine.size > 400);
  const [left, top] = place(base.matrix, 0, 0), [right, bottom] = place(base.matrix, 256, 256);
  assert.ok(left <= 0 && top <= 0 && right >= 1024 && bottom >= 1024);
  assert.equal(countryOf(over(-95.37, 29.76, 12), 1024).length, 1);
  assert.equal(countryOf(over(-95.37, 29.76, 12), 1024)[0].pictures.length, 16);
});
test('what is told about a picture is where it is from, when it was taken and its best detail', async () => {
  const never = () => { throw new Error('asked'); }, survey = (Name: string, QQDATE: number) => async () => ({ features: [{ attributes: { Name, QQDATE } }] });
  assert.deepEqual(await aboutPicture(-97.7431, 30.2672, never), { from: 'City of Austin', taken: 'January 2025', pixel: 0.1524 });
  assert.deepEqual(await aboutPicture(-95.3677, 29.7604, survey('m_2909514_sw_15_060_20241013', Date.UTC(2024, 9, 13))), { from: 'USDA', taken: 'October 13, 2024', pixel: 0.6 });
  assert.equal((await aboutPicture(-80.2, 25.77, survey('m_2508015_sw_17_030_20251117', Date.UTC(2025, 10, 17)))).pixel, 0.3);
  // The survey has nothing there.
  const { from, pixel } = await aboutPicture(-104.99, 39.74, async () => ({ features: [] }));
  assert.ok(from === 'USGS' && pixel > 1.7 && pixel < 2, `${from} ${pixel}`);
  await assert.rejects(aboutPicture(-95.3677, 29.7604, async () => ({ error: {} })));
});
