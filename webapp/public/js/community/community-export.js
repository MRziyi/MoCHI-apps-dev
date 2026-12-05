/**
 * Save the Community map for the user study (issue #119): an image of the whole map, a CSV (one row per person,
 * for spreadsheets) and a JSON record: who is on it, which topics, which recommendation scope, and why each person
 * was suggested.
 *
 * Everything stays on the device: the files are downloaded (or handed to the phone's share sheet). Nothing is sent.
 * mapExportData(), mapCsv() and exportFileBase() are pure; svgMarkup() and saveMapFiles() need a browser.
 */

export const EXPORT_VERSION = 1;

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const slug = (s) => String(s || 'map').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'map';

/** "mochi-map-yun-huang-complement-20261129-1530" */
export function exportFileBase(centreName, lens, now = new Date()) {
  return `mochi-map-${slug(centreName)}-${slug(lens)}-${stamp(now)}`;
}

/**
 * The map as data. net: from layoutNetwork(buildNetwork(...)); matches: the cards behind it (for reasons).
 * Returns a plain object, safe to JSON.stringify.
 */
export function mapExportData({ centre, net, matches = [], lens = 'common', lensLabel = '', newOnly = true, picked = [], edition = '', show = 'all', now = new Date() }) {
  const byKey = new Map(matches.map((m) => [m.other.key, m]));
  const order = new Map(matches.map((m, i) => [m.other.key, i + 1]));
  const hubOf = new Map(net.hubs.map((h) => [h.ti, h.label]));
  return {
    app: 'MoCHI Community', version: EXPORT_VERSION, exportedAt: now.toISOString(), edition,
    centre: centre ? { key: centre.key, name: centre.name } : null,
    scope: { id: lens, label: lensLabel || lens },
    settings: { newConnectionsOnly: Boolean(newOnly), mapFilter: show },
    added: picked.map((p) => ({ key: p.key, name: p.name })),
    counts: { ...net.counts, topics: net.hubs.length },
    topics: net.hubs.map((h) => ({ label: h.label, people: h.members.map((x) => x.person.name) })),
    people: net.people.map((p) => {
      const m = byKey.get(p.key);
      return {
        key: p.key, name: p.name, rank: order.get(p.key) ?? null, topic: hubOf.get(p.ti) ?? null,
        bothWriteAbout: p.topics || [],
        reasons: (m?.reasons || []).map((r) => ({ kind: r.kind, text: r.text })),
        paper: p.paperTitle || net.papers.find((d) => d.key === p.key)?.title || null,
        saved: p.saved, coffee: p.coffee, addedByUser: p.picked, wroteWithCentre: p.cowrote, citationLink: p.cite, current: p.current,
      };
    }),
    wroteTogether: (net.links || []).map((l) => [l.a.name, l.b.name]),
    citationLinks: (net.citeLinks || []).map((l) => [l.a.name, l.b.name]),
  };
}

/** One CSV cell: quoted when it holds a comma, quote or line break. Lists are joined with " | " (reasons contain "; "). */
const cell = (v) => {
  const t = v == null ? '' : Array.isArray(v) ? v.join(' | ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
export const CSV_COLUMNS = ['exported_at', 'edition', 'centre', 'centre_key', 'scope', 'scope_label', 'new_connections_only', 'map_filter',
  'added_by_user', 'rank', 'name', 'key', 'topic', 'both_write_about', 'reasons', 'reason_kinds', 'paper', 'saved', 'coffee',
  'added', 'wrote_with_centre', 'citation_link', 'current_pair', 'wrote_together_on_map', 'citation_link_on_map'];

/**
 * The same map as a CSV: one row per person on the map, each row also carrying the participant's settings, so
 * files from many participants can be stacked into one table. Starts with a byte-order mark so Excel reads UTF-8.
 */
export function mapCsv(data) {
  const partners = (pairs, name) => pairs.filter((p) => p.includes(name)).map((p) => (p[0] === name ? p[1] : p[0]));
  const rows = data.people.map((p) => [
    data.exportedAt, data.edition, data.centre?.name, data.centre?.key, data.scope.id, data.scope.label, data.settings.newConnectionsOnly,
    data.settings.mapFilter, data.added.map((x) => x.name), p.rank, p.name, p.key, p.topic, p.bothWriteAbout,
    p.reasons.map((r) => r.text), p.reasons.map((r) => r.kind), p.paper, p.saved, p.coffee, p.addedByUser, p.wroteWithCentre,
    p.citationLink, p.current, partners(data.wroteTogether, p.name), partners(data.citationLinks, p.name),
  ].map(cell).join(','));
  return `\ufeff${[CSV_COLUMNS.join(','), ...rows].join('\r\n')}\r\n`;
}

// ---------- browser only ----------

const STYLE_PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap',
  'stroke-linejoin', 'paint-order', 'letter-spacing', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'display', 'visibility'];

/**
 * A standalone SVG string of the whole map: CSS styles copied inline (the page's stylesheet is not in the file),
 * the full map (not the current zoom), and a fixed pixel size.
 */
export function svgMarkup(svg, { width = 1600 } = {}) {
  // people fade in when they join the map: finish those animations first, or the copy catches them half-visible
  try { (svg.getAnimations ? svg.getAnimations({ subtree: true }) : []).forEach((a) => a.finish()); } catch { /* not supported */ }
  const clone = svg.cloneNode(true);
  const src = [svg, ...svg.querySelectorAll('*')];
  const dst = [clone, ...clone.querySelectorAll('*')];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const out = dst[i];
    const css = STYLE_PROPS.map((k) => `${k}:${cs.getPropertyValue(k)}`).join(';');
    out.setAttribute('style', css);
    out.removeAttribute('class');
  });
  const base = (svg.dataset.base || svg.getAttribute('viewBox')).split(' ').map(Number);
  const height = Math.round(width * base[3] / base[2]);
  clone.setAttribute('viewBox', base.join(' '));
  clone.setAttribute('width', width); clone.setAttribute('height', height);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return { markup: new XMLSerializer().serializeToString(clone), width, height };
}

/** PNG of the map with a header (centre, scope, date). Resolves to a Blob. */
export async function mapPngBlob(svg, { title = '', subtitle = '', width = 1600, background = '#fbf7f2', ink = '#13294b' } = {}) {
  const { markup, height } = svgMarkup(svg, { width });
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const head = 110;
    const c = document.createElement('canvas');
    c.width = width; c.height = height + head;
    const g = c.getContext('2d');
    g.fillStyle = background; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = ink; g.textBaseline = 'top';
    g.font = '700 40px Inter, system-ui, sans-serif'; g.fillText(title, 40, 28, width - 80);
    g.font = '500 24px Inter, system-ui, sans-serif'; g.globalAlpha = 0.75; g.fillText(subtitle, 40, 76, width - 80); g.globalAlpha = 1;
    g.drawImage(img, 0, head, width, height);
    return await new Promise((res) => c.toBlob(res, 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

/** Hand the files to the phone's share sheet (touch devices), else download them one by one. */
export async function saveMapFiles(files) {
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files, title: files[0].name }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    await new Promise((r) => setTimeout(r, 350)); // some browsers drop a second download started at the same moment
  }
  return 'downloaded';
}
