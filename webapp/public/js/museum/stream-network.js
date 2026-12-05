export const STREAM_NETWORK_LIMIT = 40;
const EDGE_LIMIT = 60;

export function indexStreamAuthors(works) {
  const people = new Map();
  const papers = [];
  const seen = new Set();
  for (const work of works) {
    const key = work.url || `${work.year}:${work.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const names = new Map();
    for (const value of work.authorList || []) {
      const name = value.trim().replace(/\s+/g, ' ');
      if (name) names.set(name.toLowerCase(), name);
    }
    if (!names.size) continue;
    const paper = { work, authors: new Set(names.keys()) };
    papers.push(paper);
    for (const [id, name] of names) {
      if (!people.has(id)) people.set(id, { id, name, papers: [] });
      people.get(id).papers.push(paper);
    }
  }
  return { people, papers };
}

export function streamNetwork(index, center) {
  const anchor = index.people.get(center);
  // A focused network includes every direct coauthor in the supplied corpus, without the overview cap.
  if (anchor) {
    const ids = new Set([anchor.id]);
    for (const paper of anchor.papers) for (const id of paper.authors) ids.add(id);
    return {
      people: [...ids].map((id) => index.people.get(id)),
      edges: [...ids].filter((id) => id !== anchor.id).map((id) => ({ a: anchor.id, b: id })),
    };
  }
  const people = new Map();
  const edges = new Map();
  const visiblePapers = anchor ? anchor.papers : index.papers;
  const ranked = [...visiblePapers].sort((a, b) => b.work.year - a.work.year);
  function addEdge(a, b) {
    if (a === b) return;
    const key = JSON.stringify([a, b].sort());
    if (!edges.has(key)) edges.set(key, { a, b });
  }
  // Admit people in pairs so every visible person has at least one connection.
  for (const paper of ranked) {
    let first = anchor?.id;
    let firstIsNew = first != null && !people.has(first);
    for (const id of paper.authors) {
      if (!people.has(id) && people.size >= STREAM_NETWORK_LIMIT) continue;
      if (!first) {
        if (people.size === STREAM_NETWORK_LIMIT - 1 && !people.has(id)
          && ![...paper.authors].some((author) => people.has(author))) break;
        first = id;
        firstIsNew = !people.has(id);
        continue;
      }
      if (id === first) continue;
      const isNew = !people.has(id);
      if (!firstIsNew && !isNew) continue;
      if (firstIsNew && isNew && people.size >= STREAM_NETWORK_LIMIT - 1) continue;
      people.set(first, index.people.get(first));
      people.set(id, index.people.get(id));
      addEdge(first, id);
      firstIsNew = false;
    }
    if (people.size >= STREAM_NETWORK_LIMIT) break;
  }
  // Add other links between the visible people, without counting shared papers.
  for (const paper of anchor ? [] : visiblePapers) {
    if (edges.size >= EDGE_LIMIT) break;
    const ids = [...paper.authors].filter((id) => people.has(id));
    for (let i = 0; i < ids.length && edges.size < EDGE_LIMIT; i++) {
      for (let j = i + 1; j < ids.length && edges.size < EDGE_LIMIT; j++) addEdge(ids[i], ids[j]);
    }
  }
  return { people: [...people.values()], edges: [...edges.values()] };
}

export function sharedStreamWorks(index, { a, b }) {
  const first = index.people.get(a).papers;
  const second = index.people.get(b).papers;
  const [papers, other] = first.length <= second.length ? [first, b] : [second, a];
  return papers.filter((paper) => paper.authors.has(other)).map((paper) => paper.work);
}

/** One ring of direct coauthors: no intermediate cards on a spoke from the selected author. */
export function centeredNetwork(people, center) {
  const anchor = people.find((person) => person.id === center);
  if (!anchor) return { nodes: [], width: 360, height: 240 };
  const others = people.filter((person) => person.id !== center).sort((a, b) => a.name.localeCompare(b.name));
  let rx = Math.max(260, others.length * 23), ry = Math.max(150, others.length * 13);
  let nodes;
  for (;;) {
    nodes = [{ ...anchor, x: 0, y: 0 }, ...others.map((person, i) => {
      const angle = -Math.PI / 2 + i * Math.PI * 2 / others.length;
      return { ...person, x: Math.cos(angle) * rx, y: Math.sin(angle) * ry };
    })];
    // Verify both label separation and unobstructed spokes, including padding around each card.
    const blocked = nodes.some((a, i) => nodes.slice(i + 1).some((b) => Math.abs(a.x - b.x) < 148 && Math.abs(a.y - b.y) < 54))
      || nodes.slice(1).some((end) => nodes.slice(1).some((card) => card.id !== end.id && spokeHitsCard(end, card)));
    if (!blocked) break;
    rx *= 1.1; ry *= 1.1;
  }
  return { nodes, width: (rx + 88) * 2, height: (ry + 38) * 2 };
}

/** Segment from the center to `end` intersects another card's padded rectangle. */
export function spokeHitsCard(end, card) {
  let lo = 0, hi = 1;
  for (const [delta, middle, half] of [[end.x, card.x, 74], [end.y, card.y, 27]]) {
    if (Math.abs(delta) < 1e-9) { if (Math.abs(middle) > half) return false; continue; }
    const a = (middle - half) / delta, b = (middle + half) / delta;
    lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
    if (lo > hi) return false;
  }
  return true;
}
