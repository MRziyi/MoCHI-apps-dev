import { foldEmptyHtml } from './saved-people.js';
/**
 * Saved connections (issue #167, points 2–4; #248): kept on this device only.
 * Two kinds of entry share one list:
 *  - one path between From and To (#248): id `conn:<from>><to>#<path key>`, with the people on that path. The star on
 *    the path caption saves only that path; the pair header's Save all saves every path shown.
 *  - a From + To pair: id `conn:<from>><to>` (a recommendation card, a pair with no path yet, and entries stored
 *    before #248). These still list, open and remove as before.
 * The Saved connections fold lists the saved paths and draws the one picked (#275); the caption star on a path unsaves it.
 * On any map, the links of a saved path are drawn in the Saved blue (savedPathEdges).
 * localStorage key starts with "mochi." so Settings → Forget everything removes it.
 */
export const SAVED_CONNECTIONS_KEY = 'mochi.saved-connections.v1';
const MAX = 200;


const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Stable key for a person in a pair: the ORCID iD when there is one, else the programme id, else the name. */
export function personKey(person) {
  if (!person) return '';
  if (person.attendeeId) return String(person.attendeeId);
  if (person.orcid) return `orcid:${String(person.orcid).toUpperCase()}`;
  if (person.id) return String(person.id);
  return `name:${fold(person.name)}`;
}

/** Same pair, same id; From → To order matters (the path is read from From). */
export function connectionId(from, to) {
  const a = personKey(from), b = personKey(to);
  return a && b ? `conn:${a}>${b}` : '';
}

