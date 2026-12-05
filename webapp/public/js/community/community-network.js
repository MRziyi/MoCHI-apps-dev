/**
 * "Recommended Pairs" network for Speed Dating (issues #85, #90). Pure: builds and lays out the graph and returns SVG /
 * HTML strings; community.js wires the events and keeps which people are on the map.
 *
 * The map grows: it starts with the first 15 matches, then each person reached with Next (and every saved match)
 * joins and stays on it,
 * and a new match joins an existing topic hub when the topic is the same or narrower ("printing" joins "3d printing"),
 * else it adds a new hub. Me sits in the middle, hubs on a ring around Me, each hub's people fanned outward with
 * (no paper icons: the pair card shows the paper). A relaxation pass pushes apart anything that overlaps, so a big map stays readable.
 * Only data Speed Dating has is drawn: people, shared topics, and which matches are saved.
 *
 * Node styles (the legend): solid outline = saved; dashed = not saved yet; coral dot = coffee planned; bold ring = the
 * pair on the card; deleted matches leave the map;
 * a soft pulse marks people who just joined the map. Line weight follows the match score.
 */

export const NET_W = 360;
export const NET_H = 340;
const HUB_R = 86;      // Me → hub (grows with the number of hubs)
const PERSON_R = 54;   // hub → person (grows with the number of people on that hub)
const PAPER_GAP = 36;  // person → their paper
const FAN_STEP = 36;   // degrees between a hub's people
const R_PERSON = 19; const R_PAPER = 14; const R_HUB = 19; const R_ME = 25;

export function initials(name) {
  const parts = String(name || '').replace(/\(.*?\)/g, ' ').split(/[\s-]+/).filter((w) => /\p{L}/u.test(w));
  if (!parts.length) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : (parts[0][1] || '');
  return (first + last).toUpperCase();
}

const rad = (deg) => (deg * Math.PI) / 180;
const round1 = (v) => Math.round(v * 10) / 10;

const stem = (w) => {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is|ics)$/.test(w)) return w.slice(0, -1);
  return w;
};
const stems = (s) => String(s).toLowerCase().split(/\s+/).filter(Boolean).map(stem);

/**
 * Give each match a topic hub (m.topicKey) and return the hubs in order of first use. A match's first shared topic
 * joins an existing hub whose words include all of its words; otherwise it starts a new hub. Existing hubs keep their
 * order, so colours and numbers do not change when more people are added.
 */
export function groupTopics(matches, existing = []) {
  const topics = existing.slice();
  for (const m of matches) {
    let t = (m.topics && m.topics[0]) || 'shared interests';
    const words = stems(t);
    const host = topics.find((k) => k === t || words.every((w) => stems(k).includes(w)));
    if (host) t = host; else topics.push(t);
    m.topicKey = t;
  }
  return topics;
}

/**
 * Build the graph.
 * matches: [{ other: { key, name }, topicKey, topics, score, pair: { i, j } }] in the order they joined the map
 * topics: topic keys in hub order (from groupTopics)
 * opts: { savedKeys, currentKey (the match on the date card), newKeys (just joined), isNew, paperTitle(i) }
 */
