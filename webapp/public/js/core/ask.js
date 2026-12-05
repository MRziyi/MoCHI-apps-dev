/**
 * On-device Ask MoCHI (Refs #40). Simulates PapersClaw Ask UIST Q&A with no remote LLM, no API key,
 * and no network. Answers are templates filled from the programme (titles, authors, rooms, times,
 * keywords). Abstracts are not in the bundled data (spec P4 / #12), so "what is it about" quotes the
 * title and keywords only and points at the official programme page — it never rewrites or invents.
 *
 * Intent: rule patterns first (plus the Guide grammar in commands.js), then optional nearest-neighbour
 * over INTENT_EXAMPLES using all-MiniLM-L6-v2 when a query vector is provided. Retrieval: UIST keyword
 * search first, then meaning additions from core/semantic.js when an embedding index is provided.
 * Follow-ups ("the second one", "more like that", "when is it") resolve against the last cited list.
 */
import { searchSessions, searchPapers, searchRooms, searchByWords, findPeople, workOf, paperSlots, spokenSession, timeRange, fold } from './program.js';
import { nearest, meaningAdditions, queryText, MIN_SCORE } from './semantic.js';

export { MIN_SCORE };

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const lc = (s) => fold(s) || clean(s).toLowerCase();

/** Example utterances for nearest-neighbour intent (used only when a query embedding is available). */
export const INTENT_EXAMPLES = [
  { intent: 'topic', text: 'what sessions can I go to if I am interested in accessibility' },
  { intent: 'topic', text: 'sessions about haptics' },
  { intent: 'topic', text: 'papers about trust in AI' },
  { intent: 'topic', text: 'find talks on mental health chatbots' },
  { intent: 'topic', text: 'what is on the programme about older adults' },
  { intent: 'title', text: 'when is Readable navigation' },
  { intent: 'title', text: 'where is the Quiet interfaces paper' },
  { intent: 'title', text: 'who wrote Collaborative maps' },
  { intent: 'title', text: 'what time is Collaborative maps' },
  { intent: 'about', text: 'what is Readable navigation about' },
  { intent: 'about', text: 'tell me what this paper is about' },
  { intent: 'about', text: 'give me an overview of Quiet interfaces' },
  { intent: 'author', text: "show me Demo Researcher 1's papers" },
  { intent: 'author', text: 'papers by Demo Researcher 2' },
  { intent: 'author', text: 'when does Demo Researcher 1 present' },
  { intent: 'org', text: 'people from Example Interaction Lab' },
  { intent: 'org', text: 'papers from Example Interaction Lab' },
  { intent: 'org', text: 'who is here from Example Interaction Lab' },
  { intent: 'room', text: 'where is the Auditorium' },
  { intent: 'room', text: "what's in Room 2" },
  { intent: 'recommend', text: 'recommend sessions for my interests' },
  { intent: 'recommend', text: 'what should I attend' },
  { intent: 'recommend', text: 'suggest papers for me' },
  { intent: 'decline_rank', text: 'which paper is best' },
  { intent: 'decline_rank', text: 'what is the best paper at the conference' },
  { intent: 'decline_bio', text: 'tell me about the speaker biographies' },
  { intent: 'decline_bio', text: "what is her biography" },
  { intent: 'decline_logistics', text: 'where is the bathroom' },
  { intent: 'decline_logistics', text: 'what is the wifi password' },
  { intent: 'award', text: 'which papers won a best paper award' },
  { intent: 'award', text: 'honorable mention papers' },
];

