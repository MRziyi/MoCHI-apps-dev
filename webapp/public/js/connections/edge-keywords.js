/**
 * 1–2 short keywords for a co-author edge, taken only from the shared papers.
 * Priority: paper keywords (or concept names), else session/track names,
 * else distinctive title terms. Never invents words or acronyms.
 */
/** Legacy localStorage key. The Connections map always shows title-lead labels and ignores this pref. */
export const KEYWORDS_PREF_KEY = 'mochi.cn.edgeKeywords';
export const LABEL_MODES = ['off', 'keywords', 'title'];
export const MAX_KEYWORDS = 2;
export const MAX_KEYWORD_CHARS = 18;
export const TITLE_LEAD_WORDS = 3;
export const TITLE_MAX_CHARS = 18;
export const CORPUS_FREQ_THRESHOLD = 0.15;
export const CORPUS_MIN_SIZE = 40;

/** Map a stored pref to off | keywords | title. Old 0/1 values still work. */
export function parseLabelMode(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'off') return 'off';
  if (v === 'title') return 'title';
  if (v === '1' || v === 'true' || v === 'keywords' || v === '') return 'keywords';
  return 'keywords';
}

/** Default is keywords. Missing or unreadable storage still shows keywords. */
export function readLabelMode(storage) {
  try {
    const v = (storage ?? globalThis.localStorage)?.getItem(KEYWORDS_PREF_KEY);
    if (v == null) return 'keywords';
    return parseLabelMode(v);
  } catch {
    return 'keywords';
  }
}

export function writeLabelMode(mode, storage) {
  const v = LABEL_MODES.includes(mode) ? mode : 'keywords';
  try { (storage ?? globalThis.localStorage)?.setItem(KEYWORDS_PREF_KEY, v); } catch { /* private mode */ }
  return v;
}

/** @deprecated Use readLabelMode. True when labels are not off. */
export function readKeywordsPref(storage) {
  return readLabelMode(storage) !== 'off';
}

/** @deprecated Use writeLabelMode. Turning on writes "keywords". */
export function writeKeywordsPref(on, storage) {
  return writeLabelMode(on ? 'keywords' : 'off', storage) !== 'off';
}

/**
 * First three words of the first shared paper's title, as they appear (stop words kept).
 * Capped to maxChars (ellipsis included when trimmed). Prefers a word-boundary cut,
 * otherwise a hard cut, then adds an ellipsis. Empty when there is no title.
 */
export function titleLead(papers, { words = TITLE_LEAD_WORDS, maxChars = TITLE_MAX_CHARS } = {}) {
  const list = Array.isArray(papers) ? papers.filter(Boolean) : [];
  const title = String(list[0]?.title || list[0]?.display_name || '').trim();
  if (!title) return '';
  const parts = title.split(/\s+/).filter(Boolean);
  const lead = parts.slice(0, Math.max(1, words)).join(' ');
  const more = parts.length > words;
  if (!more && lead.length <= maxChars) return lead;
  const budget = Math.max(1, maxChars - 1);
  if (lead.length <= budget) return `${lead}…`;
  const slice = lead.slice(0, budget);
  const at = slice.lastIndexOf(' ');
  const trimmed = (at > 0 ? slice.slice(0, at) : slice).replace(/[\s.,;:·-]+$/u, '');
  return `${trimmed || slice}…`;
}

export function resolveLabelMode({ labelMode, showKeywords } = {}) {
  if (labelMode && LABEL_MODES.includes(labelMode)) return labelMode;
  if (showKeywords === false) return 'off';
  return 'keywords';
}

const STOP = new Set((
  'a an the and or of to in on for from with by as at into over than that this those these is are was were be been being it its it\'s ' +
  'we our you your they their them he she his her not no nor so if then than also can may will just than via vs versus per ' +
  'about above after again against all am any because been before being below between both but during each few further ' +
  'had has have having here how i if more most other some such too very what when where which who whom why ' +
  'using used use based toward towards through across within without among under off out up down ' +
  'paper papers article articles session sessions track tracks talk talks work works study studies analysis analyses ' +
  'approach approaches method methods design designs research researches result results case cases ' +
  'chi acm ieee conference conferences program programmes proceedings proceeding workshop workshops ' +
  'extended abstract abstracts poster posters presentation presentations highlight highlights ' +
  'remote late breaking lbw sigchi international annual'
).split(/\s+/).filter(Boolean));

