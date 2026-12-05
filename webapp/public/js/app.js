/**
 * MoCHI mobile web app (spec docs/webapp-functional-spec.md, PR #35). Voice + text. Programme edition from
 * config.js / Settings (core/editions.js): the CHI 2027 sandbox by default, CHI 2026 as fallback.
 * Screens: Connections (default landing) · Schedule (UIST-style programme list, Filters, Saved schedules) · Guide · Scan · Museum of CHI (#/museum, #/today alias) · Settings · About and Privacy (`#/about`, `#/privacy`, from the logo), plus session, paper and
 * person pages. One command grammar (core/commands.js) behind the Sessions search field, the Ask MoCHI composer, the mic and the Guide chips.
 * Every assistant-proposed plan change goes through a confirm card; removals can be undone.
 */
import { createApi } from './api-client.js';
import * as P from './core/program.js';
import { parse, EXAMPLES, stripCommand, onlyCommandWords, BRIEFING_HASH } from './core/commands.js';
import { answerAsk, followUpIntent, INTENT_EXAMPLES, isLogisticsQuestion, isProgramFactQuestion, isBiographyQuestion, isSubjectiveRanking, isRecommendQuestion, splitSentences, aboutQuotes } from './core/ask.js';
import { createStore } from './core/store.js';
import { createSavedSessions, dayRowHtml, savedSchedulesHtml, papersToReadHtml, entryDay, paperEntryId, gridItems, dayParts, SAVED_SESSIONS_KEY } from './core/saved-sessions.js';
import { sessionTimelineHtml, timelineSlots, weekGridHtml } from './core/schedule-views.js';
import { bindPlanToSavedSessions } from './core/my-schedule.js';
import { isDarkTheme, themeColorMeta } from './core/theme.js';
import { EDITIONS, DEFAULT_EDITION, FALLBACK_EDITION, bundledEditions } from './core/editions.js';
import * as S from './speech.js';
import { scanView, wireScan, loadQuestionBank, scanPhoto, detectHtml, scanResultView, scanChatParts } from './scan.js';
import { newEntryId, receiptText, scanReplyText, parseNote, journalTurns, noteTurn, notebookSection, ongoingSession, looksLikeInterestsReply, exampleEntries, fmtTime, fmtDay, inNotes, notesEntries } from './core/journal.js';
import { createPhotoStore, downscaleToJpeg } from './core/scan-photos.js';
import { buildFlyer, flyerHtml, drawFlyer, conferenceEnded, conferenceEnd, dateRange } from './core/flyer.js';
import * as Q from './core/spicy.js';
import { paperCardHtml, paperSaveId, searchPaperCardHtml } from './paper-card.js';
import { highlightQuery } from './core/uist-search.js';
import { suggest } from './core/suggest.js';
import { breaksAnswer, recurringAnswer, sameTitleSessions } from './core/breaks.js';
import { prepareMeaning, searchByMeaning, embedQuery, meaningIndex, onMeaning, meaningState, meaningScores, DOWNLOAD_MB } from './meaning.js';
import { floorMapAlt, typeColor } from './core/schedule-filters.js';
import { loadVenueHotspots, locationControlHtml, venueMapHtml, roomIsOnVenueMap, floorForRoom, clearRetiredScheduleFilters, MAP_PIN_SVG } from './core/venue-map.js';
import { mountMuseum, unmountMuseum, isMuseumMounted, museumShellHtml } from './museum/museum-app.js';
// Fun facts is no longer a screen (#122); its code stays in js/fun-facts/ for the Museum later.
import { communityShellHtml, mountCommunity, unmountCommunity, isCommunityMounted } from './connections/connections.js';
import { viewAbout } from './about.js';
import { accountRibbonsCardHtml } from './core/ribbons.js';
import { auth, loadAuth, wireAccountCard } from './core/sign-in.js';
import { circleShellHtml, mountCircle, unmountCircle, isCircleMounted } from './circle/circle.js';
import { presenceCardHtml, wirePresenceCard } from './core/presence-ui.js';
import { remindToggleHtml, reminderLeadRowHtml, reminderEditorHtml, myRemindersListHtml, rememberedIds, listLocalReminders, upsertLocalReminder, removeLocalReminder, leadMinutesOf, LEAD_MIN, LEAD_MAX, pushRuntime, setSessionReminder, rescheduleReminders, buildSessionIcs, icsWithAlarm, iosHomeScreenHintHtml, fetchPushStatus, currentSubscription, syncRemindersFromServer, resolveReminderFire, bindReminderEditor, readReminderEditor, formatVenueDateTime, zonedToUtc, numberSavedReminders, savedReminderId } from './core/reminders.js';
import { createInbox, profileLabel } from './core/inbox.js';
import { openVoiceChat } from './core/voice-chat.js';
import { ensureVoiceSignedIn } from './core/voice-gate.js';

import { mountAssistantButton, openAssistant } from './core/view-assistant-ui.js';
import { createSavedConnections, isPathEntry, savedPathNames } from './connections/saved-connections.js';
import { settingsPageHtml, appSettingsPageHtml } from './core/settings-groups.js';
import { scrollIntoContainer, pinDocument, resetShellScroll } from './core/scroll.js';
import { buildRecap, recapHtml, drawRecapCard, recapJournalDay } from './core/recap.js';
import { navOrder, applyNavOrder, syncTabPill, syncSavedPeopleBadge } from './core/topnav.js';

const cfg = self.MOCHI_CONFIG || {};
const store = createStore(window.localStorage);
const savedSessions = createSavedSessions(window.localStorage);
// My plan and Saved schedules are one list now (My schedule): the plan API reads and writes Saved schedules.
const mySchedule = bindPlanToSavedSessions(store, savedSessions, () => M);
// Saved-people count on the Connections tab (#232, #249): follows this store, other tabs, and the Connections view.
{ const syncPeopleBadge = () => syncSavedPeopleBadge(savedSessions.list()); syncPeopleBadge(); savedSessions.on(syncPeopleBadge); window.addEventListener('storage', (e) => { if (e.key == null || e.key === SAVED_SESSIONS_KEY) syncPeopleBadge(); }); }
let mainReturnHash = '';
let aboutPrivacyReturnHash = '';
const aboutReturnRoute = () => aboutPrivacyReturnHash || mainReturnHash || '#/connections';
// edition: the user's choice in Settings, else the deployment's (config.js), else the default; fallback if it fails to load
const editionId = [store.prefs().edition, cfg.edition, DEFAULT_EDITION].find((e) => e && EDITIONS[e] && EDITIONS[e].bundled);
const fallbackId = EDITIONS[cfg.fallbackEdition]?.bundled ? cfg.fallbackEdition : FALLBACK_EDITION;
const api = createApi({ apiBase: cfg.apiBase || '', dataUrl: EDITIONS[editionId].dataPath, fallbackUrl: fallbackId !== editionId ? EDITIONS[fallbackId].dataPath : '' });
let M = null;

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = $('#main');
const brand = $('.appbar .brand');
pinDocument(); // iOS: the document must never scroll, only <main> does
// Pointer/touch loads must not steal focus (that scrolls the landing page and shows an outline).
// Keyboard / screen-reader navigation still moves focus to the heading.
let navModality = 'pointer';
document.addEventListener('pointerdown', () => { navModality = 'pointer'; }, true);
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ' || e.key.startsWith('Arrow')) navModality = 'keyboard';
}, true);
const moveFocusForKeyboard = () => navModality === 'keyboard';
const state = {
  turns: [], lastAnswer: [], lastMode: 'text', pending: null, focusItem: null,
  sched: { seg: 'programme', day: null, q: '', mapFloor: '', highlightRoom: '', filtersOpen: false, limit: 40, type: '', types: [], time: '', room: '', floor: '', onlyPlan: false, onlySaved: false, video: false }, route: '', scanKind: '', clash: new Set(),
  preview: false, inCommand: false,
  nbNudge: { dismissed: new Set(), accepted: '' }, // Notebook: the "on now" session suggestion (#281); nothing is linked unless accepted

  meaning: { key: '', result: null, pending: '' }, // search by meaning (Refs #38): last additions for a query
  spicy: { level: Q.DEFAULT_LEVEL, rounds: {}, pick: {}, last: '' }, // spicy questions: level, ↻ round per item, talk picked per session
  askCtx: null, // last Ask MoCHI citations, for follow-ups (Refs #40)
  awaitInterests: false, // the last reply asked for interests: the next plain text is taken as them (Refs t309u)
  scanSrcs: new Map(), // journal id -> { src, file }: the decoded photo, in memory only, so a correction can read it again
  confirmDel: '', flyerUrls: {}, lastScanId: '', nbSelect: null, // nbSelect: a Set of moment ids while choosing several to delete
  abstractsStatus: '', // pending | loading | ready
  pushConfigured: null, // null = unknown; boolean from GET /api/v1/push/key
};

// ---------- clock ----------
function clockNow() {
  const prefs = store.prefs();
  const days = M.days;
  if (prefs.clock === 'live') {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: M.conference.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const isoDay = `${parts.year}-${parts.month}-${parts.day}`;
    const d = days.find((x) => x.iso === isoDay);
    if (d) return { day: d.index, minute: Number(parts.hour) * 60 + Number(parts.minute), demo: false };
  }
  const dd = prefs.demoDay == null ? M.edition.demo.day : Number(prefs.demoDay) || 0;
  const day = Math.min(days.length - 1, Math.max(0, dd));
  return { day, minute: Math.max(0, P.toMin(prefs.demoTime || M.edition.demo.time)), demo: true };
}
const clockLabel = (c, long = false) => `${c.demo ? 'Demo · ' : ''}${long ? M.days[c.day].label : M.days[c.day].label.split(' ')[0]} ${P.hm(c.minute)}`;

// ---------- output ----------
function announce(text) { const el = $('#status'); el.textContent = ''; setTimeout(() => { el.textContent = text; }, 30); }
function shouldSpeak(mode) { const r = store.prefs().readAloud; return r === 'always' || (r === 'voice' && mode === 'voice'); }
function speakNow(sentences, opts = {}) { const p = store.prefs(); return S.speak(sentences, { voiceURI: p.voiceURI, rate: p.rate, lang: p.recognitionLang, ...opts }); }
function say(text, mode = state.lastMode) {
  const sentences = Array.isArray(text) ? text : S.splitSentences(text);
  state.lastAnswer = sentences;
  announce(sentences.join(' '));
  if (shouldSpeak(mode)) speakNow(sentences);
}
function earcon(kind) { S.earcon(kind, store.prefs().earcons); }

let toastTimer = null;
function toast(text, { undo = false, paperSave = false } = {}) {
  const t = $('#toast');
  t.innerHTML = `<p>${esc(text)}</p>${undo ? '<button class="btn sm primary" type="button" data-act="undo">Undo</button>' : ''}<button class="btn sm ghost" type="button" data-act="toast-close" aria-label="Dismiss">✕</button>`;
  t.classList.toggle('paper-save-toast', paperSave);
  t.classList.toggle('ms-scope', paperSave);
  t.hidden = false;
  announce(text + (undo ? ' Undo is available.' : ''));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 9000 : 5000);
}
$('#toast').addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'undo') doUndo();
  if (act) $('#toast').hidden = true;
});
function doUndo() {
  if (momentUndo) { const f = momentUndo; momentUndo = null; f(); return; }
  const label = store.undo();
  if (!label) { say('Nothing to undo.'); return; }
  earcon('confirmed');
  toast(`Undone. My schedule is back to ${store.planIds().length} sessions.`);
  render(false);
}

// ---------- confirm card (assistant-proposed changes, overlap warning) ----------
function confirmCard({ title, lines = [], overlaps = [], choices }) {
  closeOverlay();
  $('#toast').hidden = true;
  const prev = document.activeElement;
  const ov = $('#overlay');
  const buttons = choices.map((c, i) => `<button class="btn ${i === 0 ? 'primary' : (c.key === 'cancel' ? 'ghost' : '')}" type="button" data-choice="${c.key}">${esc(c.label)}</button>`).join('');
  ov.innerHTML = `<div class="scrim" data-scrim><div class="sheet confirm" role="dialog" aria-modal="true" aria-labelledby="cf-t" aria-describedby="cf-d">
    <div class="grab" aria-hidden="true"></div>
    <h2 id="cf-t">${esc(title)}</h2>
    <div id="cf-d" class="stack">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}
    ${overlaps.length ? `<div class="warnbox"><span><span class="badge warn">⚠ Overlaps My schedule</span></span>${overlaps.map((s) => `<p class="small"><b>${esc(s.title)}</b>, ${esc(s.start)}–${esc(s.end)}, ${esc(s.room)}</p>`).join('')}</div>` : ''}</div>
    <div class="row">${buttons}</div>
    <p class="small muted">Or say ${choices.map((c) => `“${c.say}”`).join(' / ')}. <span class="kbd">Enter</span> = ${esc(choices[0].label)}, <span class="kbd">Esc</span> = Cancel.</p>
  </div></div>`;
  const resolve = (key) => {
    const c = choices.find((x) => x.key === key) || choices.find((x) => x.key === 'cancel');
    state.pending = null; closeOverlay(); if (prev && document.contains(prev)) prev.focus();
    if (c && c.key === 'cancel') { earcon('canceled'); say('Canceled. Nothing changed.'); }
    c?.run?.();
  };
  state.pending = { resolve, keys: choices.map((c) => c.key) };
  ov.querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => resolve(b.dataset.choice)));
  ov.querySelector('[data-scrim]').addEventListener('click', (e) => { if (e.target.dataset.scrim !== undefined) resolve('cancel'); });
  ov.querySelector('.sheet').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); resolve('cancel'); }
    trapTab(e, ov.querySelector('.sheet'));
  });
  ov.querySelector('[data-choice]').focus();
  say([title, ...lines, overlaps.length ? `It overlaps ${overlaps.map((s) => s.title).join(' and ')}.` : ''].filter(Boolean), state.lastMode);
}
function trapTab(e, box) {
  if (e.key !== 'Tab') return;
  const f = [...box.querySelectorAll('button, [href], input, select, textarea')].filter((x) => !x.disabled);
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
}
function closeOverlay() { $('#overlay').innerHTML = ''; }

// ---------- plan actions ----------
const timeRange = (s) => (s.start === s.end ? `${s.start} (on demand)` : `${s.start}–${s.end}${s.endsNextDay ? ' (next day)' : ''}`);
const sessLine = (s) => `${M.days[s.day].label}, ${timeRange(s)}, ${s.room || 'room to be announced'}`;
const statusBadges = (s) => P.sessionStatus(s).map((t) => `<span class="badge ${s.cancelled && t.startsWith('Cancelled') ? 'bad' : 'warn'}">${esc(t)}</span>`).join('');
function requestAdd(id, { source = 'tap' } = {}) {
  const s = M.session(id);
  if (!s) return;
  if (store.inPlan(id)) { say(`${s.title} is already in your plan.`); return; }
  const ov = P.overlapsWith(M, store.planIds(), s);
  const doAdd = () => { store.add(id); earcon('confirmed'); toast(`Added to My schedule: ${s.title}.${ov.length ? ` Overlaps ${ov.length === 1 ? ov[0].title : `${ov.length} saved sessions`}.` : ''}`, { undo: true }); render(false); };
  if (s.cancelled) {
    confirmCard({ title: 'This session is cancelled', lines: [s.title, sessLine(s), `Reason in the programme: ${s.cancelled}.`], overlaps: ov,
      choices: [{ key: 'anyway', label: 'Add anyway', say: 'add anyway', run: doAdd }, { key: 'cancel', label: 'Cancel', say: 'cancel' }] });
    return;
  }
  // A tap saves at once, overlap or not: people bookmark parallel sessions and choose later; My schedule flags the overlap.
  if (source === 'tap') { doAdd(); return; }
  const choices = ov.length
    ? [{ key: 'anyway', label: 'Add anyway', say: 'add anyway', run: doAdd },
      { key: 'replace', label: 'Replace', say: 'replace', run: () => { store.replace(ov.map((x) => x.id), [id]); earcon('confirmed'); toast(`Replaced ${ov.length === 1 ? ov[0].title : `${ov.length} sessions`} with ${s.title}.`, { undo: true }); render(false); } },
      { key: 'cancel', label: 'Cancel', say: 'cancel' }]
    : [{ key: 'yes', label: 'Add', say: 'yes', run: doAdd }, { key: 'cancel', label: 'Cancel', say: 'cancel' }];
  confirmCard({ title: 'Add to My schedule?', lines: [s.title, sessLine(s)], overlaps: ov, choices });
}
function requestRemove(id, { source = 'tap' } = {}) {
  const s = M.session(id);
  if (!s || !store.inPlan(id)) { say(s ? `${s.title} is not in your plan.` : 'That session is not in your plan.'); return; }
  const doRemove = () => { store.remove(id); earcon('confirmed'); toast(`Removed from My schedule: ${s.title}.`, { undo: true }); render(false); };
  if (source === 'tap') { doRemove(); return; }
  confirmCard({ title: 'Remove from My schedule?', lines: [s.title, sessLine(s)], choices: [{ key: 'yes', label: 'Remove', say: 'yes', run: doRemove }, { key: 'cancel', label: 'Cancel', say: 'cancel' }] });
}
function requestReplace(fromId, toId) {
  const a = M.session(fromId); const b = M.session(toId);
  confirmCard({
    title: 'Replace in My schedule?', lines: [`Remove: ${a.title} (${sessLine(a)})`, `Add: ${b.title} (${sessLine(b)})`],
    choices: [{ key: 'yes', label: 'Replace', say: 'yes', run: () => { store.replace([fromId], [toId]); earcon('confirmed'); toast(`Replaced ${a.title} with ${b.title}.`, { undo: true }); render(false); } }, { key: 'cancel', label: 'Cancel', say: 'cancel' }],
  });
}
function togglePlan(id) { if (store.inPlan(id)) requestRemove(id); else requestAdd(id); }
function toggleSave(entry) {
  if (store.isSaved(entry.id)) { store.unsave(entry.id); toast(`Removed from Saved: ${entry.title}.`); } else { store.save(entry); earcon('confirmed'); toast(`Saved: ${entry.title}.`); }
  render(false);
}
function exportIcs() {
  const list = P.planSessions(M, store.planIds());
  if (!list.length) { say('Your plan is empty, so there is nothing to export.'); return; }
  const lead = leadMinutesOf(store.prefs());
  const ics = buildPlanIcsWithAlarm(list, lead);
  download(`mochi-${M.edition.id}-plan.ics`, ics, 'text/calendar');
  toast(`Exported ${list.length} sessions to a calendar file, with a ${lead}-minute alarm.`);
}
function buildPlanIcsWithAlarm(list, lead) {
  const raw = window.AcmCalendarUtils.buildIcs(list.map((s) => ({ id: s.id, stable_id: s.id, title: s.title, date_iso: s.date, start_time: s.start, end_time: s.end, room: s.room, source_url: s.url })),
    { timezone: M.conference.timeZone, slug: `mochi-${M.edition.id}`, conference: M.edition.label, source: M.conference.programUrl });
  return icsWithAlarm(raw, lead);
}
function downloadSessionIcs(s, opts = {}) {
  const lead = opts.leadMinutes != null ? leadMinutesOf({ reminderLeadMin: opts.leadMinutes }) : leadMinutesOf(store.prefs());
  const ics = buildSessionIcs(s, { timeZone: M.conference.timeZone, conference: M.edition.label, leadMinutes: lead, fireAt: opts.fireAt });
  download(`mochi-${s.id}.ics`, ics, 'text/calendar');
}
function appNowMs() {
  const c = clockNow();
  const day = M.days[c.day];
  if (!day) return Date.now();
  const utc = zonedToUtc(day.iso, P.hm(c.minute), M.conference.timeZone);
  return utc ? utc.getTime() : Date.now();
}
function savedReminderIdSet() {
  return new Set(savedSessions.list().map(savedReminderId).filter(Boolean));
}
function reminderNumbering(list = currentReminders()) {
  return numberSavedReminders(list, { savedIds: savedReminderIdSet(), now: appNowMs() });
}
function currentReminders() {
  const tz = M.conference.timeZone;
  const lead = leadMinutesOf(store.prefs());
  return listLocalReminders(undefined, { leadMinutes: lead }).map((rec) => {
    const s = sessionForReminder(rec.sessionId);
    if (!s || !s.date || !s.start) return rec;
    const resolved = resolveReminderFire({
      mode: rec.mode,
      leadMinutes: rec.leadMinutes ?? lead,
      fireDate: rec.fireDate,
      fireTime: rec.fireTime,
      fireAt: rec.fireAt,
      sessionDate: s.date,
      sessionStart: s.start,
      timeZone: tz,
    });
    if (!resolved.ok) return rec;
    return { ...rec, fireAt: resolved.fireAt, fireDate: resolved.fireDate, fireTime: resolved.fireTime, leadMinutes: rec.mode === 'lead' ? resolved.leadMinutes : rec.leadMinutes };
  });
}
function circleAsSession(c) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(c?.startsAt || '');
  if (!c?.id || !m) return null;
  return { id: `circle:${c.id}`, title: c.title || 'Circle', date: m[1], start: `${m[2]}:${m[3]}`, end: `${m[2]}:${m[3]}`, room: c.place || '', url: '#/circle/circles' };
}
function sessionForReminder(sessionId) {
  const s = M.session(sessionId);
  if (s) return s;
  if (String(sessionId).startsWith('circle:')) {
    const cid = String(sessionId).slice('circle:'.length);
    const e = savedSessions.list().find((x) => x.id === sessionId || x.id === `circle:${cid}`);
    if (e) return circleAsSession({ id: cid, title: e.title, startsAt: e.startsAt, place: e.place });
  }
  return null;
}
function openCircleReminder(c) {
  const s = circleAsSession(c);
  if (!s) { toast('This circle has no time yet.'); return; }
  openReminderEditor(s.id, { session: s });
}
/**
 * Saving a circle turns its reminder on at the default lead time (Settings), on this device; unsaving turns it off.
 * An existing reminder is kept as it is. Returns true when a reminder is on: false for a circle with no time, a
 * cancelled one, or when the reminder time has already passed.
 */
function setCircleReminder(c, on) {
  const s = circleAsSession(c);
  if (!c?.id) return false;
  if (!on) { removeLocalReminder(`circle:${c.id}`); inbox.refresh(); return false; }
  if (!s || c.cancelled) return false;
  if (rememberedIds().has(s.id)) return true;
  const fire = resolveReminderFire({ mode: 'lead', leadMinutes: leadMinutesOf(store.prefs()), sessionDate: s.date, sessionStart: s.start, timeZone: M.conference.timeZone });
  if (!fire.ok || fire.past) return false;
  upsertLocalReminder({ sessionId: s.id, title: s.title, ...fire });
  inbox.refresh();
  return true;
}
function openReminderEditor(sessionId, { reason = '', session = null } = {}) {
  const s = session || sessionForReminder(sessionId);
  if (!s) { toast(String(sessionId || '').startsWith('circle:') ? 'This circle has no time yet.' : 'That session is not in the programme.'); return; }
  const existing = currentReminders().find((r) => r.sessionId === s.id) || null;
  const reminder = existing || { sessionId: s.id, mode: 'lead', leadMinutes: leadMinutesOf(store.prefs()) };
  closeOverlay();
  $('#toast').hidden = true;
  const prev = document.activeElement;
  const ov = $('#overlay');
  ov.innerHTML = reminderEditorHtml({
    session: s,
    reminder: existing,
    timeZone: M.conference.timeZone,
    days: M.days,
    reason,
    prefs: store.prefs(),
  });
  const sheet = ov.querySelector('.reminder-editor');
  if (String(s.id).startsWith('circle:')) sheet.classList.add('ms-scope', 'rem-soft'); // a circle's reminder wears the Circles look (css/circle-soft.css)
  const updatePreview = bindReminderEditor(sheet, { session: s, timeZone: M.conference.timeZone, days: M.days });
  const close = () => { state.pending = null; closeOverlay(); if (prev && document.contains(prev)) prev.focus(); };
  const save = async ({ calendarOnly = false } = {}) => {
    const draft = readReminderEditor(sheet);
    const resolved = resolveReminderFire({
      ...draft,
      sessionDate: s.date,
      sessionStart: s.start,
      timeZone: M.conference.timeZone,
    });
    if (!resolved.ok) { toast(resolved.error); updatePreview(); return; }
    upsertLocalReminder({ sessionId: s.id, title: s.title, ...resolved });
    if (calendarOnly) {
      downloadSessionIcs(s, { leadMinutes: resolved.leadMinutes, fireAt: resolved.mode === 'custom' ? resolved.fireAt : undefined });
      toast(`Calendar file with an alarm: ${s.title}, fires at ${formatVenueDateTime({ date: resolved.fireDate, time: resolved.fireTime }, { timeZone: M.conference.timeZone, days: M.days })}.`);
      close();
      render(false);
      return;
    }
    if (resolved.past) {
      const preview = sheet.querySelector('#rem-preview');
      if (preview) preview.textContent = 'Already passed. Pick a future time.';
      return;
    }
    const runtime = pushRuntime();
    if (runtime.needsHomeScreen || !runtime.canSubscribe || state.pushConfigured === false) {
      close();
      render(false);
      toast(runtime.needsHomeScreen
        ? 'Saved. Add to Home Screen for push reminders.'
        : `Saved · ${formatVenueDateTime({ date: resolved.fireDate, time: resolved.fireTime }, { timeZone: M.conference.timeZone, days: M.days })}`);
      return;
    }
    if (String(s.id).startsWith('circle:')) {
      toast(`Saved · ${formatVenueDateTime({ date: resolved.fireDate, time: resolved.fireTime }, { timeZone: M.conference.timeZone, days: M.days })}`);
      close();
      render(false);
      return;
    }
    try {
      await setSessionReminder(s.id, true, { mode: resolved.mode, leadMinutes: resolved.leadMinutes, fireDate: resolved.fireDate, fireTime: resolved.fireTime, fireAt: resolved.fireAt });
      toast(`Saved · ${formatVenueDateTime({ date: resolved.fireDate, time: resolved.fireTime }, { timeZone: M.conference.timeZone, days: M.days })}`);
      close();
      render(false);
    } catch (err) {
      if (err.status === 409 || (err.body && err.body.past)) {
        const preview = sheet.querySelector('#rem-preview');
        if (preview) preview.textContent = 'Already passed. Pick a future time.';
        toast('That reminder time is already in the past.');
      } else if (err.code === 'denied') toast('Notifications were not allowed. The reminder is saved on this device.');
      else if (err.code === 'ios-homescreen') toast('Add to Home Screen to get push reminders. The reminder is saved on this device.');
      else if (err.code === 'unsupported' || err.code === 'unconfigured') {
        toast('Saved on this device. You can add a calendar event.');
        close();
        render(false);
      } else toast(err.message || 'Could not save the reminder.');
    }
  };
  const remove = () => {
    confirmCard({
      title: 'Delete this reminder?',
      lines: [`Remove the reminder for ${s.title}?`],
      choices: [
        { key: 'yes', label: 'Delete reminder', say: 'yes', run: () => {
          removeLocalReminder(s.id);
          setSessionReminder(s.id, false).catch(() => {});
          toast(`Reminder off for ${s.title}.`);
          render(false);
        } },
        { key: 'cancel', label: 'Cancel', say: 'cancel' },
      ],
    });
  };
  ov.querySelector('[data-act="save-reminder-edit"]')?.addEventListener('click', () => save());
  ov.querySelector('[data-act="ics-reminder-edit"]')?.addEventListener('click', () => save({ calendarOnly: true }));
  ov.querySelector('[data-act="delete-reminder"]')?.addEventListener('click', remove);
  ov.querySelector('[data-act="cancel-reminder-edit"], [data-choice="cancel"]')?.addEventListener('click', () => { earcon('canceled'); close(); });
  ov.querySelector('[data-scrim]')?.addEventListener('click', (e) => { if (e.target.dataset.scrim !== undefined) { earcon('canceled'); close(); } });
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); earcon('canceled'); close(); }
    trapTab(e, sheet);
  });
  state.pending = { resolve: (key) => { if (key === 'cancel') close(); }, keys: ['cancel'] };
  (sheet.querySelector('#rem-mode-lead') || sheet.querySelector('h2')).focus();
}

