/**
 * A meetup's RSVP, comments and cancellation (#280; the cancelled state is #190's open decision).
 * Going is the seat people already take with Join; Not going is a name on the circle. Anyone signed in can comment
 * while it is still to come: "running late", "can't find the place". The bubbles are the discussions' own
 * (circle-discussions.js). Data: /api/v1/circle/circles/:id[/rsvp|/comments|/cancel] (server/circle.mjs).
 */
import { uiGlyph } from '../core/ui-glyphs.js';
import { commentListHtml, moderationIconHtml, talkHeadHtml, talkComposerHtml, talkAvatarHtml } from './circle-discussions.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, filled = false) => `<span class="ms-icon${filled ? ' is-filled' : ''}" aria-hidden="true">${uiGlyph(name)}</span>`;
export const COMMENT_MAX = 1000;
export const REASON_MAX = 200;

/** The Not going toggle: pressed when that is the viewer's answer; pressing it again clears the answer. */
export function notGoingHtml(c) {
  const on = c.rsvp === 'not_going';
  return `<button type="button" class="ms-btn ${on ? 'ms-btn--tonal' : 'ms-btn--text'} ms-hit" data-rsvp="${on ? 'none' : 'not_going'}" data-rsvp-for="${esc(c.id)}" aria-pressed="${on}">${icon('close')}Not going</button>`;
}

/** "Not going: Ana, Bo (you)" under who is going. */
export function notGoingLineHtml(c, me) {
  const list = c.notGoing || [];
  if (!list.length) return '';
  const names = list.map((p) => `${p.name || 'ORCID member'}${me?.orcid && p.orcid === me.orcid ? ' (you)' : ''}`);
  return `<p class="ms-going__more cm-not-going">Not going: ${esc(names.join(', '))}</p>`;
}

/** Cancelled, with the host's reason when the viewer may see it (the server leaves it out for everyone else). */
export function cancelledNoteHtml(c) {
  if (!c.cancelled) return '';
  return `<p class="cm-cancelled"><strong>Cancelled</strong>${c.cancelled.reason ? `<span class="cm-cancelled__reason">${esc(c.cancelled.reason)}</span>` : ''}</p>`;
}

export { commentCountLabel } from './circle-discussions.js';

/**
 * Comments under the meetup, in the comment area discussions use too (circle-discussions.js): the count with a sort
 * toggle, then the composer (your initials and a rounded field with Send), then the comments. comments is undefined
 * until the circle's own read comes back. draft: the viewer's unsent words, kept across redraws. note: the last message
 * about sending, if any. newestFirst: the list order.
 */
export function meetupTalkHtml(c, { me = null, draft = '', fresh = new Set(), note = '', newestFirst = true } = {}) {
  const comments = Array.isArray(c.comments) ? c.comments : null;
  const count = comments ? comments.length : Number(c.commentCount) || 0;
  const id = esc(c.id);
  // Anyone signed in comments while the meetup is still to come and not cancelled; signed out, a way to sign in instead.
  const open = !c.cancelled && !c.past;
  const canWrite = Boolean(me && c.canComment && open);
  const signin = !me && open;
  if (!count && !canWrite && !signin) return '';
  const attrs = { delete: 'data-delete-comment', report: 'data-report-comment' };
  const ordered = comments && newestFirst ? [...comments].reverse() : comments;
  let list = '';
  if (ordered?.length) list = commentListHtml(ordered, { fresh, actions: (x) => moderationIconHtml(x, { me, subject: 'comment', id: x.id, attrs }) });
  else if (count) list = '<p class="cd-meta" role="status">Loading comments…</p>';
  let compose = '';
  if (canWrite) compose = talkComposerHtml({ form: `data-comment-form="${id}"`, inputId: 'cm-reply', avatar: talkAvatarHtml(me), draft, maxlength: COMMENT_MAX });
  else if (signin) compose = `<p class="ms-signin cm-signin"><button type="button" class="linkish" data-talk-signin="${id}">Sign in to comment</button></p>`;
  return `<section class="cm-talk" aria-labelledby="cm-talk-h">
    ${talkHeadHtml(count, { headingId: 'cm-talk-h', newestFirst })}
    ${compose}
    ${list}
    <p class="cd-meta" id="cm-talk-status" role="status">${esc(note)}</p>
  </section>`;
}

/** The host's Cancel sheet: an optional reason, shown to the people who were going. */
export function cancelDialogHtml(c) {
  return `<form class="cd-form" id="cm-cancel-form" data-cancel-id="${esc(c.id)}">
    <h2 class="ms-section-title" id="cm-cancel-h" tabindex="-1" autofocus>Cancel “${esc(c.title)}”?</h2>
    <label class="cp-label" for="cm-cancel-reason">Reason <span class="cp-opt">optional</span></label>
    <textarea id="cm-cancel-reason" class="cp-input" rows="3" maxlength="${REASON_MAX}" aria-describedby="cm-cancel-who"></textarea>
    <p class="cd-meta" id="cm-cancel-who">Everyone sees it is cancelled. The reason is shown to the people who were going.</p>
    <p class="cd-meta" id="cm-cancel-error" role="status"></p>
    <div class="circle-dialog-actions">
      <button type="submit" class="ms-btn ms-btn--filled ms-hit">Cancel circle</button>
      <button type="button" class="ms-btn ms-btn--text ms-hit" data-keep-circle>Keep it</button>
    </div>
  </form>`;
}

/**
 * Is a cancelled circle listed for this viewer? Only for the people it concerns: the host, anyone who answered or marked
 * interest, and anyone who saved it on this device. Everyone else no longer sees it.
 */
export function cancelledShown(c, { saved = false } = {}) {
  if (!c.cancelled) return true;
  return Boolean(saved || c.mine || c.joined || c.rsvp || c.interested);
}

/** The server's copy replaces ours; comments and reactions it did not send are kept. */
export function mergeCircle(prev, next) {
  if (!prev) return next;
  return { ...next, ...(next.comments === undefined && prev.comments !== undefined && next.commentCount === prev.commentCount ? { comments: prev.comments } : {}),
    ...(next.reactions === undefined ? { reactions: prev.reactions } : {}) };
}

/** Saved circles that were cancelled since this device last said so: one line each. */
export function cancelNotices(savedEntries, circles, seen = new Set()) {
  const out = [];
  for (const e of savedEntries || []) {
    const c = String(e?.id || '').startsWith('circle:') ? (circles || []).find((x) => `circle:${x.id}` === e.id) : null;
    if (!c?.cancelled || seen.has(c.id)) continue;
    out.push({ id: c.id, text: `“${c.title}” was cancelled.${c.cancelled.reason ? ` ${c.cancelled.reason}` : ''}` });
  }
  return out;
}
