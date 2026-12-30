/** Spoken phrases that were made before, kept in the browser: much of what is said comes back on the next trip. */

/** Sound at RATE samples a second. */
export type Clip = Int16Array<ArrayBuffer>;
export const RATE = 24000;
export interface ClipShelf { keys(): Promise<string[]>; get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; del(keys: string[]): Promise<void> }

/** When each clip was last used is kept under this key. */
const USED = 'used';
/** Goes up when phrases come to sound different. Those made before are left out. */
const EDITION = 2;
/** About 130 kB each. */
const MOST = 1500;

export class Clips {
  private readonly shelf: ClipShelf;
  private readonly most: number;
  /** All clips there are, and when each was last used. */
  private used = new Map<string, number>();
  private opened: Promise<void> | null = null;
  constructor(shelf: ClipShelf, most = MOST) { this.shelf = shelf; this.most = most; }

  open(): Promise<void> { return this.opened ??= this.load(); }
  private async load() {
    const [keys, used] = await Promise.all([this.shelf.keys(), this.shelf.get(USED)]), times = (used ?? {}) as Record<string, number>;
    const old = keys.filter((k) => k !== USED && !k.startsWith(`${EDITION}|`));
    if (old.length > 0) await this.shelf.del(old);
    this.used = new Map(keys.filter((k) => k !== USED && !old.includes(k)).map((k) => [k, times[k] ?? 0]));
  }
  private key(speaker: string, text: string) { return `${EDITION}|${speaker}|${text}`; }
  /** Only knows once it is open. */
  has(speaker: string, text: string): boolean { return this.used.has(this.key(speaker, text)); }
  async get(speaker: string, text: string, now = Date.now()): Promise<Clip | undefined> {
    await this.open();
    const key = this.key(speaker, text), clip = await this.shelf.get(key) as Clip | undefined;
    if (clip) this.used.set(key, now); else this.used.delete(key);
    void this.note().catch(() => {});
    return clip;
  }
  /** Keeps a clip, in place of those not used for the longest time if there are too many. */
  async put(speaker: string, text: string, clip: Clip, now = Date.now()) {
    await this.open();
    const key = this.key(speaker, text);
    await this.shelf.set(key, clip);
    this.used.set(key, now);
    const old = [...this.used].sort((a, b) => a[1] - b[1]).slice(0, Math.max(0, this.used.size - this.most)).map(([k]) => k);
    for (const k of old) this.used.delete(k);
    if (old.length > 0) await this.shelf.del(old);
    await this.note();
  }
  async clear() {
    await this.open();
    await this.shelf.del([...this.used.keys(), USED]);
    this.used.clear();
  }
  private note() { return this.shelf.set(USED, Object.fromEntries(this.used)); }
}

/** Cuts off the silence around speech, so that it begins when it should. */
export function trim(sound: Float32Array): Clip {
  let peak = 0;
  for (const v of sound) peak = Math.max(peak, Math.abs(v));
  const loud = (v: number) => Math.abs(v) > Math.max(0.004, peak * 0.02), first = sound.findIndex(loud), last = sound.findLastIndex(loud);
  if (first < 0) return new Int16Array(0);
  const part = sound.subarray(Math.max(0, first - RATE * 0.03), last + RATE * 0.12);
  return Int16Array.from(part, (v) => Math.max(-1, Math.min(1, v)) * 32767);
}