function requestDeleteReminder(sessionId) {
  const s = M.session(sessionId);
  const title = s?.title || 'this session';
  confirmCard({
    title: 'Delete this reminder?',
    lines: [`Remove the reminder for ${title}?`],
    choices: [
      { key: 'yes', label: 'Delete reminder', say: 'yes', run: () => {
        removeLocalReminder(sessionId);
        setSessionReminder(sessionId, false).catch(() => {});
        toast(`Reminder off for ${title}.`);
        render(false);
      } },
      { key: 'cancel', label: 'Cancel', say: 'cancel' },
    ],
  });
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ---------- command execution (voice and text share this) ----------
const turnItems = (sessions, n = 5) => sessions.slice(0, n).map((s) => ({ id: s.id, title: s.title, sub: sessLine(s) }));
function reply(text, extra = {}) { return { text: Array.isArray(text) ? text : S.splitSentences(text), ...extra }; }
const cancelChoice = { key: 'cancel', label: 'Cancel', say: 'cancel' };
/** Several sessions share this title (a coffee break, a daily meet-up): list them all, next-upcoming first, in the Guide. */
function recurringReply(s, c) {
  const same = s ? sameTitleSessions(M, s) : [];
  if (same.length < 2) return null;
  const r = recurringAnswer(M, same, c);
  return reply(r.lines, { items: turnItems(r.ordered, 12), toGuide: true });
}

function execute(cmd) {
  const c = clockNow();
  const plan = store.planIds();
  switch (cmd.intent) {
    case 'empty': return null;
    case 'confirm': case 'cancel':
      if (state.pending) { state.pending.resolve(cmd.intent === 'cancel' ? 'cancel' : (state.pending.keys.includes(cmd.choice) ? cmd.choice : state.pending.keys[0])); return null; }
      return reply(cmd.intent === 'cancel' ? 'Okay.' : 'There is nothing to confirm right now.');
    case 'stop': S.stopSpeaking(); closeOverlay(); state.pending = null; return null;
    case 'undo': doUndo(); return null;
    case 'help': openHelp(); return reply('Here is what you can say or type. For example: brief me on today, search for accessibility, add to plan and a title, or scan a badge.');
    case 'repeat': return reply(state.lastAnswer.length ? state.lastAnswer : ['I have not said anything yet.'], { forceSpeak: true });
    case 'speed': {
      const rate = Math.round(Math.min(2, Math.max(0.75, store.prefs().rate + cmd.delta)) * 100) / 100;
      store.setPrefs({ rate });
      return reply(`Speech rate ${rate}×.`, { forceSpeak: true });
    }
    case 'briefing': navigate(BRIEFING_HASH); return reply(P.briefing(M, plan, c));
    case 'next': {
      const { nextPlan, nextSlot } = P.nowAndNext(M, plan, c);
      if (nextPlan.length) return reply(`From your plan: ${P.spokenSession(M, nextPlan[0])}`, { items: turnItems(nextPlan.slice(0, 1)) });
      if (nextSlot.length) return reply(`Nothing else in your plan today. Next in the programme at ${nextSlot[0].start}: ${nextSlot.length} ${nextSlot.length === 1 ? 'session' : 'sessions'}, such as ${nextSlot[0].title}.`, { items: turnItems(nextSlot) });
      return reply('Nothing else is scheduled today.');
    }
    case 'now': {
      const { onNow } = P.nowAndNext(M, plan, c);
      return reply(onNow.length ? `${onNow.length} sessions are on now, such as ${onNow[0].title} in ${onNow[0].room}.` : 'No sessions are running right now.', { items: turnItems(onNow) });
    }
    case 'plan': {
      const list = P.planSessions(M, plan);
      navigate('#/schedule/mine');
      if (!list.length) return reply('Your plan is empty. Say add to plan, then a session title, or tap Add on any session.');
      return reply([`You have ${list.length} ${list.length === 1 ? 'session' : 'sessions'} in My schedule.`, ...list.slice(0, 6).map((s) => `${M.days[s.day].label} ${s.start}: ${s.title}.`), list.length > 6 ? `And ${list.length - 6} more.` : ''].filter(Boolean), { items: turnItems(list) });
    }
    case 'open': {
      if (cmd.screen === 'help') { openHelp(); return null; }
      if (cmd.screen === 'plan') navigate('#/schedule/mine'); else if (cmd.screen === 'saved') { state.sched.seg = 'saved'; navigate('#/schedule'); } else if (cmd.screen === 'schedule') { state.sched.seg = 'programme'; navigate('#/schedule'); } else navigate(`#/${cmd.screen}`);
      return reply(`Opened ${cmd.screen === 'plan' ? 'My schedule' : cmd.screen === 'community' ? 'Connections' : (cmd.screen === 'museum' || cmd.screen === 'today') ? 'Museum' : cmd.screen}.`);
    }
    case 'search': {
      state.sched = { ...state.sched, seg: 'programme', q: cmd.query, day: null, type: '', limit: 40, papers: 5 };
      const hits = P.searchSessions(M, { q: cmd.query });
      navigate('#/schedule');
      const nP = P.searchPapers(M, cmd.query, { limit: 500 }).length;
      return reply(hits.length ? `${hits.length} ${hits.length === 1 ? 'session' : 'sessions'}${nP ? ` and ${nP} ${nP === 1 ? 'paper' : 'papers'}` : ''} match ${cmd.query}. First: ${P.spokenSession(M, hits[0].session)}` : `I found nothing about ${cmd.query}. Try fewer words, or one word from the title.`, { items: turnItems(hits.map((h) => h.session)) });
    }
    case 'author': {
      const people = P.findPeople(M, cmd.name, { limit: 5 });
      if (!people.length) return reply(`No one called ${cmd.name} is in the ${M.edition.label} programme.`);
      const w = P.workOf(M, people[0].id);
      return reply([`${people[0].name}${people[0].affiliation ? `, ${people[0].affiliation}` : ''}: ${w.items.length} ${w.items.length === 1 ? 'item' : 'items'} in ${w.sessions.length} ${w.sessions.length === 1 ? 'session' : 'sessions'}.`,
        w.sessions[0] ? `First: ${w.sessions[0].title}, ${sessLine(w.sessions[0])}.` : '', people.length > 1 ? `${people.length - 1} other ${people.length === 2 ? 'person matches' : 'people match'} too.` : ''].filter(Boolean),
      { items: turnItems(w.sessions), people: people.map((p) => ({ id: p.id, name: p.name })) });
    }
    case 'spicy': case 'spicy-more': case 'spicy-level': {
      const Snap = globalThis.PapersClawCoffeeSnap;
      if (!Snap) { loadQuestionBank().catch(() => {}); return reply('The question bank is still loading. Try again in a moment.'); }
      const it = cmd.intent === 'spicy' ? spicyTarget(cmd.target) : (M.item(state.spicy.last) || spicyTarget('this'));
      if (!it) return reply(cmd.intent === 'spicy' && cmd.target !== 'this' ? `I couldn't find a talk called ${cmd.target}. Try a few words from its title.` : 'Open a talk or session first, or say spicy questions for, then a title.');
      if (cmd.intent === 'spicy' && cmd.level != null) state.spicy.level = cmd.level;
      if (cmd.intent === 'spicy-level') state.spicy.level = Q.clampLevel(state.spicy.level + cmd.delta);
      if (cmd.intent === 'spicy-more') state.spicy.rounds[it.id] = (state.spicy.rounds[it.id] || 0) + 1;
      state.spicy.last = it.id;
      const r = currentTab();
      const onIt = (r === 'item' && location.hash.endsWith(`/${encodeURIComponent(it.id)}`)) || (r === 'item' && location.hash.endsWith(`/${it.id}`));
      const onSess = r === 'session' && it.sessionId && location.hash.endsWith(`/${it.sessionId}`);
      if (onSess) state.spicy.pick[it.sessionId] = it.id;
      else if (!onIt) navigate(`#/item/${it.id}`);
      return reply(Q.spokenQuestions(it, spicyQuestions(it), state.spicy.level));
    }
    case 'breaks': {
      const r = breaksAnswer(M, { kind: cmd.kind, when: cmd.when === 'now' ? 'today' : cmd.when }, c);
      return reply(r.lines, { items: turnItems(r.ordered, 12) });
    }
    case 'details': {
      // UIST search first (a session whose title has the words, else a paper); spoken fragments fall back to the
      // word-share match (bestSessionFor), since speech rarely gives an exact phrase.
      const f = findTarget(cmd.title);
      if (f.paper) { navigate(`#/item/${f.paper.id}`); return reply(P.summarySentences(M, f.paper)); }
      if (f.session) { const many = recurringReply(f.session, c); if (many) return many; navigate(`#/session/${f.session.id}`); return reply(P.sessionSentences(M, f.session)); }
      return reply(`I couldn't find ${cmd.title}. Try a few words from the title.`);
    }
    case 'where': {
      const room = cmd.ask === 'where' ? P.searchRooms(M, cmd.title, { limit: 1 })[0] : null;
      const f = findTarget(cmd.title);
      if (room && (!f.session || P.fold(room) === P.fold(cmd.title))) {
        const next = M.sessions.filter((s) => s.room === room && (s.day > c.day || (s.day === c.day && s.endMin > c.minute)) && !s.cancelled).sort((a, b) => (a.day - b.day) || (a.startMin - b.startMin))[0];
        const where = M.sessions.find((s) => s.room === room && s.floor)?.floor;
        state.inCommand = true; navigate('#/guide'); state.inCommand = false;
        return reply([`${room}${where && where !== room ? `, ${where}` : ''}.`, next ? `Next there: ${next.title}, ${sessLine(next)}.` : 'Nothing else is scheduled there.']);
      }
      if (f.paper) {
        const slots = P.paperSlots(M, f.paper).filter((x) => x.session);
        navigate(`#/item/${slots[0] ? slots[0].item.id : f.paper.id}`);
        return reply([`${f.paper.title}:`, ...slots.map(({ item, session: s }, i) => `${slots.length > 1 ? `${i === 0 ? 'Presented' : 'Also'} ` : ''}${M.days[s.day].label} at ${item.start || s.start}, ${s.room || 'room to be announced'}${s.cancelled ? ' (cancelled)' : ''}, in ${s.title}.`)]);
      }
      if (f.session) { const many = recurringReply(f.session, c); if (many) return many; navigate(`#/session/${f.session.id}`); return reply(`${f.session.title}: ${sessLine(f.session)}${f.session.floor && f.session.floor !== f.session.room ? `, ${f.session.floor}` : ''}.`); }
      return reply(`I couldn't find ${cmd.title}. Try a room name or a few words from a title.`);
    }
    case 'add': {
      const best = P.bestSessionFor(M, cmd.title, { day: c.day });
      if (!best) return reply(`I could not find a session called ${cmd.title}. Try a few words from its title.`);
      requestAdd(best.session.id, { source: 'assistant' });
      return reply(`Proposed: add ${best.session.title}. Please confirm.`, { quiet: true });
    }
    case 'remove': {
      const planned = P.planSessions(M, plan);
      const best = P.bestSessionFor(M, cmd.title);
      const target = planned.find((s) => best && s.id === best.session.id) || planned.find((s) => P.fold(s.title).includes(P.fold(cmd.title)));
      if (!target) return reply(`${cmd.title} is not in your plan.`);
      requestRemove(target.id, { source: 'assistant' });
      return reply(`Proposed: remove ${target.title}. Please confirm.`, { quiet: true });
    }
    case 'replace': {
      const planned = P.planSessions(M, plan);
      const a = P.bestSessionFor(M, cmd.from); const b = P.bestSessionFor(M, cmd.to);
      const from = planned.find((s) => a && s.id === a.session.id) || planned.find((s) => P.fold(s.title).includes(P.fold(cmd.from)));
      if (!from) return reply(`${cmd.from} is not in your plan.`);
      if (!b) return reply(`I could not find a session called ${cmd.to}.`);
      requestReplace(from.id, b.session.id);
      return reply(`Proposed: replace ${from.title} with ${b.session.title}. Please confirm.`, { quiet: true });
    }
    case 'bookmark': case 'unbookmark': {
      const its = P.searchItems(M, cmd.title, { limit: 1 });
      const best = P.bestSessionFor(M, cmd.title);
      const entry = its[0] ? { id: its[0].id, kind: 'item', title: its[0].title } : (best ? { id: best.session.id, kind: 'session', title: best.session.title } : null);
      if (!entry) return reply(`I couldn't find ${cmd.title}.`);
      if (cmd.intent === 'bookmark') { store.save(entry); earcon('confirmed'); return reply(`Saved: ${entry.title}.`); }
      if (!store.isSaved(entry.id)) return reply(`${entry.title} is not in Saved.`);
      confirmCard({ title: 'Remove from Saved?', lines: [entry.title], choices: [{ key: 'yes', label: 'Remove', say: 'yes', run: () => { store.unsave(entry.id); toast(`Removed from Saved: ${entry.title}.`); render(false); } }, cancelChoice] });
      return reply(`Proposed: remove ${entry.title} from Saved.`, { quiet: true });
    }
    case 'bookmark-this': {
      const last = state.turns.filter((t) => !t.me).slice(-1)[0];
      const focus = state.focusItem && (M.item(state.focusItem) || M.session(state.focusItem));
      const entry = focus ? { id: focus.id, kind: M.item(focus.id) ? 'item' : 'session', title: focus.title, note: cmd.note }
        : (last ? { id: `reply-${Date.now()}`, kind: 'reply', title: last.text.join(' ').slice(0, 140), note: cmd.note } : null);
      if (!entry) return reply('There is nothing to save yet.');
      store.save(entry); earcon('confirmed');
      return reply(`Saved${cmd.note ? ' with your note' : ''}: ${entry.title}.`);
    }
    case 'collection': {
      const list = store.saved();
      return reply(list.length ? [`${list.length} saved ${list.length === 1 ? 'item' : 'items'}.`, ...list.slice(0, 8).map((x) => `${x.title}${x.note ? `, note: ${x.note}` : ''}.`)] : 'Nothing saved yet. Say bookmark, then a title.');
    }
    case 'recall': {
      const f = P.fold(cmd.text);
      const hits = store.history().filter((t) => P.fold(`${t.q} ${t.a}`).includes(f)).slice(-3);
      return reply(hits.length ? [`I found ${hits.length} earlier ${hits.length === 1 ? 'answer' : 'answers'}.`, ...hits.map((h) => `You asked: ${h.q}. ${h.a}`)] : `I found nothing earlier about ${cmd.text}.`);
    }
    case 'interests': {
      const before = store.interests();
      confirmCard({ title: 'Update your interests?', lines: [`Add: ${cmd.text}`, 'Stored only on this phone; used by Plan my CHI.'], choices: [{ key: 'yes', label: 'Save', say: 'yes', run: () => { store.setInterests([before, cmd.text].filter(Boolean).join('; ')); toast('Interests saved on this phone.'); } }, cancelChoice] });
      return reply('Proposed: update your interests.', { quiet: true });
    }
    case 'draft': return draftPlan();
    case 'export': exportIcs(); return reply('Exporting My schedule as a calendar file.', { quiet: true });
    case 'scan': state.scanKind = cmd.kind; navigate('#/scan'); return reply('Opening the scanner. Tap Scan to take a photo; I work out whether it is a badge or a poster. You can also tap the camera next to the Ask field.');
    case 'unavailable': {
      const why = {
        scene: 'Describing the scene needs the glasses camera and a vision model. On the phone, the Scan tab reads text on badges and posters.',
        'people alerts': 'People Alerts is not part of the web app: no face recognition, by design.',
        scanning: 'Continuous scanning needs the glasses. On the phone, take one photo at a time from the Scan tab.',
        'visual assistant': 'The live visual assistant needs the glasses and a model service. It is not in the web app.',
        recognition: 'Face recognition is not part of the web app.',
        themes: 'Community themes are in the Community screen of PR #29 and are not in this build yet.',
      }[cmd.what] || 'That needs the glasses.';
      return reply(why);
    }
    case 'ask': default: {
      const q = cmd.text;
      const exact = P.findPeople(M, q, { limit: 3 }).filter((p) => p.folded === P.fold(q));
      if (exact.length) return execute({ intent: 'author', name: q });
      const words = stripCommand(q).rest;
      const hits = words && !onlyCommandWords(words) ? P.searchSessions(M, { q: words }) : [];
      if (hits.length > 1 && hits.every((h) => P.fold(h.session.title) === P.fold(hits[0].session.title))) { const many = recurringReply(hits[0].session, c); if (many) return many; }
      if (hits.length) return reply(`${hits.length} ${hits.length === 1 ? 'session matches' : 'sessions match'} “${words}”. First: ${P.spokenSession(M, hits[0].session)}`, { items: turnItems(hits.map((h) => h.session)) });
      return reply('I don\'t know that one yet. Say “help” for things you can ask, or search with fewer words.', { noteText: q });
    }
  }
}

function draftPlan() {
  const interests = store.interests();
  const c = clockNow();
  if (!interests) { state.awaitInterests = true; return reply('Tell me your interests first: type a few topics (for example, accessibility, older adults). Your next message is saved as your interests.'); }
  const picks = P.draftPlan(M, store.planIds(), interests, { day: c.day });
  if (!picks.length) return reply(`No free slot on ${M.days[c.day].label} matches your interests.`);
  confirmCard({
    title: `Plan my CHI: ${M.days[c.day].label}`,
    lines: ['A draft from keyword matches with your interests, one per free slot. Nothing is added until you confirm.', ...picks.map((p) => `${p.session.start} ${p.session.title} (matches: ${p.hits.join(', ')})`)],
    choices: [{ key: 'yes', label: `Add ${picks.length}`, say: 'yes', run: () => { store.add(picks.map((p) => p.session.id)); earcon('confirmed'); toast(`Added ${picks.length} sessions to My schedule.`, { undo: true }); render(false); } }, cancelChoice],
  });
  return reply(`Drafted ${picks.length} sessions for ${M.days[c.day].label}. Please confirm.`, { quiet: true });
}

const NAV_INTENTS = ['open', 'search', 'plan', 'briefing', 'details', 'where', 'scan', 'help', 'spicy', 'spicy-more', 'spicy-level'];
async function ensureAbstracts() {
  if (!M || M.abstractsReady) { state.abstractsStatus = 'ready'; return; }
  state.abstractsStatus = 'loading';
  await api.loadAbstracts(M);
  state.abstractsStatus = 'ready';
}

function removeTypingTurns() { state.turns = state.turns.filter((t) => !t.typing); }

function mapServerAsk(data, question) {
  const sources = data.sources || [];
  const items = sources.filter((s) => s.kind === 'item' || s.kind === 'session').map((s) => ({ id: s.id, title: s.title, sub: s.sub, kind: s.kind === 'item' ? 'item' : 'session' }));
  const people = sources.filter((s) => s.kind === 'person').map((s) => ({ id: s.id, name: s.title }));
  const followups = data.followups || [];
  const offerMeaning = false;
  return reply(data.text, { items, people, followups, ask: true, sources, offerMeaning, noteText: data.empty ? question : '' });
}

async function askReply(question, parsed) {
  state.turns.push({ me: false, ask: true, typing: true, text: ['Thinking…'] });
  if (currentTab() === 'guide') { render(false); scrollLogDown(); }
  try {
    const history = state.turns.filter((t) => !t.typing && !t.receipt && !t.journal && (t.me || t.ask)).slice(-8).map((t) => ({ role: t.me ? 'user' : 'assistant', text: (t.text || []).join(' ') }));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch('api/v1/ask', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, history, savedSessionIds: savedSessions.savedSessionIds ? savedSessions.savedSessionIds() : [] }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data && data.text) { removeTypingTurns(); return mapServerAsk(data, question); }
    }
  } catch { /* offline or no Ask endpoint: fall back to on-device Ask */ }
  removeTypingTurns();
  await ensureAbstracts();
  const officialUrl = M.conference.programUrl || M.edition.infoUrl || '';
  const useMeaning = store.prefs().semantic && meaningState().status === 'ready';
  let qvec = null; let index = null; let interestVec = null;
  if (useMeaning) {
    const interests = store.interests();
    [qvec, index, interestVec] = await Promise.all([
      embedQuery(question), meaningIndex(M), interests ? embedQuery(interests) : Promise.resolve(null),
    ]);
  }
  const askOpts = {
    parsed, ctx: state.askCtx, interests: store.interests(), index, qvec, interestVec,
    exampleVecs: askExampleVecs, officialUrl,
  };
  let answer = answerAsk(M, question, askOpts);
  const paper = (answer.items || []).find((c) => c.kind === 'paper' && c.item && c.item.abstract);
  if (useMeaning && qvec && paper && (answer.intent === 'about' || answer.intent === 'followup_about')) {
    const sents = splitSentences(paper.item.abstract).slice(0, 12);
    const vecs = await Promise.all(sents.map((t) => embedQuery(t)));
    const embedMap = {};
    sents.forEach((t, i) => { if (vecs[i]) embedMap[t] = vecs[i]; });
    if (Object.keys(embedMap).length) answer = answerAsk(M, question, { ...askOpts, embedMap });
  }
  state.askCtx = answer.ctx && answer.ctx.items && answer.ctx.items.length ? answer.ctx : state.askCtx;
  const items = (answer.items || []).map((c) => {
    if (c.kind === 'paper') return { id: c.id, title: c.title, sub: c.sub, kind: 'paper', paper: c };
    return { id: c.id, title: c.title, sub: c.sub, kind: 'session' };
  });
  const followups = answer.dontKnow || answer.type === 'decline' || answer.type === 'need_interests' ? [] : ['When is it?', 'Who wrote it?', 'What is it about?', 'More like that'];
  const offerMeaning = false;
  if (answer.type === 'need_interests') state.awaitInterests = true;
  return reply(answer.text, { items, people: answer.people, followups, ask: true, offerMeaning, noteText: answer.dontKnow ? question : '' });
}

