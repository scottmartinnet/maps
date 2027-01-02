import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMph, type Tags } from '../tools/graph-builder.ts';
import { Corners } from '../src/corners.ts';
import { Engine } from '../src/engine.ts';
import { AVOID, EASY, NO_PREFERENCES, PREFERENCES, type Preferences, avoiding } from '../src/preferences.ts';
import { Router } from '../src/router.ts';
import { TIMING, cruising } from '../src/timing.ts';
import { KX, KY, LAT, LON, listed, noPlaces, town } from './town.ts';

function drive(g: ReturnType<typeof town>, from: string, to: string, prefs: Partial<Preferences> = {}) {
  const router = new Router(g, { ...NO_PREFERENCES, ...prefs });
  const at = (k: string) => { const [x, y] = k.split(',').map(Number); return router.snap(LON + x * KX, LAT + y * KY)!; };
  const route = router.route(at(from), at(to));
  const names = route?.edges.map((e) => router.label(e)).filter((n, i, all) => n !== all[i - 1]);
  return { route, names, kinds: route?.steps.map((s) => s.kind) };
}

const block: [string, string[], Tags?][] = [
  ['South', ['0,0', '2,0', '4,0']], ['North', ['0,2', '2,2', '4,2']],
  ['West', ['0,0', '0,2']], ['Middle', ['2,0', '2,2']], ['East', ['4,0', '4,2']],
];

test('takes the short way and names the turns', () => {
  const { route, names, kinds } = drive(town([['South', ['0,0', '2,0', '5,0']], ['Up', ['2,0', '2,3']]]), '1,0', '2,2');
  assert.deepEqual(names, ['South', 'Up']);
  assert.deepEqual(kinds, ['start', 'left', 'arrive']);
  assert.ok(Math.abs(route!.meters - 300) < 3, `${route!.meters}`);
});

test('works both ways along one road, and not backwards on a one-way', () => {
  assert.ok(Math.abs(drive(town(block), '0.5,0', '1.5,0').route!.meters - 100) < 2);
  assert.ok(Math.abs(drive(town(block), '1.5,0', '0.5,0').route!.meters - 100) < 2);
  const oneWay = town([['South', ['0,0', '2,0', '4,0'], { oneway: 'yes' }], ...block.slice(1)]);
  assert.deepEqual(drive(oneWay, '1.5,0', '0.5,0').names, ['South', 'Middle', 'North', 'West', 'South']);
  const against = town([['South', ['4,0', '2,0', '0,0'], { oneway: '-1' }], ...block.slice(1)]);
  assert.deepEqual(drive(against, '1.5,0', '0.5,0').names, ['South', 'Middle', 'North', 'West', 'South']);
});

test('obeys no-turn, only-turn and multi-road restrictions', () => {
  assert.deepEqual(drive(town(block), '1,0', '2,1.5').names, ['South', 'Middle']);
  const no = drive(town(block, {}, [['no_left_turn', 'South', '2,0', 'Middle']]), '1,0', '2,1.5').names!;
  assert.notDeepEqual(no, ['South', 'Middle']);
  const only = drive(town(block, {}, [['only_straight_on', 'South', '2,0', 'South']]), '1,0', '2,1.5').names!;
  assert.notDeepEqual(only, ['South', 'Middle']);
  const chain = drive(town(block, {}, [['no_u_turn', 'South', 'Middle', 'North']]), '1,0', '1,2').names!;
  assert.notDeepEqual(chain, ['South', 'Middle', 'North']);
});

test('a highway is one road for as long as it keeps its number', () => {
  const primary = (ref?: string): Tags => ({ highway: 'primary', ...(ref ? { ref } : {}) });
  // 6 km each, straight on. The named parts and the shared one are all Highway 71, and then it goes on as another.
  const g = town([
    ['Side', ['0,-2', '0,0'], { highway: 'primary' }], ['State Highway 71 East', ['0,0', '60,0'], primary('TX 71')], ['Bastrop Highway', ['60,0', '120,0'], primary('TX 71')],
    ['Old Road', ['120,0', '180,0'], primary('TX 21;TX 71')], ['Last Road', ['180,0', '240,0'], primary('TX 21')],
  ]);
  const { route } = drive(g, '0,-1', '239,0');
  assert.deepEqual(route!.steps.map((s) => s.name), ['Side', 'TX 71', 'Last Road', '']);
  assert.ok(Math.abs(route!.steps.reduce((t, s) => t + s.meters, 0) - route!.meters) < 1);
  // Names that do not last leave the road the name it has on its signs.
  const short = town([['Side', ['0,-2', '0,0'], { highway: 'primary' }], ['Newport Road', ['0,0', '60,0'], primary('PA 772')], ['East Main Street', ['60,0', '80,0'], primary('PA 772')]]);
  assert.deepEqual(drive(short, '0,-1', '79,0').route!.steps.map((s) => s.name), ['Side', 'Newport Road', '']);
});

