/**
 * Web Push session reminders.
 *
 * Stored in one JSON file (same directory as presence/profiles: MOCHI_DATA_DIR,
 * else /home/data/mochi on Azure, else webapp/.data). No new Azure resources.
 * Records hold only:
 *   subscription: { endpoint, keys: { p256dh, auth } }
 *   reminder:     { id, endpoint, sessionId, fireAt, leadMinutes, mode }
 * Never stored: names, emails, ORCID iDs, plans, or message text.
 *
 * API (under /api/v1):
 *   GET    /push/key            { publicKey, configured } — never the private key
 *   GET    /push/status         { configured }
 *   POST   /push/subscribe      same-site { endpoint, keys }
 *   POST   /push/unsubscribe    same-site { endpoint }
 *   POST   /push/reminders      same-site { subscription, sessionId, leadMinutes?, mode?, fireDate?, fireTime?, fireAt? }
 *   POST   /push/reminders/list same-site { subscription } → { reminders: [{ sessionId, fireAt, leadMinutes, mode, fireDate, fireTime, timeZone }] }
 *   DELETE /push/reminders      same-site { subscription, sessionId }
 *   POST   /push/test           same-site { subscription, sessionId? } — sends immediately
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { assertSameOrigin } from './auth.mjs';
import { sendWebPush, cleanVapidSubject, isSupportedPushEndpoint } from './webpush.mjs';
import { zonedToUtc as zonedToUtcShared, utcToZoned, resolveReminderFire } from '../public/js/core/reminders.js';

const fail = (status, message, details = null) => Object.assign(new Error(message), { status, details });
const WEBAPP = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_REMINDERS_PER_SUB = 80;
const LEAD_MIN = 1;
const LEAD_MAX = 120;
const DEFAULT_LEAD = 10;

export function pushFile(env = process.env) {
  const dir = String(env.MOCHI_DATA_DIR || '').trim()
    || (env.WEBSITE_SITE_NAME ? '/home/data/mochi' : join(WEBAPP, '.data'));
  return join(dir, 'push.json');
}

export function vapidConfig(env = process.env) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(env.VAPID_PRIVATE_KEY || '').trim();
  const subject = cleanVapidSubject(env.VAPID_SUBJECT);
  return {
    configured: Boolean(publicKey && privateKey && subject),
    publicKey,
    privateKey,
    subject,
  };
}

export function publicPushStatus(env = process.env) {
  const c = vapidConfig(env);
  return { configured: c.configured, publicKey: c.configured ? c.publicKey : '' };
}

export function createPushStore(file) {
  let data = null;
  let chain = Promise.resolve();
  async function load() {
    if (data) return data;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      data = parsed && typeof parsed === 'object'
        ? { version: 1, subscriptions: parsed.subscriptions || {}, reminders: parsed.reminders || {} }
        : { version: 1, subscriptions: {}, reminders: {} };
    } catch (err) {
      if (err.code !== 'ENOENT') throw fail(500, 'Push store could not be read.');
      data = { version: 1, subscriptions: {}, reminders: {} };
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
    async getSub(endpoint) { return (await load()).subscriptions[endpoint] || null; },
    putSub(endpoint, record) {
      return serial(async () => { (await load()).subscriptions[endpoint] = record; await save(); return record; });
    },
    removeSub(endpoint) {
      return serial(async () => {
        const d = await load();
        const had = Boolean(d.subscriptions[endpoint]);
        delete d.subscriptions[endpoint];
        for (const [id, r] of Object.entries(d.reminders)) {
          if (r.endpoint === endpoint) delete d.reminders[id];
        }
        if (had) await save();
        return had;
      });
    },
    async listReminders(endpoint) {
      return Object.values((await load()).reminders).filter((r) => r.endpoint === endpoint);
    },
    async getReminder(id) { return (await load()).reminders[id] || null; },
    async dueReminders(now = Date.now()) {
      return Object.values((await load()).reminders).filter((r) => Date.parse(r.fireAt) <= now);
    },
    putReminder(rec) {
      return serial(async () => { (await load()).reminders[rec.id] = rec; await save(); return rec; });
    },
    removeReminder(id) {
      return serial(async () => {
        const d = await load();
        const had = Boolean(d.reminders[id]);
        delete d.reminders[id];
        if (had) await save();
        return had;
      });
    },
  };
}

const stores = new Map();
const writes = new Map();
function storeFor(env) {
  const file = pushFile(env);
  if (!stores.has(file)) stores.set(file, createPushStore(file));
  return stores.get(file);
}
export function _resetPushForTesting() { stores.clear(); writes.clear(); }

function assertWriteQuota(key, limit = 40, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const row = writes.get(key) || [];
  const recent = row.filter((t) => now - t < windowMs);
  recent.push(now);
  writes.set(key, recent);
  if (writes.size > 8000) writes.clear();
  if (recent.length > limit) throw fail(429, 'Too many reminder updates. Please wait a few minutes.');
}

export function cleanSubscription(body) {
  const raw = body?.subscription || body;
  const endpoint = String(raw?.endpoint || '').trim();
  if (!isSupportedPushEndpoint(endpoint) || endpoint.length > 2048) {
    throw fail(400, 'A supported browser push endpoint is required.');
  }
  const p256dh = String(raw?.keys?.p256dh || '').trim();
  const auth = String(raw?.keys?.auth || '').trim();
  if (!p256dh || !auth) throw fail(400, 'Push subscription keys are required.');
  return { endpoint, keys: { p256dh, auth } };
}

export function cleanLeadMinutes(value, fallback = DEFAULT_LEAD) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(LEAD_MAX, Math.max(LEAD_MIN, Math.round(n)));
}

/** Interpret a programme date + HH:MM in the conference time zone as a UTC Date. */
export function zonedToUtc(dateIso, hhmm, timeZone) {
  return zonedToUtcShared(dateIso, hhmm, timeZone);
}

