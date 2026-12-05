/**
 * Shared on-device Saved sessions / Saved schedules (Refs #138).
 * Talks, museum papers, and recommended-meetup (person B) paper sessions live in one
 * localStorage list (`mochi.saved-sessions.v1`). Nothing is sent anywhere. Sessions are
 * always looked up in the real programme; this module never invents a slot or a title.
 */
import { remindToggleHtml, rememberedIds, leadMinutesOf, savedReminderId } from './reminders.js';

import { fold, paperSlots, workOf } from './program.js';
import { locationControlHtml } from './venue-map.js';

export const SAVED_SESSIONS_KEY = 'mochi.saved-sessions.v1';

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Visible label for a Save / Saved control. Saved always reads "Saved" (plus a check in the markup). */
export function saveToggleCaption(saved, unsavedLabel) {
  return saved ? 'Saved' : unsavedLabel;
}

export const SAVE_CHECK_ICON = '<svg class="save-toggle-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 9.5 17 19 7"/></svg>';

export function saveToggleInner(saved, unsavedLabel) {
  const label = saveToggleCaption(saved, unsavedLabel);
  return `${saved ? SAVE_CHECK_ICON : ''}${esc(label)}`;
}

/** Extract a canonical DOI (lower-case, no URL prefix) from a DOI or publisher URL. */
export function normalizeDoi(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  const m = t.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i);
  if (!m) return '';
  return m[0].replace(/[.)]+$/g, '').toLowerCase();
}

/*
 * Paper identity (#247). The same paper reaches the app as several records: the bundled CHI programme
 * (url https://dl.acm.org/doi/…), OpenAlex (doi https://doi.org/…, venue spelled out), and sometimes an
 * arXiv preprint of it. These helpers decide when two records are one paper, so lists show it once.
 */
const PREPRINT_DOI = /^10\.(48550|1101|2139|31219|31234|21203|20944|36227)\//;
const PREPRINT_TEXT = /arxiv|biorxiv|medrxiv|ssrn|psyarxiv|research square|techrxiv|preprint/i;
const doiOf = (p) => normalizeDoi(p?.doi || p?.url);
const yearOf = (p) => { const y = Number(p?.year ?? p?.publication_year); return Number.isFinite(y) && y > 0 ? y : 0; };

/** True for arXiv / bioRxiv / SSRN-style records: a published version of the same paper wins over these. */
export function isPreprintPaper(paper) {
  if (!paper) return false;
  if (PREPRINT_DOI.test(doiOf(paper))) return true;
  return PREPRINT_TEXT.test(`${paper.venue || ''} ${paper.url || ''}`);
}

/** One key per paper: `doi:…` when there is a DOI, else `title:<folded title>|<year>`. '' when nothing to go on. */
export function paperIdentity(paper) {
  const doi = doiOf(paper);
  if (doi) return `doi:${doi}`;
  const title = fold(paper?.title);
  if (!title) return paper?.id ? `id:${paper.id}` : '';
  const year = yearOf(paper);
  return `title:${title}${year ? `|${year}` : ''}`;
}

/**
 * Same paper? Same id or same DOI; otherwise the same folded title with years at most one apart (a preprint or
 * an online-first record is often dated the year before the CHI proceedings). Titles under four words are too
 * generic ("Introduction", "Panel") for that: they also need the same year and no conflicting DOIs.
 */
export function samePaper(a, b) {
  if (!a || !b) return false;
  if (a === b || (a.id && a.id === b.id)) return true;
  const da = doiOf(a), db = doiOf(b);
  if (da && da === db) return true;
  const title = fold(a.title);
  if (!title || title !== fold(b.title)) return false;
  const ya = yearOf(a), yb = yearOf(b);
  if (title.split(' ').length < 4) return (!ya || !yb || ya === yb) && !(da && db);
  return !ya || !yb || Math.abs(ya - yb) <= 1;
}

/** Lower is better: the CHI programme record, then a CHI-venue record, then any published one, then a preprint. */
export function paperPreference(paper) {
  if (/^CHI programs/.test(String(paper?.source || ''))) return 0;
  if (isPreprintPaper(paper)) return 3;
  return /\bCHI\b|Human Factors in Computing Systems/i.test(String(paper?.venue || '')) ? 1 : 2;
}

/** Collapse records of the same paper, in first-seen order, keeping the preferred record of each. */
export function dedupePapers(papers) {
  const out = [];
  for (const p of papers || []) {
    if (!p) continue;
    const i = out.findIndex((q) => samePaper(q, p));
    if (i < 0) out.push(p);
    else if (paperPreference(p) < paperPreference(out[i])) out[i] = p;
  }
  return out;
}