test('turns around only at dead ends', () => {
  const g = town([['Main', ['0,0', '2,0', '4,0'], { oneway: 'yes' }], ['Stub', ['2,0', '2,2']]]);
  assert.equal(drive(g, '3,0', '1,0').route, null);
  assert.deepEqual(drive(g, '1,0', '3,0').names, ['Main']);
});

const busy: [string, string[], Tags?][] = [
  // Side starts south of Main, a busy road. The light is one block east.
  ['Main', ['0,0', '2,0', '4,0', '6,0'], { highway: 'primary', maxspeed: '40 mph' }],
  ['Side', ['4,-2', '4,0']], ['Back', ['4,-2', '6,-2']], ['Lit', ['6,-2', '6,0']], ['Far', ['6,0', '6,2']], ['Mid', ['4,0', '4,2']],
];

test('goes to the light to avoid an unprotected left, only when asked', () => {
  const g = town(busy, { '6,0': { highway: 'traffic_signals' } });
  assert.deepEqual(drive(g, '4,-1', '1,0').names, ['Side', 'Main']);
  const careful = drive(g, '4,-1', '1,0', { unprotectedLeft: 180, uTurn: 300 });
  assert.deepEqual(careful.names, ['Side', 'Back', 'Lit', 'Main']);
  assert.equal(careful.route!.penaltySeconds, 0);
});

test('charges a left with no light once, a right never, and keeps it out of the driving time', () => {
  const g = town(busy.slice(0, 2));
  const left = drive(g, '4,-1', '1,0', { unprotectedLeft: 180, uTurn: 300 }).route!;
  assert.deepEqual(left.penalties.map((p) => [p.reason, p.onto]), [['unprotectedLeft', 'Main']]);
  assert.equal(left.penaltySeconds, 180);
  assert.equal(left.seconds, drive(g, '4,-1', '1,0').route!.seconds);
  assert.equal(drive(g, '4,-1', '5,0', { unprotectedLeft: 180, uTurn: 300 }).route!.penaltySeconds, 0);
});

test('waits once at a light made of several nodes', () => {
  // A divided road: two one-way carriageways 20 m apart, each with its own signal.
  const divided: [string, string[], Tags?][] = [
    ['Wide', ['0,0', '2,0', '4,0'], { oneway: 'yes', highway: 'primary' }],
    ['Wide', ['4,0.2', '2,0.2', '0,0.2'], { oneway: 'yes', highway: 'primary' }],
    ['Cross', ['2,-2', '2,0', '2,0.2', '2,2']],
  ];
  const lit = { highway: 'traffic_signals' };
  const none = drive(town(divided), '2,-1', '2,1').route!, both = drive(town(divided, { '2,0': lit, '2,0.2': lit }), '2,-1', '2,1').route!;
  assert.ok(both.steps.length === 2);
  assert.ok(both.seconds - none.seconds < 14, `${both.seconds} ${none.seconds}`);
});

test('a bend with no other road is not a turn', () => {
  const { kinds, route } = drive(town([['Bend', ['0,0', '2,0', '2,2']]]), '1,0', '2,1', { turn: 20 });
  assert.deepEqual(kinds, ['start', 'arrive']);
  assert.equal(route!.penaltySeconds, 0);
});

test('reads speed limits', () => {
  assert.equal(parseMph('35 mph'), 35);
  assert.equal(parseMph('50'), 31);
  assert.equal(parseMph('signals'), null);
  assert.throws(() => new Router(town(block), { ...NO_PREFERENCES, turn: -1 }));
});

test('takes traffic to move a little over low limits and under very high ones', () => {
  assert.deepEqual([25, 30, 40, 55, 75, 85].map((v) => Math.round(cruising(v, false))), [25, 30, 43, 59, 67, 71]);
  assert.deepEqual([55, 65, 70, 80, 85].map((v) => Math.round(cruising(v, true))), [60, 69, 71, 75, 77]);
  // A higher limit is never slower.
  for (let v = 4; v <= 90; v++) for (const freeway of [true, false]) assert.ok(cruising(v, freeway) > cruising(v - 1, freeway));
});
test('takes a limit that is not posted from similar roads nearby', () => {
  // Country highways far apart, enough of them posted at 70. The unposted one is as quick, and a street is not.
  const far = Array.from({ length: 12 }, (_, i): [string, string[], Tags] => [`Posted ${i}`, [`0,${i * 40}`, `200,${i * 40}`], { highway: 'primary', maxspeed: '70 mph' }]);
  const line = Array.from({ length: 12 }, (_, i): [string, string[]] => [`Link ${i}`, [`0,${i * 40}`, `0,${(i + 1) * 40}`]]);
  const g = town([...far, ...line, ['Bare', ['0,480', '200,480'], { highway: 'primary' }]]);
  const limits = new Map<string, number>();
  for (const key of g.files[0].tileKeys()) for (const i of [0, 1, 2]) { const l = g.files[0].tile(key).layer(i); for (let k = 0; l && k < l.roads; k++) limits.set(g.label({ l, i: k })[0], l.mph[k]); }
  assert.equal(limits.get('Bare'), 70);
  assert.equal(limits.get('Link 0'), 25);
});
test('names a turnaround once', () => {
  const g = town([
    ['Out', ['0,0', '2,0', '4,0'], { oneway: 'yes', highway: 'secondary' }], ['Home', ['4,1', '2,1', '0,1'], { oneway: 'yes', highway: 'secondary' }],
    ['', ['2,0', '2.4,0.3', '2.4,0.7', '2,1'], { oneway: 'yes', highway: 'secondary_link' }],
  ]);
  assert.deepEqual(drive(g, '1,0', '1,1').kinds, ['start', 'turnaround', 'arrive']);
});

