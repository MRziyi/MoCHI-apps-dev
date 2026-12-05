/**
 * Circles (issue #154, #97): small opt-in meetups posted by anyone signed in with ORCID.
 * Shared by the phone (Circle tab) and the server (server/circle.mjs): kinds, validation, retention and
 * the "For you" ranking. Pure: no network, no DOM.
 *
 * Retention (decided 30 Nov): a circle is deleted 30 days after its date (30 days after posting if it has none);
 * a profile card 30 days after the person's last sign-in or save.
 */
import { PRESET_RIBBONS, containsContact } from './ribbons.js';

export const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Built-in circle types. People can add their own (see normalizeType); these stay fixed.
 * symbol: the Material Symbols name the new UI shows (icon and color are the legacy look, kept until every reader has moved).
 * details: the type's own fields (text unless kind says boolean or choice), shown in the form and as tags.
 * required: what talk-to-post asks for when missing, on top of BASE_REQUIRED.
 */
const WHEN_WHERE = ['startsAt', 'place'];
export const BASE_REQUIRED = ['kind', 'title'];
export const CIRCLE_KINDS = [
  { key: 'research', label: 'Research', icon: '💡', color: '#6a5acd', symbol: 'forum', required: WHEN_WHERE, details: [
    { key: 'topic', label: 'Topic', max: 60, symbol: 'tag' },
    { key: 'paper', label: 'Paper', max: 80, symbol: 'description' },
  ] },
  { key: 'jobs', label: 'Jobs', icon: '💼', color: '#2f6fd6', symbol: 'work', required: WHEN_WHERE, details: [
    { key: 'stance', label: 'Hiring or looking', kind: 'choice', options: ['Hiring', 'Looking'], symbol: 'work' },
    { key: 'role', label: 'Role', max: 40, symbol: 'work' },
  ] },
  { key: 'lunch', label: 'Lunch', icon: '🍽️', color: '#8a4a00', symbol: 'restaurant', required: WHEN_WHERE, details: [
    { key: 'cuisine', label: 'Cuisine', max: 30, symbol: 'restaurant_menu' },
  ] },
  { key: 'dinner', label: 'Dinner', icon: '🍷', color: '#9a2a58', symbol: 'wine_bar', required: WHEN_WHERE, details: [
    { key: 'cuisine', label: 'Cuisine', max: 30, symbol: 'restaurant_menu' },
    { key: 'restaurant', label: 'Restaurant', max: 40, symbol: 'location_on' },
    { key: 'budget', label: 'Budget', max: 20, symbol: 'payments' },
  ] },
  { key: 'coffee', label: 'Coffee', icon: '☕', color: '#4a3d34', symbol: 'local_cafe', required: ['place'], details: [
    { key: 'dropIn', label: 'Drop in anytime', kind: 'boolean', symbol: 'door_open' },
  ] },
  { key: 'outing', label: 'Outing', icon: '🚶', color: '#0f6a56', symbol: 'directions_walk', required: WHEN_WHERE, details: [
    { key: 'destination', label: 'Destination', max: 40, symbol: 'location_on' },
    { key: 'duration', label: 'Duration', max: 20, symbol: 'timer' },
  ] },
];
const KIND_KEYS = new Set(CIRCLE_KINDS.map((k) => k.key));
/** Every detail definition by key (a key shared by two types, like cuisine, has the same shape in both). */
const DETAIL_DEFS = new Map(CIRCLE_KINDS.flatMap((k) => k.details.map((d) => [d.key, d])));
/** Icons a new type can use, and the colours new types get in turn. */
export const TYPE_ICONS = ['🏷️', '🎮', '🎨', '♿', '🌱', '🏃', '📷', '🍜', '🧘', '🎤'];
export const TYPE_COLORS = ['#7a4fc7', '#0f7a8a', '#b5533c', '#5a7d1a', '#a3366b', '#3b5bb5'];
export const TYPE_LIMITS = { min: 2, max: 24 };