const RANK_RE = /\b(which|what(?:'s| is)?)\s+(?:the\s+)?(best|worst|top)\s+(paper|talk|session|poster)s?\b|\bwhich\s+paper\s+is\s+best\b|\bwhat(?:'s| is) the best paper\b/i;
const AWARD_RE = /\b(best paper|honou?rable mention|award winners?|papers? that won)\b/i;
const BIO_RE = /\b(biograph(?:y|ies)|bio|cv|resume|life story)\b/i;
const LOGISTICS_RE = /\b(bathroom|restroom|toilet|wifi|wi-?fi|password|hotel|restaurant|lunch|dinner|coffee shop|how do i get there|uber|taxi|airport)\b/i;
const SUMMARIZE_RE = /\b(summarize|summarise|summarization|tl;?dr|paraphrase|rewrite)\b|\bgive me a (brief )?overview of\b|\bwhat is (?:this|it|that)(?: paper| talk)? about\b|\bwhat(?:'s| is) .+ about\b/i;
const RECOMMEND_RE = /\b(recommend|suggest|what should i (attend|see|go to|watch)|plan for me|for my interests)\b/i;
const ORG_RE = /\b(?:people|papers?|authors?|researchers?|folks|group|attendees?)\s+(?:from|at|of)\s+(.+)$/i;
const AUTHOR_POSSESSIVE_RE = /((?:[\p{L}][\p{L}.\-]*\s+){0,4}[\p{L}][\p{L}.\-]*)'s?\s+(?:own\s+)?(?:papers?|talks?|presentations?|demos?|posters?|work|research)\b/iu;
const AUTHOR_PRESENT_RE = /\b(?:when|where|what time)\s+(?:is|does|will|do)\s+(.+?)\s+(?:present|presenting|speak|speaking|talk|talking)\b/i;
const ABOUT_RE = /\b(?:what is|what's|whats|tell me about)\s+(?:the\s+)?(.+?)\s+about\b/i;
const ORDINAL = { first: 0, '1st': 0, '1': 0, second: 1, '2nd': 1, '2': 1, third: 2, '3rd': 2, '3': 2, fourth: 3, '4th': 3, last: -1 };

export function isSubjectiveRanking(q) { return RANK_RE.test(q) && !AWARD_RE.test(q); }
export function isAwardQuery(q) { return AWARD_RE.test(q) && !RANK_RE.test(q) || (/\bbest paper\b/i.test(q) && !/\bwhich paper is best\b/i.test(q) && !/\bbest paper\s*\?/i.test(clean(q))); }
export function isBiographyQuestion(q) { return BIO_RE.test(q); }
export function isLogisticsQuestion(q) { return LOGISTICS_RE.test(q); }
/** Keynotes, plenaries, breaks, reception, speakers: answered by the server's programme facts (server/program-facts.mjs). */
const PROGRAM_FACT_RE = /\b(keynotes?|plenary|ceremony|coffee breaks?|coffee|reception|speakers?)\b/i;
export function isProgramFactQuestion(q) { return PROGRAM_FACT_RE.test(String(q || '')); }
export function isRecommendQuestion(q) { return RECOMMEND_RE.test(q); }

export function topicOf(question) {
  let s = clean(question).replace(/[?!.]+$/g, '');
  s = s.replace(/^(please|can you|could you|would you|tell me|show me|find me|find|list|any)\s+/i, '');
  s = s.replace(/^(what|which)\s+(sessions?|papers?|talks?|posters?)\s+(?:can i (?:go to|attend|see) (?:if i(?:'m| am) )?(?:interested in)?|are(?: there)?|is|were|was|discuss|cover|on|about|for)(?:\s+(?:about|on|for|related to))?\s+/i, '');
  s = s.replace(/^(sessions?|papers?|talks?|posters?|work)\s+(about|on|related to|for|in|discussing)\s+/i, '');
  s = s.replace(/^(i(?:'m| am) interested in|interested in)\s+/i, '');
  s = s.replace(/^(what is on the (?:programme|program) about)\s+/i, '');
  return clean(s);
}

export function followUpIntent(question, ctx) {
  if (!ctx || !ctx.items || !ctx.items.length) return null;
  const s = lc(question);
  if (!s) return null;
  const ord = s.match(/\b(?:the\s+)?(first|second|third|fourth|last|1st|2nd|3rd|4th|[1-4])(?:\s+(?:one|paper|talk|session|result))?\b/);
  if (ord && !/\b(april|monday|tuesday|wednesday|thursday|friday)\b/.test(s)) return { intent: 'followup_ordinal', index: ORDINAL[ord[1]] };
  if (/^(when|where) (?:is|are|was|were) (it|that|this|that one|this one|they)$/.test(s)
    || /^what time is (it|that|this)$/.test(s)
    || /^(when|where) is it$/.test(s)) {
    return { intent: s.startsWith('where') ? 'followup_where' : 'followup_when' };
  }
  if (/^(who wrote (it|that|this)|who are the authors|who is the author|authors?)$/.test(s)) return { intent: 'followup_authors' };
  if (/^(what is (it|that|this) about|what's it about|whats it about|tell me more|more details)$/.test(s)) return { intent: 'followup_about' };
  if (/^(more like (that|this|those)|more of (that|those|them)|others like (that|this)|similar (papers?|sessions?|talks?))$/.test(s)) return { intent: 'followup_more' };
  return null;
}

function orgPhrase(question) {
  const m = String(question || '').match(ORG_RE);
  return m ? clean(m[1]).replace(/[?!.]+$/, '') : '';
}

function authorPhrase(question) {
  const q = String(question || '').replace(/[’`]/g, "'");
  const pos = q.match(AUTHOR_POSSESSIVE_RE);
  if (pos) return clean(pos[1].replace(/^(tell me about|show me|find|list)\s+/i, ''));
  const pres = q.match(AUTHOR_PRESENT_RE);
  if (pres) return clean(pres[1].replace(/'s?$/, ''));
  return '';
}

function aboutSubject(question) {
  const m = String(question || '').match(ABOUT_RE);
  return m ? clean(m[1]).replace(/^(the|a|an)\s+/i, '') : '';
}

function stripTypeWords(title) {
  return clean(title).replace(/^(the\s+)?(session|paper|talk|poster|demo|presentation)s?\s+/i, '').replace(/^(called|named|titled)\s+/i, '');
}

function titleSubject(question) {
  let s = clean(question).replace(/[?!.]+$/g, '');
  s = s.replace(/^(can you|could you|please|tell me (?:more )?about|what is|what's|whats|who wrote|who authored|who are the authors of|authors? of|when is|when's|whens|where is|where's|wheres|what time is|which room is|what room is|show me|find|look up|info on|details (?:on|for|about))\s+/i, '');
  s = s.replace(/^(the|a|an)\s+/, '');
  s = s.replace(/\s+(paper|papers|demo|poster|talk|presentation|session|being presented|presented|presenting)$/i, '');
  return stripTypeWords(s);
}

/**
 * Classify a free-text question. `parsed` is the Guide grammar result (commands.js). `qvec` + `exampleVecs`
 * (Float32Array[] aligned with INTENT_EXAMPLES) enable nearest-neighbour when rules are inconclusive.
 */
export function classifyAsk(question, { parsed = null, qvec = null, exampleVecs = null, ctx = null } = {}) {
  const follow = followUpIntent(question, ctx);
  if (follow) return follow;
  // Declines and possessives before the Guide grammar: "where is the bathroom" and
  // "tell me about X's paper" would otherwise become where/details.
  if (isSubjectiveRanking(question)) return { intent: 'decline_rank' };
  if (isLogisticsQuestion(question)) return { intent: 'decline_logistics' };
  if (isBiographyQuestion(question) && !authorPhrase(question)) return { intent: 'decline_bio' };
  if (isRecommendQuestion(question)) return { intent: 'recommend' };
  if (isAwardQuery(question) || (/\bbest paper\b/i.test(question) && !isSubjectiveRanking(question))) return { intent: 'award', topic: 'best paper' };
  const authorEarly = authorPhrase(question);
  if (authorEarly) return { intent: 'author', name: authorEarly };
  const about = aboutSubject(question);
  if (about) return { intent: 'about', title: about };
  if (parsed && parsed.intent === 'author') return { intent: 'author', name: parsed.name };
  if (parsed && parsed.intent === 'where') return { intent: parsed.ask === 'when' ? 'when' : 'where', ask: parsed.ask || 'where', title: stripTypeWords(parsed.title) };
  if (parsed && parsed.intent === 'details') return { intent: 'title', title: stripTypeWords(parsed.title) };
  if (parsed && parsed.intent === 'search') return { intent: 'topic', topic: parsed.query };
  const org = orgPhrase(question);
  if (org) return { intent: 'org', org };
  const author = authorPhrase(question);
  if (author) return { intent: 'author', name: author };
  if (SUMMARIZE_RE.test(question)) return { intent: 'about', title: titleSubject(question) };
  // Named title questions (when/where/who wrote X) — only when the subject is short enough to be a name, not a topic clause.
  if (/^(when|where|who wrote|who authored|what time is|which room is)/i.test(clean(question))) {
    const t = titleSubject(question);
    if (t && t.split(/\s+/).length <= 12) return { intent: 'title', title: t, ask: /^(where|which room)/i.test(clean(question)) ? 'where' : (/^who/.test(clean(question)) ? 'who' : 'when') };
  }
  if (/^what sessions|^sessions about|^papers about|^interested in|^find talks/i.test(clean(question))) {
    return { intent: 'topic', topic: topicOf(question) };
  }

  if (qvec && exampleVecs && exampleVecs.length === INTENT_EXAMPLES.length) {
    let best = { intent: 'topic', score: -1 };
    for (let i = 0; i < exampleVecs.length; i += 1) {
      const score = dot(qvec, exampleVecs[i]);
      if (score > best.score) best = { intent: INTENT_EXAMPLES[i].intent, score };
    }
    if (best.score >= 0.45) {
      if (best.intent === 'topic') return { intent: 'topic', topic: topicOf(question), nn: best.score };
      if (best.intent === 'org') return { intent: 'org', org: orgPhrase(question) || topicOf(question), nn: best.score };
      if (best.intent === 'author') return { intent: 'author', name: authorPhrase(question) || titleSubject(question), nn: best.score };
      if (best.intent === 'title' || best.intent === 'about' || best.intent === 'when' || best.intent === 'where' || best.intent === 'room') {
        return { intent: best.intent, title: titleSubject(question), topic: topicOf(question), nn: best.score };
      }
      if (best.intent === 'award') return { intent: 'award', topic: 'best paper', nn: best.score };
      if (best.intent === 'recommend' || String(best.intent).startsWith('decline_')) return { intent: best.intent, nn: best.score };
    }
  }
  return { intent: 'topic', topic: topicOf(question) };
}

function dot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) s += a[i] * b[i];
  return s;
}

function citePaper(model, it, score = 0, why = '') {
  const slots = paperSlots(model, it).filter((x) => x.session);
  const head = model.slotsOf(it)[0] || it;
  const s = slots[0]?.session;
  const when = s && model.days[s.day] ? `${model.days[s.day].label} at ${slots[0].item.start || s.start}, ${s.room || 'room to be announced'}` : 'time to be announced';
  return {
    kind: 'paper', id: head.id, paperKey: model.paperKey(head), title: head.title,
    sub: when, score, why, item: head, slots,
  };
}

function citeSession(model, s, score = 0, why = '') {
  return {
    kind: 'session', id: s.id, title: s.title,
    sub: `${model.days[s.day] ? model.days[s.day].label : ''} ${timeRange(s)}, ${s.room || 'room to be announced'}`.trim(),
    score, why, session: s,
  };
}

function exactSessions(model, q) {
  const n = lc(q);
  if (!n || n.length < 4) return [];
  return model.sessions.filter((s) => {
    const t = lc(s.title);
    return t === n || (n.length >= 8 && t.startsWith(n)) || (t.length >= 8 && n.startsWith(t));
  });
}

function retrieve(model, classified, { index = null, qvec = null, interestVec = null, interests = '', ctx = null, minScore = MIN_SCORE } = {}) {
  const intent = classified.intent;
  if (intent === 'followup_ordinal') {
    const i = classified.index === -1 ? ctx.items.length - 1 : classified.index;
    const item = ctx.items[i];
    return { papers: item && item.kind === 'paper' ? [item] : [], sessions: item && item.kind === 'session' ? [item] : [], picked: item || null, emptyReason: item ? '' : 'ordinal' };
  }
  if (intent === 'followup_when' || intent === 'followup_where' || intent === 'followup_authors' || intent === 'followup_about') {
    return { papers: ctx.items.filter((x) => x.kind === 'paper'), sessions: ctx.items.filter((x) => x.kind === 'session'), picked: ctx.items[0], fromCtx: true };
  }
  if (intent === 'followup_more') {
    const seed = ctx.items[0];
    const q = seed ? seed.title : ctx.topic || '';
    return retrieve(model, { intent: 'topic', topic: q }, { index, qvec: seed && qvec, interests, minScore });
  }
  if (intent === 'recommend') {
    const q = clean(interests);
    if (!q) return { papers: [], sessions: [], needInterests: true };
    // Interests are a list of topics, not one phrase (UIST search needs the phrase as typed).
    // Do not use the question embedding ("recommend sessions for my interests") — that would
    // drown the keyword hits. Use interestVec (the interests text) when the model is ready.
    const parts = q.split(/\s*(?:,|;|\band\b)\s*/i).map(clean).filter((p) => p.length >= 3);
    const papers = []; const sessions = []; const seenP = new Set(); const seenS = new Set();
    for (const part of (parts.length ? parts : [q])) {
      const got = retrieve(model, { intent: 'topic', topic: part }, { index: null, qvec: null, minScore });
      for (const c of got.papers || []) { if (!seenP.has(c.paperKey)) { seenP.add(c.paperKey); papers.push(c); } }
      for (const c of got.sessions || []) { if (!seenS.has(c.id)) { seenS.add(c.id); sessions.push(c); } }
    }
    if (index && interestVec) {
      const add = retrieve(model, { intent: 'topic', topic: q }, { index, qvec: interestVec, minScore });
      for (const c of add.papers || []) { if (!seenP.has(c.paperKey)) { seenP.add(c.paperKey); papers.push(c); } }
      for (const c of add.sessions || []) { if (!seenS.has(c.id)) { seenS.add(c.id); sessions.push(c); } }
    }
    return { papers, sessions, query: q };
  }
  if (intent === 'org') {
    const q = classified.org;
    const papers = searchPapers(model, q, { limit: 20 });
    const sessions = searchSessions(model, { q });
    return pack(model, papers, sessions, { index, qvec, query: q, minScore });
  }
  if (intent === 'author') {
    const people = findPeople(model, classified.name, { limit: 5 });
    if (!people.length) return { papers: [], sessions: [], people: [], emptyReason: 'person' };
    if (people.length === 1 || people[0].folded === fold(classified.name)) {
      const w = workOf(model, people[0].id);
      return {
        people, papers: w.items.map((it) => citePaper(model, it, 1, 'author')),
        sessions: w.sessions.map((s) => citeSession(model, s, 1, 'author')),
      };
    }
    return { people, papers: [], sessions: [], emptyReason: 'ambiguous-person' };
  }
  if (intent === 'room') {
    const rooms = searchRooms(model, classified.title || classified.topic, { limit: 3 });
    return { rooms, papers: [], sessions: [] };
  }
  if (intent === 'award') {
    const q = classified.topic || 'best paper';
    const papers = searchPapers(model, q, { limit: 20 });
    const sessions = searchSessions(model, { q });
    return pack(model, papers, sessions, { index: null, qvec: null, query: q, minScore }); // awards are keyword/phrase matches
  }

  const q = classified.title || classified.topic || queryText(classified.question || '');
  if (!q || q.length < 2) return { papers: [], sessions: [], emptyReason: 'empty' };
  let papers = searchPapers(model, q, { limit: 20 });
  let sessions = searchSessions(model, { q });
  // "human ai collaboration": the phrase is not in any title, but its words are (Refs t309u)
  if (!papers.length && !sessions.length) { const w = searchByWords(model, q); papers = w.papers; sessions = w.sessions; }
  // Title / when / where: a unique session (or paper) title match wins over related meaning hits.
  if (intent === 'title' || intent === 'about' || intent === 'when' || intent === 'where') {
    const sessExact = exactSessions(model, q);
    if (sessExact.length === 1) {
      return { sessions: [citeSession(model, sessExact[0], 1, 'title')], papers: [], exact: true };
    }
    const titled = papers.filter((r) => r.why === 'title' || lc(r.item.title) === lc(q) || lc(r.item.title).startsWith(lc(q) + ':' ) || (q.length >= 4 && lc(r.item.title).startsWith(lc(q))));
    if (titled.length === 1 || (titled.length > 1 && new Set(titled.map((r) => model.paperKey(r.item))).size === 1)) {
      return { papers: [citePaper(model, titled[0].item, 1, 'title')], sessions: [], exact: true };
    }
    if (titled.length >= 2 && titled.length <= 5) {
      const uniq = [];
      const seen = new Set();
      for (const r of titled) {
        const k = model.paperKey(r.item);
        if (seen.has(k)) continue;
        seen.add(k);
        uniq.push(citePaper(model, r.item, 1, 'title'));
      }
      return { papers: uniq, sessions: [], ambiguous: true };
    }
    const rooms = intent === 'where' || intent === 'room' ? searchRooms(model, q, { limit: 3 }) : [];
    const packed = pack(model, papers, sessions, { index, qvec, query: q, minScore });
    packed.rooms = rooms;
    return packed;
  }
  return pack(model, papers, sessions, { index, qvec, query: q, minScore });
}

function pack(model, kwPapers, kwSessions, { index, qvec, query, minScore }) {
  const paperScore = (why) => (why === 'title' ? 1 : why === 'abstract' ? 0.55 : 0.8);
  const papers = kwPapers.map((r) => citePaper(model, r.item, paperScore(r.why), r.why || 'keyword'));
  // Title-matched sessions score 1; a paper (or abstract) mention is 0.7, below a strong meaning session title.
  const ordered = [...kwSessions].sort((a, b) => Number(!!a.matched) - Number(!!b.matched));
  const sessions = ordered.map((h) => citeSession(model, h.session, h.matched ? 0.7 : 1, h.matched ? 'paper' : 'title'));
  let meaningMax = 0;
  if (index && qvec) {
    const hits = nearest(index, qvec, { k: 60 });
    if (hits.length) meaningMax = hits[0].score;
    const add = meaningAdditions(model, { papers: kwPapers, sessions: kwSessions }, hits, { papers: 8, sessions: 5, minScore });
    for (const r of add.papers) papers.push(citePaper(model, r.item, r.score, 'meaning'));
    for (const r of add.sessions) sessions.push(citeSession(model, r.session, r.score, 'meaning'));
  }
  const byScore = (a, b) => (b.score - a.score) || String(a.title || '').localeCompare(String(b.title || ''));
  papers.sort(byScore);
  sessions.sort(byScore);
  return { papers, sessions, meaningMax, query };
}

function authorList(authors) {
  const names = (authors || []).map((a) => a.name).filter(Boolean);
  if (!names.length) return '';
  if (names.length <= 1) return names[0];
  if (names.length <= 6) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 5).join(', ')} and ${names.length - 5} others`;
}

function placeLines(model, cite) {
  if (cite.kind === 'session' && cite.session) {
    return [spokenSession(model, cite.session)];
  }
  const slots = cite.slots || [];
  const lines = [];
  slots.forEach(({ item, session: s }, i) => {
    if (!s) return;
    const day = model.days[s.day] ? model.days[s.day].label : '';
    const bit = `${day} at ${item.start || s.start}, ${s.room || 'room to be announced'}, in ${s.title}${s.cancelled ? ' (cancelled)' : ''}`;
    lines.push(slots.length > 1 ? `${i === 0 ? 'Presented' : 'Also'} ${bit}.` : `It is presented ${bit}.`);
  });
  return lines;
}

/** Split official abstract (or other prose) into sentences. Never invents text. */
export function splitSentences(text) {
  const t = clean(text);
  if (!t) return [];
  const parts = t.split(/(?<=[.!?])(?:\s+|$)/).map(clean).filter((s) => s.length >= 2);
  return parts.length ? parts : [t];
}

/**
 * Extractive "about" quotes. When an official abstract is present: the top sentences by cosine
 * with qvec if embedMap has them, otherwise the first two sentences. Otherwise title clauses +
 * keywords. Never invents or rewrites.
 */
export function aboutQuotes(it, { qvec = null, embedMap = null } = {}) {
  if (it && it.abstract) {
    const sents = splitSentences(it.abstract);
    if (qvec && embedMap) {
      const scored = sents.map((p) => ({ p, score: embedMap[p] ? dot(qvec, embedMap[p]) : 0 })).sort((a, b) => b.score - a.score);
      const top = scored.filter((x) => x.score > 0).slice(0, 2).map((x) => x.p);
      if (top.length) return top;
    }
    return sents.slice(0, 2);
  }
  const parts = [];
  const title = clean(it.title);
  if (title.includes(':')) {
    const [head, ...rest] = title.split(':');
    parts.push(clean(rest.join(':')));
    if (clean(head) && clean(head).length >= 4) parts.push(clean(head));
  } else if (title) parts.push(title);
  for (const k of it.keywords || []) if (clean(k)) parts.push(clean(k));
  if (!parts.length) return [];
  if (qvec && embedMap) {
    const scored = parts.map((p) => ({ p, score: embedMap[p] ? dot(qvec, embedMap[p]) : 0 })).sort((a, b) => b.score - a.score);
    return scored.slice(0, 2).map((x) => x.p);
  }
  return parts.slice(0, 2);
}

function compose(model, question, classified, retrieved, { officialUrl = '' } = {}) {
  const intent = classified.intent;
  const link = officialUrl ? ` More on the official programme pages.` : '';

  if (intent === 'decline_rank') {
    return { type: 'decline', confidence: 'high', text: ['I don\'t rank papers or pick a favourite. I can list Best Paper and Honorable Mention awards from the programme, or search for a topic.'], items: [], dontKnow: false };
  }
  if (intent === 'decline_bio') {
    return { type: 'decline', confidence: 'high', text: ['I don\'t have speaker biographies. If you name someone in the programme, I can list their papers, sessions, times and rooms.'], items: [], dontKnow: false };
  }
  if (intent === 'decline_logistics') {
    return { type: 'decline', confidence: 'high', text: ['I don\'t have venue logistics such as bathrooms, wifi, hotels or restaurants. Ask me about a session, paper, author, room or award in the programme.'], items: [], dontKnow: false };
  }
  if (retrieved.needInterests) {
    return { type: 'need_interests', confidence: 'high', text: ['Tell me your interests first: say my interests are, then a few topics. I\'ll recommend sessions from the programme only.'], items: [], dontKnow: false };
  }
  if (retrieved.emptyReason === 'person') {
    return { type: 'unknown', confidence: 'high', text: [`No one called ${classified.name} is in the programme.`], items: [], dontKnow: true };
  }
  if (retrieved.emptyReason === 'ambiguous-person') {
    const people = retrieved.people || [];
    return {
      type: 'disambiguation', confidence: 'high',
      text: [`I found ${people.length} people matching ${classified.name}. Which one do you mean?`],
      items: [], people: people.map((p) => ({ id: p.id, name: p.name })),
      dontKnow: false,
    };
  }
  const roomQuery = lc(classified.title || classified.topic || '');
  const roomExact = (retrieved.rooms || []).find((r) => {
    const name = lc(r);
    return roomQuery && (name === roomQuery || name.includes(roomQuery) || (roomQuery.length >= 6 && roomQuery.includes(name)));
  });
  if (roomExact && (intent === 'where' || intent === 'room' || classified.ask === 'where' || (!retrieved.papers.length && !retrieved.sessions.length))) {
    const room = roomExact;
    const next = model.sessions.filter((s) => s.room === room && !s.cancelled).sort((a, b) => (a.day - b.day) || (a.startMin - b.startMin))[0];
    return {
      type: 'location', confidence: 'high',
      text: [`${room} is listed as a room in the programme.`, next ? `A session there: ${next.title}, ${model.days[next.day] ? model.days[next.day].label : ''}, ${timeRange(next)}.` : 'I don\'t have the next session in that room from here.'],
      items: next ? [citeSession(model, next, 1, 'room')] : [],
      dontKnow: false,
    };
  }

  const citations = mergeCitations(retrieved, intent);
  if (!citations.length) {
    return {
      type: 'unknown', confidence: 'low',
      text: ['I don\'t know that one from the programme. Try a few words from a title, an author, an organisation, or a topic. I won\'t invent a paper.'],
      items: [], dontKnow: true,
    };
  }
  // Honest "I don't know" when the only hits are weak meaning matches and nothing keyword-matched.
  const onlyWeakMeaning = citations.every((c) => c.why === 'meaning') && (retrieved.meaningMax || 0) < MIN_SCORE + 0.05;
  if (onlyWeakMeaning && !retrieved.exact) {
    return {
      type: 'unknown', confidence: 'low',
      text: ['I\'m not confident that is in the programme. Try fewer words, a title fragment, or turn on search by meaning in Settings if it is off.'],
      items: citations.slice(0, 3), dontKnow: true,
    };
  }

  const cap = intent === 'author' ? 12 : 3;
  const top = citations.slice(0, cap);
  const text = [];

  if (intent === 'author' && retrieved.people && retrieved.people[0]) {
    const person = retrieved.people[0];
    const n = retrieved.papers.length;
    text.push(`${person.name}${person.affiliation ? `, ${person.affiliation}` : ''} is an author of ${n} ${n === 1 ? 'contribution' : 'contributions'} in the programme.`);
    if (n === 1) {
      text.push(`${top[0].title} is by ${authorList(top[0].item.authors)}.`);
      text.push(...placeLines(model, top[0]));
    } else {
      text.push(`They are: ${retrieved.papers.slice(0, 5).map((p) => p.title).join('; ')}${n > 5 ? `, and ${n - 5} more` : ''}. Pick one for its time and room.`);
    }
  } else if (intent === 'about' || intent === 'followup_about') {
    const c = top.find((x) => x.kind === 'paper') || top[0];
    if (c.kind === 'paper') {
      const quotes = aboutQuotes(c.item, { qvec: retrieved.qvec, embedMap: retrieved.embedMap });
      text.push(`${c.title} is by ${authorList(c.item.authors) || 'authors listed in the programme'}.`);
      if (quotes.length && c.item.abstract) text.push(`The official abstract says: “${quotes.join(' ')}”.`);
      else if (quotes.length) text.push(`The programme describes it as: “${quotes[0]}”.`);
      else text.push('The bundled programme has the title, authors and schedule, but not the official abstract.');
      text.push(...placeLines(model, c));
      if (link) text.push(link.trim());
    } else {
      text.push(...placeLines(model, c));
    }
  } else if (intent === 'followup_authors') {
    const c = top.find((x) => x.kind === 'paper') || top[0];
    if (c.kind === 'paper') text.push(`${c.title} is by ${authorList(c.item.authors)}.`);
    else text.push(`I have the session ${c.title}, but not a single author list for the whole session.`);
  } else if (intent === 'followup_when' || intent === 'followup_where' || intent === 'when' || intent === 'where' || (intent === 'title' && !retrieved.ambiguous)) {
    const c = top[0];
    if (c.kind === 'paper') {
      text.push(`${c.title} is by ${authorList(c.item.authors)}.`);
      text.push(...placeLines(model, c));
    } else {
      text.push(...placeLines(model, c));
    }
  } else if (retrieved.ambiguous) {
    text.push(`I found ${retrieved.papers.length} papers with that name. Which one do you mean?`);
  } else if (intent === 'award') {
    const n = retrieved.papers.length;
    text.push(n ? `${n} ${n === 1 ? 'contribution has' : 'contributions have'} that award in the programme. First: ${top[0].title}.` : 'I could not find award-winning papers for that query.');
  } else if (intent === 'recommend') {
    text.push(`Here are programme items that match your interests. First: ${top[0].title}.`);
    if (top[0].kind === 'session') text.push(spokenSession(model, top[0].session));
    else text.push(...placeLines(model, top[0]));
  } else if (intent === 'followup_ordinal') {
    const c = retrieved.picked;
    if (c.kind === 'paper') {
      text.push(`${c.title} is by ${authorList(c.item.authors)}.`);
      text.push(...placeLines(model, c));
    } else text.push(...placeLines(model, c));
  } else {
    // topic / hybrid
    const sess = top.filter((c) => c.kind === 'session');
    const papers = top.filter((c) => c.kind === 'paper');
    if (sess.length) {
      text.push(`${retrieved.sessions.length} ${retrieved.sessions.length === 1 ? 'session matches' : 'sessions match'} that topic. First: ${spokenSession(model, sess[0].session)}`);
    } else if (papers.length) {
      text.push(`${retrieved.papers.length} ${retrieved.papers.length === 1 ? 'paper matches' : 'papers match'}. First: ${papers[0].title}, by ${authorList(papers[0].item.authors)}.`);
      text.push(...placeLines(model, papers[0]));
    }
  }

  return {
    type: retrieved.ambiguous ? 'disambiguation' : 'answer',
    confidence: retrieved.exact || citations.some((c) => c.why === 'title' || c.why === 'author' || c.why === 'keyword' || c.why === 'organization' || c.why === 'abstract') ? 'high' : 'medium',
    text: text.filter(Boolean),
    items: top,
    people: (retrieved.people || []).map((p) => ({ id: p.id, name: p.name })),
    dontKnow: false,
  };
}

function mergeCitations(retrieved, intent) {
  // For topic-style questions, session hits first (Ask UIST ranks sessions); for title/about, papers first.
  const sessionFirst = intent === 'topic' || intent === 'recommend' || intent === 'followup_more';
  const out = [];
  const seenP = new Set();
  const seenS = new Set();
  const push = (c) => {
    if (!c) return;
    if (c.kind === 'paper') {
      if (seenP.has(c.paperKey)) return;
      seenP.add(c.paperKey);
      out.push(c);
    } else {
      const titleKey = 't:' + lc(c.title);
      if (seenS.has(c.id) || seenS.has(titleKey)) return;
      seenS.add(c.id);
      seenS.add(titleKey);
      out.push(c);
    }
  };
  const papers = retrieved.papers || [];
  const sessions = retrieved.sessions || [];
  if (retrieved.picked) push(retrieved.picked);
  if (sessionFirst) {
    sessions.forEach(push);
    papers.forEach(push);
  } else {
    papers.forEach(push);
    sessions.forEach(push);
  }
  return out;
}

/**
 * Answer a question from programme data only.
 * opts: { parsed, ctx, interests, index, qvec, exampleVecs, officialUrl, minScore }
 */
export function answerAsk(model, question, opts = {}) {
  const classified = classifyAsk(question, opts);
  classified.question = question;
  const retrieved = ['decline_rank', 'decline_bio', 'decline_logistics'].includes(classified.intent)
    ? { papers: [], sessions: [] }
    : retrieve(model, classified, opts);
  retrieved.qvec = opts.qvec || retrieved.qvec;
  retrieved.embedMap = opts.embedMap || retrieved.embedMap;
  const answer = compose(model, question, classified, retrieved, opts);
  const ctxItems = (answer.items || []).map((c) => c);
  return {
    ...answer,
    intent: classified.intent,
    classified,
    ctx: {
      question, intent: classified.intent, topic: classified.topic || classified.title || classified.org || classified.name || '',
      items: ctxItems,
    },
  };
}

/** Top-3 citation keys (`p:<paperKey>` or `s:<sessionId>`) for eval. */
export function citationKeys(answer) {
  return (answer.items || []).slice(0, 3).map((c) => (c.kind === 'paper' ? `p:${c.paperKey}` : `s:${c.id}`));
}
