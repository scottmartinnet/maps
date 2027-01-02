/** Which of the maps on offer a spot is on. */

/** Made by tools/build-region-rows.ts. Each row has where a region begins, in steps from the one before, and which one: 0 is none. */
export interface RegionRows { step: number; west: number; south: number; ids: string[]; rows: number[][] }

/** "south-central" is called South Central. */
export const regionName = (id: string) => id.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(id === 'mid-atlantic' ? '-' : ' ');

export function regionAt({ step, west, south, ids, rows }: RegionRows, lon: number, lat: number): string | null {
  // Alaska and Hawaii are far from all others, so they need no rows.
  if ((lat > 50 && lon < -129) || (lat < 30 && lon < -150) || (lat > 50 && lon > 170)) return 'pacific';
  const row = rows[Math.floor((lat - south) / step)], x = (lon - west) / step;
  if (!row || x < 0) return null;
  let at = 0, found = 0;
  for (let i = 0; i < row.length; i += 2) { at += row[i]; if (at > x) break; found = row[i + 1]; }
  return ids[found - 1] ?? null;
}
