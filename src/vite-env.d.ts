/// <reference types="vite/client" />
/** The source of traffic named by TRAFFIC_SOURCE in .env.local, or null. See vite.config.ts. */
declare module 'virtual:traffic' {
  const source: ((areas: [west: number, south: number, east: number, north: number][]) => Promise<import('./traffic.ts').Traffic>) | null;
  export default source;
}
