import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Taps } from '../src/tap.ts';

const at = (x: number, y = 0) => [{ x, y }];

test('a finger that stays put taps', () => {
  const t = new Taps();
  t.down(at(100), 1000); t.slide(at(103)); t.up(at(103), 1100);
  assert.equal(t.click(1110), 'tap');
});
test('a short pan is no tap, also if it ends where it began', () => {
  const t = new Taps();
  t.down(at(100), 1000); t.up(at(110), 1100);
  assert.equal(t.click(1110), 'slip');
  t.down(at(100), 3000); t.slide(at(112)); t.up(at(100), 3200);
  assert.equal(t.click(3210), 'slip');
});
test('stopping a gliding map is no tap', () => {
  const t = new Taps();
  t.moved(990); t.down(at(100), 1000); t.up(at(100), 1050);
  assert.equal(t.click(1060), 'slip');
  t.down(at(100), 2000); t.up(at(100), 2050);
  assert.equal(t.click(2060), 'tap');
});
test('neither two fingers nor a long press tap', () => {
  const t = new Taps();
  t.down([...at(100), ...at(200)], 1000); t.up(at(100), 1050);
  assert.equal(t.click(1060), 'slip');
  t.down(at(100), 3000); t.up(at(100), 3600);
  assert.equal(t.click(3610), 'slip');
});
test('a mouse always clicks', () => {
  const t = new Taps();
  assert.equal(t.click(1000), 'mouse');
  t.down(at(100), 1000); t.up(at(150), 1100);
  assert.equal(t.click(5000), 'mouse');
});
