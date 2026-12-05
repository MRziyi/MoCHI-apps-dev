/** CHI-first enrichment. Local edges survive every remote failure. */
import { apiUrl, defaultFetchJson, findAuthorIds } from '../community/openalex.js';
import { authorId, normalize, findPaths } from './graph.js';
import { normalizeDoi, samePaper, paperPreference } from '../core/saved-sessions.js';

/** Calm status for the Connections page. Never shows HTTP codes or raw fetch errors. */
export function publicEnrichStatus(warning) {
  const text = String(warning || '').trim();
  if (!text) return '';
  if (/\b[1-5]\d{2}\b/.test(text) || /OpenAlex|timed out|rate limited|failed to fetch|network|CHI results are retained/i.test(text)) {
    return 'Showing CHI co-authors (paper lookup unavailable right now).';
  }
  return text;
}


export function mergeOpenAlex(index, local, works, confirmed) {
  const candidates = new Map([...confirmed].map(([remote, id]) => [remote, new Set([id])]));
  const byDoi = new Map(), byTitle = new Map();
  index.papers.forEach((p, i) => {
    const doi = normalizeDoi(p.doi || p.url); if (doi && !byDoi.has(doi)) byDoi.set(doi, i);
    const title = normalize(p.title); if (!byTitle.has(title)) byTitle.set(title, []); byTitle.get(title).push(i);
  });
  for (const work of works) {
    const doi = normalizeDoi(work.doi), known = doi ? byDoi.get(doi) : null;
    const papers = known == null ? (byTitle.get(normalize(work.title)) || []) : [known];
    for (const pi of papers) for (const a of work.authorships || []) {
      const remote = authorId(a.author?.id); if (!/^A\d+$/.test(remote)) continue;
      const names = [a.author.display_name, a.raw_author_name].filter(Boolean).map(normalize);
      index.papers[pi].authors.forEach((name, i) => {
        if (!names.includes(normalize(name))) return;
        if (!candidates.has(remote)) candidates.set(remote, new Set());
        candidates.get(remote).add(index.identity.personAt[pi][i]);
      });
    }
  }
  const mapped = (id) => candidates.get(id)?.size === 1 ? [...candidates.get(id)][0] : `openalex:${id}`;
  const graph = { people: new Map(local.people), edges: new Map([...local.edges].map(([id, edges]) => [id, new Map(edges)])) };
  for (const w of works) {
    if (!w.id) continue;
    const authors = (w.authorships || []).filter((a) => /^A\d+$/.test(authorId(a.author?.id)));
    const ids = authors.map((a) => mapped(authorId(a.author.id)));
    authors.forEach((a, i) => {
      if (!graph.people.has(ids[i])) graph.people.set(ids[i], { id: ids[i], name: a.author.display_name || a.raw_author_name || ids[i] });
      if (!graph.edges.has(ids[i])) graph.edges.set(ids[i], new Map());
    });
    const paper = { id: w.id, title: w.title || w.display_name || 'Untitled paper', year: w.publication_year,
      venue: w.primary_location?.source?.display_name || '', url: w.doi || w.id, source: 'OpenAlex', sourceUrl: w.id };
    // Only edges touching an evidenced CHI identity are needed to extend this graph.
    // This avoids a quadratic clique for large consortium author lists.
    for (let i = 0; i < ids.length; i++) {
      if (!index.graph.people.has(ids[i])) continue;
      for (let j = 0; j < ids.length; j++) {
        if (ids[i] === ids[j]) continue;
        const a = ids[i], b = ids[j], papers = new Map(graph.edges.get(a)?.get(b) || []);
        // One record per paper (#247): the CHI programme url (dl.acm.org/doi/…) and OpenAlex doi (doi.org/…)
        // are the same DOI, and a CHI paper without a DOI, or a preprint of it, still has the same title.
        const existing = [...papers.values()].find((p) => samePaper(p, paper));
        if (!existing) papers.set(paper.id, paper);
        else if (paperPreference(existing) === 0) {
          const keepLink = existing.sourceUrl && paperPreference(paper) === 3;
          papers.set(existing.id, { ...existing, source: 'CHI programs + OpenAlex', sourceUrl: keepLink ? existing.sourceUrl : w.id });
        } else if (paperPreference(paper) < paperPreference(existing)) {
          papers.delete(existing.id); papers.set(paper.id, paper);
        }
        graph.edges.get(a).set(b, papers); graph.edges.get(b).set(a, papers);
      }
    }
  }
  return graph;
}