export function sessionsOverlap(a, b) {
  if (!a || !b || a.id === b.id) return false;
  if (a.day !== b.day) return false;
  return a.startMin < b.endMin && b.startMin < a.endMin;
}

/**
 * Resolve a paper to its canonical programme item (first slot). Several item rows that
 * are the same paper (same paperKey, presented in more than one slot) count as one hit.
 * Different papers that share a DOI or title stay unresolved — never pick among them.
 */
export function matchProgramPaper(model, paper) {
  if (!model || !paper) return null;
  const canonical = (hits) => {
    if (!hits.length) return null;
    const keys = new Set(hits.map((it) => model.paperKey(it)));
    if (keys.size !== 1) return null;
    return (model.slotsOf(hits[0]) || [])[0] || hits[0];
  };
  const doi = normalizeDoi(paper.doi || paper.url);
  if (doi) {
    const byDoi = (model.items || []).filter((it) => normalizeDoi(it.doi) === doi);
    const one = canonical(byDoi);
    if (one) return one;
    if (byDoi.length) {
      const title = fold(paper.title);
      const both = title ? canonical(byDoi.filter((it) => fold(it.title) === title)) : null;
      return both;
    }
  }
  const title = fold(paper.title);
  if (!title) return null;
  return canonical((model.items || []).filter((it) => fold(it.title) === title));
}

/** Unique name, or unique name+affiliation when the name is shared. Program id wins when it exists. */
export function matchProgramPerson(model, person) {
  if (!model || !person) return null;
  if (person.id) {
    const hit = (model.people || []).find((p) => p.id === person.id);
    if (hit) return hit;
  }
  const name = fold(person.name);
  if (!name) return null;
  const byName = (model.people || []).filter((p) => p.folded === name);
  if (byName.length === 1) return byName[0];
  const aff = fold(person.affiliation || person.aff || '');
  if (byName.length > 1 && aff) {
    const both = byName.filter((p) => fold(p.affiliation) === aff);
    if (both.length === 1) return both[0];
  }
  return null;
}

/** Programme sessions in which this person has an authored paper, earliest first. Real sessions only. */
export function sessionsForPerson(model, personId) {
  if (!model || !personId) return [];
  return workOf(model, personId).sessions.filter(Boolean);
}

/** Earliest chronological programme slot for a paper, or null. */
export function firstPaperSession(model, item) {
  if (!model || !item) return null;
  const slots = paperSlots(model, item).filter((x) => x.session);
  slots.sort((a, b) => (a.session.day - b.session.day) || (a.session.startMin - b.session.startMin) || String(a.session.id).localeCompare(String(b.session.id)));
  return slots[0]?.session || (item.sessionId ? model.sessionById?.get(item.sessionId) : null) || null;
}

/**
 * Choose person B's paper session: the earliest slot that does not overlap already
 * saved sessions. If every slot overlaps, still return the earliest (caller flags a conflict).
 */
export function pickPersonSession(model, person, savedEntries = []) {
  const who = matchProgramPerson(model, person);
  if (!who) return { person: null, session: null, allOverlap: false, sessions: [] };
  const sessions = sessionsForPerson(model, who.id);
  if (!sessions.length) return { person: who, session: null, allOverlap: false, sessions };
  const taken = [];
  for (const e of savedEntries) {
    const s = e?.sessionId && model.sessionById?.get(e.sessionId);
    if (s) taken.push(s);
  }
  const takenIds = new Set(taken.map((s) => s.id));
  const free = sessions.filter((s) => !takenIds.has(s.id) && !taken.some((t) => sessionsOverlap(s, t)));
  if (free.length) return { person: who, session: free[0], allOverlap: false, sessions };
  return { person: who, session: sessions[0], allOverlap: true, sessions };
}

/** Connected components of entries whose programme sessions overlap in time. */
export function conflictGroups(model, entries = []) {
  const list = (entries || []).filter((e) => e && e.sessionId && model?.sessionById?.get(e.sessionId));
  const n = list.length;
  const parent = list.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const uni = (a, b) => { const pa = find(a); const pb = find(b); if (pa !== pb) parent[pa] = pb; };
  for (let i = 0; i < n; i += 1) {
    const a = model.sessionById.get(list[i].sessionId);
    for (let j = i + 1; j < n; j += 1) {
      const b = model.sessionById.get(list[j].sessionId);
      if (sessionsOverlap(a, b)) uni(i, j);
    }
  }
  const buckets = new Map();
  for (let i = 0; i < n; i += 1) {
    const r = find(i);
    if (!buckets.has(r)) buckets.set(r, []);
    buckets.get(r).push(list[i]);
  }
  return [...buckets.values()].filter((g) => g.length > 1);
}