const SHORT_OK = new Set(['ar', 'vr', 'xr', 'ui', 'ux', 'ml', 'gpt', 'nlp', 'hri', 'xai', '3d', '2d', 'iot']);

/**
 * Too broad as a complete keyword. A multi-word phrase is kept when it also
 * contains a more specific word (e.g. "data literacy", "ai tutors").
 */
const GENERIC_TERMS = new Set([
  'ai', 'artificial intelligence', 'hci', 'human-computer interaction', 'human computer interaction',
  'design', 'study', 'studies', 'user', 'users', 'interaction', 'interactions',
  'system', 'systems', 'technology', 'technologies',
  'research', 'researcher', 'researchers', 'data', 'digital', 'learning', 'model', 'models',
  'computer', 'computing', 'human', 'humans', 'people', 'person', 'persons', 'work', 'works',
  'analysis', 'approach', 'method', 'methods', 'tool', 'tools', 'application', 'applications',
  'framework', 'experience', 'experiences', 'interface', 'interfaces', 'information',
  'support', 'based', 'using', 'via', 'toward', 'towards', 'new', 'smart', 'intelligent',
  'online', 'virtual', 'interactive', 'social', 'community', 'communities',
  'working', 'studying', 'researching',
  'paper', 'papers', 'session', 'conference', 'chi', 'acm',
  'llm', 'llms', 'gpt',
]);

let keywordCorpus = [];

/** CHI 2023–2026 papers (or a test corpus) used for the document-frequency filter. */
export function setKeywordCorpus(papers) {
  keywordCorpus = Array.isArray(papers) ? papers : [];
  return keywordCorpus.length;
}

export function getKeywordCorpus() {
  return keywordCorpus;
}

function paperHaystack(p) {
  if (!p) return '';
  return fold([
    ...(Array.isArray(p.keywords) ? p.keywords : []),
    ...(Array.isArray(p.kw) ? p.kw : []),
    ...(Array.isArray(p.concepts) ? p.concepts.map((c) => (typeof c === 'string' ? c : c?.display_name || c?.name || '')) : []),
    p.session || '', p.track || '', p.title || p.display_name || '',
  ].join(' '));
}

/** Share of corpus papers that mention this term. 0 when the corpus is empty. */
export function termCorpusShare(term, corpus) {
  const list = Array.isArray(corpus) ? corpus : [];
  if (!list.length) return 0;
  const f = fold(term).replace(/\s+/g, ' ').trim();
  if (!f) return 0;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(f)}(?![\\p{L}\\p{N}])`, 'u');
  let hit = 0;
  for (const p of list) if (re.test(paperHaystack(p))) hit++;
  return hit / list.length;
}

export function isFrequentTerm(term, corpus, { threshold = CORPUS_FREQ_THRESHOLD, minSize = CORPUS_MIN_SIZE } = {}) {
  const list = Array.isArray(corpus) ? corpus : [];
  if (list.length < minSize) return false;
  return termCorpusShare(term, list) > threshold;
}

/** True when the term (or every word in it) is too generic to show on an edge. */
export function isGenericTerm(term) {
  const f = fold(term).replace(/\s+/g, ' ').trim();
  if (!f) return true;
  if (GENERIC_TERMS.has(f)) return true;
  const words = f.split(' ').filter((w) => w && !isStop(w));
  if (!words.length) return true;
  return words.every((w) => GENERIC_TERMS.has(w));
}


/** Title verbs and fillers we never promote as a standalone keyword. */
const WEAK_UNIGRAM = new Set((
  'guiding exploring understanding promoting transforming blending making using introducing evaluating ' +
  'working studying researching ' +
  'enhancing advancing balancing empowered empower discovering designing developing building creating ' +
  'supporting improving reducing increasing analyzing analysing studying toward towards via new hidden ' +
  'everyday moments through across within without among'
).split(/\s+/).filter(Boolean));

const GENERIC_SESSION = /^(?:(?:acm|ieee)\s+)?chi\s+\d{4}(?:\s+(?:program|conference|papers|proceedings|extended abstracts))?$/i;

const fold = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

function isStop(w) {
  return STOP.has(w);
}

function isGenericSession(s) {
  const t = String(s || '').trim();
  if (!t) return true;
  if (GENERIC_SESSION.test(t)) return true;
  return /^(program|conference|proceedings|papers|extended abstracts)$/i.test(t);
}

/** Drop CHI presentation-format prefixes; keep the topical remainder. */
export function stripSessionFormat(s) {
  return String(s || '')
    .replace(/^(remote presentations:\s*)(highlight on\s*)?/i, '')
    .replace(/^(papers|posters|case studies|late-breaking work|interactivity|alt\.?chi|workshops?|panels?|courses?|sigs?|doctoral consortium):\s*/i, '')
    .trim();
}

function splitWords(text) {
  return fold(text).replace(/[/–—]/g, ' ').split(/[^\p{L}\p{N}+#-]+/u).filter(Boolean);
}

function keepToken(w) {
  if (!w) return false;
  if (isStop(w)) return false;
  if (/^\d+$/.test(w)) return false;
  if (SHORT_OK.has(w)) return true;
  return w.length >= 3;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True only when the two words appear next to each other, separated by space or a hyphen. */
function adjacentIn(source, a, b) {
  const f = fold(stripSessionFormat(source));
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(a)}[\\s-]+${escapeRe(b)}(?![\\p{L}\\p{N}])`, 'u').test(f);
}

