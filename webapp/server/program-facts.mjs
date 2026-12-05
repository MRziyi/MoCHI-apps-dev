/**
 * Programme facts for Ask and voice, ported from Ask UIST (salt-family/ConTour: uist26_event_qa.json +
 * chiBot scoreFact). Ask UIST answers logistics questions ("who are the keynote speakers", "when is the
 * closing plenary") from verified facts with aliases, scored by alias and token overlap, before its
 * general schedule search. Here the facts are built at runtime from the loaded programme only (nothing
 * hand-written), so every time, room and name comes from the feed.
 *
 * Follow-up context: a question that only says "the speaker", "it", "there", "when", "where" borrows the
 * topic of the attendee's previous question ("When is the keynote?" → "Who is the speaker?").
 * Ambiguity: "who is the speaker" with no keynote named and no context lists both and asks
 * "Opening or closing keynote?".
 */
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'for', 'at', 'in', 'on', 'to', 'is', 'are', 'was', 'be', 'it', 'its', 'this', 'that', 'what', 'whats', 'when', 'where', 'which', 'who', 'whos', 'whom', 'how', 'do', 'does', 'can', 'could', 'you', 'me', 'i', 'tell', 'about', 'please', 'chi', 'chi27', '2027', 'there', 'any', 'will', 'give', 'gives', 'giving']);

export function normalize(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]s\b/g, 's').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function stem(t) { return t.length > 4 ? t.replace(/(ies|es|s)$/, (m) => (m === 'ies' ? 'y' : '')) : t; }
function tokens(text) { return normalize(text).split(' ').filter((t) => t.length > 1 && !STOP.has(t)).map(stem); }

const cache = new WeakMap();

function dayOf(model, s) { return (model.days || []).find((d) => d.iso === s.date)?.label || model.days?.[s.day]?.label || s.date || ''; }
function sub(model, s) { return [dayOf(model, s), s.start && s.end ? `${s.start}–${s.end}` : s.start, s.room || 'Room to be announced'].filter(Boolean).join(' · '); }
function srcSession(model, s) { return { kind: 'session', id: s.id, title: s.title, sub: sub(model, s) }; }
function srcItem(model, it, s) {
  const who = (it.authors || []).slice(0, 4).map((a) => a.name).join(', ');
  return { kind: 'item', id: it.id, title: it.title, sub: [who, s ? sub(model, s) : ''].filter(Boolean).join(' · '), award: it.award || '', sessionId: it.sessionId || '' };
}

