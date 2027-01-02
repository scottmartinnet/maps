import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine, coordinates } from '../src/engine.ts';
import { contains, joinRings, simplify } from '../tools/outlines.ts';
import type { NamedPlace } from '../src/places-file.ts';
import { cityName, mergeOverture, phoneNumber, webAddress } from '../tools/merge-places.ts';
import { PlaceSearch } from '../src/places.ts';
import { PlacesFile, encodePlaces } from '../src/places-file.ts';
import { listed, town, whole } from './town.ts';
import { isAbout, otherNames, popularity } from '../tools/fame.ts';
import { isNamed } from '../tools/osm-select.ts';
import { lettersOff } from '../src/source.ts';

const named = (name: string, more: Partial<NamedPlace> = {}): NamedPlace =>
  ({ name, address: '', area: '', city: '', aliases: '', operator: '', fame: 0, brand: 0, kind: '', also: '', phone: '', website: '', hours: '', lon: -97.7, lat: 30.3, ...more });
const search = listed([
  { name: 'East 6th Street', city: '', list: [['100', -97.7, 30.3], ['102B', -97.705, 30.3]] },
  { name: 'West 6th Street', city: '', list: [['100', -97.8, 30.3]] },
  { name: 'Main Street', city: 'Dallas', list: [['5', -96.8, 32.8]] }, { name: 'Main Street', city: 'Houston', list: [['5', -95.4, 29.8]] },
], [
  named('H-E-B', { address: '1801 East 51st Street', area: 'Mueller', kind: 'Supermarket' }),
  named('H-E-B', { address: '500 Far Road', kind: 'Supermarket', lon: -97.9, lat: 30.5 }),
  named("Joe's Coffee", { area: 'Downtown', kind: 'Cafe', lon: -97.74, lat: 30.27 }),
  named('Capitol Flower Shop', { kind: 'Florist', lon: -97.74, lat: 30.27 }),
  named('Texas State Capitol', { area: 'Downtown', aliases: 'Capitol Building', fame: 0.8, lon: -97.74, lat: 30.27 }),
]);
const titles = (q: string, near?: { lon: number; lat: number }) => search.find(q, 6, near).map((p) => `${p.title}|${p.detail}`);

test('finds addresses however the street is written', () => {
  assert.deepEqual(titles('100 e 6th'), ['100 East 6th Street|']);
  assert.deepEqual(titles('100 East 6th St.'), ['100 East 6th Street|']);
});
test('finds the address in the right town', () => {
  assert.deepEqual(titles('5 main st', { lon: -95.5, lat: 29.7 }), ['5 Main Street|Houston', '5 Main Street|Dallas']);
  for (const q of ['5 main st dallas', '5 Main Street, Dallas, TX', '5 main st dallas tx 75201', '5 main dallas']) assert.deepEqual(titles(q), ['5 Main Street|Dallas'], q);
  assert.deepEqual(titles('102b e 6th'), ['102B East 6th Street|']);
});
test('ignores hyphens and apostrophes', () => {
  for (const q of ['heb', 'h-e-b', 'HEB']) assert.equal(titles(q).length, 2, q);
  for (const q of ['joes coffee', "joe's cof"]) assert.deepEqual(titles(q), ["Joe's Coffee|Downtown"]);
});
test('counts a hyphenated name as one word', () => {
  const s = listed([], [named('HEB Plaza Shops'), named('H-E-B', { lon: -97.71 })]);
  assert.equal(s.find('heb', 1, { lon: -97.7, lat: 30.3 })[0].title, 'H-E-B');
});
test('knows a hyphenated name written as two words', () => {
  const s = listed([], [named("Buc-ee's Beaver"), named("Buc-ee's", { lon: -97.72 })]);
  for (const q of ['buc ees', "buc-ee's", 'bucees']) assert.equal(s.find(q, 1, { lon: -97.7, lat: 30.3 })[0].title, "Buc-ee's", q);
});
test('matches words in any order, and by area', () => {
  assert.deepEqual(titles('heb mueller'), ['H-E-B|1801 East 51st Street, Mueller']);
  assert.equal(titles('capitol texas')[0], 'Texas State Capitol|Downtown');
});
test('puts the nearest and the landmarks first', () => {
  assert.match(titles('heb', { lon: -97.9, lat: 30.5 })[0], /Far Road/);
  assert.match(titles('heb', { lon: -97.7, lat: 30.3 })[0], /51st/);
  assert.equal(titles('capitol')[0], 'Texas State Capitol|Downtown');
});

