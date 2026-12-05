/**
 * Co-author path drawing in the earlier Community network style.
 *
 * Based on the Community “My community” / “Recommended Pairs” map:
 *   8fa21bf (Refs #85) — SVG network, initials in circles, viewBox fits the phone width
 *   8d8b53e — Fit, zoom (−/+), pinch, drag to pan; taps still reach the nodes
 *   Node drag — one finger on a person moves them; empty-space drag still pans
 *
 * Connections paths stay a layered from→to graph (not the hub-and-spoke around Me),
 * but they use the same compact SVG, bounds/viewBox fit, and zoom helpers so the
 * whole tree stays inside a ~360px phone width at zoom 1.
 */
import { initials as communityInitials, zoomBox, clampBox, MAX_ZOOM } from '../community/community-network.js';
import { formatEdgeBadge, titleLead, TITLE_MAX_CHARS } from './edge-keywords.js';
import { dedupePapers } from '../core/saved-sessions.js';
import { icon } from './cn-icons.js';
export { formatEdgeBadge, titleLead, TITLE_MAX_CHARS };

export { zoomBox, clampBox, MAX_ZOOM };
export const PATH_VIEW_W = 360;
export const PERSON_R = 19;
export const PAPER_R = 13;
export const PAPER_GAP = 6;
export const MIN_GAP = 52;
/** Vertical spacing between people in one column of a left-to-right map (circle, name label, breathing room). */
export const ACROSS_GAP = 78;
export const RANK_GAP = 110;
export const PAD = 28;
export const PAN_SLACK = 0.35;
export const NODE_DRAG_SLOP = 8;
export const NODE_NUDGE = 16;

export const initials = (name) => communityInitials(name);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round1 = (v) => Math.round(v * 10) / 10;
const safeUrl = (s) => { try { const u = new URL(s); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };

/** Title as a link when a publication URL exists; otherwise plain text. */
export function paperTitleHtml(paper) {
  const title = paper?.title || 'Untitled paper';
  const href = safeUrl(paper?.url || paper?.doi);
  const item = paper?.itemHref;
  const url = item || href;
  if (url) {
    const extra = item ? '' : ' target="_blank" rel="noopener"';
    return `<a class="cn-paper-title" href="${esc(url)}"${extra}>${esc(title)}</a>`;
  }
  return `<span class="cn-paper-title">${esc(title)}</span>`;
}

/**
 * Unique papers on the displayed path that this person is a party to. Never invented.
 * One entry per paper (#247): a CHI programme record and its OpenAlex or preprint record count once.
 */
export function papersForPerson(data, personId) {
  const all = [];
  for (const link of data?.links || []) {
    if (link.from !== personId && link.to !== personId) continue;
    for (const paper of link.papers || []) if (paper && (paper.id || paper.url || paper.title)) all.push(paper);
  }
  return dedupePapers(all);
}

function wrapRows(rows, avail) {
  const maxFit = Math.max(1, Math.floor(avail / MIN_GAP) + 1);
  const out = [];
  for (const row of rows) {
    if (row.length <= maxFit) out.push(row);
    else {
      for (let i = 0; i < row.length; i += maxFit) out.push(row.slice(i, i + maxFit));
    }
  }
  return out;
}

/**
 * Layered path layout in SVG user units, packed to `width` (default 360).
 * Long ranks wrap onto extra rows so zoom 1 stays readable on a phone.
 */

const PILL_CHAR_W = 8.2;
const PILL_PAD_X = 12;
const KEYWORD_PILL_H = 30;
const HIT_R = 22;

/** Visible pill box in user units (circle, or a wider label when keywords are shown). */
export function pillSizeForLabel(text, { compact = false, r = PAPER_R } = {}) {
  if (compact || !text || String(text).length <= 2) return { w: 2 * r, h: 2 * r };
  const w = Math.ceil(String(text).length * PILL_CHAR_W + 2 * PILL_PAD_X);
  return { w: Math.max(2 * r, w), h: Math.max(2 * r, KEYWORD_PILL_H) };
}

export function paperPillBox(edge, r = PAPER_R) {
  const w = edge.pillW ?? (2 * r);
  const h = edge.pillH ?? (2 * r);
  return { x: edge.x - w / 2, y: edge.y - h / 2, w, h };
}

export function boxesOverlap(a, b, gap = 0) {
  return a.x + a.w + gap > b.x && b.x + b.w + gap > a.x && a.y + a.h + gap > b.y && b.y + b.h + gap > a.y;
}

export function paperPillsOverlap(edges, r = PAPER_R, gap = 0) {
  const boxes = (edges || []).map((e) => paperPillBox(e, r));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxesOverlap(boxes[i], boxes[j], gap)) return true;
    }
  }
  return false;
}

function pushBoxes(a, b, boxA, boxB, gap) {
  const overlapX = Math.min(boxA.x + boxA.w, boxB.x + boxB.w) - Math.max(boxA.x, boxB.x) + gap;
  const overlapY = Math.min(boxA.y + boxA.h, boxB.y + boxB.h) - Math.max(boxA.y, boxB.y) + gap;
  if (overlapX <= 0 || overlapY <= 0) return false;
  const mxA = a.mx ?? a.x, mxB = b.mx ?? b.x;
  const myA = a.my ?? a.y, myB = b.my ?? b.y;
  let dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) < 0.01) {
    dx = mxB >= mxA ? 1 : -1;
    dy = 0;
  }
  // Prefer sliding along x when the edges have different midpoints, so two
  // pills at a merge stay on their own branches instead of stacking in the middle.
  const preferX = Math.abs(mxB - mxA) >= Math.abs(myB - myA) - 2;
  if (preferX || overlapX <= overlapY) {
    const dir = dx >= 0 ? 1 : -1;
    const push = overlapX / 2;
    a.x = round1(a.x - dir * push);
    b.x = round1(b.x + dir * push);
  } else {
    const dir = dy >= 0 ? 1 : -1;
    const push = overlapY / 2 * 0.8;
    a.y = round1(a.y - dir * push);
    b.y = round1(b.y + dir * push);
  }
  return true;
}

/**
 * Edge line from person a to person b that runs through the badge centre (x, y), so a badge
 * nudged off the midpoint still sits on its own line. Vertical tangents at the badge for
 * row-to-row edges, horizontal for same-row edges, straight segments for expanded edges.
 */
