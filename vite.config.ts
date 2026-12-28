import sirv from 'sirv';
import { resolve } from 'node:path';
import { type Connect, type Plugin, defineConfig, loadEnv } from 'vite';

/** Offers the packs built on this computer for installing. They are large, so they stay out of the built site. */
const packs: Plugin = {
  name: 'packs',
  configureServer: (server) => { server.middlewares.use('/packs', serve()); },
  configurePreviewServer: (server) => { server.middlewares.use('/packs', serve()); },
};
const serve = () => sirv('data/packs', { dev: true, onNoMatch: (_, res) => { res.statusCode = 404; res.end(); } });

/**
 * An optional source of live traffic: a module named by TRAFFIC_SOURCE in .env.local.
 * It exports a function that takes areas, each as west, south, east, north, and gives Traffic (see src/traffic.ts).
 */
function traffic(module: string | undefined): Plugin {
  const answer: Connect.NextHandleFunction = async (req, res) => {
    const reply = (status: number, body: unknown) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
    if (!module || req.method !== 'POST') { reply(200, { ready: Boolean(module) }); return; }
    try {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part as Buffer);
      reply(200, await (await import(resolve(module))).default(JSON.parse(Buffer.concat(parts).toString())));
    } catch (e) { console.error(e); reply(502, { error: String(e) }); }
  };
  return {
    name: 'traffic',
    configureServer: (server) => { server.middlewares.use('/traffic', answer); },
    configurePreviewServer: (server) => { server.middlewares.use('/traffic', answer); },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [packs, traffic(loadEnv(mode, process.cwd(), 'TRAFFIC_').TRAFFIC_SOURCE)],
  server: { watch: { ignored: ['**/data/**'] } },
  worker: { format: 'es' },
}));
