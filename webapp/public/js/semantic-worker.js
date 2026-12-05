/**
 * Meaning-based search worker (Refs #38): embeds one query at a time with all-MiniLM-L6-v2 (int8 ONNX) through
 * Transformers.js on ONNX Runtime Web (WASM, one thread). Every file comes from this site (vendor/); no CDN, no
 * remote models. Runs off the main thread so typing and speech stay smooth.
 */
// Loaded on first use with a dynamic import, so a failed download (offline, blocked) is reported at once as an error
// message instead of a silent worker that never answers.
async function setup() {
  const { pipeline, env } = await import('../vendor/transformers/transformers.min.js');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = new URL('../vendor/models/', import.meta.url).pathname; // a path, not a full URL: a URL here is treated as remote and the tokenizer is skipped
  env.useBrowserCache = false; // the service worker / HTTP cache keep the files; no second copy
  env.useWasmCache = false; // load the ONNX Runtime files by URL (the blob: copy it would make is blocked by our CSP)
  env.backends.onnx.wasm.wasmPaths = { mjs: here('../vendor/transformers/ort-wasm-simd-threaded.mjs'), wasm: here('../vendor/transformers/ort-wasm-simd-threaded.wasm') };
  env.backends.onnx.wasm.numThreads = 1;
  return pipeline;
}
const here = (p) => new URL(p, import.meta.url).href;

let ready = null;
function load(model) {
  if (!ready) {
    ready = setup().then((pipeline) => pipeline('feature-extraction', model, {
      dtype: 'q8', device: 'wasm',
      progress_callback: (p) => { if (p && p.status === 'progress' && p.total) postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total }); },
    }));
    ready.catch(() => { ready = null; });
  }
  return ready;
}

self.onmessage = async (e) => {
  const { id, type, model, text } = e.data || {};
  try {
    const embed = await load(model);
    if (type === 'load') { postMessage({ id, type: 'ready' }); return; }
    const t0 = performance.now();
    const out = await embed(text, { pooling: 'mean', normalize: true });
    postMessage({ id, type: 'vector', vector: out.data, ms: performance.now() - t0 });
  } catch (err) {
    postMessage({ id, type: 'error', message: String((err && err.message) || err) });
  }
};