export function edgePathThrough(a, b, x, y, { expanded = false } = {}) {
  if (expanded) return `M ${a.x} ${a.y} L ${x} ${y} L ${b.x} ${b.y}`;
  if (isAcross(a, b)) return edgePathAcross(a, b, x, y);
  if (Math.abs(a.y - b.y) < 8) {
    const [l, r] = a.x <= b.x ? [a, b] : [b, a];
    if (Math.abs(a.y - b.y) < 0.5 && Math.abs(y - a.y) < 0.5) return `M ${a.x} ${a.y} H ${b.x}`;
    const c1 = round1((l.x + x) / 2), c2 = round1((x + r.x) / 2);
    return `M ${l.x} ${l.y} C ${c1} ${l.y}, ${c1} ${y}, ${x} ${y} C ${c2} ${y}, ${c2} ${r.y}, ${r.x} ${r.y}`;
  }
  const [lo, hi] = a.y <= b.y ? [a, b] : [b, a];
  const startY = round1(lo.y + PERSON_R + 4);
  const endY = round1(hi.y - PERSON_R - 4);
  return `M ${lo.x} ${startY} C ${lo.x} ${y}, ${x} ${startY}, ${x} ${y} C ${x} ${endY}, ${hi.x} ${y}, ${hi.x} ${endY}`;
}

/** Left-to-right maps ("Add all": how saved authors link, Yun 2026-12-03) mark their people with flow 'across'. */
function isAcross(a, b) {
  return a?.flow === 'across' || b?.flow === 'across';
}

/** edgePathThrough turned on its side: lines leave a person's right side and enter the next one's left side. */
function edgePathAcross(a, b, x, y) {
  if (Math.abs(a.x - b.x) < 8) {
    const [t, u] = a.y <= b.y ? [a, b] : [b, a];
    if (Math.abs(a.x - b.x) < 0.5 && Math.abs(x - a.x) < 0.5) return `M ${a.x} ${a.y} V ${b.y}`;
    const c1 = round1((t.y + y) / 2), c2 = round1((y + u.y) / 2);
    return `M ${t.x} ${t.y} C ${t.x} ${c1}, ${x} ${c1}, ${x} ${y} C ${x} ${c2}, ${u.x} ${c2}, ${u.x} ${u.y}`;
  }
  const [l, r] = a.x <= b.x ? [a, b] : [b, a];
  const startX = round1(l.x + PERSON_R + 4);
  const endX = round1(r.x - PERSON_R - 4);
  return `M ${startX} ${l.y} C ${x} ${l.y}, ${startX} ${y}, ${x} ${y} C ${endX} ${y}, ${x} ${r.y}, ${endX} ${r.y}`;
}

/** Badge centre for a left-to-right edge: halfway between the two circles' facing sides. */
function acrossMidpoint(a, b) {
  const [l, r] = a.x <= b.x ? [a, b] : [b, a];
  const sameCol = Math.abs(a.x - b.x) < 8;
  return {
    mx: sameCol ? round1((a.x + b.x) / 2) : round1((l.x + PERSON_R + 4 + r.x - PERSON_R - 4) / 2),
    my: round1((a.y + b.y) / 2),
  };
}

/** Rebuild each edge's line through its (possibly nudged) badge. */
function threadEdges(edges) {
  for (const e of edges || []) {
    if (e?.a && e?.b && Number.isFinite(e.x) && Number.isFinite(e.y)) e.d = edgePathThrough(e.a, e.b, e.x, e.y, { expanded: !!e.expanded });
  }
  return edges;
}

/** Nudge pills that would collide so each stays near its own edge midpoint. */
export function separatePills(edges, { r = PAPER_R, gap = PAPER_GAP } = {}) {
  const items = edges || [];
  if (items.some((e) => (e.pillW || 0) > 2 * r + 1) && gap <= PAPER_GAP) gap = PAPER_GAP + 4;
  for (let iter = 0; iter < 16; iter++) {
    let moved = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (pushBoxes(a, b, paperPillBox(a, r), paperPillBox(b, r), gap)) moved = true;
      }
    }
    if (!moved) break;
  }
  return threadEdges(items);
}

function nodeBox(p) {
  return { x: p.x - PERSON_R, y: p.y - PERSON_R, w: 2 * PERSON_R, h: 2 * PERSON_R };
}

/** Keep paper pills from sitting on top of person circles. */
export function separatePillsFromNodes(edges, nodes, { r = PAPER_R, gap = PAPER_GAP } = {}) {
  const items = edges || [];
  const people = nodes || [];
  for (let iter = 0; iter < 12; iter++) {
    let moved = false;
    for (const e of items) {
      for (const n of people) {
        const a = paperPillBox(e, r), b = nodeBox(n);
        if (!boxesOverlap(a, b, gap)) continue;
        const dx = e.x - n.x, dy = e.y - n.y;
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + gap;
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + gap;
        if (overlapX <= overlapY) e.x = round1(e.x + (dx >= 0 ? overlapX : -overlapX) * 0.7);
        else e.y = round1(e.y + (dy >= 0 ? overlapY : -overlapY) * 0.7);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return threadEdges(items);
}

function decorateEdgeLabels(link, { titles = true } = {}) {
  const papers = [...(link.papers || [])].filter(Boolean)
    .sort((a, b) => (b.year || 0) - (a.year || 0) || String(a.title || '').localeCompare(String(b.title || '')));
  const lead = titles ? titleLead(papers) : '';
  const n = papers.length;
  const badge = formatEdgeBadge(n, lead ? [lead] : [], { maxChars: TITLE_MAX_CHARS });
  const compact = !badge.keywordText;
  const size = pillSizeForLabel(badge.text, { compact });
  return { ...link, papers, titleLead: lead, keywordText: badge.keywordText, badgeText: badge.text, badgeAria: badge.ariaExtra, pillW: size.w, pillH: size.h };
}

function hideCrowdedKeywords(edges) {
  let changed = false;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (!boxesOverlap(paperPillBox(edges[i]), paperPillBox(edges[j]), 0)) continue;
      for (const e of [edges[i], edges[j]]) {
        if (!e.keywordText) continue;
        e.keywordText = '';
        const badge = formatEdgeBadge((e.papers || []).length, []);
        e.badgeText = badge.text;
        const size = pillSizeForLabel(badge.text, { compact: true });
        e.pillW = size.w;
        e.pillH = size.h;
        changed = true;
      }
    }
  }
  return changed;
}

/** After expansions, drop title pills that overlap other pills or people, then nudge the rest. */
export function tidyEdgeLabels(layout) {
  const edges = layout?.edges || [];
  const nodes = layout?.nodes || [];
  hideCrowdedKeywords(edges);
  for (const e of edges) {
    if (!e.keywordText || e.expanded) continue;
    const box = paperPillBox(e);
    if (!(nodes || []).some((n) => boxesOverlap(box, nodeBox(n), 2))) continue;
    e.keywordText = '';
    const badge = formatEdgeBadge((e.papers || []).length, []);
    e.badgeText = badge.text;
    const size = pillSizeForLabel(badge.text, { compact: true });
    e.pillW = size.w;
    e.pillH = size.h;
  }
  separatePills(edges);
  separatePillsFromNodes(edges, nodes);
  return layout;
}


/** Lines that cross, with each person at x = (place in row + 0.5) / row size. Lines sharing a person never count. */
export function countCrossings(rows, links) {
  const at = new Map();
  rows.forEach((row, r) => row.forEach((p, i) => at.set(p.id, { r, x: (i + 0.5) / row.length })));
  const segs = [];
  for (const l of links || []) {
    let a = at.get(l.from), b = at.get(l.to);
    if (!a || !b || a.r === b.r) continue;
    if (a.r > b.r) [a, b] = [b, a];
    segs.push({ ids: [l.from, l.to], a, b });
  }
  const xAt = (s, r) => s.a.x + (s.b.x - s.a.x) * ((r - s.a.r) / (s.b.r - s.a.r));
  let n = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i], t = segs[j];
      if (s.ids.some((id) => t.ids.includes(id))) continue;
      const lo = Math.max(s.a.r, t.a.r), hi = Math.min(s.b.r, t.b.r);
      if (lo >= hi) continue;
      const d0 = xAt(s, lo) - xAt(t, lo), d1 = xAt(s, hi) - xAt(t, hi);
      if (d0 * d1 < 0) n++;
    }
  }
  return n;
}

