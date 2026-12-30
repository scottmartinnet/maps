declare module 'misaki-js' {
  /** Gives, for an accent, what turns text into phonemes. */
  export function createEnglishG2P(files: { json: (name: string) => Promise<unknown>; binary: (name: string) => Promise<ArrayBuffer> }): (accent: 'us' | 'gb') => Promise<(text: string) => string>;
}
