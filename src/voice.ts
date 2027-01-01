/** What the app says, in the voice of the device. */
import { hush, inShell, soften, speak } from './shell.ts';

let audio: AudioContext | null = null;
/** To be called on a press: browsers only let a page make sounds that was allowed to by one. */
export function readySound() {
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => {});
  if (!inShell && !speechSynthesis.speaking) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}
export const sound = () => audio;

/** Done when it is over, which is not always told. */
const utter = (text: string) => new Promise<void>((done) => {
  if (inShell) { void speak(text).then(done); setTimeout(done, 5000 + text.length * 150); return; }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.onend = u.onerror = () => done();
  setTimeout(done, 2000 + text.length * 120);
  speechSynthesis.speak(u);
});

/** One thing is said after another. `round` goes up when everything still to be said is called off. */
let line: Promise<void> = Promise.resolve(), queued = 0, round = 0;
export const announcer = {
  get speaking() { return queued > 0; },
  say(text: string) {
    const mine = round;
    queued++;
    line = line.then(async () => {
      if (mine !== round) return;
      soften(true);
      try { await utter(text); } finally { soften(false); }
    }).catch(() => {}).finally(() => { queued--; });
  },
  /** Stops at once, and leaves out what was still to be said. */
  hush() { round++; if (inShell) hush(); else speechSynthesis.cancel(); },
};

/** Earlier versions of the app downloaded voices, a few hundred megabytes that nothing uses any more. */
export function forgetVoices() {
  for (const name of ['maps-voice-engine', 'transformers-cache', 'kokoro-voices']) void caches.delete(name).catch(() => {});
  indexedDB.deleteDatabase('maps-voice');
}