export function sessionEntryId(sessionId) { return `session:${sessionId}`; }
export function paperEntryId(paper, item, model) {
  if (item && model?.paperKey) return `paper:${model.paperKey(item)}`;
  if (item?.id) return `paper:${item.id}`;
  const doi = normalizeDoi(paper?.doi || paper?.url);
  if (doi) return `paper:doi:${doi}`;
  if (paper?.id) return `paper:museum:${paper.id}`;
  return `paper:title:${fold(paper?.title || '')}`;
}
/** A Museum session from an earlier CHI (no slot in this programme): kept with its papers (Papers to read). */
export function museumSessionEntryId(year, name) { return `msession:${Number(year) || ''}:${fold(name || '')}`; }
export function meetupEntryId(person) {
  if (person?.id) return `meetup:${person.id}`;
  if (person?.key) return `meetup:${person.key}`;
  return `meetup:name:${fold(person?.name || '')}`;
}

/** The programme session a Museum session is, if any: same CHI year and the same title, exactly one match. */
export function programSessionFor(model, session) {
  if (!model?.sessions || !session?.name) return null;
  if (Number(model.conference?.year) !== Number(session.year)) return null;
  const key = fold(session.name);
  const hits = model.sessions.filter((s) => fold(s.title) === key);
  return hits.length === 1 ? hits[0] : null;
}

