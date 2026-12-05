/**
 * Circle tab (issue #154): People who chose to show their ORCID card, and circles (small meetups) that anyone
 * signed in with ORCID can post (the sheet's markup is in circle-post.js). Data: /api/v1/circle/* (server/circle.mjs).
 * Everything else stays on the phone:
 * "Add to My plan" saves a circle in Saved schedules on this device only.
 */
import { uiGlyph } from '../core/ui-glyphs.js';
import { CIRCLE_SIGN_IN_NOTICE, loadAuth, takeSignInResult } from '../core/sign-in.js';
import { orcidStartHref } from '../core/voice-gate.js';
import { connectTo } from '../connections/connections.js';
import { PRESET_RIBBONS, ribbonColor, ribbonInk } from '../core/ribbons.js';
import { LIMITS, CIRCLE_KINDS, kindOf, detailTags, seatInfo, seatText, whenLabel, normalizeCircle, normalizeType, parseLocal, TYPE_ICONS, programmeClockMs , kindHue, personHue } from '../core/circles.js';
import { circleFloors } from '../core/floor-plans.js';
import { placementHtml, allKinds, fmtMin, SLIDER } from './circle-map.js';
import { sayStepHtml, formStepHtml, sheetHtml, readForm, draftToBody, emptyDraft, draftFromParsed, missingNow, askLead, SAY_MAX, WHEEL_ROW, ONLINE_KIND, templateText } from './circle-post.js';
import { listen, recognitionSupported, engineName } from '../speech.js';
import { prepareCirclePhoto, normalizePhotoAlt } from '../core/circle-photo.js';
import { mountCircleDiscussions, circleHeadHtml, DISCUSSION_DRAFT_KEY, BACK_SVG } from './circle-discussions.js';
import { createReactionPicker, reactionButtonsHtml } from './circle-reactions.js';
import { notGoingHtml, notGoingLineHtml, cancelledNoteHtml, meetupTalkHtml, cancelDialogHtml, cancelledShown, mergeCircle, cancelNotices } from './circle-meetup.js';

const API = 'api/v1/circle';
const SNACK_MS = 4000;
const JOIN_NOTICE_KEY = 'mochi.circle.joinNotice';
const CANCEL_SEEN_KEY = 'mochi.circle.cancelSeen';
const LIVE_MS = 4000; // an open meetup re-reads its RSVPs and comments this often while the page is in view
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let mounted = null;

export function isCircleMounted() { return Boolean(mounted?.root?.isConnected); }
export function unmountCircle() { clearTimeout(mounted?.connectTimer); mounted?.voice?.cancel(); mounted?.events?.abort(); clearTimeout(mounted?.snackTimer); clearTimeout(mounted?.askTimer); mounted = null; }

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) throw Object.assign(new Error(data.error || `Something went wrong (${res.status}).`), { status: res.status, details: data.details || null });
  return data;
}

