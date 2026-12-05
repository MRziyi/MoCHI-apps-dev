/**
 * CHI Community view UI. Matching comes from community-match.js (speed-dating.html at deba07a).
 */
import { scrollIntoContainer, scrollParent } from '../core/scroll.js';
import { buildDatePools, startersHtml, simpleListHtml } from './date-questions.js';
import { buildEngine, themeColor, esc, fmt, downloadCsv, pickSampleNewcomer, searchAuthors, PERSON_KIND_LABEL, topicPhraseHtml } from './community-match.js';
import { buildNetwork, layoutNetwork, networkPanelHtml, zoomBox, clampBox, groupTopics } from './community-network.js';
import { DATE_BATCH, getSavedKeys, addSavedKeys, removeSavedKey, getDismissedKeys, addDismissedKeys, removeDismissedKey, filterDismissed, migrateAutoSavedDates, getCoffeeKeys, toggleCoffeeKey, getMapKeys, addMapKeys, removeMapKey, resetMapKeys, getConnectedKeys, setConnectedKeys, getAddedKeys, addAddedKey, getCitations, setCitations, getOpenAlexKey, setOpenAlexKey } from './community-saved.js';
import { citationNetwork, citationHops } from './openalex.js';
import { recommend, LENSES } from './recommender.js';
import { mapExportData, mapCsv, exportFileBase, mapPngBlob, saveMapFiles } from './community-export.js';

const DATA_SRC = new URL('../../vendor/museum/data.js', import.meta.url).href;
const LIST_LIMIT = 150;
const WIDE = 900;
export const MAP_START = 15; // people on the map when a person is first picked
const NEW_ONLY_KEY = 'mochi.community.newOnly.v1';
const LENS_KEY = 'mochi.community.lens.v1';
const PAN_SLACK = 0.35; // the map can be dragged this far (share of the view) past its edges
/** Page title and intro: Overview introduces newcomers and regulars; Surprise me is about one person's network. */
const HEADER = {
  overview: {
    title: 'CHI <span class="accent">Speed Dating</span>: newcomers meet regulars',
    lede: `<strong>Newcomers</strong> published their first CHI full paper in 2026 according to 2023 to 2025 programs.
      <strong>Regulars</strong> published a full paper at every CHI from 2023 to 2026.`,
  },
  network: {
    title: 'CHI <span class="accent">Invisible</span> Connections',
    lede: 'Name a person in the middle of the network and add more names into the graph. Explore how people may be connected via CHI works or their citation records.',
  },
};
const OVERVIEW_TITLE_HTML = 'Newcomers <span class="stage-x">&amp;</span> Regulars';

let mounted = null;

export function isCommunityMounted() {
  return Boolean(mounted?.root?.isConnected);
}

export function communityShellHtml() {
  return `<div class="community" id="community">
  <header class="cm-header">
    <div class="section-label">ACM CHI 2023 – 2026</div>
    <h1 id="cmTitle" data-kind="network">${HEADER.network.title}</h1>
    <p class="lede" id="cmLede">${HEADER.network.lede}</p>
    <div class="cm-primary-actions" id="cmPrimaryActions" role="group" aria-label="Community view">
      <button type="button" class="pill primary" id="surpriseBtn" data-act="cm-surprise" aria-pressed="true">Surprise me</button>
      <button type="button" class="pill secondary" id="overviewBtn" data-act="cm-overview" aria-pressed="false">Stats about attendees</button>
    </div>
  </header>

  <div class="layout" id="layout">
    <section class="panel" id="newPanel" aria-labelledby="newHead">
      <div class="panel-head">
        <h2 id="newHead">Newcomers</h2>
        <span class="count" id="newCount">…</span>
        <button type="button" class="cm-close" data-act="cm-close" data-side="new" aria-label="Close newcomers">Close</button>
      </div>
      <div class="panel-sub">First CHI full paper in 2026</div>
      <input class="search" id="newSearch" type="search" placeholder="Search names or titles — any CHI 2023–2026 author" aria-label="Search newcomers or any CHI 2023–2026 author">
      <div class="panel-tools">
        <label class="cm-check"><input type="checkbox" id="firstOnly"> First authors only</label>
        <button class="linkish" id="newCsv" type="button">Download CSV</button>
      </div>
      <ul class="people" id="newList"></ul>
      <div class="list-foot" id="newFoot"></div>
    </section>

    <section class="stage" aria-live="polite">
      <div class="stage-head">
        <h2 id="stageTitle" hidden>${OVERVIEW_TITLE_HTML}</h2>
      </div>
      <div id="cmBack"></div>
      <div class="cm-actions cm-build" id="cmActions" role="group" aria-label="Build your network" hidden>
        <div class="cm-field">
          <label for="cmCentre">Centre person: positioned in the middle of the network</label>
          <div class="cm-type"><input class="search" id="cmCentre" type="search" autocomplete="off" spellcheck="false" placeholder="Type a name you’re interested in" aria-controls="cmCentreList" aria-autocomplete="list"><span class="cm-caret" aria-hidden="true"></span></div>
          <ul class="cm-suggest" id="cmCentreList" aria-label="Matching people" hidden></ul>
        </div>
        <div class="cm-field">
          <label for="cmMore">Add people you know or want to meet</label>
          <div class="cm-more-row">
            <div class="cm-more-input">
              <input class="search" id="cmMore" type="text" autocomplete="off" spellcheck="false" placeholder="Names, separated by commas" aria-describedby="cmPicked" aria-controls="cmMoreList" aria-autocomplete="list">
              <ul class="cm-suggest" id="cmMoreList" aria-label="Matching people" hidden></ul>
            </div>
            <button type="button" class="pill primary" data-act="cm-add-people">Add</button>
          </div>
          <div class="cm-picked" id="cmPicked" aria-live="polite"></div>
        </div>
        <fieldset class="cm-lens" id="cmLens">
          <legend>Who to show</legend>
          <div class="cm-lens-opts">${LENSES.map((l, i) => `<label><input type="radio" name="cm-lens" value="${l.id}"${i ? '' : ' checked'}><span>${l.label}</span></label>`).join('')}</div>
          <p class="cm-help" id="cmLensHelp" aria-live="polite">${LENSES[0].blurb}</p>
        </fieldset>
        <label class="cm-check cm-newonly"><input type="checkbox" id="hideCoauthors" checked> New connections only <span class="cm-help">(skip people the centre person has already written with)</span></label>
        <details class="cm-cite" id="cmCite">
          <summary>Citation network <span class="cm-help">from OpenAlex</span></summary>
          <p class="cm-help">Find CHI 2023–2026 authors who cite the centre person, and those the centre person cites.</p>
          <div class="cm-more-row">
            <input class="search" id="cmOaKey" type="password" autocomplete="off" spellcheck="false" placeholder="OpenAlex API key (optional)" aria-label="OpenAlex API key (optional)" aria-describedby="cmOaHelp">
            <button type="button" class="pill primary" data-act="cm-cite-run">Find</button>
          </div>
          <p class="cm-help" id="cmOaHelp">Without a key, OpenAlex shares a small daily budget with everyone on your network; a free key from <a href="https://openalex.org/settings/api" target="_blank" rel="noopener">openalex.org</a> gives you your own. The key stays on this device and is sent only to OpenAlex. <button type="button" class="linkish" data-act="cm-oa-forget" hidden>Forget the key</button></p>
          <div class="cm-cite-out" id="cmCiteOut" aria-live="polite"></div>
        </details>
      </div>
      <p class="cm-sample-banner" id="cmSampleBanner" hidden>A sample person, picked at random</p>
      <div id="stageBody"><div class="loading">Loading the paper corpus…</div></div>
    </section>

    <section class="panel" id="regPanel" aria-labelledby="regHead">
      <div class="panel-head">
        <h2 id="regHead">Regulars</h2>
        <span class="count" id="regCount">…</span>
        <button type="button" class="cm-close" data-act="cm-close" data-side="reg" aria-label="Close regulars">Close</button>
      </div>
      <div class="panel-sub">A full paper at all four CHIs</div>
      <input class="search" id="regSearch" type="search" placeholder="Search names or titles — any CHI 2023–2026 author" aria-label="Search regulars or any CHI 2023–2026 author">
      <div class="panel-tools">
        <button class="linkish" id="regCsv" type="button">Download CSV</button>
      </div>
      <ul class="people" id="regList"></ul>
      <div class="list-foot" id="regFoot"></div>
    </section>
  </div>

  <div class="cm-scrim" id="cmScrim" hidden data-act="cm-close-scrim"></div>
  <p class="sr-only" id="cmSaveStatus" aria-live="polite" aria-atomic="true"></p>
  <div class="cm-toast" id="cmToast" hidden role="status">
    <p id="cmToastMsg"></p>
    <button type="button" class="pill primary" id="cmUndoBtn" data-act="cm-undo">Undo</button>
  </div>

  <p class="footnote">
    Names come from the paper corpus configured for this installation. Spellings that differ only by accents or
    capitals are merged. When two papers have the same name, they are the same person if their affiliations overlap or
    they share a co-author; otherwise they count as different people, and the list shows their affiliations. Affiliations
    are listed per paper, so a person who moves without a shared co-author may appear twice. Matches come from the words
    in titles and abstracts: they are conversation starters, not endorsements.
    <a href="#/museum">Museum of CHI</a>
  </p>
</div>`;
}

function loadStudioData() {
  if (window.CHI26_STUDIO_DATA && Array.isArray(window.CHI26_STUDIO_DATA.papers)) {
    return Promise.resolve(window.CHI26_STUDIO_DATA);
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = DATA_SRC;
    s.async = true;
    s.onload = () => {
      const D = window.CHI26_STUDIO_DATA;
      if (D && Array.isArray(D.papers)) resolve(D);
      else reject(new Error('CHI26_STUDIO_DATA not available'));
    };
    s.onerror = () => reject(new Error('Could not load the CHI paper corpus (data.js).'));
    document.head.appendChild(s);
  });
}

export function unmountCommunity() {
  document.documentElement.classList.remove('nw-locked');
  if (!mounted) return;
  try { mounted.clearUndoTimer?.(); } catch { /* */ }
  mounted.aborted = true;
  mounted.observer?.disconnect();
  if (mounted.onKey) document.removeEventListener('keydown', mounted.onKey);
  mounted = null;
}

export async function mountCommunity(root) {
  if (mounted?.root === root && mounted.ready) return;
  unmountCommunity();
  const rec = { root, aborted: false, observer: null, onKey: null, ready: false, lastFocus: null };
  mounted = rec;
  const body = root.querySelector('#stageBody');
  try {
    const D = await loadStudioData();
    if (rec.aborted) return;
    body.innerHTML = '<div class="loading">Indexing topics…</div>';
    await new Promise((r) => setTimeout(r, 40));
    if (rec.aborted) return;
    const engine = buildEngine(D, { hideCoauthors: () => Boolean(root.querySelector('#hideCoauthors')?.checked) });
    if (rec.aborted) return;
    wireCommunity(root, engine, rec);
    rec.ready = true;
  } catch (err) {
    if (rec.aborted) return;
    console.error(err);
    body.innerHTML = '<p class="empty-matches">Could not load the CHI paper corpus. Try again when you are online, then it will be cached on this phone.</p>';
  }
}