/**
 * Order each row so the lines between rows cross as little as possible (Yun 2026-12-03): sweep down and up, each
 * person placed at the average position of the people it links to in the rows already placed (a person with no such
 * link keeps its place), and keep the order with the fewest crossings. Rows are changed in place.
 */
export function orderRowsToAvoidCrossings(rows, links, { sweeps = 12 } = {}) {
  const rankOf = new Map();
  rows.forEach((row, r) => row.forEach((p) => rankOf.set(p.id, r)));
  const near = new Map();
  for (const l of links || []) {
    if (!rankOf.has(l.from) || !rankOf.has(l.to) || l.from === l.to) continue;
    for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) {
      if (!near.has(a)) near.set(a, new Set());
      near.get(a).add(b);
    }
  }
  const xOf = () => {
    const m = new Map();
    rows.forEach((row) => row.forEach((p, i) => m.set(p.id, (i + 0.5) / row.length)));
    return m;
  };
  let best = rows.map((row) => [...row]);
  let bestN = countCrossings(rows, links);
  for (let k = 0; k < sweeps && bestN > 0; k++) {
    const down = k % 2 === 0;
    const order = rows.map((_, r) => r);
    if (!down) order.reverse();
    for (const r of order) {
      const x = xOf();
      const key = new Map(rows[r].map((p) => {
        const xs = [...(near.get(p.id) || [])].filter((id) => (down ? rankOf.get(id) < r : rankOf.get(id) > r)).map((id) => x.get(id));
        return [p.id, xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : x.get(p.id)];
      }));
      rows[r].sort((a, b) => key.get(a.id) - key.get(b.id));
    }
    const n = countCrossings(rows, links);
    if (n < bestN) { bestN = n; best = rows.map((row) => [...row]); }
  }
  best.forEach((row, r) => { rows[r].splice(0, rows[r].length, ...row); });
  return bestN;
}

export function layoutPathNetwork(data, { width = PATH_VIEW_W, across = false, titles = true } = {}) {
  const paths = data?.paths || [];
  if (!paths.length) return { width, height: RANK_GAP, nodes: [], edges: [], bounds: { x: 0, y: 0, w: width, h: RANK_GAP } };
  const prepared = (data.links || []).map((link) => decorateEdgeLabels(link, { titles: titles && !link.expanded }));
  const rowGap = prepared.some((l) => l.keywordText) ? RANK_GAP + 22 : RANK_GAP;
  const start = paths[0][0];
  const end = paths[0].at(-1);
  // Every path's first person sits on the top row and its last on the bottom row, so several saved pairs can share
  // one map ("Show all", Yun 2026-12-02). With one pair this is the same layout as before.
  const starts = new Set(paths.map((p) => p[0]));
  const ends = new Set(paths.map((p) => p.at(-1)).filter((id) => !starts.has(id)));
  const rank = new Map([...starts].map((id) => [id, 0]));
  for (const path of paths) path.slice(1, -1).forEach((id, i) => { if (!starts.has(id) && !ends.has(id)) rank.set(id, Math.max(rank.get(id) || 0, i + 1)); });
  const last = Math.max(0, ...rank.values()) + 1;
  for (const id of ends) rank.set(id, last);
  const rows = Array.from({ length: last + 1 }, () => []);
  for (const p of data.people) {
    const r = rank.get(p.id);
    if (r == null) continue;
    rows[r].push(p);
  }
  orderRowsToAvoidCrossings(rows, [...(data.links || []), ...(data.broken || [])]);
  const avail = Math.max(MIN_GAP, width - 2 * PAD);
  // across: ranks become columns, left to right, each column's people stacked top to bottom (no wrapping).
  const colGap = Math.max(RANK_GAP + 40, ...prepared.map((l) => (l.pillW || 0) + 2 * PERSON_R + 36));
  const tallest = Math.max(1, ...rows.map((row) => row.length));
  const packed = across ? rows.filter((r) => r.length) : wrapRows(rows.filter((r) => r.length), avail);
  const nodes = across ? packed.flatMap((col, c) => col.map((p, i) => ({
    ...p,
    rank: c,
    r: PERSON_R,
    flow: 'across',
    short: initials(p.name),
    endpoint: starts.has(p.id) || ends.has(p.id),
    x: round1(PAD + PERSON_R + c * colGap),
    y: round1(PAD + PERSON_R + ACROSS_GAP * (i + 0.5 + (tallest - col.length) / 2)),
  }))) : packed.flatMap((row, r) => {
    const n = row.length;
    return row.map((p, i) => ({
      ...p,
      rank: r,
      r: PERSON_R,
      short: initials(p.name),
      endpoint: starts.has(p.id) || ends.has(p.id),
      x: round1(PAD + avail * ((i + 0.5) / n)),
      y: round1(PAD + PERSON_R + r * rowGap),
    }));
  });
  const byId = new Map(nodes.map((p) => [p.id, p]));
  const edges = prepared.map((link, i) => {
    let a = byId.get(link.from);
    let b = byId.get(link.to);
    if (!a || !b) return null;
    if (a.rank > b.rank) [a, b] = [b, a];
    if (across) {
      const { mx, my } = acrossMidpoint(a, b);
      return { ...link, index: i, a, b, mx, my, x: mx, y: my, d: edgePathThrough(a, b, mx, my) };
    }
    const startY = a.y + PERSON_R + 4;
    const endY = b.y - PERSON_R - 4;
    const mx = round1((a.x + b.x) / 2);
    const my = round1(a.rank === b.rank ? a.y : (startY + endY) / 2);
    const d = edgePathThrough(a, b, mx, my);
    return { ...link, index: i, a, b, mx, my, x: mx, y: my, d };
  }).filter(Boolean);
  separatePills(edges);
  separatePillsFromNodes(edges, nodes);
  if (hideCrowdedKeywords(edges)) {
    separatePills(edges);
    separatePillsFromNodes(edges, nodes);
  }
  const bounds = boundsOfPath({ nodes, edges, width });
  const broken = brokenLinks(data.broken, byId);
  return { width: bounds.w, height: bounds.h, nodes, edges, bounds, start, end, ...(broken.length ? { broken } : {}) };
}

