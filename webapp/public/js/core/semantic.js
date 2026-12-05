/**
 * Meaning-based search (Refs #38), the pure part shared by the build script (Node), the tests and the browser.
 * Model: sentence-transformers/all-MiniLM-L6-v2 (Apache-2.0), int8 ONNX export by Xenova, run with Transformers.js
 * (Apache-2.0) on ONNX Runtime Web (MIT). Everything is self-hosted under public/vendor/; nothing leaves the phone.
 * Programme vectors are precomputed per edition (scripts/build-embeddings.mjs); only the query is embedded on the device.
 *
 * Each paper has a title(+keywords) vector (kind 'p') and, when an official abstract is bundled, a separate
 * abstract vector (kind 'a', same id). Sessions keep a single title vector (kind 's'). Search scores a paper as
 * a title-favouring blend of the two (DEFAULT_BLEND), so abstract-only wording can still surface a paper without
 * pulling title/session ranking off course the way a single mixed vector did.
 */

export const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDINGS_FORMAT = 'mochi.embeddings.v2';
/** Below this cosine similarity a "related by meaning" hit is not shown (tuned on the eval set, scripts/eval-semantic.mjs). */
export const MIN_SCORE = 0.3;

/**
 * Score a paper from its title and abstract cosines. `max-offset` keeps the title score when it is close, but
 * lets a clearly better abstract match through (offset 0.03 was chosen on the #38 train split, using abstract-only queries only to break ties among configs that tied on train and held-out; see scripts/tune-blend.mjs).
 * Modes: 'title' | 'max' | 'max-offset' | 'weighted' | 'max-scale'.
 */
export const DEFAULT_BLEND = { mode: 'max-offset', offset: 0.03, title: 0.7, abstract: 0.3 };

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** A long abstract is trimmed so it still fits MiniLM's 256-token window (used only for the abstract vector). */
const clip = (s, n = 1200) => {
  const t = clean(s);
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut);
};
const stripTeX = (s) => clean(String(s || '').replace(/\\(?:textit|textbf|emph|mathrm|textrm|cite|ref)\{([^}]*)\}/g, '$1'));

/** Text embedded for a paper's title vector: title and keywords only (no abstract). */
export const paperText = (it) => clean(`${it.title}${it.keywords && it.keywords.length ? `. ${it.keywords.join(', ')}` : ''}`);
/** Text embedded for a paper's abstract vector; empty when the programme has no official abstract. */
export const paperAbstractText = (it) => (it.abstract ? clip(stripTeX(it.abstract)) : '');
/** Text embedded for a session: its title (session types such as "Papers" add nothing). */
export const sessionText = (s) => clean(s.title);
/** A query as the model should see it: command words are already stripped by the caller. */
export const queryText = (q) => clean(q).replace(/^(papers?|talks?|sessions?|work|research|things)\s+(about|on|related to|for)\s+/i, '');

export function blendScores(titleScore, abstractScore, blend = DEFAULT_BLEND) {
  const hasT = Number.isFinite(titleScore);
  const hasA = Number.isFinite(abstractScore);
  if (!hasT && !hasA) return -Infinity;
  if (!hasA) return titleScore;
  if (!hasT) return abstractScore;
  const mode = (blend && blend.mode) || 'max-offset';
  if (mode === 'title') return titleScore;
  if (mode === 'weighted') {
    const tw = blend.title ?? 0.7;
    const aw = blend.abstract ?? 0.3;
    return tw * titleScore + aw * abstractScore;
  }
  if (mode === 'max-scale') return Math.max(titleScore, (blend.abstract ?? 0.9) * abstractScore);
  if (mode === 'max') return Math.max(titleScore, abstractScore);
  return Math.max(titleScore, abstractScore - (blend.offset ?? 0.05));
}

/** L2-normalized float vectors -> one int8 block (global scale keeps cosine order). */
export function quantize(vecs) {
  let max = 0;
  for (const v of vecs) for (let i = 0; i < v.length; i++) max = Math.max(max, Math.abs(v[i]));
  const scale = max > 0 ? 127 / max : 1;
  const dim = vecs.length ? vecs[0].length : 0;
  const data = new Int8Array(vecs.length * dim);
  vecs.forEach((v, k) => { for (let i = 0; i < dim; i++) data[k * dim + i] = Math.max(-127, Math.min(127, Math.round(v[i] * scale))); });
  return { scale, data };
}

