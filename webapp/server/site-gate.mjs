/**
 * Site-wide password gate (Yun, Nov 30 2026). Off unless MOCHI_SITE_PASSWORD is set, so local dev and tests run open.
 *
 * When on, every request (pages, static files, /api/v1/*, /auth/orcid/*) needs a signed "unlocked" cookie, except:
 *   GET|HEAD /unlock   the password page (inline CSS + a nonce'd inline script, no other assets needed)
 *   POST     /unlock   checks the password, sets the cookie, redirects back to where the person was going
 *   GET|HEAD /api/v1/health, /sw.js, /config.js, /manifest.webmanifest, /icons/*, /fonts/*
 *            health = Azure/uptime probes; sw.js + config.js (importScripts) so an installed PWA can always fetch a
 *            service-worker update (otherwise an old SW could keep serving its cached shell); manifest + icons + fonts
 *            are not content and keep "Add to Home Screen" and the password page looking right.
 * Locked page navigations get a 302 to /unlock?next=<path>; everything else gets 401 JSON with X-MoCHI-Locked: 1,
 * which the client (js/boot-prefs.js) turns into a visit to the password page.
 *
 * Cookie: mochi_gate = v1.<exp>.<HMAC-SHA256>, HttpOnly, SameSite=Lax, Secure (except plain-http loopback dev),
 * 30 days. The HMAC key is derived from the password (+ MOCHI_SESSION_SECRET when set), so the password is never
 * in the cookie and changing the password signs everyone out. Passwords are compared with timingSafeEqual on
 * SHA-256 digests. Failed attempts are rate-limited per client IP.
 */
import crypto from 'node:crypto';

export const GATE_COOKIE = 'mochi_gate';
export const GATE_MAX_AGE_SEC = 30 * 24 * 60 * 60;
export const UNLOCK_PATH = '/unlock';
const FAIL_LIMIT = 8;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const failures = new Map(); // ip -> [timestamps]

export function gateSettings(env = process.env) {
  const password = String(env.MOCHI_SITE_PASSWORD || '');
  if (!password) return { enabled: false };
  const key = crypto.createHmac('sha256', 'mochi-site-gate-v1').update(`${password}\0${String(env.MOCHI_SESSION_SECRET || '')}`).digest();
  return { enabled: true, password, key };
}

const digest = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();
export function passwordMatches(given, settings) {
  if (!settings?.enabled) return false;
  return crypto.timingSafeEqual(digest(given), digest(settings.password));
}

const sigOf = (exp, key) => crypto.createHmac('sha256', key).update(`mochi-gate|v1|${exp}`).digest('base64url');
export function createGateValue(settings, now = Math.floor(Date.now() / 1000)) {
  const exp = now + GATE_MAX_AGE_SEC;
  return `v1.${exp}.${sigOf(exp, settings.key)}`;
}
export function gateValueValid(value, settings, now = Math.floor(Date.now() / 1000)) {
  if (!settings?.enabled || typeof value !== 'string') return false;
  const m = /^v1\.(\d{1,12})\.([\w-]{43})$/.exec(value);
  if (!m) return false;
  const exp = Number(m[1]);
  if (!(exp > now) || exp > now + GATE_MAX_AGE_SEC + 60) return false;
  const a = Buffer.from(m[2]); const b = Buffer.from(sigOf(exp, settings.key));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) { try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return null; } }
  }
  return null;
}
const first = (v) => String(Array.isArray(v) ? v[0] : v || '').split(',')[0].trim();
const protoOf = (req) => first(req.headers['x-forwarded-proto']) || (req.socket?.encrypted ? 'https' : 'http');
const hostOf = (req) => first(req.headers['x-forwarded-host']) || String(req.headers.host || '');
const isLoopback = (host) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/i.test(host);

