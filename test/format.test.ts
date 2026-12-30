import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressOf, arrival } from '../src/format.ts';

test('the arrival time has the day unless it is today', () => {
  const now = new Date(2026, 11, 28, 23, 18), day = (d: number) => new Date(2026, 11, d).toLocaleDateString([], { weekday: 'short' });
  assert.ok(!arrival(30 * 60, now).includes(day(28)));
  assert.ok(arrival(60 * 60, now).includes(day(29)));
  assert.ok(arrival(41 * 3600, now).includes(day(30)));
  console.log(arrival(30 * 60, now), '|', arrival(41 * 3600, now));
});

test('an address is copied in full, and a point as its coordinates', () => {
  assert.equal(addressOf({ title: 'Merit Coffee', detail: '1900 Aldrich St. #100, Austin, TX' }), '1900 Aldrich St. #100, Austin, TX');
  assert.equal(addressOf({ title: '100 Main Street', detail: 'Austin, TX' }), '100 Main Street, Austin, TX');
  assert.equal(addressOf({ title: 'Near Main Street', detail: '30.31600, -97.65032' }), '30.31600, -97.65032');
  assert.equal(addressOf({ title: 'Alamo Mission', detail: '' }), 'Alamo Mission');
});