export function buildNetwork(matches, topics, { savedKeys = [], coffeeKeys = [], pickedKeys = [], currentKey = '', newKeys = [], isNew = true, paperTitle = () => '', meName = '', wroteTogether = () => false, citeKeys = [], citeLinked = () => false, pathVia = [] } = {}) {
  const saved = new Set(savedKeys);
  const cups = new Set(coffeeKeys);
  const mine = new Set(pickedKeys);
  const fresh = new Set(newKeys);
  const cite = new Set(citeKeys);
  const hubs = topics.map((key, ti) => ({ key, ti, label: key, members: [] }));
  const people = [];
  const papers = [];
  const maxScore = Math.max(...matches.map((m) => m.score || 0), 1);
  matches.forEach((m, mi) => {
    const ti = Math.max(0, topics.indexOf(m.topicKey));
    if (!hubs[ti]) return;
    const key = m.other.key;
    const person = {
      kind: 'person', id: `p${mi}`, mi, ti, key, name: m.other.name, short: initials(m.other.name),
      saved: saved.has(key), picked: mine.has(key), coffee: cups.has(key), current: key === currentKey, fresh: fresh.has(key), cowrote: Boolean(m.cowrote), cite: cite.has(key),
      weight: (m.score || 0) / maxScore, shared: (m.topics || []).length,
      topics: (m.topics || []).slice(0, 3), aff: m.other.ambiguous && m.other.affils?.length ? m.other.affils[0] : '',
    };
    // their paper in the best pair: the other side's paper (j when Me is the newcomer, i when Me is the regular)
    const pi = m.pair ? (isNew ? m.pair.j : m.pair.i) : null;
    // no paper node on the map: the pair card shows the paper, so a second icon per person only added clutter.
    // The title stays on the person, for the saved map (CSV / JSON).
    person.paperTitle = pi == null ? '' : paperTitle(pi);
    const paper = null;
    people.push(person);
    if (paper) papers.push(paper);
    hubs[ti].members.push({ person, paper });
  });
  const used = hubs.filter((h) => h.members.length);
  // their connections: people on the map who wrote a CHI paper together
  const links = [];
  for (let a = 0; a < people.length; a += 1) {
    for (let b = a + 1; b < people.length; b += 1) {
      if (wroteTogether(people[a].key, people[b].key)) links.push({ a: people[a], b: people[b] });
    }
  }
  // citation links between people on the map (from OpenAlex lookups of people other than the centre)
  const citeLinks = [];
  for (let a = 0; a < people.length; a += 1) {
    for (let b = a + 1; b < people.length; b += 1) {
      if (citeLinked(people[a].key, people[b].key)) citeLinks.push({ a: people[a], b: people[b] });
    }
  }
  // the 2-hop path for the pair on the card: centre → go-between → this person. Go-betweens are not the centre's
  // matches, so they are drawn as small stops on that path (only while this pair is open), never as map members.
  const cur = people.find((p) => p.current);
  const path = cur ? pathVia.filter((v) => v && v.key && v.key !== cur.key).slice(0, 3)
    .map((v) => ({ kind: 'bridge', key: v.key, name: v.name || v.key, short: initials(v.name || v.key) })) : [];
  return { hubs: used, people, papers, links, citeLinks, path, pathTo: path.length ? cur : null, counts: countsOf(people, papers), meLabel: centreName(meName) };
}

export function countsOf(people, papers) {
  const saved = people.filter((p) => p.saved).length;
  const coffee = people.filter((p) => p.coffee).length;
  return { coffee, toMeet: people.length - saved, people: people.length, papers: papers.length, saved };
}

const radiusOf = (n) => (n.kind === 'paper' ? R_PAPER : n.kind === 'person' ? R_PERSON : n.me ? (n.r || R_ME) : R_HUB);

/** The centre shows the selected person's name in a pill; long names are shortened. Pure. */
export function centreName(name) {
  const t = String(name || '').replace(/\s+/g, ' ').trim() || 'Me';
  if (t.length <= 22) return t;
  const parts = t.split(' ');
  const short = parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : t;
  return short.length <= 22 ? short : `${short.slice(0, 21).trimEnd()}…`;
}
const centreWidth = (label) => Math.max(50, label.length * 7.8 + 26);

/**
 * Push overlapping nodes apart. `movable` move; `fixed` only push. Deterministic: the same input gives the same map.
 */
function relax(movable, fixed, { gap = 6, rounds = 120 } = {}) {
  for (let r = 0; r < rounds; r += 1) {
    let moved = false;
    for (let i = 0; i < movable.length; i += 1) {
      const a = movable[i];
      const check = (b, bothMove) => {
        let dx = a.x - b.x; let dy = a.y - b.y;
        let d = Math.hypot(dx, dy);
        const min = radiusOf(a) + radiusOf(b) + gap;
        if (d >= min) return;
        if (d < 0.01) { const t = (i + 1) * 2.399; dx = Math.cos(t); dy = Math.sin(t); d = 1; }
        const push = (min - d) / (bothMove ? 2 : 1);
        a.x += (dx / d) * push; a.y += (dy / d) * push;
        if (bothMove) { b.x -= (dx / d) * push; b.y -= (dy / d) * push; }
        moved = true;
      };
      for (let j = i + 1; j < movable.length; j += 1) check(movable[j], true);
      for (const f of fixed) check(f, false);
    }
    if (!moved) break;
  }
}