/** Client IP for rate limiting: first X-Forwarded-For hop (Azure appends ":port"), else the socket. */
export function clientIp(req) {
  let ip = first(req.headers['x-forwarded-for']) || req.socket?.remoteAddress || '?';
  const v6 = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (v6) ip = v6[1];
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.replace(/:\d+$/, '');
  return ip;
}

function gateCookie(req, value, maxAge, basePath) {
  const secure = !(protoOf(req) === 'http' && isLoopback(hostOf(req)));
  return [`${GATE_COOKIE}=${encodeURIComponent(value)}`, `Max-Age=${maxAge}`, `Path=${basePath || ''}/`, 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])].join('; ');
}

/** Same-site path (+ query) to return to after unlocking; never another origin, never the gate itself. */
export function safeNext(value) {
  const v = String(value || '');
  if (!v.startsWith('/') || v.startsWith('//') || v.includes('\\') || /[\u0000-\u001f\u007f]/.test(v) || v.length > 2048) return '/';
  if (v === UNLOCK_PATH || v.startsWith(`${UNLOCK_PATH}?`)) return '/';
  return v;
}
/** In-app route (#/settings…) the page had; the server never sees it, so the password page posts it. */
export function safeHash(value) {
  const v = String(value || '');
  return /^#[\w\-/.?=&%:+~,]{0,300}$/.test(v) ? v : '';
}

const EXEMPT_GET = new Set(['/api/v1/health', '/sw.js', '/config.js', '/manifest.webmanifest']);
export function isExempt(method, path) {
  if (path === UNLOCK_PATH) return method === 'GET' || method === 'HEAD' || method === 'POST';
  if (method !== 'GET' && method !== 'HEAD') return false;
  return EXEMPT_GET.has(path) || /^\/(icons|fonts)\/[\w.-]+$/.test(path);
}

const isNavigation = (req) => {
  const mode = String(req.headers['sec-fetch-mode'] || '');
  if (mode) return mode === 'navigate';
  return (req.method === 'GET' || req.method === 'HEAD') && /text\/html/.test(String(req.headers.accept || ''));
};

function tooMany(ip, now) {
  const list = (failures.get(ip) || []).filter((t) => now - t < FAIL_WINDOW_MS);
  if (list.length) failures.set(ip, list); else failures.delete(ip);
  return list.length >= FAIL_LIMIT;
}
function noteFailure(ip, now) {
  if (failures.size > 10000) failures.clear();
  failures.set(ip, [...(failures.get(ip) || []), now]);
}
export function _resetGateForTesting() { failures.clear(); }