test('a forced turn onto a one-way road is still a turn', () => {
  const g = town([['Side', ['2,-2', '2,0']], ['Front', ['0,0', '2,0', '4,0'], { oneway: 'yes', highway: 'secondary' }]]);
  const { route, kinds } = drive(g, '2,-1', '3,0', { turn: 20 });
  assert.deepEqual(kinds, ['start', 'right', 'arrive']);
  assert.equal(route!.penaltySeconds, 20);
});

test('uses private roads and parking lots only to reach something in them', () => {
  // The lot is a short cut from South to North.
  const g = (tags: Tags) => town([['South', ['0,0', '1,0', '4,0']], ['North', ['0,2', '1,2', '4,2']], ['East', ['4,0', '4,2']], ['Lot', ['1,0', '1,1', '1,2'], tags]]);
  for (const tags of [{ access: 'private' }, { highway: 'service', service: 'parking_aisle' }] as Tags[]) {
    assert.deepEqual(drive(g(tags), '0.5,0', '0.5,2').names, ['South', 'East', 'North']);
    assert.deepEqual(drive(g(tags), '0.5,0', '1,1.5').names, ['South', 'Lot']);
    assert.deepEqual(drive(g(tags), '1,0.5', '0.5,2').names, ['Lot', 'North']);
  }
  assert.equal(drive(g({ highway: 'service' }), '0.5,0', '1,1.5', { cutThrough: 100 }).route!.penaltySeconds, 0);
  assert.deepEqual(drive(g({ highway: 'service' }), '0.5,0', '0.5,2', { cutThrough: 600 }).names, ['South', 'East', 'North']);
});

test('takes the steps in a parking lot together, and arrives on entering one', () => {
  const lane = { highway: 'service', name: '' }, g = town([['Row', ['-3,2', '-3,1', '-1,1'], lane], ['Exit', ['-1,1', '-1,0'], lane], ['Main', ['-5,0', '-1,0', '4,0', '8,0']], ['In', ['4,0', '4,1'], lane], ['Aisle', ['4,1', '6,1'], lane]]);
  for (const way of [1, -1]) {
    const { route } = drive(g, way > 0 ? '-3,1.8' : '5.5,1', way > 0 ? '5.5,1' : '-3,1.8'), r = route!, [start, onto, into, end] = r.steps;
    assert.equal(r.steps.length, 4);
    assert.deepEqual([start.kind, start.toward, start.way, onto.kind, onto.name], ['start', 'Main', way > 0 ? 'southeast' : 'southwest', way > 0 ? 'left' : 'right', 'Main']);
    assert.deepEqual([into.kind, into.into, into.at, end.kind], [way > 0 ? 'left' : 'right', true, r.enters[0], 'arrive']);
    assert.ok(Math.abs(r.steps.reduce((t, s) => t + s.meters, 0) - r.meters) < 1 && Math.abs(r.steps.reduce((t, s) => t + s.seconds, 0) - r.seconds) < 0.01);
    assert.equal(r.clock.length, r.points.length);
    assert.ok(r.clock.every((t, i) => i === 0 || t >= r.clock[i - 1]) && Math.abs(r.clock.at(-1)! - r.seconds) < 0.01);
  }
  // Straight on out of the lot, and a place on the street.
  const on = town([['Lane', ['0,0', '1,0'], lane], ['Main', ['1,0', '5,0']], ['Side', ['1,0', '1,2']]]), { route } = drive(on, '0.2,0', '4,0');
  assert.deepEqual([route!.steps.map((s) => s.kind), route!.steps[1].name, route!.enters], [['start', 'straight', 'arrive'], 'Main', [null]]);
});

test('waits less at a second light right after the first', () => {
  const lit = { highway: 'traffic_signals' };
  const at = (second: string) => drive(town([
    ['Main', ['0,0', '2,0', '3,0', '6,0', '9,0'], { oneway: 'yes' }], ['A', ['2,0', '2,2']], ['B', ['3,0', '3,2']], ['C', ['6,0', '6,2']],
  ], { '2,0': lit, [second]: lit }), '1,0', '8,0').route!.seconds;
  assert.ok(Math.abs(at('6,0') - at('3,0') - TIMING.lightStraight * (1 - TIMING.linkedShare)) < 0.1);
});

