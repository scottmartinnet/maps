import sirv from 'sirv';
import { VitePWA } from 'vite-plugin-pwa';
import { type Plugin, defineConfig } from 'vite';

/** Offers the packs built on this computer for installing. They are large, so they stay out of the built site. */
const packs: Plugin = {
  name: 'packs',
  configureServer: (server) => { server.middlewares.use('/packs', serve()); },
  configurePreviewServer: (server) => { server.middlewares.use('/packs', serve()); },
};
const serve = () => sirv('data/packs', { dev: true, onNoMatch: (_, res) => { res.statusCode = 404; res.end(); } });

/**
 * Keeps the app itself on the device, so that it opens without a connection. Maps are kept by the app. A new version is fetched
 * in the background and used the next time the app is opened, never during a trip.
 */
const offline = VitePWA({
  registerType: 'prompt', injectRegister: 'script-defer',
  workbox: { globPatterns: ['**/*.{html,js,css,woff2,json,png,pbf}'], navigateFallbackDenylist: [/^\/packs\//] },
  manifest: {
    name: 'Maps', short_name: 'Maps', display: 'standalone', background_color: '#edf2f4', theme_color: '#edf2f4',
    icons: [192, 512].map((n) => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })),
  },
});

export default defineConfig({
  // Works at any address, such as a folder of a site.
  base: './',
  plugins: [packs, offline],
  server: { watch: { ignored: ['**/data/**'] } },
  worker: { format: 'es' },
});
