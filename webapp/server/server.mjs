#!/usr/bin/env node
/**
 * MoCHI shared server (zero dependencies): serves the web app (public/) and the read-only programme API v1
 * that the web app and the glasses/Android app share. No accounts, no personal state, no logging of queries.
 * Optional ORCID sign-in (server/auth.mjs) sets one signed cookie; it is off unless configured. A signed-in person
 * can save a profile (ribbons, short bio; server/profiles.mjs) and, if they opt in, a presence record
 * (ORCID iD, public name, optional affiliation; server/presence.mjs) so Ask can answer “who’s here”.
 * Grounded Ask (server/ask.mjs) answers from the programme, optionally phrased by an Azure OpenAI model
 * when AZURE_OPENAI_* is set; keys stay on the server.
 * Optional site password (server/site-gate.mjs, MOCHI_SITE_PASSWORD) gates everything but the password page itself.
 * Contract: docs/api-contract.md and docs/openapi.yaml. Config: environment variables (see .env.example).
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const PUBLIC = join(ROOT, 'public');

// optional .env (KEY=VALUE lines); real environment wins
const envFile = join(ROOT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] == null) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const { DEFAULT_EDITION } = await import('../public/js/core/editions.js');
const EDITION = DEFAULT_EDITION;
const PROGRAM_FILE = process.env.MOCHI_PROGRAM_FILE?.trim();
const MUSEUM_FILE = process.env.MOCHI_MUSEUM_FILE?.trim();
const CORPUS_FILE = process.env.MOCHI_CORPUS_FILE?.trim();
const VIDEOS_FILE = process.env.MOCHI_VIDEOS_FILE?.trim();
const MAP_FILE = process.env.MOCHI_GEOGRAPHY_FILE?.trim();
const resolveInput = (file) => file ? resolve(ROOT, file) : null;
const BASE_PATH = (process.env.MOCHI_BASE_PATH || '').trim().replace(/\/+$/, '').replace(/^(?=[^/])/, '/');
const CORS = (process.env.MOCHI_CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const PUBLIC_API_BASE = 'api/v1';

const require = createRequire(import.meta.url);
globalThis.Uist26NameSearch = require('../public/vendor/contour/name-search.js');
globalThis.Cscw26OrgUtils = require('../public/vendor/contour/cscw26-org-utils.js');
globalThis.Uist26AwardSearch = require('../public/vendor/contour/award-search.js');
const { expandProgram, attachAbstracts } = await import('../public/js/core/program.js');
const { handlers } = await import('../public/js/core/api-shapes.js');
const { handleAuthApi, handleAuthPage, publicAuthConfig } = await import('./auth.mjs');
const { handleProfile, recordProfileSignIn } = await import('./profiles.mjs');
const { handleCircle, startSweeper } = await import('./circle.mjs');
const { handleAsk, handlePresence, loadPresenceList, answerQuestion } = await import('./ask.mjs');
const { handleRealtime, realtimePublicStatus } = await import('./realtime.mjs');
const { voiceResults } = await import('./voice-results.mjs');
const { clientIp } = await import('./site-gate.mjs');
const { handlePush, startPushScheduler } = await import('./push.mjs');
const { siteGate } = await import('./site-gate.mjs');
const { handleOrcidPublic } = await import('./orcid-public.mjs');

let model = null;
let programme = null;
let abstracts = {};
const publicInputs = new Map();

async function readJson(file) {
  return JSON.parse(await readFile(resolveInput(file), 'utf8'));
}

function emptyProgramme() {
  const now = new Date();
  return {
    format: 'mochi.program.v1', edition: 'independent', source: { revision: 'No programme configured' },
    conference: { id: 'local', name: 'Local programme', shortName: 'Local', timeZone: 'UTC' },
    days: [{ index: 0, iso: now.toISOString().slice(0, 10), label: 'Today' }],
    people: [], affs: [], sessions: [], items: [], types: [], floors: [],
  };
}

export async function loadModel(file = PROGRAM_FILE) {
  const input = file ? await readJson(file) : emptyProgramme();
  const expanded = expandProgram(input);
  let nextAbstracts = {};
  if (file) {
    const sibling = join(dirname(resolveInput(file)), 'abstracts.json');
    if (sibling !== resolveInput(file) && existsSync(sibling)) nextAbstracts = await readJson(sibling);
  }
  attachAbstracts(expanded, nextAbstracts);
  programme = input;
  abstracts = nextAbstracts;
  model = expanded;
  return model;
}

async function loadPublicInputs() {
  const inputs = [
    [MUSEUM_FILE, '/vendor/museum/museum_data.js', 'CHI_MUSEUM_DATA', null],
    [CORPUS_FILE, '/vendor/museum/data.js', 'CHI26_STUDIO_DATA', { papers: [] }],
    [VIDEOS_FILE, '/vendor/museum/videos.json', null, {}],
    [MAP_FILE, '/vendor/museum/geography.json', null, []],
  ];
  for (const [file, route, global, fallback] of inputs) {
    const value = file ? await readJson(file) : fallback;
    if (value === null) continue;
    const json = JSON.stringify(value);
    const type = global ? TYPES['.js'] : TYPES['.json'];
    publicInputs.set(route, { body: global ? `window.${global} = ${json};` : json, type });
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.wasm': 'application/wasm', '.gz': 'application/gzip', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};

function headers(res, req, extra = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  const origin = req.headers.origin;
  if (origin && (CORS.includes('*') || CORS.includes(origin))) { res.setHeader('Access-Control-Allow-Origin', CORS.includes('*') ? '*' : origin); res.setHeader('Vary', 'Origin'); }
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
}

function sendJson(res, req, status, body) {
  headers(res, req, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.writeHead(status);
  res.end(JSON.stringify(body));
}

async function readBytes(req, max = 64 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error('Body too large'), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}

async function readBody(req, max = 64 * 1024) {
  const buf = await readBytes(req, max);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw Object.assign(new Error('Body must be JSON'), { status: 400 }); }
}

async function api(req, res, url, ctx = {}) {
  const path = url.pathname.replace(/^\/api\/v1/, '') || '/';
  const q = Object.fromEntries(url.searchParams);
  let m;
  try {
    if (req.method === 'OPTIONS') { headers(res, req, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }); res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && path === '/program.json') return sendJson(res, req, 200, programme);
    if (req.method === 'GET' && path === '/abstracts.json') return sendJson(res, req, 200, abstracts);
    let body;
    if (req.method === 'GET' && path === '/health') body = handlers.health(model);
    else if (req.method === 'GET' && path === '/conference') body = handlers.conference(model);
    else if (req.method === 'GET' && path === '/sessions') body = handlers.sessions(model, q);
    else if (req.method === 'GET' && (m = /^\/sessions\/([\w-]+)$/.exec(path))) body = handlers.session(model, { id: m[1] });
    else if (req.method === 'GET' && (m = /^\/items\/([\w-]+)$/.exec(path))) body = handlers.item(model, { id: m[1] });
    else if (req.method === 'GET' && path === '/people') body = handlers.people(model, q);
    else if (req.method === 'GET' && (m = /^\/people\/([\w-]+)\/work$/.exec(path))) body = handlers.work(model, { id: m[1] });
    else if (req.method === 'GET' && path === '/briefing') body = handlers.briefing(model, q);
    else if (req.method === 'POST' && path === '/plan/check') body = handlers.planCheck(model, await readBody(req));
    else if (req.method === 'POST' && path === '/command/parse') body = handlers.parse(model, await readBody(req));
    else if (path.startsWith('/circle/')) {
      // Circle tab: visible profile cards and circles anyone signed in can post (server/circle.mjs).
      const out = await handleCircle(req, path, { readBody, readBytes, env: ctx.authEnv, programmeDates: new Set((model.days || []).map((d) => d.iso)), days: (model.days || []).map((d) => ({ iso: d.iso, label: d.label })) });
      if (out.raw != null) {
        headers(res, req, {
          'Content-Type': out.type || 'application/octet-stream',
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'inline',
        });
        res.writeHead(out.status);
        return res.end(out.raw);
      }
      return sendJson(res, req, out.status, out.body);
    }
    else if (path === '/me/profile' || path === '/me/bio-suggestion') {
      // ORCID profile: ribbons, short bio, show switch (server/profiles.mjs, issue #154). Signed in only.
      const out = await handleProfile(req, path, { readBody, env: ctx.authEnv });
      return sendJson(res, req, out.status, out.body);
    }
    else if (path.startsWith('/orcid/')) {
      // Public ORCID name for Connections → From (server/orcid-public.mjs, issue #167). Public API only, nothing stored.
      const out = await handleOrcidPublic(req, path, { env: ctx.authEnv });
      return sendJson(res, req, out.status, out.body);
    }
    else if (path === '/presence' || path === '/me/presence') {
      // Opt-in “at CHI'27” presence, keyed by ORCID (server/presence.mjs). Public GET lists only opted-in people.
      const out = await handlePresence(req, path, { readBody, env: ctx.authEnv });
      if (!out) return sendJson(res, req, 404, { error: 'Not found' });
      return sendJson(res, req, out.status, out.body);
    }
    else if (path === '/ask/realtime/status' || path === '/ask/realtime/session' || path === '/ask/realtime/sdp' || path === '/ask/realtime/lookup') {
      const lookup = async (question, opts = {}) => {
        const presenceList = await loadPresenceList(ctx.authEnv);
        // Voice: deterministic structured retrieval only (no GPT pass), so answers are fast and repeatable.
        const answer = await answerQuestion(model, question, { ...opts, presenceList, env: ctx.authEnv, deterministic: true });
        // Voice gets the same records as the cards, with full fields (server/voice-results.mjs).
        return { text: answer.text, sources: answer.sources, empty: answer.empty, intent: answer.intent, sandbox: answer.sandbox, clarify: answer.clarify || '', voice: voiceResults(model, answer, { question }) };
      };
      const out = await handleRealtime(req, path, { model, readBody, env: ctx.authEnv, lookup, clientIp: clientIp(req) });
      if (!out) return sendJson(res, req, 404, { error: 'Not found' });
      return sendJson(res, req, out.status, out.body);
    }
    else if (path === '/ask' || path === '/ask/status' || path === '/ask/vision') {
      const read = path === '/ask/vision' ? (r) => readBody(r, 4 * 1024 * 1024) : readBody;
      const out = await handleAsk(req, path, { model, readBody: read, env: ctx.authEnv });
      if (!out) return sendJson(res, req, 404, { error: 'Not found' });
      if (path === '/ask/status') {
        const rt = realtimePublicStatus(ctx.authEnv);
        out.body = {
          ...out.body,
          realtime: rt.realtime,
          fallback: rt.fallback,
          realtimeModel: rt.model || '',
          realtimeProvider: rt.provider || '',
          realtimeDeployment: rt.deployment || '',
        };
      }
      return sendJson(res, req, out.status, out.body);
    }
    else if (path === '/push/key' || path === '/push/status' || path.startsWith('/push/')) {
      const out = await handlePush(req, path, { model, readBody, env: ctx.authEnv });
      if (!out) return sendJson(res, req, 404, { error: 'Not found' });
      return sendJson(res, req, out.status, out.body);
    }
    else if (path.startsWith('/auth/')) {
      // Optional ORCID sign-in (server/auth.mjs). Off unless MOCHI_SESSION_SECRET and an ORCID client are set.
      const out = await handleAuthApi(req, path, { env: ctx.authEnv, cookiePath: `${ctx.basePath || ''}/` });
      if (out.setCookie) res.setHeader('Set-Cookie', out.setCookie);
      return sendJson(res, req, out.status, out.body);
    }
    else return sendJson(res, req, 404, { error: 'Not found' });
    return sendJson(res, req, 200, body);
  } catch (err) {
    return sendJson(res, req, err.status || 500, { error: err.status ? err.message : 'Server error', ...(err.status && err.details ? { details: err.details } : {}) });
  }
}

export function pageContentSecurityPolicy(env = process.env) {
  // Voice WebRTC SDP is posted to this origin (/api/v1/ask/realtime/sdp). ICE/media does not use CSP connect-src.
  const connect = ["'self'", 'https://api.openalex.org', 'https://api.openai.com'];
  return "default-src 'self'; img-src 'self' blob: data: https://i.ytimg.com; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src "
    + connect.join(' ')
    + "; font-src 'self'; frame-src https://www.youtube-nocookie.com https://drive.google.com https://player.vimeo.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
}

async function file(req, res, url, ctx = {}) {
  if (url.pathname === '/config.js') {
    headers(res, req, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    res.writeHead(200);
    const config = {
      apiBase: PUBLIC_API_BASE,
      edition: EDITION,
      museumAvailable: publicInputs.has('/vendor/museum/museum_data.js'),
      authAvailable: publicAuthConfig(ctx.authEnv).enabled,
      semanticAvailable: false,
      ocrAvailable: existsSync(join(PUBLIC, 'vendor/tesseract/tesseract.min.js')),
      circle2027DiscussionId: ctx.authEnv?.MOCHI_CIRCLE_2027_DISCUSSION_ID?.trim() || undefined,
    };
    return res.end(`// Generated by server/server.mjs from the environment.\nself.MOCHI_CONFIG = ${JSON.stringify(config)};\n`);
  }
  const input = publicInputs.get(url.pathname);
  if (input) {
    headers(res, req, { 'Content-Type': input.type, 'Cache-Control': 'no-store' });
    res.writeHead(200);
    return res.end(req.method === 'HEAD' ? undefined : input.body);
  }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const full = normalize(join(PUBLIC, p));
  if (!full.startsWith(PUBLIC + '/')) { res.writeHead(403); return res.end(); }
  try {
    const st = await stat(full);
    if (!st.isFile()) throw new Error('not a file');
    const csp = pageContentSecurityPolicy(ctx.authEnv || process.env);
    const isVideo = extname(full) === '.mp4';
    headers(res, req, { 'Content-Type': TYPES[extname(full)] || 'application/octet-stream', 'Cache-Control': /\/vendor\//.test(full) && !/\/vendor\/museum\/museum_data\.js$/.test(full) ? 'public, max-age=604800' : 'no-cache', 'Content-Security-Policy': csp, 'Content-Length': st.size });
    if (isVideo) {
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (req.method === 'GET' && range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(st.size - 1, Number(range[2])) : st.size - 1;
        if (start > end || start >= st.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}`, 'Content-Length': 0 });
          return res.end();
        }
        res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
        const stream = createReadStream(full, { start, end });
        res.on('close', () => stream.destroy());
        return stream.pipe(res);
      }
    }
    res.writeHead(200);
    if (req.method === 'HEAD') return res.end();
    createReadStream(full).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
  }
}

async function authPage(req, res, url, ctx) {
  const out = await handleAuthPage(req, url, { env: ctx.authEnv, basePath: ctx.basePath || '', onSignIn: (user) => recordProfileSignIn(user, ctx.authEnv) });
  if (!out) return false;
  headers(res, req, { 'Cache-Control': 'no-store' });
  if (out.setCookie?.length) res.setHeader('Set-Cookie', out.setCookie);
  if (out.location) { res.writeHead(out.status, { Location: out.location }); res.end(); }
  else if (out.html) {
    res.writeHead(out.status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://orcid.org https://sandbox.orcid.org; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'same-origin',
    });
    res.end(out.html);
  } else { res.writeHead(out.status, { 'Content-Type': 'text/plain' }); res.end(out.body || ''); }
  return true;
}

/** authEnv: where sign-in settings are read from (default the process environment, including .env). */
export function createApp({ basePath = BASE_PATH, authEnv = process.env } = {}) {
  const ctx = { basePath, authEnv };
  return createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://local'); }
    catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); }
    if (basePath) {
      if (url.pathname === basePath) { res.writeHead(308, { Location: `${basePath}/${url.search}` }); return res.end(); }
      if (!url.pathname.startsWith(`${basePath}/`)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      url.pathname = url.pathname.slice(basePath.length);
    }
    // Site password (server/site-gate.mjs): off unless MOCHI_SITE_PASSWORD is set; runs before every route.
    return siteGate(req, res, url, { env: authEnv, basePath }).then((handled) => (handled ? undefined : route(req, res, url, ctx)))
      .catch(() => { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Server error'); } });
  });
}

function route(req, res, url, ctx) {
  if (url.pathname.startsWith('/api/v1')) return api(req, res, url, ctx);
  if (url.pathname.startsWith('/auth/orcid/')) {
    return authPage(req, res, url, ctx).then((handled) => {
      if (!handled) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
    }).catch(() => { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('Sign-in error'); } });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  return file(req, res, url, ctx);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await loadModel();
  await loadPublicInputs();
  startSweeper(); // delete circles and profile cards 30 days after they lapse (issue #154)
  const server = createApp().listen(PORT, HOST, () => {
    console.log(`MoCHI web app + API v1 on http://${HOST}:${PORT}${BASE_PATH}/  (${model.edition.label}: ${model.sessions.length} sessions)`);
    const sched = startPushScheduler({ model, env: process.env });
    if (sched) console.log('Push reminder scheduler started.');
  });
  // Keep a handle so tests or a host can close the listener without leaving the interval running.
  server.on('close', async () => { try { const { stopPushScheduler } = await import('./push.mjs'); stopPushScheduler(); } catch { /* */ } });
}
