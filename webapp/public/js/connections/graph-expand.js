/**
 * On-demand co-author expansion for the Connections path map (issue #182).
 * Neighbours come only from the existing CHI graph. Nothing is invented.
 */
import { PERSON_R, boundsOfPath, initials, tidyEdgeLabels } from './path-network.js';

export const EXPAND_LIMIT = 4;
export const LONG_PRESS_MS = 550;

const round1 = (v) => Math.round(v * 10) / 10;

function paperList(cell) {
  if (!cell) return [];
  const values = typeof cell.values === 'function' ? [...cell.values()] : (Array.isArray(cell) ? cell : []);
  return values.slice().sort((a, b) => (b.year || 0) - (a.year || 0) || String(a.title || '').localeCompare(String(b.title || '')));
}

/** Co-authors of personId who are in the graph but not already on the map. */
export function hiddenNeighbors(graph, personId, shownIds, { limit = EXPAND_LIMIT, offset = 0, excludeIds = [] } = {}) {
  const edges = graph?.edges?.get(personId);
  if (!edges) return [];
  const shown = shownIds instanceof Set ? shownIds : new Set(shownIds || []);
  const excluded = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
  const list = [];
  for (const [id, cell] of edges) {
    if (shown.has(id) || excluded.has(id) || id === personId) continue;
    const person = graph.people?.get(id);
    if (!person?.name) continue;
    const papers = paperList(cell);
    if (!papers.length) continue;
    list.push({ id, name: person.name, papers });
  }
  list.sort((a, b) => b.papers.length - a.papers.length || a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)));
  return list.slice(Math.max(0, offset), Math.max(0, offset) + limit);
}

/**
 * Add up to `limit` hidden neighbours of personId to a combined-paths network.
 * Existing people and links are kept. Returns { network, added }.
 */
export function expandNetwork(network, graph, personId, { limit = EXPAND_LIMIT, excludeIds = [] } = {}) {
  const people = [...(network?.people || [])];
  const links = [...(network?.links || [])];
  const shown = new Set(people.map((p) => p.id));
  const added = hiddenNeighbors(graph, personId, shown, { limit, excludeIds });
  for (const n of added) {
    people.push({ id: n.id, name: n.name, expanded: true, from: personId });
    links.push({ from: personId, to: n.id, papers: n.papers, expanded: true });
    shown.add(n.id);
  }
  return { network: { ...network, people, links }, added };
}

/**
 * Place newly added neighbours in a small fan under the anchor node.
 * Existing node positions stay put so the compact first view is stable.
 */
export function placeExpandedNodes(layout, network, anchorId) {
  const nodes = [...(layout?.nodes || [])];
  const edges = [...(layout?.edges || [])];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const anchor = byId.get(anchorId);
  if (!anchor) return { ...layout, nodes, edges, bounds: layout?.bounds };
  const newcomers = (network?.people || []).filter((p) => !byId.has(p.id) && p.from === anchorId);
  const n = newcomers.length;
  const radius = 88;
  const startAng = Math.PI * 0.2;
  const span = Math.PI * 0.6;
  newcomers.forEach((p, i) => {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const ang = startAng + span * t;
    const x = round1(anchor.x + Math.cos(ang) * radius);
    const y = round1(anchor.y + PERSON_R + 12 + Math.sin(ang) * radius);
    const node = {
      ...p,
      rank: (anchor.rank ?? 0) + 1,
      r: PERSON_R,
      short: initials(p.name),
      endpoint: false,
      expanded: true,
      x,
      y,
    };
    nodes.push(node);
    byId.set(p.id, node);
  });
  (network?.links || []).forEach((link) => {
    if (edges.some((e) => (e.from === link.from && e.to === link.to) || (e.from === link.to && e.to === link.from))) return;
    const a = byId.get(link.from);
    const b = byId.get(link.to);
    if (!a || !b) return;
    const mx = round1((a.x + b.x) / 2);
    const my = round1((a.y + b.y) / 2);
    edges.push({
      ...link,
      index: edges.length,
      a,
      b,
      mx,
      my,
      x: mx,
      y: my,
      d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`,
      expanded: true,
    });
  });
  const next = { ...layout, nodes, edges };
  tidyEdgeLabels(next);
  next.bounds = boundsOfPath(next);
  next.width = next.bounds.w;
  next.height = next.bounds.h;
  return next;
}

/**
 * Remove an expanded person from the map. Path people (not marked expanded)
 * cannot be removed. Co-authors they added that then have no remaining link
 * are removed too. Returns { ok, reason, removed, network }.
 */
export function shrinkNetwork(network, personId) {
  const people = [...(network?.people || [])];
  const links = [...(network?.links || [])];
  const target = people.find((p) => p.id === personId);
  if (!target) return { ok: false, reason: 'missing', removed: [], network };
  if (!target.expanded) return { ok: false, reason: 'path', removed: [], network };

  const toRemove = new Set([personId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of people) {
      if (toRemove.has(p.id) || !p.expanded) continue;
      const stay = [];
      for (const l of links) {
        const other = l.from === p.id ? l.to : l.to === p.id ? l.from : null;
        if (other && !toRemove.has(other)) stay.push(other);
      }
      if (!stay.length) {
        toRemove.add(p.id);
        changed = true;
      }
    }
  }
  return {
    ok: true,
    reason: '',
    removed: [...toRemove],
    network: {
      ...network,
      people: people.filter((p) => !toRemove.has(p.id)),
      links: links.filter((l) => !toRemove.has(l.from) && !toRemove.has(l.to)),
    },
  };
}

