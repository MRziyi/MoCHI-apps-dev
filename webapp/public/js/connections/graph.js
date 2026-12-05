/** Paper-backed co-authorship. IDs, never names, define identity. */
export const normalize = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const authorId = (id) => String(id || '').replace(/^https?:\/\/openalex.org\//, '');
export function eligibleProgram(model) {
  return !model.fallbackFrom && ['chi2027', 'sandbox'].includes(model.edition?.id);
}
export function searchPeopleByName(people, query, { limit = 12 } = {}) {
  if (!normalize(query) || !people) return [];
  const words = normalize(query).split(' ');
  const list = Array.isArray(people) ? people : [...people];
  return list.filter((p) => p?.name && words.every((w) => normalize(p.name).includes(w)))
    .sort((a, b) => Number(normalize(b.name) === normalize(query)) - Number(normalize(a.name) === normalize(query)) || a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)))
    .slice(0, limit);
}
export function searchAttendees(model, query) {
  if (!eligibleProgram(model) || !normalize(query)) return [];
  return searchPeopleByName(model.people, query);
}
export function createGraph() { return { people: new Map(), edges: new Map() }; }
export function addWorks(graph, works, owner) {
  for (const w of works) {
    if (!w.id) continue;
    const authors = (w.authorships || []).filter((a) => /^A\d+$/.test(authorId(a.author?.id)));
    if (!authors.some((a) => authorId(a.author.id) === owner)) continue;
    for (const a of authors) {
      const id = authorId(a.author.id);
      graph.people.set(id, { id, name: a.author.display_name || a.raw_author_name || id });
      if (!graph.edges.has(id)) graph.edges.set(id, new Map());
    }
    const paper = { id: w.id, title: w.title || w.display_name || 'Untitled paper', year: w.publication_year,
      venue: w.primary_location?.source?.display_name || '', url: w.doi || w.id };
    if (w.session) paper.session = w.session;
    if (w.track) paper.track = w.track;
    const kws = w.keywords || w.kw;
    if (Array.isArray(kws) && kws.length) paper.keywords = kws;
    if (Array.isArray(w.concepts) && w.concepts.length) paper.concepts = w.concepts;
    // A star around the retrieved author avoids quadratic expansion for consortium papers.
    for (const a of authors) {
      const id = authorId(a.author.id);
      if (id === owner) continue;
      for (const [x, y] of [[owner, id], [id, owner]]) {
        if (!graph.edges.get(x).has(y)) graph.edges.get(x).set(y, new Map());
        graph.edges.get(x).get(y).set(w.id, paper);
      }
    }
  }
}
export function sharedPapers(graph, a, b) {
  return [...(graph.edges.get(a)?.get(b)?.values() || [])].sort((x, y) => (y.year || 0) - (x.year || 0) || x.title.localeCompare(y.title));
}
/** Bounded breadth-first enumeration of simple paths, shortest first. */
export function findPaths(graph, from, to, { maxLinks = 4, maxStates = 20000, count = 3 } = {}) {
  if (from === to) return { paths: [], limited: false };
  const queue = [[from]], paths = [];
  let index = 0, limited = false;
  while (index < queue.length && paths.length < count * 10) {
    if (index >= maxStates) { limited = true; break; }
    const path = queue[index++], last = path.at(-1);
    if (last === to) { paths.push(path); continue; }
    if (path.length > maxLinks) { if (graph.edges.get(last)?.size) limited = true; continue; }
    const next = [...(graph.edges.get(last)?.keys() || [])].sort();
    for (const id of next) if (!path.includes(id)) {
      if (queue.length >= maxStates) { limited = true; break; }
      queue.push([...path, id]);
    }
  }
  // Among equally short paths, favour intermediaries not already represented.
  const selected = [], used = new Set();
  while (paths.length && selected.length < count) {
    paths.sort((a, b) => a.length - b.length ||
      a.slice(1, -1).filter((id) => used.has(id)).length - b.slice(1, -1).filter((id) => used.has(id)).length ||
      a.join('/').localeCompare(b.join('/')));
    const next = paths.shift(); selected.push(next);
    next.slice(1, -1).forEach((id) => used.add(id));
  }
  return { paths: selected, limited };
}
export function exportPath(graph, path, endpoints) {
  return { format: 'mochi.connections.v1', endpoints, people: path.map((id) => graph.people.get(id)),
    links: path.slice(1).map((id, i) => ({ from: path[i], to: id, papers: sharedPapers(graph, path[i], id) })) };
}