export async function enrichChi(index, result, endpoints, { key = '', signal, fetchJson = defaultFetchJson, timeoutMs = 15000 } = {}) {
  let requests = 0; const works = [], confirmed = new Map(); let warning = '';
  const get = async (url, options = {}) => {
    signal?.throwIfAborted();
    if (++requests > 80) throw new Error('OpenAlex search limit reached. CHI results are retained.');
    const controller = new AbortController(); const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, timeoutMs);
    try { return await fetchJson(url, { ...options, signal: controller.signal }); }
    catch (err) { if (controller.signal.aborted && !signal?.aborted) throw new Error('OpenAlex timed out. CHI results are retained.'); throw err; }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  };
  const people = [...new Set([...endpoints.map((p) => p.id), ...result.paths.flat()])].slice(0, 8);
  try {
    for (const id of people) {
      signal?.throwIfAborted();
      const person = index.graph.people.get(id);
      const titles = [...person.docs].map((i) => index.papers[i].title).concat(person.seedTitles || []);
      const profiles = await findAuthorIds({ name: person.name, variants: new Map([...person.variants].map((n) => [n, 1])) }, titles,
        { key, signal, fetchJson: get });
      if (profiles.length !== 1) { warning = 'Some OpenAlex identities could not be verified. CHI results are retained.'; continue; }
      const remote = profiles[0].id;
      if (confirmed.has(remote) && confirmed.get(remote) !== id) { warning = 'Ambiguous OpenAlex identity skipped. CHI results are retained.'; continue; }
      confirmed.set(remote, id);
      let page = 1, cursor = '*'; const seen = new Set();
      while (true) {
        const data = await get(apiUrl('/works', { filter: `authorships.author.id:${remote}`, per_page: 100,
          ...(key ? { cursor } : { page }), select: 'id,title,publication_year,primary_location,doi,authorships' }, key));
        const rows = data.results || [];
        for (const w of rows) if (!seen.has(w.id)) { works.push(w); seen.add(w.id); }
        if (data.meta?.count != null && seen.size >= data.meta.count) break;
        if (!rows.length || (!key && rows.length < 100)) {
          if (data.meta?.count > seen.size) warning = 'Some OpenAlex records are missing. CHI results are retained.';
          break;
        }
        if (key) {
          const next = data.meta?.next_cursor;
          if (!next) break;
          if (next === cursor) throw new Error('Incomplete OpenAlex history. CHI results are retained.');
          cursor = next;
        } else if (++page > 100) throw new Error('A longer OpenAlex history needs an API key. CHI results are retained.');
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    warning = err.message.includes('CHI results are retained') ? err.message : `${err.message} CHI results are retained.`;
  }
  const graph = mergeOpenAlex(index, result.graph, works, confirmed);
  const paths = findPaths(graph, endpoints[0].id, endpoints[1].id, { maxStates: 100000 });
  // This is a bounded enrichment, not a claim to exhaust all publication records.
  return { ...result, graph, ...paths, limited: true, warning,
    coverage: { ...result.coverage, source: works.length ? 'CHI programs + OpenAlex' : 'CHI programs',
      label: works.length ? `${index.label} + OpenAlex` : index.label, openalex: { attempted: true, works: new Set(works.map((w) => w.id)).size, allYears: true, allVenues: true } } };
}
