/** Whether the sun is down at a place, good to a few minutes. */
export function isNight(lon: number, lat: number, when = new Date()): boolean {
  const RAD = Math.PI / 180, days = when.getTime() / 86_400_000 - 10957.5; // since noon on January 1, 2000
  const anomaly = (357.529 + 0.98560028 * days) * RAD, mean = 280.459 + 0.98564736 * days;
  const along = (mean + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD, tilt = 23.439 * RAD;
  const east = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along)), north = Math.asin(Math.sin(tilt) * Math.sin(along));
  const hour = (280.46062 + 360.98564737 * days + lon) * RAD - east;
  return Math.sin(lat * RAD) * Math.sin(north) + Math.cos(lat * RAD) * Math.cos(north) * Math.cos(hour) < Math.sin(-0.833 * RAD);
}