function wireCommunity(root, engine, rec) {
  const { P, D, NEW, REG, ALL, matchesFor, personSub, paperLine } = engine;
  const state = { selected: null, matches: [], round: 0, theme: null, pool: [], batch: 0, savedKeys: [], dismissedKeys: [], savedIndex: 0, undo: null, trail: [] };
  rec.state = state;
  rec.engine = engine;
  migrateAutoSavedDates();

  const isWide = () => window.matchMedia(`(min-width: ${WIDE}px)`).matches;

  const _newCount = root.querySelector('#newCount'); if (_newCount) _newCount.textContent = fmt(NEW.length);
  const _regCount = root.querySelector('#regCount'); if (_regCount) _regCount.textContent = fmt(REG.length);
  const _newCountBtn = root.querySelector('#newCountBtn'); if (_newCountBtn) _newCountBtn.textContent = fmt(NEW.length);
  const _regCountBtn = root.querySelector('#regCountBtn'); if (_regCountBtn) _regCountBtn.textContent = fmt(REG.length);

  function closeSheets({ restore = true } = {}) {
    root.querySelectorAll('.panel.is-open').forEach((p) => {
      p.classList.remove('is-open');
      p.removeAttribute('role');
      p.removeAttribute('aria-modal');
    });
    const scrim = root.querySelector('#cmScrim');
    if (scrim) scrim.hidden = true;
    root.querySelector('#openNewBtn')?.setAttribute('aria-expanded', 'false');
    root.querySelector('#openRegBtn')?.setAttribute('aria-expanded', 'false');
    if (restore && rec.lastFocus) {
      try { rec.lastFocus.focus(); } catch { /* */ }
    }
    rec.lastFocus = null;
  }

  function openSheet(side) {
    closeSheets({ restore: false });
    const panel = root.querySelector(side === 'new' ? '#newPanel' : '#regPanel');
    const btn = root.querySelector(side === 'new' ? '#openNewBtn' : '#openRegBtn');
    rec.lastFocus = document.activeElement;
    panel.classList.add('is-open');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    root.querySelector('#cmScrim').hidden = false;
    btn?.setAttribute('aria-expanded', 'true');
    const search = panel.querySelector('.search');
    (search || panel.querySelector('.cm-close'))?.focus();
  }

  /** Affiliation line shown only for names shared by more than one person, so you can pick the right one. */
  function affLine(r) {
    if (!r.ambiguous || !r.affils?.length) return '';
    return `<span class="aff">${esc(r.affils.join(' · '))}</span>`;
  }
  const affSpan = (r) => (r.ambiguous && r.affils?.length ? `<span class="aff">${esc(r.affils.join(' · '))}</span>` : '');
  const nameWithAff = (r) => (r.ambiguous && r.affils?.length ? `${r.name} (${r.affils[0]})` : r.name);

  function renderList(side) {
    const isNew = side === 'new';
    const q = root.querySelector(isNew ? '#newSearch' : '#regSearch').value.trim().toLowerCase();
    const firstOnly = isNew && root.querySelector('#firstOnly').checked;
    // No browsable name lists: a person appears only when someone types their name (or a paper title).
    if (q.length < 2) {
      root.querySelector(isNew ? '#newList' : '#regList').innerHTML = '';
      root.querySelector(isNew ? '#newFoot' : '#regFoot').textContent = q
        ? 'Keep typing: at least 2 letters.'
        : `Type a name or a paper title to find ${isNew ? 'a newcomer' : 'a regular'} (or any CHI 2023–2026 author).`;
      return;
    }
    // a query matches every CHI 2023–2026 full-paper author, marked by kind (newcomers or regulars first)
    let rows = searchAuthors(ALL, q, P, { prefer: isNew ? 'first-timer' : 'regular' });
    if (isNew && firstOnly) rows = rows.filter((r) => r.firstIn2026);
    if (state.theme) rows = rows.filter((r) => r.themeCounts.has(state.theme));
    const ul = root.querySelector(isNew ? '#newList' : '#regList');
    const markKinds = true;
    ul.innerHTML = rows.slice(0, LIST_LIMIT).map((r) => {
      const kind = markKinds
        ? `<span class="kind kind-${esc(r.kind)}">${esc(PERSON_KIND_LABEL[r.kind] || 'Returning')}</span>`
        : '';
      // regulars never show a paper count, so the list does not read as a ranking
      const papers = r.kind === 'regular' ? '' : `${r.docs.length} paper${r.docs.length === 1 ? '' : 's'}`;
      const meta = markKinds ? `${kind}${papers}` : (isNew ? (r.firstIn2026 ? '1st author' : '') : '');
      const cur = state.selected === r ? ' aria-current="true"' : '';
      return `<li><button type="button" class="person-btn" data-key="${esc(r.key)}"${cur}>
        <span class="dot" style="background:${themeColor(r.mainTheme)}"></span>
        <span class="nm">${esc(r.name)}</span><span class="meta">${meta}</span>
        ${affLine(r)}
        <span class="sub">${esc(personSub(r))}</span></button></li>`;
    }).join('');
    const foot = root.querySelector(isNew ? '#newFoot' : '#regFoot');
    const extra = !q ? '' : (isNew ? 'including authors who are not first-timers' : 'including authors who are not regulars');
    const filt = [state.theme ? `theme: ${state.theme}` : '', firstOnly ? 'first authors' : '', q ? `“${q}”` : '', extra].filter(Boolean).join(', ');
    foot.textContent = rows.length > LIST_LIMIT
      ? `Showing ${LIST_LIMIT} of ${fmt(rows.length)}${filt ? ' (' + filt + ')' : ''}. Search to narrow.`
      : `${fmt(rows.length)} ${rows.length === 1 ? 'person' : 'people'}${filt ? ' (' + filt + ')' : ''}`;
  }
  function renderLists() { renderList('new'); renderList('reg'); }

  function syncViewToggle() {
    const surpriseOn = Boolean(state.selected);
    // the two search boxes (newcomers, regulars) show only with a person's matches, not in Overview
    const finds = root.querySelector('#cmActions');
    if (finds) finds.hidden = !state.selected;
    const surprise = root.querySelector('#surpriseBtn');
    const overview = root.querySelector('#overviewBtn');
    if (surprise) {
      surprise.hidden = false;
      surprise.classList.toggle('primary', surpriseOn);
      surprise.classList.toggle('secondary', !surpriseOn);
      surprise.setAttribute('aria-pressed', String(surpriseOn));
    }
    if (overview) {
      overview.hidden = false;
      overview.classList.toggle('primary', !surpriseOn);
      overview.classList.toggle('secondary', surpriseOn);
      overview.setAttribute('aria-pressed', String(!surpriseOn));
    }
  }

  function setHeader(kind) {
    const h = HEADER[kind];
    const t = root.querySelector('#cmTitle');
    if (!t || t.dataset.kind === kind) return;
    t.dataset.kind = kind;
    t.innerHTML = h.title;
    root.querySelector('#cmLede').innerHTML = h.lede;
    if (document.body.contains(t)) document.title = `${t.textContent.trim()} · MoCHI`;
  }
  function renderOverview() {
    state.selected = null;
    updateSampleBanner();
    setHeader('overview');
    root.querySelector('#stageTitle').innerHTML = OVERVIEW_TITLE_HTML;
    root.querySelector('#stageTitle').hidden = false;
    renderBack();
    syncViewToggle();
    const themes = D.themes.map((t) => ({
      t,
      n: NEW.filter((r) => r.themeCounts.has(t)).length,
      g: REG.filter((r) => r.themeCounts.has(t)).length,
    })).sort((a, b) => b.n / Math.max(b.g, 1) - a.n / Math.max(a.g, 1));
    const maxN = Math.max(...themes.map((x) => x.n));
    const maxG = Math.max(...themes.map((x) => x.g));
    const top = themes[0];
    root.querySelector('#stageBody').innerHTML = `
      <p class="theme-explain">
        <strong>${esc(top.t)}</strong> is the most crowded with newcomers: ${(top.n / Math.max(top.g, 1)).toFixed(1)} for every regular.
        Tap Surprise me to explore someone's connections.
      </p>
      <div class="theme-legend"><span>Newcomers</span><span>Theme · newcomers per regular</span><span>Regulars</span></div>
      <div class="theme-rows" role="list" aria-label="Themes, by newcomers per regular">
        ${themes.map((x) => `
          <div class="theme-row" role="listitem">
            <span class="bar-wrap-l">${fmt(x.n)}<span class="bar-l" style="width:${(x.n / maxN) * 100}%;background:${themeColor(x.t)}"></span></span>
            <span class="theme-name">${esc(x.t)}<small>${(x.n / Math.max(x.g, 1)).toFixed(1)} : 1</small></span>
            <span class="bar-wrap-r"><span class="bar-r" style="width:${(x.g / maxG) * 100}%;background:${themeColor(x.t)};opacity:.55"></span>${fmt(x.g)}</span>
          </div>`).join('')}
      </div>`;
  }

  const sample = pickSampleNewcomer(engine);

  function isSample(r) {
    return Boolean(sample && r && r.key === sample.key);
  }

  function updateSampleBanner() {
    const el = root.querySelector('#cmSampleBanner');
    if (!el) return;
    el.hidden = !isSample(state.selected);
  }

  function kindLabel(r) {
    if (r.kind === 'first-timer' || r.side === 'new') return 'Newcomer';
    if (r.kind === 'returning') return 'Returning';
    return 'Regular';
  }

  function applyBatch(batch) {
    const total = state.pool.length;
    const maxBatch = Math.max(0, Math.floor((Math.max(total, 1) - 1) / DATE_BATCH));
    state.batch = Math.max(0, Math.min(batch, maxBatch));
    const start = state.batch * DATE_BATCH;
    state.matches = state.pool.slice(start, start + DATE_BATCH);
    if (state.round >= state.matches.length) state.round = 0;
  }

  /** The people the user connected first (in the order they added them), then suggestions like the whole group. */
  function rebuildPool(r) {
    const picked = (state.picked || []).filter((p) => p.key !== r.key);
    const pinned = picked.map((p) => engine.matchOf(r, p));
    // recommender v2 (issue #110): the user's lens, a varied first screen, and a reason with every person
    const lens = state.lens || 'common';
    const recs = recommend(engine, r, { lens, picked, n: 300, hideCoauthors: engine.hideCo() });
    state.pool = filterDismissed([...pinned, ...recs], state.dismissedKeys);
  }

  function announce(msg) {
    const el = root.querySelector('#cmSaveStatus');
    if (!el) return;
    el.textContent = '';
    void el.offsetWidth;
    el.textContent = msg;
  }

  let undoTimer = null;
  rec.clearUndoTimer = () => { clearTimeout(undoTimer); undoTimer = null; };
  function hideUndo() {
    rec.clearUndoTimer();
    const toast = root.querySelector('#cmToast');
    if (toast) toast.hidden = true;
    state.undo = null;
  }
  function showUndo(message, undo) {
    state.undo = undo;
    const toast = root.querySelector('#cmToast');
    const msg = root.querySelector('#cmToastMsg');
    if (msg) msg.textContent = message;
    if (toast) toast.hidden = false;
    announce(`${message} Undo is available.`);
    rec.clearUndoTimer();
    undoTimer = setTimeout(() => hideUndo(), 9000);
  }

  function rebuildMatch(r, other) {
    if (!other) return null;
    const found = state.pool.find((m) => m.other.key === other.key);
    if (found) return found;
    return {
      other,
      score: 0,
      topics: engine.sharedTopics(r, other),
      pair: engine.bestPaperPair(r, other),
      cowrote: r.coauthors.has(other.key),
    };
  }

  function savedMatchesFor(r) {
    return state.savedKeys
      .map((k) => rebuildMatch(r, engine.people.get(k)))
      .filter(Boolean);
  }

  function toggleSave(otherKey) {
    const r = state.selected;
    if (!r || !otherKey) return;
    const on = state.savedKeys.includes(otherKey);
    if (on) {
      state.savedKeys = removeSavedKey(r.key, otherKey);
      announce('Removed from saved');
    } else {
      state.savedKeys = addSavedKeys(r.key, [otherKey]);
      announce('Saved');
    }
    renderNetwork();
    renderDateStack();
  }

  /** The cup on the pair card: plan a coffee with this person (a red dot on their circle on the map). */
  function toggleCoffee(otherKey) {
    const r = state.selected;
    if (!r || !otherKey) return;
    const was = (state.coffeeKeys || []).includes(otherKey);
    state.coffeeKeys = toggleCoffeeKey(r.key, otherKey);
    announce(was ? 'Coffee removed' : 'Coffee planned');
    renderNetwork();
    renderDateStack();
  }

  function deleteMatch(otherKey, from) {
    const r = state.selected;
    if (!r || !otherKey) return;
    const name = engine.people.get(otherKey)?.name || 'this match';
    const wasSaved = state.savedKeys.includes(otherKey);
    if (from === 'saved') {
      state.savedKeys = removeSavedKey(r.key, otherKey);
      if (state.savedIndex > 0 && state.savedIndex >= state.savedKeys.length) state.savedIndex -= 1;
      showUndo('Removed from saved', { type: 'saved', otherKey, wasSaved: true, name });
      renderNetwork();
      renderDateStack();
      return;
    }
    const batch = state.batch;
    const round = state.round;
    state.dismissedKeys = addDismissedKeys(r.key, [otherKey]);
    state.mapKeys = removeMapKey(r.key, otherKey);
    rebuildPool(r);
    applyBatch(batch);
    if (state.round === round && state.round >= state.matches.length) {
      state.round = Math.max(0, state.matches.length - 1);
    }
    showUndo('Match removed', { type: 'list', otherKey, wasSaved, name, batch, round });
    renderDiagram();
    renderLists();
  }

  function undoDelete() {
    const u = state.undo;
    const r = state.selected;
    if (!u || !r) return;
    if (u.type === 'saved' || u.wasSaved) {
      state.savedKeys = addSavedKeys(r.key, [u.otherKey]);
    }
    if (u.type === 'many') {
      for (const k of u.keys) state.dismissedKeys = removeDismissedKey(r.key, k);
      state.mapKeys = resetMapKeys(r.key, u.mapBefore || []);
      rebuildPool(r);
      applyBatch(u.batch ?? state.batch);
      state.round = Math.min(u.round ?? 0, Math.max(0, state.matches.length - 1));
      hideUndo();
      announce('Undone');
      renderDiagram();
      renderLists();
      return;
    }
    if (u.type === 'list') {
      state.dismissedKeys = removeDismissedKey(r.key, u.otherKey);
      state.mapKeys = addMapKeys(r.key, [u.otherKey]).keys;
      rebuildPool(r);
      applyBatch(u.batch ?? state.batch);
      const idx = state.matches.findIndex((m) => m.other.key === u.otherKey);
      if (idx >= 0) state.round = idx;
      hideUndo();
      announce('Undone');
      renderDiagram();
      renderLists();
      return;
    }
    hideUndo();
    announce('Undone');
    renderNetwork();
    renderDateStack();
  }

  function scrollSaved(dir) {
    const scroller = root.querySelector('#savedCarousel');
    if (!scroller) return;
    const cards = [...scroller.querySelectorAll('.date-card')];
    if (!cards.length) return;
    const next = Math.max(0, Math.min(cards.length - 1, state.savedIndex + dir));
    state.savedIndex = next;
    scroller.scrollTo({ left: cards[next].offsetLeft, behavior: 'smooth' });
  }

  function syncSavedCarousel() {
    const scroller = root.querySelector('#savedCarousel');
    if (!scroller) return;
    const cards = [...scroller.querySelectorAll('.date-card')];
    if (!cards.length) return;
    const update = () => {
      const x = scroller.scrollLeft + scroller.clientWidth / 2;
      let i = 0;
      cards.forEach((c, idx) => {
        const mid = c.offsetLeft + c.offsetWidth / 2;
        if (Math.abs(mid - x) < Math.abs((cards[i].offsetLeft + cards[i].offsetWidth / 2) - x)) i = idx;
      });
      state.savedIndex = i;
      const ind = root.querySelector('#savedIndicator');
      if (ind) ind.textContent = `${i + 1} of ${cards.length}`;
      const prev = root.querySelector('#savedPrev');
      const next = root.querySelector('#savedNext');
      if (prev) prev.disabled = i <= 0;
      if (next) next.disabled = i >= cards.length - 1;
    };
    scroller.addEventListener('scroll', update, { passive: true });
    const i = Math.max(0, Math.min(state.savedIndex, cards.length - 1));
    state.savedIndex = i;
    scroller.scrollLeft = cards[i].offsetLeft;
    update();
  }

  function select(r, { scroll = true, keepTrail = false, matchKey = '', picked = null } = {}) {
    if (!r) return;
    if (!keepTrail) state.trail = [];
    // the people connected to this centre before (on this device) come back with it
    state.picked = picked || getConnectedKeys(r.key).map((k) => engine.people.get(k)).filter(Boolean);
    state.selected = r;
    state.savedKeys = getSavedKeys(r.key);
    state.coffeeKeys = getCoffeeKeys(r.key);
    state.dismissedKeys = getDismissedKeys(r.key);
    state.savedIndex = 0;
    state.mapKeys = getMapKeys(r.key);
    state.rebuilt = new Map();
    state.nwBox = null;
    state.extraKeys = getAddedKeys(r.key);
    rebuildPool(r);
    tidyMap(r);
    const idx = matchKey ? state.pool.findIndex((m) => m.other.key === matchKey) : -1;
    state.round = idx >= 0 ? idx % DATE_BATCH : 0;
    applyBatch(idx >= 0 ? Math.floor(idx / DATE_BATCH) : 0);
    renderDiagram();
    renderLists();
    renderBuildFields();
    renderCitations();
    updateSampleBanner();
    if (!isWide()) closeSheets();
    if (scroll) scrollIntoContainer(root.querySelector('.stage'), { behavior: 'smooth', block: 'start' });
  }

  /** The person whose matches we jumped from, so "See their matches" can be undone. */
  function previousPerson() {
    const prev = state.trail[state.trail.length - 1];
    return prev ? engine.people.get(prev.key) : null;
  }

  function renderBack() {
    const slot = root.querySelector('#cmBack');
    if (!slot) return;
    const person = state.selected ? previousPerson() : null;
    slot.innerHTML = person
      ? `<button class="pill" type="button" id="backPerson">← Back to ${esc(person.name)}’s matches</button>`
      : '';
  }

  /** Open the other person's matches, and remember this card so Back returns here. */
  function seeTheirMatches() {
    const current = state.matches[state.round];
    const from = state.selected;
    if (!current?.other || !from || current.other.key === from.key) return;
    state.trail = [...state.trail, { key: from.key, matchKey: current.other.key }].slice(-8);
    select(current.other, { keepTrail: true });
    announce(`${current.other.name}’s matches`);
    root.querySelector('#backPerson')?.focus();
  }

  function backToPrevious() {
    const prev = state.trail[state.trail.length - 1];
    const person = previousPerson();
    if (!prev || !person) return;
    state.trail = state.trail.slice(0, -1);
    select(person, { keepTrail: true, matchKey: prev.matchKey, scroll: false });
    pinPair();
    announce(`Back to ${person.name}’s matches`);
  }

  function renderDiagram() {
    const r = state.selected;
    setHeader('network');
    root.querySelector('#stageTitle').hidden = true; // the page title says what this view is
    syncViewToggle();
    const body = root.querySelector('#stageBody');
    // the map starts with the first MAP_START (15) recommendations; after that the person on the card joins it, one at a time
    const before = (state.mapKeys || []).length;
    const joining = before
      ? [state.matches[state.round]?.other.key].filter(Boolean)
      : state.pool.slice(0, MAP_START).map((m) => m.other.key);
    const { keys, added } = addMapKeys(r.key, joining);
    state.mapKeys = keys;
    renderBack();
    if (!state.matches.length && !graphMatches().length) {
      body.innerHTML = `<div class="node self"><div class="nm">${esc(r.name)}</div>${affSpan(r)}</div>
        <p class="empty-matches">No similar work found${engine.hideCo() ? ' outside people this person already co-wrote with' : ''}.</p>`;
      return;
    }
    body.innerHTML = `
      <div class="nw-host" id="nwHost"></div>
      <div class="batch-bar" id="batchBar"></div>
      <div id="dateStack"></div>`;
    renderNetwork({ fresh: added, note: before ? added.length : 0 });
    renderDateStack();
  }

  /** Everyone on this person's map, in the order they joined, plus saved matches; dismissed ones are left out. */
  /** People who stay on the map even when co-authors are hidden: saved, coffee, connected or added by the user. */
  function keptKeys() {
    return new Set([...(state.savedKeys || []), ...(state.coffeeKeys || []), ...(state.picked || []).map((p) => p.key), ...(state.extraKeys || [])]);
  }
  /** With "New connections only", drop the centre's co-authors from a stored map and top it up with new people. */
  function tidyMap(r) {
    if (!engine.hideCo() || !(state.mapKeys || []).length) return;
    const keep = keptKeys();
    const kept = state.mapKeys.filter((k) => !r.coauthors.has(k) || keep.has(k));
    if (kept.length === state.mapKeys.length) return;
    for (const m of state.pool) {
      if (kept.length >= Math.max(MAP_START, state.mapKeys.length)) break; // replace each co-author with a new person
      if (!kept.includes(m.other.key)) kept.push(m.other.key);
    }
    state.mapKeys = resetMapKeys(r.key, kept);
  }
  function graphMatches() {
    const r = state.selected;
    if (!r) return [];
    const dismissed = new Set(state.dismissedKeys || []);
    const keys = [...(state.mapKeys || [])];
    for (const k of state.savedKeys || []) if (!keys.includes(k)) keys.push(k);
    if (!state.rebuilt) state.rebuilt = new Map();
    const keep = keptKeys();
    return keys.filter((k) => !dismissed.has(k) && !(engine.hideCo() && r.coauthors.has(k) && !keep.has(k))).map((k) => {
      const inPool = state.pool.find((m) => m.other.key === k);
      if (inPool) return inPool;
      if (!state.rebuilt.has(k)) state.rebuilt.set(k, rebuildMatch(r, engine.people.get(k)));
      return state.rebuilt.get(k);
    }).filter(Boolean);
  }

  /** One card at a time: Next / Previous walk the whole list, crossing into the next or previous five. */
  function stepDate(dir) {
    const idx = state.batch * DATE_BATCH + state.round + dir;
    if (idx < 0 || idx >= state.pool.length) return;
    const key = state.pool[idx].other.key;
    if (!(state.mapKeys || []).includes(key)) {
      // someone new: they join the map (renderDiagram adds the person on the card)
      applyBatch(Math.floor(idx / DATE_BATCH));
      state.round = idx % DATE_BATCH;
      renderDiagram();
      renderLists();
    } else goToKey(key);
    // keep the view pinned on the Previous / Next bar, so the buttons stay under the thumb for the next tap
    pinPair();
    root.querySelector(dir > 0 ? '#nextDate' : '#prevDate')?.focus({ preventScroll: true });
  }

  /** Scroll the Previous / Next bar to the top, with the pair card right under it. */
  function pinPair() {
    const head = root.querySelector('#batchBar');
    const box = head?.closest('main') || document.getElementById('main');
    if (!head || !box) return;
    box.scrollTo({ top: box.scrollTop + head.getBoundingClientRect().top - box.getBoundingClientRect().top - 10, behavior: 'auto' });
  }

  /** Remove every existing collaborator from this person's matches and map, with Undo. */
  function removeCollaborators() {
    const r = state.selected;
    if (!r) return;
    const keys = state.pool.filter((m) => m.cowrote).map((m) => m.other.key);
    if (!keys.length) return;
    const batch = state.batch;
    const round = state.round;
    const mapBefore = [...(state.mapKeys || [])];
    state.dismissedKeys = addDismissedKeys(r.key, keys);
    for (const k of keys) state.mapKeys = removeMapKey(r.key, k);
    rebuildPool(r);
    applyBatch(batch);
    if (state.round >= state.matches.length) state.round = Math.max(0, state.matches.length - 1);
    showUndo(`Removed ${keys.length} existing ${keys.length === 1 ? 'collaborator' : 'collaborators'}`, { type: 'many', keys, batch, round, mapBefore });
    renderDiagram();
    renderLists();
  }

  /** Open someone's date from the map: their batch if they are in the list, else their saved card. */
  function goToKey(key) {
    const mi = state.matches.findIndex((m) => m.other.key === key);
    if (mi >= 0) { goRound(mi); return; }
    const idx = state.pool.findIndex((m) => m.other.key === key);
    if (idx >= 0) {
      applyBatch(Math.floor(idx / DATE_BATCH));
      state.round = idx % DATE_BATCH;
      renderDiagram();
      renderLists();
      scrollIntoContainer(root.querySelector('#dateCard'), { block: 'nearest' });
      return;
    }
    const si = state.savedKeys.indexOf(key);
    if (si >= 0) {
      state.savedIndex = si;
      renderDateStack();
      scrollIntoContainer(root.querySelector('#savedDates'), { block: 'nearest' });
    }
  }

  /**
   * The "Recommended Pairs" map (issues #85, #90): everyone shown for this person so far, grouped by topic. Keeps the zoom,
   * the People/Papers tab and full screen across redraws; `fresh` people pulse once as they join.
   */
  function renderNetwork({ fresh = [], note = 0 } = {}) {
    const host = root.querySelector('#nwHost');
    const r = state.selected;
    if (!host || !r) return;
    const isNew = true; // every card is (centre, other), so the other person's paper is pair.j
    const graph = graphMatches();
    state.topics = groupTopics(graph);
    const net = layoutNetwork(buildNetwork(graph, state.topics, {
      savedKeys: state.savedKeys, coffeeKeys: state.coffeeKeys || [], pickedKeys: (state.picked || []).map((x) => x.key), currentKey: state.matches[state.round]?.other.key || '', newKeys: fresh, isNew,
      paperTitle: (i) => P[i]?.title || '', meName: r.name,
      wroteTogether: (a, b) => Boolean(engine.people.get(a)?.coauthors.has(b)),
      citeKeys: citeKeysFor(r),
      citeLinked: citeLinkedFor(r, graph),
      pathVia: pathViaFor(r, state.matches[state.round]?.other.key),
    }));
    state.lastNet = net; // what Save map exports
    // keep keyboard focus on the same control across the redraw
    const a = document.activeElement;
    const focusSel = a && host.contains(a)
      ? (a.matches('.nw-person, .nw-paper, .nw-hub') ? `.${[...a.classList].find((c) => /^nw-(person|paper|hub)$/.test(c))}[data-${a.matches('.nw-hub') ? 'ti' : 'key'}="${CSS.escape(a.matches('.nw-hub') ? a.dataset.ti : a.dataset.key)}"]`
        : a.dataset.nwZoom ? `[data-nw-zoom="${a.dataset.nwZoom}"]` : a.dataset.nwShow ? `[data-nw-show="${a.dataset.nwShow}"]`
        : a.hasAttribute('data-nw-expand') ? '[data-nw-expand]' : a.hasAttribute('data-nw-fit') ? '[data-nw-fit]' : '')
      : '';
    host.innerHTML = networkPanelHtml(net, { meName: r.name, isNew, show: ['coffee', 'saved'].includes(state.nwShow) ? state.nwShow : 'all', expanded: Boolean(state.nwExpanded), added: note, collaborators: state.pool.filter((m) => m.cowrote).length });
    if (focusSel) host.querySelector(focusSel)?.focus({ preventScroll: true });
    const svg = host.querySelector('#nwSvg');
    if (svg && state.nwBox) {
      // the map may have grown or shrunk: keep the zoom, inside the new map
      const base = baseBox(svg);
      if (state.nwBox.w >= base.w || state.nwBox.h >= base.h) state.nwBox = null;
      else { state.nwBox = clampBox(state.nwBox, base, PAN_SLACK); svg.setAttribute('viewBox', `${state.nwBox.x} ${state.nwBox.y} ${state.nwBox.w} ${state.nwBox.h}`); }
    }
    wireNetworkGestures(svg);
    highlight(state.round);
  }

  /**
   * Save the map for the user study (#119), one file per tap: an image (PNG), a spreadsheet (CSV) or the data (JSON).
   * Phones save only one file per action (a share sheet's "Save Image" drops the rest, and a second download is
   * blocked), so the user picks each file from a small menu. Nothing is sent anywhere.
   */
  function exportMenu(open) {
    const btn = root.querySelector('[data-nw-export]'); const menu = root.querySelector('#nwExportMenu');
    if (!btn || !menu) return;
    const on = open ?? menu.hidden;
    menu.hidden = !on; btn.setAttribute('aria-expanded', String(on));
    if (on) menu.querySelector('[data-nw-save]')?.focus({ preventScroll: true });
  }
  async function exportMap(kind) {
    const r = state.selected; const net = state.lastNet; const svg = root.querySelector('#nwSvg');
    if (!r || !net || !svg) return;
    const items = [...root.querySelectorAll('[data-nw-save]')];
    items.forEach((b) => { b.disabled = true; });
    try {
      const now = new Date();
      const lens = LENSES.find((l) => l.id === (state.lens || 'common')) || LENSES[0];
      const base = exportFileBase(r.name, lens.id, now);
      const data = mapExportData({
        centre: r, net, matches: graphMatches(), lens: lens.id, lensLabel: lens.label, newOnly: engine.hideCo(),
        picked: state.picked || [], edition: typeof D.conference === 'string' ? D.conference : '', show: state.nwShow || 'all', now,
      });
      let file;
      if (kind === 'png') {
        const png = await mapPngBlob(svg, {
          title: `${r.name}: ${net.people.length} people, ${net.hubs.length} topics`,
          subtitle: `MoCHI · ${lens.label} · ${now.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`,
        });
        if (!png) { announce('Could not make the image.'); return; }
        file = new File([png], `${base}.png`, { type: 'image/png' });
      } else if (kind === 'csv') file = new File([mapCsv(data)], `${base}.csv`, { type: 'text/csv' });
      else file = new File([JSON.stringify(data, null, 2)], `${base}.json`, { type: 'application/json' });
      const how = await saveMapFiles([file]);
      if (how !== 'cancelled') announce(`Saved the map as ${{ png: 'an image', csv: 'a spreadsheet (CSV)', json: 'a data file (JSON)' }[kind]}.`);
      exportMenu(false);
    } catch (err) {
      console.error(err);
      announce('Could not save the map.');
    } finally { items.forEach((b) => { b.disabled = false; }); }
  }

  function baseBox(svg) {
    const [x, y, w, h] = svg.dataset.base.split(' ').map(Number);
    return { x, y, w, h };
  }
  function currentBox(svg) {
    const [x, y, w, h] = svg.getAttribute('viewBox').split(' ').map(Number);
    return { x, y, w, h };
  }
  function setBox(svg, box) {
    state.nwBox = box;
    svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
    svg.classList.toggle('is-zoomed', box.w < baseBox(svg).w - 0.5);
  }
  function zoomMap(factor, center = null) {
    const svg = root.querySelector('#nwSvg');
    if (svg) setBox(svg, zoomBox(currentBox(svg), baseBox(svg), factor, center));
  }
  function fitMap() {
    const svg = root.querySelector('#nwSvg');
    if (!svg) return;
    state.nwBox = null;
    setBox(svg, baseBox(svg));
    state.nwBox = null;
  }
  /** Full screen map: the canvas covers the page; Esc or the close button returns. */
  function setExpanded(on) {
    state.nwExpanded = on;
    document.documentElement.classList.toggle('nw-locked', on);
    renderNetwork();
    root.querySelector('[data-nw-expand]')?.focus({ preventScroll: true });
  }

  /** Drag to pan when zoomed in; two fingers pinch to zoom. Taps still reach the nodes. */
  function wireNetworkGestures(svg) {
    if (!svg) return;
    svg.classList.toggle('is-zoomed', Boolean(state.nwBox) && state.nwBox.w < baseBox(svg).w - 0.5);
    const pts = new Map();
    let start = null;
    const toSvg = (e) => {
      const r = svg.getBoundingClientRect();
      const box = currentBox(svg);
      return { x: box.x + ((e.clientX - r.left) / r.width) * box.w, y: box.y + ((e.clientY - r.top) / r.height) * box.h };
    };
    // trackpad pinch (ctrl+wheel) anywhere; plain wheel too when the map is full screen
    svg.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !state.nwExpanded) return;
      e.preventDefault();
      setBox(svg, zoomBox(currentBox(svg), baseBox(svg), Math.exp(-e.deltaY * 0.01), toSvg(e)));
    }, { passive: false });
    svg.addEventListener('pointerdown', (e) => {
      // a new first finger (or mouse press) starts a new gesture: forget any pointer whose up we never saw
      if (e.isPrimary) pts.clear();
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      start = { box: currentBox(svg), pts: new Map(pts), moved: false };
    });
    svg.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId) || !start) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const r = svg.getBoundingClientRect();
      const base = baseBox(svg);
      if (pts.size === 2 && start.pts.size === 2) {
        const [a0, b0] = [...start.pts.values()];
        const [a1, b1] = [...pts.values()];
        const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y) || 1;
        const d1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
        const mid = toSvg({ clientX: (a1.x + b1.x) / 2, clientY: (a1.y + b1.y) / 2 });
        start.moved = true;
        setBox(svg, zoomBox(start.box, base, d1 / d0, mid));
        return;
      }
      const p0 = start.pts.get(e.pointerId);
      if (!p0) return;
      const dx = ((e.clientX - p0.x) / r.width) * start.box.w;
      const dy = ((e.clientY - p0.y) / r.height) * start.box.h;
      if (Math.abs(dx) + Math.abs(dy) > 2) start.moved = true;
      if (start.moved) {
        try { svg.setPointerCapture(e.pointerId); } catch { /* */ }
        setBox(svg, clampBox({ ...start.box, x: start.box.x - dx, y: start.box.y - dy }, base, PAN_SLACK));
      }
    });
    const end = (e) => {
      pts.delete(e.pointerId);
      if (!pts.size && start?.moved) {
        // a drag is not a tap: swallow the click that follows
        svg.addEventListener('click', (ev) => { ev.stopPropagation(); ev.preventDefault(); }, { capture: true, once: true });
        setTimeout(() => { start = null; }, 0);
      } else if (!pts.size) start = null;
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  }

  function layoutDiagram() {
    // the network is an SVG that scales with its box: nothing to measure on resize
  }

  function highlight(mi, topicTi = null) {
    const svg = root.querySelector('#nwSvg');
    if (!svg) return;
    const m = state.matches[mi];
    const ti = topicTi != null ? topicTi : (m ? (state.topics || []).indexOf(m.topicKey) : -1);
    // fade the other topics only while a topic is pointed at; the date card's topic is just drawn stronger
    svg.classList.toggle('is-focused', topicTi != null && ti >= 0);
    svg.querySelectorAll('[data-ti]').forEach((el) => el.classList.toggle('hot', el.dataset.ti === String(ti)));
  }

  // Conversation starters: question sets are built once per pair; ↻ moves a layer to its next set.
  const poolCache = new Map();
  const datePools = (nw, rg) => {
    const k = `${nw.key}|${rg.key}`;
    if (!poolCache.has(k)) poolCache.set(k, buildDatePools(engine, nw, rg));
    return poolCache.get(k);
  };
  state.qRounds = new Map();
  const roundsFor = (pools) => {
    if (!state.qRounds.has(pools.key)) state.qRounds.set(pools.key, { all: 0 });
    return state.qRounds.get(pools.key);
  };
  function refreshStarters(fromBtn) {
    const card = fromBtn?.closest('.date-card') || root.querySelector('#dateCard');
    const r = state.selected;
    if (!r) return;
    const key = card?.dataset.otherKey;
    const m = (key && (state.matches.find((x) => x.other.key === key) || savedMatchesFor(r).find((x) => x.other.key === key)))
      || state.matches[state.round];
    if (!m) return;
    const otherIsSenior = m.other.kind === 'regular' || (r.kind !== 'regular' && m.other.docs.length > r.docs.length);
    const pools = otherIsSenior ? datePools(r, m.other) : datePools(m.other, r);
    const rounds = roundsFor(pools);
    rounds.all = (rounds.all || 0) + 1;
    const scope = card || root;
    const ul = scope.querySelector('[data-qs-for="all"]');
    if (ul) ul.innerHTML = simpleListHtml(pools, rounds.all);
    const status = scope.querySelector('#cmStartersStatus, [data-starters-status]');
    if (status) status.textContent = 'New questions.';
  }
  root.querySelector('#layout').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act="cm-refresh"], [data-act="cm-refresh-all"]');
    if (!b) return;
    refreshStarters(b);
  });

  const cupSvg = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M5 8h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v2M11 3v2"/></svg>`;
  // ✕ for remove: the old filled bin read like a tag
  const trashSvg = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
  const saveSvg = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M7 3h10v18l-5-4-5 4z"/></svg>`;

  /** The other person's CHI 2023–2026 co-authors, most shared papers first. Pure apart from engine lookups. */
  function topCoauthors(p, n = 5) {
    const mine = new Set(p.docs);
    const r = state.selected;
    return [...p.coauthors].filter((k) => k !== r?.key).map((k) => engine.people.get(k)).filter(Boolean)
      .map((c) => ({ c, n: c.docs.filter((d) => mine.has(d)).length }))
      .sort((a, b) => b.n - a.n || a.c.name.localeCompare(b.c.name)).slice(0, n);
  }
  function worksWithHtml(other) {
    const list = topCoauthors(other);
    if (!list.length) return '';
    const onMap = new Set(graphMatches().map((m) => m.other.key));
    const more = other.coauthors.size - list.length - (other.coauthors.has(state.selected?.key) ? 1 : 0);
    return `<div class="works-with"><span class="ww-lbl">${esc(other.name.split(' ')[0])} works with</span>
      ${list.map(({ c, n }) => onMap.has(c.key)
        ? `<button type="button" class="ww-chip is-on" data-nw-date="${esc(c.key)}" aria-label="${esc(c.name)}, on the map: open their pair card (${n} ${n === 1 ? 'paper' : 'papers'} together)">${esc(c.name)} <small>${n}</small></button>`
        : `<button type="button" class="ww-chip" data-act="cm-map-add" data-key="${esc(c.key)}" aria-label="Add ${esc(c.name)} to the map (${n} ${n === 1 ? 'paper' : 'papers'} together)">+ ${esc(c.name)} <small>${n}</small></button>`).join('')}
      ${more > 0 ? `<span class="ww-more">and ${more} more</span>` : ''}</div>`;
  }
  // ---- Citation network (OpenAlex) ----
  let citeRun = 0;
  /** People in the centre's citation network (either direction), for the map marker. */
  function citeKeysFor(r) {
    const c = r && getCitations(r.key);
    return c ? [...c.citedBy, ...c.cites].map(([k]) => k) : [];
  }
  /** Citation links between people on the map, from the lookups done for anyone other than the centre. */
  function citeLinkedFor(r, graph) {
    const on = new Set(graph.map((m) => m.other.key));
    const pairs = new Set();
    for (const k of on) {
      const c = getCitations(k);
      if (!c) continue;
      for (const [o] of [...c.citedBy, ...c.cites]) if (on.has(o) && o !== k) pairs.add(k < o ? `${k}|${o}` : `${o}|${k}`);
    }
    return (a, b) => pairs.has(a < b ? `${a}|${b}` : `${b}|${a}`);
  }
  /** The go-betweens of a 2-hop pair (centre and `key`), most linked first; [] otherwise. */
  function hopsFor(r, key) {
    const mine = r && key && getCitations(r.key);
    return mine ? citationHops(r.key, mine, key, getCitations(key)) : null;
  }
  function pathViaFor(r, key) {
    const h = hopsFor(r, key);
    return h && h.hops === 2 ? h.via.filter((v) => engine.people.get(v.key)).map((v) => ({ key: v.key, name: engine.people.get(v.key).name })) : [];
  }
  function citeListHtml(title, rows, r) {
    const hide = engine.hideCo();
    const shown = rows.filter(([k]) => engine.people.get(k) && !(hide && r.coauthors.has(k)));
    const skipped = rows.length - shown.length;
    if (!shown.length) return `<div class="cite-group"><h4>${title}</h4><p class="cm-help">No CHI 2023–2026 authors found${skipped ? ' outside co-authors' : ''}.</p></div>`;
    const onMap = new Set(graphMatches().map((m) => m.other.key));
    const top = shown.slice(0, 12);
    const addable = shown.filter(([k]) => !onMap.has(k)).slice(0, 10).map(([k]) => k);
    return `<div class="cite-group"><h4>${title} <span class="cm-help">${shown.length} ${shown.length === 1 ? 'person' : 'people'}${skipped ? ` · ${skipped} co-author${skipped === 1 ? '' : 's'} hidden` : ''}</span></h4>
      <div class="works-with">${top.map(([k, n]) => {
        const p = engine.people.get(k);
        return onMap.has(k)
          ? `<button type="button" class="ww-chip is-on" data-nw-date="${esc(k)}" aria-label="${esc(p.name)}, on the map: open their pair card (${n} ${n === 1 ? 'citation' : 'citations'})">${esc(p.name)} <small>${n}</small></button>`
          : `<button type="button" class="ww-chip" data-act="cm-map-add" data-key="${esc(k)}" aria-label="Add ${esc(p.name)} to the map (${n} ${n === 1 ? 'citation' : 'citations'})">+ ${esc(p.name)} <small>${n}</small></button>`;
      }).join('')}${shown.length > top.length ? `<span class="ww-more">and ${shown.length - top.length} more</span>` : ''}</div>
      ${addable.length > 1 ? `<button type="button" class="linkish" data-act="cm-cite-addall" data-keys="${esc(addable.join('|'))}">Add ${addable.length} to the map</button>` : ''}</div>`;
  }
  function renderCitations(status = '') {
    const out = root.querySelector('#cmCiteOut');
    const r = state.selected;
    const keyIn = root.querySelector('#cmOaKey');
    if (keyIn && !keyIn.value) keyIn.value = getOpenAlexKey();
    const forget = root.querySelector('[data-act="cm-oa-forget"]');
    if (forget) forget.hidden = !getOpenAlexKey();
    if (!out || !r) return;
    const c = getCitations(r.key);
    const first = esc(r.name.split(' ')[0]);
    if (status) { out.innerHTML = `<p class="cite-status">${esc(status)}</p>`; return; }
    if (!c) { out.innerHTML = ''; return; }
    out.innerHTML = `<p class="cm-help">OpenAlex: ${c.works} works by ${esc(r.name)}, checked ${esc(new Date(c.at).toLocaleDateString())}. Names are matched by spelling, so a common name may be someone else. Numbers are papers.</p>
      ${citeListHtml(`Cite ${first}`, c.citedBy, r)}
      ${citeListHtml(`${first} cites`, c.cites, r)}`;
  }
  async function runCitations() {
    const r = state.selected;
    if (!r) return;
    const keyIn = root.querySelector('#cmOaKey');
    const key = (keyIn?.value || '').trim();
    setOpenAlexKey(key);
    const run = ++citeRun;
    const btn = root.querySelector('[data-act="cm-cite-run"]');
    if (btn) btn.disabled = true;
    try {
      const res = await citationNetwork(r, {
        titles: r.docs.map((i) => P[i].title), people: ALL, key,
        onProgress: (m) => { if (run === citeRun && state.selected === r) renderCitations(m); },
      });
      setCitations(r.key, { at: Date.now(), works: res.works, authorIds: res.authorIds, citedBy: res.citedBy.slice(0, 200), cites: res.cites.slice(0, 200) });
      if (run !== citeRun || state.selected !== r) return;
      renderCitations();
      renderNetwork();
      renderDateStack();
      announce(`Citation network for ${r.name}: ${res.citedBy.length} cite them, they cite ${res.cites.length}.`);
    } catch (err) {
      if (run === citeRun && state.selected === r) renderCitations(err.message || 'OpenAlex could not be reached.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  /** "How far apart in citations": shown on the pair card once the centre's citation network has been looked up. */
  const hopsBusy = new Set();
  function hopsHtml(other) {
    const r = state.selected;
    const mine = r && getCitations(r.key);
    if (!mine || !other) return '';
    const theirs = getCitations(other.key);
    const h = citationHops(r.key, mine, other.key, theirs);
    const me = esc(r.name.split(' ')[0]); const them = esc(other.name.split(' ')[0]);
    const name = (k) => esc(engine.people.get(k)?.name || '');
    let text;
    if (!h) {
      const busy = hopsBusy.has(other.key);
      return `<p class="cite-hops"><span class="hop-badge is-unknown" aria-hidden="true">?</span>
        <span>Citation hops between ${me} and ${them}: not checked yet.</span>
        <button type="button" class="linkish" data-act="cm-hops" data-key="${esc(other.key)}"${busy ? ' disabled' : ''}>${busy ? 'Checking OpenAlex…' : 'Check on OpenAlex'}</button></p>`;
    }
    if (h.hops === 1) {
      const parts = [];
      if (h.direct.theyCite) parts.push(`${them} cites ${me} (${h.direct.theyCite} ${h.direct.theyCite === 1 ? 'paper' : 'papers'})`);
      if (h.direct.centreCites) parts.push(`${me} cites ${them} (${h.direct.centreCites} ${h.direct.centreCites === 1 ? 'paper' : 'papers'})`);
      text = `<b>1 hop</b>: ${parts.join('; ')}.`;
    } else if (h.hops === 2) {
      const shown = h.via.filter((v) => engine.people.get(v.key));
      const names = shown.slice(0, 3).map((v) => `<b>${name(v.key)}</b>`);
      const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || 'someone';
      text = `<b>2 hops</b>: ${list}${shown.length > 3 ? ` (and ${shown.length - 3} more)` : ''} ${shown.length === 1 ? 'is' : 'are'} linked by citation to both ${me} and ${them}. On the map, ${shown.length === 1 ? 'that go-between sits' : 'the go-betweens sit'} on the line from ${me} to ${them}.`;
    } else {
      text = '<b>More than 2 hops</b>: no direct citation and no shared CHI author in their citations.';
    }
    return `<p class="cite-hops"><span class="hop-badge hop-${h.hops}" aria-hidden="true">${h.hops === 3 ? '3+' : h.hops}</span><span>${text}</span></p>`;
  }
  async function checkHops(key) {
    const r = state.selected;
    const other = engine.people.get(key);
    if (!r || !other || hopsBusy.has(key)) return;
    hopsBusy.add(key);
    renderDateStack();
    try {
      const res = await citationNetwork(other, { titles: other.docs.map((i) => P[i].title), people: ALL, key: (root.querySelector('#cmOaKey')?.value || getOpenAlexKey()).trim() });
      setCitations(other.key, { at: Date.now(), works: res.works, authorIds: res.authorIds, citedBy: res.citedBy.slice(0, 200), cites: res.cites.slice(0, 200) });
      const h = citationHops(r.key, getCitations(r.key), key, getCitations(key));
      announce(h ? `${other.name} is ${h.hops === 3 ? 'more than 2 hops' : `${h.hops} ${h.hops === 1 ? 'hop' : 'hops'}`} from ${r.name}.` : '');
      if (state.selected === r) renderNetwork(); // draws the go-betweens on this pair's path
    } catch (err) {
      announce(err.message || 'OpenAlex could not be reached.');
    } finally {
      hopsBusy.delete(key);
      if (state.selected === r) renderDateStack();
    }
  }

  function addManyToMap(keys) {
    const r = state.selected;
    if (!r || !keys.length) return;
    for (const k of keys) {
      if (state.dismissedKeys.includes(k)) state.dismissedKeys = removeDismissedKey(r.key, k);
      state.extraKeys = addAddedKey(r.key, k);
    }
    state.mapKeys = addMapKeys(r.key, keys).keys;
    renderNetwork({ fresh: keys, note: keys.length });
    renderDateStack();
    renderCitations();
    announce(`${keys.length} people added to the map.`);
  }

  /** Put one person on the map (from "works with"), keeping the map as it is. */
  function addToMap(key) {
    const r = state.selected;
    const p = engine.people.get(key);
    if (!r || !p) return;
    if (state.dismissedKeys.includes(key)) state.dismissedKeys = removeDismissedKey(r.key, key);
    state.extraKeys = addAddedKey(r.key, key);
    state.mapKeys = addMapKeys(r.key, [key]).keys;
    renderNetwork({ fresh: [key], note: 1 });
    renderDateStack();
    renderCitations();
    announce(`${p.name} is on the map.`);
  }

  /** Why this person, beyond the shared topic: a different method, the people they study, another research area. */
  function reasonsHtml(m) {
    const extra = (m.reasons || []).filter((x) => x.kind !== 'common');
    if (!extra.length) return '';
    const label = { method: 'Different angle', population: 'Studies', bridge: 'Another area' };
    return `<ul class="cm-why" aria-label="Why this suggestion">${extra.map((x) => `<li class="cm-why-${x.kind}"><b>${label[x.kind]}</b> ${esc(x.kind === 'population' ? x.theirs : x.kind === 'bridge' ? x.to : x.text)}</li>`).join('')}</ul>`;
  }
  function dateCardHtml(m, { saved = false, current = false, batchIndex = 0, slot = 0, from = 'list' } = {}) {
    const r = state.selected;
    // the pair is always (centre, other): pair.i is the centre's paper, pair.j the other person's
    const pa = P[m.pair.i], pb = P[m.pair.j];
    const topics = m.topics.length ? m.topics : ['related work'];
    const topicText = topicPhraseHtml(topics, esc);
    const meName = nameWithAff(r);
    const otherName = nameWithAff(m.other);
    // conversation starters keep their asker roles: the newer author asks the more established one
    const otherIsSenior = m.other.kind === 'regular' || (r.kind !== 'regular' && m.other.docs.length > r.docs.length);
    const pools = otherIsSenior ? datePools(r, m.other) : datePools(m.other, r);
    const qRounds = roundsFor(pools);
    const paperBox = (who, p) => `
      <div class="paper">
        <div class="who">${esc(who)}</div>
        <div class="t">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a>` : esc(p.title)}</div>
        <div class="m">${esc(paperLine(P.indexOf(p)))}${p.award ? ' · ' + esc(p.award) : ''}</div>
      </div>`;
    const rank = batchIndex * DATE_BATCH + slot + 1;
    const total = state.pool.length;
    const inPool = state.pool.some((x) => x.other.key === m.other.key);
    // the list stops at 1,000 matches: say so instead of a round number that looks exact
    const position = inPool ? `${fmt(rank)} of ${fmt(total)}${total >= 1000 ? '+' : ''}` : '';
    const roundLabel = from === 'saved' ? `Saved${position ? ` · ${position}` : ''}` : '';
    const idAttr = current ? ' id="dateCard"' : '';
    const savedClass = saved ? ' is-saved' : '';
    const currentAttr = current ? ' data-current="true"' : '';
    const saveLabel = saved ? 'Saved' : 'Save';
    const tag = `<button type="button" title="${saveLabel}" class="card-act save-tag${saved ? ' is-on' : ''}" data-act="cm-toggle-save" data-other-key="${esc(m.other.key)}" aria-pressed="${saved ? 'true' : 'false'}">${saveSvg}<span class="sr-only">${saveLabel} ${esc(m.other.name)}</span></button>`;
    const coffee = (state.coffeeKeys || []).includes(m.other.key);
    const cup = `<button type="button" title="Coffee" class="card-act cm-coffee${coffee ? ' is-on' : ''}" data-act="cm-toggle-coffee" data-other-key="${esc(m.other.key)}" aria-pressed="${coffee}">${cupSvg}<span class="sr-only">Coffee with ${esc(m.other.name)}</span></button>`;
    const del = `<button type="button" class="card-act cm-delete" title="Remove" data-act="cm-delete-match" data-other-key="${esc(m.other.key)}" data-from="${esc(from)}">${trashSvg}<span class="sr-only">Remove ${esc(m.other.name)}</span></button>`;
    // Layered conversation starters (from PR #65) go on the current card only, so #starters stays unique.
    const starters = current
      ? `<section class="cm-starters" id="starters" aria-labelledby="cmStartersHead">${startersHtml(pools, qRounds)}</section>`
      : '';
    return `
      <article class="date-card${savedClass}"${idAttr}${currentAttr} data-other-key="${esc(m.other.key)}">
        ${roundLabel ? `<div class="date-card-head"><div class="round">${roundLabel}</div></div>` : ''}
        <h3>${esc(meName)} <span class="times">×</span> ${esc(otherName)}</h3>
        <div class="date-card-tools card-actions" role="group" aria-label="This pair">
          ${del}
          ${cup}
          ${tag}
        </div>
        ${m.cowrote ? '<p class="cowrote-badge"><span class="cw-dot" aria-hidden="true"></span>Already wrote a paper together (CHI 2023–2026). Tap ✕ if you want new people only.</p>' : ''}
        <p class="talk">Both write about ${topicText}.</p>
        ${reasonsHtml(m)}
        ${worksWithHtml(m.other)}
        ${hopsHtml(m.other)}
        <div class="pair">
          ${paperBox(meName, pa)}
          ${paperBox(otherName, pb)}
        </div>
        ${starters}
      </article>`;
  }

  function renderDateStack() {
    const bar = root.querySelector('#batchBar');
    const stack = root.querySelector('#dateStack');
    if (!bar || !stack || !state.selected) return;
    const total = state.pool.length;
    // one potential match at a time: Previous / Next move by one, and the next person joins the map
    const pos = state.batch * DATE_BATCH + state.round;
    const posLabel = total ? `${fmt(pos + 1)} of ${fmt(total)}${total >= 1000 ? '+' : ''}` : 'No matches';
    bar.innerHTML = `
      <h3 class="batch-head" id="moreHead">Explore more connections by clicking “Next”</h3>
      <div class="batch-nav one-nav" role="group" aria-labelledby="moreHead">
        <button type="button" class="pill" id="prevDate" ${pos <= 0 ? 'disabled' : ''} aria-label="Previous potential match">← Previous</button>
        <p class="batch-indicator" id="batchIndicator" aria-live="polite">${posLabel}</p>
        <button type="button" class="pill primary" id="nextDate" ${pos >= total - 1 ? 'disabled' : ''} aria-label="Next potential match">Next →</button>
      </div>`;
    const saved = savedMatchesFor(state.selected);
    const savedCount = saved.length;
    const savedBlock = savedCount
      ? `<section class="saved-dates" id="savedDates" aria-labelledby="savedHead">
          <div class="saved-head">
            <h3 id="savedHead">Saved <span class="count">${fmt(savedCount)}</span></h3>
            <div class="saved-carousel-nav">
              <button type="button" class="saved-arrow" id="savedPrev" data-act="cm-saved-prev" aria-label="Previous saved match" ${savedCount < 2 ? 'disabled' : ''}>‹</button>
              <p class="saved-indicator" id="savedIndicator">${Math.min(state.savedIndex, savedCount - 1) + 1} of ${savedCount}</p>
              <button type="button" class="saved-arrow" id="savedNext" data-act="cm-saved-next" aria-label="Next saved match" ${savedCount < 2 ? 'disabled' : ''}>›</button>
            </div>
          </div>
          <div class="saved-carousel" id="savedCarousel" tabindex="0" aria-roledescription="carousel" aria-label="Saved matches">
            <div class="saved-track">
              ${saved.map((m, i) => {
                const idx = state.pool.findIndex((x) => x.other.key === m.other.key);
                const batchIndex = idx >= 0 ? Math.floor(idx / DATE_BATCH) : Math.floor(i / DATE_BATCH);
                const slot = idx >= 0 ? idx % DATE_BATCH : i % DATE_BATCH;
                return dateCardHtml(m, { saved: true, batchIndex, slot, from: 'saved' });
              }).join('')}
            </div>
          </div>
        </section>`
      : '';
    const alreadySaved = new Set(state.savedKeys);
    const currentBlock = state.matches.length
      ? `<section class="current-dates" aria-label="This potential match">
          <div class="date-stack">${dateCardHtml(state.matches[state.round], {
            saved: alreadySaved.has(state.matches[state.round].other.key),
            current: true,
            batchIndex: state.batch,
            slot: state.round,
            from: 'list',
          })}</div>
          <div class="date-nav">
            <button class="pill" type="button" id="swapSide">See ${esc(state.matches[state.round].other.name)}’s potential matches</button>
          </div>
        </section>`
      : '';
    stack.innerHTML = `${currentBlock}${savedBlock}`;
    syncSavedCarousel();
  }

  function renderDateCard() {
    renderDateStack();
  }

  function goRound(i) {
    if (!state.matches.length) return;
    state.round = (i + state.matches.length) % state.matches.length;
    renderNetwork();
    renderDateStack();
    scrollIntoContainer(root.querySelector('#dateCard'), { block: 'nearest' });
  }

  // ---------- Build your network: centre person + people to connect ----------
  const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  function findPerson(text) {
    const q = String(text || '').trim();
    if (q.length < 2) return null;
    const rows = searchAuthors(ALL, q.toLowerCase(), P, { prefer: 'regular' });
    return rows.find((x) => fold(x.name) === fold(q)) || rows[0] || null;
  }
  /**
   * The centre field "types" a new centre person's name, then keeps a blinking caret after it, so it reads as a
   * field you can change. Tapping it selects the name, so typing replaces it. Reduced motion: no typing, no blink.
   */
  const typed = { name: null, timer: 0 };
  let caretCtx = null;
  function placeCaret(input) {
    const caret = input?.parentElement?.querySelector('.cm-caret');
    if (!caret) return;
    const cs = getComputedStyle(input);
    caretCtx = caretCtx || document.createElement('canvas').getContext('2d');
    caretCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const left = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
    const max = input.clientWidth - parseFloat(cs.paddingRight);
    caret.style.left = `${Math.min(max, left + (input.value ? caretCtx.measureText(input.value).width + 2 : 0))}px`;
  }
  function typeCentre(input, name) {
    clearTimeout(typed.timer);
    const wrap = input.parentElement;
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typed.name === name || still) {
      typed.name = name; input.value = name; wrap.classList.remove('is-typing'); placeCaret(input);
      return;
    }
    typed.name = name; input.value = ''; wrap.classList.add('is-typing'); placeCaret(input);
    const step = Math.max(25, Math.min(70, 1100 / name.length));
    let i = 0;
    const tick = () => {
      if (document.activeElement === input || !input.isConnected) { input.value = name; wrap.classList.remove('is-typing'); return; }
      input.value = name.slice(0, ++i); placeCaret(input);
      if (i < name.length) typed.timer = setTimeout(tick, step); else wrap.classList.remove('is-typing');
    };
    typed.timer = setTimeout(tick, 250);
  }
  function renderBuildFields() {
    const c = root.querySelector('#cmCentre');
    if (c && state.selected && document.activeElement !== c) typeCentre(c, state.selected.name);
    const list = root.querySelector('#cmCentreList');
    if (list) { list.hidden = true; list.innerHTML = ''; }
    const box = root.querySelector('#cmPicked');
    if (box) {
      const picked = state.picked || [];
      box.innerHTML = picked.length
        ? `<span class="cm-picked-lbl">Connected:</span> ${picked.map((p) => `<span class="cm-chip">${esc(p.name)}<button type="button" data-act="cm-unpick" data-key="${esc(p.key)}" aria-label="Remove ${esc(p.name)}">×</button></span>`).join(' ')}`
        : '';
    }
  }
  /**
   * Quick name suggestions from the first letter typed: names that start with the text, then a word that starts
   * with it, then names that contain it; more papers first within each. Names only (no titles), so one letter is enough.
   */
  function quickNames(text, skip = new Set(), n = 6) {
    const q = fold(text);
    if (!q) return [];
    const scored = [];
    for (const r of ALL) {
      if (skip.has(r.key)) continue;
      const nm = r._fold || (r._fold = fold(r.name));
      const rank = nm.startsWith(q) ? 0 : nm.includes(` ${q}`) || nm.includes(`-${q}`) ? 1 : nm.includes(q) ? 2 : -1;
      if (rank >= 0) scored.push([rank, r]);
    }
    scored.sort((a, b) => a[0] - b[0] || b[1].docs.length - a[1].docs.length || a[1].name.localeCompare(b[1].name));
    return scored.slice(0, n).map((x) => x[1]);
  }
  function showSuggest(list, input, rows, attr) {
    list.hidden = !rows.length;
    input.setAttribute('aria-expanded', String(rows.length > 0));
    input.removeAttribute('aria-activedescendant');
    list.innerHTML = rows.map((r, i) => `<li role="none"><button type="button" class="cm-sug" id="${list.id}-${i}" tabindex="-1" ${attr}="${esc(r.key)}">
      <span class="nm">${esc(r.name)}</span>${affLine(r)}<span class="sub">${esc(personSub(r))}</span></button></li>`).join('');
  }
  function hideSuggest(list, input) {
    if (!list) return;
    list.hidden = true; list.innerHTML = '';
    input?.setAttribute('aria-expanded', 'false');
    input?.removeAttribute('aria-activedescendant');
  }
  /** Arrow keys move through the open list; returns the highlighted (or first) suggestion. */
  function moveSuggest(list, input, step) {
    const items = [...list.querySelectorAll('.cm-sug')];
    if (!items.length) return null;
    let i = items.findIndex((b) => b.classList.contains('is-active'));
    if (step) {
      i = (i + step + items.length) % items.length;
      items.forEach((b, j) => b.classList.toggle('is-active', j === i));
      input.setAttribute('aria-activedescendant', items[i].id);
      scrollIntoContainer(items[i], { block: 'nearest', container: scrollParent(items[i]) });
    }
    return items[Math.max(0, i)];
  }
  function renderCentreSuggest() {
    const input = root.querySelector('#cmCentre');
    const list = root.querySelector('#cmCentreList');
    if (!input || !list) return;
    showSuggest(list, input, quickNames(input.value), 'data-centre-key');
  }
  /** The name being typed in "Connect more people": the text after the last comma. */
  const lastToken = (v) => v.slice(Math.max(v.lastIndexOf(','), v.lastIndexOf(';')) + 1);
  function renderMoreSuggest() {
    const input = root.querySelector('#cmMore');
    const list = root.querySelector('#cmMoreList');
    if (!input || !list) return;
    const skip = new Set([state.selected?.key, ...(state.picked || []).map((p) => p.key), ...Object.values(state.moreChosen || {})]);
    showSuggest(list, input, quickNames(lastToken(input.value), skip), 'data-more-key');
  }
  /** Put a chosen name into "Connect more people", followed by ", " so the next name can be typed straight away. */
  function chooseMore(key) {
    const input = root.querySelector('#cmMore');
    const p = engine.people.get(key);
    if (!input || !p) return;
    const v = input.value;
    const head = v.slice(0, v.length - lastToken(v).length);
    input.value = `${head ? `${head.replace(/\s*$/, '')} ` : ''}${p.name}, `;
    state.moreChosen = { ...(state.moreChosen || {}), [fold(p.name)]: p.key };
    hideSuggest(root.querySelector('#cmMoreList'), input);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  function addPeople() {
    const input = root.querySelector('#cmMore');
    const r = state.selected;
    if (!input || !r) return;
    const parts = input.value.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean);
    if (!parts.length) return;
    const picked = [...(state.picked || [])];
    const missing = [];
    const chosen = state.moreChosen || {};
    for (const part of parts) {
      const p = (chosen[fold(part)] && engine.people.get(chosen[fold(part)])) || findPerson(part);
      if (!p) { missing.push(part); continue; }
      if (p.key === r.key || picked.some((x) => x.key === p.key)) continue;
      picked.push(p);
    }
    const added = picked.slice((state.picked || []).length);
    state.picked = picked;
    setConnectedKeys(r.key, picked.map((p) => p.key));
    // reopen the dismissed ones the user added on purpose
    for (const p of added) if (state.dismissedKeys.includes(p.key)) state.dismissedKeys = removeDismissedKey(r.key, p.key);
    rebuildPool(r);
    // the map is rebuilt around the centre and the connected people, with fresh suggestions like their work
    state.mapKeys = resetMapKeys(r.key, state.pool.slice(0, picked.length + MAP_START).map((m) => m.other.key));
    state.nwBox = null;
    applyBatch(0);
    state.round = 0;
    renderDiagram();
    input.value = missing.join(', ');
    state.moreChosen = {};
    renderBuildFields();
    announce(`${added.length ? `Connected ${added.map((p) => p.name).join(', ')}.` : ''}${missing.length ? ` Not found: ${missing.join(', ')}.` : ''}`.trim() || 'Already connected.');
    const box = root.querySelector('#cmPicked');
    if (box && missing.length) box.insertAdjacentHTML('beforeend', `<p class="cm-missing">Not found: ${esc(missing.join(', '))}. Check the spelling, or try a paper title.</p>`);
  }
  function unpick(key) {
    const r = state.selected;
    if (!r) return;
    state.picked = (state.picked || []).filter((p) => p.key !== key);
    setConnectedKeys(r.key, state.picked.map((p) => p.key));
    rebuildPool(r);
    state.mapKeys = resetMapKeys(r.key, state.pool.slice(0, state.picked.length + MAP_START).map((m) => m.other.key));
    applyBatch(0);
    state.round = 0;
    renderDiagram();
    renderBuildFields();
  }
  const centreIn = root.querySelector('#cmCentre');
  const centreList = root.querySelector('#cmCentreList');
  const moreIn = root.querySelector('#cmMore');
  const moreList = root.querySelector('#cmMoreList');
  centreIn?.addEventListener('input', renderCentreSuggest);
  centreIn?.addEventListener('focus', () => {
    if (centreIn.parentElement.classList.contains('is-typing')) { // tapped mid-animation: show the whole name
      clearTimeout(typed.timer);
      centreIn.parentElement.classList.remove('is-typing');
      centreIn.value = typed.name || '';
    }
    if (centreIn.value && centreIn.value === state.selected?.name) setTimeout(() => { if (document.activeElement === centreIn) centreIn.select(); }); // typing replaces the name (after the browser places its cursor)
    else if (centreIn.value) renderCentreSuggest();
  });
  centreIn?.addEventListener('input', () => placeCaret(centreIn));
  centreIn?.addEventListener('blur', () => setTimeout(() => placeCaret(centreIn), 200));
  document.fonts?.ready?.then(() => placeCaret(centreIn));
  centreIn?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (centreList.hidden) renderCentreSuggest(); moveSuggest(centreList, centreIn, e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === 'Escape') { hideSuggest(centreList, centreIn); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const pick = moveSuggest(centreList, centreIn, 0);
    const p = pick ? engine.people.get(pick.dataset.centreKey) : findPerson(e.target.value);
    if (p) { hideSuggest(centreList, centreIn); e.target.blur(); select(p); }
  });
  moreIn?.addEventListener('input', renderMoreSuggest);
  moreIn?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (moreList.hidden) renderMoreSuggest(); moveSuggest(moreList, moreIn, e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === 'Escape') { hideSuggest(moreList, moreIn); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    // a name half typed: Enter takes the highlighted (or first) suggestion; otherwise Enter adds everyone listed
    const pick = !moreList.hidden && lastToken(moreIn.value).trim() ? moveSuggest(moreList, moreIn, 0) : null;
    if (pick) chooseMore(pick.dataset.moreKey); else { hideSuggest(moreList, moreIn); addPeople(); }
  });
  // close a list when focus leaves its field (after a tap on a suggestion has been handled)
  for (const [inp, lst] of [[centreIn, centreList], [moreIn, moreList]]) {
    inp?.addEventListener('blur', () => setTimeout(() => { if (!lst.contains(document.activeElement)) hideSuggest(lst, inp); }, 180));
  }

  function surprise() {
    const pool = NEW.filter((r) => r.firstIn2026 && (!state.theme || r.themeCounts.has(state.theme)));
    if (!pool.length) return;
    select(pool[Math.floor(Math.random() * pool.length)]);
  }

  function onOverview() {
    state.theme = null;
    renderOverview();
    renderLists();
  }

  root.querySelector('#layout').addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    const act = actEl?.dataset.act;
    if (act === 'cm-close' || act === 'cm-close-scrim') { closeSheets(); return; }
    if (act === 'cm-open') { openSheet(actEl.dataset.side); return; }
    if (act === 'cm-surprise') { surprise(); return; }
    if (act === 'cm-overview') { onOverview(); return; }
    if (act === 'cm-toggle-save') { toggleSave(actEl.dataset.otherKey); return; }
    if (act === 'cm-toggle-coffee') { toggleCoffee(actEl.dataset.otherKey); return; }
    if (act === 'cm-delete-match') { deleteMatch(actEl.dataset.otherKey, actEl.dataset.from || 'list'); return; }
    if (act === 'cm-saved-prev') { scrollSaved(-1); return; }
    if (act === 'cm-saved-next') { scrollSaved(1); return; }
    const pb = e.target.closest('.person-btn');
    if (pb) { select(engine.people.get(pb.dataset.key)); return; }
    const showTab = e.target.closest('[data-nw-show]');
    if (showTab) {
      state.nwShow = showTab.dataset.nwShow;
      root.querySelector('.nw-canvas')?.setAttribute('data-show', state.nwShow);
      root.querySelectorAll('[data-nw-show]').forEach((t) => t.setAttribute('aria-selected', String(t === showTab)));
      return;
    }
    const zoomBtn = e.target.closest('[data-nw-zoom]');
    if (zoomBtn) { zoomMap(zoomBtn.dataset.nwZoom === 'in' ? 1.5 : 1 / 1.5); return; }
    if (e.target.closest('[data-nw-fit]')) { fitMap(); return; }
    if (e.target.closest('[data-nw-export]')) { exportMenu(); return; }
    const saveAs = e.target.closest('[data-nw-save]');
    if (saveAs) { exportMap(saveAs.dataset.nwSave); return; }
    if (!e.target.closest('.nw-export')) exportMenu(false); // a tap anywhere else closes the menu
    const sug = e.target.closest('.cm-sug');
    if (sug?.dataset.moreKey) { chooseMore(sug.dataset.moreKey); return; }
    if (sug) { const p = engine.people.get(sug.dataset.centreKey); hideSuggest(centreList, centreIn); centreIn?.blur(); if (p) select(p); return; }
    if (e.target.closest('[data-act="cm-add-people"]')) { addPeople(); return; }
    if (e.target.closest('[data-act="cm-cite-run"]')) { runCitations(); return; }
    const hopBtn = e.target.closest('[data-act="cm-hops"]');
    if (hopBtn) { checkHops(hopBtn.dataset.key); return; }
    const addAll = e.target.closest('[data-act="cm-cite-addall"]');
    if (addAll) { addManyToMap(addAll.dataset.keys.split('|').filter(Boolean)); return; }
    if (e.target.closest('[data-act="cm-oa-forget"]')) { setOpenAlexKey(''); const k = root.querySelector('#cmOaKey'); if (k) k.value = ''; renderCitations(); announce('OpenAlex key removed from this device.'); return; }
    const mapAdd = e.target.closest('[data-act="cm-map-add"]');
    if (mapAdd) { addToMap(mapAdd.dataset.key); return; }
    const un = e.target.closest('[data-act="cm-unpick"]');
    if (un) { unpick(un.dataset.key); return; }
    if (e.target.closest('[data-nw-remove-cowrote]')) { removeCollaborators(); return; }
    if (e.target.closest('[data-nw-expand]')) { setExpanded(!state.nwExpanded); return; }
    if (e.target.closest('[data-nw-reset]')) {
      state.mapKeys = resetMapKeys(state.selected.key, state.matches.map((m) => m.other.key));
      state.nwBox = null;
      renderNetwork();
      announce('The map starts again from this batch');
      return;
    }
    const hub = e.target.closest('.nw-hub');
    if (hub) {
      const key = (state.topics || [])[Number(hub.dataset.ti)];
      const inBatch = state.matches.find((m) => m.topicKey === key);
      const any = inBatch || graphMatches().find((m) => m.topicKey === key);
      if (any) goToKey(any.other.key);
      return;
    }
    const nwNode = e.target.closest('.nw-person, .nw-paper, [data-nw-date]');
    if (nwNode) {
      const key = nwNode.dataset.key || nwNode.dataset.nwDate;
      if (state.nwExpanded) setExpanded(false);
      goToKey(key);
      // a person or paper on the map: jump to their pair card
      if (state.matches[state.round]?.other.key === key) {
        pinPair();
        root.querySelector('#dateCard [data-act="cm-toggle-save"]')?.focus({ preventScroll: true });
      }
      return;
    }
    if (e.target.closest('#nextDate')) { stepDate(1); return; }
    if (e.target.closest('#prevDate')) { stepDate(-1); return; }
    if (e.target.closest('#backPerson')) { backToPrevious(); return; }
    if (e.target.closest('#swapSide')) { seeTheirMatches(); return; }
  });
  // Surprise me / Overview sit outside #layout; count chips are inside the overview card
  root.querySelector('.cm-header').addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    if (actEl.dataset.act === 'cm-open') openSheet(actEl.dataset.side);
    if (actEl.dataset.act === 'cm-surprise') surprise();
    if (actEl.dataset.act === 'cm-overview') onOverview();
  });
  root.querySelector('#cmScrim').addEventListener('click', () => closeSheets());
  root.querySelector('#cmToast')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="cm-undo"]')) undoDelete();
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.closest('#savedCarousel, .saved-carousel-nav')) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); scrollSaved(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); scrollSaved(1); }
    }
  });
  root.querySelector('#layout').addEventListener('mouseover', (e) => {
    const node = e.target.closest?.('.nw-hub, .nw-person, .nw-paper');
    if (node) highlight(state.round, Number(node.dataset.ti));
  });
  root.querySelector('#layout').addEventListener('mouseout', (e) => {
    if (e.target.closest?.('.nw-hub, .nw-person, .nw-paper')) highlight(state.round);
  });
  // map nodes are SVG buttons: Enter and Space press them
  root.querySelector('#layout').addEventListener('keydown', (e) => {
    const node = e.target.closest?.('.nw-node[role="button"]');
    if (node && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); node.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  });

  const searchTimers = {};
  const onSearch = (side) => () => {
    clearTimeout(searchTimers[side]);
    searchTimers[side] = setTimeout(() => renderList(side), 120);
  };
  root.querySelector('#newSearch').addEventListener('input', onSearch('new'));
  root.querySelector('#regSearch').addEventListener('input', onSearch('reg'));
  root.querySelector('#firstOnly').addEventListener('change', () => renderList('new'));
  const newOnly = root.querySelector('#hideCoauthors');
  try { const v = localStorage.getItem(NEW_ONLY_KEY); if (v != null) newOnly.checked = v === '1'; } catch { /* private mode */ }
  /** A setting changed: rebuild the suggestions and restart the map with what the user kept plus the first ones. */
  function restartMap(message) {
    const r = state.selected;
    if (!r) return;
    rebuildPool(r);
    const keep = keptKeys();
    const keys = (state.mapKeys || []).filter((k) => keep.has(k));
    for (const m of state.pool) { if (keys.length >= MAP_START + keep.size) break; if (!keys.includes(m.other.key)) keys.push(m.other.key); }
    state.mapKeys = resetMapKeys(r.key, keys);
    state.nwBox = null;
    applyBatch(0);
    state.round = 0;
    renderDiagram();
    announce(message);
  }
  newOnly.addEventListener('change', () => {
    try { localStorage.setItem(NEW_ONLY_KEY, newOnly.checked ? '1' : '0'); } catch { /* private mode */ }
    restartMap(newOnly.checked ? 'Showing new connections only.' : 'Showing co-authors too.');
  });
  // Who to show: the user chooses the recommendation lens (common ground, different angles, across areas)
  const lensBox = root.querySelector('#cmLens');
  const setLensUi = (id) => {
    const l = LENSES.find((x) => x.id === id) || LENSES[0];
    lensBox.querySelectorAll('input[name="cm-lens"]').forEach((i) => { i.checked = i.value === l.id; });
    root.querySelector('#cmLensHelp').textContent = l.blurb;
    return l;
  };
  try { const v = localStorage.getItem(LENS_KEY); if (LENSES.some((l) => l.id === v)) state.lens = v; } catch { /* private mode */ }
  setLensUi(state.lens || 'common');
  lensBox.addEventListener('change', (e) => {
    if (e.target.name !== 'cm-lens') return;
    state.lens = e.target.value;
    try { localStorage.setItem(LENS_KEY, state.lens); } catch { /* private mode */ }
    const l = setLensUi(state.lens);
    restartMap(`Showing ${l.label.toLowerCase()}: ${l.blurb.toLowerCase()}.`);
  });

  root.querySelector('#newCsv').addEventListener('click', () => downloadCsv('chi-newcomers-2026.csv', engine.csvText(engine.newcomerRows())));
  root.querySelector('#regCsv').addEventListener('click', () => downloadCsv('chi-regulars-2023-2026.csv', engine.csvText(engine.regularRows())));

  rec.onKey = (e) => {
    const saveMenu = root.querySelector('#nwExportMenu');
    if (e.key === 'Escape' && saveMenu && !saveMenu.hidden) { e.preventDefault(); exportMenu(false); root.querySelector('[data-nw-export]')?.focus(); return; }
    if (e.key === 'Escape' && state.nwExpanded) { e.preventDefault(); setExpanded(false); return; }
    if (e.key === 'Escape' && root.querySelector('.panel.is-open')) {
      e.preventDefault();
      closeSheets();
    }
  };
  document.addEventListener('keydown', rec.onKey);

  rec.observer = new ResizeObserver(() => layoutDiagram());
  rec.observer.observe(root.querySelector('.stage'));

  renderLists();
  // the page opens on Surprise me (a random newcomer in the middle); Stats about attendees if no one can be picked
  surprise();
  if (!state.selected) renderOverview();
}
