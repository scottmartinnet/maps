/**
 * The layers of the background map and how they look, from the ground up. The tiles are those of Protomaps, whose documentation tells what is
 * in them: https://docs.protomaps.com/basemaps/layers. Which layers there are, and in which order, began as their style.
 */
import type { LayerSpecification } from 'maplibre-gl';
import { ITALIC, MEDIUM, REGULAR, SHIELDS } from './place-names.ts';
import { PLACE_KINDS, placeColors } from './place-icons.ts';
import { type Kind, edgeWidth, roadWidth } from './road-widths.ts';
import { APART, SHORT, STREET_NAMES, sizeOf } from './street-names.ts';

export type Time = 'day' | 'night';
/** `aerial`: what is left of the map over the pictures. `driving`: simpler, with larger names of streets. */
export interface Look { time: Time; aerial: boolean; driving: boolean }

/** By day pale and cool, by night deep blue. */
const COLORS = {
  day: {
    background: '#dfe6e8', earth: '#f1f4f3', buildings: '#dde4e6', park: '#bddcc3', wood: '#b9d9c0', scrub: '#c5dfcb', glacier: '#e7e7e7', sand: '#e2e0d7', beach: '#e8e4d0', zoo: '#cfe3d3',
    school: '#e8ebe6', hospital: '#f0e6e6', industrial: '#e6eaec', pedestrian: '#eceff0', aerodrome: '#dbe3ee', runway: '#eef2f5', pier: '#e0e0e0', water: '#a5cbe0', rail: '#a7b1b3',
    land: { grassland: '#d2efcf', barren: '#fff3d7', urban_area: '#e6e6e6', farmland: '#d8efd2', glacier: '#ffffff', scrub: '#eaefd2', other: '#c4e7d2' },
    /** Roads by how important they are, and all of them close up. */
    highway: '#8ba2b8', main: '#aebdca', second: '#bfccd6', third: '#ccd6de', minor: '#d9e1e6', close: '#c3d0da', small: '#e1e7ea', tunnel: '#d5d5d5', footbridge: '#ebebeb',
    edges: { highway: '#a4b6c4', major: '#b9c6d0', minor: '#c6d1d9', small: '#e0e0e0', bridge: '#e0e0e0', footbridge: '#e0e0e0', tunnel: '#e0e0e0' },
    place: '#2c3843', area: '#5b6975', state: '#7a8792', halo: '#ffffff', number: '#2c3843', shields: 1,
    street: '#3d4852', streetHalo: '#ffffff', address: '#91888b', addressHalo: '#ffffff', sea: '#728dd4', island: '#8f8f8f', islandHalo: '#e0e0e0', poiHalo: '#ffffff',
  },
  night: {
    background: '#0b141c', earth: '#111d28', buildings: '#0d1720', park: '#16302f', wood: '#142b2c', scrub: '#13282b', glacier: '#1c1c1c', sand: '#1b2a30', beach: '#1b2a30', zoo: '#142a2c',
    school: '#15222e', hospital: '#1c222f', industrial: '#14202b', pedestrian: '#15222d', aerodrome: '#172634', runway: '#24384a', pier: '#333333', water: '#1f3f5c', rail: '#000000',
    land: { grassland: '#1e291f', barren: '#262624', urban_area: '#1c1c1c', farmland: '#1f2420', glacier: '#2b2b2b', scrub: '#22241e', other: '#1c2925' },
    highway: '#6f8ba5', main: '#4e677d', second: '#40566a', third: '#33475a', minor: '#223442', close: '#3a5063', small: '#1f2f3c', tunnel: '#292929', footbridge: '#333333',
    edges: { highway: '#1f1f1f', major: '#1f1f1f', minor: '#1f1f1f', small: '#1f1f1f', bridge: '#1f1f1f', footbridge: '#2b2b2b', tunnel: '#141414' },
    place: '#e3eaf0', area: '#a3b1bd', state: '#8393a1', halo: '#0b141c', number: '#1b252e', shields: 0.8,
    street: '#dbe3ea', streetHalo: '#0b141c', address: '#525252', addressHalo: '#1f1f1f', sea: '#717784', island: '#525252', islandHalo: '#1f1f1f', poiHalo: '#0b141c',
  },
};
type Colors = (typeof COLORS)['day'];
export const background = (time: Time) => COLORS[time].background;
/** The colors of roads that what is painted on them is drawn with. */
export const roadClose = (time: Time) => ({ road: COLORS[time].close, service: COLORS[time].small });

