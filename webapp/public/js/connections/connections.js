import { searchAttendees, combinedPaths, mapSvg, normalize, findPaths, shortestToEach, addNextPaths, hasMorePaths, flattenPaths } from './graph.js';
import { reachableByPath, linkHub } from './open-recommend.js';
import { createSavedSessions, pickPersonSession, meetupEntryId, readingListHtml, SAVED_SESSIONS_KEY, dedupePapers, matchProgramPaper } from '../core/saved-sessions.js';
import { syncSavedPeopleBadge } from '../core/topnav.js';
import {
  layoutPathNetwork, pathNetworkHtml, personSheetHtml, papersForPerson, paperTitleHtml, paperBookmarkHtml,
  wirePathGestures, baseBox, currentBox, setViewBox, zoomBox, meetFit, PATH_VIEW_W,
  boundsOfPath, moveNodeInLayout, applyNodePositions, syncPathLayout, applyBaseBox, NODE_NUDGE, syncSavedMarks,
} from './path-network.js';
import { pathStorySteps, pathCaptionHtml, captionStepHtml, bubbleLeft } from './path-network.js';
import { enrichChi, publicEnrichStatus } from './enrich.js';
import { getOpenAlexKey, clearStoredOpenAlexKey } from '../community/community-saved.js';
import { closeOverflowMenu, isInsideOverflowMenu } from './overflow-menu.js';
import { attachTimeout, SEARCH_TIMEOUT_MS, FINDING_STATUS, tooLongHtml } from './search-load.js';
import { loadChiIndex, resolveChiPerson, connectChiPeople, chiNameSuggestions } from './chi.js';
import { CIRCLE_SIGN_IN_NOTICE, loadAuth } from '../core/sign-in.js';
import { lookupOrcidChiWorks, attachOrcidPerson, youFromLabel, NO_CHI_MESSAGE, OFFLINE_MESSAGE } from '../core/orcid-works.js';
import { attendeeForOrcid, chi27Listing, orcidFromStatus, parseOrcidInput } from './orcid-input.js';
import { createSavedConnections, pathKey, isPathEntry, savedPathEdges, savedPathNames, SAVED_CONNECTIONS_KEY, savedConnectionsHtml } from './saved-connections.js';
import { savedPeopleHtml, savedPeopleEntries, personNameOf, foldEmptyHtml } from './saved-people.js';
import { parseCommaNames } from './comma-names.js';
import { icon } from './cn-icons.js';
import { researchersForTopic, researchersByName, pickMore, topicSuggestions, describeTopic, topicCompletions } from './topic-search.js';
import { stageMessage } from './stage-message.js';
import { startPlaceholderTyper } from './placeholder-typer.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (s) => { try { const u = new URL(s); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
let mounted;
const initials = (name) => String(name || '').trim().split(/\s+/).map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase();
export function isCommunityMounted() { return Boolean(mounted?.root.isConnected); }
export function unmountCommunity() { mounted?.unbindPathGestures?.(); mounted?.abort?.abort(); mounted?.events.abort(); mounted = null; }

/** People on the canvas per search (#271): 5 at a time; the pool is what Refresh draws from. */
const WHO_SHOWN = 5;
const WHO_POOL = 60;
/** Paths from you to the kept people (#273): up to 4 links, and at most 3 paths per kept person (More paths). */
const MAX_LINKS = 4;
const PATHS_EACH = 3;
/** Step 1 state: who is on the canvas, who was kept / skipped / ever shown. Kept is session-only (never stored). */
const freshWho = () => ({ query: '', mode: '', pool: [], people: [], kept: new Set(), skipped: new Set(), shown: new Set(), round: 0, found: 0, missing: [], justPicked: false, busy: false, failed: false, token: 0, me: '' });
// In memory for this page load only, so kept people (and the name typed for You) survive switching tabs.
let lastWho = null;

/**
 * A person node on the canvas: initials circle, name, paper icon + count. Kept: kept style + check badge. Not kept: a
 * small ✕ at the circle's top right skips them — its own button beside the node (never a button in a button).
 */
const whoNodeHtml = (p, { kept = false, size = 44, open = false } = {}) => `<li class="cn-who-item" style="--av: ${size}px"><button type="button" class="cn-who-node${kept ? ' is-kept' : ''}" data-who="${esc(p.id)}" aria-expanded="${open}" aria-controls="cn-who-card">
  <span class="cn-who-av" aria-hidden="true">${esc(initials(p.name))}${kept ? `<span class="cn-who-check">${icon('tick', 11)}</span>` : ''}</span><span class="cn-who-name">${esc(p.name)}</span><span class="cn-who-n">${icon('paper', 14)}${p.count}<span class="cn-sr"> ${p.count === 1 ? 'paper' : 'papers'}${kept ? ', kept' : ''}</span></span></button>${kept ? '' : `<button type="button" class="cn-who-skip" data-who-skip="${esc(p.id)}" aria-label="${esc(`Skip ${p.name}`)}" title="Skip">${icon('close', 14)}</button>`}</li>`;

