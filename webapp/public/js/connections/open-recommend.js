/**
 * Breadth-first reach over the bundled CHI 2023–2026 co-author graph. Connections ("Who should I meet?", #273) runs
 * it once from you to find the shortest path to every kept person. (The open-search recommendations of #136 that
 * lived here went with the recommendation tiers in #271.)
 */
/** Shortest path (list of graph ids, including the start) from `fromId` to every reachable person. */
export function reachableByPath(graph, fromId, { maxLinks = 4 } = {}) {
  const paths = new Map();
  if (!fromId || !graph?.people?.has(fromId)) return paths;
  const queue = [[fromId]];
  paths.set(fromId, [fromId]);
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i];
    if (path.length - 1 >= maxLinks) continue;
    const next = [...(graph.edges.get(path.at(-1))?.keys() || [])].sort();
    for (const id of next) {
      if (paths.has(id)) continue;
      const hop = [...path, id];
      paths.set(id, hop);
      queue.push(hop);
    }
  }
  return paths;
}

/**
 * Links among several people (Saved authors → Add all, Yun 2026-12-03): the one who reaches the most of the others
 * through coauthors (then the fewest hops in all, then the order given) becomes the hub the paths are drawn from.
 * Returns { hub, reached, hops } or null with fewer than two people in the graph.
 */
export function linkHub(graph, ids, { maxLinks = 4 } = {}) {
  const people = [...new Set(ids || [])].filter((id) => graph?.people?.has(id));
  if (people.length < 2) return null;
  let best = null;
  people.forEach((id, order) => {
    const reach = reachableByPath(graph, id, { maxLinks });
    const others = people.filter((o) => o !== id && reach.has(o));
    const hops = others.reduce((n, o) => n + reach.get(o).length - 1, 0);
    if (!best || others.length > best.reached || (others.length === best.reached && hops < best.hops)) best = { hub: id, reached: others.length, hops, order };
  });
  return { hub: best.hub, reached: best.reached, hops: best.hops };
}
