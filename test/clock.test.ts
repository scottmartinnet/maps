import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Rules, wallClock } from '../src/clock.ts';
import { NO_PREFERENCES } from '../src/preferences.ts';
import { Router } from '../src/router.ts';
import { closures, conditions, directions, timedBan, timesOf } from '../tools/conditions.ts';
import type { Tags } from '../tools/graph-builder.ts';
import { at, town } from './town.ts';

/** Monday, January 11, 2027, by the clock in Texas. */
const monday = (time: string) => +new Date(`2027-01-11T${time}:00-06:00`);
function names(g: ReturnType<typeof town>, from: string, to: string, when: number) {
  const router = new Router(g, NO_PREFERENCES, new Rules());
  router.startsAt = when;
  const spot = (k: string) => router.snap(at(k).lon, at(k).lat)!, route = router.route(spot(from), spot(to));
  return route && { names: route.edges.map((e) => router.label(e)).filter((n, i, all) => n !== all[i - 1]).join(' '), route, router };
}
const block: [string, string[], Tags?][] = [['South', ['0,0', '2,0', '4,0']], ['North', ['0,2', '2,2', '4,2']], ['West', ['0,0', '0,2']], ['Middle', ['2,0', '2,2']], ['East', ['4,0', '4,2']]];

test('reads what holds only at times, and leaves the rest', () => {
  assert.deepEqual(conditions('no_left_turn @ (Mo-Fr 07:00-09:00,16:00-18:00)'), [{ value: 'no_left_turn', times: 'Mo-Fr 07:00-09:00,16:00-18:00' }]);
  assert.deepEqual(conditions('yes @ (Mo-Fr 05:00-10:00); -1 @ (Mo-Fr 14:00-19:00)').map((c) => c.value), ['yes', '-1']);
  assert.equal(timesOf('Mo-Fr 08:15-08:45,15:00-15:30; SH off'), 'Mo-Fr 08:15-08:45,15:00-15:30');
  assert.equal(timesOf('Nov-May'), 'Nov-May');
  for (const other of ['snow', 'flashing', 'weight>5', 'trucks > 10000', 'children_present', '']) assert.equal(timesOf(other), null, other);
  assert.deepEqual(timedBan({ restriction: 'no_left_turn', day_on: 'Monday', day_off: 'Friday', hour_on: '07:00', hour_off: '09:00' }), { rule: 'no_left_turn', times: 'Mo-Fr 07:00-09:00' });
  assert.equal(timedBan({ restriction: 'no_left_turn' }), null);
  assert.deepEqual(closures({ 'motor_vehicle:conditional': 'no @ (06:00-19:00)' }, false), [['06:00-19:00'], ['06:00-19:00']]);
  assert.deepEqual(closures({ 'access:conditional': 'no @ snow' }, false), [[], []]);
  assert.equal(directions({ oneway: 'yes' }), null);
});
test('tells the time at a place', () => {
  assert.equal(wallClock(-97.7, 30.3, new Date(monday('17:30'))).getHours(), 17);
  assert.equal(wallClock(-73.98, 40.75, new Date(monday('17:30'))).getHours(), 18);
  const rules = new Rules();
  assert.deepEqual(['06:59', '07:00', '09:01'].map((t) => rules.holds('Mo-Fr 07:00-09:00', -97.7, 30.3, monday(t))), [false, true, false]);
  assert.equal(rules.holds('!Mo-Fr 07:00-09:00', -97.7, 30.3, monday('07:30')), false);
});
test('a turn banned at certain hours is only taken outside them, by the time of getting there', () => {
  const g = town(block, {}, [['no_left_turn @ (Mo-Fr 07:00-09:00)', 'South', '2,0', 'Middle']]);
  assert.equal(names(g, '1,0', '2,1', monday('12:00'))!.names, 'South Middle');
  assert.notEqual(names(g, '1,0', '2,1', monday('08:00'))!.names, 'South Middle');
  // It takes some seconds to get to the turn.
  assert.notEqual(names(g, '1,0', '2,1', monday('07:00') - 3000)!.names, 'South Middle');
  assert.equal(names(g, '1,0', '2,1', monday('09:00') - 3000)!.names, 'South Middle');
  const { route, router } = names(g, '1,0', '2,1', monday('06:50'))!;
  assert.equal(router.banned(route.edges, route.legs[0].start), false);
  router.startsAt = monday('07:10');
  assert.equal(router.banned(route.edges, route.legs[0].start), true);
});
test('a road closed at certain hours is only taken when there is no other way, and that is said', () => {
  const g = town(block.map(([n, p]): [string, string[], Tags] => [n, p, n === 'Middle' ? { 'motor_vehicle:conditional': 'no @ (07:00-09:00)' } : {}]));
  assert.equal(names(g, '1,0', '3,2', monday('12:00'))!.names, 'South Middle North');
  assert.ok(!names(g, '1,0', '3,2', monday('08:00'))!.names.includes('Middle'));
  const only = town([['South', ['0,0', '2,0']], ['Up', ['2,0', '2,2'], { 'access:conditional': 'no @ (Nov-May)' }], ['Top', ['2,2', '4,2']]]);
  assert.deepEqual(names(only, '1,0', '3,2', monday('08:00'))!.route.penalties.map((p) => p.reason), ['closedRoad']);
  assert.deepEqual(names(only, '1,0', '3,2', +new Date('2027-07-11T12:00:00Z'))!.route.penalties, []);
});
test('a road that changes direction during the day goes the right way', () => {
  const g = town(block.map(([n, p]): [string, string[], Tags] => [n, p, n === 'Middle' ? { oneway: 'reversible', 'oneway:conditional': 'yes @ (Mo-Fr 05:00-10:00); -1 @ (Mo-Fr 14:00-19:00)' } : {}]));
  assert.equal(names(g, '1,0', '3,2', monday('08:00'))!.names, 'South Middle North');
  assert.ok(!names(g, '3,2', '1,0', monday('08:00'))!.names.includes('Middle'));
  assert.equal(names(g, '3,2', '1,0', monday('15:00'))!.names, 'North Middle South');
  assert.ok(!names(g, '1,0', '3,2', monday('12:00'))!.names.includes('Middle'));
});
test('keeps facts about a road, each way, and the things along it', () => {
  const g = town([['South', ['0,0', '2,0', '4,0'], { lanes: '3', surface: 'asphalt', 'maxheight:backward': "13'6\"" }]], { '2,0': { railway: 'level_crossing' } });
  const router = new Router(g, NO_PREFERENCES), s = router.snap(at('1,0').lon, at('1,0').lat)!, e = g.spot(s.edge), notes = [g.note(e), g.note(g.reverse(e)!)];
  assert.deepEqual(notes.map((n) => n!.facts), [{ lanes: '3', 'lanes:own': '0' }, { lanes: '3', 'lanes:own': '0', maxheight: "13'6\"" }].sort(() => (notes[0]!.facts!.maxheight ? -1 : 1)));
  assert.ok(notes.some((n) => Math.abs(n!.things!.level_crossing[0] - 200) < 1));
});
