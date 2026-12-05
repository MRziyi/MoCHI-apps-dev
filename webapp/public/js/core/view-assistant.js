/**
 * Per-view assistant (issue #217): one assistant button in the top-right of every view. It explains the view,
 * reads what is on screen, and does the view's actions (save, remove, join, leave, watch, post) by voice or text.
 *
 * This module is pure (no DOM), so the server can import the tool definitions and instructions, and the tests can
 * run the tool dispatch and the confirmation gate in Node. The DOM side (what is on screen, clicking the view's own
 * buttons) is in view-assistant-dom.js; the companion pill is in view-assistant-ui.js (#223).
 *
 * Safety: every write goes through a pending confirmation. do_action / submit_form only *propose* a write; nothing
 * runs until confirm_action (or the companion's Yes button) confirms it. A spoken confirm also needs the attendee's own
 * last words to be a yes, so the model cannot confirm on its own.
 */

import { appKnowledgeText, searchAppKnowledge, knowledgeForView, userContextText, userContextForView } from './app-knowledge.js';

export const VIEW_KEYS = ['community', 'museum', 'circle', 'schedule', 'session', 'item', 'person', 'guide', 'about', 'settings', 'scan', 'other'];

/** Which assistant a route gets. '#/connections' is the Co-authorship Networks view (data-tab "community"). */
export function viewKeyFromHash(hash = '') {
  const h = String(hash || '').split('?')[0];
  const name = (h.split('/')[1] || 'connections').toLowerCase();
  if (name === 'connections' || name === 'community' || name === '') return 'community';
  if (name === 'museum' || name === 'today') return 'museum';
  if (name === 'circle') return 'circle';
  if (name === 'schedule' || name === 'flyer' || name === 'recap') return 'schedule';
  if (name === 'session' || name === 'item' || name === 'person' || name === 'guide' || name === 'settings' || name === 'scan') return name;
  if (name === 'about' || name === 'privacy') return 'about';
  return 'other';
}

/** The page name the panel heading uses ("Assistant · Circles"). */
export const VIEW_NAMES = {
  community: 'Connections', museum: 'Museum', circle: 'Circles', schedule: 'Schedule', session: 'Session',
  item: 'Paper', person: 'Author', guide: 'Moments', about: 'About', settings: 'Settings', scan: 'Scan', other: 'This page',
};

/** What each view is for and what the assistant can do there. Facts only about the app, never about programme data. */
const GUIDES = {
  community: {
    what: 'This is Connections: who to meet at CHI. Start with research keywords or names, and the people who publish on them appear. Then enter your name to see your shortest co-author paths to each of them, through recent CHI papers. Saved connections, Saved authors and Saved papers are listed below.',
    can: 'I can search keywords or names for you, read who is on screen, save an author, a paper or a path, or remove one.',
  },
  museum: {
    what: 'This is the Museum of CHI: a 3D tower with one floor per CHI year. The year buttons move between floors, Explore as list goes through the works floor by floor, and Trace your own topic follows a topic across the years.',
    can: 'I can describe the floors and the colour key, open the list, or trace a topic for you.',
  },
  circle: {
    what: 'This is Circles: small meetups people post, such as lunch, coffee or a research chat, grouped by day and start time.',
    can: 'I can read the circles, check the newest ones, join or leave a circle, watch one by marking I\'m interested, or save it to My plan. You can create your own circle, but you need to sign in with ORCID first. When you post, you tag it with a type such as Research or Lunch, and I can fill in the form from one sentence.',
  },
  schedule: {
    what: 'This is the Schedule: every session by day and time. You can search sessions, papers or authors, filter the list, and open My schedule to see what you saved.',
    can: 'I can read the sessions on screen, search for you, save a session to My schedule, or remove one.',
  },
  session: {
    what: 'This is a session page: its time, room and the talks in it.',
    can: 'I can read the talks, and add the session to My schedule or remove it.',
  },
  item: {
    what: 'This is a paper page: its title, authors, session and where it is presented.',
    can: 'I can read the details, add its session to My schedule, or save the paper.',
  },
  person: {
    what: 'This is an author page: the papers this person is on and their sessions.',
    can: 'I can read the papers and add a session to My schedule.',
  },
  guide: {
    what: 'These are your Moments: the notes and poster photos you saved at CHI, newest last.',
    can: 'I can read your notes, and answer programme questions from the official programme.',
  },
  about: {
    what: 'This is About MoCHI: what MoCHI is, the team, and how your data stays on this phone.',
    can: 'I can read the sections to you.',
  },
  settings: {
    what: 'This is your Settings page: sign in with ORCID, edit your bio, and manage visibility.',
    can: 'I can read the sections. Signing in opens ORCID, which you complete yourself.',
  },
  scan: { what: 'This is Scan: take a photo of a badge or poster and MoCHI reads it.', can: 'I can read the results on screen.' },
  other: { what: 'This is a MoCHI page.', can: 'I can read what is on it.' },
};

export function viewGuide(view) { return GUIDES[view] || GUIDES.other; }

/** The spoken explanation for one view, from the snapshot of what is on screen. */
export function explainView(view, snap = {}) {
  const g = viewGuide(view);
  const parts = [g.what];
  if (snap.summary) parts.push(snap.summary);
  const n = (snap.items || []).length;
  if (n) parts.push(`${n === 1 ? 'There is one item' : `There are ${n} items`} on screen I can act on.`);
  if (snap.user) parts.push(userContextForView(view, snap.user));
  parts.push(g.can);
  if (view === 'circle') parts.push(snap.signedIn ? 'You are signed in, so you can post a circle.' : 'You are not signed in yet, so you can read circles but not post or join one.');
  return parts.filter(Boolean).join(' ');
}

