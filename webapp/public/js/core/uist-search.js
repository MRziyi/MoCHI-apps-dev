/**
 * Programme search = the PapersClaw UIST 2026 list search (salt-family/ConTour @ 8e675a1, read-only), adapted to
 * MoCHI's model. Used by Schedule search, the command-bar suggestions, "search for … / tell me about … / where is …"
 * and the poster scan's typed fallback.
 *
 * What UIST does (webapp/public/cscw26/cscw26.js with the uist26 feature flags, functions copied below):
 * - a session matches when the whole query, lower-cased, is a substring of its search text (id, title, category,
 *   type, room, chairs, people grouped under each paper title, paper titles, types, awards and author names/orgs)
 *   — `sessionSearchText`, `getFilteredSessions`;
 * - or an author's organisation resolves to the query ("UIUC", "CMU": vendor/contour/cscw26-org-utils.js)
 *   — `resolveSearchOrg`, `sessionMatchesOrg`;
 * - or a "Last, First" / "first last" name matches an author (vendor/contour/name-search.js, nameOrderSearch flag)
 *   — `currentNameQuery`, `sessionMatchesName`;
 * - "awards", "best paper", "honorable" list the award papers instead (vendor/contour/award-search.js, awardSearch);
 * - the reason line under a result is `getSearchMatchContext` (plain text here, not HTML), and the papers it matched
 *   are `searchMatchedContributions`.
 * MoCHI additions, not in UIST: papers are listed once per paper (all its slots together, like award-search's
 * collectAwardPapers), and `searchPapers` ranks title hits first for the suggestions. No LLM (the Ask UIST chatbot
 * is not ported).
 * The UMD helpers are looked up on globalThis (browser <script> tags; Node sets them, see tests/helpers.mjs).
 */

const api = (name) => globalThis[name] || null;
/** MoCHI model -> the normalized session shape cscw26.js searches (cached per model). */
function uistView(model) {
  let v = model._uistView;
  if (v) return v;
  const sessions = model.sessions.map((s) => {
    const items = model.itemsOf(s).filter(Boolean);
    const contributions = items.map((it) => ({
      id: it.contentId || it.id, _item: it, title: it.title, type: it.type, award: it.award || '', abstract: it.abstract || '',
      authors: it.authors.map((a) => ({ name: a.name, org: a.affiliation || '' })),
    }));
    return {
      _session: s, id: s.sessionId || s.id, title: s.title, category: s.type, type: s.type, room: s.room || '',
      chairs: (s.chairs || []).join(', '), abstract: '', speakers: [],
      // UIST groups authors under each paper's title (contributionForGroup relies on it)
      participants: contributions.map((c) => ({ role: c.title, people: c.authors })),
      contributions,
    };
  });
  v = { sessions, bySession: new Map(sessions.map((u) => [u._session, u])), text: new Map(), orgIndex: null, orgResolve: new Map(), award: null };
  model._uistView = v;
  return v;
}

// ---- copied from ConTour webapp/public/cscw26/cscw26.js (8e675a1); globals -> parameters, HTML -> plain text ----
function sessionSearchText(session) {
  return [
    session.id,
    session.title,
    session.category,
    session.type,
    session.room,
    session.chairs,
    session.abstract,
    ...(Array.isArray(session.speakers) ? session.speakers : []),
    ...(Array.isArray(session.participants)
      ? session.participants.flatMap((group) => [
        group.role,
        ...(Array.isArray(group.people)
          ? group.people.flatMap((person) => [person.name, person.org, person.talk_title])
          : []),
      ])
      : []),
    ...(Array.isArray(session.contributions)
      ? session.contributions.flatMap((item) => [
        item.title,
        item.type,
        item.award, // awardBadgesOn() is true for UIST
        item.abstract,
        ...(Array.isArray(item.authors)
          ? item.authors.flatMap((author) => [author.name, author.org])
          : []),
      ])
      : []),
  ].filter(Boolean).join(' ').toLowerCase();
}

function contributionSearchText(item) {
  return [
    item.title,
    item.type,
    item.award,
    item.abstract,
    ...(Array.isArray(item.authors) ? item.authors.flatMap((author) => [author.name, author.org]) : []),
  ].filter(Boolean).join(' ').toLowerCase();
}

