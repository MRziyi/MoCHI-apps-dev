/**
 * Optional sign-in with ORCID (OAuth 2.0 authorization code flow, ORCID Public API, scope /authenticate).
 *
 * The person agrees to share their Circle card, then ORCID sends them back to <site>/auth/orcid/callback with a code.
 * The server swaps the code (with the client secret) for their ORCID iD and name, then sets one signed,
 * HttpOnly cookie. The sign-in hook creates or renews a Circle card. No access tokens or sign-in logs are kept.
 * The session-cookie code follows PR #84 (Google/Microsoft), which this replaces.
 *
 * Off unless the server has all of:
 *   MOCHI_SESSION_SECRET  ≥ 32 random characters (signs the session and state cookies)
 *   ORCID_CLIENT_ID       APP-XXXXXXXXXXXXXXXX from ORCID Developer Tools
 *   ORCID_CLIENT_SECRET   never sent to the browser
 * Optional:
 *   ORCID_BASE_URL        https://orcid.org (default) or https://sandbox.orcid.org
 *   ORCID_REDIRECT_URI    the exact callback registered with ORCID; default <proto>://<host><base>/auth/orcid/callback
 */
import crypto from 'node:crypto';

export const COOKIE_NAME = 'mochi_session';
export const STATE_COOKIE = 'mochi_orcid_state';
export const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;
const STATE_MAX_AGE_SEC = 10 * 60;
const ORCID_ID_RE = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
const MAX_NAME = 80;

const fail = (status, message, details = null) => Object.assign(new Error(message), { status, details });

/** What sign-in is configured from the environment. Secrets are never returned to the browser. */
export function authSettings(env = process.env) {
  const secret = String(env.MOCHI_SESSION_SECRET || '');
  const clientId = String(env.ORCID_CLIENT_ID || '').trim();
  const clientSecret = String(env.ORCID_CLIENT_SECRET || '').trim();
  const baseUrl = (String(env.ORCID_BASE_URL || '').trim() || 'https://orcid.org').replace(/\/+$/, '');
  const redirectUri = String(env.ORCID_REDIRECT_URI || '').trim();
  const enabled = secret.length >= 32 && Boolean(clientId && clientSecret) && /^https:\/\/(sandbox\.)?orcid\.org$/.test(baseUrl);
  return { enabled, secret, clientId, clientSecret, baseUrl, redirectUri, sandbox: baseUrl.includes('sandbox.') };
}

/** Public probe for the Settings card. */
export function publicAuthConfig(env = process.env) {
  const s = authSettings(env);
  return s.enabled ? { enabled: true, providers: ['orcid'], orcidSandbox: s.sandbox } : { enabled: false, providers: [] };
}

/** The ORCID iD checksum (ISO 7064 11,2), so a malformed iD is never put in a session. */
export function isValidOrcid(id) {
  const v = String(id || '');
  if (!ORCID_ID_RE.test(v)) return false;
  const digits = v.replace(/-/g, '');
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(digits[i])) * 2;
  const r = (12 - (total % 11)) % 11;
  return digits[15] === (r === 10 ? 'X' : String(r));
}

/** ORCID's name when it is public and looks like a name; '' otherwise (the card then shows the iD). */
export function cleanName(value) {
  const v = String(value || '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!v || v.length > MAX_NAME || /@|https?:\/\/|www\./i.test(v) || !/\p{L}/u.test(v)) return '';
  return v;
}

/* ── Signed cookie values: base64url(JSON).HMAC ─────────────────────────────── */

const sign = (data, secret) => crypto.createHmac('sha256', secret).update(data).digest('base64url');
const decodePart = (v) => { try { return JSON.parse(Buffer.from(v, 'base64url').toString('utf8')); } catch { return null; } };

function sealed(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(encoded, secret)}`;
}

function unseal(value, secret, now) {
  if (!secret || !value || typeof value !== 'string' || !value.includes('.')) return null;
  const [encoded, signature] = value.split('.', 2);
  const a = Buffer.from(signature || '');
  const b = Buffer.from(sign(encoded, secret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const p = decodePart(encoded);
  return p?.exp && p.exp > now ? p : null;
}

const revoked = new Map(); // jti → exp (seconds); in memory, so a kept cookie works again after a restart (≤ 7 days)

export function createSessionValue(user, secret, now = Math.floor(Date.now() / 1000)) {
  return sealed({ ver: 2, jti: crypto.randomUUID(), provider: 'orcid', orcid: user.orcid, name: user.name || '', iat: now, exp: now + SESSION_MAX_AGE_SEC }, secret);
}

export function readSessionValue(value, secret, now = Math.floor(Date.now() / 1000)) {
  const p = unseal(value, secret, now);
  if (!p || p.provider !== 'orcid' || !isValidOrcid(p.orcid) || revoked.has(p.jti)) return null;
  return p;
}

function revoke(session) {
  const now = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revoked) if (exp <= now) revoked.delete(jti);
  if (session?.jti) revoked.set(session.jti, session.exp);
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) { try { out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim()); } catch { /* bad cookie */ } }
  }
  return out;
}

/** The signed ORCID session for this request, if sign-in is configured. */
export function requestOrcidSession(req, env = process.env) {
  const settings = authSettings(env);
  if (!settings.enabled) return null;
  return readSessionValue(parseCookies(req.headers?.cookie || req.headers?.Cookie)[COOKIE_NAME], settings.secret);
}

const forwarded = (req, name) => String(req.headers[name] || '').split(',')[0].trim();
const protoOf = (req) => forwarded(req, 'x-forwarded-proto') || (req.socket?.encrypted ? 'https' : 'http');
const hostOf = (req) => forwarded(req, 'x-forwarded-host') || String(req.headers.host || '');

function cookie(req, name, value, maxAge, path) {
  return [`${name}=${encodeURIComponent(value)}`, `Max-Age=${maxAge}`, `Path=${path || '/'}`, 'HttpOnly', 'SameSite=Lax',
    ...(protoOf(req) === 'https' ? ['Secure'] : [])].join('; ');
}

/** The callback ORCID returns to; must match a redirect URI registered with ORCID exactly. */
export function redirectUriFor(req, settings, basePath = '') {
  return settings.redirectUri || `${protoOf(req)}://${hostOf(req)}${basePath}/auth/orcid/callback`;
}

