/**
 * Citation network from OpenAlex (api.openalex.org) for the Community view.
 *
 * For a centre person: find their OpenAlex author id from their own CHI 2023–2026 paper titles, read their works,
 * then count, among CHI 2023–2026 authors,
 *   - who cites the centre (authors of works that cite the centre's works), and
 *   - whom the centre cites (authors of works in the centre's reference lists).
 * OpenAlex authors are matched to CHI authors by name, so a common name can be a different person.
 *
 * Requests go only to api.openalex.org. The user's API key (optional; OpenAlex gives keyless requests a small shared
 * daily budget) is sent as api_key. `fetchJson` is injectable for tests.
 */

export const OPENALEX = 'https://api.openalex.org';
const BATCH = 50;           // ids per OR filter
const MAX_WORKS = 200;      // centre's works read
const MAX_REFS = 600;       // referenced works looked up
const MAX_CITING_PAGES = 6; // pages of citing works (200 each)

export const foldName = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z\s-]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();

/** "J. Smith" and "Jane Smith" agree; so do "Jane A. Smith" and "Jane Smith". Pure. */
export function sameName(a, b) {
  const x = foldName(a).split(' ').filter(Boolean);
  const y = foldName(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  if (x[x.length - 1] !== y[y.length - 1]) return false;
  const fx = x[0]; const fy = y[0];
  return fx === fy || (fx.length === 1 && fy.startsWith(fx)) || (fy.length === 1 && fx.startsWith(fy));
}

const shortId = (id) => String(id || '').replace(/^https?:\/\/openalex\.org\//, '');

export function apiUrl(path, params = {}, key = '') {
  const u = new URL(path, OPENALEX);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  if (key) u.searchParams.set('api_key', key);
  return u.toString();
}

export async function defaultFetchJson(url, { signal } = {}) {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (res.status === 401 || res.status === 403) throw new Error('OpenAlex did not accept the API key.');
  if (res.status === 429) throw new Error('OpenAlex daily budget used up. Try again tomorrow, or add your own API key.');
  if (!res.ok) throw new Error(`OpenAlex answered ${res.status}.`);
  return res.json();
}

/**
 * Index CHI people by folded name (their main name and every spelling seen). Returns name → [person keys].
 * Pure apart from reading `people`.
 */
export function nameIndex(people) {
  const idx = new Map();
  const add = (name, key) => {
    const f = foldName(name);
    if (!f) return;
    const list = idx.get(f) || [];
    if (!list.includes(key)) list.push(key);
    idx.set(f, list);
  };
  for (const p of people) {
    add(p.name, p.key);
    if (p.variants) for (const v of p.variants.keys()) add(v, p.key);
  }
  return idx;
}

/** Count CHI people among the authorships of `works`, skipping the centre. Returns Map key → count. Pure. */
export function countPeople(works, idx, { skipAuthorIds = new Set(), skipKeys = new Set() } = {}) {
  const counts = new Map();
  for (const w of works) {
    const seen = new Set();
    for (const a of w.authorships || []) {
      if (skipAuthorIds.has(shortId(a.author?.id))) continue;
      const names = [a.author?.display_name, a.raw_author_name].filter(Boolean);
      let keys = null;
      for (const n of names) { keys = idx.get(foldName(n)); if (keys) break; }
      if (!keys || keys.length !== 1) continue; // unknown, or two CHI people with that name: skip rather than guess
      const k = keys[0];
      if (skipKeys.has(k) || seen.has(k)) continue;
      seen.add(k);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return counts;
}

/**
 * Find the centre's OpenAlex author ids from their CHI paper titles. OpenAlex sometimes splits one person into
 * several author profiles, so every profile that matches their name on one of their own CHI papers is kept.
 * Returns [{ id, name, n }] (most papers first), or [].
 */
export async function findAuthorIds(person, titles, { key = '', fetchJson = defaultFetchJson, signal } = {}) {
  const votes = new Map();
  for (const title of titles.slice(0, 5)) {
    const q = String(title).replace(/[:,|!?"()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) continue;
    const data = await fetchJson(apiUrl('/works', { search: q, per_page: 3, select: 'id,title,authorships' }, key), { signal });
    for (const w of data.results || []) {
      if (foldName(w.title) !== foldName(title)) continue;
      for (const a of w.authorships || []) {
        const n = a.author?.display_name || a.raw_author_name;
        if (a.author?.id && (sameName(n, person.name) || [...(person.variants?.keys() || [])].some((v) => sameName(n, v)))) {
          const id = shortId(a.author.id);
          const v = votes.get(id) || { id, name: a.author.display_name, n: 0 };
          v.n += 1;
          votes.set(id, v);
        }
      }
    }
  }
  return [...votes.values()].sort((a, b) => b.n - a.n);
}

/**
 * The centre's citation network among CHI people.
 * Returns { authorId, authorName, works, citedBy: [[key, n]], cites: [[key, n]] }, most citations first.
 */
export async function citationNetwork(person, { titles = [], people = [], key = '', fetchJson = defaultFetchJson, signal, onProgress = () => {} } = {}) {
  onProgress('Finding them on OpenAlex…');
  const authors = await findAuthorIds(person, titles, { key, fetchJson, signal });
  if (!authors.length) throw new Error(`Could not find ${person.name} on OpenAlex from their CHI paper titles.`);
  const ids = authors.map((a) => a.id);
  const idx = nameIndex(people);
  const skip = { skipAuthorIds: new Set(ids), skipKeys: new Set([person.key]) };

  onProgress('Reading their papers…');
  const mine = await fetchJson(apiUrl('/works', { filter: `author.id:${ids.join('|')}`, per_page: MAX_WORKS, sort: 'publication_date:desc', select: 'id,referenced_works' }, key), { signal });
  const works = mine.results || [];
  const workIds = works.map((w) => shortId(w.id));
  const refIds = [...new Set(works.flatMap((w) => (w.referenced_works || []).map(shortId)))].slice(0, MAX_REFS);

  onProgress('Reading who cites them…');
  const citing = [];
  for (let i = 0; i < workIds.length && citing.length < MAX_CITING_PAGES * 200; i += BATCH) {
    const filter = `cites:${workIds.slice(i, i + BATCH).join('|')}`;
    // page numbers, not cursors: OpenAlex allows them without a key
    for (let page = 1; page <= MAX_CITING_PAGES && citing.length < MAX_CITING_PAGES * 200; page += 1) {
      const data = await fetchJson(apiUrl('/works', { filter, per_page: 200, page, select: 'id,authorships' }, key), { signal });
      const got = data.results || [];
      citing.push(...got);
      if (got.length < 200) break;
    }
  }

  onProgress('Reading whom they cite…');
  const cited = [];
  for (let i = 0; i < refIds.length; i += BATCH) {
    const data = await fetchJson(apiUrl('/works', { filter: `openalex_id:${refIds.slice(i, i + BATCH).join('|')}`, per_page: BATCH, select: 'id,authorships' }, key), { signal });
    cited.push(...(data.results || []));
  }

  const sorted = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return {
    authorIds: ids,
    authorName: authors[0].name,
    works: works.length,
    citedBy: sorted(countPeople(citing, idx, skip)),
    cites: sorted(countPeople(cited, idx, skip)),
  };
}

/**
 * Citation hops between the centre and another person, from their citation results ({ citedBy, cites } as
 * [[key, n]]; either may be null when not looked up). Links go either way (cites or is cited by).
 * Returns { hops: 1 | 2 | 3, direct: { theyCite, centreCites }, via: [{ key, n }] } where 3 means "more than 2",
 * or null when it cannot be told yet (the other person not looked up and no direct link). Pure.
 */
export function citationHops(centreKey, centre, otherKey, other) {
  if (!centre) return null;
  const count = (list, key) => (list || []).find(([k]) => k === key)?.[1] || 0;
  const theyCite = Math.max(count(centre.citedBy, otherKey), other ? count(other.cites, centreKey) : 0);
  const centreCites = Math.max(count(centre.cites, otherKey), other ? count(other.citedBy, centreKey) : 0);
  if (theyCite || centreCites) return { hops: 1, direct: { theyCite, centreCites }, via: [] };
  if (!other) return null;
  const near = (d) => {
    const m = new Map();
    for (const [k, n] of [...(d.citedBy || []), ...(d.cites || [])]) m.set(k, (m.get(k) || 0) + n);
    return m;
  };
  const a = near(centre); const b = near(other);
  const via = [...a.keys()].filter((k) => b.has(k) && k !== centreKey && k !== otherKey)
    .map((k) => ({ key: k, n: Math.min(a.get(k), b.get(k)) }))
    .sort((x, y) => y.n - x.n);
  return { hops: via.length ? 2 : 3, direct: { theyCite: 0, centreCites: 0 }, via };
}
