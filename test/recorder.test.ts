import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Recorder } from '../src/recorder.ts';

/** A recorder, and a store, with the connection between them. */
function setup({ on = true, where = 'https://store.example/' } = {}) {
  const kept = new Map<string, Uint8Array>(), there = new Map<string, any>(), s = { on, online: true, refuse: 0, forget: false, time: Date.UTC(2026, 11, 28, 18) };
  const send = (async (url: string, { method, body }: any) => {
    if (!s.online) throw new TypeError('offline');
    if (s.refuse) return new Response(null, { status: s.refuse });
    assert.equal(method, 'PUT');
    const name = url.slice(where.length);
    assert.match(name, /^(usage|reports)\/\d{4}-\d\d-\d\d\/[a-z0-9-]+\.json\.gz$/);
    there.set(name, JSON.parse(gunzipSync(body).toString()));
    // It arrived, but the answer did not.
    if (s.forget) throw new TypeError('offline');
    return new Response();
  }) as unknown as typeof fetch;
  const r = new Recorder({
    shelf: { keys: async () => [...kept.keys()], get: async (k) => kept.get(k), set: async (k, v) => { kept.set(k, v); }, del: async (k) => { kept.delete(k); } },
    where, device: () => 'd1', on: () => s.on, about: () => ({ app: 'abc' }), send, now: () => s.time,
  });
  return { r, s, kept, there, files: (kind: string) => [...there].filter(([k]) => k.startsWith(kind)).map(([, v]) => v) };
}

test('records a drive in parts, without what is only for reports', async () => {
  const { r, there, files } = setup();
  r.note('drive', { stops: [1] }, { large: true });
  r.note('routes', null, { choices: [] });
  await r.flush();
  r.note('fix', { lon: -97.12345678 });
  await r.flush();
  await r.flush();
  await r.send();
  const [one, two] = files('usage/');
  assert.equal(there.size, 2);
  assert.deepEqual([one.app, one.part, one.events.map((e: any) => [e.kind, e.large])], ['abc', 1, [['drive', undefined]]]);
  assert.equal(two.events[0].lon, -97.123457);
});
test('keeps everything until there is a connection', async () => {
  const { r, s, kept, there } = setup();
  s.online = false;
  r.note('fix', {});
  assert.equal(await r.report('wrong way', s.time, {}), false);
  assert.deepEqual([kept.size, there.size, r.problem], [2, 0, 'No connection.']);
  s.online = true;
  await r.send();
  assert.deepEqual([kept.size, there.size, r.problem], [0, 2, '']);
});
test('a report has what happened before it, even when nothing is recorded', async () => {
  const { r, s, files } = setup({ on: false });
  r.note('drive', { stops: [1] }, { traffic: 'T' });
  r.note('fix', { n: 1 });
  s.time += 30 * 60_000;
  r.note('fix', { n: 2 });
  assert.equal(await r.report('wrong way', s.time - 5, { view: 'trip' }), true);
  const [found] = files('reports/');
  assert.equal(files('usage/').length, 0);
  assert.deepEqual([found.text, found.shown.view, found.events.map((e: any) => [e.kind, e.n, e.traffic])], ['wrong way', 'trip', [['drive', undefined, 'T'], ['fix', 2, undefined]]]);
});
test('a made-up drive is not recorded', async () => {
  const { r, there } = setup();
  r.pretend = true;
  r.note('fix', {});
  await r.flush();
  await r.send();
  assert.equal(there.size, 0);
});
test('without an address nothing is kept', async () => {
  const { r, kept } = setup({ where: '' });
  r.note('fix', {});
  await r.flush();
  assert.equal(kept.size, 0);
});
test('keeps things when they are not taken, and stores nothing twice', async () => {
  const { r, s, kept, there } = setup();
  s.refuse = 403;
  assert.equal(await r.report('x', 0, {}), false);
  assert.deepEqual([kept.size, r.problem], [1, 'It could not be sent (403).']);
  s.refuse = 0;
  s.forget = true;
  await r.send();
  assert.deepEqual([kept.size, there.size], [1, 1]);
  s.forget = false;
  await r.send();
  assert.deepEqual([kept.size, there.size, r.problem], [0, 1, '']);
});