test('goes through a private road when there is no other way', () => {
  const g = town([['In', ['0,0', '2,0']], ['Gate', ['2,0', '4,0'], { access: 'private' }], ['Beyond', ['4,0', '6,0']]]);
  assert.deepEqual(drive(g, '1,0', '5,0').names, ['In', 'Gate', 'Beyond']);
});

test('a left off a busy road is not penalized', () => {
  const g = town(busy.slice(0, 2));
  assert.equal(drive(g, '1,0', '4,-1', { unprotectedLeft: 180, uTurn: 300 }).route!.penaltySeconds, 0);
  assert.equal(drive(g, '5,0', '4,-1', { unprotectedLeft: 180, uTurn: 300 }).route!.penaltySeconds, 0);
});

test('offers an alternative only when it is really different', () => {
  const find = (g: ReturnType<typeof town>) => {
    const router = new Router(g, NO_PREFERENCES), at = (x: number, y: number) => router.snap(LON + x * KX, LAT + y * KY)!;
    const first = router.route(at(0.5, 0), at(3.5, 2))!;
    return { first, other: router.alternative(at(0.5, 0), at(3.5, 2), [first]) };
  };
  const { first, other } = find(town(block));
  assert.ok(other && other.edges.join() !== first.edges.join());
  assert.ok(other.seconds >= first.seconds);
  assert.equal(find(town([['South', ['0,0', '4,0']], ['East', ['4,0', '4,2']], ['North', ['4,2', '3,2']]])).other, null);
});

test('a street spelled two ways is still one street', () => {
  const g = town([['King Jr Boulevard', ['0,0', '2,0']], ['King Junior Blvd', ['2,0', '4,0']], ['Side', ['2,0', '2,2']]]);
  assert.deepEqual(drive(g, '1,0', '3,0').kinds, ['start', 'arrive']);
});

test('takes a toll road to avoid only when nothing else gets there', () => {
  const toll = { toll: 'yes', highway: 'motorway' };
  const free = town([['South', ['0,0', '1,0', '9,0'], toll], ['Up', ['1,0', '1,9']], ['Top', ['1,9', '8,9']], ['Down', ['8,9', '8,0']], ['End', ['8,0', '9,0']]]);
  assert.ok(drive(free, '1,2', '8,2').names!.includes('South'));
  assert.ok(!drive(free, '1,2', '8,2', avoiding(AVOID, NO_PREFERENCES)).names!.includes('South'));
  const only = drive(town([['In', ['0,0', '2,0']], ['Pike', ['2,0', '6,0'], { toll: 'yes' }], ['Out', ['6,0', '8,0']]]), '1,0', '7,0', avoiding(AVOID, PREFERENCES));
  assert.deepEqual(only.names, ['In', 'Pike', 'Out']);
  assert.deepEqual(only.route!.penalties.map((p) => p.reason), ['tollRoad']);
});

test('charges for getting onto a freeway once', () => {
  const g = town([['In', ['0,0', '2,0']], ['Ramp', ['2,0', '3,0'], { highway: 'motorway_link' }], ['I 1', ['3,0', '5,0', '7,0'], { highway: 'motorway' }], ['Off', ['7,0', '9,0']]]);
  assert.deepEqual(drive(g, '1,0', '8,0', { highway: 100 }).route!.penalties.map((p) => p.reason), ['highway']);
});

test('goes through several stops in order', () => {
  const engine = new Engine(town(block), noPlaces());
  const at = (title: string, x: number, y: number) => ({ title, detail: '', lon: LON + x * KX, lat: LAT + y * KY });
  const stops = [at('A', 1, 0), at('B', 4, 1), at('C', 1, 2)];
  const [{ route }, ...rest] = engine.routes(stops, AVOID);
  for (const other of rest) assert.ok(other.route.seconds >= route.seconds && other.route.points.length > 0);
  assert.deepEqual(route.steps.filter((s) => s.kind === 'arrive').map((s) => s.name), ['B', 'C']);
  assert.ok(Math.abs(route.meters - 800) < 8, `${route.meters}`);
  assert.ok(Math.abs(route.steps.reduce((n, s) => n + s.seconds, 0) - route.seconds) < 0.01);
});

test('finds the closest road, also from far away, and by its name', () => {
  const g = town([['Long', ['0,0', '40,0']], ['Side', ['0,0', '0,1']], ['Fast', ['5,2', '9,2'], { highway: 'motorway', oneway: 'yes' }], ['Ramp', ['9,2', '9,0']]]);
  const router = new Router(g, NO_PREFERENCES), at = (x: number, y: number, street?: string) => router.snap(LON + x * KX, LAT + y * KY, street)!;
  const name = (s: { edge: number }) => router.label(s.edge);
  assert.equal(name(at(20, 0.5)), 'Long');
  assert.ok(Math.abs(at(20, 0.5).meters - 50) < 1);
  assert.equal(name(at(7, 1.9)), 'Long'); // never a freeway
  assert.equal(name(at(35, 45)), 'Long');
  assert.equal(name(at(0.9, 0.2)), 'Long');
  assert.equal(name(at(0.9, 0.2, 'Side')), 'Side');
});