/* ── Writes must come from this site ─────────────────────────────────────── */

export function assertSameOrigin(req, env = process.env) {
  let origin = '';
  try { origin = new URL(req.headers.origin || req.headers.referer || '').origin; } catch { origin = ''; }
  if (!origin) throw fail(403, 'Missing Origin header.');
  const allowed = new Set(String(env.MOCHI_TRUSTED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean));
  const host = hostOf(req);
  if (host) allowed.add(`${protoOf(req)}://${host}`);
  if (!allowed.has(origin)) throw fail(403, 'Cross-site requests are not allowed.');
}

/* ── A small per-address limit on sign-in attempts ───────────────────────── */

const attempts = new Map();
function assertQuota(req, limit = 20, windowMs = 10 * 60 * 1000) {
  const ip = forwarded(req, 'x-forwarded-for') || req.socket?.remoteAddress || '?';
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) throw fail(429, 'Too many sign-in attempts. Please wait a few minutes.');
  list.push(now);
  attempts.set(ip, list);
  if (attempts.size > 5000) attempts.clear();
}
export function _resetAuthStateForTesting() { attempts.clear(); revoked.clear(); }

const publicUser = (s) => ({ provider: 'orcid', orcid: s.orcid, name: s.name || '' });

/** Only same-site paths to go back to after sign-in (a Settings hash by default). */
function safeReturn(value) {
  const v = String(value || '');
  return /^#\/[\w\-/?=&.%]*$/.test(v) && v.length <= 200 ? v : '#/settings';
}

/* ── JSON API: /api/v1/auth/{config,session,logout} ──────────────────────── */

/** Returns null when the path is not an auth route, else { status, body, setCookie? }. */
export async function handleAuthApi(req, path, { env = process.env, cookiePath = '/' } = {}) {
  if (!path.startsWith('/auth/')) return null;
  const s = authSettings(env);
  if (req.method === 'GET' && path === '/auth/config') return { status: 200, body: publicAuthConfig(env) };
  if (req.method === 'GET' && path === '/auth/session') {
    const session = s.enabled ? readSessionValue(parseCookies(req.headers.cookie)[COOKIE_NAME], s.secret) : null;
    return { status: 200, body: { authenticated: Boolean(session), user: session ? publicUser(session) : null } };
  }
  if (req.method === 'POST' && path === '/auth/logout') {
    assertSameOrigin(req, env);
    revoke(readSessionValue(parseCookies(req.headers.cookie)[COOKIE_NAME], s.secret));
    return { status: 200, body: { ok: true }, setCookie: [cookie(req, COOKIE_NAME, '', 0, cookiePath)] };
  }
  return { status: 404, body: { error: 'Not found' } };
}

/* ── Browser navigation: /auth/orcid/start and /auth/orcid/callback ──────── */

/** Swap the authorization code for the ORCID iD and name. The access token is not kept. */
export async function exchangeCode(code, { settings, redirectUri, fetchImpl = fetch }) {
  const form = new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, grant_type: 'authorization_code', code: String(code), redirect_uri: redirectUri });
  let res;
  try {
    res = await fetchImpl(`${settings.baseUrl}/oauth/token`, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(), signal: AbortSignal.timeout(10000),
    });
  } catch { throw fail(503, 'ORCID could not be reached. Please try again.'); }
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) throw fail(401, 'ORCID sign-in could not be completed.', { code: String(data.error || 'token_error') });
  if (!isValidOrcid(data.orcid)) throw fail(401, 'ORCID did not return a valid ORCID iD.');
  return { orcid: data.orcid, name: cleanName(data.name) };
}