test('merges Overture places: ours win, repeats stay out', () => {
  const base = { address: '5 Oak St', city: 'AUSTIN', phone: '+15125550100', website: 'http://a.com/x?utm_source=y&id=3', brand: null, category: 'restaurant', group: 'food_and_drink', source: 'meta', confidence: 0.9, status: 'open', lon: -97.7, lat: 30.3 };
  const list = [named("Joe's Coffee"), named('Target', { address: '1 A St' })];
  const report = mergeOverture(list, [
    { ...base, name: 'Joes Coffee' },
    { ...base, name: 'Taco Hut', confidence: 0.95 },
    { ...base, name: 'Taco Hut LLC' },
    { ...base, name: 'Target', lat: 30.35 },
  ], () => 'Mueller', () => '');
  assert.deepEqual(report, { alreadyListed: 1, repeats: 1, added: 2 });
  assert.deepEqual(list.map((n) => n.name), ["Joe's Coffee", 'Target', 'Taco Hut', 'Target']);
  assert.equal(list[0].address, '5 Oak St');
  assert.equal(list[2].city, 'Austin');
  assert.deepEqual([list[2].phone, list[2].website], ['(512) 555-0100', 'http://a.com/x?id=3']);
  assert.deepEqual(['AUSTIN, TX', 'McAllen', 'fort worth'].map(cityName), ['Austin', 'McAllen', 'Fort Worth']);
});

