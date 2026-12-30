import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { Announcer, parts } from '../src/announcer.ts';
import { type Clip, Clips, trim } from '../src/clips.ts';
import { forKokoro } from '../src/voices.ts';

const shelf = (kept = new Map<string, unknown>()) => ({ kept, keys: async () => [...kept.keys()], get: async (k: string) => kept.get(k), set: async (k: string, v: unknown) => { kept.set(k, v); }, del: async (l: string[]) => { for (const k of l) kept.delete(k); } });
/** An announcer whose phrases take `takes` milliseconds to make, and which writes down what it does. */
function setUp(takes = 5, fails = () => false) {
  const did: string[] = [], made: string[] = [], late: string[] = [], texts: string[] = [], own = shelf(), state = { speaker: 'a' };
  const announcer = new Announcer({
    clips: new Clips(own), speaker: () => state.speaker,
    make: async (text) => { await wait(takes); if (fails()) throw new Error('broken'); made.push(text); texts.push(text); return new Int16Array([texts.length - 1]) as Clip; },
    play: async (clip) => { did.push(`own ${texts[clip[0]]}`); await wait(5); }, builtIn: async (text) => { did.push(`device ${text}`); }, stop: () => { did.push('stop'); }, late: (t) => { late.push(t); },
  });
  return { announcer, did, made, late, state, own };
}

/** Waits for something to come true, however busy the computer is. */
const until = async (holds: () => boolean) => { for (let i = 0; i < 2000 && !holds(); i++) await wait(5); assert.ok(holds()); };

test('makes phrases in the order they are needed, each once, and says them', async () => {
  const { announcer, did, made } = setUp();
  announcer.plan(['One', "Two. Then you'll three", 'One']);
  await until(() => made.length === 3);
  assert.deepEqual(made, ['One', 'Two.', "Then you'll three"]);
  await announcer.say("Two. Then you'll three", 0);
  assert.deepEqual(did, ['own Two.', "own Then you'll three"]);
  assert.equal(announcer.speaking, false);
});
test('a new plan takes the place of the last one, and what is needed now comes first', async () => {
  const { announcer, made, did } = setUp(20);
  announcer.plan(['One', 'Two', 'Three']);
  await wait(5);
  announcer.plan(['Four', 'Five']);
  await announcer.say('Now', 5000);
  await until(() => made.length === 4);
  assert.deepEqual(made, ['One', 'Now', 'Four', 'Five']);
  assert.deepEqual(did, ['own Now']);
});
test('leaves to the device what is not ready in time, and makes it for the next time', async () => {
  const { announcer, did, made, late } = setUp(40);
  await announcer.say('One', 10);
  assert.deepEqual([did, late], [['device One'], ['One']]);
  await until(() => made.length === 1);
  assert.deepEqual(made, ['One']);
  await announcer.say('One', 0);
  assert.equal(did[1], 'own One');
});
test('what comes next does not wait for a phrase that is not ready', async () => {
  const { announcer, did } = setUp(1500), began = Date.now();
  void announcer.say('One', 5000);
  await wait(10);
  await announcer.say('Two', 10);
  assert.deepEqual(did, ['device One', 'device Two']);
  assert.ok(Date.now() - began < 1200);
});
test('gives up a voice that does not work, until it is put in order', async () => {
  let broken = true, tries = 0;
  const { announcer, did, made } = setUp(1, () => { tries++; return broken; });
  for (let i = 1; i <= 3; i++) { announcer.plan(['One']); await until(() => tries === i); await wait(5); }
  announcer.plan(['One']);
  await wait(20);
  assert.equal(tries, 3);
  assert.equal(announcer.problem, 'broken');
  await announcer.say('One', 5000);
  assert.deepEqual([did, made], [['device One'], []]);
  broken = false;
  announcer.renew();
  await until(() => made.length === 1);
  await announcer.say('One', 0);
  assert.equal(did[1], 'own One');
});
test('uses the voice of the device at once if that is chosen, and can be hushed', async () => {
  const { announcer, did, state, made } = setUp();
  state.speaker = '';
  announcer.plan(['One']);
  void announcer.say('One', 5000);
  const second = announcer.say('Two', 5000);
  await wait(1);
  await second;
  assert.deepEqual([did, made], [['device One', 'device Two'], []]);
  state.speaker = 'a';
  const waiting = announcer.say('Three', 5000);
  announcer.hush();
  await waiting;
  assert.deepEqual(did.slice(2), ['stop']);
});
test('keeps the clips used last, also after a restart', async () => {
  const own = shelf(), clip = new Int16Array(3) as Clip, clips = new Clips(own, 2);
  await clips.put('a', 'One', clip, 1);
  await clips.put('a', 'Two', clip, 2);
  await clips.get('a', 'One', 3);
  await clips.put('b', 'One', clip, 4);
  const again = new Clips(own, 2);
  await again.open();
  assert.deepEqual([again.has('a', 'One'), again.has('a', 'Two'), again.has('b', 'One')], [true, false, true]);
  // Not those made by an older version of the app.
  own.kept.set('a|Three', clip);
  const later = new Clips(own, 2);
  await later.open();
  assert.ok(!later.has('a', 'Three') && !own.kept.has('a|Three') && later.has('b', 'One'));
  await again.clear();
  assert.equal(own.kept.size, 0);
});
test('cuts off silence, and splits and words phrases for the voice', () => {
  const sound = new Float32Array(48000).fill(0.5, 12000, 24000);
  assert.ok(Math.abs(trim(sound).length - (12000 + 24000 * 0.15)) <= 1);
  assert.equal(trim(new Float32Array(100)).length, 0);
  assert.deepEqual(parts('At the light, turn left onto St. Johns Avenue. Then turn right'), ['At the light, turn left onto St. Johns Avenue.', 'Then turn right']);
  assert.deepEqual(['Take exit two thirty-seven-A for Airport Boulevard', 'Take exit two thirty-seven-B', 'Turn left onto Avenue A', 'Merge onto I-35 North', 'In a mile, make a U-turn'].map(forKokoro),
    ['Take exit two thirty-seven eigh for Airport Boulevard', 'Take exit two thirty-seven B', 'Turn left onto Avenue eigh', 'Merge onto I-35 North', 'In a mile, make a U-turn']);
});
