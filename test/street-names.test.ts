import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { SHORT, STREET_NAMES, sizeOf } from '../src/street-names.ts';

const made = createExpression(SHORT, 'text-field');
const short = (name?: string) => {
  assert.equal(made.result, 'success');
  return (made.value as { evaluate: (g: object, f: object) => string }).evaluate({ zoom: 15 }, { type: 2, properties: name === undefined ? {} : { name } });
};
test('names of streets are shortened on the map', () => {
  for (const [name, less] of [
    ['East 45th Street', 'E 45th St'], ['North Lamar Boulevard', 'N Lamar Blvd'], ['Speedway', 'Speedway'], ['Avenue H', 'Avenue H'],
    ['North Interstate 35', 'N Interstate 35'], ['K Street Northwest', 'K St NW'], ['5th Avenue North', '5th Ave N'], ['Northeast 8th Street', 'NE 8th St'],
  ]) assert.equal(short(name), less);
});
test('what a street is called stays whole', () => {
  for (const [name, less] of [['North Street', 'North St'], ['West Avenue', 'West Ave'], ['Street', 'Street'], ['North Avenue Northwest', 'North Ave NW'], ['Northland Drive', 'Northland Dr'], ['Broadstreet', 'Broadstreet']]) assert.equal(short(name), less);
  assert.equal(short(), '');
});
test('shortening a name takes next to no time', () => {
  const began = performance.now();
  for (let i = 0; i < 1000; i++) short(`North ${i}th Street Northwest`);
  const each = (performance.now() - began) / 1000;
  console.log(`${each.toFixed(3)} ms a name`);
  assert.ok(each < 1);
});
test('names are larger on the road', () => {
  for (const id of Object.keys(STREET_NAMES)) assert.ok((sizeOf(id, true) as unknown as number[])[4] > (sizeOf(id, false) as unknown as number[])[4]);
});
