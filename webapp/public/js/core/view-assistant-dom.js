/**
 * The DOM side of the per-view assistant (#217): reads what the current view shows and presses the view's own
 * buttons, so every action goes through the same code (and the same sign-in checks, toasts and announcements) as a tap.
 * Nothing here invents data: items, titles and details are the text on screen.
 */
import { classifyControl, viewKeyFromHash, VIEW_NAMES, matchTarget, narrowByKind } from './view-assistant.js';
import { auth, loadAuth } from './sign-in.js';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PANEL = '#va-layer';

function visible(el) {
  if (!el || !el.isConnected) return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  // Stacked recommendation cards mark inactive ones `inert`; they are still on the page and must be
  // readable and saveable ("the first researcher", "Xiaojuan Ma") (#221).
  if (el.closest('[inert]') && !el.closest('.cn-deck-card')) return false;
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  if (el.closest('.cn-deck-card')) return s.display !== 'none' && s.visibility !== 'hidden';
  return (r.width > 0 || r.height > 0) && s.visibility !== 'hidden' && s.display !== 'none';
}

/** Where the view lives: main, plus sheets the views open outside it. Never the assistant panel itself. */
function roots(doc = document) {
  const out = [doc.querySelector('#main')];
  for (const sel of ['#circle-sheet:not([hidden])', '#cn-person-sheet', '.inbox-pop[role="dialog"]']) {
    const el = doc.querySelector(sel);
    if (el && !out.some((r) => r && r.contains(el))) out.push(el);
  }
  return out.filter(Boolean);
}

function textOf(el) {
  if (!el) return '';
  const copy = el.cloneNode(true);
  copy.querySelectorAll('svg, script, style, .sr-only[aria-hidden="true"], [aria-hidden="true"]').forEach((n) => n.remove());
  return clean(copy.textContent);
}

const CONTAINER = 'article, .card, .ms-item, .ask-source, [role="dialog"], .cn-card, .cn-deck-card, .cn-paper-row, .cn-topic-results li, .cn-smart-people li, li, .sd-hero, header.ms-detail__head, .ms-detail';
const TITLE = '.ms-item__title, .title, h1, h2, h3, .cn-card-name, b, strong';

function containerOf(el) {
  const c = el.closest(CONTAINER);
  return c && !c.matches('#main') ? c : null;
}
function titleOf(container, doc = document) {
  const t = container?.querySelector(TITLE);
  const txt = clean(t ? textOf(t) : '');
  if (txt) return txt;
  return clean(textOf(doc.querySelector('#main h1')));
}

function dataOf(el) {
  const d = el.dataset || {};
  return {
    act: d.act, join: d.join, leave: d.leave, interest: d.interest, plan: d.plan, open: d.open,
    post: el.hasAttribute('data-post') ? '' : undefined,
    cnSavePerson: d.cnSavePerson, cnSavePaper: d.cnSavePaper, cnSaveAttendee: d.cnSaveAttendee,
    connSave: d.connSave, openSave: d.openSave,
  };
}

/** The gallery is a modal view within the Museum route. Read its current panel, including the zoom-dependent Board. */
function galleryContext(doc) {
  const gallery = doc.querySelector('.museum-root .gal:not([hidden]):not(.out)');
  if (!gallery) return null;
  const viewer = gallery.querySelector('.gal-viewer:not([hidden])');
  if (viewer) return {
    root: viewer, mode: 'Paper', title: textOf(viewer.querySelector('.gal-viewer-title')),
    summary: textOf(viewer.querySelector('.gal-viewer-authors')),
  };
  const board = gallery.querySelector('.gal-board:not([hidden])');
  if (board) return {
    root: board, mode: board.classList.contains('is-list') ? 'List' : 'Board',
    title: textOf(board.querySelector('.gal-board-title')),
    summary: textOf(board.querySelector('.gal-board-count')),
  };
  const network = gallery.querySelector('.gal-network:not([hidden])');
  if (network) return {
    root: network.querySelector('.gal-net-card') || network, mode: 'Networks',
    title: textOf(gallery.querySelector('.gal-stream-title')),
    summary: textOf(network.querySelector('.gal-net-card header p')) || textOf(network.querySelector('.gal-net-status')),
  };
  return { root: gallery, mode: 'Tour', title: clean(gallery.getAttribute('aria-label')) };
}

