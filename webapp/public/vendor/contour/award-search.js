/**
 * UIST 2026 award search (features.awardSearch). Pure helpers used by cscw26.js renderList when the list search
 * asks for awards: "award", "awards", "awarded" (and typing such as "awar"), "recognition", "prize", "winners",
 * or a label found in the data ("best paper", "honorable" / "honourable mention", any other award value).
 *
 * Award labels come from the normalized program (cscw26-program.js with includeAwards): each contribution's
 * `awards` list (the `award` field, `recognitionIds` resolved in `recognitions`, award-like tags), or `award`.
 * Nothing here hard-codes the two v36 values: Best Paper sorts first, then Honorable Mention, then any other
 * label alphabetically. Only UIST loads this file; without it (CSCW) the search is unchanged.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Uist26AwardSearch = api;
}(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  // Whole-word queries that mean "every award paper".
  const ALL_TERMS = new Set([
    'award', 'awards', 'awarded', 'award winning', 'award-winning', 'award winner', 'award winners', 'awardee',
    'awardees', 'award paper', 'award papers', 'awarded papers', 'award-winning papers', 'award winning papers',
    'recognition', 'recognitions', 'recognized', 'recognised', 'recognized papers', 'prize', 'prizes',
    'prize winners', 'winner', 'winners', 'winning papers', 'accolade', 'accolades', 'honors', 'honours',
  ]);
  // Words a partly typed query can be the start of (at least MIN_PREFIX letters): "awar" → awards.
  const ALL_PREFIXES = ['awards', 'awarded', 'award winning', 'award-winning', 'recognition', 'recognised'];
  const MIN_PREFIX = 4;
  // A label is matched by substring from this many letters on ("honor", "best p"); "best" alone stays a search.
  const MIN_LABEL = 5;
  // Words that never pick a label on their own ("paper" is in "Best Paper" but means every paper).
  const GENERIC_WORDS = new Set(['paper', 'papers', 'award', 'awards', 'the', 'of', 'and', 'for', 'a']);

  function normalizeText(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/honour/g, 'honor')
      .replace(/[\u2018\u2019'"]/g, '')
      .replace(/[^a-z0-9&\- ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Rank of a label: Best Paper 0, Honorable Mention 1, anything else 2 (then by name). */
  function awardRank(label) {
    const t = normalizeText(label);
    if (/\bbest paper\b/.test(t)) return 0;
    if (/\bhonorable mention\b/.test(t)) return 1;
    return 2;
  }

  function compareLabels(a, b) {
    return awardRank(a) - awardRank(b) || String(a).localeCompare(String(b));
  }

  function itemAwards(item) {
    if (!item) return [];
    const list = Array.isArray(item.awards) && item.awards.length ? item.awards : [item.award];
    const seen = new Set();
    return list.map((l) => String(l || '').trim()).filter((l) => {
      const k = l.toLowerCase();
      if (!l || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  /**
   * Every award paper in `sessions` (normalized sessions, any order), once per paper id: the first session it
   * appears in by the given order wins; `sessions` lists every session it is in.
   * → [{ id, title, type, authors, awards: [labels sorted], session, sessions }]
   */
  function collectAwardPapers(sessions) {
    const byId = new Map();
    (Array.isArray(sessions) ? sessions : []).forEach((session) => {
      (Array.isArray(session && session.contributions) ? session.contributions : []).forEach((item) => {
        const awards = itemAwards(item);
        if (!awards.length || item.id == null || item.id === '') return;
        const key = String(item.id);
        const hit = byId.get(key);
        if (hit) {
          if (!hit.sessions.includes(session)) hit.sessions.push(session);
          awards.forEach((l) => { if (!hit.awards.some((x) => x.toLowerCase() === l.toLowerCase())) hit.awards.push(l); });
          hit.awards.sort(compareLabels);
          return;
        }
        byId.set(key, {
          id: item.id,
          title: String(item.title || '').trim(),
          type: item.type || '',
          authors: Array.isArray(item.authors) ? item.authors : [],
          awards: awards.slice().sort(compareLabels),
          session,
          sessions: [session],
        });
      });
    });
    return [...byId.values()];
  }

  /** Distinct award labels in the papers, Best Paper first. */
  function awardLabels(papers) {
    const seen = new Map();
    (papers || []).forEach((p) => p.awards.forEach((l) => { if (!seen.has(l.toLowerCase())) seen.set(l.toLowerCase(), l); }));
    return [...seen.values()].sort(compareLabels);
  }

  /**
   * What an award query asks for, given the labels in the data; null when the query is not about awards (or the
   * program has none, so the normal search runs).
   * → { kind: 'all' } | { kind: 'label', labels: [...] }
   */
  function parseAwardQuery(query, labels) {
    const q = normalizeText(query);
    const known = Array.isArray(labels) ? labels.filter(Boolean) : [];
    if (!q || !known.length) return null;
    // Generic words win over a label that happens to contain them ("awards" vs "Test of Time Award").
    if (ALL_TERMS.has(q)) return { kind: 'all' };
    if (q.length >= MIN_PREFIX && ALL_PREFIXES.some((w) => w.startsWith(q))) return { kind: 'all' };
    const candidates = [...new Set([
      q,
      q.replace(/s$/, ''),
      q.replace(/\s+(awards?|winners?|papers?|winning)$/, ''),
      q.replace(/\s+(awards?|winners?|papers?|winning)$/, '').replace(/s$/, ''),
      q.replace(/^(awards?|award winning|award-winning)\s+/, ''),
    ])].filter((c) => c.length >= MIN_LABEL && !c.split(' ').every((w) => GENERIC_WORDS.has(w)));
    const matched = known.filter((label) => {
      const t = ` ${normalizeText(label)}`;
      return candidates.some((c) => t.includes(` ${c}`)); // from a word start: "honor", not "onor"
    });
    if (matched.length) return { kind: 'label', labels: matched.slice().sort(compareLabels) };
    return null;
  }

  /** Papers the intent selects, each with `shown` = the labels it is listed under. */
  function selectPapers(papers, intent) {
    if (!intent) return [];
    if (intent.kind === 'all') return papers.slice();
    const want = new Set(intent.labels.map((l) => l.toLowerCase()));
    return papers.filter((p) => p.awards.some((l) => want.has(l.toLowerCase())));
  }

  /**
   * Groups for the results view: one per label (Best Paper first), papers in program order within a group. A
   * paper with two labels sits in its best group only. → [{ label, papers }]
   */
  function groupPapers(papers, intent, compareSessions) {
    const want = intent && intent.kind === 'label' ? new Set(intent.labels.map((l) => l.toLowerCase())) : null;
    const groups = new Map();
    papers.forEach((p) => {
      const label = p.awards.find((l) => !want || want.has(l.toLowerCase()));
      if (!label) return;
      const key = label.toLowerCase();
      if (!groups.has(key)) groups.set(key, { label, papers: [] });
      groups.get(key).papers.push(p);
    });
    const cmp = typeof compareSessions === 'function' ? compareSessions : () => 0;
    return [...groups.values()]
      .sort((a, b) => compareLabels(a.label, b.label))
      .map((g) => ({ ...g, papers: g.papers.slice().sort((a, b) => cmp(a.session, b.session) || String(a.title).localeCompare(String(b.title))) }));
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || `${one}s`)}`;

  /** Count line: "18 award papers · 6 Best Paper · 12 Honorable Mention" or "6 Best Paper papers in 6 sessions". */
  function summaryText(groups, intent) {
    const papers = new Set();
    const sessions = new Set();
    (groups || []).forEach((g) => g.papers.forEach((p) => { papers.add(String(p.id)); p.sessions.forEach((s) => sessions.add(s)); }));
    if (intent && intent.kind === 'label' && groups.length === 1) {
      return `${plural(papers.size, `${groups[0].label} paper`)} in ${plural(sessions.size, 'session')}`;
    }
    const parts = (groups || []).map((g) => `${g.papers.length} ${g.label}`);
    return [`${plural(papers.size, 'award paper')}`, ...parts].join(' · ');
  }

  /** "A, B, C +4" from the authors list. */
  function authorLine(authors, limit = 3) {
    const names = (Array.isArray(authors) ? authors : []).map((a) => String((a && a.name) || '').trim()).filter(Boolean);
    if (names.length <= limit) return names.join(', ');
    return `${names.slice(0, limit).join(', ')} +${names.length - limit}`;
  }

  /**
   * Results HTML. `h` = { esc, badge(label), when(session), sessionKey(session), color(session) }; cards are
   * `.session-card` buttons with data-session-id + data-focus-contribution, so the list's click handler opens the
   * session and jumps to the paper.
   */
  function renderResults(groups, h) {
    const esc = h.esc;
    return groups.map((g) => {
      const icon = awardRank(g.label) === 0 ? '\u{1F3C6}' : '\u{1F3C5}';
      const cards = g.papers.map((p) => {
        const s = p.session || {};
        const authors = authorLine(p.authors);
        const badges = p.awards.map((l) => h.badge(l)).join('');
        return `
          <button class="session-card award-paper-card" type="button" data-session-id="${esc(h.sessionKey(s))}" data-focus-contribution="${esc(p.id)}" data-award-paper="${esc(p.id)}" style="--session-color:${esc(h.color(s))}">
            <span class="session-color" aria-hidden="true"></span>
            <span>
              <span class="session-id">${esc(h.when(s))}</span>
              <span class="session-title award-paper-title">${esc(p.title)}</span>
              <span class="session-meta award-paper-meta">${badges}${s.room ? `<span>${esc(s.room)}</span>` : ''}</span>
              ${authors ? `<span class="award-paper-authors">${esc(authors)}</span>` : ''}
              <span class="award-paper-session"><strong>Session:</strong> ${esc(s.title || '')}</span>
            </span>
            <span class="session-arrow" aria-hidden="true">›</span>
          </button>`;
      }).join('');
      return `<div class="group-title award-group-title" data-award-group="${esc(g.label)}"><span aria-hidden="true">${icon}</span> ${esc(g.label)} · ${g.papers.length}</div>${cards}`;
    }).join('');
  }

  return {
    normalizeText, awardRank, compareLabels, itemAwards, collectAwardPapers, awardLabels, parseAwardQuery,
    selectPapers, groupPapers, summaryText, authorLine, renderResults, ALL_TERMS, MIN_PREFIX, MIN_LABEL,
  };
}));
