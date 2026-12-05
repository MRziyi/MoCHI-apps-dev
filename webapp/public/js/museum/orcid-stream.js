/**
 * Helpers for a Museum "My stream" built from the signed-in person's ORCID CHI papers (#150).
 * The OpenAlex lookup itself lives in core/orcid-works.js and is shared with Connections (#149).
 * Pure: no DOM, no network.
 */
import { doiFromChiPaper } from '../core/orcid-works.js';

export const ADD_MY_STREAM_LABEL = 'Add my topic (ORCID)';
export const ORCID_NO_CHI_MESSAGE = "No CHI papers found for your ORCID in OpenAlex yet. You can trace by name instead.";
export const ORCID_OFFLINE_MESSAGE = "Couldn't reach OpenAlex. You can trace by name instead.";

/** Stream title: public ORCID name, or "My papers" if the name is private. */
export function orcidStreamLabel(user) {
  const name = String(user?.name || '').trim();
  return name || 'My papers';
}

/**
 * Map exact CHI papers (from the ORCID lookup) onto corpus docs by DOI.
 * Namesakes stay distinct because only the given paper set is used.
 */
export function scoredDocsFromChiPapers(papers, docs) {
  const want = new Set((papers || []).map(doiFromChiPaper).filter(Boolean));
  if (!want.size) return [];
  const scored = [];
  const seen = new Set();
  for (const doc of docs || []) {
    if (!doc || doc.floorIdx < 0) continue;
    const doi = doiFromChiPaper(doc);
    if (!doi || !want.has(doi) || seen.has(doi)) continue;
    seen.add(doi);
    scored.push({ doc, score: 1, sharedTerms: [] });
  }
  return scored;
}

export function orcidStreamIds(papers) {
  return (papers || []).map((p) => p.id).filter(Boolean);
}
