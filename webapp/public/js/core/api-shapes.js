/**
 * API v1 response shapes, built from the programme model. Used by the Node server (HTTP) and by the
 * browser's local API (no server), so both answer with byte-identical JSON. See docs/api-contract.md.
 */
import { searchSessions, findPeople, workOf, overlapsWith, planConflicts, briefing, toMin } from './program.js';
import { parse } from './commands.js';

export const API_VERSION = 'v1';

export const sessionSummary = (s) => ({
  id: s.id, sessionId: s.sessionId, title: s.title, type: s.type, date: s.date, day: s.day, start: s.start, end: s.end,
  room: s.room, floor: s.floor, chairs: s.chairs, talkCount: s.itemIds.length, url: s.url,
  endsNextDay: s.endsNextDay, cancelled: s.cancelled, movedFrom: s.movedFrom, rescheduled: s.rescheduled,
});
export const itemShape = (it) => ({
  id: it.id, contentId: it.contentId, sessionId: it.sessionId, title: it.title, type: it.type, start: it.start, end: it.end,
  authors: it.authors, award: it.award, doi: it.doi, keywords: it.keywords, abstract: it.abstract || '',
});
export const personShape = (model, p) => ({ id: p.id, name: p.name, affiliation: p.affiliation, workCount: (model.workByPerson.get(p.id) || []).length });

const ids = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);

/** Route table: name -> (model, params) => body. Params are plain strings/arrays. Throws {status} on bad input. */
export const handlers = {
  health: (m) => ({ ok: true, api: API_VERSION, edition: m.edition.id, editionLabel: m.edition.label, conference: m.conference.name, sessions: m.sessions.length, items: m.items.length, people: m.people.length, source: m.source }),
  conference: (m) => ({ edition: { id: m.edition.id, label: m.edition.label, synthetic: m.edition.synthetic, note: m.edition.note }, conference: m.conference, days: m.days, source: m.source }),
  sessions: (m, { q = '', day = '', type = '', limit = '50', offset = '0' }) => {
    const all = searchSessions(m, { q, day: day === '' ? null : day, type });
    const lim = Math.min(500, Math.max(1, Number(limit) || 50)); const off = Math.max(0, Number(offset) || 0);
    return { total: all.length, offset: off, sessions: all.slice(off, off + lim).map((r) => ({ ...sessionSummary(r.session), matched: r.matched })) };
  },
  session: (m, { id }) => {
    const s = m.session(id);
    if (!s) throw Object.assign(new Error('No such session'), { status: 404 });
    return { session: sessionSummary(s), items: m.itemsOf(s).map(itemShape) };
  },
  item: (m, { id }) => {
    const it = m.item(id);
    if (!it) throw Object.assign(new Error('No such item'), { status: 404 });
    const s = it.sessionId ? m.session(it.sessionId) : null;
    return { item: itemShape(it), session: s ? sessionSummary(s) : null };
  },
  people: (m, { q = '', limit = '20' }) => {
    if (!q) return { total: m.people.length, people: m.people.filter((p) => m.workByPerson.has(p.id)).map((p) => personShape(m, p)) };
    const list = findPeople(m, q, { limit: Math.min(200, Number(limit) || 20) });
    return { total: list.length, people: list.map((p) => personShape(m, p)) };
  },
  work: (m, { id }) => {
    const p = m.people.find((x) => x.id === String(id));
    if (!p) throw Object.assign(new Error('No such person'), { status: 404 });
    const w = workOf(m, p.id);
    return { person: personShape(m, p), sessions: w.sessions.map(sessionSummary), items: w.items.map(itemShape) };
  },
  planCheck: (m, { session_ids = [], candidate = '' }) => {
    const plan = ids(session_ids);
    return {
      overlaps: candidate ? overlapsWith(m, plan, String(candidate)).map(sessionSummary) : [],
      conflicts: [...planConflicts(m, plan)],
      unknown: plan.filter((id) => !m.session(id)),
    };
  },
  briefing: (m, { day = '0', time = '09:00', plan = '' }) => {
    const minute = toMin(time);
    if (minute < 0) throw Object.assign(new Error('time must be HH:MM'), { status: 400 });
    return { day: Number(day), time, sentences: briefing(m, ids(plan), { day: Number(day), minute }) };
  },
  parse: (_m, { text = '' }) => ({ command: parse(String(text).slice(0, 500)) }),
};
