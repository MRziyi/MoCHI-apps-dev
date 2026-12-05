import { uiGlyph } from '../core/ui-glyphs.js';
import { personHue } from '../core/circles.js';

const PATH = '#/circle/discussions';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const idPath = (id) => encodeURIComponent(id);
const localTime = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const isClosed = (thread, now) => thread.status === 'closed' || Boolean(thread.closesAt && Date.parse(thread.closesAt) <= now);
const icon = (name) => `<span class="ms-icon" aria-hidden="true">${uiGlyph(name)}</span>`;
/** The round back button, as on a meetup's page. */
export const BACK_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7"/></svg>';
const backLink = `<div class="ms-detail__bar"><a href="${PATH}" class="ms-roundbtn ms-back ms-hit" aria-label="Back to Discussions">${BACK_SVG}</a></div>`;

/**
 * The page title, the Meetups / Online discussions tabs and, at the end of that row, the + that posts on the open tab
 * (signed out, it opens the sign-in sheet). live: a discussion is open, so the Online discussions tab carries a green dot.
 */
export function circleHeadHtml(online = false, { live = false } = {}) {
  const tab = (href, label, on, extra = '') => `<a class="ms-tab" href="${href}"${on ? ' aria-current="page"' : ''}>${label}${extra}</a>`;
  const dot = live ? '<span class="cd-live circle-tab-live" aria-hidden="true"></span><span class="sr-only">, open now</span>' : '';
  const add = online ? 'data-start-discussion aria-label="Start a discussion"' : 'data-post aria-label="Post a circle"';
  return `<h1 id="circle-h" class="ms-page-title">Circles</h1>
    <div class="circle-tabbar"><nav class="ms-tabs circle-tabs" aria-label="Circles">${tab('#/circle', 'Meetups', !online)}${tab(PATH, 'Online discussions', online, dot)}</nav>
      <button type="button" class="ms-iconbtn ms-hit circle-add" ${add}>${icon('add')}</button></div>`;
}

/** A discussion started from the post sheet ("Online discussion"): its words wait here while the tab opens. */
export const DISCUSSION_DRAFT_KEY = 'mochi.circle.discussionDraft';
const demoParticipants = [
  { name: 'Mina', reply: 'Could we check whether people still remember the steps a week later?' },
  { name: 'Theo', reply: 'I’d compare fading the suggestions gradually with removing them all at once.' },
];

function statusHtml(thread, now) {
  if (isClosed(thread, now)) return '<div class="cd-meta cd-status"><span class="cd-state">Closed</span></div>';
  return `<div class="cd-meta cd-status"><span class="cd-state">Open</span>${thread.closesAt ? `<span>· Closes ${esc(localTime(thread.closesAt))}</span>` : ''}<span class="cd-live" aria-hidden="true"></span></div>`;
}

export function discussionListHtml(threads, now = Date.now()) {
  const sorted = [...threads].sort((a, b) => Number(isClosed(a, now)) - Number(isClosed(b, now)) || b.createdAt.localeCompare(a.createdAt));
  const list = !threads.length ? '<p class="ms-empty">No discussions yet.</p>' : `<ul class="cd-list">${sorted.map((t) => `<li class="ms-item cd-card">
    ${statusHtml(t, now)}
    <h2 class="ms-item__title"><a class="ms-open" href="${PATH}/${idPath(t.id)}">${esc(t.title)}</a></h2>
    <p class="ms-item__text">${esc(t.excerpt)}</p>
    <div class="ms-metas"><span class="ms-meta">${esc(t.authorName)}</span><span class="ms-meta">${icon('forum')}${t.commentCount} ${t.commentCount === 1 ? 'comment' : 'comments'}</span></div>
  </li>`).join('')}</ul>`;
  return `${circleHeadHtml(true, { live: threads.some((t) => !isClosed(t, now)) })}${list}`;
}