let runLock = false;
async function run(text, mode = 'text') {
  if (!M || runLock) return;
  state.lastMode = mode;
  S.stopSpeaking();
  const noteText = parseNote(text);
  if (noteText != null) { state.awaitInterests = false; logNote(noteText); return; }
  const cmd = parse(text);
  if (cmd.intent === 'empty') return;
  const silent = ['confirm', 'cancel', 'stop', 'undo'].includes(cmd.intent);
  if (!silent) state.turns.push({ me: true, text: [text], mode });
  const follow = followUpIntent(text, state.askCtx);
  // right after "Tell me your interests first": a plain reply is the interests (save them, then draft the plan)
  const awaiting = state.awaitInterests; state.awaitInterests = false;
  const interestsText = awaiting && (cmd.intent === 'interests' || looksLikeInterestsReply(text, cmd, !!follow)) ? (cmd.intent === 'interests' ? cmd.text : text.trim()) : '';
  // Keep grammar-backed navigation (tell me about UI/UX design → the session page). Use Ask MoCHI
  // for free-text questions, follow-ups, declines, possessives, and "what is X about?".
  const useAsk = !!(follow || cmd.intent === 'ask' || cmd.intent === 'author' || cmd.intent === 'next' || isLogisticsQuestion(text) || isProgramFactQuestion(text) || isBiographyQuestion(text) || isSubjectiveRanking(text) || isRecommendQuestion(text) || (cmd.intent === 'details' && (/what is .+ about\??$/i.test(text) || /'s/.test(text))));
  state.inCommand = true;
  runLock = true;
  let res;
  try {
    res = interestsText ? interestsAndPlan(interestsText) : (useAsk ? await askReply(text, cmd) : execute(cmd));
    if (res && typeof res.then === 'function') res = await res;
  } finally { state.inCommand = false; runLock = false; }
  if (!res) { render(false); return; }
  state.turns.push({ me: false, text: res.text, items: res.items, people: res.people, papers: res.papers, followups: res.followups, ask: res.ask, noteText: res.noteText || '' });
  store.log({ q: text, mode, a: res.text.join(' ') });
  if (cmd.intent !== 'repeat') state.lastAnswer = res.text;
  if (!res.quiet) {
    announce(res.text.join(' '));
    if (res.forceSpeak || shouldSpeak(mode)) {
      if (!listenKey) listenKey = 'guide-last';
      speakNow(res.text);
    }
    // answers that don't open a screen of their own go to the Guide log
    if ((useAsk || res.toGuide || !NAV_INTENTS.includes(cmd.intent)) && currentTab() !== 'guide') { state.inCommand = true; navigate('#/guide'); state.inCommand = false; }
  }
  render(false);
  if (currentTab() === 'guide') main.scrollTop = main.scrollHeight;
}

// ---------- command / search field with suggestions (autocomplete textbox + listbox) ----------
// The same form is moved into #cmd-slot on Sessions (search) and Ask MoCHI (composer).
// Schedule search is UIST-style: the field and its clear (×) control only; Send and Mic are hidden.
// #cmd is a one-row <textarea> so long questions wrap and stay readable (#199). It holds one line of text:
// Enter sends and pasted line breaks become spaces. A textarea cannot take role="combobox" (axe
// aria-allowed-role), so it is a textbox with aria-autocomplete, aria-controls and aria-activedescendant.
const cmdEl = $('#cmd'); const sug = $('#suggest'); const cmdBar = $('#cmdbar');
let sugIndex = -1;
function suggestions(v) { return suggest(M, v, { planIds: store.planIds(), mode: currentTab() === 'schedule' ? 'search' : 'command' }); }
function hideSug() { sug.hidden = true; cmdEl.removeAttribute('aria-activedescendant'); sugIndex = -1; }
function showSug() {
  if (currentTab() === 'guide') { hideSug(); return; } // the Notebook composer takes notes, not commands
  const list = M ? suggestions(cmdEl.value) : [];
  sugIndex = -1;
  if (!list.length) { hideSug(); return; }
  sug.innerHTML = list.map((s, i) => `<li role="option" id="sug-${i}" aria-selected="false" data-v="${esc(s.label)}"><span>${esc(s.label)}</span><small>${esc(s.hint)}</small></li>`).join('');
  sug.hidden = false;
}
/** Grow the field with its text, up to the CSS max-height (then it scrolls). Hidden fields keep the CSS height.
 *  An empty field stays one line: a textarea's placeholder wraps and would otherwise count toward the height. */
function fitCmd() {
  // Always measure the compact width first, so expansion cannot oscillate as text wraps.
  cmdBar.classList.remove('is-expanded');
  $('#mic').hidden = true;
  cmdEl.style.height = '';
  if (cmdBar.hidden || !cmdEl.clientWidth) return;
  const expanded = cmdBar.classList.contains('cmdbar-ask') && !!cmdEl.value && cmdEl.scrollHeight > cmdEl.clientHeight + 1;
  cmdBar.classList.toggle('is-expanded', expanded);
  if (cmdEl.value && cmdEl.scrollHeight > cmdEl.clientHeight) cmdEl.style.height = `${cmdEl.scrollHeight + cmdEl.offsetHeight - cmdEl.clientHeight}px`;
}
// Reflow when rotating the phone or resizing the viewport, including the keyboard.
window.addEventListener('resize', fitCmd);
window.visualViewport?.addEventListener('resize', fitCmd);
/** Every programmatic change of cmdEl.value ends here, so the clear button and the height stay right. */
function updateCmdClear() {
  const on = !!cmdEl.value;
  $('#cmd-clear').hidden = !on;
  cmdBar.classList.toggle('has-value', on);
  fitCmd();
  if (cmdBar.classList.contains('cmdbar-ask')) syncNoteNudge(); // Notebook only (#281)
}
function isNameSearch(text) {
  const s = (text || '').trim();
  return /^[\p{L}' .-]{2,}, ?[\p{L}' .-]+$/u.test(s) && s.split(',').length === 2 && s.split(/\s+/).length <= 5;
}
/** On Sessions, Enter runs known commands; bare questions and "Last, First" stay as list search. */
function isRunnableCommand(text) {
  const cmd = parse(text);
  if (!cmd || cmd.intent === 'empty' || cmd.intent === 'ask' || cmd.intent === 'search') return false;
  if (cmd.intent === 'author' && isNameSearch(text)) return false;
  return true;
}
function scheduleSearchFromCmd() {
  clearTimeout(main.searchTimer);
  main.searchTimer = setTimeout(() => {
    if (currentTab() !== 'schedule') return;
    state.sched.q = cmdEl.value;
    state.sched.limit = 40;
    state.sched.papers = 5;
    state.sched.seg = 'programme';
    render(false);
  }, 250);
}
function parkCmdbar() {
  if (main.contains(cmdBar)) $('#app').appendChild(cmdBar);
}
function placeCmdbar(name, opts = {}) {
  const slot = main.querySelector('#cmd-slot');
  const label = cmdBar.querySelector('label[for="cmd"]');
  const mic = $('#mic');
  const cam = $('#cmd-scan');
  if (cam) cam.hidden = !(slot && name === 'guide');
    const vchat = $('#voice-chat-btn');
    if (vchat) vchat.hidden = true; // #250: no voice input on the Ask page; typing only.
  if (cam && cam.hidden) closeScanMenu();
  if (slot) {
    slot.appendChild(cmdBar);
    cmdBar.appendChild(mic);
    cmdBar.hidden = false;
    cmdBar.classList.toggle('cmdbar-search', name === 'schedule');
    cmdBar.classList.toggle('cmdbar-ask', name === 'guide');
    if (name === 'guide') cmdBar.removeAttribute('role'); else cmdBar.setAttribute('role', 'search');
    if (name !== 'guide') clearNoteSaved();
    const send = cmdBar.querySelector('button.send');
    if (name === 'schedule') {
      if (label) label.textContent = 'Search sessions, papers, or authors';
      cmdEl.placeholder = 'Search sessions, papers, or authors…';
      cmdEl.setAttribute('enterkeyhint', 'search');
      if (send) { send.hidden = true; send.setAttribute('aria-label', 'Search'); }
      if (opts.cmdFocused || (opts.sameRoute && opts.cmdVal != null && opts.cmdVal !== (state.sched.q || ''))) cmdEl.value = opts.cmdVal;
      else cmdEl.value = state.sched.q || '';
    } else {
      // The Notebook composer only saves notes (#281: the Ask mode is gone; questions go to the top-right assistant).
      if (label) label.textContent = 'Note';
      cmdEl.placeholder = 'Jot your thoughts';
      cmdEl.setAttribute('enterkeyhint', 'done');
      if (send) { send.hidden = false; send.setAttribute('aria-label', 'Save note'); }
      if (opts.sameRoute && !opts.focus) cmdEl.value = opts.cmdVal ?? '';
      else if (opts.cmdFocused) cmdEl.value = opts.cmdVal ?? '';
      else cmdEl.value = '';
    }
  } else {
    $('#app').appendChild(cmdBar);
    cmdBar.hidden = true;
    cmdBar.classList.remove('cmdbar-search', 'cmdbar-ask');
    cmdBar.setAttribute('role', 'search');
    clearNoteSaved();
    cmdBar.appendChild(mic);
    const send = cmdBar.querySelector('button.send');
    if (send) send.hidden = false;
  }
  // Schedule search no longer shows Send or Mic (UIST field + clear only). Ask MoCHI keeps Send.
  mic.hidden = true;
  updateCmdClear();
  if (opts.cmdFocused && !cmdBar.hidden) {
    cmdEl.focus({ preventScroll: true });
    try {
      const a = opts.cmdSel?.[0] ?? cmdEl.value.length;
      const b = opts.cmdSel?.[1] ?? a;
      cmdEl.setSelectionRange(a, b);
    } catch { /* */ }
  }
}
function focusCommandField({ value } = {}) {
  const apply = () => { if (value != null) cmdEl.value = value; updateCmdClear(); if (!cmdBar.hidden) cmdEl.focus(); };
  if (cmdBar.hidden) {
    state.inCommand = true;
    navigate('#/guide');
    state.inCommand = false;
    queueMicrotask(apply);
  } else apply();
}
cmdEl.addEventListener('input', () => {
  if (/[\r\n]/.test(cmdEl.value)) {
    // Pasted or dictated line breaks: keep one line of text so commands and search still parse.
    const at = cmdEl.selectionStart;
    cmdEl.value = cmdEl.value.replace(/\r\n?|\n/g, ' ');
    try { cmdEl.setSelectionRange(at, at); } catch { /* */ }
  }
  showSug();
  updateCmdClear();
  if (currentTab() === 'schedule') scheduleSearchFromCmd();
});
cmdEl.addEventListener('keydown', (e) => {
  const opts = [...sug.querySelectorAll('li')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (sug.hidden || !opts.length) return;
    e.preventDefault();
    sugIndex = (sugIndex + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    opts.forEach((o, i) => o.setAttribute('aria-selected', String(i === sugIndex)));
    cmdEl.setAttribute('aria-activedescendant', `sug-${sugIndex}`);
  } else if (e.key === 'Enter' && sugIndex >= 0 && !sug.hidden) {
    e.preventDefault(); cmdEl.value = opts[sugIndex].dataset.v; hideSug(); updateCmdClear();
    if (currentTab() === 'schedule') scheduleSearchFromCmd();
  } else if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
    // A textarea has no implicit submission: Enter sends, as the <input> did. Not while an IME is composing
    // (Chinese, Japanese…), where Enter confirms the candidate word.
    e.preventDefault();
    cmdBar.requestSubmit();
  } else if (e.key === 'Escape') { if (!sug.hidden) { e.preventDefault(); hideSug(); } else S.stopSpeaking(); }
});
// Notebook: tapping the save button keeps focus in the field, so the keyboard stays up (no layout jump that
// moves the button away mid-tap) and the next note can be typed straight away. Sessions search is unchanged.
cmdBar.querySelector('.send').addEventListener('mousedown', (e) => { if (cmdBar.classList.contains('cmdbar-ask') && document.activeElement === cmdEl) e.preventDefault(); });
// The Notebook's session suggestion (#281) keeps the keyboard up the same way.
main.addEventListener('mousedown', (e) => { if (e.target.closest('#nb-nudge button') && document.activeElement === cmdEl) e.preventDefault(); });
sug.addEventListener('mousedown', (e) => {
  const li = e.target.closest('li');
  if (li) {
    e.preventDefault(); cmdEl.value = li.dataset.v; hideSug(); updateCmdClear(); cmdEl.focus();
    if (currentTab() === 'schedule') scheduleSearchFromCmd();
  }
});
cmdEl.addEventListener('blur', () => setTimeout(hideSug, 150));
$('#cmd-clear').addEventListener('click', () => {
  cmdEl.value = '';
  hideSug();
  updateCmdClear();
  clearTimeout(main.searchTimer);
  if (currentTab() === 'schedule') {
    state.sched.q = '';
    state.sched.limit = 40;
    render(false);
  }
  cmdEl.focus();
});
cmdBar.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = cmdEl.value.trim();
  if (!v) return;
  clearTimeout(main.searchTimer);
  if (currentTab() === 'guide') {
    // Notebook: every send is a note. A leading "note" (old habit, or startTakeNote) is dropped.
    const text = parseNote(v) ?? v;
    cmdEl.value = '';
    hideSug();
    updateCmdClear();
    if (!M || !text) return;
    S.stopSpeaking();
    state.awaitInterests = false;
    logNote(text, { feedback: 'pill' });
    return;
  }
  const onSched = currentTab() === 'schedule';
  if (onSched && !isRunnableCommand(v)) {
    const cmd = parse(v);
    const q = (cmd.intent === 'search' && cmd.query) ? cmd.query : v;
    state.sched.q = q;
    cmdEl.value = q;
    state.sched.limit = 40;
    state.sched.papers = 5;
    state.sched.seg = 'programme';
    hideSug();
    updateCmdClear();
    render(false);
    return;
  }
  cmdEl.value = '';
  if (onSched) state.sched.q = '';
  hideSug();
  updateCmdClear();
  run(v, 'text');
});

// ---------- voice input (the phone's built-in recognition) ----------
const micBtn = $('#mic');
let listening = null;
micBtn.addEventListener('click', () => openListening());
// Per-view assistant (#217): the MoCHI mark top-right on every view, an addition. The Ask MoCHI tab and its own
// voice chat (#voice-chat-btn) stay exactly as they were.
/**
 * What this attendee has on this phone, for the guide (Yun 2026-12-04): read fresh on every call, so the guide can
 * explain any view with the attendee's own saves in mind. Titles and names only; nothing here leaves the phone except
 * as part of a live voice call the attendee started.
 */
function guideUserContext() {
  const saved = (() => { try { return savedSessions.list(); } catch { return []; } })();
  const of = (kind) => saved.filter((e) => e && e.kind === kind);
  const paths = (() => { try { return createSavedConnections(window.localStorage).list().filter(isPathEntry).map((e) => savedPathNames(e).join(' → ')); } catch { return []; } })();
  const journal = (() => { try { return store.journal() || []; } catch { return []; } })();
  const notes = journal.filter((e) => e && e.type === 'note');
  let reminders = 0;
  try { reminders = listLocalReminders().length; } catch { reminders = 0; }
  return {
    signedIn: Boolean(auth.user),
    name: (auth.user && auth.user.name) || '',
    sessions: [...of('session'), ...of('museum-session')].map((e) => e.title),
    papers: of('paper').map((e) => e.title),
    authors: of('meetup').map((e) => e.personName || e.title),
    circles: of('circle').map((e) => e.title),
    paths,
    notes: notes.length,
    lastNotes: notes.slice(-2).reverse().map((e) => String(e.text || '').slice(0, 80)),
    photos: journal.filter((e) => e && (e.type === 'badge' || e.type === 'poster')).length,
    reminders,
  };
}

const assistantCtx = {
  userContext: () => guideUserContext(),
  navigate: (hash) => navigate(hash),
  lang: () => store.prefs().recognitionLang || 'en-US',
  allowInterruptions: () => store.prefs().voiceInterruptions !== false,
  speak: (text, opts = {}) => speakNow(text, opts),
  lookup: async (question) => {
    const res = await fetch('api/v1/ask', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, savedSessionIds: savedSessions.savedSessionIds ? savedSessions.savedSessionIds() : [] }),
    });
    if (!res.ok) throw new Error('Ask failed');
    return res.json();
  },
};
mountAssistantButton(assistantCtx);
function startVoiceChat() {
  if (document.getElementById('voice-chat')) return;
  if (!ensureVoiceSignedIn({ returnHash: location.hash || '#/guide' })) return; // voice only: ORCID sign-in first
  const prefs = store.prefs();
  S.stopSpeaking();
  S.unlockSpeech();
  openVoiceChat({
    lang: prefs.recognitionLang || 'en-US',
    allowInterruptions: prefs.voiceInterruptions !== false,
    ask: async (question) => {
      const res = await fetch('api/v1/ask', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, savedSessionIds: savedSessions.savedSessionIds ? savedSessions.savedSessionIds() : [] }),
      });
      if (!res.ok) throw new Error('Ask failed');
      return res.json();
    },
    speak: (text, opts = {}) => speakNow(text, opts),
    onTurn: ({ user, assistant, sources }) => {
      if (user) state.turns.push({ me: true, text: [user], mode: 'voice' });
      if (assistant) state.turns.push({ me: false, ask: true, text: [assistant], sources: sources || [], followups: [], voice: true });
      showGuide(); render(false); scrollLogDown();
    },
    onChat: () => { showGuide(); render(false); scrollLogDown(); focusCommandField(); },
  }).catch(() => toast('Could not start voice chat. You can still type, or use the mic button.'));
}
$('#voice-chat-btn')?.addEventListener('click', () => startVoiceChat());
// Tapping Ask MoCHI opens the text chat; voice starts only from the composer's voice button (#voice-chat-btn).

function openListening() {
  const prefs = store.prefs();
  S.stopSpeaking();
  if (!prefs.voiceInput) { toast('Voice input is off (typing only). Turn it on in Settings.'); focusCommandField(); return; }
  closeOverlay();
  const ov = $('#overlay');
  if (!S.recognitionSupported()) {
    ov.innerHTML = `<div class="scrim" data-scrim><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ls-t" id="lsheet"><div class="grab" aria-hidden="true"></div>
      <h2 id="ls-t">Use your keyboard's mic</h2>
      <p>This browser has no built-in speech recognition. Open Sessions or Ask MoCHI, tap the field, and press the <b>microphone key</b> on your phone's keyboard to dictate. Every command works typed or dictated.</p>
      <div class="row"><button class="btn primary" type="button" data-act="type-instead">Type or dictate a command</button><button class="btn ghost" type="button" data-act="close">Close</button></div></div></div>`;
    ov.querySelector('[data-act="type-instead"]').addEventListener('click', () => { closeOverlay(); focusCommandField(); });
    ov.querySelector('[data-act="close"]').addEventListener('click', () => { closeOverlay(); micBtn.focus(); });
    ov.querySelector('#lsheet').addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeOverlay(); micBtn.focus(); } trapTab(e, ov.querySelector('#lsheet')); });
    ov.querySelector('[data-act="type-instead"]').focus();
    return;
  }
  ov.innerHTML = `<div class="scrim" data-scrim><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="ls-t" id="lsheet"><div class="grab" aria-hidden="true"></div>
    <div class="row between"><h2 id="ls-t">Listening…</h2><span class="small muted" id="ls-count">0:15</span></div>
    <button class="bigmic" type="button" data-act="send" aria-label="Send voice input"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg></button>
    <p class="small muted">Live caption</p><div class="caption" id="ls-cap" aria-live="polite">Say a command, e.g. “what's next”.</div>
    <div class="row"><button class="btn primary" type="button" data-act="send">Send (tap mic)</button><button class="btn" type="button" data-act="cancel">Cancel (Esc)</button></div>
    <p class="small muted">🎙 The mic is on only while this sheet is open (max 15 s). Recognition: ${esc(S.engineName())}. Prefer typing? Cancel and type on Sessions or Ask MoCHI.</p></div></div>`;
  micBtn.setAttribute('aria-pressed', 'true');
  micBtn.setAttribute('aria-label', 'Send voice input');
  earcon('open');
  const cap = $('#ls-cap'); const count = $('#ls-count');
  const t0 = Date.now();
  const tick = setInterval(() => { const left = Math.max(0, Math.ceil((S.LIMIT_MS - (Date.now() - t0)) / 1000)); count.textContent = `0:${String(left).padStart(2, '0')}`; }, 250);
  const finish = () => { clearInterval(tick); micBtn.setAttribute('aria-pressed', 'false'); micBtn.setAttribute('aria-label', 'Start voice input'); closeOverlay(); listening = null; micBtn.focus(); };
  listening = S.listen({
    lang: prefs.recognitionLang,
    onInterim: (t) => { cap.textContent = t; },
    onFinal: (t) => { finish(); earcon('closed'); run(t, 'voice'); },
    onEnd: (why) => { if (why !== 'sent') { finish(); if (why === 'canceled') earcon('canceled'); else toast("I didn't catch that. Try again, or type it."); } },
    onError: (code) => { finish(); toast(code === 'not-allowed' ? 'Microphone permission was denied. You can type, or allow the mic in your browser settings.' : (code === 'network' ? 'Voice needs a connection in this browser. Type instead.' : 'Voice input stopped. Type instead, or try again.')); },
  });
  const sheet = $('#lsheet');
  sheet.querySelectorAll('[data-act="send"]').forEach((b) => b.addEventListener('click', () => listening?.stop(true)));
  sheet.querySelector('[data-act="cancel"]').addEventListener('click', () => listening?.cancel());
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); listening?.cancel(); } trapTab(e, sheet); });
  sheet.querySelector('.bigmic').focus();
}

// ---------- help sheet ----------
function openHelp() {
  const ov = $('#overlay');
  ov.innerHTML = `<div class="scrim" data-scrim><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="hp-t"><div class="grab" aria-hidden="true"></div>
    <h2 id="hp-t">What you can say or type</h2>
    <div class="chips" style="flex-wrap:wrap">${EXAMPLES.map(([l]) => `<button class="chip" type="button" data-try="${esc(l.replace(/ \/ .*/, ''))}">${esc(l)}</button>`).join('')}</div>
    <p class="small muted">Plan changes always ask first, and you can undo a removal. Keyboard: <span class="kbd">Enter</span> send or confirm, <span class="kbd">Esc</span> cancel.</p>
    <button class="btn" type="button" data-act="close">Close</button></div></div>`;
  const sheet = ov.querySelector('.sheet');
  ov.querySelector('[data-act="close"]').addEventListener('click', () => { closeOverlay(); cmdEl.focus(); });
  ov.querySelectorAll('[data-try]').forEach((b) => b.addEventListener('click', () => { closeOverlay(); cmdEl.value = b.dataset.try; updateCmdClear(); cmdEl.focus(); }));
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeOverlay(); cmdEl.focus(); } trapTab(e, sheet); });
  ov.querySelector('[data-try]').focus();
}

// ---------- views ----------
const ICO_PAUSE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.5" height="14" rx="1"/><rect x="13.5" y="5" width="4.5" height="14" rx="1"/></svg>';
// row actions: a save tag (outline = not saved, filled = in My plan) and a light play triangle, no box around them
const ICO_SAVE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>';
const ICO_SAVED = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>';
const ICO_PLAY_LINE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5z"/></svg>';
const ICO_PLAY = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5z"/></svg>';

function planIconButton(s, inPlan) {
  const label = `${inPlan ? 'Remove from My schedule' : 'Save to My schedule'}: ${s.title}`;
  return `<button class="iconbtn plan-btn" type="button" data-act="toggle-plan" data-id="${esc(s.id)}" aria-pressed="${inPlan}" aria-label="${esc(label)}"><span class="iconbtn-plus">${ICO_SAVE}</span><span class="iconbtn-check">${ICO_SAVED}</span></button>`;
}

function listenIconButton({ act, id = '', title = '', text = '', extraClass = '', labeled = false, speaker = false } = {}) {
  const aria = title ? `Listen: ${title}` : 'Listen';
  const dataId = id ? ` data-id="${esc(id)}"` : '';
  const dataText = text ? ` data-text="${esc(text)}"` : '';
  const cls = `iconbtn listen-btn${extraClass ? ` ${extraClass}` : ''}`;
  return `<button class="${cls}" type="button" data-act="${esc(act)}"${dataId}${dataText} data-listen-ui="idle" aria-label="${esc(aria)}"><span class="iconbtn-speaker">${labeled || speaker ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>' : ICO_PLAY_LINE}${labeled ? '<span>Listen</span>' : ''}</span><span class="iconbtn-pause">${ICO_PAUSE}${labeled ? '<span>Pause</span>' : ''}</span><span class="iconbtn-play">${ICO_PLAY}${labeled ? '<span>Resume</span>' : ''}</span></button>`;
}

function isListenIconBtn(btn) {
  return !!(btn && (btn.classList.contains('listen-btn') || btn.hasAttribute('data-listen-ui')));
}

function listenTitleFromAria(btn) {
  return (btn.getAttribute('aria-label') || '').replace(/^(Listen|Pause|Resume)( reading)?(:\s*)?/, '').trim();
}

function setListenIconState(btn, mode) {
  btn.dataset.listenUi = mode;
  const title = listenTitleFromAria(btn);
  const suffix = title ? `: ${title}` : '';
  if (mode === 'idle') {
    btn.setAttribute('aria-label', title ? `Listen: ${title}` : 'Listen');
    btn.removeAttribute('aria-pressed');
  } else if (mode === 'paused') {
    btn.setAttribute('aria-label', `Resume${suffix}`);
    btn.setAttribute('aria-pressed', 'true');
  } else {
    btn.setAttribute('aria-label', `Pause${suffix}`);
    btn.setAttribute('aria-pressed', 'true');
  }
}

function matchContextHtml(matched, query) {
  if (!matched) return '';
  const i = matched.indexOf(': ');
  if (i > 0) return `<span class="why match-context"><strong>${esc(matched.slice(0, i))}:</strong> ${highlightQuery(matched.slice(i + 2), query)}</span>`;
  return `<span class="why match-context">${highlightQuery(matched, query)}</span>`;
}

/** inSlot: the list's slot heading already shows the day and start time, so the card shows only when it ends. */
function sessionRow(s, { matched = '', query = '', inSlot = false } = {}) {
  const inPlan = store.inPlan(s.id);
  const ov = inPlan ? [] : P.overlapsWith(M, store.planIds(), s);
  const clash = inPlan && state.clash.has(s.id);
  const color = typeColor(M, s.type);
  const isVideo = s.end === s.start;
  const endHtml = `${esc(s.end)}${s.endsNextDay ? '<span class="sr-only"> next day</span>+1' : ''}`;
  const showType = String(s.type || '').trim().toLowerCase() !== String(s.title || '').trim().toLowerCase();
  const chairs = (s.chairs || []).filter(Boolean);
  return `<article class="card sess sess-row" data-sid="${esc(s.id)}" aria-labelledby="t-${esc(s.id)}" style="--session-color:${esc(color)}">
    <span class="session-color" aria-hidden="true"></span>
    <div class="body">
      ${inSlot ? '' : `<p class="sess-time">${esc(s.start)}<small>${isVideo ? 'video' : endHtml}</small></p>`}
      <a class="title" id="t-${esc(s.id)}" href="#/session/${esc(s.id)}">${highlightQuery(s.title, query)}</a>
      ${chairs.length ? `<p class="organizers"><span class="org-k">Chairs</span> ${highlightQuery(chairs.join(', '), query)}</p>` : ''}
      ${matchContextHtml(matched, query)}
      ${P.sessionStatus(s).length ? `<div class="row">${statusBadges(s)}</div>` : ''}
      ${ov.length || clash ? `<div class="row">${ov.length ? `<span class="badge warn" title="${esc(ov.map((x) => x.title).join(', '))}">Overlaps My schedule</span>` : ''}${clash ? '<span class="badge warn">Overlap</span>' : ''}</div>` : ''}
      <div class="sess-meta-row">
        <span class="session-meta">
          ${inSlot ? `<span class="sess-until">${isVideo ? 'Video' : `Until ${endHtml}`}</span>` : ''}
          ${showType ? `<span class="typechip"><span class="chip-dot" style="background:${esc(color)}" aria-hidden="true"></span>${highlightQuery(s.type, query)}</span>` : ''}
          ${locationControlHtml(s.room, { empty: 'Room TBA' })}
          ${s.itemIds.length ? `<span>${s.itemIds.length} ${s.itemIds.length === 1 ? 'item' : 'items'}</span>` : ''}
        </span>
        <div class="sess-actions">
          ${planIconButton(s, inPlan)}
          ${listenIconButton({ act: 'listen-session', id: s.id, title: s.title })}
        </div>
      </div>
    </div></article>`;
}

/**
 * Port of ConTour showRoom: switch to the room's floor, open the map, highlight/pin it.
 * Returns false when the official plan has no coordinates (never guesses a pin).
 */
