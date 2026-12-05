/**
 * Find CHI 2023–2026 researchers from a topic string (issue #182).
 * Matches only theme, session, and title text that already exists in the
 * bundled corpus. Never invents a name, paper, or reason.
 */
import { normalize } from './graph.js';

export function tokenizeTopic(query) {
  return normalize(query).split(' ').filter((w) => w.length >= 2);
}

/** "OR" in capitals (or "|") between words means either; everything else is all-of. */
const OR_RE = /\s+OR\s+|\s*\|\s*/;
/**
 * The search as groups: a paper matches when it has every word of any one group.
 * "accessibility XR" → [['accessibility', 'xr']]; "accessibility OR XR" → [['accessibility'], ['xr']].
 */
export function parseTopicQuery(query) {
  return String(query || '').split(OR_RE).map(tokenizeTopic).filter((g) => g.length);
}

/** How the search was read, for the status line: “accessibility” and “XR”, or “a” or “b”. */
export function describeTopic(query) {
  const groups = String(query || '').split(OR_RE)
    .map((part) => part.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => normalize(w).length >= 2))
    .filter((g) => g.length);
  return groups.map((g) => g.map((w) => `“${w}”`).join(' and ')).join(groups.some((g) => g.length > 1) ? ', or ' : ' or ');
}

function fieldsOf(paper) {
  return {
    theme: normalize(paper?.theme || ''),
    session: normalize(paper?.session || ''),
    title: normalize(paper?.title || ''),
  };
}

/** Does a word in this text start with the token? ("haptic" finds "haptics"; "ai" does not find "chair".) */
const hasWord = (text, t) => text === t || text.startsWith(`${t} `) || text.includes(` ${t}`);

/**
 * Score a real paper against one group of words. 0 means no match. Every word has to be in the paper's theme,
 * session or title (the start of a word there); a single word in a title alone is too weak to count.
 */
export function topicScore(paper, tokens, phrase) {
  if (!paper || !tokens.length) return 0;
  const f = fieldsOf(paper);
  const hay = `${f.theme} ${f.session} ${f.title}`;
  if (phrase && hasWord(hay, phrase)) return 8 + tokens.length;
  let score = 0;
  for (const t of tokens) {
    if (hasWord(f.theme, t)) score += 3;
    else if (hasWord(f.session, t)) score += 2;
    else if (hasWord(f.title, t)) score += 1;
    else return 0;
  }
  // One theme or session hit is enough (e.g. "social computing" vs the Social theme).
  return score >= 2 ? score : 0;
}

const newestFirst = (a, b) => (b.year || 0) - (a.year || 0) || String(a.title || '').localeCompare(String(b.title || ''));

/**
 * Up to `n` topic tags for one person, from their papers' own keywords (most frequent first), then sessions, then
 * themes. Tags that only repeat the searched words are left out. Never invents a tag.
 */
export function topicTags(papers, { exclude = [], n = 2 } = {}) {
  const skip = new Set(exclude.map((t) => normalize(t)).filter(Boolean));
  const counts = (pick) => {
    const m = new Map();
    for (const p of papers || []) for (const raw of pick(p)) {
      const label = String(raw || '').trim();
      const key = normalize(label);
      if (!key || skip.has(key)) continue;
      const hit = m.get(key) || { label: label.toLowerCase(), n: 0 };
      hit.n += 1; m.set(key, hit);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((x) => x.label);
  };
  const out = [];
  for (const pick of [(p) => (Array.isArray(p?.keywords) ? p.keywords : []), (p) => [p?.session], (p) => [p?.theme]]) {
    for (const t of counts(pick)) if (out.length < n && !out.includes(t)) out.push(t);
  }
  return out;
}

/** One canvas row: id, name, paper count, papers (newest first), tags, and the newest paper as the "why". */
function researcherRow(id, name, papers, exclude) {
  const sorted = [...papers].sort(newestFirst);
  const paper = sorted[0] || null;
  return {
    id, name, count: sorted.length, papers: sorted, tags: topicTags(sorted, { exclude }), paper,
    reason: paper ? `${paper.title}${paper.year ? ` (${paper.year})` : ''}` : '',
  };
}

/**
 * Researchers with the most matching papers (the recommendation pool, #271), each with their matching papers
 * (newest first), real topic tags from those papers, and one paper used as the "why" line.
 */
export function researchersForTopic(index, query, { limit = 12 } = {}) {
  const groups = parseTopicQuery(query);
  const tokens = groups.flat();
  if (!index?.papers?.length || !tokens.length) return [];
  const byPerson = new Map();
  index.papers.forEach((paper, i) => {
    const score = Math.max(...groups.map((g) => topicScore(paper, g, g.join(' '))));
    if (!score) return;
    const ids = index.identity?.personAt?.[i] || [];
    ids.forEach((id, k) => {
      if (id == null) return;
      let rec = byPerson.get(id);
      if (!rec) {
        const person = index.graph?.people?.get(id);
        const name = person?.name || paper.authors?.[k] || '';
        if (!name) return;
        rec = { id, name, best: 0, papers: [] };
        byPerson.set(id, rec);
      }
      if (rec.papers.includes(paper)) return;
      rec.papers.push(paper);
      if (score > rec.best) rec.best = score;
    });
  });
  const out = [...byPerson.values()].sort((a, b) => b.papers.length - a.papers.length || b.best - a.best || a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)));
  return out.slice(0, limit).map((r) => researcherRow(r.id, r.name, r.papers, [query, ...groups.map((g) => g.join(' ')), ...tokens]));
}