/**
 * Delete (your own) or Report (someone else's): one icon button with its name for screen readers, 44 px to tap (#280).
 * attrs: the data attributes the page's click handler reads, { delete, report }.
 */
export function moderationIconHtml(item, { me, subject, id = '', attrs = { delete: 'data-delete-discussion', report: 'data-report-discussion' } }) {
  if (!me) return '';
  const del = Boolean(item.canDelete);
  return `<button class="ms-iconbtn ms-hit cd-act" type="button" ${del ? attrs.delete : attrs.report}="${esc(id)}" aria-label="${del ? 'Delete' : 'Report'} ${esc(subject)}">${icon(del ? 'delete' : 'flag')}</button>`;
}
const moderationButtons = (thread, comment, me) => moderationIconHtml(comment || thread, { me, subject: comment ? 'comment' : 'discussion', id: comment?.id || '' });

/** Bubble colours: a fixed set, handed out in turn as each new person speaks (and to someone typing who has not yet). */
export const BUBBLE_COLORS = 5;
export function bubbleColors(names) {
  const map = new Map();
  for (const name of names) if (!map.has(name)) map.set(name, map.size % BUBBLE_COLORS);
  return map;
}
const bubbleStyle = (colors, name) => ` style="--cd-hue: var(--cd-hue-${colors.get(name) ?? 0})"`;
/**
 * Replies as bubbles, indented under what they answer. Shared by discussions and meetups (#280).
 * actions(comment): the bubble's icon button (delete or report), if any.
 */
export function commentListHtml(comments, { fresh = new Set(), actions = () => '', colors = bubbleColors(comments.map((c) => c.authorName)) } = {}) {
  return `<ol class="cd-comment-list">${comments.map((c) => `<li class="cd-bubble${fresh.has(c.id) ? ' cd-comment-new' : ''}" data-comment-id="${esc(c.id)}"${bubbleStyle(colors, c.authorName)}>
    <div class="cd-bubble__head"><span class="cd-bubble__by"><span class="cd-bubble__name">${esc(c.authorName)}</span>${c.host ? ' · Host' : ''}${c.demo ? ' · Demo' : ''} · <time datetime="${esc(c.createdAt)}">${esc(localTime(c.createdAt))}</time></span>${actions(c)}</div>
    <p class="cd-body">${esc(c.body)}</p>
  </li>`).join('')}</ol>`;
}
/* ── The comment area shared by meetups (circle-meetup.js) and discussions: "N comments" with the sort toggle, then the
   viewer's initials and a rounded grey field with Send, then the comments. ── */