/** One- or two-sentence orientation for the realtime companion (#223). */
const BRIEFS = {
  community: 'Connections: start with research keywords or a name, and I can find people for you to meet.',
  museum: 'The Museum of CHI. Year buttons move between floors.',
  circle: 'Circles: small meetups people post, grouped by day and time.',
  schedule: 'The Schedule: sessions by day and time. You can search and save.',
  session: 'A session page: time, room, and the talks in it.',
  item: 'A paper page: title, authors, and where it is presented.',
  person: 'An author page: their papers and sessions.',
  guide: 'Your Moments: your notes and poster photos.',
  about: 'About MoCHI.',
  settings: 'Your Settings: sign-in, profile, and visibility.',
  scan: 'Scan: photograph a badge or poster.',
  other: 'A MoCHI page.',
};
export function briefExplainView(view, snap = {}, { short = false } = {}) {
  const parts = snap.galleryMode || snap.topicsScope ? [] : [BRIEFS[view] || BRIEFS.other];
  if (snap.summary) parts.push(snap.summary);
  const n = (snap.items || []).length;
  if (n) parts.push(n === 1 ? 'One item on screen I can act on.' : `${n} items on screen I can act on.`);
  if (!short && snap.user) parts.push(userContextForView(view, snap.user));
  if (!short && view === 'circle') parts.push(snap.signedIn ? 'You are signed in.' : 'You are not signed in, so posting and joining need ORCID.');
  return parts.filter(Boolean).join(' ');
}

/** True when a screen reader is likely running (VoiceOver does not advertise itself reliably). */
export function screenReaderLikely({ nav, doc, mm } = {}) {
  const n = nav || (typeof navigator !== 'undefined' ? navigator : {});
  const root = (doc || (typeof document !== 'undefined' ? document : null))?.documentElement;
  if (root?.classList?.contains('voiceover') || root?.classList?.contains('screen-reader') || root?.dataset?.vo === '1') return true;
  if (typeof n.userAgent === 'string' && /VoiceOver|TalkBack|NVDA|JAWS|Narrator/i.test(n.userAgent)) return true;
  try { if (n.accessibility?.isScreenReaderRunning?.()) return true; } catch { /* */ }
  try {
    const media = mm || (typeof matchMedia === 'function' ? matchMedia : null);
    // Honour an explicit typography / contrast pref only as a weak signal when combined with a data hook.
    void media;
  } catch { /* */ }
  return false;
}

/** A short line for a navigation or interaction event the companion should mention. */
export function interactionNarration(kind, { view, title, label, count } = {}) {
  if (kind === 'view') return briefExplainView(view, { summary: title, items: count ? Array(count).fill({}) : [] }, { short: true });
  if (kind === 'focus' || kind === 'tap') {
    const name = String(label || title || '').trim();
    return name ? `${name}.` : '';
  }
  if (kind === 'results') {
    if (count === 0) return 'The results just updated.';
    if (count === 1) return 'One result is on screen.';
    if (count > 1) return `${count} results are on screen.`;
    return 'Results just appeared.';
  }
  if (kind === 'dialog') return title ? `${title} opened.` : 'A dialog opened.';
  return '';
}

/** Actions that change something. Each needs a confirmation first. */
export const WRITE_ACTIONS = new Set(['save', 'remove', 'join', 'leave', 'watch', 'unwatch', 'submit']);
export const ACTIONS = ['save', 'remove', 'join', 'leave', 'watch', 'unwatch', 'open'];

const ACTION_VERB = {
  save: 'Save', remove: 'Remove', join: 'Join', leave: 'Leave', watch: 'Watch (I\'m interested)', unwatch: 'Stop watching', open: 'Open', submit: 'Post',
};

