import { STATES } from '../src/states.ts';

/** The maps on offer, and the states in them by their Geofabrik names. Austin alone is there because it is quick to build. */
/** By Geofabrik's name, such as "new-mexico". */
const CODES = Object.fromEntries(Object.entries(STATES).map(([code, name]) => [name.toLowerCase().replaceAll(' ', '-'), code]));
const REGIONS: Record<string, string> = {
  northeast: 'maine new-hampshire vermont massachusetts rhode-island connecticut new-york new-jersey pennsylvania',
  'mid-atlantic': 'delaware maryland district-of-columbia virginia west-virginia',
  southeast: 'kentucky tennessee north-carolina south-carolina georgia florida alabama mississippi',
  'great-lakes': 'ohio michigan indiana illinois wisconsin minnesota',
  plains: 'iowa missouri north-dakota south-dakota nebraska kansas',
  'south-central': 'texas oklahoma arkansas louisiana',
  mountain: 'montana idaho wyoming colorado utah nevada arizona new-mexico',
  pacific: 'washington oregon california-north california-south alaska hawaii',
  austin: 'austin',
};
const title = (id: string, joint = ' ') => id.split('-').map((w) => (w === 'of' ? w : w[0].toUpperCase() + w.slice(1))).join(joint);

export interface Region { id: string; name: string; states: string[]; /** The region it is a piece of. */ within?: string }
export function region(id: string): Region {
  if (!REGIONS[id]) throw new Error(`Unknown region "${id}". There are ${Object.keys(REGIONS).join(', ')}.`);
  return { id, name: title(id, id === 'mid-atlantic' ? '-' : ' '), states: REGIONS[id].split(' '), ...(id === 'austin' && { within: 'south-central' }) };
}
export const regionIds = Object.keys(REGIONS);

/** `half`: California is too large to build in one go, so it is cut in two along Geofabrik's line between its north and south. */
export interface State { id: string; name: string; code: string; half?: 'north' | 'south' }
export const NORTH = 'data/regions/norcal.poly';
export function state(id: string): State {
  if (id === 'austin') return { id, name: 'Austin', code: 'TX' };
  if (id === 'california-north' || id === 'california-south') return { id, name: 'California', code: 'CA', half: id === 'california-north' ? 'north' : 'south' };
  if (!CODES[id]) throw new Error(`Unknown state "${id}"`);
  return { id, name: title(id), code: CODES[id] };
}
/** Where the downloaded files of a state are. */
export const files = (id: string) => ({ osm: `data/osm/${id}.osm.pbf`, overture: `data/overture/${id.startsWith('california') ? 'california' : id}.json` });
