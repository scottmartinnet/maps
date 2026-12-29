import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closing, readHours } from '../src/hours.ts';

const at = (text: string, when: string) => readHours(text, -97.7, 30.3, new Date(`${when}:00-06:00`)).then((h) => h && { ...h, line: h.line.replace(/\u202f/g, ' '), week: h.week.map((d) => d.join(': ').replace(/\u202f/g, ' ')) });

test('puts opening hours into words', async () => {
  // A Monday.
  const h = (await at('Mo-Fr 08:00-17:30; Sa 10:00-14:00; PH off', '2027-01-11T12:00'))!;
  assert.deepEqual([h.open, h.line], [true, 'closes 5:30 PM']);
  assert.deepEqual([h.week[0], h.week[5], h.week[6]], ['Monday: 8 AM – 5:30 PM', 'Saturday: 10 AM – 2 PM', 'Sunday: Closed']);
  assert.equal((await at('Mo-Fr 08:00-17:30', '2027-01-15T18:00'))!.line, 'opens 8 AM Mon');
});
test('handles late nights, round the clock and nonsense', async () => {
  const bar = (await at('Mo-Su 16:00-02:00', '2027-01-11T23:00'))!;
  assert.deepEqual([bar.open, bar.line, bar.week[1]], [true, 'closes 2 AM', 'Tuesday: 4 PM – 2 AM']);
  const always = (await at('24/7', '2027-01-11T23:00'))!;
  assert.deepEqual([always.open, always.line, always.week[3]], [true, '', 'Thursday: Open 24 hours']);
  assert.equal(await at('ask inside!!', '2027-01-11T23:00'), null);
});
test('tells who arrives too late, by the clock at the place', async () => {
  const say = async (text: string, when: string, lon = -97.7, lat = 30.3) => (await closing(text, lon, lat, new Date(`${when}:00-06:00`))).replaceAll('\u202f', ' ');
  const shop = 'Mo-Fr 08:00-18:00';
  assert.equal(await say(shop, '2027-01-11T18:10'), 'Closes 6 PM, 10 min before you arrive');
  assert.equal(await say(shop, '2027-01-11T17:45'), 'Closes 6 PM, 15 min after you arrive');
  assert.equal(await say(shop, '2027-01-11T12:00'), '');
  assert.equal(await say(shop, '2027-01-15T22:00'), 'Closed when you arrive. Opens 8 AM Mon');
  assert.equal(await say(shop, '2027-01-11T06:00'), 'Closed when you arrive. Opens 8 AM');
  // An hour behind, in El Paso.
  assert.equal(await say(shop, '2027-01-11T18:10', -106.49, 31.76), '');
  assert.equal(await say('ask inside!!', '2027-01-11T18:10'), '');
});