type Json = unknown;
const get = (key: string) => ['get', key];
const linear = (...stops: Json[]) => ['interpolate', ['linear'], ['zoom'], ...stops], curved = (...stops: Json[]) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops];
/** One of these kinds. */
const among = (kinds: string[]) => ['in', get('kind'), ['literal', kinds]];
const isA = (kind: string) => ['==', get('kind'), kind];
type Layer = { id: string; type: string; 'source-layer': string; filter?: Json; minzoom?: number; maxzoom?: number; layout?: Record<string, Json>; paint?: Record<string, Json> };
const fill = (id: string, part: string, filter: Json, color: Json, opacity?: Json): Layer => ({ id, type: 'fill', 'source-layer': part, ...(filter ? { filter } : {}), paint: { 'fill-color': color, ...(opacity !== undefined ? { 'fill-opacity': opacity } : {}) } });
const line = (id: string, part: string, filter: Json, paint: Record<string, Json>, more: Partial<Layer> = {}): Layer => ({ id, type: 'line', 'source-layer': part, filter, paint, ...more });

/** What each kind of road is in the tiles. */
const ROADS: Record<Kind | 'other', Json[]> = {
  other: [among(['other', 'path']), ['!=', get('kind_detail'), 'pier']], minor: [isA('minor_road'), ['!=', get('kind_detail'), 'service']], minor_service: [isA('minor_road'), ['==', get('kind_detail'), 'service']],
  link: [['has', 'is_link']], major: [isA('major_road')], highway: [isA('highway'), ['!', ['has', 'is_link']]],
};
const GROUND = [['!', ['has', 'is_tunnel']], ['!', ['has', 'is_bridge']]], TUNNEL = [['has', 'is_tunnel']], BRIDGE = [['has', 'is_bridge']];
/** In tunnels and on bridges, service roads look like the other small ones. Ramps are also drawn on the ground, so that they have no gaps. */
const filterOf = (where: Json[], kind: Kind | 'other') => ['all', ...(where === GROUND && kind === 'link' ? [] : where), ...(where === GROUND ? ROADS[kind] : ROADS[kind].slice(0, kind === 'minor' || kind === 'other' ? 1 : undefined))];
/** From far away, the more important a road is the more it stands out. Close up they all have one color, so that they run into each other. */
function roadColor(kind: 'highway' | 'major' | 'link' | 'minor', c: Colors) {
  const major = (main: string) => ['match', get('kind_detail'), ['secondary', 'secondary_link'], c.second, ['tertiary', 'tertiary_link'], c.third, main];
  // Between cities, main roads are the only way, and in them only some of many.
  const stops = { highway: [14.5, c.highway], link: [11, c.main, 14.5, c.main], major: [9, major(c.highway), 12, major(c.main), 14.5, major(c.main)], minor: [12, c.minor, 14, c.third] }[kind];
  return linear(...stops, 16, c.close);
}
// Where a street ends on another one, its corners would stick out. Bridges and tunnels end where the road goes on.
const ROUND = { layout: { 'line-cap': 'round', 'line-join': 'round' } };
const road = (id: string, where: Json[], kind: Kind, color: Json, more: Partial<Layer> = {}) => line(id, 'roads', filterOf(where, kind), { 'line-color': color, 'line-width': roadWidth(kind) }, { ...(where === GROUND && ROUND), ...more });
const edge = (id: string, where: Json[], kind: Kind, color: Json, more: Partial<Layer> = {}, dashes?: number[]) =>
  line(id, 'roads', filterOf(where, kind), { 'line-color': color, ...(dashes && { 'line-dasharray': dashes }), 'line-gap-width': roadWidth(kind), 'line-width': edgeWidth }, { ...(where === GROUND && ROUND), ...more });

