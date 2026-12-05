/**
 * Opt-in "at CHI'27" presence, keyed by ORCID iD from the existing sign-in session (Refs #147).
 *
 * Stored in one JSON file (same directory as profiles: MOCHI_DATA_DIR, else /home/data/mochi on
 * Azure, else webapp/.data). No new Azure resources. Each record holds only:
 *   { orcid, name, affiliation, optedIn, seenAt }
 * Never stored: email, tokens, plans, scans, or anyone who has not opted in as a public listing.
 * Default is off. People can turn the toggle off or DELETE the record to remove themselves.
 *
 * A listing is public only when optedIn is true and seenAt is within PRESENCE_TTL_DAYS (default 7).
 *
 * API (under /api/v1):
 *   GET    /presence       public list of opted-in, unexpired people (id, public name, affiliation)
 *   GET    /me/presence    signed in → own record (including optedIn: false)
 *   PUT    /me/presence    signed in, same-site → { optedIn, affiliation? }
 *   DELETE /me/presence    signed in, same-site → removes the record
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authSettings, readSessionValue, parseCookies, COOKIE_NAME, assertSameOrigin } from './auth.mjs';

const fail = (status, message, details = null) => Object.assign(new Error(message), { status, details });
const WEBAPP = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TTL_DAYS = 7;
const AFF_MAX = 200;

export function presenceTtlDays(env = process.env) {
  const n = Number(env.PRESENCE_TTL_DAYS);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 365) : DEFAULT_TTL_DAYS;
}

export function presenceFile(env = process.env) {
  const dir = String(env.MOCHI_DATA_DIR || '').trim()
    || (env.WEBSITE_SITE_NAME ? '/home/data/mochi' : join(WEBAPP, '.data'));
  return join(dir, 'presence.json');
}

export function createPresenceStore(file) {
  let data = null;
  let chain = Promise.resolve();
  async function load() {
    if (data) return data;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      data = parsed && typeof parsed.people === 'object' ? parsed : { version: 1, people: {} };
    } catch (err) {
      if (err.code !== 'ENOENT') throw fail(500, 'Presence store could not be read.');
      data = { version: 1, people: {} };
    }
    return data;
  }
  async function save() {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await rename(tmp, file);
  }
  const serial = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };
  return {
    file,
    async get(orcid) { return (await load()).people[orcid] || null; },
    async all() { return Object.values((await load()).people); },
    put(orcid, record) { return serial(async () => { (await load()).people[orcid] = record; await save(); return record; }); },
    remove(orcid) { return serial(async () => { const d = await load(); const had = Boolean(d.people[orcid]); delete d.people[orcid]; if (had) await save(); return had; }); },
  };
}

const stores = new Map();
const writes = new Map();
function storeFor(env) {
  const file = presenceFile(env);
  if (!stores.has(file)) stores.set(file, createPresenceStore(file));
  return stores.get(file);
}
export function _resetPresenceForTesting() { stores.clear(); writes.clear(); }

function assertWriteQuota(orcid, limit = 30, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const row = writes.get(orcid) || [];
  const recent = row.filter((t) => now - t < windowMs);
  recent.push(now);
  writes.set(orcid, recent);
  if (writes.size > 5000) writes.clear();
  if (recent.length > limit) throw fail(429, 'Too many presence updates. Please wait a few minutes.');
}

export function cleanAffiliation(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw fail(400, 'affiliation must be a string', { field: 'affiliation' });
  const s = value.replace(/\s+/g, ' ').trim().slice(0, AFF_MAX);
  return s;
}

export function isFresh(record, { ttlDays, now = Date.now() } = {}) {
  if (!record || !record.optedIn || !record.seenAt) return false;
  const seen = Date.parse(record.seenAt);
  if (!Number.isFinite(seen)) return false;
  return (now - seen) <= ttlDays * 24 * 60 * 60 * 1000;
}

/** Public listing fields only. Never include opted-out or expired records. */
export function publicView(record) {
  return {
    orcid: record.orcid,
    name: record.name || '',
    affiliation: record.affiliation || '',
  };
}

