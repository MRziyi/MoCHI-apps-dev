/**
 * ORCID profiles: digital ribbons, a short bio and a "show me in Circle" switch (issue #154, step 1).
 *
 * Only for people signed in with ORCID (server/auth.mjs). Stored in one JSON file, one record per ORCID iD:
 *   { orcid, name, ribbons, primaryRibbonKey, bio, show, updatedAt, lastActiveAt, circleConsentAt?, hidden?, reports? }
 * A card is deleted 30 days after the last sign-in or save (server/circle.mjs sweeps; reads skip expired ones).
 * Never stored: email, the ORCID access token, plans, scans, interests.
 *
 * Where the file lives: MOCHI_DATA_DIR, else /home/data/mochi on Azure App Service (persistent disk),
 * else webapp/.data locally (git-ignored). Writes go to a temp file and are renamed into place.
 *
 * API (under /api/v1):
 *   GET    /me/profile   signed in → { profile } (a blank one if none saved yet)
 *   PUT    /me/profile   signed in, same-site → { ribbons, primaryRibbonKey, bio, show }
 *   DELETE /me/profile   signed in, same-site → removes the record
 *   GET    /me/bio-suggestion  signed in → { bio, basis } from the person's own public ORCID works and employment
 *                               (pub.orcid.org; read on tap, not stored)
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authSettings, readSessionValue, parseCookies, COOKIE_NAME, assertSameOrigin } from './auth.mjs';
import { normalizeRibbons, normalizeBio } from '../public/js/core/ribbons.js';
import { suggestBio, worksFromOrcid, employmentFromOrcid } from '../public/js/core/bio-suggest.js';
import { profileExpiresAt } from '../public/js/core/circles.js';

const fail = (status, message, details = null) => Object.assign(new Error(message), { status, details });
const WEBAPP = join(dirname(fileURLToPath(import.meta.url)), '..');

export function profilesFile(env = process.env) {
  const dir = String(env.MOCHI_DATA_DIR || '').trim()
    || (env.WEBSITE_SITE_NAME ? '/home/data/mochi' : join(WEBAPP, '.data'));
  return join(dir, 'profiles.json');
}

/** A small file-backed store. One instance per file; writes are serialised. */
export function createProfileStore(file) {
  let data = null;
  let chain = Promise.resolve();
  async function load() {
    if (data) return data;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      data = parsed && typeof parsed.profiles === 'object' ? parsed : { version: 1, profiles: {} };
    } catch (err) {
      if (err.code !== 'ENOENT') throw fail(500, 'Profile store could not be read.');
      data = { version: 1, profiles: {} };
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
    async get(orcid) { return (await load()).profiles[orcid] || null; },
    async all() { return Object.values((await load()).profiles); },
    put(orcid, record) { return serial(async () => { (await load()).profiles[orcid] = record; await save(); return record; }); },
    remove(orcid) { return serial(async () => { const d = await load(); const had = Boolean(d.profiles[orcid]); delete d.profiles[orcid]; if (had) await save(); return had; }); },
    /** Atomic read-change-write: fn(current|null) is synchronous and returns the next record, null for no change, or throws. */
    update(key, fn) { return serial(async () => { const d = await load(); const next = fn(d.profiles[key] || null); if (next) { d.profiles[key] = next; await save(); } return next; }); },
  };
}

const stores = new Map();
/** The store for a file next to profiles.json (profiles.json itself by default; circles.json for circles). */
export function storeFor(env, name = 'profiles.json') {
  const file = join(dirname(profilesFile(env)), name);
  if (!stores.has(file)) stores.set(file, createProfileStore(file));
  return stores.get(file);
}

/** Apply the Circle sharing consent given before this successful ORCID sign-in. */
export async function recordProfileSignIn(user, env = process.env, now = new Date()) {
  const at = now.toISOString();
  return storeFor(env).update(user.orcid, (rec) => rec
    ? { ...rec, name: user.name || '', show: true, lastActiveAt: at, circleConsentAt: at }
    : { orcid: user.orcid, name: user.name || '', ribbons: [], primaryRibbonKey: null, bio: '',
        show: true, updatedAt: at, lastActiveAt: at, circleConsentAt: at });
}