async function callPhoto(method, id, { blob, alt } = {}) {
  const headers = {};
  if (alt != null) headers['X-Photo-Alt'] = String(alt);
  if (blob) headers['Content-Type'] = blob.type || 'image/jpeg';
  const res = await fetch(`${API}/circles/${encodeURIComponent(id)}/photo`, {
    method, credentials: 'same-origin', headers, body: blob || undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) throw Object.assign(new Error(data.error || `Something went wrong (${res.status}).`), { status: res.status, details: data.details || null });
  return data;
}

const photoSrc = (c) => c.photo ? `${API}/circles/${encodeURIComponent(c.id)}/photo${c.updatedAt ? `?v=${encodeURIComponent(c.updatedAt)}` : ''}` : '';

const chip = (key, label, primary = false) => `<span class="people-ribbon${primary ? ' primary' : ''}" style="--ribbon-color:${ribbonColor(key)};--ribbon-ink:${ribbonInk(key)}">${esc(label)}</span>`;
const orcidLink = (id, sandbox) => `<a class="orcid-id" href="${sandbox ? 'https://sandbox.orcid.org' : 'https://orcid.org'}/${esc(id)}" target="_blank" rel="noopener noreferrer"><span class="orcid-mark" aria-hidden="true">iD</span> ${esc(id)}</a>`;

const DISCUSSIONS_HASH = '#/circle/discussions';
const PEOPLE_HEADING = '<div class="circle-people-heading"><span class="small muted">People</span></div>';

function circleRoute(hash) {
  const [path, query] = hash.split('?');
  const thread = /^#\/circle\/discussions\/([\w-]{1,40})$/.exec(path);
  return { online: path === DISCUSSIONS_HASH || Boolean(thread), threadId: thread?.[1], path, query: new URLSearchParams(query) };
}

export function circleShellHtml(hash = '#/circle') {
  const { online, threadId } = circleRoute(hash);
  return `<section class="circle-view" id="circle" aria-labelledby="circle-h">
    <div id="circle-people" aria-label="People">${PEOPLE_HEADING}<p class="small muted">Loading people…</p></div>
    <div class="circle-surface ms-scope">
      <div id="circle-status" role="status"></div>
      <div id="circle-circles">${threadId ? '' : circleHeadHtml(online)}<p class="ms-empty">${online ? 'Loading discussions…' : 'Loading circles…'}</p></div>
    </div>
    <div id="circle-sheet" class="ms-sheet-layer ms-scope" hidden></div>
    <dialog id="circle-signin" class="circle-dialog"></dialog>
  </section>`;
}

/* Small star badge on a saved researcher's avatar: the same baby-blue star as saved people in Connections. */
const SAVED_MARK = '<b class="circle-saved-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="11" height="11" focusable="false"><path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.5l-5.1 2.7 1-5.6-4.1-4 5.7-.8z"/></svg></b>';
// Accents fold (Zoë = Zoe); letters and digits of every script stay, so 王小明 is a key too (Codex P2).
const nameKey = (s) => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/*
 * People appear as one horizontal, keyboard-accessible row; tap for their full card.
 * Only people who signed in with ORCID and opted in to Circle are listed (Yun 2026-12-04): a researcher starred in
 * Connections may never sign in, so a star alone does not put anyone here.
 * saved: researchers this person starred in Connections (from their own device, never sent anywhere). Those who are on
 * Circle come first, highlighted with a ring and star.
 */
export function peopleHtml(people, { me = null, myCard = null, sandbox = false, person = null, saved = [] } = {}) {
  const savedNames = new Set((saved || []).map((s) => nameKey(s.name)).filter(Boolean));
  const isSaved = (p) => savedNames.has(nameKey(p.name));
  const open = (p) => (p.ribbons || []).some((r) => r.key === 'open_to_chat');
  const sorted = [...people].sort((a,b) => (Number(isSaved(b)) - Number(isSaved(a))) || (Number(open(b)) - Number(open(a))));
  const selected = people.find((p) => p.orcid === person);
  const initialsOf2 = (name) => name.split(/\s+/).filter(Boolean).map((part) => [...part][0]).slice(0,2).join('');
  const row = sorted.map((p) => {
    const name = p.name || 'ORCID member';
    const initials = initialsOf2(name);
    const isOpen = open(p), sv = isSaved(p);
    return `<li><button class="circle-person" type="button" data-person="${esc(p.orcid)}" aria-label="${esc(name)}${sv ? ', starred' : ''}${isOpen ? ', open to chat' : ''}" aria-expanded="${p.orcid === person}" aria-controls="circle-person-detail" title="${esc(name)}"><span class="circle-avatar ms-hue ms-h${personHue(p)}${isOpen ? ' open-to-chat' : ''}${sv ? ' is-saved' : ''}" aria-hidden="true">${esc(initials)}${isOpen ? '<i><span class="ms-icon">☕︎</span></i>' : ''}${sv ? SAVED_MARK : ''}</span><span class="circle-person-label">${esc(name.split(/\s+/)[0])}</span></button></li>`;
  }).join('');
  const nSavedIn = sorted.filter(isSaved).length;
  const isMe = selected && me?.orcid === selected.orcid;
  const detail = selected ? `<article class="card person-card" data-orcid="${esc(selected.orcid)}">
    <header class="row between"><h2 class="person-name">${esc(selected.name || 'ORCID member')}${isMe ? ' <span class="badge">You</span>' : ''}</h2><button class="person-close" type="button" data-close-person aria-label="Close person details"><span class="ms-icon" aria-hidden="true">×</span></button></header>
    <div class="person-ribbons">${(selected.ribbons || []).map((r) => chip(r.key,r.label,r.key === selected.primaryRibbonKey)).join('')}</div>
    ${selected.bio ? `<p class="person-bio">${esc(selected.bio)}</p>` : ''}
    <div class="person-foot"><p class="person-orcid">${orcidLink(selected.orcid,sandbox)}</p><div class="person-actions person-actions--end">
      ${isMe ? '<a class="ms-btn ms-btn--tonal ms-btn--sm ms-hit" href="#/settings">Edit your card</a>' : `<button class="ms-btn ms-btn--tonal ms-btn--sm ms-hit person-connect" type="button" data-connect="${esc(selected.name)}"><span class="ms-icon is-filled person-connect__check" aria-hidden="true">✓</span><span class="person-connect__label">Connect</span></button>`}
    </div></div></article>` : '';
  return `${PEOPLE_HEADING}
    ${people.length ? `<ul class="circle-people-row" aria-label="${nSavedIn ? 'People who opted in, your starred researchers first' : 'People who opted in'}">${row}</ul>` : '<p class="small muted circle-no-people">No people yet.</p>'}
    <div id="circle-person-detail"${selected ? '' : ' hidden'}>${detail}</div>`;
}

/* ── Circles ────────────────────────────────────────────────────────────── */

function whereLabel(c, floors) {
  if (c.offsite) return c.place || 'Not at the venue';
  const f = c.spot ? floors.find((x) => x.id === c.spot.floor) : null;
  return [f ? f.label : '', c.place].filter(Boolean).join(' · ');
}

/* Soft Material pieces (css/circle-soft.css). Icons are ligature names from the subset font; never emoji. */
const icon = (name, filled = false) => `<span class="ms-icon${filled ? ' is-filled' : ''}" aria-hidden="true">${uiGlyph(name)}</span>`;
const meta = (symbol, text, cls = '') => `<span class="ms-meta${cls}">${icon(symbol)}${esc(text)}</span>`;
const initialsOf = (name) => String(name || '').split(/\s+/).filter(Boolean).map((part) => [...part][0]).slice(0, 2).join('').toUpperCase() || '?';
const SEAT_DOTS = 12;
/**
 * Seat dots: one per seat (or one per person when there is no limit), never more than 12. The taken ones run from a pale
 * to the full shade of the type's colour, so the row deepens as the circle fills. The text next to it says the numbers.
 */
function seatDots(info) {
  const total = Math.min(SEAT_DOTS, info.size == null ? info.taken : info.size);
  const on = Math.min(total, info.taken);
  const shade = (i) => (on < 2 ? 100 : Math.round(35 + (65 * i) / (on - 1))); // % of the full colour: 35 → 100
  return `<span class="ms-dots" aria-hidden="true">${Array.from({ length: total }, (_, i) => (i < on ? `<span class="ms-dot is-on" style="--s:${shade(i)}%"></span>` : '<span class="ms-dot"></span>')).join('')}</span>`;
}
const tagsHtml = (c, custom) => detailTags(c, custom).map((t) => meta(t.symbol, t.label)).join('');
const saveLabel = (saved) => (saved ? 'Remove from My plan' : 'Add to My plan');

/** One list row: header (type, time, place, Join / Going / Full), body (title, tags), actions (seats, save). */
function circleRow(c, { me, saved, custom, floors }) {
  const k = kindOf(c.kind, custom), where = whereLabel(c, floors), seats = seatInfo(c), time = parseLocal(c.startsAt)?.time || '';
  const id = esc(c.id);
  // A past circle takes no new joins, but someone who joined can still leave: their name is shown until it expires.
  const seatBtn = c.mine || c.cancelled || (c.past && !(me && c.joined)) ? ''
    : !me ? '<a class="ms-btn ms-btn--ghost ms-btn--sm ms-hit" href="#/settings">Sign in</a>'
    : c.joined ? `<button type="button" class="ms-btn ms-btn--ghost ms-btn--sm ms-hit" data-leave="${id}" aria-label="Going. Leave ${esc(c.title)}">${icon('check_circle', true)}Going</button>`
    : seats.full ? '' // the seat row already says Full
    : `<button type="button" class="ms-btn ms-btn--tonal ms-btn--sm ms-hit" data-join="${id}" aria-label="Join ${esc(c.title)}">${icon('event_seat')}Join</button>`;
  const tags = tagsHtml(c, custom);
  const talk = Number(c.commentCount) || 0;
  return `<article class="ms-item ms-hue ms-h${kindHue(c.kind)}${c.past || c.cancelled ? ' is-past' : ''}" data-circle="${id}">
    <div class="ms-item__head">
      <span class="ms-avatar ms-avatar--type">${icon(k.symbol)}</span>
      <div class="ms-item__who"><div class="ms-item__name">${esc(k.label)}</div><div class="ms-metas">${time ? meta('schedule', time) : ''}${where ? meta('location_on', where, ' ms-meta--wrap') : ''}${c.cancelled ? '<span class="ms-meta ms-past">Cancelled</span>' : c.past ? '<span class="ms-meta ms-past">Past</span>' : ''}</div></div>
      ${seatBtn}
    </div>
    <div class="ms-item__body">
      <h3 class="ms-item__title"><button type="button" class="linkish ms-open" data-open="${id}">${esc(c.title)}</button></h3>
      ${tags ? `<div class="ms-metas ms-tags">${tags}</div>` : ''}
      <div class="ms-item__actions"><span class="ms-seats">${seatDots(seats)}<span class="ms-seats__text">${esc(seatText(seats))}</span></span>${talk ? `<span class="ms-meta ms-talk-count">${icon('forum')}${talk} ${talk === 1 ? 'comment' : 'comments'}</span>` : ''}</div>
      ${c.cancelled ? '' : reactionButtonsHtml(c)}
    </div>
  </article>`;
}

/** The opened circle: tags, title, when and where, note, photo, who is going, and what the viewer can do. */
function reminderWord(reminded, n) {
  if (!reminded) return 'Remind me';
  if (n == null) return 'Reminder on';
  return `Reminder ${n}`;
}

const LEAVE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/></svg>';

function circleDetail(c, { me, saved, reminded, reminderNumber = null, custom, floors, talkDraft = '', talkNote = '', fresh, talkNewest = true }) {
  const k = kindOf(c.kind, custom), where = whereLabel(c, floors), seats = seatInfo(c), id = esc(c.id);
  const going = (c.going || []).length ? c.going : (c.host ? [{ ...c.host, host: true, ribbon: null }] : []);
  const people = going.map((p) => {
    const mine = Boolean(me?.orcid && p.orcid === me.orcid), name = p.name || 'ORCID member';
    return `<li class="ms-person"><span class="ms-avatar ms-avatar--person ms-hue ms-h${personHue(p)}${mine ? ' ms-avatar--me' : ''}" aria-hidden="true">${esc(initialsOf(name))}</span><span class="ms-person__name">${esc(name)}${mine ? ' <span class="ms-person__you">(you)</span>' : ''}</span>${p.host ? meta('flag', 'Host') : ''}${p.ribbon?.label ? meta('label', p.ribbon.label) : ''}</li>`;
  }).join('');
  const seatLine = seats.size == null ? `${seats.taken} going · no limit` : `${seats.taken} of ${seats.size} going · ${seats.full ? 'full' : `${seats.left} left`}`;
  const audience = (c.audience || []).map((key) => (PRESET_RIBBONS.find((r) => r.key === key) || {}).label || key);
  const cancelled = Boolean(c.cancelled);
  const canSeat = me && !c.mine && !c.past && !cancelled;
  // RSVP (#280): Join takes a seat, Not going sits next to it. Save and Leave (for people going) are top right.
  const actions = [
    canSeat && !c.joined && !seats.full ? `<button type="button" class="ms-btn ms-btn--filled ms-hit" data-join="${id}">${icon('event_seat')}Join</button>` : '',
    canSeat ? notGoingHtml(c) : '',
    canSeat && c.joined && c.startsAt ? `<button type="button" class="ms-btn ms-btn--tonal ms-hit" data-remind="${id}" aria-pressed="${reminded}">${icon('notifications', reminded)}${reminderWord(reminded, reminderNumber)}</button>` : '',
    !me && !c.past && !cancelled ? '<a class="ms-btn ms-btn--filled ms-hit" href="#/settings">Sign in to join</a>' : '',
    !(canSeat && c.joined) && saved && c.startsAt && !c.past && !cancelled ? `<button type="button" class="ms-btn ms-btn--ghost ms-hit" data-remind="${id}" aria-pressed="${reminded}">${icon('notifications', reminded)}${reminderWord(reminded, reminderNumber)}</button>` : '',
    c.mine && !cancelled ? `<button type="button" class="ms-btn ms-btn--ghost ms-hit" data-edit="${id}">${icon('edit')}Edit</button>` : '',
    // The host cancels (it stays listed as cancelled, #190); once cancelled, or for an organizer, Delete removes it.
    c.canCancel && !c.past ? `<button type="button" class="ms-btn ms-btn--ghost ms-btn--danger ms-hit" data-cancel-circle="${id}">${icon('close')}Cancel circle</button>` : '',
    c.canDelete && (!c.mine || cancelled || c.past || !c.canCancel) ? `<button type="button" class="ms-btn ms-btn--ghost ms-btn--danger ms-hit" data-delete="${id}">${icon('delete')}Delete</button>` : '',
  ].filter(Boolean).join('');
  const leave = me && !c.mine && c.joined && !cancelled // also when past: their name shows until it expires
    ? `<button type="button" class="ms-roundbtn ms-hit" data-leave="${id}" aria-label="Leave ${esc(c.title)}" title="Leave">${LEAVE_SVG}</button>` : '';
  return `<div class="ms-detail__bar">
    <button type="button" class="ms-roundbtn ms-back ms-hit" data-back aria-label="Back to Circles">${BACK_SVG}</button>
    ${leave ? `<span class="ms-detail__tools">${leave}</span>` : ''}
  </div>
  <article class="ms-detail ms-hue ms-h${kindHue(c.kind)}${c.past || cancelled ? ' is-past' : ''}" data-circle="${id}">
    <div class="ms-metas ms-tags">${meta(k.symbol, k.label, ' ms-meta--type')}${tagsHtml(c, custom)}</div>
    <div class="ms-detail__head"><h1 id="circle-h" class="ms-page-title" tabindex="-1">${esc(c.title)}</h1><button type="button" class="ms-iconbtn ms-hit ms-detail__save" data-plan="${id}" aria-pressed="${saved}" aria-label="${saveLabel(saved)}: ${esc(c.title)}" title="${saved ? 'Saved' : 'Save'}">${icon('bookmark', saved)}</button></div>
    <div class="ms-metas ms-detail__when">${meta('schedule', whenLabel(c.startsAt) || 'Time to be agreed')}${where ? meta('location_on', where, ' ms-meta--wrap') : ''}${c.past && !cancelled ? '<span class="ms-meta ms-past">Past</span>' : ''}</div>
    ${cancelledNoteHtml(c)}
    ${c.note ? `<p class="ms-detail__note">${esc(c.note)}</p>` : ''}
    ${cancelled ? '' : reactionButtonsHtml(c)}
    ${c.photo ? `<img class="circle-photo" src="${esc(photoSrc(c))}" alt="${esc(c.photo.alt || c.title || 'Circle photo')}">` : ''}
    ${audience.length ? `<p class="ms-detail__for">${meta('how_to_reg', `For ${audience.join(', ')}`, ' ms-meta--wrap')}</p>` : ''}
    <section class="ms-going" aria-labelledby="circle-going-h">
      <h2 id="circle-going-h" class="ms-section-title">${esc("Who's going")}</h2>
      <p class="ms-seats">${seatDots(seats)}<span class="ms-seats__text">${esc(seatLine)}</span></p>
      ${people ? `<ul class="ms-people">${people}</ul>` : ''}
      ${notGoingLineHtml(c, me)}
    </section>
    ${actions ? `<div class="ms-actions">${actions}</div>` : ''}
    <p class="ms-hostline">Host: ${esc(c.host?.name || 'ORCID member')}</p>
    ${meetupTalkHtml(c, { me, draft: talkDraft, note: talkNote, fresh, newestFirst: talkNewest })}
  </article>`;
}

/**
 * The Circles pane. List: type filter chips, then circles by start time under a heading per day (days that are over
 * after the ones to come, undated last).
 * Detail (openId): one circle with who is going. toast: { text, circleId } shows the snackbar. Signed in: the post FAB.
 */
export function circlesHtml(circles, { me = null, savedIds = new Set(), reminderIds = new Set(), reminderNumbers = null, now = Date.now(), custom = [], floors = [], filter = 'all', openId = null, toast = null, liveDiscussions = false, talkDraft = '', talkNote = '', fresh = new Set(), talkNewest = true } = {}) {
  const every = (circles || []).map((c) => { const p = parseLocal(c.startsAt); return { ...c, past: Boolean(p && p.ms < now), when: p }; });
  const open = openId == null ? null : every.find((c) => c.id === openId) || null;
  // A cancelled circle stays in the list only for the people it concerns (cancelledShown); its own page always opens.
  const all = every.filter((c) => cancelledShown(c, { saved: savedIds.has(`circle:${c.id}`) }));
  const dock = `<div class="ms-dock">${toast?.text ? `<div class="ms-snack" role="status">${icon(toast.circleId ? 'check_circle' : 'notifications')}<span class="ms-snack__text">${esc(toast.text)}</span>${toast.circleId && !open ? `<button type="button" class="ms-btn ms-btn--text ms-snack__act ms-hit" data-open="${esc(toast.circleId)}">${esc("Who's going")}</button>` : ''}</div>` : ''}</div>`;
  if (open) return `${circleDetail(open, { me, saved: savedIds.has(`circle:${open.id}`), reminded: reminderIds.has(`circle:${open.id}`), reminderNumber: reminderNumbers?.get(`circle:${open.id}`) ?? null, custom, floors, talkDraft, talkNote, fresh, talkNewest })}${dock}`;

  // One chip per type that has circles: built-in types in their own order, then the ones people added.
  const present = new Map();
  for (const c of all) { const k = kindOf(c.kind, custom); if (!present.has(k.key)) present.set(k.key, k); }
  const order = (k) => { const i = CIRCLE_KINDS.findIndex((x) => x.key === k.key); return i < 0 ? CIRCLE_KINDS.length : i; };
  const kinds = [...present.values()].sort((a, b) => order(a) - order(b) || String(a.label).localeCompare(String(b.label)));
  const on = present.has(filter) ? filter : 'all';
  const filterChip = (key, label, symbol) => `<button type="button" class="ms-tab${on === key ? ' is-selected' : ''}" data-filter="${esc(key)}" aria-pressed="${on === key}">${symbol ? icon(symbol) : ''}${esc(label)}</button>`;
  const chips = kinds.length ? `<div class="ms-tabs ms-filter-tabs" role="group" aria-label="Circle type">${filterChip('all', 'All', '')}${kinds.map((k) => filterChip(k.key, k.label, k.symbol)).join('')}</div>` : '';
  const reportType = me && on.startsWith('t-') ? `<p class="ms-typeline"><button type="button" class="ms-btn ms-btn--text ms-btn--sm ms-hit" data-report-type="${esc(on)}" aria-label="Report category ${esc(present.get(on).label)}">${icon('flag')}Report this type</button></p>` : '';

  const shown = all.filter((c) => on === 'all' || kindOf(c.kind, custom).key === on);
  const dated = shown.filter((c) => c.when).sort((a, b) => a.when.ms - b.when.ms || String(a.title).localeCompare(String(b.title)) || String(a.id).localeCompare(String(b.id)));
  const undated = shown.filter((c) => !c.when).sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0) || String(a.id).localeCompare(String(b.id)));
  const days = new Map();
  for (const c of dated) { if (!days.has(c.when.date)) days.set(c.when.date, []); days.get(c.when.date).push(c); }
  const row = (c) => circleRow(c, { me, saved: savedIds.has(`circle:${c.id}`), custom, floors });
  const section = (key, heading, list) => `<section class="ms-day" aria-labelledby="circle-day-${key}"><h2 id="circle-day-${key}" class="ms-day__h">${esc(heading)}</h2>${list.map(row).join('')}</section>`;
  // Days that still have something to come first, in date order; then days that are over, the latest first.
  const over = ([, list]) => list.every((c) => c.past);
  const byDay = [...[...days].filter((d) => !over(d)), ...[...days].filter(over).reverse()];
  const sections = byDay.map(([date, list]) => section(date, `${whenLabel(list[0].startsAt).split(' · ')[0]}, by start time`, list)).join('')
    + (undated.length ? section('none', 'Time to be agreed', undated) : '');
  return `${circleHeadHtml(false, { live: liveDiscussions })}
    ${chips}${reportType}
    ${sections || '<p class="ms-empty">No circles yet.</p>'}
    ${dock}`;
}