export function communityShellHtml() {
  return `<section id="community" class="connections" aria-labelledby="connections-title">
    <header class="cn-header"><h1 id="connections-title">Who should I meet at CHI?</h1>
      <details class="cn-menu"><summary aria-label="Connections options"></summary><div role="group" aria-label="Connections options">
        <button class="btn cn-mi" id="cn-save" type="button" disabled>${icon('image', 19)}Save map</button><button class="btn cn-mi" id="cn-save-data" type="button" disabled>${icon('download', 19)}Save data</button>
        <hr class="cn-menu-sep">
        <details class="cn-about" open><summary>${icon('info', 19)}<span>About this data</span>${icon('chevD', 19)}</summary><div class="cn-about-body">
        <p>${icon('db', 14)}CHI 2023–2026 programs first, then OpenAlex.</p>
        <p>${icon('offline', 14)}CHI search works offline once cached. OpenAlex needs internet and receives author names, titles and IDs.</p>
        <p>${icon('split', 14)}Up to 4 links per path. Same names are never merged.</p>
        <label for="cn-key">OpenAlex key · optional</label><div class="cn-key-row"><input id="cn-key" type="password" class="input" autocomplete="off"><button type="button" class="cn-clear" id="cn-clear-key" hidden aria-label="Clear OpenAlex key">×</button></div><p class="cn-about-note">Stays on this page; sent to OpenAlex only.</p></div></details></div></details>
    </header>
    <form id="cn-form" class="cn-form" role="search">
      <label for="cn-name-0" class="cn-ask-label">Start with research keywords or a name</label>
      <div class="cn-ask">
        <div class="cn-name-row">
          <button class="cn-find" id="cn-find" aria-label="Find people" title="Find" disabled>${icon('search', 20)}</button>
          <input class="input" id="cn-name-0" type="text" autocomplete="off" enterkeyhint="search" placeholder="" role="combobox" aria-autocomplete="list" aria-controls="cn-ask-list" aria-expanded="false">
          <button type="button" class="cn-clear" id="cn-clear-0" hidden aria-label="Clear" title="Clear">${icon('close', 18)}</button>
        </div>
        <ul class="cn-me-list cn-ask-list" id="cn-ask-list" role="listbox" aria-label="Matching people and topics" hidden></ul>
      </div>
    </form>
    <div class="cn-status-row"><button type="button" class="cn-status-btn cn-status-back" data-cn-back-who hidden aria-label="Back to the people you kept" title="Back to people">${icon('chevL', 22)}</button><p id="cn-status" role="status" aria-live="polite"></p><span id="cn-status-action"></span></div>
    <div id="cn-profiles"></div>
    <div id="cn-results"></div>
    <div class="cn-folds">
      <div id="cn-conns-host"></div>
      <div id="cn-people-host"></div>
      <div id="cn-reading-host"></div>
    </div>
  </section>`;
}
export async function mountCommunity(root, model) {
  unmountCommunity();
  const state = { root, events: new AbortController(), selected: [null, null], profiles: [null, null], result: null, edge: null, version: 0, pathEnds: null, orcidToken: 0, nodePositions: {}, who: lastWho || freshWho(), whoCard: null };
  lastWho = state.who;
  mounted = state;
  const savedSessions = createSavedSessions(globalThis.localStorage);
  const savedConnections = createSavedConnections(globalThis.localStorage);
  const $ = (s) => root.querySelector(s);
  const on = (el, event, fn) => el.addEventListener(event, fn, { signal: state.events.signal });
  // quiet: a result count once the result is on screen ("2 paths found"). Still announced (same live region), but
  // visually hidden (.is-quiet), so the page shows the result, not a line about it. Every other message shows.
  // On the paths map the More paths action stays beside whatever the line says.
  const pathsAction = () => (state.result?.kept ? stageMessage(stageState()).action : null);
  const status = (text, { quiet = false } = {}) => { const el = $('#cn-status'); if (!el) return; el.classList.toggle('is-quiet', quiet); el.textContent = text; setStatusAction(pathsAction()); };
  const statusHtml = (html) => { const el = $('#cn-status'); if (!el) return; el.classList.remove('is-quiet'); el.innerHTML = html; setStatusAction(null); };
  /** At most one icon action beside the status line (stageMessage's action). */
  function setStatusAction(action) {
    const host = $('#cn-status-action');
    if (!host) return;
    host.innerHTML = action ? `<button type="button" class="cn-status-btn" data-cn-status-action="${esc(action.id)}" aria-label="${esc(action.label)}" title="${esc(action.title || action.label)}">${icon(action.icon, 20)}</button>` : '';
  }
  const showTooLong = () => { statusHtml(tooLongHtml()); syncControls(); };
  const menu = root.querySelector('details.cn-menu');
  const menuSummary = menu?.querySelector(':scope > summary');
  on(document, 'pointerdown', (e) => {
    // A tap outside the person card closes it (a tap on another person opens theirs instead).
    if (state.whoCard && !e.target.closest?.('#cn-who-card, [data-who]')) closeWhoCard();
    if (!menu?.open) return;
    if (isInsideOverflowMenu(menu, e.target)) return;
    closeOverflowMenu(menu);
  });
  on(document, 'keydown', (e) => {
    if (e.key !== 'Escape' || !menu?.open) return;
    if ((state.sheetPerson || state.whoCard) && !e.target.closest?.('details.cn-menu')) return;
    e.preventDefault();
    closeOverflowMenu(menu, menuSummary, { restoreFocus: true });
  });
  /** Your name field (#cn-me), in a bubble under You on the canvas once someone is kept (#273). ORCID / name logic
   * fills it. The bubble is built once per visit and moved back into the canvas after each redraw, so it is found
   * here even while it is off the page (Find paths running, the map up). */
  const meField = () => state.meForm?.querySelector('#cn-me') || null;
  /** Find, clear, Try and Redraw follow the input, the canvas and the saved paths. */
  const syncControls = () => {
    const input = $('#cn-name-0');
    const query = (input?.value || '').trim();
    const busy = Boolean(state.busy || state.who.busy);
    const find = $('#cn-find');
    if (find) { find.disabled = busy || !query; find.classList.toggle('is-busy', busy); }
    $('#cn-status')?.classList.toggle('is-busy', busy);
    const go = state.meForm?.querySelector('#cn-me-find'); if (go) go.disabled = busy;
    const meClear = state.meForm?.querySelector('#cn-me-clear'); if (meClear) meClear.hidden = !meField()?.value;
    $('#cn-results')?.setAttribute('aria-busy', String(busy));
    const clear = $('#cn-clear-0'); if (clear) clear.hidden = !input?.value;
  };
  /* ── Saved paths (#275) ──
     Listed in the Saved connections fold (Yun 2026-12-03; the ↺ button is gone). Show draws that one path; Show all
     (2 or more) draws them all on one map. */
  const savedPathEntries = () => savedConnections.list().filter(isPathEntry);
  /** Show (or Show all) in Saved connections: the map shows that saved path (or all of them), and takes focus. */
  const drawSaved = async (entries, { one = false } = {}) => {
    const n = await showSavedPaths(entries, { names: one ? savedPathNames(entries[0]) : null });
    if (mounted !== state) return;
    root.querySelector('.cn-path-canvas')?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    root.querySelector('.cn-path-svg')?.focus?.({ preventScroll: true });
    status(stageMessage(n ? stageState(entries.length - n) : { stage: 'saved-paths', count: 0, undrawn: entries.length }).text);
  };
  const youTag = $('#cn-you-tag');
  const keyInput = $('#cn-key');
  const setKeyClear = () => { const btn = $('#cn-clear-key'); if (btn) btn.hidden = !(keyInput?.value); };
  const clearOpenAlexKeyField = () => {
    if (keyInput) keyInput.value = '';
    clearStoredOpenAlexKey();
    setKeyClear();
    keyInput?.focus({ preventScroll: true });
    status('OpenAlex key cleared');
  };
  if (keyInput) {
    if (!keyInput.value) keyInput.value = getOpenAlexKey() || '';
    setKeyClear();
    on(keyInput, 'input', setKeyClear);
  }
  const hideYouTag = () => { if (youTag) { youTag.hidden = true; youTag.innerHTML = ''; } };
  const showYouTag = (user) => {
    const info = youFromLabel(user);
    if (!youTag || !info.tag) { hideYouTag(); return; }
    youTag.hidden = false;
    youTag.innerHTML = `You · ORCID <span class="orcid-id">${esc(user.orcid)}</span>`;
  };
  const profileFromOrcid = (person, index) => {
    if (person?.source === 'orcid' && person.chiPapers?.length) {
      return attachOrcidPerson(index, { orcid: person.orcid, name: person.name, papers: person.chiPapers });
    }
    return null;
  };
  const nameFallback = (user, message) => {
    status(message || NO_CHI_MESSAGE);
    if (!user?.name) return false;
    const matches = searchAttendees(model, user.name);
    const target = user.name.trim().toLowerCase();
    const exact = matches.filter((p) => (p.name || '').trim().toLowerCase() === target);
    const pick = exact.length === 1 ? exact[0] : (matches.length === 1 ? matches[0] : null);
    if (pick) {
      state.selected[0] = pick; state.profiles[0] = null;
      const me = meField(); if (me) me.value = pick.name;
      syncControls();
      status(message || NO_CHI_MESSAGE);
      return true;
    }
    return false;
  };

  /** Show what From is when it came from an ORCID iD (point 1): You, listed or not on CHI'27. */
  const showOrcidTag = (person, { you = false } = {}) => {
    if (!youTag) return;
    const listing = { listed: 'On the CHI\'27 programme', 'same-name': 'A CHI\'27 author has the same name', 'not-listed': 'Not a CHI\'27 author', unknown: 'Name private on ORCID' }[person.chi27] || '';
    youTag.hidden = false;
    youTag.innerHTML = `${you ? 'You · ' : ''}ORCID <span class="orcid-id">${esc(person.orcid)}</span>${listing ? ` · <span class="cn-listing" data-listing="${esc(person.chi27)}">${esc(listing)}</span>` : ''}`;
  };
  const fetchOrcidName = async (orcid) => {
    try {
      const res = await fetch(`api/v1/orcid/${encodeURIComponent(orcid)}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (res.status === 400) return { ok: true, found: false, name: '' };
      if (!res.ok) return { ok: false, found: true, name: '' };
      const body = await res.json();
      return { ok: true, found: body.found !== false, name: String(body.name || '') };
    } catch { return { ok: false, found: true, name: '' }; }
  };
  /**
   * Anyone with an ORCID iD can be From (issue #167, point 1). The iD is checked on the device (format and
   * check digit), the public name comes from ORCID's public API via /api/v1/orcid/:id, and CHI papers from
   * OpenAlex. Nothing is invented: a private name shows as "ORCID 0000-…".
   */
  const selectOrcidFrom = async (orcid, { knownName = '', user = null } = {}) => {
    const token = ++state.orcidToken;
    const input = meField();
    clearResults();
    state.selected[0] = null; state.profiles[0] = null; state.fromOrcid = null; syncControls();
    if (input) input.value = knownName || orcid;
    status(`Looking up ORCID ${orcid}…`);
    let name = knownName, nameNote = '';
    if (!name) {
      const r = await fetchOrcidName(orcid);
      if (token !== state.orcidToken || mounted !== state) return null;
      if (!r.found) { status(`ORCID has no public record for ${orcid}. Check the iD and try again.`); hideYouTag(); return null; }
      name = r.name;
      if (!r.ok) nameNote = ' Couldn’t reach ORCID for the name.';
    }
    let lookup;
    try { const loaded = await loadChiIndex(); lookup = await lookupOrcidChiWorks({ orcid, papers: loaded.papers }); }
    catch { lookup = { ok: false, reason: 'offline', papers: [] }; }
    if (token !== state.orcidToken || mounted !== state) return null;
    const attendee = attendeeForOrcid(model, orcid);
    const chi27 = nameNote && !name ? 'unknown' : chi27Listing(model, { orcid, name });
    const display = name || (attendee?.name) || `ORCID ${orcid}`;
    const chiPapers = lookup.ok ? lookup.papers : [];
    state.selected[0] = attendee
      ? { ...attendee, orcid, chiPapers, source: 'orcid', attendeeId: attendee.id, chi27 }
      : { id: `orcid:${orcid}`, name: display, orcid, chiPapers, source: 'orcid', attendeeId: null, chi27, nameUnknown: !name };
    state.profiles[0] = null;
    if (user) state.fromOrcid = { user, suggested: true, lookup };
    if (input) input.value = display;
    showOrcidTag(state.selected[0], { you: Boolean(user) });
    syncControls();
    status(orcidFromStatus({ orcid, name, chi27, chiPapers: chiPapers.length, lookup: lookup.reason === 'offline' ? 'offline' : 'ok' }) + nameNote);
    return state.selected[0];
  };
  /** CHI-corpus profile by name, except when the ORCID name is private (there is no name to match). */
  const resolveByName = (index, person, items) => (person?.source === 'orcid' && person.nameUnknown) ? { candidates: [] } : resolveChiPerson(index, person, items);

  const clearResults = () => {
    state.unbindPathGestures?.(); state.unbindPathGestures = null;
    state.version++; state.abort?.abort(); state.busy = false; state.result = null; state.edge = null;
    state.pathEnds = null; state.sheetPerson = null; state.layout = null;
    state.nodePositions = {}; state.pathBox = null; state.targets = null; state.keptPaths = null; state.savedEntries = null;
    renderWho();
    renderMe();
    $('#cn-profiles').innerHTML = ''; $('#cn-save').disabled = true; $('#cn-save-data').disabled = true;
    showStage();
    renderReading();
  };

  /* ── Step 1, who (#271, #274, #272) ──
     The input takes a research area (the page asks for one). Comma-separated names still work quietly: Circles'
     Connect and Saved researchers → See connections put named people on the canvas that way. An area recommends the 5 CHI 2023–2026 authors with the
     most matching papers; names put those people on the canvas. Tap a person for their card: Skip removes them,
     Keep marks them (session only). Refresh swaps everyone not kept for 5 others never shown. */
  const whoPerson = (id) => state.who.people.find((p) => p.id === id) || null;
  /** What the status line says now (stageMessage), from what the page shows. */
  const stageState = (undrawn = 0) => {
    const w = state.who;
    if (state.result?.saved) return { stage: 'saved-paths', count: state.result.paths.length, names: state.result.savedNames || null, undrawn };
    if (state.result?.kept) return { stage: 'paths', unlinked: state.keptPaths?.unlinked.length || 0, more: Boolean(state.keptPaths?.more), among: state.result.among || null };
    if (w.busy) return { stage: 'searching', query: w.query };
    if (w.query && !w.failed && !w.found) return { stage: 'no-results', query: w.query, missing: w.missing, suggestions: w.suggestions, read: w.read };
    if (!w.people.length) return { stage: 'empty' };
    // Right after Refresh the line says so, even with people kept; the next Keep or Skip brings "N kept" back.
    if (w.kept.size && !w.justPicked) return { stage: 'kept', kept: w.kept.size, missing: w.missing };
    return { stage: 'recommended', count: w.people.filter((p) => !w.kept.has(p.id)).length, query: w.query, names: w.mode === 'names', round: w.round, missing: w.missing, read: w.read, byName: Boolean(w.byName), found: w.byName ? (w.nameCount || w.found) : w.found };
  };
  function showStage() {
    const { text, action, suggestions } = stageMessage(stageState());
    if (suggestions?.length) {
      // Did you mean: each option is a whole search; tapping one puts it in the field and runs it.
      statusHtml(`${esc(text)} ${suggestions.map((q, i) => `${i ? (i === suggestions.length - 1 ? ' or ' : ', ') : ''}<button type="button" class="cn-suggest" data-cn-suggest="${esc(q)}">${esc(q)}</button>`).join('')}?`);
      return;
    }
    status(text);
    setStatusAction(action);
  }
  // Refresh is offered while the topic has anyone not on the canvas now; once everyone has been shown it starts over.
  const morePicksLeft = () => {
    const w = state.who, onCanvas = new Set(w.people.map((p) => p.id));
    return w.mode === 'topic' && w.pool.some((p) => !onCanvas.has(p.id) && !w.skipped.has(p.id) && !w.kept.has(p.id));
  };
  /** The canvas for step 1: the people as nodes, Refresh, and (after a Keep) where "You" will go. */
  function renderWho() {
    const host = $('#cn-results');
    if (!host || state.result) return;
    const w = state.who;
    // Typing in the You bubble while the canvas redraws (an ORCID lookup, a CHI author pick): the field keeps focus.
    const typing = meField() && document.activeElement === meField() ? { start: meField().selectionStart, end: meField().selectionEnd } : null;
    if (!w.people.length) { host.innerHTML = ''; return; }
    const max = Math.max(1, ...w.people.map((p) => p.count));
    const nodes = w.people.map((p) => whoNodeHtml(p, { kept: w.kept.has(p.id), open: state.whoCard === p.id, size: Math.round(44 + 8 * (p.count / max)) })).join('');
    // You: on its own row at the top of the canvas, above the people, so the paths that follow read top-down from
    // you to them; tap to type your name in the bubble under it.
    const you = w.people.length ? `<div class="cn-who-you-item"><button type="button" class="cn-who-you" data-who-you aria-label="You, add your name to connect to these people">${'<span class="cn-who-av">' + icon('plus', 20) + '</span>'}<span class="cn-who-name">You</span></button></div>` : '';
    // Refresh, bottom right of the canvas (Yun 2026-12-03): the next batch of names for this topic.
    const shuffle = morePicksLeft()
      ? `<button type="button" class="cn-who-refresh" data-who-more aria-label="${esc(`Refresh: show other people in ${w.query}`)}" title="Next names">${icon('refresh', 18)}<span>Refresh</span></button>`
      : '';
    // The card host sits beside the canvas: on a phone the card floats over it, from 1024 px it is a side panel.
    host.innerHTML = `<div class="cn-who-wrap"><section class="cn-who" tabindex="-1" aria-label="${w.kept.size ? 'People you kept, on the map' : 'Recommended people on the map'}">
      ${you}<ul class="cn-who-nodes">${nodes}</ul>${shuffle}</section><div id="cn-who-card-host"></div></div>`;
    renderMe();
    if (typing && meField()?.isConnected) { meField().focus({ preventScroll: true }); meField().setSelectionRange?.(typing.start, typing.end); }
    if (state.whoCard) openWhoCard(state.whoCard);
  }
  /** One key per paper for the save tags (who card, person sheet, path panel). */
  const paperKey = (paper) => paper?.id || paper?.url || paper?.title || '';
  /** Newest papers first; a paper in this programme links to its page, else to its DOI (like the path panel). */
  const whoPaperHtml = (p) => {
    const item = model.items.find((it) => (it.doi && it.doi === p.url) || (it.title === p.title));
    // Save tag on each row (the same bookmark as the path panel's papers): saves to Saved papers.
    const save = paperBookmarkHtml(paperKey(p), savedSessions.isPaperEntry(p, model), p.title);
    return `<li>${paperTitleHtml({ ...p, itemHref: item ? `#/item/${encodeURIComponent(item.id)}` : '' })}<small>${esc(['CHI', p.year].filter(Boolean).join(' '))}</small>${save}</li>`;
  };
  const WHO_CARD_PAPERS = 3;
  /** Single tap on a person: a card floating over the canvas under them (#272). */
  function openWhoCard(id, { focus = false, all = false } = {}) {
    const p = whoPerson(id);
    const host = $('#cn-who-card-host');
    const node = root.querySelector(`.cn-who-node[data-who="${CSS.escape(id)}"]`);
    if (!p || !host || !node) return;
    state.whoCard = id;
    root.querySelectorAll('.cn-who-node').forEach((n) => n.setAttribute('aria-expanded', String(n === node)));
    const kept = state.who.kept.has(id);
    const papers = all ? p.papers : p.papers.slice(0, WHO_CARD_PAPERS);
    const meta = [`${p.count} ${p.count === 1 ? 'paper' : 'papers'}`, p.tags.join(', ')].filter(Boolean).join(' · ');
    host.innerHTML = `<section id="cn-who-card" class="cn-who-card" role="dialog" aria-labelledby="cn-who-card-name">
      <header><div class="cn-who-card-title"><h2 id="cn-who-card-name" tabindex="-1">${esc(p.name)}</h2><p>${esc(meta)}</p></div>
        <button type="button" class="cn-who-act is-keep" data-who-keep="${esc(id)}" aria-pressed="${kept}" aria-label="${esc(`Keep ${p.name}`)}" title="${kept ? 'Kept' : 'Keep'}">${icon('personCheck', 22)}</button></header>
      <ul class="cn-who-papers">${papers.map(whoPaperHtml).join('')}</ul>
      ${!all && p.papers.length > WHO_CARD_PAPERS ? `<button type="button" class="cn-who-all" data-who-all="${esc(id)}">All ${p.count} papers</button>` : ''}</section>`;
    const card = host.firstElementChild;
    // Phone: under the person, and the canvas grows when the card would run past its foot. Desktop (CSS, ≥ 1024 px):
    // a side panel beside the canvas, so neither applies.
    const canvas = root.querySelector('.cn-who');
    canvas.style.minHeight = '';
    if (getComputedStyle(card).position === 'absolute') {
      // Measured on screen: the node sits in its own positioned row, so offsetTop alone would put the card near the
      // canvas top (over You and its bubble).
      const ref = (card.offsetParent || canvas).getBoundingClientRect();
      const below = node.getBoundingClientRect().bottom - ref.top + 8;
      card.style.top = `${below}px`;
      const fromCanvasTop = below + (ref.top - canvas.getBoundingClientRect().top);
      if (fromCanvasTop + card.offsetHeight + 8 > canvas.clientHeight) canvas.style.minHeight = `${fromCanvasTop + card.offsetHeight + 8}px`;
    }
    if (focus) card.querySelector('#cn-who-card-name')?.focus({ preventScroll: true });
    card.scrollIntoView?.({ block: 'nearest' });
  }
  function closeWhoCard({ restoreFocus = false } = {}) {
    const id = state.whoCard;
    state.whoCard = null;
    const host = $('#cn-who-card-host'); if (host) host.innerHTML = '';
    root.querySelector('.cn-who')?.style.removeProperty('min-height');
    root.querySelectorAll('.cn-who-node').forEach((n) => n.setAttribute('aria-expanded', 'false'));
    if (restoreFocus && id) root.querySelector(`.cn-who-node[data-who="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
  const focusWhoAfterRemove = (at) => {
    const nodes = [...root.querySelectorAll('.cn-who-node')];
    // The next person, else the canvas (else the search field, when the canvas went with the last person).
    (nodes[Math.min(at, nodes.length - 1)] || $('.cn-who') || $('#cn-name-0'))?.focus({ preventScroll: true });
  };
  const skipWho = (id) => {
    const w = state.who, at = w.people.findIndex((p) => p.id === id);
    if (at < 0) return;
    w.skipped.add(id); w.kept.delete(id); w.justPicked = false;
    w.people.splice(at, 1);
    closeWhoCard();
    renderWho(); renderMe(); showStage(); syncControls();
    focusWhoAfterRemove(at);
  };
  const keepWho = (id) => {
    const w = state.who;
    if (!whoPerson(id)) return;
    const first = !w.kept.size;
    if (w.kept.has(id)) w.kept.delete(id); else w.kept.add(id);
    w.justPicked = false;
    closeWhoCard();
    renderWho(); renderMe(); showStage();
    root.querySelector(`.cn-who-node[data-who="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    // The first Keep brings You and its bubble in: on a phone it lands below the fold, so bring it up (without
    // focusing the field; .cn-me's scroll-margin keeps it clear of the floating tab bar).
    if (first && w.kept.size && state.meForm?.isConnected) state.meForm.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  };
  /** Refresh: everyone not kept makes room for up to 5 others from the pool, never shown or skipped before. When the
   *  topic has no one left unseen, it starts over with everyone but the people on the canvas now. */
  const morePicks = () => {
    const w = state.who;
    let picks = pickMore(w.pool, { exclude: new Set([...w.shown, ...w.skipped, ...w.kept]), n: WHO_SHOWN });
    if (!picks.length) {
      w.shown = new Set(w.people.map((p) => p.id));
      picks = pickMore(w.pool, { exclude: new Set([...w.shown, ...w.skipped, ...w.kept]), n: WHO_SHOWN });
    }
    if (!picks.length) return;
    closeWhoCard();
    w.people = [...w.people.filter((p) => w.kept.has(p.id)), ...picks];
    picks.forEach((p) => w.shown.add(p.id));
    w.round += 1; w.justPicked = true;
    renderWho(); showStage();
    root.querySelector('[data-who-more]')?.focus({ preventScroll: true });
  };
  /** Put people on the canvas: kept people stay, the rest are replaced. keep: these go straight to kept (Circles, Saved researchers). */
  // Named on purpose, so a person skipped earlier comes back.
  const placeWho = (people, { keep = false } = {}) => {
    const w = state.who;
    const keptPeople = w.people.filter((p) => w.kept.has(p.id));
    w.people = [...keptPeople, ...people.filter((p) => !w.kept.has(p.id))];
    for (const p of people) { w.shown.add(p.id); w.skipped.delete(p.id); if (keep) w.kept.add(p.id); }
  };
  /** Look up the input: names (comma-separated, or one exact CHI author name) or an area. keep: only names, kept. */
  const findWho = async (text = $('#cn-name-0')?.value || '', { keep = false, inField = true, names = null } = {}) => {
    const query = String(text).trim();
    if (!query) return;
    const w = state.who;
    const token = ++w.token;
    closeWhoCard();
    if (state.result) clearResults();
    state.meClosed = false;
    Object.assign(w, { query, fieldQuery: inField ? query : '', byName: false, busy: true, busyKeep: keep, failed: false, missing: [], suggestions: [], read: '', round: 0, justPicked: false });
    showStage(); syncControls();
    try {
      const index = await loadChiIndex();
      if (mounted !== state || w.token !== token) return;
      // names: a ready list (Add all), so a one-word name is not read as part of another.
      const list = names?.length ? { names, pair: names.length > 1 } : parseCommaNames(query);
      const named = researchersByName(index, list.names);
      if (list.pair || named.found.length || keep) {
        Object.assign(w, { mode: 'names', pool: [], missing: named.missing, found: named.found.length });
        placeWho(named.found, { keep });
      } else {
        let pool = researchersForTopic(index, query, { limit: WHO_POOL });
        // No paper matches, but the words start an author's name ("xiaojuan", "yun h", any case): those authors,
        // most papers first; Refresh goes through the rest.
        let byName = false;
        if (!pool.length) {
          const all = chiNameSuggestions(index, query, { limit: Infinity });
          const matches = all.slice(0, WHO_POOL);
          if (matches.length) {
            const rows = new Map(researchersByName(index, [...new Set(matches.map((m) => m.name))]).found.map((r) => [r.id, r]));
            pool = matches.map((m) => rows.get(m.id)).filter(Boolean);
            byName = pool.length > 0;
            if (byName) w.nameCount = all.length;
          }
        }
        const first = pool.filter((p) => !w.skipped.has(p.id) && !w.kept.has(p.id)).slice(0, WHO_SHOWN);
        Object.assign(w, { mode: 'topic', byName, pool, found: pool.length, read: byName ? `“${query}”` : describeTopic(query), suggestions: pool.length ? [] : topicSuggestions(index, query) });
        placeWho(first);
      }
      w.busy = false;
      renderWho(); renderMe(); showStage();
      // Next step right away: your name, to connect to these people. With a mouse the field takes focus; on a phone
      // it is only brought into view (focus would put the keyboard over the people).
      const meInput = meField();
      if (meInput?.isConnected && !keep) {
        state.meForm.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
        if (!meInput.value && window.matchMedia?.('(pointer: fine)').matches) meInput.focus({ preventScroll: true });
      }
    } catch (err) {
      if (mounted !== state || w.token !== token) return;
      w.busy = false; w.failed = true;
      statusHtml(`${esc(err?.message || 'Couldn’t load the CHI programs.')} <button type="button" class="cn-retry" data-cn-retry>Retry</button>`);
    } finally {
      if (mounted === state && w.token === token) syncControls();
    }
  };
  /* ── Step 2, how (#273) ──
     After a Keep, You joins the canvas and your name field sits under it (signed in: filled from ORCID). Find paths
     resolves you as before (ORCID / name → CHI profile, the CHI author list when needed), then ONE breadth-first
     search from you gives the shortest path to every kept person, all drawn on one map. More paths adds the next
     path per kept person, up to 3 each. A new search, or Back to people, returns to the kept people. */
  const keptPeople = () => state.who.people.filter((p) => state.who.kept.has(p.id)).map(({ id, name }) => ({ id, name }));
  /** Whom your name connects to: the people you kept, or (nobody kept) everyone on the canvas. */
  const targetPeople = () => (state.who.kept.size ? keptPeople() : state.who.people.map(({ id, name }) => ({ id, name })));
  /** Your name and Find paths, in a bubble under You (top of the step-1 canvas) while someone is kept. Not on the paths
   * map: Back (beside the status line) brings the kept people and the bubble back, with the name as typed. */
  function renderMe() {
    const back = $('[data-cn-back-who]'); if (back) back.hidden = !state.result?.kept;
    const canvas = state.result ? null : $('.cn-who');
    if (!canvas || !state.who.people.length) { state.meForm?.remove(); return; }
    if (!state.meForm) buildMe();
    // Right under You, above the people.
    const youRow = canvas.querySelector('.cn-who-you-item');
    if (youRow && youRow.nextElementSibling !== state.meForm) youRow.after(state.meForm);
    showMeBubble(!state.meClosed, { focus: false });
    syncMeLead(); syncMeNote(); syncControls();
    if (!state.meSuggested) { state.meSuggested = true; void suggestSignedInFrom(); }
  }
  function buildMe() {
    const form = document.createElement('form');
    form.className = 'cn-me';
    form.id = 'cn-me-form';
    form.setAttribute('aria-label', 'Add yourself to find paths');
    form.innerHTML = `<button type="button" class="cn-me-close" data-cn-me-close aria-label="Close" title="Close">${icon('close', 16)}</button><p class="cn-me-lead" id="cn-me-lead"></p><p class="cn-me-note" id="cn-me-note"><a class="cn-me-orcid" href="auth/orcid/start?return=${encodeURIComponent('#/connections')}" data-cn-orcid-login><span class="orcid-mark" aria-hidden="true">iD</span>Log in with ORCID</a> and your papers outside CHI count too, opening more ways to connect with people here. ${esc(CIRCLE_SIGN_IN_NOTICE)}</p>
      <label for="cn-me" class="cn-sr">Your name or ORCID iD</label>
      <div class="cn-me-row">
        <div class="cn-name-row cn-me-field">${icon('person', 20)}<input class="input" id="cn-me" name="cn-you-query" type="text" autocomplete="off" enterkeyhint="go" placeholder="Your name" aria-describedby="cn-me-lead" role="combobox" aria-autocomplete="list" aria-controls="cn-me-list" aria-expanded="false"><button type="button" class="cn-clear" id="cn-me-clear" hidden aria-label="Clear your name" title="Clear">${icon('close', 18)}</button></div>
        <button type="submit" class="cn-me-go" id="cn-me-find" aria-label="Connect to these people" title="Connect">${icon('arrowR', 22)}</button>
      </div>
      <ul class="cn-me-list" id="cn-me-list" role="listbox" aria-label="CHI authors with this name" hidden></ul>`;
    state.meForm = form;
    const input = meField();
    input.value = state.who.me || '';
    on(input, 'input', () => {
      // A new name: whoever was resolved before (ORCID, programme, CHI author) no longer applies.
      state.who.me = input.value;
      state.orcidToken++;
      state.selected[0] = null; state.profiles[0] = null; state.fromOrcid = null; state.pendingProfile = null;
      hideYouTag(); syncControls();
    });
    // Suggestions while typing: CHI authors whose name matches (the paths come from their papers). Picking one fills
    // the field with that exact author, so two people with the same name are not mixed up, and finds the paths.
    const list = form.querySelector('#cn-me-list');
    let options = [], active = -1, token = 0;
    const closeList = () => { list.hidden = true; list.innerHTML = ''; options = []; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const markActive = () => {
      list.querySelectorAll('[role="option"]').forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
      if (active >= 0) input.setAttribute('aria-activedescendant', `cn-me-opt-${active}`); else input.removeAttribute('aria-activedescendant');
    };
    const pick = (o) => {
      closeList();
      input.value = o.name;
      state.who.me = o.name;
      state.orcidToken++;
      state.selected[0] = { id: `chi:${o.id}`, name: o.name, source: 'chi' };
      state.profiles[0] = { id: o.id, name: o.name, affiliation: o.affiliation };
      state.fromOrcid = null; state.pendingProfile = null;
      hideYouTag(); syncControls();
      void findMyPaths();
    };
    const suggestNames = async () => {
      const text = input.value.trim(), mine = ++token;
      if (text.length < 2 || parseOrcidInput(text).kind === 'orcid') { closeList(); return; }
      let index;
      try { index = await loadChiIndex(); } catch { return; }
      if (mine !== token || mounted !== state || document.activeElement !== input) return;
      options = chiNameSuggestions(index, text);
      if (!options.length || (options.length === 1 && normalize(options[0].name) === normalize(text) && state.selected[0])) { closeList(); return; }
      active = -1;
      list.innerHTML = options.map((o, i) => `<li role="option" id="cn-me-opt-${i}" aria-selected="false" data-me-opt="${i}"><strong>${esc(o.name)}</strong><small>${o.papers} CHI ${o.papers === 1 ? 'paper' : 'papers'}${o.affiliation ? ` · ${esc(o.affiliation)}` : ''}</small></li>`).join('');
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    };
    on(input, 'input', () => { void suggestNames(); });
    on(input, 'keydown', (e) => {
      if (list.hidden || !options.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length + 1) % (options.length + 1);
        if (active === options.length) active = -1;
        markActive();
      } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(options[active]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeList(); }
    });
    // mousedown, not click: the field keeps focus (and the list) until the pick.
    on(list, 'mousedown', (e) => {
      const li = e.target.closest('[data-me-opt]');
      if (!li) return;
      e.preventDefault();
      pick(options[Number(li.dataset.meOpt)]);
    });
    on(input, 'blur', () => setTimeout(() => { if (document.activeElement !== input) closeList(); }, 120));
    on(form, 'submit', (e) => { e.preventDefault(); closeList(); void findMyPaths(); });
    on(form, 'keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); showMeBubble(false); } });
    // One floating thing at a time: typing your name closes a person's card. With the on-screen keyboard up, the
    // field is brought back into view once the viewport has shrunk.
    on(form, 'focusin', () => {
      if (state.whoCard) closeWhoCard();
      setTimeout(() => { if (form.contains(document.activeElement)) input.scrollIntoView?.({ block: 'center', behavior: 'auto' }); }, 320);
    });
  }
  /** The bubble sits under You at the top of the canvas, its caret over You; it stays inside the canvas (8 px each side). */
  function placeMe() {
    const form = state.meForm, canvas = form?.parentElement;
    const you = canvas?.querySelector('[data-who-you] .cn-who-av');
    if (!you) return;
    const c = canvas.getBoundingClientRect(), a = you.getBoundingClientRect();
    const { left, caret } = bubbleLeft({ canvas: c.width, bubble: form.offsetWidth, anchor: a.left + a.width / 2 - c.left });
    form.style.marginLeft = `${left}px`;
    form.style.setProperty('--caret', `${caret}px`);
  }
  on(window, 'resize', () => { if (state.meForm?.isConnected) placeMe(); });
  /** Open or close the name bubble (× on it, Escape, or tap You). A new search opens it again. */
  function showMeBubble(open, { focus = true } = {}) {
    const form = state.meForm;
    if (!form) return;
    state.meClosed = !open;
    form.hidden = !open;
    root.querySelector('[data-who-you]')?.setAttribute('aria-expanded', String(open));
    if (open) placeMe();
    if (!focus) return;
    if (open) meField()?.focus({ preventScroll: true });
    else root.querySelector('[data-who-you]')?.focus({ preventScroll: true });
  }
  /** The bubble's ask: now your name, to connect to the people on the canvas (or the ones you kept). */
  function syncMeLead() {
    const lead = $('#cn-me-lead');
    if (!lead) return;
    const w = state.who, n = w.kept.size || w.people.length;
    lead.textContent = `Now enter your name to connect to ${w.kept.size ? (n === 1 ? 'the person you kept' : `the ${n} people you kept`) : (n === 1 ? 'this person' : `these ${n} people`)}.`;
  }
  /** The ORCID line is for people who are not signed in (plain text, no redirect). */
  function syncMeNote() {
    const note = $('#cn-me-note');
    if (!note) return;
    // Signed in: nothing to offer. ORCID sign-in off on this server: the note goes too (its link would go nowhere).
    note.hidden = Boolean(state.signedIn) || state.authEnabled === false;
  }
  /** Find paths: resolve You, then draw the shortest path to each kept person (run, kept mode). */
  const findMyPaths = async () => {
    const kept = targetPeople();
    const input = meField();
    if (!kept.length || !input || state.busy) return;
    const text = input.value.trim();
    state.who.me = input.value;
    if (!state.selected[0]) {
      if (!text) { status('Add your name to find paths.'); input.focus(); return; }
      const id = parseOrcidInput(text);
      if (id.kind === 'partial' || id.kind === 'invalid') { status(id.hint); input.focus(); return; }
      if (id.kind === 'orcid') {
        if (!(await selectOrcidFrom(id.orcid)) || mounted !== state) return;
      } else {
        const exact = searchAttendees(model, text).filter((p) => normalize(p.name) === normalize(text));
        state.selected[0] = exact.length === 1 ? exact[0] : { id: `typed:${normalize(text)}`, name: text, source: 'typed' };
        state.profiles[0] = null;
      }
    }
    state.targets = targetPeople();
    await run();
  };
  /** Back to the kept people (the map goes; kept people and your name stay). */
  const backToWho = () => {
    clearResults();
    syncControls();
    root.querySelector('[data-who-you]')?.focus({ preventScroll: true });
  };
  /** More paths: the next path to each kept person (findPaths order), up to 3 each. */
  const moreKeptPaths = () => {
    const kp = state.keptPaths;
    if (!kp?.candidates || !state.result?.kept) return;
    const next = addNextPaths(kp.shown, kp.candidates, { cap: PATHS_EACH });
    kp.more = next.more;
    if (next.added) {
      kp.shown = next.shown;
      state.result = { ...state.result, paths: flattenPaths(kp.shown, kp.order) };
      renderResults();
    }
    showStage();
    if (!kp.more) root.querySelector('.cn-path-svg')?.focus?.({ preventScroll: true });
    else root.querySelector('[data-cn-status-action="more-paths"]')?.focus({ preventScroll: true });
  };
  /** Candidate paths for More paths, per linked kept person (bounded like a From → To search). */
  const keptCandidates = () => {
    const kp = state.keptPaths, graph = state.result?.graph;
    if (!kp || !graph) return;
    kp.candidates = new Map([...kp.shown.keys()].map((id) => [id, findPaths(graph, kp.meId, id, { maxLinks: MAX_LINKS, maxStates: 100000, count: PATHS_EACH }).paths]));
    kp.more = hasMorePaths(kp.shown, kp.candidates, { cap: PATHS_EACH });
  };
  const renderPapers = () => {
    const panel = $('#cn-papers');
    if (state.edge == null) { panel.hidden = true; return; }
    const { graph } = state.result;
    const { from, to } = state.network.links[state.edge];
    // #247: maps saved before the dedupe fix can still hold a CHI and an OpenAlex copy of one paper on an edge.
    const papers = dedupePapers(state.network.links[state.edge].papers || []);
    panel.hidden = false;
    const paperHtml = (p) => {
      const item = model.items.find((it) => (it.doi && it.doi === p.url) || (it.title === p.title));
      const itemHref = item ? `#/item/${encodeURIComponent(item.id)}` : '';
      const source = safeUrl(p.sourceUrl);
      const key = p.id || p.url || p.title || '';
      const paperSaved = savedSessions.isPaperEntry(p, model);
      const save = paperBookmarkHtml(key, paperSaved, p.title);
      return `<li>${paperTitleHtml({ ...p, itemHref })}<small>${esc([p.venue, p.year].filter(Boolean).join(' · '))} · ${source ? `<a href="${esc(source)}" target="_blank" rel="noopener">${esc(p.source || 'OpenAlex')}</a>` : esc(p.source || 'CHI programs')}</small>${save}</li>`;
    };
        panel.innerHTML = `<header><h2 tabindex="-1">${esc(graph.people.get(from).name)} + ${esc(graph.people.get(to).name)}</h2><button type="button" class="btn" data-close-papers aria-label="Close papers">×</button></header>
      <p class="cn-source">${esc(state.result.coverage.label)}</p><ul>${papers.slice(0, 5).map(paperHtml).join('')}</ul>${papers.length > 5 ? `<details><summary>Show more (${papers.length - 5})</summary><ul>${papers.slice(5).map(paperHtml).join('')}</ul></details>` : ''}`;
  };
  /** Star save toggle (44px target, aria-pressed): outlined = not saved, filled = saved. On the path caption. */
  const tagHtml = (saved, attr, label, { word = '', compact = false } = {}) => {
    const pathSave = /\bpath\b/i.test(word);
    const caption = saved ? 'Saved' : (pathSave ? 'Save path' : word);
    // Visible caption is Save/Saved only; closeness is on the tier buttons, not on this one.
    const aria = saved ? `Saved path: ${label}. Tap to remove from Saved paths` : `Save path: ${label}`;
    return `<button type="button" class="cn-star${saved ? ' is-saved' : ''}" ${attr} aria-pressed="${saved}" aria-label="${esc(aria)}">${icon(saved ? 'starFill' : 'star', 18)}${compact ? '' : `<span>${esc(caption)}</span>`}</button>`;
  };
  /** Names on one path, From first. */
  const pathNames = (path) => (path || []).map((id) => state.result?.graph?.people.get(id)?.name || '');
  /**
   * Header save (#248): "Save all" saves every path shown; when all are saved it reads "Saved" and removes them all.
   * Some saved: still "Save all" (outlined, aria-pressed="mixed") and the line under the names says how many.
   * One path: "Save path". No path yet: the pair itself can be saved, as before.
   */
  const saveAllHtml = (paths) => {
    const [from, to] = pathEndpoints();
    if (!from || !to) return '';
    const pair = `${from.name} to ${to.name}`;
    if (!paths?.length) {
      const saved = savedConnections.isSaved(from, to);
      const aria = saved ? `Saved pair: ${pair}. Tap to remove from Saved paths` : `Save pair: ${pair}`;
      return `<button type="button" class="cn-star${saved ? ' is-saved' : ''}" data-conn-save="pair" aria-pressed="${saved}" aria-label="${esc(aria)}">${icon(saved ? 'starFill' : 'star', 18)}<span>${saved ? 'Saved' : 'Save pair'}</span></button>`;
    }
    const st = savedConnections.pathsState(from, to, paths);
    const n = paths.length;
    const what = n === 1 ? `the path: ${pair}` : `all ${n} paths: ${pair}`;
    const caption = st.all ? 'Saved' : (n === 1 ? 'Save path' : 'Save all');
    const aria = st.all ? `Saved ${what}. Tap to remove ${n === 1 ? 'it' : 'them'} from Saved paths`
      : `${n === 1 ? `Save path: ${pair}` : `Save all ${n} paths: ${pair}`}${st.some ? `. ${st.saved} of ${n} already saved` : ''}`;
    const pressed = st.all ? 'true' : (st.some ? 'mixed' : 'false');
    return `<button type="button" class="cn-star cn-save-all${st.all ? ' is-saved' : ''}${st.some ? ' is-some' : ''}" data-conn-save="all" aria-pressed="${pressed}" aria-label="${esc(aria)}">${icon(st.all ? 'starFill' : 'star', 18)}<span>${caption}</span></button>`;
  };
  /** The line under the names: source, number of paths and, once some are saved, how many. */
  const pairCountHtml = (paths) => {
    const [from, to] = pathEndpoints();
    const n = paths?.length || 0;
    const st = n && from && to ? savedConnections.pathsState(from, to, paths) : { saved: 0 };
    return `${esc(state.result.coverage.label)} · ${n ? `${n} ${n === 1 ? 'path' : 'paths'}` : 'no path yet'}${st.saved && n > 1 ? ` · ${st.saved} saved` : ''}`;
  };
  /** From + To result header: the pair, the source and the Save all toggle (issue #167, points 2–3; #248). */
  const pathSaveBarHtml = (paths) => {
    // The kept-people map has no pair header: the status line says what it shows, each path saves from its star.
    if (state.result?.kept) return '';
    const [from, to] = pathEndpoints();
    if (!from || !to) return '';
    return `<div class="cn-pair-bar" data-lens="path"><div><strong>${esc(from.name)} → ${esc(to.name)}</strong><small>${icon('db', 15)}<span class="cn-pair-count">${pairCountHtml(paths)}</span></small></div>
      ${saveAllHtml(paths)}${HEAD_RESET}</div>`;
  };
  /** The star on the path caption: saves only that path (#248), from you to the kept person at its end. */
  const pathStarHtml = (n) => {
    const path = state.result?.paths?.[n];
    // Saved paths redrawn by ↺ (#275): the star is filled, and unstarring removes that saved path (starring puts it back).
    if (state.result?.saved) {
      const entry = path && state.savedEntries?.get(pathKey(path));
      if (!entry) return '';
      const on = savedConnections.list().some((x) => x.id === entry.id);
      return tagHtml(on, `data-conn-save="path" data-cn-path-save="${n}"`, pathNames(path).join(' → '), { word: 'Save path', compact: true });
    }
    const [from, to] = endsOfPath(path);
    const saved = Boolean(path && from && to && savedConnections.isPathSaved(from, to, path));
    return tagHtml(saved, `data-conn-save="path" data-cn-path-save="${n}"`, pathNames(path).join(' → '), { word: 'Save path', compact: true });
  };
  /** From and To of one path: the pair searched, or on the kept-people map you and the kept person it reaches. */
  const endsOfPath = (path) => {
    const ends = pathEndpoints();
    return state.result?.kept ? [ends[0], ends.find((p) => p.id === path?.at(-1))] : ends;
  };
  const HEAD_RESET = `<button type="button" class="cn-head-reset" data-cn-reset aria-label="Reset the path map">${icon('restart', 17)}Reset</button>`;
  /** All / Path 1 / Path 2 … on the map itself (Yun, 2026-12-02: the map is the centre; controls sit on it). */
  const pathChipsHtml = (paths) => (paths.length > 1
    ? `<div class="cn-path-chips" role="group" aria-label="Show one path">${['All', ...paths.map((_, n) => `Path ${n + 1}`)].map((label, n) => `<button type="button" class="cn-chip" data-cn-path="${n - 1}" aria-pressed="${n === 0}">${label}</button>`).join('')}</div>`
    : '');
  /** The kept-people map: the paths, plus you and each kept person with no path (a broken link, drawn dashed). */
  const keptLayoutData = (network, kp) => {
    const graph = state.result.graph;
    const people = [...network.people];
    for (const id of [kp.meId, ...kp.unlinked]) if (!people.some((p) => p.id === id)) people.push({ id, name: graph.people.get(id)?.name || '' });
    return { ...network, people, paths: [...network.paths, ...kp.unlinked.map((id) => [kp.meId, id])], broken: kp.unlinked.map((id) => ({ from: kp.meId, to: id })) };
  };
  const renderResults = (target = $('#cn-results')) => {
    const { graph, paths, limited, warning } = state.result;
    $('#cn-save').disabled = !paths.length; $('#cn-save-data').disabled = !paths.length;
    // Saved paths on the map (↺, a Saved paths row) have no header: the status line says what is shown.
    const pairBar = state.result.saved ? '' : pathSaveBarHtml(paths);
    const kp = state.result.kept ? state.keptPaths : null;
    if (!paths.length && !kp?.unlinked.length) {
      target.innerHTML = `${pairBar}<div class="cn-empty"><h2>No path found in these papers</h2><p class="muted">You can still save this pair and try again later.</p></div>`;
      status(publicEnrichStatus(warning) || (limited ? 'Search limited to 4 links and 100,000 path states. Other connections may exist.' : `${state.result.coverage.label} was searched; records may be incomplete.`)); return;
    }
    const ends = (state.pathEnds || state.selected).filter(Boolean).map(({ id, name }) => ({ id, name }));
    state.network = combinedPaths(graph, paths, ends);
    const host = target.closest('.connections') || target.parentElement;
    const avail = Math.max(280, (host?.clientWidth || PATH_VIEW_W) - 8);
    state.layout = layoutPathNetwork(kp ? keptLayoutData(state.network, kp) : state.network, {
      width: Math.min(PATH_VIEW_W, avail),
      // Add all reads left to right; on a phone its line badges show only the paper count, so the chain stays legible.
      across: Boolean(state.result.among),
      titles: !(state.result.among && avail < 560),
    });
    applyNodePositions(state.layout, state.nodePositions);
    state.sheetPerson = null;
    target.innerHTML = `${pairBar}
      <p class="cn-graph-note cn-sr">This map shows the selected co-authorship paths. Other links may be hidden. Drag a person to move them, or Reset for the original layout.</p>
      <div class="cn-workspace">${pathNetworkHtml(state.layout, { ...mapMarks(), selectedEdge: state.edge, overlay: pathChipsHtml(paths) })}
      <aside id="cn-papers" class="cn-papers" aria-label="Shared papers" hidden></aside>
      <div id="cn-sheet-host"></div></div>`;
    state.pathIds = paths;
    // The picked path (and its caption step) survives a re-render of the same paths (OpenAlex results, a save).
    const keep = state.story;
    state.story = null;
    wirePathMap(target);
    drawFirstMap(target);
    // By its people, not its number: More paths can renumber the paths.
    const keepAt = keep ? paths.findIndex((p) => p.join('\u0001') === keep.ids) : -1;
    if (keep && !state.story && keepAt >= 0) showOnePath(keepAt, { fromDemo: true, step: keep.step });
    // One path: no chips to pick it, so its caption (and Save path star) shows straight away.
    else if (!state.story && paths.length === 1) showOnePath(0, { fromDemo: true });
    renderPapers();
    if (kp || state.result.saved) { showStage(); return; }
    const enrichNote = publicEnrichStatus(warning);
    status(enrichNote || (limited ? `${paths.length} ${paths.length === 1 ? 'path' : 'paths'} found · Limited search; more may exist.` : `${paths.length} ${paths.length === 1 ? 'path' : 'paths'} found`), { quiet: !enrichNote });
  };
  const pathEndpoints = () => (state.pathEnds || state.selected).filter(Boolean);
  /** Highlight path k on the map (-1: all). Others dim; the chips show which is on; its story docks on the map. */
  const showOnePath = (k, { fromDemo = false, step = 0 } = {}) => {
    if (!fromDemo) endFirstDemo();
    const path = state.pathIds?.[k];
    const on = path ? new Set(path) : null;
    const onEdge = (e) => !path || path.some((id, n) => n && ((path[n - 1] === e.a?.id && id === e.b?.id) || (path[n - 1] === e.b?.id && id === e.a?.id)));
    root.querySelectorAll('.cn-path-person').forEach((g) => g.classList.toggle('is-dim', Boolean(on) && !on.has(g.getAttribute('data-person'))));
    (state.layout?.edges || []).forEach((e) => {
      const dim = !onEdge(e);
      root.querySelector(`.cn-path-edge[data-line="${e.index}"]`)?.classList.toggle('is-dim', dim);
      root.querySelector(`.cn-path-edge[data-line="${e.index}"]`)?.classList.toggle('is-on', Boolean(path) && !dim);
      const pill = root.querySelector(`.cn-path-paper[data-edge="${e.index}"]`);
      pill?.classList.toggle('is-dim', dim);
      pill?.classList.toggle('is-on', Boolean(path) && !dim);
    });
    // One path picked: its links show their paper labels, so the map reads step by step (Yun, 2026-12-02).
    root.querySelector('.cn-path-svg')?.classList.toggle('is-one-path', Boolean(path));
    // With one path there is nothing else to pick, so the broken links (kept people with no path) stay as they are.
    root.querySelectorAll('.cn-path-broken').forEach((g) => g.classList.toggle('is-dim', Boolean(path) && state.pathIds.length > 1));
    root.querySelectorAll('.cn-path-chips [data-cn-path]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.cnPath) === k)));
    state.story = path ? { k, ids: path.join('\u0001'), step, ...storyFor(path) } : null;
    renderCaption();
  };
  /** The path told link by link (from its papers): short and full forms. */
  const storyFor = (path) => {
    const opts = { graph: state.result?.graph, links: state.network?.links || [] };
    return { steps: pathStorySteps(path, opts), full: pathStorySteps(path, { ...opts, maxTitle: Infinity }) };
  };
  /**
   * The story caption docked at the bottom of the map (Yun, 2026-12-02), so the map and the story are seen together.
   * ‹ › step through it (swipe too); the step's link is emphasised on the map and kept in view above the caption.
   */
  const renderCaption = () => {
    const canvas = root.querySelector('.cn-path-canvas');
    if (!canvas) return;
    canvas.querySelector('.cn-path-caption')?.remove();
    const st = state.story;
    // × on the caption puts it away (the path stays picked); picking a path again brings it back at step 1.
    const shown = Boolean(st?.steps.length) && !st.hidden;
    canvas.classList.toggle('has-caption', shown);
    if (!shown) { root.querySelectorAll('.cn-path-svg .is-step').forEach((el) => el.classList.remove('is-step')); return; }
    st.step = Math.max(0, Math.min(st.step, st.steps.length - 1));
    canvas.insertAdjacentHTML('beforeend', pathCaptionHtml({ k: st.k, steps: st.steps, full: st.full, step: st.step, star: pathStarHtml(st.k) }));
    const cap = canvas.querySelector('.cn-path-caption');
    let x0 = null, y0 = 0, swipedAt = -1e9;
    cap.addEventListener('pointerdown', (e) => { x0 = e.clientX; y0 = e.clientY; }, { signal: state.events.signal });
    cap.addEventListener('pointerup', (e) => {
      if (x0 == null) return;
      const dx = e.clientX - x0, dy = e.clientY - y0; x0 = null;
      if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      swipedAt = performance.now();
      setStep(state.story.step + (dx < 0 ? 1 : -1));
    }, { signal: state.events.signal });
    cap.addEventListener('pointercancel', () => { x0 = null; }, { signal: state.events.signal });
    // A swipe that ends on a button is not also a tap on it.
    cap.addEventListener('click', (e) => { if (performance.now() - swipedAt < 400) { e.stopPropagation(); e.preventDefault(); } }, { capture: true, signal: state.events.signal });
    markStep();
  };
  const setStep = (n) => {
    const st = state.story;
    const cap = root.querySelector('.cn-path-caption');
    if (!st || !cap) return;
    const i = Math.max(0, Math.min(n, st.steps.length - 1));
    if (i === st.step) return;
    st.step = i;
    cap.querySelector('.cn-cap-pos').textContent = `${i + 1} / ${st.steps.length} ${st.steps.length === 1 ? 'hop' : 'hops'}`;
    cap.querySelector('[data-cn-step="prev"]').setAttribute('aria-disabled', String(i === 0));
    cap.querySelector('[data-cn-step="next"]').setAttribute('aria-disabled', String(i === st.steps.length - 1));
    const text = cap.querySelector('.cn-cap-text');
    text.title = st.full[i] || st.steps[i];
    text.innerHTML = captionStepHtml(st.k, st.steps, st.full, i);
    markStep();
  };
  /** The current step on the map: its link (line + paper badge), or for the reason step the recommended person. */
  const markStep = () => {
    const svg = root.querySelector('.cn-path-svg');
    if (!svg) return;
    svg.querySelectorAll('.is-step').forEach((el) => el.classList.remove('is-step'));
    const st = state.story;
    const path = st && state.pathIds?.[st.k];
    if (!path) return;
    let target = null;
    if (st.step < path.length - 1) {
      const e = layoutEdge(path[st.step], path[st.step + 1]);
      const line = e && svg.querySelector(`.cn-path-edge[data-line="${e.index}"]`);
      const badge = e && svg.querySelector(`.cn-path-paper[data-edge="${e.index}"]`);
      line?.classList.add('is-step'); badge?.classList.add('is-step');
      target = badge || line;
    } else {
      target = svg.querySelector(`.cn-path-person[data-person="${CSS.escape(path[path.length - 1])}"]`);
      target?.classList.add('is-step');
    }
    if (target) keepInView(svg, target);
  };
  /** Pan (not zoom) so `el` sits inside the map's visible area; the SVG already ends above the caption. */
  const keepInView = (svg, el) => {
    const r = svg.getBoundingClientRect(), t = el.getBoundingClientRect();
    if (!r.width || !r.height || (!t.width && !t.height)) return;
    const m = 12;
    const shift = (lo, hi, a, b) => (a < lo + m ? lo + m - a : b > hi - m ? Math.max(hi - m - b, lo + m - a) : 0);
    const dx = shift(r.left, r.right, t.left, t.right), dy = shift(r.top, r.bottom, t.top, t.bottom);
    if (!dx && !dy) return;
    const box = currentBox(svg);
    const { s } = meetFit(r, box);
    const next = { ...box, x: box.x - dx / s, y: box.y - dy / s };
    setViewBox(svg, next);
    state.pathBox = next;
  };

  const personIsSaved = (person) => {
    if (!person) return false;
    if (savedSessions.hasMeetup(person)) return true;
    const who = pickPersonSession(model, person, savedSessions.list()).person;
    return !!(who && savedSessions.hasMeetup(who));
  };

  const fitPath = (svg) => {
    if (!svg || !state.layout) return;
    const bounds = boundsOfPath(state.layout);
    state.layout.bounds = bounds;
    applyBaseBox(svg, bounds);
    setViewBox(svg, bounds);
  };

  /**
   * The first map on this device builds itself layer by layer, top to bottom (Yun, 2026-12-02): the searched person,
   * then the links down to the next row, then that row, and so on. Then path 1 is picked and its caption steps on by
   * itself, one link at a time, stopping on the last step. Once per device. Reduced motion: no animation, no stepping;
   * path 1 is picked at step 1. Opacity only (no layout shift). Any touch on the map stops it where it is.
   * The map can re-render meanwhile (OpenAlex results); the demo then resumes where it was (state.firstDemo.t0).
   */
  const DRAWN_KEY = 'mochi.cn.drawn.v1';
  const DEMO = { row: 1.2, fade: 0.7, edgeAt: 0.45, walkGap: 0.6, walkStep: 1.6 };
  const reducedMotion = () => document.documentElement.classList.contains('reduce-motion') || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const demoKey = () => pathEndpoints().map((p) => p.id).join('\u0001');
  const drawFirstMap = (scope) => {
    const svg = scope.querySelector('.cn-path-svg');
    if (!svg || !state.layout) return;
    let demo = state.firstDemo;
    if (demo && (demo.ended || demo.key !== demoKey())) { if (!demo.ended) endFirstDemo(); return; }
    if (!demo) {
      try { if (localStorage.getItem(DRAWN_KEY) === '1') return; localStorage.setItem(DRAWN_KEY, '1'); } catch { return; }
      const reduced = reducedMotion();
      // On a phone the first map starts below the fold: bring it into view first, and start the reveal once the
      // scroll has settled (t0 a little ahead), so the layers are actually seen.
      svg.closest('.cn-path-canvas')?.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
      demo = state.firstDemo = { key: demoKey(), t0: performance.now() + (reduced ? 0 : 600), timers: [], reduced, announced: false };
    }
    demo.timers.forEach(clearTimeout); demo.timers = [];
    const canvas = svg.closest('.cn-path-canvas');
    const stop = (e) => { if (e.type === 'keydown' && !['Enter', ' '].includes(e.key)) return; endFirstDemo(); };
    canvas?.addEventListener('pointerdown', stop, { capture: true, signal: state.events.signal });
    canvas?.addEventListener('keydown', stop, { capture: true, signal: state.events.signal });
    if (demo.reduced) { demoStep(0); return; }
    const elapsed = (performance.now() - demo.t0) / 1000;
    let maxRank = 0;
    for (const n of state.layout.nodes || []) {
      const d = (n.rank || 0) * DEMO.row; maxRank = Math.max(maxRank, n.rank || 0);
      svg.querySelector(`.cn-path-person[data-person="${CSS.escape(n.id)}"]`)?.style.setProperty('--d', `${(d - elapsed).toFixed(2)}s`);
    }
    for (const e of state.layout.edges || []) {
      const d = Math.min(e.a?.rank ?? 0, e.b?.rank ?? 0) * DEMO.row + DEMO.edgeAt;
      svg.querySelector(`.cn-path-edge[data-line="${e.index}"]`)?.style.setProperty('--d', `${(d - elapsed).toFixed(2)}s`);
      svg.querySelector(`.cn-path-paper[data-edge="${e.index}"]`)?.style.setProperty('--d', `${(d + 0.2 - elapsed).toFixed(2)}s`);
    }
    const revealEnd = maxRank * DEMO.row + DEMO.fade;
    const later = (at, fn) => demo.timers.push(setTimeout(() => { if (mounted === state && !demo.ended) fn(); }, Math.max(0, (at - elapsed) * 1000)));
    if (elapsed < revealEnd) {
      svg.style.setProperty('--fade', `${DEMO.fade}s`);
      svg.classList.add('is-drawing');
      later(revealEnd, () => svg.classList.remove('is-drawing'));
    }
    const walkAt = revealEnd + DEMO.walkGap;
    const n = state.pathIds?.[0] ? storyFor(state.pathIds[0]).steps.length : 0;
    for (let i = 0; i < n; i += 1) {
      const at = walkAt + i * DEMO.walkStep;
      if (at <= elapsed) continue;
      later(at, () => demoStep(i));
    }
    if (n && elapsed >= walkAt) demoStep(Math.min(n - 1, Math.floor((elapsed - walkAt) / DEMO.walkStep)));
    // Over after the last step has been read (or right after the reveal when there is no path story).
    later(n ? walkAt + (n - 1) * DEMO.walkStep + 1.2 : revealEnd + 0.2, endFirstDemo);
  };
  /** The layout edge between two people on the map (either direction). */
  const layoutEdge = (a, b) => (state.layout?.edges || []).find((e) => (e.a?.id === a && e.b?.id === b) || (e.a?.id === b && e.b?.id === a));
  /** The demo's step i: path 1 picked (once), its caption on step i. */
  const demoStep = (i) => {
    const path = state.pathIds?.[0];
    if (!path || path.length < 2) return;
    if (state.story?.k !== 0) showOnePath(0, { fromDemo: true, step: i });
    else setStep(i);
    if (!state.firstDemo.announced) {
      state.firstDemo.announced = true;
      const nameOf = (id) => state.result?.graph?.people?.get(id)?.name || '';
      // After renderResults' own "N paths found", which comes later in the same task.
      setTimeout(() => { if (mounted === state && !state.firstDemo.ended) status(`Path 1: ${path.map(nameOf).join(' → ')}.`, { quiet: true }); }, 0);
    }
  };
  /** Ends the first-map demo: everything visible, no more stepping; the picked path and its caption stay. */
  function endFirstDemo() {
    const demo = state.firstDemo;
    if (!demo || demo.ended) return;
    demo.ended = true;
    demo.timers.forEach(clearTimeout); demo.timers = [];
    root.querySelector('.cn-path-svg')?.classList.remove('is-drawing');
  }
  const wirePathMap = (scope = root) => {
    const svg = scope.querySelector('.cn-path-svg');
    if (!svg) return;
    state.unbindPathGestures?.();
    const rememberPosition = (id) => {
      const node = state.layout?.nodes?.find((n) => n.id === id);
      if (!node) return;
      state.nodePositions = { ...state.nodePositions, [id]: { x: node.x, y: node.y } };
    };
    const showDetail = () => svg.classList.toggle('is-detail', baseBox(svg).w / (currentBox(svg).w || 1) >= 1.3);
    showDetail();
    new MutationObserver(showDetail).observe(svg, { attributes: true, attributeFilter: ['viewBox'] });
    // A drag sets suppressPersonClick to swallow the click its own release makes. If that click never comes, a new
    // touch clears the flag; else the next tap is lost.
    svg.addEventListener('pointerdown', () => { state.suppressPersonClick = false; }, { capture: true, signal: state.events.signal });
    state.unbindPathGestures = wirePathGestures(svg, {
      onBox: (box) => { state.pathBox = box; },
      getNode: (id) => state.layout?.nodes?.find((n) => n.id === id),
      onDragNode: (id, x, y) => {
        state.suppressPersonClick = true;
        moveNodeInLayout(state.layout, id, x, y, { tidy: false });
        rememberPosition(id);
        syncPathLayout(svg, state.layout);
      },
      onDragNodeEnd: (id) => {
        const node = state.layout?.nodes?.find((n) => n.id === id);
        if (!node) return;
        moveNodeInLayout(state.layout, id, node.x, node.y, { tidy: true });
        rememberPosition(id);
        syncPathLayout(svg, state.layout);
        applyBaseBox(svg, state.layout.bounds);
      },
    });
    // After a move, keep the current view; the first compact layout still fits.
    const hasMoves = state.nodePositions && Object.keys(state.nodePositions).length;
    if (!hasMoves) fitPath(svg);
    else if (state.pathBox) setViewBox(svg, state.pathBox);
    svg.addEventListener('keydown', (e) => {
      const person = e.target.closest('[data-person]');
      if (person && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const id = person.getAttribute('data-person');
        const node = state.layout?.nodes?.find((n) => n.id === id);
        if (!node) return;
        const step = NODE_NUDGE;
        const x = node.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0);
        const y = node.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
        moveNodeInLayout(state.layout, id, x, y, { tidy: true });
        rememberPosition(id);
        syncPathLayout(svg, state.layout);
        applyBaseBox(svg, state.layout.bounds);
        status(`Moved ${node.name}.`);
        return;
      }
      const node = e.target.closest('[data-person], [data-edge]');
      if (!node || !['Enter', ' '].includes(e.key)) return;
      e.preventDefault();
      node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  };

  // Person card (#207): focus moves to its heading when a person is opened (VoiceOver follows focus), returns to that
  // person on the map when the card closes, and Escape closes it. Re-renders (save, reading list) keep focus where it is.
  // The card floats on the map's left side (every screen size). If it covers the person just opened, slide the view
  // so they sit to the right of it. The view stays there after the card closes.
  const revealBesideCard = (personId, card) => {
    const svg = root.querySelector('.cn-path-svg');
    const circle = svg?.querySelector(`.cn-path-person[data-person="${CSS.escape(personId)}"] .cn-path-in circle:not(.cn-path-press)`);
    if (!svg || !circle || !card) return;
    const c = card.getBoundingClientRect(), n = circle.getBoundingClientRect();
    const labelBottom = n.bottom + 20; // the name sits under the circle
    const covered = n.left < c.right + 8 && n.right > c.left && n.top < c.bottom && labelBottom > c.top;
    if (!covered) return;
    const box = currentBox(svg);
    const { s } = meetFit(svg.getBoundingClientRect(), box);
    const dx = (c.right + 16 + n.width / 2 + 24) - (n.left + n.width / 2); // centre the name label clear of the card
    const next = { ...box, x: box.x - dx / s };
    setViewBox(svg, next);
    state.pathBox = next;
  };
  /** Close the shared-papers panel (it floats where the person card does, so only one is open). */
  const clearEdge = () => {
    if (state.edge == null) return;
    state.edge = null; renderPapers();
    root.querySelectorAll('[data-line], .cn-path-edge').forEach((line) => line.classList.remove('is-selected', 'selected'));
    root.querySelectorAll('[data-edge]').forEach((b) => { b.setAttribute('aria-pressed', 'false'); b.classList.remove('is-selected'); });
  };
  const openPersonSheet = (personId, { focus = false, scroll = true } = {}) => {
    const person = (state.layout?.nodes || state.network?.people || []).find((p) => p.id === personId);
    if (!person) return;
    const reopen = state.sheetPerson?.id === personId;
    state.sheetPerson = person;
    clearEdge();
    const papers = papersForPerson(state.network, person.id);
    const picked = pickPersonSession(model, person, savedSessions.list());
    const saved = personIsSaved(person);
    const sessionTitle = picked.session?.title || '';
    const host = $('#cn-sheet-host');
    const savedPaperIds = new Set(papers.filter((p) => savedSessions.isPaperEntry(p, model)).map((p) => p.id || p.url || p.title || ''));
    const scroller = host?.querySelector('.cn-person-sheet');
    const keepScroll = reopen && scroller ? scroller.scrollTop : 0;
    if (host) host.innerHTML = personSheetHtml(person, papers, { saved, sessionTitle, savedPaperIds });
    const card = host?.querySelector('.cn-person-sheet');
    if (card && keepScroll) card.scrollTop = keepScroll;
    root.querySelectorAll('.cn-path-person').forEach((n) => n.classList.toggle('is-open', n.getAttribute('data-person') === personId));
    if (!reopen) revealBesideCard(personId, card);
    if (focus) host?.querySelector('#cn-sheet-name')?.focus({ preventScroll: true });
    if (scroll) card?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  };

  const closePersonSheet = ({ restoreFocus = false } = {}) => {
    const was = state.sheetPerson;
    state.sheetPerson = null;
    const host = $('#cn-sheet-host');
    if (host) host.innerHTML = '';
    root.querySelectorAll('.cn-path-person').forEach((n) => n.classList.remove('is-open'));
    if (restoreFocus && was) {
      const node = root.querySelector(`.cn-path-svg [data-person="${CSS.escape(was.id)}"]`);
      if (node) node.focus({ preventScroll: true });
      else root.querySelector('.cn-path-svg')?.closest('.cn-path-canvas')?.querySelector('[data-cn-fit]')?.focus({ preventScroll: true });
    }
  };

  const toggleSavePerson = (personId) => {
    const person = (state.layout?.nodes || state.network?.people || []).find((p) => p.id === personId);
    if (!person) return;
    if (personIsSaved(person)) {
      const who = pickPersonSession(model, person, savedSessions.list()).person || person;
      savedSessions.remove(meetupEntryId(who));
      if (who.id !== person.id) savedSessions.remove(meetupEntryId(person));
      status(`Removed ${person.name} from saved authors.`);
    } else {
      savedSessions.saveMeetup(model, person, { source: 'connections' });
      status(`Saved ${person.name}. They’re under Saved authors, below.`);
    }
    // The map node, this card, the lists and the tab badge follow from the store's change event (syncAll).
  };


  /**
   * Save or unsave from the result on screen (#248):
   *  "path" + row n: that one path; "all": every path shown (or remove them all when all are saved);
   *  "pair": a From + To with no path yet.
   * The store's change event then redraws every saved state (syncAll).
   */
  const toggleSaveConnection = (which, pathIndex) => {
    const [pFrom, pTo] = pathEndpoints();
    const paths = state.result?.paths || [];
    if (which === 'path' && state.result?.saved) {
      const n = Number(pathIndex);
      const entry = paths[n] && state.savedEntries?.get(pathKey(paths[n]));
      if (!entry) return;
      const names = pathNames(paths[n]).join(' → ');
      if (savedConnections.list().some((x) => x.id === entry.id)) { savedConnections.remove(entry.id); status(`Removed ${names} from your saved paths.`); }
      else { savedConnections.restore(entry); status(`Saved path: ${names}.`); }
      return;
    }
    if (which === 'path' && pFrom && pTo) {
      const n = Number(pathIndex);
      const path = paths[n];
      if (!path) return;
      const names = pathNames(path);
      const [from, to] = endsOfPath(path);
      if (!from || !to) return;
      const now = savedConnections.togglePath(from, to, path, { via: names, pathCount: paths.length });
      status(now ? `Saved path ${n + 1}: ${names.join(' → ')}. ↺ lists your saved paths.` : `Removed path ${n + 1} from your saved paths.`);
      return;
    }
    if (which === 'all' && pFrom && pTo && paths.length) {
      const st = savedConnections.pathsState(pFrom, pTo, paths);
      if (st.all) {
        const n = savedConnections.removePaths(pFrom, pTo, paths);
        status(`Removed ${n === 1 ? 'the path' : `${n} paths`} ${pFrom.name} → ${pTo.name} from Saved paths.`);
      } else {
        savedConnections.saveAllPaths(pFrom, pTo, paths.map((ids) => ({ ids, via: pathNames(ids) })), { pathCount: paths.length });
        status(`Saved ${paths.length === 1 ? 'the path' : `all ${paths.length} paths`} ${pFrom.name} → ${pTo.name}.`);
      }
      return;
    }
    if (which !== 'pair') return;
    const [from, to] = [pFrom, pTo];
    if (!from || !to) return;
    const now = savedConnections.toggle(from, to, { via: [], pathCount: paths.length });
    status(now ? `Saved ${from.name} → ${to.name}.` : `Removed ${from.name} → ${to.name} from your saved paths.`);
  };

  /* ── Saved state everywhere (#249) ──
     Every toggle only changes a store. Both stores (and the storage event from other tabs) call syncAll, which
     redraws each place a saved state shows, then puts focus back on the control that had it. */
  const FOCUS_SCOPES = ['#cn-conns-host', '#cn-people-host', '#cn-reading-host', '#cn-papers', '#cn-sheet-host', '.cn-pair-bar', '.cn-path-caption'];
  const FOCUS_ATTRS = ['data-conn-save', 'data-cn-path-save', 'data-cn-save-person', 'data-cn-save-paper', 'data-cn-see', 'data-cn-people-remove', 'data-reading-remove', 'data-cn-saved-path', 'data-cn-conn-remove'];
  const FOLD_OF = { '#cn-conns-host': '#cn-conns > summary', '#cn-people-host': '#cn-people > summary', '#cn-reading-host': '#cn-reading > summary' };
  const focusMark = () => {
    const el = document.activeElement;
    if (!el || !root.contains(el)) return null;
    const scope = FOCUS_SCOPES.find((sel) => el.closest(sel));
    const attrs = FOCUS_ATTRS.filter((a) => el.hasAttribute(a)).map((a) => `[${a}="${CSS.escape(el.getAttribute(a))}"]`).join('');
    return scope ? { el, scope, attrs, id: el.id } : null;
  };
  const restoreFocus = (mark) => {
    if (!mark || mark.el.isConnected) return;
    const again = (mark.attrs && root.querySelector(`${mark.scope} ${mark.attrs}`)) || (mark.id && root.querySelector(`#${CSS.escape(mark.id)}`))
      || (FOLD_OF[mark.scope] && root.querySelector(FOLD_OF[mark.scope]));
    (again || (FOLD_OF[mark.scope] && $('#cn-name-0')))?.focus({ preventScroll: true });
  };
  /** Saved papers on the map: edges with a saved paper (and how many), and the people at both ends of them. */
  const savedPaperMarks = () => {
    const savedEdges = new Map(), paperPeople = new Set();
    if (!savedSessions.listPapers().length) return { savedEdges, paperPeople };
    for (const e of state.layout?.edges || []) {
      const n = (e.papers || []).filter((p) => savedSessions.isPaperEntry(p, model)).length;
      if (!n) continue;
      savedEdges.set(e.index, n); paperPeople.add(e.from); paperPeople.add(e.to);
    }
    return { savedEdges, paperPeople };
  };
  const mapMarks = () => ({ savedIds: new Set((state.layout?.nodes || state.network?.people || []).filter((p) => personIsSaved(p)).map((p) => p.id)), ...savedPaperMarks(),
    // Links on a saved path are drawn in the Saved blue.
    savedLines: savedPathEdges(state.layout?.edges, state.result?.paths, savedConnections.list()) });
  /** Path stars, the Save all button and the "n saved" line, redrawn from the store. */
  const syncPathSaves = () => {
    const paths = state.result?.paths || [];
    root.querySelectorAll('[data-conn-save="path"][data-cn-path-save]').forEach((star) => { star.outerHTML = pathStarHtml(Number(star.getAttribute('data-cn-path-save'))); });
    root.querySelectorAll('.cn-pair-bar [data-conn-save="all"], .cn-pair-bar [data-conn-save="pair"]').forEach((btn) => { btn.outerHTML = saveAllHtml(paths); });
    const count = root.querySelector('.cn-pair-count');
    if (count && state.result) count.innerHTML = pairCountHtml(paths);
  };
  /** The person card's save tags follow the store, without redrawing the card (it keeps its place and All papers). */
  const syncWhoCardSaves = () => {
    const p = state.whoCard ? whoPerson(state.whoCard) : null;
    if (!p) return;
    root.querySelectorAll('#cn-who-card [data-cn-save-paper]').forEach((btn) => {
      const paper = p.papers.find((x) => paperKey(x) === btn.getAttribute('data-cn-save-paper'));
      if (paper) btn.outerHTML = paperBookmarkHtml(paperKey(paper), savedSessions.isPaperEntry(paper, model), paper.title);
    });
  };
  const syncAll = () => {
    if (mounted !== state) return;
    const mark = focusMark();
    renderConns();
    renderPeople();
    renderReading();
    syncPathSaves();
    syncSavedMarks(root.querySelector('.cn-path-svg'), mapMarks());
    if (state.edge != null && state.network?.links?.[state.edge]) renderPapers();
    if (state.sheetPerson) openPersonSheet(state.sheetPerson.id, { scroll: false });
    syncWhoCardSaves();
    syncControls();
    syncSavedPeopleBadge(savedSessions.list());
    restoreFocus(mark);
  };
  /** The "Saved researchers" fold (#249). */
  /** The "Saved connections" fold: saved paths, Show and Remove (Yun 2026-12-03). */
  function renderConns() {
    const host = $('#cn-conns-host');
    if (!host) return;
    const entries = savedPathEntries();
    const wasOpen = host.querySelector('details')?.open;
    host.innerHTML = savedConnectionsHtml(entries, { expanded: wasOpen ?? state.connsOpen ?? false });
    host.querySelector('details')?.addEventListener('toggle', (e) => { state.connsOpen = e.target.open; }, { signal: state.events.signal });
  }
  function renderPeople() {
    const people = savedPeopleEntries(savedSessions.list());
    const host = $('#cn-people-host');
    if (!host) return;
    const wasOpen = host.querySelector('details')?.open;
    host.innerHTML = people.length ? savedPeopleHtml(people, { expanded: wasOpen ?? state.peopleOpen ?? false }) : '';
    host.querySelector('details')?.addEventListener('toggle', (e) => { state.peopleOpen = e.target.open; }, { signal: state.events.signal });
  }
  function renderReading() {
    const host = $('#cn-reading-host');
    if (!host) return;
    const wasOpen = host.querySelector('details')?.open;
    const papers = savedSessions.listPapers();
    host.innerHTML = papers.length ? `<div class="cn-fold-wrap has-empty">${readingListHtml(papers, { model })}${foldEmptyHtml('papers', papers.length, 'Saved papers')}</div>` : '';
    const details = host.querySelector('details');
    if (details && wasOpen) details.open = true;
  }
  const findPaperByKey = (key) => {
    const fromNet = (state.network?.links || []).flatMap((l) => l.papers || []);
    const fromSheet = state.sheetPerson ? papersForPerson(state.network, state.sheetPerson.id) : [];
    const fromWho = state.whoCard ? whoPerson(state.whoCard)?.papers || [] : [];
    return [...fromNet, ...fromSheet, ...fromWho].find((p) => paperKey(p) === key) || null;
  };
  const toggleSavePaper = (key) => {
    const paper = findPaperByKey(key);
    if (!paper) return;
    // The store's change event redraws the panel, the person card, the map marks and the Reading list (syncAll).
    const now = savedSessions.togglePaper(model, paper, { source: 'connections' });
    // A paper in this year's programme also lands in My schedule, at its session (the saved entry carries the session).
    const inProgram = now && Boolean(matchProgramPaper(model, paper));
    status(now ? `Saved ${paper.title} to Saved papers${inProgram ? ' and My schedule' : ''}.` : `Removed ${paper.title} from Saved papers.`);
  };
  const resetPathMap = () => {
    // A kept-people map can hold only broken links (no path), and it can still be dragged (Codex review).
    if (!state.result?.paths?.length && !state.keptPaths?.unlinked?.length) return;
    state.nodePositions = {};
    state.pathBox = null;
    state.edge = null;
    closePersonSheet();
    renderResults();
    status('Reset to the original layout.');
  };
  /**
   * Saved paths on the map (Yun, 2026-12-02; ↺ list, #275): one saved path, or all of them on one map, drawn from the people the
   * entry stored, without searching again. A person on several paths is drawn once. Returns how many paths it drew:
   * 0 when none of them can be drawn from the CHI index (OpenAlex-only people), so the caller can search instead.
   */
  const showSavedPaths = async (entries, { names = null } = {}) => {
    const index = await loadChiIndex();
    if (mounted !== state) return 0;
    const graph = index.graph, byKey = new Map(), paths = [];
    for (const e of entries) {
      const ids = e.pathIds || [];
      if (ids.length < 2 || !ids.every((id) => graph.people.has(id))) continue;
      const k = pathKey(ids);
      if (!byKey.has(k)) { byKey.set(k, e); paths.push(ids); }
    }
    if (!paths.length) return 0;
    clearResults();
    // Each path's saved entry, so its star on the map can unsave it (and save it again) — #275.
    state.savedEntries = byKey;
    state.pathEnds = [...new Set(paths.flatMap((p) => [p[0], p.at(-1)]))].map((id) => ({ id, name: graph.people.get(id).name }));
    state.result = { graph, paths, limited: false, warning: '', saved: true, savedNames: paths.length === 1 ? names : null, coverage: { source: 'CHI programs', years: index.years, label: index.label } };
    renderResults();
    $('#cn-results')?.scrollIntoView({ block: 'start', behavior: 'auto' });
    syncControls();
    return paths.length;
  };
  /**
   * "See connections" for a saved researcher (#249): they go onto the canvas as a kept person, like a name typed in
   * the input; stage B draws the path from you.
   */
  /**
   * Add all (Saved authors header): every saved author onto the canvas as kept people (the search field left empty),
   * then the links among them: shortest coauthor paths from the one who reaches the most of the others (linkHub) to
   * each of the rest; anyone not reached gets the dashed ✕. Back returns to them on the canvas, with your name box.
   */
  const addAllSavedAuthors = async () => {
    const names = [...new Set(savedPeopleEntries(savedSessions.list()).map(personNameOf).filter(Boolean))];
    if (!names.length) return;
    const input = $('#cn-name-0');
    if (input) input.value = '';
    $('#cn-form')?.scrollIntoView({ block: 'start', behavior: 'auto' });
    await findWho(names.join(', '), { keep: true, inField: false, names });
    if (mounted !== state || state.who.busy) return;
    const kept = keptPeople();
    const index = await loadChiIndex();
    if (mounted !== state) return;
    const pick = linkHub(index.graph, kept.map((p) => p.id), { maxLinks: MAX_LINKS });
    if (!pick) return;
    const hub = kept.find((p) => p.id === pick.hub);
    // The hub stands where You would: borrow those slots for the drawing, then give them back (your name is untouched).
    const before = [state.selected[0], state.profiles[0]];
    state.selected[0] = { id: `chi:${hub.id}`, name: hub.name, source: 'chi' };
    state.profiles[0] = { id: hub.id, name: hub.name };
    state.targets = kept;
    // Drawn left to right (Yun 2026-12-03): a chain of saved authors reads across, not down.
    state.nodePositions = {};
    try { showKeptPaths(index, kept, { among: { hub: hub.name, count: kept.length } }); } finally { [state.selected[0], state.profiles[0]] = before; }
    showStage();
  };
  // Show author: a saved author is not a connection yet. They go onto the canvas (kept) with the bubble for your
  // name; the search field stays empty, since nothing was searched.
  const seeConnections = async (entry) => {
    if (!entry) return;
    const name = personNameOf(entry);
    const input = $('#cn-name-0');
    if (input) input.value = '';
    $('#cn-form')?.scrollIntoView({ block: 'start', behavior: 'auto' });
    await findWho(name, { keep: true, inField: false });
  };
  savedConnections.on(() => { if (mounted === state) syncAll(); });
  // Saved-sessions listeners are shared across every store on localStorage, so drop this one when the view unmounts.
  const offSavedSessions = savedSessions.on(() => { if (mounted === state) syncAll(); });
  state.events.signal.addEventListener('abort', offSavedSessions, { once: true });
  // Another tab (or the app's own store) changed a list: key null means storage was cleared (Forget everything).
  const onStorage = (e) => { if ((e.key == null || e.key === SAVED_CONNECTIONS_KEY || e.key === SAVED_SESSIONS_KEY) && mounted === state) syncAll(); };
  globalThis.addEventListener?.('storage', onStorage, { signal: state.events.signal });

  /**
   * A path between From and To (a saved pair or path reopened), or with state.targets (the kept people, #273) the
   * shortest path from you (From) to each of them.
   */
  const run = async () => {
    const targets = state.targets;
    if (!state.selected[0]) return;
    if (!targets && (!state.selected[1] || state.selected[0].id === state.selected[1].id)) return;
    state.pathEnds = targets ? [state.selected[0], ...targets] : [state.selected[0], state.selected[1]];
    const slots = targets ? 1 : 2;

    state.abort?.abort(); const abort = new AbortController(); state.abort = abort;
    const version = ++state.version;
    const current = () => mounted === state && state.version === version && !abort.signal.aborted;
    state.busy = true; syncControls(); status(FINDING_STATUS);
    const timed = attachTimeout(abort.signal, { ms: SEARCH_TIMEOUT_MS });
    $('#cn-profiles').innerHTML = ''; $('#cn-results').innerHTML = ''; $('#cn-save').disabled = true; $('#cn-save-data').disabled = true;
    try {
      const loaded = await loadChiIndex();
      if (!current()) return;
      if (timed.timedOut) { showTooLong(); return; }
      const index = { ...loaded, graph: { people: new Map(loaded.graph.people), edges: new Map(loaded.graph.edges) } };
      const anchor = (i) => {
        const person = state.selected[i], id = `program:${person.id}`;
        state.profiles[i] = { id, name: person.name };
        index.graph.people.set(id, { id, name: person.name, variants: new Set([person.name]), docs: new Set(),
          seedTitles: (model.workByPerson?.get(person.id) || []).map((id) => model.itemById.get(id).title) });
        index.graph.edges.set(id, new Map());
      };
      state.profiles.slice(0, slots).forEach((profile, i) => { if (profile?.id.startsWith('program:')) anchor(i); });
      for (let i = 0; i < slots; i++) if (!state.profiles[i]) {
        const person = state.selected[i];
        const orcidProfile = profileFromOrcid(person, index);
        if (orcidProfile) { state.profiles[i] = orcidProfile; continue; }
        const items = (model.workByPerson?.get(person.id) || []).map((id) => model.itemById.get(id));
        const resolution = resolveByName(index, person, items);
        if (!current()) return;
        // A name typed for You (#273): one CHI author with exactly that name is them; none is said, not drawn.
        const typedExact = person.source === 'typed' && resolution.candidates.length === 1
          && [...(index.graph.people.get(resolution.candidates[0].id)?.variants || [])].some((n) => normalize(n) === normalize(person.name));
        if (resolution.selected) state.profiles[i] = resolution.selected;
        else if (typedExact) state.profiles[i] = resolution.candidates[0];
        else if (person.source === 'typed' && !resolution.candidates.length) {
          status(stageMessage({ stage: 'no-results', missing: [person.name] }).text);
          state.selected[0] = null; return;
        }
        else if (!resolution.candidates.length) anchor(i);
        else {
          status(resolution.candidates.length ? `Choose the CHI author for ${person.name}` : `No bundled CHI papers found for ${person.name}`);
          $('#cn-profiles').innerHTML = resolution.candidates.length ? `<section class="cn-profile-list"><h2>${esc(person.name)}</h2>${resolution.candidates.map((p, n) => `<div><button type="button" class="btn" data-profile="${n}">${esc(p.name)}<small>${esc(p.affiliation)}</small><small>${esc(p.evidence)}</small></button></div>`).join('')}<button class="btn" type="button" data-no-profile>None of these</button></section>` : '';
          state.pendingProfile = { i, candidates: resolution.candidates }; return;
        }
      }
      if (targets) { showKeptPaths(index, targets); return; }
      if (state.profiles[0].id === state.profiles[1].id) { status('Both names resolved to the same CHI author. Choose two different people.'); state.profiles = [null, null]; return; }
      const result = connectChiPeople(index, ...state.profiles);
      if (!current()) return;
      // Preserve program spelling on endpoints; intermediate identities come from the bundled CHI records.
      state.selected.forEach((p, i) => result.graph.people.set(state.profiles[i].id, { id: state.profiles[i].id, name: p.name }));
      state.result = result; state.edge = null; renderResults();
      if (navigator.onLine === false) { status('CHI results ready · Offline; OpenAlex skipped.'); return; }
      status('CHI results ready · Adding from OpenAlex…');
      try {
        const enriched = await enrichChi(index, result, state.profiles, { signal: timed.signal, key: $('#cn-key').value.trim() });
        if (!current()) return;
        if (timed.timedOut) { showTooLong(); return; }
        state.result = enriched; state.edge = null; renderResults();
      } catch (err) {
        if (!current()) return;
        if (timed.timedOut) { showTooLong(); return; }
        if (abort.signal.aborted) return;
        status(publicEnrichStatus(err.message) || err.message || 'Couldn’t load connections. Try again.');
      }
    } catch (err) {
      if (current()) {
        if (timed.timedOut) showTooLong();
        else status(publicEnrichStatus(err.message) || err.message || 'Couldn’t load connections. Try again.');
      }
    }
    finally {
      timed.clear();
      if (current()) {
        state.busy = false; syncControls();
        // Kept mode with no map (an error, or the CHI author list is open): the kept people stay on the canvas.
        if (targets && !state.result && !state.pendingProfile) renderWho();
      }
    }
  };
  /** ONE breadth-first search from you: the shortest path to each kept person, all on one map (#273). */
  // Empty on a saved fold's header: remove every record in it, once confirmed (it cannot be undone).
  const emptyFold = (kind) => {
    const folds = {
      conns: { list: savedPathEntries(), store: savedConnections, what: (n) => `${n} saved connection${n === 1 ? '' : 's'}`, extra: '' },
      people: { list: savedPeopleEntries(savedSessions.list()), store: savedSessions, what: (n) => `${n} saved author${n === 1 ? '' : 's'}`, extra: ' Their meetups also leave your schedule.' },
      papers: { list: savedSessions.listPapers(), store: savedSessions, what: (n) => `${n} saved paper${n === 1 ? '' : 's'}`, extra: '' },
    };
    const fold = folds[kind];
    if (!fold || !fold.list.length) return;
    const label = fold.what(fold.list.length);
    if (!window.confirm(`Remove all ${label}?${fold.extra} This cannot be undone.`)) return;
    for (const entry of fold.list) fold.store.remove(entry.id);
    status(`Removed ${label}.`);
  };
  const showKeptPaths = (index, targets, { among = null } = {}) => {
    const me = state.selected[0], meId = state.profiles[0].id;
    const ends = targets.filter((t) => t.id !== meId);
    if (!ends.length) { status('You kept only yourself. Keep someone else to find paths.'); return; }
    const reach = reachableByPath(index.graph, meId, { maxLinks: MAX_LINKS });
    const { paths: shown, unlinked } = shortestToEach(reach, ends.map((t) => t.id));
    const graph = { people: new Map(index.graph.people), edges: index.graph.edges };
    // Your own spelling on the map; everyone else comes from the bundled CHI records.
    graph.people.set(meId, { id: meId, name: me.name });
    state.pathEnds = [me, ...ends];
    state.keptPaths = { meId, order: ends.map((t) => t.id), shown, unlinked, candidates: null, more: false };
    state.result = { graph, paths: flattenPaths(shown, state.keptPaths.order), limited: false, warning: '', kept: true, among,
      coverage: { source: 'CHI programs', years: index.years, label: index.label } };
    state.edge = null;
    renderMe();
    renderResults();
    // Other paths for More paths, worked out once the map is up.
    setTimeout(() => { if (mounted === state && state.result?.kept && state.keptPaths?.meId === meId) { keptCandidates(); showStage(); } }, 0);
  };
  on($('#cn-form'), 'submit', (e) => { e.preventDefault(); closeAskList(); void findWho(); });
  on($('#cn-name-0'), 'input', () => { syncControls(); void suggestAsk(); });
  // Suggestions while typing in the search (Yun 2026-12-03): CHI authors whose name matches, then topics that finish
  // the last word. Picking one fills the field and searches it. Arrow keys move, Enter picks, Escape closes.
  const askInput = $('#cn-name-0');
  const askList = $('#cn-ask-list');
  let askOptions = [], askActive = -1, askToken = 0;
  function closeAskList() {
    if (!askList) return;
    askList.hidden = true; askList.innerHTML = ''; askOptions = []; askActive = -1;
    askInput.setAttribute('aria-expanded', 'false'); askInput.removeAttribute('aria-activedescendant');
  }
  const markAsk = () => {
    askList.querySelectorAll('[role="option"]').forEach((li, i) => li.setAttribute('aria-selected', String(i === askActive)));
    if (askActive >= 0) askInput.setAttribute('aria-activedescendant', `cn-ask-opt-${askActive}`); else askInput.removeAttribute('aria-activedescendant');
  };
  const pickAsk = (o) => {
    closeAskList();
    // Several names ("Di Weng, hua"): the pick replaces the name being typed, keeps the ones before it, and leaves
    // room for one more; Enter (or Find) searches them all.
    if (o.before) {
      askInput.value = `${o.before}${o.query}, `;
      syncControls();
      askInput.focus();
      askInput.setSelectionRange(askInput.value.length, askInput.value.length);
      return;
    }
    askInput.value = o.query;
    syncControls();
    void findWho(o.query);
  };
  async function suggestAsk() {
    if (!askList) return;
    const full = askInput.value, mine = ++askToken;
    // A list of names: suggest for the one after the last comma, and only people.
    const cut = full.lastIndexOf(',');
    const before = cut >= 0 ? `${full.slice(0, cut).split(',').map((n) => n.trim()).filter(Boolean).join(', ')}, ` : '';
    const text = (cut >= 0 ? full.slice(cut + 1) : full).trim();
    if (text.length < 2) { closeAskList(); return; }
    let index;
    try { index = await loadChiIndex(); } catch { return; }
    if (mine !== askToken || mounted !== state || document.activeElement !== askInput) return;
    const people = /[\p{L}]/u.test(text) ? chiNameSuggestions(index, text, { limit: 4 }) : [];
    const topics = before ? [] : topicCompletions(index, text, { n: 4 }).filter((t) => normalize(t.query) !== normalize(text));
    askOptions = [
      ...people.map((o) => ({ kind: 'person', query: o.name, before, label: o.name, sub: `${o.papers} CHI ${o.papers === 1 ? 'paper' : 'papers'}${o.affiliation ? ` · ${o.affiliation}` : ''}` })),
      ...topics.map((t) => ({ kind: 'topic', query: t.query, label: t.query, sub: 'Topic' })),
    ];
    if (!askOptions.length || (askOptions.length === 1 && normalize(askOptions[0].query) === normalize(text))) { closeAskList(); return; }
    askActive = -1;
    const group = (kind, title) => {
      const rows = askOptions.map((o, k) => [o, k]).filter(([o]) => o.kind === kind);
      if (!rows.length) return '';
      return `<li class="cn-ask-group" role="presentation">${title}</li>${rows.map(([o, k]) => `<li role="option" id="cn-ask-opt-${k}" aria-selected="false" data-ask-opt="${k}"><strong>${esc(o.label)}</strong><small>${esc(o.sub)}</small></li>`).join('')}`;
    };
    askList.innerHTML = group('person', 'People') + group('topic', 'Topics');
    askList.hidden = false;
    askInput.setAttribute('aria-expanded', 'true');
  }
  on(askInput, 'keydown', (e) => {
    if (!askList || askList.hidden || !askOptions.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      askActive = (askActive + (e.key === 'ArrowDown' ? 1 : -1) + askOptions.length + 1) % (askOptions.length + 1);
      if (askActive === askOptions.length) askActive = -1;
      markAsk();
    } else if (e.key === 'Enter' && askActive >= 0) { e.preventDefault(); pickAsk(askOptions[askActive]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAskList(); }
  });
  // mousedown, not click: the field keeps focus (and the list) until the pick.
  on(askList, 'mousedown', (e) => {
    const li = e.target.closest('[data-ask-opt]');
    if (!li) return;
    e.preventDefault();
    pickAsk(askOptions[Number(li.dataset.askOpt)]);
  });
  on(askInput, 'blur', () => setTimeout(() => { if (document.activeElement !== askInput) closeAskList(); }, 120));
  on(root, 'keydown', (e) => {
    if (e.key !== 'Escape') return;
    const inMenu = e.target.closest?.('details.cn-menu');
    if (state.whoCard && !inMenu) {
      e.preventDefault();
      closeWhoCard({ restoreFocus: true });
      return;
    }
    if (state.sheetPerson && !inMenu) {
      if (e.target.closest && e.target.closest('input, textarea, select, [role="listbox"]')) return;
      e.preventDefault();
      closePersonSheet({ restoreFocus: true });
      return;
    }
    if (menu?.open) {
      e.preventDefault();
      closeOverflowMenu(menu, menuSummary, { restoreFocus: true });
    }
  });
  on(root, 'click', (e) => {
    if (e.target.closest('[data-cn-retry]')) {
      if (state.who.failed) void findWho(state.who.query);
      else void run();
      return;
    }
    if (e.target.closest('#cn-clear-key')) { clearOpenAlexKeyField(); return; }
    const whoNode = e.target.closest('[data-who]');
    if (whoNode) {
      const id = whoNode.getAttribute('data-who');
      if (state.whoCard === id) closeWhoCard({ restoreFocus: true });
      else openWhoCard(id, { focus: true });
      return;
    }
    const whoSkip = e.target.closest('[data-who-skip]');
    if (whoSkip) { skipWho(whoSkip.getAttribute('data-who-skip')); return; }
    const whoKeep = e.target.closest('[data-who-keep]');
    if (whoKeep) { keepWho(whoKeep.getAttribute('data-who-keep')); return; }
    const whoAll = e.target.closest('[data-who-all]');
    if (whoAll) {
      openWhoCard(whoAll.getAttribute('data-who-all'), { all: true });
      $('#cn-who-card li:nth-child(4) a, #cn-who-card li:nth-child(4)')?.focus?.({ preventScroll: true });
      return;
    }
    if (e.target.closest('[data-who-more]')) { morePicks(); return; }
    if (e.target.closest('[data-cn-me-close]')) { showMeBubble(false); return; }
    if (e.target.closest('[data-who-you]')) {
      if (state.meClosed) showMeBubble(true, { focus: false });
      const me = meField();
      me?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
      me?.focus({ preventScroll: true });
      return;
    }
    if (e.target.closest('#cn-me-clear')) {
      const me = meField();
      if (me) { me.value = ''; me.dispatchEvent(new Event('input', { bubbles: true })); me.focus(); }
      return;
    }
    if (e.target.closest('[data-cn-back-who]')) { backToWho(); return; }
    const suggestion = e.target.closest('[data-cn-suggest]');
    if (suggestion) {
      const field = $('#cn-name-0');
      if (field) { field.value = suggestion.dataset.cnSuggest; field.dispatchEvent(new Event('input', { bubbles: true })); }
      void findWho(suggestion.dataset.cnSuggest);
      return;
    }
    if (e.target.closest('[data-cn-status-action="more-paths"]')) { moreKeptPaths(); return; }
    const savedRow = e.target.closest('[data-cn-saved-path]');
    if (savedRow) {
      const entry = savedPathEntries().find((x) => x.id === savedRow.getAttribute('data-cn-saved-path'));
      if (entry) void drawSaved([entry], { one: true });
      return;
    }
    if (e.target.closest('[data-cn-saved-path-all]')) { void drawSaved(savedPathEntries()); return; }
    const savePaper = e.target.closest('[data-cn-save-paper]');
    if (savePaper) { toggleSavePaper(savePaper.getAttribute('data-cn-save-paper')); return; }
    const dropPaper = e.target.closest('[data-reading-remove]');
    if (dropPaper) {
      savedSessions.remove(dropPaper.getAttribute('data-reading-remove'));
      status('Removed from Saved papers.');
      return;
    }
    const connRemove = e.target.closest('[data-cn-conn-remove]');
    if (connRemove) {
      const entry = savedPathEntries().find((x) => x.id === connRemove.getAttribute('data-cn-conn-remove'));
      if (entry) { savedConnections.remove(entry.id); status(`Removed ${savedPathNames(entry).join(' → ')} from saved connections.`); }
      return;
    }
    if (e.target.closest('[data-cn-orcid-login]')) {
      // The link leaves for ORCID; keep the search so it is back on the canvas on return.
      const w = state.who;
      const kept = w.people.filter((p) => w.kept.has(p.id)).map((p) => p.name);
      const resume = w.mode === 'topic' && w.query ? { query: w.query, field: w.fieldQuery || w.query }
        : (w.people.length ? { query: (kept.length ? kept : w.people.map((p) => p.name)).join(', '), names: kept.length ? kept : w.people.map((p) => p.name), field: w.fieldQuery || '' } : null);
      try { if (resume) sessionStorage.setItem(ORCID_RESUME_KEY, JSON.stringify(resume)); } catch { /* private mode: the search is just not brought back */ }
      return; // the browser follows the link
    }
    if (e.target.closest('[data-cn-people-all]')) { void addAllSavedAuthors(); return; }
    const empty = e.target.closest('[data-cn-empty]');
    if (empty) { emptyFold(empty.getAttribute('data-cn-empty')); return; }
    const see = e.target.closest('[data-cn-see]');
    if (see) { void seeConnections(savedSessions.get(see.getAttribute('data-cn-see'))); return; }
    const dropPerson = e.target.closest('[data-cn-people-remove]');
    if (dropPerson) {
      const entry = savedSessions.get(dropPerson.getAttribute('data-cn-people-remove'));
      if (entry) { savedSessions.remove(entry.id); status(`Removed ${personNameOf(entry)} from saved authors.`); }
      return;
    }
    if (e.target.closest('[data-cn-cap-close]')) {
      if (state.story) { state.story.hidden = true; renderCaption(); }
      root.querySelector(`.cn-path-overlay [data-cn-path="${state.story?.k ?? -1}"]`)?.focus({ preventScroll: true });
      return;
    }
    const stepBtn = e.target.closest('[data-cn-step]');
    if (stepBtn) {
      if (state.story && stepBtn.getAttribute('aria-disabled') !== 'true') setStep(state.story.step + (stepBtn.dataset.cnStep === 'next' ? 1 : -1));
      return;
    }
    const pathBtn = e.target.closest('[data-cn-path]');
    if (pathBtn) { showOnePath(Number(pathBtn.dataset.cnPath)); return; }
    const resetBtn = e.target.closest('[data-cn-reset]');
    if (resetBtn) { resetPathMap(); return; }
    const fit = e.target.closest('[data-cn-fit]');
    if (fit) { fitPath(root.querySelector('.cn-path-svg')); return; }
    const zoom = e.target.closest('[data-cn-zoom]');
    if (zoom) {
      const svg = root.querySelector('.cn-path-svg');
      if (svg) setViewBox(svg, zoomBox(currentBox(svg), baseBox(svg), zoom.dataset.cnZoom === 'in' ? 1.5 : 1 / 1.5));
      return;
    }
    if (e.target.closest('[data-cn-close-sheet]')) { closePersonSheet({ restoreFocus: true }); return; }
    const saveBtn = e.target.closest('[data-cn-save-person]');
    if (saveBtn) { toggleSavePerson(saveBtn.getAttribute('data-cn-save-person')); return; }
    const personNode = e.target.closest('[data-person]');
    if (personNode && !e.target.closest('[data-cn-save-person]')) {
      if (state.suppressPersonClick) { state.suppressPersonClick = false; return; }
      const personId = personNode.getAttribute('data-person');
      if (state.sheetPerson && String(state.sheetPerson.id) === String(personId)) closePersonSheet({ restoreFocus: true });
      else openPersonSheet(personId, { focus: true });
      return;
    }
    // A tap on empty map space closes the floating card (a pan's own click is swallowed by wirePathGestures).
    if (e.target.closest('.cn-path-canvas') && !e.target.closest('button, a, [data-edge], .cn-path-caption')) {
      if (state.sheetPerson) closePersonSheet({ restoreFocus: true });
      else clearEdge();
      return;
    }
    const button = e.target.closest('button, [data-edge]');
    if (!button) return;
    if (button.dataset.connSave) { toggleSaveConnection(button.dataset.connSave, button.dataset.cnPathSave); return; }
    if (button.dataset.profile != null && state.pendingProfile) {
      const { i, candidates } = state.pendingProfile; state.profiles[i] = candidates[Number(button.dataset.profile)]; state.pendingProfile = null; run();
    } else if (button.hasAttribute('data-no-profile')) {
      $('#cn-profiles').innerHTML = ''; state.pendingProfile = null;
      // Finding paths from the kept people: they come back, and your name can be changed.
      if (state.targets) { state.selected[0] = null; state.profiles[0] = null; renderWho(); }
      status('No CHI author selected. Try another name.');
    }
    else if (button.dataset.edge != null) {
      const edge = Number(button.dataset.edge);
      if (state.edge === edge) { clearEdge(); button.focus(); return; }
      if (state.sheetPerson) closePersonSheet(); // one floating panel at a time
      state.edge = edge; renderPapers();
      root.querySelectorAll('[data-line], .cn-path-edge').forEach((line) => line.classList.toggle('is-selected', Number(line.dataset.line) === state.edge));
      root.querySelectorAll('[data-edge]').forEach((b) => {
        const on = Number(b.dataset.edge) === state.edge;
        b.setAttribute('aria-pressed', String(on));
        b.classList.toggle('is-selected', on);
      });
      $('#cn-papers h2')?.focus({ preventScroll: true }); $('#cn-papers')?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    } else if (button.hasAttribute('data-close-papers')) {
      const edge = state.edge; state.edge = null; renderPapers(); root.querySelectorAll('[data-line], .cn-path-edge').forEach((line) => line.classList.remove('is-selected', 'selected')); const link = $(`[data-edge="${edge}"]`); link?.setAttribute('aria-pressed', 'false'); link?.classList.remove('is-selected'); link?.focus();
    }
  });
  const save = (format) => {
    if (!state.result?.paths.length) return;
    const data = combinedPaths(state.result.graph, state.result.paths, pathEndpoints().map(({ id, name }) => ({ id, name })));
    data.coverage = { ...state.result.coverage, limited: state.result.limited, warning: state.result.warning };
    const url = URL.createObjectURL(new Blob([format === 'svg' ? mapSvg(data) : JSON.stringify(data, null, 2)], { type: format === 'svg' ? 'image/svg+xml' : 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `mochi-connections.${format}`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    status('Map saved with shared papers');
  };
  on($('#cn-save'), 'click', () => save('svg'));
  on($('#cn-save-data'), 'click', () => save('json'));
  on($('#cn-clear-0'), 'click', () => {
    closeAskList();
    const input = $('#cn-name-0');
    input.value = '';
    syncControls(); input.focus();
  });
  const suggestSignedInFrom = async () => {
    const session = await loadAuth();
    if (mounted !== state) return;
    state.signedIn = Boolean(session.user); state.authEnabled = Boolean(session.enabled); syncMeNote();
    if (!session.user) return;
    const input = meField();
    if (!input || input.value.trim()) return;
    const info = youFromLabel(session.user);
    input.value = info.input;
    showYouTag(session.user);
    state.fromOrcid = { user: session.user, suggested: true, lookup: null };
    status('Looking up your CHI papers…');
    try {
      const loaded = await loadChiIndex();
      if (mounted !== state || !state.fromOrcid?.suggested) return;
      if (input.value !== info.input) return;
      const result = await lookupOrcidChiWorks({ orcid: session.user.orcid, papers: loaded.papers });
      if (mounted !== state || !state.fromOrcid?.suggested || input.value !== info.input) return;
      state.fromOrcid.lookup = result;
      if (result.ok) {
        state.selected[0] = { id: `orcid:${result.orcid}`, name: info.displayName, orcid: result.orcid, chiPapers: result.papers, source: 'orcid' };
        state.profiles[0] = null;
        syncControls();
        const n = result.papers.length;
        status(`You · ${n} CHI paper${n === 1 ? '' : 's'} found via ORCID.`);
      } else if (!nameFallback(session.user, result.message || NO_CHI_MESSAGE)) {
        // Not matched to a CHI'27 name: still From, by ORCID iD (anyone with an ORCID iD can be From).
        await selectOrcidFrom(result.orcid || info.orcid, { knownName: session.user.name || '', user: session.user });
      }
    } catch {
      if (mounted !== state) return;
      if (!nameFallback(session.user, OFFLINE_MESSAGE) && info.orcid) await selectOrcidFrom(info.orcid, { knownName: session.user.name || '', user: session.user });
    }
  };
  renderConns();
  renderPeople();
  renderReading();
  syncSavedPeopleBadge(savedSessions.list());
  // Back on the tab: the same people (kept ones marked) and the same text.
  if ($('#cn-name-0')) $('#cn-name-0').value = state.who.fieldQuery ?? state.who.query ?? '';
  renderWho(); renderMe(); showStage(); syncControls();
  // The placeholder types research areas (static with reduced motion); it stops with this view (state.events).
  startPlaceholderTyper($('#cn-name-0'), { signal: state.events.signal, reduced: reducedMotion() });
  // Circle → Connect (#154): the person handed over lands on the canvas as a kept person.
  let toName = '';
  try { toName = sessionStorage.getItem(CONNECT_TO_KEY) || ''; sessionStorage.removeItem(CONNECT_TO_KEY); } catch { toName = ''; }
  // Back from ORCID sign-in (Log in with ORCID in the name bubble): the search that was on the canvas runs again, and
  // the bubble fills your name from ORCID (suggestSignedInFrom).
  let resume = null;
  try { resume = JSON.parse(sessionStorage.getItem(ORCID_RESUME_KEY) || 'null'); sessionStorage.removeItem(ORCID_RESUME_KEY); } catch { resume = null; }
  if (toName.trim()) {
    $('#cn-name-0').value = toName.trim();
    void findWho(toName, { keep: true });
  } else if (resume?.query && !state.who.people.length) {
    $('#cn-name-0').value = resume.field || resume.query;
    void findWho(resume.query, resume.names ? { keep: true, inField: false, names: resume.names } : { keep: Boolean(resume.keep) });
  } else if (state.who.busy) {
    // Left while a search was loading: lastWho came back with busy: true and no one to finish it, so start it again (Codex review).
    state.who.busy = false;
    void findWho(state.who.query, { keep: Boolean(state.who.busyKeep) });
  }
  // Signed in: You is filled from ORCID as soon as the field appears (renderMe), else here once nothing is kept.
  if (!state.meSuggested) void loadAuth().then((session) => { if (mounted === state) { state.signedIn = Boolean(session.user); state.authEnabled = Boolean(session.enabled); syncMeNote(); } }).catch(() => {});
}

/** The search to bring back after the ORCID round trip (sessionStorage; this tab only, never sent anywhere). */
const ORCID_RESUME_KEY = 'mochi.connections.orcid-resume';
/** Open Connections with someone on the canvas, kept (used by the Circle tab's Connect button). */
export const CONNECT_TO_KEY = 'mochi.connections.to';
export function connectTo(name) {
  try { sessionStorage.setItem(CONNECT_TO_KEY, String(name || '').slice(0, 120)); } catch { /* private mode: Connections just opens */ }
}
