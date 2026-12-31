import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Areas, type Matrix, type Offer, type Source, aboutPicture, best, clearEmpty, layersOf, ready, sheetOf, siteOf, zoomFor } from '../src/aerial-tile.ts';
import type { TileId } from '../src/traffic-tile.ts';
import { merged, served, simpler, tileAt } from '../tools/aerial.ts';

const read = (file: string) => JSON.parse(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')), SOURCES: Source[] = read('aerial-sources.json'), AREAS: Areas = read('aerial-areas.json');
const all = SOURCES.map((s) => ready(s, AREAS)).sort(best), named = (id: string) => all.find((s) => s.id === id)!, austin = named('austin-2025');
const DOWNTOWN: [number, number] = [-97.7431, 30.2672], HOUSTON: [number, number] = [-95.37, 29.76];
const place = ([a, b, c, d, e, f]: Matrix, x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];

test('every source says what is needed to use it, and has an outline', () => {
  assert.equal(new Set(SOURCES.map((s) => s.id)).size, SOURCES.length);
  for (const s of SOURCES) {
    assert.ok(s.name && s.license, s.id);
    assert.ok(s.pixel > 0.02 && s.pixel < 2, s.id);
    assert.ok(s.taken === '' || /\b20[12]\d$/.test(s.taken), s.id);
    assert.match(s.url, /^https:\/\//);
    assert.match(siteOf(s), /^https:\/\/[^{]+$/);
    assert.ok(s.url.includes('{box}') ? s.url.includes('{size}') : /\{z\}/.test(s.url) && /\{x\}/.test(s.url) && /\{y\}/.test(s.url) && (s.closest !== undefined) !== (s.grid !== undefined), s.id);
    assert.ok(s.area === undefined || AREAS[s.area]?.length > 0, `${s.id} has no outline: node tools/aerial.ts areas`);
    // At its north end, where tiles are the finest.
    const north = named(s.id).box[3], lat = Number.isFinite(north) ? (Math.atan(Math.sinh((north / 20037508.342789244) * Math.PI)) * 180) / Math.PI : 49;
    assert.ok(s.pixel > 0.94 * served(s, lat), `${s.id} is not as sharp as it says`);
  }
  assert.deepEqual(SOURCES.filter((s) => s.area === undefined).map((s) => s.id), ['usgs']);
});
test('each kind of grid covers a whole tile', () => {
  for (const s of all) {
    if (s.area === undefined || s.url.includes('{box}')) continue;
    const [x, y] = s.rings[0][0], tile = tileAt((x / 20037508.342789244) * 180, (Math.atan(Math.sinh((y / 20037508.342789244) * Math.PI)) * 180) / Math.PI, 17), { matrix, across, down, size, pictures } = sheetOf(s, tile, 1024);
    assert.equal(pictures.length, across * down);
    assert.ok(pictures.length < 60, `${s.id}: ${pictures.length} pictures`);
    const wide = across * size, high = down * size, [p, q, r] = [place(matrix, 0, 0), place(matrix, wide, 0), place(matrix, 0, high)];
    for (const [u, v] of [[0, 0], [1024, 0], [0, 1024], [1024, 1024]]) {
      const i = ((u - p[0]) * (q[0] - p[0]) + (v - p[1]) * (q[1] - p[1])) / Math.hypot(q[0] - p[0], q[1] - p[1]) ** 2, j = ((u - p[0]) * (r[0] - p[0]) + (v - p[1]) * (r[1] - p[1])) / Math.hypot(r[0] - p[0], r[1] - p[1]) ** 2;
      assert.ok(i >= -0.002 && i <= 1.002 && j >= -0.002 && j <= 1.002, `${s.id} ${i} ${j}`);
    }
  }
});
test('a spot is where the server of the city says it is', () => {
  // The middle of Congress Avenue and 5th Street, in degrees and in feet of the state plane, as given by the server.
  const z = 18, tile = tileAt(...DOWNTOWN, z), sheet = sheetOf(austin, tile, 1024), [, row, col] = sheet.pictures[0].url.match(/\/10\/(\d+)\/(\d+)$/)!.map(Number);
  const foot = 1600 / 3 / 1024, x = (3114226.2178 + 124805500) / foot - col * 256, y = (172281000 - 10070436.1326) / foot - row * 256;
  const n = 2 ** z, r = (30.2672 * Math.PI) / 180, want = [(((-97.7431 + 180) / 360) * n - tile[1]) * 1024, (((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n - tile[2]) * 1024], got = place(sheet.matrix, x, y);
  // Four pixels are half a meter.
  assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 4, `${got} ${want}`);
});
test('neighboring tiles meet', () => {
  const [z, x, y] = tileAt(...DOWNTOWN, 12), foot = (t: TileId, px: number, py: number) => {
    const sheet = sheetOf(austin, t, 1024), [a, b, c, d, e, f] = sheet.matrix, all = a * d - b * c, [, level, row, col] = sheet.pictures[0].url.match(/\/(\d+)\/(\d+)\/(\d+)$/)!.map(Number), size = 1600 / 3 / 2 ** level;
    return [(((px - e) * d - (py - f) * c) / all + col * 256) * size, (((py - f) * a - (px - e) * b) / all + row * 256) * size];
  };
  const [p, q] = [foot([z, x, y], 1024, 1024), foot([z, x + 1, y], 0, 1024)], pixel = (40075016.7 / 2 ** z / 1024) * 3.28 * 0.86;
  assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 2 * pixel, `${Math.hypot(p[0] - q[0], p[1] - q[1]) / pixel} pixels`);
});
test('the best source comes first, and that of the whole country last', () => {
  const ids = (spot: [number, number], z: number) => layersOf(all, tileAt(...spot, z), 1024).map((l) => l.source.id);
  const at = ids(DOWNTOWN, 18);
  assert.equal(at[0], 'austin-2025');
  assert.equal(at.at(-1), 'usgs');
  assert.ok(!ids(HOUSTON, 18).includes('austin-2025') && ids(HOUSTON, 18).includes('usda-2ft'));
  // From far away, only that of the whole country, and closer none whose server is slow there.
  assert.deepEqual(ids(DOWNTOWN, 11), ['usgs']);
  assert.ok(ids(HOUSTON, 13).includes('usda-2ft'));
  assert.ok(!ids([-117.15, 32.74], 17).includes('sd2026') && ids([-117.15, 32.74], 18).includes('sd2026'));
  const of = (pixel: number, taken: string) => ({ pixel, taken }) as Source;
  assert.ok(best(of(0.15, '2020'), of(0.3, '2026')) < 0 && best(of(0.1524, '2022'), of(0.159, '2026')) > 0);
});
test('at the edge of what a source has, only that part is theirs', () => {
  const layer = layersOf(all, tileAt(-98.17, 30.268, 13), 512).find((l) => l.source.id === 'austin-2025');
  assert.ok(layer?.outline);
  assert.equal(layersOf(all, tileAt(...DOWNTOWN, 16), 512).find((l) => l.source.id === 'austin-2025')!.outline, undefined);
});
test('the picture of the whole country is enlarged where it ends', () => {
  const { pictures, matrix } = sheetOf(named('usgs'), tileAt(...HOUSTON, 18), 1024), [left, top] = place(matrix, 0, 0), [right, bottom] = place(matrix, 256, 256);
  assert.equal(pictures.length, 1);
  assert.match(pictures[0].url, /\/16\//);
  assert.ok(left <= 0.1 && top <= 0.1 && right >= 1023.9 && bottom >= 1023.9);
  assert.equal(sheetOf(named('usgs'), tileAt(...HOUSTON, 12), 1024).pictures.length, 16);
  // One drawn on request is no larger than it is sharp.
  assert.ok(sheetOf(named('usda-2ft'), tileAt(...HOUSTON, 18), 1024).size < 256);
});
test('plain parts are cleared, but not a white roof', () => {
  const size = 256, data = new Uint8ClampedArray(4 * size * size).map((_, i) => (i % 4 === 3 ? 255 : 60 + (i % 97)));
  const fill = (from: number, to: number, down: number, v: number) => { for (let y = 0; y < down; y++) for (let x = from; x < to; x++) data.set([v, v, v, 255], 4 * (y * size + x)); };
  assert.deepEqual(clearEmpty(data, size, size), { whole: true, some: true, cleared: false });
  fill(0, 64, 64, 255);
  assert.equal(clearEmpty(data, size, size).whole, true);
  fill(192, 256, 256, 255);
  assert.deepEqual(clearEmpty(data, size, size), { whole: false, some: true, cleared: true });
  assert.ok(data[4 * 250 + 3] === 0 && data[4 * 100 + 3] === 255 && data[3] === 255);
  fill(0, 256, 256, 0);
  assert.equal(clearEmpty(data, size, size).some, false);
});
test('counties next to each other become one outline, with fewer points', () => {
  const [a, b]: [number, number][][] = [[[0, 0], [0, 1], [1, 1], [1, 0]], [[1, 0], [1, 1], [2, 1], [2, 0]]], [ring, ...more] = merged([a, b]);
  assert.ok(more.length === 0 && ring.length === 6);
  assert.deepEqual(simpler([[0, 0], [1, 0.0001], [2, 0], [2, 2]], 0.01), [[0, 0], [2, 0], [2, 2]]);
});
test('what is told about a picture is where it is from, when it was taken and its best detail', async () => {
  const never = () => { throw new Error('asked'); }, survey = (Name: string, QQDATE: number) => async () => ({ features: [{ attributes: { Name, QQDATE } }] }), told = (id: string): Offer => ({ ...named(id), site: siteOf(named(id)) }), usda = told('usda-2ft');
  assert.deepEqual(await aboutPicture(told('austin-2025'), ...DOWNTOWN, never), { from: 'City of Austin', taken: 'January 2025', pixel: austin.pixel, site: austin.terms });
  assert.deepEqual(await aboutPicture(usda, ...HOUSTON, survey('m_2909514_sw_15_060_20241013', Date.UTC(2024, 9, 13))), { from: 'USDA', taken: 'October 13, 2024', pixel: 0.6, site: usda.site });
  assert.equal((await aboutPicture(told('usgs'), ...HOUSTON, never)).taken, 'date unknown');
  await assert.rejects(aboutPicture(usda, ...HOUSTON, async () => ({ error: {} })));
});
test('at full detail a pixel of the picture is one of the screen', () => {
  // How wide a pixel of the screen is, with 512 pixels of the page to a tile.
  for (const dense of [1, 2, 3]) for (const pixel of [0.0762, 0.6]) {
    const z = zoomFor(pixel, 30.27, dense), wide = (40075016.7 * Math.cos((30.27 * Math.PI) / 180)) / 2 ** z / 512 / dense;
    assert.ok(Math.abs(wide / pixel - 1) < 1e-3, `${wide} ${pixel}`);
  }
});
