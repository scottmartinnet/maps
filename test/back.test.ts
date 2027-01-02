import assert from 'node:assert/strict';
import { test } from 'node:test';

/** A browser's history, which moves a moment later than asked. */
const entries: any[] = [null];
const went = (url: string) => { hashes[at] = location.hash = url.slice(1); hashes.length = entries.length; };
/** A link is followed in the page. */
const followLink = (hash: string) => { if (hash !== location.hash) entries.splice(++at, Infinity, null); else entries[at] = null; hashes[at] = location.hash = hash; onPop({ state: null }); };
const hashes: string[] = [''];
let at = 0, onPop = (_e: any) => {};
const tick = () => new Promise((done) => { setTimeout(done, 5); });
const go = (by: number) => { setTimeout(() => { at += by; location.hash = hashes[at]; onPop({ state: entries[at] }); }, 1); };
Object.assign(globalThis, {
  history: { get state() { return entries[at]; }, go, pushState(s: any, _: string, url: string) { entries.splice(++at, Infinity, structuredClone(s)); went(url); }, replaceState(s: any, _: string, url: string) { entries[at] = structuredClone(s); went(url); } },
  location: { pathname: '/', search: '', hash: '' },
  addEventListener: (_: string, act: typeof onPop) => { onPop = act; },
});
const { back, closeAll, opened, openViews, prepareBack, setViews } = await import('../src/back.ts');
let shown = 0;
const followed: string[] = [];
prepareBack<string>(() => { shown++; }, { address: (v) => (v === 'home' ? '' : `#${v}`), open: (hash) => { if (hash === '#bad') return; followed.push(hash); setViews(['home', hash.slice(1)]); } });
setViews(['home']);

test('going back closes the last thing opened, one at a time', async () => {
  const closed: string[] = [];
  setViews(['home', 'place']); await tick();
  opened(() => closed.push('settings')); await tick();
  opened(() => closed.push('maps')); await tick();
  assert.equal(at, 3);
  go(-1); await tick();
  assert.deepEqual([closed, openViews(), shown], [['maps'], 2, 0]);
  go(-1); await tick();
  assert.deepEqual([closed, openViews(), shown], [['maps', 'settings'], 2, 0]);
  go(-1); await tick();
  assert.deepEqual([at, openViews(), shown], [0, 1, 1]);
});
test('closing something leaves nothing to go back to', async () => {
  setViews(['home', 'place']); await tick();
  back(); await tick();
  assert.deepEqual([at, openViews()], [0, 1]);
  const done = opened(() => {}); await tick();
  done(); await tick();
  assert.equal(at, 0);
});
test('closing one thing to open another is one step, also while the browser is still moving', async () => {
  opened(() => {}); await tick();
  closeAll(); setViews(['home', 'place']); await tick();
  assert.deepEqual([at, entries[at].views], [1, ['home', 'place']]);
  back(); await Promise.resolve(); setViews(['home', 'trip', 'guidance']); await tick(); await tick();
  assert.deepEqual([at, entries[at].views], [2, ['home', 'trip', 'guidance']]);
  go(-2); await tick();
  assert.deepEqual([at, openViews()], [0, 1]);
});
test('what was closed does not come back by going forward', async () => {
  setViews(['home', 'place']); await tick();
  go(-1); await tick();
  go(1); await tick(); await tick();
  assert.deepEqual([at, openViews()], [0, 1]);
});
test('something that has to stay open does', async () => {
  let closes = 0;
  const stay = () => { opened(() => { if (++closes < 2) stay(); }); };
  stay(); await tick();
  go(-1); await tick(); await tick();
  assert.equal(at, 1);
  go(-1); await tick();
  assert.deepEqual([at, closes], [0, 2]);
});
test('the address tells what is open, also under something else', async () => {
  while (openViews() > 1) { back(); await tick(); }
  closeAll(); await tick();
  assert.equal(location.hash, '');
  setViews(['home', 'trip', 'guidance']); opened(() => {}); await tick();
  assert.deepEqual(hashes.slice(0, 4), ['', '#trip', '#guidance', '#guidance']);
  closeAll(); setViews(['home']); await tick(); await tick();
  assert.equal(location.hash, '');
});
test('a link takes the place of what is open', async () => {
  setViews(['home', 'results', 'place']); await tick();
  followLink('#park'); await tick(); await tick();
  assert.deepEqual([followed, at, openViews(), location.hash, entries[at].views], [['#park'], 1, 2, '#park', ['home', 'park']]);
  // The same one again.
  followLink('#park'); await tick(); await tick();
  assert.deepEqual([followed.length, at, openViews()], [2, 1, 2]);
  go(-1); await tick();
  assert.deepEqual([at, openViews(), location.hash], [0, 1, '']);
});
test('an address that means nothing changes nothing', async () => {
  setViews(['home', 'place']); await tick();
  followLink('#bad'); await tick(); await tick();
  assert.deepEqual([at, openViews(), location.hash, entries[at].views], [1, 2, '#place', ['home', 'place']]);
});
