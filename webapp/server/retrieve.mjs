/**
 * Deterministic retrieval over the CHI programme for Ask MoCHI.
 * Filters (day, time, room, author, title, award) run before any language model.
 * "Who's here / at CHI'27 / is X here" uses only opted-in presence, never programme authors as attendees.
 */
export const EMPTY_TEXT = "I couldn't find that in the CHI'27 program.";

const EMPTY_SUGGESTIONS = 'You could try “when is the opening plenary”, “when is the closing plenary”, or “papers about trust”.';

/** Honest empty reply that echoes what was heard and offers spoken-style suggestions. */
export function emptyAnswerText(question) {
  const heard = String(question || '').replace(/\s+/g, ' ').trim();
  if (!heard) return `${EMPTY_TEXT} I didn’t catch a question. ${EMPTY_SUGGESTIONS}`;
  return `${EMPTY_TEXT} I heard “${heard}”. ${EMPTY_SUGGESTIONS}`;
}
export const AUTHOR_CAVEAT = 'listed as an author; may not attend in person';
export const NOT_CHECKED_IN = (name, paper) => (
  `${name} is listed on ${paper}, but hasn't checked in on MoCHI`
);
export const SIGNED_IN_LABEL = 'Signed in to MoCHI';

const WEEKDAYS = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const WEEK_RE = /\b(sat(urday)?|sun(day)?|mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rsday|r)?|fri(day)?)\b/i;