/** Its English name, and below that what it is called there if it is written in other letters, as far as those can be drawn. */
const NAME = ['concat', ['coalesce', get('name:en'), get('name'), ''], ...['', '2', '3'].map((n) => ['case', ['all', ['has', `script${n}`], ['has', `name${n}`], ['has', 'name:en'], ['is-supported-script', ['to-string', get(`name${n}`)]]], ['concat', '\n', get(`name${n}`)], ''])];
const label = (id: string, part: string, filter: Json, layout: Record<string, Json>, color: Json, halo: string, width: number, more: Partial<Layer> = {}): Layer =>
  ({ id, type: 'symbol', 'source-layer': part, filter, layout, paint: { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': width }, ...more });
/** The size of a name by how many people live there: at each zoom, from which rank on it is the larger of two. */
const byPeople = (...stops: [zoom: number, rank: number, small: number, large: number][]) => linear(...stops.flatMap(([zoom, rank, small, large]) => [zoom, ['case', ['>=', get('population_rank'), rank], large, small]]));
const FIRST = ['case', ['has', 'sort_key'], get('sort_key'), get('min_zoom')], STATES = ['==', get('kind_detail'), 4];
const street = (id: string, kinds: string[], c: Colors, driving: boolean, more: Json[] = []) => label(id, 'roads', ['all', among(kinds), ...more], {
  'symbol-sort-key': get('min_zoom'), 'symbol-placement': 'line', 'text-font': MEDIUM, 'text-field': SHORT, 'text-size': sizeOf(id, driving), 'symbol-spacing': APART,
}, c.street, c.streetHalo, 1.6, { minzoom: STREET_NAMES[id].from });

/** What is painted on roads, by where it goes. */
export interface OnRoads { below: LayerSpecification[]; ground: LayerSpecification[]; bridges: LayerSpecification[]; signs: LayerSpecification[] }
/**
 * All layers but the background. On the ground and on bridges, all edges come first and then all roads, so that a ramp runs into the road it
 * leads to instead of below it.
 */
export function mapLayers(source: string, look: Look, paint: OnRoads = { below: [], ground: [], bridges: [], signs: [] }): LayerSpecification[] {
  const c = COLORS[look.time], { land, edges: e } = c, { other, ...covers } = land, SMALL = { minzoom: 13 }, NEAR = { minzoom: 12 };
  const water = { 'text-font': ITALIC, 'text-field': NAME, 'text-letter-spacing': 0.1, 'text-max-width': 9 };
  const ours = (layers: Layer[]) => layers.map((l) => dressed({ ...l, source } as unknown as LayerSpecification, look));
  return [
    ...ours([
      fill('earth', 'earth', ['==', ['geometry-type'], 'Polygon'], c.earth),
      fill('landcover', 'landcover', null, ['match', get('kind'), ...Object.entries(covers).flat(), other], linear(5, 1, 7, 0)),
      fill('landuse_park', 'landuse', among(['national_park', 'park', 'cemetery', 'protected_area', 'nature_reserve', 'forest', 'golf_course', 'wood', 'scrub', 'grassland', 'grass', 'glacier', 'sand', 'military', 'naval_base', 'airfield']),
        ['match', get('kind'), 'wood', c.wood, ['scrub', 'grassland', 'grass'], c.scrub, 'glacier', c.glacier, 'sand', c.sand, ['military', 'naval_base', 'airfield'], c.zoo, c.park], linear(6, 0, 11, 1)),
      fill('landuse_urban_green', 'landuse', among(['allotments', 'village_green', 'playground']), c.park, 0.7),
      fill('landuse_hospital', 'landuse', isA('hospital'), c.hospital),
      fill('landuse_industrial', 'landuse', isA('industrial'), c.industrial),
      fill('landuse_school', 'landuse', among(['school', 'university', 'college']), c.school),
      fill('landuse_beach', 'landuse', isA('beach'), c.beach),
      fill('landuse_zoo', 'landuse', isA('zoo'), c.zoo),
      fill('landuse_aerodrome', 'landuse', isA('aerodrome'), c.aerodrome),
      line('roads_runway', 'roads', ['==', get('kind_detail'), 'runway'], { 'line-color': c.runway, 'line-width': curved(10, 0, 12, 4, 18, 30) }),
      line('roads_taxiway', 'roads', ['==', get('kind_detail'), 'taxiway'], { 'line-color': c.runway, 'line-width': curved(13, 0, 13.5, 1, 15, 6) }, SMALL),
      fill('landuse_runway', 'landuse', among(['runway', 'taxiway']), c.runway),
      fill('water', 'water', ['==', ['geometry-type'], 'Polygon'], c.water),
      line('water_stream', 'water', isA('stream'), { 'line-color': c.water, 'line-width': 0.5 }, { minzoom: 14 }),
      line('water_river', 'water', isA('river'), { 'line-color': c.water, 'line-width': curved(9, 0, 10, 0.4, 13, 1.2, 18, 12) }, { minzoom: 9 }),
      fill('landuse_pedestrian', 'landuse', among(['pedestrian', 'dam']), c.pedestrian),
      fill('landuse_pier', 'landuse', isA('pier'), c.pier),
      line('roads_tunnels_other_casing', 'roads', filterOf(TUNNEL, 'other'), { 'line-color': e.tunnel, 'line-gap-width': curved(14, 0, 20, 7) }),
      edge('roads_tunnels_minor_casing', TUNNEL, 'minor', e.tunnel, {}, [3, 2]),
      edge('roads_tunnels_link_casing', TUNNEL, 'link', e.tunnel, {}, [3, 2]),
      edge('roads_tunnels_major_casing', TUNNEL, 'major', e.tunnel, {}, [3, 2]),
      edge('roads_tunnels_highway_casing', TUNNEL, 'highway', e.tunnel, {}, [6, 0.5]),
      line('roads_tunnels_other', 'roads', filterOf(TUNNEL, 'other'), { 'line-color': c.tunnel, 'line-dasharray': [4.5, 0.5], 'line-width': curved(14, 0, 20, 7) }),
      ...(['minor', 'link', 'major', 'highway'] as const).map((kind) => road(`roads_tunnels_${kind}`, TUNNEL, kind, c.tunnel)),
      fill('buildings', 'buildings', among(['building', 'building_part']), c.buildings, 0.5),
      line('roads_pier', 'roads', ['==', get('kind_detail'), 'pier'], { 'line-color': c.pier, 'line-width': curved(12, 0, 12.5, 0.5, 20, 16) }),
      edge('roads_minor_service_casing', GROUND, 'minor_service', e.small, SMALL),
      edge('roads_minor_casing', GROUND, 'minor', e.minor),
      edge('roads_link_casing', GROUND, 'link', e.minor, SMALL),
      edge('roads_major_casing', GROUND, 'major', e.major, NEAR),
      edge('roads_highway_casing', GROUND, 'highway', e.highway, NEAR),
    ]),
    ...paint.below,
    ...ours([
      line('roads_other', 'roads', filterOf(GROUND, 'other'), { 'line-color': c.small, 'line-width': curved(14, 0.5, 20, 12) }),
      road('roads_link', GROUND, 'link', roadColor('link', c)),
      road('roads_minor_service', GROUND, 'minor_service', c.small),
      road('roads_minor', GROUND, 'minor', roadColor('minor', c)),
      road('roads_major', GROUND, 'major', roadColor('major', c)),
      road('roads_highway', GROUND, 'highway', roadColor('highway', c)),
    ]),
    ...paint.ground,
    ...ours([
      line('roads_rail', 'roads', isA('rail'), { 'line-dasharray': [0.3, 0.75], 'line-opacity': 0.5, 'line-color': c.rail, 'line-width': curved(3, 0, 6, 0.15, 18, 9) }),
      // Those of counties and cities are left out.
      ...[{ id: 'boundaries_country', filter: ['<=', get('kind_detail'), 2], width: 1.5 }, { id: 'boundaries', filter: STATES, width: 0.8 }].map(({ id, filter, width }) =>
        line(id, 'boundaries', filter, { 'line-color': c.state, 'line-width': width, 'line-dasharray': ['step', ['zoom'], ['literal', [2, 0]], 4, ['literal', [2, 1]]] })),
      line('roads_bridges_other_casing', 'roads', filterOf(BRIDGE, 'other'), { 'line-color': e.footbridge, 'line-gap-width': curved(14, 0, 20, 7) }, NEAR),
      ...(['link', 'minor', 'major', 'highway'] as const).map((kind) => edge(`roads_bridges_${kind}_casing`, BRIDGE, kind, e.bridge, NEAR)),
      line('roads_bridges_other', 'roads', filterOf(BRIDGE, 'other'), { 'line-color': c.footbridge, 'line-dasharray': [2, 1], 'line-width': curved(14, 0, 20, 7) }, NEAR),
      ...(['minor', 'link', 'major', 'highway'] as const).map((kind) => road(`roads_bridges_${kind}`, BRIDGE, kind, roadColor(kind, c), kind === 'highway' ? {} : NEAR)),
    ]),
    ...paint.bridges, ...paint.signs,
    ...ours([
      label('address_label', 'buildings', isA('address'), { 'symbol-placement': 'point', 'text-font': ITALIC, 'text-field': get('addr_housenumber'), 'text-size': 12 }, c.address, c.addressHalo, 1, { minzoom: 18 }),
      label('water_waterway_label', 'water', among(['river', 'stream']), { 'symbol-placement': 'line', 'text-font': ITALIC, 'text-field': NAME, 'text-size': 12, 'text-letter-spacing': 0.2 }, c.sea, c.water, 1, SMALL),
      // Bigger roads have their lanes painted close up, and mostly another road beside them that goes the other way.
      { id: 'roads_oneway', type: 'symbol', 'source-layer': 'roads', minzoom: 16, filter: ['all', ['==', get('oneway'), 'yes'], ['!=', get('kind'), 'highway'], ['!', ['has', 'is_link']]], layout: { 'symbol-placement': 'line', 'icon-image': `oneway-${look.time}`, 'symbol-spacing': 200, 'icon-size': 0.8 } },
      street('roads_labels_minor', ['minor_road', 'other', 'path'], c, look.driving),
      label('water_label_ocean', 'water', among(['sea', 'ocean', 'bay', 'strait', 'fjord']), { ...water, 'text-size': linear(3, 10, 10, 12), 'text-transform': 'uppercase' }, c.sea, c.water, 1),
      label('earth_label_islands', 'earth', isA('island'), { ...water, 'text-size': 10, 'text-max-width': 8 }, c.island, c.islandHalo, 1),
      label('water_label_lakes', 'water', among(['lake', 'water']), { ...water, 'text-size': linear(3, 10, 6, 12) }, c.sea, c.water, 1),
      {
        id: 'roads_shields', type: 'symbol', 'source-layer': 'roads', filter: ['all', among(['highway', 'major_road']), ['has', 'shield_text'], ['<=', ['length', get('shield_text')], 5]],
        layout: { ...SHIELDS, 'symbol-placement': 'line', 'icon-rotation-alignment': 'viewport', 'text-rotation-alignment': 'viewport' }, paint: { 'text-color': ['match', get('network'), 'US:I', '#ffffff', c.number], 'icon-opacity': c.shields },
      },
      // Nobody calls an interstate by its other name, and its sign is there.
      street('roads_labels_major', ['highway', 'major_road'], c, look.driving, [['!=', get('network'), 'US:I']]),
      label('pois', 'pois', ['all', among(PLACE_KINDS), ['>=', ['zoom'], get('min_zoom')]], {
        'icon-image': ['concat', 'place-', get('kind'), `-${look.time}`], 'text-font': REGULAR, 'text-justify': 'auto', 'text-field': NAME, 'text-size': linear(17, 10, 19, 16), 'text-max-width': 8, 'text-offset': [1.1, 0], 'text-variable-anchor': ['left', 'right'],
      }, placeColors(look.time), c.poiHalo, 1.4),
      label('places_subplace', 'places', among(['neighbourhood', 'macrohood']), {
        'symbol-sort-key': FIRST, 'text-field': NAME, 'text-font': MEDIUM, 'text-max-width': 7, 'text-letter-spacing': 0.1, 'text-padding': linear(5, 2, 8, 4, 12, 18, 15, 20), 'text-size': linear(11, 9.5, 14, 11.5, 18, 16), 'text-transform': 'uppercase',
      }, c.area, c.halo, 1.4),
      label('places_region', 'places', isA('region'), { 'symbol-sort-key': get('sort_key'), 'text-field': ['step', ['zoom'], ['coalesce', get('ref:en'), get('ref')], 4, NAME], 'text-font': MEDIUM, 'text-size': linear(3, 11, 7, 16), 'text-radial-offset': 0.2, 'text-anchor': 'center', 'text-transform': 'uppercase' }, c.state, c.halo, 1.4),
      label('places_locality', 'places', isA('locality'), {
        // Far away, towns have a dot, and capitals another one in it.
        'icon-image': ['step', ['zoom'], ['case', ['==', get('capital'), 'yes'], `town-capital-${look.time}`, `town-plain-${look.time}`], 8, ''], 'icon-padding': linear(0, 0, 8, 4, 10, 8, 12, 6, 22, 2),
        'text-field': NAME, 'text-font': MEDIUM, 'symbol-sort-key': FIRST, 'text-padding': linear(5, 3, 8, 7, 12, 11), 'text-size': byPeople([2, 13, 8, 13], [4, 13, 10, 15], [6, 12, 11, 17], [8, 11, 11, 18], [10, 9, 12, 20], [15, 8, 12, 22]),
        'text-justify': 'auto', 'text-variable-anchor': ['step', ['zoom'], ['literal', ['bottom', 'left', 'right', 'top']], 8, ['literal', ['center']]], 'text-radial-offset': 0.3,
      }, c.place, c.halo, 1.4),
      label('places_country', 'places', isA('country'), {
        'symbol-sort-key': FIRST, 'text-field': ['coalesce', get('name:en'), get('name'), ''], 'text-font': MEDIUM, 'text-size': byPeople([2, 10, 8, 12], [6, 8, 10, 18], [8, 7, 11, 20]), 'icon-padding': linear(0, 2, 14, 2, 16, 20, 17, 2, 22, 2), 'text-transform': 'uppercase',
      }, c.state, c.halo, 1.4),
    ]),
  ];
}

/** Buildings and built-up grounds, which are only blocks beside the road to a driver. Water and parks stay. */
export const BLOCKS = /^(buildings|address_label|landuse_(hospital|industrial|school|pedestrian|pier|zoo|aerodrome|runway))$/;
/**
 * What is left of the map over the pictures: borders, names, and roads as long as they are too small to be seen in the pictures themselves.
 * Each kind of road has its color, how much it covers at which zoom, and how wide it is.
 */
const OVER_ROADS: Record<string, { color: string; covers: number[]; wide: Json }> = {
  highway: { color: '#f7cf7d', covers: [5, 0.75, 12, 0.8, 14, 0.5, 17, 0.2, 18, 0], wide: curved(3, 0, 6, 1.1, 12, 1.6, 15, 5, 18, 15) },
  major: { color: '#f3dba6', covers: [7, 0.55, 12, 0.6, 14, 0.35, 16, 0.12, 17, 0], wide: linear(7, 0.7, 10, 1.1, 12, 1.6, 15, 3, 18, 13) },
  link: { color: '#f3dba6', covers: [13, 0.5, 16, 0.15, 17, 0], wide: curved(13, 0, 13.5, 1, 18, 11) },
  minor: { color: '#fff', covers: [12, 0, 13, 0.16, 15, 0.16, 16, 0], wide: curved(11, 0, 12.5, 0.5, 15, 2, 18, 11) },
};
const OVER_NAMES: Record<string, Json> = {
  water_waterway_label: '#b5dcf5', water_label_ocean: '#b5dcf5', water_label_lakes: '#b5dcf5', places_region: '#dfe3e8',
  pois: ['match', get('kind'), ['beach', 'forest', 'park', 'peak', 'zoo', 'garden'], '#a9e2ac', '#fff'],
};
export const leftOut = (id: string, { aerial, driving }: Look) => (aerial ? id === 'roads_oneway' || !(/label|^pois$|^places_|^boundaries|^roads_shields$/.test(id) || /^roads_(bridges_)?(highway|major|link|minor)$/.test(id)) : driving && BLOCKS.test(id));
/** A layer the way it is over the pictures and during a drive. */
function dressed(l: LayerSpecification, look: Look): LayerSpecification {
  if (leftOut(l.id, look)) return { ...l, layout: { ...l.layout, visibility: 'none' } } as LayerSpecification;
  if (!look.aerial || l.id === 'roads_shields') return l;
  if (l.type === 'symbol') return { ...l, paint: { 'text-color': OVER_NAMES[l.id] ?? '#fff', 'text-halo-color': '#0b141c', 'text-halo-width': 1.6 } } as LayerSpecification;
  // The map of the world is too coarse to lie on the pictures closer up.
  const { layout, ...plain } = l as LayerSpecification & { source: string }, covers = (stops: number[]) => linear(...(plain.source === 'world' ? [8, 0.6, 11, 0] : stops));
  const over = OVER_ROADS[/highway|major|link|minor/.exec(l.id)?.[0] ?? ''], country = l.id === 'boundaries_country';
  return { ...plain, paint: over ? { 'line-color': over.color, 'line-opacity': covers(over.covers), 'line-width': over.wide } : { 'line-color': '#fff', 'line-opacity': covers([0, country ? 0.8 : 0.5]), 'line-width': linear(...(country ? [3, 1, 8, 2] : [3, 0.7, 8, 1.5])) } } as LayerSpecification;
}
