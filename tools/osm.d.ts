declare module 'osm-pbf-parser-node' {
  export function createOSMStream(path: string, options?: { withTags?: boolean; withInfo?: boolean }): AsyncIterable<unknown>;
  export function parse(block: Uint8Array, options: { withTags?: boolean; withInfo?: boolean }): unknown[];
}
declare module 'osm-pbf-parser-node/proto/fileformat.js' {
  export const Blob: { read(p: unknown): { zlib_data: Uint8Array } };
  export const BlobHeader: { read(p: unknown): { type: string; datasize: number } };
}
declare module 'osm-pbf-parser-node/proto/osmformat.js' {
  export const PrimitiveBlock: { read(p: unknown): {
    stringtable: { s: Buffer[] }; granularity: number; lat_offset: number; lon_offset: number;
    primitivegroup: { nodes?: unknown[]; dense?: { id: number[]; lat: number[]; lon: number[]; keys_vals: number[] } }[];
  } };
}