/**
 * Kept people with no path from you (#273): a dashed line from you with an ✕ halfway. data.broken is
 * [{ from, to }]; both people must be on the map (the caller adds [from, to] to the layout's paths).
 */
function brokenLinks(list, byId) {
  return (list || []).map((b, index) => {
    const a = byId.get(b.from), c = byId.get(b.to);
    if (!a || !c) return null;
    const { mx, my } = isAcross(a, c) ? acrossMidpoint(a, c) : { mx: round1((a.x + c.x) / 2), my: round1((a.y + c.y) / 2) };
    return { from: b.from, to: b.to, index, a, b: c, mx, my, d: edgePathThrough(a, c, mx, my) };
  }).filter(Boolean);
}

export function edgeGeometry(a, b, { expanded = false } = {}) {
  const mx = round1((a.x + b.x) / 2);
  if (expanded) {
    const my = round1((a.y + b.y) / 2);
    return { d: edgePathThrough(a, b, mx, my, { expanded }), mx, my, x: mx, y: my };
  }
  if (isAcross(a, b)) {
    const m = acrossMidpoint(a, b);
    return { d: edgePathThrough(a, b, m.mx, m.my), mx: m.mx, my: m.my, x: m.mx, y: m.my };
  }
  let lo = a;
  let hi = b;
  if (a.y > b.y) [lo, hi] = [b, a];
  const startY = lo.y + PERSON_R + 4;
  const endY = hi.y - PERSON_R - 4;
  const sameRow = Math.abs(a.y - b.y) < 8;
  const my = sameRow ? round1((a.y + b.y) / 2) : round1((startY + endY) / 2);
  const d = edgePathThrough(a, b, mx, my);
  return { d, mx, my, x: mx, y: my };
}

export function refreshLayoutEdges(layout, { tidy = false } = {}) {
  const byId = new Map((layout.nodes || []).map((n) => [n.id, n]));
  for (const e of layout.edges || []) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    Object.assign(e, edgeGeometry(a, b, { expanded: !!e.expanded }), { a, b });
  }
  if (tidy) tidyEdgeLabels(layout);
  if (layout.broken) layout.broken = brokenLinks(layout.broken, byId);
  const bounds = boundsOfPath(layout);
  layout.bounds = bounds;
  layout.width = bounds.w;
  layout.height = bounds.h;
  return layout;
}

export function moveNodeInLayout(layout, personId, x, y, { tidy = false } = {}) {
  const node = (layout.nodes || []).find((n) => n.id === personId);
  if (!node || !Number.isFinite(x) || !Number.isFinite(y)) return layout;
  node.x = round1(x);
  node.y = round1(y);
  return refreshLayoutEdges(layout, { tidy });
}

export function applyNodePositions(layout, positions, { tidy = true } = {}) {
  if (!layout || !positions) return layout;
  let changed = false;
  for (const n of layout.nodes || []) {
    const pos = positions[n.id];
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue;
    n.x = round1(pos.x);
    n.y = round1(pos.y);
    changed = true;
  }
  if (changed) refreshLayoutEdges(layout, { tidy });
  return layout;
}

/**
 * Where a bubble under a node goes on the canvas (the You name bubble, #273): centred on the node, but kept `pad` px
 * inside both canvas edges; the caret stays over the node, at least `caretPad` px from the bubble's corners.
 * canvas, bubble: widths; anchor: the node's centre x, from the canvas's left edge. Returns { left, caret } in px.
 */
export function bubbleLeft({ canvas = 0, bubble = 0, anchor = 0, pad = 8, caretPad = 18 } = {}) {
  const max = Math.max(pad, canvas - bubble - pad);
  const left = Math.round(Math.min(max, Math.max(pad, anchor - bubble / 2)));
  const caret = Math.round(Math.min(Math.max(caretPad, bubble - caretPad), Math.max(caretPad, anchor - left)));
  return { left, caret };
}
export function dragExceededSlop(dx, dy, slop = NODE_DRAG_SLOP) {
  return Math.hypot(dx || 0, dy || 0) >= slop;
}

export function syncPathLayout(svg, layout) {
  if (!svg || !layout) return;
  const nodes = new Map((layout.nodes || []).map((n) => [n.id, n]));
  svg.querySelectorAll('[data-person]').forEach((g) => {
    const n = nodes.get(g.getAttribute('data-person'));
    if (n) g.setAttribute('transform', `translate(${n.x} ${n.y})`);
  });
  svg.querySelectorAll('[data-cn-remove]').forEach((g) => {
    const n = nodes.get(g.getAttribute('data-cn-remove'));
    if (n) g.setAttribute('transform', `translate(${n.x} ${n.y})`);
  });
  const edges = new Map((layout.edges || []).map((e) => [String(e.index), e]));
  svg.querySelectorAll('[data-line]').forEach((p) => {
    const e = edges.get(p.getAttribute('data-line'));
    if (e) p.setAttribute('d', e.d);
  });
  svg.querySelectorAll('[data-edge]').forEach((g) => {
    const e = edges.get(g.getAttribute('data-edge'));
    if (e) g.setAttribute('transform', `translate(${e.x} ${e.y})`);
  });
  for (const b of layout.broken || []) {
    const g = svg.querySelector(`[data-broken="${b.index}"]`);
    g?.querySelector('.cn-path-broken-line')?.setAttribute('d', b.d);
    g?.querySelector('.cn-path-broken-x')?.setAttribute('transform', `translate(${b.mx} ${b.my})`);
  }
}

export function applyBaseBox(svg, bounds) {
  if (!svg || !bounds) return bounds;
  svg.setAttribute('data-cn-base', `${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`);
  const canvas = svg.closest?.('.cn-path-canvas');
  if (canvas) canvas.style.aspectRatio = `${bounds.w} / ${bounds.h}`;
  return bounds;
}

export function boundsOfPath(layout, pad = 26) {
  const pts = [];
  for (const p of layout.nodes || []) {
    pts.push({ x: p.x - PERSON_R, y: p.y - PERSON_R }, { x: p.x + PERSON_R, y: p.y + PERSON_R });
  }
  for (const e of layout.edges || []) {
    const box = paperPillBox(e);
    pts.push({ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h });
  }
  if (!pts.length) return { x: 0, y: 0, w: layout.width || PATH_VIEW_W, h: RANK_GAP };
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  let x0 = Math.min(...xs) - pad;
  let x1 = Math.max(...xs) + pad;
  let y0 = Math.min(...ys) - pad;
  let y1 = Math.max(...ys) + pad;
  if (x1 - x0 < 300) {
    const d = (300 - (x1 - x0)) / 2;
    x0 -= d;
    x1 += d;
  }
  return { x: round1(x0), y: round1(y0), w: round1(x1 - x0), h: round1(y1 - y0) };
}

