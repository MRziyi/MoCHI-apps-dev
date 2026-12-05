/**
 * Saved papers and saved people on the Museum (#233, #245).
 * Pure helpers: read the shared saved list (`mochi.saved-sessions.v1` entries), build lookup sets once per
 * change, and say whether a Museum paper is saved or written by a saved researcher. No DOM, no storage.
 */

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Lower case, accents removed, anything but letters and digits becomes one space. */
export function foldText(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // accents go, so "José" matches "Jose"
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ') // letters of every script stay: 王小明, Иванов, Παπαδόπουλος (#266)
    .trim();
}

/** Canonical DOI (lower case, no URL prefix), or ''. */
export function paperDoi(s) {
  const m = String(s || '').match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i);
  return m ? m[0].replace(/[.)]+$/g, '').toLowerCase() : '';
}

/**
 * Keys a person's name matches under: the full folded name, and the same name without single-letter
 * initials ("Demo J. Researcher" → "yun huang"). "Researcher, Demo" (one comma) is read as "Demo Researcher".
 * "John Adam Smith" does not match "John Smith": only initials are dropped.
 */
export function personNameKeys(name) {
  let raw = String(name || '').trim();
  const parts = raw.split(',');
  if (parts.length === 2 && parts[0].trim() && parts[1].trim()) raw = `${parts[1]} ${parts[0]}`;
  const full = foldText(raw);
  if (!full) return [];
  const toks = full.split(' ');
  // Middle initials go; a leading or trailing initial stays, so "J Smith" never becomes "Smith".
  const loose = toks.filter((t, i) => t.length > 1 || i === 0 || i === toks.length - 1).join(' ');
  return loose !== full ? [full, loose] : [full];
}

/** Author names from an array (strings or { name }) or a comma / semicolon separated string. */
export function splitAuthors(authors) {
  if (Array.isArray(authors)) {
    return authors.map((a) => String((a && typeof a === 'object') ? (a.name || '') : (a || '')).trim()).filter(Boolean);
  }
  return String(authors || '').split(/\s*[,;]\s*/).map((a) => a.trim()).filter(Boolean);
}

/**
 * Lookup sets from the saved list, built once per change.
 * Papers: any source (`kind: 'paper'`), by folded title, DOI, or Museum corpus id (`paper:museum:<id>`).
 * People: `kind: 'meetup'` entries, by the keys of `personName`.
 */
export function buildSavedMarks(entries) {
  const titles = new Set();
  const dois = new Set();
  const museumIds = new Set();
  const people = new Map(); // full name key -> display name
  const peopleLoose = new Map(); // name without middle initials -> display name
  let paperCount = 0;
  let peopleCount = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object') continue;
    if (e.kind === 'paper') {
      paperCount += 1;
      const t = foldText(e.title);
      if (t) titles.add(t);
      const d = paperDoi(e.doi) || paperDoi(e.id);
      if (d) dois.add(d);
      const id = String(e.id || '');
      if (id.startsWith('paper:museum:')) museumIds.add(id.slice('paper:museum:'.length));
    } else if (e.kind === 'meetup') {
      const [full, loose] = personNameKeys(e.personName);
      if (!full) continue;
      peopleCount += 1;
      const shown = String(e.personName).trim();
      if (!people.has(full)) people.set(full, shown);
      if (loose && !peopleLoose.has(loose)) peopleLoose.set(loose, shown);
    }
  }
  return { titles, dois, museumIds, people, peopleLoose, paperCount, peopleCount };
}

export const NO_SAVED_MARKS = buildSavedMarks([]);

/** Whether this author name belongs to a saved researcher; returns the saved display name or ''. */
export function savedPersonName(name, marks) {
  if (!marks || !marks.people.size) return '';
  const [full, loose] = personNameKeys(name);
  if (!full) return '';
  // Exact name, or one side written without its middle initials. Two different middle initials never match.
  return marks.people.get(full) || (marks.peopleLoose && marks.peopleLoose.get(full)) || (loose && marks.people.get(loose)) || '';
}

/**
 * Normalised identity of a Museum paper, computed once per paper so the 3D markers do not redo it.
 * Accepts the corpus shape ({ id, title, authors, url }) and museum_data samples ({ t, a, u }).
 */
export function paperIdent(paper) {
  const p = paper || {};
  const title = p.title != null ? p.title : p.t;
  const authors = splitAuthors(p.authorsList && p.authorsList.length ? p.authorsList : (p.authors != null ? p.authors : p.a));
  return {
    title: String(title || ''),
    titleKey: foldText(title),
    doi: paperDoi(p.doi) || paperDoi(p.url) || paperDoi(p.u),
    id: p.id != null ? String(p.id) : '',
    authors,
  };
}

