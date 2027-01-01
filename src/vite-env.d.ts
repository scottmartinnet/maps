/// <reference types="vite/client" />
/** The commit the app was built from. */
declare const __BUILD__: string;
/** The worker of the map library, as text (see vite.config.ts). */
declare module 'virtual:map-worker' { const code: string; export default code; }
