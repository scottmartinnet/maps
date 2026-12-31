/** Which things in OpenStreetMap the app has a use for. */
import type { Tags } from './graph-builder.ts';

export const KINDS = ['amenity', 'shop', 'leisure', 'tourism', 'office', 'healthcare', 'aeroway', 'railway', 'place', 'natural',
  'building', 'landuse', 'historic', 'craft', 'club', 'man_made', 'attraction', 'industrial'];
const CLUTTER = new Set(['bench', 'waste_basket', 'platform', 'switch', 'signal', 'level_crossing', 'crossing', 'taxiway', 'runway', 'rail', 'tree', 'parking_space']);
export const isAddress = (t: Tags) => t['addr:housenumber'] && t['addr:street'];
/** A door that visitors use. Most are only marked "yes". */
export const isDoor = (t: Tags) => ['main', 'yes', 'shop', 'secondary'].includes(t.entrance);
/** Signs and maps on a post. A visitor centre is a place. */
const isSign = (t: Tags) => t.tourism === 'information' && !['visitor_centre', 'office'].includes(t.information);
/** Most boundaries only divide the land. These are places to go to. */
const isPark = (t: Tags) => t.boundary === 'national_park' || t.boundary === 'protected_area';
export const isNamed = (t: Tags) => t.name && !isSign(t) && !t.highway && (!t.boundary || t.place || isPark(t)) && (isPark(t) || KINDS.some((k) => t[k] && !CLUTTER.has(t[k]))) && !KINDS.some((k) => CLUTTER.has(t[k]));
/** Where people walk or ride across a road. */
export const isCrossing = (t: Tags) => t.footway === 'crossing' || t.cycleway === 'crossing' || t.path === 'crossing';
