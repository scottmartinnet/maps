/** The voice of the app: that of the device, or one of Kokoro's, which is made on the device by voice-worker.ts. */
import { createStore, delMany, get, keys, set } from 'idb-keyval';
import { Announcer } from './announcer.ts';
import { type Clip, Clips, RATE } from './clips.ts';
import { recorder } from './usage.ts';
import { ENGINE_CACHE, MODEL_CACHE, SPEAKER_CACHE } from './voice-files.ts';
import { hush, inShell, soften, speak } from './shell.ts';
import type { Store } from './store.ts';

// Sound -------------------------------------------------------------------------------------------
let audio: AudioContext | null = null;
/** To be called on a press: browsers only let a page make sounds that was allowed to by one. */
export function readySound() {
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => {});
  if (!inShell && !speechSynthesis.speaking) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}
export const sound = () => audio;

let playing: AudioBufferSourceNode | null = null;
/** Hears when something begins to be said. */
let begins = () => {};
async function play(clip: Clip): Promise<void> {
  if (!audio) throw new Error('No sound');
  // Such as after a phone call. It never answers while sound is not allowed.
  if (audio.state !== 'running') await Promise.race([audio.resume(), new Promise((done) => { setTimeout(done, 500); })]);
  if (audio.state !== 'running') throw new Error('No sound');
  if (clip.length === 0) return;
  const buffer = audio.createBuffer(1, clip.length, RATE), source = audio.createBufferSource();
  buffer.copyToChannel(Float32Array.from(clip, (v) => v / 32768), 0);
  source.buffer = buffer;
  source.connect(audio.destination);
  playing = source;
  begins();
  // If the sound is interrupted, its end may never be told.
  await new Promise<void>((done) => { source.onended = () => done(); setTimeout(done, buffer.duration * 1000 + 1000); source.start(); });
  if (playing === source) playing = null;
}
function utter(text: string): SpeechSynthesisUtterance {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  speechSynthesis.speak(u);
  return u;
}
/** Browsers do not always tell when it is over. */
const builtIn = (text: string) => new Promise<void>((done) => { begins(); if (inShell) { void speak(text).then(done); setTimeout(done, 5000 + text.length * 150); return; } const u = utter(text); u.onend = u.onerror = () => done(); setTimeout(done, 2000 + text.length * 120); });

// Making speech -----------------------------------------------------------------------------------
/** The worker takes a few hundred megabytes of memory, so it goes when there is nothing to do for this long. */
const IDLE = 60_000;
let worker: Worker | null = null, last = 0, leaving = 0, progress = (_bytes: number) => {};
const waiting = new Map<number, { done: (clip: Clip) => void; fail: (e: Error) => void }>();
function dismiss(why: string) {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.fail(new Error(why));
  waiting.clear();
}
function start(): Worker {
  const w = new Worker(new URL('./voice-worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    if ('progress' in data) { progress(data.progress); return; }
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) asked?.fail(new Error(data.error === 'missing' ? 'Some files of this voice are not on this device. Choose it again in the settings to download them.' : data.error));
    else asked?.done(data.clip);
    clearTimeout(leaving);
    if (waiting.size === 0) leaving = window.setTimeout(() => dismiss(''), IDLE);
  };
  w.onerror = (e) => dismiss(e.message || 'The voice stopped');
  return w;
}
function ask(text: string, speaker: string, install = false): Promise<Clip> {
  clearTimeout(leaving);
  worker ??= start();
  return new Promise((done, fail) => { waiting.set(++last, { done, fail }); worker!.postMessage({ id: last, text, speaker, install }); });
}

// What the app uses -------------------------------------------------------------------------------
const shelf = createStore('maps-voice', 'clips');
const clips = new Clips({ keys: () => keys<string>(shelf), get: (k) => get(k, shelf), set: (k, v) => set(k, v, shelf), del: (k) => delMany(k, shelf) });
let speaker = () => '';
const softly = <T>(act: (what: T) => Promise<void>) => async (what: T) => { soften(true); try { await act(what); } finally { soften(false); } };
export const announcer = new Announcer({
  clips, speaker: () => speaker(), play: softly(play), builtIn: softly(builtIn),
  make: async (text, by) => {
    const began = performance.now(), clip = await ask(text, by);
    recorder.note('made', { text, took: Math.round(performance.now() - began), lasts: Math.round((clip.length / RATE) * 1000) });
    return clip;
  },
  stop: () => { playing?.stop(); playing = null; if (inShell) hush(); else speechSynthesis.cancel(); },
  late: (text) => recorder.note('late', { text }),
});
export function prepareVoice(store: Store) { speaker = () => store.speaker; }

const SAMPLE = 'In half a mile, turn right onto Main Street';
/** Lets the voice in use be heard. `heard` is called when it begins, as it may have to be made first. */
export const sample = (heard = () => {}) => { announcer.hush(); begins = heard; return announcer.say(SAMPLE, 60_000).finally(() => { if (begins === heard) begins = () => {}; heard(); }); };
/** Downloads what a voice needs, if it is not there yet, and shows that it works. `again` does so even if it has worked before. */
export async function install(id: string, tell: (bytes: number) => void, again = false) {
  // Another voice only needs small files.
  const large = (await caches.has(MODEL_CACHE)) && (await (await caches.open(MODEL_CACHE)).keys()).some((r) => r.url.endsWith('.onnx'));
  await clips.open();
  if (large && !again && clips.has(id, SAMPLE)) return;
  progress = large ? () => {} : tell;
  // Asks the browser not to clear the files when space runs low.
  await navigator.storage.persist?.();
  try { await clips.put(id, SAMPLE, await ask(SAMPLE, id, true)); } finally { progress = () => {}; }
}
/** Whether any voice was downloaded. */
export const installed = () => caches.has(MODEL_CACHE);
/** Removes all voices and what they have said. */
export async function removeVoices() {
  announcer.hush();
  dismiss('');
  await Promise.all([ENGINE_CACHE, MODEL_CACHE, SPEAKER_CACHE].map((name) => caches.delete(name)));
  await clips.clear();
}
