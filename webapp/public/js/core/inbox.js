/**
 * The bell inbox: circle notifications from the server (api/v1/circle/inbox: someone joined a circle you host; new
 * comments on a meetup you host, answered or commented on, or replies in an online discussion you started or replied
 * in, one row per meetup or discussion) and reminders whose time has come
 * (this device only). The red dot on the bell means "something new", not "reminders are set".
 *
 * The rules and the HTML are pure (shared with the tests). createInbox() is the small controller app.js uses:
 * it owns the popover under the bell, the polling and the timer to the next reminder. Nothing touches the
 * DOM at import.
 */
import { uiGlyph } from './ui-glyphs.js';

export const SEEN_KEY = 'mochi.inbox.seen';
export const DUE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const POLL_MS = 60 * 1000;
const API = 'api/v1/circle';
/** The server's message kinds this inbox shows; anything newer is left out until the app knows how to word it. */
const KINDS = new Set(['circle-join', 'circle-comment', 'discussion-comment']);
const MAX_TIMEOUT = 2 ** 31 - 1;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ms = (iso) => (iso ? Date.parse(iso) : NaN);

/** Reminders that have fired in the last 24 h. `seen` is { [sessionId]: fireAtIso }: a moved reminder is new again. */
export function dueReminders(reminders, { now = Date.now(), seen = {} } = {}) {
  const out = [];
  for (const r of reminders || []) {
    const at = ms(r?.fireAt);
    if (!r?.sessionId || !Number.isFinite(at) || at > now || at <= now - DUE_WINDOW_MS) continue;
    out.push({ id: String(r.sessionId), fireAt: r.fireAt, unread: (seen || {})[r.sessionId] !== r.fireAt });
  }
  return out;
}

/** Milliseconds of the soonest reminder still to come, or null. */
export function nextFireAt(reminders, now = Date.now()) {
  let next = null;
  for (const r of reminders || []) {
    const at = ms(r?.fireAt);
    if (Number.isFinite(at) && at > now && (next === null || at < next)) next = at;
  }
  return next;
}

export function loadSeen(storage) {
  try {
    const raw = JSON.parse(storage.getItem(SEEN_KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'string'));
  } catch { return {}; }
}

export function saveSeen(storage, seen) {
  try { storage.setItem(SEEN_KEY, JSON.stringify(seen || {})); } catch { /* private mode or full: the dot comes back next time */ }
}

/** `seen` after the person has looked at `due`; entries for reminders that no longer exist are dropped. */
export function markSeen(seen, due, reminders) {
  const alive = new Set((reminders || []).map((r) => String(r.sessionId)));
  const next = Object.fromEntries(Object.entries(seen || {}).filter(([id]) => alive.has(id)));
  for (const d of due || []) next[d.id] = d.fireAt;
  return next;
}

export function relativeTime(at, now = Date.now()) {
  if (!Number.isFinite(at)) return '';
  const min = Math.floor(Math.max(0, now - at) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h ago`;
  return `${Math.floor(min / 1440)} d ago`;
}

/** "Bo commented on Lunch." for one unread comment; "3 new comments on Lunch." once several have come in. */
export function commentText(j) {
  const n = Math.max(1, Number(j?.count) || 0);
  const title = j?.circleTitle || j?.discussionTitle || (j?.kind === 'discussion-comment' ? 'a discussion' : 'a circle');
  return n === 1 ? `${j?.actorName || 'Someone'} commented on ${title}.` : `${n} new comments on ${title}.`;
}

/**
 * One list, newest first. `titleOf(id)` gives { title, time, place, href, startMs? } for a reminder's session
 * or circle (null when it is no longer known).
 */
export function inboxItems({ joins = [], due = [], titleOf = () => null, now = Date.now() } = {}) {
  const items = [];
  for (const j of joins || []) {
    const at = ms(j.at);
    const comment = j.kind === 'circle-comment' || j.kind === 'discussion-comment';
    items.push({
      key: comment ? `comment:${j.id}:${Number(j.count) || 1}` : `join:${j.id}`, // a row that gathers more comments is redrawn
      kind: comment ? 'comment' : 'join',
      text: comment ? commentText(j) : `${j.actorName || 'Someone'} joined ${j.circleTitle || 'your circle'}.${j.full ? ' It is full now.' : ''}`,
      sub: relativeTime(at, now),
      at: Number.isFinite(at) ? at : 0,
      unread: !j.readAt,
      href: j.kind === 'discussion-comment' ? `#/circle/discussions/${encodeURIComponent(j.discussionId ?? '')}` : `#/circle/circles/${encodeURIComponent(j.circleId ?? '')}`,
    });
  }
  for (const d of due || []) {
    const t = titleOf(d.id);
    const started = t && Number.isFinite(t.startMs) && t.startMs <= now;
    items.push({
      key: `reminder:${d.id}`,
      kind: 'reminder',
      text: t ? `${t.title}${t.time ? ` ${started ? 'started' : 'starts'} at ${t.time}` : ''}` : 'Reminder',
      sub: (t && t.place) || '',
      at: ms(d.fireAt),
      unread: !!d.unread,
      href: (t && t.href) || '#/schedule',
    });
  }
  return items.sort((a, b) => b.at - a.at);
}