test('a point the route was dragged through is not a stop, and not turned around at', () => {
  const engine = new Engine(town(block), noPlaces());
  const at = (title: string, x: number, y: number, via?: boolean) => ({ title, detail: '', lon: LON + x * KX, lat: LAT + y * KY, via });
  const direct = engine.routes([at('A', 1, 0), at('B', 3, 0)], AVOID)[0].route;
  const [{ route }] = engine.routes([at('A', 1, 0), at('', 3, 2, true), at('B', 3, 0)], AVOID);
  assert.ok(direct.meters < 210 && route.meters > 700);
  assert.deepEqual(route.steps.map((s) => s.kind).filter((k) => ['start', 'arrive', 'u-turn'].includes(k)), ['start', 'arrive']);
  assert.ok(Math.abs(route.steps.reduce((n, s) => n + s.meters, 0) - route.meters) < 0.01);
  assert.equal(route.legEnds!.length, 2);
});

test('finds street corners by part of their names', () => {
  const corners = new Corners(town([['South Lamar Boulevard', ['0,0', '2,0', '4,0']], ['West 5th Street', ['2,0', '2,2']], ['West 51st Street', ['4,0', '4,2']], ['North Interstate 35 Service Road', ['0,0', '0,2']]]));
  const titles = (q: string) => corners.find(q, { lon: LON, lat: LAT }, 5).map((c) => c.title);
  assert.deepEqual(titles('lamar and 5th'), ['South Lamar Boulevard & West 5th Street']);
  assert.deepEqual(titles('w 51st & s lam'), ['West 51st Street & South Lamar Boulevard']);
  assert.deepEqual(titles('i-35 at lamar blvd'), ['North Interstate 35 Service Road & South Lamar Boulevard']);
  assert.deepEqual(titles('5th and 51st'), []);
  assert.deepEqual(titles('lamar and lamar'), []);
  assert.deepEqual(titles('lamar'), []);
});
test('finds where one street passes over another', () => {
  const corners = new Corners(town([['Mopac', ['0,1', '4,1'], { highway: 'motorway' }], ['45th Street', ['2,0', '2,2']]]));
  const [c, ...rest] = corners.find('mopac & 45th', { lon: LON, lat: LAT }, 5);
  assert.equal(c.title, 'Mopac & 45th Street');
  assert.equal(rest.length, 0);
});

