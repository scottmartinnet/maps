import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { RoadClass } from '../src/graph.ts';
import { acrossOn, arrowOf, lanesOf, markingTile } from '../src/markings.ts';
import { LAT, LON, town } from './town.ts';

const n = 2 ** 16, x = Math.floor(((LON + 180) / 360) * n), y = Math.floor(((1 - Math.asinh(Math.tan((LAT * Math.PI) / 180)) / Math.PI) / 2) * n);
type Tags = Record<string, string>;
/** What is on the tiles around the middle of the town. */
function shown(streets: [string, string[], Tags?][], signs: Record<string, Tags> = {}) {
  const roads = town(streets, signs), found: Record<string, { tags: Record<string, unknown>; points: { x: number; y: number }[][] }[]> = { surface: [], edges: [], blocks: [], paint: [], arrows: [], lights: [] };
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
    const tile = new VectorTile(new PbfReader(markingTile(roads, [16, x + dx, y + dy])));
    for (const [name, l] of Object.entries(tile.layers)) for (let i = 0; i < l.length; i++) {
      const f = l.feature(i);
      found[name].push({ tags: f.properties, points: f.loadGeometry().map((line) => line.map((p) => ({ x: p.x + dx * 8192, y: p.y + dy * 8192 }))) });
    }
  }
  return found;
}
const facts = (lanes: string, more: Tags = {}) => ({ facts: { lanes, ...more } });