/** Build the facts from the programme (cached per model). */
export function programFacts(model) {
  if (!model || !Array.isArray(model.sessions)) return [];
  if (cache.has(model)) return cache.get(model);
  const facts = [];
  const sessionOf = (id) => (typeof model.session === 'function' ? model.session(id) : null) || model.sessions.find((x) => x.id === id) || null;
  const keynotes = (model.items || []).filter((it) => /keynote/i.test(`${it.type || ''} ${it.title || ''}`))
    .map((it) => ({ it, s: sessionOf(it.sessionId) })).filter((k) => k.s && !k.s.cancelled)
    .sort((a, b) => (a.s.date || '').localeCompare(b.s.date || '') || (a.it.start || a.s.start || '').localeCompare(b.it.start || b.s.start || ''));
  const kLine = ({ it, s }) => {
    const who = (it.authors || []).map((a) => a.name).filter(Boolean).join(', ');
    return `“${it.title}”${who ? `, by ${who},` : ''} is ${dayOf(model, s)}, ${it.start || s.start}–${it.end || s.end}, in ${s.room || 'a room to be announced'}${s.title ? `, in “${s.title}”` : ''}.`;
  };
  const speakers = (k) => (k.it.authors || []).map((a) => a.name).filter(Boolean);
  if (keynotes.length) {
    facts.push({
      id: 'keynotes', topic: 'keynote',
      aliases: ['keynote', 'keynotes', 'keynote speaker', 'keynote speakers', 'speaker for the keynote', 'speakers for the keynotes', 'who is the keynote speaker', 'who are the keynote speakers', 'who is giving the keynote', 'when is the keynote', 'where is the keynote', 'keynote time', 'keynote room', 'keynote talk', 'keynote speech'],
      text: keynotes.length === 1 ? kLine(keynotes[0]) : `There are ${keynotes.length} keynotes. ${keynotes.map(kLine).join(' ')}`,
      sources: keynotes.flatMap((k) => [srcItem(model, k.it, k.s)]),
      clarify: keynotes.length > 1 ? `${keynotes.map((k) => (/closing/i.test(k.it.title) ? 'closing' : /opening/i.test(k.it.title) ? 'opening' : '')).filter(Boolean).length === keynotes.length ? 'Opening or closing keynote?' : 'Which keynote?'}` : '',
      speakers: keynotes.flatMap(speakers),
    });
    keynotes.forEach((k, i) => {
      const which = /opening/i.test(k.it.title) ? 'opening' : /closing/i.test(k.it.title) ? 'closing' : '';
      const ord = i === 0 ? 'first' : i === keynotes.length - 1 ? 'last' : `keynote ${i + 1}`;
      const names = speakers(k);
      facts.push({
        id: `keynote-${i + 1}`, topic: 'keynote',
        aliases: [which && `${which} keynote`, which && `${which} keynote speaker`, which && `speaker for the ${which} keynote`, `${ord} keynote`, i === 1 ? 'second keynote' : '', ...names, ...names.map((n) => `${n} keynote`), ...names.map((n) => `${n.split(' ').slice(-1)[0]} keynote`)].filter(Boolean),
        text: kLine(k),
        sources: [srcItem(model, k.it, k.s), srcSession(model, k.s)],
      });
    });
  }
  const sessionsLike = (re) => model.sessions.filter((s) => re.test(s.title || '') && !s.cancelled);
  const plen = (word, extra) => {
    const list = sessionsLike(new RegExp(`^${word} plenary`, 'i'));
    if (!list.length) return;
    const s = list[0];
    facts.push({ id: `${word.toLowerCase()}-plenary`, topic: `${word.toLowerCase()} plenary`, aliases: [`${word} plenary`, `${word} ceremony`, `${word} session`, ...extra], text: `“${s.title}” is ${dayOf(model, s)}, ${s.start}–${s.end}, in ${s.room || 'a room to be announced'}.`, sources: [srcSession(model, s)] });
  };
  plen('Opening', ['when does the conference start', 'welcome session', 'opening']);
  plen('Closing', ['when does the conference end', 'closing', 'award announcement']);
  const breaks = sessionsLike(/coffee break/i);
  if (breaks.length) {
    const byDay = new Map();
    for (const s of breaks) { const d = dayOf(model, s); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(`${s.start}–${s.end}${s.room ? ` (${s.room})` : ''}`); }
    facts.push({ id: 'coffee-breaks', topic: 'coffee break', aliases: ['coffee', 'coffee break', 'coffee breaks', 'break', 'breaks', 'where can i get coffee', 'when is the break'], text: `Coffee breaks: ${[...byDay].map(([d, t]) => `${d} ${t.join(' and ')}`).join('; ')}.`, sources: breaks.slice(0, 6).map((s) => srcSession(model, s)) });
  }
  const recep = sessionsLike(/reception/i).filter((s) => !/poster|demo/i.test(s.title));
  if (recep.length) {
    facts.push({ id: 'reception', topic: 'reception', aliases: ['reception', 'conference reception', 'welcome reception', 'party'], text: recep.map((s) => `“${s.title}” is ${dayOf(model, s)}, ${s.start}–${s.end}, in ${s.room || 'a room to be announced'}.`).join(' '), sources: recep.map((s) => srcSession(model, s)) });
  }
  const days = model.days || [];
  if (days.length) facts.push({ id: 'dates', topic: 'dates', aliases: ['conference dates', 'what days is the conference', 'how long is the conference', 'first day', 'last day', 'dates'], text: `The programme runs from ${days[0].label} to ${days[days.length - 1].label}.`, sources: [] });
  cache.set(model, facts);
  return facts;
}

