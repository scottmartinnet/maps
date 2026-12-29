/**
 * Keeps what happens while the app is used, to find out later what went wrong. Each file is stored on the device first and sent when
 * there is a connection. Knows nothing of the screen.
 */
export interface Shelf { keys(): Promise<string[]>; get(name: string): Promise<Uint8Array | undefined>; set(name: string, body: Uint8Array): Promise<void>; del(name: string): Promise<void> }
export interface Happening { at: number; kind: string; [more: string]: unknown }
interface Around {
  shelf: Shelf;
  /** The address of the store, with a slash at the end. Empty if there is none. */
  where: string;
  /** Tells the files of one browser from those of others. */
  device: () => string;
  /** Whether to record everything. Without it, only reports are sent. */
  on: () => boolean;
  /** The app, its maps and its settings. */
  about: () => object;
  send?: typeof fetch;
  now?: () => number;
}

/** How long to remember what happened, for a report, in milliseconds. The newest of each kind is kept for longer. */
const MEMORY = 10 * 60_000;

/** Compressed JSON. Six decimals are enough: a tenth of a meter in degrees. */
export async function pack(value: unknown): Promise<Uint8Array> {
  const text = JSON.stringify(value, (_, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e6) / 1e6 : v));
  return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

export class Recorder {
  /** Why nothing can be sent right now, if so. */
  problem = '';
  /** During a made-up drive nothing is recorded, but it can be reported. */
  pretend = false;
  private readonly around: Around;
  private readonly now: () => number;
  private readonly session: string;
  private part = 0;
  private pending: Happening[] = [];
  private recent: Happening[] = [];
  private sending: Promise<void> | null = null;

  constructor(around: Around) {
    this.around = around;
    this.now = around.now ?? Date.now;
    this.session = `${this.time().replaceAll(':', '-')}-${Math.random().toString(36).slice(2, 8)}`;
  }
  private date(): string { return new Date(this.now()).toISOString().slice(0, 10); }
  private time(): string { return new Date(this.now()).toISOString().slice(11, 19); }

  /** Notes something. `sent` is recorded, if that is wanted; null if it is only for reports. `more` is only for reports in any case. */
  note(kind: string, sent: object | null, more: object = {}) {
    const at = this.now();
    if (sent && this.around.on() && !this.pretend && this.around.where) this.pending.push({ at, kind, ...sent });
    this.recent.push({ at, kind, ...sent, ...more });
    if (this.recent[0].at < at - MEMORY * 1.5) this.forget();
  }
  private forget() {
    const since = this.now() - MEMORY, newest = new Map(this.recent.map((e) => [e.kind, e]));
    this.recent = this.recent.filter((e) => e.at >= since || newest.get(e.kind) === e);
  }

  /** Puts away what was noted since the last time. */
  async flush(): Promise<void> {
    if (this.pending.length === 0) return;
    const events = this.pending, part = ++this.part;
    this.pending = [];
    await this.keep(`usage/${this.date()}/${this.around.device()}-${this.session}-${String(part).padStart(4, '0')}`, { ...this.around.about(), session: this.session, part, events });
  }
  /** Something the user wants looked at, with what happened before it. `shown` is what was on the screen. Tells whether it was sent. */
  async report(text: string, pressed: number, shown: object): Promise<boolean> {
    this.forget();
    const name = `reports/${this.date()}/${this.time().replaceAll(':', '-')}-${this.around.device()}`;
    await this.keep(name, { ...this.around.about(), session: this.session, pretend: this.pretend, text, pressed, shown, events: this.recent });
    await this.flush();
    await this.send();
    return !(await this.around.shelf.keys()).includes(name);
  }
  private async keep(name: string, value: object) { await this.around.shelf.set(name, await pack(value)); }
  async waiting(): Promise<number> { return (await this.around.shelf.keys()).length; }

  private put(name: string, body: Uint8Array): Promise<Response> {
    return (this.around.send ?? fetch)(`${this.around.where}${name}.json.gz`, { method: 'PUT', headers: { 'content-type': 'application/gzip' }, body: body as BodyInit, signal: AbortSignal.timeout(60_000) });
  }

  /** Sends what is waiting, reports first. What cannot be sent stays for the next time. */
  send(): Promise<void> { return this.sending ??= this.sendAll().finally(() => { this.sending = null; }); }
  private async sendAll() {
    const { shelf, where } = this.around;
    if (!where) return;
    for (let names = await shelf.keys(); names.length > 0; names = await shelf.keys()) {
      const [name] = names.sort(), body = await shelf.get(name);
      if (body) {
        let status: number;
        try { ({ status } = await this.put(name, body)); } catch { this.problem = 'No connection.'; return; }
        this.problem = status < 300 ? '' : `It could not be sent (${status}).`;
        if (this.problem) return;
      }
      await shelf.del(name);
    }
    this.problem = '';
  }
}
