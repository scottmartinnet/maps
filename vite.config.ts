import sirv from 'sirv';
import { dirname, resolve } from 'node:path';
import { VitePWA } from 'vite-plugin-pwa';
import { type Plugin, defineConfig, loadEnv } from 'vite';

/** Offers the packs built on this computer for installing. They are large, so they stay out of the built site. */
const packs: Plugin = {
  name: 'packs',
  configureServer: (server) => { server.middlewares.use('/packs', serve()); },
  configurePreviewServer: (server) => { server.middlewares.use('/packs', serve()); },
};
const serve = () => sirv('data/packs', { dev: true, onNoMatch: (_, res) => { res.statusCode = 404; res.end(); } });

/**
 * An optional source of live traffic, built into the app: a module named by TRAFFIC_SOURCE in .env.local.
 * It exports a function that takes areas, each as west, south, east, north, and gives Traffic (see src/traffic.ts).
 */
const traffic = (module: string | undefined): Plugin => ({
  name: 'traffic',
  resolveId: (id) => (id !== 'virtual:traffic' ? undefined : module ? resolve(module) : '\0traffic'),
  load: (id) => (id === '\0traffic' ? 'export default null;' : undefined),
});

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

export default defineConfig(({ mode }) => {
  const source = loadEnv(mode, process.cwd(), 'TRAFFIC_').TRAFFIC_SOURCE;
  return {
    plugins: [packs, traffic(source), offline],
    server: { watch: { ignored: ['**/data/**'] }, fs: { allow: ['.', ...(source ? [dirname(resolve(source))] : [])] } },
    worker: { format: 'es' },
  };
});
