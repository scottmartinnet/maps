import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import sirv from 'sirv';
import { VitePWA } from 'vite-plugin-pwa';
import { rolldown } from 'rolldown';
import { type Connect, type Plugin, defineConfig } from 'vite';

/** Offers the maps built on this computer for download. The public site has its own public/maps.json (see tools/publish.ts). */
const packs: Plugin = { name: 'packs', configureServer: (server) => offer(server.middlewares), configurePreviewServer: (server) => offer(server.middlewares) };
function offer(site: Connect.Server) {
  site.use('/maps.json', (_, res) => { res.end(existsSync(CATALOG) ? readFileSync(CATALOG) : '{"from":"","packs":[]}'); });
  site.use('/packs', sirv('data/packs', { dev: true, onNoMatch: (_, res) => { res.statusCode = 404; res.end(); } }));
}
const CATALOG = 'data/packs/catalog.json';

/** The map library wants the address of its worker, which cannot be part of the code by itself. So here it is as text. */
const mapWorker: Plugin = {
  name: 'map-worker',
  resolveId: (id) => (id === 'virtual:map-worker' ? '\0map-worker' : null),
  async load(id) {
    if (id !== '\0map-worker') return null;
    const made = await rolldown({ input: 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs' }), { output } = await made.generate({ format: 'es', minify: true, codeSplitting: false });
    return `export default ${JSON.stringify(output[0].code)}`;
  },
};

/**
 * Keeps the app itself on the device, so that it opens without a connection. Maps are kept by the app. A new version is fetched
 * in the background and used the next time the app is opened, never during a trip.
 */
/** Only downloaded with a voice (see src/voice-worker.ts). */
const VOICE = ['{us,gb}_{gold,silver}', 'bart-*', 'spacy-tokenizer', 'tagger'].map((name) => `assets/${name}-*.json`);
const offline = VitePWA({
  registerType: 'prompt', injectRegister: 'inline',
  workbox: { inlineWorkboxRuntime: true, globPatterns: ['**/*.{html,js,mjs,css,woff2,json,png,svg,pbf,pmtiles}'], maximumFileSizeToCacheInBytes: 16e6, globIgnores: ['maps.json', ...VOICE], navigateFallbackDenylist: [/\/packs\//] },
  manifest: {
    name: 'Maps', short_name: 'Maps', display: 'standalone', background_color: '#edf2f4', theme_color: '#edf2f4',
    icons: [192, 512].map((n) => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })),
  },
});

export default defineConfig({
  // Works at any address, such as a folder of a site.
  base: './',
  define: { __BUILD__: JSON.stringify(execFileSync('git', ['describe', '--always', '--dirty'], { encoding: 'utf8' }).trim()) },
  plugins: [packs, mapWorker, offline],
  server: { watch: { ignored: ['**/data/**'] } },
  // One page, one script and one style sheet. The workers are inside, but nothing that is not text, such as fonts and pictures. What comes with a voice is apart, as it is large and seldom wanted.
  build: { chunkSizeWarningLimit: 6000, assetsInlineLimit: 0, rolldownOptions: { output: { codeSplitting: false } } },
  worker: { format: 'es', rolldownOptions: { output: { codeSplitting: false } } },
});