function galleryOpenItem(el) {
  const title = el.querySelector('.gal-card-title, .gal-li-title, .gal-net-work span');
  if (title) return { title: textOf(title), kind: 'paper', details: textOf(el) };
  if (!el.matches('.gal-network [data-person]')) return null;
  const label = el.querySelector('.gal-net-person-label');
  if (label) return { title: clean(label.firstChild?.textContent), kind: 'researcher', details: textOf(label) };
  const details = textOf(el.querySelector('title'));
  return { title: details.split(' · ')[0], kind: 'researcher', details };
}

/** What a page says about itself beyond its cards (the museum's spoken data summary, a session's time and room). */
function summaryOf(view, doc = document) {
  if (view === 'museum') return clean(doc.querySelector('#canvas-wrap')?.getAttribute('aria-label'));
  if (view === 'session' || view === 'item' || view === 'person') {
    const main = doc.querySelector('#main');
    const p = main?.querySelector('h1 ~ p, .sd-meta, .sd-when');
    return clean(textOf(p)).slice(0, 240);
  }
  if (view === 'community') {
    const nameInput = doc.querySelector('#cn-results #cn-me');
    if (visible(nameInput)) {
      const action = doc.querySelector('#cn-me-find');
      if (!nameInput.value.trim()) return clean(textOf(doc.querySelector('#cn-me-lead')));
      return action && !action.disabled ? 'Your name is filled in. Choose Connect to these people to find coauthor paths.' : 'Your name is filled in.';
    }
    return clean(textOf(doc.querySelector('#cn-scope')));
  }
  return '';
}

function sectionsOf(doc = document, view = '') {
  const main = doc.querySelector('#main');
  if (!main) return [];
  if (view === 'museum') {
    // The colour key and the floors are the museum's readable parts (the 3D scene itself is a picture).
    const keys = [...doc.querySelectorAll('#museumKey [aria-label], #yearChips button')].filter(visible)
      .map((b) => clean(b.getAttribute('aria-label') || textOf(b))).filter(Boolean);
    return keys.slice(0, 16).map((k) => ({ title: k.split('. ')[0], details: k }));
  }
  return [...main.querySelectorAll('h2, h3')].filter(visible).slice(0, 12).map((h) => {
    const box = h.closest('section, article, .card') || h.parentElement;
    return { title: clean(textOf(h)), details: clean(textOf(box)).slice(0, 600) };
  }).filter((s) => s.title);
}

/** The open form (circle post sheet, or any visible form in a sheet): its fields and their values. */
function formOf(doc = document) {
  const sheet = doc.querySelector('#circle-sheet:not([hidden]) form#cp-form');
  if (!sheet || !visible(sheet)) return null;
  const fields = [];
  for (const el of sheet.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea, select, button.cp-timebtn')) {
    if (!visible(el)) continue;
    const id = el.id;
    const lab = id ? sheet.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    const label = clean(textOf(lab)).replace(/\s*optional.*$/i, '') || clean(el.getAttribute('aria-label') || el.placeholder || id);
    let value = '';
    if (el.tagName === 'SELECT') value = clean(el.selectedOptions?.[0]?.textContent);
    else if (el.type === 'checkbox') value = el.checked ? 'yes' : '';
    else if (el.tagName === 'BUTTON') value = clean(el.getAttribute('value') || '');
    else value = clean(el.value);
    fields.push({ id, label, value });
  }
  const kind = sheet.querySelector('.cp-kind-now, [data-pick-kind][aria-pressed="true"], [data-pick-kind].is-selected');
  const kinds = [...sheet.querySelectorAll('[data-pick-kind]')].map((b) => clean(textOf(b))).filter(Boolean);
  fields.unshift({ id: 'kind', label: 'Type', value: kind ? clean(textOf(kind)) : '', options: kinds });
  return {
    step: sheet.dataset.step || '',
    fields,
    status: clean(textOf(sheet.querySelector('#cp-status'))),
    submit: Boolean(sheet.querySelector('.cp-submit')),
    title: clean(sheet.querySelector('#cp-title')?.value),
  };
}

