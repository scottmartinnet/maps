/**
 * How a trip goes compared with what was expected when it began, and why. What was expected stays the same through new routes and
 * traffic: what those change is counted apart. Knows nothing of the screen.
 */
import type { Drive, Progress } from './drive.ts';

/** Slower than this, in meters per second, for at least so many seconds, the car stands still. */
const STANDS = { speed: 1, seconds: 3 };
/** With no position for longer than this, in seconds, there is no telling how fast a road was driven. */
const GAP = 5;

/** `left`: the driver left the route. `faster`: they took another one on offer. `changed`: it is another trip now, such as with a stop left out. */
export type Why = 'left' | 'faster' | 'changed';
export interface Sample { /** Seconds since the start. */ t: number; /** Meters per second. */ speed: number; /** The speed limit, or 0. */ mph: number; /** Seconds behind what was expected, or ahead of it if below zero. */ behind: number }
export interface Mark { t: number; why: Why }
/** What made the trip longer, or shorter if below zero, in seconds. */
export interface Causes { lot: number; stops: number; driving: number; traffic: number; detours: number }
export interface Summary {
  arrived: boolean;
  /** When it began, in seconds of the clock in use, and how long it has taken. */
  began: number; seconds: number;
  /** How long it was to take in all, and how much is still to come. */
  expected: number; left: number;
  behind: number;
  causes: Causes;
  /** How long the car stood still on the road, how often, and how long it was expected to. */
  stood: number; times: number; waits: number;
  samples: Sample[]; marks: Mark[];
}
/** Time on the kinds of roads (see RoadClass) without traffic or stops, as expected and as it was. Kept to learn how someone drives. */
export type Pace = Record<number, { expected: number; seconds: number; meters: number }>;

export class TripLog {
  private began: number | null = null;
  private now = 0;
  private expected = 0;
  /** What was still expected at the last position, where that was, and when the car was last on the route. */
  private left = 0;
  private along = 0;
  private there = 0;
  /** Where the lot ends that the trip began in, until the car has left it. */
  private exit: number | null = null;
  private arrived = false;
  private lot = 0;
  private traffic = 0;
  private detours = 0;
  private waits = 0;
  private stood = 0;
  private times = 0;
  /** How long the car has been standing so far. */
  private still = 0;
  private samples: Sample[] = [];
  private marks: Mark[] = [];
  readonly pace: Pace = {};

  get underway(): boolean { return this.began !== null; }
  private get behind(): number { return this.now - this.began! + this.left - this.expected; }

  /** The car sets off. `now` is in seconds, by any clock. */
  begin(now: number, drive: Drive, p: Progress) {
    this.began = this.now = this.there = now;
    this.expected = this.left = p.seconds;
    this.along = p.along;
    this.exit = drive.exit;
  }
  /** A position. The speed is in meters per second. */
  move(now: number, drive: Drive, p: Progress, speed: number) {
    if (this.began === null || this.arrived) return;
    const passed = now - this.now, before = { left: this.left, along: this.along };
    this.now = now;
    if (!p.lost) {
      this.left = p.seconds;
      this.along = p.along;
      this.there = now;
      const waits = drive.waits(before.along, p.along);
      if (this.exit !== null && p.along >= this.exit) { this.exit = null; this.lot = this.behind - this.traffic; this.still = 0; }
      else if (this.exit === null) {
        this.waits += waits;
        if (speed < STANDS.speed) this.stand(passed); else {
          const on = this.still < STANDS.seconds ? this.still : 0, { slow = 1, road = 0 } = drive.stretch(p.along) ?? {}, meters = p.along - before.along;
          this.still = 0;
          if (slow === 1 && passed <= GAP && meters > 0 && !p.arrived) {
            const pace = this.pace[road] ??= { expected: 0, seconds: 0, meters: 0 };
            pace.expected += before.left - p.seconds - waits;
            pace.seconds += passed + on;
            pace.meters += meters;
          }
        }
      }
    }
    if (p.arrived) { this.arrived = true; this.left = 0; if (this.exit !== null) { this.exit = null; this.lot = this.behind - this.traffic; } }
    this.samples.push({ t: now - this.began, speed, mph: p.mph, behind: this.behind });
  }
  private stand(seconds: number) {
    const before = this.still;
    this.still += seconds;
    if (this.still < STANDS.seconds) return;
    if (before < STANDS.seconds) { this.times++; this.stood += this.still; } else this.stood += seconds;
  }
  /** The times on the way have changed with the traffic. They are compared at the last real position: without a signal, the car on the map goes on from there. */
  renew(drive: Drive) {
    if (this.began === null || this.arrived) return;
    const left = drive.left(this.along);
    this.traffic += left - this.left;
    this.left = left;
  }
  /** Another route from here on. */
  turn(why: Why, now: number, drive: Drive, p: Pick<Progress, 'seconds' | 'along'>) {
    if (this.began === null || this.arrived) return;
    const more = p.seconds - this.left;
    this.now = now;
    if (why === 'changed') this.expected += more;
    // How to get out of a lot is up to the driver. All of it counts as time in the lot.
    else if (this.exit === null) this.detours += more + (why === 'left' ? now - this.there : 0);
    if (why === 'changed' || this.exit === null) this.marks.push({ t: now - this.began, why });
    this.left = p.seconds;
    this.along = p.along;
    this.there = now;
    if (this.exit !== null) { this.exit = drive.exit; if (this.exit === null) this.lot = this.behind - this.traffic; }
  }

  /** How it has gone up to now. Null before the car sets off. */
  summary(): Summary | null {
    if (this.began === null) return null;
    const { behind, traffic, detours } = this, lot = this.exit === null ? this.lot : behind - traffic, stops = this.stood - this.waits;
    return {
      arrived: this.arrived, began: this.began, seconds: this.now - this.began, expected: this.expected, left: this.left, behind,
      causes: { lot, stops, traffic, detours, driving: behind - lot - stops - traffic - detours },
      stood: this.stood, times: this.times, waits: this.waits, samples: this.samples, marks: this.marks,
    };
  }
}
