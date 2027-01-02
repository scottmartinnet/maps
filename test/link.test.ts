import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Link, boxAt, readLink, spotsOf, stopOf, writeLink, zoomOf } from '../src/link.ts';

const capitol = { name: 'Texas Capitol', lon: -97.74035, lat: 30.27467 }, alamo = { name: 'The Alamo', lon: -98.48614, lat: 29.42597 };
const LINKS: [string, Link][] = [
  ['30.2672,-97.7431,15z', { at: 'map', lon: -97.7431, lat: 30.2672, zoom: 15 }],
  ['place/Texas+Capitol@30.27467,-97.74035', { at: 'place', place: capitol }],
  ['place/@30.27467,-97.74035', { at: 'place', place: { ...capitol, name: '' } }],
  ['search/coffee@30.2672,-97.7431,14.25z', { at: 'search', query: 'coffee', lon: -97.7431, lat: 30.2672, zoom: 14.25 }],
  ['route/Texas+Capitol@30.27467,-97.74035/The+Alamo@29.42597,-98.48614', { at: 'route', stops: [capitol, alamo] }],
  ['route/here/via@30.1,-98/The+Alamo@29.42597,-98.48614?avoid=tolls,highways', { at: 'route', stops: ['here', { name: '', lon: -98, lat: 30.1, via: true }, alamo], avoid: { tollRoad: true, highway: true } }],
  ['route/here/The+Alamo@29.42597,-98.48614?avoid=none', { at: 'route', stops: ['here', alamo], avoid: { tollRoad: false, highway: false } }],
];
test('links read as they are written', () => {
  for (const [text, link] of LINKS) {
    assert.equal(writeLink(link), text);
    const read = readLink(`#${text}`)!;
    assert.equal(writeLink(read), text);
    assert.deepEqual(spotsOf(read).map(({ lon, lat }) => [lon, lat]), spotsOf(link).map(({ lon, lat }) => [lon, lat]));
  }
});
test('what is avoided as usual is left out', () => {
  assert.equal(writeLink({ at: 'route', stops: ['here', alamo], avoid: { tollRoad: true, highway: false } }), 'route/here/The+Alamo@29.42597,-98.48614');
});
test('any name survives, also through a browser', () => {
  for (const name of ['A/B @ 5th, #2?', 'Café "Ñ" & 100% + more', 'here', "Joe's (old) place", '50°', 'x@1.5,2.5']) {
    const text = writeLink({ at: 'route', stops: [{ ...capitol, name }, alamo] }), read = readLink(new URL(`https://x.test/#${text}`).hash);
    assert.deepEqual(read?.at === 'route' && read.stops[0], { ...capitol, name });
    assert.equal(/[\s()"]/.test(text), false);
  }
});
test('anything else is not a link', () => {
  for (const text of ['', '#', 'place', 'place/', 'place/Austin', 'place/A@30', 'place/A@91,10', 'place/A@30,-97,14z', 'place/A@30,-97/B@30,-97', 'place/%@30,-97', 'search/@30,-97,14z', 'search/coffee@30,-97', '30,-97',
    'route/here', 'route/via@30,-97/A@30,-97', 'route/here/via@30,-97', 'route/here//A@30,-97', `route/${Array(11).fill('A@30,-97').join('/')}`, 'other/A@30,-97']) assert.equal(readLink(text), null, text);
});
test('where the device is never gets into a link', () => {
  assert.equal(stopOf({ title: 'Your location', detail: '', lon: -97.123456, lat: 30.123456, live: true }), 'here');
});
test('a spot the app had no name for goes without one', () => {
  const at = { detail: '30.27467, -97.74035', lon: -97.74035, lat: 30.27467 };
  assert.deepEqual(stopOf({ title: 'Near Main Street', ...at }), { name: '', lon: at.lon, lat: at.lat });
  assert.deepEqual(stopOf({ title: 'Near Southside', ...at, detail: 'Fort Worth', kind: 'Neighborhood' }), { name: 'Near Southside', lon: at.lon, lat: at.lat });
  // One that came with a link keeps its name when it is passed on.
  assert.deepEqual(stopOf({ title: 'Our tent', ...at }), { name: 'Our tent', lon: at.lon, lat: at.lat });
});
test('a zoom stands for the same part of the map both ways', () => {
  const box = boxAt({ lon: -97, lat: 30 }, 13, 0.8);
  assert.ok(Math.abs(zoomOf(box) - 13) < 1e-9);
  assert.ok(Math.abs((box[3] - box[1]) / (box[2] - box[0]) - 0.8) < 1e-9);
});