function showRoomOnMap(room) {
  const name = String(room || '').trim();
  if (!name || !roomIsOnVenueMap(name)) return false;
  const fl = floorForRoom(name, M.floors);
  state.sched.filtersOpen = true;
  state.sched.highlightRoom = name;
  if (fl) state.sched.mapFloor = fl.id;
  state.sched.seg = 'programme';
  state.sched.scrollToMap = true;
  if ((location.hash || '') !== '#/schedule' && !/^#\/schedule\b/.test(location.hash || '')) navigate('#/schedule');
  else render(false);
  return true;
}

function scheduleFiltersHtml(st) {
  if (!st.filtersOpen) return '<div id="sched-filters" hidden></div>';
  const floors = M.floors || [];
  const mapFloorId = st.mapFloor || floors[0]?.id || '';
  return `<div id="sched-filters" class="sched-filters">
    <div class="sched-filters-head">
      <h2 class="filter-h" id="filters-h">Map</h2>
      <button type="button" class="btn sm" id="filters-done" data-act="toggle-filters">Done</button>
    </div>
    ${venueMapHtml({ floors, mapFloorId, highlightRoom: st.highlightRoom || '', floorMapAlt })}
  </div>`;
}

function viewToday() {
  return museumShellHtml();
}


function viewCommunity() {
  return communityShellHtml();
}

function groupSearchPapers(papers) {
  const isAward = papers.length && papers.every((r) => r.why && !['title', 'author', 'organization', 'abstract'].includes(r.why));
  const groups = new Map();
  const order = [];
  for (const r of papers) {
    let label;
    if (isAward) label = r.why;
    else {
      const slot = r.slots.find((x) => M.session(x.sessionId)) || r.slots[0];
      const sess = slot && M.session(slot.sessionId);
      label = sess ? `${M.days[sess.day] ? M.days[sess.day].label : ''} · ${slot.start || sess.start}`.trim() : 'Time TBA';
    }
    if (!groups.has(label)) { groups.set(label, []); order.push(label); }
    groups.get(label).push(r);
  }
  return { isAward, groups: order.map((label) => ({ label, items: groups.get(label) })) };
}

function searchPapersHtml(papers, shown, q, ctx) {
  if (!shown.length) return '';
  const { isAward, groups } = groupSearchPapers(shown);
  const head = `<h2 class="small-h">${papers.length} ${papers.length === 1 ? 'paper' : 'papers'}${papers.length > shown.length ? ` <span class="small muted">(first ${shown.length})</span>` : ''}</h2>`;
  const body = groups.map((g) => {
    const title = isAward
      ? `<p class="slot group-title award-group-title">${esc(g.label)} · ${g.items.length}</p>`
      : `<p class="slot group-title">${esc(g.label)}</p>`;
    const cards = g.items.map((r) => searchPaperCardHtml(M, r.item, ctx, { query: q, why: r.why })).join('');
    return title + cards;
  }).join('');
  const more = papers.length > shown.length ? `<button class="btn" type="button" data-act="more-papers">Show more papers (${papers.length - shown.length} left)</button>` : '';
  return head + body + more;
}

function searchEmptyHtml(st, { papers, sessions }) {
  if (papers.length || sessions.length) return '';
  const q = (st.q || '').trim();
  if (!q) return '<p class="empty">No sessions match those filters.</p>';
  if (st.day != null) {
    const elsewhere = P.searchSessions(M, { q: st.q, type: '' }).length;
    if (elsewhere) return `<p class="empty">No matches for “${esc(q)}” on this day. ${elsewhere} on other days: clear the day filter to see ${elsewhere === 1 ? 'it' : 'them'}.</p>`;
  }
  return `<p class="empty">No sessions match “${esc(q)}”.</p>`;
}

/** Old sub-views that are now the My schedule tab. */
const MINE_SEGS = new Set(['mine', 'plan', 'saved-schedules', 'reading-list']);

function viewSchedule(arg = '') {
  const st = state.sched;
  // The hash picks the tab (#/schedule or #/schedule/mine) so Back and links work; Reminders and Notes stay sub-views.
  if (arg === 'mine') st.seg = 'mine';
  else if (MINE_SEGS.has(st.seg)) st.seg = 'programme';
  clearRetiredScheduleFilters(st);
  state.clash = P.planConflicts(M, store.planIds());
  // No "All days" cell any more: browsing shows one day (today by default). A search with no day picked (a voice
  // search, or Clear) still covers every day, so the strip then shows no day pressed.
  const searching = !!(st.q || '').trim();
  const browseDay = st.day ?? clockNow().day;
  const viewDay = searching ? st.day : browseDay;
  const activeN = searching ? 1 : 0;
  let body = '';
  let summary = '';
  if (st.seg === 'programme') {
    const allRaw = P.searchSessions(M, { q: st.q, day: viewDay, type: '' });
    const all = allRaw;
    const inViewSlot = (sid) => {
      const x = M.session(sid);
      if (!x) return false;
      if (viewDay != null && x.day !== viewDay) return false;
      return true;
    };
    const papers = st.q && st.q.trim().length >= 3 ? P.searchPapers(M, st.q, { limit: 50 }).filter((r) => r.slots.some((x) => inViewSlot(x.sessionId))) : [];
    const shownPapers = papers.slice(0, st.papers || 5);
    const shownKeys = new Set(shownPapers.map((r) => M.paperKey(r.item)));
    const res = all.filter((r) => !r.matchedItems.length || !r.matched || r.matchedItems.some((id) => !shownKeys.has(M.paperKey(M.item(id)))));
    let meaningHtml = '';
    const qq = (st.q || '').trim();
    if (qq.length >= 3 && store.prefs().semantic && !/^[\p{L}' .-]+, ?[\p{L}' .-]+$/u.test(qq)) {
      const add = meaningFor(st, { papers, sessions: all });
      if (add === null) meaningHtml = '<p class="small muted" role="status">Looking for related papers by meaning…</p>';
      else {
        const ps = add.papers.filter((r) => r.slots.some((x) => inViewSlot(x.sessionId)));
        const ss = add.sessions.filter((r) => inViewSlot(r.session.id));
        if (ps.length || ss.length) {
          meaningHtml = `<section aria-labelledby="mean-h"><h2 class="small-h" id="mean-h">Related by meaning</h2><p class="small muted">Found on this phone by meaning, not by the exact words.</p>
            ${ps.map((r) => searchPaperCardHtml(M, r.item, { planHas: (id) => store.inPlan(id), isSaved: (id) => store.isSaved(id), isScheduleSaved: (sessionId, paperId) => !!(sessionId && savedSessions.hasSession(sessionId)) || !!(paperId && savedSessions.hasPaper(paperId)) }, { query: st.q, why: 'Related by meaning' })).join('')}
            ${ss.map((r) => sessionRow(r.session, { matched: 'Related by meaning', query: st.q })).join('')}</section>`;
        }
      }
    } else if (cfg.semanticAvailable && qq.length >= 4 && !store.prefs().semantic && shownPapers.length + res.length < 3) {
      meaningHtml = `<section class="card" aria-labelledby="mean-off-h"><h2 class="small-h" id="mean-off-h">Few results for these exact words</h2>
        <p class="small">Search by meaning finds papers about the same idea in other words. It runs on this phone after a one-time download of about ${DOWNLOAD_MB} MB.</p>
        <button class="btn sm primary" type="button" data-act="meaning-on">Search by meaning too</button></section>`;
    }
    const people = st.q && st.q.length >= 3 ? P.findPeople(M, st.q, { limit: 4 }) : [];
    let lastSlot = '';
    // Browsing (no search): a time rail, one row per start time. Searching keeps the ranked list with match context.
    const browsing = !(st.q || '').trim();
    const slotCount = browsing ? timelineSlots(res.map((r) => r.session)).length : 0;
    const timelineHtml = browsing ? sessionTimelineHtml(res.map((r) => r.session), {
      isSaved: (id) => store.inPlan(id), action: (s, on) => planIconButton(s, on), color: (s) => typeColor(M, s.type),
      clock: clockNow(), open: st.openSlots || new Set(), slotLimit: st.limit, dayLabel: viewDay == null ? (d) => M.days[d].label : null,
    }) : '';
    const moreLeft = browsing ? Math.max(0, slotCount - st.limit) : Math.max(0, res.length - st.limit);
    // The count only helps while searching; with no query it just restates the list.
    summary = !(st.q || '').trim() ? '' : `<p class="list-summary" id="list-summary" aria-live="polite">${res.length} matching ${res.length === 1 ? 'session' : 'sessions'}${st.q ? ` for “${esc(st.q)}”` : ''}${all.length > res.length ? ` (${all.length - res.length} more only through the papers above)` : ''}</p>`;
    body = `${people.length ? `<section class="card" aria-labelledby="ppl-h"><h2 id="ppl-h">People</h2><ul class="plain">${people.map((p) => `<li><a href="#/person/${esc(p.id)}">${esc(p.name)}</a> <span class="small muted">${esc(p.affiliation)} · ${M.workByPerson.get(p.id).length} items</span></li>`).join('')}</ul></section>` : ''}
    ${searchPapersHtml(papers, shownPapers, st.q, { planHas: (id) => store.inPlan(id), isSaved: (id) => store.isSaved(id), isScheduleSaved: (sessionId, paperId) => !!(sessionId && savedSessions.hasSession(sessionId)) || !!(paperId && savedSessions.hasPaper(paperId)) })}
    ${meaningHtml}
    ${browsing ? timelineHtml : res.slice(0, st.limit).map((r) => { const slot = `${M.days[r.session.day].label} · ${r.session.start}`; const h = slot !== lastSlot ? `<p class="slot">${esc(slot)}</p>` : ''; lastSlot = slot; return h + sessionRow(r.session, { matched: r.matched, query: st.q, inSlot: true }); }).join('')}
    ${moreLeft ? `<button class="btn" type="button" data-act="more">Show more (${moreLeft} left)</button>` : ''}
    ${searchEmptyHtml(st, { papers: shownPapers, sessions: res })}`;
  } else if (st.seg === 'mine') {
    const list = savedSessions.list();
    const listen = (e, sess) => (sess
      ? listenIconButton({ act: 'listen-session', id: sess.id, title: e.title })
      : listenIconButton({ act: 'speak', text: e.title, title: e.title }));
    const opts = { day: st.day, reminderIds: rememberedIds(), lead: leadMinutesOf(store.prefs()), numbers: reminderNumbering().numbers, listen, savedIcon: ICO_SAVED };
    // A calendar grid (Outlook), drawn over the programme's hours even when empty; overlaps sit side by side.
    // All (default): one equal column per day, a day header opens that day. Day: the day strip and that day alone.
    // Items with no time yet keep the list below it.
    const { timed, untimed } = gridItems(M, list, { color: (s) => typeColor(M, s.type) });
    const progMins = M.sessions.filter((s) => !s.endsNextDay && s.startMin >= 0);
    const range = progMins.length ? { from: Math.min(...progMins.map((s) => s.startMin)), to: Math.max(...progMins.map((s) => s.endMin)) } : undefined;
    const days = M.days.map((d) => ({ index: d.index, ...dayParts(d) }));
    const dayView = st.mineView === 'day';
    const gridHtml = dayView
      ? weekGridHtml(timed.filter((x) => x.day === browseDay), { days: days.filter((d) => d.index === browseDay), range, clock: clockNow(), header: false })
      : weekGridHtml(timed, { days, range, clock: clockNow(), savedCount: (d) => list.filter((e) => entryDay(M, e) === d).length });
    const strip = dayView ? dayRowHtml(M.days, browseDay, { savedDays: new Set(list.map((e) => entryDay(M, e)).filter((d) => d != null)), all: false }) : '';
    const grid = `${strip}<div class="sched-grid" id="schedule-grid">${gridHtml}</div>`;
    const rest = untimed.length ? savedSchedulesHtml(M, untimed, { ...opts, day: null }) : (list.length ? '' : savedSchedulesHtml(M, list, { ...opts, day: null }));
    body = grid + rest + papersToReadHtml(M, list, { listen, savedIcon: ICO_SAVED });
  } else if (st.seg === 'reminders') {
    const list = currentReminders();
    const numbered = reminderNumbering(list);
    summary = `<p class="list-summary" id="list-summary" aria-live="polite">${numbered.active} upcoming reminder${numbered.active === 1 ? '' : 's'}</p>`;
    body = `<section class="card" aria-labelledby="my-reminders-h" id="my-reminders">
      <h2 id="my-reminders-h">My reminders</h2>
      ${pushRuntime().needsHomeScreen ? iosHomeScreenHintHtml() : ''}
      ${myRemindersListHtml(list, { model: M, timeZone: M.conference.timeZone, days: M.days, numbers: numbered.numbers })}
    </section>`;
  } else {
    const list = store.saved();
    body = `${notesSectionHtml()}
    <h2>Saved items</h2>
    ${list.length ? list.map((x) => `<article class="card"><div class="row between"><a class="title" href="${x.href ? esc(x.href) : (x.kind === 'reply' ? '#/guide' : `#/${x.kind === 'item' ? 'item' : 'session'}/${esc(x.id)}`)}"><b>${esc(x.title)}</b></a><span class="badge type">${esc(x.kind === 'item' ? 'paper' : x.kind)}</span></div>${x.note ? `<p class="small">${x.kind === 'questions' ? '' : 'Note: '}${esc(x.note)}</p>` : ''}<div class="row"><button class="btn sm ghost" type="button" data-act="unsave" data-id="${esc(x.id)}">Remove</button></div></article>`).join('') : '<p class="empty">Nothing saved. Use ⚑ Save on a paper or session, or say “bookmark …”.</p>'}
    <h2>Recent Guide answers</h2>
    ${store.history().slice(-5).reverse().map((t) => `<div class="card small"><b>${t.mode === 'voice' ? '🎙' : '⌨'} ${esc(t.q)}</b><span class="muted">${esc(t.a.slice(0, 200))}</span></div>`).join('') || '<p class="muted small">None yet.</p>'}`;
  }
  const savedBtns = `<div class="row"><button class="btn sm" type="button" data-run="read my bookmarks">▶ Read saved</button><button class="btn sm" type="button" data-act="export-saved" ${store.saved().length ? '' : 'disabled'}>⤓ Export</button><button class="btn sm danger" type="button" data-act="clear-saved" ${store.saved().length ? '' : 'disabled'}>Clear</button></div>`;
  const reminderCount = currentReminders().length;
  const mine = st.seg === 'mine';
  const subView = st.seg === 'saved' || st.seg === 'reminders';
  const savedCount = store.planIds().length + savedSessions.list().filter((e) => !e.sessionId || !M.session(e.sessionId)).length;
  const tabs = `<nav class="sched-tabs" aria-label="Sessions view">
      <a href="#/schedule" class="sched-tab" data-act="back-sessions"${!mine && !subView ? ' aria-current="page"' : ''}>All sessions</a>
      <a href="#/schedule/mine" class="sched-tab"${mine ? ' aria-current="page"' : ''}>My schedule${savedCount ? ` <span class="sched-tab-count">${savedCount}</span>` : ''}</a>
    </nav>`;
  const dayView = st.mineView === 'day';
  const viewToggle = `<div class="mine-view" role="group" aria-label="Calendar view">
      <button type="button" data-act="mine-view" data-view="day" aria-pressed="${dayView}">Day</button>
      <button type="button" data-act="mine-view" data-view="all" aria-pressed="${!dayView}">All</button>
    </div>`;
  const mineHead = mine ? `<div class="mine-head">${viewToggle}
      ${savedSessions.list().length ? `<details class="mine-more">
        <summary class="iconbtn" aria-label="More actions for My schedule"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></summary>
        <div class="mine-menu">
          <button class="btn ghost" type="button" data-run="my plan">Read my schedule aloud</button>
          <button class="btn ghost" type="button" data-act="export-ics" ${store.planIds().length ? '' : 'disabled'}>Export to calendar</button>
          <button class="btn ghost" type="button" data-run="plan my chi">Plan my CHI</button>
          ${store.canUndo() ? '<button class="btn ghost" type="button" data-act="undo">Undo last change</button>' : ''}
        </div>
      </details>` : ''}
    </div>` : '';
  const listHead = subView
    ? `<div class="sched-list-head"><button type="button" class="btn sm ghost" data-act="back-sessions">Back to sessions</button><h2 class="small-h" id="list-h">${st.seg === 'reminders' ? `My reminders · ${reminderCount}` : 'Saved'}</h2></div>`
    : (!mine && summary ? `<div class="sched-summary">${summary}</div>` : '');
  const savedDays = new Set(savedSessions.list().map((e) => entryDay(M, e)).filter((d) => d != null));
  return `<div class="sched-head">
    <h1>Sessions</h1>
    <div class="sched-head-actions">
      <button type="button" id="filters-btn" class="iconbtn map-btn" data-act="toggle-filters" aria-expanded="${!!st.filtersOpen}" aria-controls="sched-filters" aria-label="Venue map">${MAP_PIN_SVG}</button>
      ${activeN && !mine ? '<button type="button" class="btn sm ghost" data-act="clear-filters" aria-label="Clear all filters">Clear</button>' : ''}
    </div>
  </div>
  ${tabs}
  ${!mine && !subView ? '<div id="cmd-slot" class="cmd-slot cmd-slot-search"></div>' : ''}
  ${subView || mine ? '' : dayRowHtml(M.days, viewDay, { savedDays, all: false })}
  ${scheduleFiltersHtml(st)}
  ${listHead}
  ${mineHead}
  ${st.seg === 'saved' ? savedBtns : ''}
  ${body}`;
}

function meaningStatusText() {
  const m = meaningState();
  if (!store.prefs().semantic) return '';
  if (m.status === 'loading') return `Downloading… ${Math.round(m.progress * 100)}%`;
  if (m.status === 'ready') return 'Ready on this phone.';
  if (m.status === 'failed') return 'Could not download. Word search still works.';
  return 'Downloads once, on this phone.';
}
let askExampleVecs = null;
let askRetry = '';
onMeaning(() => {
  const el = document.getElementById('sm-status'); if (el) el.textContent = meaningStatusText();
  if (meaningState().status === 'ready' && !askExampleVecs) {
    Promise.all(INTENT_EXAMPLES.map((ex) => embedQuery(ex.text))).then((vecs) => {
      if (vecs.every(Boolean)) askExampleVecs = vecs;
    }).catch(() => {});
  }
  if (meaningState().status === 'ready' && askRetry) {
    const q = askRetry; askRetry = '';
    run(q, 'text');
  }
});

/** Start (once per query) the meaning search for the Schedule query; re-render when it lands. */
function meaningFor(st, keyword) {
  const key = `${M.edition.id}|${st.q.trim().toLowerCase()}`;
  if (state.meaning.key === key) return state.meaning.result || { papers: [], sessions: [] };
  if (state.meaning.pending !== key) {
    state.meaning.pending = key;
    searchByMeaning(M, st.q, keyword, { papers: 10, sessions: 4 }).then((r) => {
      if (state.meaning.pending !== key) return;
      state.meaning = { key, result: r, pending: '' };
      if (currentTab() === 'schedule' && state.sched.seg === 'programme' && `${M.edition.id}|${state.sched.q.trim().toLowerCase()}` === key) render(false);
    });
  }
  return null; // pending
}

/** What a spoken/typed title points at: { session } or { paper } (UIST search, then the spoken-fragment match). */
function findTarget(title) {
  const t = stripCommand(title).rest || title;
  const sess = P.searchSessions(M, { q: t }).filter((h) => !h.matched);
  const papers = P.searchPapers(M, t, { limit: 1 });
  if (sess.length && (!papers.length || papers[0].why !== 'title' || P.fold(sess[0].session.title) === P.fold(t))) return { session: sess[0].session };
  if (papers.length) return { paper: papers[0].item };
  const best = P.bestSessionFor(M, t);
  return best ? { session: best.session } : {};
}

// ---------- spicy questions (UIST 2026 Coffee template questions, core/spicy.js) ----------
function spicyQuestions(it) { return Q.questionsFor(globalThis.PapersClawCoffeeSnap, it, { level: state.spicy.level, round: state.spicy.rounds[it.id] || 0 }); }
/** "this" = the paper on screen, else the talk picked in the session on screen, else the last one asked about. */
function spicyTarget(target) {
  if (target && target !== 'this') {
    const its = P.searchItems(M, target, { limit: 1 });
    if (its.length) return its[0];
    const best = P.bestSessionFor(M, target);
    return best ? Q.askableItems(M, best.session)[0] || null : null;
  }
  const [, name, arg] = (location.hash || '').split('/');
  const id = decodeURIComponent(arg || '');
  if (name === 'item') return M.item(id);
  if (name === 'session') { const its = Q.askableItems(M, M.session(id)); return its.find((x) => x.id === state.spicy.pick[id]) || its[0] || null; }
  return M.item(state.spicy.last);
}
function spicyCard(its, sessionId = '') {
  if (!its.length) return '';
  const it = its.find((x) => x.id === state.spicy.pick[sessionId]) || its[0];
  const Snap = globalThis.PapersClawCoffeeSnap;
  if (!Snap) loadQuestionBank().then(() => { if (main.querySelector('#sq-list[data-loading]')) render(false); }).catch(() => {});
  const lvl = state.spicy.level;
  const qs = Snap ? spicyQuestions(it) : [];
  return `<section class="card spicy" aria-labelledby="sq-h"><h2 id="sq-h">Spicy questions</h2>
    <p class="small muted">Questions you could ask the authors${its.length > 1 ? '' : ` of this ${esc((it.type || 'paper').toLowerCase().replace(/s$/, ''))}`}.</p>
    ${its.length > 1 ? `<div class="setrow"><label for="sq-item"><b>Talk</b></label><select class="input" id="sq-item" data-spicy-pick="${esc(sessionId)}">${its.map((x) => `<option value="${esc(x.id)}" ${x.id === it.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></div>` : ''}
    <div class="seg spice" role="group" aria-label="How spicy?">${Q.LEVEL_UI.map((l, i) => `<button type="button" data-act="spicy-level" data-l="${i}" aria-pressed="${lvl === i}" aria-label="${esc(Q.levelSpoken(i))}"><span>${l.label}</span></button>`).join('')}</div>
    <ol class="caption spicy-q" id="sq-list" ${Snap ? '' : 'data-loading'}>${Snap ? qs.map((q, i) => `<li data-s="${i + 1}"><span class="badge type">${esc(q.label)}</span> ${esc(q.text)}</li>`).join('') : '<li>Loading questions…</li>'}</ol>
    <p class="small muted">Made on this phone from the title and keywords with the PapersClaw UIST 2026 question templates (no AI service). Check they fit before you ask.</p>
    <div class="row paper-tools" role="group" aria-label="Question actions">
      ${listenIconButton({ act: 'spicy-listen', id: it.id, title: `Questions for ${it.title}` })}
      <button class="sd-icon-btn" type="button" data-act="spicy-new" data-id="${esc(it.id)}" aria-label="New questions">${sdIcon('refresh', 19)}</button>
      <button class="sd-icon-btn" type="button" data-act="spicy-save" data-id="${esc(it.id)}" aria-label="Save questions" aria-pressed="${store.isSaved(`questions-${it.id}`)}">${sdIcon('bookmark', 19)}</button>
    </div></section>`;
}

function paperSummaryHtml(it, sentences) {
  return `<section class="card paper-summary" aria-labelledby="sp-h">
    <h2 id="sp-h">Spoken summary</h2>
    <div class="caption" id="player-cap">${sentences.map((sentence, i) => `<span data-s="${i}">${esc(sentence)}</span> `).join('')}</div>
    <div class="row paper-tools" role="group" aria-label="Summary playback">
      ${listenIconButton({ act: 'play', title: `Summary of ${it.title}` })}
      <button class="sd-icon-btn" type="button" data-act="replay" aria-label="Replay summary">${sdIcon('refresh', 18)}</button>
      <button class="sd-icon-btn" type="button" data-act="rate" data-d="-0.25" aria-label="Slower">−</button>
      <span class="small muted" id="rate-l">${store.prefs().rate}×</span>
      <button class="sd-icon-btn" type="button" data-act="rate" data-d="0.25" aria-label="Faster">+</button>
    </div></section>`;
}
const talkAuthors = (it) => `${esc(it.authors.slice(0, 3).map((a) => a.name).join(', '))}${it.authors.length > 3 ? ` +${it.authors.length - 3}` : ''}`;

// ---------- session page (MoCHI Soft Material, scoped to .sess-detail in app.css) ----------
const SD_ICONS = {
  back: '<path d="M14.5 6l-6 6 6 6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  layers: '<path d="M12 4l8 4.5-8 4.5-8-4.5z"/><path d="M4 13l8 4.5 8-4.5"/>',
  doc: '<path d="M7 3.5h7l4 4v13H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/>',
  award: '<circle cx="12" cy="9" r="5"/><path d="M9 13.5l-1.5 7L12 18l4.5 2.5-1.5-7"/>',
  forum: '<path d="M4.5 5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H9l-3.5 3v-3h-1a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M19.5 9.5V16a1 1 0 0 1-1 1h-1v3L14 17h-3"/>',
  calAdd: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5"/>',
  calOk: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4M9 15l2 2 4-4"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  refresh: '<path d="M19 12a7 7 0 1 1-2.1-5"/><path d="M19 4.5V8h-3.5"/>',
  bookmark: '<path d="M7 3.5h10a1 1 0 0 1 1 1V20l-6-3.5L6 20V4.5a1 1 0 0 1 1-1z"/>',
  warn: '<path d="M12 4.5l8.5 15h-17z"/><path d="M12 10.5v4M12 17v.2"/>',
  open: '<path d="M13.5 5H19v5.5M19 5l-8 8M10 6.5H6a1 1 0 0 0-1 1V18a1 1 0 0 0 1 1h10.5a1 1 0 0 0 1-1v-4"/>',
};
const sdIcon = (name, size = 20) => `<svg class="sd-ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SD_ICONS[name] || ''}</svg>`;
const sdMeta = (icon, text, cls = '') => `<span class="sd-meta${cls ? ` ${cls}` : ''}">${sdIcon(icon, 15)}<span>${text}</span></span>`;

function viewSession(id) {
  const s = M.session(id);
  if (!s) return `<h1>Not found</h1><p>That session is not in the ${esc(M.edition.label)} programme.</p>`;
  state.focusItem = s.id;
  const its = M.itemsOf(s);
  const inPlan = store.inPlan(s.id);
  const ov = inPlan ? [] : P.overlapsWith(M, store.planIds(), s);
  const clock = clockNow();
  const elapsed = (clock.day - s.day) * 1440 + clock.minute;
  const live = !s.cancelled && s.start !== s.end && s.startMin <= elapsed && elapsed < s.endMin;
  const range = timeRange(s).replace(' to ', '–');
  const topics = [...new Set(its.flatMap(it => it.keywords))].slice(0, 3);
  const preview = topics.length ? `Topics include ${topics.join(', ')}.` : its.length ? `Featuring “${its[0].title}”.` : '';
  const captions = P.sessionSentences(M, s);
  const talk = (it, i) => {
    return `<li class="sd-talk"><span class="sd-number" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
      <div class="sd-talk-body"><a class="sd-talk-title" href="#/item/${esc(it.id)}">${esc(it.title)}</a><p class="sd-talk-authors">${talkAuthors(it)}</p>
      ${it.award ? sdMeta('award', esc(it.award), 'sd-award') : ''}</div></li>`;
  };
  return `<div class="sess-detail">
  <a href="#/schedule" class="sd-back">${sdIcon('back', 16)}Schedule</a>
  <header class="sd-head">
    <div class="sd-type">${esc(s.type)} · ${its.length} ${its.length === 1 ? 'talk' : 'talks'}</div><h1>${esc(s.title)}</h1>
    <div class="sd-meta-row">${sdMeta('clock', `${esc(M.days[s.day].label)} · ${esc(range)}`)}${live ? `<strong class="sd-live">· ${clock.demo ? 'Demo · ' : ''}Now, ${s.endMin - elapsed} min left</strong>` : ''}</div>
    <div class="sd-meta-row sd-room">${MAP_PIN_SVG}<span>${esc([s.room, s.floor].filter(Boolean).join(' · ') || 'Room to be announced')}</span></div>
    ${statusBadges(s)}${ov.length ? `<span class="badge warn">Overlaps: ${esc(ov[0].title)}</span>` : ''}
    <div class="sd-intro">${preview ? `<span>${esc(preview)}</span> ` : ''}<details class="sd-text"><summary>More<span class="sr-only"> about this session</span></summary><div class="caption" id="player-cap">${captions.map((x, i) => `<span data-s="${i}">${esc(x)}</span> `).join('')}</div></details></div>
  </header>
  <div class="row sd-actions"><button class="btn sd-plan" type="button" data-act="toggle-plan" data-id="${esc(s.id)}" aria-pressed="${inPlan}">${sdIcon(inPlan ? 'calOk' : 'calAdd', 17)}${inPlan ? 'In My schedule' : 'Add to My schedule'}</button>
  ${listenIconButton({ act: 'play', title: s.title, speaker: true })}
  <details class="sd-more"><summary class="sd-icon-btn" aria-label="More session actions">•••</summary><div>
  ${savedSessions.hasSession(s.id) ? remindToggleHtml(s.id, s.title, { on: rememberedIds().has(s.id), lead: leadMinutesOf(store.prefs()), n: reminderNumbering().numbers.get(s.id) ?? null }) : ''}
  <button class="btn" type="button" data-act="ics-session" data-id="${esc(s.id)}">Add to Calendar (.ics)</button>
  <button class="btn" type="button" data-act="replay">Replay summary</button>
  <div class="row"><button class="btn" data-act="rate" data-d="-0.25" aria-label="Slower">−</button><span id="rate-l">${store.prefs().rate}×</span><button class="btn" data-act="rate" data-d="0.25" aria-label="Faster">+</button></div></div></details></div>
  <section class="sd-talks" aria-labelledby="talks-h"><h2 id="talks-h">Talks</h2>
  <ol class="sd-talk-list">${its.map(talk).join('')}</ol></section>
  ${s.url ? `<a class="sd-link" href="${esc(s.url)}" target="_blank" rel="noopener">Open in the official programme${sdIcon('open', 15)}</a>` : ''}
  </div>`;
}

/** Video preview: the YouTube thumbnail with a play button; pressing it plays the video inline (Privacy §5). */
function videoTile(it) {
  const yt = P.youtubeId(it.videoUrl);
  if (!yt) return '';
  return `<section class="video-preview" aria-labelledby="video-h"><h2 id="video-h" class="sr-only">Video</h2>
    <button class="video-thumb" type="button" data-act="play-video" data-id="${esc(it.id)}" aria-label="Play video: ${esc(it.title)}">
      <img src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer" width="480" height="360">
      <span class="video-play" aria-hidden="true"></span></button>
    <a class="video-link" href="https://www.youtube.com/watch?v=${yt}" target="_blank" rel="noopener noreferrer">Watch video preview on YouTube ↗</a></section>`;
}

function playVideo(btn, it) {
  const yt = it && P.youtubeId(it.videoUrl);
  if (!yt) return;
  const box = document.createElement('div');
  box.className = 'video-frame';
  const frame = document.createElement('iframe');
  frame.src = `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&rel=0`;
  frame.title = `Video: ${it.title}`;
  frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  box.append(frame);
  btn.replaceWith(box);
  frame.focus();
}

function abstractBlock(it) {
  const licence = M.source?.licence ? `<p class="small muted">${esc(M.source.licence)}</p>` : '';
  if (it.abstract) {
    return `<section class="card" aria-labelledby="abs-h"><details class="abstract" open><summary id="abs-h">Abstract</summary>
      <p id="abs-text">${esc(it.abstract)}</p>
      <div class="row"><button class="btn sm" type="button" data-act="read-abstract" data-id="${esc(it.id)}" aria-label="Read abstract: ${esc(it.title)}">▶ Read abstract</button></div>
      ${licence}</details></section>`;
  }
  if (state.abstractsStatus === 'loading' || (api && !M.abstractsReady)) {
    return `<section class="card" aria-labelledby="abs-h"><h2 id="abs-h" class="small">Abstract</h2><p class="muted" role="status">Loading the abstract…</p>${licence}</section>`;
  }
  return `<p class="small muted">No abstract is available for this item.</p>`;
}

function viewItem(id) {
  const it = M.item(id);
  if (!it) return '<h1>Not found</h1>';
  if (!M.abstractsReady) ensureAbstracts().then(() => { if ((location.hash || '').includes(`/item/${id}`)) render(false); }).catch(() => {});
  state.focusItem = it.id;
  const s = it.sessionId ? M.session(it.sessionId) : null;
  const otherSlots = P.paperSlots(M, it).filter((x) => x.session && x.item.id !== it.id);
  const saveId = paperSaveId(M, it, (k) => store.isSaved(k));
  const saved = savedSessions.hasPaper(it.id);
  return `<article class="sess-detail paper-detail">
  <a href="${s ? `#/session/${esc(s.id)}` : '#/schedule'}" class="sd-back">${sdIcon('back', 16)}${s ? 'Session' : 'Schedule'}</a>
  <header class="paper-head">
    <div class="sd-type">${esc(it.type)}${it.award ? ` · ${esc(it.award)}` : ''}</div>
    <h1>${esc(it.title)}</h1>
    ${authorList(it)}
    ${s ? `<div class="paper-when sd-meta-row">${sdMeta('clock', esc([M.days[s.day].label, it.start || s.start].filter(Boolean).join(' · ')))}
      ${locationControlHtml(s.room)}${statusBadges(s)}</div>
      ${s.title !== it.title ? `<a class="paper-session" href="#/session/${esc(s.id)}">${esc(s.title)}</a>` : ''}` : ''}
  </header>
  <div class="row sd-actions"><button class="btn sd-plan" type="button" data-act="toggle-saved-paper" data-id="${esc(it.id)}" aria-pressed="${saved}" aria-label="${saved ? 'Remove paper from My schedule' : 'Save paper to My schedule'}">${sdIcon(saved ? 'calOk' : 'calAdd', 17)}${saved ? 'In My schedule' : 'Save paper to My schedule'}</button>
    <details class="sd-more"><summary class="sd-icon-btn" aria-label="More paper actions">•••</summary><div>
    ${s ? `<button class="btn" type="button" data-act="toggle-plan" data-id="${esc(s.id)}" aria-pressed="${store.inPlan(s.id)}">${store.inPlan(s.id) ? 'Session in My schedule' : 'Add session'}</button>` : ''}
    <button class="btn" type="button" data-act="save-item" data-id="${esc(saveId)}" aria-pressed="${store.isSaved(saveId)}" aria-label="Bookmark paper">${store.isSaved(saveId) ? 'Bookmarked' : 'Bookmark paper'}</button></div></details>
  </div>
  ${abstractBlock(it)}
  ${it.keywords.length ? `<p class="paper-keywords"><b>Keywords</b> · ${esc(it.keywords.join(', '))}</p>` : ''}
  ${it.doi || s?.url ? `<div class="paper-links">${it.doi ? `<a href="${esc(it.doi)}" target="_blank" rel="noopener">Read in ACM Digital Library ${sdIcon('open', 14)}</a>` : ''}${s?.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">Official programme ${sdIcon('open', 14)}</a>` : ''}</div>` : ''}
  ${otherSlots.length ? `<section class="card" aria-labelledby="slots-h"><h2 id="slots-h">Also presented</h2><ul class="slots">${otherSlots.map(({ item: x, session: o }) => `<li class="slotrow${o.cancelled ? ' off' : ''}"><div class="slotinfo"><b>${esc(M.days[o.day].label)} ${esc(x.start || o.start)}</b> · ${locationControlHtml(o.room)}<br><a class="small" href="#/item/${esc(x.id)}">${esc(o.title)}</a>${P.sessionStatus(o).length ? `<div class="row">${statusBadges(o)}</div>` : ''}</div><button class="btn sm" type="button" data-act="toggle-plan" data-id="${esc(o.id)}" aria-pressed="${store.inPlan(o.id)}" aria-label="${store.inPlan(o.id) ? 'In My plan. Remove' : 'Add session'}: ${esc(M.days[o.day].label)} ${esc(x.start || o.start)}, ${esc(o.title)}">${store.inPlan(o.id) ? '★ In My schedule' : '☆ Add session'}</button></li>`).join('')}</ul></section>` : ''}
  ${videoTile(it)}
  ${paperSummaryHtml(it, P.summarySentences(M, it))}
  ${spicyCard([it])}
  </article>`;
}

function authorList(it) {
  if (!it.authors.length) return '';
  const link = (a) => `<a href="#/person/${esc(a.personId)}">${esc(a.name)}</a>`;
  const visible = it.authors.slice(0, 10);
  const hasDetails = visible.length < it.authors.length || it.authors.some(a => a.affiliation);
  return `<p class="authors">${visible.map(link).join(', ')}${visible.length < it.authors.length ? ` +${it.authors.length - visible.length}` : ''}</p>
    ${hasDetails ? `<details class="paper-authors"><summary>Author details</summary><ul>${it.authors.map(a => `<li>${link(a)}${a.affiliation ? ` · ${esc(a.affiliation)}` : ''}</li>`).join('')}</ul></details>` : ''}`;
}

function viewPerson(id) {
  const p = M.people.find((x) => x.id === id);
  if (!p) return '<h1>Not found</h1>';
  const w = P.workOf(M, p.id);
  const personSaved = savedSessions.hasMeetup(p);
  return `<a href="#/schedule" class="small">‹ Schedule</a><h1>${esc(p.name)}</h1>${p.affiliation ? `<p class="muted">${esc(p.affiliation)}</p>` : ''}
  <p>${w.items.length} ${w.items.length === 1 ? 'item' : 'items'} in the ${esc(M.edition.label)} programme.</p>
  <div class="row"><button class="btn" type="button" data-act="toggle-saved-person" data-id="${esc(p.id)}" aria-pressed="${personSaved}" aria-label="${personSaved ? `Saved researcher: ${esc(p.name)}. Tap to remove` : `Save researcher: ${esc(p.name)}`}">${personSaved ? 'Saved researcher' : 'Save researcher'}</button></div>
  ${w.items.map((it) => { const s = it.sessionId && M.session(it.sessionId); return `<article class="card"><a class="title" href="#/item/${esc(it.id)}"><b>${esc(it.title)}</b></a>${s ? `<p class="small muted">${esc(s.title)} · ${esc(M.days[s.day].label)} ${esc(it.start || s.start)}</p>${locationControlHtml(s.room)}<div class="row"><button class="btn sm" type="button" data-act="toggle-plan" data-id="${esc(s.id)}" aria-pressed="${store.inPlan(s.id)}">${store.inPlan(s.id) ? '★ In My schedule' : '☆ Add session'}</button></div>` : ''}</article>`; }).join('')}`;
}

function askSourceCardHtml(src) {
  if (!src) return '';
  const label = src.label ? `<p class="src-label">${esc(src.label)}</p>` : '';
  if (src.kind === 'item') {
    const it = M.item(src.id);
    if (it) {
      return `<div class="ask-source">${label}${paperCardHtml(M, it, { planHas: (id) => store.inPlan(id), isSaved: (id) => store.isSaved(id), isScheduleSaved: (sessionId, paperId) => !!(sessionId && savedSessions.hasSession(sessionId)) || !!(paperId && savedSessions.hasPaper(paperId)) })}
        <div class="row"><button class="btn sm" type="button" data-act="toggle-saved-paper" data-id="${esc(it.id)}">${savedSessions.hasPaper(it.id) ? 'Saved to schedule' : 'Save to schedule'}</button>${it.sessionId ? `<button class="btn sm ghost" type="button" data-act="find-path" data-sid="${esc(it.sessionId)}" data-name="${esc((it.authors[0] && it.authors[0].name) || '')}">Find path</button>` : ''}</div></div>`;
    }
  }
  if (src.kind === 'session') {
    const s = M.session(src.id);
    if (s) {
      const saved = savedSessions.hasSession(s.id);
      return `<article class="card ask-source">${label}<a class="title" href="#/session/${esc(s.id)}"><b>${esc(s.title)}</b></a><p class="small muted">${esc(src.sub || '')}</p>
        <div class="row"><button class="btn sm" type="button" data-act="toggle-saved-session" data-id="${esc(s.id)}" aria-pressed="${saved}">${saved ? 'Saved to schedule' : 'Save to schedule'}</button>
        <button class="btn sm ghost" type="button" data-act="find-path" data-sid="${esc(s.id)}">Find path</button></div></article>`;
    }
  }
  if (src.kind === 'person') {
    return `<article class="card ask-source">${label}<a class="title" href="#/person/${esc(src.id)}"><b>${esc(src.title)}</b></a><p class="small muted">${esc(src.sub || '')}</p>
      <div class="row"><button class="btn sm ghost" type="button" data-act="find-path" data-name="${esc(src.title)}">Find path</button></div></article>`;
  }
  if (src.kind === 'presence') {
    return `<article class="card ask-source">${label}<p><b>${esc(src.title)}</b></p><p class="small muted">${esc(src.sub || 'Signed in to MoCHI')}</p></article>`;
  }
  return `<article class="card ask-source">${label}<p><b>${esc(src.title || '')}</b></p><p class="small muted">${esc(src.sub || '')}</p></article>`;
}

function viewGuide() {
  const turns = state.turns;
  // Entries are grouped under "Tue · Day 2 · Morning" headings (claudedesign Notebook, saved state).
  let section = '';
  const sectionHead = (t) => {
    const s = t.entry && t.entry.at ? notebookSection(t.entry.at, M.days) : '';
    if (!s || s === section) return '';
    section = s;
    return `<h2 class="nb-section">${esc(s)}</h2>`;
  };
  const logHtml = ((turns.length ? turns.map((t, ti) => {
    if (t.typing) return `<div class="turn typing"><p class="mode">MoCHI</p><p>Thinking…</p></div>`; // inside the log (role="log"): no nested live region
    if (t.journal) return sectionHead(t) + logMeHtml(t);
    if (t.receipt) return logReceiptHtml(t);
    if (t.me) return `<div class="turn me"><span class="mode">${t.mode === 'voice' ? 'You said' : 'You'}</span>${esc(t.text.join(' '))}</div>`;
    const sources = (t.sources && t.sources.length) ? t.sources : (t.items || []);
    const cards = sources.slice(0, t.ask ? 8 : 12).map((x) => {
      if (x.kind === 'paper' && x.paper && x.paper.item) return paperCardHtml(M, x.paper.item, { planHas: (id) => store.inPlan(id), isSaved: (id) => store.isSaved(id), isScheduleSaved: (sessionId, paperId) => !!(sessionId && savedSessions.hasSession(sessionId)) || !!(paperId && savedSessions.hasPaper(paperId)) }, { why: x.paper.why === 'meaning' ? 'Related by meaning' : '' });
      if (x.kind === 'item' || x.kind === 'session' || x.kind === 'person' || x.kind === 'presence') return askSourceCardHtml(x);
      return `<article class="card"><a class="title" href="#/session/${esc(x.id)}"><b>${esc(x.title)}</b></a><p class="small muted">${esc(x.sub || '')}</p></article>`;
    }).join('');
    const people = t.people && t.people.length > 1 ? `<p class="small">Also: ${t.people.slice(1).map((p) => `<a href="#/person/${esc(p.id)}">${esc(p.name)}</a>`).join(', ')}</p>` : '';
    const meaning = t.offerMeaning ? '<p><button class="btn sm primary" type="button" data-act="meaning-on">Answer by meaning too</button></p>' : '';
    const note = t.noteText ? `<button class="btn sm ghost ask-action" type="button" data-act="save-note" data-i="${ti}" aria-label="Save this question as a note">${ICO_SAVE}</button>` : '';
    const chips = t.followups && t.followups.length ? `<div class="chips" role="group" aria-label="Follow-up questions">${t.followups.map((l) => `<button class="chip" type="button" data-run="${esc(l)}">${esc(l)}</button>`).join('')}</div>` : '';
    return `<div class="turn"><p class="mode">MoCHI</p><p>${esc(t.text.join(' '))}</p>${cards}${people}${meaning}<div class="ask-actions">${note}${listenIconButton({ act: 'speak', text: t.text.join(' '), extraClass: 'ask-action', speaker: true })}</div>${chips}</div>`;
  }).join('') : ''));
  const entries = turns.filter((t) => t.journal && t.entry);
  const nNotes = entries.filter((t) => t.entry.type === 'note').length;
  const nPhotos = entries.length - nNotes;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const sub = entries.length ? [nNotes && plural(nNotes, 'note'), nPhotos && plural(nPhotos, 'photo')].filter(Boolean).join(' · ') : 'Jot a thought or snap a poster.';
  const removable = entries.filter((t) => !t.entry.example).map((t) => t.entry.id);
  if (state.nbSelect) for (const id of [...state.nbSelect]) if (!removable.includes(id)) state.nbSelect.delete(id);
  if (state.nbSelect && !removable.length) state.nbSelect = null;
  const sel = state.nbSelect;
  const headBtn = sel ? '<button type="button" class="nb-head-btn" data-act="nb-select-done">Cancel</button>'
    : removable.length > 1 ? '<button type="button" class="nb-head-btn" data-act="nb-select">Select</button>' : '';
  const all = sel && removable.length && sel.size === removable.length;
  const bar = sel ? `<div class="nb-selectbar" role="group" aria-label="Delete moments">
    <button type="button" class="btn sm ghost" data-act="nb-pick-all">${all ? 'Select none' : 'Select all'}</button>
    <span class="nb-selectbar-n" role="status">${sel.size ? `${sel.size} selected` : 'Tap moments to select'}</span>
    <button type="button" class="btn sm danger" data-act="nb-del-picked" ${sel.size ? '' : 'disabled'}>Delete${sel.size ? ` ${sel.size}` : ''}</button>
  </div>` : '';
  return `<header class="ask-header"><div class="ask-title"><h1>Moments</h1><p class="ask-sub">${sub}</p></div>${headBtn}</header>
  <div class="log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Moments"${sel ? ' data-selecting' : ''}>${logHtml}</div>
  ${bar}<div id="cmd-slot" class="cmd-slot cmd-slot-ask"${sel ? ' hidden' : ''}>${sel ? '' : noteNudgeHtml()}</div>`;
}

/** `#/settings`: the personal page behind the top-bar person icon. Account and interests first, then the reminder lead time. */
function viewSettings() {
  const p = store.prefs();
  return settingsPageHtml({
    personal: accountRibbonsCardHtml({ heading: 'h1', title: 'Your profile', subsections: presenceCardHtml() }),
    alerts: `<section class="card" id="reminders-card" aria-labelledby="alerts-h"><h2 id="alerts-h">Reminder</h2><div class="pref-list">${reminderLeadRowHtml({ prefs: p })}</div></section>`,
  });
}

/** `#/settings/app`: device settings. Privacy and Forget everything live on the Privacy page. */
function viewAppSettings() {
  const p = store.prefs();
  const vs = S.voices().filter((v) => /^(en|zh)/i.test(v.lang));
  const opt = (v, cur, l) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
  const sw = (key, label, description = '') => `<div class="setrow"><label for="pf-${key}"><b>${label}</b></label><input class="switch" type="checkbox" role="switch" id="pf-${key}" data-pref="${key}"${description ? ` aria-describedby="${description}"` : ''} ${p[key] ? 'checked' : ''}></div>`;
  const note = (text, attrs = '') => `<p class="setnote"${attrs ? ` ${attrs}` : ''}>${text}</p>`;
  return appSettingsPageHtml({
    system: `
  <section class="card" aria-labelledby="ap-h"><h2 id="ap-h">Appearance</h2>
    <div class="setrow setrow-stack">
      <p class="lbl" id="theme-l"><b>Theme</b></p>
      <div class="seg theme-seg" role="group" aria-labelledby="theme-l">${['light', 'dark', 'system'].map((t) => `<button type="button" data-theme-set="${t}" aria-pressed="${p.theme === t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
    </div>
</section>
  <section class="card" aria-labelledby="access-h"><h2 id="access-h">Accessibility</h2>
    ${sw('largeText', 'Larger text')}
    ${sw('highContrast', 'High contrast')}
    ${sw('reduceMotion', 'Reduce motion')}</section>
  <section class="card" aria-labelledby="vo-h"><h2 id="vo-h">Voice &amp; audio</h2>
    ${S.recognitionSupported() ? '' : note('No speech recognition in this browser.')}
    <div class="setrow"><label for="pf-rate"><b>Speed</b> <span class="setval" id="rate-v">${p.rate}×</span></label><span class="speed-ctl"><button class="btn" type="button" data-act="rate" data-d="-0.25" aria-label="Slower">−</button><input type="range" id="pf-rate" min="0.75" max="2" step="0.25" value="${p.rate}" aria-valuetext="${p.rate}×" data-pref-range="rate"><button class="btn" type="button" data-act="rate" data-d="0.25" aria-label="Faster">+</button></span></div>
    ${sw('earcons', 'Interface sounds')}
    ${sw('voiceInterruptions', 'Allow voice interruptions', 'pf-voice-interruptions-note')}
    ${note('Speak while MoCHI is replying to interrupt it. Turn this off to listen to the full reply first. Applies to your next live call.', 'id="pf-voice-interruptions-note"')}
    <details class="settings-disclosure" id="voice-options"><summary>Voice options</summary>
    <div class="setrow"><label for="pf-lang"><b>Voice language</b></label><select class="input setctl" id="pf-lang" data-pref-sel="recognitionLang">${opt('en-US', p.recognitionLang, 'English (US)')}${opt('en-GB', p.recognitionLang, 'English (UK)')}${opt('zh-CN', p.recognitionLang, '中文 (普通话)')}</select></div>
      ${sw('voiceInput', 'Enable voice input')}
      ${p.readAloud !== 'never' ? `
    <div class="setrow"><label for="pf-voice"><b>Voice</b></label><select class="input setctl" id="pf-voice" data-pref-sel="voiceURI">${opt('', p.voiceURI, 'System default')}${vs.map((v) => opt(v.voiceURI, p.voiceURI, `${v.name} (${v.lang})`)).join('')}</select></div>
    <div class="setrow"><b>Preview</b><button class="btn" type="button" id="pf-preview" data-act="preview-voice">${previewLabel()}</button></div>
      ` : ''}
    </details></section>
  <details class="card settings-disclosure" id="advanced-settings"><summary>Advanced</summary>

    ${cfg.semanticAvailable ? sw('semantic', 'Search by meaning') : ''}
    ${note(esc(meaningStatusText()), 'id="sm-status" aria-live="polite"')}
    ${note(`Find related ideas on this device. Turning this on downloads about ${DOWNLOAD_MB} MB once.`)}
    ${api.mode !== 'http' && bundledEditions().length > 1 ? `<div class="setrow"><label for="pf-edition"><b>Programme</b></label><select class="input setctl" id="pf-edition" data-pref-sel="edition">${bundledEditions().map((e) => opt(e.id, M.edition.id, e.label)).join('')}</select></div>` : ''}
    ${M.fallbackFrom ? note(`${esc(EDITIONS[editionId].label)} could not be loaded, so this is ${esc(M.edition.label)}.`, 'role="note"') : ''}
    <p class="setnote"><a href="#/about">Programme information in About</a></p>
<details class="settings-disclosure" id="demo-tools"><summary>Demo tools</summary>
    <p class="setnote">Simulate conference time to explore the schedule.</p>
    <div class="setrow"><label for="pf-clock"><b>Mode</b></label><select class="input setctl" id="pf-clock" data-pref-sel="clock">${opt('demo', p.clock, 'Demo')}${opt('live', p.clock, 'Live')}</select></div>
    <div class="setrow"><label for="pf-dday"><b>Demo day</b></label><select class="input setctl" id="pf-dday" data-pref-sel="demoDay">${M.days.map((d) => opt(d.index, clockNow().demo ? clockNow().day : (p.demoDay ?? M.edition.demo.day), d.label)).join('')}</select></div>
    <div class="setrow"><label for="pf-dtime"><b>Demo time</b></label><input class="input setctl" type="time" id="pf-dtime" data-pref-sel="demoTime" value="${esc(p.demoTime || M.edition.demo.time)}"></div></details>
  </details>
`,
  });
}

/** The loaded programme, for the Credits section on the About page. */
function aboutSource() {
  return { label: M.edition.label, url: M.source.url, revision: M.source.revision, fetchedAt: M.source.fetchedAt, licence: M.source.licence, infoUrl: M.edition.infoUrl, infoLabel: M.edition.infoLabel };
}

// ---------- routing / rendering ----------
function currentTab() { const r = location.hash || '#/connections'; return r.split('/')[1] || 'community'; }
function isMuseumHash(hash = location.hash) {
  const h = String(hash || '').split('?')[0];
  return h === '#/museum' || h === '#/today';
}
function canonicalizeMuseumHash() {
  if ((location.hash || '').split('?')[0] === '#/today') {
    history.replaceState(null, '', `${location.pathname}${location.search}#/museum`);
  }
}
let museumResumeOnPop = false;
let ignoreMuseumPop = false;
document.addEventListener('click', (e) => {
  const a = e.target && e.target.closest && e.target.closest('a[href]');
  if (!a) return;
  let hash = '';
  try { hash = new URL(a.getAttribute('href'), location.href).hash.split('?')[0]; }
  catch { hash = String(a.getAttribute('href') || '').split('?')[0]; }
  if (isMuseumHash(hash)) {
    museumResumeOnPop = false;
    ignoreMuseumPop = true;
  }
}, true);
window.addEventListener('popstate', () => {
  if (ignoreMuseumPop) { ignoreMuseumPop = false; return; }
  museumResumeOnPop = true;
});
let navFromCode = false;
/** Screen change. Stops read-aloud unless it is part of a command (whose answer may be about to be spoken). */
function navigate(hash) {
  if (isMuseumHash(hash)) {
    museumResumeOnPop = false;
    ignoreMuseumPop = true;
  }
  if (!state.inCommand) S.stopSpeaking();
  if (location.hash !== hash) { navFromCode = state.inCommand; location.hash = hash; } else render(true);
}
// The profile icon opens Your profile. A second click, while that page is showing, leaves it.
$('#nav-settings')?.addEventListener('click', (e) => {
  if ((location.hash || '').split('?')[0] !== '#/settings') return;
  e.preventDefault();
  navigate(mainReturnHash || '#/museum');
});
// Privacy can also be the starting view when the logo itself opens About.
brand?.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (location.hash.split('?')[0] === '#/privacy') aboutPrivacyReturnHash = location.hash;
});
let lastRoute = '';
function render(focus = true) {
  if (!M) return;
  canonicalizeMuseumHash();
  // The landing page is the Museum: an empty hash goes there; old #/fun-facts links go to Connections (#124).
  if (!location.hash || location.hash === '#' || /^#\/fun-facts\b/.test(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}${location.hash ? '#/connections' : '#/museum'}`);
  const r = location.hash || '#/connections';
  state.route = r;
  const [, routeSegment, arg] = r.split('/');
  const routeName = routeSegment?.split('?')[0];
  const name = routeName === 'connections' ? 'community' : routeName;
  // The bell's red dot and name mean "something new" (an unread circle notification or a reminder whose time has
  // come): core/inbox.js.
  inbox.refresh();
  // About and the profile are separate header destinations over the last main view.
  if (name !== 'about' && name !== 'privacy') {
    aboutPrivacyReturnHash = '';
    if (name !== 'settings') mainReturnHash = r;
  }
  const sameRoute = lastRoute === r || (name === 'circle' && lastRoute?.split('?')[0] === r.split('?')[0]);
  const keepScroll = sameRoute ? main.scrollTop : 0;
  const isMuseum = name === 'museum' || name === 'today';
  if (name === 'scan' && sameRoute && !focus) { refreshButtons(); return; } // keep scan results on screen
  if (isMuseum && isMuseumMounted() && sameRoute) { refreshButtons(); return; } // keep the WebGL museum
  if (name === 'community' && isCommunityMounted() && sameRoute) { refreshButtons(); return; }
  if (name === 'circle' && isCircleMounted() && sameRoute) { refreshButtons(); return; }
  if (!isMuseum && isMuseumMounted()) unmountMuseum();
  if (name !== 'community' && isCommunityMounted()) unmountCommunity();
  if (name !== 'circle' && isCircleMounted()) unmountCircle();
  let html;
  switch (name) {
    case 'schedule': html = viewSchedule(arg); break;
    case 'session': html = viewSession(decodeURIComponent(arg || '')); break;
    case 'item': html = viewItem(decodeURIComponent(arg || '')); break;
    case 'person': html = viewPerson(decodeURIComponent(arg || '')); break;
    case 'guide': html = viewGuide(); break;
    case 'scan': html = scanView({ kind: state.scanKind }); break;
    case 'flyer': html = viewFlyer(); break;
    case 'recap': html = viewRecap(); break;
    case 'settings': html = (arg || '').split('?')[0] === 'app' ? viewAppSettings() : viewSettings(); break;
    case 'about': html = viewAbout('about', { source: aboutSource() }); break;
    case 'privacy': html = viewAbout('privacy'); break;
    case 'community': html = viewCommunity(); break;
    case 'circle': html = circleShellHtml(r); break;
    case 'today':
    case 'museum': html = viewToday(); break;
    default: html = viewToday();
  }
  const cmdVal = cmdEl.value;
  const cmdSel = [cmdEl.selectionStart, cmdEl.selectionEnd];
  const cmdFocused = document.activeElement === cmdEl;
  const prevActive = document.activeElement && main.contains(document.activeElement) ? document.activeElement : null;
  const prevKey = prevActive ? (prevActive.id ? `#${prevActive.id}` : (prevActive.dataset.act && prevActive.dataset.id ? `[data-act="${prevActive.dataset.act}"][data-id="${prevActive.dataset.id}"]` : (prevActive.dataset.seg ? `[data-seg="${prevActive.dataset.seg}"]` : (prevActive.dataset.day !== undefined ? `[data-day="${prevActive.dataset.day}"]` : (prevActive.dataset.themeSet ? `[data-theme-set="${prevActive.dataset.themeSet}"]` : ''))))) : '';
  parkCmdbar();
  if (main._scanRelease) { main._scanRelease(); main._scanRelease = null; }
  main.innerHTML = html;
  styleChatSaveActions();
  placeCmdbar(name, { cmdVal, cmdSel, cmdFocused, sameRoute, focus });
  // top-bar order follows the conference (logo always first; the bell leads while CHI is on)
  applyNavOrder(document.querySelector('.topnav'), navOrder({ pref: 'standard' }));
  const tab = { session: 'schedule', item: 'schedule', person: 'schedule', flyer: 'schedule', recap: 'schedule' }[name] || name || 'community';
  document.querySelectorAll('[data-tab]').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  syncTabPill(document.querySelector('.tabbar'));
  syncSavedPeopleBadge(savedSessions.list()); // also after Forget everything, which fires no storage event here
  if (brand) {
    const inAbout = name === 'about';
    brand.setAttribute('href', inAbout ? aboutReturnRoute() : '#/about');
    brand.setAttribute('aria-label', inAbout ? 'Museum of CHI: return to previous view' : 'About Museum of CHI and privacy'); // the name starts with the visible text (WCAG 2.5.3)
    if (inAbout || name === 'privacy') brand.setAttribute('aria-current', 'page');
    else brand.removeAttribute('aria-current');
  }
  document.getElementById('app').classList.toggle('museum-on', isMuseum);
  document.getElementById('app').classList.toggle('community-on', name === 'community');
  document.getElementById('app').classList.toggle('recap-on', name === 'recap');
  if (isMuseum) {
    const root = main.querySelector('#museum-root');
    if (root && !isMuseumMounted()) {
      const resume = museumResumeOnPop;
      museumResumeOnPop = false;
      ignoreMuseumPop = false;
      mountMuseum(root, { resume, program: M }).catch((err) => console.error(err));
    }
  }
  if (name === 'circle') {
    const root = main.querySelector('#circle');
    if (root && !(sameRoute && isCircleMounted())) mountCircle(root, { model: M, savedSessions, toast, clock: clockNow(), reminderIds: () => rememberedIds(), reminderNumbers: () => reminderNumbering().numbers, openReminder: openCircleReminder, setReminder: setCircleReminder, speechLang: () => store.prefs().recognitionLang }).catch((err) => console.error(err));
  }
  if (name === 'community') {
    const root = main.querySelector('#community');
    if (root && !isCommunityMounted()) {
      const stayTop = !sameRoute;
      mountCommunity(root, M).then(() => {
        const tab = currentTab();
        if (stayTop && (tab === 'community' || tab === 'connections')) {
          resetShellScroll();
          requestAnimationFrame(() => resetShellScroll());
          setTimeout(() => resetShellScroll(), 50);
          setTimeout(() => resetShellScroll(), 250);
        }
      }).catch((err) => console.error(err));
    }
  }
  updateScheduleNav();
  hydratePhotos();
  if (name === 'flyer') ensureFlyerUrls().then((changed) => { if (changed && currentTab() === 'schedule' && location.hash === '#/flyer') render(false); });
  if (name === 'settings') wireAccountCard(main, { onChange: (info) => { if (info && info.signedOut) inbox.setSignedIn(false); return wirePresenceCard(main, { prompt: !!(info && info.justSignedIn) }); } }).then((info) => wirePresenceCard(main, { prompt: !!(info && info.justSignedIn) })).catch(() => {});
  if (name === 'scan') { wireScan(main, { ...scanCtx(), onScanned: (r, o) => { commitScan(r, o && o.replace && state.lastScanId ? state.lastScanId : (state.lastScanId = newEntryId('scan')), { track: false }); } }, { autoKind: state.scanKind }); state.scanKind = ''; }
  if (focus && !sameRoute) {
    resetShellScroll();
    // Keyboard users (and VoiceOver through keyboard-like nav) still land on the heading;
    // pointer/touch must not focus it — iOS scrolls the heading under the URL bar or past it.
    if (!cmdFocused && moveFocusForKeyboard()) {
      const h = main.querySelector('h1');
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    } else if (!cmdFocused) {
      // Touch (and VoiceOver's double-tap) keeps focus on the tab, so say where we are instead.
      const page = main.querySelector('h1')?.textContent.trim();
      if (page) announce(page);
    }
  } else {
    main.scrollTop = keepScroll;
    if (!cmdFocused && prevKey && moveFocusForKeyboard()) {
      try { const el = main.querySelector(prevKey); if (el) el.focus({ preventScroll: true }); } catch { /* selector */ }
    }
  }
  if (name === 'guide' && !sameRoute) { // Notebook opens at the newest note, not the top
    scrollLogDown();
    requestAnimationFrame(scrollLogDown);
    setTimeout(() => { if (currentTab() === 'guide') scrollLogDown(); }, 250); // after photos load
  }
  lastRoute = r;
  document.title = `${(main.querySelector('h1')?.textContent || 'MoCHI').trim()} · MoCHI`;
  syncListenUi(S.speechState());
  if (state.sched.scrollToMap && name === 'schedule') {
    state.sched.scrollToMap = false;
    const tab = main.querySelector('.floor-tab[aria-selected="true"]');
    if (tab) tab.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
    const target = main.querySelector('#venue-map-pin, .room-node.map-highlight, #sched-filters');
    if (target) {
      requestAnimationFrame(() => scrollIntoContainer(target, { block: 'center' }));
      setTimeout(() => scrollIntoContainer(target, { block: 'center' }), 50);
    }
  }
}
// the tab bar's width changes with rotation / text size: re-place the pill without gliding
{ const bar = document.querySelector('.tabbar'); if (bar && 'ResizeObserver' in window) new ResizeObserver(() => syncTabPill(bar, { animate: false })).observe(bar); }
window.addEventListener('hashchange', () => { if (!navFromCode) S.stopSpeaking(); navFromCode = false; render(true); });
const SCHEDULE_NAV_TOP_PX = 40;
function updateScheduleNav() {
  const btn = $('#nav-schedule');
  if (!btn) return;
  const icon = btn.querySelector('.program-nav-icon');
  const atTop = !main || main.scrollTop <= SCHEDULE_NAV_TOP_PX;
  const topMode = currentTab() === 'schedule' && !atTop;
  btn.dataset.programNav = topMode ? 'top' : 'now';
  // The tab keeps one name (#207: VoiceOver users find tabs by name); what a second tap does is its description.
  btn.setAttribute('aria-label', 'Schedule');
  const desc = $('#nav-schedule-desc');
  if (desc) desc.textContent = topMode ? 'Back to the top of the programme' : (currentTab() === 'schedule' ? 'Jump to the session happening now' : '');
  if (icon) icon.classList.toggle('is-top', topMode);
}
function scrollScheduleToNow() {
  if (!M) return;
  const c = clockNow();
  const { onNow, nextSlot } = P.nowAndNext(M, store.planIds(), c);
  const want = [...onNow, ...nextSlot].map((s) => s.id);
  const cards = [...main.querySelectorAll('article.card.sess[data-sid]')];
  const byId = new Map(cards.map((el) => [el.dataset.sid, el]));
  let card = want.map((id) => byId.get(id)).find(Boolean);
  if (!card) {
    card = cards.find((el) => {
      const s = M.sessions.find((x) => x.id === el.dataset.sid);
      return s && s.day === c.day && s.startMin >= c.minute && !s.cancelled;
    });
  }
  if (!card) return;
  const align = () => {
    main.scrollTop += card.getBoundingClientRect().top - main.getBoundingClientRect().top - 8;
    updateScheduleNav();
  };
  align();
  requestAnimationFrame(align);
  setTimeout(align, 50);
}
$('#nav-schedule')?.addEventListener('click', (e) => {
  if (e.currentTarget.dataset.programNav === 'top') {
    e.preventDefault();
    main.scrollTop = 0;
    updateScheduleNav();
    return;
  }
  const stay = currentTab() === 'schedule' && !/^#\/schedule\/mine\b/.test(location.hash || '');
  if (state.sched.seg !== 'programme') {
    state.sched.seg = 'programme';
    if (stay) render(false);
  }
  if (stay) {
    e.preventDefault();
    scrollScheduleToNow();
  }
});
main.addEventListener('scroll', updateScheduleNav, { passive: true });
window.addEventListener('resize', updateScheduleNav);

/** Shared cards keep their original actions; the chat presents every save consistently. */
function styleChatSaveActions() {
  if (currentTab() !== 'guide') return;
  const actions = {
    'save-item': { saved: id => store.isSaved(id), place: 'Saved items' },
    'save-session': { saved: id => store.isSaved(id), place: 'Saved items' },
    'toggle-saved-paper': { saved: id => savedSessions.hasPaper(id), place: 'My schedule' },
    'toggle-saved-session': { saved: id => savedSessions.hasSession(id), place: 'My schedule' },
    'toggle-plan': { saved: id => store.inPlan(id), place: 'My schedule' },
    'save-note': { place: 'Notes' },
    'journal-to-notes': { place: 'Notes' },
  };
  main.querySelectorAll('.log button[data-act]').forEach(button => {
    const action = actions[button.dataset.act];
    if (!action) return;
    const saved = action.saved ? action.saved(button.dataset.id) : false;
    const card = button.closest('.card, .ask-source');
    const title = card?.querySelector('.title')?.textContent.trim();
    const label = `${saved ? 'Remove from' : 'Save to'} ${action.place}${title ? `: ${title}` : ''}`;
    button.classList.remove('primary');
    button.classList.add('iconbtn', 'ask-action', 'ask-save');
    button.setAttribute('aria-label', label);
    button.title = label;
    if (action.saved) button.setAttribute('aria-pressed', String(saved));
    button.innerHTML = saved ? ICO_SAVED : ICO_SAVE;
  });
  main.querySelectorAll('.log .saved-note').forEach(status => {
    status.classList.add('ask-saved-status');
    status.setAttribute('role', 'img');
    status.setAttribute('aria-label', 'Saved to Notes');
    status.title = 'Saved to Notes';
    status.innerHTML = ICO_SAVED;
  });
}

/** Update plan/save toggles in place (used where re-rendering would drop on-screen results). */
function refreshButtons() {
  main.querySelectorAll('[data-act="toggle-plan"]').forEach((b) => {
    const on = store.inPlan(b.dataset.id);
    b.setAttribute('aria-pressed', String(on));
    if (b.classList.contains('plan-btn') || b.classList.contains('iconbtn')) {
      const prev = b.getAttribute('aria-label') || '';
      const colon = prev.indexOf(':');
      const suffix = colon >= 0 ? prev.slice(colon) : '';
      b.setAttribute('aria-label', `${on ? 'Remove from My schedule' : 'Save to My schedule'}${suffix}`);
    } else {
      b.textContent = on ? '★ In My schedule' : '☆ Add session';
    }
  });
  main.querySelectorAll('[data-act="save-item"]').forEach((b) => { const on = store.isSaved(b.dataset.id); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '⚑ Saved' : '⚑ Save'; });
  styleChatSaveActions();
}

function mark(cap, i) { cap.querySelectorAll('[data-s]').forEach((x) => x.classList.toggle('now', Number(x.dataset.s) === i)); }
function captionHook(el) {
  const card = el.closest('.card'); const cap = card && card.querySelector('.caption');
  return cap ? { onSentence: (i) => mark(cap, i), onDone: () => mark(cap, -1) } : {};
}
// ---------- voice preview (Settings > Read aloud) ----------
const PREVIEW_TEXT = ['This is how MoCHI sounds.', 'Say speak faster or speak slower to change the speed.'];
let previewTok = 0; let previewTimer = null;
function previewLabel() {
  const st = S.speechState().state;
  if (!state.preview || st === 'idle') return '▶ Preview voice';
  return st === 'paused' ? '▶ Resume' : '❚❚ Pause';
}
function syncPreviewBtn() { const b = main.querySelector('#pf-preview'); if (b) b.textContent = previewLabel(); }
function playPreview({ auto = false } = {}) {
  clearTimeout(previewTimer); previewTimer = null;
  if (auto && currentTab() !== 'settings') return;
  const tok = ++previewTok;
  state.preview = true;
  const btn = main.querySelector('#pf-preview');
  if (btn) bindListenSource(btn);
  speakNow(PREVIEW_TEXT, { onDone: () => { if (tok === previewTok) state.preview = false; } });
}
/** Debounced: the last change within 300 ms wins, and a new preview replaces any earlier one (never stacks). */
function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(() => playPreview({ auto: true }), 300); }
function togglePreview() {
  const st = S.speechState().state;
  const btn = main.querySelector('#pf-preview');
  if (btn) bindListenSource(btn);
  if (state.preview && st === 'speaking') S.pauseSpeaking();
  else if (state.preview && st === 'paused') S.resumeSpeaking();
  else playPreview();
}
function setRate(delta) {
  const rate = Math.round(Math.min(2, Math.max(0.75, store.prefs().rate + delta)) * 100) / 100;
  store.setPrefs({ rate });
  main.querySelectorAll('#rate-l, #rate-v').forEach((l) => { l.textContent = `${rate}×`; });
  const r = main.querySelector('#pf-rate'); if (r) { r.value = rate; r.setAttribute('aria-valuetext', `${rate}×`); }
  announce(`Speed ${rate}×`);
}

function openMyReminders() {
  state.sched.seg = 'reminders';
  navigate('#/schedule');
  currentSubscription().then((sub) => sub && syncRemindersFromServer({ subscription: sub })).then((recs) => { if (recs) render(false); }).catch(() => {});
}

// The inbox (join messages and due reminders) is a card on the profile page. The person icon shows a dot and the
// count in its name; the card's footer row opens the reminder list.
const inbox = createInbox({
  badge: $('#nav-settings'),
  label: profileLabel,
  reminders: currentReminders,
  activeCount: () => reminderNumbering().active,
  storage: window.localStorage,
  onMyReminders: openMyReminders,
  titleOf: (id) => {
    const s = sessionForReminder(id);
    if (!s) return null;
    const href = String(id).startsWith('circle:') ? `#/circle/circles/${encodeURIComponent(String(id).slice(7))}` : `#/session/${encodeURIComponent(id)}`;
    return { title: s.title, time: s.start, place: s.room || '', href, startMs: zonedToUtc(s.date, s.start, M.conference.timeZone)?.getTime() };
  },
});
if (!cfg.authAvailable) inbox.setSignedIn(false);
inbox.start();

main.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act], [data-run], [data-seg], [data-day], [data-theme-set]');
  if (!el) return;
  if (el.dataset.run) {

    const runText = el.dataset.run.trim().toLowerCase();
    if (runText === 'my plan' || runText === 'read my bookmarks') bindListenSource(el);
    run(el.dataset.run, 'text');
    return;
  }
  if (el.dataset.seg) { state.sched.seg = el.dataset.seg; render(false); return; }
  if (el.dataset.themeSet) { store.setPrefs({ theme: el.dataset.themeSet }); applyPrefs(); render(false); announce(`Theme: ${el.dataset.themeSet}.`); return; }
  if (el.dataset.day !== undefined && !el.dataset.act) { state.sched.day = el.dataset.day === 'all' ? null : Number(el.dataset.day); state.sched.limit = 40; render(false); return; }
  const act = el.dataset.act; const id = el.dataset.id;
  switch (act) {
    case 'open-notes': state.sched.seg = 'saved'; navigate('#/schedule'); break;
    case 'open-saved-schedules': case 'open-reading-list': navigate('#/schedule/mine'); break;
    case 'reading-remove': {
      if (id) { savedSessions.remove(id); toast('Removed from Saved papers.'); render(false); }
      break;
    }
    case 'open-reminders':
      openMyReminders();
      break;
    case 'edit-reminder':
      openReminderEditor(id);
      break;
    case 'delete-reminder':
      requestDeleteReminder(id);
      break;
    case 'remove-saved-schedule': {
      const entry = savedSessions.get(id);
      if (entry?.sessionId && entry.kind === 'session') { store.remove(entry.sessionId); toast(`Removed from My schedule: ${entry.title}.`, { undo: true }); }
      else { savedSessions.remove(id); toast('Removed from My schedule.'); }
      render(false); break;
    }
    case 'toggle-saved-session': {
      if (savedSessions.hasSession(id)) { savedSessions.removeSession(id); toast('Removed from My schedule.'); }
      else {
        const s = M.session(id);
        if (s) { savedSessions.saveSession(M, s, { source: 'schedule' }); toast(`Saved to My schedule: ${s.title}.`); }
      }
      render(false); break;
    }
    case 'toggle-reminder': {
      const s = sessionForReminder(id) || M.session(id);
      if (!s) break;
      const runtime = pushRuntime();
      const on = !rememberedIds().has(s.id);
      if (!on) {
        openReminderEditor(s.id);
        break;
      }
      if (runtime.needsHomeScreen) {
        openReminderEditor(s.id, { reason: 'Add to Home Screen for reminders.' });
        break;
      }
      if (!runtime.canSubscribe || state.pushConfigured === false) {
        openReminderEditor(s.id, { reason: 'Push isn’t available. You can add a calendar event.' });
        break;
      }
      setSessionReminder(s.id, true, { mode: 'lead', leadMinutes: leadMinutesOf(store.prefs()) }).then((body) => {
        const when = body?.reminder?.fireDate
          ? formatVenueDateTime({ date: body.reminder.fireDate, time: body.reminder.fireTime }, { timeZone: M.conference.timeZone, days: M.days })
          : `${leadMinutesOf(store.prefs())} minutes before`;
        toast(`I'll remind you at ${when}: ${s.title}.`);
        render(false);
      }).catch((err) => {
        if (err.status === 409 || (err.body && err.body.past)) {
          openReminderEditor(s.id, { reason: 'past' });
        } else if (err.code === 'denied') toast('Notifications were not allowed.');
        else if (err.code === 'ios-homescreen') openReminderEditor(s.id, { reason: 'Add to Home Screen for reminders.' });
        else if (err.code === 'unsupported' || err.code === 'unconfigured') {
          openReminderEditor(s.id, { reason: 'Push isn’t available. You can add a calendar event.' });
        } else {
          openReminderEditor(s.id, { reason: err.message || 'Couldn’t set a push reminder. You can add a calendar event.' });
        }
        render(false);
      });
      break;
    }
    case 'ics-session': {
      const s = M.session(id);
      if (!s) { toast('No session is available to add to a calendar.'); break; }
      downloadSessionIcs(s);
      toast(`Calendar file with a ${leadMinutesOf(store.prefs())}-minute alarm: ${s.title}.`);
      break;
    }
    case 'toggle-saved-paper': {
      const it = M.item(id);
      if (!it) break;
      const existing = savedSessions.list().find((x) => x.paperId === it.id || x.id === paperEntryId(it, it, M));
      const onPaper = !!el.closest('.paper-detail');
      if (existing) {
        savedSessions.remove(existing.id);
        toast(onPaper ? 'Removed from My schedule' : 'Removed from Saved schedules.', { paperSave: onPaper });
      } else {
        savedSessions.savePaper(M, it, { source: 'schedule' });
        toast(onPaper ? 'Saved to My schedule' : `Saved to Saved schedules: ${it.title}.`, { paperSave: onPaper });
      }
      render(false); break;
    }
    case 'toggle-saved-person': {
      const person = M.people.find((x) => x.id === id);
      if (!person) break;
      if (savedSessions.hasMeetup(person)) {
        const hit = savedSessions.list().find((e) => e.personId === person.id || e.id === `meetup:${person.id}`);
        if (hit) savedSessions.remove(hit.id);
        toast(`Removed ${person.name} from Saved schedules.`);
      } else {
        const entry = savedSessions.saveMeetup(M, person, { source: 'person' });
        const sess = entry?.sessionId && M.session(entry.sessionId);
        toast(entry?.sessionId
          ? `Saved ${person.name}'s paper session${sess ? ` (${sess.title})` : ''} to Saved schedules.`
          : `Saved ${person.name} to Saved schedules.`);
      }
      render(false); break;
    }
    case 'open-ask-log': navigate('#/guide'); setTimeout(scrollLogDown, 0); break;
    case 'find-path': {
      const sid = el.dataset.sid; const name = el.dataset.name || '';
      navigate('#/connections');
      toast(name ? `Connections is open — look up ${name} to find a path.` : (sid ? 'Connections is open. You can find a path from here.' : 'Connections is open.'));
      break;
    }
    case 'scan-search': {
      const box = el.closest('.scan-edit');
      const q = (box && box.querySelector('input')?.value.trim()) || '';
      if (q) run(`search for ${q}`, 'text');
      break;
    }
    case 'save-note': { const t = state.turns[Number(el.dataset.i)]; if (t && t.noteText) { const n = t.noteText; t.noteText = ''; logNote(n); } break; }
    case 'take-note': startTakeNote(); break;
    case 'nb-nudge-accept': acceptNoteNudge(el.dataset.sid); break;
    case 'nb-nudge-dismiss': dismissNoteNudge(el.dataset.sid); break;
    case 'nb-session': openSessionSearch(id); break;
    case 'nb-session-cancel': closeSessionSearch(); break;
    case 'nb-session-pick': setEntrySession(id, el.dataset.sid); break;
    case 'scan-retype': {
      const jid = el.dataset.id; if (!jid) break;
      const held = state.scanSrcs.get(jid);
      if (held) { scanFromAsk(held.file, { force: el.dataset.kind, id: jid, src: held.src }); break; }
      // after a reload the photo is no longer in memory: read the copy kept on this phone again
      const e = store.journal().find((x) => x.id === jid);
      const kind = el.dataset.kind;
      if (!e || !e.photoId) { toast('That photo is no longer on this phone. Tap the camera to take or choose it again.'); break; }
      photos.blob(e.photoId).then((b) => { if (b) scanFromAsk(b, { force: kind, id: jid }); else toast('That photo is no longer on this phone. Tap the camera to take or choose it again.'); }).catch(() => toast('Could not open that photo again.'));
      break;
    }
    case 'scan-choose':
    case 'scan-unchoose': {
      const e = store.journal().find((x) => x.id === id); if (!e || !e.result) break;
      const p = act === 'scan-choose' ? M.people.find((x) => x.id === el.dataset.person) : null;
      if (act === 'scan-choose' && !p) break;
      const upd = store.updateJournal(id, p
        ? { match: { kind: 'person', id: p.id, title: p.name, sub: p.affiliation || '' }, result: { ...e.result, chosen: p.id } }
        : { match: null, result: { ...e.result, chosen: '' } });
      for (const t of state.turns) { if (t.journal === id) t.entry = upd; if (t.receipt === id) { t.entry = upd; t.text = [receiptText(upd)]; } }
      state.flyerUrls = {};
      announce(p ? `Logged as ${p.name}${p.affiliation ? `, ${p.affiliation}` : ''}.` : 'Pick the right person.');
      render(false);
      break;
    }
    case 'journal-to-notes': { const upd = store.updateJournal(id, { notes: true }); if (upd) { for (const t of state.turns) if (t.journal === id || t.receipt === id) t.entry = upd; state.flyerUrls = {}; toast('Added to Notes (Schedule › Saved).'); render(false); } break; }
    case 'journal-from-notes': { const upd = store.updateJournal(id, { notes: false }); if (upd) { for (const t of state.turns) if (t.journal === id || t.receipt === id) t.entry = upd; state.flyerUrls = {}; toast('Removed from Notes. It stays in Ask MoCHI.'); render(false); } break; }
    case 'journal-undo': removeEntry(id, { photoToo: true }); break;
    case 'nb-del': deleteMoments([id]); break;
    case 'nb-select': state.nbSelect = new Set(); render(false); main.querySelector('.nb-pick')?.focus(); break;
    case 'nb-select-done': state.nbSelect = null; render(false); main.querySelector('[data-act="nb-select"]')?.focus(); break;
    case 'nb-pick': {
      if (!state.nbSelect) break;
      if (state.nbSelect.has(id)) state.nbSelect.delete(id); else state.nbSelect.add(id);
      render(false); main.querySelector(`.nb-pick[data-id="${CSS.escape(id)}"]`)?.focus(); break;
    }
    case 'nb-pick-all': {
      if (!state.nbSelect) break;
      const ids = store.journal().filter((x) => !x.example && state.turns.some((t) => t.journal === x.id)).map((x) => x.id);
      state.nbSelect = state.nbSelect.size === ids.length ? new Set() : new Set(ids);
      render(false); main.querySelector('[data-act="nb-pick-all"]')?.focus(); break;
    }
    case 'nb-del-picked': if (state.nbSelect && state.nbSelect.size) deleteMoments([...state.nbSelect]); break;
    case 'journal-del-ask': state.confirmDel = id; render(false); break;
    case 'journal-del-cancel': state.confirmDel = ''; render(false); break;
    case 'journal-del-photo': deletePhotoOnly(id); break;
    case 'journal-del-entry': removeEntry(id, { photoToo: true }); break;
    case 'photos-clear-ask': confirmCard({ title: 'Delete all scan photos?', lines: ['The photos on this phone are deleted. Your notes and what each scan matched stay in the log.'], choices: [{ key: 'yes', label: 'Delete photos', say: 'yes', run: () => { deleteAllPhotos(); } }, cancelChoice] }); break;
    case 'example-add': seedExample(); break;
    case 'example-remove': removeExamples(); break;
    case 'make-flyer': ensureFlyerUrls().then(() => navigate('#/flyer')); break;
    case 'flyer-print': window.print(); break;
    case 'flyer-png': exportFlyerPng(); break;
    case 'flyer-share': exportFlyerPng({ share: true }); break;
    case 'recap-to-share': scrollIntoContainer(main.querySelector('#rc-card'), { behavior: 'smooth' }); break;
    case 'recap-save': exportRecapCard(); break;
    case 'recap-share': exportRecapCard({ share: true }); break;
    case 'toggle-plan': state.lastMode = 'text'; togglePlan(id); break;
    case 'listen-stop': stopFromBar(); break;
    case 'listen-session':
      if (isActiveListen(el)) { S.toggleSpeaking(); break; }
      bindListenSource(el); speakNow(P.sessionSentences(M, M.session(id))); break;
    case 'read-abstract': {
      if (isActiveListen(el)) { S.toggleSpeaking(); break; }
      const it = M.item(id); if (it && it.abstract) { const details = main.querySelector('details.abstract'); if (details) details.open = true; bindListenSource(el); speakNow(splitSentences(it.abstract)); }
      break;
    }
    case 'speak':
      if (isActiveListen(el)) { S.toggleSpeaking(); break; }
      bindListenSource(el); speakNow(el.dataset.text, captionHook(el)); break;
    case 'save-session': toggleSave({ id, kind: 'session', title: M.session(id).title }); break;
    case 'save-item': toggleSave({ id, kind: 'item', title: M.item(id).title }); break;
    case 'play-video': playVideo(el, M.item(id)); break;
    case 'unsave': store.unsave(id); render(false); break;
    case 'more': state.sched.limit += 40; render(false); break;
    case 'mine-view': state.sched.mineView = el.dataset.view === 'day' ? 'day' : 'all'; render(false); break;
    case 'mine-day': state.sched = { ...state.sched, mineView: 'day', day: Number(el.dataset.day) }; render(false); break;
    case 'tl-more': {
      // Show the whole slot, then put focus on the first card that was hidden (the button is gone).
      const key = el.dataset.slot;
      const before = el.closest('.tl-slot')?.querySelectorAll('.tl-card').length || 0;
      (state.sched.openSlots ||= new Set()).add(key);
      render(false);
      main.querySelectorAll(`.tl-slot[data-slot="${CSS.escape(key)}"] .tl-title`)[before]?.focus();
      break;
    }
    case 'undo': doUndo(); break;
    case 'export-ics': exportIcs(); break;
    case 'export-saved': download('mochi-saved.json', JSON.stringify({ saved: store.saved(), plan: store.planPayload() }, null, 2), 'application/json'); break;
    case 'clear-saved': confirmCard({ title: 'Clear all saved items?', lines: [`${store.saved().length} items will be removed from this phone.`], choices: [{ key: 'yes', label: 'Clear', say: 'yes', run: () => { store.clearSaved(); toast('Saved items cleared.'); render(false); } }, cancelChoice] }); break;
    case 'play': case 'replay': {
      const cap = main.querySelector('#player-cap');
      const btn = main.querySelector('[data-act="play"]');
      const sentences = [...cap.querySelectorAll('[data-s]')].map((x) => x.textContent);
      bindListenSource(btn);
      if (act === 'play' && isActiveListen(btn) && S.speechState().state !== 'idle') { S.toggleSpeaking(); break; }
      speakNow(sentences, { onSentence: (i) => mark(cap, i), onDone: () => mark(cap, -1) });
      if (!S.synthesisSupported()) announce(sentences.join(' '));
      break;
    }
    case 'rate': setRate(Number(el.dataset.d)); if (currentTab() === 'settings') schedulePreview(); break;
    case 'preview-voice': togglePreview(); break;
    case 'meaning-on': store.setPrefs({ semantic: true }); state.meaning = { key: '', result: null, pending: '' }; if (currentTab() === 'guide') { const last = [...state.turns].reverse().find((t) => t.me); askRetry = last && last.text ? last.text.join(' ') : ''; } prepareMeaning(); render(false); announce('Search by meaning is on. Downloading the model to this phone.'); break;
    case 'more-papers': state.sched.papers = (state.sched.papers || 5) + 10; render(false); break;
    case 'spicy-level': state.spicy.level = Number(el.dataset.l); render(false); announce(`${Q.LEVEL_UI[state.spicy.level].label} questions.`); break;
    case 'spicy-new': { const it = M.item(id); state.spicy.rounds[it.id] = (state.spicy.rounds[it.id] || 0) + 1; state.spicy.last = it.id; render(false); announce('New questions.'); break; }
    case 'spicy-listen': {
      if (isActiveListen(el)) { S.toggleSpeaking(); break; }
      const it = M.item(id); state.spicy.last = it.id; bindListenSource(el); speakNow(Q.spokenQuestions(it, spicyQuestions(it), state.spicy.level), captionHook(el)); break;
    }
    case 'spicy-save': {
      const it = M.item(id); const key = `questions-${it.id}`;
      if (store.isSaved(key)) { store.unsave(key); announce('Questions removed from Saved.'); }
      else { store.save({ id: key, kind: 'questions', title: `${Q.LEVEL_UI[state.spicy.level].label} questions: ${it.title}`, note: spicyQuestions(it).map((q, i) => `${i + 1}. ${q.text}`).join(' '), href: `#/item/${it.id}` }); announce('Questions saved.'); }
      render(false); break;
    }
    case 'forget': confirmCard({ title: 'Forget everything on this device?', lines: ['Your plans (for every programme edition), saved items, Guide history, interests and settings will be deleted from this browser. This cannot be undone.'], choices: [{ key: 'yes', label: 'Forget everything', say: 'yes', run: () => { photos.clear().catch(() => {}); import('./core/reminders.js').then((R) => R.unsubscribeThisDevice().catch(() => {})); store.forgetAll(); state.turns = []; state.flyerUrls = {}; applyPrefs(); toast('Everything was deleted from this device.'); render(false); } }, cancelChoice] }); break;
    case 'sched-day': state.sched = { ...state.sched, seg: 'programme', day: Number(el.dataset.day), q: '', type: '', types: [], time: '', room: '', floor: '', onlyPlan: false, onlySaved: false, video: false, limit: 40 }; navigate('#/schedule'); break;
    case 'back-sessions': state.sched.seg = 'programme'; render(false); break;
    case 'toggle-filters':
      state.sched.filtersOpen = !state.sched.filtersOpen;
      if (state.sched.filtersOpen && state.sched.seg !== 'mine') state.sched.seg = 'programme';
      render(false);
      if (state.sched.filtersOpen) {
        const panel = main.querySelector('#sched-filters');
        scrollIntoContainer(panel, { block: 'nearest' });
      }
      break;
    case 'clear-filters':
      state.sched = { ...state.sched, day: null, q: '', mapFloor: '', highlightRoom: '', limit: 40, papers: 5 };
      clearRetiredScheduleFilters(state.sched);
      render(false); break;
    case 'set-floor': state.sched.mapFloor = el.dataset.floor; render(false); break;
    case 'set-room': {
      const room = el.dataset.room || '';
      state.sched.highlightRoom = state.sched.highlightRoom === room ? '' : room;
      const fl = floorForRoom(room, M.floors);
      if (fl) state.sched.mapFloor = fl.id;
      state.sched.filtersOpen = true;
      state.sched.scrollToMap = roomIsOnVenueMap(room);
      render(false);
      break;
    }
    case 'show-on-map': {
      showRoomOnMap(el.dataset.room);
      break;
    }
    default: break;
  }
});
main.addEventListener('keydown', (e) => { // Notebook inline session search: Esc closes it (before the global Esc)
  if (e.key === 'Escape' && e.target.id === 'nb-sq') { e.preventDefault(); e.stopPropagation(); closeSessionSearch(); }
});
main.addEventListener('input', (e) => {
  if (e.target.dataset.journalNote) { // saved on every edit, like the UIST coffee-chat notes
    const jid = e.target.dataset.journalNote; const val = e.target.value.slice(0, 2000);
    const upd = store.updateJournal(jid, { text: val });
    const me = state.turns.find((t) => t.journal === jid); if (me && upd) { me.entry = upd; me.text = [val]; }
    return;
  }
  if (e.target.id === 'nb-sq' && state.nbEdit) { // Notebook inline session search: refresh the matches only, keep focus
    state.nbEdit.q = e.target.value;
    const entry = store.journal().find((x) => x.id === state.nbEdit.id);
    if (entry) { $('#nb-sq-list').innerHTML = nbResultsHtml(entry, e.target.value); placeSessionList(); }
    return;
  }
  if (e.target.dataset.prefRange) { const rate = Number(e.target.value); store.setPrefs({ rate }); main.querySelector('#rate-v').textContent = `${rate}×`; schedulePreview(); }
});
main.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.spicyPick !== undefined) { state.spicy.pick[t.dataset.spicyPick] = t.value; state.spicy.last = t.value; render(false); }
  if (t.dataset.pref === 'semantic' && t.checked) { state.meaning = { key: '', result: null, pending: '' }; setTimeout(() => prepareMeaning(), 0); }
  if (location.hash === '#/settings/app') {
    const openIds = [...main.querySelectorAll('details[id][open]')].map((el) => el.id);
    queueMicrotask(() => { for (const id of openIds) { const el = document.getElementById(id); if (el) el.open = true; } });
  }
  if (t.dataset.pref) { store.setPrefs({ [t.dataset.pref]: t.checked }); applyPrefs(); render(false); announce(`${t.closest('.setrow').querySelector('b').textContent} ${t.checked ? 'on' : 'off'}.`); }
  if (t.dataset.prefSel === 'edition') {
    if (t.value !== M.edition.id) { store.setPrefs({ edition: t.value, demoDay: null, demoTime: null }); location.reload(); }
    return;
  }
  if (t.id === 'pf-lead-custom') {
    const n = Number(t.value);
    if (!Number.isFinite(n) || n < LEAD_MIN || n > LEAD_MAX) {
      announce(`Enter a time between ${LEAD_MIN} and ${LEAD_MAX} minutes.`);
      return;
    }
    store.setPrefs({ reminderLeadMin: Math.round(n) });
    rescheduleReminders({ leadMinutes: Math.round(n) }).catch(() => {});
    announce(`Reminders set to ${Math.round(n)} minutes before.`);
    render(false);
    return;
  }
  if (t.dataset.prefSel) {
    if (t.dataset.prefSel === 'reminderLeadMin' && t.value === 'custom') {
      const wrap = document.getElementById('pf-lead-custom-row');
      wrap?.classList.remove('is-hidden');
      const input = document.getElementById('pf-lead-custom');
      input?.focus();
      return;
    }
    const value = t.dataset.prefSel === 'demoDay' || t.dataset.prefSel === 'reminderLeadMin' ? Number(t.value) : t.value;
    store.setPrefs({ [t.dataset.prefSel]: value });
    if (t.dataset.prefSel === 'theme') { applyPrefs(); announce(`Appearance: ${t.value}.`); }
    render(false);
    if (t.dataset.prefSel === 'voiceURI') schedulePreview();
    if (t.dataset.prefSel === 'reminderLeadMin') {
      rescheduleReminders({ leadMinutes: leadMinutesOf(store.prefs()) }).catch(() => {});
      announce(`Reminders set to ${leadMinutesOf(store.prefs())} minutes before.`);
    }
  }
});

