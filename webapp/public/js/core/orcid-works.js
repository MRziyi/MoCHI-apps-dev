/**
 * Resolve a signed-in ORCID iD to CHI papers via OpenAlex (browser-only, no new keys).
 * Shared by Connections (#149) and the Museum (#150). Cached for the session.
 * The iD is sent only to api.openalex.org; nothing new is stored on the server.
 */
import { apiUrl, defaultFetchJson } from '../community/openalex.js';

export const NO_CHI_MESSAGE = "Matched by name; your ORCID isn't linked to CHI papers in OpenAlex yet";
export const OFFLINE_MESSAGE = "Couldn't reach OpenAlex; matched by name.";

const cache = new Map();

export function clearOrcidWorksCache() { cache.clear(); }

/** Fold a DOI or DOI URL to a lowercase 10.… id. */
export function normalizeDoi(value) {
  if (value == null || value === '') return '';
  let s = String(value).trim();
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  s = s.replace(/^https?:\/\/dl\.acm\.org\/doi\/(abs\/|full\/|pdf\/)?/i, '');
  s = s.replace(/^https?:\/\/doi\.acm\.org\//i, '');
  s = s.replace(/^doi:\s*/i, '');
  s = s.replace(/\/+$/, '');
  const m = s.match(/10\.\d{4,}\/[^\s]+/i);
  return (m ? m[0] : s).replace(/\/+$/, '').toLowerCase();
}

export function doiFromChiPaper(paper) {
  return normalizeDoi(paper?.doi || paper?.url || '');
}

/** DOI → paper, from the bundled CHI corpus (vendor/museum/data.js). */
export function chiDoiIndex(papers) {
  const map = new Map();
  for (const paper of papers || []) {
    const doi = doiFromChiPaper(paper);
    if (doi && !map.has(doi)) map.set(doi, paper);
  }
  return map;
}

/** Take a verified iD from the session (already in 0000-0000-0000-000X form). */
export function normalizeOrcid(value) {
  const s = String(value || '').trim();
  const m = s.match(/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])$/i);
  return m ? m[1].toUpperCase() : '';
}

/**
 * Prefill copy for Connections From. Public name goes in the box with a "You · ORCID" tag;
 * a private name uses "You (ORCID 0000-…)" and is resolved by iD alone.
 */
export function youFromLabel(user) {
  const orcid = normalizeOrcid(user?.orcid);
  if (user?.name) {
    return { input: user.name, tag: `You · ORCID ${orcid}`, privateName: false, displayName: user.name, orcid };
  }
  const input = orcid ? `You (ORCID ${orcid})` : 'You';
  return { input, tag: '', privateName: true, displayName: 'You', orcid };
}

/** Keep OpenAlex works whose DOI is in the CHI corpus. Pure; no network. */
export function intersectChiWorks(works, papers) {
  const index = papers instanceof Map ? papers : chiDoiIndex(papers);
  const dois = [];
  const matched = [];
  const seen = new Set();
  for (const work of works || []) {
    const doi = normalizeDoi(work?.doi || work?.ids?.doi || '');
    if (!doi || seen.has(doi)) continue;
    const paper = index.get(doi);
    if (!paper) continue;
    seen.add(doi);
    dois.push(doi);
    matched.push(paper);
  }
  return { dois, papers: matched };
}

function isNotFound(err) {
  return /answered 404\b|\b404\b/.test(String(err?.message || err));
}

function isOffline(err) {
  const name = err?.name || '';
  const m = String(err?.message || err);
  return name === 'TypeError' || /Failed to fetch|NetworkError|Load failed|offline|aborted|AbortError/i.test(name + ' ' + m);
}

