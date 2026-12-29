/** The voices of Kokoro to choose from, the best of each kind first. A name begins with its accent and kind, such as "af" for an American woman. */
export const VOICES: Record<string, string[]> = {
  'American, female': ['af_heart', 'af_bella', 'af_nicole', 'af_aoede', 'af_kore', 'af_sarah', 'af_alloy', 'af_nova', 'af_sky', 'af_jessica', 'af_river'],
  'American, male': ['am_fenrir', 'am_michael', 'am_puck', 'am_echo', 'am_eric', 'am_liam', 'am_onyx', 'am_santa', 'am_adam'],
  'British, female': ['bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily'],
  'British, male': ['bm_fable', 'bm_george', 'bm_lewis', 'bm_daniel'],
};
/** What Kokoro would say wrongly, in other words. */
export const forKokoro = (text: string) => text.replace(/([a-z])-([A-Z])\b/g, (_, before: string, letter: string) => `${before} ${letter === 'A' ? 'eigh' : letter}`).replace(/\bSt\. (?=[A-Z])/g, 'Saint ');
export const voiceName = (id: string) => id.charAt(3).toUpperCase() + id.slice(4) + (id.startsWith('b') ? ' (British)' : '');
