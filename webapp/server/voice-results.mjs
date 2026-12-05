/**
 * Structured results for the voice model: the same records the Ask cards show, with full fields.
 * Before this, voice got the answer sentence plus the first 6 card subtitles (first 4 authors "et al.",
 * session time instead of the paper's own slot), so for "papers by Demo Researcher" it saw 6 of 9 papers and
 * never saw her name on any of them.
 */
const fold = (v) => String(v == null ? '' : v).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A programme person named in the question ("what papers does Demo Researcher have", "Demo Researcher's talk"). Whole-name match, longest first. */
export function personInQuestion(model, question) {
  const q = ` ${fold(question).replace(/['’]s\b/g, '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ')} `;
  let best = null;
  for (const p of model?.people || []) {
    const f = p.folded || fold(p.name);
    if (!f || !f.includes(' ') || f.length < 5) continue;
    if (q.includes(` ${f} `) && (!best || f.length > (best.folded || fold(best.name)).length)) best = p;
  }
  return best;
}

function dayLabel(model, s) { return (model.days || []).find((d) => d.iso === s?.date)?.label || model.days?.[s?.day]?.label || s?.date || ''; }

export function voiceResults(model, answer, { question = '', limit = 10 } = {}) {
  const sources = Array.isArray(answer?.sources) ? answer.sources : [];
  const person = personInQuestion(model, question);
  const getItem = (id) => (typeof model.item === 'function' ? model.item(id) : null) || model.itemById?.get?.(id) || null;
  const getSession = (id) => (typeof model.session === 'function' ? model.session(id) : null) || model.sessionById?.get?.(id) || null;
  const results = [];
  let list = sources.slice(0, limit);
  if (person && !answer?.empty) {
    // Cards cap at 8 ("… and 1 more"); voice gets every paper by the person asked about (up to 15).
    const have = new Set(list.filter((x) => x.kind === 'item').map((x) => x.id));
    const all = (model.items || []).filter((it) => (it.authors || []).some((a) => fold(a.name) === fold(person.name)));
    const extra = all.filter((it) => !have.has(it.id)).map((it) => ({ kind: 'item', id: it.id }));
    if (have.size && extra.length) list = [...list.filter((x) => x.kind === 'item'), ...extra, ...list.filter((x) => x.kind !== 'item')].slice(0, 15 + 1);
  }
  for (const src of list) {
    if (src.kind === 'item') {
      const it = getItem(src.id);
      if (!it) continue;
      const s = getSession(it.sessionId);
      const names = (it.authors || []).map((a) => a.name).filter(Boolean);
      const r = {
        type: 'paper',
        title: it.title,
        paperType: it.type || '',
        authors: names.length > 12 ? [...names.slice(0, 12), `+${names.length - 12} more`] : names,
        day: dayLabel(model, s),
        time: it.start && it.end ? `${it.start}–${it.end}` : (s ? `${s.start}–${s.end}` : ''),
        room: s?.room || 'Room to be announced',
        session: s?.title || '',
        sessionTime: s ? `${s.start}–${s.end}` : '',
      };
      if (it.award) r.award = it.award;
      if (s?.cancelled) r.cancelled = true;
      if (person && names.some((n) => fold(n) === fold(person.name))) {
        r.matchedAuthor = person.name;
        if (names.length > 12 && !r.authors.includes(person.name)) r.authors.splice(12, 0, person.name);
      }
      results.push(r);
    } else if (src.kind === 'session') {
      const s = getSession(src.id);
      if (!s) continue;
      results.push({ type: 'session', title: s.title, sessionType: s.type || '', day: dayLabel(model, s), time: `${s.start}–${s.end}`, room: s.room || 'Room to be announced', ...(s.cancelled ? { cancelled: true } : {}), papers: (s.itemIds || []).length });
    } else if (src.kind === 'person' || src.kind === 'presence') {
      results.push({ type: src.kind === 'presence' ? 'signed_in_attendee' : 'person', name: src.title, note: src.sub || '' });
    }
  }
  const papers = results.filter((r) => r.type === 'paper');
  let intent = answer?.intent || '';
  if (answer?.empty) intent = 'not_found';
  else if (person && papers.some((p) => p.matchedAuthor)) intent = 'papers_by_person';
  else if (papers.length === 1) intent = 'paper';
  else if (results[0]?.type === 'session' && !papers.length) intent = 'session';
  else if (papers.length > 1) intent = 'papers';
  return { intent, total: person && papers.length ? papers.length : sources.length, shown: results.length, ...(person ? { person: person.name } : {}), results };
}
