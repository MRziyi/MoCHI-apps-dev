/** Local CHI program corpus. No remote publication service or API key. */
import { resolveAuthors, normalizeAffiliation, topOrgs } from '../community/author-identity.js';
import { normalize, createGraph, findPaths } from './graph.js';
import { setKeywordCorpus } from './edge-keywords.js';
let loading;
export function loadChiIndex() {
  if (!loading) loading = (async () => {
    if (!window.CHI26_STUDIO_DATA) await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('../../vendor/museum/data.js', import.meta.url).href;
      script.onload = () => { script.remove(); resolve(); };
      script.onerror = () => { script.remove(); reject(new Error('Couldn’t load the CHI programs. Connect once to download them, then retry.')); };
      document.head.appendChild(script);
    });
    return buildChiIndex(window.CHI26_STUDIO_DATA);
  })().catch((err) => { loading = null; throw err; });
  return loading;
}
export function buildChiIndex(data) {
  const identity = resolveAuthors(data.papers), graph = createGraph();
  data.papers.forEach((paper, index) => {
    const ids = identity.personAt[index];
    ids.forEach((id, i) => {
      if (!graph.people.has(id)) graph.people.set(id, { id, name: paper.authors[i], variants: new Set(), docs: new Set() });
      const person = graph.people.get(id); person.variants.add(paper.authors[i]); person.docs.add(index);
      if (!graph.edges.has(id)) graph.edges.set(id, new Map());
    });
    const evidence = { id: paper.id, title: paper.title, year: paper.year, venue: 'CHI', url: paper.url, source: 'CHI programs',
      session: paper.session || '', track: paper.track || '', keywords: Array.isArray(paper.keywords) ? paper.keywords.filter(Boolean) : [] };
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      if (ids[i] === ids[j]) continue;
      for (const [a, b] of [[ids[i], ids[j]], [ids[j], ids[i]]]) {
        if (!graph.edges.get(a).has(b)) graph.edges.get(a).set(b, new Map());
        graph.edges.get(a).get(b).set(paper.id, evidence);
      }
    }
  });
  const years = [...new Set(data.papers.map((p) => p.year))].sort((a,b) => a-b);
  const label = years.length ? `CHI ${years[0]}–${years.at(-1)}` : 'No paper corpus configured';
  setKeywordCorpus(data.papers);
  return { graph, identity, papers: data.papers, years, label };
}
/** Shortened names are suggestions only, never automatic identity merges. */
export function resolveChiPerson(index, person, items = []) {
  const target = normalize(person.name), parts = target.split(' ');
  const candidates = [...index.graph.people.values()].filter((p) => [...p.variants].some((name) => {
    const folded = normalize(name), words = folded.split(' ');
    return folded === target || (parts.length > 1 && words.length > 1 && parts[0] === words[0] && parts.at(-1) === words.at(-1));
  })).map((p) => ({ id: p.id, name: p.name,
    evidence: [...p.docs].slice(0, 2).map((i) => `${index.papers[i].title} (${index.papers[i].year})`).join(' · '),
    affiliation: topOrgs(index.identity, p.id, 2).map((o) => o.label).join(' · '),
  }));
  const affiliation = normalizeAffiliation(person.affiliation || '');
  const titles = new Set(items.map((it) => normalize(it.title)));
  const backed = candidates.filter((c) => {
    const p = index.graph.people.get(c.id);
    const exact = [...p.variants].some((n) => normalize(n) === target);
    if (!exact) return false;
    return [...p.docs].some((i) => titles.has(normalize(index.papers[i].title))) ||
      // An ORCID From (attachOrcidPerson) is in the graph but has no identity record: it has no orgs to match.
      (affiliation && Boolean(index.identity.persons.get(c.id)?.orgs?.has(affiliation)));
  });
  return backed.length === 1 ? { selected: backed[0], candidates: [] } : { candidates };
}
/**
 * Pick a real author from an already-built CHI index (2023–2026 programs).
 * Prefers people with several papers and co-authors so a Connections graph
 * is not empty. Never invents a name: the return value is always a record
 * already in the index, or null.
 */
export function pickRandomChiAuthor(index, { lastId = '', minPapers = 3, minCoauthors = 3, random = Math.random } = {}) {
  const people = index?.graph?.people;
  if (!people?.size) return null;
  const edges = index.graph.edges;
  const all = [...people.values()].filter((p) => p?.name);
  const scored = all.map((p) => ({
    id: p.id,
    name: p.name,
    papers: p.docs?.size || 0,
    coauthors: edges?.get(p.id)?.size || 0,
  }));
  const preferred = scored.filter((p) => p.papers >= minPapers && p.coauthors >= minCoauthors);
  const fallback = scored.filter((p) => p.papers >= 1 && p.coauthors >= 1);
  const pool = preferred.length ? preferred : (fallback.length ? fallback : scored);
  const choices = lastId && pool.length > 1 ? pool.filter((p) => p.id !== lastId) : pool;
  if (!choices.length) return null;
  const r = Number(random());
  const i = Math.min(choices.length - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * choices.length)));
  return choices[i];
}

export function connectChiPeople(index, from, to) {
  const result = findPaths(index.graph, from.id, to.id, { maxStates: 100000 });
  // Clone the person map: UI endpoint spelling must not mutate the shared corpus index.
  return { graph: { people: new Map(index.graph.people), edges: index.graph.edges }, ...result,
    warning: '', coverage: { source: 'CHI programs', years: index.years, label: index.label } };
}

/**
 * CHI authors whose name matches what is typed so far, for the suggestions under "Your name": every typed word starts
 * a word of the name (or of another spelling of it). Exact names first, then names that start with the text, then
 * names with each typed word as a whole word, then people with more papers. limit: Infinity counts them all. Each: { id, name, papers, affiliation }. Never invents a name.
 */
export function chiNameSuggestions(index, query, { limit = 6 } = {}) {
  const words = normalize(query).split(' ').filter(Boolean);
  const people = index?.graph?.people;
  if (!words.length || !people?.size || normalize(query).length < 2) return [];
  const full = words.join(' ');
  const hits = [];
  for (const p of people.values()) {
    if (!p?.name) continue;
    let best = -1;
    for (const v of p.variants || [p.name]) {
      const n = normalize(v), parts = n.split(' ');
      if (!words.every((w) => parts.some((part) => part.startsWith(w)))) continue;
      // Whole name, then the name's start, then every typed word a whole word of the name ("chen" → Wei Chen before Chengbo).
      best = Math.max(best, n === full ? 3 : words.every((w) => parts.includes(w)) ? 2 : n.startsWith(full) ? 1 : 0);
    }
    if (best >= 0) hits.push({ p, best });
  }
  return hits
    .sort((a, b) => b.best - a.best || (b.p.docs?.size || 0) - (a.p.docs?.size || 0) || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map(({ p }) => ({ id: p.id, name: p.name, papers: p.docs?.size || 0, affiliation: topOrgs(index.identity, p.id, 1)[0]?.label || '' }));
}
