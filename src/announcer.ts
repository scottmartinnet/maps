/**
 * Says things in the chosen voice. Making a phrase can take longer than saying it, so phrases are made ahead, in the order they will
 * be needed. One that is not ready in time is said by the voice of the device. Knows nothing of the screen.
 */
import type { Clip, Clips } from './clips.ts';

interface Around {
  clips: Clips;
  /** The voice to use. Empty for that of the device. */
  speaker: () => string;
  make: (text: string, speaker: string) => Promise<Clip>;
  /** Both are done when the sound is over. */
  play: (clip: Clip) => Promise<void>;
  builtIn: (text: string) => Promise<void>;
  /** Stops any sound. */
  stop: () => void;
  /** Hears of phrases that were not ready. */
  late?: (text: string) => void;
}
/** After failing this often, the voice is given up until the app is opened again. */
const TRIES = 3;

/** What follows on another sentence comes back in other places, so it is made by itself. */
export const parts = (text: string) => text.split(/(?<=\.) (?=Then |It saves )/);

export class Announcer {
  /** Why the chosen voice cannot be used, if so. */
  problem = '';
  private readonly around: Around;
  /** Needed right now, needed on the way, and missed, for the next time. */
  private urgent: string[] = [];
  private planned: string[] = [];
  private missed: string[] = [];
  private busy = false;
  private failures = 0;
  private line: Promise<void> = Promise.resolve();
  /** How many announcements are not over yet. */
  private queued = 0;
  /** Goes up when everything still to be said is called off. */
  private round = 0;
  /** Those waiting for a phrase to be ready. */
  private readonly waiting = new Set<() => void>();
  constructor(around: Around) { this.around = around; }

  get speaking(): boolean { return this.queued > 0; }
  /** What will be said, in this order. Takes the place of the last plan. */
  plan(texts: string[]) {
    this.planned = [...new Set(texts.flatMap(parts))];
    void this.work();
  }
  /** Another voice was chosen or put in order. */
  renew() { this.failures = 0; this.problem = ''; this.missed = []; void this.work(); }

  private get usable() { return this.around.speaker() !== '' && this.failures < TRIES; }
  private async work() {
    if (this.busy || !this.usable) return;
    this.busy = true;
    const { clips } = this.around;
    try {
      await clips.open();
      for (;;) {
        const speaker = this.around.speaker(), next = [...this.urgent, ...this.planned, ...this.missed].find((t) => !clips.has(speaker, t));
        if (!speaker || next === undefined) break;
        await clips.put(speaker, next, await this.around.make(next, speaker));
        this.failures = 0;
        this.problem = '';
        this.missed = this.missed.filter((t) => t !== next);
        this.tell();
      }
    } catch (e) {
      this.failures++;
      this.problem = e instanceof Error ? e.message : String(e);
    } finally { this.busy = false; this.tell(); }
  }
  private tell() { for (const w of [...this.waiting]) w(); }

  /** Says something after what is being said. `patience` is how long it may wait to be made, in milliseconds. */
  say(text: string, patience: number): Promise<void> {
    const { round } = this;
    this.queued++;
    this.tell();
    return this.line = this.line.then(async () => {
      if (round !== this.round) return;
      const clips = await this.ready(parts(text), patience).catch(() => null);
      if (round !== this.round) return;
      if (!clips) { await this.around.builtIn(text); return; }
      for (const [i, clip] of clips.entries()) {
        // Such as when the browser does not allow sound.
        try { await this.around.play(clip); } catch { if (round === this.round) await this.around.builtIn(parts(text).slice(i).join(' ')); return; }
        if (round !== this.round) return;
      }
    }).catch(() => {}).finally(() => { this.queued--; });
  }
  /** The phrases, or null if they are not there in time. Something else to be said does not have to wait for them. */
  private async ready(texts: string[], patience: number): Promise<Clip[] | null> {
    if (!this.usable) return null;
    const { clips } = this.around, speaker = this.around.speaker(), { round } = this;
    await clips.open();
    const lacking = () => texts.some((t) => !clips.has(speaker, t));
    if (lacking()) {
      this.urgent = texts;
      const until = Date.now() + patience;
      while (lacking() && this.usable && this.queued === 1 && round === this.round && Date.now() < until) {
        const news = new Promise<void>((done) => {
          const over = () => { clearTimeout(timer); this.waiting.delete(over); done(); }, timer = setTimeout(over, until - Date.now());
          this.waiting.add(over);
        });
        void this.work();
        await news;
      }
      this.urgent = [];
      if (lacking()) {
        if (round === this.round) { this.missed = [...new Set([...this.missed, ...texts])].slice(-20); this.around.late?.(texts.join(' ')); }
        void this.work();
        return null;
      }
    }
    const found = await Promise.all(texts.map((t) => clips.get(speaker, t)));
    return found.every((c) => c !== undefined) ? found : null;
  }
  /** Stops at once, and leaves out what was still to be said. */
  hush() { this.round++; this.around.stop(); this.tell(); }
}