function applyPrefs() {
  const p = store.prefs(); const d = document.documentElement;
  d.dataset.theme = p.theme; d.classList.toggle('large-text', !!p.largeText); d.classList.toggle('high-contrast', !!p.highContrast); d.classList.toggle('reduce-motion', !!p.reduceMotion);
  const dark = isDarkTheme(p.theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = themeColorMeta(dark, !!p.highContrast);
  window.dispatchEvent(new CustomEvent('mochi:prefs', { detail: { prefs: p, dark } }));
}
try {
  const lightMq = matchMedia('(prefers-color-scheme: light)');
  const onScheme = () => { if (store.prefs().theme === 'system') applyPrefs(); };
  if (typeof lightMq.addEventListener === 'function') lightMq.addEventListener('change', onScheme);
  else if (typeof lightMq.addListener === 'function') lightMq.addListener(onScheme);
} catch { /* matchMedia may be missing in tests */ }
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('#overlay').innerHTML) return;
  const tab = currentTab().split('?')[0];
  if (tab === 'about' || tab === 'privacy') {
    e.preventDefault();
    const destination = aboutReturnRoute();
    const alreadyThere = tab === destination.slice(2).split('?')[0];
    navigate(alreadyThere ? mainReturnHash || '#/connections' : destination);
    return;
  }
  if (S.speechState().state !== 'idle') { e.preventDefault(); stopFromBar(); }
});
// Speech must not carry on when the user leaves the page (tab switch, lock screen, app switch).
document.addEventListener('visibilitychange', () => { if (document.hidden) S.stopSpeaking(); });
window.addEventListener('pagehide', () => S.stopSpeaking());