/**
 * CHI authors by exact name (any spelling the corpus has), for "one or more comma-separated names" (#271).
 * Two authors with the same name stay two people. found: canvas rows with all their papers; missing: names with no
 * CHI 2023–2026 author.
 */
export function researchersByName(index, names) {
  const byName = new Map();
  for (const p of index?.graph?.people?.values() || []) {
    for (const v of p.variants || [p.name]) {
      const k = normalize(v);
      if (!k) continue;
      const list = byName.get(k) || [];
      if (!list.includes(p)) list.push(p);
      byName.set(k, list);
    }
  }
  const found = [], missing = [], seen = new Set();
  for (const raw of names || []) {
    const name = String(raw || '').trim();
    if (!name) continue;
    const hits = byName.get(normalize(name)) || [];
    if (!hits.length) { missing.push(name); continue; }
    for (const p of hits) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const papers = [...(p.docs || [])].map((i) => index.papers[i]).filter(Boolean);
      found.push(researcherRow(p.id, p.name, papers, []));
    }
  }
  return { found, missing };
}

/**
 * Refresh (#271): up to `n` people from the pool that were never shown and are not excluded (kept, skipped),
 * in random order, so people with fewer papers get a turn too. `random` is injectable for tests.
 */
export function pickMore(pool, { exclude = new Set(), n = 5, random = Math.random } = {}) {
  const left = (pool || []).filter((p) => !exclude.has(p.id));
  for (let i = left.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [left[i], left[j]] = [left[j], left[i]];
  }
  return left.slice(0, n);
}

/* ── Did you mean (spelling) ──
   No model: the words of every theme, session and title, and every author name, are the dictionary. A word that is
   in no paper gets the closest real words (at most 1 edit for short words, 2 for longer; a swap of two letters is
   one edit), most common first. Suggestions are whole searches, kept only when they find someone. */
const vocabCache = new WeakMap();
function vocabulary(index) {
  let v = vocabCache.get(index);
  if (v) return v;
  const words = new Map();
  for (const paper of index?.papers || []) {
    const f = fieldsOf(paper);
    for (const w of `${f.theme} ${f.session} ${f.title}`.split(' ')) if (w.length >= 2) words.set(w, (words.get(w) || 0) + 1);
  }
  const names = new Map();
  for (const p of index?.graph?.people?.values() || []) {
    const k = normalize(p.name);
    if (k && !names.has(k)) names.set(k, p.name);
  }
  v = { words, names, list: [...words.keys()] };
  vocabCache.set(index, v);
  return v;
}

/** Edit distance with adjacent swaps (optimal string alignment); stops early past `max`. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length, n = b.length;
  let prev2 = null, prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      cur[j] = d;
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[n];
}

const allowed = (w) => (w.length <= 4 ? 1 : 2);

/** True when some word in the corpus starts with this token (what topicScore can find). */
function known(v, t) {
  if (v.words.has(t)) return true;
  for (const w of v.list) if (w.startsWith(t)) return true;
  return false;
}

/** Real corpus words close to a token that is in no paper, best first. */
export function closeWords(index, token, { n = 2 } = {}) {
  const v = vocabulary(index);
  if (token.length < 3 || known(v, token)) return [];
  const max = allowed(token);
  const hits = [];
  for (const [w, count] of v.words) {
    if (w.length < 3) continue;
    const d = editDistance(token, w, max);
    if (d <= max) hits.push({ w, d, count });
  }
  return hits.sort((a, b) => a.d - b.d || b.count - a.count || a.w.localeCompare(b.w)).slice(0, n).map((h) => h.w);
}

