/// <reference lib="webworker" />
/** Runs Kokoro, which makes speech from phonemes, and Misaki, which tells how words are pronounced. Their files are downloaded once and kept in the browser's cache. */
import { AutoTokenizer, StyleTextToSpeech2Model, Tensor, env } from '@huggingface/transformers';
import loader from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url';
import engine from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import { createEnglishG2P } from 'misaki-js';
import guessGb from 'misaki-js/data/bart-gb.bin?url';
import guessGbShape from 'misaki-js/data/bart-gb.json?url';
import guessUs from 'misaki-js/data/bart-us.bin?url';
import guessUsShape from 'misaki-js/data/bart-us.json?url';
import goldGb from 'misaki-js/data/gb_gold.json?url';
import silverGb from 'misaki-js/data/gb_silver.json?url';
import splitter from 'misaki-js/data/spacy-tokenizer.json?url';
import tagger from 'misaki-js/data/tagger.json?url';
import goldUs from 'misaki-js/data/us_gold.json?url';
import silverUs from 'misaki-js/data/us_silver.json?url';
import { trim } from './clips.ts';
import { ENGINE_CACHE, MODEL_CACHE, SPEAKER_CACHE } from './voice-files.ts';
import { forKokoro } from './voices.ts';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX', FROM = `https://huggingface.co/${MODEL}/resolve/main/`;
/** An address given by the bundler, which is relative to this file or to the site. */
const full = (url: string) => new URL(url, import.meta.url).href;
/** By the names Misaki knows them by. */
const WORDS: Record<string, string> = {
  'spacy-tokenizer.json': splitter, 'tagger.json': tagger, 'us_gold.json': goldUs, 'us_silver.json': silverUs, 'bart-us.json': guessUsShape, 'bart-us.bin': guessUs,
  'gb_gold.json': goldGb, 'gb_silver.json': silverGb, 'bart-gb.json': guessGbShape, 'bart-gb.bin': guessGb,
};
const OURS = new Set([engine, ...Object.values(WORDS)].map(full));

/** How much of each file has been downloaded. */
const got = new Map<string, number>();
function tell(file: string, bytes: number) {
  got.set(file, bytes);
  postMessage({ progress: [...got.values()].reduce((a, b) => a + b, 0) });
}
/** A file from the cache, or else downloaded into it. */
async function kept(name: string, url: string): Promise<Response> {
  const cache = await caches.open(name), there = await cache.match(url);
  if (there) return there;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The download failed (${r.status}).`);
  const bytes = await r.arrayBuffer();
  // Those of older versions of the app are of no more use.
  if (name === ENGINE_CACHE) for (const old of await cache.keys()) if (!OURS.has(old.url)) await cache.delete(old);
  await cache.put(url, new Response(bytes.slice(0), { headers: { 'content-type': r.headers.get('content-type') ?? '' } }));
  tell(url, bytes.byteLength);
  return new Response(bytes);
}

const words = createEnglishG2P({
  json: async (name) => (await kept(ENGINE_CACHE, full(WORDS[name]))).json(),
  binary: async (name) => (await kept(ENGINE_CACHE, full(WORDS[name]))).arrayBuffer(),
});
/** The largest files are only downloaded to `install`: otherwise it may be on the road, over a phone's connection. */
async function load(install: boolean) {
  const has = async (name: string, url: string) => await (await caches.open(name)).match(url) !== undefined;
  if (!install && !(await has(MODEL_CACHE, `${FROM}onnx/model_quantized.onnx`) && await has(ENGINE_CACHE, full(engine)))) throw new Error('missing');
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmBinary = await (await kept(ENGINE_CACHE, full(engine))).arrayBuffer();
  wasm.wasmPaths = { mjs: full(loader) };
  // The compact model on the processor is right everywhere. On some graphics chips the sound comes out as noise.
  const [model, tokenizer] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained(MODEL, { dtype: 'q8', device: 'wasm', progress_callback: (p) => { if (p.status === 'progress') tell(p.file, p.loaded); } }),
    AutoTokenizer.from_pretrained(MODEL),
  ]);
  return { model, tokenizer };
}
let ready: ReturnType<typeof load> | null = null;

/** A voice is a list of styles of this many numbers, one for each length of a phrase. */
const STYLE = 256;
const speakers = new Map<string, Float32Array>();
async function make(text: string, speaker: string, install: boolean): Promise<Float32Array> {
  ready ??= load(install);
  ready.catch(() => { ready = null; });
  const { model, tokenizer } = await ready, say = await words(speaker.startsWith('b') ? 'gb' : 'us');
  if (!speakers.has(speaker)) speakers.set(speaker, new Float32Array(await (await kept(SPEAKER_CACHE, `${FROM}voices/${speaker}.bin`)).arrayBuffer()));
  const { input_ids } = tokenizer(say(forKokoro(text)), { truncation: true });
  // There is a mark at each end.
  const at = STYLE * Math.min(Math.max(input_ids.dims.at(-1) - 2, 0), 509);
  const { waveform } = await model({ input_ids, style: new Tensor('float32', speakers.get(speaker)!.slice(at, at + STYLE), [1, STYLE]), speed: new Tensor('float32', [1], [1]) });
  return waveform.data;
}

onmessage = async ({ data: { id, text, speaker, install } }: MessageEvent<{ id: number; text: string; speaker: string; install: boolean }>) => {
  try {
    const clip = trim(await make(text, speaker, install));
    postMessage({ id, clip }, [clip.buffer]);
  } catch (e) { postMessage({ id, error: e instanceof Error ? e.message : String(e) }); }
};