export const unreadCount = (items) => (items || []).filter((i) => i.unread).length;
export const bellLabel = (n) => `Inbox and reminders${n > 0 ? ` (${n} new)` : ''}`;

export function inboxHtml(items, { signedIn = false, reminderCount = 0 } = {}) {
  const rows = (items || []).map((i) => {
    const href = String(i.href || '').startsWith('#/') ? i.href : '#/schedule';
    return `<li><a class="inbox-row${i.unread ? ' is-unread' : ''}" href="${esc(href)}">
      <span class="inbox-icon" aria-hidden="true">${uiGlyph(i.kind === 'join' ? 'group_add' : i.kind === 'comment' ? 'forum' : 'notifications')}</span>
      <span class="inbox-body"><span class="inbox-text">${esc(i.text)}</span>${i.sub ? `<span class="inbox-sub">${esc(i.sub)}</span>` : ''}</span>
      ${i.unread ? '<span class="inbox-new"><span class="inbox-dot" aria-hidden="true"></span><span class="inbox-sr">New</span></span>' : ''}</a></li>`;
  }).join('');
  return `<div class="inbox-pop ms-scope" role="dialog" aria-label="Inbox" aria-modal="true" tabindex="-1">
    <h2 class="inbox-head">Inbox</h2>
    ${rows ? `<ul class="inbox-list">${rows}</ul>` : '<p class="inbox-empty">No new messages.</p>'}
    ${signedIn ? '' : '<p class="inbox-note">Sign in to hear when people join your circles.</p>'}
    <button type="button" class="inbox-foot" data-my-reminders>My reminders (${Number(reminderCount) || 0})</button>
    <button type="button" class="inbox-close inbox-sr" data-inbox-close>Close inbox</button>
  </div>`;
}

/** The profile icon's name: "Settings", plus the count of new messages and reminders (#217). */
export const profileLabel = (n) => `Settings${n > 0 ? `, ${n} new ${n === 1 ? 'message' : 'messages'}` : ''}`;

/** The inbox as a card on the profile page (#217: it was the bell's popover). Same rows, no dialog, no Close. */
export function inboxSectionHtml(items, { signedIn = false, reminderCount = 0 } = {}) {
  const pop = inboxHtml(items, { signedIn, reminderCount });
  return pop
    .replace(/^<div class="inbox-pop ms-scope" role="dialog" aria-label="Inbox" aria-modal="true" tabindex="-1">/, '<section class="card inbox-card ms-scope" id="inbox-card" aria-labelledby="inbox-h">')
    .replace('<h2 class="inbox-head">Inbox</h2>', '<h2 class="inbox-head" id="inbox-h">Inbox</h2>')
    .replace(/\s*<button type="button" class="inbox-close inbox-sr" data-inbox-close>Close inbox<\/button>/, '')
    .replace('Sign in to hear when people join your circles.', 'Sign in above to hear when people join your circles.')
    .replace(/<\/div>\s*$/, '</section>');
}

/**
 * The bell controller. `reminders()` returns the reminder records ({ sessionId, fireAt }); `titleOf` as in
 * inboxItems; `onMyReminders` opens the reminder list. Call refresh() whenever reminders may have changed.
 */