/** Build the consent page shown before leaving for ORCID. */
function circleConsentPage(basePath, ret) {
  const action = `${basePath}/auth/orcid/start?return=${encodeURIComponent(ret)}`;
  const cancel = `${basePath}/${ret.replaceAll('&', '&amp;')}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sign in with ORCID · Museum of CHI</title>
  <style>
    :root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
    body { margin: 0; padding: 32px 20px; background: Canvas; color: CanvasText; }
    main { max-width: 34rem; margin: 8vh auto; }
    h1 { font-size: 1.65rem; line-height: 1.2; }
    form { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; margin-top: 24px; }
    button, a { box-sizing: border-box; min-height: 44px; display: inline-flex; align-items: center; }
    button { border: 0; border-radius: 8px; padding: 10px 16px; background: #213957; color: white; font: inherit; cursor: pointer; }
    a { color: LinkText; }
  </style>
</head>
<body><main>
  <h1>Sign in with ORCID</h1>
  <p>When you sign in, you agree to share your Circle card with anyone who can access MoCHI. Your card shows your ORCID iD, the public name ORCID provides, and any bio and ribbons you added.</p>
  <p>You can hide your card any time in Settings under Visibility.</p>
  <form method="post" action="${action}">
    <button type="submit">Agree and continue to ORCID</button>
    <a href="${cancel}">Cancel</a>
  </form>
</main></body>
</html>`;
}

/** Handle the ORCID consent page, consent submission, and OAuth callback. */
export async function handleAuthPage(req, url, { env = process.env, basePath = '', fetchImpl = fetch, onSignIn = null } = {}) {
  const path = url.pathname;
  if (path !== '/auth/orcid/start' && path !== '/auth/orcid/callback') return null;
  const s = authSettings(env);
  const home = `${basePath}/`;
  const back = (ret, flag, extra = []) => ({ status: 302, location: `${home}?signin=${flag}${ret}`, setCookie: extra });
  const starting = path === '/auth/orcid/start';
  if (req.method !== 'GET' && !(starting && req.method === 'POST')) {
    return { status: 405, body: 'Method not allowed', setCookie: [] };
  }
  if (!s.enabled) return back('#/settings', 'off');
  const cookiePath = `${basePath}/auth/orcid/`;

  if (starting) {
    const ret = safeReturn(url.searchParams.get('return'));
    if (req.method === 'GET') {
      return { status: 200, html: circleConsentPage(basePath, ret), setCookie: [] };
    }
    try { assertSameOrigin(req, env); }
    catch (error) { return { status: 403, body: error.message, setCookie: [] }; }
    try { assertQuota(req); } catch { return back(ret, 'busy'); }
    const now = Math.floor(Date.now() / 1000);
    const state = crypto.randomBytes(24).toString('base64url');
    const redirectUri = redirectUriFor(req, s, basePath);
    const authorize = new URL(`${s.baseUrl}/oauth/authorize`);
    authorize.search = new URLSearchParams({ client_id: s.clientId, response_type: 'code', scope: '/authenticate', redirect_uri: redirectUri, state }).toString();
    return {
      status: 303,
      location: authorize.toString(),
      setCookie: [cookie(req, STATE_COOKIE, sealed({ state, ret, shareCircle: true, exp: now + STATE_MAX_AGE_SEC }, s.secret), STATE_MAX_AGE_SEC, cookiePath)],
    };
  }

  // callback
  const clearState = cookie(req, STATE_COOKIE, '', 0, cookiePath);
  const saved = unseal(parseCookies(req.headers.cookie)[STATE_COOKIE], s.secret, Math.floor(Date.now() / 1000));
  const ret = safeReturn(saved?.ret);
  const state = String(url.searchParams.get('state') || '');
  const a = Buffer.from(state);
  const b = Buffer.from(String(saved?.state || ''));
  if (saved?.shareCircle !== true || !state || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return back(ret, 'expired', [clearState]);
  if (url.searchParams.get('error')) return back(ret, 'cancelled', [clearState]); // e.g. access_denied
  const code = url.searchParams.get('code');
  if (!code) return back(ret, 'failed', [clearState]);
  try {
    const user = await exchangeCode(code, { settings: s, redirectUri: redirectUriFor(req, s, basePath), fetchImpl });
    // Complete sign-in only after applying the visibility the person agreed to.
    if (onSignIn) await onSignIn(user);
    return back(ret, 'ok', [clearState, cookie(req, COOKIE_NAME, createSessionValue(user, s.secret), SESSION_MAX_AGE_SEC, `${basePath}/`)]);
  } catch {
    return back(ret, 'failed', [clearState]);
  }
}