/** A snapshot of the current view for the assistant: items with their actions, sections, the open form, sign-in. */
export function scanView(doc = document, { hash = location.hash } = {}) {
  const view = viewKeyFromHash(hash);
  const gallery = view === 'museum' ? galleryContext(doc) : null;
  const rail = view === 'museum' && !gallery ? doc.getElementById('museumKeyRail') : null;
  const topicList = rail && doc.getElementById('evolutionRows');
  const topicsScope = visible(topicList) ? 'the Topics list' : visible(rail)
    ? { yours: 'Yours', examples: 'Examples', all: 'All' }[rail.dataset.tab] : '';
  const items = new Map();
  const add = (key, title, kind, details, action, el, recommended = false) => {
    let it = items.get(key);
    if (!it) {
      it = { id: recommended ? key : `i${items.size + 1}`, title, kind, details, actions: [], els: {} };
      if (recommended) it.recommended = true;
      items.set(key, it);
    }
    if (!it.actions.includes(action)) it.actions.push(action);
    it.els[action] = el;
    if (kind && kind !== 'circle' && (!it.kind || it.kind === 'circle')) it.kind = kind;
  };
  for (const root of gallery ? [gallery.root] : roots(doc)) {
    for (const el of root.querySelectorAll('button, a.btn, [role="button"]')) {
      if (el.closest(PANEL) || !visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const work = gallery && galleryOpenItem(el);
      if (work?.title) add(work.title.toLowerCase(), work.title, work.kind, work.details, 'open', el);
      if (topicsScope) {
        const mainRail = topicsScope !== 'the Topics list';
        const topic = mainRail ? el.matches('#museumKeyRail [data-key-stream]')
          : el.matches('#evolutionRows [data-evo-id], #customStreamRows [data-custom-stream-id]');
        if (topic) {
          const title = textOf(el.querySelector(mainRail ? 'b' : '.evo-row-top > span > span:not(.legend-dot)'));
          const stats = textOf(el.querySelector(mainRail ? '.museum-key-row-res' : '.evo-row-spark'));
          const state = el.getAttribute('aria-pressed') === 'true' || el.classList.contains('is-focused') ? 'Selected' : el.classList.contains('is-hidden') ? 'Hidden on the tower' : '';
          const id = el.dataset.keyStream || el.dataset.evoId || el.dataset.customStreamId;
          if (title) add(`museum-topic:${id}`, title, 'topic', [title, stats, state].filter(Boolean).join('. '), 'open', el);
          continue;
        }
      }
      const personId = el.getAttribute('data-who');
      if (view === 'community' && personId && el.closest('#cn-results .cn-who')) {
        const name = textOf(el.querySelector('.cn-who-name'));
        const papers = textOf(el.querySelector('.cn-who-n'));
        if (name) add(`connections-person:${personId}`, name, 'researcher', [name, papers].filter(Boolean).join('. '), 'open', el, true);
        continue;
      }
      const c = classifyControl({ label: el.getAttribute('aria-label') || '', text: textOf(el), pressed: el.getAttribute('aria-pressed'), data: dataOf(el) });
      if (!c || c.action === 'post') continue;
      const container = containerOf(el);
      const title = c.target || titleOf(container, doc);
      if (!title) continue;
      const key = (c.kind === 'circle' || c.kind === 'circle-plan') && el.closest('[data-circle]') ? `circle:${el.closest('[data-circle]').dataset.circle}` : `${title.toLowerCase()}`;
      // In the gallery the nearest container is often the gallery dialog itself: its text describes the room, not this work.
      const whole = gallery && (!container || container.contains(gallery.root) || container === gallery.root);
      add(key, title, c.kind, whole ? title : textOf(container || doc.querySelector('#main')).slice(0, 600), c.action, el);
    }
  }
  const main = doc.querySelector('#main');
  const h1 = clean(textOf(main?.querySelector('h1')));
  return {
    view,
    title: gallery?.title || h1 || VIEW_NAMES[view],
    summary: gallery
      ? [`${gallery.mode}${gallery.title ? `: ${gallery.title}` : ''}.`, gallery.summary,
        gallery.mode === 'Board' && ![...items.values()].some((item) => item.actions.includes('open')) ? 'Zoom into the Board or switch to List to read titles.' : '',
      ].filter(Boolean).join(' ')
      : topicsScope === 'Yours' && ![...items.values()].some((item) => item.kind === 'topic')
        ? 'Yours has no traced topics yet. Select Examples or All to see research topics.'
        : topicsScope ? `Topics. Showing ${topicsScope}.` : summaryOf(view, doc),
    ...(gallery ? { galleryMode: gallery.mode } : {}),
    ...(topicsScope ? { topicsScope } : {}),
    // Circles shows Post (and Join) only to someone signed in, so its button counts as signed in too.
    signedIn: Boolean(auth.user) || Boolean(doc.querySelector('#circle [data-post]')),
    canPost: Boolean(doc.querySelector('#circle [data-post]')),
    items: [...items.values()],
    showRecommendations: view === 'community' && visible(doc.querySelector('#cn-results .cn-who')) && !visible(doc.querySelector('#cn-who-card')),
    sections: gallery ? [] : sectionsOf(doc, view),
    form: formOf(doc),
  };
}

async function settle(ms = 350) { await wait(ms); }

/** Press the view's own button for `action` on `item`, then say what changed (from the screen, not assumed). */
export async function performAction(item, action, { doc = document, rescan = () => scanView(doc) } = {}) {
  let el = item.els?.[action];
  if (!el || !el.isConnected) {
    const again = rescan().items.find((i) => i.els[action] && (item.recommended ? i.id === item.id : i.title === item.title));
    el = again?.els[action];
  }
  // Watching a circle is in its detail view: open it, then press I'm interested there.
  if ((!el || !el.isConnected) && (action === 'watch' || action === 'unwatch')) {
    const open = item.els?.open && item.els.open.isConnected ? item.els.open : rescan().items.find((i) => i.title === item.title)?.els.open;
    if (open) { open.click(); await settle(400); }
    const detail = doc.querySelector('#main [data-interest]');
    if (detail) {
      const on = detail.getAttribute('aria-pressed') === 'true';
      if ((action === 'watch' && on) || (action === 'unwatch' && !on)) return { ok: true, message: action === 'watch' ? `You are already watching “${item.title}”.` : `You were not watching “${item.title}”.` };
      el = detail;
    }
  }
  if (!el || !el.isConnected) return { ok: false, message: `The ${action} button for “${item.title}” is no longer on screen.` };
  if (item.recommended && action === 'open' && el.getAttribute('aria-expanded') === 'true') {
    return { ok: true, message: `“${item.title}” is already open.` };
  }
  if (item.kind === 'topic' && action === 'open' && el.getAttribute('aria-pressed') === 'true') {
    return { ok: true, message: `“${item.title}” is already selected.` };
  }
  const before = el.getAttribute('aria-pressed');
  const statusText = () => clean(doc.querySelector('#circle-status')?.textContent || '') || clean(doc.querySelector('.ms-snack__text')?.textContent || '');
  const statusBefore = statusText();
  if (typeof el.click === 'function') el.click();
  else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle(action === 'join' || action === 'leave' || action === 'watch' || action === 'unwatch' ? 900 : 400);
  // Only what the view newly said about this action (a status left over from an earlier one is not repeated).
  const status = statusText() === statusBefore ? '' : statusText();
  // Check the screen, not the click: the item should now offer the opposite action (Save → Remove, Join → Leave).
  const OPP = { save: 'remove', remove: 'save', join: 'leave', leave: 'join', watch: 'unwatch', unwatch: 'watch' };
  const after = el.isConnected ? el.getAttribute('aria-pressed') : null;
  let changed = el.isConnected && before != null && before !== after;
  if (!changed && OPP[action]) {
    const now = rescan().items.filter((i) => i.title === item.title);
    if (now.some((i) => i.actions.includes(OPP[action]))) changed = true;
    else if (action === 'watch' || action === 'unwatch') changed = Boolean(doc.querySelector(`#main [data-interest][aria-pressed="${action === 'watch'}"]`));
  }
  const done = {
    save: `Saved “${item.title}”.`, remove: `Removed “${item.title}”.`, join: `You joined “${item.title}”.`, leave: `You left “${item.title}”.`,
    watch: `You are watching “${item.title}”.`, unwatch: `You stopped watching “${item.title}”.`, open: `Opened “${item.title}”.`,
  }[action];
  if (/sign in|not signed|error|could not|couldn't|failed/i.test(status) && action !== 'open') return { ok: false, message: status };
  return { ok: changed || action === 'open', message: changed || action === 'open' ? `${done}${status && !done.includes(status) ? ` ${status}` : ''}` : `I pressed ${action}, but nothing changed on screen.${status ? ` ${status}` : ''}` };
}

const setValue = (el, value) => {
  try {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc?.set) desc.set.call(el, value); else el.value = value;
  } catch { el.value = value; }
  const Ev = typeof Event === 'function' ? Event : function (type) { this.type = type; };
  el.dispatchEvent?.(new Ev('input', { bubbles: true }));
  el.dispatchEvent?.(new Ev('change', { bubbles: true }));
};

async function waitFor(fn, ms = 15000, step = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await wait(step); }
  return null;
}