// ---------- read-aloud controls (Pause / Stop sit next to the Listen that started speech; Refs #51) ----------
const speechBar = $('#speechbar');
const speechLive = $('#speech-live');
let listenKey = '';
let listenObserver = null;
let lastSpeechState = 'idle';
let lastLiveMsg = '';

function listenKeyFor(el) {
  if (!el) return '';
  if (el.dataset.listen) return el.dataset.listen;
  const act = el.dataset.act || '';
  if (act === 'listen-session') return `listen-session:${el.dataset.id || ''}`;
  if (act === 'spicy-listen') return `spicy:${el.dataset.id || ''}`;
  if (act === 'read-abstract') return `abstract:${el.dataset.id || ''}`;
  if (act === 'preview-voice') return 'preview';
  if (act === 'play' || act === 'replay') return 'play';
  if (act === 'speak') return `speak:${el.dataset.text || ''}`;
  const run = (el.dataset.run || '').trim().toLowerCase();
  if (run === 'my plan') return 'run:my-plan';
  if (run === 'read my bookmarks') return 'run:read-saved';
  return '';
}
function idleLabelFor(btn) {
  if (btn.dataset.idleLabel) return btn.dataset.idleLabel;
  const act = btn.dataset.act;
  if (act === 'preview-voice') return '▶ Preview voice';
  if (act === 'play') return '▶ Play';
  if (act === 'read-abstract') return '▶ Read abstract';
  if (act === 'listen-session' || act === 'speak' || act === 'spicy-listen') return '▶ Listen';
  const run = (btn.dataset.run || '').trim().toLowerCase();
  if (run === 'my plan') return '▶ Read my plan';
  if (run === 'read my bookmarks') return '▶ Read saved';
  return (btn.textContent || '').trim();
}
function findListenTrigger(key) {
  if (!key) return null;
  if (key === 'guide-last') return main.querySelector('.log .turn:not(.me):last-child [data-act="speak"]');
  const nodes = [...main.querySelectorAll('button[data-act], button[data-run]')];
  const matches = nodes.filter((b) => b.dataset.act !== 'listen-stop' && listenKeyFor(b) === key);
  return matches.find((b) => listenTriggerVisible(b.closest('.listen-host') || b)) || matches[0] || null;
}
function bindListenSource(el) {
  if (!el) return;
  if (!el.dataset.idleLabel) el.dataset.idleLabel = idleLabelFor(el);
  listenKey = listenKeyFor(el) || listenKey;
}
function isActiveListen(el) {
  if (!el || S.speechState().state === 'idle') return false;
  return el.dataset.listenTrigger === 'true' || (listenKey && listenKeyFor(el) === listenKey);
}
function listenTriggerVisible(el) {
  if (!el || !main.contains(el)) return false;
  const r = el.getBoundingClientRect();
  const m = main.getBoundingClientRect();
  if (r.width < 1 && r.height < 1) return false;
  const mid = (r.top + r.bottom) / 2;
  return mid >= m.top + 4 && mid <= m.bottom - 4;
}
function teardownListenHost(host) {
  const btn = host.querySelector('[data-listen-trigger]') || host.querySelector('button[data-act]:not([data-act="listen-stop"])');
  host.querySelectorAll('[data-act="listen-stop"], .listen-pos').forEach((n) => n.remove());
  if (!btn) { host.remove(); return; }
  const keepFocus = document.activeElement === btn;
  btn.removeAttribute('data-listen-trigger');
  btn.removeAttribute('data-listen-pause');
  if (isListenIconBtn(btn)) {
    setListenIconState(btn, 'idle');
    if (btn.dataset.idleAria) btn.setAttribute('aria-label', btn.dataset.idleAria);
  } else {
    btn.textContent = idleLabelFor(btn);
    if (btn.dataset.act === 'play' || btn.dataset.act === 'preview-voice') btn.setAttribute('aria-pressed', 'false');
    else btn.removeAttribute('aria-pressed');
    if (btn.dataset.idleAria) btn.setAttribute('aria-label', btn.dataset.idleAria);
    else if ((btn.getAttribute('aria-label') || '') === 'Pause reading' || (btn.getAttribute('aria-label') || '') === 'Resume reading') btn.removeAttribute('aria-label');
  }
  host.replaceWith(btn);
  if (keepFocus) btn.focus({ preventScroll: true });
}
function teardownListenHosts(exceptBtn) {
  main.querySelectorAll('.listen-host').forEach((host) => {
    const btn = host.querySelector('[data-listen-trigger]') || host.querySelector('button[data-act]:not([data-act="listen-stop"])');
    if (exceptBtn && (btn === exceptBtn || host.contains(exceptBtn))) return;
    teardownListenHost(host);
  });
}
function armListenHost(btn, st) {
  const paused = st.state === 'paused';
  const keepFocus = document.activeElement === btn || document.activeElement?.dataset?.listenPause;
  let host = btn.closest('.listen-host');
  if (!host) {
    host = document.createElement('span');
    host.className = 'listen-host';
    btn.replaceWith(host);
    host.appendChild(btn);
  }
  host.classList.add('is-active');
  if (!btn.dataset.idleLabel) btn.dataset.idleLabel = idleLabelFor(btn);
  if (btn.hasAttribute('aria-label') && !btn.dataset.idleAria) btn.dataset.idleAria = btn.getAttribute('aria-label');
  btn.dataset.listenTrigger = 'true';
  btn.dataset.listenPause = 'true';
  btn.setAttribute('aria-pressed', 'true');
  if (isListenIconBtn(btn)) {
    setListenIconState(btn, paused ? 'paused' : 'playing');
  } else {
    btn.setAttribute('aria-label', paused ? 'Resume reading' : 'Pause reading');
    btn.textContent = paused ? '▶ Resume' : '❚❚ Pause';
  }
  if (keepFocus) btn.focus({ preventScroll: true });
  return host;
}
function speechLiveText(st) {
  if (st.state === 'idle') return '';
  const phase = st.state === 'paused' ? 'Paused' : 'Reading aloud';
  const n = st.total > 1 ? ` ${Math.max(1, st.index + 1)} of ${st.total}.` : '.';
  return `${phase}${n}${st.text ? ` ${st.text}` : ''}`;
}
function updateSpeechLabels(st) {
  const paused = st.state === 'paused';
  const pos = st.state !== 'idle' && st.total > 1 ? `${Math.max(1, st.index + 1)} of ${st.total}` : '';
  const stateEl = $('#sb-state'); const posEl = $('#sb-pos');
  if (stateEl) stateEl.textContent = st.state === 'idle' ? '' : (paused ? 'Paused' : 'Reading aloud');
  if (posEl) posEl.textContent = pos;
  const visState = speechBar.querySelector('.sb-state-vis');
  const visPos = speechBar.querySelector('.sb-pos-vis');
  if (visState) visState.textContent = paused ? 'Paused' : 'Reading aloud';
  if (visPos) visPos.textContent = pos;
  const textEl = speechBar.querySelector('#sb-text');
  if (textEl) textEl.textContent = st.state === 'idle' ? '' : (st.text || '');
  speechBar.dataset.state = st.state;
  const pb = speechBar.querySelector('#sb-pause');
  if (pb) {
    pb.setAttribute('aria-label', paused ? 'Resume reading' : 'Pause reading');
    const ico = pb.querySelector('.sb-ico'); const lbl = pb.querySelector('.sb-lbl');
    if (ico) ico.textContent = paused ? '▶' : '❚❚';
    if (lbl) lbl.textContent = paused ? 'Resume' : 'Pause';
  }
  const msg = speechLiveText(st);
  if (speechLive && msg !== lastLiveMsg) { lastLiveMsg = msg; speechLive.textContent = msg; }
}
function setMiniVisible(show) {
  speechBar.hidden = !show;
  const pb = speechBar.querySelector('#sb-pause');
  if (pb) {
    if (show) pb.setAttribute('data-listen-pause', 'true');
    else pb.removeAttribute('data-listen-pause');
  }
}
function disconnectListenObserver() {
  if (listenObserver) { listenObserver.disconnect(); listenObserver = null; }
}
function observeListenHost(host) {
  disconnectListenObserver();
  if (!host) return;
  listenObserver = new IntersectionObserver(() => {
    const st = S.speechState();
    if (st.state === 'idle') return;
    setMiniVisible(!listenTriggerVisible(host));
  }, { root: main, threshold: [0, 0.01, 0.2, 1] });
  listenObserver.observe(host);
}
function syncListenUi(st) {
  if (st.state === 'idle') document.documentElement.removeAttribute('data-speech');
  else document.documentElement.dataset.speech = st.state;
  updateSpeechLabels(st);
  if (st.state === 'idle') {
    const resumeBtn = main.querySelector('[data-listen-trigger]');
    const returnFocus = document.activeElement && (document.activeElement.closest('.listen-host') || speechBar.contains(document.activeElement));
    teardownListenHosts();
    setMiniVisible(false);
    disconnectListenObserver();
    // speak() emits idle then speaking in the same turn when replacing playback — don't drop the source yet.
    queueMicrotask(() => {
      if (S.speechState().state !== 'idle') return;
      listenKey = '';
      state.preview = false;
      if (returnFocus) {
        if (resumeBtn && main.contains(resumeBtn)) resumeBtn.focus({ preventScroll: true });
        else { const h = main.querySelector('h1'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } else main.focus({ preventScroll: true }); }
      }
    });
    return;
  }
  if (!findListenTrigger(listenKey)) {
    const last = main.querySelector('.log .turn:not(.me):last-child [data-act="speak"]');
    if (last) {
      if (!listenKey || listenKey === 'guide-last') bindListenSource(last);
    }
  }
  const btn = findListenTrigger(listenKey);
  teardownListenHosts(btn);
  let host = null;
  if (btn) host = armListenHost(btn, st);
  const showMini = !host || !listenTriggerVisible(host);
  setMiniVisible(showMini);
  observeListenHost(host);
}
function stopFromBar() {
  const active = document.activeElement;
  const fromCtrl = active && (active.closest('.listen-host') || speechBar.contains(active) || active.dataset.listenPause);
  const resumeKey = listenKey;
  S.stopSpeaking();
  announce('Stopped reading.');
  if (fromCtrl) {
    const btn = findListenTrigger(resumeKey);
    if (btn && main.contains(btn)) btn.focus({ preventScroll: true });
    else { const h = main.querySelector('h1'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } else main.focus({ preventScroll: true }); }
  }
}
S.onSpeechState((st) => {
  syncListenUi(st);
  if (st.state !== lastSpeechState) {
    if (st.state === 'paused') announce('Paused. Resume to continue.');
    else if (lastSpeechState === 'paused' && st.state === 'speaking') announce('Resumed.');
    lastSpeechState = st.state;
  }
});
speechBar.querySelector('#sb-pause').addEventListener('click', () => { S.toggleSpeaking(); });
speechBar.querySelector('#sb-stop')?.addEventListener('click', stopFromBar);