export { utcToZoned };

export function sessionStartUtc(model, sessionId) {
  const s = model?.session?.(sessionId);
  if (!s) return null;
  const tz = model.conference?.timeZone;
  return zonedToUtc(s.date, s.start, tz);
}

export function reminderId(endpoint, sessionId) {
  return createHash('sha256').update(`${endpoint}\n${sessionId}`).digest('hex').slice(0, 24);
}

function publicReminder(r, model) {
  const tz = model?.conference?.timeZone || '';
  const zoned = tz && r.fireAt ? utcToZoned(r.fireAt, tz) : { date: r.fireDate || '', time: r.fireTime || '' };
  const out = {
    sessionId: r.sessionId,
    fireAt: r.fireAt,
    leadMinutes: r.leadMinutes,
    mode: r.mode === 'custom' ? 'custom' : 'lead',
  };
  if (zoned.date) out.fireDate = zoned.date;
  if (zoned.time) out.fireTime = zoned.time;
  if (tz) out.timeZone = tz;
  return out;
}

function notificationPayload(model, sessionId, { test = false } = {}) {
  const s = model?.session?.(sessionId);
  const title = s?.title || 'MoCHI reminder';
  const when = s?.start ? `Starts at ${s.start}` : 'Starting soon';
  const room = s?.room ? ` · ${s.room}` : '';
  const body = test ? 'This is a test reminder from MoCHI.' : `${when}${room}.`;
  return {
    title,
    body,
    url: sessionId ? `#/session/${sessionId}` : '#/schedule',
    sessionId: sessionId || '',
    tag: sessionId ? `mochi-session-${sessionId}` : `mochi-test-${randomUUID().slice(0, 8)}`,
    test: !!test,
  };
}

export async function defaultSendPush(subscription, payload, env = process.env) {
  const cfg = vapidConfig(env);
  if (!cfg.configured) throw fail(503, 'Web Push is not configured on this server.');
  return sendWebPush(subscription, payload, {
    publicKey: cfg.publicKey,
    privateKey: cfg.privateKey,
    subject: cfg.subject,
    ttl: payload?.test ? 600 : 3600,
    urgency: 'high',
  });
}

/**
 * Turn a push-service failure into { status, message, details } for the client
 * and one server log line. Logs the push host, HTTP status and reason only —
 * never keys, JWTs, payloads, or the endpoint path (it is a bearer capability).
 */