/** Click `el` once it is enabled. Returns false if it is still disabled when `timeout` elapses (#220). */
export async function clickWhenEnabled(el, { timeout = 12000, wait = waitFor } = {}) {
  if (!el) return false;
  if (!el.disabled) { el.click(); return true; }
  const ok = await wait(() => el.isConnected !== false && !el.disabled, timeout);
  if (!ok) return false;
  el.click();
  return true;
}

/** Open a programme paper, person or session from a lookup source and press its own save control (#221). */
export async function saveLookupSource(source, action, { doc = document, navigate, rescan = () => scanView(doc) } = {}) {
  const kind = source?.kind === 'item' ? 'paper' : source?.kind === 'person' ? 'researcher' : source?.kind;
  const id = source?.id;
  const title = source?.title || 'that item';
  const hash = kind === 'paper' ? `#/item/${encodeURIComponent(id)}`
    : kind === 'researcher' ? `#/person/${encodeURIComponent(id)}`
    : kind === 'session' ? `#/session/${encodeURIComponent(id)}` : '';
  if (!hash || !id) return { ok: false, message: `I couldn't open “${title}”.` };
  if (navigate) navigate(hash);
  else if (typeof location !== 'undefined') location.hash = hash;
  const kindWord = kind === 'paper' ? 'paper' : kind === 'researcher' ? 'researcher' : 'session';
  const found = await waitFor(() => {
    const s = rescan();
    const pool = (s.items || []).filter((i) => i.actions?.includes(action) || i.actions?.includes(action === 'save' ? 'remove' : 'save'));
    const narrowed = narrowByKind(pool, kindWord);
    const m = matchTarget(narrowed.items, title);
    return m.item || null;
  }, 8000);
  if (!found) return { ok: false, message: `I opened “${title}” but could not ${action} it on that page.` };
  return performAction(found, action, { doc, rescan });
}