/** Content unigrams and only those bigrams that are a contiguous phrase in the source. */
export function topicPhrases(text) {
  const source = stripSessionFormat(text);
  const words = splitWords(source);
  const phrases = [];
  for (let i = 0; i < words.length; i++) {
    if (!keepToken(words[i])) continue;
    phrases.push(words[i]);
    if (i + 1 < words.length && keepToken(words[i + 1]) && adjacentIn(source, words[i], words[i + 1])) {
      phrases.push(`${words[i]} ${words[i + 1]}`);
    }
  }
  return phrases;
}

function cleanList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(cleanList);
  if (typeof value === 'object') return cleanList(value.display_name || value.name || value.keyword || value.label || '');
  const t = String(value).trim();
  return t ? [t] : [];
}

function keywordPhrases(raw) {
  const t = stripSessionFormat(raw);
  if (!t || isGenericSession(t)) return [];
  const words = splitWords(t).filter(keepToken);
  if (words.length && words.length <= 3 && t.length <= 24) return [fold(t).replace(/\s+/g, ' ').trim()];
  return topicPhrases(t);
}

function collectExplicit(papers) {
  const out = [];
  for (const p of papers) {
    const found = [...cleanList(p.keywords), ...cleanList(p.kw), ...cleanList(p.concepts)];
    const terms = [...new Set(found.flatMap(keywordPhrases))];
    if (terms.length) out.push({ terms, sources: found });
  }
  return out;
}

function collectSessions(papers) {
  const out = [];
  for (const p of papers) {
    const fields = [p.session, p.track].map(stripSessionFormat).filter((s) => s && !isGenericSession(s));
    const terms = [...new Set(fields.flatMap(topicPhrases))];
    if (terms.length) out.push({ terms, sources: fields });
  }
  return out;
}

function collectTitles(papers) {
  const out = [];
  for (const p of papers) {
    const title = String(p.title || p.display_name || '').trim();
    if (!title) continue;
    const terms = [...new Set(topicPhrases(title))];
    if (terms.length) out.push({ terms, sources: [title] });
  }
  return out;
}

function sourceForm(word, sources) {
  const escaped = escapeRe(word);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu');
  for (const src of sources) {
    const m = String(src || '').match(re);
    if (!m) continue;
    const form = m[0];
    const caps = (form.match(/[A-Z]/g) || []).length;
    if (caps >= 2 || (form.length <= 3 && form === form.toUpperCase())) return form;
  }
  return word;
}

function displayTerm(term, sources) {
  return fold(term).split(' ').map((w) => sourceForm(w, sources)).join(' ');
}

function isAcronymTerm(term, sources) {
  if (term.includes(' ') || isGenericTerm(term)) return false;
  if (SHORT_OK.has(term)) return true;
  const form = sourceForm(term, sources);
  return form !== term && /[A-Z]/.test(form);
}

function firstIndex(term, groups) {
  let i = 0;
  for (const g of groups) {
    const idx = g.terms.indexOf(term);
    if (idx >= 0) return i + idx;
    i += g.terms.length;
  }
  return 1e9;
}