async function fetchAllWorks(orcid, fetchJson, signal) {
  const results = [];
  let cursor = '*';
  while (cursor) {
    let data;
    try {
      data = await fetchJson(apiUrl('/works', {
      filter: `author.orcid:${orcid}`,
      per_page: 200,
      cursor,
      select: 'id,doi,title,publication_year,ids',
      }), { signal });
    } catch (err) {
      // A later page can fail (OpenAlex now refuses some deep cursors without a key): keep the pages we have.
      if (results.length && !signal?.aborted) { results.partial = true; break; }
      throw err;
    }
    const page = data?.results || [];
    results.push(...page);
    cursor = data?.meta?.next_cursor || null;
    if (!page.length) break;
  }
  return results;
}

/**
 * Look up the OpenAlex author and works for an ORCID iD, then keep only CHI-corpus DOIs.
 * `papers` is the bundled CHI list (or a DOI index Map). Results are cached per iD for the session.
 */
export async function lookupOrcidChiWorks({ orcid, papers, fetchJson = defaultFetchJson, signal, useCache = true } = {}) {
  const id = normalizeOrcid(orcid);
  if (!id) return { ok: false, reason: 'bad-orcid', orcid: '', papers: [], dois: [], message: NO_CHI_MESSAGE };
  if (useCache && cache.has(id)) return cache.get(id);

  const pending = (async () => {
    try {
      let author = null;
      try {
        author = await fetchJson(apiUrl(`/authors/orcid:${id}`), { signal });
      } catch (err) {
        if (isOffline(err)) return { ok: false, reason: 'offline', orcid: id, papers: [], dois: [], message: OFFLINE_MESSAGE };
        if (isNotFound(err)) return { ok: false, reason: 'no-openalex', orcid: id, papers: [], dois: [], author: null, message: NO_CHI_MESSAGE };
        throw err;
      }
      const works = await fetchAllWorks(id, fetchJson, signal);
      const hit = intersectChiWorks(works, papers);
      if (!hit.papers.length) {
        return { ok: false, reason: 'no-chi', orcid: id, papers: [], dois: [], works, author, message: NO_CHI_MESSAGE };
      }
      return { ok: true, reason: 'ok', orcid: id, papers: hit.papers, dois: hit.dois, works, author };
    } catch (err) {
      return { ok: false, reason: 'offline', orcid: id, papers: [], dois: [], message: OFFLINE_MESSAGE };
    }
  })();

  if (useCache) cache.set(id, pending);
  return pending;
}

function addEvidence(graph, a, b, paperId, evidence) {
  let from = graph.edges.get(a);
  if (!from) {
    from = new Map();
    graph.edges.set(a, from);
  } else {
    from = new Map(from);
    graph.edges.set(a, from);
  }
  const papers = new Map(from.get(b) || []);
  papers.set(paperId, evidence);
  from.set(b, papers);
}

/**
 * Add a centre person `orcid:<iD>` to a Connections index, linked to co-authors of the
 * exact CHI papers (never by name). Clones inner edge maps so the shared corpus is not mutated.
 */
export function attachOrcidPerson(index, { orcid, name, papers }) {
  const id = `orcid:${normalizeOrcid(orcid)}`;
  const display = name || 'You';
  const want = new Set((papers || []).map(doiFromChiPaper).filter(Boolean));
  const docs = new Set();
  (index.papers || []).forEach((paper, i) => {
    if (want.has(doiFromChiPaper(paper))) docs.add(i);
  });
  const person = { id, name: display, variants: new Set([display]), docs };
  index.graph.people.set(id, person);
  if (!index.graph.edges.has(id)) index.graph.edges.set(id, new Map());
  else index.graph.edges.set(id, new Map(index.graph.edges.get(id)));

  for (const i of docs) {
    const paper = index.papers[i];
    const others = index.identity?.personAt?.[i] || [];
    const evidence = { id: paper.id, title: paper.title, year: paper.year, venue: 'CHI', url: paper.url, source: 'CHI programs' };
    for (const other of others) {
      if (!other || other === id) continue;
      addEvidence(index.graph, id, other, paper.id, evidence);
      addEvidence(index.graph, other, id, paper.id, evidence);
    }
  }
  return { id, name: display };
}

export function orcidProfileId(orcid) {
  const id = normalizeOrcid(orcid);
  return id ? `orcid:${id}` : '';
}