const FIT_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.5"/></svg>';
/** Label under a node: first name + last initial keeps the map readable on a phone; the full name is in <title>. */
const shortName = (name) => { const w = String(name || '').trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[w.length - 1].charAt(0)}.` : (w[0] || ''); };
const RESET_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4v6h6"/><path d="M3.5 10A8 8 0 1 0 7 5.3"/></svg>';

/** People who share a paper with From (rank 0): the From person's direct co-authors on this map. */
export function directCoauthorIds(layout) {
  const from = (layout.nodes || []).find((n) => n.endpoint && n.rank === 0);
  const out = new Set();
  if (!from) return out;
  for (const e of layout.edges || []) {
    if (e.a?.id === from.id && e.b && !e.b.endpoint) out.add(e.b.id);
    else if (e.b?.id === from.id && e.a && !e.a.endpoint) out.add(e.a.id);
  }
  return out;
}

/** Bookmark toggle for one paper row, in the row's bottom-right corner. */
export function paperBookmarkHtml(key, saved, title) {
  const t = title || 'this paper';
  return `<button type="button" class="cn-paper-save cn-paper-mark${saved ? ' is-saved' : ''}" data-cn-save-paper="${esc(key)}" aria-pressed="${saved ? 'true' : 'false'}" aria-label="${esc(saved ? `Saved paper: ${t}. Tap to remove from the reading list` : `Save paper: ${t}`)}" title="${saved ? 'Saved · tap to remove' : 'Save paper'}">${icon(saved ? 'bookmarkFill' : 'bookmark', 22)}</button>`;
}

/**
 * Saved state on the map (#249): a person saved as a researcher gets a star badge, a person on an edge with a saved
 * paper gets a small bookmark badge, and a paper chip with a saved paper gets a bookmark badge. Each is a shape as
 * well as a colour, and each is part of the node's accessible name.
 */
const STAR_D = 'M0 -4.6l1.35 2.75 3.05.45-2.2 2.15.52 3.03L0 2.95l-2.72 1.43.52-3.03-2.2-2.15 3.05-.45z';
const MARK_D = 'M-2.4 -3.2h4.8v6.6L0 2-2.4 3.4z';
// Discs are rounded rects, not <circle>, so the node and chip circle rules (rings, focus, endpoints) leave them alone.
const disc = (r) => `<rect class="cn-mark-disc" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" rx="${r}"/>`;
const savedMarkSvg = `<g class="cn-mark cn-mark-saved" transform="translate(${-PERSON_R + 3} ${-PERSON_R + 3})" aria-hidden="true">${disc(8)}<path class="cn-mark-glyph" d="${STAR_D}"/></g>`;
const paperMarkSvg = `<g class="cn-mark cn-mark-paper" transform="translate(${PERSON_R - 4} ${PERSON_R - 5})" aria-hidden="true">${disc(6.5)}<path class="cn-mark-glyph" d="${MARK_D}"/></g>`;
const chipMarkSvg = (x, y) => `<g class="cn-mark cn-mark-chip" transform="translate(${x} ${y})" aria-hidden="true">${disc(7)}<path class="cn-mark-glyph" d="${MARK_D}"/></g>`;

/** Words added to a person's or a paper chip's accessible name for its saved state. */
export function savedNodeSuffix({ saved = false, hasPaper = false } = {}) {
  return `${saved ? ', saved author' : ''}${hasPaper ? ', has a saved paper' : ''}`;
}
export function savedChipSuffix(count = 0) {
  return count > 0 ? `, ${count === 1 ? 'includes a saved paper' : `includes ${count} saved papers`}` : '';
}

/**
 * Update the saved marks on a drawn map in place (no re-render, so zoom, drag and focus stay as they are).
 * savedIds: people saved as researchers; paperPeople: people on an edge with a saved paper;
 * savedEdges: Map edge index → number of saved papers on it; savedLines: edge indices on a saved path (drawn blue).
 */
export function syncSavedMarks(svg, { savedIds = new Set(), paperPeople = new Set(), savedEdges = new Map(), savedLines = new Set() } = {}) {
  if (!svg) return;
  svg.querySelectorAll('.cn-path-edge[data-line]').forEach((line) => line.classList.toggle('is-saved-path', savedLines.has(Number(line.getAttribute('data-line')))));
  svg.querySelectorAll('[data-person]').forEach((g) => {
    const id = g.getAttribute('data-person');
    const saved = savedIds.has(id), hasPaper = paperPeople.has(id);
    g.classList.toggle('is-saved', saved);
    g.classList.toggle('has-saved-paper', hasPaper);
    const base = g.getAttribute('data-label');
    if (base != null) g.setAttribute('aria-label', base + savedNodeSuffix({ saved, hasPaper }));
  });
  svg.querySelectorAll('[data-edge]').forEach((g) => {
    const n = savedEdges.get(Number(g.getAttribute('data-edge'))) || 0;
    g.classList.toggle('has-saved', n > 0);
    const base = g.getAttribute('data-label');
    if (base != null) g.setAttribute('aria-label', base + savedChipSuffix(n));
  });
}

