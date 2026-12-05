/**
 * Several terms in one Museum stream (issue #123), e.g. "UIUC, Northwestern University" for a local Pod.
 * Terms are separated by commas or semicolons and combined with OR: a paper matches if any term matches it.
 * Pure: no DOM, no THREE, so it can be tested on its own.
 */

export const MAX_TERMS = 6;

/** "UIUC, Northwestern University; uiuc" -> ["UIUC", "Northwestern University"] (trimmed, de-duplicated, at most 6). */
export function splitTerms(raw) {
  const seen = new Set();
  const out = [];
  for (const t of String(raw || '').split(/[,;]+/)) {
    const term = t.trim().replace(/\s+/g, ' ');
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

/** The stream's default name: "UIUC + Northwestern University". */
export const termsLabel = (terms) => terms.join(' + ');

/**
 * OR-merge per-term scored lists. lists: [{ term, scored: [{ doc, score, sharedTerms }] }].
 * Each paper is kept once, with its best score and the union of its shared terms (the matching term first).
 * Returns { scored, counts: [{ term, count }] } where count is how many papers that term matched on its own.
 */
export function mergeScored(lists) {
  const byId = new Map();
  const counts = [];
  for (const { term, scored } of lists) {
    const list = (scored || []).filter((x) => x && x.doc && x.doc.floorIdx >= 0);
    counts.push({ term, count: list.length });
    for (const item of list) {
      const id = item.doc.id;
      const prev = byId.get(id);
      const shared = [term, ...(item.sharedTerms || [])];
      if (!prev) {
        byId.set(id, { doc: item.doc, score: item.score, sharedTerms: [...new Set(shared)].slice(0, 3) });
      } else {
        prev.score = Math.max(prev.score, item.score);
        prev.sharedTerms = [...new Set([...prev.sharedTerms, ...shared])].slice(0, 3);
      }
    }
  }
  return { scored: [...byId.values()], counts };
}