async function readForm(req, max = 4096) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) return null; chunks.push(c); }
  const type = String(req.headers['content-type'] || '');
  const text = Buffer.concat(chunks).toString('utf8');
  if (/application\/json/.test(type)) { try { const o = JSON.parse(text); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(text));
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The password page. Relative-to-base URLs only, so it works at a root domain or under MOCHI_BASE_PATH. */
export function unlockPageHtml({ basePath = '', next = '/', error = '', nonce = '' } = {}) {
  const base = `${basePath}/`;
  return `<!doctype html>
<html lang="en" data-theme="system">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>MoCHI · Enter password</title>
<meta name="theme-color" content="#001830" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="apple-mobile-web-app-capable" content="yes">
<link rel="manifest" href="${esc(base)}manifest.webmanifest">
<link rel="icon" href="${esc(base)}icons/favicon-32.png?logo=chi" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="${esc(base)}icons/apple-touch-icon.png?logo=chi">
<script nonce="${esc(nonce)}">(function(){try{var p=JSON.parse(localStorage.getItem('mochi.prefs.v1')||'{}')||{};if(p.theme==='light')document.documentElement.dataset.theme='light';}catch(e){}})();</script>
<style>
@font-face { font-family: "Inter"; src: url("${esc(base)}fonts/Inter-var-latin.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
:root { --bg:#001830; --bg-mid:#003a5c; --panel:#13294B; --line:#2C4E8A; --text:#eef6ff; --muted:#9fb3ce; --accent:#ff5f05; --accent-ink:#001830; --focus:#FCB316; --danger:#ffa08a; --shadow:0 10px 30px rgba(0,0,0,.45); color-scheme: dark; }
:root[data-theme="light"] { --bg:#ffffff; --bg-mid:#e6f4fb; --panel:#f7f8fa; --line:#dfe3ea; --text:#13294B; --muted:#4a5b73; --accent:#b34200; --accent-ink:#ffffff; --focus:#b34200; --danger:#a12a12; --shadow:0 10px 30px rgba(19,41,75,.18); color-scheme: light; }
@media (prefers-color-scheme: light) { :root[data-theme="system"] { --bg:#ffffff; --bg-mid:#e6f4fb; --panel:#f7f8fa; --line:#dfe3ea; --text:#13294B; --muted:#4a5b73; --accent:#b34200; --accent-ink:#ffffff; --focus:#b34200; --danger:#a12a12; --shadow:0 10px 30px rgba(19,41,75,.18); color-scheme: light; } }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body { min-height: 100vh; min-height: 100dvh; display: flex; align-items: center; justify-content: center; padding: max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom));
  background: radial-gradient(120% 70% at 50% 0%, var(--bg-mid), var(--bg) 70%); color: var(--text);
  font-family: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 1rem; line-height: 1.45; -webkit-text-size-adjust: 100%; }
main { width: 100%; max-width: 380px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 20px; padding: 28px 22px 24px; box-shadow: var(--shadow); }
.brand { display: flex; align-items: center; min-height: 33px; margin: 0 0 18px; }
.brandmark-light { display: none; }
:root[data-theme="light"] .brandmark-light { display: block; }
:root[data-theme="light"] .brandmark-dark { display: none; }
@media (prefers-color-scheme: light) {
  :root[data-theme="system"] .brandmark-light { display: block; }
  :root[data-theme="system"] .brandmark-dark { display: none; }
}
h1 { font-size: 1.25rem; margin: 0 0 6px; }
p { margin: 0 0 18px; color: var(--muted); }
label { display: block; font-weight: 600; margin: 0 0 6px; }
input[type=password] { width: 100%; font: inherit; font-size: 17px; min-height: 48px; padding: 10px 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--bg); color: var(--text); }
input[type=password]:focus { outline: 3px solid var(--focus); outline-offset: 1px; }
input[aria-invalid=true] { border-color: var(--danger); }
.error { color: var(--danger); font-weight: 600; margin: 8px 0 0; font-size: 1rem; }
button { margin-top: 16px; width: 100%; min-height: 48px; font: inherit; font-size: 17px; font-weight: 700; border: 0; border-radius: 12px; background: var(--accent); color: var(--accent-ink); cursor: pointer; }
button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.foot { margin: 16px 0 0; font-size: .875rem; text-align: center; }
</style>
</head>
<body>
<main>
  <form class="card" method="post" action="${esc(base)}unlock" autocomplete="on">
    <div class="brand">
      <img class="brandmark-dark" src="${esc(base)}icons/mochi-logo-dark-56.png" srcset="${esc(base)}icons/mochi-logo-dark-56.png 2x, ${esc(base)}icons/mochi-logo-dark-84.png 3x" width="115" height="28" alt="MoCHI">
      <img class="brandmark-light" src="${esc(base)}icons/mochi-logo-light-56.png" srcset="${esc(base)}icons/mochi-logo-light-56.png 2x, ${esc(base)}icons/mochi-logo-light-84.png 3x" width="115" height="28" alt="MoCHI">
    </div>
    <h1>Enter the password</h1>
    <p>MoCHI is in preview for CHI&nbsp;2027. Enter the password you were given to continue.</p>
    <input type="text" name="username" value="MoCHI" autocomplete="username" hidden>
    <label for="pw">Password</label>
    <input id="pw" name="password" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus${error ? ' aria-invalid="true" aria-describedby="pw-error"' : ''}>
    ${error ? `<p class="error" id="pw-error" role="alert">${esc(error)}</p>` : ''}
    <input type="hidden" name="next" value="${esc(next)}">
    <input type="hidden" name="hash" id="hash" value="">
    <button type="submit">Unlock MoCHI</button>
    <p class="foot">You stay unlocked on this device for 30 days.</p>
  </form>
</main>
<script nonce="${esc(nonce)}">(function(){var h=document.getElementById('hash');if(h&&location.hash)h.value=location.hash;})();</script>
</body>
</html>`;
}

function sendPage(req, res, status, html, nonce, extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'X-MoCHI-Locked': '1', ...extra,
  });
  res.end(req.method === 'HEAD' ? undefined : html);
}