export function pathNetworkHtml(layout, { savedIds = new Set(), selectedId = '', selectedEdge = null, paperPeople = new Set(), savedEdges = new Map(), savedLines = new Set(), overlay = '' } = {}) {
  const b = layout.bounds || boundsOfPath(layout);
  const direct = directCoauthorIds(layout);
  const people = (layout.nodes || []).map((p) => {
    const saved = savedIds.has(p.id);
    const hasPaper = paperPeople.has(p.id);
    // The name starts with the text on screen (initials, then "First L."), then the full name: Voice Control can
    // target what is visible and VoiceOver still hears the whole name (WCAG 2.5.3, #207).
    const label = [...new Set([p.short, shortName(p.name), p.name].filter(Boolean))].join(', ');
    const cls = `cn-path-node cn-path-person${p.endpoint ? ' is-endpoint' : ''}${direct.has(p.id) ? ' is-direct' : ''}${p.expanded ? ' is-added' : ''}${saved ? ' is-saved' : ''}${hasPaper ? ' has-saved-paper' : ''}${selectedId === p.id ? ' is-open' : ''}`;
    return `<g class="${cls}" data-person="${esc(p.id)}" transform="translate(${p.x} ${p.y})" role="button" tabindex="0" data-label="${esc(label)}" aria-label="${esc(label + savedNodeSuffix({ saved, hasPaper }))}">
      <title>${esc(p.name)}</title>
      <g class="cn-path-in">
      <rect class="cn-path-hit" x="-${HIT_R}" y="-${HIT_R}" width="${HIT_R * 2}" height="${HIT_R * 2}"/>
      <circle class="cn-path-press" r="${PERSON_R + 5}" pathLength="100" transform="rotate(-90)"/>
      <circle r="${PERSON_R}"/>
      <text text-anchor="middle" dominant-baseline="central">${esc(p.short)}</text>${savedMarkSvg}${paperMarkSvg}</g>
      <text class="cn-path-name" y="${PERSON_R + 13}" text-anchor="middle" dominant-baseline="central">${esc(shortName(p.name))}</text>
    </g>`;
  }).join('');
  const removes = (layout.nodes || []).filter((p) => p.expanded && !p.endpoint).map((p) =>
    `<g class="cn-path-remove" data-cn-remove="${esc(p.id)}" transform="translate(${p.x} ${p.y})" role="button" tabindex="0" aria-label="Remove ${esc(p.name)} from the map">
      <circle class="cn-path-remove-hit" cx="${PERSON_R - 2}" cy="${-PERSON_R + 2}" r="22"/>
      <circle class="cn-path-remove-disc" cx="${PERSON_R - 2}" cy="${-PERSON_R + 2}" r="9"/>
      <text class="cn-path-remove-x" x="${PERSON_R - 2}" y="${-PERSON_R + 2}" text-anchor="middle" dominant-baseline="central">×</text>
    </g>`).join('');
  const lines = (layout.edges || []).map((e) => `<path class="cn-path-edge${selectedEdge === e.index ? ' is-selected' : ''}${savedLines.has(e.index) ? ' is-saved-path' : ''}" d="${e.d}" data-line="${e.index}" fill="none"/>`).join('');
  const papers = (layout.edges || []).map((e) => {
    const n = (e.papers || []).length;
    const from = e.a?.name || '';
    const to = e.b?.name || '';
    const showTitle = !e.expanded && !!e.keywordText;
    const badge = formatEdgeBadge(n, showTitle ? [e.keywordText] : [], { maxChars: TITLE_MAX_CHARS });
    const kw = showTitle ? badge.keywordText : '';
    const visible = kw ? badge.text : String(n);
    const size = pillSizeForLabel(visible, { compact: !kw });
    const label = `${visible}. Papers co-authored by ${from} and ${to}: ${badge.ariaExtra}`;
    const savedN = savedEdges.get(e.index) || 0;
    const title = kw ? `${badge.countLabel} · ${kw}` : badge.countLabel;
    // Mockup: a small rounded pill with a document glyph and the paper count.
    // Zoomed out it shows the paper glyph and count; zoomed in (svg.is-detail) the title pill.
    const compact = `<g class="cn-pp-compact"><rect class="cn-path-pill cn-path-pill-n" x="-22" y="-11" width="44" height="22" rx="7"/><path class="cn-path-doc" d="M-12 -5.5h4.2l2.3 2.3v7.7h-6.5z M-7.8 -5.5v2.3h2.3" fill="none"/><text x="5" text-anchor="middle" dominant-baseline="central">${n}</text>${chipMarkSvg(21, -10)}</g>`;
    const shape = kw
      ? `${compact}<g class="cn-pp-full"><rect class="cn-path-pill" x="${round1(-size.w / 2)}" y="${round1(-size.h / 2)}" width="${size.w}" height="${size.h}" rx="7"/>`
      : compact;
    return `<g class="cn-path-paper${selectedEdge === e.index ? ' is-selected' : ''}${kw ? ' has-keywords' : ''}${e.expanded ? ' is-expanded-edge' : ''}${savedN ? ' has-saved' : ''}" data-edge="${e.index}" transform="translate(${e.x} ${e.y})" role="button" tabindex="0" aria-pressed="${selectedEdge === e.index ? 'true' : 'false'}" data-label="${esc(label)}" aria-label="${esc(label + savedChipSuffix(savedN))}">
      <title>${esc(title)}</title>
      <rect class="cn-path-hit" x="-${HIT_R}" y="-${HIT_R}" width="${HIT_R * 2}" height="${HIT_R * 2}"/>
      ${shape}${kw ? `<text text-anchor="middle" dominant-baseline="central">${esc(visible)}</text>${chipMarkSvg(round1(size.w / 2 - 1), round1(-size.h / 2 + 1))}</g>` : ''}
    </g>`;
  }).join('');
  const nameOf = (id) => (layout.nodes || []).find((n) => n.id === id)?.name || '';
  const broken = (layout.broken || []).map((k) => `<g class="cn-path-broken" data-broken="${k.index}" role="img" aria-label="${esc(`${nameOf(k.from)} and ${nameOf(k.to)}: no path within 4 links`)}">
      <path class="cn-path-broken-line" d="${k.d}" fill="none"/>
      <g class="cn-path-broken-x" transform="translate(${k.mx} ${k.my})"><circle r="9"/><path d="M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5"/></g></g>`).join('');
  const ratio = `${b.w} / ${b.h}`;
  return `<div class="cn-path-map">
    <div class="cn-path-toolbar">
      <button type="button" class="cn-path-reset" data-cn-reset aria-label="Reset the path map">${RESET_ICON} Reset</button>
    </div>
    <div class="cn-path-canvas" style="--ratio:${ratio}">
      <p class="cn-sr" id="cn-path-hint">Tap a person for their papers, or a link for the papers they share. Drag a person to move them.</p>
      ${overlay ? `<div class="cn-path-overlay">${overlay}</div>` : ''}
      <svg class="cn-path-svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" role="group" aria-label="All co-author paths" aria-describedby="cn-path-hint" data-cn-base="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="xMidYMid meet">
        ${broken}${lines}${papers}${people}${removes}
      </svg>
      <div class="cn-path-zoom" role="group" aria-label="Zoom the path">
        <button type="button" class="cn-path-zoom-btn" data-cn-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" class="cn-path-zoom-btn" data-cn-zoom="out" aria-label="Zoom out">−</button>
        <button type="button" class="cn-path-fit" data-cn-fit aria-label="Fit the whole path">${FIT_ICON}</button>
      </div>
    </div>
    <p class="cn-path-legend"><span><i class="k-end"></i>Searched</span><span><i class="k-mid"></i>Co-author</span><span><i class="k-saved"></i>Saved</span><span><i class="k-paper"></i>Papers</span></p>
  </div>`;
}

const MINUS_CIRCLE = '<svg class="cn-ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5"/><path d="M8 12h8" stroke-linecap="round"/></svg>';

/**
 * The person card that floats on the map (Yun, 2026-12-02): initials + name, the session, why they were recommended
 * (the recommended person only), their papers on this path. Star (save researcher), remove (added people only) and ×
 * are icon buttons, 44px each, top right. More co-authors: long-press / right-click on the map.
 */
