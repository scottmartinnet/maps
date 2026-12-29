/// <reference lib="webworker" />
/** Runs Kokoro, which makes speech. Its files are downloaded once and kept in the browser's cache. */
import { env } from '@huggingface/transformers';
import loader from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url';
import engine from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import { KokoroTTS } from 'kokoro-js';
import { trim } from './clips.ts';
import { ENGINE_CACHE, MODEL_CACHE } from './voice-files.ts';
import { forKokoro } from './voices.ts';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX', WEIGHTS = `https://huggingface.co/${MODEL}/resolve/main/onnx/model_quantized.onnx`;
/** An address given by the bundler, which is relative to this file or to the site. */
const full = (url: string) => new URL(url, import.meta.url).href;
type Progress = (bytes: number) => void;

async function engineFile(tell: Progress | null): Promise<ArrayBuffer> {
  const url = full(engine), cache = await caches.open(ENGINE_CACHE), there = await cache.match(url);
  if (there) return there.arrayBuffer();
  if (!tell) throw new Error('missing');
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The download failed (${r.status}).`);
  const bytes = await r.arrayBuffer();
  // Those of older versions of the app are of no more use.
  for (const old of await cache.keys()) await cache.delete(old);
  await cache.put(url, new Response(bytes.slice(0), { headers: { 'content-type': 'application/wasm' } }));
  tell(bytes.byteLength);
  return bytes;
}
/** Without `tell`, nothing large is downloaded: it may be on the road, over a phone's connection. */
async function load(tell: Progress | null): Promise<KokoroTTS> {
  if (!tell && !await (await caches.open(MODEL_CACHE)).match(WEIGHTS)) throw new Error('missing');
  const wasm = env.backends.onnx.wasm!;
  let before = 0;
  wasm.wasmBinary = await engineFile(tell && ((bytes) => { before = bytes; tell(bytes); }));
  wasm.wasmPaths = { mjs: full(loader) };
  const got = new Map<string, number>();
  // The compact model on the processor is right everywhere. On some graphics chips the sound comes out as noise.
  return KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'wasm', progress_callback: (p) => {
    if (p.status !== 'progress') return;
    got.set(p.file, p.loaded);
    tell?.(before + [...got.values()].reduce((a, b) => a + b, 0));
  } });
}

let ready: Promise<KokoroTTS> | null = null;
onmessage = async ({ data: { id, text, speaker, install } }: MessageEvent<{ id: number; text: string; speaker: string; install: boolean }>) => {
  try {
    ready ??= load(install ? (bytes) => postMessage({ progress: bytes }) : null);
    ready.catch(() => { ready = null; });
    const { audio } = await (await ready).generate(forKokoro(text), { voice: speaker as 'af_heart' });
    const clip = trim(audio);
    postMessage({ id, clip }, [clip.buffer]);
  } catch (e) { postMessage({ id, error: e instanceof Error ? e.message : String(e) }); }
};
