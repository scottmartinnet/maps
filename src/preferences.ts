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
};
export const NO_PREFERENCES: Preferences = {
  tollRoad: 0, highway: 0, frontageRoad: 0, unprotectedLeft: 0, unpaved: 0, cutThrough: 0, turn: 0, uTurn: 0, closedRoad: NEVER,
};

/** What the settings screen offers to avoid. */
export const AVOIDABLE = { tollRoad: 'Avoid tolls', highway: 'Avoid highways' } as const;
export type Avoid = Record<keyof typeof AVOIDABLE, boolean>;
export const AVOID: Avoid = { tollRoad: true, highway: false };
export function avoiding(avoid: Avoid, prefs: Preferences): Preferences {
  return { ...prefs, tollRoad: avoid.tollRoad ? NEVER : prefs.tollRoad, highway: avoid.highway ? NEVER : prefs.highway };
}
