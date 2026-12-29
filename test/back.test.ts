import assert from 'node:assert/strict';
import { test } from 'node:test';

/** A browser's history, which moves a moment later than asked. */
const entries: any[] = [null];
let at = 0, onPop = (_e: any) => {};
const tick = () => new Promise((done) => { setTimeout(done, 5); });
const go = (by: number) => { setTimeout(() => { at += by; onPop({ state: entries[at] }); }, 1); };
Object.assign(globalThis, {
  history: { get state() { return entries[at]; }, go, pushState(s: any) { entries.splice(++at, Infinity, structuredClone(s)); }, replaceState(s: any) { entries[at] = structuredClone(s); } },
  addEventListener: (_: string, act: typeof onPop) => { onPop = act; },
});
const { back, closeAll, opened, openViews, prepareBack, setViews } = await import('../src/back.ts');
let shown = 0;
prepareBack(() => { shown++; });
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
