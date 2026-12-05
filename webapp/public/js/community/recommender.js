/**
 * Recommender v2 for Community (issue #110): who to put around a centre person, and why.
 *
 * v1 (community-match.js groupMatches) ranks every CHI 2023–2026 author by how much their words overlap with
 * the centre's, scaled by how alike their research areas are. That finds people who already think alike.
 *
 * v2 keeps that as "common ground" and adds two things from the critical-thinking literature, following
 * Perspectra (Liu et al., CHI 2026, doi:10.1145/3772318.3791560): users who choose *which* experts to consult,
 * and who meet dissenting, interdisciplinary perspectives instead of agreeable ones, think more critically.
 * Diverse perspectives matter more than more of the same (Page, 2007, "The Difference").
 *
 * - Lenses the user chooses (user control, "choose your experts"):
 *     common      people who work on the same problems (v1 behaviour)
 *     complement  same problems, different methods or populations: productive friction, a likely debate
 *     bridge      a shared topic from a different research area: a weak tie across a structural hole
 *                 (Granovetter, 1973; Burt, 1992)
 * - Every list is diversified with Maximal Marginal Relevance (Carbonell & Goldstein, 1998), so 15 people on a
 *   map are not 15 near-copies of one profile.
 * - Every recommendation carries its reasons, typed as argument parts: common ground (shared topic), contrast
 *   (different method or population) and bridge (different area). The card can say *why*, and raters can check it.
 *
 * Pure: reads the engine from buildEngine(); no DOM, no network. Same inputs, same output.
 */
import { METHODS, POPULATIONS } from './date-questions.js';

export const LENSES = [
  { id: 'common', label: 'Common ground', blurb: 'Same problems, similar work' },
  { id: 'complement', label: 'Different angles', blurb: 'Same problems, different methods or people studied' },
  { id: 'bridge', label: 'Across areas', blurb: 'A shared topic, from another research area' },
];

/** Tunable weights, in one place so the benchmark can sweep them. */
export const WEIGHTS = {
  areaFloor: 0.5,     // common: a pair with no area in common keeps half its word score (as v1)
  contrastFloor: 0.6, // complement: a pair with the same methods and populations keeps 60%
  unknownContrast: 0.25, // complement: contrast assumed when a profile names no method or population
  bridgeMaxArea: 0.8, // bridge: skip pairs whose area mixes are this alike or more
  bridgeMinRel: 0.25, // bridge: keep pairs with at least a quarter of the best cross-area word overlap (benchmark sweep)
  mmrLambda: 0.75,    // diversity: 1 = pure relevance, 0 = pure novelty
  pool: 400,          // candidates scored in detail (by word overlap)
  mmrTop: 30,         // diversify the first 30 (the map and the first Next taps); the rest stay in score order
};

const norm = (m) => {
  let s = 0;
  m.forEach((v) => { s += v * v; });
  s = Math.sqrt(s) || 1;
  m.forEach((v, k) => m.set(k, v / s));
  return m;
};

/** Methods and populations named in a person's abstracts (the same detectors the conversation starters use). */
export function facetsOf(engine, r) {
  if (r.facets) return r.facets;
  const methods = new Set(); const pops = new Set();
  for (const i of r.docs) {
    const text = `${engine.P[i].title}. ${engine.P[i].abstract || ''}`;
    for (const [name, re] of METHODS) if (re.test(text)) methods.add(name);
    for (const [name, re] of POPULATIONS) if (re.test(text)) pops.add(name);
  }
  return (r.facets = { methods, pops });
}

const jaccardDistance = (a, b) => {
  if (!a.size || !b.size) return null;
  let both = 0;
  a.forEach((x) => { if (b.has(x)) both += 1; });
  return 1 - both / (a.size + b.size - both);
};

/** How differently two people work: mean distance of their methods and their populations, or null if unknown. */
export function contrastOf(engine, a, b) {
  const fa = facetsOf(engine, a); const fb = facetsOf(engine, b);
  const parts = [jaccardDistance(fa.methods, fb.methods), jaccardDistance(fa.pops, fb.pops)].filter((x) => x != null);
  return parts.length ? parts.reduce((s, x) => s + x, 0) / parts.length : null;
}

/** The blended interest of the centre and the people the user added (the centre counts half once others join). */
function groupVectors(engine, centre, picked) {
  const v = new Map(); const t = new Map();
  const add = (into, vec, w) => vec.forEach((x, k) => into.set(k, (into.get(k) || 0) + x * w));
  const wc = picked.length ? 0.5 : 1;
  add(v, engine.personVec(centre), wc); add(t, engine.themeVec(centre), wc);
  for (const p of picked) { add(v, engine.personVec(p), 0.5 / picked.length); add(t, engine.themeVec(p), 0.5 / picked.length); }
  return { v: norm(v), t: norm(t) };
}

/** Score one candidate under a lens. Returns { score, parts } or null when the lens does not apply. */
export function lensScore(lens, { rel, area, contrast }, { bestRel = 1, w = WEIGHTS } = {}) {
  if (rel <= 0) return null;
  const common = rel * (w.areaFloor + (1 - w.areaFloor) * area);
  if (lens === 'common') return { score: common };
  if (lens === 'complement') {
    const c = contrast == null ? w.unknownContrast : contrast;
    return { score: common * (w.contrastFloor + (1 - w.contrastFloor) * c) };
  }
  if (lens === 'bridge') {
    if (area >= w.bridgeMaxArea || rel < w.bridgeMinRel * bestRel) return null;
    return { score: rel * (1 - area) };
  }
  throw new Error(`unknown lens ${lens}`);
}