function lum(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return 0;
  const f = (c) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const r = f(parseInt(h.slice(0, 2), 16)), g = f(parseInt(h.slice(2, 4), 16)), b = f(parseInt(h.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Ink that meets WCAG AA on a type colour (white or near-black). */
export function inkFor(bg, light = '#ffffff', dark = '#111111') {
  const L = lum(bg);
  const ratio = (a, b) => { const hi = Math.max(a, b), lo = Math.min(a, b); return (hi + 0.05) / (lo + 0.05); };
  return ratio(L, lum(light)) >= ratio(L, lum(dark)) ? light : dark;
}

/** Venue-local clock as ms, encoded like parseLocal (the day and time as UTC). */
export function programmeClockMs(model, clock) {
  const day = (model?.days || [])[clock?.day];
  if (!day?.iso || clock?.minute == null) return null;
  const h = Math.max(0, Math.floor(Number(clock.minute) / 60));
  const mi = Math.max(0, Math.round(Number(clock.minute) % 60));
  const p = parseLocal(`${day.iso}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);
  return p ? p.ms : null;
}

/** A new type from a person: { type: { label, icon } } or { error, field }. */
export function normalizeType(input) {
  const label = String(input?.label ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  if (label.length < TYPE_LIMITS.min || label.length > TYPE_LIMITS.max) return { error: `Give the type a name (${TYPE_LIMITS.min}–${TYPE_LIMITS.max} characters).`, field: 'label' };
  if (containsContact(label)) return { error: 'Types cannot contain an email address or phone number.', field: 'label' };
  const icon = TYPE_ICONS.includes(input?.icon) ? input.icon : TYPE_ICONS[0];
  return { type: { label, icon } };
}
export const typeKeyOf = (label) => `t-${String(label).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'type'}`;
const PRESET_KEYS = new Set(PRESET_RIBBONS.map((r) => r.key));
export const LIMITS = { title: 80, place: 80, note: 280, audience: 6, sizeMin: 2, sizeMax: 30 };

const clean = (v) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, '').replace(/[ \t]+/g, ' ').trim();
const fail = (field, message) => ({ error: message, field });

/** "2027-05-11T12:30" (the venue's local time) or '' — the only date shape circles use. */
export function parseLocal(value) {
  const v = String(value || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59) return null;
  return { value: v, ms: t, date: v.slice(0, 10), time: v.slice(11) };
}

/**
 * A type's own details from a person: only the keys that type defines. Text is cleaned like a title, cut to its max and
 * dropped when empty or carrying contact details; a boolean is kept only when true; a choice only when it is an option.
 * Never fails the record: what does not fit is left out.
 */
export function normalizeDetails(kindKey, input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const d of CIRCLE_KINDS.find((k) => k.key === kindKey)?.details || []) {
    const v = src[d.key];
    if (d.kind === 'boolean') { if (v === true) out[d.key] = true; continue; }
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    if (d.kind === 'choice') {
      const hit = d.options.find((o) => o.toLowerCase() === String(v).trim().toLowerCase());
      if (hit) out[d.key] = hit;
      continue;
    }
    const text = clean(v).slice(0, d.max).trim();
    if (text && !containsContact(text)) out[d.key] = text;
  }
  return out;
}

/**
 * Validate a circle write from the person posting it. Returns { circle } with the stored fields, or { error, field }.
 * now: ms, used to refuse dates in the past or more than a year ahead (the venue clock is close enough).
 * programmeDates: Set of the programme's ISO dates; those are accepted even when past (sandbox data).
 */
export function normalizeCircle(input, { now = Date.now(), customKinds = null, programmeDates = null } = {}) {
  if (!input || typeof input !== 'object') return fail('body', 'Body must be a JSON object.');
  const kind = String(input.kind || '');
  const custom = /^t-[a-z0-9-]{1,30}$/.test(kind);
  if (!KIND_KEYS.has(kind) && !(custom && (!customKinds || customKinds.has(kind)))) return fail('kind', 'Pick what kind of circle this is.');
  const title = clean(input.title);
  if (title.length < 3) return fail('title', 'Give the circle a title (at least 3 characters).');
  if (title.length > LIMITS.title) return fail('title', `Keep the title to ${LIMITS.title} characters.`);
  const place = clean(input.place);
  if (place.length > LIMITS.place) return fail('place', `Keep the meeting point to ${LIMITS.place} characters.`);
  const note = String(input.note ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if ([...note].length > LIMITS.note) return fail('note', `Keep the note to ${LIMITS.note} characters.`);
  for (const [field, text] of [['title', title], ['place', place], ['note', note]]) {
    if (containsContact(text)) return fail(field, 'Circles cannot contain an email address or phone number.');
  }
  let startsAt = '';
  if (input.startsAt) {
    const p = parseLocal(input.startsAt);
    if (!p) return fail('startsAt', 'Use a date and time like 2027-05-11 12:30.');
    // A programme day is always allowed: the sandbox feed still carries an earlier year's dates.
    if (p.ms < now - 2 * DAY_MS && !programmeDates?.has(p.date)) return fail('startsAt', 'That date has passed.');
    if (p.ms > now + 400 * DAY_MS) return fail('startsAt', 'Pick a date within the next year.');
    startsAt = p.value;
  }
  let size = null;
  if (input.size != null && input.size !== '') {
    size = Number(input.size);
    if (!Number.isInteger(size) || size < LIMITS.sizeMin || size > LIMITS.sizeMax) return fail('size', `Size is ${LIMITS.sizeMin} to ${LIMITS.sizeMax} people.`);
  }
  const audience = [...new Set(Array.isArray(input.audience) ? input.audience.map(String) : [])];
  if (audience.length > LIMITS.audience) return fail('audience', `Pick up to ${LIMITS.audience} groups.`);
  if (audience.some((k) => !PRESET_KEYS.has(k))) return fail('audience', 'Unknown group.');
  // Where on the map: a floor and a spot (fractions of the cropped plan), or not at the venue.
  let spot = null;
  const offsite = Boolean(input.offsite);
  if (!offsite && input.spot) {
    const f = String(input.spot.floor || '').slice(0, 40);
    const x = Number(input.spot.x);
    const y = Number(input.spot.y);
    if (!f || !(x >= 0 && x <= 1) || !(y >= 0 && y <= 1)) return fail('spot', 'Tap the floor plan to place the circle.');
    spot = { floor: f, x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
  }
  return { circle: { kind, title, place, note, startsAt, size, audience, spot, offsite, details: normalizeDetails(kind, input.details) } };
}

/** When a circle is deleted: 30 days after its date, or after it was posted if that is later (or there is no date). */
export function circleExpiresAt(c) {
  const p = parseLocal(c?.startsAt);
  const base = Math.max(p ? p.ms : 0, Date.parse(c?.createdAt || '') || 0);
  return base + RETENTION_DAYS * DAY_MS;
}

/** When a profile card is deleted: 30 days after the last sign-in or save. */
export function profileExpiresAt(p) {
  const base = Math.max(Date.parse(p?.lastActiveAt || '') || 0, Date.parse(p?.updatedAt || '') || 0);
  return base + RETENTION_DAYS * DAY_MS;
}

const label = (key) => (PRESET_RIBBONS.find((r) => r.key === key) || {}).label || key;
/** A type by key: built-in, or one of the custom types the server sent (those get the generic symbol and no details). */
export function kindOf(key, custom = []) {
  return CIRCLE_KINDS.find((k) => k.key === key)
    || { ...((custom || []).find((k) => k.key === key) || { key, label: 'Other', icon: '🏷️', color: '#6b6f7a' }), symbol: 'label', details: [], required: WHEN_WHERE };
}

/** Tags for the list and the detail: one per stored detail in the type's order, then Off-site (the top-level field). */
export function detailTags(circle, custom = []) {
  const d = circle?.details || {};
  const tags = [];
  for (const def of kindOf(circle?.kind, custom).details) {
    const v = d[def.key];
    if (!v || (def.key === 'role' && d.stance)) continue;
    const text = def.kind === 'boolean' ? def.label : def.key === 'topic' ? `Topic: ${v}` : def.key === 'stance' && d.role ? `${v}: ${d.role}` : String(v);
    tags.push({ symbol: def.symbol, label: text });
  }
  if (circle?.offsite) tags.push({ symbol: 'directions_walk', label: 'Off-site' });
  return tags;
}

/** Seats: the host always holds one. Takes a stored record (attendees) or a view (taken). No size means no limit. */
export function seatInfo(circle) {
  const taken = Number.isFinite(circle?.taken) ? circle.taken : 1 + (circle?.attendees?.length || 0);
  const size = circle?.size ?? null;
  return { taken, size, left: size == null ? null : Math.max(0, size - taken), full: size != null && taken >= size };
}
export function seatText(info) {
  if (info.full) return 'Full';
  return info.size == null ? `${info.taken} going · no limit` : `${info.taken} of ${info.size} · ${info.left} left`;
}

/**
 * Talk-to-post: check a draft field by field with normalizeCircle's own rules, dropping what fails instead of
 * refusing the record. Returns the fields that passed and the names of those that did not ("details.<key>" for details).
 * A title over the limit is cut to it (the model words the title, and the person sees it in the form).
 */
export function validateDraft(fields, { now, programmeDates, customKinds } = {}) {
  const f = fields && typeof fields === 'object' ? fields : {};
  const given = (v) => v != null && v !== '' && v !== false;
  const draft = {};
  const dropped = [];
  for (const key of ['kind', 'title', 'place', 'startsAt', 'size', 'offsite']) {
    if (!given(f[key])) continue;
    const value = key === 'title' ? clean(f.title).slice(0, LIMITS.title).trim() : f[key];
    const out = normalizeCircle({ kind: 'coffee', title: 'Circle', [key]: value }, { now, programmeDates, customKinds });
    if (out.error || !given(out.circle[key])) dropped.push(key); else draft[key] = out.circle[key];
  }
  const d = f.details && typeof f.details === 'object' ? f.details : {};
  const kept = draft.kind ? normalizeDetails(draft.kind, d) : {};
  for (const key of Object.keys(d)) if (given(d[key]) && !Object.hasOwn(kept, key)) dropped.push(`details.${key}`);
  if (Object.keys(kept).length) draft.details = kept;
  return { draft, dropped };
}

/** What a draft still needs before it can be posted: kind and title, plus what its type asks for. Off-site counts as a place. */
export function missingFields(draft, custom = []) {
  const d = draft || {};
  const need = [...BASE_REQUIRED, ...(d.kind ? kindOf(d.kind, custom).required : [])];
  return need.filter((f) => !(d[f] || (f === 'place' && d.offsite === true)));
}

const pad2 = (n) => String(n).padStart(2, '0');
const MEAL_TIMES = { noon: '12:00', breakfast: '08:00', lunch: '12:30', dinner: '18:30' };
const WEEKDAYS = ['sun(?:day)?', 'mon(?:day)?', 'tue(?:s|sday)?', 'wed(?:nesday)?', 'thu(?:rs?|rsday)?', 'fri(?:day)?', 'sat(?:urday)?'];
const weekdayOf = (iso) => { const p = parseLocal(`${iso}T00:00`); return p ? new Date(p.ms).getUTCDay() : -1; };
const dayAfter = (iso) => { const p = parseLocal(`${iso}T00:00`); return p ? new Date(p.ms + 24 * 60 * 60 * 1000).toISOString().slice(0, 10) : ''; };
/**
 * A date and a time from the person's own words ("tomorrow lunch", "wednesday at 3pm"), against the programme days
 * ([{ iso }]) and the venue's today. Whatever cannot be read is left out; nothing is guessed.
 * "today" and "tomorrow" are calendar days and count only when they are programme days (ten days before the
 * conference, "tomorrow" is not its first day); a weekday is the first programme day on it, today or later.
 */
export function deriveWhen(evidence, { days = [], todayIso = '' } = {}) {
  const s = String(evidence || '').toLowerCase();
  const out = {};
  const ap = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(s);
  const hm = /\b(\d{1,2}):(\d{2})\b/.exec(s);
  const meal = /\b(noon|breakfast|lunch|dinner)\b/.exec(s);
  if (ap && +ap[1] >= 1 && +ap[1] <= 12 && +(ap[2] || 0) < 60) out.time = `${pad2((+ap[1] % 12) + (ap[3] === 'pm' ? 12 : 0))}:${ap[2] || '00'}`;
  else if (!ap && hm && +hm[1] < 24 && +hm[2] < 60) out.time = `${pad2(+hm[1])}:${hm[2]}`;
  else if (!ap && !hm && meal) out.time = MEAL_TIMES[meal[1]];
  const isos = (days || []).map((d) => d?.iso).filter((iso) => todayIso && iso >= todayIso).sort();
  const weekday = WEEKDAYS.findIndex((w) => new RegExp(`\\b${w}\\b`).test(s));
  let date;
  if (/\btoday\b/.test(s)) date = isos.find((iso) => iso === todayIso);
  else if (/\btomorrow\b/.test(s)) { const next = dayAfter(todayIso); date = isos.find((iso) => iso === next); }
  else if (weekday >= 0) date = isos.find((iso) => weekdayOf(iso) === weekday);
  if (date) out.date = date;
  return out;
}

const squash = (v) => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const NUMBER_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/**
 * Talk-to-post: keep from the model's answer ({ field: { value, evidence } }) only what the person's text supports.
 * The model is not trusted: a field stays only when its evidence is in the text (case and spacing aside); the day and
 * time are worked out here from that evidence, never taken from the model; a size must be a number in its evidence.
 * Evidence alone would let a model pair real words with a made-up value, so a place and every text detail must
 * themselves be in the text; a choice must be one of its options and a kind a type key (both with evidence).
 * The title is the one field the model may word itself. Details come as "details.<key>" (or nested under details).
 */
export function groundDraft(model, text, { days = [], todayIso = '' } = {}) {
  const out = {};
  if (!model || typeof model !== 'object') return out;
  const hay = squash(text);
  const ev = (f) => { const e = typeof f?.evidence === 'string' ? squash(f.evidence) : ''; return e && hay.includes(e) ? e : ''; };
  const said = (v) => { const q = ['string', 'number'].includes(typeof v) ? squash(v) : ''; return Boolean(q) && hay.includes(q); };
  if (typeof model.kind?.value === 'string' && (KIND_KEYS.has(model.kind.value) || /^t-[a-z0-9-]{1,30}$/.test(model.kind.value)) && ev(model.kind)) out.kind = model.kind.value;
  if (typeof model.title?.value === 'string' && model.title.value.trim()) out.title = model.title.value;
  if (typeof model.place?.value === 'string' && ev(model.place) && said(model.place.value)) out.place = model.place.value;
  if (model.offsite?.value === true && ev(model.offsite)) out.offsite = true;
  const n = Number(model.size?.value);
  const count = ev(model.size);
  if (count && Number.isInteger(n) && model.size.value !== '' && model.size.value != null
    && (new RegExp(`(^|\\D)${n}(\\D|$)`).test(count) || (NUMBER_WORDS[n - 2] && new RegExp(`\\b${NUMBER_WORDS[n - 2]}\\b`).test(count)))) out.size = n;
  const when = deriveWhen(`${ev(model.day)} ${ev(model.time)}`, { days, todayIso });
  if (when.date && when.time) out.startsAt = `${when.date}T${when.time}`;
  const nested = model.details && typeof model.details === 'object' ? model.details : {};
  const details = {};
  for (const [key, def] of DETAIL_DEFS) {
    const f = model[`details.${key}`] || nested[key];
    if (!ev(f)) continue;
    const v = f.value;
    const ok = def.kind === 'boolean' ? v === true
      : def.kind === 'choice' ? typeof v === 'string' && def.options.some((o) => o.toLowerCase() === v.trim().toLowerCase())
        : said(v);
    if (ok) details[key] = v;
  }
  if (Object.keys(details).length) out.details = details;
  return out;
}

/** Circles a draft might as well join: same type, same day, starting within an hour of it, with room, not your own. Nearest first. */
export function similarCircles(draft, circles, { limit = 2 } = {}) {
  const p = parseLocal(draft?.startsAt);
  if (!p || !draft.kind) return [];
  const gap = (c) => { const q = parseLocal(c?.startsAt); return q && q.date === p.date ? Math.abs(q.ms - p.ms) : Infinity; };
  return (circles || []).filter((c) => c && c.kind === draft.kind && gap(c) <= 60 * 60 * 1000 && !seatInfo(c).full && !c.mine)
    .sort((a, b) => gap(a) - gap(b)).slice(0, limit);
}

/**
 * "For you": circles whose audience shares a ribbon with the viewer come first, with the reason.
 * Then upcoming circles by date; undated ones last. Past circles (more than 2 hours ago) go to the end.
 */
export function rankCircles(circles, { myRibbons = [], now = Date.now() } = {}) {
  const mine = new Set(myRibbons);
  return [...(circles || [])].map((c) => {
    const shared = (c.audience || []).filter((k) => mine.has(k));
    const p = parseLocal(c.startsAt);
    const past = p ? p.ms < now - 2 * 60 * 60 * 1000 : false;
    const reasons = [];
    if (shared.length) reasons.push(`For ${shared.map(label).join(', ')}`);
    if (!(c.audience || []).length) reasons.push('Open to everyone');
    return { ...c, forYou: shared.length > 0 && !past, reasons, past, when: p ? p.ms : Infinity };
  }).sort((a, b) => (a.past - b.past) || (b.forYou - a.forYou) || (a.when - b.when) || String(a.title).localeCompare(String(b.title)));
}

/** "Sat 9 May · 12:30" from "2027-05-09T12:30" (no time-zone shifting: it is the venue's local time). */
export function whenLabel(startsAt) {
  const p = parseLocal(startsAt);
  if (!p) return '';
  const d = new Date(p.ms);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${day} · ${p.time}`;
}

/** Colours on the Circles page: 8 fixed hues (circle-soft.css .ms-h0 … .ms-h7). Never random: the same input gives the same hue. */
export const HUES = 8;
const KIND_HUE = { research: 0, jobs: 1, lunch: 2, dinner: 3, coffee: 4, outing: 5 };
export function hueOf(text) {
  let h = 0;
  for (const ch of String(text || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % HUES;
}
/** A type's hue: each built-in type has its own; a custom type gets one from its key. */
export const kindHue = (key) => (key in KIND_HUE ? KIND_HUE[key] : hueOf(key));
/** A person's hue, from their ORCID iD (or name). */
export const personHue = (p) => hueOf(p?.orcid || p?.name || '');