function covers(a, b) {
  if (a === b) return true;
  const wa = a.split(' '), wb = b.split(' ');
  if (wb.length < wa.length && wa.includes(b)) return true;
  if (wa.length < wb.length && wb.includes(a)) return true;
  return false;
}

function pickTop(groups, max, allSources, corpus) {
  const df = new Map();
  for (const g of groups) {
    for (const t of new Set(g.terms)) {
      if (isGenericTerm(t) || isFrequentTerm(t, corpus)) continue;
      if (WEAK_UNIGRAM.has(t) && !t.includes(' ')) continue;
      df.set(t, (df.get(t) || 0) + 1);
    }
  }
  const score = (term) => {
    let s = (df.get(term) || 0) * 10;
    if (term.includes(' ')) s += 8;
    if (isAcronymTerm(term, allSources)) s += 3;
    return s;
  };
  const ranked = [...df.keys()].sort((a, b) => {
    const ds = score(b) - score(a);
    if (ds) return ds;
    return firstIndex(a, groups) - firstIndex(b, groups) || a.localeCompare(b);
  }).filter(Boolean);
  const chosen = [];
  for (const term of ranked) {
    if (chosen.some((c) => covers(c, term) || covers(term, c))) {
      const i = chosen.findIndex((c) => covers(c, term) || covers(term, c));
      if (i >= 0 && score(term) > score(chosen[i])) chosen[i] = term;
      continue;
    }
    chosen.push(term);
    if (chosen.length >= max) break;
  }
  if (chosen.length < max) {
    for (const term of [...df.keys()].sort((a, b) => (df.get(b) - df.get(a)) || firstIndex(a, groups) - firstIndex(b, groups))) {
      if (chosen.includes(term) || chosen.some((c) => covers(c, term) || covers(term, c))) continue;
      chosen.push(term);
      if (chosen.length >= max) break;
    }
  }
  return chosen.map((t) => displayTerm(t, allSources));
}

function sourcesOf(groups) {
  return groups.flatMap((g) => g.sources || []);
}

/** 1–2 short keywords for the papers shared on one edge. Empty if nothing usable remains. */
export function edgeKeywords(papers, { max = MAX_KEYWORDS, corpus } = {}) {
  const list = Array.isArray(papers) ? papers.filter(Boolean) : [];
  if (!list.length) return [];
  const freqCorpus = corpus !== undefined ? corpus : keywordCorpus;
  const explicit = collectExplicit(list);
  const sessions = collectSessions(list);
  const titles = collectTitles(list);
  for (const groups of [explicit, sessions, titles]) {
    if (!groups.length) continue;
    const chosen = pickTop(groups, max, sourcesOf(groups), freqCorpus);
    if (chosen.length) return chosen;
  }
  return [];
}

export function formatKeywordText(keywords, { maxChars = MAX_KEYWORD_CHARS } = {}) {
  const list = (keywords || []).filter(Boolean);
  if (!list.length) return '';
  const two = list.slice(0, 2).join(', ');
  if (two.length <= maxChars) return two;
  const one = list[0];
  if (one.length <= maxChars) return one;
  const cut = one.slice(0, Math.max(1, maxChars - 1)).replace(/[\s.,;:·-]+$/u, '');
  return `${cut}…`;
}

export function formatEdgeBadge(count, keywords, { maxChars = MAX_KEYWORD_CHARS } = {}) {
  const n = Number(count) || 0;
  const kw = formatKeywordText(keywords, { maxChars });
  const text = kw ? `${n} · ${kw}` : String(n);
  const countLabel = `${n} ${n === 1 ? 'paper' : 'papers'}`;
  const ariaExtra = kw ? `${countLabel}, ${keywords.filter(Boolean).join(', ')}` : countLabel;
  return { text, keywordText: kw, ariaExtra, countLabel };
}

/** Every displayed keyword must appear in the papers' keywords, session, track, or title. */
export function keywordsAreGrounded(keywords, papers) {
  const hay = fold((papers || []).map((p) => [
    ...(cleanList(p.keywords)), ...(cleanList(p.kw)), ...(cleanList(p.concepts)),
    p.session || '', p.track || '', p.title || p.display_name || '',
  ].join(' ')).join(' '));
  return (keywords || []).every((k) => {
    const f = fold(k).replace(/…$/u, '');
    if (!f) return false;
    return hay.includes(f);
  });
}