/** Short stable key for one path (the person ids in order): FNV-1a, base 36. */
export function pathKey(ids) {
  const text = (Array.isArray(ids) ? ids : []).map(String).join('\u0001');
  if (!text) return '';
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** One path's id: the pair id plus `#<path key>`. '' without both people or a path. */
export function pathConnectionId(from, to, ids) {
  const pair = connectionId(from, to), key = pathKey(ids);
  return pair && key ? `${pair}#${key}` : '';
}

/** The pair part of any saved-connection id (a path id or a pair id). */
export function pairIdOf(id) { return String(id || '').split('#')[0]; }

/** True for a one-path entry (#248); false for a pair entry, including entries stored before #248. */
export function isPathEntry(entry) { return Boolean(entry && String(entry.id || '').includes('#') && Array.isArray(entry.pathIds)); }

const SEP = '\u0001';
const edgeKey = (a, b) => (String(a) < String(b) ? `${a}${SEP}${b}` : `${b}${SEP}${a}`);
/**
 * Which drawn links belong to a saved path. A path on the map counts only when its exact id sequence (From first, To
 * last) is a saved path entry; then every link along it is saved. A link shared with a path that is not saved, but
 * not on any saved path, stays plain.
 * edges: layout edges ({ index, a: { id }, b: { id } } or { index, from, to }); paths: the id lists drawn on the map;
 * entries: savedConnections.list(). Returns a Set of edge indices.
 */
export function savedPathEdges(edges = [], paths = [], entries = []) {
  const saved = new Set((entries || []).filter(isPathEntry).map((e) => e.pathIds.map(String).join(SEP)));
  const keys = new Set();
  for (const p of paths || []) {
    if (!Array.isArray(p) || p.length < 2 || !saved.has(p.map(String).join(SEP))) continue;
    for (let i = 1; i < p.length; i++) keys.add(edgeKey(p[i - 1], p[i]));
  }
  const out = new Set();
  if (!keys.size) return out;
  for (const e of edges || []) {
    const a = e?.a?.id ?? e?.from, b = e?.b?.id ?? e?.to;
    if (a != null && b != null && keys.has(edgeKey(a, b))) out.add(e.index);
  }
  return out;
}

/** The names on a saved path, From first: the names stored with it, else From → To. */
export function savedPathNames(entry) {
  const via = Array.isArray(entry?.via) ? entry.via.map(String).filter(Boolean) : [];
  if (via.length >= 2) return via;
  return [entry?.from?.name, entry?.to?.name].map((n) => String(n || '')).filter(Boolean);
}

const slim = (p) => ({
  id: p.id || null,
  name: String(p.name || ''),
  orcid: p.orcid ? String(p.orcid).toUpperCase() : null,
  affiliation: String(p.affiliation || p.aff || ''),
  chi27: p.source === 'orcid' ? (p.attendeeId ? 'listed' : (p.chi27 || 'unknown')) : 'listed',
  attendeeId: p.source === 'orcid' ? (p.attendeeId || null) : (p.id || null),
});

function readList(storage) {
  try {
    const raw = storage?.getItem(SAVED_CONNECTIONS_KEY);
    const list = raw == null ? [] : JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x) => x && x.id && x.from && x.to) : [];
  } catch { return []; }
}
function writeList(storage, list) {
  try { storage?.setItem(SAVED_CONNECTIONS_KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* storage full or blocked */ }
}

function makeEntry(from, to, ids, extra = {}) {
  const pair = connectionId(from, to);
  const id = ids ? pathConnectionId(from, to, ids) : pair;
  if (!id) return null;
  return {
    id, kind: extra.lens ? 'recommendation' : 'path',
    from: slim(from), to: slim(to),
    ...(ids ? { pathIds: ids.map(String).slice(0, 8), pathKey: pathKey(ids) } : {}),
    lens: extra.lens || null, lensLabel: extra.lensLabel || '',
    via: Array.isArray(extra.via) ? extra.via.map(String).slice(0, 8) : [],
    pathCount: Number.isFinite(extra.pathCount) ? extra.pathCount : null,
    reason: String(extra.reason || '').slice(0, 280),
    at: extra.at || new Date().toISOString(),
  };
}

export function createSavedConnections(storage = globalThis.localStorage) {
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) { try { fn(); } catch { /* */ } } };
  const api = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    list() { return readList(storage); },
    isSaved(from, to) { const id = connectionId(from, to); return !!id && readList(storage).some((x) => x.id === id); },
    /** extra: { lens, lensLabel, via: [names], pathCount, reason } — what the card or path showed when saved. */
    save(from, to, extra = {}) {
      const entry = makeEntry(from, to, null, extra);
      if (!entry) return null;
      writeList(storage, [entry, ...readList(storage).filter((x) => x.id !== entry.id)]);
      emit();
      return entry;
    },
    /** One path (#248). ids: the person ids on the path, From first. */
    isPathSaved(from, to, ids) { const id = pathConnectionId(from, to, ids); return !!id && readList(storage).some((x) => x.id === id); },
    savePath(from, to, ids, extra = {}) {
      const entry = makeEntry(from, to, ids, extra);
      if (!entry) return null;
      writeList(storage, [entry, ...readList(storage).filter((x) => x.id !== entry.id)]);
      emit();
      return entry;
    },
    togglePath(from, to, ids, extra = {}) {
      if (api.isPathSaved(from, to, ids)) { api.remove(pathConnectionId(from, to, ids)); return false; }
      return Boolean(api.savePath(from, to, ids, extra));
    },
    /** How many of these paths are saved: { saved, total, all, some }. paths: [ids, …]. */
    pathsState(from, to, paths = []) {
      const have = new Set(readList(storage).map((x) => x.id));
      const ids = (paths || []).map((p) => pathConnectionId(from, to, p)).filter(Boolean);
      const saved = ids.filter((id) => have.has(id)).length;
      return { saved, total: ids.length, all: ids.length > 0 && saved === ids.length, some: saved > 0 && saved < ids.length };
    },
    /**
     * Save every path shown (#248 Save all), in their order, in one write. Paths already saved keep their entry.
     * items: [{ ids, via }]. A pair entry for the same From → To saved before #248 is replaced: the paths cover it.
     */
    saveAllPaths(from, to, items = [], extra = {}) {
      const list = readList(storage);
      const have = new Set(list.map((x) => x.id));
      const pair = connectionId(from, to);
      const fresh = (items || []).map((it) => (have.has(pathConnectionId(from, to, it.ids)) ? null : makeEntry(from, to, it.ids, { ...extra, via: it.via })))
        .filter(Boolean);
      if (!pair || !fresh.length) return 0;
      const freshIds = new Set(fresh.map((e) => e.id));
      writeList(storage, [...fresh, ...list.filter((x) => !freshIds.has(x.id) && !(x.id === pair && x.kind === 'path'))]);
      emit();
      return fresh.length;
    },
    /** Remove these paths in one write. Returns how many were removed. */
    removePaths(from, to, paths = []) {
      const drop = new Set((paths || []).map((p) => pathConnectionId(from, to, p)).filter(Boolean));
      const list = readList(storage);
      const next = list.filter((x) => !drop.has(x.id));
      if (next.length === list.length) return 0;
      writeList(storage, next); emit();
      return list.length - next.length;
    },
    /** Put back an entry exactly as it was stored (a saved path unstarred on the ↺ map, then starred again). */
    restore(entry) {
      if (!entry?.id || !entry.from || !entry.to) return false;
      writeList(storage, [entry, ...readList(storage).filter((x) => x.id !== entry.id)]);
      emit(); return true;
    },
    remove(id) {
      const list = readList(storage);
      if (!list.some((x) => x.id === id)) return false;
      writeList(storage, list.filter((x) => x.id !== id)); emit(); return true;
    },
    /** Save when unsaved, unsave when saved. Returns the new state. */
    toggle(from, to, extra = {}) {
      if (api.isSaved(from, to)) { api.remove(connectionId(from, to)); return false; }
      return Boolean(api.save(from, to, extra));
    },
    clear() { writeList(storage, []); emit(); },
  };
  return api;
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * "Saved connections" fold (Yun 2026-12-03), above Saved authors and Saved papers: each saved path as its people
 * (A → B → C) and its hops, with Show (draws it on the map) and Remove; Show all for two or more. '' when none.
 */