test('lanes are told apart by direction', () => {
  assert.deepEqual(lanesOf(RoadClass.motorway, facts('3'), undefined), { back: 0, mid: 0, on: 3 });
  assert.deepEqual(lanesOf(RoadClass.secondary, facts('2'), facts('3')), { back: 3, mid: 0, on: 2 });
  assert.deepEqual(lanesOf(RoadClass.secondary, facts('2', { 'lanes:both_ways': '1' }), facts('2', { 'lanes:both_ways': '1' })), { back: 2, mid: 1, on: 2 });
  // Where only the total is known.
  assert.deepEqual(lanesOf(RoadClass.tertiary, facts('2'), facts('2')), { back: 1, mid: 0, on: 1 });
  assert.deepEqual(lanesOf(RoadClass.primary, facts('4'), facts('4')), { back: 2, mid: 0, on: 2 });
  assert.deepEqual(lanesOf(RoadClass.secondary, facts('5'), facts('5')), { back: 2, mid: 1, on: 2 });
  assert.equal(lanesOf(RoadClass.secondary, facts('3'), facts('3')), null);
  assert.equal(lanesOf(RoadClass.secondary, null, null), null);
});
test('arrows show the ways a lane goes', () => {
  assert.equal(arrowOf('through;slight_right'), 'right-through');
  assert.equal(arrowOf('left'), 'left');
  assert.equal(arrowOf('none'), null);
  assert.equal(arrowOf(''), null);
  assert.equal(arrowOf('merge_to_left'), null);
});
test('a street with two lanes has a yellow line, and one without known lanes nothing', () => {
  const { surface, paint } = shown([['Main', ['-1,0', '1,0'], { highway: 'tertiary', lanes: '2' }], ['Side', ['-1,1', '1,1']]]);
  assert.ok(surface.length > 0 && surface.every((f) => f.tags.level === 0));
  assert.deepEqual([...new Set(paint.map((f) => f.tags.color))], ['yellow']);
  // The line is in the middle of the road, so all of it is as far north as the road.
  const ys = paint.flatMap((f) => f.points.flat().map((p) => p.y));
  assert.ok(Math.max(...ys) - Math.min(...ys) <= 1);
});
test('a lane for turning has its arrow at the end, on the side it is on', () => {
  const { arrows, paint } = shown([['Main', ['-1,0', '0,0'], { highway: 'primary', oneway: 'yes', lanes: '3', 'turn:lanes': 'left|through|through;right' }], ['Main', ['0,0', '1,0'], { highway: 'primary', oneway: 'yes', lanes: '3' }], ['Cross', ['0,-1', '0,0', '0,1'], { highway: 'secondary', lanes: '2' }]], { '0,0': { highway: 'traffic_signals' } });
  // The road goes east, so left is north, which is up.
  const by = (icon: string) => arrows.filter((f) => f.tags.icon === icon), top = (icon: string) => by(icon)[0].points[0][0].y;
  assert.ok(top('lane-left') < top('lane-through') && top('lane-through') < top('lane-right-through'));
  assert.ok(arrows.every((f) => f.tags.turn === 90));
  // They repeat along the road, and none is on the crossing.
  assert.ok(by('lane-left').length >= 2);
  const cross = ((LON + 180) / 360 * n - x) * 8192;
  assert.ok(arrows.every((f) => f.points[0][0].x < cross - 60));
  // Next to the lane for turning, the line is not dashed.
  assert.ok(paint.some((f) => f.tags.color === 'white' && f.points.length === 1) && paint.some((f) => f.points.length > 3));
});
test('one traffic light for a crossing, and bridges apart from what is below', () => {
  const { lights, surface } = shown([['Main', ['-1,0', '0,0', '1,0'], { highway: 'primary', lanes: '4' }], ['Cross', ['0,-1', '0,0', '0,1'], { highway: 'secondary', lanes: '2' }], ['Over', ['-1,0.5', '1,0.5'], { highway: 'motorway', oneway: 'yes', lanes: '3', bridge: 'yes', layer: '2' }], ['Up', ['-1,0', '-1,0.5']], ['Down', ['1,0', '1,0.5']]], { '0,0': { highway: 'traffic_signals' } });
  assert.equal(lights.length, 1);
  assert.deepEqual([...new Set(surface.map((f) => f.tags.level))].sort(), [0, 2]);
});
test('a road gets narrower towards the next one', () => {
  const { surface } = shown([['Main', ['-1,0', '0,0'], { highway: 'primary', oneway: 'yes', lanes: '4' }], ['Main', ['0,0', '1,0'], { highway: 'primary', oneway: 'yes', lanes: '2' }]]);
  const cross = ((LON + 180) / 360 * n - x) * 8192, points = surface.flatMap((f) => f.points.flat()), wide = (from: number, to: number) => { const ys = points.filter((p) => p.x >= from && p.x <= to).map((p) => p.y); return Math.max(...ys) - Math.min(...ys); };
  assert.ok(wide(cross - 6, cross + 6) < 0.65 * wide(-9000, cross));
});
test('one lane for turning left from both directions, but two where a freeway is near', () => {
  const main: [string, string[], Tags] = ['Main', ['-1,0', '0.6,0'], { highway: 'primary', lanes: '6', 'turn:lanes:forward': 'left||', 'turn:lanes:backward': 'left||' }];
  const yellow = (streets: [string, string[], Tags?][]) => new Set(shown(streets).paint.filter((f) => f.tags.color === 'yellow').map((f) => f.points[0][0].y)).size;
  // Two lines on each side of it: whole ones, and broken ones on the inside.
  assert.equal(yellow([main]), 4);
  assert.equal(yellow([main, ['Freeway', ['0.6,0', '0.6,1'], { highway: 'motorway', oneway: 'yes' }]]), 1);
});
test('crossings are where they were mapped, and traffic stops before them', () => {
  const { blocks } = shown([['Main', ['-1,0', '-0.2,0', '0,0'], { highway: 'primary', oneway: 'yes', lanes: '3' }], ['Main', ['0,0', '1,0'], { highway: 'primary', oneway: 'yes', lanes: '3' }], ['Cross', ['0,-1', '0,0', '0,1'], { highway: 'secondary', lanes: '2' }]], { '0,0': { highway: 'traffic_signals' }, '-0.2,0': { highway: 'crossing', 'crossing:markings': 'zebra', 'crossing:way': '0' } });
  const meter = 8192 / 528, node = ((LON + 180) / 360 * n - x) * 8192, spots = blocks.map((f) => { const ps = f.points[0], xs = ps.map((p) => p.x), ys = ps.map((p) => p.y); return { at: (Math.min(...xs) + Math.max(...xs)) / 2, long: (Math.max(...xs) - Math.min(...xs)) / meter, wide: (Math.max(...ys) - Math.min(...ys)) / meter }; });
  const bars = spots.filter((s) => Math.abs(s.at - (node - 20 * meter)) < meter);
  assert.ok(bars.length >= 8 && bars.every((b) => b.long > 2.5 && b.long < 3.5 && b.wide < 1), JSON.stringify(spots));
  // One line to stop at, before the crossing, as wide as the lanes.
  const stops = spots.filter((s) => s.wide > 5 && s.at < node);
  assert.equal(stops.length, 1);
  assert.ok(stops[0].at < bars[0].at - 1.5 * meter && stops[0].at > bars[0].at - 5 * meter);
});
test('crossings are found from either end, once', () => {
  assert.deepEqual(acrossOn({ things: { 'crossing:zebra:90': [30], bump: [10] } }, { things: { 'crossing:zebra:90': [70], 'crossing:lines': [20] } }, 100), [{ look: 'zebra', at: 30 }, { look: 'hump', at: 10 }, { look: 'lines', at: 80 }]);
});
test('lanes for bikes and parked cars are beside the others', () => {
  const plain = { highway: 'tertiary', lanes: '2' }, wide = (tags: Tags) => { const ys = shown([['Main', ['-1,0', '1,0'], tags]]).surface.flatMap((f) => f.points.flat().map((p) => p.y)); return Math.max(...ys) - Math.min(...ys); };
  const meter = 8192 / 528, more = (tags: Tags) => (wide({ ...plain, ...tags }) - wide(plain)) / meter;
  assert.ok(Math.abs(more({ 'cycleway:both': 'lane' }) - 3.2) < 0.4);
  assert.ok(Math.abs(more({ 'cycleway:right': 'lane', 'cycleway:right:buffer': 'yes', 'parking:right': 'lane' }) - 4.6) < 0.4);
  assert.equal(more({ 'cycleway:both': 'no', 'parking:both': 'no' }), 0);
  const { arrows, paint } = shown([['Main', ['-1,0', '1,0'], { ...plain, 'cycleway:both': 'lane' }]]);
  assert.ok(arrows.some((f) => f.tags.icon === 'lane-bike' && f.tags.turn === 90) && arrows.some((f) => f.tags.turn === 270));
  assert.ok(paint.some((f) => f.tags.color === 'white'));
  assert.equal(shown([['Main', ['-1,0', '1,0'], { ...plain, lane_markings: 'no' }]]).paint.length, 0);
});
test('bikes in the lane of the cars take no room, and go the way of the cars', () => {
  const at = (tags: Tags) => { const made = shown([['Main', ['-1,0', '1,0'], { highway: 'tertiary', lanes: '2', ...tags }]]); return { surface: made.surface, arrows: made.arrows, shared: made.arrows.filter((f) => f.tags.icon === 'lane-shared') }; };
  const wide = ({ surface }: ReturnType<typeof at>) => { const ys = surface.flatMap((f) => f.points.flat().map((p) => p.y)); return Math.max(...ys) - Math.min(...ys); };
  const both = at({ cycleway: 'shared_lane' });
  assert.deepEqual([...new Set(both.shared.map((f) => f.tags.turn))].sort(), [270, 90]);
  assert.equal(wide(both), wide(at({})));
  assert.ok(both.arrows.every((f) => f.tags.icon !== 'lane-bike'));
  // To the right of the middle, for those who go east.
  const [east, west] = [90, 270].map((turn) => both.shared.find((f) => f.tags.turn === turn)!.points[0][0].y);
  assert.ok(east > west);
  assert.deepEqual([...new Set(at({ 'cycleway:right': 'shared_lane' }).shared.map((f) => f.tags.turn))], [90]);
  // Once on a one-way street, and also where no lines are painted.
  const one = at({ cycleway: 'shared_lane', oneway: 'yes', lanes: '1', lane_markings: 'no' }).shared;
  assert.ok(one.length > 0 && new Set(one.map((f) => f.points[0][0].y)).size === 1 && one.every((f) => f.tags.turn === 90));
});
test('the build tells lanes apart that only have a total', () => {
  const road = town([['Main', ['-1,0', '1,0'], { highway: 'secondary', lanes: '4' }], ['Side', ['-1,1', '1,1'], { highway: 'secondary', 'lanes:forward': '2', 'lanes:backward': '2', lanes: '4' }], ['Odd', ['-1,2', '1,2'], { highway: 'secondary', lanes: '3' }]]);
  const found = new Set<string>();
  for (const key of road.files[0].tileKeys()) for (const k of [0, 1, 2]) { const l = road.files[0].tile(key).layer(k); if (l) for (let i = 0; i < l.roads; i++) found.add(`${road.label({ l, i })[0]} ${road.note({ l, i })?.facts?.['lanes:own']}`); }
  assert.deepEqual([...found].sort(), ['Main 2', 'Odd 0', 'Side 2']);
});
/** Where the lines on a layer end, near the middle of the town. */
const tips = (list: { points: { x: number; y: number }[][] }[]) => list.flatMap((f) => f.points.flatMap((l) => [l[0], l[l.length - 1]]));
const mid = { x: ((LON + 180) / 360 * n - x) * 8192, y: ((1 - Math.asinh(Math.tan((LAT * Math.PI) / 180)) / Math.PI) / 2 * n - y) * 8192 };
test('where turning lanes change sides, the road goes straight on and the yellow line crosses over', () => {
  const lanes = (forward: string, backward: string, way: string) => ({ highway: 'secondary', lanes: '5', 'lanes:forward': forward, 'lanes:backward': backward, [`turn:lanes:${way}`]: 'left|through|through' });
  const { edges, paint } = shown([['Main', ['-1,0', '0,0'], lanes('3', '2', 'forward')], ['Main', ['0,0', '1,0'], lanes('2', '3', 'backward')]]);
  // Both edges are straight, so all of each is as far north.
  assert.equal(new Set(edges.flatMap((f) => f.points.flat().map((p) => Math.round(p.y / 4)))).size, 2);
  const yellow = paint.filter((f) => f.tags.color === 'yellow'), ys = yellow.flatMap((f) => f.points.flat().map((p) => p.y));
  assert.ok(Math.max(...ys) - Math.min(...ys) > 20);
  const at = tips(yellow).filter((p) => Math.abs(p.x - mid.x) < 4);
  assert.ok(at.length >= 2 && Math.max(...at.map((p) => p.y)) - Math.min(...at.map((p) => p.y)) <= 3);
});
test('the edges of a road that bends and gets wider in short pieces meet and do not fold back', () => {
  const four = { highway: 'secondary', lanes: '4' }, five = { highway: 'secondary', lanes: '5' };
  const { edges } = shown([['Main', ['-1,0', '0,0'], four], ['Main', ['0,0', '0.06,0.01'], five], ['Main', ['0.06,0.01', '0.12,0.04'], five], ['Main', ['0.12,0.04', '1,0.5'], four]]);
  for (const line of edges.flatMap((f) => f.points)) for (let i = 1; i < line.length; i++) assert.ok(line[i].x !== line[i - 1].x || line[i].y !== line[i - 1].y);
  for (const l of edges.flatMap((f) => f.points)) { const way = Math.sign(l[l.length - 1].x - l[0].x); for (let i = 1; i < l.length; i++) assert.ok((l[i].x - l[i - 1].x) * way >= 0); }
  const near = tips(edges).filter((p) => Math.abs(p.x - mid.x) < 30);
  assert.ok(near.length >= 4 && near.every((p, i) => near.some((q, j) => i !== j && Math.hypot(p.x - q.x, p.y - q.y) <= 5)));
});
test('no more than three arrows lead to a light, however long the road', () => {
  const { arrows } = shown([['Main', ['-3,0', '0,0'], { highway: 'primary', oneway: 'yes', lanes: '2', 'turn:lanes': 'left|through' }], ['Main', ['0,0', '1,0'], { highway: 'primary', oneway: 'yes', lanes: '2' }], ['Cross', ['0,-1', '0,0', '0,1'], { highway: 'secondary', lanes: '2' }]], { '0,0': { highway: 'traffic_signals' } });
  assert.equal(new Set(arrows.filter((f) => f.tags.icon === 'lane-left').map((f) => f.points[0][0].x)).size, 3);
});
test('a lane for turning opens beside the lanes that go on, and the street stays as wide', () => {
  const { edges, paint } = shown([['Main', ['-1,0', '0,0'], { highway: 'secondary', lanes: '4' }], ['Main', ['0,0', '1,0'], { highway: 'secondary', lanes: '5', 'lanes:forward': '3', 'lanes:backward': '2', 'turn:lanes:forward': 'left|through|through' }]]);
  assert.equal(new Set(edges.flatMap((f) => f.points.flat().map((p) => Math.round(p.y / 4)))).size, 2);
  // Yellow is one line, without a jump where the lane begins. From there it makes room to the other side.
  const yellow = paint.filter((f) => f.tags.color === 'yellow'), at = tips(yellow).filter((p) => Math.abs(p.x - mid.x) < 4).map((p) => p.y);
  assert.ok(at.length >= 2 && Math.max(...at) - Math.min(...at) <= 3);
  // The whole white line beside the new lane only begins where the lane is wide enough.
  const whole = paint.filter((f) => f.tags.color === 'white').flatMap((f) => f.points).filter((l) => Math.abs(l[0].x - l[l.length - 1].x) > 150);
  assert.ok(whole.length > 0 && whole.every((l) => Math.min(l[0].x, l[l.length - 1].x) > mid.x + 50));
});
