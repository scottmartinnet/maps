import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { regionAt } from '../src/region-at.ts';

const rows = JSON.parse(readFileSync('src/region-rows.json', 'utf8'));
test('knows the region of a spot, also close to another one', () => {
  for (const [name, lon, lat, id] of [
    ['Austin', -97.74, 30.27, 'south-central'], ['Cincinnati', -84.51, 39.12, 'great-lakes'], ['Covington', -84.51, 39.06, 'southeast'],
    ['St. Louis', -90.24, 38.63, 'plains'], ['Belleville', -89.98, 38.52, 'great-lakes'], ['Memphis', -90.0, 35.13, 'southeast'], ['Philadelphia', -75.16, 39.95, 'northeast'],
    ['Wilmington', -75.55, 39.74, 'mid-atlantic'], ['Miami', -80.2, 25.77, 'southeast'], ['Las Vegas', -115.14, 36.17, 'mountain'], ['San Diego', -117.16, 32.72, 'pacific'],
    ['Anchorage', -149.9, 61.22, 'pacific'], ['Honolulu', -157.86, 21.31, 'pacific'], ['Boston', -71.06, 42.36, 'northeast'], ['El Paso', -106.49, 31.79, 'south-central'],
    ['Toronto', -79.38, 43.65, null], ['Monterrey', -100.3, 25.67, null], ['London', -0.1, 51.5, null], ['Vancouver', -123.1, 49.25, null],
  ] as const) assert.equal(regionAt(rows, lon, lat), id, name);
});
