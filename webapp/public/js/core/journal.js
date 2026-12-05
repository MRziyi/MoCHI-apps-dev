/**
 * Ask MoCHI as a logger. Every saved photo or note is a journal entry (core/store.js: addJournal) shown in the chat as
 * the user's bubble, answered by a receipt ("Logged 1:42 PM · poster: <title>"). The same entries feed the Notes list
 * and the post-conference flyer (core/flyer.js). Pure helpers, no DOM.
 * entry: { id, at, type: 'note'|'badge'|'poster', text, photoId, match: {kind:'person'|'paper', id, title, sub}|null, edition, example?,
 *          notes?: boolean, result?: scan result (scan.js: compactResult) }
 *
 * Text notes live in Notes, including legacy notes saved with notes: false.
 * A scan entry stays in the Ask chat. It goes to Notes (Schedule › Saved › Notes and scans) and the flyer only once the
 * user confirms it there ("Add to Notes"): new entries are saved with notes: false. Entries from before this rule
 * (no `notes` field) and the example entries count as in Notes.
 */
export const inNotes = (e) => Boolean(e) && (e.type === 'note' || e.notes !== false);
export const notesEntries = (list) => (list || []).filter(inNotes);
export const TYPE_LABEL = { note: 'note', badge: 'badge', poster: 'poster' };

export function newEntryId(prefix = 'log') { return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`; }

/** "1:42 PM" in the phone's own time zone. */
export function fmtTime(iso, { locale = 'en-US', timeZone } = {}) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
}
export function fmtDay(iso, { locale = 'en-US', timeZone } = {}) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', ...(timeZone ? { timeZone } : {}) });
}

/** Notebook section heading: "Tue · Day 2 · Morning" on a programme day, else "Tue, Dec 2 · Morning". Local time. */
export function notebookSection(iso, days = []) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = days.find((x) => x.iso === local);
  const h = d.getHours();
  const part = h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
  const wd = d.toLocaleDateString('en-US', { weekday: 'short' });
  return day ? `${wd} · Day ${day.index + 1} · ${part}` : `${fmtDay(iso)} · ${part}`;
}

/** The session to suggest while a note is being written (#281): one from My schedule running on the clock (or ended
 *  under `graceMin` ago, while people finish writing). If several are, the one that started last (most likely the
 *  room you just walked into); two that started together: none. Never from sessions outside My schedule (CHI runs
 *  ~20 in parallel). `skip`: sessions the user dismissed. '' when none. Only a suggestion: the Notebook links nothing
 *  unless the user accepts it. */
export function ongoingSession(model, planIds, { day, minute } = {}, { graceMin = 10, skip = [] } = {}) {
  if (day == null || minute == null) return '';
  const plan = new Set(planIds || []);
  const no = new Set(skip || []);
  const hits = (model.sessions || []).filter((s) => plan.has(s.id) && !no.has(s.id) && s.day === day && !s.cancelled
    && s.startMin >= 0 && s.startMin <= minute && minute < s.endMin + graceMin);
  hits.sort((a, b) => b.startMin - a.startMin);
  if (!hits.length || (hits[1] && hits[1].startMin === hits[0].startMin)) return '';
  return hits[0].id;
}

/** The receipt line. Only facts from the entry: the time, the detected type, the match if there is one. */
/** Natural chat wording for a scan or note (the log receipt is secondary). */
export function scanReplyText(e) {
  if (e.type === 'note') return 'I’ve saved that note.';
  if (e.type === 'poster') {
    if (e.match && e.match.title) return `I see a poster titled “${e.match.title}”. It’s in the CHI'27 programme.`;
    const read = e.result && e.result.read;
    if (read && read.title) {
      const by = read.authors && read.authors.length ? ` by ${read.authors.slice(0, 3).join(', ')}${read.authors.length > 3 ? ' et al.' : ''}` : '';
      return `I see a poster titled “${read.title.slice(0, 160)}”${by}. It isn’t in the CHI'27 program.`;
    }
    if (e.result && e.result.title) return `I looked at that poster but couldn’t get a confident reading. It isn’t a confident match in the CHI'27 program.`;
    return `I looked at that poster, but I couldn’t match it to the CHI'27 program.`;
  }
  if (e.type === 'badge') {
    if (e.result && e.result.status === 'choose') return 'I see a badge, and a few people in the programme match closely. Which person is this?';
    if (e.match && e.match.title) return `I see a badge for ${e.match.title}${e.match.sub ? `, ${e.match.sub}` : ''}.`;
    return `I looked at that badge, but I couldn’t match a name in the CHI'27 programme.`;
  }
  return 'I’ve logged that.';
}

