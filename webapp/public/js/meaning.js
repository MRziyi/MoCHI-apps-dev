/**
 * Search by meaning, browser side (Refs #38). Optional: off until the user turns it on in Settings (the model is a
 * one-time ~38 MB download from this site). The app never waits for it: keyword (UIST) results show at once, and
 * "related by meaning" results are added when they are ready. Any failure, or a query slower than QUERY_TIMEOUT,
 * leaves keyword-only search.
 */
import { MODEL_ID, makeIndex, nearest, meaningAdditions, queryText } from './core/semantic.js';

export const DOWNLOAD_MB = 38; // model 23 MB + ONNX Runtime WASM 14 MB + Transformers.js 0.5 MB + tokenizer 0.7 MB
const LOAD_TIMEOUT = 120000;
const QUERY_TIMEOUT = 2500;

let worker = null; let seq = 0; const waiting = new Map();
const listeners = new Set();
const st = { status: 'idle', progress: 0, error: '', lastMs: null, indexes: new Map() };
const emit = () => listeners.forEach((f) => { try { f({ ...st }); } catch { /* */ } });
export const onMeaning = (f) => { listeners.add(f); return () => listeners.delete(f); };
export const meaningState = () => ({ ...st });

function call(msg, timeout) {
  if (!worker) {
    worker = new Worker(new URL('./semantic-worker.js', import.meta.url), { type: 'module' });
    const bytes = new Map();
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'progress') {
        bytes.set(m.file, [m.loaded, m.total]);
        let a = 0; let b = 0; for (const [l, t] of bytes.values()) { a += l; b += t; }
        st.progress = b ? a / b : 0; emit(); return;
      }
      const w = waiting.get(m.id); if (!w) return;
      waiting.delete(m.id); clearTimeout(w.timer);
      if (m.type === 'error') w.reject(new Error(m.message)); else w.resolve(m);
    };
    worker.onerror = (e) => { st.status = 'failed'; st.error = e.message || 'worker error'; emit(); for (const w of waiting.values()) w.reject(new Error(st.error)); waiting.clear(); };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('timeout')); }, timeout);
    waiting.set(id, { resolve, reject, timer });
    worker.postMessage({ ...msg, id, model: MODEL_ID });
  });
}

/** Download (once) and start the model. Resolves true when ready, false when it could not load. */
export async function prepareMeaning() {
  if (st.status === 'ready') return true;
  if (st.status === 'loading') return st.loading;
  st.status = 'loading'; st.progress = 0; st.error = ''; emit();
  st.loading = call({ type: 'load' }, LOAD_TIMEOUT).then(() => { st.status = 'ready'; emit(); return true; })
    .catch((e) => { st.status = 'failed'; st.error = e.message; emit(); return false; });
  return st.loading;
}

async function indexFor(M, base) {
  const ed = M.edition.id;
  if (!st.indexes.has(ed)) {
    st.indexes.set(ed, (async () => {
      const [meta, bytes] = await Promise.all([
        fetch(`${base}data/${ed}/embeddings.json`).then((r) => { if (!r.ok) throw new Error(`embeddings ${r.status}`); return r.json(); }),
        fetch(`${base}data/${ed}/embeddings.i8`).then((r) => { if (!r.ok) throw new Error(`embeddings ${r.status}`); return r.arrayBuffer(); }),
      ]);
      if (meta.model !== MODEL_ID) throw new Error('embeddings were built with another model');
      return makeIndex(meta, new Int8Array(bytes));
    })());
    st.indexes.get(ed).catch(() => st.indexes.delete(ed));
  }
  return st.indexes.get(ed);
}

/**
 * Meaning additions for q, given the keyword results already on screen. Null when unavailable (keyword-only).
 * keyword: { papers: [{ item }], sessions: [{ session }] }
 */
/** Embed one query with the on-device model. Null when the model is off, still loading, or failed. */
export async function embedQuery(text) {
  const q = queryText(text);
  if (q.length < 2) return null;
  if (!(await prepareMeaning())) return null;
  try {
    const res = await call({ type: 'embed', text: q }, QUERY_TIMEOUT);
    st.lastMs = res.ms; emit();
    return res.vector;
  } catch (e) {
    st.error = e.message; emit();
    return null;
  }
}

/** Precomputed programme index for M, or null. */
export async function meaningIndex(M, base = '') {
  if (!(await prepareMeaning())) return null;
  try { return await indexFor(M, base); } catch (e) { st.error = e.message; emit(); return null; }
}

export async function searchByMeaning(M, q, keyword, { base = '', papers = 8, sessions = 3 } = {}) {
  const text = queryText(q);
  if (text.length < 3) return null;
  if (!(await prepareMeaning())) return null;
  try {
    const [index, res] = await Promise.all([indexFor(M, base), call({ type: 'embed', text }, QUERY_TIMEOUT)]);
    st.lastMs = res.ms; emit();
    return meaningAdditions(M, keyword, nearest(index, res.vector, { k: 80 }), { papers, sessions });
  } catch (e) {
    st.error = e.message; emit();
    return null;
  }
}

/**
 * Cosine similarity of `text` with the given papers (ids of any of their slots), or null. Only when the model is
 * ALREADY loaded on this phone: it never starts a download (used as a tie-breaker by the poster scan).
 */
export async function meaningScores(M, text, ids, { base = '' } = {}) {
  if (st.status !== 'ready' || !text || !ids.length) return null;
  try {
    const [index, res] = await Promise.all([indexFor(M, base), call({ type: 'embed', text: queryText(text) }, QUERY_TIMEOUT)]);
    const byKey = new Map();
    index.meta.ids.forEach((id, n) => { if (index.meta.kinds[n] === 'p') { const it = M.item(id); if (it) byKey.set(M.paperKey(it), n); } });
    const out = {};
    for (const id of ids) {
      const it = M.item(id); const n = it ? byKey.get(M.paperKey(it)) : undefined;
      if (n === undefined) continue;
      let dot = 0; const o = n * index.dim;
      for (let i = 0; i < index.dim; i += 1) dot += index.data[o + i] * res.vector[i];
      out[id] = dot / index.meta.scale;
    }
    return out;
  } catch { return null; }
}
