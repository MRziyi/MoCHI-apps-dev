/**
 * Poster / slide title identification (Yun, t178u–t180u). Pure: OCR lines in, a decision out; runs in the browser
 * and in Node tests. Builds on the vendored UIST 2026 helpers (PapersClawCoffeeSnap: OCR-confusion folding,
 * Jaro-Winkler, title-line parser), passed in as `Snap`.
 *
 *   extractTitles(lines)  the most prominent lines (tallest words, reading order), as up to 3 title guesses
 *   rankPapers(M, read)   every programme paper (once, not per slot) scored on its TITLE only:
 *                         fuzzy token F-score + character-trigram similarity against each guess, or the share of
 *                         the title's words found anywhere in the text (for photos where the title line was missed)
 *   decide(ranked)        confident only when the best paper is good enough AND clearly ahead of the runner-up;
 *                         otherwise "unsure" (show possibilities, prefill the search) or "none"
 * An optional `meaning` similarity (the on-device embedding model, only when it is already downloaded) can settle
 * a near tie; it never makes a weak match confident on its own.
 */

// Tuned on the dev split of scripts/eval-poster.mjs (42 renders), reported on the separate test split.
export const MIN_SCORE = 0.62; // a good title match …
export const MIN_MARGIN = 0.12; // … clearly ahead of the runner-up
export const LONE_SCORE = 0.55; // or a fair match with no close rival at all
export const LONE_MARGIN = 0.3;
export const NONE_BELOW = 0.35;

const VENUE = /\b(chi|uist|acm|ieee|conference|proceedings|symposium|copyright|doi|https?|www|isbn|university|institute|department|school|college|lab|laboratory)\b|\.(com|org|edu|io)\b|@/i;
const letters = (s) => (String(s).match(/\p{L}/gu) || []).length;

/** Words Tesseract was unsure of (confidence < 25) are dropped from title guesses; a line keeps its order. */
function cleanLine(l) {
  const words = Array.isArray(l.words) && l.words.length ? l.words.filter((w) => !(Number(w.confidence) < 25) && /[\p{L}\p{N}]/u.test(w.text)).map((w) => w.text) : null;
  const text = String(words ? words.join(' ') : l.text || '').replace(/\s+/g, ' ').trim();
  return { text, raw: String(l.text || '').replace(/\s+/g, ' ').trim(), height: Number(l.height) || 0, y: Number(l.y) || 0, conf: Number(l.confidence) || 0 };
}

/**
 * Title guesses from Tesseract lines [{text, height, y, confidence, words}], most likely first:
 *  1. the run of lines whose text height is ≥ 72% of the tallest real line (≥ 2 words or ≥ 8 letters, so a big logo
 *     letter or a section number does not set the scale), from the first such line, at most 4 lines;
 *  2. the tallest line alone; 3. the tallest line with the next one (two-line titles with a smaller second line).
 */
export function extractTitles(lines) {
  const ls = (lines || []).map(cleanLine).filter((l) => letters(l.text) >= 3 && !/^\W*\d+\W*$/.test(l.text)).sort((a, b) => a.y - b.y);
  const real = ls.filter((l) => (l.text.split(' ').length >= 2 || letters(l.text) >= 8) && !VENUE.test(l.text) && l.conf >= 30);
  if (!real.length) return [];
  const maxH = Math.max(...real.map((l) => l.height));
  const tall = (l) => l.height >= maxH * 0.72;
  const first = real.findIndex(tall);
  const run = [real[first]];
  for (let i = first + 1; i < real.length && run.length < 4 && tall(real[i]); i += 1) run.push(real[i]);
  const top = real.reduce((m, l) => (l.height > m.height ? l : m), real[0]);
  const ti = real.indexOf(top);
  const join = (arr) => arr.map((l) => l.text).join(' ').replace(/-\s+(?=\p{Ll})/gu, '').replace(/-\s+(?=\p{Lu})/gu, '-').trim();
  const out = [join(run), top.text];
  if (real[ti + 1]) out.push(join([top, real[ti + 1]]));
  return [...new Set(out.filter((t) => letters(t) >= 6))];
}