/** The parsed "Last, First" query, or null (nameOrderSearch is on for UIST). */
function currentNameQuery(query) {
  const ns = api('Uist26NameSearch');
  const q = String(query || '').trim();
  return ns && q ? ns.parseNameQuery(q) : null;
}

function personNameMatchesQuery(name, parsed) {
  return Boolean(parsed && name) && api('Uist26NameSearch').nameMatches(name, parsed);
}

function sessionPersonNames(session) {
  return [
    ...(Array.isArray(session.participants)
      ? session.participants.flatMap((group) => (Array.isArray(group.people) ? group.people.map((person) => person?.name) : []))
      : []),
    ...(Array.isArray(session.contributions)
      ? session.contributions.flatMap((item) => (Array.isArray(item.authors) ? item.authors.map((author) => author?.name) : []))
      : []),
    ...String(session.chairs || '').split(/[,;]/),
  ].filter(Boolean);
}

function sessionMatchesName(session, parsed) {
  return Boolean(parsed) && sessionPersonNames(session).some((name) => personNameMatchesQuery(name, parsed));
}

function contributionMatchesName(item, parsed) {
  return Boolean(parsed) && (Array.isArray(item?.authors) ? item.authors : []).some((author) => personNameMatchesQuery(author?.name, parsed));
}

function searchMatchedContributions(v, session, q, nameQ) {
  const items = Array.isArray(session?.contributions) ? session.contributions.filter((item) => item && item.id != null && item.id !== '') : [];
  if (!q || !items.length) return [];
  const direct = items.filter((item) => contributionSearchText(item).includes(q) || contributionMatchesName(item, nameQ));
  if (direct.length) return direct;
  const keys = resolveSearchOrg(v, q);
  if (!keys) return [];
  return items.filter((item) => (Array.isArray(item.authors) ? item.authors : []).some((author) => personMatchesOrgKeys(author, keys)));
}

function contributionForGroup(session, group) {
  const role = normalizeTitleForCompare(group?.role);
  if (!role || !Array.isArray(session.contributions)) return null;
  return session.contributions.find((item) => item && item.id != null && normalizeTitleForCompare(item.title) === role) || null;
}

/** First reason line(s) for a result: [{ label, text, item }] (UIST renders these as HTML with <mark>). */
function getSearchMatchContext(v, session, q, nameQ) {
  if (!q) return [];
  const lines = [];
  if (Array.isArray(session.participants)) {
    session.participants.forEach((group) => {
      const people = Array.isArray(group.people) ? group.people : [];
      const matchingPeople = people.filter((person) => [person.name, person.org, group.role].some((value) => String(value || '').toLowerCase().includes(q))
        || personNameMatchesQuery(person.name, nameQ));
      // UIST: a paper title that matched lists its people; MoCHI shows the title line instead (below)
      const byPerson = matchingPeople.filter((person) => [person.name, person.org].some((value) => String(value || '').toLowerCase().includes(q)) || personNameMatchesQuery(person.name, nameQ));
      if (byPerson.length) {
        const names = byPerson.slice(0, 6).map((person) => (person.org ? `${person.name} (${person.org})` : person.name)).filter(Boolean).join(', ');
        if (names) lines.push({ label: 'Author', text: names, item: contributionForGroup(session, group)?._item || null });
      }
    });
  }
  if (!lines.length && session.chairs && (session.chairs.toLowerCase().includes(q)
    || (nameQ && String(session.chairs).split(/[,;]/).some((name) => personNameMatchesQuery(name, nameQ))))) {
    lines.push({ label: 'Chair', text: session.chairs });
  }
  if (!lines.length && session.room && session.room.toLowerCase().includes(q)) lines.push({ label: 'Room', text: session.room });
  if (!lines.length && Array.isArray(session.contributions)) {
    const hit = session.contributions.find((item) => {
      const haystack = [item.title, item.abstract, item.award, ...(Array.isArray(item.authors) ? item.authors.map((author) => author.name) : [])].join(' ').toLowerCase();
      return haystack.includes(q) || contributionMatchesName(item, nameQ);
    });
    if (hit?.title && !session.title.toLowerCase().includes(q)) lines.push({ label: hit.type || 'Contribution', text: hit.title, item: hit._item });
  }
  if (!lines.length && session.category && session.category.toLowerCase().includes(q) && !session.title.toLowerCase().includes(q)) lines.push({ label: 'Type', text: session.category });
  if (!lines.length) {
    const orgLine = getOrgMatchContext(session, resolveSearchOrg(v, q));
    if (orgLine) lines.push(orgLine);
  }
  return lines.slice(0, 2);
}