export function personSheetHtml(person, papers, { saved = false, sessionTitle = '', savedPaperIds = new Set(), reason = '', removable = false } = {}) {
  const name = person?.name || 'This person';
  const list = (papers || []).map((p) => {
    const meta = [p.venue, p.year].filter(Boolean).join(' · ');
    const key = p.id || p.url || p.title || '';
    const paperSaved = savedPaperIds.has(key);
    const save = paperBookmarkHtml(key, paperSaved, p.title);
    return `<li>${paperTitleHtml(p)}${meta ? `<small>${esc(meta)}</small>` : ''}${save}</li>`;
  }).join('');
  const papersBlock = papers?.length
    ? `<ul class="cn-sheet-papers">${list}</ul>`
    : '<p class="muted">No papers on this path are listed for this person.</p>';
  const session = sessionTitle ? `<p class="cn-sheet-session">${esc(sessionTitle)}</p>` : '';
  const why = reason ? `<p class="cn-sheet-why">${esc(reason)}</p>` : '';
  const id = esc(person?.id || '');
  // Labels keep the "Save researcher: Name" form the voice assistant reads (classifyControl).
  const star = `<button type="button" class="btn cn-sheet-icon cn-sheet-star${saved ? ' is-saved' : ''}" data-cn-save-person="${id}" aria-pressed="${saved ? 'true' : 'false'}" aria-label="${esc(saved ? `Saved researcher: ${name}. Tap to remove` : `Save researcher: ${name}`)}" title="${saved ? 'Saved researcher' : 'Save researcher'}">${icon(saved ? 'starFill' : 'star', 20)}</button>`;
  const remove = removable ? `<button type="button" class="btn cn-sheet-icon" data-cn-remove-person="${id}" aria-label="${esc(`Remove ${name} from the map`)}" title="Remove from map">${MINUS_CIRCLE}</button>` : '';
  return `<aside id="cn-person-sheet" class="cn-person-sheet" role="dialog" aria-labelledby="cn-sheet-name">
    <header><span class="cn-sheet-av" aria-hidden="true">${esc(String(name).trim().split(/\s+/).map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase())}</span><h2 id="cn-sheet-name" tabindex="-1">${esc(name)}</h2>
      <div class="cn-sheet-tools">${star}${remove}<button type="button" class="btn cn-sheet-icon" data-cn-close-sheet aria-label="Close">×</button></div></header>
    ${session}
    ${why}
    ${papersBlock}
  </aside>`;
}

function parseBox(svg, attr) {
  const raw = (attr ? svg.getAttribute(attr) : svg.getAttribute('viewBox')) || '';
  const [x, y, w, h] = raw.split(/[\s,]+/).map(Number);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  return { x, y, w, h };
}

export function baseBox(svg) {
  return parseBox(svg, 'data-cn-base') || parseBox(svg) || { x: 0, y: 0, w: PATH_VIEW_W, h: RANK_GAP };
}

export function currentBox(svg) {
  return parseBox(svg) || baseBox(svg);
}

export function setViewBox(svg, box) {
  if (!svg || !box) return box;
  svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  svg.classList.toggle('is-zoomed', box.w < baseBox(svg).w - 0.5);
  return box;
}

/**
 * Screen px per viewBox unit and the letterbox offsets for preserveAspectRatio="xMidYMid meet": the map keeps its
 * shape inside a box of another shape (the canvas is a fixed 440px tall), so one uniform scale and centred bands.
 */
export function meetFit(rect, box) {
  const s = Math.min(rect.width / (box.w || 1), rect.height / (box.h || 1)) || 1;
  return { s, ox: (rect.width - box.w * s) / 2, oy: (rect.height - box.h * s) / 2 };
}

/** One-finger drag on a person moves the node; empty-space drag pans; two fingers pinch-zoom. Taps still reach the nodes. */
export function wirePathGestures(svg, { onBox, onDragNode, onDragNodeEnd, onLongPress, longPressMs = 0, getNode } = {}) {
  if (!svg) return () => {};
  const pts = new Map();
  let start = null;
  let pressTimer = 0;
  // While a long-press is pending, the person shows a ring that fills in longPressMs (CSS: .is-pressing).
  let pressEl = null;
  const endPressLook = () => { pressEl?.classList.remove('is-pressing'); pressEl = null; };
  const cancelPress = () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = 0; } endPressLook(); };
  const apply = (box) => {
    setViewBox(svg, box);
    onBox?.(box);
  };
  const toSvg = (e) => {
    const r = svg.getBoundingClientRect();
    const box = currentBox(svg);
    const clientX = e.clientX ?? e.x;
    const clientY = e.clientY ?? e.y;
    const { s, ox, oy } = meetFit(r, box);
    return { x: box.x + (clientX - r.left - ox) / s, y: box.y + (clientY - r.top - oy) / s };
  };
  const personOf = (e) => {
    if (e.target.closest?.('[data-cn-remove]')) return null;
    return e.target.closest?.('[data-person]') || null;
  };
  const readNode = (id, el) => {
    const fromLayout = getNode?.(id);
    if (fromLayout && Number.isFinite(fromLayout.x) && Number.isFinite(fromLayout.y)) return { x: fromLayout.x, y: fromLayout.y };
    const t = el?.getAttribute('transform') || '';
    const m = /translate\(\s*([-\d.]+)[,\s]+([-\d.]+)\s*\)/.exec(t);
    return m ? { x: +m[1], y: +m[2] } : { x: 0, y: 0 };
  };
  const onWheel = (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    apply(zoomBox(currentBox(svg), baseBox(svg), Math.exp(-e.deltaY * 0.01), toSvg(e)));
  };
  const onDown = (e) => {
    if (e.isPrimary) pts.clear();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size > 1) {
      cancelPress();
      if (start?.dragging && start.nodeId) {
        svg.classList.remove('is-node-dragging');
        svg.querySelector('.cn-path-person.is-dragging')?.classList.remove('is-dragging');
        onDragNodeEnd?.(start.nodeId);
        start.dragging = false;
      }
    }
    const node = e.button === 0 && pts.size === 1 ? personOf(e) : null;
    const id = node?.getAttribute('data-person') || '';
    const pos = id ? readNode(id, node) : null;
    start = {
      box: currentBox(svg),
      pts: new Map(pts),
      moved: false,
      dragging: false,
      mode: id ? 'node' : (e.target.closest?.('[data-cn-remove]') ? 'ignore' : 'pan'),
      pointerId: e.pointerId,
      nodeId: id,
      node: pos,
      down: { x: e.clientX, y: e.clientY },
    };
    cancelPress();
    if (start.mode === 'node' && onLongPress && longPressMs > 0) {
      pressEl = node; pressEl?.style.setProperty('--press-ms', `${longPressMs}ms`); pressEl?.classList.add('is-pressing');
      pressTimer = setTimeout(() => {
        pressTimer = 0;
        endPressLook();
        if (!start || start.dragging || start.moved) return;
        start.longPress = true;
        onLongPress(start.nodeId);
      }, longPressMs);
    }
  };
  const onMove = (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = svg.getBoundingClientRect();
    const base = baseBox(svg);
    if (pts.size === 2 && start.pts.size >= 1) {
      cancelPress();
      if (start.dragging && start.nodeId) onDragNodeEnd?.(start.nodeId);
      start.dragging = false;
      start.mode = 'pinch';
      const origin = start.pts.size === 2 ? start.pts : pts;
      if (origin.size === 2) {
        const [a0, b0] = start.pts.size === 2 ? [...start.pts.values()] : [...pts.values()];
        const [a1, b1] = [...pts.values()];
        const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y) || 1;
        const d1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
        const mid = toSvg({ clientX: (a1.x + b1.x) / 2, clientY: (a1.y + b1.y) / 2 });
        start.moved = true;
        apply(zoomBox(start.box, base, d1 / d0, mid));
      }
      return;
    }
    if (start.mode === 'ignore' || start.mode === 'pinch') return;
    const p0 = start.pts.get(e.pointerId) || start.down;
    if (!p0) return;
    const clientDx = e.clientX - p0.x;
    const clientDy = e.clientY - p0.y;
    if (start.mode === 'node') {
      if (!start.dragging && !dragExceededSlop(clientDx, clientDy)) return;
      cancelPress();
      if (start.longPress) return;
      start.dragging = true;
      start.moved = true;
      try { svg.setPointerCapture(e.pointerId); } catch { /* */ }
      svg.classList.add('is-node-dragging');
      const el = svg.querySelector(`[data-person="${CSS.escape(start.nodeId)}"]`);
      el?.classList.add('is-dragging');
      const cur = toSvg(e);
      const origin = toSvg(p0);
      const x = start.node.x + (cur.x - origin.x);
      const y = start.node.y + (cur.y - origin.y);
      onDragNode?.(start.nodeId, x, y);
      return;
    }
    const { s: k } = meetFit(r, start.box);
    const dx = clientDx / k;
    const dy = clientDy / k;
    if (Math.abs(dx) + Math.abs(dy) > 2) start.moved = true;
    if (start.moved) {
      try { svg.setPointerCapture(e.pointerId); } catch { /* */ }
      apply(clampBox({ ...start.box, x: start.box.x - dx, y: start.box.y - dy }, base, PAN_SLACK));
    }
  };
  const onEnd = (e) => {
    pts.delete(e.pointerId);
    if (e.pointerId === start?.pointerId || !pts.size) cancelPress();
    const ended = start;
    if (ended?.dragging && ended.nodeId) {
      svg.classList.remove('is-node-dragging');
      svg.querySelector('.cn-path-person.is-dragging')?.classList.remove('is-dragging');
      onDragNodeEnd?.(ended.nodeId);
    }
    if (!pts.size && ended && (ended.moved || ended.dragging || ended.longPress)) {
      svg.addEventListener('click', (ev) => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
      setTimeout(() => { if (start === ended) start = null; }, 0);
    } else if (!pts.size) start = null;
  };
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onEnd);
  svg.addEventListener('pointercancel', onEnd);
  return () => {
    cancelPress();
    svg.removeEventListener('wheel', onWheel);
    svg.removeEventListener('pointerdown', onDown);
    svg.removeEventListener('pointermove', onMove);
    svg.removeEventListener('pointerup', onEnd);
    svg.removeEventListener('pointercancel', onEnd);
  };
}