function readList(storage) {
  try {
    const raw = storage.getItem(SAVED_SESSIONS_KEY);
    const list = raw == null ? [] : JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function writeList(storage, list) {
  try { storage.setItem(SAVED_SESSIONS_KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

/** A saved paper entry seen as a paper record (its id is the entry id, not a paper id). */
const entryPaper = (e) => ({ title: e.title, year: e.year, doi: e.doi, url: e.url });

/** Two saved paper entries for one paper (#247): same entry id, same programme item, or same paper identity. */
function sameSavedPaper(a, b) {
  if (a?.kind !== 'paper' || b?.kind !== 'paper') return false;
  if (a.id === b.id) return true;
  if (a.paperId && b.paperId) return a.paperId === b.paperId;
  return samePaper(entryPaper(a), entryPaper(b));
}

/** Saved paper entries, one per paper, most recently saved first. Stored data is left as it is. */
function uniquePaperEntries(entries) {
  const out = [];
  for (const e of entries || []) {
    if (!e || e.kind !== 'paper') continue;
    if (!out.some((x) => sameSavedPaper(x, e))) out.push(e);
  }
  return out;
}

/** Keep non-paper entries in place and drop repeated records of an already listed paper. */
function withoutDuplicatePapers(entries) {
  const papers = new Set(uniquePaperEntries(entries));
  return (entries || []).filter((e) => !e || e.kind !== 'paper' || papers.has(e));
}

/**
 * Listeners are shared by every store on the same storage object. App, Connections and Museum each create a store, and
 * the browser's `storage` event never reaches the page that wrote, so without this a Museum save would not update the
 * Connections tab badge until the next render. One listener's error does not stop the others.
 */
const SHARED_LISTENERS = new WeakMap();
function listenersFor(storage) {
  if (!storage || (typeof storage !== 'object' && typeof storage !== 'function')) return new Set();
  if (!SHARED_LISTENERS.has(storage)) SHARED_LISTENERS.set(storage, new Set());
  return SHARED_LISTENERS.get(storage);
}

export function createSavedSessions(storage = globalThis.localStorage) {
  const listeners = listenersFor(storage);
  const emit = () => {
    for (const fn of [...listeners]) {
      try { fn('saved-sessions'); } catch (err) { console.error('saved-sessions listener failed', err); }
    }
  };
  const upsert = (entry, drop = []) => {
    const dropIds = new Set(drop.map((x) => x.id));
    const list = readList(storage).filter((x) => x.id !== entry.id && !dropIds.has(x.id));
    list.unshift({ ...entry, at: entry.at || new Date().toISOString() });
    writeList(storage, list.slice(0, 500));
    emit();
    return list[0];
  };

  /** The entry savePaper would write for this paper (before any duplicate is folded into it). */
  const paperEntry = (model, paper, source) => {
    const item = matchProgramPaper(model, paper);
    const session = item ? firstPaperSession(model, item) : null;
    return {
      id: paperEntryId(paper, item, model),
      kind: 'paper',
      sessionId: session ? session.id : null,
      paperId: item ? item.id : null,
      title: (item && item.title) || paper.title || '',
      doi: (item && item.doi) || paper.doi || paper.url || '',
      year: paper.year || null,
      source,
    };
  };
  /** Stored entries for the same paper as `entry`, whatever id they were saved under (#247). */
  const savedCopies = (entry, list = readList(storage)) => list.filter((x) => sameSavedPaper(x, entry));

  const api = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    list() { return readList(storage); },
    get(id) { return readList(storage).find((x) => x.id === id) || null; },
    isSaved(id) { return readList(storage).some((x) => x.id === id); },
    hasSession(sessionId) { return !!sessionId && readList(storage).some((x) => x.sessionId === sessionId); },
    hasPaper(paperId) { return !!paperId && readList(storage).some((x) => x.paperId === paperId || x.id === `paper:${paperId}`); },
    /** Saved under this paper's id, or under the id of another record of the same paper (#247). */
    isPaperEntry(paper, model) {
      if (!paper) return false;
      return savedCopies(paperEntry(model, paper)).length > 0;
    },
    /** Saved papers, one entry per paper (older duplicate records stay stored but are not listed twice). */
    listPapers() { return uniquePaperEntries(readList(storage)); },
    togglePaper(model, paper, { source = 'connections' } = {}) {
      if (!paper) return false;
      const list = readList(storage);
      const copies = savedCopies(paperEntry(model, paper), list);
      if (copies.length) {
        writeList(storage, list.filter((x) => !copies.includes(x)));
        emit();
        return false;
      }
      return Boolean(api.savePaper(model, paper, { source }));
    },
    hasMeetup(person) { return api.isSaved(meetupEntryId(person)); },
    savedSessionIds() {
      return new Set(readList(storage).map((x) => x.sessionId).filter(Boolean));
    },
    saveSession(model, session, { source = 'schedule' } = {}) {
      const id = typeof session === 'string' ? session : session?.id;
      const s = id ? model?.sessionById?.get(id) : null;
      if (!s?.id) return null;
      return upsert({
        id: sessionEntryId(s.id),
        kind: 'session',
        sessionId: s.id,
        paperId: null,
        title: s.title,
        source,
      });
    },
    savePaper(model, paper, { source = 'museum' } = {}) {
      if (!paper || !(paper.title || paper.id || paper.doi || paper.url)) return null;
      const entry = paperEntry(model, paper, source);
      // Already saved from another record of this paper: refresh that one entry instead of adding a second.
      const copies = savedCopies(entry);
      const keep = copies.find((x) => x.id === entry.id) || copies[0];
      if (keep) {
        entry.id = keep.id;
        for (const k of ['sessionId', 'paperId', 'doi', 'year']) if (!entry[k] && keep[k]) entry[k] = keep[k];
      }
      return upsert(entry, copies);
    },
    saveMeetup(model, person, { source = 'connections', personKey } = {}) {
      if (!person || !(person.name || person.id || person.key || personKey)) return null;
      const ident = person.id || person.key || personKey ? { ...person, key: person.key || personKey } : person;
      const picked = pickPersonSession(model, ident, api.list());
      const who = picked.person;
      const session = picked.session;
      const name = (who && who.name) || person.name || '';
      return upsert({
        id: meetupEntryId(who || ident),
        kind: 'meetup',
        sessionId: session ? session.id : null,
        paperId: null,
        personId: who ? who.id : (person.id || null),
        personName: name,
        personKey: ident.key || personKey || null,
        title: session ? session.title : name,
        source,
        allOverlap: !!picked.allOverlap,
        noSession: !session,
      });
    },
    /**
     * A paper session seen in the Museum. If it is a session of this programme (same CHI year and title), it is saved
     * as that real session (My schedule, with its time and room); otherwise as a Museum session holding its papers.
     */
    museumSessionId(model, session) {
      const real = programSessionFor(model, session);
      return real ? sessionEntryId(real.id) : museumSessionEntryId(session?.year, session?.name);
    },
    isMuseumSessionSaved(model, session) { return !!session && api.isSaved(api.museumSessionId(model, session)); },
    toggleMuseumSession(model, session, { source = 'museum' } = {}) {
      if (!session?.name) return false;
      const id = api.museumSessionId(model, session);
      if (api.isSaved(id)) { api.remove(id); return false; }
      const real = programSessionFor(model, session);
      if (real) return Boolean(api.saveSession(model, real, { source }));
      const papers = (session.papers || []).slice(0, 60).map((p) => ({ title: p.title || '', url: p.url || p.doi || '', year: p.year || session.year || null }));
      return Boolean(upsert({ id, kind: 'museum-session', sessionId: null, paperId: null, title: session.name, year: Number(session.year) || null, theme: session.theme || '', papers, source }));
    },
    /** A circle from the Circle tab (#154): kept on the phone at its own time; not shared with anyone. */
    saveCircle(circle) {
      if (!circle?.id) return null;
      return upsert({ id: `circle:${circle.id}`, kind: 'circle', sessionId: null, paperId: null, title: circle.title || 'Circle', startsAt: circle.startsAt || '', place: circle.place || '', source: 'circle' });
    },
    remove(id) {
      const list = readList(storage);
      const hit = list.find((x) => x.id === id);
      if (!hit) return false;
      // A paper goes with any older duplicate record of it, so it does not reappear in a deduplicated list.
      writeList(storage, list.filter((x) => x.id !== id && !(hit.kind === 'paper' && sameSavedPaper(x, hit))));
      emit();
      return true;
    },
    removeSession(sessionId) {
      const list = readList(storage);
      const next = list.filter((x) => x.sessionId !== sessionId && x.id !== sessionEntryId(sessionId));
      if (next.length === list.length) return false;
      writeList(storage, next);
      emit();
      return true;
    },
    clear() { writeList(storage, []); emit(); },
    /** Put back a list taken from list() earlier (undo). */
    restore(list) { writeList(storage, Array.isArray(list) ? list : []); emit(); },
  };
  return api;
}

/** Weekday, date number and spoken date for one programme day ({ iso: "2027-05-10", label }). */
export function dayParts(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d?.iso || '');
  if (!m) { const [weekday = '', date = ''] = String(d?.label || '').split(' '); return { weekday, date, long: d?.label || '' }; }
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const fmt = (o) => dt.toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
  return { weekday: fmt({ weekday: 'short' }), date: String(dt.getUTCDate()), long: fmt({ weekday: 'long', day: 'numeric', month: 'long' }) };
}

/**
 * Day picker as a week strip: "All" (unless all: false) plus one cell per programme day (weekday over date). Up to six days fit a
 * 360 px phone with 44 px cells; a longer programme scrolls sideways. savedDays: day indexes with a saved item (dot).
 */
export function dayRowHtml(days, selectedDay, { savedDays = new Set(), all = true } = {}) {
  const list = days || [];
  const allOn = selectedDay == null || selectedDay === '' || selectedDay === 'all';
  // The name is the visible text ("Sat 26") plus the full date for screen readers, so Voice Control can match what is on screen.
  const cell = (key, top, num, more, on, dot) => `<button class="day-cell" type="button" data-day="${esc(key)}" aria-pressed="${on}"><span class="day-cell-top">${esc(top)}</span> <span class="day-cell-num">${esc(num)}</span>${more ? `<span class="sr-only">, ${esc(more)}</span>` : ''}<span class="day-cell-dot${dot ? ' on' : ''}" aria-hidden="true"></span></button>`;
  const cells = list.map((d) => {
    const p = dayParts(d);
    const has = savedDays.has(d.index);
    return cell(d.index, p.weekday, p.date, `${p.long}${has ? ', has saved items' : ''}`, selectedDay === d.index, has);
  });
  return `<div class="sched-day-row day-strip${list.length > 6 ? ' is-scroll' : ''}" role="group" aria-label="Day" style="--day-cells:${list.length + (all ? 1 : 0)}">${all ? cell('all', 'Days', 'All', '', allOn, false) : ''}${cells.join('')}</div>`;
}

function circleWhen(model, e) {
  // Circles carry their own venue-local time ("2027-05-11T12:30"); conference days sort with the programme.
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(e.startsAt || '');
  if (!m) return { s: null, sort: [98, 99999, e.at || ''], label: e.place ? `Undated · ${e.place}` : 'Undated', day: null };
  const dayIdx = (model.days || []).findIndex((d) => d.iso === m[1]);
  const d = new Date(`${m[1]}T00:00:00Z`);
  const dayLabel = dayIdx >= 0 ? model.days[dayIdx].label : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return { s: null, sort: [dayIdx >= 0 ? dayIdx : 97, Number(m[2]) * 60 + Number(m[3]), e.id], label: `${dayLabel} · ${m[2]}:${m[3]}${e.place ? ` · ${e.place}` : ''}`, day: dayIdx >= 0 ? dayIdx : null };
}

function entryWhen(model, e) {
  if (e.kind === 'circle') return circleWhen(model, e);
  const s = e.sessionId && model.sessionById?.get(e.sessionId);
  if (!s) return { s: null, sort: [99, 99999, e.at || ''], label: '' };
  const day = model.days?.[s.day];
  const label = `${day ? day.label : ''} · ${s.start}–${s.end}`.trim();
  return { s, sort: [s.day, s.startMin, s.id], label };
}

const DEFAULT_SAVED_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>';

/** Remind control for a saved session or a saved circle that has a start time. `n` is its reminder number, or 0 once that time has passed. */
function reminderControl(e, session, { reminded, lead, n }) {
  const id = savedReminderId(e);
  if (!id) return '';
  if (e.kind === 'circle' && !e.startsAt) return '';
  if (e.kind === 'session' && !session) return '';
  return remindToggleHtml(id, e.title, { on: reminded, lead, n });
}

function removeButtonHtml(e, savedIcon) {
  return `<button class="iconbtn plan-btn mine-remove" type="button" data-act="remove-saved-schedule" data-id="${esc(e.id)}" aria-pressed="true" aria-label="Remove from My schedule: ${esc(e.title || 'item')}">${savedIcon}</button>`;
}

function mineCard(model, e, { conflict = false, reminded = false, lead = 10, n = null, listen = () => '', savedIcon = DEFAULT_SAVED_ICON } = {}) {
  const { s } = entryWhen(model, e);
  const circleTime = e.kind === 'circle' ? /T(\d{2}:\d{2})$/.exec(e.startsAt || '') : null;
  const start = s ? s.start : (circleTime ? circleTime[1] : '');
  const end = s ? (s.end === s.start ? 'video' : s.end) : '';
  const kindLine = e.kind === 'meetup' ? `Meet ${esc(e.personName || '')}` : e.kind === 'paper' ? 'Paper' : e.kind === 'circle' ? 'Circle' : '';
  const href = s ? (e.kind === 'paper' && e.paperId ? `#/item/${esc(e.paperId)}` : `#/session/${esc(s.id)}`) : (e.kind === 'circle' ? '#/circle/circles' : (e.paperId ? `#/item/${esc(e.paperId)}` : ''));
  const title = href ? `<a class="title" href="${href}">${esc(e.title)}</a>` : `<b class="title">${esc(e.title)}</b>`;
  const inSession = s && e.kind !== 'session' && s.title !== e.title ? `<p class="mine-sub">In ${esc(s.title)}</p>` : '';
  const where = s ? `<div class="mine-where">${locationControlHtml(s.room, { empty: 'Room TBA' })}</div>`
    : e.kind === 'circle' && e.place ? `<p class="mine-sub">${esc(e.place)}</p>`
      : e.kind === 'meetup' && e.noSession ? '<p class="mine-sub">No paper session in this programme.</p>' : '';
  const flag = conflict ? '<p class="mine-conflict"><span class="badge warn">Overlaps another saved item</span></p>' : '';
  return `<article class="card mine-card${conflict ? ' is-conflict' : ''}" data-saved-id="${esc(e.id)}" data-kind="${esc(e.kind)}"${s ? ` data-sid="${esc(s.id)}"` : ''}>
    <p class="mine-time">${start ? `<b>${esc(start)}</b>` : '<b aria-hidden="true">–</b>'}${end ? `<small>${esc(end)}</small>` : ''}</p>
    <div class="mine-body">${kindLine ? `<p class="mine-kind">${kindLine}</p>` : ''}${title}${inSession}${where}${flag}</div>
    <div class="mine-actions">${listen(e, s)}${removeButtonHtml(e, savedIcon)}${reminderControl(e, s, { reminded, lead, n })}</div>
  </article>`;
}

/** A paper with no time slot in this programme (earlier years, or not matched): the Papers to read list. */
function isUnscheduledPaper(model, e) {
  if (e && e.kind === 'museum-session') return true; // an earlier CHI's session: read, not attend
  return e && e.kind === 'paper' && !(e.sessionId && model?.sessionById?.get(e.sessionId));
}

/** Day index of an entry with a time in this programme, else null. */
export function entryDay(model, e) {
  if (e.kind === 'circle') return circleWhen(model, e).day;
  const s = e.sessionId && model?.sessionById?.get(e.sessionId);
  return s ? s.day : null;
}

/**
 * My schedule: saved sessions, papers with a session, meetups and circles, by day and time. An item that overlaps
 * another saved item is flagged on its card. Papers with no time slot are left to papersToReadHtml.
 * opts.listen(entry, session) returns the Listen button; opts.savedIcon draws the filled bookmark.
 */
export function savedSchedulesHtml(model, entries, { day = null, reminderIds = rememberedIds(), lead = 10, numbers = null, listen, savedIcon } = {}) {
  const all = withoutDuplicatePapers(entries).filter((e) => e && !isUnscheduledPaper(model, e));
  const anyDay = day == null || day === '' || day === 'all';
  const filtered = anyDay ? all : all.filter((e) => entryDay(model, e) === Number(day));
  if (!filtered.length) {
    return `<div class="mine-empty" id="saved-schedules-empty"><p>${all.length ? 'Nothing saved on this day.' : 'Nothing saved yet. Tap the bookmark on any session to add it here.'}</p><a class="btn primary" href="#/schedule">Browse sessions</a></div>`;
  }
  const inConflict = new Set(conflictGroups(model, filtered).flat().map((e) => e.id));
  const ordered = [...filtered].sort((a, b) => {
    const aa = entryWhen(model, a).sort;
    const bb = entryWhen(model, b).sort;
    return (aa[0] - bb[0]) || (aa[1] - bb[1]) || String(aa[2]).localeCompare(String(bb[2]));
  });
  let lastHead = null;
  const blocks = ordered.map((e) => {
    const d = entryDay(model, e);
    const head = d == null ? 'Not scheduled yet' : (model.days?.[d]?.label || '');
    const h = head !== lastHead ? `<h3 class="slot mine-day">${esc(head)}</h3>` : '';
    lastHead = head;
    const rid = savedReminderId(e);
    return h + mineCard(model, e, { conflict: inConflict.has(e.id), reminded: Boolean(rid && reminderIds.has(rid)), lead, n: rid && numbers && numbers.has(rid) ? numbers.get(rid) : null, listen, savedIcon });
  });
  return `<div class="saved-schedules" id="saved-schedules">${blocks.join('')}</div>`;
}

const CIRCLE_MINUTES = 60; // ponytail: a circle stores its start only, so the grid draws it as one hour.

/**
 * My schedule as calendar blocks (core/schedule-views.js scheduleGridHtml). timed: entries with a day and time in this
 * programme, filtered to `day`; untimed: the rest that still belong on My schedule (not unscheduled papers).
 */
export function gridItems(model, entries, { day = null, color = () => '' } = {}) {
  const all = withoutDuplicatePapers(entries).filter((e) => e && !isUnscheduledPaper(model, e));
  const anyDay = day == null || day === '' || day === 'all';
  const timed = []; const untimed = [];
  for (const e of all) {
    const d = entryDay(model, e);
    if (d == null) { untimed.push(e); continue; }
    if (!anyDay && d !== Number(day)) continue;
    const { s, sort } = entryWhen(model, e);
    const start = s ? s.startMin : sort[1];
    const end = s ? s.endMin : start + CIRCLE_MINUTES;
    const href = s ? (e.kind === 'paper' && e.paperId ? `#/item/${encodeURIComponent(e.paperId)}` : `#/session/${encodeURIComponent(s.id)}`) : (e.kind === 'circle' ? '#/circle/circles' : '');
    const kindLabel = e.kind === 'meetup' ? `Meet ${e.personName || ''}`.trim() : e.kind === 'paper' ? 'Paper' : e.kind === 'circle' ? 'Circle' : '';
    timed.push({
      id: e.id, day: d, start, end, title: e.title || (s && s.title) || '', href, kindLabel,
      sub: s && e.kind !== 'session' && s.title !== e.title ? `In ${s.title}` : '',
      room: s ? (String(s.room || '').trim() || 'Room TBA') : (e.place || ''),
      color: s ? color(s) : '',
    });
  }
  return { timed, untimed };
}

/** Papers to read: saved papers with no time slot in this programme (the former Reading list). '' when none. */
export function papersToReadHtml(model, entries, { listen = () => '', savedIcon = DEFAULT_SAVED_ICON } = {}) {
  const all = (entries || []).filter((e) => isUnscheduledPaper(model, e));
  if (!all.length) return '';
  const papers = uniquePaperEntries(all); // one row per paper, however many times it was saved (#247)
  const sessions = all.filter((e) => e.kind === 'museum-session');
  const sessionRows = sessions.map((e) => {
    const list = (e.papers || []).map((p) => {
      const href = paperHref({ url: p.url });
      return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(p.title || 'Untitled paper')}</a>` : esc(p.title || 'Untitled paper')}</li>`;
    }).join('');
    const n = (e.papers || []).length;
    return `<article class="card mine-card mine-paper mine-msession" data-saved-id="${esc(e.id)}" data-kind="museum-session">
      <div class="mine-body"><p class="mine-kind">Session${yearLabel(e) ? ` · CHI ${esc(yearLabel(e))}` : ''}</p><b class="title">${esc(e.title || 'Untitled session')}</b>
        ${n ? `<details class="mine-msession-papers"><summary>${n} paper${n === 1 ? '' : 's'}</summary><ul>${list}</ul></details>` : ''}
        <p class="mine-sub">Saved in the Museum</p></div>
      <div class="mine-actions">${listen(e, null)}${removeButtonHtml(e, savedIcon)}</div>
    </article>`;
  }).join('');
  const rows = papers.map((e) => {
    const item = model ? matchProgramPaper(model, e) : null;
    const href = paperHref({ ...e, url: e.url || e.doi }, { item });
    const title = href
      ? `<a class="title" href="${esc(href)}"${href.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}>${esc(e.title || 'Untitled paper')}</a>`
      : `<b class="title">${esc(e.title || 'Untitled paper')}</b>`;
    // "CHI 2026 · Saved in Connections": which CHI, and where it was bookmarked (Yun 2026-12-03: the bare "2026 · Connections" was unclear).
    const meta = [yearLabel(e) ? `CHI ${yearLabel(e)}` : '', { museum: 'Saved in the Museum', connections: 'Saved in Connections', schedule: 'Saved from Sessions' }[e.source] || ''].filter(Boolean).join(' · ');
    return `<article class="card mine-card mine-paper" data-saved-id="${esc(e.id)}" data-kind="paper">
      <div class="mine-body">${title}${meta ? `<p class="mine-sub">${esc(meta)}</p>` : ''}</div>
      <div class="mine-actions">${listen(e, null)}${removeButtonHtml(e, savedIcon)}</div>
    </article>`;
  }).join('');
  return `<section class="mine-papers" id="reading-list" aria-labelledby="mine-papers-h">
    <h2 class="small-h" id="mine-papers-h">Papers to read · ${papers.length}${sessions.length ? ` · ${sessions.length} session${sessions.length === 1 ? '' : 's'}` : ''}</h2>
    <p class="small muted">Papers you bookmarked to read later. They aren't on this conference's schedule.</p>
    <div class="saved-schedules">${sessionRows}${rows}</div>
  </section>`;
}

/** https URL, programme paper route, or '' (plain text). Never invents a link. */
export function paperHref(paper, { item } = {}) {
  if (item?.id) return `#/item/${encodeURIComponent(item.id)}`;
  const doi = normalizeDoi(paper?.doi || paper?.url);
  if (doi) return `https://doi.org/${doi}`;
  try {
    const u = new URL(String(paper?.url || paper?.doi || '').trim());
    return u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

function yearLabel(entry) {
  const y = Number(entry?.year);
  return Number.isFinite(y) && y > 0 ? String(y) : '';
}

/**
 * Dedicated reading list of saved papers across conference years (issue #182).
 * Current-year papers still appear in Saved schedules / the Program when they
 * have a session. Earlier-year and unmatched (bridge) papers stay on this list.
 */
export function readingListHtml(entries, { model } = {}) {
  const papers = uniquePaperEntries(entries);
  if (!papers.length) return ''; // the fold appears once a paper is saved
  const rows = papers.map((e) => {
    const item = model ? matchProgramPaper(model, e) : null;
    const href = paperHref({ ...e, url: e.url || e.doi }, { item });
    const title = href
      ? `<a class="cn-reading-title" href="${esc(href)}"${href.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}>${esc(e.title || 'Untitled paper')}</a>`
      : `<span class="cn-reading-title">${esc(e.title || 'Untitled paper')}</span>`;
    const year = yearLabel(e);
    const inProgram = item && e.sessionId ? `<small>This year · in My schedule</small>` : (year ? `<small>${esc(year)}</small>` : '');
    const source = e.source ? `<small>${esc({ museum: 'Museum', connections: 'Connections', schedule: 'Program' }[e.source] || e.source)}</small>` : '';
    return `<li class="cn-reading-item" data-saved-id="${esc(e.id)}">
      <div class="cn-reading-body">${title}${inProgram}${source}</div>
      <button type="button" class="btn" data-act="reading-remove" data-id="${esc(e.id)}" data-reading-remove="${esc(e.id)}" aria-label="Remove ${esc(e.title || 'paper')} from the reading list">Remove</button>
    </li>`;
  }).join('');
  return `<details class="cn-reading" id="cn-reading"><summary><span>Saved papers</span><span class="cn-reading-count">${papers.length}</span></summary>
    <ul class="cn-reading-list">${rows}</ul></details>`;
}