/** meta (embeddings.json) + bytes (embeddings.i8) -> index. Duplicate ids are allowed (title 'p' then abstract 'a'). */
export function makeIndex(meta, bytes) {
  const data = bytes instanceof Int8Array ? bytes : new Int8Array(bytes.buffer || bytes, bytes.byteOffset || 0, meta.count * meta.dim);
  if (data.length !== meta.count * meta.dim) throw new Error('embeddings file does not match its header');
  const pos = new Map();
  for (let i = 0; i < meta.ids.length; i++) if (!pos.has(meta.ids[i])) pos.set(meta.ids[i], i);
  return { meta, data, dim: meta.dim, pos };
}

/**
 * Cosine similarity of the query (normalized float) with every vector; best first.
 * kinds: 'p' title vectors, 'a' abstract vectors, 's' sessions.
 * With no `kind` filter, papers with both vectors are scored once via blendScores (DEFAULT_BLEND);
 * the returned kind for a paper is always 'p'. Pass `blend` to override (used by the tuner).
 */
export function nearest(index, qvec, { k = 10, kind = '', blend = DEFAULT_BLEND } = {}) {
  const { data, dim, meta } = index;
  const out = [];
  const inv = 1 / meta.scale;
  if (kind) {
    for (let n = 0; n < meta.count; n++) {
      if (meta.kinds[n] !== kind) continue;
      let dot = 0;
      const o = n * dim;
      for (let i = 0; i < dim; i++) dot += data[o + i] * qvec[i];
      out.push({ id: meta.ids[n], kind: meta.kinds[n], score: dot * inv });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, k);
  }
  const title = new Map();
  const abs = new Map();
  const sess = new Map();
  for (let n = 0; n < meta.count; n++) {
    let dot = 0;
    const o = n * dim;
    for (let i = 0; i < dim; i++) dot += data[o + i] * qvec[i];
    const score = dot * inv;
    const id = meta.ids[n];
    const kn = meta.kinds[n];
    if (kn === 'a') abs.set(id, score);
    else if (kn === 's') sess.set(id, score);
    else title.set(id, score);
  }
  for (const [id, t] of title) {
    const a = abs.has(id) ? abs.get(id) : undefined;
    out.push({ id, kind: 'p', score: blendScores(t, a, blend), titleScore: t, abstractScore: a });
  }
  for (const [id, a] of abs) {
    if (title.has(id)) continue;
    out.push({ id, kind: 'p', score: blendScores(undefined, a, blend), titleScore: undefined, abstractScore: a });
  }
  for (const [id, s] of sess) out.push({ id, kind: 's', score: s });
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, k);
}

/**
 * Hybrid list: keyword results first (they always win), then meaning hits not already listed, above MIN_SCORE.
 * keyword: { papers: [{ item }], sessions: [{ session }] }; hits: nearest() output. Returns the meaning additions:
 * { papers: [{ item, slots, why: 'meaning', score }], sessions: [{ session, score }] } (one entry per paper).
 */
export function meaningAdditions(model, keyword, hits, { papers = 8, sessions = 3, minScore = MIN_SCORE } = {}) {
  const havePaper = new Set((keyword.papers || []).map((r) => model.paperKey(r.item)));
  const haveSession = new Set((keyword.sessions || []).map((r) => r.session.id));
  const addP = []; const addS = [];
  for (const h of hits) {
    if (h.score < minScore) break;
    if (h.kind === 'p' && addP.length < papers) {
      const it = model.item(h.id);
      if (!it || havePaper.has(model.paperKey(it))) continue;
      havePaper.add(model.paperKey(it));
      addP.push({ item: model.slotsOf(it)[0] || it, slots: model.slotsOf(it), why: 'meaning', score: h.score });
    } else if (h.kind === 's' && addS.length < sessions) {
      const s = model.session(h.id);
      if (!s || haveSession.has(s.id)) continue;
      haveSession.add(s.id);
      addS.push({ session: s, score: h.score });
    }
  }
  return { papers: addP, sessions: addS };
}