const ORG = /\b(univers\w*|univ|institut\w*|college|school|department|dept|faculty|lab|labs|laborator\w*|research|centre|center|inc|corp|gmbh|ltd|llc|academy|hochschule|polytechnic|google|microsoft|meta|apple|adobe|ibm|amazon|nvidia|intel|autodesk)\b/i;
const PARTICLE = /^(da|de|del|della|der|den|di|do|dos|du|la|le|van|von|zu|bin|binti|al|el|ter|ten|y)$/i;
const SECTION = /^(abstract|introduction|background|related work|methods?|methodology|study|design|results?|findings|discussion|conclusions?|references|acknowledg\w*|contributions?|future work|limitations|motivation|keywords?|evaluation|overview)\b/i;

/** "Demo Researcher", "Luna K. Qiu", "Anne-Marie de la Cruz": 2–5 words, capitalised (initials and particles allowed). */
function authorName(piece) {
  const t = piece.replace(/[\d*†‡§¶#⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s,.;:]+|[\s,;:]+$/g, '').trim();
  const words = t.split(' ').filter(Boolean);
  if (words.length < 2 || words.length > 5 || ORG.test(t)) return '';
  let real = 0;
  for (const w of words) {
    if (PARTICLE.test(w) || /^\p{Lu}\.?$/u.test(w)) continue;
    if (!/^\p{Lu}[\p{L}'’.-]*$/u.test(w) || letters(w) < 2) return '';
    real += 1;
  }
  return real >= 2 || (real === 1 && words.length >= 2) ? t : '';
}

/** An author line: names split by commas, semicolons, "&" or "and" (affiliation marks such as ¹ * † removed). */
function authorsOn(text) {
  // affiliation marks end a name (¹ ² * †), and OCR often reads them as ! ? ’ or a digit: treat them as separators
  const marked = String(text).replace(/[\d¹²³⁴⁵⁶⁷⁸⁹⁰*†‡§¶#!?’']+(?=\s|,|$)/gu, ',');
  const pieces = marked.split(/\s*(?:,|;|&|\band\b|·|\|)\s*/).filter((x) => letters(x) >= 3);
  if (!pieces.length) return [];
  const names = pieces.map(authorName).filter(Boolean);
  return names.length && names.length >= Math.ceil(pieces.length * 0.6) ? names : [];
}

/**
 * What a poster or slide says it is, from its own text, for when it is not in the programme: the title (the same
 * guess as extractTitles) and the author list from the lines just under it (smaller than the title, names separated
 * by commas / "and", affiliation marks dropped; up to 3 lines, so a long list that wraps is kept).
 * Returns { title, authors: [names], confidence } — confidence is Tesseract's mean for the lines used (0–100).
 */
export function extractPosterInfo(lines) {
  const ls = (lines || []).map(cleanLine).filter((l) => letters(l.text) >= 3).sort((a, b) => a.y - b.y);
  const titles = extractTitles(lines);
  const title = titles[0] || '';
  if (!title) return { title: '', authors: [], confidence: 0 };
  // where the title ends: the last line whose text is part of the title guess
  const inTitle = (l) => l.text.length >= 3 && title.includes(l.text.slice(0, Math.min(24, l.text.length)));
  let end = -1; ls.forEach((l, i) => { if (inTitle(l)) end = i; });
  const titleLines = ls.filter(inTitle);
  const titleH = Math.max(1, ...titleLines.map((l) => l.height));
  const authors = [];
  const used = [];
  for (let i = end + 1; i < ls.length && i <= end + 4; i += 1) {
    const l = ls[i];
    if (SECTION.test(l.text) || l.height >= titleH * 0.95) break;
    // the whole line as read: an unsure word dropped for title guesses would glue two names together here
    const names = authorsOn(l.raw || l.text);
    if (names.length) { authors.push(...names); used.push(l); continue; }
    if (authors.length) break; // the list ended (affiliations, abstract …)
    if (ORG.test(l.text)) continue; // a venue or affiliation line between the title and the names
  }
  const seen = new Set();
  const unique = authors.filter((a) => { const k = a.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 20);
  const conf = [...titleLines, ...used];
  return { title, authors: unique, confidence: conf.length ? Math.round(conf.reduce((s, l) => s + l.conf, 0) / conf.length) : 0 };
}

const trigrams = (s) => { const t = new Set(); const x = ` ${s} `; for (let i = 0; i + 3 <= x.length; i += 1) t.add(x.slice(i, i + 3)); return t; };
const dice = (a, b) => { if (!a.size || !b.size) return 0; let n = 0; for (const g of a) if (b.has(g)) n += 1; return (2 * n) / (a.size + b.size); };
const wordWeight = (w) => Math.min(w.length, 8);

const cache = new WeakMap();
/** One entry per paper (all its slots share it): canonical title tokens, trigrams. Cached per programme model. */
export function paperIndex(M, Snap) {
  if (cache.has(M)) return cache.get(M);
  const seen = new Set(); const papers = [];
  for (const it of M.items) {
    const key = M.paperKey(it);
    if (seen.has(key) || !it.title) continue;
    seen.add(key);
    const toks = Snap.canonWords(it.title).filter((w) => w.length >= 2);
    papers.push({ key, id: M.slotsOf(it)[0].id, title: it.title, toks, tri: trigrams(toks.join(' ')), weight: toks.reduce((s, w) => s + wordWeight(w), 0) || 1 });
  }
  const idx = { papers, Snap };
  cache.set(M, idx);
  return idx;
}

function tokenSim(a, b, Snap) {
  if (a === b) return 1;
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 2) return 0;
  const s = Snap.jaroWinkler(a, b);
  return s >= 0.88 ? s : 0;
}

/** Fuzzy F-score (recall-leaning, β = 1.3) of a title guess against a paper title, plus trigram similarity. */
function titleSimilarity(g, p, Snap) {
  if (!g.toks.length) return 0;
  let rec = 0;
  for (const w of p.toks) { let b = 0; for (const o of g.toks) { const s = tokenSim(w, o, Snap); if (s > b) b = s; if (b === 1) break; } rec += b * wordWeight(w); }
  const R = rec / p.weight;
  let pre = 0;
  for (const o of g.toks) { let b = 0; for (const w of p.toks) { const s = tokenSim(w, o, Snap); if (s > b) b = s; if (b === 1) break; } pre += b * wordWeight(o); }
  const P = pre / g.weight;
  const b2 = 1.69;
  const F = R + P ? ((1 + b2) * P * R) / (b2 * P + R) : 0;
  return 0.65 * F + 0.35 * dice(g.tri, p.tri);
}

/** Share of the title's words (length-weighted) found anywhere in the OCR text, for when no title line was picked. */
function textRecall(textToks, p, Snap) {
  let rec = 0;
  for (const w of p.toks) { let b = textToks.set.has(w) ? 1 : 0; if (!b && w.length >= 4) for (const o of textToks.byLen.get(w.length) || []) { const s = tokenSim(w, o, Snap); if (s > b) b = s; } rec += b * wordWeight(w); }
  return rec / p.weight;
}

/**
 * Rank every paper for one OCR read { lines, text }. Returns [{ id, key, title, score, via }] best first (top 8).
 * Short titles (≤ 2 words) need the title guess itself, not scattered words, to score high.
 */
export function rankPapers(M, read, Snap, { titles = null } = {}) {
  const idx = paperIndex(M, Snap);
  const guesses = (titles || extractTitles(read.lines)).map((t) => { const toks = Snap.canonWords(t).filter((w) => w.length >= 2); return { text: t, toks, tri: trigrams(toks.join(' ')), weight: toks.reduce((s, w) => s + wordWeight(w), 0) || 1 }; });
  const all = Snap.canonWords(read.text || '').filter((w) => w.length >= 2);
  const textToks = { set: new Set(all), byLen: new Map() };
  for (const w of textToks.set) { if (!textToks.byLen.has(w.length)) textToks.byLen.set(w.length, []); textToks.byLen.get(w.length).push(w); }
  // cheap prefilter: trigram overlap with any guess, or a share of rare-ish title words in the text
  const gTri = new Set(); for (const g of guesses) for (const t of g.tri) gTri.add(t);
  const out = [];
  for (const p of idx.papers) {
    let n = 0; for (const t of p.tri) if (gTri.has(t)) n += 1;
    const quickT = p.tri.size ? n / p.tri.size : 0;
    let quickW = 0; for (const w of p.toks) if (textToks.set.has(w)) quickW += wordWeight(w);
    if (quickT < 0.25 && quickW / p.weight < 0.3) continue;
    let best = 0; let via = '';
    // the full run of tall lines is the title; the shorter guesses (one line, two lines) are fallbacks for a run that
    // picked up noise, so they count a little less (a one-line read must not out-score the whole title)
    guesses.forEach((g, gi) => { const s = titleSimilarity(g, p, Snap) * (gi === 0 ? 1 : 0.92); if (s > best) { best = s; via = g.text; } });
    const tr = textRecall(textToks, p, Snap) * (p.toks.length <= 2 ? 0.6 : 0.85);
    if (tr > best) { best = tr; via = 'text'; }
    if (best >= 0.2) out.push({ id: p.id, key: p.key, title: p.title, norm: p.toks.join(' '), score: Math.round(best * 1000) / 1000, via });
  }
  out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return { ranked: out.slice(0, 8), titles: guesses.map((g) => g.text) };
}

/**
 * Confident only if best ≥ minScore and best − runner-up ≥ minMargin (or best ≥ LONE_SCORE with no rival within LONE_MARGIN). `meaning` (optional) = { [paperId]: cosine }
 * for the top papers, from the on-device model when it is already loaded: a near tie (margin short by < 0.08) is
 * settled when the model ranks the same paper first by ≥ 0.05; it cannot lift a score below minScore.
 */
export function decide({ ranked, titles }, { minScore = MIN_SCORE, minMargin = MIN_MARGIN, meaning = null } = {}) {
  const best = ranked[0] || null;
  // a paper and its demo / poster version often share the exact title: they are the same work, not a rival
  const twins = best ? ranked.filter((r) => r !== best && r.norm && r.norm === best.norm) : [];
  const second = best ? ranked.find((r) => r !== best && !(r.norm && r.norm === best.norm)) || null : null;
  const margin = best ? best.score - (second ? second.score : 0) : 0;
  // what to show / prefill: the whole title as read (for a confident match, the guess that matched)
  const title = (titles && titles[0]) || (best && best.via !== 'text' && best.via) || '';
  const base = { best, runnerUp: second, twins, margin: Math.round(margin * 1000) / 1000, title, candidates: ranked.slice(0, 3 + twins.length), tieBreak: '' };
  if (!best || best.score < NONE_BELOW) return { ...base, status: 'none', candidates: [] };
  if ((best.score >= minScore && margin >= minMargin) || (best.score >= LONE_SCORE && margin >= LONE_MARGIN)) return { ...base, status: 'confident' };
  if (best.score >= minScore && margin >= minMargin - 0.08 && meaning && second) {
    const mb = meaning[best.id]; const ms = meaning[second.id];
    if (typeof mb === 'number' && typeof ms === 'number' && mb - ms >= 0.05) return { ...base, status: 'confident', tieBreak: 'meaning' };
  }
  return { ...base, status: 'unsure' };
}

/** Order of preference between two reads' decisions (for picking the best Tesseract mode / crop). */
export function decisionRank(d) {
  if (!d) return -1;
  const s = d.best ? d.best.score : 0;
  return (d.status === 'confident' ? 2 : d.status === 'unsure' ? 1 : 0) + Math.min(0.999, s * 0.6 + Math.max(0, d.margin) * 0.4);
}