export function savedConnectionsHtml(entries, { expanded = false } = {}) {
  const list = (entries || []).filter(isPathEntry);
  if (!list.length) return '';
  const rows = list.map((e) => {
    const names = savedPathNames(e);
    const label = names.join(' → ');
    const hops = Math.max(1, names.length - 1);
    return `<li class="cn-saved-row cn-conn-row">
      <div class="cn-saved-who"><strong>${escHtml(label)}</strong><small>${hops} ${hops === 1 ? 'hop' : 'hops'}</small></div>
      <div class="cn-saved-actions"><button type="button" class="cn-saved-btn" data-cn-saved-path="${escHtml(e.id)}" aria-label="Show the connection ${escHtml(label)} on the map">Show</button>
      <button type="button" class="cn-saved-btn is-quiet" data-cn-conn-remove="${escHtml(e.id)}" aria-label="Remove the connection ${escHtml(label)} from saved connections">Remove</button></div></li>`;
  }).join('');
  // Show all sits on the header row, usable with the fold closed. It is a sibling of <details>, not inside <summary>
  // (a button there would also open and close the fold).
  const all = list.length >= 2 ? `<button type="button" class="cn-saved-btn cn-fold-all" data-cn-saved-path-all aria-label="Show all ${list.length} saved connections on the map">Show all</button>` : '';
  return `<div class="cn-fold-wrap has-empty${all ? ' has-all' : ''}"><details class="cn-saved cn-conns" id="cn-conns"${expanded ? ' open' : ''}><summary><span>Saved connections</span><span class="cn-saved-count">${list.length}</span></summary>
    <p class="muted cn-saved-hint">Paths you starred, from A to B through their coauthors.</p>
    <ul>${rows}</ul></details>${all}${foldEmptyHtml('conns', list.length, 'Saved connections')}</div>`;
}