const SVG = (d, w = 24) => `<svg class="cm-svg" viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const SORT_SVG = SVG('<path d="M4 7h16M7 12h10M10 17h4"/>', 22);

/** "1 comment", "4 comments". */
export const commentCountLabel = (n) => `${n} ${n === 1 ? 'comment' : 'comments'}`;

/** The count as the section heading, with the sort toggle once there are two. sortAttr: what the page's click handler reads. */
export function talkHeadHtml(count, { headingId, newestFirst = true, sortAttr = 'data-talk-sort' } = {}) {
  const sort = count > 1
    ? `<button type="button" class="cm-sort ms-hit" ${sortAttr} aria-pressed="${newestFirst}" aria-label="${newestFirst ? 'Newest first. Show oldest first' : 'Oldest first. Show newest first'}" title="${newestFirst ? 'Newest first' : 'Oldest first'}">${SORT_SVG}</button>`
    : '';
  return `<div class="cm-talk__head"><h2 id="${esc(headingId)}" class="cm-talk__count">${esc(commentCountLabel(count))}</h2>${sort}</div>`;
}

/** The viewer's initials in their own colour, beside the field. */
export const talkAvatarHtml = (me) => {
  if (!me) return '';
  const initials = String(me.name || '').split(/\s+/).filter(Boolean).map((part) => [...part][0]).slice(0, 2).join('').toUpperCase() || '?';
  return `<span class="ms-avatar ms-avatar--person ms-hue ms-h${personHue(me)} cm-me" aria-hidden="true">${esc(initials)}</span>`;
};

/**
 * The composer. form: the form's attributes; inputId / sendAttr / sendLabel: what the page's handlers read.
 */
export function talkComposerHtml({ form, inputId, avatar = '', draft = '', maxlength = 1000, label = 'Comment', sendAttr = 'data-send-comment', sendLabel = 'Post comment' } = {}) {
  return `<form class="cm-compose" ${form}>
      ${avatar}
      <div class="cm-field">
        <label class="sr-only" for="${esc(inputId)}">${esc(label)}</label>
        <textarea id="${esc(inputId)}" rows="1" maxlength="${maxlength}" placeholder="Share your thoughts...">${esc(draft)}</textarea>
        <button class="cd-send" type="submit" aria-label="${esc(sendLabel)}" ${sendAttr}${draft.trim() ? '' : ' disabled'}>${icon('send')}</button>
      </div>
    </form>`;
}

const typingBubbleHtml = (name, colors) => `<li class="cd-bubble cd-bubble--typing"${bubbleStyle(colors, name)}><span class="cd-bubble__name">${esc(name)}</span><span class="cd-typing-dots"><i></i><i></i><i></i></span></li>`;
export function typingBubblesHtml(names, colors) {
  return names.map((name) => typingBubbleHtml(name, colors)).join('');
}

/**
 * One discussion: the prompt, then the comment area (as on a meetup). Anyone signed in replies until it closes; signed
 * out, a sign-in link takes the field's place. reply: the unsent words, kept across redraws (and shown read-only once
 * it closes). newestFirst: the list order.
 */
export function discussionThreadHtml(thread, { now = Date.now(), me = null, reply = '', fresh = new Set(), demo = false, newestFirst = true } = {}) {
  const closed = isClosed(thread, now);
  const colors = bubbleColors(thread.comments.map((c) => c.authorName));
  const ordered = newestFirst ? [...thread.comments].reverse() : thread.comments;
  const list = ordered.length ? commentListHtml(ordered, { fresh, colors, actions: (c) => (c.demo ? '' : moderationButtons(thread, c, me)) }) : '';
  // Someone typing shows where the next comment will appear: on top when the newest come first.
  const typingList = closed ? '' : '<ol class="cd-comment-list cd-typing-list" aria-hidden="true"></ol>';
  const compose = closed ? ''
    : me || demo ? talkComposerHtml({ form: 'id="cd-reply-form"', inputId: 'cd-reply', avatar: talkAvatarHtml(me || { name: 'You' }), draft: reply, label: 'Your reply',
      sendAttr: 'data-send-reply', sendLabel: 'Post reply' })
    : '<p class="ms-signin cm-signin"><button type="button" class="linkish" data-discussion-reply>Sign in to comment</button></p>';
  return `${backLink}
    <article class="ms-detail cd-thread">
      ${statusHtml(thread, now)}
      <h1 id="cd-title" class="ms-page-title" tabindex="-1">${esc(thread.title)}</h1>
      <div class="cd-byline"><p class="cd-meta">${esc(thread.authorName)} · <time datetime="${esc(thread.createdAt)}">${esc(localTime(thread.createdAt))}</time></p>${moderationButtons(thread, null, me)}</div>
      <p class="cd-body">${esc(thread.body)}</p>
      <section class="cd-comments cm-talk" aria-labelledby="cd-comments-title">
        ${talkHeadHtml(thread.comments.length, { headingId: 'cd-comments-title', newestFirst, sortAttr: 'data-thread-sort' })}
        ${demo ? '<p class="cd-meta">Demo participants · Mina and Theo</p>' : ''}
        ${compose}
        ${closed ? `<p class="cd-meta">This discussion is closed to replies.</p>${reply ? `<label class="cp-label" for="cd-draft-reply">Your draft reply</label><textarea id="cd-draft-reply" class="cp-input" rows="4" readonly>${esc(reply)}</textarea>` : ''}` : ''}
        ${newestFirst ? typingList : ''}${list}${newestFirst ? '' : typingList}
      </section>
    </article>`;
}

/** What floats above the tab bar while a discussion is open: "Mina replied", the typing line for screen readers, errors. */
function replyDockHtml() {
  return `<div class="cd-dock" hidden>
    <button class="cd-popup" type="button" data-view-reply hidden></button>
    <p class="sr-only cd-reply-announcement" role="status"></p>
    <div class="cd-typing" role="status" hidden>
      <span class="cd-typing-name"></span><span class="cd-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>
    <p class="cd-dock-status" role="status" hidden></p>
  </div>`;
}

function composeHtml() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `<dialog id="cd-compose" class="circle-dialog cd-compose" aria-labelledby="cd-compose-title">
    <form class="cd-form" id="cd-compose-form">
      <h2 class="ms-section-title" id="cd-compose-title">Start a discussion</h2>
      <label class="cp-label" for="cd-new-title">Title</label>
      <input id="cd-new-title" class="cp-input" required minlength="3" maxlength="80">
      <label class="cp-label" for="cd-new-body">Discussion prompt</label>
      <textarea id="cd-new-body" class="cp-input" rows="5" required maxlength="2000"></textarea>
      <label class="cp-label" for="cd-new-end">Close to replies <span class="cp-opt">optional</span></label>
      <input id="cd-new-end" class="cp-input" type="datetime-local" aria-describedby="cd-new-zone">
      <p id="cd-new-zone" class="cd-meta">Time zone ${esc(zone || 'on this device')}</p>
      <p class="cd-meta">Your discussion and name are public.</p>
      <p class="cd-meta" id="cd-error" role="status"></p>
      <div class="circle-dialog-actions">
        <button type="submit" class="ms-btn ms-btn--filled ms-hit">Post discussion</button>
        <button type="button" class="ms-btn ms-btn--text ms-hit" data-close-compose>Cancel</button>
      </div>
    </form>
  </dialog>`;
}

export async function mountCircleDiscussions(root, { call, threadId, authPending, resume, signIn, signal }) {
  const pane = root.querySelector('#circle-circles');
  const status = root.querySelector('#circle-status');
  const path = threadId ? `/discussions/${idPath(threadId)}` : '/discussions';
  const hash = `#${path.replace(/^\//, '/circle/')}`;
  const demo = Boolean(threadId && new URLSearchParams(location.search).get('circlePreview') === '1');
  let me = null, thread, threads = [], reply = '', sending = false, message = '', deadlineTimer;
  let dock, input, send, popup, announcement, typing, typingName, dockStatus, pollTimer, demoTimer, popupTimer;
  let lastTyping = 0, readVersion = 0, polling = false, replyTyping = [], demoSpeaker = '';
  let fresh = new Set(), newReply = null;
  let newestFirst = true; // the list order
  const demoReplies = [];
  const alive = () => !signal.aborted;
  const on = (el, event, handler) => el?.addEventListener(event, handler, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(deadlineTimer);
    clearTimeout(demoTimer);
    clearTimeout(popupTimer);
    clearInterval(pollTimer);
  }, { once: true });

  function updateDock() {
    if (!dock) return;
    dock.hidden = !thread || isClosed(thread, Date.now());
    if (dock.hidden) {
      popup.hidden = true;
      return;
    }
    const names = demoSpeaker ? [...replyTyping, demoSpeaker] : replyTyping;
    // The visible "…" bubbles at the end of the comments; the line in the dock stays as the screen-reader announcement.
    const typingList = pane.querySelector('.cd-typing-list');
    if (typingList) {
      const colors = bubbleColors([...thread.comments, ...demoReplies].map((c) => c.authorName).concat(names));
      const html = typingBubblesHtml(names, colors);
      if (typingList.dataset.html !== html) { typingList.dataset.html = html; typingList.innerHTML = html; }
    }
    const words = names.length === 1 ? names[0] + ' is typing' : names.length ? names.slice(0, 2).join(' and ') + (names.length > 2 ? ' and others are typing' : ' are typing') : '';
    if (typingName.textContent !== words) typingName.textContent = words;
    typing.hidden = !words;
    if (dockStatus.textContent !== message) dockStatus.textContent = message;
    dockStatus.hidden = !message;
    if (input) {
      if (input.value !== reply) input.value = reply;
      input.readOnly = sending;
      send.disabled = sending || !reply.trim();
    }
  }

  function showReply(comment) {
    if (!popup || !comment) return;
    newReply = comment;
    popup.textContent = (comment.demo ? 'Demo · ' : '') + comment.authorName + ' replied';
    announcement.textContent = popup.textContent;
    popup.hidden = false;
    clearTimeout(popupTimer);
    popupTimer = setTimeout(() => { popup.hidden = true; }, 5200);
  }

  function draw() {
    if (!alive()) return;
    if (!threadId) pane.innerHTML = discussionListHtml(threads);
    else if (thread) {
      const view = demoReplies.length ? { ...thread, comments: [...thread.comments, ...demoReplies] } : thread;
      // A redraw (a new reply, someone typing) keeps the reply field's focus and caret, and the focus on the same button.
      const active = pane.contains(document.activeElement) ? document.activeElement : null;
      const caret = active && active === input ? [input.selectionStart, input.selectionEnd] : null;
      const again = active?.matches?.('[data-thread-sort]') ? '[data-thread-sort]' : '';
      pane.innerHTML = discussionThreadHtml(view, { me, reply, fresh, demo, newestFirst });
      fresh = new Set();
      input = pane.querySelector('#cd-reply');
      send = pane.querySelector('[data-send-reply]');
      if (caret && input) { input.focus({ preventScroll: true }); try { input.setSelectionRange(...caret); } catch { /* */ } }
      else if (again) pane.querySelector(again)?.focus({ preventScroll: true });
    }
    updateDock();
    clearTimeout(deadlineTimer);
    const now = Date.now();
    const next = (thread ? [thread] : threads).filter((t) => t.closesAt && !isClosed(t, now))
      .reduce((soonest, t) => Math.min(soonest, Date.parse(t.closesAt)), Infinity);
    if (Number.isFinite(next)) deadlineTimer = setTimeout(() => {
      draw();
      if (thread && !sending && isClosed(thread, Date.now())) load({ live: true });
    }, Math.min(next - now, 2_147_483_647));
  }

  function jumpToReply(comment) {
    pane.querySelector(`[data-comment-id="${CSS.escape(comment.id)}"]`)?.scrollIntoView({ block: 'center' });
  }

  function demoReply(name, body) {
    const comment = { id: 'demo-' + demoReplies.length, authorName: name, body, createdAt: new Date().toISOString(), demo: true };
    demoReplies.push(comment);
    fresh = new Set([comment.id]);
    draw();
    return comment;
  }

  function runDemo(index) {
    if (!alive() || !thread || isClosed(thread, Date.now())) return;
    const participant = demoParticipants[index];
    if (!participant) return;
    demoSpeaker = participant.name;
    updateDock();
    demoTimer = setTimeout(() => {
      if (!alive() || !thread || isClosed(thread, Date.now())) return;
      demoSpeaker = '';
      showReply(demoReply(participant.name, participant.reply));
      demoTimer = setTimeout(() => runDemo(index + 1), 2200);
    }, 3200);
  }

  async function load({ focus = false, live = false } = {}) {
    const version = ++readVersion;
    try {
      const out = await call('GET', path);
      if (!alive() || version !== readVersion) return;
      const next = out.discussion;
      replyTyping = out.typing || [];
      if (live && thread && next) {
        const previous = new Set(thread.comments.map((comment) => comment.id));
        const incoming = next.comments.filter((comment) => !previous.has(comment.id));
        const changed = JSON.stringify(next) !== JSON.stringify(thread);
        thread = next;
        if (!changed) { updateDock(); return; }
        fresh = new Set(incoming.map((comment) => comment.id));
        draw();
        if (!dock.hidden) showReply(incoming[incoming.length - 1]);
      } else {
        thread = next;
        threads = out.discussions || [];
        draw();
      }
      if (focus) pane.querySelector('#cd-title')?.focus();
    } catch (err) {
      if (!alive() || version !== readVersion || (live && err.status !== 404)) return;
      clearTimeout(deadlineTimer);
      thread = null;
      updateDock();
      const gone = threadId && err.status === 404;
      pane.innerHTML = `${threadId ? backLink : circleHeadHtml(true)}<p class="ms-empty" role="status">${gone ? 'Discussion unavailable.' : 'Could not load discussions.'}</p>${gone ? '' : '<button type="button" class="ms-btn ms-btn--text ms-hit cd-retry" data-discussion-retry>Try again</button>'}`;
    }
  }

  async function poll() {
    if (polling || sending || document.hidden || !thread || isClosed(thread, Date.now())) return;
    polling = true;
    try { await load({ live: true }); } finally { polling = false; }
  }

  if (!threadId) root.insertAdjacentHTML('beforeend', composeHtml());
  const composer = root.querySelector('#cd-compose');
  const openComposer = () => { if (composer && !composer.open) composer.showModal(); };
  on(root, 'click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-start-discussion')) {
      const auth = await authPending;
      if (!alive()) return;
      if (auth.user) openComposer();
      else await signIn('Sign in to start a discussion', `${PATH}?compose=1`);
    }
    if (button.hasAttribute('data-close-compose')) {
      composer.querySelector('form').reset();
      composer.querySelector('#cd-error').textContent = '';
      composer.close();
    }
    if (button.hasAttribute('data-discussion-retry')) await load({ focus: Boolean(threadId) });
    if (button.hasAttribute('data-discussion-reply')) await signIn('Sign in to comment', `${hash}?reply=1`);
    if (button.hasAttribute('data-thread-sort')) { newestFirst = !newestFirst; draw(); return; }
    if (button.hasAttribute('data-view-reply') && newReply) {
      jumpToReply(newReply);
      popup.hidden = true;
    }

    const reporting = button.hasAttribute('data-report-discussion');
    if (!reporting && !button.hasAttribute('data-delete-discussion')) return;
    const commentId = reporting ? button.dataset.reportDiscussion : button.dataset.deleteDiscussion;
    const subject = commentId ? 'comment' : 'discussion';
    if (!window.confirm(reporting ? `Report this ${subject} to the organizers?` : `Delete this ${subject}?`)) return;
    button.disabled = true;
    try {
      if (reporting) {
        await call('POST', '/report', { type: 'discussion', id: threadId, ...(commentId && { commentId }) });
        status.textContent = 'Report sent to the organizers.';
      } else {
        await call('DELETE', commentId ? `${path}/comments/${idPath(commentId)}` : path);
        if (!commentId && alive()) { location.hash = PATH; return; }
      }
      if (alive()) await load({ focus: true });
    } catch (err) {
      if (alive()) { button.disabled = false; status.textContent = err.message; }
    }
  });

  on(root, 'input', (event) => {
    if (event.target !== input) return;
    reply = input.value;
    if (message) message = '';
    updateDock();
    const now = Date.now();
    if (demo || !me || !reply.trim() || !thread || isClosed(thread, now) || now - lastTyping < 2500) return;
    lastTyping = now;
    call('PUT', `${path}/typing`).catch(() => {});
  });
  on(root, 'keydown', (event) => {
    if (event.target !== input || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) input.form.requestSubmit(send);
  });
  on(root, 'submit', async (event) => {
    const form = event.target;
    if (form.id !== 'cd-compose-form' && form.id !== 'cd-reply-form') return;
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;

    if (form.id === 'cd-compose-form') {
      const error = form.querySelector('#cd-error');
      const end = form.querySelector('#cd-new-end').value;
      try {
        error.textContent = '';
        const { discussion } = await call('POST', path, {
          title: form.querySelector('#cd-new-title').value,
          body: form.querySelector('#cd-new-body').value,
          closesAt: end ? new Date(end).toISOString() : null,
        });
        if (alive()) { composer.close(); location.hash = `${PATH}/${idPath(discussion.id)}`; }
      } catch (err) {
        if (alive()) {
          if (err.status === 401) { composer.close(); await signIn('Sign in to start a discussion', `${PATH}?compose=1`); }
          else error.textContent = err.message;
        }
      } finally {
        submit.disabled = false;
      }
      return;
    }

    if (sending || !thread || isClosed(thread, Date.now())) return;
    const body = reply.trim();
    if (!body) { updateDock(); return; }
    if (demo) {
      reply = '';
      jumpToReply(demoReply('You', body));
      return;
    }
    ++readVersion;
    sending = true;
    message = '';
    updateDock();
    try {
      const { discussion } = await call('POST', `${path}/comments`, { body });
      if (!alive()) return;
      const priorIds = new Set(thread.comments.map((comment) => comment.id));
      const added = discussion.comments.filter((comment) => !priorIds.has(comment.id));
      thread = discussion;
      fresh = new Set(added.map((comment) => comment.id));
      reply = '';
      draw();
      if (added.length) jumpToReply(added[added.length - 1]);
    } catch (err) {
      if (!alive()) return;
      if (err.details?.code === 'discussion_closed') {
        thread = { ...thread, status: 'closed' };
        draw();
      } else message = err.message;
      if (err.status === 401) await signIn('Sign in to comment', `${hash}?reply=1`);
    } finally {
      sending = false;
      if (alive()) updateDock();
    }
  });

  on(document, 'visibilitychange', () => {
    if (document.hidden) return;
    if (thread && !isClosed(thread, Date.now())) poll();
    else if (thread || (!threadId && pane.querySelector('.cd-list'))) draw();
  });
  const auth = await authPending;
  if (!alive()) return;
  me = auth.user;
  if (threadId) {
    root.insertAdjacentHTML('beforeend', replyDockHtml());
    dock = root.querySelector('.cd-dock');
    popup = dock.querySelector('.cd-popup');
    announcement = dock.querySelector('.cd-reply-announcement');
    typing = dock.querySelector('.cd-typing');
    typingName = dock.querySelector('.cd-typing-name');
    dockStatus = dock.querySelector('.cd-dock-status');
    const viewport = window.visualViewport;
    const fitKeyboard = () => {
      const inset = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
      dock.style.setProperty('--cd-keyboard', `${inset}px`);
    };
    on(viewport, 'resize', fitKeyboard);
    on(viewport, 'scroll', fitKeyboard);
    fitKeyboard();
  }
  await load({ focus: Boolean(threadId) });
  if (!alive()) return;
  if (threadId) {
    pollTimer = setInterval(poll, 2400);
    if (demo && thread && !isClosed(thread, Date.now())) demoTimer = setTimeout(() => runDemo(0), 450);
  }
  const handoff = threadId ? null : sessionStorage.getItem(DISCUSSION_DRAFT_KEY);
  if (handoff != null) sessionStorage.removeItem(DISCUSSION_DRAFT_KEY);
  if (me && handoff) {
    // The first sentence (up to 80 characters) becomes the title; all of it is the prompt.
    const title = (handoff.match(/^[^\n?.!]*[?.!]?/)?.[0] || handoff).trim().slice(0, 80);
    composer.querySelector('#cd-new-title').value = title;
    composer.querySelector('#cd-new-body').value = handoff;
    openComposer();
  } else if (me && resume === 'compose') openComposer();
  if (resume === 'reply' && !dock?.hidden) input?.focus();
}