function sessionPeopleWithOrgs(session) {
  return [
    ...(Array.isArray(session.participants) ? session.participants.flatMap((group) => (Array.isArray(group.people) ? group.people : [])) : []),
  ].filter((person) => person && person.org);
}

function resolveSearchOrg(v, query) {
  const utils = api('Cscw26OrgUtils');
  const q = String(query || '').trim();
  if (!utils || q.length < 2) return null;
  if (!v.orgIndex) v.orgIndex = utils.buildOrgIndex(v.sessions.flatMap((session) => sessionPeopleWithOrgs(session).map((person) => person.org)));
  if (!v.orgResolve.has(q)) {
    const resolved = utils.resolveOrg(q, v.orgIndex);
    let keys = null;
    if (resolved?.status === 'match') keys = new Set(resolved.keys);
    if (resolved?.status === 'ambiguous') keys = new Set(resolved.options.flatMap((option) => option.keys));
    v.orgResolve.set(q, keys);
  }
  return v.orgResolve.get(q);
}

function personMatchesOrgKeys(person, keys) {
  const utils = api('Cscw26OrgUtils');
  return Boolean(keys && person?.org && keys.has(utils.normalizeOrg(utils.institutionOf(person.org))));
}

function sessionMatchesOrg(session, keys) {
  return Boolean(keys) && sessionPeopleWithOrgs(session).some((person) => personMatchesOrgKeys(person, keys));
}

function getOrgMatchContext(session, keys) {
  const people = [];
  const seen = new Set();
  sessionPeopleWithOrgs(session).forEach((person) => {
    if (!personMatchesOrgKeys(person, keys) || seen.has(person.name)) return;
    seen.add(person.name);
    people.push(`${person.name} (${person.org})`);
  });
  if (!people.length) return null;
  return { label: 'From this organization', text: `${people.slice(0, 6).join(', ')}${people.length > 6 ? ', …' : ''}` };
}

/** { intent, papers, api } when the query asks for awards, else null (currentAwardSearch). */
function currentAwardSearch(v, query) {
  const aw = api('Uist26AwardSearch');
  const q = String(query || '').trim();
  if (!aw || !q) return null;
  if (!v.award) {
    const papers = aw.collectAwardPapers(v.sessions); // v.sessions are in programme order already
    v.award = { papers, labels: aw.awardLabels(papers) };
  }
  const intent = aw.parseAwardQuery(q, v.award.labels);
  if (!intent) return null;
  return { intent, papers: aw.selectPapers(v.award.papers, intent), api: aw };
}

