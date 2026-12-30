import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Place } from '../src/places.ts';
import { Store } from '../src/store.ts';

const place = (title: string): Place => ({ title, detail: '', lon: -97.7, lat: 30.3 });
const shelf = (content: Record<string, string> = {}) =>
  ({ getItem: (k: string) => content[k] ?? null, setItem: (k: string, v: string) => { content[k] = v; } });
const store = (content?: Record<string, string>) => new Store(shelf(content), shelf());

test('keeps recent places newest first, once each, without the live position', () => {
  const s = store();
  for (const t of ['A', 'B', 'A']) s.addRecent(place(t));
  s.addRecent({ ...place('Your location'), live: true });
  assert.deepEqual(s.recents.map((p) => p.title), ['A', 'B']);
});
test('has one home, any number of stars, and removes on a second press', () => {
  const s = store();
  for (const t of ['A', 'B']) { s.toggle(place(t), 'home'); s.toggle(place(t), 'star'); }
  assert.equal(s.named('home')?.title, 'B');
  assert.deepEqual(s.savedAs(place('A')), ['star']);
  s.toggle(place('A'), 'star');
  s.toggle(place('B'), 'home');
  assert.deepEqual(s.saved.map((x) => `${x.as} ${x.place.title}`), ['star B']);
});
test('starts empty when the stored data is broken', () => {
  const s = store({ 'maps.saved': '{oops' });
  assert.deepEqual(s.saved, []);
});
test('lists home and work first, then the saved place driven to last', () => {
  const s = store(), order = () => s.saved.map((x) => x.place.title).join('');
  s.toggle(place('A'), 'star'); s.toggle(place('B'), 'star'); s.toggle(place('W'), 'work'); s.toggle(place('H'), 'home');
  assert.equal(order(), 'HWAB');
  s.driveTo([place('B')], 1); s.driveTo([place('W'), place('Unsaved')], 2);
  assert.equal(order(), 'HWBA');
  s.describe(place('B'), { name: 'Bee' });
  s.driveTo([place('A')], 3);
  assert.equal(order(), 'HWAB');
  assert.equal(s.star(place('B'))?.name, 'Bee');
});
test('two tabs share saved places but not the part of the map in view', () => {
  const shared = shelf(), one = new Store(shared, shelf()), two = new Store(shared, shelf());
  one.view = { lon: 1, lat: 2, zoom: 3 };
  two.view = { lon: 4, lat: 5, zoom: 6 };
  one.toggle(place('A'), 'home');
  assert.equal(one.view?.lon, 1);
  assert.equal(two.named('home')?.title, 'A');
});

test('avoids tolls unless told otherwise', () => {
  const s = store();
  assert.deepEqual(s.avoid, { tollRoad: true, highway: false, easy: false });
  s.avoid = { ...s.avoid, tollRoad: false };
  assert.equal(s.avoid.tollRoad, false);
});
test('restores a backup, and refuses any other file', () => {
  const one = store(), two = store();
  one.toggle(place('A'), 'home');
  one.avoid = { tollRoad: false, highway: true, easy: false };
  two.restore(one.backup());
  assert.equal(two.named('home')?.title, 'A');
  assert.deepEqual(two.avoid, one.avoid);
  for (const bad of ['', '{}', '{"app":"maps","saved":[{"as":"home","place":{}}]}']) assert.throws(() => two.restore(bad), /not a backup/);
  assert.equal(two.named('home')?.title, 'A');
});
test('keeps my own names, notes and lists with a saved place', () => {
  const s = store(), two = store();
  s.toggle(place('A'), 'star');
  s.toggle(place('B'), 'star');
  s.describe(place('A'), { name: 'Best tacos', note: 'Cash only', lists: ['Food', 'Austin'] });
  s.describe(place('B'), { lists: ['Food'] });
  assert.deepEqual(s.lists, ['Austin', 'Food']);
  assert.equal(s.star(place('A'))?.note, 'Cash only');
  s.units = 'km';
  two.restore(s.backup());
  assert.deepEqual([two.star(place('A'))?.name, two.units, two.theme], ['Best tacos', 'km', 'auto']);
  s.toggle(place('A'), 'star');
  assert.deepEqual(s.lists, ['Food']);
});
test('brings listed places up to date, and leaves the rest and all that was noted alone', async () => {
  const s = store(), listed = { ...place('Shop'), kind: 'Shop', detail: '1 Main Street, Old Town, Austin, TX' }, gone = { ...place('Gone'), kind: 'Bar', detail: 'Austin, TX' };
  for (const p of [{ ...place('1 Main Street'), street: 'Main Street' }, gone, listed]) s.addRecent(p);
  s.toggle(listed, 'star');
  s.describe(listed, { name: 'Mine', note: 'Closed on Mondays' });
  const asked: string[] = [];
  await s.renew(async (p) => { asked.push(p.title); return p.title === 'Shop' ? { ...listed, detail: '1 Main Street, Austin, TX' } : null; });
  assert.deepEqual(asked, ['Shop', 'Gone']);
  assert.deepEqual(s.recents.map((p) => p.detail), ['1 Main Street, Austin, TX', 'Austin, TX', '']);
  assert.deepEqual([s.saved[0].place.detail, s.saved[0].name, s.saved[0].note], ['1 Main Street, Austin, TX', 'Mine', 'Closed on Mondays']);
});