// ---------- boot ----------
const OFFLINE_MSG = "You're offline. Live content and voice may be unavailable.";
// ---------- Ask MoCHI as a logger (Refs t310u, t311u) ----------
// Every saved photo or note is a journal entry (core/store.js) shown as the user's bubble, answered by a receipt
// ("Logged 1:42 PM · poster: <title>"). Photos are downscaled JPEGs in IndexedDB (core/scan-photos.js, on this phone).
// Pattern from the UIST 2026 coffee-chat feature: IndexedDB with memory fallback, newest first, a thumbnail per entry,
// notes saved on every edit, an inline "Delete this …?" confirmation, a snap -> read -> confirm flow.
const photos = createPhotoStore();
const scanCtx = () => ({ M, store, say: (t) => say(t), announce, planHas: (id) => store.inPlan(id), isSaved: (id) => store.isSaved(id), searchMeaning: (q, keyword) => (store.prefs().semantic ? searchByMeaning(M, q, keyword, { papers: 4, sessions: 0 }) : Promise.resolve(null)), meaningScores: (text, ids) => (store.prefs().semantic ? meaningScores(M, text, ids) : Promise.resolve(null)) });
const TYPE_ICON = { note: '📝', badge: '🪪', poster: '🖼' };

// ---------- Notebook: the session an entry was taken in (entry.session = { id, by: 'auto'|'user' } | null; 'auto' only on entries from before #281) ----------
const ICO_TRASH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
const ICO_CAL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
const ICO_CHECK_SM = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
const sessionTimes = (s) => `${s.start}–${s.end}`;
const ICO_SEARCH_SM = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';
/** Session control (claudedesign AddSession.dc.html): dashed "Add session", a filled session chip, or, while editing,
 *  an inline search with up to three matches below it. A session missing from this edition's programme reads as none. */
function nbSessionHtml(e) {
  if (!e || e.example) return '';
  const s = e.session && e.session.id ? M.session(e.session.id) : null;
  if (state.nbEdit && state.nbEdit.id === e.id) {
    return `<div class="nb-sq">
      <div class="nb-sq-field">${ICO_SEARCH_SM}<input id="nb-sq" type="search" value="${esc(state.nbEdit.q)}" placeholder="Search sessions…" aria-label="Search sessions" aria-controls="nb-sq-list" autocomplete="off" enterkeyhint="search"><button class="nb-sq-x" type="button" data-act="nb-session-cancel" aria-label="Cancel">×</button></div>
      <div class="nb-sq-list" id="nb-sq-list" role="listbox" aria-label="Matching sessions">${nbResultsHtml(e, state.nbEdit.q)}</div>
    </div>`;
  }
  if (s) {
    const fresh = state.nbJustLinked === e.id ? ' nb-chip-new' : '';
    return `<button class="nb-chip nb-chip-on${fresh}" type="button" data-act="nb-session" data-id="${esc(e.id)}" aria-label="Session: ${esc(s.title)}. Change">${ICO_CAL}<span>${esc(s.title)}</span></button>`;
  }
  return `<button class="nb-chip nb-chip-add" type="button" data-act="nb-session" data-id="${esc(e.id)}">${ICO_CAL}<span>Add session</span></button>`;
}
/** Dropdown under the inline search: "On now" (My schedule first) or programme search results, three at most. */
function nbResultsHtml(entry, q) {
  const v = String(q || '').trim();
  const mine = new Set(mySessionIds());
  const clock = clockNow();
  const list = v
    ? P.searchSessions(M, { q: v }).map((r) => r.session).sort((a, b) => (b.day === clock.day) - (a.day === clock.day)) // today's first
    : P.nowAndNext(M, [], clock).onNow.slice().sort((a, b) => mine.has(b.id) - mine.has(a.id));
  const day = (s) => (M.days[s.day] ? M.days[s.day].label.split(' ')[0] : '');
  const rows = list.slice(0, 3).map((s) => `<button class="nb-sq-opt" type="button" role="option" aria-selected="false" data-act="nb-session-pick" data-id="${esc(entry.id)}" data-sid="${esc(s.id)}"><span class="nb-sq-t">${esc(s.title)}</span><span class="nb-sq-m">${esc(day(s))} ${esc(sessionTimes(s))}${s.room ? ` · ${esc(s.room)}` : ''}</span></button>`).join('');
  const none = list.length ? '' : `<p class="nb-sq-none">${v ? `No session matches “${esc(v)}”.` : 'Nothing on now.'}</p>`;
  const cur = entry.session && entry.session.id ? M.session(entry.session.id) : null;
  const foot = cur ? `<div class="nb-sq-foot"><a href="#/session/${esc(cur.id)}">Open in programme</a><button type="button" data-act="nb-session-pick" data-id="${esc(entry.id)}" data-sid="">No session</button></div>` : '';
  return `<p class="nb-sq-label">${v ? 'Results' : 'On now'}</p>${rows}${none}${foot}`;
}
function openSessionSearch(entryId) {
  state.nbEdit = { id: entryId, q: '' };
  render(false);
  const input = $('#nb-sq');
  if (!input) return;
  input.focus({ preventScroll: true });
  input.closest('.nb-sq')?.scrollIntoView({ block: 'nearest' });
  placeSessionList();
}
/** Open the matches below the field, or above it when they would run under the composer and there is room above. */
function placeSessionList() {
  const sq = $('.nb-sq'); const list = sq && sq.querySelector('.nb-sq-list');
  if (!list) return;
  const field = sq.querySelector('.nb-sq-field').getBoundingClientRect();
  const slot = $('#cmd-slot'); const floor = slot ? slot.getBoundingClientRect().top : innerHeight;
  const ceiling = main.getBoundingClientRect().top;
  const need = list.offsetHeight + 8;
  sq.classList.toggle('nb-sq-up', field.bottom + need > floor && field.top - need >= ceiling);
}
function closeSessionSearch() {
  const id = state.nbEdit && state.nbEdit.id;
  state.nbEdit = null;
  render(false);
  if (id) $(`[data-act="nb-session"][data-id="${CSS.escape(id)}"]`)?.focus();
}
function setEntrySession(entryId, sessionId) {
  state.nbEdit = null;
  const session = sessionId ? { id: sessionId, by: 'user' } : null;
  const entry = store.updateJournal(entryId, { session });
  if (!entry) { render(false); return; }
  for (const t of state.turns) if (t.entry && t.entry.id === entryId) t.entry = entry;
  state.nbJustLinked = sessionId ? entryId : null; // the chip pops in once
  render(false);
  state.nbJustLinked = null;
  const s = sessionId && M.session(sessionId);
  announce(s ? `Linked to ${s.title}.` : 'Session removed.');
  $(`[data-act="nb-session"][data-id="${CSS.escape(entryId)}"]`)?.focus();
}
function scrollLogDown() {
  if (currentTab() !== 'guide') return;
  const last = main.querySelector('.log .turn:last-child');
  if (last && last.scrollIntoView) last.scrollIntoView({ block: 'end', behavior: 'instant' });
  else main.scrollTop = main.scrollHeight;
}
// Notebook stays on the newest note when its scroll area changes size (the keyboard opens or closes, the
// shell is pinned to the visual viewport: core/scroll.js), as long as you were at the newest note.
let nbAtBottom = true;
let nbHeight = main.clientHeight;
main.addEventListener('scroll', () => {
  if (currentTab() !== 'guide' || main.clientHeight !== nbHeight) return; // a resize is under way: the observer decides
  nbAtBottom = main.scrollHeight - main.scrollTop - main.clientHeight < 48;
}, { passive: true });
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(() => {
    nbHeight = main.clientHeight;
    if (currentTab() === 'guide' && nbAtBottom) scrollLogDown();
  }).observe(main);
}
function showGuide() { if (currentTab() !== 'guide') { state.inCommand = true; navigate('#/guide'); state.inCommand = false; } }
function logMeHtml(t) {
  const e = t.entry; const type = e ? e.type : 'photo';
  const photo = t.thumb ? `<img class="logphoto" src="${esc(t.thumb)}" alt="The photo you logged">` : (t.photoId ? `<img class="logphoto" data-photo="${esc(t.photoId)}" alt="The photo you logged">` : '');
  const txt = (t.text || []).join(' ');
  // Notebook row: time column, then the note or photo (claudedesign saved state).
  const time = e && e.at ? `<time class="nb-time" datetime="${esc(e.at)}">${esc(fmtTime(e.at))}</time>` : '<span class="nb-time"></span>';
  const linked = e && e.session && e.session.id && M.session(e.session.id) ? ' nb-linked' : ''; // filled timeline dot
  const editing = e && state.nbEdit && state.nbEdit.id === e.id ? ' nb-editing' : '';
  // Yun 2026-12-04: remove a moment from the timeline by swiping its row left (Undo in the toast). No visible trash
  // button: the Delete button stays for keyboards and screen readers and appears only when focused. "Select" in the
  // header turns the rows into checkboxes to clear several messy notes at once.
  const what = e && e.type === 'note' ? 'note' : 'photo';
  const short = (txt || (e && e.type !== 'note' ? `${e.type} photo` : '')).slice(0, 40);
  const picking = state.nbSelect && e;
  const picked = picking && state.nbSelect.has(e.id);
  const tool = !e || e.example ? '' : picking
    ? `<button type="button" class="nb-pick" role="checkbox" aria-checked="${picked}" data-act="nb-pick" data-id="${esc(e.id)}" aria-label="Select ${what}: ${esc(short)}">${picked ? ICO_CHECK_SM : ''}</button>`
    : `<button type="button" class="nb-del" data-act="nb-del" data-id="${esc(e.id)}" aria-label="Delete ${what}: ${esc(short)}">${ICO_TRASH}</button>`;
  const swipe = e && !e.example && !picking ? ` data-swipe="${esc(e.id)}"` : '';
  const swipeBg = swipe ? `<span class="nb-swipe-bg" aria-hidden="true">${ICO_TRASH}<span>Delete</span></span>` : '';
  return `<div class="turn me logturn nb-row${linked}${editing}${picked ? ' nb-picked' : ''}" data-journal="${esc(t.journal)}"${swipe}>${swipeBg}${time}<div class="nb-body"><span class="mode">${TYPE_ICON[type] || '📷'} ${e && e.type === 'note' ? 'note' : 'photo'}${e && e.example ? ' <span class="tag-example">EXAMPLE</span>' : ''}</span>${photo}${txt ? `<p>${esc(txt)}</p>` : ''}${nbSessionHtml(e)}</div>${tool}</div>`;
}
/** The scan result kept with the entry, shown again in the receipt: what was detected (with the one-tap correction) and the matches. */
function scanResultHtml(e) {
  if (!e || !e.result) return '';
  const recent = Date.now() - new Date(e.at || 0).getTime() < 10 * 60000;
  const parts = scanChatParts(M, e, { inNotes: inNotes(e), recent });
  return `${parts.card}${parts.primary ? `<div class="rcpt-actions">${parts.primary}</div>` : ''}${parts.more}`;
}
function logReceiptHtml(t) {
  const e = t.entry;
  const recent = e && Date.now() - new Date(e.at).getTime() < 10 * 60000;
  if (t.status) {
    return `<div class="turn receipt" id="rcpt-${esc(t.receipt)}"><p class="mode">MoCHI</p><p role="status">${esc(t.status)}</p><div class="progress" aria-hidden="true"><i id="rbar-${esc(t.receipt)}"></i></div></div>`;
  }
  const line = esc((e ? scanReplyText(e) : ((t.text || [])[0] || '')));
  const err = t.error ? `<p role="alert" class="small">${esc(t.error)}</p>` : '';
  let rest = '';
  if (e && e.result) rest = scanResultHtml(e);
  else if (t.html) rest = t.html;
  else if (e && e.match) {
    const href = e.match.kind === 'person' ? `#/person/${esc(e.match.id)}` : `#/item/${esc(e.match.id)}`;
    const parts = scanChatParts(M, e, { inNotes: inNotes(e), recent });
    rest = `<p class="small"><a href="${href}">Open ${e.match.kind === 'person' ? esc(e.match.title) : 'the paper'}</a></p>${parts.primary ? `<div class="rcpt-actions">${parts.primary}</div>` : ''}${parts.more}`;
  }
  return `<div class="turn receipt" id="rcpt-${esc(t.receipt)}"><p class="mode">MoCHI</p><p class="rcpt-line">${line}</p>${err}${rest}</div>`;
}
function turnsFor(id) {
  let me = state.turns.find((t) => t.journal === id); let rc = state.turns.find((t) => t.receipt === id);
  if (!me) { me = { me: true, journal: id, text: [''], photoId: '' }; state.turns.push(me); }
  if (!rc) { rc = { me: false, receipt: id, text: [''] }; state.turns.push(rc); }
  return { me, rc };
}
function hydratePhotos() {
  main.querySelectorAll('img[data-photo]').forEach((img) => {
    const id = img.dataset.photo;
    photos.url(id).then((u) => { if (u && img.isConnected) img.src = u; else if (!u && img.isConnected) { img.removeAttribute('data-photo'); img.alt = 'The photo was deleted'; img.hidden = true; } }).catch(() => {});
  });
}
function startTakeNote() {
  // Taking a note does not require ORCID; the composer is public.
  showGuide();
  render(false);
  focusCommandField(); // the Notebook composer saves notes; no "note" prefix needed
}
/** My schedule = planned + saved sessions. */
function mySessionIds() {
  return [...store.planIds(), ...(savedSessions.savedSessionIds ? savedSessions.savedSessionIds() : [])];
}
// Notebook soft nudge (#281): while a note is being written, the session on now from My schedule is offered above
// the composer. It is only a suggestion: nothing is linked unless the attendee taps it, and × hides it for that session.
function nudgeSessionId() {
  const n = state.nbNudge;
  if (n.accepted && M.session(n.accepted)) return n.accepted;
  return ongoingSession(M, mySessionIds(), clockNow(), { skip: [...n.dismissed] });
}
/** The session a new entry is linked to: only the one the attendee accepted from the nudge, else none. */
function acceptedSession() {
  const id = state.nbNudge.accepted;
  return id && M.session(id) ? { id, by: 'user' } : null;
}
function noteNudgeHtml() { return '<div class="nb-nudge" id="nb-nudge" hidden></div>'; }
let nudgeKey = '';
const nudgeSaid = new Set();
function syncNoteNudge() {
  const box = $('#nb-nudge');
  if (!box || !M) return;
  const sid = nudgeSessionId();
  const s = sid ? M.session(sid) : null;
  const on = Boolean(s) && state.nbNudge.accepted === sid;
  const show = Boolean(s) && (on || !!cmdEl.value.trim());
  const key = show ? `${sid}|${on}` : '';
  if (key === nudgeKey && box.hidden === !show) return;
  nudgeKey = key;
  if (!show) { box.hidden = true; box.innerHTML = ''; return; }
  const label = on ? `Linked to ${s.title}. Tap to unlink` : `Link this note to the session on now: ${s.title}`;
  box.innerHTML = `<button type="button" class="nb-nudge-link" data-act="nb-nudge-accept" data-sid="${esc(sid)}" aria-pressed="${on}" aria-label="${esc(label)}">${on ? ICO_CHECK_SM : ICO_CAL}<span class="nb-nudge-k">${on ? 'Linked' : 'On now'}</span><span class="nb-nudge-t">${esc(s.title)}</span></button><button type="button" class="nb-nudge-x" data-act="nb-nudge-dismiss" data-sid="${esc(sid)}" aria-label="Dismiss session suggestion">×</button>`;
  box.hidden = false;
  if (!on && !nudgeSaid.has(sid)) { nudgeSaid.add(sid); announce(`Suggested session: ${s.title}. Optional.`); }
}
function acceptNoteNudge(sid) {
  if (!sid) return;
  const n = state.nbNudge;
  n.accepted = n.accepted === sid ? '' : sid;
  syncNoteNudge();
  const s = M.session(sid);
  announce(n.accepted ? `This note will be linked to ${s ? s.title : 'the session'}.` : 'Not linked.');
}
function dismissNoteNudge(sid) {
  if (!sid) return;
  const n = state.nbNudge;
  n.dismissed.add(sid);
  if (n.accepted === sid) n.accepted = '';
  const hadFocus = $('#nb-nudge')?.contains(document.activeElement);
  syncNoteNudge();
  if (hadFocus && !cmdBar.hidden) cmdEl.focus({ preventScroll: true });
}
function logNote(text, { feedback = 'toast' } = {}) {
  state.nbEdit = null;
  const entry = store.addJournal({ id: newEntryId('note'), type: 'note', text, photoId: '', match: null, edition: M.edition.id, notes: true, session: acceptedSession() });
  state.nbNudge.accepted = ''; // one note, one choice: the next note is offered the session again
  state.turns.push(noteTurn(entry)); // show it in the Notebook now; journalTurns restores it after a reload
  earcon('confirmed');
  render(false);
  scrollLogDown();
  if (feedback === 'pill' && currentTab() === 'guide' && !cmdBar.hidden) flashNoteSaved(entry);
  else toast('Saved to Notes.');
}
// Notebook save feedback (design: Save button turns green with a ✓ pop; a pill rises above the composer).
// The pill lives inside #cmdbar, which survives render(); the words go to the status region for screen readers.
const NOTE_SAVED_MS = 1400;
let noteSavedTimer = 0;
function clearNoteSaved() {
  clearTimeout(noteSavedTimer);
  cmdBar.classList.remove('is-saved');
  cmdBar.querySelector('.nb-saved')?.remove();
}
function flashNoteSaved(entry) {
  clearNoteSaved();
  const line = `Added to your notebook · ${fmtTime(entry.at)}`;
  const pill = document.createElement('span');
  pill.className = 'nb-saved';
  pill.setAttribute('aria-hidden', 'true');
  pill.textContent = line;
  void cmdBar.offsetWidth; // restart the CSS animations when saving twice in a row
  cmdBar.classList.add('is-saved');
  cmdBar.appendChild(pill);
  announce(`${line}.`);
  noteSavedTimer = setTimeout(clearNoteSaved, NOTE_SAVED_MS);
}
function interestsAndPlan(topics) {
  store.setInterests(topics);
  const r = draftPlan();
  return { ...r, text: [`Saved your interests: ${topics}.`, ...r.text], quiet: false };
}
async function commitScan(r, id, { track = true } = {}) {
  const prev = store.journal().find((e) => e.id === id);
  let entry;
  if (!prev) {
    let blob = null;
    try { blob = await downscaleToJpeg(r.src); if (blob) await photos.add(id, blob); } catch { blob = null; }
    entry = store.addJournal({ id, type: r.kind, text: '', photoId: blob ? id : '', match: r.matched || null, edition: M.edition.id, detected: r.detected ? { kind: r.detected.kind, confident: r.detected.confident } : null, forced: !!r.forced, result: r.result || null, notes: false, session: acceptedSession() });
  } else entry = store.updateJournal(id, { type: r.kind, match: r.matched || null, corrected: true, forced: !!r.forced, result: r.result || null, ...(r.detected ? { detected: { kind: r.detected.kind, confident: r.detected.confident } } : {}) });
  const { me, rc } = turnsFor(id);
  me.entry = entry; me.photoId = entry.photoId; me.thumb = entry.photoId ? '' : r.thumb; me.text = [''];
  rc.entry = entry; rc.status = ''; rc.error = ''; rc.text = [receiptText(entry)];
  rc.html = entry.result || r.kind === 'photo' ? '' : `${detectHtml(r.kind, r.detected, { forced: r.forced }).replace('data-act="scan-retype"', `data-act="scan-retype" data-id="${esc(id)}"`)}<div class="small">${r.statHtml}</div>${r.cardsHtml}`;
  if (track) { for (const [k, v] of state.scanSrcs) if (k !== id) { try { v.src.close && v.src.close(); } catch { /* */ } state.scanSrcs.delete(k); } state.scanSrcs.set(id, { src: r.src, file: state.scanSrcs.get(id)?.file }); }
  earcon('confirmed'); announce(rc.text[0]);
  if (currentTab() === 'guide') { render(false); scrollLogDown(); }
}
async function scanFromAsk(file, { force = '', id = '', src = null } = {}) {
  id = id || newEntryId('scan');
  const { me, rc } = turnsFor(id);
  rc.status = 'Loading the reader (first scan only)…'; rc.error = '';
  if (!force && !src) me.text = [''];
  showGuide(); render(false); scrollLogDown();
  const held = state.scanSrcs.get(id); if (held && file) held.file = file;
  const stage = (st, info = {}) => {
    if (info.url) me.thumb = info.url;
    rc.status = st === 'detecting' ? 'Looking at the photo…' : st === 'reading' ? `Reading the ${info.kind === 'badge' ? 'badge' : 'poster'}…` : st === 'decoded' ? 'Opening the photo…' : rc.status;
    if (currentTab() === 'guide') { render(false); scrollLogDown(); }
    announce(rc.status);
  };
  const onProgress = (m) => { const bar = main.querySelector(`#rbar-${CSS.escape(id)}`); if (bar && m && typeof m.progress === 'number') bar.style.width = `${Math.round(m.progress * 100)}%`; };
  try {
    const r = await scanPhoto(file, scanCtx(), { force, src, onStage: stage, onProgress });
    state.scanSrcs.set(id, { src: r.src, file });
    await commitScan(r, id);
  } catch (err) {
    rc.status = '';
    rc.text = ['Not logged.'];
    rc.error = err && err.user ? err.message : 'Reading took too long. Try again with the text larger in the frame.';
    if (currentTab() === 'guide') { render(false); scrollLogDown(); }
  }
}
// The camera button opens a small menu: take a photo now (camera) or choose one already on the phone (photo library).
function closeScanMenu(focusButton = false) {
  const menu = $('#scan-menu'); const btn = $('#cmd-scan');
  if (!menu || menu.hidden) return;
  menu.hidden = true; btn.setAttribute('aria-expanded', 'false');
  if (focusButton) btn.focus();
}
function openScanMenu() {
  const menu = $('#scan-menu');
  menu.hidden = false; $('#cmd-scan').setAttribute('aria-expanded', 'true');
  menu.querySelector('[role="menuitem"]').focus();
}
$('#cmd-scan').addEventListener('click', (e) => { e.stopPropagation(); if ($('#scan-menu').hidden) openScanMenu(); else closeScanMenu(true); });
main.addEventListener('submit', (e) => {
  const form = e.target.closest('form.scan-edit');
  if (!form) return;
  e.preventDefault();
  const q = (form.querySelector('input')?.value || '').trim();
  if (q) run(`search for ${q}`, 'text');
});