test('names a point by the nearest address', () => {
  assert.equal(search.addressAt(-97.7001, 30.3)?.title, '100 East 6th Street');
  assert.equal(search.addressAt(-97.71, 30.3), null);
});
test('reads coordinates, and nothing else, as a point', () => {
  for (const t of ['30.27, -97.74', '30.27 -97.74', ' (30.27,-97.74) ', '30.27°, -97.74°']) assert.deepEqual(coordinates(t), { lat: 30.27, lon: -97.74 }, t);
  for (const t of ['100 main st', '1801 51', '95.2, 20.1', '30.27']) assert.equal(coordinates(t), null, t);
});
test('knows one place by its house number, however the name is spelled', () => {
  const o = { address: '27700 Katy Fwy', city: 'Katy', phone: null, website: null, brand: null, category: 'gas_station', group: 'x', source: 'meta', confidence: 0.9, status: 'open', lon: -95.8385, lat: 29.7777 };
  const list: NamedPlace[] = [];
  mergeOverture(list, [{ ...o, name: "Buc-ee's" }, { ...o, name: 'Bucees Katy', lon: -95.8475, confidence: 0.8 }, { ...o, name: "Buc-ee's", address: '1 Other Rd', lon: -95.8475, confidence: 0.7 }], () => '', () => '');
  assert.deepEqual(list.map((p) => p.address), ['27700 Katy Fwy', '1 Other Rd']);
});
test('tidies phone numbers and web addresses', () => {
  assert.deepEqual(['+1-512-292-9020', '512.292.9020; 5', '911', ''].map(phoneNumber), ['(512) 292-9020', '(512) 292-9020', '', '']);
  assert.deepEqual(['www.heb.com/', 'https://a.org/b?ref=1', 'nonsense', ''].map(webAddress), ['https://www.heb.com', 'https://a.org/b', '', '']);
});
test('keeps details and outlines with the right place', () => {
  const park = named('Oak Park', { hours: 'Mo-Fr 05:00-22:00', phone: '(512) 555-0100', outline: [[[-97.7, 30.3], [-97.69, 30.3], [-97.69, 30.31], [-97.7, 30.3]]] });
  const s = listed([], [named('Before'), park, named('After')]);
  const d = s.details('Oak Park', -97.7, 30.3)!;
  assert.deepEqual([d.hours, d.phone, d.outline.length, d.outline[0].length], ['Mo-Fr 05:00-22:00', '(512) 555-0100', 1, 4]);
  assert.deepEqual(s.details('After', -97.7, 30.3)!.outline, []);
  assert.equal(s.details('Gone', -97.7, 30.3), null);
});
test('joins an outline from pieces in any direction, and thins it out', () => {
  assert.deepEqual(joinRings([[1, 2, 3], [5, 4, 3], [5, 1], [8, 9]]).map((x) => x.length), [6]);
  assert.deepEqual(joinRings([[1, 2], [2, 3]]), []);
  const square: [number, number][] = [[0, 0], [0.005, 0.0000001], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]];
  assert.equal(simplify(square)!.length, 5);
  assert.equal(simplify(square.map(([x, y]) => [x / 1000, y / 1000])), null);
  assert.ok(contains(square, 0.005, 0.005) && !contains(square, 0.02, 0.005));
});
test('searches one part of the map, and along a line', () => {
  assert.equal(search.within('heb', [-98, 30, -97, 31]).length, 2);
  assert.deepEqual(search.within('heb', [-97.75, 30.2, -97.65, 30.4]).map((p) => p.detail), ['1801 East 51st Street, Mueller']);
  const line: [number, number][] = [[-97.95, 30.5], [-97.85, 30.5], [-97.701, 30.3]];
  assert.deepEqual(search.along('heb', line).map((x) => [x.place.detail, x.at]), [['500 Far Road', 0], ['1801 East 51st Street, Mueller', 2]]);
  assert.deepEqual(search.along('coffee', line), []);
});
test('prefers the city that was asked for', () => {
  const s = listed([], [named('Depot', { city: 'Lake Dallas' }), named('Depot', { city: 'Dallas', lon: -97.9 }), named('Dallas', { kind: 'City', lon: -97.9 })]);
  assert.equal(s.find('depot dallas', 1, { lon: -97.7, lat: 30.3 })[0].detail, 'Dallas');
});
test('takes the name of a city alone as the city', () => {
  const s = listed([], [named('Dallas Police', { fame: 0.8 }), named('Dallas', { kind: 'City', lon: -96.8, lat: 32.8, fame: 0.8 })]);
  assert.equal(s.find('dallas', 1, { lon: -97.7, lat: 30.3 })[0].title, 'Dallas');
  assert.equal(s.find('the police in dallas', 1)[0].title, 'Dallas Police');
});
test('finds what is misspelled, but not in place of what is there', () => {
  assert.deepEqual([lettersOff('dalas', 'dallas'), lettersOff('huoston', 'houston'), lettersOff('yelow', 'yellowstone', true)], [1, 1, 1]);
  const s = listed([], [named('Dallas', { kind: 'City', fame: 0.9, lon: -96.8, lat: 32.8 }), named('Starbucks'), named('Dale Shop')]), first = (q: string) => s.find(q, 1, { lon: -97.7, lat: 30.3 })[0]?.title;
  assert.deepEqual(['dalas', 'strabucks', 'starbuks', 'dale', 'xyzzy'].map(first), ['Dallas', 'Starbucks', 'Starbucks', 'Dale Shop', undefined]);
});
test('weighs fame against distance', () => {
  const s = listed([], [named('Liberty Statue Copy', { lon: -97.71 }), named('Statue of Liberty', { fame: 0.9, lon: -74, lat: 40.7 }), named('Liberty Cafe', { kind: 'Cafe' }), named('Liberty', { kind: 'City', fame: 0.4, lon: -94.8, lat: 30.05 })]);
  const first = (q: string) => s.find(q, 1, { lon: -97.7, lat: 30.3 })[0].title;
  assert.deepEqual(['statue of liberty', 'liberty cafe', 'cafe'].map(first), ['Statue of Liberty', 'Liberty Cafe', 'Liberty Cafe']);
});
test('a town is not found by a word further on in its name', () => {
  const s = listed([], [named('Long Beach', { kind: 'City', fame: 0.8 }), named('Sunset', { kind: 'Beach', lon: -97.75 })]);
  assert.deepEqual(['beach', 'long beach'].map((q) => s.find(q, 1, { lon: -97.7, lat: 30.3 })[0].title), ['Sunset', 'Long Beach']);
});
test('believes an entry only if it is about the place itself', () => {
  const at = { lon: -93, lat: 45 }, fact = { ...at, label: 'Fort Snelling', also: ['The Fort'] };
  assert.ok(isAbout(fact, { name: 'Historic Fort Snelling', ...at }));
  assert.ok(!isAbout({ label: 'Amazon', also: [] }, { name: 'Amazon Warehouse', ...at }));
  assert.ok(!isAbout(fact, { name: 'Fort Snelling', lon: -94, lat: 45 }));
  assert.ok(isAbout(fact, { name: 'Fort Snelling', lon: -94, lat: 45 }, 60000));
  assert.ok(!isAbout(fact, { name: 'Parking', ...at }));
  assert.deepEqual(otherNames({ label: 'Los Angeles International Airport', iata: 'LAX', also: ['LAX', 'LA Airport', 'Austin, Texas'] }, 'Austin'), ['LAX', 'Los Angeles International Airport', 'LA Airport']);
  assert.deepEqual([1, 100, 1e7, 1e9].map(popularity), [0, 0, 1, 1]);
});
test('lists parks, but not other boundaries', () => {
  const kinds: Record<string, string>[] = [{ boundary: 'national_park' }, { boundary: 'protected_area', leisure: 'nature_reserve' }, { boundary: 'administrative' }, { boundary: 'administrative', place: 'town' }];
  assert.deepEqual(kinds.map((t) => !!isNamed({ name: 'X', ...t })), [true, true, false, true]);
});