/** Positions: Me in the middle, hubs on a ring, people fanned outward from their hub, papers just beyond. */
export function layoutNetwork(net) {
  const cx = NET_W / 2;
  const cy = NET_H / 2;
  const meLabel = net.meLabel || 'Me';
  const me = { x: cx, y: cy, me: true, label: meLabel, w: centreWidth(meLabel), r: Math.max(R_ME, centreWidth(meLabel) / 2) };
  const n = net.hubs.length;
  const spread = n <= 1 ? 220 : n === 2 ? 150 : Math.min(150, 300 / n + 30);
  const fan = net.hubs.map((h) => {
    const k = h.members.length;
    const step = k > 1 ? Math.min(FAN_STEP * 1.5, spread / (k - 1)) : 0;
    // far enough out that neighbouring people never touch: chord ≥ 46; very full hubs stop growing and let relax() spread them
    const pr = k > 1 ? Math.min(150, Math.max(PERSON_R, 23 / Math.sin(rad(step / 2)))) : PERSON_R;
    return { k, step, pr };
  });
  // the ring grows so each hub has room for its fan: roughly the arc each fan needs at the hub ring
  const need = fan.reduce((sum, f) => sum + Math.max(64, f.k > 1 ? 2 * f.pr * Math.sin(rad(Math.min(spread, (f.k - 1) * f.step) / 2)) * 0.6 + 50 : 64), 0);
  const ringR = Math.max(HUB_R, need / (2 * Math.PI), n > 4 ? 60 + n * 10 : 0, me.r + R_HUB + 34);
  net.hubs.forEach((h, i) => {
    const a = -90 + (360 / Math.max(n, 1)) * i;
    h.angle = a;
    h.x = cx + ringR * Math.cos(rad(a));
    h.y = cy + ringR * Math.sin(rad(a));
    const { k, step, pr } = fan[i];
    h.members.forEach((mem, j) => {
      const phi = a + (j - (k - 1) / 2) * step;
      mem.person.x = h.x + pr * Math.cos(rad(phi));
      mem.person.y = h.y + pr * Math.sin(rad(phi));
    });
  });
  // people first (against each other, hubs and Me), then each paper just beyond its person, then papers settle
  relax(net.people, [me, ...net.hubs]);
  net.hubs.forEach((h) => h.members.forEach(({ person, paper }) => {
    if (!paper) return;
    let dx = person.x - h.x; let dy = person.y - h.y;
    const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
    paper.x = person.x + dx * PAPER_GAP;
    paper.y = person.y + dy * PAPER_GAP;
  }));
  relax(net.papers, [me, ...net.hubs, ...net.people], { gap: 4, rounds: 80 });
  for (const p of [...net.hubs, ...net.people, ...net.papers]) { p.x = round1(p.x); p.y = round1(p.y); }
  // hub labels: beside the hub on whichever side is clearest of people, papers and Me
  const others = () => [me, ...net.hubs, ...net.people, ...net.papers];
  net.hubs.forEach((h) => {
    const w = Math.min(20, String(h.label).length) * 6.6; // label width, about 6.6 units a character
    const place = (deg) => {
      const r = rad(deg);
      const c = Math.cos(r); const sn = Math.sin(r);
      const labelX = round1(24 * c);
      const labelY = round1(24 * sn + (sn > 0.3 ? 9 : sn < -0.3 ? -3 : 4));
      const labelAnchor = c > 0.3 ? 'start' : c < -0.3 ? 'end' : 'middle';
      // sample the label's whole width, not one point: text can run into a person further along
      const x0 = h.x + labelX - (labelAnchor === 'start' ? 0 : labelAnchor === 'end' ? w : w / 2);
      const y = h.y + labelY - 4;
      const samples = [0, 0.33, 0.66, 1].map((t) => ({ x: x0 + w * t, y }));
      const nodeClear = Math.min(...others().filter((o) => o !== h).map((o) => {
        const rr = o === me ? 16 : o.kind === 'paper' ? 14 : 19;
        return Math.min(...samples.map((p) => Math.hypot(o.x - p.x, o.y - p.y))) - rr;
      }));
      const lineClear = Math.min(...samples.map((p) => distToSegment(p, me, h)));
      return { labelX, labelY, labelAnchor, clear: Math.min(nodeClear, lineClear + 2) };
    };
    // sideways first, then below-beside, then straight in; take the first clear one, else the clearest
    const options = [h.angle + 90, h.angle - 90, h.angle + 145, h.angle - 145, h.angle + 180].map(place);
    const best = options.find((o) => o.clear >= 8) || options.reduce((a, b) => (b.clear > a.clear ? b : a));
    h.labelX = best.labelX; h.labelY = best.labelY; h.labelAnchor = best.labelAnchor;
  });
  net.me = me;
  net.bounds = boundsOf(net);
  return net;
}