$('#scan-menu').addEventListener('click', (e) => {
  const it = e.target.closest('[data-scan-src]'); if (!it) return;
  closeScanMenu();
  const f = $(it.dataset.scanSrc === 'library' ? '#askscanpick' : '#askscanfile');
  f.value = ''; f.click();
});
$('#scan-menu').addEventListener('keydown', (e) => {
  const items = [...$('#scan-menu').querySelectorAll('[role="menuitem"]')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); closeScanMenu(true); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
  else if (e.key === 'Tab') closeScanMenu();
});
document.addEventListener('click', (e) => { if (!e.target.closest('#scan-menu, #cmd-scan')) closeScanMenu(); });
for (const id of ['#askscanfile', '#askscanpick']) $(id).addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f && M) scanFromAsk(f); });

/**
 * Delete moments from the timeline (Yun 2026-12-04). They go at once; the toast's Undo puts them back for 9 seconds.
 * Photos are deleted from the phone only when that time is up, so Undo brings a photo back too.
 */
let momentUndo = null;
let momentFinal = null;
function deleteMoments(ids) {
  if (momentFinal) momentFinal(); // an earlier delete can no longer be undone
  const gone = ids.map((id) => store.removeJournal(id)).filter(Boolean);
  if (!gone.length) return;
  const goneIds = new Set(gone.map((e) => e.id));
  state.turns = state.turns.filter((t) => !goneIds.has(t.journal) && !goneIds.has(t.receipt));
  for (const id of goneIds) { const held = state.scanSrcs.get(id); if (held) { try { held.src.close && held.src.close(); } catch { /* */ } state.scanSrcs.delete(id); } }
  if (state.nbEdit && goneIds.has(state.nbEdit.id)) state.nbEdit = null;
  state.nbSelect = null; state.flyerUrls = {};
  let timer = 0;
  const finalize = () => { clearTimeout(timer); momentFinal = null; momentUndo = null; for (const e of gone) if (e.photoId) photos.remove(e.photoId).catch(() => {}); };
  momentFinal = finalize;
  momentUndo = () => {
    clearTimeout(timer); momentFinal = null;
    store.restoreJournal(gone);
    state.turns = [...journalTurns(store.journal()), ...state.turns.filter((t) => !t.journal && !t.receipt)];
    toast(gone.length === 1 ? 'Moment restored.' : `${gone.length} moments restored.`);
    render(false);
  };
  timer = setTimeout(finalize, 9500);
  const notes = gone.filter((e) => e.type === 'note').length, pics = gone.length - notes;
  const what = [notes && `${notes} note${notes === 1 ? '' : 's'}`, pics && `${pics} photo${pics === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
  toast(`Deleted ${what}.`, { undo: true });
  render(false);
  main.querySelector('[data-act="nb-del"], [data-act="nb-select"]')?.focus();
}
// Swipe a Moments row left to delete it. Vertical drags scroll as usual (touch-action: pan-y); a short or slow
// horizontal drag springs back. Past a third of the row (or 96px), letting go deletes it, with Undo in the toast.
{
  let drag = null; let swallowClick = false;
  const reset = (row, animate = true) => { row.classList.toggle('nb-swipe-back', animate); row.style.removeProperty('--nb-swipe'); row.classList.remove('nb-swiping', 'nb-swipe-armed'); };
  main.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || state.nbSelect) return;
    const row = e.target.closest('.nb-row[data-swipe]');
    if (!row || e.target.closest('input, textarea, .nb-del')) return;
    drag = { row, id: row.dataset.swipe, x: e.clientX, y: e.clientY, pid: e.pointerId, on: false, dx: 0 };
  });
  main.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
      if (dx > -10 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      drag.on = true; drag.row.classList.remove('nb-swipe-back'); drag.row.classList.add('nb-swiping');
      try { drag.row.setPointerCapture(e.pointerId); } catch { /* */ }
    }
    drag.dx = Math.min(0, dx);
    drag.row.style.setProperty('--nb-swipe', `${drag.dx}px`);
    drag.row.classList.toggle('nb-swipe-armed', -drag.dx >= Math.max(96, drag.row.offsetWidth / 3));
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const { row, id, on, dx } = drag; drag = null;
    if (!on) return;
    swallowClick = true; setTimeout(() => { swallowClick = false; }, 400);
    if (e.type !== 'pointercancel' && -dx >= Math.max(96, row.offsetWidth / 3)) {
      row.classList.add('nb-swipe-back'); row.style.setProperty('--nb-swipe', `${-row.offsetWidth}px`);
      setTimeout(() => deleteMoments([id]), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
    } else reset(row);
  };
  main.addEventListener('pointerup', end);
  main.addEventListener('pointercancel', end);
  main.addEventListener('click', (e) => { if (swallowClick) { e.preventDefault(); e.stopPropagation(); swallowClick = false; } }, true);
}
async function removeEntry(id, { photoToo = true } = {}) {
  const e = store.removeJournal(id); if (!e) return;
  if (photoToo && e.photoId) await photos.remove(e.photoId).catch(() => {});
  state.turns = state.turns.filter((t) => t.journal !== id && t.receipt !== id);
  const held = state.scanSrcs.get(id); if (held) { try { held.src.close && held.src.close(); } catch { /* */ } state.scanSrcs.delete(id); }
  state.confirmDel = ''; state.flyerUrls = {};
  toast(e.type === 'note' ? 'Note removed from your log.' : 'Photo and log entry removed.');
  render(false);
}
async function deletePhotoOnly(id) {
  const e = store.journal().find((x) => x.id === id); if (!e || !e.photoId) return;
  await photos.remove(e.photoId).catch(() => {});
  const upd = store.updateJournal(id, { photoId: '' });
  for (const t of state.turns) if (t.journal === id) { t.photoId = ''; t.thumb = ''; t.entry = upd; }
  state.confirmDel = ''; state.flyerUrls = {};
  toast('Photo deleted. The log entry stays.'); render(false);
}
async function deleteAllPhotos() {
  await photos.clear().catch(() => {});
  for (const e of store.journal()) if (e.photoId) store.updateJournal(e.id, { photoId: '' });
  for (const t of state.turns) { if (t.journal) { t.photoId = ''; t.thumb = ''; } }
  state.flyerUrls = {};
  toast('All scan photos deleted.'); render(false);
}

/** Example entries (clearly labelled) so the Notes list and the flyer can be tried before there is a real log. */
function placeholderPhoto(label) {
  const c = document.createElement('canvas'); c.width = 480; c.height = 360; const g = c.getContext('2d');
  g.fillStyle = '#e8e2d4'; g.fillRect(0, 0, 480, 360);
  g.strokeStyle = '#ff5f05'; g.lineWidth = 6; g.setLineDash([18, 12]); g.strokeRect(12, 12, 456, 336);
  g.setLineDash([]); g.fillStyle = '#161616'; g.textAlign = 'center'; g.font = '700 34px system-ui, sans-serif'; g.fillText('EXAMPLE PHOTO', 240, 170); g.font = '500 24px system-ui, sans-serif'; g.fillText(label, 240, 210);
  return new Promise((res) => c.toBlob((b) => { c.width = 0; res(b); }, 'image/jpeg', 0.8));
}
async function seedExample() {
  for (const e of exampleEntries(M)) {
    if (e.photoId) { const b = await placeholderPhoto(`${e.type} (sample)`); await photos.add(e.photoId, b, e.at).catch(() => {}); }
    store.addJournal(e);
    if (e.type === 'note') continue;
    state.turns.push({ me: true, journal: e.id, entry: e, text: [''], photoId: e.photoId }, { me: false, receipt: e.id, entry: e, text: [receiptText(e)] });
  }
  toast('Example entries added. They are labelled EXAMPLE.'); render(false);
}
async function removeExamples() {
  for (const e of store.journal().filter((x) => x.example)) { if (e.photoId) await photos.remove(e.photoId).catch(() => {}); store.removeJournal(e.id); }
  state.turns = state.turns.filter((t) => !(t.entry && t.entry.example)); state.flyerUrls = {};
  toast('Example entries removed.'); render(false);
}

/** The Notes list (in Saved): newest first, a photo thumbnail, the match, an editable note, delete with confirmation. */
function logCardHtml(e) {
  const when = `${esc(fmtDay(e.at))} · ${esc(fmtTime(e.at))}`;
  const matchLine = e.match ? `<a href="#/${e.match.kind === 'person' ? 'person' : 'item'}/${esc(e.match.id)}">${esc(e.match.title)}</a>${e.match.sub ? `<span class="small muted"> · ${esc(e.match.sub)}</span>` : ''}` : (e.result && e.result.read && e.result.read.title ? `<b>${esc(e.result.read.title)}</b>${e.result.read.authors && e.result.read.authors.length ? `<span class="small muted"> · ${esc(e.result.read.authors.slice(0, 4).join(', '))}${e.result.read.authors.length > 4 ? ' et al.' : ''}</span>` : ''}<br><span class="small muted">Read from the poster; not in the programme</span>` : (e.type === 'note' ? '' : '<span class="small muted">No match</span>'));
  const pic = e.photoId ? `<img class="logphoto" data-photo="${esc(e.photoId)}" alt="Photo of the ${esc(e.type)} you scanned">` : `<div class="logphoto-none" aria-hidden="true">${TYPE_ICON[e.type] || '📝'}</div>`;
  const confirm = state.confirmDel === e.id
    ? `<div class="logconfirm" role="group" aria-label="Confirm delete"><strong>${e.type === 'note' ? 'Delete this note?' : 'Delete this photo?'}</strong>${e.photoId ? `<button class="btn sm danger" type="button" data-act="journal-del-photo" data-id="${esc(e.id)}">Delete photo only</button>` : ''}<button class="btn sm danger" type="button" data-act="journal-del-entry" data-id="${esc(e.id)}">${e.photoId ? 'Delete photo and entry' : 'Delete'}</button><button class="btn sm" type="button" data-act="journal-del-cancel">Cancel</button></div>` : '';
  return `<article class="card logcard" data-journal="${esc(e.id)}" aria-label="${esc(e.type)} logged ${when}">${pic}<div class="stack" style="gap:4px"><div class="row"><span class="badge type">${esc(e.type)}</span><span class="small muted">${when}</span>${e.example ? '<span class="tag-example">EXAMPLE</span>' : ''}</div><div>${matchLine}</div>
    <label class="sr-only" for="jn-${esc(e.id)}">${e.type === 'note' ? 'Note' : 'Your note on this photo'}</label><textarea class="input" id="jn-${esc(e.id)}" data-journal-note="${esc(e.id)}" placeholder="${e.type === 'note' ? 'Note' : 'Add a note about this'}" rows="2">${esc(e.text || '')}</textarea></div>
    <div class="logcard-actions">${e.example || e.type === 'note' ? '' : `<button class="btn sm ghost" type="button" data-act="journal-from-notes" data-id="${esc(e.id)}" aria-label="Remove this ${esc(e.type)} from Notes; it stays in Ask MoCHI">Remove from Notes</button>`}<button class="btn sm ghost" type="button" data-act="journal-del-ask" data-id="${esc(e.id)}" aria-label="Delete this ${esc(e.type)} entry">🗑 Delete</button></div>${confirm}</article>`;
}
function notesSectionHtml() {
  const list = notesEntries(store.journal()).slice().reverse();
  const waiting = store.journal().filter((e) => !inNotes(e)).length;
  const ended = conferenceEnded(M);
  const end = conferenceEnd(M);
  return `<section class="card" aria-labelledby="notes-h"><h2 id="notes-h">Notes and scans</h2>
    <p class="small muted">Photos of badges and posters, and notes, that you added from Ask MoCHI. It stays on this phone.</p>
    ${waiting ? `<p class="small">${waiting} ${waiting === 1 ? 'entry is' : 'entries are'} in Ask MoCHI and not added yet. <button class="btn sm ghost" type="button" data-act="open-ask-log">Open Ask MoCHI</button></p>` : ''}
    <p class="small">${ended ? 'The conference has ended: your flyer is ready.' : `Your flyer is ready after the conference (${esc(dateRange(M))}). You can make it any time to try it.`}</p>
    <div class="row"><button class="btn sm primary" type="button" data-act="make-flyer">✨ Make my flyer</button>${list.some((e) => e.photoId) ? '<button class="btn sm danger" type="button" data-act="photos-clear-ask">Delete all photos</button>' : ''}${list.some((e) => e.example) ? '<button class="btn sm" type="button" data-act="example-remove">Remove example entries</button>' : ''}</div></section>
  ${list.length ? list.map(logCardHtml).join('') : `<p class="empty">Nothing logged yet. In Ask MoCHI, tap the camera to log a badge or poster, or type “note …”.</p><div class="row"><button class="btn sm" type="button" data-act="example-add">Try an example log</button></div>`}${end ? '' : ''}`;
}

/** Flyer (core/flyer.js): the user's own log and saved items, on a printable page; PNG via canvas. */
function flyerModel() { return buildFlyer({ M, journal: notesEntries(store.journal()), saved: store.saved(), interests: store.interests(), planCount: store.planIds().length }); }
async function ensureFlyerUrls() {
  let changed = false;
  for (const id of flyerModel().photoIds) { if (!state.flyerUrls[id]) { const u = await photos.url(id).catch(() => null); if (u) { state.flyerUrls[id] = u; changed = true; } } }
  return changed;
}
// ---------- recap poster (WF9): one day while the conference runs, all of it once it has ended ----------
/** #/recap/day/N and #/recap/all pick the period; plain #/recap follows the clock. On the demo clock the conference is "running". */
function recapScope() {
  const [, , kind, n] = (location.hash || '').split('?')[0].split('/');
  if (kind === 'all') return { scope: 'all', day: 0 };
  if (kind === 'day' && M.days[Number(n)]) return { scope: 'day', day: Number(n) };
  return store.prefs().clock === 'live' && conferenceEnded(M) ? { scope: 'all', day: 0 } : { scope: 'day', day: clockNow().day };
}
function recapModel(sc = recapScope()) {
  return buildRecap({ M, planIds: store.planIds(), journal: store.journal(), ...sc, journalDay: recapJournalDay(M, { ...sc, clock: store.prefs().clock }) });
}
function viewRecap() {
  return recapHtml(recapModel(), { days: M.days, canShare: !!(navigator.canShare && typeof File !== 'undefined') });
}
async function exportRecapCard({ share = false } = {}) {
  const el = main.querySelector('#rc-card'); if (!el) return;
  const box = el.closest('.rc-share'); const hide = box.querySelector('#rc-hide').checked;
  const shown = (k) => box.querySelector(`[data-show="${k}"]`).checked;
  const fields = [...el.querySelectorAll('dl > div')].filter((d) => shown(d.dataset.f)).map((d) => ({ value: hide && !d.querySelector('dt').classList.contains('txt') ? '••' : d.querySelector('dt').textContent, label: d.querySelector('dd').textContent }));
  const c = drawRecapCard(document.createElement('canvas'), { title: el.dataset.title, sample: !!el.dataset.sample, head: shown('persona') ? el.dataset.head : '', foot: el.dataset.foot, colour: getComputedStyle(el).getPropertyValue('--rc-c').trim(), fields, format: box.querySelector('[name="rc-fmt"]:checked').value });
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  if (!blob) { toast('Could not make the image.'); return; }
  const name = `my-${M.edition.id}-recap.png`;
  if (share) {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: el.dataset.title }); return; } catch { /* cancelled: fall back to saving */ } }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Saved the recap card as a PNG.');
}

function viewFlyer() {
  const m = flyerModel(); const ended = conferenceEnded(M);
  const canShare = !!(navigator.canShare && typeof File !== 'undefined');
  return `<div class="noprint"><button class="btn sm ghost" type="button" data-act="open-notes">‹ Notes and scans</button></div>
  <h1>My flyer</h1>
  <p class="small muted noprint">${ended ? 'The conference has ended.' : `The conference runs ${esc(dateRange(M))}; the flyer is ready after it, and you can make it now to try it.`} Made on this phone from your own notes, photos and the programme. No AI service is used.</p>
  ${m.empty ? '<p class="empty noprint">Nothing to put on a flyer yet. Log a badge, a poster or a note in Ask MoCHI, or try the example log in Notes.</p>' : ''}
  <div class="row noprint"><button class="btn sm primary" type="button" data-act="flyer-print">🖨 Print / save as PDF</button><button class="btn sm" type="button" data-act="flyer-png">⤓ Save as PNG</button>${canShare ? '<button class="btn sm" type="button" data-act="flyer-share">Share</button>' : ''}</div>
  <div class="flyer-wrap">${flyerHtml(m, { photoUrls: state.flyerUrls })}</div>`;
}
async function exportFlyerPng({ share = false } = {}) {
  const m = flyerModel(); const imgs = {};
  for (const id of m.photoIds) { const b = await photos.blob(id).catch(() => null); if (b && window.createImageBitmap) imgs[id] = await createImageBitmap(b).catch(() => null); }
  const c = document.createElement('canvas'); drawFlyer(c, m, imgs);
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  const name = `my-${M.edition.id}-flyer${m.example ? '-EXAMPLE' : ''}.png`;
  c.width = 0; Object.values(imgs).forEach((i) => i && i.close && i.close());
  if (!blob) { toast('Could not make the PNG.'); return; }
  if (share) {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: m.title }); return; } catch { /* cancelled: fall back to saving */ } }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Saved the flyer as a PNG.');
}

async function boot() {
  if (!cfg.semanticAvailable && store.prefs().semantic) store.setPrefs({ semantic: false });
  applyPrefs();
  main.innerHTML = `<p class="muted" role="status">Loading the ${esc(EDITIONS[editionId].label)} programme…</p>`;
  if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
  try {
    M = await api.model();
    if (M.floors.length) await loadVenueHotspots(M.edition.id);
  } catch (err) {
    main.innerHTML = `<h1>Couldn't load the programme</h1><p role="alert">${esc(err.message)}</p><button class="btn primary" type="button" id="retry">Retry</button>`;
    $('#retry').addEventListener('click', () => location.reload());
    return;
  }
  store.useConference(M.conference.id);
  mySchedule.migrate();
  state.turns = journalTurns(store.journal());
  document.title = `MoCHI · ${M.edition.label}`;
  const banner = $('#banner');
  if (M.fallbackFrom) { banner.hidden = false; banner.textContent = `Couldn't load the ${EDITIONS[editionId].label} programme, so this shows ${M.edition.label}.`; }
  if (!navigator.onLine) { banner.hidden = false; banner.textContent = OFFLINE_MSG; }
  window.addEventListener('offline', () => { banner.hidden = false; banner.textContent = OFFLINE_MSG; });
  window.addEventListener('online', () => { banner.hidden = true; });
  if (S.synthesisSupported()) speechSynthesis.onvoiceschanged = () => { if (currentTab() === 'settings') render(false); };
  // Empty hash / first open lands on the Museum; old #/fun-facts links land on Connections (#124); #/today redirects to #/museum.
  if (!location.hash || location.hash === '#' || /^#\/fun-facts\b/.test(location.hash)) {
    history.replaceState(null, '', `${location.pathname}${location.search}${location.hash ? '#/connections' : '#/museum'}`);
  }
  try { await loadAuth(); } catch { /* signed out or sign-in not enabled */ }
  render(true);
  // spicy questions need coffee-snap.js (45 KB, matching + question templates; not the OCR engine): fetch it when idle
  (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => loadQuestionBank().catch(() => {}));
  (window.requestIdleCallback || ((f) => setTimeout(f, 800)))(() => ensureAbstracts().then(() => { if ((location.hash || '').includes('/item/')) render(false); }).catch(() => {}));
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (ev) => {
      const url = ev.data && ev.data.type === 'mochi-open' && ev.data.url;
      if (!url) return;
      try {
        const hash = new URL(url, location.href).hash;
        if (hash) location.hash = hash;
      } catch { /* */ }
    });
  }
  fetchPushStatus().then((s) => { const next = !!s.configured; const changed = state.pushConfigured !== next; state.pushConfigured = next; if (changed && currentTab() === 'settings') render(false); }).catch(() => { state.pushConfigured = false; });
  currentSubscription().then((sub) => sub && syncRemindersFromServer({ subscription: sub })).then((recs) => { if (recs && recs.length && (currentTab() === 'settings' || state.sched.seg === 'reminders')) render(false); }).catch(() => {});
  window.MoCHI = { run, store, api, model: () => M, answerAsk: (q, opts) => answerAsk(M, q, opts) }; // for tests and the console
}
boot();