export function createInbox({ bell: bellEl = null, badge = null, label = bellLabel, host, reminders, titleOf, onMyReminders, activeCount = null, storage, fetchImpl, doc = document, win = window, now = () => Date.now() }) {
  const doFetch = fetchImpl || ((...a) => win.fetch(...a));
  // `badge` (#217): the profile icon only shows the dot and count; the inbox itself is a card on the profile page.
  const bell = bellEl || badge;
  const popover = Boolean(bellEl);
  const dot = bell.querySelector('.reminders-dot');
  let inline = null;
  let joins = [];
  let signedIn = null; // null: not known yet; false: signed out (the server or the app said so): no polling
  let gen = 0; // goes up when the account may have changed: an answer to an earlier request is not used
  let pop = null;
  let pollTimer = 0;
  let dueTimer = 0;

  const list = () => { try { return reminders() || []; } catch { return []; } };
  const countOf = (recs) => { try { return typeof activeCount === 'function' ? activeCount(recs) : recs.length; } catch { return recs.length; } };
  const due = (recs) => dueReminders(recs, { now: now(), seen: loadSeen(storage) });
  const itemsNow = (recs) => inboxItems({ joins, due: due(recs), titleOf, now: now() });

  function armDueTimer(recs) {
    win.clearTimeout(dueTimer);
    dueTimer = 0;
    const next = nextFireAt(recs, now());
    if (next !== null && !doc.hidden) dueTimer = win.setTimeout(refresh, Math.min(MAX_TIMEOUT, next - now() + 500));
  }

  function refresh() {
    const recs = list();
    if (inline && !inline.isConnected) inline = null;
    if (pop) draw(recs); // what is on screen counts as read
    const viewingInline = inline && inline.closest?.('details')?.open !== false;
    if (viewingInline) drawInline(recs);
    const n = pop || viewingInline ? 0 : unreadCount(itemsNow(recs));
    if (dot) dot.hidden = n === 0;
    bell.setAttribute('aria-label', label(n));
    if (popover) {
      bell.setAttribute('title', 'Inbox and reminders');
      bell.setAttribute('aria-haspopup', 'dialog');
      bell.setAttribute('aria-expanded', String(!!pop));
    }
    armDueTimer(recs);
  }

  /** Mark what is shown as read: join messages on the server, due reminders on this device. */
  function markShownRead(recs) {
    const unreadJoins = joins.filter((j) => !j.readAt);
    if (unreadJoins.length) {
      const readAt = new Date(now()).toISOString();
      const ids = unreadJoins.map((j) => j.id);
      joins = joins.map((j) => (j.readAt ? j : { ...j, readAt }));
      const mine = gen;
      doFetch(`${API}/inbox/read`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) })
        .then((res) => { if (mine === gen && (res.status === 401 || res.status === 403)) { signedOut(); refresh(); } })
        .catch(() => { /* offline: the server still has them unread, so they come back with the next fetch */ });
    }
    const dueNow = due(recs);
    if (dueNow.some((d) => d.unread)) saveSeen(storage, markSeen(loadSeen(storage), dueNow, recs));
  }

  /** The profile page's Inbox card: same rows; new ones keep their "New" mark while the page is open. */
  function drawInline(recs) {
    const items = itemsNow(recs);
    const key = items.map((i) => i.key).join('|');
    if (inline.dataset.key !== key || inline.dataset.signedIn !== String(signedIn === true)) {
      const fresh = new Set((inline.dataset.fresh || '').split('|').filter(Boolean));
      items.forEach((i) => { if (i.unread) fresh.add(i.key); else if (fresh.has(i.key)) i.unread = true; });
      inline.innerHTML = inboxSectionHtml(items, { signedIn: signedIn === true, reminderCount: countOf(recs) });
      inline.dataset.key = key;
      inline.dataset.signedIn = String(signedIn === true);
      inline.dataset.fresh = [...fresh].join('|');
    }
    markShownRead(recs);
  }

  /** Show the inbox in `el` (a slot on the profile page). It stays live until the page is left. */
  function mountInline(el) {
    if (!el) return;
    if (inline === el) { refresh(); return; }
    inline = el;
    delete el.dataset.key;
    el.addEventListener('click', (e) => { if (e.target.closest('[data-my-reminders]')) onMyReminders?.(); });
    refresh();
    if (signedIn !== false) load();
  }

  /** Fill the open popover and mark what it shows as read (rows keep their "New" mark for this viewing). */
  function draw(recs) {
    const items = itemsNow(recs);
    const key = items.map((i) => i.key).join('|');
    if (pop.dataset.key !== key || pop.dataset.signedIn !== String(signedIn === true)) {
      const hadFocus = pop.contains(doc.activeElement);
      const fresh = new Set((pop.dataset.fresh || '').split('|').filter(Boolean));
      items.forEach((i) => { if (i.unread) fresh.add(i.key); else if (fresh.has(i.key)) i.unread = true; });
      const tmp = doc.createElement('div');
      tmp.innerHTML = inboxHtml(items, { signedIn: signedIn === true, reminderCount: countOf(recs) });
      const next = tmp.firstElementChild;
      next.dataset.key = key;
      next.dataset.signedIn = String(signedIn === true);
      next.dataset.fresh = [...fresh].join('|');
      pop.replaceWith(next);
      pop = next;
      if (hadFocus) pop.focus();
    }
    const unreadJoins = joins.filter((j) => !j.readAt);
    if (unreadJoins.length) {
      const readAt = new Date(now()).toISOString();
      const ids = unreadJoins.map((j) => j.id);
      joins = joins.map((j) => (j.readAt ? j : { ...j, readAt }));
      const mine = gen;
      doFetch(`${API}/inbox/read`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) })
        .then((res) => { if (mine === gen && (res.status === 401 || res.status === 403)) { signedOut(); refresh(); } })
        .catch(() => { /* offline: the server still has them unread, so they come back with the next fetch */ });
    }
    const dueNow = due(recs);
    if (dueNow.some((d) => d.unread)) saveSeen(storage, markSeen(loadSeen(storage), dueNow, recs));
  }

  function onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }
  function onPointer(e) {
    if (pop.contains(e.target) || bell.contains(e.target)) return;
    close();
  }
  function onFocusOut(e) {
    const to = e.relatedTarget;
    if (to && !pop.contains(to) && !bell.contains(to)) close({ focus: false });
  }
  function onPopClick(e) {
    if (e.target.closest('[data-inbox-close]')) { close(); return; }
    if (e.target.closest('[data-my-reminders]')) { close(); onMyReminders?.(); return; }
    // Close after the link has been followed: a link taken off the page does not navigate.
    if (e.target.closest('a.inbox-row')) win.setTimeout(() => close({ focus: false }), 0);
  }
  const onHash = () => close({ focus: false });

  function open() {
    if (pop) return;
    pop = doc.createElement('div');
    (host || bell.closest('.app') || doc.body).appendChild(pop);
    refresh();
    doc.addEventListener('keydown', onKey, true);
    doc.addEventListener('pointerdown', onPointer, true);
    doc.addEventListener('focusout', onFocusOut, true);
    doc.addEventListener('click', onPopClick, true);
    win.addEventListener('hashchange', onHash);
    pop.focus();
    if (signedIn !== false) load();
  }

  function close({ focus = true } = {}) {
    if (!pop) return;
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onPointer, true);
    doc.removeEventListener('focusout', onFocusOut, true);
    doc.removeEventListener('click', onPopClick, true);
    win.removeEventListener('hashchange', onHash);
    const el = pop;
    pop = null;
    el.remove();
    refresh();
    if (focus) bell.focus();
  }

  /** Join messages belong to one account: they go the moment it is signed out, not at the next answer. */
  function signedOut() {
    gen++;
    signedIn = false;
    joins = [];
    stopPolling();
  }
  function stopPolling() { win.clearInterval(pollTimer); pollTimer = 0; }
  /** Polling runs while the page is visible and not known to be signed out, whatever the last request did. */
  function startPolling() {
    if (pollTimer || signedIn === false || doc.hidden) return;
    pollTimer = win.setInterval(load, POLL_MS);
  }

  /**
   * Ask the server for join messages. 401 or 403 (or no such route on a static host) means signed out: stop asking.
   * A network error or a 5xx keeps what we have; the interval tries again.
   */
  async function load() {
    if (doc.hidden || signedIn === false) return;
    const mine = gen;
    try {
      const res = await doFetch(`${API}/inbox`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (mine !== gen) return;
      if (res.status === 401 || res.status === 403 || res.status === 404) signedOut();
      else if (res.ok) {
        const body = await res.json();
        if (mine !== gen) return;
        joins = Array.isArray(body?.items) ? body.items.filter((i) => i && i.id && (!i.kind || KINDS.has(i.kind))) : [];
        signedIn = true;
      }
    } catch { /* offline: keep what we have and try again on the next tick */ }
    refresh();
  }

  function onVisibility() {
    if (doc.hidden) { stopPolling(); win.clearTimeout(dueTimer); dueTimer = 0; return; }
    refresh();
    startPolling();
    load();
  }

  /** The app says the account changed. false: signed out, forget the messages now. true: ask again for the new account. */
  function setSignedIn(on) {
    signedOut();
    if (on) { signedIn = null; startPolling(); load(); }
    refresh();
  }

  function start() {
    doc.addEventListener('visibilitychange', onVisibility);
    refresh();
    startPolling();
    load();
  }

  return { start, refresh, toggle: () => (pop ? close() : open()), open, close, load, setSignedIn, mountInline, isOpen: () => !!pop };
}