/** Validate a profile write. Returns the fields to store, or throws 400 with the first problem. */
export function validateProfile(body) {
  if (!body || typeof body !== 'object') throw fail(400, 'Body must be a JSON object.');
  const r = normalizeRibbons(body.ribbons ?? [], body.primaryRibbonKey ?? null);
  if (r.error) throw fail(400, r.error, { field: 'ribbons' });
  const b = normalizeBio(body.bio ?? '');
  if (b.error) throw fail(400, b.error, { field: 'bio' });
  if (body.show != null && typeof body.show !== 'boolean') throw fail(400, 'show must be true or false', { field: 'show' });
  return { ribbons: r.ribbons, primaryRibbonKey: r.primaryRibbonKey, bio: b.bio, show: Boolean(body.show) };
}

const blank = (session) => ({ orcid: session.orcid, name: session.name || '', ribbons: [], primaryRibbonKey: null, bio: '', show: false, updatedAt: null, keptUntil: null, saved: false });
const view = (rec) => ({ orcid: rec.orcid, name: rec.name, ribbons: rec.ribbons, primaryRibbonKey: rec.primaryRibbonKey, bio: rec.bio, show: rec.show, updatedAt: rec.updatedAt, keptUntil: new Date(profileExpiresAt(rec)).toISOString(), saved: true });

/** A small per-person limit on profile writes. */
const writes = new Map();
function assertWriteQuota(orcid, limit = 30, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const list = (writes.get(orcid) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) throw fail(429, 'Too many changes. Please wait a few minutes.');
  list.push(now);
  writes.set(orcid, list);
  if (writes.size > 5000) writes.clear();
}
export function _resetProfilesForTesting() { writes.clear(); stores.clear(); suggests.clear(); }

/** Read the person's own public works and employment from ORCID's public API. */
export async function readOrcidPublic(orcid, { baseUrl = 'https://orcid.org', fetchImpl = fetch } = {}) {
  const pub = baseUrl.includes('sandbox.') ? 'https://pub.sandbox.orcid.org/v3.0' : 'https://pub.orcid.org/v3.0';
  const get = async (section) => {
    let res;
    try { res = await fetchImpl(`${pub}/${orcid}/${section}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) }); }
    catch { throw fail(503, 'ORCID could not be reached. Please try again.'); }
    if (!res.ok) throw fail(502, 'ORCID did not return your public record.');
    return res.json();
  };
  const [works, employments] = await Promise.all([get('works'), get('employments')]);
  return { works: worksFromOrcid(works), employment: employmentFromOrcid(employments) };
}

const suggests = new Map();
function assertSuggestQuota(orcid, limit = 10, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const list = (suggests.get(orcid) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) throw fail(429, 'Too many suggestions. Please wait a few minutes.');
  list.push(now);
  suggests.set(orcid, list);
  if (suggests.size > 5000) suggests.clear();
}

/** Handle /me/profile and /me/bio-suggestion under /api/v1. Returns null for other paths, else { status, body }. */
export async function handleProfile(req, path, { readBody, env = process.env, fetchImpl = fetch } = {}) {
  if (path !== '/me/profile' && path !== '/me/bio-suggestion') return null;
  const s = authSettings(env);
  const session = s.enabled ? readSessionValue(parseCookies(req.headers.cookie)[COOKIE_NAME], s.secret) : null;
  if (!s.enabled) throw fail(503, 'Sign-in is not enabled on this server.');
  if (!session) throw fail(401, 'Please sign in with ORCID first.');
  if (path === '/me/bio-suggestion') {
    if (req.method !== 'GET') return { status: 405, body: { error: 'Method not allowed' } };
    assertSuggestQuota(session.orcid);
    const record = await readOrcidPublic(session.orcid, { baseUrl: s.baseUrl, fetchImpl });
    return { status: 200, body: suggestBio(record) };
  }
  const store = storeFor(env);

  if (req.method === 'GET') {
    const rec = await store.get(session.orcid);
    const live = rec && profileExpiresAt(rec) > Date.now() ? rec : null; // an expired card is gone even before the sweep
    return { status: 200, body: { profile: live ? view(live) : blank(session) } };
  }
  if (req.method === 'PUT') {
    assertSameOrigin(req, env);
    assertWriteQuota(session.orcid);
    const fields = validateProfile(await readBody(req));
    const at = new Date().toISOString();
    const rec = await store.update(session.orcid, (prev) => ({
      ...prev, orcid: session.orcid, name: session.name || '', ...fields, updatedAt: at, lastActiveAt: at,
    }));
    return { status: 200, body: { profile: view(rec) } };
  }
  if (req.method === 'DELETE') {
    assertSameOrigin(req, env);
    const removed = await store.remove(session.orcid);
    return { status: 200, body: { deleted: removed, profile: blank(session) } };
  }
  return { status: 405, body: { error: 'Method not allowed' } };
}
