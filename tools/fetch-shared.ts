/** Downloads what the builds of regions in GitHub share, so that the servers are asked only once: node tools/fetch-shared.ts all, or the name of a region. */
import { fetchFame } from './fame.ts';
import { fetchGeofabrik } from './fetch-region.ts';
import { region, regionIds } from './regions.ts';
import { fetchOutlines } from './state-line.ts';

const wanted = process.argv[2] ?? 'all';
// First, as it turns some computers of GitHub away.
await fetchGeofabrik((wanted === 'all' ? regionIds : [wanted]).flatMap((id) => region(id).states));
await fetchOutlines();
await fetchFame();
