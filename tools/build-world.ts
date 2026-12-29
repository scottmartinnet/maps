/**
 * Makes public/world.pmtiles, the coarse map of the world that comes with the app: node tools/build-world.ts
 * It is seldom worth doing again, as little of what it shows changes.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { fromVectorTileJs } from '@maplibre/vt-pbf';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { PMTILES, cut, run } from './fetch-region.ts';

const ZOOM = 5, FROM = 'data/basemap/world.pmtiles', TILES = 'data/basemap/world.mbtiles', TO = 'public/world.pmtiles';
/** What the style looks at. Names in all other languages are most of the original. */
const KEEP = new Set(['kind', 'kind_detail', 'sort_key', 'sort_rank', 'min_zoom', 'population', 'population_rank', 'capital', 'disputed', 'name', 'name:en', 'name2', 'name3',
  'pgf:name', 'pgf:name2', 'pgf:name3', 'script', 'script2', 'script3', 'ref:en', 'ref']);
/** Shapes that are smaller than this either way are left out: about two pixels, in parts of a tile. */
const SMALL = 16;
const span = (v: number[]) => Math.max(...v) - Math.min(...v);
const across = (ring: { x: number; y: number }[]) => Math.max(span(ring.map((p) => p.x)), span(ring.map((p) => p.y)));

if (!existsSync(FROM)) await cut(FROM, [`--maxzoom=${ZOOM}`]);
const all = readFileSync(FROM);
const world = new PMTiles({ getKey: () => FROM, getBytes: async (at, length) => ({ data: new Uint8Array(all.subarray(at, at + length)).buffer }) });
for (const f of [TILES, TO]) rmSync(f, { force: true });
const db = new DatabaseSync(TILES);
db.exec('CREATE TABLE metadata (name TEXT, value TEXT); CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB); BEGIN');
for (const [k, v] of Object.entries({ name: 'World', format: 'pbf', minzoom: '0', maxzoom: String(ZOOM), bounds: '-180,-85.051129,180,85.051129', json: '{"vector_layers":[]}' })) db.prepare('INSERT INTO metadata VALUES (?, ?)').run(k, v);
const add = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)');
for (let z = 0; z <= ZOOM; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) {
  const found = await world.getZxy(z, x, y);
  if (!found) continue;
  const tile = new VectorTile(new PbfReader(new Uint8Array(found.data)));
  // Land cover says much the same, in less detail.
  delete tile.layers.landuse;
  for (const layer of Object.values(tile.layers)) {
    const feature = layer.feature.bind(layer);
    layer.feature = (i) => {
      const f = feature(i);
      for (const k in f.properties) if (!KEEP.has(k)) delete f.properties[k];
      // The holes in a shape are smaller than it, so they go together with it.
      if (f.type === 3) { const rings = f.loadGeometry().filter((ring) => across(ring) >= SMALL); f.loadGeometry = () => rings; }
      return f;
    };
  }
  // Rows are counted from the bottom there.
  add.run(z, x, 2 ** z - 1 - y, gzipSync(fromVectorTileJs(tile), { level: 9 }));
}
db.exec('COMMIT');
db.close();
await run(PMTILES, ['convert', TILES, TO]);
rmSync(TILES);