/** The venue's own date and time of day right now: { iso: 'YYYY-MM-DD', minute }, or null when its time zone is unusable. */
function venueToday(model, now = new Date()) {
  const tz = model?.conference?.timeZone || 'UTC';
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
    return { iso: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
  } catch { return null; }
}
/** The venue's "now" as { dayIndex, minute } when today is a conference day, else null. */
function venueNow(model, now = new Date()) {
  const today = venueToday(model, now);
  const dayIndex = today ? (model?.days || []).findIndex((d) => d.iso === today.iso) : -1;
  return dayIndex >= 0 ? { dayIndex, minute: today.minute } : null;
}

const clampMinute = (m) => Math.min(SLIDER.max, Math.max(SLIDER.min, Math.round(m / SLIDER.step) * SLIDER.step));
const minuteOf = (startsAt) => { const p = parseLocal(startsAt); return p ? Number(p.time.slice(0, 2)) * 60 + Number(p.time.slice(3)) : null; };

/* ── Mount ──────────────────────────────────────────────────────────────── */

/** What makes a draft "changed": everything the person can set (not which parts of the sheet are open). */
const draftMark = (d) => JSON.stringify([d.kind, d.title, d.place, d.note, String(d.size ?? ''), d.audience, d.dayIndex, d.time, d.spot, d.offsite, d.details,
  d.photo ? [Boolean(d.photo.blob), Boolean(d.photo.removed), d.photo.alt || ''] : null, d.newTypeLabel || '']);
const dropPreview = (d) => { if (d?.photo?.preview && String(d.photo.preview).startsWith('blob:')) { try { URL.revokeObjectURL(d.photo.preview); } catch { /* */ } } };