test('reads exits and lanes off the signs', () => {
  const g = town([
    ['I 1', ['0,0', '4,0'], { highway: 'motorway', 'turn:lanes': 'through|through|through;slight_right' }], ['I 1', ['4,0', '9,0'], { highway: 'motorway' }],
    ['', ['4,0', '5,-1'], { highway: 'motorway_link', 'destination:street': 'Oak Street;Elm Street' }], ['Oak Street', ['5,-1', '8,-1'], { highway: 'primary' }], ['In', ['0,-1', '0,0']],
  ], { '4,0': { highway: 'motorway_junction', ref: '12A' } });
  const step = drive(g, '0,-0.5', '7,-1').route!.steps.find((s) => s.kind === 'exit')!;
  assert.deepEqual([step.exit, step.toward, step.name], ['12A', 'Oak Street / Elm Street', 'Oak Street']);
  assert.deepEqual(step.lanes!.map((l) => l.use), [false, false, true]);
});
test('marks the lanes for turning around, and for the way out of a roundabout', () => {
  const back = (lanes: string) => {
    const wide = { oneway: 'yes', highway: 'secondary' }, g = town([
      ['Out', ['0,0', '2,0'], { ...wide, 'turn:lanes': lanes }], ['Out', ['2,0', '4,0'], wide], ['Home', ['4,1', '2,1', '0,1'], wide],
      ['', ['2,0', '2.4,0.3', '2.4,0.7', '2,1'], { oneway: 'yes', highway: 'secondary_link' }],
    ]);
    return drive(g, '1,0', '1,1').route!.steps.find((s) => s.kind === 'turnaround')!.lanes?.map((l) => l.use);
  };
  assert.deepEqual(back('reverse|left|through|right'), [true, false, false, false]);
  assert.deepEqual(back('reverse;through|through|right'), [true, false, false]);
  assert.deepEqual(back('left|through|through'), [true, false, false]);
  assert.equal(back('through|through|right'), undefined);

  const ring = town([
    ['In', ['0,0', '1.7,0'], { oneway: 'yes', 'turn:lanes': 'left|through|right' }], ['', ['1.7,0', '2,-0.3', '2.3,0', '2,0.3', '1.7,0'], { junction: 'roundabout', oneway: 'yes' }],
    ['South', ['2,-0.3', '2,-2']], ['East', ['2.3,0', '4,0']], ['North', ['2,0.3', '2,2']],
  ]);
  const round = (to: string) => drive(ring, '1,0', to).route!.steps.find((s) => s.kind === 'roundabout')!.lanes!.map((l) => l.use);
  assert.deepEqual([round('2,1.5'), round('3.5,0'), round('2,-1.5')], [[true, false, false], [false, true, false], [false, false, true]]);
});
test('says which side to keep to where a freeway splits, and which deck that is', () => {
  const fast = { highway: 'motorway', oneway: 'yes', ref: 'I 1' };
  const fork = (upper: Tags, lower: Tags, to = '40,0') => {
    const g = town([['In', ['0,-2', '0,0']], ['', ['0,0', '2,0'], { highway: 'motorway_link', oneway: 'yes' }], ['', ['2,0', '6,0'], { ...fast, 'turn:lanes': 'slight_left|slight_left|slight_right' }],
      ['', ['6,0', '7,0.1', '39,0.1'], { ...fast, ...upper }], ['', ['6,0', '7,-0.1', '39,-0.1'], { ...fast, ...lower }],
      ['', ['39,0.1', '40,1'], { highway: 'motorway_link', oneway: 'yes' }], ['', ['39,-0.1', '40,-1'], { highway: 'motorway_link', oneway: 'yes' }], ['Up', ['40,1', '42,1']], ['Down', ['40,-1', '42,-1']]]);
    return drive(g, '0,-1', to).route!.steps.find((s) => s.kind.startsWith('keep'));
  };
  const [up, down] = ['41,1', '41,-1'];
  assert.deepEqual([fork({}, {}, up)?.kind, fork({}, {}, down)?.kind, fork({}, {}, up)?.deck], ['keep left', 'keep right', undefined]);
  assert.deepEqual(fork({}, {}, up)!.lanes!.map((l) => l.use), [true, true, false]);
  assert.deepEqual([fork({ bridge: 'yes' }, {}, up)?.deck, fork({ bridge: 'yes' }, {}, down)?.deck], ['upper', 'lower']);
  const signed = fork({}, { destination: 'Lower Level;Laredo', 'destination:ref': 'I 1 South' }, down)!;
  assert.deepEqual([signed.deck, signed.toward], ['lower', 'I 1 South / Laredo']);
  // Toll lanes that leave it are no fork to someone who stays.
  assert.equal(fork({ toll: 'yes' }, {}, down), undefined);
});
test('says how much sooner one side of a split freeway gets to where both come together', () => {
  const fast = { highway: 'motorway', oneway: 'yes', ref: 'I 1', maxspeed: '60 mph' }, link = { highway: 'motorway_link', oneway: 'yes' };
  const keep = (other: Tags, to = '58,-1', rejoins = true) => {
    const g = town([['In', ['0,-2', '0,0']], ['', ['0,0', '2,0'], link], ['', ['2,0', '6,0'], fast],
      ['', ['6,0', '7,0.1', '39,0.1', rejoins ? '40,0' : '40,3'], { ...fast, ...other }], ['', ['6,0', '7,-0.1', '39,-0.1'], fast], ['', ['39,-0.1', '40,0'], fast],
      ['', ['40,0', '50,0', '56,0'], fast], ['', ['50,0', '51,-1'], link], ['Out', ['51,-1', '60,-1']], ['', ['39,-0.1', '40,-1'], link], ['Early', ['40,-1', '42,-1']]]);
    return drive(g, '0,-1', to).route!.steps.find((s) => s.kind.startsWith('keep'))!;
  };
  const slow = { maxspeed: '20 mph' }, there = (mph: number) => 3400 / (cruising(mph, true) * 0.44704 * TIMING.speedFactor[0]);
  assert.equal(keep(slow).kind, 'keep right');
  assert.ok(Math.abs(keep(slow).saves! - (there(20) - there(60))) < 5, `${keep(slow).saves}`);
  // Not if the other side never comes back, comes back only after this route has left, or is another highway.
  assert.deepEqual([keep(slow, '58,-1', false).saves, keep(slow, '41,-1').saves, keep({ ...slow, ref: 'I 2' }).saves], [undefined, undefined, undefined]);
});
test('sets off the way the car is already going', () => {
  const g = town([['Main', ['0,0', '2,0', '4,0']], ['Side', ['4,0', '4,2', '0,2', '0,0']]]);
  const engine = new Engine(g, noPlaces());
  const at = (x: number, y: number, more = {}) => ({ title: '', detail: '', lon: LON + x * KX, lat: LAT + y * KY, ...more });
  const first = (heading: number) => { const [a, b] = engine.routes([at(1, 0, { heading }), at(0, 0.5)], AVOID)[0].route.points; return Math.sign(b[0] - a[0]); };
  assert.deepEqual([first(270), first(90)], [-1, 1]);
});
test('says to turn where a slip lane begins', () => {
  const g = town([['Frontage', ['0,0', '4,0', '8,0']], ['', ['4,0', '4.7,-0.2', '5,-1'], { highway: 'primary_link' }], ['Valley Road', ['5,3', '5,-1', '5,-6'], { highway: 'primary' }]]);
  const { route, kinds } = drive(g, '1,0', '5,-5');
  assert.deepEqual(kinds, ['start', 'right', 'arrive']);
  assert.equal(route!.steps[1].name, 'Valley Road');
});
test('stays off roads that need a permit, even to leave from beside one', () => {
  const g = town([['Street', ['0,0', '4,0']], ['Grounds', ['2,0', '2,1'], { highway: 'service', motor_vehicle: 'permit' }]]);
  assert.deepEqual(drive(g, '2,1', '4,0').names, ['Street']);
});
test('stays off a campus road that is only open by courtesy, unless the trip is there', () => {
  const g = town([['Public', ['0,0', '0,3', '4,3', '4,0']], ['Campus', ['0,0', '4,0'], { highway: 'tertiary', motor_vehicle: 'permissive', maxspeed: '15 mph' }], ['West', ['-2,0', '0,0']], ['East', ['4,0', '6,0']]]);
  assert.deepEqual(drive(g, '-1,0', '5,0', PREFERENCES).names, ['West', 'Public', 'East']);
  assert.deepEqual(drive(g, '-1,0', '2,0', PREFERENCES).names, ['West', 'Campus']);
});