/** Search on the current view, through its own field and button. */
export async function searchView({ query, to = '' }, { doc = document, hash = location.hash } = {}) {
  const view = viewKeyFromHash(hash);
  if (view === 'community') {
    const from = doc.querySelector('#cn-name-0');
    if (!from) return { ok: false, message: 'The From field is not on screen.' };
    setValue(from, query);
    const toEl = doc.querySelector('#cn-name-1');
    if (to && toEl) setValue(toEl, to);
    const find = doc.querySelector('#cn-find');
    if (!find) return { ok: false, message: 'The Find button is not on screen.' };
    // Find stays disabled until the page has classified the query (async). Clicking early does nothing (#220).
    const before = doc.querySelector('#cn-results')?.innerHTML || '';
    if (!(await clickWhenEnabled(find, { timeout: 12000 }))) {
      return { ok: false, message: 'The name or topic is still being recognised. Try again in a moment, or pick a name from the list.' };
    }
    await waitFor(() => find.classList?.contains?.('is-busy'), 800);
    await waitFor(() => !find.disabled && !find.classList?.contains?.('is-busy') && (doc.querySelector('#cn-results')?.innerHTML || '') !== before, 15000);
    await settle(300);
    const nPeople = doc.querySelectorAll('#cn-results .cn-who-node, #cn-results [data-cn-save-person]').length;
    const nPapers = doc.querySelectorAll('#cn-results [data-cn-save-paper], #cn-results .cn-paper-row').length;
    if (nPeople || nPapers) {
      const bits = [];
      if (nPeople) bits.push(`${nPeople} ${nPeople === 1 ? 'researcher' : 'researchers'}`);
      if (nPapers) bits.push(`${nPapers} ${nPapers === 1 ? 'paper' : 'papers'}`);
      return { ok: true, message: `I found ${bits.join(' and ')} for ${query}${to ? ` to ${to}` : ''}. Ask me to read them, or to save one.` };
    }
    return { ok: true, message: `I looked up ${query}${to ? ` to ${to}` : ''}, but there is nothing new to read yet. Ask me to read the results, or try another name or topic.` };
  }
  if (view === 'museum') {
    const box = doc.querySelector('#streamQueryInput');
    if (!box) return { ok: false, message: 'The trace field is not on screen.' };
    setValue(box, query);
    const form = box.closest('form');
    const btn = doc.querySelector('#tracerBar button[type="submit"], #streamTraceBtn, #tracerBar .tracer-go');
    if (btn) btn.click(); else if (form?.requestSubmit) form.requestSubmit(); else box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return { ok: true, message: `Tracing ${query} across the years.` };
  }
  if (view === 'schedule') {
    const cmd = doc.querySelector('#cmd');
    if (!cmd) return { ok: false, message: 'The search field is not on screen.' };
    setValue(cmd, query);
    cmd.form?.requestSubmit ? cmd.form.requestSubmit() : cmd.form?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await settle(500);
    const n = doc.querySelectorAll('#main article.card.sess[data-sid]').length;
    return { ok: true, message: n ? `${n} sessions match ${query}. Ask me to read them.` : `Nothing matches ${query}.` };
  }
  return { ok: false, message: 'There is no search on this page. You can ask me a programme question instead.' };
}