/** Standalone image with the selected path, paper evidence and machine-readable metadata. */
export function mapSvg(data) {
  const xml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const wrap = (s, length = 66) => {
    const lines = []; let line = '';
    for (const word of String(s).split(/\s+/)) {
      if ((line + ' ' + word).length > length && line) { lines.push(line); line = ''; }
      // Long unbroken titles/identifiers must not run beyond the exported image.
      for (let i = 0; i < word.length; i += length) {
        const part = word.slice(i, i + length);
        if (i) { lines.push(line); line = ''; }
        line += (line ? ' ' : '') + part;
      }
    }
    if (line) lines.push(line); return lines;
  };
  let y = 80;
  const nodes = [];
  const line = (text, bold = false) => {
    for (const row of wrap(text)) { nodes.push(`<text x="36" y="${y}" font-size="16"${bold ? ' font-weight="700"' : ''}>${xml(row)}</text>`); y += 25; }
  };
  line('Connections', true); y += 16;
  if (data.paths) {
    const layout = layoutCombined(data);
    const scale = Math.min(1, 648 / layout.width);
    const offset = (720 - layout.width * scale) / 2;
    nodes.push(`<g transform="translate(${offset},${y}) scale(${scale})">`);
    for (const edge of layout.edges) nodes.push(`<path d="${edge.d}" fill="none" stroke="#6b7c93" stroke-width="2"/><rect x="${edge.x - 38}" y="${edge.y - 20}" width="76" height="40" rx="20" fill="#fff" stroke="#6b7c93"/><text x="${edge.x}" y="${edge.y + 5}" text-anchor="middle" font-size="14">${edge.papers.length} ${edge.papers.length === 1 ? 'paper' : 'papers'}</text>`);
    for (const person of layout.nodes) {
      nodes.push(`<rect x="${person.x - 25}" y="${person.y}" width="50" height="50" rx="${person.endpoint ? 16 : 25}" fill="#fff" stroke="${person.endpoint ? '#b34200' : '#6b7c93'}" stroke-width="2"/>`);
      const initials = person.name.split(/\s+/).map((s) => [...s][0]).slice(0, 2).join('');
      nodes.push(`<text x="${person.x}" y="${person.y + 31}" text-anchor="middle" font-size="16">${xml(initials)}</text>`);
      wrap(person.name, 14).forEach((row, i) => nodes.push(`<text x="${person.x}" y="${person.y + 70 + i * 18}" text-anchor="middle" font-size="14">${xml(row)}</text>`));
    }
    nodes.push('</g>'); y += layout.height * scale + 24;
    for (const link of data.links) {
      line(`${data.people.find((p) => p.id === link.from).name} + ${data.people.find((p) => p.id === link.to).name}`, true);
      for (const paper of link.papers) { line(paper.title); line([paper.venue, paper.year].filter(Boolean).join(' · ')); y += 8; }
      y += 16;
    }
  } else data.people.forEach((p, i) => {
    line(p.name, true);
    if (data.links[i]) {
      nodes.push(`<path d="M44 ${y}v24" stroke="#b34200" stroke-width="3"/>`); y += 48;
      for (const paper of data.links[i].papers) {
        line(paper.title); line([paper.venue, paper.year].filter(Boolean).join(' · ')); y += 8;
      }
      nodes.push(`<path d="M44 ${y}v24" stroke="#b34200" stroke-width="3"/>`); y += 48;
    }
  });
  line(`${data.coverage?.label || data.coverage?.source || 'Publication records'} · source coverage may be incomplete`);
  if (data.coverage?.limited) line('Limited search; other paths may exist.');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="${y + 32}" viewBox="0 0 720 ${y + 32}" role="img" aria-labelledby="title"><title id="title">Connections: ${xml(data.people.map((p) => p.name).join(' → '))}</title><metadata>${xml(JSON.stringify(data))}</metadata><rect width="100%" height="100%" fill="#fff"/><g font-family="system-ui, sans-serif" fill="#13294b">${nodes.join('')}</g></svg>`;
}

/** Union the displayed paths: every author and undirected collaboration appears once. */
export function combinedPaths(graph, paths, endpoints = []) {
  const people = new Map(), links = new Map();
  for (const path of paths) path.forEach((id, i) => {
    people.set(id, { id, name: graph.people.get(id).name });
    if (!i) return;
    const from = path[i - 1], key = [from, id].sort().join('/');
    if (!links.has(key)) links.set(key, { from, to: id, papers: sharedPapers(graph, from, id) });
  });
  return { format: 'mochi.connections.v2', endpoints, paths, people: [...people.values()], links: [...links.values()] };
}

/** Stable layered layout, with separate paper buttons on every edge. */
export function layoutCombined(data) {
  // Like layoutPathNetwork: every path's first person on the top row and last on the bottom row, so "Show all" with
  // several saved pairs exports too (Codex P2). People on no path (added co-authors) are left out of the export.
  const paths = data.paths;
  const starts = new Set(paths.map((p) => p[0]));
  const ends = new Set(paths.map((p) => p.at(-1)).filter((id) => !starts.has(id)));
  const rank = new Map([...starts].map((id) => [id, 0]));
  for (const path of paths) path.slice(1, -1).forEach((id, i) => { if (!starts.has(id) && !ends.has(id)) rank.set(id, Math.max(rank.get(id) || 0, i + 1)); });
  const last = Math.max(0, ...rank.values()) + 1;
  for (const id of ends) rank.set(id, last);
  const rows = Array.from({ length: last + 1 }, () => []);
  for (const p of data.people) if (rank.has(p.id)) rows[rank.get(p.id)].push(p);
  const hasLongEdge = data.links.some((e) => Math.abs(rank.get(e.from) - rank.get(e.to)) > 1);
  const gutter = hasLongEdge ? 90 : 0;
  const contentWidth = Math.max(340, ...rows.map((r) => r.length * 112));
  const width = contentWidth + gutter;
  const nodes = rows.flatMap((row, r) => row.map((p, i) => ({ ...p, rank: r, x: gutter + contentWidth * (i + .5) / row.length, y: 20 + r * 240, endpoint: starts.has(p.id) || ends.has(p.id) })));
  const byId = new Map(nodes.map((p) => [p.id, p]));
  const edges = data.links.filter((link) => byId.has(link.from) && byId.has(link.to)).map((link, i) => {
    let a = byId.get(link.from), b = byId.get(link.to);
    if (a.rank > b.rank) [a, b] = [b, a];
    return { ...link, index: i, a, b, band: a.rank, x: (a.x + b.x) / 2, y: a.y + 166 };
  });
  // Separate labels even when multiple paths share the same starting author.
  for (const r of rows.keys()) {
    const band = edges.filter((e) => e.band === r).sort((a, b) => a.x - b.x || a.index - b.index);
    band.forEach((e, i) => {
      e.x = gutter + contentWidth * (i + .5) / band.length;
      const endY = e.b.rank === e.a.rank ? e.b.y + 112 : e.b.y;
      const startY = e.a.y + 112;
      // Curves pass through the paper button, making its relationship explicit.
      if (e.b.rank - e.a.rank > 1) {
        const rail = 20 + (e.index % 3) * 18;
        e.d = `M ${e.a.x} ${startY} C ${e.a.x} ${e.y}, ${e.x} ${startY}, ${e.x} ${e.y} C ${e.x} ${e.y + 35}, ${rail} ${e.y}, ${rail} ${e.y + 35} L ${rail} ${endY - 35} Q ${rail} ${endY - 18}, ${e.b.x} ${endY - 18} L ${e.b.x} ${endY}`;
        return;
      }
      e.d = `M ${e.a.x} ${startY} C ${e.a.x} ${e.y}, ${e.x} ${startY}, ${e.x} ${e.y} S ${e.b.x} ${e.y}, ${e.b.x} ${endY}`;
    });
  }
  return { width, height: 150 + last * 240, nodes, edges };
}

/* ── Paths from you to the people you kept (#273) ── */
const pathKeyOf = (p) => p.join('\u0001');
/**
 * The shortest path to each kept person, from ONE breadth-first search from you (`reach`: reachableByPath's map,
 * id → path). paths: id → [path]; unlinked: kept people with no path within the search's links, in kept order.
 */
export function shortestToEach(reach, targetIds) {
  const paths = new Map(), unlinked = [];
  for (const id of targetIds || []) {
    const p = reach?.get?.(id);
    if (p && p.length > 1) paths.set(id, [p]); else unlinked.push(id);
  }
  return { paths, unlinked };
}
/** True when some kept person has fewer than `cap` paths shown and a candidate not shown yet. */
export function hasMorePaths(shown, candidates, { cap = 3 } = {}) {
  for (const [id, list] of shown || []) {
    if (list.length >= cap) continue;
    const have = new Set(list.map(pathKeyOf));
    if ((candidates?.get(id) || []).some((p) => !have.has(pathKeyOf(p)))) return true;
  }
  return false;
}
/**
 * More paths: the next candidate path (findPaths order, shortest first) per kept person that is not shown yet,
 * up to `cap` paths each. Returns the new map (input untouched), how many were added, and whether more remain.
 */
export function addNextPaths(shown, candidates, { cap = 3 } = {}) {
  const next = new Map();
  let added = 0;
  for (const [id, list] of shown || []) {
    const have = new Set(list.map(pathKeyOf));
    const pick = list.length < cap ? (candidates?.get(id) || []).find((p) => !have.has(pathKeyOf(p))) : null;
    next.set(id, pick ? [...list, pick] : [...list]);
    if (pick) added += 1;
  }
  return { shown: next, added, more: hasMorePaths(next, candidates, { cap }) };
}
/** Every shown path, kept person by kept person (`order`), so path numbers follow the kept people. */
export function flattenPaths(shown, order) {
  return (order || []).flatMap((id) => shown?.get(id) || []);
}