const city = listed([
  { name: 'Oak Trail', city: 'Kerr', list: [['2300', -97.7, 30.3]] },
  { name: 'North Lamar Boulevard', city: 'Austin', list: [['100', -97.75, 30.3], ['110', -97.75, 30.301], ['120', -97.75, 30.302]] },
  { name: 'East 2nd Street', city: 'Austin', list: [['8', -97.74, 30.26]] },
  { name: 'Interstate Highway 35', city: 'Austin', list: [['900', -97.73, 30.28]] },
], [
  named('Kerr', { kind: 'City', fame: 0.5 }), named('Austin', { kind: 'City', fame: 0.8, lon: -97.74, lat: 30.27 }), named('Old Town', { kind: 'Neighbourhood', lon: -97.75, lat: 30.31 }),
  named('Cafe Uno', { address: '77 Elm Ave Ste 4', city: 'Austin', kind: 'Cafe', lon: -97.751, lat: 30.311 }), named('Whole Foods', { kind: 'Supermarket', lon: -97.752, lat: 30.309 }),
  named('McDonald\'s', { lon: -97.74, lat: 30.27 }), named('McDonald\'s', { lon: -97.73, lat: 30.27 }), named('University of Texas at Austin', { kind: 'University', lon: -97.735, lat: 30.285 }),
]);
const top = (q: string) => { const [p] = city.find(q, 1, { lon: -97.74, lat: 30.28 }); return p && [p.title, p.detail, p.kind].filter(Boolean).join('|'); };
test('finds an address with the number of an apartment in it', () => {
  for (const q of ['2300 Oak Trail N4 Kerr Texas', '2300 oak trl unit N4, Kerr, TX 78028', '2300 oak trail n 4 kerr']) assert.match(top(q), /^2300 Oak Trail\|Unit N4, Kerr$/i, q);
  assert.equal(top('100 n lamar blvd suite 1900 austin'), '100 North Lamar Boulevard|Suite 1900, Austin');
  assert.equal(top('100 lamar #12'), '100 North Lamar Boulevard|#12, Austin');
});
test('knows other ways to write a street', () => {
  assert.equal(top('8 e second st'), '8 East 2nd Street|Austin');
  for (const q of ['900 ih 35', '900 i-35', '900 interstate 35 austin']) assert.equal(top(q), '900 Interstate Highway 35|Austin', q);
  assert.equal(top('100 n lamr blvd'), '100 North Lamar Boulevard|Austin');
});
test('says so when an address is worked out from the numbers next to it', () => {
  assert.equal(top('114 n lamar blvd'), '114 North Lamar Boulevard|Austin|Approximate');
  const [p] = city.find('114 n lamar blvd', 1);
  assert.ok(Math.abs(p.lat - 30.3014) < 1e-5);
  assert.equal(top('77 elm ave austin'), '77 Elm Ave|Austin');
});
test('finds a street without a number', () => {
  assert.equal(top('lamar blvd'), 'North Lamar Boulevard|Austin|Street');
  assert.ok(city.isPoint('lamar blvd') && city.isPoint('8 e second st') && !city.isPoint('cafe'));
});
test('understands "near", parts of town, plurals, and words written apart', () => {
  assert.equal(top('cafe near old town'), 'Cafe Uno|77 Elm Ave Ste 4, Austin|Cafe');
  assert.equal(top('cafes near me'), 'Cafe Uno|77 Elm Ave Ste 4, Austin|Cafe');
  assert.equal(top('mc donalds'), "McDonald's");
  assert.equal(top('university of texas'), 'University of Texas at Austin|University');
});
test('reads only what is close, and misses nothing by it', () => {
  // Spread out without chance, so that it is the same each time.
  const at = (i: number) => ({ lon: -100 + ((i * 0.754877) % 1) * 6, lat: 28 + ((i * 0.56984) % 1) * 5 });
  const s = listed([], Array.from({ length: 6000 }, (_, i) => named(`Cafe ${i}`, { kind: i % 3 === 0 ? 'Cafe' : 'Florist', brand: i % 50 === 0 ? 0.5 : 0, ...at(i) })));
  const off = (p: { lon: number; lat: number }, near: { lon: number; lat: number }) => Math.hypot((p.lon - near.lon) * Math.cos(near.lat * Math.PI / 180), p.lat - near.lat);
  for (const near of [{ lon: -97.7, lat: 30.3 }, { lon: -99.9, lat: 28.1 }, { lon: -90, lat: 35 }]) {
    const closest = Array.from({ length: 6000 }, (_, i) => i).filter((i) => i % 3 !== 0 && i % 50 !== 0).sort((a, b) => off(at(a), near) - off(at(b), near)).slice(0, 3).map((i) => `Cafe ${i}`);
    assert.deepEqual(s.find('florist', 40, near).filter((p) => !/(?:50|00)$/.test(p.title)).slice(0, 3).map((p) => p.title), closest);
  }
  for (const i of [1234, 4321, 5999]) assert.equal(s.find(`cafe ${i}`, 1, { lon: -97.7, lat: 30.3 })[0].title, `Cafe ${i}`);
});
test('has one name for a kind, and more words to find it by', () => {
  const s = listed([], [named('Big Box', { kind: 'Doityourself' }), named('Corner Shop', { kind: 'Hardware home and garden store' }), named('Hopworks', { kind: 'Brewery' })]), first = (q: string) => { const [p] = s.find(q, 1, { lon: -97.7, lat: 30.3 }); return p && `${p.title}, ${p.kind}`; };
  assert.deepEqual(['hardware store', 'breweries', 'hopworks brewing'].map(first), ['Big Box, Hardware store', 'Hopworks, Brewery', 'Hopworks, Brewery']);
});
test('knows where a postal code is', () => {
  const s = new PlaceSearch(new PlacesFile(whole(encodePlaces([], [named('Cafe')], 'TX', [['78701', [{ lon: -97.74, lat: 30.27, city: 'Austin' }, { lon: -97.741, lat: 30.271, city: 'Austin' }]]]))));
  assert.deepEqual(s.find('78701', 1).map((p) => [p.title, p.detail]), [['78701', 'Austin, TX']]);
});
test('a search for a town by its name goes to the town', () => {
  const s = listed([], [named('Austin', { kind: 'City', fame: 0.8, lon: -96.7 }), named('Austin Pizza', { kind: 'Restaurant' }), named('Spring', { kind: 'Town', fame: 0.6, lon: -96.7 }), named('Barton Springs', { kind: 'Spring' })]);
  const engine = new Engine(town([['Main Street', ['0,0', '1,0']]]), s), ask = (q: string) => engine.search(q, [-97.8, 30.2, -97.6, 30.4]).map((p) => p.title);
  assert.deepEqual(ask('austin'), ['Austin']);
  assert.deepEqual(ask('austin pizza'), ['Austin Pizza']);
  assert.ok(ask('springs').includes('Barton Springs'));
});
test('finds a corner in the town named after it', () => {
  const roads = town([['Main Street', ['0,0', '1,0', '2,0']], ['Oak Street', ['1,0', '1,1']]]);
  const engine = new Engine(roads, listed([], [named('Austin', { kind: 'City', fame: 0.8 }), named('Waco', { kind: 'City', fame: 0.5, lon: -97.1, lat: 31.5 })]));
  const ask = (q: string) => engine.find(q, 5, { lon: -97.1, lat: 31.5 }).filter((p) => p.kind === 'Corner').map((p) => p.title);
  for (const q of ['main & oak', 'main & oak austin', 'main st and oak st, austin']) assert.deepEqual(ask(q), ['Main Street & Oak Street'], q);
  assert.deepEqual(ask('main & oak waco'), []);
});
test('a chain comes before a far town that begins the same, while it is being typed', () => {
  const s = listed([], [named('Starbase', { kind: 'Village', fame: 0.73, lon: -97.2, lat: 26 }), named('Starbucks', { kind: 'Cafe', brand: 1 })]), first = (q: string) => s.find(q, 1, { lon: -97.7, lat: 30.3 })[0].title;
  assert.deepEqual(['starb', 'starba', 'starbase'].map(first), ['Starbucks', 'Starbase', 'Starbase']);
});
