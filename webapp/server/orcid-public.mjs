/**
 * Public ORCID name lookup for Connections → From (issue #167, point 1).
 *
 *   GET /api/v1/orcid/:id  → { orcid, found, name, namePublic }
 *
 * Reads only https://pub.orcid.org/v3.0/{id}/person (the public API: no key, no sign-in), so anyone with an
 * ORCID iD can be From. The iD's format and check digit are verified before any request. Nothing is stored
 * on disk; answers are kept in memory for an hour. A private name comes back as name '' and is never guessed.
 */
import { isValidOrcid, orcidNameFromPerson } from '../public/js/connections/orcid-input.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const TTL_MS = 60 * 60 * 1000;
const cache = new Map();
const hits = new Map();

export function _resetOrcidPublicForTesting() { cache.clear(); hits.clear(); }

function assertQuota(key, limit = 30, windowMs = 60 * 1000) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) throw fail(429, 'Too many ORCID lookups. Please wait a minute.');
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
}

function pubBase(env) {
  const base = String(env?.ORCID_BASE_URL || '').trim();
  return base.includes('sandbox.') ? 'https://pub.sandbox.orcid.org/v3.0' : 'https://pub.orcid.org/v3.0';
}

/** Handle /orcid/:id under /api/v1. Returns null for other paths, else { status, body }. */
export async function handleOrcidPublic(req, path, { env = process.env, fetchImpl = fetch } = {}) {
  const m = /^\/orcid\/([^/]+)$/.exec(path);
  if (!m) return null;
  if (req.method !== 'GET') return { status: 405, body: { error: 'Method not allowed' } };
  const orcid = decodeURIComponent(m[1]).toUpperCase();
  if (!isValidOrcid(orcid)) return { status: 400, body: { error: 'Not a valid ORCID iD.' } };
  const hit = cache.get(orcid);
  if (hit && Date.now() - hit.at < TTL_MS) return { status: 200, body: hit.body };
  assertQuota(String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim());
  let res;
  try {
    res = await fetchImpl(`${pubBase(env)}/${orcid}/person`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch { throw fail(503, 'ORCID could not be reached. Please try again.'); }
  let body;
  if (res.status === 404 || res.status === 410) body = { orcid, found: false, name: '', namePublic: false };
  else if (!res.ok) throw fail(502, 'ORCID did not answer. Please try again.');
  else {
    let json;
    try { json = await res.json(); } catch { throw fail(502, 'ORCID sent an unreadable answer.'); }
    const name = orcidNameFromPerson(json);
    body = { orcid, found: true, name, namePublic: Boolean(name) };
  }
  cache.set(orcid, { at: Date.now(), body });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return { status: 200, body };
}
