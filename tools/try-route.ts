/** Prints the routes in the terminal: node tools/try-route.ts "from" "to" [region] */
import { Engine } from '../src/engine.ts';
import { AVOID } from '../src/preferences.ts';
import { openStates } from './open-pack.ts';

const [from, to, region = 'austin'] = process.argv.slice(2);
const timed = <T>(what: string, act: () => T): T => { const t = performance.now(), r = act(); console.log(`${what}: ${Math.round(performance.now() - t)} ms`); return r; };
const engine = timed('Loaded', () => { const { roads, places } = openStates(region); return new Engine(roads, places); });
const [a, b] = [from, to].map((q) => {
  const p = timed(`Found ${q}`, () => engine.find(q, 1, { lon: -97.74, lat: 30.28 }))[0];
  if (!p) throw new Error(`Not found: ${q}`);
  console.log(`  ${p.title}, ${p.detail}`);
  return p;
});
for (const { route: r, note } of timed('Routes', () => engine.routes([a, b], AVOID))) {
  console.log(`\n${note || 'Alternative'}: ${(r.seconds / 60).toFixed(1)} min, ${(r.meters / 1609.344).toFixed(1)} mi, preferences +${r.penaltySeconds}s, searched ${r.explored} edges`);
  for (const s of r.steps) console.log(`  ${s.kind.padEnd(13)}${(s.name || '(unnamed)').padEnd(38)}${(s.meters / 1609.344).toFixed(2)} mi ${Math.round(s.seconds)}s${s.light ? ' light' : ''}`);
  for (const p of r.penalties) console.log(`    +${p.seconds}s ${p.reason} onto ${p.onto} (${p.lat.toFixed(5)}, ${p.lon.toFixed(5)})`);
}
