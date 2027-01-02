/** Tells a tap on the map from a short pan. Browsers call both a click, as long as the finger went less than about 15 pixels. */
/** Pixels a finger may slide, and milliseconds it may stay: from there on it is a long press. */
const SLIDE = 6, STAY = 500;
/** A click comes this soon after the finger that made it, in milliseconds. */
const AFTER = 700;
/** The map was still gliding if it last moved this many milliseconds before. */
const GLIDE = 100;

type Spot = { x: number; y: number };

export class Taps {
  private start: Spot = { x: 0, y: 0 };
  private began = 0;
  private ended = -Infinity;
  private glided = -Infinity;
  private still = false;

  /** The map was moved by hand, or glides on from that. */
  moved(now: number) { this.glided = now; }
  /** Fingers were put down. One that stops a gliding map only does that. */
  down(fingers: Spot[], now: number) {
    this.still = fingers.length === 1 && now - this.glided > GLIDE;
    this.start = fingers[0];
    this.began = now;
  }
  /** Fingers were moved. */
  slide(fingers: Spot[]) {
    if (fingers.some((f) => Math.hypot(f.x - this.start.x, f.y - this.start.y) > SLIDE)) this.still = false;
  }
  /** Fingers were lifted there. */
  up(fingers: Spot[], now: number) {
    this.slide(fingers);
    if (now - this.began >= STAY) this.still = false;
    this.ended = now;
  }
  /** These fingers can no longer make a tap. */
  get slipped() { return !this.still; }
  /** What a click at this time was. */
  click(now: number): 'mouse' | 'tap' | 'slip' {
    return now - this.ended > AFTER ? 'mouse' : this.still ? 'tap' : 'slip';
  }
}
