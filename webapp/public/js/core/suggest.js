import * as P from './program.js';
import { EXAMPLES, stripCommand, onlyCommandWords } from './commands.js';

/**
 * Quick suggestions: matching example commands, then programme hits that continue what was typed. The command words
 * ("where is", "tell me about", "add", "search for", "what's" …) are stripped before the UIST search and kept in the
 * suggestion ("where is …" suggests rooms, sessions and papers as "where is …"); command words alone never search.
 * Deduped by session/paper and by label.
 */
export function keywordSuggest(M, v, { limit = 8 } = {}) {
  const q = (v || '').trim();
  if (q.length < 2) return [];
  const out = [];
  const seen = new Set();
  for (const p of P.findPeople(M, q, { limit: 4 })) {
    const key = `a:${p.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: p.name, hint: 'Author' });
  }
  for (const r of P.searchPapers(M, q, { limit: 6 })) {
    const key = `p:${M.paperKey(r.item)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: r.item.title, hint: 'Paper' });
  }
  const seenTitle = new Set();
  for (const h of P.searchSessions(M, { q })) {
    if (h.matched) continue;
    const k = P.fold(h.session.title);
    if (seenTitle.has(k)) continue;
    seenTitle.add(k);
    const key = `s:${h.session.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: h.session.title, hint: 'Session' });
  }
  for (const r of P.searchRooms(M, q, { limit: 2 })) {
    const key = `room:${r}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: r, hint: 'Room' });
  }
  return out.slice(0, limit);
}

export function suggest(M, v, { planIds = [], examples = EXAMPLES, mode = 'command' } = {}) {
  if (mode === 'search') return keywordSuggest(M, v);
  const f = P.fold(v);
  if (!f) return [];
  const first = f.split(' ')[0];
  const ex = examples.filter(([l]) => P.fold(l).startsWith(f) || (f.length < 4 && P.fold(l).startsWith(first))).slice(0, 3).map(([l, k]) => ({ label: l.replace(/ \/ .*/, ''), hint: k }));
  const { prefix, kind, rest } = stripCommand(v);
  const hits = [];
  if (rest.length >= 3 && !onlyCommandWords(rest)) {
    const lead = prefix || 'tell me about';
    if (kind === 'place') P.searchRooms(M, rest, { limit: 2 }).forEach((r) => hits.push({ key: `room:${r}`, label: `${lead} ${r}`, hint: 'room' }));
    if (kind === 'plan') {
      P.planSessions(M, planIds).filter((s) => s.title.toLowerCase().includes(rest)).slice(0, 3).forEach((s) => hits.push({ key: `s:${s.id}`, label: `${lead} ${s.title}`, hint: 'in My plan' }));
    } else {
      // sessions that share a title (a coffee break twice a day) are one suggestion: "tell me about Coffee Break" lists them all
      if (kind !== 'paper') {
        const seenTitle = new Set();
        P.searchSessions(M, { q: rest }).filter((h) => !h.matched).filter((h) => { const k = P.fold(h.session.title); if (seenTitle.has(k)) return false; seenTitle.add(k); return true; }).slice(0, 3).forEach((h) => {
          const k = P.fold(h.session.title); const n = M.sessions.filter((x) => !x.cancelled && P.fold(x.title) === k).length;
          hits.push({ key: `s:${h.session.id}`, label: `${lead} ${h.session.title}`, hint: n > 1 ? `session · ${n} times` : `session · ${M.days[h.session.day].label} ${h.session.start}` });
        });
      }
      // a paper that is the session itself (a workshop or panel listed as one item) is not suggested twice
      const sameAsSession = (r) => r.slots.some((x) => hits.some((h) => h.key === `s:${x.sessionId}`) && P.fold(M.session(x.sessionId)?.title).includes(P.fold(r.item.title)));
      if (kind !== 'session') P.searchPapers(M, rest, { limit: 4 }).filter((r) => !sameAsSession(r)).slice(0, 3).forEach((r) => hits.push({ key: `p:${M.paperKey(r.item)}`, label: `${lead} ${r.item.title}`, hint: r.slots.length > 1 ? `paper · ${r.slots.length} slots` : 'paper' }));
    }
  }
  const seenKey = new Set(); const seenLabel = new Set();
  return [...ex, ...hits].filter((x) => {
    const lk = P.fold(x.label);
    if ((x.key && seenKey.has(x.key)) || seenLabel.has(lk)) return false;
    if (x.key) seenKey.add(x.key);
    seenLabel.add(lk);
    return true;
  }).slice(0, 6);
}