export function explainPushError(err, { where = 'send', log = console.warn } = {}) {
  const code = Number(err?.statusCode ?? err?.status ?? 0) || 0;
  const reason = String(err?.reason || err?.code || err?.name || '').slice(0, 120);
  const host = String(err?.pushHost || '').slice(0, 80);
  try { log(`[push] ${where} failed: status=${code || 'none'} reason=${reason || 'none'} host=${host || 'unknown'}`); } catch { /* */ }
  let status = 502;
  let message;
  if (code === 404 || code === 410) {
    status = 410;
    message = 'This device’s reminder subscription has expired. Turn notifications off and on for MoCHI, then try again.';
  } else if (code === 400 || code === 401 || code === 403) {
    message = /BadJwtToken|VapidPkHashMismatch|BadWebPushTopic|Unauthorized|Forbidden/i.test(reason) || code !== 400
      ? 'The push service did not accept MoCHI’s server signature, so the reminder was not sent. This is a server setting, not your phone. Please tell the organisers.'
      : 'The push service rejected the reminder request. Please try again later.';
  } else if (code === 413) {
    message = 'The reminder was too large to send.';
  } else if (code === 429) {
    status = 429;
    message = 'The push service is busy. Please wait a minute and try again.';
  } else if (code === 503 && /configured/i.test(String(err?.message))) {
    status = 503;
    message = 'Reminders are not configured on this server yet.';
  } else if (code >= 500) {
    message = 'The push service is having trouble right now. Please try again in a few minutes.';
  } else if (/NetworkError|Timeout/.test(reason)) {
    message = 'MoCHI could not reach the push service. Please try again in a minute.';
  } else {
    message = 'The test reminder could not be sent because of a server problem. Please try again later.';
  }
  return { status, message, details: { pushStatus: code || null, reason: reason || null } };
}

export async function deliverDueReminders({ model, env = process.env, send = defaultSendPush, now = Date.now() } = {}) {
  const store = storeFor(env);
  const due = await store.dueReminders(now);
  const results = [];
  for (const rem of due) {
    const sub = await store.getSub(rem.endpoint);
    if (!sub) { await store.removeReminder(rem.id); results.push({ id: rem.id, status: 'dropped' }); continue; }
    try {
      await send(sub, notificationPayload(model, rem.sessionId), env);
      await store.removeReminder(rem.id);
      results.push({ id: rem.id, status: 'sent' });
    } catch (err) {
      const code = err?.statusCode || err?.status;
      if (code === 410 || code === 404) {
        await store.removeSub(rem.endpoint);
        results.push({ id: rem.id, status: 'gone' });
      } else {
        explainPushError(err, { where: 'reminder' });
        results.push({ id: rem.id, status: 'error', pushStatus: code || null });
      }
    }
  }
  return results;
}

let timer = null;
export function startPushScheduler({ model, env = process.env, intervalMs = 30_000, send, now } = {}) {
  stopPushScheduler();
  if (!vapidConfig(env).configured) return null;
  const tick = () => {
    const t = typeof now === 'function' ? now() : now;
    return deliverDueReminders({ model, env, send, now: t ?? Date.now() }).catch((err) => explainPushError(err, { where: 'scheduler' }));
  };
  timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  tick();
  return timer;
}
export function stopPushScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

/**
 * Answer a push API call. Returns { status, body } or null if the path is not ours.
 */
