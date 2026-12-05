/**
 * Session reminders: Web Push when the browser supports it, otherwise a calendar
 * file (.ics) with an alarm. Permission is requested only after a user tap.
 * On iPhone, push works only after the app is installed to the Home Screen.
 *
 * Users can edit a reminder's date, time, or lead time, and manage them in
 * one "My reminders" list. Fire times are always in the conference time zone.
 */
const REMINDER_KEY = 'mochi.reminders.v1';
export const DEFAULT_LEAD_MIN = 10;
export const LEAD_OPTIONS = [5, 10, 15, 30, 60];
export const LEAD_MIN = 1;
export const LEAD_MAX = 120;

export function leadMinutesOf(prefs = {}) {
  const n = Number(prefs.reminderLeadMin);
  return Number.isFinite(n) && n >= LEAD_MIN && n <= LEAD_MAX ? Math.round(n) : DEFAULT_LEAD_MIN;
}

export function isCustomLead(minutes) {
  return !LEAD_OPTIONS.includes(Number(minutes));
}

export function isIosDevice(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  const ua = String(nav.userAgent || '');
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports as Macintosh with a touch screen
  return nav.platform === 'MacIntel' && Number(nav.maxTouchPoints || 0) > 1;
}

export function isStandalonePwa(win = typeof window !== 'undefined' ? window : {}, nav = typeof navigator !== 'undefined' ? navigator : {}) {
  if (nav.standalone === true) return true;
  try {
    return !!win.matchMedia && win.matchMedia('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

export function pushRuntime({ nav = typeof navigator !== 'undefined' ? navigator : {}, win = typeof window !== 'undefined' ? window : {} } = {}) {
  const ios = isIosDevice(nav);
  const standalone = isStandalonePwa(win, nav);
  const secure = win.isSecureContext !== false && (typeof location === 'undefined' || location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  const supported = Boolean(nav.serviceWorker && win.PushManager && win.Notification && secure);
  const needsHomeScreen = ios && !standalone;
  return { ios, standalone, supported, needsHomeScreen, canSubscribe: supported && !needsHomeScreen };
}

export function urlBase64ToUint8Array(base64String) {
  const raw = String(base64String || '');
  const padding = '='.repeat((4 - (raw.length % 4)) % 4);
  const base64 = (raw + padding).replace(/-/g, '+').replace(/_/g, '/');
  const bin = (typeof atob === 'function' ? atob : (s) => Buffer.from(s, 'base64').toString('binary'))(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function normalizeIsoDate(value) {
  const m = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function normalizeHm(value) {
  const m = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return '';
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Interpret a calendar date + HH:MM in a time zone as a UTC Date. */
export function zonedToUtc(dateIso, hhmm, timeZone) {
  const date = normalizeIsoDate(dateIso);
  const time = normalizeHm(hhmm);
  if (!date || !time || !timeZone) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  for (let pass = 0; pass < 3; pass += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
    const observed = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    guess += target - observed;
  }
  const out = new Date(guess);
  return Number.isNaN(out.getTime()) ? null : out;
}

/** Break a UTC instant back into YYYY-MM-DD and HH:MM in a time zone. */
export function utcToZoned(date, timeZone) {
  if (!date || !timeZone) return { date: '', time: '' };
  const inst = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(inst.getTime())) return { date: '', time: '' };
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(inst).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Format a fire time the way the programme shows session times: venue zone, not the phone's zone. */
export function formatVenueDateTime(isoOrParts, { timeZone, days = [], withZone = true } = {}) {
  if (!timeZone) return '';
  const parts = typeof isoOrParts === 'string' || isoOrParts instanceof Date
    ? utcToZoned(isoOrParts, timeZone)
    : { date: normalizeIsoDate(isoOrParts?.date || isoOrParts?.fireDate), time: normalizeHm(isoOrParts?.time || isoOrParts?.fireTime) };
  if (!parts.date || !parts.time) return '';
  const day = (days || []).find((d) => d && d.iso === parts.date);
  let label;
  if (day && day.label) {
    label = day.label;
  } else {
    const inst = zonedToUtc(parts.date, parts.time, timeZone);
    if (!inst) return '';
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const fp = Object.fromEntries(fmt.formatToParts(inst).map((p) => [p.type, p.value]));
    label = `${fp.weekday} ${fp.day} ${fp.month} ${fp.year}`;
  }
  const when = `${label}, ${parts.time}`;
  return withZone ? `${when} (${timeZone})` : when;
}

/**
 * Resolve a reminder fire time in the conference time zone, then post-check
 * that the UTC instant converts back to the same date and time.
 */
export function resolveReminderFire({
  mode,
  leadMinutes,
  fireDate,
  fireTime,
  fireAt,
  sessionDate,
  sessionStart,
  timeZone,
  now = Date.now(),
} = {}) {
  const start = zonedToUtc(sessionDate, sessionStart, timeZone);
  const custom = mode === 'custom' || ((fireDate && fireTime) || fireAt) && mode !== 'lead';
  if (custom) {
    let utc;
    if (fireDate || fireTime) {
      const date = normalizeIsoDate(fireDate);
      const time = normalizeHm(fireTime);
      if (!date || !time) return { ok: false, error: 'Enter a valid date and time.', code: 'invalid' };
      utc = zonedToUtc(date, time, timeZone);
      if (!utc) return { ok: false, error: 'That date or time is not valid.', code: 'invalid' };
      const back = utcToZoned(utc, timeZone);
      if (back.date !== date || back.time !== time) {
        return { ok: false, error: 'That date or time could not be confirmed in the conference time zone.', code: 'check' };
      }
    } else {
      const ms = Date.parse(fireAt);
      if (!Number.isFinite(ms)) return { ok: false, error: 'That date or time is not valid.', code: 'invalid' };
      utc = new Date(ms);
    }
    const zoned = utcToZoned(utc, timeZone);
    const lead = start ? Math.round((start.getTime() - utc.getTime()) / 60000) : null;
    const past = utc.getTime() <= now;
    return {
      ok: true,
      mode: 'custom',
      fireAt: utc.toISOString(),
      fireDate: zoned.date,
      fireTime: zoned.time,
      leadMinutes: Number.isFinite(lead) ? lead : null,
      past,
      sessionStart: start ? start.toISOString() : null,
      error: past ? 'That reminder time is already in the past.' : null,
      code: past ? 'past' : null,
    };
  }
  const lead = leadMinutesOf({ reminderLeadMin: leadMinutes });
  if (!start) return { ok: false, error: 'This session has no start time.', code: 'invalid' };
  const fireMs = start.getTime() - lead * 60 * 1000;
  const zoned = utcToZoned(new Date(fireMs), timeZone);
  const past = fireMs <= now;
  return {
    ok: true,
    mode: 'lead',
    fireAt: new Date(fireMs).toISOString(),
    fireDate: zoned.date,
    fireTime: zoned.time,
    leadMinutes: lead,
    past,
    sessionStart: start.toISOString(),
    error: past ? 'That reminder time is already in the past.' : null,
    code: past ? 'past' : null,
  };
}

function icsUtcStamp(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function icsWithAlarm(ics, leadMinutes = DEFAULT_LEAD_MIN, { fireAt } = {}) {
  if (/BEGIN:VALARM/.test(ics)) return ics;
  let trigger;
  if (fireAt) {
    const stamp = icsUtcStamp(fireAt);
    if (!stamp) return ics;
    trigger = `TRIGGER;VALUE=DATE-TIME:${stamp}`;
  } else {
    const lead = leadMinutesOf({ reminderLeadMin: leadMinutes });
    trigger = `TRIGGER:-PT${lead}M`;
  }
  const block = ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:MoCHI session reminder', trigger, 'END:VALARM'].join('\r\n');
  if (/END:VEVENT/.test(ics)) return ics.replace(/END:VEVENT/g, `${block}\r\nEND:VEVENT`);
  return `${ics.replace(/\s*$/, '')}\r\n${block}\r\n`;
}

export function buildSessionIcs(session, { timeZone, conference, leadMinutes = DEFAULT_LEAD_MIN, fireAt, utils = (typeof globalThis !== 'undefined' ? globalThis.AcmCalendarUtils : null) } = {}) {
  if (!utils || typeof utils.buildIcs !== 'function') throw new Error('Calendar export is not available.');
  const ics = utils.buildIcs([{
    id: session.id,
    stable_id: session.id,
    title: session.title,
    date_iso: session.date,
    start_time: session.start,
    end_time: session.end,
    room: session.room,
    source_url: session.url,
  }], { timezone: timeZone, slug: `mochi-${session.id}`, conference, source: session.url || '' });
  return icsWithAlarm(ics, leadMinutes, { fireAt });
}

export function pushApiRoot(apiBase) {
  const raw = String(apiBase ?? '').replace(/\/+$/, '');
  if (!raw) return 'api/v1';
  if (/(^|\/)api\/v1$/i.test(raw)) return raw;
  return `${raw.replace(/\/+$/, '')}/api/v1`;
}

function apiRoot() {
  const raw = (typeof window !== 'undefined' && window.MOCHI_CONFIG && window.MOCHI_CONFIG.apiBase)
    ? window.MOCHI_CONFIG.apiBase
    : '';
  return pushApiRoot(raw);
}

async function readJson(res) {
  try { return await res.json(); } catch { return {}; }
}

async function pushRequest(path, { method = 'GET', body, fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetchImpl(`${apiRoot()}${path}`, opts);
  const data = await readJson(res);
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText || String(res.status)), { status: res.status, body: data });
  return data;
}

function normalizeLocalRecord(raw, fallbackLead = DEFAULT_LEAD_MIN) {
  if (raw == null) return null;
  if (typeof raw === 'string' || typeof raw === 'number') {
    return { sessionId: String(raw), mode: 'lead', leadMinutes: fallbackLead, fireAt: '', fireDate: '', fireTime: '' };
  }
  if (typeof raw !== 'object') return null;
  const sessionId = String(raw.sessionId || raw.id || '').trim();
  if (!sessionId) return null;
  const mode = raw.mode === 'custom' ? 'custom' : 'lead';
  const lead = mode === 'lead' ? leadMinutesOf({ reminderLeadMin: raw.leadMinutes ?? fallbackLead }) : (Number.isFinite(Number(raw.leadMinutes)) ? Math.round(Number(raw.leadMinutes)) : null);
  const title = String(raw.title || '').trim().slice(0, 200);
  return {
    sessionId,
    mode,
    leadMinutes: lead,
    fireAt: raw.fireAt ? String(raw.fireAt) : '',
    fireDate: normalizeIsoDate(raw.fireDate) || '',
    fireTime: normalizeHm(raw.fireTime) || '',
    ...(title ? { title } : {}),
  };
}

export function listLocalReminders(storage, { leadMinutes } = {}) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return [];
  const lead = leadMinutesOf({ reminderLeadMin: leadMinutes });
  try {
    const raw = JSON.parse(store.getItem(REMINDER_KEY) || '[]');
    const list = (Array.isArray(raw) ? raw : []).map((row) => normalizeLocalRecord(row, lead)).filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const rec of list) {
      if (seen.has(rec.sessionId)) continue;
      seen.add(rec.sessionId);
      out.push(rec);
    }
    return out;
  } catch { return []; }
}

export function setLocalReminders(recs, storage) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return;
  const list = (recs || []).map((row) => normalizeLocalRecord(row)).filter(Boolean);
  store.setItem(REMINDER_KEY, JSON.stringify(list.map((r) => ({
    sessionId: r.sessionId,
    mode: r.mode,
    leadMinutes: r.leadMinutes,
    fireAt: r.fireAt || undefined,
    fireDate: r.fireDate || undefined,
    fireTime: r.fireTime || undefined,
    title: r.title || undefined,
  }))));
}

export function rememberedIds(storage) {
  return new Set(listLocalReminders(storage).map((r) => r.sessionId));
}

/** Reminder id for a saved session (`sessionId`) or saved circle (`circle:<id>`). Other saved kinds have none. */
export function savedReminderId(entry) {
  if (!entry) return '';
  if (entry.kind === 'circle') return String(entry.id || '');
  if (entry.kind === 'session') return String(entry.sessionId || entry.id || '');
  return '';
}

/**
 * Number the reminders that belong to a saved session or saved circle.
 * Upcoming ones are 1, 2, 3… by fire time. A reminder whose time has passed,
 * or that has no fire time, is 0.
 * `savedIds` is the set of those reminder ids. Returns `{ numbers: Map, active }`.
 */
export function numberSavedReminders(reminders, { savedIds, now = Date.now() } = {}) {
  const saved = savedIds instanceof Set ? savedIds : new Set(savedIds || []);
  const numbers = new Map();
  const upcoming = [];
  for (const r of reminders || []) {
    const id = String(r?.sessionId || '');
    if (!id || !saved.has(id)) continue;
    const at = Date.parse(r.fireAt || '');
    if (!Number.isFinite(at) || at <= now) numbers.set(id, 0);
    else upcoming.push({ id, at });
  }
  upcoming.sort((a, b) => (a.at - b.at) || a.id.localeCompare(b.id));
  upcoming.forEach((r, i) => numbers.set(r.id, i + 1));
  return { numbers, active: upcoming.length };
}

export function setRememberedIds(ids, storage) {
  const keep = new Set([...ids].map(String));
  const existing = listLocalReminders(storage);
  const kept = existing.filter((r) => keep.has(r.sessionId));
  const have = new Set(kept.map((r) => r.sessionId));
  for (const id of keep) {
    if (!have.has(id)) kept.push(normalizeLocalRecord(id));
  }
  setLocalReminders(kept, storage);
}

export function rememberLocal(sessionId, on, storage, record) {
  const list = listLocalReminders(storage);
  const next = list.filter((r) => r.sessionId !== String(sessionId));
  if (on) next.push(normalizeLocalRecord(record ? { ...record, sessionId } : sessionId));
  setLocalReminders(next, storage);
  return new Set(next.map((r) => r.sessionId));
}

export function upsertLocalReminder(record, storage) {
  const rec = normalizeLocalRecord(record);
  if (!rec) return listLocalReminders(storage);
  rememberLocal(rec.sessionId, true, storage, rec);
  return listLocalReminders(storage);
}

export function removeLocalReminder(sessionId, storage) {
  rememberLocal(sessionId, false, storage);
  return listLocalReminders(storage);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function remindToggleHtml(sessionId, title, { on = false, lead = DEFAULT_LEAD_MIN, n = null } = {}) {
  const pressed = on ? 'true' : 'false';
  const numbered = on && n != null && Number.isFinite(Number(n));
  const label = !on
    ? `Remind me ${lead} minutes before ${title}`
    : numbered && Number(n) === 0
      ? `Reminder time has passed for ${title}. Count is 0. Open reminder settings`
      : numbered
        ? `Reminder ${n}, ${lead} minutes before ${title}. Open reminder settings`
        : `Reminder on, ${lead} minutes before ${title}. Open reminder settings`;
  const text = !on ? 'Remind me' : (numbered ? `🔔 ${n}` : '🔔 On');
  return `<button class="btn sm remind-btn" type="button" data-act="toggle-reminder" data-id="${escapeHtml(sessionId)}" aria-pressed="${pressed}" aria-label="${escapeHtml(label)}">${text}</button>`;
}

export function iosHomeScreenHintHtml() {
  return `<div class="ios-a2hs-hint" id="ios-a2hs-hint" role="note">
    <p><b>Add to Home Screen to get reminders</b></p>
    <p class="small">Share → Add to Home Screen, then open MoCHI from the icon.</p>
  </div>`;
}

export function reminderWhenLabel(rec, { session, timeZone, days = [] } = {}) {
  if (!rec) return '';
  if (rec.mode === 'lead' && rec.leadMinutes != null) {
    return `${rec.leadMinutes} min before`;
  }
  const when = formatVenueDateTime(rec.fireAt || rec, { timeZone, days, withZone: false });
  return when || 'Custom time';
}

export function myRemindersListHtml(reminders, { model, timeZone, days = [], numbers = null } = {}) {
  const tz = timeZone || model?.conference?.timeZone || '';
  const dayList = days.length ? days : (model?.days || []);
  const rows = (reminders || []).slice().sort((a, b) => String(a.fireAt || a.fireDate || '').localeCompare(String(b.fireAt || b.fireDate || '')));
  if (!rows.length) {
    return `<div class="reminder-list" id="my-reminders-list"><p class="empty" id="my-reminders-empty">No reminders yet.</p></div>`;
  }
  const items = rows.map((rec) => {
    const session = model?.session?.(rec.sessionId);
    const title = session?.title || rec.title || rec.sessionId;
    const sessLine = session
      ? `${(dayList[session.day] && dayList[session.day].label) || session.date || ''}, ${session.start}${session.end && session.end !== session.start ? `–${session.end}` : ''}`
      : '';
    const when = reminderWhenLabel(rec, { session, timeZone: tz, days: dayList });
    const href = String(rec.sessionId).startsWith('circle:') ? '#/circle/circles' : (session ? `#/session/${encodeURIComponent(session.id)}` : '#/schedule');
    const n = numbers && numbers.has(rec.sessionId) ? numbers.get(rec.sessionId) : null;
    const shown = n == null ? title : `${n}. ${title}`;
    return `<li class="reminder-row" data-reminder-id="${escapeHtml(rec.sessionId)}">
      <div class="reminder-row-main">
        <a class="reminder-title" href="${escapeHtml(href)}">${escapeHtml(shown)}</a>
        ${sessLine ? `<p class="small muted">${escapeHtml(sessLine)}</p>` : ''}
        <p class="small reminder-when">${escapeHtml(when)}</p>
      </div>
      <div class="reminder-row-actions">
        <button class="btn" type="button" data-act="edit-reminder" data-id="${escapeHtml(rec.sessionId)}" aria-label="Edit reminder for ${escapeHtml(title)}">Edit</button>
        <button class="btn ghost danger" type="button" data-act="delete-reminder" data-id="${escapeHtml(rec.sessionId)}" aria-label="Delete reminder for ${escapeHtml(title)}">Delete</button>
      </div>
    </li>`;
  }).join('');
  return `<ul class="reminder-list" id="my-reminders-list">${items}</ul>`;
}

/** Settings → Preferences row for the default "Remind me" lead time. Tapping the outlined time opens the native picker
 *  (the select covers only the timing control); "Custom…" reveals a minutes field under it. The reminders themselves are listed
 *  and edited in Schedule → My reminders. */
export function reminderLeadRowHtml({ prefs = {} } = {}) {
  const lead = leadMinutesOf(prefs);
  const custom = isCustomLead(lead);
  const opts = LEAD_OPTIONS.map((n) => `<option value="${n}"${!custom && n === lead ? ' selected' : ''}>${n} min before</option>`).join('');
  return `<div class="pref-row reminder-lead-row"><span class="pref-label">Event notification</span><label class="reminder-lead-control" for="pf-lead"><span class="pref-value">${lead} min before</span><span class="pref-chev" aria-hidden="true">›</span>
    <select class="pref-select" id="pf-lead" data-pref-sel="reminderLeadMin" aria-label="Event notification, minutes before">${opts}<option value="custom"${custom ? ' selected' : ''}>Custom…</option></select></label></div>
  <label class="pref-custom lead-custom-wrap${custom ? '' : ' is-hidden'}" for="pf-lead-custom" id="pf-lead-custom-row"><span>Minutes before</span>
    <input class="input" type="number" id="pf-lead-custom" min="${LEAD_MIN}" max="${LEAD_MAX}" step="1" inputmode="numeric" value="${lead}" aria-describedby="pf-lead-custom-h">
    <span id="pf-lead-custom-h" class="small muted">min</span></label>`;
}

export function reminderEditorHtml({
  session,
  reminder,
  timeZone,
  days = [],
  reason = '',
  prefs = {},
} = {}) {
  const leadDefault = leadMinutesOf(prefs);
  const rec = reminder || { sessionId: session?.id, mode: 'lead', leadMinutes: leadDefault };
  const mode = rec.mode === 'custom' ? 'custom' : 'lead';
  const lead = rec.mode === 'lead' && rec.leadMinutes != null ? rec.leadMinutes : leadDefault;
  const customLead = isCustomLead(lead);
  const presets = LEAD_OPTIONS.map((n) => {
    const on = !customLead && Number(lead) === n;
    return `<label class="lead-preset"><input type="radio" name="rem-lead" value="${n}"${on ? ' checked' : ''}><span>${n} min</span></label>`;
  }).join('');
  const fireDate = rec.fireDate || '';
  const fireTime = rec.fireTime || '';
  const sessLine = session
    ? `${session.title || ''} · ${(days[session.day] && days[session.day].label) || session.date || ''} ${session.start || ''}${session.end && session.end !== session.start ? `–${session.end}` : ''}`
    : '';
  const note = reason === 'past'
    ? `<p class="warnbox" id="rem-reason" role="status">That time has already passed.</p>`
    : (reason ? `<p class="small" id="rem-reason" role="status">${escapeHtml(reason)}</p>` : '');
  return `<div class="scrim" data-scrim><div class="sheet reminder-editor" role="dialog" aria-modal="true" aria-labelledby="rem-edit-t" aria-describedby="rem-edit-d">
    <div class="grab" aria-hidden="true"></div>
    <h2 id="rem-edit-t">${rec.sessionId && reminder ? 'Edit reminder' : 'Set reminder'}</h2>
    <p id="rem-edit-d">${escapeHtml(sessLine)}</p>
    ${note}
    <fieldset class="rem-mode">
      <legend class="sr-only">When this reminder fires</legend>
      <label class="rem-mode-row"><input type="radio" name="rem-mode" id="rem-mode-lead" value="lead"${mode === 'lead' ? ' checked' : ''}>
        <span>Minutes before</span>
      </label>
      <label class="rem-mode-row"><input type="radio" name="rem-mode" id="rem-mode-custom" value="custom"${mode === 'custom' ? ' checked' : ''}>
        <span>Date and time</span>
      </label>
    </fieldset>
    <div id="rem-lead-fields" class="${mode === 'lead' ? '' : 'is-hidden'}">
      <div class="lead-presets" role="group" aria-label="Minutes before the session">${presets}
        <label class="lead-preset"><input type="radio" name="rem-lead" value="custom" id="rem-lead-custom-radio"${customLead ? ' checked' : ''}><span>Custom</span></label>
      </div>
      <label class="lead-custom-wrap${customLead ? '' : ' is-hidden'}" for="rem-lead-custom" id="rem-lead-custom-wrap">
        <span class="sr-only">Custom minutes before</span>
        <input class="input" type="number" id="rem-lead-custom" min="${LEAD_MIN}" max="${LEAD_MAX}" step="1" inputmode="numeric" value="${lead}" style="font-size:16px" aria-label="Custom minutes before the session">
        <span class="small muted">min</span>
      </label>
    </div>
    <div id="rem-custom-fields" class="${mode === 'custom' ? '' : 'is-hidden'}">
      <div class="setrow"><label for="rem-date"><b>Date</b></label>
        <input class="input" type="date" id="rem-date" value="${escapeHtml(fireDate)}" style="font-size:16px" autocomplete="off">
      </div>
      <div class="setrow"><label for="rem-time"><b>Time</b></label>
        <input class="input" type="time" id="rem-time" value="${escapeHtml(fireTime)}" style="font-size:16px" autocomplete="off">
      </div>
    </div>
    <p class="small" id="rem-preview" role="status"></p>
    <div class="row rem-edit-actions">
      <button class="btn primary" type="button" data-act="save-reminder-edit" data-id="${escapeHtml(session?.id || rec.sessionId || '')}" aria-label="Save reminder">Save</button>
      <button class="btn" type="button" data-act="ics-reminder-edit" data-id="${escapeHtml(session?.id || rec.sessionId || '')}" aria-label="Add to Calendar (.ics)">Calendar</button>
      ${reminder ? `<button class="btn ghost danger" type="button" data-act="delete-reminder" data-id="${escapeHtml(session?.id || rec.sessionId || '')}">Delete</button>` : ''}
      <button class="btn ghost" type="button" data-choice="cancel" data-act="cancel-reminder-edit">Cancel</button>
    </div>
  </div></div>`;
}

export function readReminderEditor(root) {
  if (!root) return null;
  const mode = root.querySelector('[name="rem-mode"]:checked')?.value === 'custom' ? 'custom' : 'lead';
  if (mode === 'custom') {
    return {
      mode: 'custom',
      fireDate: root.querySelector('#rem-date')?.value || '',
      fireTime: root.querySelector('#rem-time')?.value || '',
    };
  }
  const picked = root.querySelector('[name="rem-lead"]:checked')?.value;
  const customVal = root.querySelector('#rem-lead-custom')?.value;
  const leadMinutes = picked === 'custom' || !picked ? Number(customVal) : Number(picked);
  return { mode: 'lead', leadMinutes };
}

export function bindReminderEditor(root, { session, timeZone, days = [], now = Date.now(), onPreview } = {}) {
  if (!root) return () => {};
  const leadFields = root.querySelector('#rem-lead-fields');
  const customFields = root.querySelector('#rem-custom-fields');
  const preview = root.querySelector('#rem-preview');
  const customWrap = root.querySelector('#rem-lead-custom-wrap');
  const update = () => {
    const mode = root.querySelector('[name="rem-mode"]:checked')?.value === 'custom' ? 'custom' : 'lead';
    leadFields?.classList.toggle('is-hidden', mode !== 'lead');
    customFields?.classList.toggle('is-hidden', mode !== 'custom');
    const leadPicked = root.querySelector('[name="rem-lead"]:checked')?.value;
    const showCustomLead = mode === 'lead' && (leadPicked === 'custom' || isCustomLead(Number(leadPicked)));
    customWrap?.classList.toggle('is-hidden', !showCustomLead);
    const draft = readReminderEditor(root);
    const resolved = resolveReminderFire({
      ...draft,
      sessionDate: session?.date,
      sessionStart: session?.start,
      timeZone,
      now,
    });
    if (preview) {
      if (!resolved.ok) preview.textContent = resolved.error;
      else {
        const when = formatVenueDateTime({ date: resolved.fireDate, time: resolved.fireTime }, { timeZone, days, withZone: true });
        preview.textContent = resolved.past ? `Already passed · ${when}` : when;
      }
    }
    if (onPreview) onPreview(resolved);
    return resolved;
  };
  root.addEventListener('change', update);
  root.addEventListener('input', update);
  update();
  return update;
}

export async function fetchPushStatus({ fetchImpl } = {}) {
  try {
    return await pushRequest('/push/key', { fetchImpl });
  } catch {
    return { configured: false, publicKey: '' };
  }
}

export async function syncRemindersFromServer({ subscription, storage, fetchImpl } = {}) {
  if (!subscription) return listLocalReminders(storage);
  const body = await pushRequest('/push/reminders/list', { method: 'POST', body: { subscription: subscription.toJSON ? subscription.toJSON() : subscription }, fetchImpl });
  const recs = (body.reminders || []).map((r) => normalizeLocalRecord(r)).filter(Boolean);
  setLocalReminders(recs, storage);
  return recs;
}

async function ensureRegistration(nav = navigator) {
  if (!nav.serviceWorker) throw Object.assign(new Error('Push is not supported in this browser.'), { code: 'unsupported' });
  const existing = await nav.serviceWorker.getRegistration();
  if (existing) return existing;
  return nav.serviceWorker.register('sw.js');
}

export async function currentSubscription(nav = navigator) {
  try {
    const reg = await nav.serviceWorker?.getRegistration();
    return (await reg?.pushManager?.getSubscription()) || null;
  } catch {
    return null;
  }
}

/**
 * Subscribe this device. Must be called from a user tap (permission prompt).
 * Does not request permission if this is iOS and the app is not on the Home Screen.
 */
export async function enablePushOnThisDevice({ nav = navigator, win = window, NotificationAPI = win.Notification, fetchImpl } = {}) {
  const runtime = pushRuntime({ nav, win });
  if (runtime.needsHomeScreen) throw Object.assign(new Error('Add to Home Screen to get reminders'), { code: 'ios-homescreen' });
  if (!runtime.canSubscribe) throw Object.assign(new Error('Push is not supported in this browser.'), { code: 'unsupported' });
  const status = await fetchPushStatus({ fetchImpl });
  if (!status.configured || !status.publicKey) throw Object.assign(new Error('Reminders are not configured on this server yet.'), { code: 'unconfigured' });
  const permission = NotificationAPI.permission === 'granted'
    ? 'granted'
    : await NotificationAPI.requestPermission();
  if (permission !== 'granted') throw Object.assign(new Error('Notifications were not allowed.'), { code: 'denied' });
  const reg = await ensureRegistration(nav);
  await nav.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(status.publicKey),
    });
  }
  await pushRequest('/push/subscribe', { method: 'POST', body: sub.toJSON ? sub.toJSON() : sub, fetchImpl });
  return sub;
}

function reminderPayload(sessionId, opts = {}) {
  const payload = { sessionId };
  if (opts.mode === 'custom' || opts.fireDate || opts.fireTime || opts.fireAt) {
    payload.mode = 'custom';
    if (opts.fireDate) payload.fireDate = opts.fireDate;
    if (opts.fireTime) payload.fireTime = opts.fireTime;
    if (opts.fireAt) payload.fireAt = opts.fireAt;
  } else {
    payload.mode = 'lead';
    payload.leadMinutes = leadMinutesOf({ reminderLeadMin: opts.leadMinutes });
  }
  return payload;
}

export async function setSessionReminder(sessionId, on, { leadMinutes, mode, fireDate, fireTime, fireAt, nav, win, storage, fetchImpl, NotificationAPI } = {}) {
  const sub = await enablePushOnThisDevice({ nav, win, NotificationAPI, fetchImpl });
  const payload = { subscription: sub.toJSON ? sub.toJSON() : sub, ...reminderPayload(sessionId, { leadMinutes, mode, fireDate, fireTime, fireAt }) };
  if (on) {
    const body = await pushRequest('/push/reminders', { method: 'POST', body: payload, fetchImpl });
    const rec = body.reminder ? normalizeLocalRecord(body.reminder) : normalizeLocalRecord({ sessionId, mode, leadMinutes, fireDate, fireTime, fireAt });
    rememberLocal(sessionId, true, storage, rec);
    return body;
  }
  await pushRequest('/push/reminders', { method: 'DELETE', body: { subscription: payload.subscription, sessionId }, fetchImpl });
  rememberLocal(sessionId, false, storage);
  return { ok: true };
}

export async function sendTestReminder({ sessionId, nav, win, fetchImpl, NotificationAPI } = {}) {
  const sub = await enablePushOnThisDevice({ nav, win, NotificationAPI, fetchImpl });
  return pushRequest('/push/test', { method: 'POST', body: { subscription: sub.toJSON ? sub.toJSON() : sub, sessionId: sessionId || undefined }, fetchImpl });
}

export async function rescheduleReminders({ leadMinutes, nav, storage, fetchImpl } = {}) {
  const sub = await currentSubscription(nav);
  const lead = leadMinutesOf({ reminderLeadMin: leadMinutes });
  const recs = listLocalReminders(storage, { leadMinutes: lead });
  const results = [];
  for (const rec of recs) {
    if (rec.mode === 'custom') {
      results.push({ sessionId: rec.sessionId, ok: true, skipped: true, reason: 'custom' });
      continue;
    }
    const next = { ...rec, mode: 'lead', leadMinutes: lead };
    if (!sub) {
      upsertLocalReminder(next, storage);
      results.push({ sessionId: rec.sessionId, ok: true, local: true });
      continue;
    }
    try {
      const body = await pushRequest('/push/reminders', {
        method: 'POST',
        body: { subscription: sub.toJSON ? sub.toJSON() : sub, sessionId: rec.sessionId, mode: 'lead', leadMinutes: lead },
        fetchImpl,
      });
      upsertLocalReminder(body.reminder ? { ...next, ...body.reminder } : next, storage);
      results.push({ sessionId: rec.sessionId, ok: true, body });
    } catch (err) {
      results.push({ sessionId: rec.sessionId, ok: false, status: err.status, past: !!(err.body && err.body.past), error: err.message });
    }
  }
  return results;
}

export async function unsubscribeThisDevice({ nav, fetchImpl } = {}) {
  const sub = await currentSubscription(nav);
  if (!sub) return false;
  try {
    await pushRequest('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint }, fetchImpl });
  } catch { /* best effort */ }
  try { await sub.unsubscribe(); } catch { /* */ }
  return true;
}