test('goes to the entrance of a place, or else to its front rather than the lane behind it', () => {
  const lane = { highway: 'service', name: '' }, aisle = { ...lane, service: 'parking_aisle' };
  // A store between a lane along its lot in the north, with aisles, and one behind it in the south that is closer.
  const g = town([['Main', ['0,0', '0,1', '0,2', '0,4']], ['Front', ['0,2', '1,2', '2,2', '3,2'], lane], ['Aisle', ['1,2', '1,3'], aisle], ['Aisle 2', ['2,2', '2,3'], aisle], ['Behind', ['0,1', '3,1'], lane]]);
  const store = { address: '', area: '', city: '', aliases: '', operator: '', fame: 0, brand: 0, kind: 'Shop', also: '', phone: '', website: '', hours: '', lon: LON + 1.5 * KX };
  const engine = new Engine(g, listed([], [
    { ...store, name: 'Store', lat: LAT + 1.45 * KY }, { ...store, name: 'Hall', lat: LAT + 1.8 * KY, door: [LON + 1.5 * KX, LAT + 1.1 * KY], outline: undefined }, { ...store, name: 'Deep', lat: LAT + 1.2 * KY },
  ]));
  const end = (title: string, y: number) => {
    const { route } = engine.routes([{ title: 'Point', detail: '', lon: LON, lat: LAT }, { title, detail: '', lon: store.lon, lat: LAT + y * KY }], AVOID)[0];
    return Math.round((route.points.at(-1)![1] - LAT) / KY * 10) / 10;
  };
  assert.equal(end('Store', 1.45), 2);
  assert.equal(end('Point on the map', 1.45), 1);
  assert.equal(end('Hall', 1.8), 1);
  assert.equal(end('Deep', 1.2), 1); // much closer to the lane behind
});

test('notes lights and stop signs on the way, and counts the exits of a roundabout', () => {
  const ring = { junction: 'roundabout', name: '' };
  const g = town([['A', ['0,0', '1,0', '2,0', '3,0']], ['S', ['1,0', '1,1']], ['T', ['2,0', '2,1']], ['Ring', ['3,0', '3.2,-0.2', '3.4,0', '3.2,0.2', '3,0'], ring], ['South', ['3.2,-0.2', '3.2,-2']], ['East', ['3.4,0', '6,0']], ['North', ['3.2,0.2', '3.2,2']]],
    { '1,0': { highway: 'traffic_signals' } });
  const router = new Router(g, NO_PREFERENCES), at = (x: number, y: number) => router.snap(LON + x * KX, LAT + y * KY)!;
  const r = router.route(at(0.2, 0), at(3.2, 1.5))!;
  assert.deepEqual(r.halts.map((h) => h.light), [true]);
  assert.equal(r.steps.find((s) => s.kind === 'roundabout')?.nth, 3);
});

test('tells which way a roundabout is left', () => {
  const g = town([['West', ['0,0', '2.8,0']], ['Ring', ['2.8,0', '2.86,-0.14', '3,-0.2', '3.14,-0.14', '3.2,0', '3.14,0.14', '3,0.2', '2.86,0.14', '2.8,0'], { junction: 'roundabout' }],
    ['South', ['3,-0.2', '3,-2']], ['East', ['3.2,0', '6,0']], ['North', ['3,0.2', '3,2']], ['Back', ['2.86,0.14', '1,1.4']], ['Near', ['2.86,-0.14', '1,-1.4']]]);
  const turn = (to: string) => drive(g, '1,0', to).route!.steps.find((s) => s.kind === 'roundabout')!.turn!;
  const near = (to: string, angle: number) => assert.ok(Math.abs(turn(to) - angle) < 12, `${to}: ${turn(to)}`);
  near('3,-1.5', 90);
  near('5,0', 0);
  near('3,1.5', -90);
  near('1.5,1.06', -146);
  near('1.5,-1.06', 146);
});