export async function mountCircle(root, { model, savedSessions, toast = () => {}, clock = null, openReminder, setReminder, reminderIds, reminderNumbers, speechLang = null } = {}) {
  unmountCircle();
  if (!root) return;
  const events = new AbortController();
  const on = (el, ev, fn, opts = {}) => el?.addEventListener(ev, fn, { ...opts, signal: events.signal });
  const route = circleRoute(location.hash);
  const signInResult = takeSignInResult();
  const resume = route.query.get('compose') === '1' ? 'compose' : route.query.get('reply') === '1' ? 'reply' : null;
  if (resume) {
    route.query.delete('compose'); route.query.delete('reply');
    const rest = route.query.toString();
    history.replaceState(history.state, '', `${location.pathname}${location.search}${route.path}${rest ? `?${rest}` : ''}`);
  }
  const floors = circleFloors(model);
  const days = model?.days || [];
  const nowAt = venueNow(model) || (clock ? { dayIndex: clock.day, minute: clock.minute } : null);
  const nowMs = programmeClockMs(model, clock) ?? Date.now();
  const state = {
    root, events, person: null, people: [], circles: [], custom: [], me: null, myCard: null, sandbox: false,
    dayIndex: nowAt ? nowAt.dayIndex : 0, floorId: floors[0]?.id || '', minute: clampMinute(nowAt ? nowAt.minute : 12 * 60 + 30), dayPicked: Boolean(nowAt),
    post: null, voice: null, askTimer: null, // the post sheet (see openPost), the running speech recognition, the "question answered" timer
    filter: 'all', openId: (/^#\/circle\/circles\/([\w-]{1,40})$/.exec(location.hash.split('?')[0]) || [])[1] || null, snack: null, snackTimer: null, listScroll: 0,
    // The open meetup's comments (#280): unsent words (for talkFor), the last sending message, the ones that just came in.
    talkDraft: '', talkFor: null, talkNote: '', fresh: new Set(), sendingComment: false, talkNewest: true, liveBusy: false, liveVersion: 0,
  };
  mounted = state;
  const $ = (sel) => root.querySelector(sel);
  const status = (t) => { const el = $('#circle-status'); if (el) el.textContent = t; };
  const authPending = loadAuth().then((auth) => {
    state.me = auth.user || null;
    state.sandbox = Boolean(auth.sandbox);
    return auth;
  });
  const peoplePane = $('#circle-people');
  // Researchers saved in Connections ("meetup" entries on this device) lead the People row (2026-12-02).
  const savedResearchers = () => (savedSessions?.list?.() || []).filter((e) => e && e.kind === 'meetup' && (e.personName || e.title))
    .map((e) => ({ id: e.id, name: e.personName || e.title, session: e.sessionId && e.title !== e.personName ? e.title : '' }));
  const drawPeople = () => { peoplePane.innerHTML = peopleHtml(state.people, { ...state, saved: savedResearchers() }); };

  async function reloadPeople() {
    try {
      const [{ people }] = await Promise.all([call('GET', '/people'), authPending]);
      if (mounted !== state) return;
      state.people = people;
      drawPeople();
    } catch {
      if (mounted === state) peoplePane.innerHTML = `${PEOPLE_HEADING}<p class="small muted">Could not load people.</p>`;
    }
  }

  on(peoplePane, 'click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const { person, connect } = button.dataset;
    if (person || button.hasAttribute('data-close-person')) {
      const previous = state.person;
      state.person = person && person !== previous ? person : null;
      drawPeople();
      const focusId = person || previous;
      if (focusId) $(`[data-person="${CSS.escape(focusId)}"]`)?.focus();
      return;
    }
    if (connect === undefined || button.classList.contains('is-done')) return;
    clearTimeout(state.connectTimer);
    button.classList.add('is-done');
    button.setAttribute('aria-disabled', 'true');
    button.querySelector('.person-connect__label').textContent = 'Connected';
    status(`Opening Connections with ${connect}.`);
    const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 250 : 750;
    state.connectTimer = setTimeout(() => {
      if (mounted !== state) return;
      connectTo(connect);
      location.hash = '#/connections';
    }, delay);
  });

  async function signIn(title, returnHash) {
    const auth = await authPending;
    if (mounted !== state) return;
    if (!auth.enabled) { status('Sign-in is currently unavailable.'); return; }
    const dialog = $('#circle-signin');
    if (!dialog || dialog.open) return;
    dialog.setAttribute('aria-labelledby', 'circle-signin-title');
    dialog.setAttribute('aria-describedby', 'circle-signin-desc');
    dialog.innerHTML = `<h2 id="circle-signin-title" class="ms-section-title">${esc(title)}</h2>
      <p id="circle-signin-desc" class="small muted">${esc(CIRCLE_SIGN_IN_NOTICE)}</p>
      <div class="circle-dialog-actions">
        <a class="ms-btn ms-btn--filled ms-hit" href="${esc(orcidStartHref(returnHash))}">Sign in with ORCID</a>
        <form method="dialog"><button type="submit" class="ms-btn ms-btn--text ms-hit">Cancel</button></form>
      </div>`;
    dialog.showModal();
  }
  if (route.online) {
    await Promise.all([
      reloadPeople(),
      mountCircleDiscussions(root, {
        call, threadId: route.threadId, authPending, resume: signInResult === 'ok' ? resume : null, signIn, signal: events.signal,
      }),
    ]);
    return;
  }
  const meetupHash = (id) => `#/circle/circles/${encodeURIComponent(id)}`;
  const pendingReactions = new Set();
  const redrawReaction = (circle, focusEmoji) => {
    const old = $(`[data-reactions-for="${CSS.escape(circle.id)}"]`);
    if (!old) return;
    const hadFocus = old.contains(document.activeElement);
    old.outerHTML = reactionButtonsHtml(circle, pendingReactions.has(circle.id));
    if (hadFocus) {
      const next = $(`[data-reactions-for="${CSS.escape(circle.id)}"]`);
      (next.querySelector(`[data-circle-reaction="${CSS.escape(focusEmoji)}"]`) || next.querySelector('[data-add-reaction]'))?.focus({ preventScroll: true });
    }
  };
  /** The inline emoji bar opened or closed: focus '' = the add button, an emoji = that pick in the bar, null = stay. */
  const redrawReactionBar = (id, focus) => {
    const circle = state.circles.find((c) => c.id === id);
    const old = circle && $(`[data-reactions-for="${CSS.escape(id)}"]`);
    if (!old) return;
    old.outerHTML = reactionButtonsHtml(circle, pendingReactions.has(id));
    if (focus == null) return;
    const next = $(`[data-reactions-for="${CSS.escape(id)}"]`);
    (focus && next.querySelector(`[data-emoji-pick="${CSS.escape(focus)}"]`) || next.querySelector('[data-add-reaction]'))?.focus({ preventScroll: true });
  };
  async function react(id, emoji, adding) {
    if (pendingReactions.has(id)) return;
    const circle = state.circles.find((c) => c.id === id);
    if (!circle) return;
    pendingReactions.add(id);
    redrawReaction(circle, emoji);
    try {
      const { reactions } = await call(adding ? 'PUT' : 'DELETE', `/circles/${encodeURIComponent(id)}/reactions/${encodeURIComponent(emoji)}`);
      if (mounted !== state) return;
      state.circles = state.circles.map((current) => current.id === id ? { ...current, reactions } : current);
    } catch (err) {
      if (mounted !== state) return;
      if (err.status === 401) await signIn('Sign in to add a reaction', meetupHash(id));
      else status(err.message);
    } finally {
      pendingReactions.delete(id);
      const current = state.circles.find((c) => c.id === id);
      if (mounted === state && current) redrawReaction(current, emoji);
    }
  }
  const pickReaction = createReactionPicker(root, { onPick: (id, emoji) => react(id, emoji, true), redraw: redrawReactionBar, signal: events.signal });
  /** Drop an old message, but keep a "moved" notice until the page is left: it carries the way to the reminder. */
  const clearStatus = () => { const el = $('#circle-status'); if (el && !el.querySelector('.ms-moved')) el.textContent = ''; };
  const scroller = root.closest('main');
  const refocus = (sel) => $(sel)?.focus({ preventScroll: true });

  /** The snackbar: shown by the next draw, gone after 4 s (it waits while the keyboard focus is inside it). */
  const hideSnack = () => {
    const el = $('.ms-snack');
    if (el?.contains(document.activeElement)) { state.snackTimer = setTimeout(hideSnack, SNACK_MS); return; }
    state.snack = null;
    el?.remove();
    $('.ms-fab')?.classList.remove('is-raised');
  };
  const showSnack = (text, circleId = null) => {
    clearTimeout(state.snackTimer);
    state.snack = { text, circleId };
    state.snackTimer = setTimeout(hideSnack, SNACK_MS);
  };

  const savedIds = () => new Set((savedSessions?.list?.() || []).map((e) => e.id));
  const remindedIds = () => reminderIds ? reminderIds() : new Set();
  const kinds = () => allKinds(state.custom);

  const drawCircles = () => {
    const el = $('#circle-circles');
    if (!el) return;
    // Choosing the meeting point on the floor plan: the sheet steps aside and the plan takes the pane.
    if (state.post?.placing) { el.innerHTML = `<h1 id="circle-h" class="ms-page-title">Circles</h1>${placementHtml(state, { model })}`; return; }
    const talking = state.talkFor === state.openId;
    const ctx = { me: state.me, savedIds: savedIds(), reminderIds: remindedIds(), reminderNumbers: reminderNumbers?.() ?? null, sandbox: state.sandbox, custom: state.custom, floors, now: nowMs, filter: state.filter, openId: state.openId, toast: state.snack, liveDiscussions: state.liveDiscussions,
      talkDraft: talking ? state.talkDraft : '', talkNote: talking ? state.talkNote : '', fresh: state.fresh,
      talkNewest: state.talkNewest };
    const chipScroll = el.querySelector('.ms-chips')?.scrollLeft || 0; // the chip row keeps its place across redraws
    // A redraw (a live update, an answer) keeps the focus where it was: the comment box with its caret, or the same button.
    const active = el.contains(document.activeElement) ? document.activeElement : null;
    const caret = active?.id === 'cm-reply' ? [active.selectionStart, active.selectionEnd] : null;
    const key = active && !caret ? [...active.attributes].find((a) => a.name.startsWith('data-')) : null;
    el.innerHTML = circlesHtml(state.circles, ctx);
    state.fresh = new Set();
    const chips = el.querySelector('.ms-chips');
    if (chips) chips.scrollLeft = chipScroll;
    if (caret) { const box = el.querySelector('#cm-reply'); box?.focus({ preventScroll: true }); box?.setSelectionRange(...caret); }
    else if (key) el.querySelector(`[${key.name}="${CSS.escape(key.value)}"]`)?.focus({ preventScroll: true });
  };

  /** Pick a sensible day and time once circles are known: the next day with circles, at its first one. */
  const settleDay = () => {
    if (state.dayPicked || !days.length) return;
    const dated = state.circles.map((c) => parseLocal(c.startsAt)).filter(Boolean).sort((a, b) => a.ms - b.ms);
    const first = dated.find((p) => days.some((d) => d.iso === p.date));
    if (first) {
      state.dayIndex = days.findIndex((d) => d.iso === first.date);
      state.minute = clampMinute(Number(first.time.slice(0, 2)) * 60 + Number(first.time.slice(3)));
    }
  };

  /* ── The post sheet (builders in circle-post.js) ──
     state.post: { step: 'say'|'form', say: step 1's state, d: the draft, missing, plain, similar, editing, filled,
     addingType, changingType, placing, base: the draft as it was opened, opener: what gets the focus back, status }.
     Every handler reads the fields into the draft (readSheet) before it changes anything, so no redraw loses typing. */
  const layer = () => $('#circle-sheet');
  const readSheet = () => {
    const p = state.post, el = layer();
    if (!p || !el) return;
    if (p.step === 'form') readForm(el, p.d);
    else { const box = el.querySelector('#cp-say'); if (box) p.say.text = box.value; }
  };
  /** Keep the sheet above the on-screen keyboard and inside what is visible, with the focused field in view. */
  const fitSheet = () => {
    const el = layer();
    if (!el || el.hidden) return;
    const vv = window.visualViewport;
    el.style.setProperty('--cp-kb', `${vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0}px`);
    el.style.setProperty('--cp-vh', `${Math.round(vv ? vv.height : window.innerHeight)}px`);
    const a = document.activeElement;
    if (a && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) a.scrollIntoView({ block: 'nearest' });
  };
  /** Draw the sheet from state.post. A status message is shown once: the next draw clears it. */
  const drawSheet = ({ focus = null, keepScroll = true } = {}) => {
    const p = state.post, el = layer();
    if (!el) return;
    clearTimeout(state.askTimer);
    if (!p || p.placing) { el.hidden = true; if (!p) el.innerHTML = ''; return; }
    if (p.step === 'form') { const open = new Set(missingNow(p.d, days, kinds())); p.missing = p.missing.filter((f) => open.has(f)); }
    const inner = p.step === 'say'
      ? sayStepHtml({ ...p.say, status: p.status }, { kinds: kinds(), canListen: recognitionSupported(), engine: engineName() })
      : formStepHtml(p.d, { model, kinds: kinds(), missing: p.missing, plain: p.plain, similar: p.similar, editing: p.editing, addingType: p.addingType, changingType: p.changingType, timeOpen: Boolean(p.timeOpen), filled: p.filled, canGoBack: Boolean(p.say.text.trim()), status: p.status });
    p.status = '';
    const sheet = el.hidden ? null : el.querySelector('.ms-sheet');
    const top = el.querySelector('.ms-sheet__body')?.scrollTop || 0;
    if (sheet) sheet.innerHTML = inner; else el.innerHTML = sheetHtml(inner); // only a sheet that was away slides in again
    el.hidden = false;
    const body = el.querySelector('.ms-sheet__body');
    if (body) body.scrollTop = keepScroll ? top : 0;
    fitSheet();
    setWheel();
    if (focus) (el.querySelector(focus) || el.querySelector('#cp-h'))?.focus();
  };
  /** Time wheel: turn each column to the draft's time (after a draw), and read a column once its scrolling settles. */
  const setWheel = () => {
    for (const col of layer()?.querySelectorAll('.cp-wheel__col') || []) {
      const i = [...col.children].findIndex((o) => o.getAttribute('aria-selected') === 'true');
      col.scrollTop = Math.max(0, i) * WHEEL_ROW;
    }
  };
  const readWheel = () => {
    const p = state.post, el = layer();
    const cols = el ? [...el.querySelectorAll('.cp-wheel__col')] : [];
    if (!p || cols.length !== 2) return;
    const [h, m] = cols.map((col) => {
      const opts = [...col.children];
      const cur = opts[Math.min(opts.length - 1, Math.max(0, Math.round(col.scrollTop / WHEEL_ROW)))];
      for (const o of opts) o.setAttribute('aria-selected', String(o === cur));
      return cur.dataset.v;
    });
    p.d.time = `${h}:${m}`;
    const btn = el.querySelector('#cp-time');
    if (btn) { btn.value = p.d.time; btn.textContent = p.d.time; btn.classList.remove('is-empty'); btn.removeAttribute('aria-invalid'); }
  };
  const turnWheel = (col, by) => col.scrollTo({ top: (Math.round(col.scrollTop / WHEEL_ROW) + by) * WHEEL_ROW, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const sheetStatus = (text) => { const el = layer()?.querySelector('#cp-status'); if (el) el.textContent = text; };

  /** Stop listening and throw away what was not yet heard. Safe to call at any time. */
  const stopVoice = () => {
    const v = state.voice;
    state.voice = null;
    if (v) { v.cancel(); if (state.post) { state.post.say.recording = false; state.post.say.heard = true; } }
    return Boolean(v);
  };
  /** One recording (speech.js stops by itself after 15 s). What is heard goes after what is already in the text area. */
  const startVoice = () => {
    const p = state.post;
    if (!p || p.step !== 'say' || state.voice) return;
    const before = p.say.text.trim();
    const put = (heard) => {
      p.say.text = `${before}${before && heard ? ' ' : ''}${heard}`.slice(0, SAY_MAX);
      const box = layer()?.querySelector('#cp-say');
      if (box) box.value = p.say.text;
    };
    let starting = true, failed = false, handle = null;
    const live = () => !starting && state.voice === handle && state.post === p;
    // The language is the person's "Recognition language" setting (the same one Ask MoCHI uses), read at each recording.
    handle = listen({
      lang: (typeof speechLang === 'function' ? speechLang() : speechLang) || 'en-US',
      onInterim: (t) => { if (live()) put(t); },
      onFinal: (t) => { if (live()) put(t); },
      onError: (code) => { if (starting) failed = code || 'error'; else if (live()) p.say.voice = code || 'error'; },
      onEnd: (why) => {
        if (!live()) return;
        if (why === 'empty' && !p.say.voice) p.say.voice = 'empty';
        state.voice = null; p.say.recording = false; p.say.heard = true;
        if (p.step === 'say' && !p.placing) drawSheet({ focus: '[data-mic]' });
      },
    });
    starting = false;
    if (failed) { p.say.recording = false; p.say.voice = failed; } else { state.voice = handle; p.say.recording = true; p.say.voice = ''; }
    drawSheet({ focus: '[data-mic]' });
  };

  const openPost = (c = null, opener = '[data-post]') => {
    if (!state.me || state.post) return;
    const p = { step: c ? 'form' : 'say', say: { text: '', kind: '', recording: false, heard: false, voice: '', busy: false }, d: emptyDraft(), missing: [], plain: false, similar: [],
      editing: Boolean(c), filled: false, addingType: false, changingType: false, placing: false, sending: false, base: '', opener, status: '' };
    if (c) {
      const when = parseLocal(c.startsAt);
      p.d = emptyDraft({ id: c.id, kind: c.kind, title: c.title, place: c.place, note: c.note, size: c.size ?? '', audience: [...(c.audience || [])], details: { ...(c.details || {}) },
        dayIndex: when ? Math.max(0, days.findIndex((d) => d.iso === when.date)) : state.dayIndex, time: when ? when.time : '', spot: c.spot || null, offsite: Boolean(c.offsite),
        photo: c.photo ? { existing: true, preview: photoSrc(c), alt: c.photo.alt || c.title || '' } : null });
      if (c.spot) state.floorId = c.spot.floor;
    }
    state.post = p;
    clearStatus(); // an old message on the page would only show through later, behind the floor plan
    drawSheet({ focus: '#cp-h', keepScroll: false }); // the heading, not a field: the keyboard stays down until the person picks one
    readSheet();
    p.base = draftMark(p.d);
  };
  const closePost = ({ focusBack = true } = {}) => {
    const p = state.post;
    if (!p) return;
    stopVoice();
    dropPreview(p.d);
    state.post = null;
    drawSheet();
    if (p.placing) drawCircles();
    if (focusBack) ($(p.opener) || $('[data-post]'))?.focus({ preventScroll: true });
  };
  /** Has the person put anything in that closing would throw away? */
  const postDirty = () => {
    const p = state.post;
    readSheet();
    return Boolean(p.say.text.trim()) || (p.step === 'form' && draftMark(p.d) !== p.base);
  };
  /** Escape or a tap outside: closes an untouched sheet; never throws typing away (Cancel and the close button do). */
  const dismissPost = () => {
    if (!state.post) return;
    if (postDirty()) sheetStatus('Not posted yet. Use Cancel to discard what you entered.'); else closePost();
  };

  /** Step 2 from what the server read (out), or the plain form: after Skip, or with the words kept as the note when reading failed. */
  const toForm = (out, { skipped = false } = {}) => {
    const p = state.post;
    const start = emptyDraft({ kind: p.say.kind || '', dayIndex: state.dayIndex });
    if (out) {
      p.d = draftFromParsed(out.draft, days, start);
      if (p.say.kind) p.d.kind = p.say.kind; // a type the person tapped wins over one read from their words
      p.missing = missingNow(p.d, days, kinds());
      p.similar = (Array.isArray(out.similar) ? out.similar : []).filter((c) => c && c.id && c.title);
    } else {
      p.d = { ...start, time: fmtMin(state.minute).padStart(5, '0'), note: skipped ? '' : p.say.text.trim().slice(0, LIMITS.note) };
      p.missing = []; p.similar = [];
      if (!skipped) p.status = "Couldn't fill it in. Here's the form.";
    }
    p.filled = Boolean(out); p.plain = p.missing.length > 2;
    if (p.plain) p.status = 'A few things are still missing. They are marked.';
    p.step = 'form'; p.addingType = false; p.changingType = false; p.say.busy = false;
    drawSheet({ focus: '#cp-h', keepScroll: false });
    readSheet();
    p.base = draftMark(p.d);
  };

  async function fillFromWords() {
    const p = state.post;
    if (!p || p.step !== 'say' || p.say.busy) return;
    stopVoice(); // what was heard so far is already in the text area
    const text = p.say.text.trim().slice(0, SAY_MAX);
    if (p.say.kind === ONLINE_KIND) {
      // An online discussion has no time or place: hand the words to the Start a discussion sheet on its tab.
      sessionStorage.setItem(DISCUSSION_DRAFT_KEY, text);
      closePost({ focusBack: false });
      location.hash = `${DISCUSSIONS_HASH}?compose=1`;
      return;
    }
    if (!text) { toForm(null, { skipped: true }); return; } // nothing said: Next goes to the form to fill in by hand
    p.say.busy = true;
    const request = p.draftRequest = Symbol();
    p.status = 'Filling in the form…';
    drawSheet({ focus: '[data-fill]' });
    let out = null, refused = '';
    try { out = await call('POST', '/draft', { text, today: (nowAt ? days[nowAt.dayIndex]?.iso : null) || venueToday(model)?.iso }); } // the programme day the app is on (the sandbox clock counts), else the venue's date
    catch (err) { if (err.status === 400 && err.details?.field === 'text') refused = err.message; } // anything else: the plain form, so posting is never blocked
    if (mounted !== state || state.post !== p || p.step !== 'say' || p.draftRequest !== request) return;
    readSheet();
    p.say.busy = false;
    if (refused) { p.status = refused; drawSheet({ focus: '#cp-say' }); return; }
    toForm(out?.ok && out.draft ? out : null);
  }

  const pickKind = (key) => {
    const p = state.post;
    if (p.step === 'say') {
      readSheet();
      const typed = p.say.text.trim();
      const isTemplate = (t) => [...kinds().map((k) => k.key), ONLINE_KIND].some((k) => templateText(k, kinds()) === t);
      p.say.kind = p.say.kind === key ? '' : key;
      // The person's own words are never replaced; a template (or nothing) is.
      if (!typed || isTemplate(typed)) p.say.text = p.say.kind ? templateText(p.say.kind, kinds()) : '';
      drawSheet({ focus: `[data-pick-kind="${CSS.escape(key)}"]` });
      return;
    }
    const asked = p.missing.includes('kind');
    p.d.kind = key; p.changingType = false; p.addingType = false;
    // The type was the open question: now its own needs are known, so ask for those (or mark them when there are many).
    if (asked) { p.missing = missingNow(p.d, days, kinds()); p.plain = p.missing.length > 2; }
    drawSheet({ focus: '[data-change-type]' });
  };

  /** A question answered by typing: turn its strip into a plain field where it stands (no redraw, so the keyboard stays up). */
  const settleAsks = () => {
    const p = state.post, el = layer();
    if (!p || p.step !== 'form' || !el || el.hidden) return;
    readSheet();
    const open = new Set(missingNow(p.d, days, kinds()));
    p.missing = p.missing.filter((f) => open.has(f));
    for (const box of el.querySelectorAll('.cp-ask')) {
      if (open.has(box.dataset.field)) continue;
      box.classList.remove('cp-ask');
      box.querySelector('.cp-ask__q')?.remove();
      box.querySelector('.cp-ask__chips')?.remove();
    }
    const left = [...el.querySelectorAll('.cp-ask .cp-ask__lead')];
    left.forEach((s, i) => { s.textContent = askLead(i, left.length); });
  };

  async function reload() {
    const peopleLoad = reloadPeople();
    try {
      const [{ circles }, { types }] = await Promise.all([call('GET', '/circles'), call('GET', '/types').catch(() => ({ types: [] }))]);
      if (mounted !== state) return;
      state.circles = circles.map((c) => mergeCircle(state.circles.find((x) => x.id === c.id), c));
      // A type added in the open sheet stays pickable even if the list came back without it.
      state.custom = [...(types || []), ...state.custom.filter((t) => t.isNew && state.post && !(types || []).some((x) => x.key === t.key))];
      if (state.openId && !circles.some((c) => c.id === state.openId)) state.openId = null;
      settleDay();
      noteMoved();
      noteCancelled();
    } catch (err) {
      if (mounted !== state) return;
      status(err.status === 404 || err.status === 503 ? 'Circle needs the MoCHI server.' : 'Circle could not be loaded. Check your connection.');
    }
    drawCircles();
    await peopleLoad;
  }

  /**
   * A saved circle whose time or place changed since it was saved: refresh the copy in My plan (reminders are worked out
   * from that copy) and say so, with a way to the reminder editor when it has a time.
   */
  function noteMoved() {
    const el = $('#circle-status');
    if (!el || !savedSessions?.list) return;
    const lines = [];
    for (const e of savedSessions.list()) {
      const c = String(e.id).startsWith('circle:') ? state.circles.find((x) => `circle:${x.id}` === e.id) : null;
      if (!c) continue;
      const timeMoved = (e.startsAt || '') !== (c.startsAt || '');
      if (!timeMoved && (e.place || '') === (c.place || '')) continue;
      savedSessions.saveCircle(c);
      const text = !timeMoved ? `“${c.title}” now meets at ${c.place || 'a place to be agreed'}.`
        : c.startsAt ? `“${c.title}” moved to ${whenLabel(c.startsAt)}. Update your reminder?` : `“${c.title}” no longer has a set time.`;
      lines.push(`<p class="ms-moved"><span>${esc(text)}</span>${timeMoved && c.startsAt ? `<button type="button" class="ms-btn ms-btn--tonal ms-btn--sm ms-hit" data-remind="${esc(c.id)}">Update reminder</button>` : ''}</p>`);
    }
    if (lines.length) el.innerHTML = lines.join('');
  }

  /** A circle in My plan that its host cancelled: say so once on this device (#190), with the reason when it is shown to us. */
  function noteCancelled() {
    const el = $('#circle-status');
    if (!el || !savedSessions?.list) return;
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(CANCEL_SEEN_KEY) || '[]'); } catch { /* private mode */ }
    const notes = cancelNotices(savedSessions.list(), state.circles, new Set(seen));
    if (!notes.length) return;
    el.insertAdjacentHTML('beforeend', notes.map((n) => `<p class="ms-moved"><span>${esc(n.text)}</span><button type="button" class="ms-btn ms-btn--text ms-btn--sm ms-hit" data-open="${esc(n.id)}">Open</button></p>`).join(''));
    try { localStorage.setItem(CANCEL_SEEN_KEY, JSON.stringify([...seen, ...notes.map((n) => n.id)].slice(-200))); } catch { /* private mode */ }
  }

  /** Put the server's copy of one circle in place of ours (keeping reactions a pending tap is changing). */
  const replaceCircle = (next) => {
    state.circles = state.circles.some((x) => x.id === next.id)
      ? state.circles.map((x) => (x.id === next.id ? mergeCircle(x, pendingReactions.has(next.id) ? { ...next, reactions: x.reactions } : next) : x))
      : [...state.circles, next];
  };

  /** Re-read the open meetup: who answered, and its comments. Every few seconds while it is open and in view. */
  async function refreshOpen({ force = false } = {}) {
    const id = state.openId;
    if (!id || state.post || state.liveBusy || state.sendingComment || (!force && document.hidden)) return;
    state.liveBusy = true;
    const version = state.liveVersion;
    try {
      const { circle } = await call('GET', `/circles/${encodeURIComponent(id)}`);
      if (mounted !== state || state.openId !== id || version !== state.liveVersion || state.post) return;
      const prev = state.circles.find((x) => x.id === id);
      if (prev && JSON.stringify({ ...prev, reactions: null }) === JSON.stringify({ ...circle, reactions: null }) && (pendingReactions.has(id) || JSON.stringify(prev.reactions) === JSON.stringify(circle.reactions))) return;
      if (prev?.comments) { const before = new Set(prev.comments.map((x) => x.id)); state.fresh = new Set((circle.comments || []).filter((x) => !before.has(x.id)).map((x) => x.id)); }
      replaceCircle(circle);
      drawCircles();
    } catch (err) {
      if (mounted !== state || state.openId !== id || err.status !== 404) return;
      state.circles = state.circles.filter((x) => x.id !== id);
      state.openId = null;
      drawCircles();
      status('This circle is no longer available.');
    } finally {
      state.liveBusy = false;
    }
  }

  /** Not going, or clearing the answer (#280). Going is Join (seat). */
  async function answer(btn, id, rsvp) {
    if (btn.disabled || !state.me) return;
    btn.disabled = true;
    state.liveVersion++;
    try {
      const { circle } = await call('PUT', `/circles/${encodeURIComponent(id)}/rsvp`, { rsvp });
      if (mounted !== state) return;
      replaceCircle(circle);
      showSnack(rsvp === 'not_going' ? `You are not going to ${circle.title}.` : 'Your answer is cleared.');
      clearStatus();
    } catch (err) {
      if (mounted !== state) return;
      if (err.status === 401) { await signIn('Sign in to answer', meetupHash(id)); return; }
      status(err.message);
      if (err.status === 404 || err.status === 409) await reload();
    }
    drawCircles();
    refocus(`[data-rsvp-for="${CSS.escape(id)}"]`);
  }

  async function sendComment(form) {
    const id = form.dataset.commentForm;
    const box = form.querySelector('#cm-reply');
    const body = (box?.value || '').trim();
    if (!body || state.sendingComment) return;
    state.sendingComment = true;
    state.liveVersion++;
    state.talkNote = '';
    box.readOnly = true;
    form.querySelector('[data-send-comment]')?.setAttribute('disabled', '');
    try {
      const { circle } = await call('POST', `/circles/${encodeURIComponent(id)}/comments`, { body });
      if (mounted !== state) return;
      const before = new Set((state.circles.find((x) => x.id === id)?.comments || []).map((x) => x.id));
      state.fresh = new Set((circle.comments || []).filter((x) => !before.has(x.id)).map((x) => x.id));
      const added = [...state.fresh].pop();
      replaceCircle(circle);
      state.talkDraft = '';
      state.sendingComment = false;
      drawCircles();
      if (added) $(`[data-comment-id="${CSS.escape(added)}"]`)?.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      if (mounted !== state) return;
      state.sendingComment = false;
      if (err.status === 401) { await signIn('Sign in to comment', meetupHash(id)); return; }
      state.talkNote = err.message;
      state.talkFor = id;
      drawCircles();
      if (err.status === 403 || err.status === 404 || err.status === 409) await refreshOpen({ force: true });
    } finally {
      state.sendingComment = false;
    }
  }

  function openCancel(c) {
    let dialog = $('#circle-cancel');
    if (!dialog) {
      root.insertAdjacentHTML('beforeend', '<dialog id="circle-cancel" class="circle-dialog" aria-labelledby="cm-cancel-h"></dialog>');
      dialog = $('#circle-cancel');
      on(dialog, 'close', () => refocus(`[data-cancel-circle], [data-delete], #circle-h`));
    }
    dialog.innerHTML = cancelDialogHtml(c);
    dialog.showModal();
  }

  async function sendCancel(form) {
    const id = form.dataset.cancelId, error = form.querySelector('#cm-cancel-error'), submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    state.liveVersion++;
    try {
      const { circle } = await call('POST', `/circles/${encodeURIComponent(id)}/cancel`, { reason: form.querySelector('#cm-cancel-reason').value });
      if (mounted !== state) return;
      replaceCircle(circle);
      showSnack('Circle cancelled.');
      drawCircles();
      $('#circle-cancel')?.close();
    } catch (err) {
      if (mounted !== state) return;
      submit.disabled = false;
      error.textContent = err.message;
    }
  }

  /**
   * Join, leave, or mark interest: the server answers with the circle as it is now, which replaces ours.
   * Returns true when it went through, else the message that was shown.
   */
  async function seat(btn, what, on, id, { focusAfter = true } = {}) {
    const c = state.circles.find((x) => x.id === id);
    if (!c || !state.me || btn.disabled) return '';
    btn.disabled = true;
    const again = what === 'join' ? `[data-join="${CSS.escape(id)}"], [data-leave="${CSS.escape(id)}"]` : `[data-interest="${CSS.escape(id)}"]`;
    let done = true;
    try {
      const out = await call(on ? 'POST' : 'DELETE', `/circles/${encodeURIComponent(id)}/${what}`);
      if (mounted !== state) return '';
      if (!out.circle) { await reload(); status('You left. That circle is no longer shown.'); return true; }
      state.liveVersion++;
      state.circles = state.circles.map((current) => {
        if (current.id !== id) return current;
        return mergeCircle(current, current.reactions === c.reactions ? out.circle : { ...out.circle, reactions: current.reactions });
      });
      if (what === 'join' && on) {
        const left = out.circle.seatsLeft;
        showSnack(`You joined ${out.circle.title}.${left == null ? '' : left > 0 ? ` ${left} left.` : ' It is now full.'}`, id);
        let first = false;
        try { first = !localStorage.getItem(JOIN_NOTICE_KEY); localStorage.setItem(JOIN_NOTICE_KEY, '1'); } catch { /* private mode */ }
        if (first) status('Your name shows on this circle.'); else clearStatus();
      } else if (what === 'join') { showSnack(`You left ${out.circle.title}.`); clearStatus(); }
      drawCircles();
    } catch (err) {
      if (mounted !== state) return '';
      const text = err.status === 409 && err.details?.full ? 'This circle just filled up.' : err.status === 404 ? 'This circle is no longer available.' : err.message;
      if (err.status === 409 || err.status === 404) await reload();
      if (mounted !== state) return '';
      status(text); showSnack(text); drawCircles();
      done = text;
    }
    if (focusAfter) refocus(again);
    return done;
  }

  /** "Join that" on the similar strip: join the circle that is already there instead of posting another. */
  async function joinSimilar(btn) {
    const p = state.post, id = btn.dataset.join;
    const c = (p?.similar || []).find((x) => x.id === id);
    if (!c || p.sending) return;
    p.sending = true;
    if (!state.circles.some((x) => x.id === id)) state.circles = [...state.circles, c];
    const out = await seat({ disabled: false }, 'join', true, id, { focusAfter: false });
    if (mounted !== state || state.post !== p) return;
    p.sending = false;
    if (out === true) {
      closePost({ focusBack: false });
      ($(`.ms-item [data-leave="${CSS.escape(id)}"]`) || $('.ms-snack [data-open]') || $('[data-post]'))?.focus({ preventScroll: true });
      return;
    }
    readSheet();
    p.similar = p.similar.filter((x) => x.id !== id); // it filled up or went away: the strip would only mislead
    p.status = out || 'Could not join that circle.';
    drawSheet({ focus: '#cp-h' });
  }

  async function submitPost() {
    const p = state.post, el = layer();
    if (!p || p.step !== 'form' || p.sending) return;
    const d = p.d;
    /** Say what is wrong and put the focus on the field (opening More options when it is in there). */
    const refuse = (text, sel, inMore = false) => {
      if (inMore) { d.moreOpen = true; const more = el.querySelector('#cp-more'); if (more) more.open = true; }
      if (sel === '[data-pick-kind]' && !el.querySelector(sel)) { p.changingType = true; p.status = text; drawSheet({ focus: sel }); return; }
      sheetStatus(text);
      const f = el.querySelector(sel);
      if (f && /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)) f.setAttribute('aria-invalid', 'true');
      f?.focus();
    };
    const body = draftToBody(d, days);
    const check = normalizeCircle(body, { programmeDates: new Set(days.map((x) => x.iso)) });
    const first = check.error && (check.field === 'kind' || check.field === 'title');
    if (!first && !d.offsite && !d.spot && !d.place.trim()) { refuse('Enter a meeting point or choose one on the map.', '#cp-place'); return; }
    if (check.error) {
      refuse(check.error, { kind: '[data-pick-kind]', title: '#cp-title', startsAt: '#cp-time', place: '#cp-place', note: '#cp-note', size: '#cp-size', audience: '[data-aud]', spot: '[data-move]' }[check.field] || '#cp-title', check.field === 'note' || check.field === 'audience');
      return;
    }
    let alt = '';
    if (d.photo?.blob) {
      const a = normalizePhotoAlt(d.photo.alt || d.title || '', d.title);
      if (a.error) { refuse(a.error, '#cp-photo-alt', true); return; }
      alt = a.alt;
    }
    const btn = el.querySelector('.cp-submit');
    p.sending = true;
    btn?.setAttribute('aria-disabled', 'true');
    sheetStatus(p.editing ? 'Saving…' : 'Posting…');
    try {
      const out = d.id ? await call('PUT', `/circles/${encodeURIComponent(d.id)}`, body) : await call('POST', '/circles', body);
      d.id = out.circle.id; // if the photo fails below, trying again updates this circle instead of posting a second one
      if (d.photo?.blob) { await callPhoto('POST', d.id, { blob: d.photo.blob, alt }); d.photo = { existing: true, preview: d.photo.preview, alt }; } else if (d.photo?.removed && p.editing) { await callPhoto('DELETE', d.id); d.photo = null; }
      if (mounted !== state) return;
      state.dayIndex = d.dayIndex;
      const m = minuteOf(out.circle.startsAt);
      if (m != null) state.minute = clampMinute(m);
      const text = p.editing ? 'Circle updated.' : 'Circle posted. Everyone can see it now.';
      if (state.post === p) closePost({ focusBack: false });
      showSnack(text);
      await reload();
      if (mounted !== state) return;
      status(text);
      if (!state.post) ($(p.opener) || $('[data-post]'))?.focus({ preventScroll: true });
    } catch (err) {
      if (mounted !== state || state.post !== p) return;
      p.sending = false;
      btn?.removeAttribute('aria-disabled');
      sheetStatus(err.message);
    }
  }

  async function addType() {
    const p = state.post, el = layer();
    if (!p || p.step !== 'form' || !el) return;
    readSheet();
    const hint = el.querySelector('#cp-nt-hint'), box = el.querySelector('#cp-nt');
    // No icon to choose: a type people add shows the generic label symbol. The server still stores an icon, so send the default.
    const check = normalizeType({ label: box?.value, icon: TYPE_ICONS[0] });
    if (check.error) { if (hint) hint.textContent = check.error; box?.setAttribute('aria-invalid', 'true'); box?.focus(); return; }
    try {
      const out = await call('POST', '/types', check.type);
      if (mounted !== state || state.post !== p) return;
      // a built-in name returns the built-in type; a taken name returns the existing custom type
      if (out.type.key.startsWith('t-') && !state.custom.some((t) => t.key === out.type.key)) state.custom.push({ ...out.type, isNew: !out.existed });
      readSheet();
      p.d.newTypeLabel = '';
      p.status = out.existed ? `“${out.type.label}” already exists, so it was picked.` : `Added the type “${out.type.label}”.`;
      pickKind(out.type.key);
    } catch (err) { if (state.post === p && hint) hint.textContent = err.message; }
  }

  on(root, 'click', async (e) => {
    const p = state.post;
    const opt = p && e.target.closest('.cp-wheel__opt');
    if (opt) { const col = opt.parentElement; turnWheel(col, [...col.children].indexOf(opt) - Math.round(col.scrollTop / WHEEL_ROW)); return; }
    if (p?.step === 'form' && e.target.closest('[data-time-toggle], [data-time-done], [data-time-clear]')) {
      const t = e.target.closest('button');
      readSheet();
      if (t.hasAttribute('data-time-clear')) p.d.time = '';
      p.timeOpen = t.hasAttribute('data-time-toggle') ? !p.timeOpen : false;
      if (p.timeOpen && !/^\d{2}:\d{2}$/.test(p.d.time || '')) p.d.time = fmtMin(Math.round(state.minute / 5) * 5).padStart(5, '0'); // start the wheel at the venue's "now"
      drawSheet({ focus: p.timeOpen ? '[data-wheel="h"]' : '#cp-time' });
      return;
    }
    // Placing a circle: a tap on the plan sets the spot (as fractions of the cropped plan), and the sheet comes back.
    if (p?.placing && e.target.closest('#cm-mapwrap')) {
      const r = $('#cm-plan').getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        p.d.spot = { floor: state.floorId, x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
        p.d.offsite = false; p.placing = false;
        drawCircles();
        drawSheet({ focus: '[data-move]' });
      }
      return;
    }
    const inSheet = Boolean(p && e.target.closest('#circle-sheet'));
    if (inSheet) readSheet();
    if (inSheet && e.target.closest('[data-scrim]')) { dismissPost(); return; }
    const t = e.target.closest('button');
    if (!t || !root.contains(t)) return;
    if (inSheet) {
      if (t.hasAttribute('data-cancel-post') || t.hasAttribute('data-close-post')) { closePost(); return; }
      if (t.hasAttribute('data-mic')) { if (state.voice) state.voice.stop(true); else startVoice(); return; }
      if (t.hasAttribute('data-skip')) { stopVoice(); toForm(null, { skipped: true }); return; }
      if (t.hasAttribute('data-back-say')) { p.step = 'say'; drawSheet({ focus: '#cp-h', keepScroll: false }); return; }
      if (t.dataset.pickKind) { pickKind(t.dataset.pickKind); return; }
      if (t.hasAttribute('data-change-type')) { p.changingType = true; drawSheet({ focus: `[data-pick-kind="${CSS.escape(p.d.kind)}"]` }); return; }
      if (t.hasAttribute('data-add-type')) { p.addingType = true; drawSheet({ focus: '#cp-nt' }); return; }
      if (t.hasAttribute('data-type-cancel')) { p.addingType = false; p.d.newTypeLabel = ''; drawSheet({ focus: '[data-add-type], [data-change-type]' }); return; }
      if (t.hasAttribute('data-type-add')) { await addType(); return; }
      if (t.dataset.answer) {
        // A quick answer. The focus goes to the next thing to do there, not into the text field (that would raise the keyboard).
        if (t.dataset.answer === 'offsite') p.d.offsite = true;
        else { p.d.place = t.dataset.value || ''; if (floors.some((f) => f.id === t.dataset.fid)) state.floorId = t.dataset.fid; }
        drawSheet({ focus: p.d.offsite ? '#cp-off' : '[data-move]' });
        return;
      }
      if (t.hasAttribute('data-move')) {
        if (p.d.spot) state.floorId = p.d.spot.floor;
        p.placing = true;
        drawSheet(); drawCircles();
        const map = $('#cm-mapwrap') || $('[data-cancel-place]');
        map?.scrollIntoView({ block: 'center' });
        map?.focus({ preventScroll: true });
        return;
      }
      if (t.hasAttribute('data-photo-pick')) { el('#cp-photo')?.click(); return; }
      if (t.hasAttribute('data-photo-remove')) { dropPreview(p.d); p.d.photo = { removed: true }; drawSheet({ focus: '[data-photo-pick]' }); return; }
      if (t.dataset.aud) {
        const a = p.d.audience, k = t.dataset.aud;
        if (a.includes(k)) p.d.audience = a.filter((x) => x !== k);
        else if (a.length < LIMITS.audience) a.push(k);
        else { sheetStatus(`Up to ${LIMITS.audience} groups.`); return; }
        const pressed = p.d.audience.includes(k);
        t.setAttribute('aria-pressed', String(pressed));
        t.classList.toggle('is-selected', pressed);
        return;
      }
      if (t.dataset.join) { await joinSimilar(t); return; }
      return;
    }
    if (t.dataset.floor && p?.placing) { state.floorId = t.dataset.floor; drawCircles(); $(`[data-floor="${CSS.escape(state.floorId)}"]`)?.focus(); return; }
    if (t.hasAttribute('data-cancel-place') && p?.placing) { p.placing = false; drawCircles(); drawSheet({ focus: '[data-move]' }); return; }
    if (t.hasAttribute('data-post')) {
      await authPending;
      if (mounted !== state) return;
      if (state.me) openPost(); else await signIn('Sign in to create a circle', '#/circle?compose=1');
      return;
    }
    if (t.hasAttribute('data-add-reaction') || t.hasAttribute('data-circle-reaction')) {
      const id = t.closest('[data-reactions-for]')?.dataset.reactionsFor;
      if (!id || pendingReactions.has(id)) return;
      const auth = await authPending;
      if (mounted !== state) return;
      if (!auth.user) { await signIn('Sign in to add a reaction', meetupHash(id)); return; }
      if (t.hasAttribute('data-add-reaction')) await pickReaction(id);
      else await react(id, t.dataset.circleReaction, t.getAttribute('aria-pressed') !== 'true');
      return;
    }
    if (t.dataset.filter) { state.filter = t.dataset.filter; drawCircles(); refocus(`[data-filter="${CSS.escape(state.filter)}"]`); return; }
    if (t.dataset.open) {
      if (!state.openId && scroller) state.listScroll = scroller.scrollTop;
      state.openId = t.dataset.open; clearTimeout(state.snackTimer); state.snack = null;
      drawCircles();
      $('#circle-circles')?.scrollIntoView({ block: 'start' });
      refocus('#circle-h');
      refreshOpen({ force: true });
      return;
    }
    if (t.hasAttribute('data-back')) {
        if (route.path.startsWith('#/circle/circles/')) { location.hash = '#/circle'; return; }
      const id = state.openId;
      state.openId = null;
      drawCircles();
      if (scroller) scroller.scrollTop = state.listScroll;
      refocus(id ? `.ms-item [data-open="${CSS.escape(id)}"]` : '#circle-h');
      return;
    }
    if (t.dataset.talkSignin) { await signIn('Sign in to comment', meetupHash(t.dataset.talkSignin)); return; }
    if (t.hasAttribute('data-talk-sort')) { state.talkNewest = !state.talkNewest; drawCircles(); return; }
    if (t.dataset.rsvp && t.dataset.rsvpFor) { await answer(t, t.dataset.rsvpFor, t.dataset.rsvp); return; }
    if (t.dataset.cancelCircle) { const c = state.circles.find((x) => x.id === t.dataset.cancelCircle); if (c) openCancel(c); return; }
    if (t.hasAttribute('data-keep-circle')) { $('#circle-cancel')?.close(); return; }
    if (t.dataset.deleteComment || t.dataset.reportComment) {
      const id = state.openId, deleting = Boolean(t.dataset.deleteComment), commentId = t.dataset.deleteComment || t.dataset.reportComment;
      if (!id || !window.confirm(deleting ? 'Delete this comment?' : 'Report this comment to the organizers?')) return;
      t.disabled = true;
      state.liveVersion++;
      try {
        if (deleting) {
          const { circle } = await call('DELETE', `/circles/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`);
          if (mounted !== state) return;
          replaceCircle(circle);
          drawCircles();
          refocus('#cm-reply, #cm-talk-h');
        } else {
          const out = await call('POST', '/report', { type: 'circle', id, commentId });
          if (mounted !== state) return;
          status(out.hidden ? 'Hidden until organizers review it.' : 'Report sent to the organizers.');
          if (out.hidden) await refreshOpen({ force: true });
        }
      } catch (err) {
        if (mounted !== state) return;
        t.disabled = false;
        status(err.message);
      }
      return;
    }
    if (t.dataset.join) { await seat(t, 'join', true, t.dataset.join); return; }
    if (t.dataset.leave) { await seat(t, 'join', false, t.dataset.leave); return; }
    if (t.dataset.interest) { await seat(t, 'interest', t.getAttribute('aria-pressed') !== 'true', t.dataset.interest); return; }
    if (t.dataset.edit) { const c = state.circles.find((x) => x.id === t.dataset.edit); if (c) openPost(c, `[data-edit="${CSS.escape(c.id)}"]`); return; }
    if (t.dataset.plan) {
      const c = state.circles.find((x) => x.id === t.dataset.plan);
      if (!c || !savedSessions) return;
      // Saving turns the reminder on at the default lead time, without asking; unsaving takes it away. A circle with no
      // time (or one whose reminder time has passed) is only saved. "Reminder on" on the circle changes or stops it.
      if (savedSessions.isSaved(`circle:${c.id}`)) { savedSessions.remove(`circle:${c.id}`); setReminder?.(c, false); toast('Removed from My plan.'); }
      else { savedSessions.saveCircle(c); toast(setReminder?.(c, true) ? 'Saved. Reminder on.' : 'Saved.'); }
      drawCircles(); refocus(`[data-plan="${CSS.escape(c.id)}"]`);
      return;
    }
    if (t.dataset.remind) {
      const c = state.circles.find((x) => x.id === t.dataset.remind);
      if (!c) return;
      // Reminders are worked out from the copy in My plan, so a circle being reminded about is saved there first.
      if (savedSessions && !savedSessions.isSaved(`circle:${c.id}`)) { savedSessions.saveCircle(c); drawCircles(); refocus(`[data-remind="${CSS.escape(c.id)}"]`); }
      openReminder?.(c);
      return;
    }
    if (t.dataset.delete) {
      if (!window.confirm('Delete this circle? Everyone will stop seeing it. This cannot be undone.')) return;
      try { await call('DELETE', `/circles/${encodeURIComponent(t.dataset.delete)}`); await reload(); status('Circle deleted.'); } catch (err) { status(err.message); }
      return;
    }
    const reportType = t.dataset.reportPerson ? 'person' : t.dataset.reportCircle ? 'circle' : t.dataset.reportType ? 'type' : '';
    if (reportType) {
      if (!window.confirm('Report this to the organizers? After a few reports it is hidden until they review it.')) return;
      try {
        const out = await call('POST', '/report', { type: reportType, id: t.dataset.reportPerson || t.dataset.reportCircle || t.dataset.reportType });
        status(out.hidden ? 'Hidden until organizers review it.' : 'Reported.');
        if (out.hidden) await reload();
      } catch (err) { status(err.message); }
    }
  });
  const el = (sel) => layer()?.querySelector(sel);
  on(root, 'change', async (e) => {
    const p = state.post;
    if (!p || !e.target.closest('#circle-sheet')) return;
    readSheet();
    if (e.target.id === 'cp-off') { drawSheet({ focus: '#cp-off' }); return; }
    if (e.target.id === 'cp-photo') {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const blob = await prepareCirclePhoto(file);
        if (mounted !== state || state.post !== p) return;
        readSheet();
        const alt = (p.d.photo && !p.d.photo.removed && p.d.photo.alt) || p.d.title || '';
        dropPreview(p.d);
        p.d.photo = { blob, preview: URL.createObjectURL(blob), alt };
        p.d.moreOpen = true;
        drawSheet({ focus: '[data-photo-pick]' });
      } catch (err) { if (state.post === p) sheetStatus(err.message); }
      return;
    }
    // A typed answer to a question: settle it a moment later, so a tap that is under way still lands where it was aimed.
    if (p.step === 'form' && e.target.closest('.cp-ask')) { clearTimeout(state.askTimer); state.askTimer = setTimeout(settleAsks, 300); }
  });
  on(root, 'input', (e) => {
    if (e.target.id === 'cm-reply') {
      state.talkDraft = e.target.value;
      state.talkFor = state.openId;
      const send = e.target.form?.querySelector('[data-send-comment]');
      if (send) send.disabled = state.sendingComment || !state.talkDraft.trim();
      return;
    }
    const p = state.post;
    if (!p || p.step !== 'form' || !e.target.closest('#circle-sheet')) return;
    e.target.removeAttribute('aria-invalid');
    readSheet();
  });
  on(root, 'submit', (e) => {
    if (e.target.matches?.('[data-comment-form]')) { e.preventDefault(); sendComment(e.target); return; }
    if (e.target.id === 'cm-cancel-form') { e.preventDefault(); sendCancel(e.target); return; }
    if (e.target.id !== 'cp-form' || !state.post) return;
    e.preventDefault();
    readSheet();
    if (state.post.step === 'say') fillFromWords(); else submitPost();
  });
  // Keys while the sheet is open, wherever the focus is: Escape, and Tab kept inside the sheet.
  on(document, 'keydown', (e) => {
    if (e.target.id === 'cm-reply' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      const send = e.target.form?.querySelector('[data-send-comment]');
      if (send && !send.disabled) e.target.form.requestSubmit(send);
      return;
    }
    const p = state.post;
    if (!p) return;
    const wheel = e.target.closest?.('.cp-wheel__col');
    if (wheel && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); turnWheel(wheel, e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === 'Enter' && e.target.id === 'cp-nt') { e.preventDefault(); addType(); return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (p.placing) { p.placing = false; drawCircles(); drawSheet({ focus: '[data-move]' }); } else dismissPost();
      return;
    }
    if (e.key !== 'Tab' || p.placing) return;
    const box = layer();
    const stops = [...box.querySelectorAll('.ms-sheet :is(button, a[href], input, select, textarea, summary)')].filter((x) => !x.disabled && !x.hidden && x.getClientRects().length);
    if (!stops.length) return;
    const a = document.activeElement, first = stops[0], last = stops[stops.length - 1];
    if (!box.contains(a) || (!e.shiftKey && a === last)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && (a === first || a.id === 'cp-h')) { e.preventDefault(); last.focus(); }
  });
  // Recording never carries on once the tab is hidden (or the sheet is closed, or the page is left: see closePost, unmountCircle).
  on(document, 'visibilitychange', () => { if (!document.hidden) refreshOpen(); });
  on(document, 'visibilitychange', () => {
    if (!document.hidden || !stopVoice()) return;
    const p = state.post;
    if (p?.step === 'say' && !p.placing) { readSheet(); drawSheet({ focus: '[data-mic]' }); }
  });
  // Scroll events do not bubble, so listen on the way down. The wheel is read once it has been still for a moment.
  let wheelTimer = null;
  root.addEventListener('scroll', (e) => { if (e.target.classList?.contains('cp-wheel__col')) { clearTimeout(wheelTimer); wheelTimer = setTimeout(readWheel, 90); } }, { capture: true, signal: events.signal });
  on(window.visualViewport, 'resize', fitSheet);
  on(window.visualViewport, 'scroll', fitSheet);
  // The page behind the sheet does not scroll under a wheel or a trackpad (touch is handled in the stylesheet).
  on(layer(), 'wheel', (e) => { if (!e.target.closest('.ms-sheet__body')) e.preventDefault(); }, { passive: false });

  await authPending;
  if (mounted !== state) return;
  if (state.me) {
    try { const r = await fetch('api/v1/me/profile', { credentials: 'same-origin' }); if (r.ok) state.myCard = (await r.json()).profile; } catch { /* offline */ }
  }
  // The green dot on the Online discussions tab: is any discussion still open? (No answer, no dot.)
  call('GET', '/discussions').then(({ discussions }) => {
    if (mounted !== state) return;
    state.liveDiscussions = (discussions || []).some((d) => d.status === 'open');
    if (state.liveDiscussions) drawCircles();
  }).catch(() => {});
  await reload();
  if (mounted !== state) return;
  if (state.openId) { refocus('#circle-h'); refreshOpen({ force: true }); }
  // Live RSVPs and comments on the open meetup: the same polling the discussion threads use (no push channel here).
  const liveTimer = setInterval(() => refreshOpen(), LIVE_MS);
  events.signal.addEventListener('abort', () => clearInterval(liveTimer), { once: true });
  if (signInResult === 'ok' && resume === 'compose') openPost();
}
