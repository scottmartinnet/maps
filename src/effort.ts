/**
 * How far along the work on some routes is. How long a search takes cannot be known beforehand, and how close it got to the destination says
 * little. But every step takes about as long as any other, and searches between the same two places take about as many steps. So the first
 * one is measured against a guess from the distance, and the others against the first.
 */
export class Effort {
  /** How many steps to count at once. */
  static readonly STEPS = 1024;
  private readonly searches: { leg: number; weight: number }[];
  private readonly expected: number[];
  /** By leg: how many steps a search took, once that is known. */
  private readonly took = new Map<number, number>();
  private readonly tell: (share: number) => void;
  private at = 0;
  private steps = 0;
  private before = 0;

  /** `legs` are the distances to cover, in meters, and `searches` says which of them each search is about, in order. */
  constructor(legs: number[], searches: number[], tell: (share: number) => void) {
    this.expected = legs.map((m) => 8000 * Math.max(1, m / 1000) ** 0.55);
    const all = searches.reduce((sum, leg) => sum + this.expected[leg], 0);
    this.searches = searches.map((leg) => ({ leg, weight: this.expected[leg] / all }));
    this.tell = tell;
  }
  /** To be called every so many steps of a search. */
  step() {
    const search = this.searches[this.at];
    if (!search) return;
    this.steps += Effort.STEPS;
    const known = this.took.get(search.leg);
    // A guess may be far off, so with that the bar slows down rather than stopping at the end.
    const share = known ? Math.min(1, this.steps / known) : 1 - Math.exp((-1.5 * this.steps) / this.expected[search.leg]);
    this.tell(this.before + search.weight * share);
  }
  /** To be called when a search is over. */
  next() {
    const search = this.searches[this.at++];
    if (!search) return;
    if (!this.took.has(search.leg)) this.took.set(search.leg, Math.max(this.steps, Effort.STEPS));
    this.steps = 0;
    this.before += search.weight;
    this.tell(Math.min(1, this.before));
  }
}