const GO = {
  schedule: '#/schedule', 'my schedule': '#/schedule/mine', museum: '#/museum', circle: '#/circle/circles', circles: '#/circle/circles',
  connections: '#/connections', 'co-authorship networks': '#/connections', 'coauthorship networks': '#/connections', 'co-authorship network': '#/connections',
  ask: '#/guide', 'ask mochi': '#/guide', guide: '#/guide', about: '#/about', privacy: '#/privacy', settings: '#/settings', 'sign in': '#/settings',
};
export function hashForView(name) { return GO[clean(name).toLowerCase()] || ''; }

/** The newest circles from the Circles API (read only), newest first, as on-screen facts. */
export async function newestCircles({ limit = 5, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl('api/v1/circle/circles', { credentials: 'same-origin' });
    if (!res.ok) return { ok: false, circles: [], message: res.status === 401 ? 'Circles are locked until the site is unlocked.' : 'I could not load circles just now.' };
    const { circles = [] } = await res.json();
    const list = [...circles].sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)).slice(0, limit);
    return { ok: true, circles: list.map((c) => ({ title: clean(c.title), kind: c.kind || '', when: whenText(c.startsAt), place: clean(c.place), posted: c.createdAt || '' })) };
  } catch { return { ok: false, circles: [], message: 'I could not load circles just now.' }; }
}
function whenText(startsAt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(startsAt || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} ${m[4]}:${m[5]}`;
}

/** Open Post a circle, put the sentence in its first step, press Next, and read the filled-in draft back. */
export async function postCircleDraft(description, { doc = document } = {}) {
  let say = doc.querySelector('#circle-sheet:not([hidden]) #cp-say');
  if (!say && !doc.querySelector('#circle-sheet:not([hidden]) #cp-form[data-step="form"]')) {
    const fab = doc.querySelector('#circle [data-post]');
    if (!fab) return { ok: false, needs_sign_in: true, message: 'The Post a circle button is not here. Sign in with ORCID first, on the Settings page.' };
    fab.click();
    say = await waitFor(() => doc.querySelector('#circle-sheet:not([hidden]) #cp-say'), 4000);
  }
  if (say) {
    setValue(say, description);
    const next = doc.querySelector('#circle-sheet [data-fill]');
    if (!next) return { ok: false, message: 'The Next button is not on screen.' };
    next.click();
    const ok = await waitFor(() => doc.querySelector('#circle-sheet:not([hidden]) #cp-form[data-step="form"]') || (/couldn|could not|try again|refused|no email/i.test(doc.querySelector('#cp-status')?.textContent || '') ? 'err' : null), 20000);
    if (!ok || ok === 'err') return { ok: false, message: clean(doc.querySelector('#cp-status')?.textContent) || 'The form did not fill in. You can fill it yourself, or tell me again.' };
  }
  await settle(200);
  const form = formOf(doc);
  return { ok: Boolean(form), fields: form?.fields || [], status: form?.status || '' };
}

/** Change one field of the open circle form by its label. Nothing is posted. */
export async function fillFormField(field, value, { doc = document } = {}) {
  const form = formOf(doc);
  if (!form) return { ok: false, message: 'There is no form open.' };
  const want = clean(field).toLowerCase().replace(/^the\s+/, '');
  const alias = { place: 'meeting point', where: 'meeting point', location: 'meeting point', seats: 'seats', size: 'seats', people: 'seats', name: 'title', day: 'day', date: 'day', note: 'note' };
  const key = alias[want] || want;
  if (/^(type|kind|category|tag)$/.test(key)) {
    const change = doc.querySelector('#circle-sheet [data-change-type]');
    if (change) { change.click(); await settle(250); }
    const chips = [...doc.querySelectorAll('#circle-sheet [data-pick-kind]')];
    const v = clean(value).toLowerCase();
    const chip = chips.find((b) => clean(textOf(b)).toLowerCase() === v) || chips.find((b) => clean(textOf(b)).toLowerCase().includes(v));
    if (!chip) return { ok: false, message: `The types are: ${chips.map((b) => clean(textOf(b))).join(', ') || 'not shown'}.` };
    chip.click(); await settle(250);
    return { ok: true, label: 'Type', message: `Type is now ${clean(textOf(chip))}.` };
  }
  const f = form.fields.find((x) => x.label.toLowerCase().startsWith(key)) || form.fields.find((x) => x.label.toLowerCase().includes(key));
  if (!f || !f.id || f.id === 'kind') return { ok: false, message: `I can't change “${field}” by voice. The fields I can change are: ${form.fields.filter((x) => x.id && x.id !== 'kind' && x.id !== 'cp-time').map((x) => x.label).join(', ')}.` };
  const el = doc.getElementById(f.id);
  if (el.tagName === 'BUTTON') return { ok: false, message: 'Set the time with the Time button in the form, or tell me the whole circle again with the time in it.' };
  if (el.tagName === 'SELECT') {
    const opt = [...el.options].find((o) => clean(o.textContent).toLowerCase().includes(clean(value).toLowerCase()));
    if (!opt) return { ok: false, message: `${f.label} can be: ${[...el.options].map((o) => clean(o.textContent)).join(', ')}.` };
    el.value = opt.value; el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, label: f.label, message: `${f.label} is now ${clean(opt.textContent)}.` };
  }
  setValue(el, value);
  return { ok: true, label: f.label, message: `${f.label} is now ${value}.` };
}