export async function listPublic(store, { ttlDays, now } = {}) {
  const all = await store.all();
  return all.filter((r) => isFresh(r, { ttlDays, now })).map(publicView);
}

function sessionOf(req, env) {
  const s = authSettings(env);
  if (!s.enabled) return { settings: s, session: null };
  const session = readSessionValue(parseCookies(req.headers.cookie)[COOKIE_NAME], s.secret);
  return { settings: s, session };
}

function ownView(session, rec) {
  return {
    orcid: session.orcid,
    name: (rec && rec.name) || session.name || '',
    affiliation: (rec && rec.affiliation) || '',
    optedIn: Boolean(rec && rec.optedIn),
    seenAt: rec && rec.optedIn ? rec.seenAt : null,
    saved: Boolean(rec),
  };
}

/**
 * Answer a presence API call. Returns { status, body } or null if the path is not ours.
 */
export async function handlePresence(req, path, { readBody, env = process.env, now = Date.now() } = {}) {
  const store = storeFor(env);
  const ttlDays = presenceTtlDays(env);

  if (req.method === 'GET' && path === '/presence') {
    return { status: 200, body: { people: await listPublic(store, { ttlDays, now }), ttlDays } };
  }

  if (path !== '/me/presence') return null;

  const { settings, session } = sessionOf(req, env);
  if (!settings.enabled) throw fail(503, 'Sign-in is not available on this deployment.');
  if (!session) throw fail(401, 'Please sign in with ORCID first.');

  if (req.method === 'GET') {
    const rec = await store.get(session.orcid);
    // A signed-in, already opted-in visit counts as "seen" so the TTL tracks recent use.
    if (isFresh(rec, { ttlDays, now }) || (rec && rec.optedIn)) {
      if (rec.optedIn) {
        const fresh = { ...rec, name: session.name || rec.name || '', seenAt: new Date(now).toISOString() };
        // Only persist a bump when still opted in; do not revive an expired opted-in flag without a PUT.
        if (isFresh(rec, { ttlDays, now })) await store.put(session.orcid, fresh);
        else {
          // Expired: keep optedIn true in the file but do not list, and do not silently refresh.
          return { status: 200, body: { presence: ownView(session, rec), expired: true, ttlDays } };
        }
        return { status: 200, body: { presence: ownView(session, fresh), ttlDays } };
      }
    }
    return { status: 200, body: { presence: ownView(session, rec), ttlDays } };
  }

  if (req.method === 'PUT') {
    assertSameOrigin(req, env);
    assertWriteQuota(session.orcid);
    const body = readBody ? await readBody(req) : {};
    if (!body || typeof body !== 'object') throw fail(400, 'Body must be a JSON object.');
    if (body.optedIn != null && typeof body.optedIn !== 'boolean') throw fail(400, 'optedIn must be true or false', { field: 'optedIn' });
    const prev = await store.get(session.orcid);
    const optedIn = body.optedIn == null ? Boolean(prev && prev.optedIn) : body.optedIn;
    const affiliation = body.affiliation != null ? cleanAffiliation(body.affiliation) : (prev && prev.affiliation) || '';
    const rec = {
      orcid: session.orcid,
      name: session.name || '',
      affiliation,
      optedIn,
      seenAt: optedIn ? new Date(now).toISOString() : (prev && prev.seenAt) || null,
    };
    await store.put(session.orcid, rec);
    return { status: 200, body: { presence: ownView(session, rec), ttlDays } };
  }

  if (req.method === 'DELETE') {
    assertSameOrigin(req, env);
    assertWriteQuota(session.orcid);
    const removed = await store.remove(session.orcid);
    return { status: 200, body: { deleted: removed, presence: ownView(session, null), ttlDays } };
  }

  throw fail(405, 'Method not allowed');
}