/**
 * Run before routing. Returns true when the gate has answered the request (page, redirect, 401), false to let the
 * app handle it. `path` is the request path with any base path already removed.
 */
export async function siteGate(req, res, url, { env = process.env, basePath = '' } = {}) {
  const s = gateSettings(env);
  if (!s.enabled) {
    if (url.pathname === UNLOCK_PATH) { res.writeHead(302, { Location: `${basePath}/`, 'Cache-Control': 'no-store' }); res.end(); return true; }
    return false;
  }
  const path = url.pathname;
  const unlocked = gateValueValid(cookieValue(req.headers.cookie, GATE_COOKIE), s);

  if (path === UNLOCK_PATH && (req.method === 'GET' || req.method === 'HEAD')) {
    const next = safeNext(url.searchParams.get('next'));
    if (unlocked) { res.writeHead(303, { Location: `${basePath}${next}`, 'Cache-Control': 'no-store' }); res.end(); return true; }
    const nonce = crypto.randomBytes(16).toString('base64');
    sendPage(req, res, 200, unlockPageHtml({ basePath, next, nonce }), nonce);
    return true;
  }
  if (path === UNLOCK_PATH && req.method === 'POST') {
    const nonce = crypto.randomBytes(16).toString('base64');
    const origin = String(req.headers.origin || '');
    if (origin && origin !== 'null') {
      let ok = false; try { ok = new URL(origin).host === hostOf(req); } catch { ok = false; }
      if (!ok) { sendPage(req, res, 403, unlockPageHtml({ basePath, error: 'Please open MoCHI directly and try again.', nonce }), nonce); return true; }
    }
    const ip = clientIp(req);
    const now = Date.now();
    const form = (await readForm(req)) || {};
    const next = safeNext(form.next);
    if (tooMany(ip, now)) {
      sendPage(req, res, 429, unlockPageHtml({ basePath, next, error: 'Too many tries. Please wait 15 minutes and try again.', nonce }), nonce, { 'Retry-After': String(Math.ceil(FAIL_WINDOW_MS / 1000)) });
      return true;
    }
    if (!passwordMatches(String(form.password || ''), s)) {
      noteFailure(ip, now);
      sendPage(req, res, 401, unlockPageHtml({ basePath, next, error: 'That password is not right. Please try again.', nonce }), nonce);
      return true;
    }
    failures.delete(ip);
    res.writeHead(303, { Location: `${basePath}${next}${safeHash(form.hash)}`, 'Set-Cookie': gateCookie(req, createGateValue(s), GATE_MAX_AGE_SEC, basePath), 'Cache-Control': 'no-store' });
    res.end();
    return true;
  }
  if (unlocked || isExempt(req.method, path)) return false;

  if (isNavigation(req)) {
    const next = safeNext(`${path}${url.search}`);
    res.writeHead(302, { Location: `${basePath}${UNLOCK_PATH}${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}`, 'Cache-Control': 'no-store', 'X-MoCHI-Locked': '1' });
    res.end();
    return true;
  }
  res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-MoCHI-Locked': '1' });
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: 'Password required', locked: true, unlock: `${basePath}${UNLOCK_PATH}` }));
  return true;
}