/* ---- Path story and first-map walk (Yun, 2026-12-02) ---- */

/** "Demo Researcher" → "Yun H.", as the names under the people on the map. */
export const shortPersonName = (name) => shortName(name);

const STORY_TITLE_MAX = 70;
const clipTitle = (title, max) => {
  const t = String(title || '').replace(/\s+/g, ' ').trim();
  if (!(max < t.length)) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
};
const yearOf = (p) => { const y = Number(p?.year); return Number.isFinite(y) && y > 0 ? y : 0; };

/** The co-author link between two people (either direction), or null. */
export function findLink(links, a, b) {
  return (links || []).find((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a)) || null;
}

/**
 * One sentence per link of a path, from the papers on that link only (nothing is made up):
 *   one paper    → `A and B wrote “Title” (2025)`
 *   several      → `A and B wrote 3 papers together, most recently “Title” (2025)`
 *   none known   → `A and B are co-authors`
 * Then, if `reason.id` is the last person on the path, `reason.line` (why they were recommended).
 * Titles are cut at `maxTitle` characters with an ellipsis (pass Infinity for the full text).
 */
export function pathStorySteps(pathIds, { graph, links = [], reason = null, maxTitle = STORY_TITLE_MAX } = {}) {
  const ids = Array.isArray(pathIds) ? pathIds : [];
  const nameOf = (id) => String(graph?.people?.get?.(id)?.name || '').trim();
  const steps = [];
  for (let i = 1; i < ids.length; i += 1) {
    const a = nameOf(ids[i - 1]), b = nameOf(ids[i]);
    if (!a || !b) continue;
    const seen = new Set();
    const papers = (findLink(links, ids[i - 1], ids[i])?.papers || []).filter((p) => {
      const key = String(p?.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (!key || seen.has(key)) return false;
      seen.add(key); return true;
    });
    if (!papers.length) { steps.push(`${a} and ${b} are co-authors`); continue; }
    const latest = papers.map((p, n) => ({ p, n })).sort((x, y) => (yearOf(y.p) - yearOf(x.p)) || (x.n - y.n))[0].p;
    const cite = `“${clipTitle(latest.title, maxTitle)}”${yearOf(latest) ? ` (${yearOf(latest)})` : ''}`;
    steps.push(papers.length === 1 ? `${a} and ${b} wrote ${cite}` : `${a} and ${b} wrote ${papers.length} papers together, most recently ${cite}`);
  }
  const line = String(reason?.line || '').trim();
  if (line && ids.length && reason.id === ids[ids.length - 1]) steps.push(line);
  return steps;
}

/** One step of the caption: the visible (short) sentence, and the full one with its position for screen readers. */
export function captionStepHtml(k, steps, full, step) {
  const text = steps[step] || '';
  const long = full?.[step] || text;
  return `<span class="cn-sr">Path ${k + 1}, step ${step + 1} of ${steps.length}: ${esc(long)}</span><span aria-hidden="true">${esc(text)}</span>`;
}

/**
 * The path story on the map (Yun, 2026-12-02): docked at the bottom of the canvas, one step at a time.
 * ‹ step / steps › on the left, this path's save star on the right, the sentence below (a polite live region).
 */
export function pathCaptionHtml({ k = 0, steps = [], full = steps, step = 0, star = '' } = {}) {
  if (!steps.length) return '';
  const i = Math.max(0, Math.min(step, steps.length - 1));
  return `<div class="cn-path-caption" role="group" aria-label="How path ${k + 1} connects">
    <div class="cn-cap-head">
      <button type="button" class="cn-cap-btn" data-cn-step="prev" aria-label="Previous step" aria-disabled="${i === 0}">‹</button>
      <span class="cn-cap-pos" aria-hidden="true">${i + 1} / ${steps.length} ${steps.length === 1 ? 'hop' : 'hops'}</span>
      <button type="button" class="cn-cap-btn" data-cn-step="next" aria-label="Next step" aria-disabled="${i === steps.length - 1}">›</button>
      ${star ? `<span class="cn-cap-star">${star}</span>` : ''}
      <button type="button" class="cn-cap-btn cn-cap-close" data-cn-cap-close aria-label="Close the path story">×</button>
    </div>
    <p class="cn-cap-text" aria-live="polite" title="${esc(full[i] || steps[i])}">${captionStepHtml(k, steps, full, i)}</p>
  </div>`;
}
