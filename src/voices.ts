/** The voices of Kokoro to choose from, the best of each kind first. A name begins with its accent and kind, such as "af" for an American woman. */
export const VOICES: Record<string, string[]> = {
  'American, female': ['af_heart', 'af_bella', 'af_nicole', 'af_aoede', 'af_kore', 'af_sarah', 'af_alloy', 'af_nova', 'af_sky', 'af_jessica', 'af_river'],
  'American, male': ['am_fenrir', 'am_michael', 'am_puck', 'am_echo', 'am_eric', 'am_liam', 'am_onyx', 'am_santa', 'am_adam'],
  'British, female': ['bf_emma', 'bf_isabella', 'bf_alice', 'bf_lily'],
  'British, male': ['bm_fable', 'bm_george', 'bm_lewis', 'bm_daniel'],
};
/** What would be read wrongly, in other words: a single A is a letter here, as in "exit 237-A" or "Avenue A". */
export const forKokoro = (text: string) => text.replace(/(?<=[a-z])-([A-Z])\b/g, ' $1').replace(/(?<=\w )A\b/g, 'eigh');
export const voiceName = (id: string) => id.charAt(3).toUpperCase() + id.slice(4) + (id.startsWith('b') ? ' (British)' : '');