/** "Save “X” to My schedule?" from the action, the item and its kind. */
export function confirmQuestion(action, item = {}) {
  const t = `“${item.title || 'this'}”`;
  const where = item.kind === 'researcher' ? ' to Saved authors' : item.kind === 'paper' ? ' to Saved papers'
    : item.kind === 'path' ? ' to Saved paths'
      : item.kind === 'circle-plan' ? ' to My plan'
        : item.kind === 'session' || item.kind === 'schedule' ? ' to My schedule' : '';
  switch (action) {
    case 'save': return `Save ${t}${where}?`;
    case 'remove': return `Remove ${t}${where.replace(' to ', ' from ')}?`;
    case 'join': return `Join the circle ${t}? Others will see your name.`;
    case 'leave': return `Leave the circle ${t}?`;
    case 'watch': return `Mark ${t} as I'm interested, to watch it?`;
    case 'unwatch': return `Stop watching ${t}?`;
    case 'submit': return `Post the circle ${t}? Everyone signed in will see it with your name.`;
    default: return `${ACTION_VERB[action] || action} ${t}?`;
  }
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const norm = (s) => clean(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[“”"'’‘.,!?;:()]/g, '').trim();

/**
 * One of the view's own buttons → { action, kind, target } (or null). Works from the label MoCHI already gives each
 * button ("Save researcher: Name", "Join Title", "Going. Leave Title", "Add to My plan: Title", "Save to My schedule: Title")
 * and its data attributes. `target` is the item name when the label carries it.
 */
export function classifyControl({ label = '', text = '', pressed = null, data = {} } = {}) {
  const l = clean(label || text);
  const t = clean(text);
  const after = (s) => { const i = s.indexOf(': '); return i > 0 ? clean(s.slice(i + 2).replace(/\. Tap to remove.*$/i, '')) : ''; };
  const on = pressed === true || pressed === 'true';
  if (data.join != null) return { action: 'join', kind: 'circle', target: clean(l.replace(/^join\s+/i, '')) };
  if (data.leave != null) return { action: 'leave', kind: 'circle', target: clean(l.replace(/^going\.?\s*leave\s+/i, '')) };
  if (data.interest != null) return { action: on ? 'unwatch' : 'watch', kind: 'circle', target: '' };
  if (data.plan != null) return { action: on ? 'remove' : 'save', kind: 'circle-plan', target: after(l) };
  if (data.post != null) return { action: 'post', kind: 'circle', target: '' };
  if (data.open != null && !/who'?s going/i.test(l)) return { action: 'open', kind: 'circle', target: t || l };
  if (data.cnSavePerson != null || data.cnSaveAttendee != null) return { action: on ? 'remove' : 'save', kind: 'researcher', target: after(l) };
  if (data.cnSavePaper != null) return { action: on ? 'remove' : 'save', kind: 'paper', target: after(l) };
  // Recommendation cards: "Add to schedule" / "In schedule" saves that researcher (data-open-save).
  if (data.openSave != null) return { action: on ? 'remove' : 'save', kind: 'researcher', target: after(l) };
  if (data.connSave != null) return { action: on || /^saved path/i.test(l) ? 'remove' : 'save', kind: 'path', target: after(l) };
  const act = data.act || '';
  if (act === 'toggle-saved-person') return { action: on || /^saved/i.test(t) ? 'remove' : 'save', kind: 'researcher', target: after(l) };
  if (act === 'toggle-plan') {
    const inPlan = on || /in my (plan|schedule)|session in my plan|remove from my schedule/i.test(l);
    return { action: inPlan ? 'remove' : 'save', kind: 'session', target: after(l) };
  }
  if (act === 'toggle-saved-session') return { action: on || /^saved/i.test(t) ? 'remove' : 'save', kind: 'session', target: '' };
  if (act === 'toggle-saved-paper') return { action: on || /^saved/i.test(t) ? 'remove' : 'save', kind: 'paper', target: after(l) };
  if (act === 'save-item') return { action: on || /saved/i.test(t) ? 'remove' : 'save', kind: 'item', target: '' };
  if (act === 'unsave') return { action: 'remove', kind: 'item', target: '' };
  // "Save paper: Title" → kind 'paper' (the word only, without the colon).
  const labelled = /^(save|saved) (researcher|paper|path)\b/i.exec(l);
  if (labelled) return { action: labelled[1].toLowerCase() === 'save' ? 'save' : 'remove', kind: labelled[2].toLowerCase(), target: after(l) };
  return null;
}

const ORDINALS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, one: 1, two: 2, three: 3, four: 4, five: 5 };

/**
 * The item a spoken target means: "the first one", "number 2", "the last one", an exact or partial title.
 * Returns { item } or { ambiguous: [titles] } or { none: true }.
 */
export function matchTarget(items = [], target = '') {
  const list = items || [];
  const q = norm(target).replace(/^(the|a|an|this|that)\s+/, '').replace(/\s+(one|item|circle|session|paper|card)$/, '');
  if (!list.length) return { none: true };
  if (!q || /^(this|it|that|here|one|item|session|paper|circle|card|researcher|path|page|talk)$/.test(q)) return list.length === 1 ? { item: list[0] } : { ambiguous: list.slice(0, 5).map((i) => i.title) };
  const ord = /^(?:number\s+|no\s+|#)?(\d+)(?:st|nd|rd|th)?$/.exec(q) || (ORDINALS[q.split(' ')[0]] ? [null, String(ORDINALS[q.split(' ')[0]])] : null);
  if (ord) { const i = Number(ord[1]) - 1; return list[i] ? { item: list[i] } : { none: true }; }
  if (/^last\b/.test(q)) return { item: list[list.length - 1] };
  const exact = list.filter((i) => norm(i.title) === q);
  if (exact.length === 1) return { item: exact[0] };
  const part = list.filter((i) => norm(i.title).includes(q) || (q.length > 3 && q.includes(norm(i.title)) && norm(i.title).length > 3));
  if (part.length === 1) return { item: part[0] };
  if (part.length > 1) return { ambiguous: part.slice(0, 5).map((i) => i.title) };
  const words = q.split(' ').filter((w) => w.length > 2);
  if (words.length) {
    const scored = list.map((i) => ({ i, s: words.filter((w) => norm(i.title).includes(w)).length })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
    if (scored.length && (scored.length === 1 || scored[0].s > scored[1].s)) return { item: scored[0].i };
    if (scored.length) return { ambiguous: scored.slice(0, 5).map((x) => x.i.title) };
  }
  return { none: true };
}

const KIND_WORDS = { researcher: ['researcher'], researchers: ['researcher'], person: ['researcher'], author: ['researcher'], paper: ['paper', 'item'], papers: ['paper', 'item'], path: ['path'], paths: ['path'], topic: ['topic'], topics: ['topic'], stream: ['topic'], streams: ['topic'], session: ['session', 'schedule'], sessions: ['session', 'schedule'], circle: ['circle', 'circle-plan'], circles: ['circle', 'circle-plan'] };

/** "the first researcher", "save paper": keep only items of that kind, and match the rest of the words among them. */
export function narrowByKind(items = [], target = '', { strict = false } = {}) {
  const words = norm(target).split(' ');
  const i = words.findIndex((w) => KIND_WORDS[w]);
  if (i < 0) return { items, target };
  const kinds = KIND_WORDS[words[i]];
  const only = items.filter((it) => kinds.includes(it.kind));
  if (!only.length) return strict ? { items: [], target } : { items, target };
  const rest = words.filter((_, j) => j !== i).join(' ').trim();
  return { items: only, target: rest || 'this' };
}

export function isAffirmative(text) {
  const t = norm(text);
  if (!t || isNegative(t)) return false;
  return /^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|correct|right|go ahead|do it|please do|please|absolutely|of course|sounds good|that'?s right|post it|save it|join it)\b/.test(t)
    || /\b(yes|confirm|go ahead|do it)\b/.test(t);
}
export function isNegative(text) {
  const t = norm(text);
  return /^(no|nope|nah|cancel|stop|dont|don't|do not|never mind|nevermind|not now|wait)\b/.test(t);
}

/** What the guide can do, after the page's own explanation (help questions). */
export const HELP_LINE = 'Ask me about the programme, like "When is the keynote?", or ask me to do something here, like "search accessibility" or "save the first one".';

/**
 * Text (typed, or heard by the phone's recognition) → one tool call. Programme questions go to lookup_program.
 * `pending` is the confirmation waiting for a yes or no.
 */
export function parseCommand(text, view = 'other', { pending = null } = {}) {
  const raw = clean(text);
  const t = norm(raw).replace(/^(hey mochi|mochi|ok mochi|please|can you|could you|i want to|i'd like to|id like to|lets|let's)\s+/, '').replace(/\s+please$/, '');
  if (!t) return null;
  if (pending) {
    if (isAffirmative(t)) return { tool: 'confirm_action', args: { confirm_id: pending.id, confirmed: true } };
    if (isNegative(t)) return { tool: 'confirm_action', args: { confirm_id: pending.id, confirmed: false } };
  } else if (/^(yes|yeah|yep|yup|sure|ok|okay|no|nope|nah)( please| thanks| thank you)?$/.test(t)) {
    return { tool: 'confirm_action', args: { confirm_id: '', confirmed: isAffirmative(t) } };
  }
  // "How can you help me?", "How do I use this?": what this page is, then what the guide can do (Yun 2026-12-03:
  // it went to the programme search and listed papers about "help").
  if (/^(how (can|could|do|will) you help|how can i use (you|this)|how do i use (this|it|you)|how does (this|it) work|what can you help( me)? with|help me|help)\b/.test(t)) return { tool: 'describe_view', args: { help: true } };
  if (/^(help|what can i do|what can you do|explain|describe|where am i|what is this|whats this|what is on|whats on|what is here|whats here|what does this|tell me about this (page|view|screen))\b/.test(t)
    || /\b(this (page|view|screen|tab))\b/.test(t) && /\b(what|explain|describe|about)\b/.test(t)) return { tool: 'describe_view', args: {} };
  // The attendee's own saves and notes, from this phone (Yun 2026-12-04).
  if (/^(what|whats|which|show|tell|read|list|do i|have i|how many)\b.*\b(i(ve| have)? (saved|starred|bookmarked|joined|noted)|my (saves|saved|schedule|plan|notes|moments|papers|authors|connections|paths|reminders|bookmarks|stuff))\b/.test(t)
    || /^(my (saves|saved items|schedule|plan|notes|moments|reminders))$/.test(t)) return { tool: 'my_context', args: {} };
  // How the app works ("how do I save a path", "what is the museum", "why do I need ORCID"): the app's own knowledge.
  if (/^(how (do|can|should) i|how to|where (do|can) i|where is|can i|why (do|does|is|cant)|what does .+ (do|mean)|what(s| is| are) (the |a |an )?(mochi|museum|museum of chi|connections|circles?|moments|scan|settings|profile|orcid|my schedule|papers to read|guide|voice guide|show all|star|alerts?|reminders?|privacy)\b)/.test(t)
    && searchAppKnowledge(t, { view }).length) return { tool: 'app_help', args: { question: raw } };
  if (/\b(new|newest|latest|recent|recently)\b.*\bcircles?\b|\bcircles?\b.*\b(new|newest|latest|posted)\b|\bwhats new\b/.test(t)) return { tool: 'check_new_circles', args: {} };
  let m = /^(?:post|create|start|make|host|add)\s+(?:a\s+|my\s+|new\s+|a new\s+)*circle\b[\s,:-]*(?:for|about|called)?\s*(.*)$/.exec(t);
  if (m) return { tool: 'post_circle', args: { description: raw.replace(/^.*?\bcircle\b[\s,:-]*(?:for|about|called)?\s*/i, '') } };
  if (/^(submit|post it|publish|send it|post the circle)\b/.test(t)) return { tool: 'submit_form', args: {} };
  if (/\bsign ?in\b|\blog ?in\b|\borcid\b/.test(t) && !/\bcircle\b/.test(t)) return { tool: 'go_to', args: { view: 'settings' } };
  m = /^(?:go to|open|show|take me to|switch to)\s+(?:the\s+|my\s+)?(schedule|my schedule|museum|circles?|connections|co-?authorship networks?|ask( mochi)?|guide|about|settings|privacy)$/.exec(t);
  if (m) return { tool: 'go_to', args: { view: m[1] } };
  if (view === 'museum' && /^(read|list|what are|which|show me|tell me)\b.*\b(topics|streams)\b/.test(t)) return { tool: 'list_items', args: {} };
  if (/^(read|list|what are|which|show me|tell me)\b.*\b(list|results|items|sessions|circles|cards|paths|everything|all|people|papers|talks|answers?|on screen|sections|floors|key|details|researchers|recommendations)\b/.test(t)
    || /^(read( it| this| the page)?( to me)?|read aloud|list)$/.test(t)) return { tool: 'list_items', args: {} };
  m = /^(?:stop watching|unwatch|not interested in)\s+(.+)$/.exec(t);
  if (m) return { tool: 'do_action', args: { action: 'unwatch', target: m[1] } };
  m = /^(?:watch|follow|im interested in|i am interested in|mark)\s+(.+?)(?:\s+as interested)?$/.exec(t);
  if (m) return { tool: 'do_action', args: { action: 'watch', target: m[1] } };
  m = /^(?:join|sign me up for|count me in for|i want to join)\s+(.+)$/.exec(t);
  if (m) return { tool: 'do_action', args: { action: 'join', target: m[1].replace(/\s+circle$/, '') } };
  m = /^(?:leave|drop out of|cancel my seat (?:at|in))\s+(.+)$/.exec(t);
  if (m) return { tool: 'do_action', args: { action: 'leave', target: m[1].replace(/\s+circle$/, '') } };
  m = /^(?:remove|unsave|delete|take off|unbookmark)\s+(.+?)(?:\s+from\s+(?:my\s+)?(?:schedule|plan|sessions|reading list|saved papers|saved authors|saved.*))?$/.exec(t);
  if (m) return { tool: 'do_action', args: { action: 'remove', target: m[1] } };
  m = /^(?:save|bookmark|add|keep|star)\s+(.+?)(?:\s+(?:to|into|in)\s+(?:my\s+)?(?:schedule|plan|sessions|reading list|saved papers|saved authors|list|saved))?$/.exec(t);
  if (m) return { tool: 'do_action', args: { action: 'save', target: m[1] } };
  m = /^(?:open|tell me about|read|details (?:of|for|about)|more about)\s+(.+)$/.exec(t);
  if (m) return { tool: 'read_item', args: { target: m[1] } };
  m = /^(?:find (?:a )?path|connect|how (?:am i|is .+?) connected)\s+(?:from\s+)?(.+?)\s+to\s+(.+)$/.exec(t);
  if (m && view === 'community') return { tool: 'search', args: { query: m[1], to: m[2] } };
  m = /^(?:search for|search|find|look up|look for|trace)\s+(.+)$/.exec(t);
  if (m && view !== 'guide') return { tool: 'search', args: { query: m[1] } };
  if (/^(fill|set|change)\b/.test(t)) {
    m = /^(?:fill|set|change)\s+(?:the\s+)?(.+?)\s+(?:to|as|with)\s+(.+)$/.exec(raw.replace(/^(please\s+)/i, ''));
    if (m) return { tool: 'fill_field', args: { field: m[1], value: m[2] } };
  }
  return { tool: 'lookup_program', args: { question: raw } };
}

/** Tool definitions the realtime model sees for one view (the server adds them to the session). */
export function toolDefinitions(view = 'other') {
  const str = (description) => ({ type: 'string', description });
  const fn = (name, description, properties = {}, required = []) => ({ type: 'function', name, description, parameters: { type: 'object', properties, required, additionalProperties: false } });
  const tools = [
    fn('describe_view', 'Explain the page the attendee is on: what it shows, what they can do, and how many items are on screen. Call this first when they ask what is here or need help.'),
    fn('app_help', 'How MoCHI works: what a page or feature is for and how to use it (Connections, Museum, Schedule, Circles, Moments, Scan, Settings, ORCID sign-in, saving, privacy, this voice guide). Call it for any "how do I", "what is", "why" or "where" question about the app itself, not the programme.', { question: str('The attendee\'s question about the app, in their own words.') }, ['question']),
    fn('my_context', 'What this attendee has on this phone: sign-in, My schedule, saved papers, authors and connections, reminders and Moments notes. Call it when they ask what they saved, or before suggesting what to do next.'),
    fn('list_items', 'List the items on screen (sessions, circles, people, papers, paths) with the actions each allows. Use it to read results.', { query: str('Optional words to filter by title.') }),
    fn('read_item', 'Read one item on screen in full. Target by title words or position ("the first one").', { target: str('Title words or position.') }, ['target']),
    fn('do_action', 'Propose an action on one item on screen. Writes (save, remove, join, leave, watch, unwatch) only return a confirmation question: read it to the attendee and wait for their yes. "open" runs at once.', {
      action: { type: 'string', enum: ACTIONS, description: 'What to do.' },
      target: str('Title words or position of the item.'),
    }, ['action', 'target']),
    fn('confirm_action', 'Run or cancel the pending action, only after the attendee clearly said yes or no to the confirmation question.', {
      confirm_id: str('The confirm_id from the proposal.'), confirmed: { type: 'boolean', description: 'true for yes, false for no.' },
    }, ['confirm_id', 'confirmed']),
    fn('search', 'Search on this page: sessions on Schedule, a name or topic on Co-authorship Networks (with an optional To name), a topic to trace in the Museum.', { query: str('What to search for.'), to: str('Second name for a path (Co-authorship Networks only).') }, ['query']),
    fn('go_to', 'Open another view: schedule, my schedule, museum, circles, connections, ask, about, settings (settings has ORCID sign-in).', { view: str('The view name.') }, ['view']),
  ];
  if (view === 'circle') {
    tools.push(
      fn('check_new_circles', 'The most recently posted circles, newest first.'),
      fn('post_circle', 'Start a new circle from one sentence (what, when, where, how many). Needs ORCID sign-in. Opens the post form and fills it in as a draft; nothing is posted yet. Read the draft back.', { description: str('The circle in the attendee\'s words, for example "Thai lunch tomorrow at 12:30 for six, meet in the lobby".') }, ['description']),
      fn('fill_field', 'Change one field of the open form (Title, Meeting point, Seats, Note, Day). Nothing is posted.', { field: str('The field label.'), value: str('The new value.') }, ['field', 'value']),
      fn('submit_form', 'Propose posting the open circle form. Returns a confirmation question; post only after the attendee says yes.'),
    );
  }
  return tools;
}

/** The programme lookup tool, as server/realtime.mjs realtimeTools() defines it (a test keeps the two equal). */
export const LOOKUP_TOOL_DEFINITION = {
  type: 'function',
  name: 'lookup_program',
  description: "Look up the official CHI programme and opt-in MoCHI presence. Call this before answering any question about sessions, times, rooms, papers, authors, or who is at the conference. Pass the attendee's question in their own words, as a short question (for example \"When is the opening keynote?\").",
  parameters: {
    type: 'object',
    properties: {
      question: { type: 'string', description: "The attendee's question in their own words." },
    },
    required: ['question'],
    additionalProperties: false,
  },
};

/** What the model is told about the page the attendee is on now (#282). Context only: it must not answer it. */
export function viewContextText(view = 'other', snap = {}) {
  const g = viewGuide(view);
  const parts = [`PAGE CONTEXT, not a request (do not reply to it): the attendee is now on the ${VIEW_NAMES[view] || VIEW_NAMES.other} page.`, g.what];
  const title = clean(snap.title);
  if (title && title !== VIEW_NAMES[view]) parts.push(`Its heading: ${title}.`);
  if (snap.summary) parts.push(clean(snap.summary));
  const n = (snap.items || []).length;
  if (n) parts.push(`${n} item${n === 1 ? '' : 's'} on screen can be acted on; use list_items to read them.`);
  if (snap.user) parts.push(`The attendee: ${userContextText(snap.user)}`);
  parts.push(g.can);
  if (view === 'circle') parts.push(snap.signedIn ? 'The attendee is signed in.' : 'The attendee is not signed in: posting and joining need ORCID.');
  return parts.filter(Boolean).join(' ').slice(0, 2400);
}

/**
 * Realtime events that move a running conversation to another page (#282): the page's tools (Circles adds its post
 * tools) and a system note with what the page is and what is on it. No response.create: the model only learns it.
 */
export function viewContextEvents(view = 'other', snap = {}) {
  return [
    { type: 'session.update', session: { type: 'realtime', tools: [LOOKUP_TOOL_DEFINITION, ...toolDefinitions(view)] } },
    { type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: viewContextText(view, snap) }] } },
  ];
}

/** Extra realtime instructions for one view (the server appends them to the programme guide instructions). */
export function assistantInstructions(view = 'other') {
  const g = viewGuide(view);
  return `PAGE ASSISTANT. The attendee opened the assistant on the ${VIEW_NAMES[view] || 'current'} page. ${g.what} ${g.can}
Use describe_view and list_items to see what is on screen, including the Museum’s current topic list, Board, List, or Networks; answer only from those results or ${'lookup_program'}. Never invent names, titles, times or rooms.
For any change (save, remove, join, leave, watch, unwatch, post), call do_action or submit_form. They return a confirmation question: read it, wait for the attendee's answer, then call confirm_action with confirmed true only if they said yes. Never confirm on their behalf.
Posting or joining a circle needs ORCID sign-in. If a tool says sign-in is needed, explain it and offer go_to settings, where they sign in themselves.
Many attendees use a screen reader: keep replies short, name things by their titles, and say the number of items before reading a few.
When asked to explain the page, call describe_view: it gives what the page is, what is on screen now and the attendee's own saves there. For how the app works, use APP KNOWLEDGE below or app_help; for what the attendee saved, call my_context. Explain from these only; never invent features.

APP KNOWLEDGE (MoCHI itself, not the programme):
${appKnowledgeText()}`;
}

let seq = 0;
const newId = () => `c${Date.now().toString(36)}${(seq += 1).toString(36)}`;

/**
 * The assistant's tool dispatch. `dom` supplies what is on screen and does things:
 *   scan() → snapshot { view, title, summary, signedIn, canPost, items: [{ id, title, kind, details, actions: [...] }], form }
 *   perform(item, action) → { ok, message }
 *   search({ query, to }), goTo(view), newCircles(), postCircle(description), fillField(field, value), submitForm()
 *   lookup(question) → { text, sources } (the programme guide)
 * Every write is held as `pending` until confirm(true). Returns { say, ...data } for the panel and the model.
 */
/** Programme sources from the last lookup, so “save the first paper” can act after an answer (#221). */
export function lookupSourcesAsItems(sources = []) {
  return (sources || []).map((s) => {
    const kind = s.kind === 'item' ? 'paper' : s.kind === 'person' ? 'researcher' : (s.kind || 'item');
    return { id: s.id, title: s.title || '', kind, actions: ['save', 'remove'], source: s, fromLookup: true };
  }).filter((i) => i.id && i.title);
}

export function createAssistant(dom = {}, { view: fixedView = null } = {}) {
  let pending = null;
  let lastSources = [];
  const snap = async () => (await dom.scan?.()) || { items: [] };
  const viewOf = (s) => fixedView || s.view || 'other';
  const itemLine = (i, n) => `${n + 1}. ${i.title}${i.actions?.length ? ` (${i.actions.filter((a) => a !== 'open').join(', ') || 'open'})` : ''}`;
  const propose = (action, item, exec) => {
    pending = { id: newId(), action, title: item.title, kind: item.kind, exec };
    const question = confirmQuestion(action, item);
    return { status: 'needs_confirmation', confirm_id: pending.id, question, say: question };
  };

  async function run(name, args = {}, { lastUser = '', viaButton = false, viaText = false } = {}) {
    switch (name) {
      case 'describe_view': {
        const s = await snap();
        const v = viewOf(s);
        const say = args.help ? `${explainView(v, s)} ${HELP_LINE}` : explainView(v, s);
        const how = knowledgeForView(v);
        return { view: v, title: s.title || VIEW_NAMES[v], explanation: say, how_it_works: how ? how.text : '', your_context: s.user ? userContextText(s.user) : '', signed_in: Boolean(s.signedIn), item_count: (s.items || []).length, items: (s.items || []).slice(0, 5).map((i) => i.title), form: s.form || null, say };
      }
      case 'app_help': {
        const s = await snap();
        const v = viewOf(s);
        const hits = searchAppKnowledge(args.question || '', { view: v });
        const top = hits[0] || knowledgeForView(v);
        if (!top) return { ok: false, say: 'I am not sure about that part of MoCHI. Ask me what is on this page, or try the About page.' };
        return { ok: true, topics: hits.map((k) => ({ title: k.title, text: k.text })), say: top.text };
      }
      case 'my_context': {
        const s = await snap();
        const u = s.user || (await dom.userContext?.()) || null;
        if (!u) return { ok: false, say: 'I cannot see your saves right now.' };
        const text = userContextText(u);
        return { ok: true, context: u, say: text };
      }
      case 'list_items': {
        const s = await snap();
        const q = norm(args.query || '');
        const pool = s.items || [];
        const recommendations = !q && s.showRecommendations ? pool.filter((i) => i.recommended) : [];
        const matches = pool.filter((i) => !q || norm(i.title).includes(q) || norm(i.details).includes(q));
        const all = s.topicsScope ? matches.filter((i) => i.kind === 'topic') : recommendations.length ? recommendations : matches;
        const items = all.slice(0, Math.min(12, Number(args.limit) || 8));
        const sections = !all.length ? (s.sections || []).slice(0, 6) : [];
        let say;
        if (recommendations.length) {
          const count = all.length === 1 ? 'One researcher is' : `${all.length} researchers are`;
          const names = items.map((i) => i.title).join('; ');
          say = `${count} on the map${all.length > items.length ? `, including ${names}.` : `: ${names}.`}${s.summary ? ` ${s.summary}` : ''}`;
        } else if (s.topicsScope && items.length) {
          const count = all.length === 1 ? 'One topic' : `${all.length} topics`;
          const names = items.map((i) => i.title).join('; ');
          say = `${count} in ${s.topicsScope}${all.length > items.length ? `, including ${names}.` : `: ${names}.`}`;
        } else if (s.topicsScope) {
          say = q ? `No topics in ${s.topicsScope} match “${args.query}”.` : s.summary;
        } else if (items.length) say = `${all.length === 1 ? 'One item' : `${all.length} items`}${all.length > items.length ? `, here are the first ${items.length}` : ''}: ${items.map(itemLine).join('; ')}.`;
        else if (sections.length) say = `${s.summary ? `${s.summary} ` : ''}${(s.items || []).length ? '' : 'Nothing to act on here. '}The sections are: ${sections.map((x) => x.title).join('; ')}.`;
        else if (s.summary) say = s.summary;
        else say = q ? `Nothing on screen matches “${args.query}”.` : 'There is nothing on screen to read yet.';
        return { total: all.length, items: items.map((i, n) => ({ n: n + 1, title: i.title, kind: i.kind, actions: i.actions, details: clean(i.details).slice(0, 200) })), sections, say };
      }
      case 'read_item': {
        const s = await snap();
        const pool = [...(s.items || []), ...(s.sections || []).map((x) => ({ ...x, actions: [] }))];
        const nb = narrowByKind(pool, args.target);
        const m = matchTarget(nb.items, nb.target);
        if (m.ambiguous) return { ok: false, ambiguous: m.ambiguous, say: `Which one: ${m.ambiguous.join('; ')}?` };
        if (!m.item) return { ok: false, say: `I can't find “${args.target}” on this page.` };
        const details = clean(m.item.details || m.item.title).slice(0, 700);
        return { ok: true, title: m.item.title, details, actions: m.item.actions || [], say: details };
      }
      case 'do_action': {
        const action = String(args.action || '').toLowerCase();
        if (!ACTIONS.includes(action)) return { ok: false, say: `I can't ${action || 'do that'} here.` };
        const s = await snap();
        const candidates = (s.items || []).filter((i) => i.actions?.includes(action) || (action === 'watch' && i.kind === 'circle') || (action === 'unwatch' && i.kind === 'circle'));
        const narrowed = narrowByKind(candidates, args.target, { strict: true });
        let m = matchTarget(narrowed.items, narrowed.target);
        // Not among the items with that button: it may be on screen in the other state (already saved, already going).
        if (!m.item && !m.ambiguous) { const all = narrowByKind(s.items || [], args.target); m = matchTarget(all.items, all.target); }
        if (m.ambiguous) return { ok: false, ambiguous: m.ambiguous, say: `Which one: ${m.ambiguous.join('; ')}?` };
        if (!m.item && !m.ambiguous && lastSources.length && (action === 'save' || action === 'remove')) {
          const fromLookup = lookupSourcesAsItems(lastSources);
          const looked = narrowByKind(fromLookup.filter((i) => i.actions?.includes(action)), args.target, { strict: true });
          m = matchTarget(looked.items, looked.target);
          if (m.item) return propose(action, m.item, () => dom.saveSource(m.item.source, action));
        }
        if (!m.item) {
          return { ok: false, say: `I can't find “${args.target}” with ${action} on this page.${(s.items || []).length ? ` On screen: ${(s.items || []).slice(0, 4).map((i) => i.title).join('; ')}.` : ''}` };
        }
        const item = m.item;
        if ((action === 'join' || action === 'leave' || action === 'watch' || action === 'unwatch') && viewOf(s) === 'circle' && !s.signedIn) {
          return { ok: false, needs_sign_in: true, say: 'Joining or watching a circle needs ORCID sign-in. Say “sign in” to open Settings, where you sign in yourself.' };
        }
        if (!item.actions?.includes(action) && !(action === 'watch' || action === 'unwatch')) {
          const opposite = { save: 'remove', remove: 'save', join: 'leave', leave: 'join' }[action];
          if (opposite && item.actions?.includes(opposite)) return { ok: true, already: true, say: `“${item.title}” is already ${action === 'save' ? 'saved' : action === 'remove' ? 'not saved' : action === 'join' ? 'joined: you are going' : 'not joined'}.` };
          return { ok: false, say: `“${item.title}” has no ${action} button here.` };
        }
        if (!WRITE_ACTIONS.has(action)) { const r = (await dom.perform?.(item, action)) || { ok: false }; return { ...r, say: r.message || (r.ok ? `Opened “${item.title}”.` : `I couldn't open “${item.title}”.`) }; }
        return propose(action, item, () => dom.perform(item, action));
      }
      case 'confirm_action': {
        if (!pending || (args.confirm_id && args.confirm_id !== pending.id)) return { ok: false, say: 'There is nothing waiting for a yes.' };
        const p = pending;
        if (args.confirmed === false || args.confirmed === 'false') { pending = null; return { ok: true, cancelled: true, say: 'OK, I did not change anything.' }; }
        // A spoken yes must be the attendee's own words; the model cannot confirm by itself.
        if (!viaButton && !viaText && !isAffirmative(lastUser)) return { ok: false, needs_user_yes: true, say: `I need you to say yes first. ${confirmQuestion(p.action, p)}` };
        pending = null;
        let r;
        try { r = (await p.exec()) || { ok: false }; } catch (err) { r = { ok: false, message: String(err?.message || err) }; }
        return { ...r, done: Boolean(r.ok), say: r.message || (r.ok ? 'Done.' : 'That did not work. Nothing was changed.') };
      }
      case 'search': {
        const q = clean(args.query);
        if (!q) return { ok: false, say: 'What should I search for?' };
        const r = (await dom.search?.({ query: q, to: clean(args.to) })) || { ok: false, message: 'Search is not available on this page.' };
        return { ...r, say: r.message || (r.ok ? `Searching for ${q}.` : 'Search did not work.') };
      }
      case 'go_to': {
        const r = (await dom.goTo?.(String(args.view || ''))) || { ok: false };
        return { ...r, say: r.message || (r.ok ? 'Opened.' : `I don't know the page “${args.view}”.`) };
      }
      case 'check_new_circles': {
        const r = (await dom.newCircles?.()) || { ok: false, circles: [] };
        const list = r.circles || [];
        const say = r.ok === false && !list.length ? (r.message || 'I could not load circles just now.')
          : list.length ? `The newest ${list.length === 1 ? 'circle is' : `${list.length} circles are`}: ${list.map((c, n) => `${n + 1}. ${c.title}${c.when ? `, ${c.when}` : ''}${c.place ? `, ${c.place}` : ''}`).join('; ')}.`
            : 'No circles have been posted yet.';
        return { ...r, say };
      }
      case 'post_circle': {
        const s = await snap();
        if (!s.signedIn || !s.canPost) return { ok: false, needs_sign_in: true, say: 'To post a circle you need to sign in with ORCID first. Say “sign in” and I will open Settings, where you sign in yourself. Then come back to Circles.' };
        const d = clean(args.description);
        if (!d) return { ok: false, say: 'Tell me the circle in one sentence: what, when, where, and how many people. For example: Thai lunch tomorrow at 12:30 for six, meet in the lobby.' };
        const r = (await dom.postCircle?.(d)) || { ok: false };
        const fields = (r.fields || []).filter((f) => f.value).map((f) => `${f.label}: ${f.value}`).join('; ');
        return { ...r, say: r.message || (r.ok ? `Here is the draft. ${fields || 'Some fields are still empty.'}${r.status ? ` ${r.status}` : ''} Nothing is posted yet. Say “post it” to post, or ask me to change a field.` : 'I could not fill in the form.') };
      }
      case 'fill_field': {
        const r = (await dom.fillField?.(clean(args.field), clean(args.value))) || { ok: false };
        return { ...r, say: r.message || (r.ok ? `${r.label || args.field} is now ${args.value}.` : `I can't find a field called “${args.field}”.`) };
      }
      case 'submit_form': {
        const s = await snap();
        if (!s.form || !s.form.submit) return { ok: false, say: 'There is no form open to post.' };
        if (!s.signedIn) return { ok: false, needs_sign_in: true, say: 'Posting needs ORCID sign-in first.' };
        const title = (s.form.fields || []).find((f) => /title/i.test(f.label))?.value || s.form.title || 'this circle';
        return propose('submit', { title, kind: 'circle' }, () => dom.submitForm());
      }
      case 'lookup_program': {
        const q = clean(args.question);
        if (!q) return { ok: false, say: 'What would you like to know?' };
        let r;
        try { r = (await dom.lookup?.(q)) || null; } catch { r = null; }
        if (!r || !r.text) return { ok: false, say: "I couldn't find that in the CHI'27 program.", sources: [] };
        lastSources = r.sources || [];
        return { ok: true, text: r.text, sources: lastSources, voice: r.voice, say: r.text };
      }
      default:
        return { ok: false, say: `I can't do “${name}” here.` };
    }
  }

  return {
    run,
    get pending() { return pending ? { id: pending.id, action: pending.action, title: pending.title, question: confirmQuestion(pending.action, pending) } : null; },
    cancel() { pending = null; },
  };
}
