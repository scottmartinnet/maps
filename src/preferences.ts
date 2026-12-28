/**
 * What to avoid, in extra seconds worth driving to avoid it.
 * These change which route is chosen. They never change the arrival time shown.
 * All values must be zero or more: the search relies on costs never being negative.
 */
export interface Preferences {
  /** Getting onto a toll road. */
  tollRoad: number;
  /** Getting onto a freeway. */
  highway: number;
  /** Getting onto a highway frontage road. */
  frontageRoad: number;
  /**
   * Left turn onto a busy road with no traffic light, across traffic from both sides.
   * Turning left off a busy road is fine: only oncoming traffic matters, often from a turn lane.
   */
  unprotectedLeft: number;
  /** Getting onto an unpaved road. */
  unpaved: number;
  /** Cutting through a parking lot, alley or driveway, or over private land such as a campus. */
  cutThrough: number;
  /** Any turn at all, so that simpler routes win. */
  turn: number;
  /** Turning around at a dead end. */
  uTurn: number;
  /** Getting onto a road that is closed right now. */
  closedRoad: number;
  /** Any left with no light that has to wait for others, also off a busy road. This much if the traffic is heavy, less if it is light. */
  openLeft: number;
  /** Driving straight across a road with no light, by how busy it is. */
  openCrossing: number;
  /** A left at a light, since the map does not tell which ones have their own green arrow. */
  litLeft: number;
  /** A sharp bend in the road itself. */
  bend: number;
}

/** So much that it only happens when there is no other way at all. */
export const NEVER = 100000;

/** The routing itself is tuned here, in the code. */
export const PREFERENCES: Preferences = {
  tollRoad: 0,
  highway: 0,
  frontageRoad: 60,
  unprotectedLeft: 180,
  unpaved: 300,
  cutThrough: 180,
  turn: 20,
  uTurn: 300,
  closedRoad: NEVER,
  openLeft: 0,
  openCrossing: 0,
  litLeft: 0,
  bend: 0,
};
/**
 * For someone who is only at ease in a small town. Any road with lights or crossroads is fine, large or small. Freeways and
 * what goes with them are not, nor are lefts across traffic without a light, and there should be few turns.
 */
export const EASY: Preferences = {
  tollRoad: 0,
  highway: NEVER,
  frontageRoad: 1800,
  unprotectedLeft: 0,
  unpaved: 300,
  cutThrough: 600,
  turn: 200,
  uTurn: 900,
  closedRoad: NEVER,
  openLeft: 3000,
  openCrossing: 900,
  litLeft: 45,
  bend: 160,
};
export const NO_PREFERENCES: Preferences = {
  tollRoad: 0, highway: 0, frontageRoad: 0, unprotectedLeft: 0, unpaved: 0, cutThrough: 0, turn: 0, uTurn: 0, closedRoad: NEVER,
  openLeft: 0, openCrossing: 0, litLeft: 0, bend: 0,
};

/** What the settings screen offers to avoid. */
export const AVOIDABLE = { tollRoad: 'Avoid tolls', highway: 'Avoid highways' } as const;
/** `easy` is the mode for an unsure driver. */
export type Avoid = Record<keyof typeof AVOIDABLE | 'easy', boolean>;
export const AVOID: Avoid = { tollRoad: true, highway: false, easy: false };
export function avoiding(avoid: Avoid, prefs: Preferences): Preferences {
  if (avoid.easy) prefs = EASY;
  return { ...prefs, tollRoad: avoid.tollRoad ? NEVER : prefs.tollRoad, highway: avoid.highway ? NEVER : prefs.highway };
}