test('expects stop signs that nobody has mapped, but not on main roads, where one is known, or at a light', () => {
  const seconds = (mine: string, cross: string, signs = {}) =>
    drive(town([['Way', ['0,0', '2,0', '4,0'], { highway: mine, maxspeed: '30 mph' }], ['Cross', ['2,-2', '2,0', '2,2'], { highway: cross }]], signs), '1,0', '3,0').route!.seconds;
  // A sign on the cross street tells that this one goes on.
  const known = { '2,-0.2': { highway: 'stop' } };
  const stopped = (mine: string, cross: string) => {
    const g = (signs: Record<string, Tags>) => town([['Way', ['0,0', '2,0', '4,0'], { highway: mine, maxspeed: '30 mph' }], ['Cross', ['2,-2', '2,-0.2', '2,0', '2,2'], { highway: cross }]], signs);
    return drive(g({}), '1,0', '3,0').route!.seconds - drive(g(known), '1,0', '3,0').route!.seconds;
  };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.1, `${a}, not ${b}`);
  near(stopped('tertiary', 'residential'), 0.25 * TIMING.stopSign);
  near(stopped('tertiary', 'tertiary'), 0.77 * TIMING.stopSign);
  near(stopped('primary', 'residential'), 0);
  near(seconds('tertiary', 'residential', { '2,0': { highway: 'traffic_signals' } }) - seconds('tertiary', 'residential'), TIMING.lightStraight - 0.25 * TIMING.stopSign);
});

test('a marked crosswalk before a junction usually goes with a stop sign, on the way it leads over', () => {
  const seconds = (signs: Record<string, Tags>, mine = 'tertiary') => drive(town([['Way', ['0,0', '1.8,0', '2,0', '2.2,0', '4,0'], { highway: mine, maxspeed: '30 mph' }], ['Cross', ['2,-2', '2,-0.2', '2,0', '2,2'], { highway: 'residential' }]], signs), '1,0', '3,0').route!.seconds;
  const marked = { highway: 'crossing', crossing: 'marked' }, more = (at: string, tags: Tags) => (seconds({ [at]: tags }) - seconds({})) / TIMING.stopSign;
  assert.ok(Math.abs(more('1.8,0', marked) - 0.45) < 0.01, `${more('1.8,0', marked)}`);
  // Behind the junction, over the other street, without paint, or with a light of its own, it says nothing.
  for (const [at, tags] of [['2.2,0', marked], ['2,-0.2', marked], ['1.8,0', { highway: 'crossing', crossing: 'unmarked' }], ['1.8,0', { highway: 'crossing', crossing: 'traffic_signals' }]] as const) assert.ok(Math.abs(more(at, tags)) < 0.01, `${at} ${more(at, tags)}`);
  assert.equal(seconds({ '1.8,0': marked }, 'primary'), seconds({}, 'primary'));
});

test('drives easily: around by the light rather than left across traffic, and big roads are fine', () => {
  const g = town(busy, { '6,0': { highway: 'traffic_signals' } });
  // Also off a busy road, which the usual preferences do not mind.
  const easy = drive(g, '4,-1', '1,0', EASY);
  assert.deepEqual(easy.names, ['Side', 'Back', 'Lit', 'Main']);
  assert.ok(easy.route!.penalties.every((p) => p.reason !== 'openLeft'));
  // A quiet street next to a primary road is no reason to turn, but a freeway is.
  const beside = town([['Main', ['0,0', '4,0', '150,0', '154,0'], { highway: 'primary', maxspeed: '45 mph' }], ['In', ['4,0', '4,-2']], ['Quiet', ['4,-2', '150,-2']], ['Out', ['150,-2', '150,0']]]);
  assert.deepEqual(drive(beside, '1,0', '153,0', PREFERENCES).names, ['Main']);
  assert.deepEqual(drive(beside, '1,0', '153,0', EASY).names, ['Main']);
});
test('lets a left onto a quiet street be', () => {
  const easy = drive(town(block), '1,0', '2,1.5', EASY).route!;
  assert.deepEqual(easy.penalties.map((p) => p.reason), ['turn']);
});

test('counts a sharp bend as a turn when driving easily', () => {
  // Zigzag is a little shorter, but it bends four times. Neither has a junction on the way.
  const g = town([['Start', ['-2,0', '0,0']], ['Zigzag', ['0,0', '3,0', '3,2', '6,2', '6,0', '9,0']], ['Around', ['0,0', '0,-3', '9,-3', '9,0']], ['End', ['9,0', '11,0']]]);
  assert.deepEqual(drive(g, '-1,0', '10,0', PREFERENCES).names, ['Start', 'Zigzag', 'End']);
  const bent = town([['Curve', ['0,0', '2,0', '2,2', '2,4']], ['Side', ['2,2', '4,2']]]);
  assert.deepEqual(drive(bent, '0.5,0', '2,3.5', EASY).route!.penalties.map((p) => p.reason), ['bend']);
  assert.deepEqual(drive(bent, '0.5,0', '2,3.5', PREFERENCES).route!.penalties, []);
});