/** Press the form's own Post button (only after the attendee confirmed), then report what the sheet says. */
export async function submitOpenForm({ doc = document } = {}) {
  const btn = doc.querySelector('#circle-sheet:not([hidden]) .cp-submit');
  if (!btn) return { ok: false, message: 'There is no form open to post.' };
  btn.click();
  const done = await waitFor(() => (!doc.querySelector('#circle-sheet:not([hidden]) #cp-form') ? 'closed' : null), 8000);
  if (done) return { ok: true, message: 'Your circle is posted.' };
  return { ok: false, message: clean(doc.querySelector('#cp-status')?.textContent) || 'The circle was not posted. Check the form.' };
}

/** The assistant's DOM adapter, for createAssistant(). */
export function domAdapter({ navigate = (h) => { location.hash = h; }, lookup, userContext } = {}) {
  const withUser = (snap) => { try { snap.user = userContext?.() || null; } catch { /* no saves to read */ } return snap; };
  return {
    scan: async () => { if (!auth.checked) { try { await loadAuth(); } catch { /* signed out */ } } return withUser(scanView()); },
    userContext: () => userContext?.() || null,
    perform: (item, action) => performAction(item, action),
    search: (q) => searchView(q),
    goTo: async (name) => { const h = hashForView(name); if (!h) return { ok: false }; navigate(h); await settle(500); return { ok: true, message: `Opened ${clean(name)}. Ask me what is here.` }; },
    newCircles: () => newestCircles(),
    postCircle: (d) => postCircleDraft(d),
    fillField: (f, v) => fillFormField(f, v),
    submitForm: () => submitOpenForm(),
    lookup,
    saveSource: (source, action) => saveLookupSource(source, action, { navigate }),
  };
}
