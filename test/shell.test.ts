import assert from 'node:assert/strict';
import { test } from 'node:test';

// The app around the page, as src/shell.ts sees it.
const asked: Record<string, unknown>[] = [], small = new Set<string>(), meta = { content: 'width=device-width' };
const port: { postMessage(text: string): void; onmessage: ((e: { data: string }) => void) | null } = { postMessage: (text) => { asked.push(JSON.parse(text)); }, onmessage: null };
const tell = (m: object) => port.onmessage!({ data: JSON.stringify(m) });
Object.assign(globalThis, { location: { hash: '' }, MapsShell: port, document: { querySelector: () => meta, body: { classList: { toggle: (name: string, on: boolean) => (on ? small.add(name) : small.delete(name)) } } } });
const shell = await import('../src/shell.ts');
const position = { is: 'position', at: 5, lon: -77, lat: 39, accuracy: 4, speed: 10, heading: 90 };

test('positions reach those who watch, until they stop', () => {
  const seen: GeolocationPosition[] = [];
  const id = shell.geolocation.watchPosition((p) => seen.push(p));
  assert.deepEqual(asked.at(-1), { do: 'watch' });
  tell(position);
  assert.equal(seen[0].coords.longitude, -77);
  assert.equal(seen[0].timestamp, 5);
  shell.geolocation.clearWatch(id);
  assert.deepEqual(asked.at(-1), { do: 'unwatch' });
  tell(position);
  assert.equal(seen.length, 1);
});
test('one position ends the watch, and leaves that of others', () => {
  let many = 0, one = 0;
  const id = shell.geolocation.watchPosition(() => { many++; });
  shell.geolocation.getCurrentPosition(() => { one++; });
  tell(position);
  tell(position);
  assert.deepEqual([many, one], [2, 1]);
  assert.equal(asked.some((a, i) => a.do === 'unwatch' && i === asked.length - 1), false);
  shell.geolocation.clearWatch(id);
});
test('a refusal has the code that pages know', () => {
  let code = 0;
  const id = shell.geolocation.watchPosition(() => {}, (e) => { code = e.code; });
  tell({ is: 'refused' });
  assert.equal(code, 1);
  shell.geolocation.clearWatch(id);
});
test('speech is over when the app says so', async () => {
  const over = shell.speak('Turn left');
  const { id, ...said } = asked.at(-1)!;
  assert.deepEqual(said, { do: 'say', text: 'Turn left' });
  tell({ is: 'said', id });
  await over;
});
test('asks whether the position may be used', async () => {
  const may = shell.mayLocate();
  tell({ is: 'allowed', yes: true });
  assert.equal(await may, true);
});
test('the small window changes the page, which keeps its size', () => {
  tell({ is: 'small', on: true });
  assert.ok(small.has('small'));
  tell({ is: 'small', on: false });
  assert.ok(!small.has('small'));
  assert.match(meta.content, /maximum-scale=1/);
});
test('a link opened in the app gets to the page, and one is passed on', () => {
  tell({ is: 'open', hash: '#place/A@30,-97' });
  assert.equal(location.hash, '#place/A@30,-97');
  shell.pass('A', 'https://x.test/#place/A@30,-97');
  assert.deepEqual(asked.at(-1), { do: 'share', title: 'A', url: 'https://x.test/#place/A@30,-97' });
});