/** Ask UIST scoreFact: exact alias 100, alias inside the question 70 (+ length), question inside alias 35, +8 per shared token. */
export function scoreFact(fact, question) {
  const q = normalize(question);
  if (!q) return 0;
  let score = 0;
  for (const alias of fact.aliases || []) {
    const a = normalize(alias);
    if (!a) continue;
    if (q === a) score = Math.max(score, 100 + a.length);
    else if (new RegExp(`(^| )${a}( |$)`).test(q)) score = Math.max(score, 70 + a.length);
    else if (a.includes(q) && q.length >= 5) score = Math.max(score, 35);
  }
  const qt = new Set(tokens(question));
  const ft = new Set(tokens(`${(fact.aliases || []).join(' ')}`));
  for (const t of qt) if (ft.has(t)) score += 8;
  return score;
}

// Ask UIST factCoversQualifier: a fact answers only if it covers every content word of the question
// ("keynote on Mars", "keynote on Tuesday" fall through to the full search, which can say it found nothing).
const GENERIC = new Set(['time', 'times', 'room', 'rooms', 'location', 'place', 'speaker', 'speakers', 'speaking', 'name', 'start', 'starts', 'end', 'ends', 'held', 'happen', 'happening', 'detail', 'details', 'info', 'information', 'get', 'find', 'go', 'going', 'talk', 'speech', 'schedule', 'today', 'program', 'programme', 'official', 'exact', 'again', 'know', 'want', 'like', 'would', 'should', 'need', 'say', 'said', 'mean', 'one', 'he', 'she', 'they', 'him', 'her', 'them', 'giving', 'presenting', 'presenter', 'next']);
function covers(fact, question) {
  const known = new Set([...tokens((fact.aliases || []).join(' ')), ...tokens(fact.text)]);
  return tokens(question).every((t) => GENERIC.has(t) || known.has(t));
}

const REFERENT = /\b(speaker|speakers|speaking|he|she|they|him|her|them|it|there|that|this one|when|where|what time|which room|who)\b/i;
const TOPIC_WORDS = /\b(keynote|plenary|ceremony|coffee|break|reception|dates?|conference)\b/i;
const MIN_SCORE = 70;

/**
 * Best programme fact for a question, or null. `context` is the attendee's previous question(s).
 * Returns { id, text, sources, clarify? }.
 */
export function matchProgramFact(model, question, { context = [] } = {}) {
  const facts = programFacts(model);
  if (!facts.length) return null;
  const best = (q) => {
    let top = null;
    for (const f of facts) {
      const sc = covers(f, q) ? scoreFact(f, q) : 0;
      if (!top || sc > top.sc) top = { f, sc };
    }
    return top && top.sc >= MIN_SCORE ? top : null;
  };
  // Name a specific person's keynote ("Mutale Nkonde") or "opening keynote" → the single keynote fact wins on score.
  let hit = best(question);
  const prev = (Array.isArray(context) ? context : [context]).map((c) => String(c || '')).filter(Boolean);
  if (!hit && REFERENT.test(question) && !TOPIC_WORDS.test(question)) {
    // Follow-up: borrow the topic of the latest earlier question that matched a fact.
    for (let i = prev.length - 1; i >= 0 && !hit; i -= 1) {
      const p = best(prev[i]);
      if (p) hit = best(`${question} ${prev[i]}`) || p;
    }
  }
  if (!hit && /^\s*(who(?:['’]s| is| are| was)|what(?:['’]s| is) the name of)\b[^?]*\bspeakers?\b/i.test(question) && question.split(/\s+/).length <= 7 && !TOPIC_WORDS.test(question)) {
    // "Who is the speaker?" with nothing earlier: keynotes are the only named speakers in the feed.
    const k = facts.find((f) => f.id === 'keynotes');
    if (k) return { id: k.id, text: k.text, sources: k.sources, clarify: k.clarify || '' };
  }
  if (!hit) return null;
  return { id: hit.f.id, text: hit.f.text, sources: hit.f.sources, clarify: '' };
}