/** CHI author names close to the whole query ("Demo Researhcer" → "Demo Researcher"), best first. */
export function closeNames(index, query, { n = 2 } = {}) {
  const v = vocabulary(index);
  const q = normalize(query);
  if (q.length < 5 || !q.includes(' ') || v.names.has(q)) return [];
  const max = q.length <= 8 ? 1 : 2;
  const hits = [];
  for (const [k, name] of v.names) {
    const d = editDistance(q, k, max);
    if (d <= max) hits.push({ name, d });
  }
  return hits.sort((a, b) => a.d - b.d || a.name.localeCompare(b.name)).slice(0, n).map((h) => h.name);
}

/**
 * Searches to offer when a topic search found nobody (or a word is in no paper): the query with misspelled words
 * corrected, a close author name, and, for several words with no paper holding all of them, the same words with OR.
 * Each is a ready-to-run search string that finds at least one person; at most `n`.
 */
export function topicSuggestions(index, query, { n = 3 } = {}) {
  const parts = String(query || '').split(OR_RE).map((p) => p.trim()).filter(Boolean);
  const out = [];
  const add = (q) => { if (q && !out.some((x) => normalize(x) === normalize(q)) && normalize(q) !== normalize(query) && researchersForTopic(index, q, { limit: 1 }).length) out.push(q); };
  const addName = (name) => { if (name && !out.includes(name)) out.push(name); };
  // A close author name is the answer ("Demo Researhcer" → Demo Researcher); respelling its words would only add noise.
  if (parts.length === 1) for (const name of closeNames(index, query)) addName(name);
  if (out.length) return out.slice(0, n);
  // Correct each misspelled word (first choice everywhere, then the second choice for each word in turn).
  const words = parts.map((p) => p.split(/\s+/).filter(Boolean));
  const fixes = words.map((ws) => ws.map((w) => {
    const t = normalize(w);
    return t.includes(' ') ? [] : closeWords(index, t);
  }));
  const spelled = (pick) => words.map((ws, g) => ws.map((w, i) => pick(g, i) ?? w).join(' ')).join(' OR ');
  if (fixes.flat().some((f) => f.length)) {
    add(spelled((g, i) => fixes[g][i][0]));
    fixes.forEach((ws, g) => ws.forEach((f, i) => { if (f[1]) add(spelled((gg, ii) => (gg === g && ii === i ? f[1] : fixes[gg][ii][0]))); }));
  }
  // Several words and nothing has all of them: offer either, spelled right.
  const fixedWords = words.flat().map((w, k) => fixes.flat()[k]?.[0] || w);
  if (parts.length === 1 && fixedWords.length > 1) add(fixedWords.join(' OR '));
  return out.slice(0, n);
}

const FILLER = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'onto', 'over', 'via', 'its', 'our', 'their', 'that', 'this', 'how', 'what', 'when', 'why', 'who', 'are', 'can', 'not', 'through', 'towards', 'toward', 'using', 'between', 'about', 'across', 'within']);

/**
 * Topic searches to offer while typing (Yun 2026-12-03): the last word completed from the words of CHI themes,
 * sessions and titles, most common first ("accessib" → "accessibility"). Earlier words are kept; a completion of
 * several words is offered only when some paper holds them all. Returns [{ query, papers }], at most `n`.
 */
export function topicCompletions(index, query, { n = 4 } = {}) {
  const text = String(query || '');
  if (OR_RE.test(text)) return [];
  const words = normalize(text).split(' ').filter(Boolean);
  const last = words.at(-1) || '';
  if (last.length < 3) return [];
  const v = vocabulary(index);
  const head = words.slice(0, -1).join(' ');
  const hits = [];
  for (const [w, count] of v.words) {
    if (w.length < 3 || FILLER.has(w) || /^\d+$/.test(w) || !w.startsWith(last)) continue;
    hits.push({ w, count });
  }
  hits.sort((a, b) => b.count - a.count || a.w.length - b.w.length || a.w.localeCompare(b.w));
  const out = [];
  for (const { w, count } of hits) {
    const q = head ? `${head} ${w}` : w;
    if (head && !researchersForTopic(index, q, { limit: 1 }).length) continue;
    out.push({ query: q, papers: count });
    if (out.length >= n) break;
  }
  return out;
}
