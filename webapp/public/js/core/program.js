/**
 * MoCHI programme model: shared by the browser app, the Node API server and the tests (ES module, no deps).
 * Input: an operator-supplied file in mochi.program.v1 format.
 * Output shapes are the public API contract (docs/api-contract.md): Session, Item (talk/paper), Person.
 *
 * "Last, First" search reuses the UIST 2026 helper (ConTour webapp/public/uist26/name-search.js, vendored in
 * public/vendor/contour/). It is looked up on globalThis.Uist26NameSearch (browser <script>, or set by Node).
 */

import { EDITIONS } from './editions.js';
import * as U from './uist-search.js';

const fold = (v) => String(v == null ? '' : v).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/['\u2019]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const toMin = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
const nameSearch = () => globalThis.Uist26NameSearch || null;
const STOP = new Set('a an and are as at be by for from how in into is it of on or the to with about session sessions talk talks paper papers'.split(' '));

export { fold, toMin };

/** The 11-character YouTube video id in a youtube.com / youtu.be URL, or '' (anything else, or a malformed id). */
export function youtubeId(url) {
  let u; try { u = new URL(url); } catch { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const host = u.hostname.replace(/^(www|m)\./, '');
  const id = host === 'youtu.be' ? u.pathname.slice(1)
    : host === 'youtube.com' ? (u.searchParams.get('v') || (/^\/(?:embed|shorts|live)\/([^/]+)/.exec(u.pathname) || [])[1] || '')
      : '';
  return /^[\w-]{11}$/.test(id) ? id : '';
}

/** Compact file -> model with lookups. Pure; call once. */
export function expandProgram(c) {
  const people = c.people.map((p, i) => ({ index: i, id: p.id, name: p.name, affiliation: p.aff || '', folded: fold(p.name) }));
  const dayIndex = new Map(c.days.map((d) => [d.iso, d.index]));
  const items = c.items.map((it) => ({
    id: it.id, contentId: it.cid, sessionId: it.s, title: it.t, type: it.ty, start: it.st, end: it.en,
    authors: it.a.map(([p, a]) => ({ personId: people[p].id, name: people[p].name, affiliation: a >= 0 ? c.affs[a] : people[p].affiliation })),
    award: it.aw || '', doi: it.doi || '', keywords: it.kw || [], abstract: '', hasVideo: !!it.vid,
    videoUrl: typeof it.vid === 'string' ? it.vid : '',
  }));
  const sessions = c.sessions.map((s) => ({
    id: s.id, sessionId: s.sid, title: s.t, type: s.ty, date: s.d, day: dayIndex.get(s.d), start: s.st, end: s.en,
    // minutes from midnight of the session's day; a session that ends after midnight ends at 24 h + end
    startMin: toMin(s.st), endMin: Math.max(toMin(s.en) + (s.nx || toMin(s.en) < toMin(s.st) ? 1440 : 0), toMin(s.st) + 1), endsNextDay: !!s.nx,
    room: s.r, floor: s.f,
    chairs: s.ch.map((p) => people[p].name), itemIds: s.i.map((k) => items[k].id), url: s.url,
    cancelled: s.cx || '', movedFrom: s.mv ? s.mv.from : '', movedWhy: s.mv ? s.mv.why : '', rescheduled: s.rs || 0,
    hasVideo: (s.i || []).some((k) => items[k]?.hasVideo),
  }));
  const firstAff = new Map();
  for (const it of items) for (const a of it.authors) if (a.affiliation && !firstAff.has(a.personId)) firstAff.set(a.personId, a.affiliation);
  for (const p of people) if (!p.affiliation) p.affiliation = firstAff.get(p.id) || '';
  const sessionById = new Map(sessions.map((s) => [s.id, s]));
  const itemById = new Map(items.map((it) => [it.id, it]));
  // per-person work (authored items), for "sessions by NAME" and badge results
  const workByPerson = new Map();
  for (const it of items) for (const a of it.authors) {
    if (!workByPerson.has(a.personId)) workByPerson.set(a.personId, []);
    workByPerson.get(a.personId).push(it.id);
  }
  const searchText = new Map(sessions.map((s) => {
    const its = s.itemIds.map((id) => itemById.get(id));
    return [s.id, {
      title: fold(s.title),
      body: fold([s.type, s.room, ...its.map((it) => `${it.title} ${it.keywords.join(' ')}`)].join(' ')),
      people: fold([...s.chairs, ...its.flatMap((it) => it.authors.map((a) => `${a.name} ${a.affiliation}`))].join(' ')),
    }];
  }));
  // One paper can be presented in several slots (e.g. a late-breaking work in a 10:30 and a 15:40 poster session):
  // group items by content id, or by normalized title + authors when there is none.
  const alias = new Map(); const paperOfItem = new Map(); const papers = new Map();
  for (const it of items) {
    const k1 = it.contentId ? `c:${it.contentId}` : '';
    const k2 = fold(it.title) ? `t:${fold(it.title)}|${it.authors.map((a) => fold(a.name)).join(',')}` : '';
    const key = (k1 && alias.get(k1)) || (k2 && alias.get(k2)) || k1 || k2 || `i:${it.id}`;
    if (k1) alias.set(k1, key);
    if (k2) alias.set(k2, key);
    paperOfItem.set(it.id, key);
    if (!papers.has(key)) papers.set(key, []);
    papers.get(key).push(it);
  }
  const slotOrder = (a, b) => { const x = sessionById.get(a.sessionId); const y = sessionById.get(b.sessionId); return (!x || !y) ? 0 : ((x.day - y.day) || (toMin(a.start || x.start) - toMin(b.start || y.start)) || (x.startMin - y.startMin)); };
  for (const list of papers.values()) list.sort(slotOrder);
  const ed = EDITIONS[c.edition] || null;
  const edition = {
    id: c.edition || 'unknown', label: ed?.id === 'independent' ? c.conference.name : ed ? ed.label : c.conference.name, synthetic: c.synthetic === true || !!(ed && ed.synthetic),
    note: ed ? ed.note : '', infoUrl: ed ? ed.infoUrl : c.conference.programUrl, infoLabel: ed ? ed.infoLabel : 'Official programme',
    demo: ed ? ed.demo : { day: 0, time: '10:00' },
  };
  const types = (c.types || []).map((t) => ({ name: t.n, color: t.c || '' }));
  const typeColor = new Map(types.map((t) => [t.name, t.color]));
  const floors = (c.floors || []).map((f) => ({
    id: String(f.id), name: f.n, map: f.map || '',
    rooms: (f.r || []).map((r) => ({ id: String(r.id), name: r.n })),
  }));
  return {
    format: c.format, edition, source: c.source, conference: c.conference, days: c.days,
    sessions, items, people, sessionById, itemById, workByPerson, searchText, types, typeColor, floors,
    session: (id) => sessionById.get(id) || null,
    item: (id) => itemById.get(id) || null,
    itemsOf: (s) => (s ? s.itemIds.map((id) => itemById.get(id)) : []),
    /** Same key for every slot of one paper. */
    paperKey: (it) => paperOfItem.get(it.id) || `i:${it.id}`,
    /** Every presentation slot (item) of the paper, by time; [0] is the paper's canonical item. */
    slotsOf: (it) => (it ? papers.get(paperOfItem.get(it.id)) || [it] : []),
  };
}

/** Path of the lazily loaded abstracts file that sits next to program.json. */
export const abstractsPath = (programUrl = '') => String(programUrl).replace(/program\.json(?:\?.*)?$/, 'abstracts.json');

/** Attach official abstracts (by content id) to every slot of a paper. Missing papers stay ''. */
export function attachAbstracts(model, bundle) {
  const byCid = bundle && (bundle.byCid || bundle);
  if (!model || !byCid) return model;
  for (const it of model.items) {
    const a = it.contentId != null ? byCid[String(it.contentId)] : '';
    it.abstract = a || '';
  }
  delete model._uistView; // keyword search must pick up abstracts after a lazy load
  return model;
}

const sortByTime = (a, b) => (a.day - b.day) || (a.startMin - b.startMin) || a.title.localeCompare(b.title);

/** People whose name matches q: "Last, First", "First Last", or a part of a name. */
export function findPeople(model, q, { limit = 20 } = {}) {
  const ns = nameSearch();
  const parsed = ns ? ns.parseNameQuery(q) : null;
  const fq = fold(q);
  if (!fq) return [];
  const out = [];
  for (const p of model.people) {
    let hit = false;
    if (parsed && parsed.comma) hit = ns.nameMatches(p.name, parsed);
    else hit = (` ${p.folded} `).includes(` ${fq}`) || (parsed && ns.nameMatches(p.name, parsed));
    if (hit && model.workByPerson.has(p.id)) out.push(p);
  }
  // exact full-name hits first, then by amount of work
  out.sort((a, b) => (Number(b.folded === fq) - Number(a.folded === fq)) || (model.workByPerson.get(b.id).length - model.workByPerson.get(a.id).length) || a.name.localeCompare(b.name));
  return out.slice(0, limit);
}

/** Sessions (sorted) and the items a person authored. */
export function workOf(model, personId) {
  const items = (model.workByPerson.get(personId) || []).map((id) => model.itemById.get(id));
  const sessions = [...new Set(items.map((it) => it.sessionId).filter(Boolean))].map((id) => model.sessionById.get(id)).sort(sortByTime);
  return { items, sessions };
}

/**
 * Programme search: the PapersClaw UIST 2026 list search (core/uist-search.js). Sessions by time, each with
 * `matched` (why it matched) and `matchedItems` (the papers it matched).
 */
export function searchSessions(model, opts = {}) { return U.searchSessions(model, opts); }

/** Papers matching q (UIST search), once per paper: [{ item, slots, why }]. */
export function searchPapers(model, q, opts = {}) { return U.searchPapers(model, q, opts); }

/**
 * Word search for questions typed the way people talk ("human ai collaboration"): the UIST search above needs the
 * whole phrase as typed, so a query whose words are spread over a title ("Human-AI collaboration …") finds nothing.
 * Here every word must appear (whole words; plurals and endings like collaboration/collaborative count), in a
 * title, keywords or abstract of a paper, or in a session's title / its papers. With 3+ words and no hit, one word may
 * be missing. Returns the same shapes as searchPapers / searchSessions. Used only when those find nothing.
 */
const wordIndexes = new WeakMap();
const stemOf = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
function wordIndex(model) {
  let ix = wordIndexes.get(model);
  if (ix) return ix;
  const seen = new Set(); const papers = [];
  for (const it of model.items) {
    const key = model.paperKey(it);
    if (seen.has(key)) continue; seen.add(key);
    const title = new Set(fold(it.title).split(' ').filter(Boolean));
    const all = new Set([...title, ...fold(`${(it.keywords || []).join(' ')} ${it.abstract || ''}`).split(' ').filter(Boolean)]);
    papers.push({ it, title, all });
  }
  const sessions = model.sessions.map((s) => {
    const t = model.searchText.get(s.id);
    const title = new Set(t.title.split(' ').filter(Boolean));
    return { s, title, all: new Set([...title, ...t.body.split(' ').filter(Boolean)]) };
  });
  ix = { papers, sessions };
  wordIndexes.set(model, ix);
  return ix;
}
function wordHit(set, t) {
  if (set.has(t)) return true;
  const st = stemOf(t); const pre = t.length >= 6 ? t.slice(0, -2) : '';
  for (const w of set) { if (w === t || stemOf(w) === st || (pre && w.startsWith(pre))) return true; }
  return false;
}
export function searchByWords(model, q, { limit = 20 } = {}) {
  const tokens = [...new Set(fold(q).split(' ').filter((w) => w.length > 1 && !STOP.has(w)))];
  if (tokens.length < 2) return { papers: [], sessions: [] };
  const ix = wordIndex(model);
  const run = (need) => {
    const score = (e) => { const hits = tokens.filter((t) => wordHit(e.all, t)); return hits.length >= need ? { n: hits.length, inTitle: tokens.filter((t) => wordHit(e.title, t)).length } : null; };
    const papers = ix.papers.map((e) => ({ e, sc: score(e) })).filter((x) => x.sc)
      .sort((a, b) => (b.sc.n - a.sc.n) || (b.sc.inTitle - a.sc.inTitle))
      .slice(0, limit).map(({ e, sc }) => ({ item: model.slotsOf(e.it)[0] || e.it, slots: model.slotsOf(e.it), why: sc.inTitle === tokens.length ? 'title' : 'keyword' }));
    const sessions = ix.sessions.map((e) => ({ e, sc: score(e) })).filter((x) => x.sc)
      .map(({ e, sc }) => ({ session: e.s, matched: sc.inTitle === tokens.length ? '' : 'words in its papers', matchedItems: [], inTitle: sc.inTitle }))
      .sort((a, b) => (b.inTitle - a.inTitle) || sortByTime(a.session, b.session));
    return { papers, sessions };
  };
  let out = run(tokens.length);
  if (!out.papers.length && !out.sessions.length && tokens.length >= 3) out = run(tokens.length - 1);
  return out;
}

/** Talks/papers matching q (UIST search), one canonical item per paper (for "tell me about …", bookmarks). */
export function searchItems(model, q, { limit = 20 } = {}) { return U.searchPapers(model, q, { limit }).map((r) => r.item); }

export const searchRooms = U.searchRooms;

/** A paper result: the paper and each slot with its session (cancelled/moved flags come from the session). */
export function paperSlots(model, it) {
  return model.slotsOf(it).map((x) => ({ item: x, session: x.sessionId ? model.session(x.sessionId) : null }));
}

/** Results as one entry per paper, first occurrence wins (keeps order): for scan matches, `get` gives the item. */
export function uniqueByPaper(model, list, get = (x) => x.item) {
  const seen = new Set();
  return list.filter((x) => { const it = get(x); if (!it) return false; const k = model.paperKey(it); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Best session for a spoken/typed title fragment ("add blind and low vision interaction").
 * Score = share of query words in the title (+ talk titles at a discount). Null below 0.5.
 */
export function bestSessionFor(model, phrase, { day = null } = {}) {
  const words = fold(phrase).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
  if (!words.length) return null;
  let best = null;
  for (const s of model.sessions) {
    const t = model.searchText.get(s.id);
    const tw = new Set(t.title.split(' '));
    const inTitle = words.filter((w) => tw.has(w) || t.title.includes(w)).length / words.length;
    let inTalk = 0;
    if (inTitle < 1) for (const it of model.itemsOf(s)) { const f = fold(it.title); inTalk = Math.max(inTalk, words.filter((w) => f.includes(w)).length / words.length); }
    const score = Math.max(inTitle, inTalk * 0.95) + (day != null && s.day === day ? 0.01 : 0) - (t.title.length / 10000);
    if (!best || score > best.score) best = { session: s, score, viaTalk: inTalk * 0.95 > inTitle };
  }
  return best && best.score >= 0.5 ? best : null;
}

/** Plan sessions that overlap `candidate` in time (same day). */
export function overlapsWith(model, planIds, candidate) {
  const c = typeof candidate === 'string' ? model.session(candidate) : candidate;
  if (!c) return [];
  return planIds.map((id) => model.session(id)).filter((s) => s && s.id !== c.id && s.day === c.day
    && s.startMin < c.endMin && c.startMin < s.endMin).sort(sortByTime);
}

/** Pairs of plan sessions that clash with each other. */
export function planConflicts(model, planIds) {
  const list = planIds.map((id) => model.session(id)).filter(Boolean).sort(sortByTime);
  const clash = new Set();
  for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length && list[j].day === list[i].day; j += 1) {
    if (list[j].startMin < list[i].endMin) { clash.add(list[i].id); clash.add(list[j].id); }
  }
  return clash;
}

export function planSessions(model, planIds) {
  return planIds.map((id) => model.session(id)).filter(Boolean).sort(sortByTime);
}

const hm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export { hm };

/** Status the feed reports for a session (cancelled / moved / rescheduled), as short phrases. */
export function sessionStatus(s) {
  const out = [];
  if (s.cancelled) out.push(`Cancelled${s.cancelled !== 'Cancelled' ? ` (${s.cancelled})` : ''}`);
  if (s.movedFrom) out.push(`Moved from ${s.movedFrom}${s.movedWhy ? ` (${s.movedWhy})` : ''}`);
  if (s.rescheduled) out.push(`Rescheduled ${s.rescheduled === 1 ? 'once' : s.rescheduled === 2 ? 'twice' : `${s.rescheduled} times`}`);
  return out;
}

/** "11:15 to 12:45", "23:30 to 01:00 (next day)", or "from 11:15, on demand". */
export function timeRange(s) {
  if (s.start === s.end) return `from ${s.start}, on demand`;
  return `${s.start} to ${s.end}${s.endsNextDay ? ' (next day)' : ''}`;
}

/** One sentence for read-aloud / screen readers. */
export function spokenSession(model, s) {
  const d = model.days[s.day];
  const n = s.itemIds.length;
  const st = sessionStatus(s);
  return [`${s.title}.`, st.length ? `${st.join('. ')}.` : '', s.type && `${s.type.replace(/s$/, '')}.`, d && `${d.label}, ${timeRange(s)}.`, s.room ? `In ${s.room}.` : 'Room to be announced.',
    n > 1 ? `${n} talks.` : ''].filter(Boolean).join(' ');
}

/** Spoken summary of a talk/paper, built from metadata only (the abstract has its own Read abstract control). Returns sentences. */
export function summarySentences(model, it) {
  const s = it.sessionId ? model.session(it.sessionId) : null;
  const names = it.authors.map((a) => a.name);
  const by = names.length ? (names.length > 3 ? `By ${names.slice(0, 3).join(', ')} and ${names.length - 3} others.` : `By ${names.join(names.length === 2 ? ' and ' : ', ')}.`) : '';
  const orgs = [...new Set(it.authors.map((a) => a.affiliation).filter(Boolean))];
  return [
    `${it.type.replace(/s$/, '') || 'Item'}: ${it.title}.`,
    by,
    orgs.length ? `From ${orgs.slice(0, 2).join(' and ')}${orgs.length > 2 ? ` and ${orgs.length - 2} more` : ''}.` : '',
    it.award ? `${it.award} award.` : '',
    s ? `In the session ${s.title}, ${model.days[s.day].label}${it.start ? ` at ${it.start}` : `, ${timeRange(s)}`}, ${s.room || 'room to be announced'}.` : 'Not scheduled in a session.',
    s && s.cancelled ? `That session is cancelled${s.cancelled !== 'Cancelled' ? `: ${s.cancelled}` : ''}.` : '',
  ].filter(Boolean);
}

export function sessionSentences(model, s) {
  const its = model.itemsOf(s);
  return [
    `${s.title}.`,
    sessionStatus(s).length ? `${sessionStatus(s).join('. ')}.` : '',
    `${s.type.replace(/s$/, '')} session, ${model.days[s.day].label}, ${timeRange(s)}, in ${s.room || 'a room to be announced'}.`,
    s.chairs.length ? `Chaired by ${s.chairs.join(' and ')}.` : '',
    its.length > 1 ? `${its.length} talks. First: ${its[0].title}${its[0].start ? ` at ${its[0].start}` : ''}.` : '',
    its.some((it) => it.award) ? `${its.filter((it) => it.award).length} with awards.` : '',
  ].filter(Boolean);
}

/** What's on now and next on a (demo) clock: day index + minutes. */
export function nowAndNext(model, planIds, { day, minute }) {
  const plan = planSessions(model, planIds).filter((s) => s.day === day);
  const nowPlan = plan.filter((s) => s.startMin <= minute && minute < s.endMin);
  const nextPlan = plan.filter((s) => s.startMin > minute);
  const todays = model.sessions.filter((s) => s.day === day && s.startMin >= 0 && !s.cancelled);
  const nextStart = todays.filter((s) => s.startMin > minute).reduce((m, s) => Math.min(m, s.startMin), Infinity);
  const nextSlot = Number.isFinite(nextStart) ? todays.filter((s) => s.startMin === nextStart).sort(sortByTime) : [];
  const onNow = todays.filter((s) => s.startMin <= minute && minute < s.endMin && s.endMin - s.startMin < 600).sort(sortByTime);
  return { plan, nowPlan, nextPlan, nextSlot, onNow };
}

/** Today briefing text (sentences) from My plan + programme for the (demo) day. */
export function briefing(model, planIds, { day, minute }) {
  const d = model.days[day];
  if (!d) return ['There is no programme on that day.'];
  const { plan, nowPlan, nextPlan, nextSlot } = nowAndNext(model, planIds, { day, minute });
  const out = [`${d.label}, ${hm(minute)}.`];
  if (!plan.length) out.push('Nothing in your plan today.');
  else out.push(`You have ${plan.length} ${plan.length === 1 ? 'session' : 'sessions'} in your plan today.`);
  const where = (s) => s.room || 'a room to be announced';
  if (nowPlan.length) out.push(`Now: ${nowPlan[0].title}, until ${nowPlan[0].end}, in ${where(nowPlan[0])}.`);
  if (nextPlan.length) out.push(`Next: ${nextPlan[0].title}, at ${nextPlan[0].start}, in ${where(nextPlan[0])}.`);
  if (nextPlan.length > 1) out.push(`Then ${nextPlan.length - 1} more, ending with ${nextPlan[nextPlan.length - 1].title} at ${nextPlan[nextPlan.length - 1].start}.`);
  const clash = planConflicts(model, plan.map((s) => s.id));
  if (clash.size) out.push(`${clash.size} of today's planned sessions overlap.`);
  for (const s of plan) { const st = sessionStatus(s); if (st.length) out.push(`${s.title}: ${st.join(', ')}.`); }
  if (!nextPlan.length && nextSlot.length) out.push(`The next programme slot starts at ${nextSlot[0].start} with ${nextSlot.length} parallel ${nextSlot.length === 1 ? 'session' : 'sessions'}.`);
  return out;
}

/**
 * "Plan my CHI" draft (on the device, keyword match only, no ranking model): for each time slot of the day,
 * the session whose text shares the most interest words, skipping slots the plan already covers.
 */
export function draftPlan(model, planIds, interests, { day }) {
  const words = fold(interests).split(' ').filter((w) => w.length > 3 && !STOP.has(w));
  if (!words.length) return [];
  const taken = planSessions(model, planIds).filter((s) => s.day === day);
  const bySlot = new Map();
  for (const s of model.sessions) {
    if (s.day !== day || s.cancelled || s.endMin - s.startMin > 240 || /^(Events|Posters)$/.test(s.type) || s.itemIds.length > 30 || /^Video Presentations/.test(s.title)) continue;
    if (taken.some((t) => t.startMin < s.endMin && s.startMin < t.endMin)) continue;
    const t = model.searchText.get(s.id);
    const hits = words.filter((w) => `${t.title} ${t.body}`.includes(w));
    if (!hits.length) continue;
    const key = s.start;
    const cur = bySlot.get(key);
    if (!cur || hits.length > cur.hits.length) bySlot.set(key, { session: s, hits });
  }
  const picks = [...bySlot.values()].sort((a, b) => a.session.startMin - b.session.startMin);
  const out = [];
  for (const p of picks) if (!out.some((o) => o.session.startMin < p.session.endMin && p.session.startMin < o.session.endMin)) out.push(p);
  return out;
}

export const sessionTypes = (model) => [...new Set(model.sessions.map((s) => s.type))].sort();