/** Why this person: typed reasons, each with plain text for the card and a kind for coding and evaluation. */
export function reasonsFor(engine, centre, c, { lens, area, contrast, topics = engine.sharedTopics(centre, c) }) {
  const out = [];
  if (topics.length) out.push({ kind: 'common', text: `Both write about ${topics.join(', ')}`, topics });
  const fa = facetsOf(engine, centre); const fc = facetsOf(engine, c);
  const mOnly = [...fc.methods].find((m) => !fa.methods.has(m));
  const mMine = [...fa.methods].find((m) => !fc.methods.has(m));
  if (mOnly && mMine) out.push({ kind: 'method', text: `${c.name.split(' ')[0]} uses ${mOnly}; ${centre.name.split(' ')[0]} uses ${mMine}`, theirs: mOnly, mine: mMine });
  const pOnly = [...fc.pops].find((p) => !fa.pops.has(p));
  if (pOnly && fa.pops.size) out.push({ kind: 'population', text: `${c.name.split(' ')[0]} studies ${pOnly}`, theirs: pOnly });
  if (area < 0.5 && c.mainTheme && centre.mainTheme && c.mainTheme !== centre.mainTheme) {
    out.push({ kind: 'bridge', text: `From ${c.mainTheme}`, from: centre.mainTheme, to: c.mainTheme });
  }
  // put the lens's own reason first
  const lead = { common: 'common', complement: contrast != null ? 'method' : 'common', bridge: 'bridge' }[lens];
  out.sort((x, y) => (y.kind === lead) - (x.kind === lead));
  return out;
}

/**
 * Recommend people around a centre person.
 * opts: lens ('common' | 'complement' | 'bridge'), picked (people the user added), n (list length),
 * hideCoauthors (skip the centre's co-authors), lambda (MMR), weights (override WEIGHTS for a sweep).
 * Returns [{ other, score, lens, rel, area, contrast, reasons, topics, pair, cowrote }], best first.
 */
export function recommend(engine, centre, { lens = 'common', picked = [], n = 15, hideCoauthors = true, lambda, weights } = {}) {
  const w = { ...WEIGHTS, ...(weights || {}) };
  const lam = lambda ?? w.mmrLambda;
  const skip = new Set([centre.key, ...picked.map((p) => p.key)]);
  const { v, t } = groupVectors(engine, centre, picked);

  // 1. candidate pool: the strongest word overlaps, before any area or contrast weighting (so bridges survive)
  const rel = [];
  for (const c of engine.people.values()) {
    if (skip.has(c.key) || (hideCoauthors && centre.coauthors.has(c.key))) continue;
    const r = engine.dot(v, engine.personVec(c));
    if (r > 0) rel.push([c, r]);
  }
  rel.sort((a, b) => b[1] - a[1]);
  const pool = rel.slice(0, w.pool);
  const areaOf = (c) => Math.min(1, engine.dot(t, engine.themeVec(c)));
  // bridge strictness is relative to the best match from *another* area (not the best overall), and one unusually
  // strong cross-area match may not empty the list: the n best cross-area candidates always pass
  let bestRel = pool.length ? pool[0][1] : 1;
  if (lens === 'bridge') {
    const cross = pool.filter(([c]) => areaOf(c) < w.bridgeMaxArea).map(([, r]) => r);
    const nth = cross[Math.min(n, cross.length) - 1];
    bestRel = cross.length ? Math.min(cross[0], nth / w.bridgeMinRel) : 1;
  }

  // 2. lens score
  const scored = [];
  for (const [c, r] of pool) {
    const area = areaOf(c);
    const contrast = lens === 'complement' ? contrastOf(engine, centre, c) : null;
    const s = lensScore(lens, { rel: r, area, contrast }, { bestRel, w });
    if (s) scored.push({ c, score: s.score, rel: r, area, contrast });
  }
  scored.sort((a, b) => b.score - a.score);

  // 3. diversify (MMR): trade a little score for people unlike those already picked
  const top = scored[0]?.score || 1;
  const chosen = [];
  const head = Math.min(n, w.mmrTop);
  const rest = scored.slice(0, Math.max(head * 4, 60));
  while (chosen.length < head && rest.length) {
    let bi = 0; let bv = -Infinity;
    for (let i = 0; i < rest.length; i += 1) {
      const cand = rest[i];
      let sim = 0;
      for (const ch of chosen) sim = Math.max(sim, engine.dot(engine.personVec(cand.c), engine.personVec(ch.c)));
      const val = lam * (cand.score / top) - (1 - lam) * sim;
      if (val > bv) { bv = val; bi = i; }
    }
    chosen.push(rest.splice(bi, 1)[0]);
  }

  const taken = new Set(chosen.map((x) => x.c.key));
  const list = [...chosen, ...scored.filter((x) => !taken.has(x.c.key))].slice(0, n);

  return list.map(({ c, score, rel: r, area, contrast }) => {
    const m = engine.matchOf(centre, c);
    const ct = lens === 'complement' ? contrast : contrastOf(engine, centre, c);
    return { ...m, score, lens, rel: r, area, contrast: ct, reasons: reasonsFor(engine, centre, c, { lens, area, contrast: ct, topics: m.topics }) };
  });
}