function normalizeTitleForCompare(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
// ---- end of copy ----

const byTime = (a, b) => (a.day - b.day) || (a.startMin - b.startMin) || a.title.localeCompare(b.title);
const textOf = (v, u) => { let t = v.text.get(u); if (t == null) { t = sessionSearchText(u); v.text.set(u, t); } return t; };

/**
 * Sessions matching q (UIST getFilteredSessions), by time: [{ session, matched, matchedItems, award }].
 * `matched` is the UIST reason line ("Author: …", "Late-Breaking Work: <title>", "Room: …"); '' when the title matched.
 */
export function searchSessions(model, { q = '', day = null, type = '' } = {}) {
  const v = uistView(model);
  let list = v.sessions;
  if (day != null && day !== '' && day !== 'all') list = list.filter((u) => u._session.day === Number(day));
  if (type) list = list.filter((u) => u._session.type === type);
  const query = String(q || '').trim().toLowerCase();
  if (!query) return list.map((u) => u._session).sort(byTime).map((s) => ({ session: s, matched: '', matchedItems: [] }));
  const award = currentAwardSearch(v, q);
  const awardSessions = award ? new Set(award.papers.flatMap((p) => p.sessions)) : null;
  const orgKeys = award ? null : resolveSearchOrg(v, query);
  const nameQ = award ? null : currentNameQuery(q);
  const out = [];
  for (const u of list) {
    if (awardSessions) { if (!awardSessions.has(u)) continue; }
    else if (!textOf(v, u).includes(query) && !sessionMatchesOrg(u, orgKeys) && !sessionMatchesName(u, nameQ)) continue;
    const ctx = awardSessions ? [] : getSearchMatchContext(v, u, query, nameQ);
    const matchedItems = awardSessions
      ? u.contributions.filter((c) => award.papers.some((p) => p.id === c.id)).map((c) => c._item.id)
      : searchMatchedContributions(v, u, query, nameQ).map((c) => c._item.id);
    const first = awardSessions && matchedItems.length ? model.item(matchedItems[0]) : null;
    const matched = first ? `${first.award}: ${first.title}` : (ctx.length ? `${ctx[0].label}: ${ctx[0].text}` : '');
    out.push({ session: u._session, matched, matchedItems, award: !!awardSessions });
  }
  return out.sort((a, b) => byTime(a.session, b.session));
}

/**
 * Papers matching q, once per paper (all its presentation slots in `slots`): [{ item, slots, why }].
 * Match = UIST contributionSearchText / name-order / organisation / award search. Order: title starts with the query,
 * title contains it, then other hits (authors, organisation); programme order within each.
 */
export function searchPapers(model, q, { limit = 20 } = {}) {
  const v = uistView(model);
  const query = String(q || '').trim().toLowerCase();
  if (query.length < 2) return [];
  const award = currentAwardSearch(v, q);
  const awardIds = award ? new Set(award.papers.map((p) => String(p.id))) : null;
  const nameQ = award ? null : currentNameQuery(q);
  const orgKeys = award ? null : resolveSearchOrg(v, query);
  const seen = new Map();
  for (const u of v.sessions) {
    for (const c of u.contributions) {
      const it = c._item;
      const key = model.paperKey(it);
      if (seen.has(key)) continue;
      let why = '';
      const t = c.title.toLowerCase();
      if (awardIds) { if (!awardIds.has(String(c.id))) continue; why = c.award; }
      else if (t.includes(query)) why = 'title';
      else if (String(c.abstract || '').toLowerCase().includes(query)) why = 'abstract';
      else if (contributionSearchText(c).includes(query) || contributionMatchesName(c, nameQ)) why = 'author';
      else if (orgKeys && c.authors.some((a) => personMatchesOrgKeys(a, orgKeys))) why = 'organization';
      else continue;
      const rank = why === 'title' ? (t.startsWith(query) ? 0 : 1) : 2;
      seen.set(key, { item: model.slotsOf(it)[0] || it, slots: model.slotsOf(it), why, rank, s: u._session });
    }
  }
  return [...seen.values()].sort((a, b) => (a.rank - b.rank) || byTime(a.s, b.s)).slice(0, limit)
    .map(({ item, slots, why }) => ({ item, slots, why }));
}

/** Rooms whose name contains q (for "where is …" suggestions). */
export function searchRooms(model, q, { limit = 4 } = {}) {
  const query = String(q || '').trim().toLowerCase();
  if (query.length < 2) return [];
  const rooms = [...new Set(model.sessions.map((s) => s.room).filter(Boolean))];
  return rooms.filter((r) => r.toLowerCase().includes(query)).sort((a, b) => (Number(!a.toLowerCase().startsWith(query)) - Number(!b.toLowerCase().startsWith(query))) || a.localeCompare(b)).slice(0, limit);
}

/**
 * Highlight query matches in plain text, as UIST `highlight()` in cscw26.js does with <mark>.
 * Also highlights comma/space tokens so "Researcher, Demo" lights up "Demo Researcher".
 */
export function highlightQuery(value, q) {
  const text = String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const query = String(q || '').trim();
  if (!query || !text) return text;
  const tokens = [...new Set([query, ...query.split(/[,\s]+/).filter((t) => t.length >= 2)])]
    .sort((a, b) => b.length - a.length);
  const safe = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  if (!safe) return text;
  try { return text.replace(new RegExp(`(${safe})`, 'gi'), '<mark>$1</mark>'); }
  catch { return text; }
}

/** "A, B, C +4" — UIST award-search.js `authorLine`. */
export function authorLine(authors, limit = 3) {
  const names = (Array.isArray(authors) ? authors : []).map((a) => String((a && a.name) || '').trim()).filter(Boolean);
  if (names.length <= limit) return names.join(', ');
  return `${names.slice(0, limit).join(', ')} +${names.length - limit}`;
}
