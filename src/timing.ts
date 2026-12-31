/** Estimates of real driving time, in seconds unless noted. These do change the arrival time. */
export const TIMING = {
  /** Share of the usual speed (see cruising) actually driven on open road, by road class (see RoadClass). */
  speedFactor: [1.0, 1.0, 0.98, 0.98, 0.82, 0.75, 0.65, 0.65, 0.65],
  /** Average wait at a traffic light, including the times it is green. */
  lightStraight: 16,
  lightRight: 20,
  lightLeft: 38,
  /** Lights this close together, in meters, are timed as one, as at a highway interchange... */
  linkedLights: 150,
  /** ...so the wait at the next one is this share of the usual. */
  linkedShare: 0.3,
  /** A signal away from any junction, such as a pedestrian crossing. */
  crossingSignal: 4,
  stopSign: 14,
  /** Slowing for a turn. */
  turnSlowdown: 10,
  uTurn: 30,
  /** Waiting for a gap, per step of how busy the conflicting road is (see BUSY). */
  gapRight: 1.5,
  gapStraight: 3,
  gapLeft: 5,
};

/**
 * How fast traffic moves on an open road, in mph. Drivers settle toward a speed that feels natural, one for freeways and one for
 * other roads: a little over a low limit, though not on city streets, and under a very high one.
 */
export function cruising(limit: number, freeway: boolean): number {
  const pull = 0.6 * ((freeway ? 72 : 62) - limit);
  return limit + (pull > 0 ? Math.min(pull, 5, Math.max(0, (limit - 30) / 4)) : pull);
}

/**
 * With live traffic: how many times longer than usual a road takes, by level (see TrafficLine).
 * Waiting at lights is counted apart, so these are for the driving in between.
 */
export const SLOWER = [1, 1, 1.4, 2.2, 3.5, 1];

/** How busy a road is assumed to be, by road class, from 0 (empty) to 4 (heavy). */
export const BUSY = [4, 4, 4, 3, 2, 1, 0.5, 0.2, 0.2];

/** A road at least this busy makes an unprotected left unpleasant. */
export const BUSY_ENOUGH = 3;

/** How much a left or a crossing with no light counts, by how busy the other road is (see BUSY): a quiet street does not. */
export const openness = (busy: number) => (busy >= 3 ? 1 : busy >= 2 ? 0.3 : busy >= 1 ? 0.04 : 0);

/**
 * Most stop signs are not in OpenStreetMap. Where a junction has no light and no sign, this is how often someone on a street has to
 * stop there, by its class (secondary, tertiary, unclassified, residential) and that of the biggest street it meets (from primary
 * down). Counted in the parts of all states where most junctions have their signs. Main roads hardly ever stop, so they are left out.
 */
export const LIKELY_STOP = {
  /** Straight on, with a street on each side. */
  crossing: [[0.83, 0.68, 0.4, 0.04, 0.08], [0.89, 0.89, 0.77, 0.3, 0.25], [0.83, 0.83, 0.79, 0.52, 0.45], [0.86, 0.89, 0.89, 0.66, 0.55]],
  /** Straight on, with a street on one side. */
  passing: [[0.18, 0.28, 0.09, 0.01, 0.01], [0.35, 0.46, 0.25, 0.06, 0.04], [0.7, 0.54, 0.39, 0.08, 0.05], [0.64, 0.39, 0.37, 0.1, 0.05]],
  /** Where the street ends. */
  ending: [[0.8, 0.78, 0.71, 0.3, 0.23], [0.89, 0.89, 0.83, 0.71, 0.58], [0.55, 0.64, 0.67, 0.46, 0.48], [0.83, 0.84, 0.83, 0.69, 0.66]],
};
/** The same where a marked crosswalk leads over the street right before the junction. Counted in nine cities, at 14,000 junctions with signs. */
export const LIKELY_STOP_CROSSWALK: typeof LIKELY_STOP = {
  crossing: [[0.97, 0.96, 0.86, 0.44, 0.44], [0.98, 0.98, 0.96, 0.78, 0.7], [0.98, 0.98, 0.98, 0.92, 0.82], [0.98, 0.98, 0.98, 0.92, 0.92]],
  passing: [[0.73, 0.73, 0.58, 0.2, 0.18], [0.81, 0.81, 0.81, 0.54, 0.47], [0.7, 0.7, 0.7, 0.69, 0.49], [0.8, 0.8, 0.8, 0.7, 0.67]],
  ending: [[0.95, 0.92, 0.9, 0.9, 0.9], [0.96, 0.96, 0.9, 0.9, 0.9], [0.98, 0.98, 0.94, 0.93, 0.86], [0.98, 0.98, 0.98, 0.98, 0.98]],
};
