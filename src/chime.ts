/** The sound at the end of a trip. */
let audio: AudioContext | null = null;
/** To be called on a press: browsers only let a page make sounds that was allowed to by one. */
export function readyChime() {
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => {});
}
/** Three rising notes. */
const NOTES = [523.25, 659.25, 783.99], APART = 0.16, LASTS = 0.9;
/** Plays it after what is being said, if anything. */
export function chime() {
  if (!audio) return;
  const out = audio, began = Date.now();
  const play = () => {
    if (speechSynthesis.speaking && Date.now() - began < 8000) { setTimeout(play, 150); return; }
    void out.resume().catch(() => {});
    NOTES.forEach((pitch, i) => {
      const at = out.currentTime + 0.05 + i * APART, note = out.createOscillator(), loud = out.createGain();
      note.type = 'triangle';
      note.frequency.value = pitch;
      loud.gain.setValueAtTime(0, at);
      loud.gain.linearRampToValueAtTime(0.35, at + 0.02);
      loud.gain.exponentialRampToValueAtTime(0.001, at + LASTS);
      note.connect(loud).connect(out.destination);
      note.start(at);
      note.stop(at + LASTS);
    });
  };
  play();
}