export async function handlePush(req, path, { model, readBody, env = process.env, send = defaultSendPush, now = Date.now() } = {}) {
  const cfg = vapidConfig(env);

  if (req.method === 'GET' && (path === '/push/key' || path === '/push/status')) {
    return { status: 200, body: publicPushStatus(env) };
  }

  if (!path.startsWith('/push/')) return null;
  if (!cfg.configured) throw fail(503, 'Web Push is not configured on this server.');

  if (req.method !== 'GET') assertSameOrigin(req, env);

  const store = storeFor(env);

  if (req.method === 'POST' && path === '/push/subscribe') {
    const body = readBody ? await readBody(req) : {};
    const sub = cleanSubscription(body);
    assertWriteQuota(sub.endpoint);
    await store.putSub(sub.endpoint, { ...sub, createdAt: new Date(now).toISOString() });
    return { status: 200, body: { ok: true } };
  }

  if (req.method === 'POST' && path === '/push/unsubscribe') {
    const body = readBody ? await readBody(req) : {};
    const endpoint = String(body?.endpoint || body?.subscription?.endpoint || '').trim();
    if (!endpoint) throw fail(400, 'endpoint is required');
    assertWriteQuota(endpoint);
    await store.removeSub(endpoint);
    return { status: 200, body: { ok: true } };
  }

  if (req.method === 'POST' && path === '/push/reminders/list') {
    const body = readBody ? await readBody(req) : {};
    const sub = cleanSubscription(body);
    const reminders = (await store.listReminders(sub.endpoint)).map((r) => publicReminder(r, model));
    return { status: 200, body: { reminders } };
  }

  if (req.method === 'POST' && path === '/push/reminders') {
    const body = readBody ? await readBody(req) : {};
    const sub = cleanSubscription(body);
    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) throw fail(400, 'sessionId is required');
    const session = model?.session?.(sessionId);
    if (!session) throw fail(404, 'That session is not in the programme.');
    assertWriteQuota(sub.endpoint);
    const start = sessionStartUtc(model, sessionId);
    const resolved = resolveReminderFire({
      mode: body.mode,
      leadMinutes: body.leadMinutes,
      fireDate: body.fireDate,
      fireTime: body.fireTime,
      fireAt: body.fireAt,
      sessionDate: session.date,
      sessionStart: session.start,
      timeZone: model.conference?.timeZone,
      now,
    });
    if (!resolved.ok) throw fail(400, resolved.error);
    if (resolved.past) {
      return {
        status: 409,
        body: {
          error: 'This reminder time is already in the past. The sandbox programme uses historical dates, so pick a future date and time, use “Send a test reminder now”, or add a calendar event with an alarm.',
          past: true,
          sessionStart: resolved.sessionStart || (start && start.toISOString()) || null,
          fireAt: resolved.fireAt,
        },
      };
    }
    const existing = await store.listReminders(sub.endpoint);
    const id = reminderId(sub.endpoint, sessionId);
    if (!existing.some((r) => r.id === id) && existing.length >= MAX_REMINDERS_PER_SUB) {
      throw fail(400, 'Too many reminders on this device. Turn some off first.');
    }
    if (!await store.getSub(sub.endpoint)) {
      await store.putSub(sub.endpoint, { ...sub, createdAt: new Date(now).toISOString() });
    }
    const rec = {
      id,
      endpoint: sub.endpoint,
      sessionId,
      fireAt: resolved.fireAt,
      leadMinutes: resolved.mode === 'lead' ? resolved.leadMinutes : (resolved.leadMinutes ?? null),
      mode: resolved.mode,
    };
    await store.putReminder(rec);
    return { status: 200, body: { ok: true, reminder: publicReminder(rec, model) } };
  }

  if (req.method === 'DELETE' && path === '/push/reminders') {
    const body = readBody ? await readBody(req) : {};
    const sub = cleanSubscription(body);
    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) throw fail(400, 'sessionId is required');
    assertWriteQuota(sub.endpoint);
    await store.removeReminder(reminderId(sub.endpoint, sessionId));
    return { status: 200, body: { ok: true } };
  }

  if (req.method === 'POST' && path === '/push/test') {
    const body = readBody ? await readBody(req) : {};
    const sub = cleanSubscription(body);
    assertWriteQuota(sub.endpoint);
    if (!await store.getSub(sub.endpoint)) {
      await store.putSub(sub.endpoint, { ...sub, createdAt: new Date(now).toISOString() });
    }
    const sessionId = String(body.sessionId || '').trim();
    const payload = notificationPayload(model, sessionId, { test: true });
    try {
      await send(sub, payload, env);
    } catch (err) {
      const code = err?.statusCode || err?.status;
      if (code === 410 || code === 404) await store.removeSub(sub.endpoint);
      const why = explainPushError(err, { where: 'test' });
      throw fail(why.status, why.message, why.details);
    }
    return { status: 200, body: { ok: true, test: true } };
  }

  return null;
}