export function foldName(s) {
  return String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function clockOf(model, now) {
  if (now && typeof now === 'object' && Number.isInteger(now.day)) {
    const d = model.days[now.day];
    return { day: now.day, date: d?.iso, minutes: now.minutes ?? 0, label: d?.label, iso: d?.iso };
  }
  const demo = model.edition?.demo;
  if (demo && (model.edition.synthetic || model.edition.id === 'sandbox')) {
    const d = model.days[demo.day] || model.days[0];
    const [hh, mm] = String(demo.time || '09:00').split(':').map(Number);
    return { day: demo.day, date: d?.iso, minutes: (hh || 0) * 60 + (mm || 0), label: d?.label, iso: d?.iso, demo: true };
  }
  if (now instanceof Date || typeof now === 'number') {
    const dt = now instanceof Date ? now : new Date(now);
    const iso = dt.toISOString().slice(0, 10);
    const day = model.days.findIndex((d) => d.iso === iso);
    return { day: day >= 0 ? day : 0, date: iso, minutes: dt.getHours() * 60 + dt.getMinutes(), label: model.days[day >= 0 ? day : 0]?.label, iso };
  }
  const d = model.days[0];
  return { day: 0, date: d?.iso, minutes: 9 * 60, label: d?.label, iso: d?.iso };
}

function weekdayIndex(word) {
  const w = word.toLowerCase();
  const map = { sat: 0, saturday: 0, sun: 1, sunday: 1, mon: 2, monday: 2, tue: 3, tues: 3, tuesday: 3, wed: 4, wednesday: 4, thu: 5, thur: 5, thursday: 5, fri: 6, friday: 6 };
  return map[w];
}

export function parseDay(question, model, clock) {
  const q = String(question || '');
  const ql = q.toLowerCase();
  if (/\btoday\b/.test(ql)) return clock.day;
  if (/\btomorrow\b/.test(ql)) {
    const next = clock.day + 1;
    return next < model.days.length ? next : null;
  }
  for (let i = 0; i < model.days.length; i++) {
    const label = String(model.days[i].label || '').toLowerCase();
    // "Tue 29 Apr", "29 Apr", "28 April"
    const short = label.replace(/,/g, '');
    if (short && ql.includes(short)) return i;
    const m = /(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.exec(label);
    if (m && new RegExp(`\\b${m[1]}\\s+${m[2]}`, 'i').test(q)) return i;
  }
  const wm = WEEK_RE.exec(q);
  if (wm) {
    const want = weekdayIndex(wm[1]);
    if (want != null) {
      const hit = model.days.findIndex((d) => {
        const name = String(d.label || '').split(/\s+/)[0].toLowerCase();
        return weekdayIndex(name) === want;
      });
      if (hit >= 0) return hit;
    }
  }
  return null;
}

export function parseTimeRange(question) {
  const q = String(question || '');
  const ql = q.toLowerCase();
  const after = /\b(?:after|from)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(q);
  if (after) {
    let h = Number(after[1]); const m = Number(after[2] || 0); const ap = (after[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return { start: h * 60 + m, end: 24 * 60, exact: false, after: true };
  }
  const hm = /\b(?:at|around|@)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(q)
    || /(?<!\bafter\s)(?<!\bfrom\s)\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i.exec(q);
  if (hm) {
    let h = Number(hm[1]); const m = Number(hm[2] || 0); const ap = (hm[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    const start = h * 60 + m;
    return { start, end: start + 1, exact: true };
  }
  if (/\bmorning\b/.test(ql)) return { start: 5 * 60, end: 12 * 60, exact: false };
  if (/\bafternoon\b/.test(ql)) return { start: 12 * 60, end: 17 * 60, exact: false };
  if (/\bevening\b/.test(ql)) return { start: 17 * 60, end: 23 * 60 + 59, exact: false };
  return null;
}

export function parseRoom(question, model) {
  const q = String(question || '');
  const rooms = [...new Set(model.sessions.map((s) => s.room).filter(Boolean))];
  rooms.sort((a, b) => b.length - a.length);
  const ql = q.toLowerCase();
  for (const r of rooms) {
    if (ql.includes(String(r).toLowerCase())) return r;
  }
  const m = /\b(?:in|room)\s+([A-Za-z]?\d{2,4}(?:\+[A-Za-z]?\d{2,4})?)\b/.exec(q);
  return m ? m[1] : null;
}

export function parseAward(question) {
  const q = String(question || '');
  if (/\bbest papers?\b/i.test(q)) return 'Best Paper';
  if (/\bhonou?rable mentions?\b/i.test(q)) return 'Honorable Mention';
  if (/\b(which|what|list|won|winning)\b/i.test(q) && /\bawards?\b/i.test(q)) return 'any';
  return null;
}

/** Presence-list questions: who's here / at the conference / at CHI'27. */
export function isPresenceListQuestion(question) {
  const q = String(question || '');
  return /\bwho(?:'s|’s| is)\s+(here|at\s+(the\s+)?(conference|chi(\s*'?\s*27)?))\b/i.test(q)
    || /\bwho(?:'s|’s| is)\s+(signed in|checked in)\b/i.test(q)
    || /\banyone\s+here\b/i.test(q)
    || /\bwho\s+is\s+at\s+chi\b/i.test(q);
}

/** "Is X here / at CHI'27 / signed in / checked in?" */
export function parseIsHereName(question) {
  const q = String(question || '').trim();
  const m = /\b(?:is|has)\s+(.+?)\s+(here|at\s+(the\s+)?(conference|chi(\s*'?\s*27)?)|signed\s+in|checked\s+in)\b/i.exec(q);
  if (!m) return null;
  return m[1].replace(/^(mr|ms|dr|prof)\.?\s+/i, '').replace(/\s+/g, ' ').trim();
}

export function isPresenceQuestion(question) {
  return isPresenceListQuestion(question) || Boolean(parseIsHereName(question));
}

export function isAuthorshipQuestion(question) {
  const q = String(question || '');
  return /\b(papers? by|work by|sessions by|authored by|authors? of|who (?:wrote|authored|are the authors)|who is presenting|who presents|presenting in)\b/i.test(q)
    || /'s\s+(papers?|work|sessions?)\b/i.test(q);
}

function peopleByName(model) {
  const map = new Map();
  for (const p of model.people) {
    const k = foldName(p.name);
    if (!k) continue;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(p);
  }
  return map;
}

export function findPeopleByName(model, name) {
  const k = foldName(name);
  if (!k) return [];
  const map = peopleByName(model);
  if (map.has(k)) return map.get(k);
  // unique longest contained name
  const hits = [];
  for (const [nk, people] of map) {
    if (k.includes(nk) || nk.includes(k)) hits.push(...people);
  }
  // prefer exact-length closer matches
  const exactish = hits.filter((p) => foldName(p.name) === k);
  return exactish.length ? exactish : (hits.length === 1 ? hits : []);
}

export function parseAuthor(question, model) {
  const q = String(question || '');
  const patterns = [
    /\b(?:papers?|work|sessions?|talks?|posters?)\s+by\s+(.+?)(?:\s*\?|$)/i,
    /\b(?:by|author(?:ed)?\s+by)\s+(.+?)(?:\s*\?|$)/i,
    /\b(.+?)(?:'s|’s)\s+(?:papers?|work|sessions?|talks?)\b/i,
  ];
  for (const re of patterns) {
    const m = re.exec(q);
    if (m) {
      const name = m[1].replace(/^(mr|ms|dr|prof)\.?\s+/i, '').trim();
      const people = findPeopleByName(model, name);
      if (people.length) return { name: people[0].name, people, query: name };
      if (name) return { name, people: [], query: name };
    }
  }
  // A known programme name appearing in the question
  const names = [...model.people].sort((a, b) => b.name.length - a.name.length);
  for (const p of names) {
    if (p.name.length < 5) continue;
    if (q.toLowerCase().includes(p.name.toLowerCase())) {
      return { name: p.name, people: findPeopleByName(model, p.name), query: p.name };
    }
  }
  return null;
}

export function stripTitleDecorations(hint) {
  return String(hint || '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/\s+(time|times|schedule|start|starts|starting)$/i, '')
    .trim();
}

export function parseTitleHint(question, model) {
  const q = String(question || '').trim();
  const quoted = /[“"']([^”"']{8,})[”"']/.exec(q);
  if (quoted) return stripTitleDecorations(quoted[1]);
  // Spoken "when is" / "when's" / "when will" / "what time is the keynote"
  const when = /(?:when(?:['’]s| is| will)|(?:what|whats|what['’]s)\s+time(?:['’]s| is)?)\s+(.+?)\??$/i.exec(q);
  if (when) return stripTitleDecorations(when[1]);
  const where = /(?:where)\s+is\s+(.+?)\??$/i.exec(q);
  if (where) return stripTitleDecorations(where[1]);
  const timeOf = /^(?:(?:what|whats|what['’]s|when)(?:['’]s|\s+is)?\s+)?(.+?)\s+time\??$/i.exec(q);
  if (timeOf) {
    const rest = stripTitleDecorations(timeOf[1]);
    if (rest && !/^(what|whats|when|where|the|a|an)$/i.test(rest)) return rest;
  }
  const about = /(?:tell me about|what is|what's|what’s)\s+(.+?)(?:\s+about)?\??$/i.exec(q);
  if (about) {
    const rest = about[1].trim();
    if (/^(on\s+)?(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|fri|sat|sun)\b/i.test(rest)) return null;
    if (/^(in|at|on|room)\s+/i.test(rest)) return null;
    return stripTitleDecorations(rest);
  }
  const wrote = /(?:who (?:wrote|authored)|who is presenting in|presenting in)\s+(.+?)\??$/i.exec(q);
  if (wrote) return stripTitleDecorations(wrote[1]);
  return null;
}

function sessionInTime(s, range) {
  if (!range) return true;
  const start = s.startMin;
  if (range.exact) return start === range.start;
  if (range.after) return start >= range.start;
  return start >= range.start && start < range.end;
}

function workOf(model, personId) {
  return model.items.filter((it) => (it.authors || []).some((a) => a.personId === personId));
}

function foldTitle(text) {
  return foldName(text).replace(/^(the|a|an) /, '');
}

function matchTitle(text, hint) {
  const a = foldTitle(text);
  const b = foldTitle(hint);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

export function matchPresence(presenceList, { name, orcid } = {}) {
  const list = presenceList || [];
  if (orcid) {
    const hit = list.find((p) => p.orcid === orcid);
    if (hit) return [hit];
  }
  if (!name) return [];
  const k = foldName(name);
  return list.filter((p) => foldName(p.name) === k);
}

/**
 * Retrieve programme (and presence) records for a question.
 * presenceList must already be the opted-in, unexpired public list.
 */
export function retrieve(model, question, { presenceList = [], savedSessionIds = [], now } = {}) {
  const clock = clockOf(model, now);
  const q = String(question || '').trim();
  const filters = {};
  const sources = { sessions: [], items: [], people: [], presence: [] };

  if (isPresenceListQuestion(q)) {
    return { intent: 'presence_list', filters, clock, sessions: [], items: [], people: [], presence: presenceList.slice(), empty: presenceList.length === 0 };
  }

  const hereName = parseIsHereName(q);
  if (hereName) {
    const presenceHits = matchPresence(presenceList, { name: hereName });
    const authors = findPeopleByName(model, hereName);
    const authorItems = authors.flatMap((p) => workOf(model, p.id));
    return {
      intent: 'presence_person',
      filters: { name: hereName },
      clock,
      sessions: [],
      items: presenceHits.length ? [] : authorItems,
      people: presenceHits.length ? [] : authors,
      presence: presenceHits,
      empty: presenceHits.length === 0 && authors.length === 0 && authorItems.length === 0,
    };
  }

  const day = parseDay(q, model, clock);
  if (day != null) filters.day = day;
  const time = parseTimeRange(q);
  if (time) filters.time = time;
  const room = parseRoom(q, model);
  if (room) filters.room = room;
  const award = parseAward(q);
  if (award) filters.award = award;
  const author = isAuthorshipQuestion(q) || /\bby\s+[A-Z]/.test(q) ? parseAuthor(q, model) : (isAuthorshipQuestion(q) ? parseAuthor(q, model) : null);
  // Always try author parse for "papers by X" etc.
  const authorInfo = parseAuthor(q, model);
  if (isAuthorshipQuestion(q) && authorInfo) filters.author = authorInfo;
  else if (authorInfo && authorInfo.people.length && /\b(by|author|'s|’s)\b/i.test(q)) filters.author = authorInfo;

  const titleHint = parseTitleHint(q, model);
  if (titleHint) filters.title = titleHint;

  const next = /\bwhat(?:'s|’s| is)\s+next\b/i.test(q) || /\bup next\b/i.test(q);
  if (next) filters.next = true;

  const saved = /\b(my (plan|schedule)|saved (sessions|schedule)|what did i save)\b/i.test(q);
  if (saved) filters.saved = true;
  if (/\b(cancelled|canceled|withdrawn)\b/i.test(q)) filters.cancelled = true;

  let sessions = model.sessions.slice();
  let items = model.items.slice();

  if (filters.saved) {
    const ids = new Set(savedSessionIds || []);
    sessions = sessions.filter((s) => ids.has(s.id));
    items = items.filter((it) => ids.has(it.sessionId));
  }
  if (filters.cancelled) {
    sessions = sessions.filter((s) => s.cancelled);
    items = items.filter((it) => model.session(it.sessionId)?.cancelled);
  }
  if (filters.day != null) {
    sessions = sessions.filter((s) => s.day === filters.day);
    items = items.filter((it) => {
      const s = model.session(it.sessionId);
      return s && s.day === filters.day;
    });
  }
  if (filters.time) {
    sessions = sessions.filter((s) => sessionInTime(s, filters.time));
    items = items.filter((it) => {
      const s = model.session(it.sessionId);
      return s && sessionInTime({ startMin: (it.start && minutes(it.start)) || s.startMin, endMin: (it.end && minutes(it.end)) || s.endMin }, filters.time);
    });
  }
  if (filters.room) {
    const want = foldName(filters.room);
    sessions = sessions.filter((s) => foldName(s.room) === want);
    items = items.filter((it) => foldName(model.session(it.sessionId)?.room) === want);
  }
  if (filters.award) {
    items = items.filter((it) => it.award && (filters.award === 'any' || it.award === filters.award));
    const sids = new Set(items.map((it) => it.sessionId));
    sessions = sessions.filter((s) => sids.has(s.id));
  }
  if (filters.author) {
    const ids = new Set(filters.author.people.map((p) => p.id));
    if (ids.size) {
      items = items.filter((it) => (it.authors || []).some((a) => ids.has(a.personId)));
      const sids = new Set(items.map((it) => it.sessionId));
      sessions = sessions.filter((s) => sids.has(s.id));
      sources.people = filters.author.people.slice();
    } else if (!filters.title && filters.author.query) {
      filters.title = filters.author.query;
    }
  }
  if (filters.title) {
    const sessHits = sessions.filter((s) => matchTitle(s.title, filters.title));
    const itemHits = items.filter((it) => matchTitle(it.title, filters.title));
    if (sessHits.length || itemHits.length) {
      sessions = sessHits.length ? sessHits : sessions.filter((s) => itemHits.some((it) => it.sessionId === s.id));
      items = itemHits.length ? itemHits : items.filter((it) => sessHits.some((s) => s.id === it.sessionId));
    } else {
      sessions = [];
      items = [];
      if (filters.author && !filters.author.people.length) sources.people = [];
    }
  }

  if (filters.next) {
    const day = clock.day;
    sessions = model.sessions.filter((s) => (s.day === day && s.startMin >= clock.minutes) || s.day > day)
      .sort((a, b) => a.day - b.day || a.startMin - b.startMin);
    const upcoming = sessions[0];
    if (upcoming) {
      const same = sessions.filter((s) => s.day === upcoming.day && s.startMin === upcoming.startMin);
      sessions = same.slice(0, 12);
      items = items.filter((it) => sessions.some((s) => s.id === it.sessionId));
    } else {
      sessions = [];
      items = [];
    }
  }

  // Topic / leftover keyword filter when no tight structured match was requested
  const structured = filters.day != null || filters.time || filters.room || filters.award || filters.author || filters.title || filters.next || filters.saved || filters.cancelled;
  if (!structured) {
    const tokens = foldName(q).split(' ').filter((t) => t.length > 3 && !STOP.has(t));
    if (tokens.length) {
      const score = (text) => tokens.reduce((n, t) => n + (foldName(text).includes(t) ? 1 : 0), 0);
      items = model.items.map((it) => ({ it, n: score(it.title) + score((it.keywords || []).join(' ')) }))
        .filter((x) => x.n >= Math.min(2, tokens.length) && x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 12)
        .map((x) => x.it);
      sessions = model.sessions.map((s) => ({ s, n: score(s.title) }))
        .filter((x) => x.n >= Math.min(2, tokens.length) && x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 12)
        .map((x) => x.s);
    }
  }

  const authorship = Boolean(filters.author) || isAuthorshipQuestion(q);
  const empty = sessions.length === 0 && items.length === 0 && sources.people.length === 0;
  return {
    intent: authorship ? 'authorship' : (filters.award ? 'award' : (filters.next ? 'next' : (filters.saved ? 'saved' : (structured ? 'filter' : 'search')))),
    filters,
    clock,
    sessions,
    items,
    people: sources.people,
    presence: [],
    empty,
  };
}

function minutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

const STOP = new Set(['what', 'which', 'when', 'where', 'who', 'whom', 'this', 'that', 'with', 'from', 'about', 'have', 'there', 'their', 'were', 'been', 'being', 'does', 'sessions', 'session', 'paper', 'papers', 'talk', 'talks', 'show', 'tell', 'please', 'chi27', 'conference', 'programme', 'program', 'today', 'tomorrow', 'morning', 'afternoon', 'evening', 'after', 'before', 'here', 'time', 'times', 'schedule', 'scheduled', 'start', 'starts', 'starting']);

/** IDs the model is allowed to cite (retrieved records only). */
export function allowedIds(retrieved) {
  const ids = new Set();
  for (const s of retrieved.sessions || []) ids.add(`session:${s.id}`);
  for (const it of retrieved.items || []) ids.add(`item:${it.id}`);
  for (const p of retrieved.people || []) ids.add(`person:${p.id}`);
  for (const p of retrieved.presence || []) ids.add(`presence:${p.orcid}`);
  return ids;
}

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_INDEX = Object.fromEntries([
  ...MONTHS_SHORT.map((n, i) => [n.toLowerCase(), i + 1]),
  ...MONTHS_LONG.map((n, i) => [n.toLowerCase(), i + 1]),
  ['sept', 9],
]);
const WEEKDAY_INDEX = Object.fromEntries([
  ...WEEKDAYS_SHORT.map((n, i) => [n.toLowerCase(), i]),
  ...WEEKDAYS_LONG.map((n, i) => [n.toLowerCase(), i]),
  ['tues', 2], ['thur', 4], ['thurs', 4],
]);

/** Parse an ISO date from the programme. The year is available to callers but labels omit it. */
export function datePartsFromIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day, 12));
  if (Number.isNaN(dt.getTime()) || dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  const weekday = dt.getUTCDay();
  return {
    year,
    month,
    day,
    weekday,
    iso: `${m[1]}-${m[2]}-${m[3]}`,
    label: `${WEEKDAYS_SHORT[weekday]} ${day} ${MONTHS_SHORT[month - 1]}`,
    labelLong: `${WEEKDAYS_LONG[weekday]} ${day} ${MONTHS_LONG[month - 1]}`,
    md: `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/** Weekday + day + month, no year — e.g. "Tue 29 Apr". Uses the programme day label when present. */
export function formatSessionDate(session, model, { long = false } = {}) {
  const iso = session?.date || (model && session?.day != null && model.days[session.day]?.iso) || '';
  const parts = datePartsFromIso(iso);
  if (long) return parts?.labelLong || '';
  const fromDay = model && session?.day != null ? (model.days[session.day]?.label || '') : '';
  return fromDay || parts?.label || '';
}

function sessionDateFields(session, model) {
  const iso = session?.date || (model && session?.day != null && model.days[session.day]?.iso) || '';
  const parts = datePartsFromIso(iso);
  const date = formatSessionDate(session, model);
  const dateLong = formatSessionDate(session, model, { long: true });
  return { date, dateLong: dateLong && dateLong !== date ? dateLong : (parts?.labelLong || dateLong || undefined) };
}

export function compactRecords(retrieved, model) {
  return {
    intent: retrieved.intent,
    filters: retrieved.filters,
    sessions: (retrieved.sessions || []).slice(0, 20).map((s) => ({
      id: s.id,
      title: s.title,
      ...sessionDateFields(s, model),
      start: s.start || '',
      end: s.end || '',
      room: s.room || '',
      cancelled: !!s.cancelled,
    })),
    items: (retrieved.items || []).slice(0, 20).map((it) => {
      const s = it.sessionId && model && typeof model.session === 'function' ? model.session(it.sessionId) : null;
      const dates = s ? sessionDateFields(s, model) : {};
      return {
        id: it.id,
        title: it.title,
        award: it.award || '',
        authors: (it.authors || []).slice(0, 8).map((a) => a.name),
        sessionId: it.sessionId,
        ...dates,
        start: it.start || s?.start || '',
        end: it.end || s?.end || '',
        room: s?.room || '',
      };
    }),
    people: (retrieved.people || []).slice(0, 20).map((p) => ({ id: p.id, name: p.name, affiliation: p.affiliation || '' })),
    presence: (retrieved.presence || []).slice(0, 50).map((p) => ({ orcid: p.orcid, name: p.name, affiliation: p.affiliation || '' })),
    empty: retrieved.empty,
  };
}

export function normalizeClock(hh, mm) {
  const h = Number(hh);
  const m = Number(mm);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function collectStrings(value, out = []) {
  if (typeof value === 'string' || typeof value === 'number') out.push(String(value));
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}

const ISO_DATE_RE = /\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/g;
const MDY_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?!:)(?:(?:\s*,\s*|\s+)((?:19|20)\d{2}))?\b/gi;
const DMY_RE = /\b(\d{1,2})(?:st|nd|rd|th)?(?!:)\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:(?:\s*,\s*|\s+)((?:19|20)\d{2}))?\b/gi;
const YEAR_RE = /\b(?:19|20)\d{2}\b/g;
const WEEKDAY_WORD_RE = /\b(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi;
const TIME_RE = /\b(?:([01]?\d|2[0-3]):([0-5]\d)|(?:([1-9]|1[0-2])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)))\b/gi;
const ROOM_RES = [
  /\bAnnex Hall [A-Z]?\d+(?:\s*\+\s*[A-Z]?\d+)?\b/gi,
  /\bGarden Lounge [A-Z]\b/gi,
  /\bNational Convention Hall\b/gi,
  /\bVirtual Room\b/gi,
  /\bNorth \dF(?:\s*(?:&|and)\s*\dF)?\b/gi,
  /\b[A-Z]\d{2,4}(?:\s*\+\s*[A-Z]?\d{2,4})?(?:-workshop|-DC)?\b/g,
  /\broom\s+(?!to be announced)([A-Za-z]?\d{2,4}(?:\s*\+\s*[A-Za-z]?\d{2,4})?(?:-workshop|-DC)?)\b/gi,
];

function extractDatesAndYears(text) {
  const years = new Set();
  const md = new Set();
  const weekdays = new Set();
  const src = String(text || '');
  for (const re of [ISO_DATE_RE, MDY_RE, DMY_RE, YEAR_RE, WEEKDAY_WORD_RE]) re.lastIndex = 0;
  let m;
  while ((m = ISO_DATE_RE.exec(src))) {
    years.add(m[1]);
    md.add(`${m[2]}-${m[3]}`);
  }
  while ((m = MDY_RE.exec(src))) {
    const month = MONTH_INDEX[m[1].toLowerCase()];
    if (!month) continue;
    md.add(`${String(month).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`);
    if (m[3]) years.add(m[3]);
  }
  while ((m = DMY_RE.exec(src))) {
    const month = MONTH_INDEX[m[2].toLowerCase()];
    if (!month) continue;
    md.add(`${String(month).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`);
    if (m[3]) years.add(m[3]);
  }
  while ((m = YEAR_RE.exec(src))) years.add(m[0]);
  while ((m = WEEKDAY_WORD_RE.exec(src))) {
    const idx = WEEKDAY_INDEX[m[0].toLowerCase()];
    if (idx != null) weekdays.add(idx);
  }
  return { years, md, weekdays };
}

function extractTimes(text) {
  const times = new Set();
  const src = String(text || '');
  TIME_RE.lastIndex = 0;
  let m;
  while ((m = TIME_RE.exec(src))) {
    if (m[1] != null) {
      const t = normalizeClock(m[1], m[2]);
      if (t) times.add(t);
      continue;
    }
    let h = Number(m[3]);
    const min = m[4] != null ? Number(m[4]) : 0;
    const ap = (m[5] || '').replace(/\./g, '').toLowerCase();
    if (ap === 'am' && h === 12) h = 0;
    if (ap === 'pm' && h !== 12) h += 12;
    const t = normalizeClock(h, min);
    if (t) times.add(t);
  }
  return times;
}

function extractRooms(text) {
  const rooms = [];
  const src = String(text || '');
  for (const re of ROOM_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src))) rooms.push((m[1] || m[0]).trim());
  }
  return rooms;
}

function stripEditionNames(text, editionLabel = '') {
  let t = String(text || '');
  t = t.replace(/\bCHI\s*'?\d{2}\b/gi, 'CHI');
  t = t.replace(/\bCHI\s*(?:19|20)\d{2}\b/gi, 'CHI');
  if (editionLabel) {
    const escaped = editionLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(escaped, 'gi'), 'EDITION');
  }
  return t;
}

function roomAllowed(mention, allowedRooms) {
  const folded = foldName(mention);
  if (!folded) return true;
  for (const room of allowedRooms) {
    if (room === folded || room.includes(folded) || folded.includes(room)) return true;
  }
  return false;
}

/** Calendar facts attested in compact record date/time/room fields (not titles: a year in a paper title must not license “April 29, 2025”). */
export function factsFromRecords(records) {
  const years = new Set();
  const md = new Set();
  const weekdays = new Set();
  const times = new Set();
  const rooms = new Set();
  const dateBlobs = [];
  const timeBlobs = [];
  const addRow = (row) => {
    if (!row) return;
    if (row.date) dateBlobs.push(row.date);
    if (row.dateLong) dateBlobs.push(row.dateLong);
    if (row.dateIso) dateBlobs.push(row.dateIso);
    if (row.start) timeBlobs.push(row.start);
    if (row.end) timeBlobs.push(row.end);
    if (row.room) rooms.add(foldName(row.room));
  };
  for (const s of records?.sessions || []) addRow(s);
  for (const it of records?.items || []) addRow(it);
  for (const s of dateBlobs) {
    const extracted = extractDatesAndYears(s);
    for (const y of extracted.years) years.add(y);
    for (const d of extracted.md) md.add(d);
    for (const w of extracted.weekdays) weekdays.add(w);
  }
  for (const s of timeBlobs) {
    for (const t of extractTimes(s)) times.add(t);
  }
  rooms.delete('');
  return { years, md, weekdays, times, rooms };
}

/**
 * Returns issues (strings) when the answer states a year, calendar date, time, or room
 * that is not present in the compact records. Conference names like CHI'27 / CHI 2027
 * are ignored. "room to be announced" is allowed.
 */
export function unsupportedAnswerFacts(text, records, { editionLabel = '' } = {}) {
  const allowed = factsFromRecords(records);
  const body = stripEditionNames(String(text || ''), editionLabel)
    .replace(/\broom to be announced\b/gi, ' ')
    .replace(/\ba room to be announced\b/gi, ' ');
  const issues = [];
  const got = extractDatesAndYears(body);
  for (const y of got.years) {
    if (!allowed.years.has(y)) issues.push(`year ${y}`);
  }
  for (const d of got.md) {
    if (!allowed.md.has(d)) issues.push(`date ${d}`);
  }
  for (const w of got.weekdays) {
    if (!allowed.weekdays.has(w)) issues.push(`weekday ${WEEKDAYS_LONG[w]}`);
  }
  for (const t of extractTimes(body)) {
    if (!allowed.times.has(t)) issues.push(`time ${t}`);
  }
  for (const room of extractRooms(body)) {
    if (!roomAllowed(room, allowed.rooms)) issues.push(`room ${room}`);
  }
  return issues;
}
