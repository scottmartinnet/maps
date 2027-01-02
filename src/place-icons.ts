/** The pictures of places on the map: a white symbol on a round badge, whose color tells what kind of place it is. The symbols are those of Maki and Temaki. */
import type { LayerSpecification } from 'maplibre-gl';
import airport from '@mapbox/maki/icons/airport.svg?raw';
import animal from '@mapbox/maki/icons/dog-park.svg?raw';
import attraction from '@mapbox/maki/icons/attraction.svg?raw';
import bar from '@mapbox/maki/icons/bar.svg?raw';
import beach from '@mapbox/maki/icons/beach.svg?raw';
import building from '@mapbox/maki/icons/building.svg?raw';
import bus from '@mapbox/maki/icons/bus.svg?raw';
import cafe from '@mapbox/maki/icons/cafe.svg?raw';
import clothes from '@mapbox/maki/icons/clothing-store.svg?raw';
import college from '@mapbox/maki/icons/college.svg?raw';
import convenience from '@mapbox/maki/icons/convenience.svg?raw';
import fastFood from '@mapbox/maki/icons/fast-food.svg?raw';
import ferry from '@mapbox/maki/icons/ferry.svg?raw';
import forest from '@mapbox/maki/icons/park-alt1.svg?raw';
import garden from '@mapbox/maki/icons/garden.svg?raw';
import grocery from '@mapbox/maki/icons/grocery.svg?raw';
import hairdresser from '@mapbox/maki/icons/hairdresser.svg?raw';
import harbor from '@mapbox/maki/icons/harbor.svg?raw';
import library from '@mapbox/maki/icons/library.svg?raw';
import mountain from '@mapbox/maki/icons/mountain.svg?raw';
import museum from '@mapbox/maki/icons/museum.svg?raw';
import park from '@mapbox/maki/icons/park.svg?raw';
import post from '@mapbox/maki/icons/post.svg?raw';
import rail from '@mapbox/maki/icons/rail.svg?raw';
import restaurant from '@mapbox/maki/icons/restaurant.svg?raw';
import school from '@mapbox/maki/icons/school.svg?raw';
import stadium from '@mapbox/maki/icons/stadium.svg?raw';
import theatre from '@mapbox/maki/icons/theatre.svg?raw';
import toilet from '@mapbox/maki/icons/toilet.svg?raw';
import townHall from '@mapbox/maki/icons/town-hall.svg?raw';
import water from '@mapbox/maki/icons/drinking-water.svg?raw';
import zoo from '@mapbox/maki/icons/zoo.svg?raw';
import bench from '@rapideditor/temaki/icons/bench.svg?raw';
import books from '@rapideditor/temaki/icons/book_store.svg?raw';
import electronics from '@rapideditor/temaki/icons/electronic.svg?raw';
import sculpture from '@rapideditor/temaki/icons/sculpture.svg?raw';

type Time = 'day' | 'night';
/** The kinds of places as the map data names them, by what they have in common. `name` is the color of their names at night, where that of the badge is too dark. */
const GROUPS: { day: string; night: string; name: string; kinds: Record<string, string> }[] = [
  { day: '#2b8750', night: '#2c7a4d', name: '#6cc592', kinds: { beach, forest, marina: harbor, park, peak: mountain, zoo, garden, bench } },
  { day: '#3a67c8', night: '#3c62b0', name: '#8fb0f2', kinds: { aerodrome: airport, station: rail, bus_stop: bus, ferry_terminal: ferry } },
  { day: '#6a5b8f', night: '#655a85', name: '#b3a7d3', kinds: { stadium, university: college, library, school, animal, toilets: toilet, drinking_water: water, post_office: post, building, townhall: townHall } },
  { day: '#16799f', night: '#1f6f8f', name: '#74bfdc', kinds: { supermarket: grocery, convenience, books, beauty: hairdresser, electronics, clothes } },
  { day: '#c75f0a', night: '#ad5a1c', name: '#f0a877', kinds: { restaurant, fast_food: fastFood, cafe, bar } },
  { day: '#b8408f', night: '#9c4080', name: '#e593c8', kinds: { attraction, museum, theatre, artwork: sculpture } },
];
/** A layer of the map with these pictures, and the names of places in the colors of their badges. Others stay as they are. */
export function withIcons(l: LayerSpecification, time: Time): LayerSpecification {
  if (l.type !== 'symbol') return l;
  // Far away, towns have a dot, and capitals another one in it.
  if (l.id === 'places_locality') return { ...l, layout: { ...l.layout, 'icon-size': 1, 'icon-image': ['step', ['zoom'], ['case', ['==', ['get', 'capital'], 'yes'], `town-capital-${time}`, `town-plain-${time}`], 8, ''] } } as LayerSpecification;
  if (l.id !== 'pois') return l;
  const color = ['match', ['get', 'kind'], ...GROUPS.flatMap((g) => [Object.keys(g.kinds), time === 'day' ? g.day : g.name]), '#808a93'];
  return { ...l, layout: { ...l.layout, 'icon-image': ['concat', 'place-', ['get', 'kind'], `-${time}`] }, paint: { ...l.paint, 'text-color': color, 'text-halo-color': time === 'day' ? '#ffffff' : '#0b141c', 'text-halo-width': 1.4 } } as unknown as LayerSpecification;
}

/** Draws these when they are first needed. */
export function placeImage(id: string): { data: ImageData; options: { pixelRatio: number } } | null {
  const [, what, kind, time] = /^(place|town)-(\w+)-(day|night)$/.exec(id) ?? [];
  const group = GROUPS.find((g) => Object.hasOwn(g.kinds, kind));
  if (what !== 'town' && !group) return null;
  const ratio = 4, size = what === 'town' ? 8 : 20, canvas = document.createElement('canvas'), c = canvas.getContext('2d', { willReadFrequently: true })!;
  canvas.width = canvas.height = size * ratio;
  c.scale(ratio, ratio); c.translate(size / 2, size / 2);
  const dot = (color: string, radius: number) => { c.fillStyle = color; c.beginPath(); c.arc(0, 0, radius, 0, 7); c.fill(); };
  const night = time === 'night';
  if (!group) {
    dot(night ? '#a3b1bd' : '#5b6975', 3.5); dot(night ? '#0b141c' : '#ffffff', 2.3);
    if (kind === 'capital') dot(night ? '#a3b1bd' : '#5b6975', 1.2);
  } else {
    dot(night ? '#0b141c' : '#ffffff', 10); dot(night ? group.night : group.day, 9);
    // Symbols are drawn for 15 by 15 pixels.
    c.scale(0.8, 0.8); c.translate(-7.5, -7.5); c.fillStyle = night ? '#e8eef3' : '#ffffff';
    for (const path of new DOMParser().parseFromString(group.kinds[kind], 'image/svg+xml').querySelectorAll('path')) c.fill(new Path2D(path.getAttribute('d')!));
  }
  return { data: c.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: ratio } };
}