export function receiptText(e, opts) {
  const t = fmtTime(e.at, opts);
  if (e.type === 'note') return `Logged ${t} · note`;
  if (e.type === 'photo') return `Logged ${t} · photo`;
  const what = TYPE_LABEL[e.type] || 'photo';
  if (e.match && e.match.title) return `Logged ${t} · ${what}: ${e.match.title}${e.match.kind === 'person' && e.match.sub ? `, ${e.match.sub}` : ''}`;
  if (e.type === 'badge' && e.result && e.result.status === 'choose') return `Logged ${t} · badge: which person? ${(e.result.choices || []).length} close matches`;
  const read = e.result && e.result.read;
  if (e.type === 'poster' && read && read.title) return `Logged ${t} · poster (not in the programme): “${read.title.slice(0, 120)}”${read.authors && read.authors.length ? ` by ${read.authors.slice(0, 3).join(', ')}${read.authors.length > 3 ? ' et al.' : ''}` : ''}`;
  return `Logged ${t} · ${what} (no match)`;
}

/** "note: great demo" / "note great demo" / "Note - …" → the note text; otherwise null. */
export function parseNote(text) {
  const m = /^note\s*(?:[:\-–—]\s*|\s+)(\S[\s\S]*)$/i.exec(String(text || '').trim());
  return m ? m[1].trim().slice(0, 2000) : null;
}

/** Restore the Notebook, oldest first: notes as the user's bubbles (no receipt), scans as photo + receipt. */
export function journalTurns(entries, opts) {
  const out = [];
  for (const e of entries) {
    if (e.type === 'note') { out.push(noteTurn(e)); continue; }
    out.push({ me: true, journal: e.id, entry: e, text: [e.text || ''], photoId: e.photoId || '' });
    out.push({ me: false, receipt: e.id, entry: e, text: [receiptText(e, opts)] });
  }
  return out;
}

/** A saved text note as a Notebook turn (the composer saves notes only, so they show on the page). */
export function noteTurn(e) {
  return { me: true, journal: e.id, entry: e, text: [e.text || ''], photoId: '' };
}

/** Does a reply right after "Tell me your interests first" read as the interests themselves? (not a command or a question) */
export function looksLikeInterestsReply(text, cmd, hasFollowUp = false) {
  const t = String(text || '').trim();
  if (!t || t.length > 200 || hasFollowUp) return false;
  // "accessibility, older adults" parses as a "Last, First" name; after the prompt it is a topic list
  if (cmd && cmd.intent !== 'ask' && !(cmd.intent === 'author' && /[,;]/.test(t))) return false;
  if (/\?\s*$/.test(t) || /^(what|when|where|who|whom|why|how|which|is|are|can|could|do|does|did|will|would|should|please|tell|show|find|help|open|go|brief)\b/i.test(t)) return false;
  return t.split(/\s+/).length <= 20;
}

/**
 * Example log entries for testing the Notes list and the flyer (clearly labelled "example" everywhere they appear).
 * They point at real programme items and people (nothing invented); the photos are drawn placeholders.
 */
export function exampleEntries(M, { now = Date.now() } = {}) {
  const person = M.people.find((p) => M.workByPerson.has(p.id) && p.affiliation && !/[^\p{L}\s.'’-]/u.test(p.name));
  const papers = M.items.filter((it) => it.sessionId && it.title && it.title.length < 110 && it.authors && it.authors.length && M.session(it.sessionId));
  const p1 = papers[0]; const p2 = papers[Math.floor(papers.length / 3)];
  const at = (min) => new Date(now - min * 60000).toISOString();
  const base = { example: true, edition: M.edition.id };
  const list = [];
  list.push({ ...base, id: newEntryId('ex'), at: at(95), type: 'note', text: 'Example note: ask about their study design at the next coffee break.', photoId: '', match: null });
  if (p1) list.push({ ...base, id: newEntryId('ex'), at: at(70), type: 'poster', text: 'Example note: the figure on the left was the clearest part.', photoId: 'ex-photo', match: { kind: 'paper', id: p1.id, title: p1.title, sub: '' } });
  if (person) list.push({ ...base, id: newEntryId('ex'), at: at(40), type: 'badge', text: 'Example note: follow up by email.', photoId: 'ex-photo', match: { kind: 'person', id: person.id, title: person.name, sub: person.affiliation } });
  if (p2) list.push({ ...base, id: newEntryId('ex'), at: at(10), type: 'poster', text: '', photoId: 'ex-photo', match: { kind: 'paper', id: p2.id, title: p2.title, sub: '' } });
  list.push({ ...base, id: newEntryId('ex'), at: at(5), type: 'note', text: 'Example note: try the demo session tomorrow morning.', photoId: '', match: null });
  list.forEach((e, i) => { if (e.photoId) e.photoId = `ex-photo-${i}-${e.id}`; });
  return list;
}