function distToSegment(p, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The box that holds every node (with room for labels), used as the SVG viewBox at zoom 1. */
export function boundsOf(net, pad = 26) {
  const pts = [net.me, ...net.hubs, ...net.people, ...net.papers].filter((p) => p && Number.isFinite(p.x));
  if (net.me?.w) pts.push({ x: net.me.x - net.me.w / 2, y: net.me.y }, { x: net.me.x + net.me.w / 2, y: net.me.y });
  // hub labels stick out sideways: keep their ends inside too (about 6.6 units per character at 12.5px)
  for (const h of net.hubs) {
    if (!Number.isFinite(h.x) || h.labelX == null) continue;
    const w = Math.min(20, String(h.label).length) * 6.6;
    const x = h.x + h.labelX;
    const ends = h.labelAnchor === 'start' ? [x, x + w] : h.labelAnchor === 'end' ? [x - w, x] : [x - w / 2, x + w / 2];
    for (const ex of ends) pts.push({ x: ex + (ex > h.x ? -pad + 8 : pad - 8), y: h.y + h.labelY });
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  let x0 = Math.min(...xs) - pad; let x1 = Math.max(...xs) + pad;
  let y0 = Math.min(...ys) - pad; let y1 = Math.max(...ys) + pad;
  // keep a pleasant shape: never thinner than 4:3 either way
  if (x1 - x0 < 300) { const d = (300 - (x1 - x0)) / 2; x0 -= d; x1 += d; }
  const w = x1 - x0; const h = y1 - y0;
  if (w < h * 0.9) { const d = (h * 0.9 - w) / 2; x0 -= d; x1 += d; }
  if (h < w * 0.75) { const d = (w * 0.75 - h) / 2; y0 -= d; y1 += d; }
  return { x: round1(x0), y: round1(y0), w: round1(x1 - x0), h: round1(y1 - y0) };
}

const escAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const topicVar = (ti) => `var(--cm-topic-${ti % 8})`;

const PAPER_ICON = '<path d="M-5 -7h7l3 3v11h-10z M2 -7v3h3 M-2.5 -0.5h5 M-2.5 2.5h5" />';

/** The network as SVG markup. Nodes are keyboard buttons (role=button, tabindex) with full names. */
/**
 * Where the go-betweens of a 2-hop pair sit: on the line from the centre to the person on the card, side by side,
 * at the point nearest halfway that keeps clear of the other nodes (`obstacles`: [{x, y, r}]). Pure.
 */
export const BRIDGE_R = 15;
export function bridgeSpots(me, cur, path, obstacles = []) {
  const dx = cur.x - me.x; const dy = cur.y - me.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len; const ny = dx / len; // across the centre–person line
  const at = (t) => path.map((b, i) => {
    const off = (i - (path.length - 1) / 2) * (BRIDGE_R * 2 + 8);
    return { ...b, x: round1(me.x + dx * t + nx * off), y: round1(me.y + dy * t + ny * off) };
  });
  const clear = (spots) => spots.every((s) => obstacles.every((o) => Math.hypot(s.x - o.x, s.y - o.y) >= BRIDGE_R + o.r + 4));
  for (const t of [0.5, 0.42, 0.58, 0.35, 0.65, 0.28, 0.72]) {
    const spots = at(t);
    if (clear(spots)) return spots;
  }
  return at(0.5);
}

export function networkSvg(net, { meName = '', isNew = true } = {}) {
  const meLabel = net.me?.label || net.meLabel || 'Me';
  const meW = net.me?.w || 50;
  const b = net.bounds;
  const lines = [];
  const nodes = [];
  net.hubs.forEach((h) => {
    const w = 1.5 + Math.min(3, h.members.length);
    lines.push(`<line class="nw-edge nw-edge-hub" data-ti="${h.ti}" x1="${net.me.x}" y1="${net.me.y}" x2="${h.x}" y2="${h.y}" stroke-width="${w}" style="--topic:${topicVar(h.ti)}"/>`);
    h.members.forEach(({ person: p, paper: d }) => {
      lines.push(`<line class="nw-edge nw-edge-person${p.saved ? ' is-saved' : ''}${p.coffee ? ' is-coffee' : ''}" data-ti="${h.ti}" data-key="${escAttr(p.key)}" x1="${h.x}" y1="${h.y}" x2="${p.x}" y2="${p.y}" stroke-width="${(1.2 + 2.6 * p.weight).toFixed(1)}" style="--topic:${topicVar(h.ti)}"/>`);
      if (d) lines.push(`<line class="nw-edge nw-edge-paper${d.saved ? ' is-saved' : ''}${d.coffee ? ' is-coffee' : ''}" data-ti="${h.ti}" data-key="${escAttr(d.key)}" x1="${p.x}" y1="${p.y}" x2="${d.x}" y2="${d.y}" stroke-width="1"/>`);
    });
  });
  (net.links || []).forEach(({ a, b: c }) => {
    if (!Number.isFinite(a.x) || !Number.isFinite(c.x)) return;
    lines.push(`<line class="nw-edge nw-edge-co" data-a="${escAttr(a.key)}" data-b="${escAttr(c.key)}" x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}"><title>${escAttr(`${a.name} and ${c.name} wrote a paper together`)}</title></line>`);
  });
  const cur = net.pathTo;
  (net.citeLinks || []).forEach(({ a, b: c }) => {
    if (!Number.isFinite(a.x) || !Number.isFinite(c.x)) return;
    lines.push(`<line class="nw-edge nw-edge-ct" data-a="${escAttr(a.key)}" data-b="${escAttr(c.key)}" x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}"><title>${escAttr(`${a.name} and ${c.name}: citation link`)}</title></line>`);
  });
  const bridges = [];
  if (cur && Number.isFinite(cur.x)) {
    const obstacles = [...net.hubs, ...net.people, ...net.papers].filter((n) => Number.isFinite(n.x)).map((n) => ({ x: n.x, y: n.y, r: radiusOf(n) }));
    obstacles.push({ x: net.me.x, y: net.me.y, r: 30 });
    for (const b of bridgeSpots(net.me, cur, net.path || [], obstacles)) {
      lines.push(`<line class="nw-edge nw-edge-ct is-path" data-a="me" data-b="${escAttr(b.key)}" x1="${net.me.x}" y1="${net.me.y}" x2="${b.x}" y2="${b.y}"><title>${escAttr(`${net.meLabel} and ${b.name}: citation link`)}</title></line>`);
      lines.push(`<line class="nw-edge nw-edge-ct is-path" data-a="${escAttr(b.key)}" data-b="${escAttr(cur.key)}" x1="${b.x}" y1="${b.y}" x2="${cur.x}" y2="${cur.y}"><title>${escAttr(`${b.name} and ${cur.name}: citation link`)}</title></line>`);
      const label = `${b.name}: linked by citation to both ${net.meLabel} and ${cur.name}`;
      bridges.push(`<g class="nw-bridge" data-key="${escAttr(b.key)}" transform="translate(${b.x} ${b.y})" role="img" aria-label="${escAttr(label)}"><title>${escAttr(label)}</title>
        <circle r="${BRIDGE_R}"/><text class="nw-initials" text-anchor="middle" dy="0.35em">${escAttr(b.short)}</text></g>`);
    }
  }
  net.papers.forEach((d) => {
    const label = `Paper by ${d.owner}: ${d.title || 'untitled'}`;
    nodes.push(`<g class="nw-node nw-paper${d.saved ? ' is-saved' : ''}${d.coffee ? ' is-coffee' : ''}${d.fresh ? ' is-fresh' : ''}" data-key="${escAttr(d.key)}" data-ti="${d.ti}" transform="translate(${d.x} ${d.y})" role="button" tabindex="0" aria-label="${escAttr(label)}">
      <title>${escAttr(label)}</title>
      <g class="nw-in"><rect x="-14" y="-14" width="28" height="28" rx="6"/>
      <g class="nw-icon">${PAPER_ICON}</g></g>
    </g>`);
  });
  net.hubs.forEach((h) => {
    const label = `Shared topic ${h.ti + 1}: ${h.label}, ${h.members.length} ${h.members.length === 1 ? 'match' : 'matches'}`;
    const lx = h.labelX ?? 0; const ly = h.labelY ?? 30; const anchor = h.labelAnchor || 'middle';
    nodes.push(`<g class="nw-node nw-hub" data-ti="${h.ti}" transform="translate(${h.x} ${h.y})" role="button" tabindex="0" aria-label="${escAttr(label)}" style="--topic:${topicVar(h.ti)}">
      <title>${escAttr(label)}</title>
      <circle r="19"/>
      <text class="nw-hub-n" text-anchor="middle" dominant-baseline="central">${h.ti + 1}</text>
      <text class="nw-hub-label" x="${lx}" y="${ly}" text-anchor="${anchor}">${escAttr(shorten(h.label, 20))}</text>
    </g>`);
  });
  net.people.forEach((p) => {
    const state = p.saved ? 'saved' : 'not saved yet';
    const hub = net.hubs.find((h) => h.ti === p.ti);
    const label = `${p.name}, shared topic ${hub ? hub.label : ''}, ${state}${p.picked ? ', connected by you' : ''}${p.coffee ? ', coffee planned' : ''}${p.cowrote ? ', already wrote a paper together' : ''}${p.cite ? `, ${citeWords(net.meLabel)}` : ''}${p.current ? ', this pair' : ''}${p.fresh ? ', just added' : ''}`;
    nodes.push(`<g class="nw-node nw-person${p.saved ? ' is-saved' : ''}${p.coffee ? ' is-coffee' : ''}${p.picked ? ' is-picked' : ''}${p.current ? ' is-current' : ''}${p.fresh ? ' is-fresh' : ''}" data-key="${escAttr(p.key)}" data-ti="${p.ti}" transform="translate(${p.x} ${p.y})" role="button" tabindex="0" aria-label="${escAttr(label)}" style="--topic:${topicVar(p.ti)}">
      <title>${escAttr(p.name)}</title>
      <g class="nw-in"><circle r="19"/>
      <text text-anchor="middle" dominant-baseline="central">${escAttr(p.short)}</text>
      ${p.coffee ? '<circle class="nw-dot" cx="14" cy="-14" r="5"/>' : ''}${p.cowrote ? '<circle class="nw-cw" cx="-14" cy="14" r="5"/>' : ''}${p.cite ? '<rect class="nw-ct" x="9" y="9" width="10" height="10" rx="2"/>' : ''}</g>
    </g>`);
  });
  const meTitle = meName ? `Me: ${meName}` : 'Me';
  nodes.push(`<g class="nw-node nw-me" transform="translate(${net.me.x} ${net.me.y})" aria-hidden="true">
    <title>${escAttr(meTitle)}</title>
    <rect x="${round1(-meW / 2)}" y="-17" width="${round1(meW)}" height="34" rx="17"/>
    <text text-anchor="middle" dominant-baseline="central">${escAttr(meLabel)}</text>
  </g>`);
  return `<svg class="nw-svg" id="nwSvg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" data-base="${b.x} ${b.y} ${b.w} ${b.h}" role="group" aria-label="${escAttr(`Network of ${meName || 'you'}: ${net.hubs.length} shared topics, ${net.people.length} matches`)}">
    <defs><pattern id="nwDots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1"/></pattern></defs>
    <rect class="nw-bg" x="${b.x - 400}" y="${b.y - 400}" width="${b.w + 800}" height="${b.h + 800}" fill="url(#nwDots)"/>
    <g class="nw-lines">${lines.join('')}</g>
    <g class="nw-nodes">${nodes.join('')}</g>
    ${bridges.length ? `<g class="nw-bridges">${bridges.join('')}</g>` : ''}
  </svg>`;
}

function shorten(s, n) {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

export const MAX_ZOOM = 6;
/** Zoom the viewBox about a point (factor > 1 zooms in). Clamped between 1× (whole map) and MAX_ZOOM×. Pure. */
export function zoomBox(box, base, factor, center = null) {
  const scale = Math.min(MAX_ZOOM, Math.max(1, (base.w / box.w) * factor));
  const w = base.w / scale; const h = base.h / scale;
  const c = center || { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  return clampBox({ x: c.x - w / 2, y: c.y - h / 2, w, h }, base);
}

/** Keep a zoomed box inside the base box. Pure. */
export function clampBox(box, base, slack = 0) {
  // slack: how far (as a share of the view) the map may be dragged past its edges, so it can be moved at any zoom
  const sx = slack * box.w; const sy = slack * box.h;
  const x = Math.min(Math.max(box.x, base.x - sx), base.x + base.w - box.w + sx);
  const y = Math.min(Math.max(box.y, base.y - sy), base.y + base.h - box.h + sy);
  return { x: round1(x), y: round1(y), w: round1(box.w), h: round1(box.h) };
}

const ICON = {
  meet: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  people: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14c2.4.2 4 1.7 4.5 4.5"/></svg>',
  papers: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
  saved: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 3h10v18l-5-4-5 4z"/></svg>',
  all: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><circle cx="4.5" cy="5" r="2"/><circle cx="19.5" cy="5" r="2"/><circle cx="4.5" cy="19" r="2"/><circle cx="19.5" cy="19" r="2"/><path d="M6 6.5l4 3.5M18 6.5l-4 3.5M6 17.5l4-3.5M18 17.5l-4-3.5"/></svg>',
  person: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6"/></svg>',
  paper: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
  download: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 19h14"/></svg>',
  scan: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="12" r="3"/></svg>',
  save: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M3 20c.7-3.6 3.2-5.6 6-5.6s5.3 2 6 5.6M18 8v6M15 11h6"/></svg>',
  expand: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  fit: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.5"/></svg>',
  date: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M5 8h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v2M11 3v2"/></svg>',
};

const escHtml = escAttr;
/** What the citation mark means: this person cited the centre, or the centre cited them. */
export const citeWords = (centre) => (centre === 'Me' ? 'cited you, or you cited them' : `cited ${centre}, or ${centre} cited them`);

/**
 * The whole "Recommended Pairs" block: tiles, tabs, the map with zoom buttons and the legend. The pair card below
 * it carries delete, coffee and save; the map shows them (gone, red dot, solid outline).
 * show: 'all' | 'coffee' | 'saved' (focus on that group;
 * everyone else fades, so the map keeps its shape).
 */
export function networkPanelHtml(net, { meName = '', isNew = true, show = 'all', scanHref = '#/scan', expanded = false, added = 0, collaborators = 0 } = {}) {
  const c = net.counts;
  const cw = collaborators;
  const tile = (icon, n, label, cls = '') => `<div class="nw-tile${cls}"><span class="nw-tile-icon">${icon}</span><span class="nw-tile-n">${n}</span><span class="nw-tile-label">${label}</span></div>`;
  const tab = (id, icon, label, n = null) => `<button type="button" class="nw-tab" role="tab" data-nw-show="${id}" aria-selected="${show === id}"${n == null ? '' : ` aria-label="${label}: ${n}"`}>${icon}<span>${label}</span>${n == null ? '' : `<span class="nw-tab-n">${n}</span>`}</button>`;
  const small = (svg) => svg.replace('width="20" height="20"', 'width="18" height="18"');
  // focus filters: when nobody is marked yet, the faded map says how to mark someone
  const empty = (id, text, n) => (n ? '' : `<p class="nw-filter-empty" data-for="${id}">${text}</p>`);
  const total = `${net.people.length} ${net.people.length === 1 ? 'person' : 'people'} · ${net.hubs.length} ${net.hubs.length === 1 ? 'topic' : 'topics'}`;
  return `<section class="nw" id="nwPanel" aria-labelledby="nwHead">
    <h3 id="nwHead" class="nw-head">Sample connections to begin with</h3>
    <div class="nw-tiles" role="list">
      <div role="listitem">${tile(ICON.date, c.coffee, 'coffee', ' is-key')}</div>
      <div role="listitem">${tile(ICON.people, c.people, c.people === 1 ? 'person' : 'people')}</div>
      <div role="listitem">${tile(ICON.saved, c.saved, 'saved')}</div>
    </div>
    <div class="nw-bar">
      <div class="nw-tabs" role="tablist" aria-label="Show on the map">
        ${tab('all', ICON.all, 'All')}${tab('coffee', small(ICON.date), 'Coffee', c.coffee)}${tab('saved', small(ICON.saved), 'Saved', c.saved)}
      </div>
      <div class="nw-export">
        <button type="button" class="nw-iconbtn" data-nw-export aria-haspopup="menu" aria-expanded="false" aria-controls="nwExportMenu" aria-label="Save this map">${ICON.download}</button>
        <div class="nw-export-menu" id="nwExportMenu" role="menu" aria-label="Save this map as" hidden>
          <button type="button" role="menuitem" data-nw-save="png">Image <small>PNG</small></button>
          <button type="button" role="menuitem" data-nw-save="csv">Spreadsheet <small>CSV</small></button>
          <button type="button" role="menuitem" data-nw-save="json">Data file <small>JSON</small></button>
        </div>
      </div>
      <a class="nw-iconbtn" href="${escHtml(scanHref)}" aria-label="Scan a badge to find someone">${ICON.scan}</a>
    </div>
    <div class="nw-canvas${expanded ? ' is-expanded' : ''}" data-show="${escHtml(show)}"${expanded ? ' role="dialog" aria-modal="true" aria-label="Sample connections to begin with map, full screen"' : ''}>
      <div class="nw-canvas-bar">
        <span class="nw-canvas-title">${expanded ? 'Sample connections to begin with' : ''}</span>
        <span class="nw-grow-note" role="status" aria-label="${escHtml(`On the map: ${total}`)}">${escHtml(total)}</span>
        <button type="button" class="nw-iconbtn nw-small" data-nw-fit aria-label="Fit the whole map">${ICON.fit}</button>
        <button type="button" class="nw-iconbtn nw-small" data-nw-expand aria-pressed="${expanded}" aria-label="${expanded ? 'Close full screen' : 'Open the map full screen'}">${expanded ? ICON.close : ICON.expand}</button>
      </div>
      ${empty('coffee', 'No coffee planned yet. Tap the cup on a pair card to plan one.', c.coffee)}${empty('saved', 'No one saved yet. Tap the bookmark on a pair card to save someone.', c.saved)}
      ${networkSvg(net, { meName, isNew })}
      <div class="nw-zoom nw-zoom-float" role="group" aria-label="Zoom the map">
        <button type="button" class="nw-zoom-btn" data-nw-zoom="out" aria-label="Zoom out">−</button>
        <button type="button" class="nw-zoom-btn" data-nw-zoom="in" aria-label="Zoom in">+</button>
      </div>
    </div>
    <div class="nw-under">
      <ul class="nw-legend" aria-label="Map key">
        <li><span class="nw-key nw-key-picked" aria-hidden="true"></span>connected by you</li>
        <li><span class="nw-key nw-key-saved" aria-hidden="true"></span>saved</li>
        <li><span class="nw-key nw-key-not" aria-hidden="true"></span>not saved yet</li>
        <li><span class="nw-key nw-key-dot" aria-hidden="true"></span>coffee planned</li>
        <li><span class="nw-key nw-key-current" aria-hidden="true"></span>this pair</li>
        <li><span class="nw-key nw-key-cw" aria-hidden="true"></span>already wrote with the centre</li>
        ${(net.links || []).length ? '<li><span class="nw-key nw-key-co" aria-hidden="true"></span>wrote a paper together</li>' : ''}
        ${net.people.some((p) => p.cite) ? `<li><span class="nw-key nw-key-ct" aria-hidden="true"></span>${escHtml(citeWords(net.meLabel))} (OpenAlex)</li>` : ''}
        ${(net.citeLinks || []).length || (net.path || []).length ? '<li><span class="nw-key nw-key-cl" aria-hidden="true"></span>cites or is cited by</li>' : ''}
        ${(net.path || []).length && net.pathTo ? '<li><span class="nw-key nw-key-br" aria-hidden="true"></span>go-between: links the centre and this pair by citation</li>' : ''}
      </ul>
    </div>
    <p class="nw-hint">The map keeps everyone you have seen for this person: <b>Next</b> adds the next person, and their topic if it is new. Pinch or use − / + to zoom; drag the map to move it. A dotted line joins two people who wrote a paper together; a blue line joins two people linked by citation. On a 2-hop pair, small go-between dots sit halfway to the person on the card: they are not matches, just the people whose citations link the two. <button type="button" class="linkish" data-nw-reset>Start the map again</button></p>
    ${cw ? `<p class="nw-cw-note"><span class="cw-dot" aria-hidden="true"></span>${cw} ${cw === 1 ? 'match has' : 'matches have'} already written a paper with ${escHtml(meName || 'you')}. <button type="button" class="linkish" data-nw-remove-cowrote>Remove ${cw === 1 ? 'them' : `all ${cw}`}</button></p>` : ''}
  </section>`;
}
