import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type AlertSource, type RoadAlert, austinAddress, readAustin } from '../src/alert-sources.ts';
import { Alerts, Lookout, ago, alertsOn } from '../src/alerts.ts';
import { Drive } from '../src/drive.ts';
import type { Route, Step } from '../src/router.ts';

// 3 km north, then 1 km east.
const N = 1 / 111195, LAT = 30, E = N / Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [x * E, LAT + y * N];
const step = (kind: Step['kind'], i: number, meters: number): Step => ({ kind, name: 'A Street', at: i, meters, seconds: 100, light: false, lon: 0, lat: 0 });
const route: Route = {
  edges: [], points: [at(0, 0), at(0, 1000), at(0, 3000), at(1000, 3000)], meters: 4000, seconds: 200, delay: 0, penaltySeconds: 0, penalties: [], stretches: [], legEnds: [3], enters: [null], clock: [0, 50, 150, 200],
  halts: [], corners: [], legs: [], explored: 0, steps: [step('start', 0, 3000), step('right', 2, 1000), step('arrive', 3, 0)],
};
const alert = (id: string, x: number, y: number, more: Partial<RoadAlert> = {}): RoadAlert => ({ id, kind: 'crash', lon: at(x, y)[0], lat: at(x, y)[1], title: 'Crash', where: '', since: 0, ...more });

test('reads what Austin publishes', () => {
  const row = { traffic_report_id: 'a', published_date: '2027-01-02T04:57:56.000Z', issue_reported: 'Stalled Vehicle', latitude: '30.389791', longitude: '-97.651202', address: '12762-12956 N US 183 HWY SB' };
  const read = (more: object) => readAustin([{ ...row, ...more }])[0];
  assert.deepEqual(read({}), { id: 'a', kind: 'stalled', lon: -97.651202, lat: 30.389791, title: 'Stalled vehicle', where: '12762 N US 183 southbound', since: Date.UTC(2027, 0, 2, 4, 57, 56), heading: 180 });
  assert.equal(read({ issue_reported: 'COLLISION/PRIVATE PROPERTY' }), undefined);
  assert.equal(read({ latitude: undefined }), undefined);
  assert.equal(read({ latitude: '0' }), undefined);
  assert.deepEqual([read({ issue_reported: 'ICY ROADWAY' })].map((a) => [a.kind, a.title]), [['hazard', 'Icy roadway']]);
  assert.equal(read({ address: 'GREGG MANOR RD / E US 290 HWY EB' }).heading, undefined);
});
test('writes addresses like the map', () => {
  for (const [theirs, ours] of [
    ['6406 N Ih 35 Svrd Sb', '6406 N I-35 frontage road southbound'], ['W STASSNEY LN / S CONGRESS AVE', 'W Stassney Ln at S Congress Ave'], ['10807-11025 W Sh 71', '10807 W TX 71'],
    ['3700-blk S Fm 973 Rd', '3700 block of S FM 973'], ['2203 W 35TH ST', '2203 W 35th St'], ['3400-3805 183 TOLL NB', '3400 183 Toll northbound'],
  ]) assert.equal(austinAddress(theirs), ours);
});
test('finds the alerts on a route, but not those beside it or for the other direction', () => {
  const found = alertsOn(new Drive(route), [alert('late', 500, 3005), alert('beside', 80, 1000), alert('early', 10, 1000), alert('other', 10, 1500, { heading: 180 }), alert('same', 10, 1600, { heading: 90 })]);
  assert.deepEqual(found.map((f) => [f.alert.id, Math.round(f.along / 10) * 10]), [['early', 1000], ['same', 1600], ['late', 3500]]);
});
test('warns once of each, when it is quiet', () => {
  const drive = new Drive(route), look = new Lookout(), alerts = [alert('a', 0, 2600), alert('again', 5, 2650)], said: string[] = [], shown: number[] = [];
  for (let y = 0; y <= 2990; y += 10) {
    const a = look.next(drive, alerts, y, 15, y < 1900 || y > 1950);
    if (a) shown.push(y);
    if (a?.say) said.push(`${y} ${a.say}`);
  }
  assert.deepEqual(said, ['1810 Crash reported ahead, in half a mile']);
  assert.deepEqual([shown[0], shown.at(-1)], [210, 2680]);
  assert.equal(new Lookout().next(drive, alerts, 1900, 15, false)?.say, null);
});
test('asks a source only for its area and not too often, and forgets what it has not heard of for a while', async () => {
  let asked = 0, fails = false;
  const source: AlertSource = { name: '', site: '', box: [0, 0, 1, 1], read: async () => { asked++; if (fails) throw new Error('no connection'); return [alert('a', 0, 0), alert('old', 0, 0, { since: -9 * 3600_000 })]; } };
  const warn = console.warn, heard: number[] = [], alerts = new Alerts([source], (now) => heard.push(now.length)), here: [number, number, number, number] = [0.5, 0.5, 0.6, 0.6];
  console.warn = () => {};
  await alerts.look([2, 2, 3, 3], 0);
  assert.equal(asked, 0);
  await alerts.look(here, 0); await alerts.look(here, 60_000);
  assert.deepEqual([asked, heard, alerts.sourceOf(alerts.now[0]) === source], [1, [1], true]);
  fails = true;
  await alerts.look(here, 130_000); await alerts.look(here, 140_000);
  assert.deepEqual([asked, heard], [2, [1]]);
  await alerts.look(here, 1_000_000);
  assert.deepEqual([asked, heard], [3, [1, 0]]);
  console.warn = warn;
});
test('tells how long ago', () => assert.deepEqual([10, 16 * 60, 100 * 60].map((s) => ago(0, s * 1000)), ['just now', '16 min ago', '2 hours ago']));
