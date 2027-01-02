import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type AlertSource, type RoadAlert, SOURCES, classify, headingOf, read511, readAustin, readKentucky, readState, tidy, zoned } from '../src/alert-sources.ts';
import { Alerts, Lookout, about, ago, alertsOn } from '../src/alerts.ts';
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
    ['SR 31/MADISON HWY at VALERIE CIR', 'SR 31/Madison Hwy at Valerie Cir'], ['sr-89A Northbound Near Pine Flat Rd', 'SR-89A northbound near Pine Flat Rd'],
  ]) assert.equal(tidy(theirs), ours);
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
test('tells trouble on the road from road work, closed lanes and closed ramps', () => {
  for (const [text, title] of [
    ['Two right lanes closed, due to a crash, slower speeds advised.', 'Crash'], ['ACCIDENT IN ROADWAY-PROPERTY DAMAGE', 'Crash'], ['HIT & RUN-PERSONAL INJURY', 'Crash'],
    ['Road closed, because of construction work', 'Road closed'], ['Bridge replacement, closed, closed.', 'Road closed'], ['Adverse weather, closed.', 'Road closed'], ['Seasonal closure.', 'Closed for the season'],
    ['Weather Related Event, Roadway blocked due to flooding. Updates as available.', 'Closed, high water'], ['High-water, High water is causing minimal delay', 'High water'],
    ['Right lane closed, due to abandoned vehicle.', 'Stalled vehicle'], ['Rock fall', 'Rockfall'],
    ['Road closed, entrance ramp closed.', null], ['Rest area closed.', null], ['Bridge repair, no lanes blocked, closed.', null], ['Road construction, left lane closed.', null], ['Nighttime roadwork. Road closed intermittently', null], ['Festival.', null],
  ] as const) assert.equal(classify(text)?.[1] ?? null, title, text);
});
test('reads directions and local times', () => {
  assert.deepEqual(['I-25 southbound', 'I-80 WB', 'NE 4 EB/WB', 'MN 55 in both directions', 'Southland Dr', 'N 250 W'].map(headingOf), [180, 270, undefined, undefined, undefined, undefined]);
  assert.equal(zoned('2027-01-02T00:53:36', 'America/New_York'), Date.UTC(2027, 0, 2, 5, 53, 36));
  assert.equal(zoned('2027-07-02T00:53:36.000', 'America/Los_Angeles'), Date.UTC(2027, 6, 2, 7, 53, 36));
});
test('reads what the states publish', () => {
  const event = (tooltip: string, more = {}) => ({ id: 'a', geometry: { type: 'LineString', coordinates: [[1, 2], [3, 4], [5, 6]] }, tooltip, startTime: { time: 1000 }, ...more });
  assert.deepEqual(readState([event('NE 4 EB/WB: Road closed from NE 50 to NE 99. road resurfacing')], 2000), [{ id: 'a', kind: 'closure', lon: 3, lat: 4, title: 'Road closed', where: 'NE 4 EB/WB from NE 50 to NE 99', since: 1000, path: [[1, 2], [3, 4], [5, 6]] }]);
  assert.deepEqual(readState([event("<div data-test-desc-type='roadReports'><p> Between Exit 35 and Exit 33: RT-27 (Avon). Obstruction on roadway. </p> </div>")], 2000).map((a) => [a.title, a.where, a.path]), [['Debris', 'Between Exit 35 and Exit 33: RT-27 (Avon)', undefined]]);
  assert.deepEqual(readState([event('I-25 southbound: Crash.', { startTime: { time: 3000 } }), event('Dense Fog: Crash.', { geometry: { type: 'Polygon', coordinates: [] } })], 2000), []);
  const closed = { ID: '1', EventType: 'closures', DirectionOfTravel: 'n', Description: 'Road construction on SR 133 Northbound at HOLLY DRIVE. All lanes closed.', StartDate: 1000, PlannedEndDate: 3000 };
  assert.deepEqual(read511([{ attributes: closed, geometry: { x: 1, y: 2 } }], 2000), [{ id: '1', kind: 'closure', lon: 1, lat: 2, title: 'Road closed', where: 'SR 133 northbound at Holly Drive', since: 1000, heading: 0 }]);
  assert.deepEqual(read511([{ attributes: closed, geometry: { x: 1, y: 2 } }], 4000), []);
  const flood = { EventId: 'k', Source_Type: 'Weather Related Event', Description: 'Roadway blocked due to flooding.', RoadName: 'KY-138', City: '', County: 'Webster', updateTS: 9e6, EndDate: 9e6, BeginDate: 1, DurationMin: 1436 };
  assert.deepEqual(readKentucky([{ attributes: flood, geometry: { x: 1, y: 2 } }, { attributes: { ...flood, EndDate: 1e6 }, geometry: { x: 1, y: 2 } }]), [{ id: 'k', kind: 'closure', lon: 1, lat: 2, title: 'Closed, high water', where: 'Ky-138, Webster County' }]);
});
test('every source has an area that makes sense', () => {
  for (const { name, site, box: [w, s, e, n] } of SOURCES) assert.ok(w < e && s < n && w > -125 && e < -66 && s > 24 && n < 50 && site.startsWith('https://'), name);
});
test('a closed road is on the route only if the route follows it', () => {
  const closure = (id: string, more: Partial<RoadAlert>) => alert(id, 0, 2000, { kind: 'closure', ...more });
  const on = alertsOn(new Drive(route), [closure('unknown', {}), closure('crossed', { path: [at(-500, 2000), at(0, 2000), at(500, 2000)] }), closure('followed', { path: [at(0, 1500), at(0, 2000), at(0, 2500)] })]);
  assert.deepEqual(on.map((f) => [f.alert.id, Math.round(f.along / 10) * 10]), [['followed', 1500]]);
});
test('shows once what two sources tell, and asks a local one again for another area', async () => {
  const asked: number[][] = [], box: [number, number, number, number] = [-180, -90, 180, 90];
  const first: AlertSource = { name: 'A', site: '', box, read: async () => [alert('1', 0, 0, { where: 'Main St', since: undefined }), alert('1', 0, 0)] };
  const second: AlertSource = { name: 'B', site: '', box, local: true, read: async (_, area) => { asked.push(area); return [alert('1', 100, 0), alert('2', 400, 0), alert('3', 100, 0, { kind: 'closure' })]; } };
  const alerts = new Alerts([first, second], () => {});
  await alerts.look([0, 0, 1, 1], 0);
  assert.deepEqual(alerts.now.map((a) => a.id), ['A 1', 'B 2', 'B 3']);
  await alerts.look([0.2, 0, 1.2, 1], 1000); await alerts.look([2, 0, 3, 1], 2000);
  assert.deepEqual(asked, [[-0.25, -0.25, 1.25, 1.25], [1.75, -0.25, 3.25, 1.25]]);
  assert.deepEqual([about({ ...alert('a', 0, 0), where: 'Main St', since: undefined }), about({ ...alert('a', 0, 0), since: 0 }, 72 * 3600_000)], ['Main St', '3 days ago']);
});
test('tells how long ago', () => assert.deepEqual([10, 16 * 60, 100 * 60].map((s) => ago(0, s * 1000)), ['just now', '16 min ago', '2 hours ago']));