/** { saved, people }: saved = the paper itself is saved; people = saved researchers among its authors. */
export function paperMark(paperOrIdent, marks) {
  const ident = paperOrIdent && Array.isArray(paperOrIdent.authors) && 'titleKey' in paperOrIdent ? paperOrIdent : paperIdent(paperOrIdent);
  if (!marks) return { saved: false, people: [] };
  const saved = Boolean(
    (ident.titleKey && marks.titles.has(ident.titleKey))
    || (ident.doi && marks.dois.has(ident.doi))
    || (ident.id && marks.museumIds.has(ident.id))
  );
  const people = [];
  if (marks.people.size) {
    for (const a of ident.authors) {
      const who = savedPersonName(a, marks);
      if (who && !people.includes(who)) people.push(who);
    }
  }
  return { saved, people };
}

export function isMarked(mark) {
  return Boolean(mark && (mark.saved || (mark.people && mark.people.length)));
}

/** Saved list entries for this researcher (any source), so Museum can remove what Connections saved too. */
export function savedPersonEntries(entries, name) {
  if (!personNameKeys(name).length) return [];
  return (Array.isArray(entries) ? entries : []).filter((e) => e && e.kind === 'meetup' && savedPersonName(name, buildSavedMarks([e])));
}

const joinNames = (names) => {
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

/** Visible marker text for one paper, e.g. "Saved" and "By Demo Researcher, saved". */
export function paperMarkLabels(mark) {
  const out = [];
  if (!mark) return out;
  if (mark.saved) out.push({ kind: 'paper', text: 'Saved paper' });
  if (mark.people && mark.people.length) {
    const shown = mark.people.slice(0, 2);
    const more = mark.people.length - shown.length;
    out.push({ kind: 'person', text: `By ${joinNames(shown)}${more > 0 ? ` +${more}` : ''}, saved` });
  }
  return out;
}

/**
 * Counts for the 3D view's spoken summary. markers: [{ key, mark }] for the markers in the current view;
 * the same paper drawn twice counts once.
 */
export function summarizeMarkers(markers) {
  const savedPapers = new Set();
  const byPeoplePapers = new Set();
  const people = [];
  for (const m of Array.isArray(markers) ? markers : []) {
    if (!m || !isMarked(m.mark)) continue;
    const key = m.key || '';
    if (m.mark.saved) savedPapers.add(key);
    if (m.mark.people.length) {
      byPeoplePapers.add(key);
      for (const p of m.mark.people) if (!people.includes(p)) people.push(p);
    }
  }
  return { savedPapers: savedPapers.size, byPeoplePapers: byPeoplePapers.size, people };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** One sentence for the 3D view's aria-label; '' when nothing saved is in view. */
export function savedSceneSentence(stats) {
  const s = stats || {};
  const parts = [];
  if (s.savedPapers) parts.push(`${plural(s.savedPapers, 'paper', 'papers')} you saved`);
  if (s.byPeoplePapers && s.people && s.people.length) {
    const names = s.people.length <= 3 ? `: ${joinNames(s.people)}` : '';
    parts.push(`${plural(s.byPeoplePapers, 'paper', 'papers')} by ${plural(s.people.length, 'person', 'people')} you saved${names}`);
  }
  if (!parts.length) return '';
  return `Marked in this view: ${parts.join('; ')}.`;
}

/* ---------- Markup. Callers pass the paper; everything visible is escaped here. ---------- */

const ICON_PAPER = '<svg class="museum-saved-icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false" fill="currentColor"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>';
const ICON_PERSON = '<svg class="museum-saved-icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z"/></svg>';
const ICON_PERSON_ADD = '<svg class="museum-author-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="8" r="3.6"/><path d="M3.5 20c0-3.7 2.9-6 6.5-6 1.3 0 2.5.3 3.5.8"/><path d="M18 14v6M15 17h6"/></svg>';
const ICON_PERSON_SAVED = '<svg class="museum-author-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="currentColor"><circle cx="10" cy="8" r="4"/><path d="M2.5 20.5c0-4 3.4-6.5 7.5-6.5 1.2 0 2.3.2 3.3.6-.2.6-.3 1.2-.3 1.9 0 1.6.6 3 1.6 4z"/><path d="M15.2 17.6l1.9 1.9 4-4.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The marker pills for one paper ('' when it is neither saved nor by a saved researcher). */
export function savedMarksInnerHtml(mark) {
  return paperMarkLabels(mark).map((l) => `<span class="museum-saved-mark is-${l.kind}">${l.kind === 'paper' ? ICON_PAPER : ICON_PERSON}<span>${esc(l.text)}</span></span>`).join('');
}

/** Author names as text; saved researchers get a filled icon, weight, and a spoken "(saved)". */
export function authorNamesInnerHtml(authors, marks) {
  return splitAuthors(authors).map((a) => (savedPersonName(a, marks)
    ? `<span class="museum-author-saved">${ICON_PERSON}${esc(a)}<span class="sr-only"> (saved)</span></span>`
    : esc(a))).join(', ');
}

/** Inside of one author toggle: icon plus the visible name (the accessible name is the name). */
export function authorChipInnerHtml(name, saved) {
  return `<span class="museum-author-pill">${saved ? ICON_PERSON_SAVED : ICON_PERSON_ADD}<span class="museum-author-name">${esc(name)}</span></span>`;
}

export function authorChipHtml(name, saved) {
  return `<button type="button" class="museum-author-chip${saved ? ' is-saved' : ''}" data-save-author="${esc(name)}" aria-pressed="${saved ? 'true' : 'false'}">${authorChipInnerHtml(name, saved)}</button>`;
}

/** Data attribute carrying the paper so live updates can recompute its marks without the list. */
export function markPaperAttr(paper) {
  const ident = paperIdent(paper);
  return esc(JSON.stringify({ t: ident.title, d: ident.doi, i: ident.id, a: ident.authors }));
}

export function identFromAttr(json) {
  try {
    const o = JSON.parse(json || '{}');
    return paperIdent({ title: o.t, doi: o.d, id: o.i || undefined, authors: Array.isArray(o.a) ? o.a : [] });
  } catch {
    return paperIdent({});
  }
}

/** The chips group: a visible label, one toggle per author, and a status line for "Saved …". */
export function authorChipsGroupHtml(authors, marks, { id, hidden = false } = {}) {
  const names = splitAuthors(authors);
  if (!names.length) return '';
  const labelId = `${id}-label`;
  return `<div class="museum-authors" id="${esc(id)}" role="group" aria-labelledby="${esc(labelId)}"${hidden ? ' hidden' : ''}>`
    + `<p class="museum-authors-label" id="${esc(labelId)}">Save an author</p>`
    + `<div class="museum-author-chips">${names.map((n) => authorChipHtml(n, Boolean(savedPersonName(n, marks)))).join('')}</div>`
    + `<p class="museum-authors-status" role="status"></p>`
    + `</div>`;
}

/**
 * A paper's authors with saving, for a row in a paper list: the marker pills, then the author line as a
 * disclosure button ("… · Save author") that opens one toggle per author. Keeps the list one line per paper
 * until someone wants to save an author.
 */
export function paperAuthorsBlockHtml(paper, marks, { id } = {}) {
  const ident = paperIdent(paper);
  const mark = paperMark(ident, marks);
  const marksHtml = `<span class="museum-saved-marks">${savedMarksInnerHtml(mark)}</span>`;
  if (!ident.authors.length) return `<div class="museum-paper-saves" data-mark-paper="${markPaperAttr(paper)}">${marksHtml}</div>`;
  const groupId = `${id}-authors`;
  return `<div class="museum-paper-saves" data-mark-paper="${markPaperAttr(paper)}">${marksHtml}`
    + `<button type="button" class="spec-paper-authors museum-authors-toggle" data-authors-toggle aria-expanded="false" aria-controls="${esc(groupId)}">`
    + `<span class="museum-authors-names">${authorNamesInnerHtml(ident.authors, marks)}</span>`
    + `<span class="museum-authors-hint"> · Save author</span></button>`
    + authorChipsGroupHtml(ident.authors, marks, { id: groupId, hidden: true })
    + `</div>`;
}

/** The same for a single paper's card: marker pills and the author toggles, always open. */
export function paperCardAuthorsHtml(paper, marks, { id } = {}) {
  const ident = paperIdent(paper);
  const mark = paperMark(ident, marks);
  return `<div class="museum-paper-saves is-card" data-mark-paper="${markPaperAttr(paper)}">`
    + `<span class="museum-saved-marks">${savedMarksInnerHtml(mark)}</span>`
    + authorChipsGroupHtml(ident.authors, marks, { id: `${id}-authors` })
    + `</div>`;
}

/** Status line after a toggle, worded like Connections. */
export function saveAuthorStatus(name, { saved, entry } = {}) {
  if (!saved) return `Removed ${name} from Saved schedules.`;
  if (entry && entry.sessionId) return `Saved ${name}'s paper session to Saved schedules.`;
  return `Saved ${name} to Saved schedules. No paper session in this programme.`;
}
