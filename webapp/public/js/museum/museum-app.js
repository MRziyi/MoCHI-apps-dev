import { scrollIntoContainer, scrollParent } from "../core/scroll.js";
import * as THREE from "../../vendor/three/three.module.min.js";
import { OrbitControls } from "../../vendor/three/OrbitControls.js";
import { lookIndexForTheme } from "../core/theme.js";
import { createSavedSessions, SAVED_SESSIONS_KEY, programSessionFor } from "../core/saved-sessions.js";
import {
  NO_SAVED_MARKS,
  buildSavedMarks,
  paperIdent,
  paperMark,
  isMarked,
  savedPersonName,
  savedPersonEntries,
  summarizeMarkers,
  savedSceneSentence,
  savedMarksInnerHtml,
  authorNamesInnerHtml,
  authorChipInnerHtml,
  paperAuthorsBlockHtml,
  paperCardAuthorsHtml,
  identFromAttr,
  saveAuthorStatus,
} from "./saved-marks.js";
import { formatStreamSubject, streamLegend, traceSummary } from "./stream-label.js";
import { demosBtnPlacement, DEMOS_PILL_MIN, DEMOS_PILL_GAP } from "./demos-by-floor.js";
import {
  isSinglePaperTrace,
  firstMatchedPaper,
  singlePaperMembership,
  planTraceAppearance,
  totalMatchedPapers,
  singlePaperTraceCaption,
  stemAppearanceForCounts,
} from "./trace-appearance.js";
import { splitTerms, termsLabel, mergeScored } from "./stream-terms.js";
import { loadAuth } from "../core/sign-in.js";
import { lookupOrcidChiWorks } from "../core/orcid-works.js";
import {
  ADD_MY_STREAM_LABEL,
  ORCID_NO_CHI_MESSAGE,
  ORCID_OFFLINE_MESSAGE,
  orcidStreamLabel,
  scoredDocsFromChiPapers,
} from "./orcid-stream.js";
import { floorLabelParts, FLOOR_YEARS, FUTURE_YEAR, floorIdxForYear, emptyMatchesByFloor, realCountsByFloor, yearTabsMarkup, streamCountsByFloor, plaqueSubtitle, isMuseumTap, towerPanX } from "./year-tabs.js";
import { chi2027CountdownText } from "./chi-2027-countdown.js";
import {
  GESTURE_CAPTION_HOLD_MS,
  GESTURE_CAPTION_FADE_MS,
  gestureCaptionText,
  gestureCaptionEligible,
  gestureCaptionAction,
} from "./gesture-caption.js";
import {
  MUSEUM_CONTENTS,
  normalizeView,
  normalizeContent,
  nextSwitchValue,
  stateFromStash,
  introState,
  appState,
} from "./museum-switches.js";
import {
  WIDE_MQ,
  bindTraceSearch,
} from "./focus-search.js";
import { createGallery } from "./gallery-room.js";
import { DEMOS, demoGalleryHtml, mountDemoGallery } from "./demo-gallery.js";

import {
  ACTIVE_STREAMS_CACHE_KEY,
  MUSEUM_STREAMS_STORAGE_KEY,
  shouldShowLanding,
  markMuseumSeen,
  PROLOGUE_S,
  prologueStep,
  EXAMPLE_TRACE_QUERY,
  demoBeats,
  typeSteps,
  readHiddenStreams,
  writeHiddenStreams,
} from "./museum-landing.js";

// Works is the landing animation only (#245); the app after Skip is Topics, with no description line.
const TAB_DESCRIPTIONS = {
  works: "", // the landing has its own prologue (#museumPrologue)
  streams: "",
};

const DATA_SRC = new URL("../../vendor/museum/museum_data.js", import.meta.url).href;

let session = null;
let museumProgram = null;
const scheduleSaves = createSavedSessions(globalThis.localStorage);
/** Saved papers and researchers (any tab), as lookup sets; rebuilt once per change of the saved list (#233, #245). */
let savedMarks = NO_SAVED_MARKS;
let savedAuthorsUid = 0;
/** In-memory only: last in-session museum view, used when returning with the browser Back button. Reloads stay clean. */
let museumSessionStash = null;

export function isMuseumMounted() {
  return Boolean(session);
}

export function museumShellHtml() {
  return `<div id="museum-root" class="museum-root">
  <h1 class="sr-only">Museum of CHI</h1>
  <div id="canvas-wrap" role="img" aria-label="Minimalist isometric 3D Museum of CHI Architectural Exhibition spanning 2023 to 2027 Forecast"></div>
  <!-- Touch instructions are visual only: under VoiceOver one-finger gestures move the cursor, so the caption is hidden from screen readers (#207). -->
  <p id="museum-gesture-caption" class="museum-gesture-caption" hidden aria-hidden="true"></p>
  <!-- Landing only ("Prologue, lights on + counts" design, #245): a few lines of text first, then the tower with
       its floor labels (text on a phone) and the count of what is on view. -->
  <section class="museum-prologue" id="museumPrologue" aria-label="Prologue">
    <div class="museum-prologue-rule" aria-hidden="true"></div>
    <p class="museum-prologue-title">Welcome to the Museum of CHI</p>
    <div class="museum-prologue-body">
      <p>Every year, we come together to share ideas about people, technology, and the world we are building. For a few days, our paths cross, conversations begin, and new possibilities emerge.</p>
      <p>The conference ends, but the ideas live on.</p>
      <p>Each floor of this museum tells the story of a different year, waiting to be explored and rediscovered.</p>
    </div>
  </section>
  <div class="museum-floor-labels" id="museumFloorLabels" aria-hidden="true"></div>
  <div class="museum-stream-sum" id="museumStreamSum" aria-live="polite"></div>
  <section class="museum-onview" id="museumOnView" aria-label="What's in the museum">
    <p class="museum-onview-head">Now on view · <span id="museumOnViewTotal">0</span> works</p>
    <div id="museumOnViewRows"></div>
  </section>
  <!-- The demo's caption: under the tower and the search bar -->
  <p class="museum-demo-caption" id="museumDemoCaption" aria-live="polite"></p>
  <!-- #288: back to the landing's video demos; top left (Yun 2026-12-03), apart from the centred Works / Topics tabs -->
  <button type="button" class="museum-demos-btn" id="museumDemosBtn" aria-label="Demos: how to use MoCHI"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.3v13.4c0 .8.9 1.3 1.6.8l10-6.7a1 1 0 0 0 0-1.6l-10-6.7C8.9 4 8 4.5 8 5.3z"/></svg>Demos</button>
  <div class="museum-chrome-top">
  <!-- Works / Topics tabs with one line saying what the current tab shows. No 3D/Details switch: details open when you tap something and have their own close button -->
  <div class="museum-tabs" id="museumTabs">
    <div class="dock-switch dock-switch--content" id="museumContentToggle" data-content="works" role="radiogroup" aria-label="Content: Works or Topics">
      <span class="dock-switch-thumb" aria-hidden="true"></span>
      <button type="button" class="dock-switch-btn" id="contentWorksBtn" role="radio" aria-checked="true" tabindex="0">Works</button>
      <button type="button" class="dock-switch-btn" id="contentStreamsBtn" role="radio" aria-checked="false" tabindex="-1"><span class="museum-topics-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 21V8m0 9L6 12m6 2 6-5m-6 7 6-2"/><circle cx="12" cy="5.5" r="2.5"/><circle cx="4.5" cy="10.5" r="2"/><circle cx="19.5" cy="7.5" r="2"/><circle cx="20" cy="13.5" r="2"/></svg><img class="museum-topics-growth" width="20" height="20" alt=""></span>Topics</button>
    </div>
    <p class="museum-tab-desc" id="museumTabDesc" aria-live="polite"></p>
    <!-- Floor caption while the tower builds: laid out by CSS right under the description line, so it can never overlap it -->
    <div class="floor-caption" id="floorCaption" hidden>
      <span id="floorCaptionText" role="status" aria-live="polite"></span>
    </div>
  </div>
  <aside class="exhibition-panel" aria-labelledby="museum-panel-title museum-panel-desc" hidden>
    <button type="button" class="panel-close" id="closeDetailsBtn" aria-label="Close details">
      <span aria-hidden="true">×</span>
    </button>
    <div class="panel-head sr-only">
      <div class="panel-kicker" id="museum-panel-title">Museum of CHI</div>
      <span class="stage-pill" id="stagePill">Datum Grid</span>
    </div>
    <p id="museum-panel-desc" class="sr-only">Architectural Exhibition · 2023–2026 Actuals → Predicted CHI 2027</p>
    <div id="museum-panel-body" class="panel-body">
      <div id="museum-panel-home">
      <span class="zoom-badge" id="semanticBadge">Macro View · Zoom to inspect artifacts</span>
      <div id="categoryLegendWrap">
        <div class="section-kicker">
          <span>Works by year</span>
          <button type="button" class="link-btn" id="clearCatBtn" style="display:none;">Reset</button>
        </div>
        <div class="legend-rows works-year" id="categoryRows"></div>
      </div>
      <div id="evolutionLegendWrap" style="display:none;">
        <div class="section-kicker">
          <span>Research topics</span>
          <button type="button" class="link-btn" id="clearEvoBtn" style="display:none;">Show all</button>
        </div>
        <div class="legend-rows" id="evolutionRows"></div>
        <div id="customStreamsSection">
          <div class="section-kicker">
            <span>Your topics</span>
            <button type="button" class="link-btn" id="clearCustomStreamsBtn" style="display:none;">Clear</button>
          </div>
          <div class="legend-rows" id="customStreamRows"></div>
        </div>
      </div>
      </div>
      <section class="specimen-card" id="specimenCard" role="region" aria-live="polite" aria-labelledby="specimenTitle">
        <div class="specimen-top">
          <button type="button" class="spec-btn spec-back" id="specimenBackBtn" aria-label="Back to exhibition details" title="Back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></button>
          <span class="specimen-badge" id="specimenBadge"></span>
        </div>
        <div class="specimen-title" id="specimenTitle" tabindex="-1"></div>
        <div class="specimen-sub" id="specimenSub"></div>
        <div class="specimen-sub" id="specimenMeta" style="color:var(--ink-muted);font-size:11px;"></div>
        <div id="specimenBody" style="display:none;flex-direction:column;gap:6px;"></div>
        <div class="specimen-foot" id="specimenFoot"></div>
      </section>
    </div>
  </aside>
  <nav class="floor-nav" aria-label="Museum floor selector" data-target-alt="the floor labels in the 3D view do the same">
    <div class="nav-head">
      <span>Exhibition Floors</span>
      <button type="button" class="link-btn" id="fullTowerBtn" aria-label="Full View: the whole tower"><span class="ftb-long">Full View</span><span class="ftb-short" aria-hidden="true">Full</span></button>
    </div>
    <div id="floorButtons" style="display:flex;flex-direction:column;gap:5px;"></div>
  </nav>
  </div>
  <!-- Topic search (Topics tab only) first, colour key directly below, just above the dock (#183) -->
  <div class="museum-explore" id="museumExplore">
    <div class="tracer-bar" id="tracerBar" role="search">
      <p id="orcidStreamOffer" class="orcid-stream-offer" hidden>
        <button type="button" class="orcid-stream-chip" id="addMyStreamBtn">Add my topic (ORCID)</button>
      </p>
      <div class="tracer-status" id="tracerStatus" role="status"></div>
      <form class="tracer-form" id="tracerForm" autocomplete="off">
        <svg class="trace-search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.6-3.6"></path></svg>
        <input type="search" id="streamQueryInput" class="tracer-input" placeholder="Trace topics, organizations, authors’ works" aria-label="Trace topics, organizations, or works by one or more authors, including your own. Separate terms with commas." aria-describedby="tracerStatus" />
        <span class="tracer-typing" id="tracerTyping" aria-hidden="true"><span class="tracer-typing-text"></span><i class="tracer-caret"></i></span>
        <button type="submit" id="traceStreamBtn" class="tracer-btn">Trace</button>
        <button type="button" id="traceSearchCancel" class="trace-search-cancel" aria-label="Cancel search">Cancel</button>
      </form>
    </div>
  </div>
  <div class="museum-key" id="museumKey" role="group" aria-label="Streams"></div>
  <div class="control-dock" role="toolbar" aria-label="Intro and list controls">
    <button type="button" class="dock-btn dock-icon-btn" id="dockMoreBtn" aria-expanded="false" aria-controls="dock-more" aria-label="Controls" title="Controls">
      <svg class="dock-icon icon-controls" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
        <path d="M4 8h16M4 16h16"/>
        <circle cx="9" cy="8" r="2.2" fill="currentColor" stroke="none"/>
        <circle cx="15" cy="16" r="2.2" fill="currentColor" stroke="none"/>
      </svg>
      <span class="dock-label">Controls</span>
    </button>
    <div id="dock-more" class="dock-more">
      <button type="button" class="dock-btn" id="replayBtn" title="Replay 11-second architectural assembly">↺ Replay</button>
      <button type="button" class="dock-btn" id="lookBtn" title="Switch gallery lighting">Gallery Day</button>
    </div>
    <div class="museum-a11y-ctrls" id="museumA11yCtrls">
    <button type="button" class="dock-btn dock-icon-btn" id="museumListBtn" aria-label="Explore as list" title="Explore as list"><svg class="dock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none"/></svg></button>
    <button type="button" class="dock-btn dock-icon-btn" id="introPlayBtn" aria-label="Pause intro" title="Pause intro"><svg class="dock-icon" viewBox="0 0 24 24" aria-hidden="true"><path class="ip-pause" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/><path class="ip-play" d="M7 5.3v13.4c0 .8.9 1.3 1.6.8l10-6.7a1 1 0 0 0 0-1.6l-10-6.7C7.9 4 7 4.5 7 5.3z"/></svg></button>
    <button type="button" class="dock-btn" id="skipIntroBtn" style="display:none" aria-label="Skip intro" title="Skip directly to completed exhibition"><svg class="dock-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.6v10.8c0 .8.9 1.3 1.6.8l7.4-5.4a1 1 0 0 0 0-1.6L5.6 5.8C4.9 5.3 4 5.8 4 6.6zm9 0v10.8c0 .8.9 1.3 1.6.8l7.4-5.4a1 1 0 0 0 0-1.6l-7.4-5.4c-.7-.5-1.6 0-1.6.8z"/></svg><span id="skipIntroLabel">Skip</span></button>
    </div>
  </div>
  <dialog class="stream-edit-dialog" id="streamEditDialog" aria-labelledby="streamEditTitle">
    <form id="streamEditForm">
      <h2 id="streamEditTitle">Edit stream</h2>
      <label>Stream name <input name="streamName" type="text" maxlength="60" autofocus></label>
      <label id="streamEditTerms">Search terms <input name="query" type="text" aria-describedby="streamEditHint"></label>
      <p id="streamEditHint">Separate multiple terms with commas.</p>
      <p id="streamEditStatus" role="status"></p>
      <div class="stream-edit-actions">
        <button type="button" id="streamEditCancel">Cancel</button>
        <button type="submit" class="tracer-btn">Save changes</button>
      </div>
    </form>
  </dialog>
  ${demoGalleryHtml()}
</div>`;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (src.includes("museum_data") && window.CHI_MUSEUM_DATA) return resolve();
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load " + src)), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Failed to load " + src));
    document.head.appendChild(s);
  });
}

function ensureMuseumData() {
  if (window.CHI_MUSEUM_DATA) return Promise.resolve();
  return loadScript(DATA_SRC);
}

function currentThemeName() {
  return document.documentElement.dataset.theme || "system";
}

function initialLookIdx() {
  return lookIndexForTheme(currentThemeName());
}

export function unmountMuseum() {
  const s = session;
  if (!s) return;
  try {
    if (typeof s.captureSession === "function") museumSessionStash = s.captureSession();
  } catch { /* */ }
  session = null;
  if (s.raf) cancelAnimationFrame(s.raf);
  s.cleanup.forEach((fn) => { try { fn(); } catch { /* */ } });
  try { s.controls?.dispose(); } catch { /* */ }
  try {
    s.scene?.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      const mat = obj.material;
      if (!mat) return;
      const mats = Array.isArray(mat) ? mat : [mat];
      mats.forEach((m) => { try { m.map?.dispose(); m.dispose(); } catch { /* */ } });
    });
  } catch { /* */ }
  try { s.renderer?.dispose(); } catch { /* */ }
  try { s.renderer?.forceContextLoss?.(); } catch { /* */ }
  if (s.renderer?.domElement?.parentNode) s.renderer.domElement.remove();
}

function showFallback(root, err) {
  // No animation to watch and no Skip to press: the landing must not keep the app's navigation hidden.
  root.classList.remove("is-landing");
  const wrap = root.querySelector("#canvas-wrap") || root;
  const msg = document.createElement("div");
  msg.className = "museum-fallback";
  msg.innerHTML = `<div class="card"><h2>Museum of CHI</h2><p>The 3D exhibition could not start on this device${err && err.message ? ` (${escapeText(err.message)})` : ""}.</p><p class="small muted">The floor counts and research topics are still listed in the panel when data is available.</p></div>`;
  wrap.appendChild(msg);
}

function escapeText(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** #289: the booted museum's label-count refresh, for the Works / Topics switch (set at the end of bootMuseum). */
let yearCountsHook = null;
export async function mountMuseum(root, opts = {}) {
  const resumeMuseumSession = Boolean(opts.resume);
  museumProgram = opts.program || null;
  if (session) unmountMuseum();
  if (!root) return;
  if (!self.MOCHI_CONFIG?.museumAvailable) {
    root.classList.remove("is-landing");
    root.replaceChildren();
    const message = document.createElement("section");
    message.className = "card";
    message.innerHTML = "<h2>Museum of CHI</h2><p>This installation has no Museum exhibition configured.</p>";
    root.appendChild(message);
    return;
  }
  try {
    await ensureMuseumData();
  } catch (err) {
    showFallback(root, err);
    throw err;
  }
  if (!window.CHI_MUSEUM_DATA) {
    const err = new Error("CHI_MUSEUM_DATA missing");
    showFallback(root, err);
    throw err;
  }

  const cleanup = [];
  let gestureCaptionReady = false;
  let syncGestureCaption = () => {};
  function on(el, ev, fn, opts) {
    if (!el) return;
    el.addEventListener(ev, fn, opts);
    cleanup.push(() => el.removeEventListener(ev, fn, opts));
  }

  function size() {
    const wrapEl = root.querySelector("#canvas-wrap") || root;
    const w = Math.max(1, wrapEl.clientWidth || root.clientWidth || 390);
    const h = Math.max(1, wrapEl.clientHeight || root.clientHeight || 600);
    return { w, h };
  }

  session = { cleanup, raf: 0, renderer: null, scene: null, controls: null, root };

  // Panel toggle (mobile) — Details lives in the dock; the inspector
  // (stream / specimen) renders inside this same panel, not a second card.
  const panel = root.querySelector(".exhibition-panel");
  const panelHome = root.querySelector("#museum-panel-home");
  const contentToggle = root.querySelector("#museumContentToggle");
  const contentWorksBtn = root.querySelector("#contentWorksBtn");
  const contentStreamsBtn = root.querySelector("#contentStreamsBtn");
  const tabDesc = root.querySelector("#museumTabDesc");
  const demoCaptionEl = root.querySelector("#museumDemoCaption");
  // Focus target when details close (the 3D/Details switch is gone): the active Works/Streams button.
  // The Works/Topics switch is hidden (#245): use the first visible control of the current mode.
  const activeContentBtn = () => root.querySelector(inLanding() ? "#skipIntroBtn" : "#museumListBtn");
  // Two independent axes; each keeps its own value when the other flips.
  let museumView = "3d";
  let museumContent = "works";
  // The landing's last act (#245): the tower in Topics, with one example search played on it. Still the landing.
  let demoActive = false;
  // #288: the landing is now the demo gallery (#museumDemos), an overlay; Works is an ordinary tab again.
  const inLanding = () => demoActive;
  let demoCaption = ""; // what the demo says under the tower
  let demoBeat = ""; // which beat of the demo is playing (demoBeats ids); tick() enlarges what it talks about
  let demoBeatT = 0; // ms into the beat; stands still while paused
  let demoBeatMs = 1;
  const setPanelOpen = (open) => {
    if (!panel) return;
    panel.hidden = !open;
    panel.classList.toggle("open", open);
    syncGestureCaption();
  };
  function syncSwitches() {
    if (contentToggle) contentToggle.dataset.content = museumContent;
    root.classList.toggle("is-streams", museumContent === "streams");
    // Landing (#245): Works is only ever the opening animation, shown without tabs, search or bottom navigation.
    root.classList.toggle("is-landing", inLanding());
    root.classList.toggle("is-demo", demoActive);
    if (tabDesc) tabDesc.textContent = TAB_DESCRIPTIONS[museumContent];
    yearCountsHook?.(); // #289: Topics labels count full papers, Works labels all works
    demoCaptionEl.textContent = demoCaption;
    root.dataset.beat = demoBeat; // CSS: no search bar in the first beat, and the caption's diamond or ball
    [
      [contentWorksBtn, museumContent === "works"],
      [contentStreamsBtn, museumContent === "streams"],
    ].forEach(([btn, on]) => {
      if (!btn) return;
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;
    });
  }
  let togglePlayback = () => {}; // replaced once the animation clock exists
  let setMuseumView = (view) => {
    museumView = normalizeView(view);
    setPanelOpen(museumView === "details");
    root.classList.toggle("is-details", museumView === "details");
    root.classList.toggle("is-3d", museumView !== "details");
    syncSwitches();
  };
  // Replaced once the streams layer exists (see setMuseumContent below).
  let setMuseumContent = (content) => {
    museumContent = normalizeContent(content);
    syncSwitches();
  };
  const setMuseumState = ({ view = museumView, content = museumContent } = {}) => {
    setMuseumContent(content);
    setMuseumView(view);
  };
  const closeSpecimenView = ({ restoreFocus = true } = {}) => {
    const card = root.querySelector("#specimenCard");
    const wasOpen = Boolean(card && card.classList.contains("visible"));
    if (card) card.classList.remove("visible");
    if (panelHome) panelHome.hidden = false;
    if (restoreFocus && wasOpen) {
      requestAnimationFrame(() => activeContentBtn()?.focus());
    }
  };
  const openSpecimenView = ({ worksList = false } = {}) => {
    const card = root.querySelector("#specimenCard");
    if (panelHome) panelHome.hidden = true;
    card?.classList.toggle("is-works-list", worksList);
    if (card) card.classList.add("visible");
    setMuseumView("details");
    requestAnimationFrame(() => {
      const back = root.querySelector("#specimenBackBtn");
      (back?.offsetParent ? back : root.querySelector("#specimenTitle"))?.focus();
    });
  };
  // Start on 3D + Works so the intro (and its gesture caption) are visible.
  setMuseumState(introState());

  const dock = root.querySelector(".control-dock");
  const dockMoreBtn = root.querySelector("#dockMoreBtn");
  const setDockMore = (open) => {
    if (!dock || !dockMoreBtn) return;
    dock.classList.toggle("more-open", open);
    dockMoreBtn.setAttribute("aria-expanded", open ? "true" : "false");
  };
  on(dockMoreBtn, "click", (e) => {
    e.stopPropagation();
    setDockMore(!dock.classList.contains("more-open"));
  });
  on(root, "click", (e) => {
    if (dock && dock.classList.contains("more-open") && !dock.contains(e.target)) setDockMore(false);
  });

  // Replaced once the floor gallery exists: while you are inside a floor, the tower's shortcuts are off.
  let galleryIsOpen = () => false;
  on(window, "keydown", (e) => {
    if (galleryIsOpen()) return;
    if (e.target?.closest?.("#streamEditDialog")) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "Escape") {
      if (dock && dock.classList.contains("more-open")) { setDockMore(false); e.preventDefault(); return; }
      if (root.querySelector("#specimenCard")?.classList.contains("visible")) {
        closeSpecimenView();
        e.preventDefault();
        return;
      }
    } else if (e.key === " " || e.key === "k" || e.key === "K") {
      // Space on a focused button, link or switch must activate it (#207); the shortcut is for the scene itself.
      if (e.target && e.target.closest && e.target.closest('button, a[href], [role="button"], [role="radio"], [role="tab"], [role="slider"], [role="link"], [contenteditable="true"], summary')) return;
      e.preventDefault();
      togglePlayback();
    } else if (e.key === "Home") {
      document.getElementById("fullTowerBtn")?.click();
    } else if (/^[1-5]$/.test(e.key)) {
      const btn = root.querySelector(`[data-floor-idx="${Number(e.key) - 1}"]`);
      btn?.click();
    }
  });

  const DATA = window.CHI_MUSEUM_DATA;

  try {
    bootMuseum();
  } catch (err) {
    showFallback(root, err);
    console.error(err);
    return;
  }

  // bootMuseum is inlined below as the original body, using DATA already in scope.
  function bootMuseum() {
// Saved papers and papers by starred researchers get a bookmark beside their marker.
const savedBookmarks = new Map();
const savedBookmarkOffset = new THREE.Vector3();
let sceneLabelBase = "";
let savedArtifactMarkers = null; // [{ mesh, paper }] one per distinct sample on the Works floors, built once
let savedListSig = "";
const savedStatusTimers = new WeakMap();
// =========================================================================
// 1. EASING & CONSTANTS (Calm, 11.2-Second Coordinated Assembly)
// =========================================================================
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smoother = (x) => {
  const t = clamp(x);
  return t * t * t * (t * (6 * t - 15) + 10);
};
const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);

const T_TOTAL = 11.2;
const FLOOR_Y = [0, 4.4, 8.8, 13.4, 18.2];
// Volume-proportional expanding footprint (2023: 1,548 -> 2024: 1,756 -> 2025: 2,407 -> 2026: 2,782 -> 2027* Projected: ~3,200+)
const FLOOR_R = [6.4, 7.6, 10.2, 12.6, 14.8];
// #289: Topics strands stand this far from the centre (world units) plus this share of the floor's radius at their
// busiest floor (was 2.0 + 0.36 R): wider apart, still inside each floor with their rings.
const STREAM_R0 = 3.6;
const STREAM_RK = 0.42;
const FLOOR_H = [3.85, 3.85, 4.05, 4.25, 4.15];

// Coordinated floor-by-floor windows completing within 11.2 seconds
const FLOOR_WINDOWS = [
  { start: 0.8, end: 2.7 },  // F1 2023 Hamburg
  { start: 2.5, end: 4.4 },  // F2 2024 Honolulu
  { start: 4.2, end: 6.2 },  // F3 2025 Yokohama
  { start: 6.0, end: 8.2 },  // F4 2026 Barcelona
  { start: 8.0, end: 10.3 }, // F5 2027 Future Sandbox
];

const CAT_MAP = Object.fromEntries(DATA.categories.map((c) => [c.key, c]));

// =========================================================================
// 2. THREE.JS STABLE ISOMETRIC ORTHOGRAPHIC SCENE (Museum Gallery Lighting)
// =========================================================================
const wrap = document.getElementById("canvas-wrap");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(size().w, size().h);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#efeee9");
scene.fog = new THREE.Fog("#efeee9", 95, 220);

// True Orthographic Isometric Camera with generous negative space
const FRUSTUM_BASE = 27.5;
const DESK_KEY_PX = 316; // #289: the desktop topics list (300 px wide, 16 px from the edge)
const DESK_STRETCH = 1.35; // #289: desktop tower drawn taller (floors pulled apart), same width
const DESK_LABEL_W = 130; // #289: room for the floor labels' column on a desktop
const TOWER_HALF_W = 22; // #289: half the tower's drawn width in world units (the CHI'27 roof), home view
// Portrait screens (phones) would clip the tower's sides, so below MIN_ASPECT the
// vertical span grows and the whole tower stays in frame.
const MIN_ASPECT = 0.95;
let towerCoverPx = 0; // phone app: how much of the canvas the search bar and the stream grid cover, from the bottom
const isPhone = () => size().w <= 640 && size().h >= size().w;
/**
 * Phone: how much smaller the tower is drawn, how far its floors are pulled apart, and how many px it moves up.
 * Neither a needle nor a slab: the floors are pulled apart 1.6 times (was 1.5–2, then 1.25), and the tower is scaled to fit
 * the room above the search bar. The numbers are the tower on a 390 px screen at zoom 1: 0.8 of the screen wide,
 * 60 + 180 x stretch px tall, its base 44 + 82 x stretch px under the middle of the canvas.
 */
const TOWER_STRETCH = 1.6;
const PHONE_LIFT_PX = 56;
function phoneFrame() {
  if (inLanding()) return { shrink: 1.23, stretch: TOWER_STRETCH, up: 135 };
  const { w, h } = size();
  const u = w / 390;
  // #289: the bottom PHONE_LIFT_PX is kept for the list button, so it never covers CHI'23; the tower shrinks to fit.
  const base = h - towerCoverPx - 8 - PHONE_LIFT_PX;
  const room = Math.max(60, base - 52);
  const wide = (0.8 * w) / (w - 170);
  const stretch = TOWER_STRETCH;
  const shrink = Math.max(wide, ((60 + 180 * stretch) * u) / room);
  return { shrink, stretch, up: h / 2 + ((44 + 82 * stretch) * u) / shrink - base };
}
function makeOrthoBounds() {
  const { w, h } = size();
  const aspect = w / h;
  // Phone (#245): a smaller tower set to the left leaves the right edge for the floor labels.
  const phone = isPhone();
  let halfH = (aspect < MIN_ASPECT ? FRUSTUM_BASE * (MIN_ASPECT / aspect) : FRUSTUM_BASE) * (phone ? phoneFrame().shrink : 1);
  // #289 desktop (phones unchanged): the topics list takes the right DESK_KEY_PX. The tower and its floor labels are one
  // group centred in the room left of it; when that room is narrow, the tower is drawn smaller so neither overlaps.
  const desk = !phone && !inLanding() && w >= 900;
  let deskPan = 0;
  if (desk) {
    const room = w - DESK_KEY_PX - 24;
    halfH = Math.max(halfH, (TOWER_HALF_W * h) / (room - DESK_LABEL_W - 16));
    const towerHalfPx = (TOWER_HALF_W * h) / (2 * halfH);
    const group = 2 * towerHalfPx + 16 + DESK_LABEL_W;
    const groupLeft = 24 + Math.max(0, (room - group) / 2);
    deskPan = ((w / 2 - (groupLeft + towerHalfPx)) * 2 * halfH * aspect) / w;
    root?.style.setProperty("--floor-label-right", `${Math.round(w - (groupLeft + group))}px`);
  }
  const halfW = halfH * aspect;
  // Portrait phones only: shift so the floor labels have the right edge. Landscape stays centered (#183).
  // #289: the tower sits a little left of centre (70 px on a phone, was 165), so the right-aligned floor labels
  // overlap its edge only a little.
  const pan = phone && !inLanding() ? (halfW * 70) / w : towerPanX(w, h) + (phone ? halfW * 0.3 : 0);
  return {
    left: -halfW + pan + deskPan,
    right: halfW + pan + deskPan,
    top: halfH,
    bottom: -halfH,
  };
}

const ob = makeOrthoBounds();
const camera = new THREE.OrthographicCamera(ob.left, ob.right, ob.top, ob.bottom, -120, 320);
const HOME_POS = new THREE.Vector3(46, 35, 46);
const HOME_TGT = new THREE.Vector3(0, 10.6, 0);
camera.position.copy(HOME_POS);
camera.zoom = 1.0;
camera.updateProjectionMatrix();

let catSplit = 0;
function applyCameraFrame() {
  const b = makeOrthoBounds();
  // Phone + a chosen category: slide the tower down into the open lower half.
  // Phone: the tower stands above what covers the bottom of the canvas: the landing's counts and Skip row (#245),
  // or the app's search bar and stream grid.
  const phone = isPhone();
  const frame = phoneFrame();
  const up = phone ? (frame.up / size().h) * (b.top - b.bottom) : 0;
  // Floors under 28 px apart are too close for two lines each: the labels keep their first line.
  root.classList.toggle("is-tower-small", phone && (32 * frame.stretch * size().w) / 390 / frame.shrink < 28);
  // The floors are pulled apart a little (TOWER_STRETCH on phones, 1.12 on the landing): not too narrow, not too wide.
  museumRoot.scale.y = phone ? frame.stretch : inLanding() ? 1.12 : size().w >= 900 ? DESK_STRETCH : 1;
  museumRoot.position.y = HOME_TGT.y * (1 - museumRoot.scale.y);
  const shift = catSplit * b.top * 0.46 - up;
  camera.left = b.left;
  camera.right = b.right;
  camera.top = b.top + shift;
  camera.bottom = b.bottom + shift;
  if (!inLanding() && (catSplit === 0 || catSplit === 1)) keepRoofBelowTabs();
  camera.updateProjectionMatrix();
}
// #289: the roof never rises under the Works / Topics tabs, at any window size: the view drops until it clears
// them, and zooms out if the bottom of the canvas has no room left. Measured from the home view.
const TABS_GAP_PX = 10;
let roofBox = null;
let roofBoxAt = 0;
const _roofCam = camera.clone();
const _roofPt = new THREE.Vector3();
function keepRoofBelowTabs() {
  const tabs = root.querySelector("#museumContentToggle");
  const wrapEl = root.querySelector("#canvas-wrap") || root;
  if (!tabs || !tabs.getClientRects().length) return;
  const { h } = size();
  const minPx = tabs.getBoundingClientRect().bottom - wrapEl.getBoundingClientRect().top + TABS_GAP_PX;
  if (minPx <= 0 || minPx > h / 2) return;
  // The tower's box, in its own units (the stretch is applied below). The floors and the forecast roof are built after
  // the first frame, so it is re-measured, but at most every 250 ms: a drag-resize fires this on every step.
  const now = performance.now();
  if (!roofBox || now - roofBoxAt > 250) {
    museumRoot.updateMatrixWorld(true);
    const wb = new THREE.Box3().setFromObject(museumRoot);
    if (wb.isEmpty()) return;
    const sy0 = museumRoot.scale.y || 1;
    const py0 = museumRoot.position.y;
    roofBox = new THREE.Box3(new THREE.Vector3(wb.min.x, (wb.min.y - py0) / sy0, wb.min.z), new THREE.Vector3(wb.max.x, (wb.max.y - py0) / sy0, wb.max.z));
    roofBoxAt = now;
  }
  const towerBoxLocal = roofBox;
  const screenYs = () => {
    _roofCam.copy(camera);
    _roofCam.position.copy(HOME_POS);
    _roofCam.zoom = 1;
    _roofCam.lookAt(HOME_TGT);
    _roofCam.updateProjectionMatrix();
    _roofCam.updateMatrixWorld();
    let top = Infinity;
    let bottom = -Infinity;
    const bx = towerBoxLocal;
    const sy = museumRoot.scale.y || 1;
    const py = museumRoot.position.y;
    for (const x of [bx.min.x, bx.max.x]) for (const y of [bx.min.y, bx.max.y]) for (const z of [bx.min.z, bx.max.z]) {
      _roofPt.set(x, y * sy + py, z).project(_roofCam);
      const px = ((1 - _roofPt.y) / 2) * h;
      top = Math.min(top, px);
      bottom = Math.max(bottom, px);
    }
    return { top, bottom };
  };
  for (let pass = 0; pass < 2; pass++) {
    const { top, bottom } = screenYs();
    const need = minPx - top;
    if (need <= 0.5) return;
    const perPx = (camera.top - camera.bottom) / h;
    const room = Math.max(0, h - 8 - bottom);
    const drop = Math.min(need, room);
    camera.top += drop * perPx;
    camera.bottom += drop * perPx;
    if (drop < need) {
      // Not enough room below: zoom out about the bottom edge, so the tower's span fits between the tabs and the bottom.
      const span = Math.max(1, bottom + drop - (top + drop));
      const k = Math.min(1.6, (span + (need - drop)) / span);
      const cx = (camera.left + camera.right) / 2;
      camera.left = cx + (camera.left - cx) * k;
      camera.right = cx + (camera.right - cx) * k;
      camera.top = camera.bottom + (camera.top - camera.bottom) * k;
    }
  }
}
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
function syncViewTouch() {
  const details = museumView === "details";
  root.classList.toggle("is-details", details);
  root.classList.toggle("is-3d", !details);
  // In Details, don't let OrbitControls steal two-finger pinch (it sets
  // canvas style.touchAction = "none" on connect and preventDefault on touch).
  controls.enabled = !details;
  controls.enableZoom = !details;
  if (renderer && renderer.domElement) {
    renderer.domElement.style.touchAction = details ? "pan-x pan-y pinch-zoom" : "none";
  }
}
syncViewTouch();
controls.dampingFactor = 0.065;
controls.minZoom = 0.65;
controls.maxZoom = 4.2;
controls.maxPolarAngle = Math.PI * 0.56;
controls.minPolarAngle = Math.PI * 0.14;
controls.target.copy(HOME_TGT);
controls.update();

// Luminous Museum Exhibition Lighting (bright warm fill so undersides never turn muddy grey)
const hemiLight = new THREE.HemisphereLight(0xffffff, 0xf2f0ea, 1.45);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfffcf7, 1.15);
keyLight.position.set(36, 56, 26);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
const sb = 28;
keyLight.shadow.camera.left = -sb;
keyLight.shadow.camera.right = sb;
keyLight.shadow.camera.top = sb;
keyLight.shadow.camera.bottom = -sb;
keyLight.shadow.camera.near = 10;
keyLight.shadow.camera.far = 150;
keyLight.shadow.bias = -0.0004;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xeef4fb, 0.75);
fillLight.position.set(-34, 24, -28);
scene.add(fillLight);

const underFillLight = new THREE.DirectionalLight(0xffffff, 0.45);
underFillLight.position.set(0, -30, 10);
scene.add(underFillLight);

const museumRoot = new THREE.Group();
scene.add(museumRoot);

// =========================================================================
// 3. ARCHITECTURAL DATUM PLANE & SLENDER FLOATING BASE PIERS
// =========================================================================
const datumGroup = new THREE.Group();
const datumMaterials = [];

// Base circles use the same ink as the floor outlines (day 0xb5b1a7 @ 0.36, and the matching stone and night values).
const ringMat = new THREE.LineBasicMaterial({ color: 0xb5b1a7, transparent: true, opacity: 0 });
datumMaterials.push({
  mat: ringMat,
  maxOp: 0.36,
  day: { color: 0xb5b1a7, op: 0.36 },
  stone: { color: 0x46628a, op: 0.24 },
  night: { color: 0x6f87ad, op: 0.52 },
});
[7.2, 11.2, 15.2].forEach((rad) => {
  const pts = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * rad, -1.35, Math.sin(a) * rad));
  }
  datumGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat));
});

const axisMat = new THREE.LineBasicMaterial({ color: 0xa6adb8, transparent: true, opacity: 0 });
datumMaterials.push({ mat: axisMat, maxOp: 0.20 });
[-17, 17].forEach((s) => {
  datumGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-s, -1.35, 0), new THREE.Vector3(s, -1.35, 0)]), axisMat));
  datumGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -1.35, -s), new THREE.Vector3(0, -1.35, s)]), axisMat));
});

museumRoot.add(datumGroup);

// =========================================================================
// 4. BUILD 5 UNIFIED ARCHITECTURAL FLOORS + AGGREGATE VOLUMES + SEMANTIC ARTIFACTS
// =========================================================================
const STONE_PALETTE = [
  new THREE.Color("#fbfaf7"), // F1 2023 luminous alabaster
  new THREE.Color("#faf9f5"), // F2 2024 pale warm limestone
  new THREE.Color("#f8f7f3"), // F3 2025 architectural white stone
  new THREE.Color("#fcfbf8"), // F4 2026 bright gallery marble
  new THREE.Color("#edf5fc"), // F5 2027 translucent sky glass sandbox
];

const floorGroups = []; // { group, y0, materials: [{mat, baseOp, isShell, catKey, isArtifact}], plaques, artifactGroup }
const pickables = [];

function addEdges(mesh, edgeColor, op, recordArr, catKey = null, isShell = true, nightEdgeColor = null, nightOp = null, stoneEdgeColor = null, stoneOp = null) {
  const eg = new THREE.EdgesGeometry(mesh.geometry, 24);
  mesh.add(edgeLines(eg, edgeColor, op, recordArr, catKey, isShell, nightEdgeColor, nightOp, stoneEdgeColor, stoneOp));
}

/** Just the lines that matter (an outline, a few corners) instead of every edge of every box. pts: [[x,y,z], ...] in pairs. */
function addLines(parent, pts, ...style) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pts.flat(), 3));
  parent.add(edgeLines(geo, ...style));
}
/** A closed rectangle at height y, half-size hw x hd, as line-segment pairs. */
const rectPts = (hw, hd, y) => {
  const c = [[-hw, y, -hd], [hw, y, -hd], [hw, y, hd], [-hw, y, hd]];
  return c.flatMap((p, i) => [p, c[(i + 1) % 4]]);
};

function edgeLines(geo, edgeColor, op, recordArr, catKey = null, isShell = true, nightEdgeColor = null, nightOp = null, stoneEdgeColor = null, stoneOp = null) {
  const em = new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0 });
  const line = new THREE.LineSegments(geo, em);
  recordArr.push({
    mat: em,
    baseOp: op,
    dayOp: op,
    stoneOp: stoneOp !== null ? stoneOp : op,
    nightOp: nightOp !== null ? nightOp : op,
    dayColor: new THREE.Color(edgeColor),
    stoneColor: stoneEdgeColor !== null ? new THREE.Color(stoneEdgeColor) : new THREE.Color(edgeColor),
    nightColor: nightEdgeColor !== null ? new THREE.Color(nightEdgeColor) : new THREE.Color(edgeColor),
    isShell,
    isEdge: true,
    catKey,
    isArtifact: false,
  });
  return line;
}


// Each floor's caption steps further right, so the five read as separate lines beside the tower (#245).
const PLAQUE_STEP_X = 1.0;
function plaqueSizeFactor() {
  // Enlarged in-scene floor captions (#245: people missed them at the original size).
  return size().w <= 640 ? 1.8 : 1.35;
}

// Live stream-year counts for 3D plaques (null = all-CHI totals). Set after stream focus exists.
const plaqueStream = { counts: null };

function makeMinimalPlaque(fl, y, R, fi) {
  const c = document.createElement("canvas");
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;

  function redraw(lookKey) {
    const isNight = lookKey === "night";
    const isStone = lookKey === "stone";
    const factor = plaqueSizeFactor();
    const W = Math.round(640 * factor);
    const H = Math.round(116 * factor);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const sc = c.width / 640;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);

    ctx.save();
    if (isNight) {
      ctx.shadowColor = "rgba(8, 12, 20, 0.94)";
      ctx.shadowBlur = 10 * sc;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 1 * sc;
    }

    // Subtle architectural leader line + dot on the left edge
    const lineCol = isStone
      ? (fl.isFuture ? "rgba(255, 95, 5, 0.90)" : "rgba(19, 41, 75, 0.58)")
      : fl.isFuture
      ? (isNight ? "rgba(147, 197, 253, 0.92)" : "rgba(61, 111, 163, 0.78)")
      : (isNight ? "rgba(226, 232, 240, 0.78)" : "rgba(42, 46, 54, 0.45)");
    ctx.strokeStyle = lineCol;
    ctx.fillStyle = isStone ? "#FF5F05" : lineCol;
    ctx.lineWidth = 2.5 * sc;
    ctx.beginPath();
    ctx.arc(10 * sc, 58 * sc, 4.5 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14 * sc, 58 * sc);
    ctx.lineTo(54 * sc, 58 * sc);
    ctx.stroke();

    ctx.fillStyle = isStone
      ? (fl.isFuture ? "#D94B00" : "#13294B")
      : fl.isFuture
      ? (isNight ? "#a5d4ff" : "#346598")
      : (isNight ? "#ffffff" : "#1c2026");
    ctx.font = `600 ${29 * sc}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.fillText(
      fl.isFuture ? `F${fl.floor} · Predicted CHI ${fl.year}` : `F${fl.floor} · CHI ${fl.year} ${fl.city}`,
      66 * sc,
      52 * sc
    );

    ctx.fillStyle = isStone
      ? (fl.isFuture ? "rgba(217, 75, 0, 0.86)" : "rgba(50, 74, 109, 0.88)")
      : fl.isFuture
      ? (isNight ? "rgba(191, 222, 255, 0.94)" : "rgba(52, 101, 152, 0.85)")
      : (isNight ? "rgba(226, 234, 244, 0.92)" : "rgba(75, 82, 96, 0.84)");
    ctx.font = `500 ${21 * sc}px ui-monospace, monospace`;
    ctx.fillText(
      plaqueSubtitle({
        isFuture: Boolean(fl.isFuture),
        papers: fl.counts.papers,
        works: fl.total,
        streamSelected: Array.isArray(plaqueStream.counts),
        streamCount: Array.isArray(plaqueStream.counts) ? plaqueStream.counts[fi] : 0,
      }),
      66 * sc,
      85 * sc
    );
    ctx.restore();
    tex.needsUpdate = true;
  }
  redraw("day");

  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthTest: false });
  const sp = new THREE.Sprite(mat);
  // Left-anchor sprite so it extends cleanly outward into open space to the right of the building
  sp.center.set(0, 0.5);
  const factor = plaqueSizeFactor();
  sp.scale.set(9.6 * factor, 1.74 * factor, 1);
  sp.position.set(R + 1.1, y + 1.9, 0);
  sp.renderOrder = 20;
  return { sprite: sp, mat, R, redraw, canvas: c };
}


DATA.floors.forEach((fl, fi) => {
  const y0 = FLOOR_Y[fi];
  const R = FLOOR_R[fi];
  const prevR = fi > 0 ? FLOOR_R[fi - 1] : 5.0;
  const H = FLOOR_H[fi];
  const isFuture = Boolean(fl.isFuture);

  const fg = new THREE.Group();
  fg.position.y = y0 - 1.8;
  fg.visible = false;
  museumRoot.add(fg);

  const mats = [];

  // 1) Cantilever Struts underneath overhang (F2..F5) — delicate architectural brackets
  if (fi >= 1) {
    const strutMat = new THREE.MeshStandardMaterial({
      color: isFuture ? 0xc8dff4 : 0xebe8e1,
      roughness: isFuture ? 0.25 : 0.6,
      metalness: 0.04,
      transparent: true,
      opacity: 0,
    });
    mats.push({
      mat: strutMat,
      baseOp: isFuture ? 0.28 : 0.72,
      dayOp: isFuture ? 0.28 : 0.72,
      stoneOp: isFuture ? 0.36 : 0.68,
      nightOp: isFuture ? 0.42 : 0.56,
      dayColor: new THREE.Color(isFuture ? 0xc8dff4 : 0xebe8e1),
      stoneColor: new THREE.Color(isFuture ? 0xff9d66 : 0xd0d8e4),
      nightColor: new THREE.Color(isFuture ? 0x5c94cc : 0x3b4d6b),
      isShell: true,
      isEdge: false,
      catKey: null,
      isArtifact: false,
    });
    const dx = R - prevR;
    const dy = 1.65;
    const len = Math.hypot(dx, dy);
    const tilt = Math.atan2(dx, dy);
    for (let s = 0; s < 8; s++) {
      const a = (s / 8) * Math.PI * 2 + Math.PI / 8;
      const mr = (prevR + R) * 0.5 - 0.3;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, len, 8), strutMat);
      m.position.set(Math.cos(a) * mr, -dy * 0.46, Math.sin(a) * mr);
      m.rotation.set(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt);
      fg.add(m);
    }
  }

  // 2) Luminous Translucent Floor Slab + Ceiling Cornice (alabaster by day, smoked glass slate by night)
  const slabMat = new THREE.MeshStandardMaterial({
    color: STONE_PALETTE[fi],
    roughness: isFuture ? 0.16 : 0.52,
    metalness: 0.02,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const slabOp = isFuture ? 0.16 : 0.56;
  mats.push({
    mat: slabMat,
    baseOp: slabOp,
    dayOp: slabOp,
    stoneOp: isFuture ? 0.16 : 0.54,
    nightOp: isFuture ? 0.14 : 0.22,
    dayColor: STONE_PALETTE[fi].clone(),
    stoneColor: new THREE.Color(isFuture ? "#e4eef8" : "#f7f3eb"),
    nightColor: new THREE.Color(isFuture ? "#1c3556" : "#1d2638"),
    isShell: true,
    isEdge: false,
    catKey: null,
    isArtifact: false,
  });

  // Build clean hollow courtyard ring (4 perimeter floor beams forming open central atrium)
  const atriumHalf = fi === 0 ? 2.4 : Math.max(2.6, R * 0.34);
  const wingW = R - atriumHalf;
  const slabParts = [
    { w: R * 2, d: wingW, x: 0, z: atriumHalf + wingW / 2 },
    { w: R * 2, d: wingW, x: 0, z: -(atriumHalf + wingW / 2) },
    { w: wingW, d: atriumHalf * 2, x: atriumHalf + wingW / 2, z: 0 },
    { w: wingW, d: atriumHalf * 2, x: -(atriumHalf + wingW / 2), z: 0 },
  ];
  slabParts.forEach((sp) => {
    const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(sp.w, 0.28, sp.d), slabMat);
    floorMesh.position.set(sp.x, 0, sp.z);
    fg.add(floorMesh);

    // Delicate roof fascia rim on top of each floor
    const roofMesh = new THREE.Mesh(new THREE.BoxGeometry(sp.w + 0.25, 0.16, sp.d + 0.25), slabMat);
    roofMesh.position.set(sp.x, H, sp.z);
    fg.add(roofMesh);
  });
  // Clean outlines: the slab's outer edge and atrium edge (not the edges of its 4 parts), and the roof's outer rim.
  addLines(fg, [...rectPts(R, R, 0.14), ...rectPts(atriumHalf, atriumHalf, 0.14)],
    isFuture ? 0x6798cc : 0xb5b1a7, isFuture ? 0.52 : 0.36, mats, null, true, isFuture ? 0x8cc5ff : 0x6f87ad, isFuture ? 0.80 : 0.52, isFuture ? 0xff5f05 : 0x13294b, isFuture ? 0.56 : 0.30);
  addLines(fg, rectPts(R + 0.125, R + 0.125, H + 0.08),
    isFuture ? 0x6798cc : 0xc0bcb2, isFuture ? 0.48 : 0.30, mats, null, true, isFuture ? 0x8cc5ff : 0x5c7296, isFuture ? 0.72 : 0.42, isFuture ? 0xff5f05 : 0x1d58a7, isFuture ? 0.48 : 0.24);

  // 3) Crystal-Clear Curtain Glass Facade (ultra-light glazing so interior volumes & ribbons stay crisp!)
  const glassMat = new THREE.MeshStandardMaterial({
    color: isFuture ? 0xd8ebfc : 0xffffff,
    roughness: 0.12,
    metalness: 0.04,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  mats.push({
    mat: glassMat,
    baseOp: isFuture ? 0.08 : 0.06,
    dayOp: isFuture ? 0.08 : 0.06,
    stoneOp: isFuture ? 0.08 : 0.05,
    nightOp: isFuture ? 0.07 : 0.03,
    dayColor: new THREE.Color(isFuture ? 0xd8ebfc : 0xffffff),
    stoneColor: new THREE.Color(isFuture ? 0xffe4d4 : 0xf2f5fa),
    nightColor: new THREE.Color(isFuture ? 0x3b6ea6 : 0x26354d),
    isShell: true,
    isEdge: false,
    catKey: null,
    isArtifact: false,
  });
  const glassHull = new THREE.Mesh(new THREE.BoxGeometry(R * 1.96, H - 0.3, R * 1.96), glassMat);
  glassHull.position.y = H * 0.5;
  fg.add(glassHull);
  const gc = R * 0.98;
  addLines(fg, [[-gc, 0.15, -gc], [-gc, H - 0.15, -gc], [gc, 0.15, -gc], [gc, H - 0.15, -gc], [gc, 0.15, gc], [gc, H - 0.15, gc], [-gc, 0.15, gc], [-gc, H - 0.15, gc]],
    isFuture ? 0x6798cc : 0xb2becb, isFuture ? 0.48 : 0.28, mats, null, true, isFuture ? 0x80bdff : 0x506587, isFuture ? 0.72 : 0.40, isFuture ? 0xe8590c : 0x46628a, isFuture ? 0.52 : 0.24);

  // 4) Fine Structural Mullions / Columns (light architectural rhythm)
  const colMat = new THREE.MeshStandardMaterial({
    color: isFuture ? 0x8bb4de : 0xe6e3dc,
    roughness: 0.45,
    metalness: 0.04,
    transparent: true,
    opacity: 0,
  });
  mats.push({
    mat: colMat,
    baseOp: isFuture ? 0.36 : 0.72,
    dayOp: isFuture ? 0.36 : 0.72,
    stoneOp: isFuture ? 0.42 : 0.66,
    nightOp: isFuture ? 0.46 : 0.54,
    dayColor: new THREE.Color(isFuture ? 0x8bb4de : 0xe6e3dc),
    stoneColor: new THREE.Color(isFuture ? 0xff7b33 : 0x8da0bc),
    nightColor: new THREE.Color(isFuture ? 0x639cd6 : 0x415473),
    isShell: true,
    isEdge: false,
    catKey: null,
    isArtifact: false,
  });
  const colN = 3; // corner, middle, (next corner = the next side's first): 8 columns a floor, the same on every floor
  for (let side = 0; side < 4; side++) {
    for (let c = 0; c < colN - 1; c++) {
      const u = -R + 0.45 + (c / (colN - 1)) * (R * 2 - 0.9);
      const x = side === 0 ? u : side === 1 ? R - 0.45 : side === 2 ? -u : -(R - 0.45);
      const z = side === 0 ? R - 0.45 : side === 1 ? -u : side === 2 ? -(R - 0.45) : u;
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.18, H - 0.25, 0.18), colMat);
      col.position.set(x, H * 0.5, z);
      col.castShadow = !isFuture;
      fg.add(col);
    }
  }

  // 5) MEANINGFUL AGGREGATE CATEGORY VOLUMES (Proportional architectural gallery wings inside each floor)
  // Arranged cleanly in 6 calm gallery sectors around the atrium so floor composition is legible!
  const aggRingR = atriumHalf + wingW * 0.52;
  const floorMaxCat = Math.max(1, fl.counts.papers);

  DATA.categories.forEach((cat, ci) => {
    const count = fl.counts[cat.key] || 0;
    if (!count) return;
    const share = count / Math.max(1, fl.total);
    const angle = (ci / DATA.categories.length) * Math.PI * 2 + Math.PI / 6;

    // Height & width proportionally encode real category volume on this floor
    const volH = clamp(0.65 + Math.sqrt(share) * 2.55, 0.65, H - 0.85);
    const volW = clamp(1.3 + (count / floorMaxCat) * (R * 0.48), 1.3, R * 0.62);
    const volD = clamp(0.85 + share * 2.4, 0.85, Math.max(1.2, wingW * 0.52));

    const catColor = new THREE.Color(cat.color);
    const volMat = new THREE.MeshStandardMaterial({
      color: catColor,
      emissive: catColor,
      emissiveIntensity: 0.0,
      roughness: cat.key === "demos" ? 0.22 : 0.48,
      metalness: 0.06,
      transparent: true,
      opacity: 0,
    });
    const baseOp = isFuture ? 0.34 : cat.key === "demos" ? 0.72 : 0.86;
    mats.push({ mat: volMat, baseOp, isShell: false, catKey: cat.key, isArtifact: false });

    const aggMesh = new THREE.Mesh(new THREE.BoxGeometry(volW, volH, volD), volMat);
    aggMesh.position.set(Math.cos(angle) * aggRingR, 0.16 + volH * 0.5, Math.sin(angle) * aggRingR);
    aggMesh.rotation.y = -angle + Math.PI / 2;
    aggMesh.castShadow = !isFuture;
    aggMesh.receiveShadow = true;
    addEdges(aggMesh, isFuture ? 0x7aaae0 : 0xffffff, 0.28, mats, cat.key, false);

    aggMesh.userData.pick = {
      kind: "aggregate",
      floorIdx: fi,
      catKey: cat.key,
      sampleIdx: 0,
    };
    fg.add(aggMesh);
    pickables.push(aggMesh);

    // 6) SEMANTIC-ZOOM INDIVIDUAL RESEARCH ARTIFACT MONOLITHS (revealed only when zooming in or selecting floor/category!)
    const samples = fl.samples[cat.key] || [];
    const artCount = Math.min(8, Math.max(3, Math.round(share * 18)));
    const artMat = new THREE.MeshStandardMaterial({
      color: catColor.clone().lerp(new THREE.Color("#ffffff"), 0.18),
      emissive: catColor,
      emissiveIntensity: 0.08,
      roughness: 0.35,
      metalness: 0.08,
      transparent: true,
      opacity: 0,
    });
    mats.push({ mat: artMat, baseOp: isFuture ? 0.55 : 0.94, isShell: false, catKey: cat.key, isArtifact: true });

    for (let ai = 0; ai < artCount; ai++) {
      const offsetAlong = ((ai + 0.5) / artCount - 0.5) * (volW + 1.4);
      const localPos = new THREE.Vector3(offsetAlong, 0.58, volD * 0.5 + 0.42);
      localPos.applyAxisAngle(new THREE.Vector3(0, 1, 0), -angle + Math.PI / 2);
      const artMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.88, 0.12), artMat);
      artMesh.position.set(
        Math.cos(angle) * aggRingR + localPos.x,
        0.16 + 0.46,
        Math.sin(angle) * aggRingR + localPos.z
      );
      artMesh.rotation.y = -angle + Math.PI / 2;
      artMesh.userData.pick = {
        kind: "artifact",
        floorIdx: fi,
        catKey: cat.key,
        sampleIdx: ai % Math.max(1, samples.length),
      };
      fg.add(artMesh);
      pickables.push(artMesh);
    }
  });

  // Floor 5 (2027 Future Sandbox): delicate translucent skylight wireframe crown
  if (isFuture) {
    const crownMat = new THREE.LineBasicMaterial({ color: 0x5c8cc7, transparent: true, opacity: 0 });
    mats.push({
      mat: crownMat,
      baseOp: 0.55,
      dayOp: 0.55,
      stoneOp: 0.62,
      nightOp: 0.82,
      dayColor: new THREE.Color(0x5c8cc7),
      stoneColor: new THREE.Color(0xff5f05),
      nightColor: new THREE.Color(0x8cc5ff),
      isShell: true,
      isEdge: true,
      catKey: null,
      isArtifact: false,
    });
    const crownGeo = new THREE.EdgesGeometry(new THREE.CylinderGeometry(R * 0.48, R * 0.86, 2.2, 8, 1, true));
    const crownLines = new THREE.LineSegments(crownGeo, crownMat);
    crownLines.position.y = H + 1.1;
    crownLines.rotation.y = Math.PI / 8;
    fg.add(crownLines);
  }

  const plaque = makeMinimalPlaque(fl, y0, R, fi);
  plaque.sprite.userData.plaqueFloorIdx = fi;
  museumRoot.add(plaque.sprite);

  floorGroups.push({
    floorIdx: fi,
    group: fg,
    y0,
    mats,
    plaque,
  });
});

// =========================================================================
// 5. RESEARCH EVOLUTION MODE — GROUNDED ILLUMINATED THEMATIC RIBBONS (2023 -> 2027)
// =========================================================================
const evolutionGroup = new THREE.Group();
evolutionGroup.visible = false;
museumRoot.add(evolutionGroup);

const evolutionRibbons = []; // { id, data, stemSegments, nodes: [{mesh, mat, floorIdx, style}] }
const evolutionPickables = [];

function streamMetaList() {
  return (DATA.evolution || []).map((ev) => ({
    id: ev.id,
    short: ev.short,
    color: ev.color,
    theoryId: ev.studioTheoryId || ev.theoryId || null,
  }));
}

function makeMuseumRing(style, nodeR, col, { future = false } = {}) {
  if (style === "hollow") {
    const curve = new THREE.EllipseCurve(0, 0, nodeR, nodeR, 0, Math.PI * 2, false, 0);
    const pts = curve.getPoints(64).map((p) => new THREE.Vector3(p.x, p.y, 0));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new THREE.LineLoop(geo, mat);
    mesh.rotation.x = Math.PI / 2;
    return { mesh, mat, style, isLine: true, baseOp: future ? 0.5 : 0.8 };
  }
  const mat = new THREE.MeshStandardMaterial({
    color: col,
    emissive: col,
    emissiveIntensity: 0.72,
    roughness: 0.2,
    metalness: 0.1,
    transparent: true,
    opacity: 0,
  });
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(nodeR, 0.085, 12, 32), mat);
  mesh.rotation.x = Math.PI / 2;
  return { mesh, mat, style, isLine: false, baseOp: future ? 0.42 : 0.92 };
}

function makeMuseumStemSegment(p0, p1, style, col, { isFuture = false, radius = 0.14 } = {}) {
  const mid = p0.clone().lerp(p1, 0.5);
  if (isFuture) mid.y += 0.35;
  const curve = new THREE.CatmullRomCurve3([p0.clone(), mid, p1.clone()]);
  if (style === "hollow") {
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(28));
    const mat = new THREE.LineBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new THREE.Line(geo, mat);
    mesh.renderOrder = isFuture ? 8 : 9;
    return { mesh, mat, geo, curve, style, isLine: true, isFuture, totalIdx: 0, baseOp: isFuture ? 0.4 : 0.7 };
  }
  const geo = new THREE.TubeGeometry(curve, isFuture ? 24 : 32, radius, 12, false);
  const totalIdx = geo.index ? geo.index.count : geo.attributes.position.count;
  const mat = new THREE.MeshStandardMaterial({
    color: col,
    emissive: col,
    emissiveIntensity: isFuture ? 0.45 : 0.65,
    roughness: 0.22,
    metalness: 0.05,
    transparent: true,
    opacity: 0.85,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = isFuture ? 8 : 9;
  return { mesh, mat, geo, curve, style, isLine: false, isFuture, totalIdx, baseOp: isFuture ? 0.45 : 0.85 };
}

(DATA.evolution || []).forEach((ev) => {
  const col = new THREE.Color(ev.color);
  const maxC = Math.max(1, ...ev.byFloor);
  const stemPlan = stemAppearanceForCounts(ev.byFloor);
  const pts = [];
  const nodeObjs = [];
  const stemSegments = [];

  for (let fi = 0; fi < 5; fi++) {
    const c = ev.byFloor[fi] || 0;
    const norm = c / maxC;
    const a = ev.angle + fi * 0.14;
    const rad = STREAM_R0 + norm * (FLOOR_R[fi] * STREAM_RK); // #289: spread wider, more room between strands
    const pt = new THREE.Vector3(Math.cos(a) * rad, FLOOR_Y[fi] + FLOOR_H[fi] * 0.48, Math.sin(a) * rad);
    pts.push(pt);

    const ringStyle = stemPlan.floors[fi]?.ring || (c > 0 ? "solid" : "hollow");
    const nodeR = 0.28 + norm * 0.62;
    const ring = makeMuseumRing(ringStyle, nodeR, col, { future: fi === 4 });
    ring.mesh.position.copy(pt);
    ring.mesh.userData.evoId = ev.id;
    ring.mesh.userData.evoFloorIdx = fi;
    evolutionGroup.add(ring.mesh);
    evolutionPickables.push(ring.mesh);
    nodeObjs.push({ mesh: ring.mesh, mat: ring.mat, floorIdx: fi, style: ringStyle, isLine: ring.isLine, baseOp: ring.baseOp, reveal: 1 });
  }

  const tubeRadius = 0.14 + ((ev.byFloor[3] || 0) / 700) * 0.14;
  stemPlan.segments.forEach((seg) => {
    const isFuture = seg.toFi === 4;
    const piece = makeMuseumStemSegment(pts[seg.fromFi], pts[seg.toFi], seg.style, col, {
      isFuture,
      radius: isFuture ? 0.11 : tubeRadius,
    });
    piece.fromFi = seg.fromFi;
    piece.toFi = seg.toFi;
    piece.reveal = 1;
    piece.mesh.userData.evoId = ev.id;
    evolutionGroup.add(piece.mesh);
    evolutionPickables.push(piece.mesh);
    stemSegments.push(piece);
  });

  evolutionRibbons.push({
    id: ev.id,
    data: ev,
    stemSegments,
    nodes: nodeObjs,
  });
});

// =========================================================================
// 5B. CUSTOM KEYWORD / PAPER-TITLE STREAM ENGINE (Operator-supplied paper corpus)
// =========================================================================
const customEvolutionGroup = new THREE.Group();
evolutionGroup.add(customEvolutionGroup);
const customStreams = []; // { id, query, short, mode, color, byFloor, matchesByFloor, bridges, exactMatch, group, tubeGeo, tubeMat, futGeo, futMat, nodes, satellites, filaments, bridgeLines, growProg }
let customPickables = [];
const CUSTOM_PALETTE = ["#8cc0fa", "#009FD4", "#10B981"];
const CUSTOM_ANGLES = [0.88, 2.94, 5.02];

const STOPWORDS = new Set([
  "a","an","the","and","or","of","to","in","for","on","with","by","at","from","as","into","about","through","over",
  "under","between","among","via","using","based","toward","towards","beyond","within","without","across","during",
  "is","are","was","were","be","been","being","that","this","these","those","it","its","their","our","your","her","his",
  "we","they","how","what","when","where","why","who","which","can","do","does","did","not","no","more","most","new",
  "study","studies","paper","papers","research","chi","human","computer","interaction","hci","system","systems","design",
  "designing","exploring","understanding","investigating","examining","supporting","enabling","evaluating","analysis",
  "approach","framework","method","methods","user","users","people","experience","experiences","effect","effects","impact"
]);

const ORG_ALIASES = {
  "uiuc": /\buiuc\b|university of illinois\b.*urbana/i,
  "uic": /\buic\b|university of illinois\b.*chicago/i,
  "cmu": /\bcmu\b|carnegie\s+mellon/i,
  "mit": /\bmit\b|massachusetts institute of technology/i,
  "uw": /\buw\b|university of washington/i,
  "ucb": /\bucb\b|university of california[, ]+berkeley|\buc berkeley\b/i,
  "uc berkeley": /\bucb\b|university of california[, ]+berkeley|\buc berkeley\b/i,
  "berkeley": /\bucb\b|university of california[, ]+berkeley|\buc berkeley\b/i,
  "ucla": /\bucla\b|university of california[, ]+los angeles/i,
  "ucsd": /\bucsd\b|university of california[, ]+san diego/i,
  "ucsc": /\bucsc\b|university of california[, ]+santa cruz/i,
  "uci": /\buci\b|university of california[, ]+irvine/i,
  "uc davis": /\buc davis\b|university of california[, ]+davis/i,
  "usc": /\busc\b|university of southern california/i,
  "nyu": /\bnyu\b|new york university/i,
  "gt": /\bgeorgia tech\b|georgia institute of technology/i,
  "gatech": /\bgeorgia tech\b|georgia institute of technology/i,
  "georgia tech": /\bgeorgia tech\b|georgia institute of technology/i,
  "umich": /\bumich\b|university of michigan/i,
  "ut austin": /\but austin\b|university of texas at austin/i,
  "ubc": /\bubc\b|university of british columbia/i,
  "uoft": /\buoft\b|university of toronto/i,
  "kaist": /\bkaist\b|korea advanced institute of science/i,
  "snu": /\bsnu\b|seoul national university/i,
  "nus": /\bnus\b|national university of singapore/i,
  "ntu": /\bntu\b|nanyang technological university/i,
  "hkust": /\bhkust\b|hong kong university of science/i,
  "cuhk": /\bcuhk\b|chinese university of hong kong/i,
  "thu": /\btsinghua\b/i,
  "tsinghua": /\btsinghua\b/i,
  "pku": /\bpku\b|peking university/i,
  "sjtu": /\bsjtu\b|shanghai jiao tong/i,
  "zju": /\bzju\b|zhejiang university/i,
  "ucl": /\bucl\b|university college london/i,
  "eth": /\beth\b.*z[uü]rich|\bethz\b/i,
  "eth zurich": /\beth\b.*z[uü]rich|\bethz\b/i,
  "epfl": /\bepfl\b|[eé]cole polytechnique f[eé]d[eé]rale de lausanne/i,
  "tu delft": /\btu delft\b|delft university of technology/i,
  "lmu": /\blmu\b|ludwig[- ]maximilian/i,
  "mpi": /max planck/i,
  "max planck": /max planck/i,
  "msr": /\bmsr\b|microsoft research/i,
  "microsoft research": /\bmsr\b|microsoft research/i,
  "microsoft": /\bmicrosoft\b|\bmsr\b/i,
  "google": /\bgoogle\b/i,
  "meta": /\bmeta\b|\bfacebook\b/i,
  "apple": /\bapple\b/i,
  "adobe": /\badobe\b/i,
  "stanford": /\bstanford\b/i,
  "cornell": /\bcornell\b/i,
  "harvard": /\bharvard\b/i,
  "princeton": /\bprinceton\b/i,
  "columbia": /\bcolumbia university\b/i,
  "upenn": /\bupenn\b|university of pennsylvania/i,
  "northwestern": /\bnorthwestern\b/i,
  "purdue": /\bpurdue\b/i,
  "umd": /\bumd\b|university of maryland/i,
};


function streamSubject(cs) {
  return formatStreamSubject(cs.query || cs.short || "", { mode: cs.mode, orgAliasKeys: Object.keys(ORG_ALIASES) });
}
/** What a stream is called on screen: the user's own name for it, else its terms ("UIUC + Northwestern University"). */
function streamName(cs) {
  return cs.label || streamSubject(cs) || cs.short || cs.query || "";
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}



function escapeRegex(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWordPhraseRegex(phrase, allowModifierGap = false, allowPluralTail = false) {
  const parts = String(phrase || "").trim().toLowerCase().split(/[\s\-–—]+/).filter(Boolean);
  if (!parts.length) return null;
  const escaped = parts.map((p, idx) => {
    let e = escapeRegex(p);
    if (allowPluralTail && idx === parts.length - 1 && p.length >= 4) {
      if (p.endsWith("s") && !p.endsWith("ss") && !p.endsWith("us")) {
        e = escapeRegex(p.slice(0, -1)) + "s?";
      } else if (!p.endsWith("s")) {
        e = e + "s?";
      }
    }
    return e;
  });
  const sep = allowModifierGap ? "[\\s\\-–—]+(?:[a-z0-9]+[\\s\\-–—]+)?" : "[\\s\\-–—]+";
  const body = escaped.join(sep);
  const startB = /^[a-z0-9]/i.test(parts[0]) ? "\\b" : "";
  const endB = /[a-z0-9]$/i.test(parts[parts.length - 1]) ? "\\b" : "";
  return new RegExp(`${startB}${body}${endB}`, "i");
}

function normalizeNameSimple(s) {
  return String(s || "").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
}

function buildAuthorVariants(authors) {
  const out = [];
  for (const raw of (authors || [])) {
    const clean = normalizeNameSimple(raw);
    if (!clean) continue;
    const toks = clean.split(" ").filter(Boolean);
    const set = new Set([clean]);
    if (toks.length >= 2) {
      const first = toks[0];
      const last = toks[toks.length - 1];
      const restFirst = toks.slice(0, -1).join(" ");
      set.add(`${first} ${last}`);
      set.add(`${last} ${first}`);
      set.add(`${last} ${restFirst}`);
    }
    out.push({ raw, variants: [...set] });
  }
  return out;
}

function buildQueryNameForms(rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return [];
  const forms = new Set();
  if (q.includes(",")) {
    const halves = q.split(",").map((x) => normalizeNameSimple(x)).filter(Boolean);
    if (halves.length === 2) {
      forms.add(`${halves[1]} ${halves[0]}`);
      forms.add(`${halves[0]} ${halves[1]}`);
    }
  }
  const norm = normalizeNameSimple(q);
  if (norm) {
    forms.add(norm);
    const toks = norm.split(" ").filter(Boolean);
    if (toks.length === 2) {
      forms.add(`${toks[1]} ${toks[0]}`);
    } else if (toks.length === 3) {
      forms.add(`${toks[2]} ${toks[0]} ${toks[1]}`);
      forms.add(`${toks[1]} ${toks[2]} ${toks[0]}`);
    }
  }
  return [...forms];
}

function detectAwardQuery(phraseLower) {
  if (/^best\s+papers?(\s+awards?)?$/i.test(phraseLower)) return "Best Paper";
  if (/^(honorable\s+mentions?|hm\s+award)$/i.test(phraseLower)) return "Honorable Mention";
  if (/^(awards?|award\s+papers?|award[- ]winning)$/i.test(phraseLower)) return "ANY";
  return null;
}

let studioPapersPromise = null;

function ensureStudioPapers() {
  if (window.CHI26_STUDIO_DATA && Array.isArray(window.CHI26_STUDIO_DATA.papers)) {
    return Promise.resolve(window.CHI26_STUDIO_DATA.papers);
  }
  if (!studioPapersPromise) {
    studioPapersPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL("../../vendor/museum/data.js", import.meta.url).href;
      s.async = true;
      s.onload = () => resolve((window.CHI26_STUDIO_DATA && window.CHI26_STUDIO_DATA.papers) || []);
      s.onerror = () => {
        studioPapersPromise = null;
        reject(new Error("Could not load the CHI paper corpus (data.js)."));
      };
      document.head.appendChild(s);
    });
  }
  return studioPapersPromise;
}


const normTitle = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
let authorsByTitle = null;
let paperAbstractById = null;
const yearSummaryCache = new Map();
const evoPaperCache = new Map(); // ev.id -> [[docs '23], [docs '24], [docs '25], [docs '26]]
let shownEvoId = null; // which built-in stream the specimen card is currently showing

function fullAuthorsForTitle(title) {
  return ensureStudioPapers()
    .then((papers) => {
      if (!authorsByTitle) {
        authorsByTitle = new Map();
        for (const p of papers) {
          if (Array.isArray(p.authors) && p.authors.length) authorsByTitle.set(normTitle(p.title), p.authors);
        }
      }
      return authorsByTitle.get(normTitle(title)) || null;
    })
    .catch(() => null);
}

function getAbstract(p) {
  if (p && p.abstract) return p.abstract;
  const src = window.CHI26_STUDIO_DATA;
  if (!src || !Array.isArray(src.papers)) return "";
  if (!paperAbstractById) {
    paperAbstractById = new Map();
    for (const q of src.papers) paperAbstractById.set(q.id, q.abstract || "");
  }
  return (p && paperAbstractById.get(p.id)) || "";
}

function aimToClause(sentence) {
  const flat = sentence.replace(/\s+/g, " ").trim();
  const m = flat.match(AIM_RE);
  if (!m) return "";
  // The question = what follows the aim cue, up to the first clause break
  let s = flat.slice(m.index + m[0].length).replace(/^[\s,:\-–—]+/, "").replace(/^(to |that |into |on )/i, "");
  s = s.split(/;|:|\.\s|\s[–—]\s|,\s(?:and |but )?(?:we|which|using|through|by|via|drawing|based|where|in order)\b/i)[0];
  // Drop an unclosed bracket and what follows it ("… Gain (1, users' …")
  if ((s.match(/\(/g) || []).length > (s.match(/\)/g) || []).length) s = s.slice(0, s.lastIndexOf("("));
  s = s.replace(/[.,;:!?(\s]+$/, "");
  if (/^(using|with|in|through|by|via)\b/i.test(s)) return ""; // a method, not a question
  if (/^[(\[]/.test(s)) return ""; // starts mid-aside, e.g. "(RQs) often requires …"
  const words = s.split(" ");
  if (words.length < 4) return "";
  if (words.length > 18) s = words.slice(0, 15).join(" ").replace(/[,;:(]$/, "") + "…";
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function joinList(items) {
  if (items.length <= 1) return items.join("");
  return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
}

const SUMMARY_GENERIC = new Set([
  "participant", "finding", "result", "work", "present", "propose", "use", "used", "provide", "however", "also",
  "two", "three", "four", "first", "second", "one", "find", "found", "show", "shows", "suggest", "implication",
  "insight", "data", "set", "well", "may", "while", "both", "such", "other", "different", "way", "ways", "need",
  "tool", "technology", "potential", "challenge", "opportunity", "outcome", "factor", "aspect", "role", "level",
  "conduct", "conducted", "contribution", "contribute", "lead", "help", "within", "further", "often", "many", "using",
  // Stock abstract phrasing ("remains underexplored", "little is known", "prior work")
  "remain", "remains", "underexplored", "unexplored", "understudied", "little", "known", "limited", "recent",
  "year", "years", "existing", "prior", "current", "increasingly", "widely", "growing", "gap", "gaps",
  // Connecting / qualifying words that are never a topic ("rather than", "such as", "long term")
  "rather", "than", "such", "even", "just", "only", "very", "much", "less", "still", "yet", "each", "every",
  "any", "some", "all", "few", "own", "same", "whether", "although", "though", "because", "since", "due",
  "thus", "therefore", "hence", "per", "upon", "against", "instead", "despite", "particularly", "especially",
  // (not "large"/"low"/"high": they start real topics like "large language models", "low vision")
  "long", "short", "term", "key", "important", "specific", "better", "best", "good", "great", "effective",
  "general", "common", "several", "various", "overall", "ultimately", "eg", "ie", "etc", "et", "al",
]);

const SUMMARY_NOT_TOPIC = new Set([
  "has", "have", "had", "having", "become", "became", "becoming", "been", "being", "make", "makes", "made",
  "take", "takes", "took", "get", "gets", "got", "give", "gives", "gave", "seem", "seems", "remains", "allow",
  "allows", "enable", "enables", "examin", "explor", "investigat", "improv", "increas", "reduc", "propos",
  "up", "off", "out", "down", "back", "open", "opening",
  "semi", "structured", "interview", "interviews", "focus", "group", "groups", "thematic", "qualitative",
  "quantitative", "mixed", "survey", "surveys", "real", "time", "world", "lab", "field", "deployment",
  "participants", "sample", "online", "mturk", "prolific", "between", "within", "subjects",
]);

const KNOWN_ACRONYM_TAILS = new Set(["xai", "llm", "llms", "genai", "vr", "ar", "xr", "mr", "blv", "dhh"]);

const AIM_RE = /\b(?:we (?:sought to |seek to |set out to |aim(?:ed)? to )?(?:investigat|explor|examin|ask|stud(?:y|ie)|prob|analy[sz]|understand|interrogat|characteri[sz])\w*|this (?:paper|work|study|research) (?:investigat|explor|examin|ask|stud(?:y|ie)|analy[sz]|seek)\w*(?: to \w+)?|research questions?(?: is| are| was| were|:)|\brq\d\b:|to (?:understand|investigate|explore|examine)(?= (?:how|whether|what|why)\b))/i;

const METHOD_PATTERNS = [
  ["user or lab studies", /\b(user stud(y|ies)|lab(oratory)? stud(y|ies)|controlled (experiment|study)|(between|within)[- ]subjects?|randomi[sz]ed|experiment(s)? with)\b/i],
  ["interviews", /\binterview/i],
  ["surveys", /\b(survey|questionnaire)/i],
  ["new systems or prototypes", /\b(we (present|introduce|develop|built|build|designed|implemented)|prototype|toolkit)\b/i],
  ["workshops or co-design", /\b(workshop|co-design|participatory design|design sessions?)\b/i],
  ["field, diary or deployment studies", /\b(diary|field (study|deployment)|in[- ]the[- ]wild|deploy(ed|ment)|longitudinal)\b/i],
  ["reviews of prior work", /\b(systematic|literature|scoping) review|meta-analysis\b/i],
  ["analyses of online data", /\b(reddit|twitter|tweets|posts|online communit|app reviews|log data|dataset of)\b/i],
];

const QUESTION_START = /^(how|whether|what|why|which|the (extent|impact|effects?|role|ways?|influence|relationship)\b)/i;

function summarizeYearPapers(papers, year, label, cacheKey, excludeTerms = []) {
  const key = `${cacheKey}|${year}|${papers.length}`;
  if (yearSummaryCache.has(key)) return yearSummaryCache.get(key);
  if (!papers.length) return "";
  const idf = corpusIndex ? corpusIndex.idf : null;
  const exclude = new Set(excludeTerms.map(stemToken));
  const texts = papers.map((p) => `${p.title || ""}. ${getAbstract(p)}`);

  // 1) Recurring, distinctive 2–3 word phrases (adjacent non-stopwords)
  const phraseDf = new Map();
  const phraseRaw = new Map();
  const okTok = (t) =>
    !STOPWORDS.has(t.raw) &&
    !SUMMARY_GENERIC.has(t.stem) &&
    !SUMMARY_GENERIC.has(t.raw) &&
    !SUMMARY_NOT_TOPIC.has(t.raw) &&
    !SUMMARY_NOT_TOPIC.has(t.stem) &&
    !/^\d+$/.test(t.raw) &&
    !/ly$/.test(t.raw); // adverbs: "significantly improved", "widely used"
  texts.forEach((txt) => {
    const toks = tokenizeText(txt, true);
    // An acronym that only restates the words before it ("large language models llms",
    // "virtual reality vr") is dropped so it can't form its own phrase.
    const skip = new Set();
    toks.forEach((t, i) => {
      const ac = t.raw.replace(/s$/, "");
      if (ac.length < 2 || ac.length > 5 || i < ac.length) return;
      const initials = toks.slice(i - ac.length, i).map((x) => x.raw[0]).join("");
      if (initials === ac || KNOWN_ACRONYM_TAILS.has(t.raw)) skip.add(i);
    });
    const seen = new Set();
    for (let i = 0; i < toks.length - 1; i++) {
      for (const len of [2, 3]) {
        if (skip.has(i) || skip.has(i + 1) || (len === 3 && skip.has(i + 2))) continue;
        const g = toks.slice(i, i + len);
        if (g.length < len || !g.every(okTok)) continue;
        // A topic doesn't start with a past-tense verb ("examined …", "improved …")
        if (/ed$/.test(g[0].raw) && g[0].raw.length > 4) continue;
        if (g.every((t) => exclude.has(t.stem))) continue;
        const k = g.map((t) => t.stem).join(" ");
        if (seen.has(k)) continue;
        seen.add(k);
        phraseDf.set(k, (phraseDf.get(k) || 0) + 1);
        if (!phraseRaw.has(k)) phraseRaw.set(k, g.map((t) => t.raw).join(" "));
      }
    }
  });
  const minDf = papers.length >= 12 ? 3 : 2;
  // A 3-word phrase nearly as common as its 2-word parts replaces them
  // ("large language models" instead of "large language" + "language models")
  for (const [k, c] of phraseDf) {
    const st = k.split(" ");
    if (st.length !== 3 || c < minDf) continue;
    for (const sub of [st.slice(0, 2).join(" "), st.slice(1).join(" ")]) {
      if ((phraseDf.get(sub) || 0) <= c * 1.25) phraseDf.delete(sub);
    }
  }
  const scored = [...phraseDf.entries()]
    .filter(([k, c]) => c >= minDf && (k.split(" ").length === 2 || c >= minDf))
    .map(([k, c]) => {
      const st = k.split(" ");
      const rarity = idf ? st.reduce((s, x) => s + (idf.get(x) || 3), 0) / st.length : 1;
      return { k, c, score: c * rarity };
    })
    .sort((a, b) => b.score - a.score);
  const topics = [];
  const usedStems = new Set();
  for (const t of scored) {
    const st = t.k.split(" ");
    if (st.some((x) => usedStems.has(x))) continue;
    topics.push(t);
    st.forEach((x) => usedStems.add(x));
    if (topics.length === 3) break;
  }

  // 2) Research-question sentences from the papers most about those topics
  const topicStems = topics.flatMap((t) => t.k.split(" "));
  const candidates = [];
  papers.forEach((p, i) => {
    const abs = getAbstract(p);
    if (!abs) return;
    const sentences = abs.match(/[^.!?]+[.!?]/g) || [abs];
    let clause = "";
    for (const s of sentences) {
      if (!AIM_RE.test(s)) continue;
      clause = aimToClause(s);
      if (clause) break;
    }
    if (!clause) return;
    const stems = new Set(tokenizeText(texts[i]).map((t) => t.stem));
    const centrality = topicStems.reduce((n, st) => n + (stems.has(st) ? 1 : 0), 0) + (p.award ? 0.5 : 0);
    candidates.push({
      clause,
      centrality,
      len: clause.split(" ").length,
      isQuestion: QUESTION_START.test(clause) ? 1 : 0,
      cut: clause.endsWith("…") ? 1 : 0,
    });
  });
  // Real questions (how/whether/what…) first, then complete clauses, then papers
  // central to the year's topics, then shorter ones
  candidates.sort(
    (a, b) => b.isQuestion - a.isQuestion || a.cut - b.cut || b.centrality - a.centrality || a.len - b.len
  );
  const questions = [];
  for (const c of candidates) {
    // Only real questions ("how…", "whether…", "the impact of…"); a description
    // ("both the benefits and potential risks") is not a research question
    if (!c.isQuestion) continue;
    // "how they / it / these …" points back to a sentence we didn't quote
    if (/^\w+ (they|it|its|these|this|those|such|them|their|we|our|he|she)\b/i.test(c.clause)) continue;
    if (questions.some((q) => q.slice(0, 30) === c.clause.slice(0, 30))) continue;
    questions.push(c.clause);
    if (questions.length === 3) break;
  }

  // 3) Method mix
  const methods = METHOD_PATTERNS.map(([name, re]) => [name, texts.filter((t) => re.test(t)).length])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  const n = papers.length;
  // label = { before, after }: "the papers in this topic", "the 3 papers by Demo Researcher",
  // "the 62 papers matching “best papers”" — never "“best papers” papers"
  const lb = typeof label === "string" ? { before: label, after: "" } : label;
  const before = lb.before ? `${escapeHtml(lb.before)} ` : "";
  const after = lb.after ? ` ${escapeHtml(lb.after)}` : "";
  const endSentence = (s) => (/[.…!?]$/.test(s) ? s : s + ".");
  const parts = [];
  if (n === 1) {
    // One paper: name it and say what it asks and how — topic counts mean nothing here
    parts.push(`In CHI ${year}, there is one ${before}paper${after}, <strong>${escapeHtml(papers[0].title || "untitled")}</strong>.`);
    if (questions.length) parts.push(endSentence(`It asks ${escapeHtml(questions[0])}`));
    if (methods.length) parts.push(`It uses ${joinList(methods.map(([m]) => m))}.`);
  } else {
    parts.push(
      `In CHI ${year}, the ${n} ${before}papers${after}` +
        (topics.length
          ? ` cluster around ${joinList(topics.map((t) => `<strong>${escapeHtml(phraseRaw.get(t.k))}</strong> (${t.c})`))}.`
          : ` cover a spread of topics.`)
    );
    if (questions.length === 1) {
      parts.push(endSentence(`A key question is ${escapeHtml(questions[0])}`));
    } else if (questions.length) {
      parts.push(endSentence(`Key questions include ${joinList(questions.map((q) => escapeHtml(q)))}`));
    }
    if (methods.length) {
      parts.push(
        n <= 5
          ? `Methods include ${joinList(methods.map(([m, c]) => `${m} (${c})`))}.`
          : `Most work relies on ${joinList(methods.map(([m, c]) => `${m} (${c})`))}.`
      );
    }
  }
  const html = parts.join(" ");
  yearSummaryCache.set(key, html);
  return html;
}

// Authors of a paper in a list, with saved markers and a "Save author" disclosure (#233, #245).
function paperAuthorsLine(p) {
  savedAuthorsUid += 1;
  return paperAuthorsBlockHtml(p, savedMarks, { id: `msa-${savedAuthorsUid}` });
}
// The same on a single paper's card: author toggles always shown.
function paperCardAuthors(p) {
  savedAuthorsUid += 1;
  return paperCardAuthorsHtml(p, savedMarks, { id: `msc-${savedAuthorsUid}` });
}

function yearSummaryBlock(html, { loading = false } = {}) {
  if (loading) {
    return `<details class="year-summary is-loading"><summary class="year-summary-kicker" title="Generated from these abstracts">Year summary</summary><p>${html || "Summarizing abstracts…"}</p></details>`;
  }
  if (!html) return "";
  return `<details class="year-summary"><summary class="year-summary-kicker" title="Generated from these abstracts">Year summary</summary><p>${html}</p></details>`;
}

// Stream details list a year's papers 20 at a time; "More" adds the next 20 (all were rendered at once before).
const PAPER_PAGE = 20;
function morePapersBtnHtml(shown, total) {
  if (shown >= total) return "";
  const next = Math.min(PAPER_PAGE, total - shown);
  return `<button type="button" class="spec-more-btn" data-more-papers data-shown="${shown}">More papers · ${next} more (${total - shown} left)</button>`;
}
/** Wire the More button: append the next page of items to listEl; bind(start, end) wires any buttons in them. */
function wireMorePapers(list, itemHtml, bind) {
  const btn = specimenBody.querySelector("[data-more-papers]");
  const listEl = specimenBody.querySelector(".spec-paper-list");
  if (!btn || !listEl) return;
  on(btn, "click", () => {
    const shown = Number(btn.dataset.shown) || 0;
    const end = Math.min(list.length, shown + PAPER_PAGE);
    listEl.insertAdjacentHTML("beforeend", list.slice(shown, end).map((p, i) => itemHtml(p, shown + i)).join(""));
    if (bind) bind(shown, end);
    // keyboard users land on the first new paper
    listEl.children[shown]?.querySelector("a, button")?.focus({ preventScroll: true });
    if (end >= list.length) btn.remove();
    else {
      btn.dataset.shown = String(end);
      btn.textContent = `More papers · ${Math.min(PAPER_PAGE, list.length - end)} more (${list.length - end} left)`;
    }
  });
}

function evoPaperItemHtml(p) {
  return `
        <div class="spec-paper-item">
          <div class="spec-paper-main">
            ${p.url
              ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="spec-paper-title">${escapeHtml(p.title)} ↗</a>`
              : `<span class="spec-paper-title">${escapeHtml(p.title)}</span>`}
            <div class="spec-paper-meta">
              <span class="spec-shared-tags">${escapeHtml(p.session || "")}</span>
            </div>
            ${paperAuthorsLine(p)}
          </div>
        </div>`;
}

function sortEvolutionYearLists(ev, idxObj, byYear) {
  const tre = (((idxObj || {}).themeRegexes || []).find((x) => x.id === ev.id) || {}).re;
  for (const arr of byYear) {
    arr.sort(
      (a, b) =>
        (b.award ? 1 : 0) - (a.award ? 1 : 0) ||
        (tre && tre.test(b.titleLower) ? 1 : 0) - (tre && tre.test(a.titleLower) ? 1 : 0) ||
        a.title.localeCompare(b.title)
    );
  }
  return byYear;
}

function evolutionPapersFromIndex(ev, idxObj) {
  const byYear = emptyMatchesByFloor();
  if (!ev || !idxObj || !Array.isArray(idxObj.docs)) return byYear;
  for (const d of idxObj.docs) {
    if (d.floorIdx >= 0 && d.floorIdx < byYear.length && d.macroHits && d.macroHits.includes(ev.id)) byYear[d.floorIdx].push(d);
  }
  return sortEvolutionYearLists(ev, idxObj, byYear);
}

function cacheEvolutionPapers(ev, idxObj) {
  if (!ev) return null;
  if (evoPaperCache.has(ev.id)) return evoPaperCache.get(ev.id);
  const byYear = evolutionPapersFromIndex(ev, idxObj);
  evoPaperCache.set(ev.id, byYear);
  return byYear;
}

function requestEvolutionPaperCounts(ev) {
  if (!ev) return null;
  if (evoPaperCache.has(ev.id)) return evoPaperCache.get(ev.id);
  if (corpusIndex) return cacheEvolutionPapers(ev, corpusIndex);
  ensureCorpusIndex()
    .then((idxObj) => {
      cacheEvolutionPapers(ev, idxObj);
      if (focusedEvolutionId === ev.id) refreshYearCounts();
    })
    .catch(() => {});
  return null;
}

function renderEvolutionPaperList(ev, fi) {
  shownEvoId = ev.id;
  const full = evoPaperCache.get(ev.id);
  const yearCounts = full ? realCountsByFloor(full) : FLOOR_YEARS.map((_, i) => {
    // Do not use F5 forecast placeholders as a paper count or list.
    if (i === 4) return 0;
    return ((ev.samplesByFloor && ev.samplesByFloor[i]) || []).length;
  });
  const year = FLOOR_YEARS[fi];
  const yearName = year === FUTURE_YEAR ? `Predicted CHI ${year}` : `CHI ${year}`;
  const list = full
    ? (full[fi] || [])
    : (fi === 4 ? [] : ((ev.samplesByFloor && ev.samplesByFloor[fi]) || []).map((s) => ({ title: s.t, authors: s.a, url: s.u })));

  const tabsHtml = yearTabsMarkup({ counts: yearCounts, activeIdx: fi, attr: "data-evo-yr" });
  const countLine = `<div class="spec-list-count">${
    full
      ? (list.length
        ? `${list.length} full paper${list.length === 1 ? "" : "s"} in ${yearName}${ev.paperIds ? "" : ` · ${ev.byFloor[fi] || 0} CHI works in total across all formats`}`
        : `No matching full papers in ${yearName}.`)
      : (fi === 4 ? `No papers in ${yearName} in the corpus yet.` : `Sample papers · loading the full ${yearName} list…`)
  }</div>`;
  const listHtml = list.length
    ? `<div class="spec-paper-list">${list.slice(0, PAPER_PAGE).map((p) => evoPaperItemHtml(p)).join("")}</div>${morePapersBtnHtml(Math.min(PAPER_PAGE, list.length), list.length)}`
    : `<div style="font-size:11px;color:var(--ink-muted);padding:6px 2px;">No matching full papers in ${yearName}.</div>`;

  const summaryHtml = list.length && full
    ? yearSummaryBlock(summarizeYearPapers(list, year, ev.short, ev.id))
    : (list.length
      ? yearSummaryBlock(`Summarizing ${yearName} abstracts…`, { loading: true })
      : "");

  specimenBody.style.display = "flex";
  specimenBody.innerHTML = tabsHtml + summaryHtml + countLine + listHtml;
  specimenBody.querySelectorAll("[data-evo-yr]").forEach((btn) => {
    on(btn, "click", () => renderEvolutionPaperList(ev, Number(btn.dataset.evoYr)));
  });
  wireMorePapers(list, (p) => evoPaperItemHtml(p));

  if (!full) {
    ensureCorpusIndex()
      .then((idxObj) => {
        cacheEvolutionPapers(ev, idxObj);
        refreshYearCounts();
        // Redraw only if the card still shows this stream (not another stream or a paper)
        const active = specimenBody.querySelector(".spec-yr-tab.active[data-evo-yr]");
        if (active && shownEvoId === ev.id && specimenCard.classList.contains("visible")) {
          renderEvolutionPaperList(ev, Number(active.dataset.evoYr));
        }
      })
      .catch(() => {
        const cl = specimenBody.querySelector(".spec-list-count");
        if (cl) cl.textContent = "Sample papers · the full paper list (data.js) could not be loaded.";
      });
  }
}

function stemToken(w) {
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length > 5) return w.slice(0, -3);
  if (w.endsWith("ed") && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("es") && w.length > 4 && !w.endsWith("ses")) return w.slice(0, -2);
  if (w.endsWith("s") && w.length > 3 && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}


function tokenizeText(text, keepStop = false) {
  const raw = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!raw) return [];
  const parts = raw.split(/\s+/);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (t.length < 2) continue;
    if (!keepStop && STOPWORDS.has(t)) continue;
    out.push({ raw: t, stem: stemToken(t) });
  }
  return out;
}


function olsPredictNextJs(ys, minRatio = 0.85) {
  const n = ys.length;
  const mx = (n - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (ys[i] - my);
    den += (i - mx) * (i - mx);
  }
  const slope = den ? num / den : 0;
  const pred = my + slope * (n - mx);
  const last = ys[n - 1];
  const floorVal = last > 0 ? Math.max(1, Math.round(last * minRatio)) : 0;
  return Math.max(floorVal, Math.round(pred));
}


let corpusPromise = null;
let corpusIndex = null;

function ensureCorpusIndex() {
  if (corpusIndex) return Promise.resolve(corpusIndex);
  if (corpusPromise) return corpusPromise;
  corpusPromise = new Promise((resolve, reject) => {
    function buildFromWindow() {
      const src = window.CHI26_STUDIO_DATA;
      if (!src || !Array.isArray(src.papers)) {
        reject(new Error("CHI26_STUDIO_DATA not available"));
        return;
      }
      const papers = src.papers;
      const df = new Map();
      const docs = new Array(papers.length);

      // Macro-stream membership comes from the 4-year analysis: every curated stream in
      // museum_data.js lists the ids of the full papers classified into it (`paperIds`, by year).
      // No keyword regexes: a paper belongs to a stream only if the analysis put it there.
      const themeRegexes = (DATA.evolution || []).map((ev) => ({
        id: ev.id,
        short: ev.short,
        color: ev.color,
        theoryId: ev.studioTheoryId || null,
        re: null,
      }));
      const streamsByPaperId = new Map();
      (DATA.evolution || []).forEach((ev) => {
        for (const [year, ids] of Object.entries(ev.paperIds || {})) {
          for (const cid of ids) {
            const key = `${year}-${cid}`;
            const list = streamsByPaperId.get(key);
            if (list) list.push(ev.id);
            else streamsByPaperId.set(key, [ev.id]);
          }
        }
      });

      for (let i = 0; i < papers.length; i++) {
        const p = papers[i];
        const titleLower = (p.title || "").toLowerCase();
        const absLower = (p.abstract || "").toLowerCase();
        const metaLower = ((p.theme || "") + " " + (p.session || "")).toLowerCase();
        const tf = new Map();
        const titleStems = new Set();

        const tToks = tokenizeText(titleLower);
        for (let j = 0; j < tToks.length; j++) {
          const st = tToks[j].stem;
          titleStems.add(st);
          tf.set(st, (tf.get(st) || 0) + 3.2);
        }
        const mToks = tokenizeText(metaLower);
        for (let j = 0; j < mToks.length; j++) {
          const st = mToks[j].stem;
          tf.set(st, (tf.get(st) || 0) + 1.5);
        }
        const aToks = tokenizeText(absLower);
        for (let j = 0; j < aToks.length; j++) {
          const st = aToks[j].stem;
          tf.set(st, (tf.get(st) || 0) + 1.0);
        }

        for (const st of tf.keys()) df.set(st, (df.get(st) || 0) + 1);
        const macroHits = (streamsByPaperId.get(p.id) || []).slice();

        docs[i] = {
          idx: i,
          id: p.id || `paper-${i}`,
          year: Number(p.year),
          floorIdx: floorIdxForYear(p.year),
          title: p.title || "",
          titleLower,
          absLower,
          sessionLower: (p.session || "").toLowerCase(),
          themeLower: (p.theme || "").toLowerCase(),
          authorsList: Array.isArray(p.authors) ? p.authors : [],
          authorVariants: buildAuthorVariants(p.authors),
          authors: Array.isArray(p.authors) ? p.authors.join(", ") : "",
          affiliations: Array.isArray(p.affiliations) ? p.affiliations : [],
          affilsLower: Array.isArray(p.affiliations) ? p.affiliations.join(" | ").toLowerCase() : "",
          award: p.award || "",
          url: p.url || "",
          theme: p.theme || "",
          session: p.session || "",
          tf,
          titleStems,
          macroHits,
          norm: 1,
        };
      }

      const N = papers.length;
      const idf = new Map();
      for (const [st, c] of df.entries()) {
        idf.set(st, Math.log((N + 1) / (c + 1)) + 1.0);
      }

      const inverted = new Map();
      for (let i = 0; i < docs.length; i++) {
        const doc = docs[i];
        let sumSq = 0;
        for (const [st, w] of doc.tf.entries()) {
          const tw = (1 + Math.log(w)) * (idf.get(st) || 1);
          sumSq += tw * tw;
          let bucket = inverted.get(st);
          if (!bucket) {
            bucket = [];
            inverted.set(st, bucket);
          }
          bucket.push([i, tw]);
        }
        doc.norm = Math.sqrt(sumSq) || 1;
      }

      corpusIndex = { docs, idf, inverted, themeRegexes };
      resolve(corpusIndex);
    }

    if (window.CHI26_STUDIO_DATA && Array.isArray(window.CHI26_STUDIO_DATA.papers)) {
      buildFromWindow();
      return;
    }
    const script = document.createElement("script");
    script.src = new URL("../../vendor/museum/data.js", import.meta.url).href;
    script.async = true;
    script.onload = buildFromWindow;
    script.onerror = () => reject(new Error("Could not load the CHI paper corpus (data.js)."));
    document.head.appendChild(script);
  });
  return corpusPromise;
}


function queryCorpusForStream(rawQuery, idxObj, opts = {}) {
  const cleanQuery = rawQuery.trim().replace(/\s+/g, " ");
  const phraseLower = cleanQuery.toLowerCase();
  if (!phraseLower) return null;
  // opts.raw: return the scored papers unfinished (one term of a multi-term stream);
  // opts.merged: finish an OR-merged scored list under this label (see queryStream)
  const finish = opts.raw ? (scored, mode, exactMatch = null) => (scored.length ? { scored, mode, exactMatch } : null) : finalizeMatches;
  if (opts.merged) return finalizeMatches(opts.merged, opts.mode || "multi");

  function finalizeMatches(scored, mode, exactMatch = null) {
    scored.sort((a, b) => b.score - a.score || b.doc.year - a.doc.year);
    const selected = mode === "paper" ? scored.slice(0, 140) : scored;
    if (!selected.length && !exactMatch) return null;

    const maxScore = selected.length ? selected[0].score : 1;
    const matchesByFloor = emptyMatchesByFloor();
    const counts4 = [0, 0, 0, 0];
    const macroOverlap = new Map();
    const bridgePapersMap = new Map();

    for (const item of selected) {
      const fi = item.doc.floorIdx;
      if (fi < 0 || fi >= matchesByFloor.length) continue;
      if (fi <= 3) counts4[fi]++;
      const paperObj = {
        id: item.doc.id,
        title: item.doc.title,
        year: item.doc.year,
        floorIdx: item.doc.floorIdx,
        authors: item.doc.authors,
        affiliations: item.doc.affiliations,
        award: item.doc.award,
        url: item.doc.url,
        theme: item.doc.theme,
        session: item.doc.session,
        sharedTerms: item.sharedTerms,
        macroHits: Array.isArray(item.doc.macroHits) ? item.doc.macroHits.slice() : [],
        relPct: Math.min(99, Math.max(40, Math.round((item.score / Math.max(0.01, maxScore)) * 98))),
      };
      // Keep every match so the year list can show all of them (the count on each
      // year tab is counts4[fi]); only the localStorage copy is trimmed.
      matchesByFloor[fi].push(paperObj);
      for (const mid of item.doc.macroHits) {
        macroOverlap.set(mid, (macroOverlap.get(mid) || 0) + 1);
        let bList = bridgePapersMap.get(mid);
        if (!bList) {
          bList = [];
          bridgePapersMap.set(mid, bList);
        }
        bList.push(paperObj); // all of them: the bridge view pages them 20 at a time
      }
    }

    // Chip / list counts are real matches only (2027 is 0 if the corpus has none).
    // The sparkline may still show a dashed OLS forecast separately.
    const pred2027 = olsPredictNextJs(counts4, 0.9);
    const byFloor = realCountsByFloor(matchesByFloor);
    const totalMatched = Math.max(1, selected.length);
    let bridges = [...macroOverlap.entries()]
      .map(([mid, cnt]) => {
        const meta = idxObj.themeRegexes.find((x) => x.id === mid);
        return meta
          ? {
              id: meta.id,
              short: meta.short,
              color: meta.color,
              theoryId: meta.theoryId,
              count: cnt,
              pct: Math.round((cnt / totalMatched) * 100),
              papers: bridgePapersMap.get(mid) || [],
            }
          : null;
      })
      .filter((b) => b && b.pct >= 8)
      .sort((a, b) => b.count - a.count)
      .slice(0, 2);

    // A single matched work: membership/bridges come from that paper's real macroHits only.
    let membership = null;
    if (selected.length === 1) {
      const only = matchesByFloor.flat().find(Boolean) || null;
      membership = singlePaperMembership(only?.macroHits || [], idxObj.themeRegexes);
      bridges = (membership.bridges || []).map((b) => ({
        ...b,
        papers: b.papers || (only ? [only] : []),
      }));
    }

    const shortLabel = cleanQuery.length > 28 ? cleanQuery.slice(0, 26).trim() + "…" : cleanQuery;
    return {
      query: cleanQuery,
      short: shortLabel,
      mode,
      byFloor,
      predicted2027: pred2027,
      totalMatched: selected.length,
      matchesByFloor,
      bridges,
      membership,
      exactMatch,
    };
  }

  // 1) AWARD SEARCH ("best paper", "honorable mention", "award") — strictly matches award metadata, never "Beste"
  const awardTarget = detectAwardQuery(phraseLower);
  if (awardTarget) {
    const scored = [];
    for (const doc of idxObj.docs) {
      if (doc.floorIdx < 0 || !doc.award) continue;
      if (awardTarget !== "ANY" && doc.award !== awardTarget) continue;
      scored.push({
        doc,
        score: doc.award === "Best Paper" ? 1.0 : 0.88,
        sharedTerms: [doc.award, doc.session].filter(Boolean).slice(0, 2),
      });
    }
    return finish(scored, "award");
  }

  // 2) ORGANIZATION ALIAS SEARCH ("UIUC", "CMU", "MIT", "UW", "KAIST", "MSR", etc.)
  const orgAliasRe = ORG_ALIASES[phraseLower];
  if (orgAliasRe) {
    const scored = [];
    for (const doc of idxObj.docs) {
      if (doc.floorIdx < 0) continue;
      const matchedAff = doc.affiliations.find((af) => orgAliasRe.test(af));
      if (!matchedAff) continue;
      scored.push({
        doc,
        score: 1.0 + (doc.award === "Best Paper" ? 0.15 : doc.award ? 0.08 : 0),
        sharedTerms: [matchedAff],
      });
    }
    if (scored.length) return finish(scored, "org");
  }

  // 3) EXACT PHRASE + 1-WORD MODIFIER PROXIMITY (e.g. "AR [smart] glasses", "LLM-[based] agents")
  //    + BIDIRECTIONAL AUTHOR NAME ("Researcher, Demo" === "Demo Researcher") + LITERAL ORGANIZATION MATCH
  //    Quoted queries ("LLM agents") enforce strict 0-gap exact phrase matching.
  const isQuotedStrict = /^["“].+["”]$/.test(cleanQuery);
  const unquotedQuery = isQuotedStrict ? cleanQuery.slice(1, -1).trim() : cleanQuery;
  const wordCount = unquotedQuery.split(/\s+/).filter(Boolean).length;
  const strictPhraseRe = buildWordPhraseRegex(unquotedQuery, false, !isQuotedStrict);
  const proxPhraseRe = (!isQuotedStrict && wordCount >= 2 && wordCount <= 3)
    ? buildWordPhraseRegex(unquotedQuery, true, true)
    : null;
  const nameForms = buildQueryNameForms(unquotedQuery);
  const nameRegexes = nameForms.map((nf) => buildWordPhraseRegex(nf, false, false)).filter(Boolean);
  const isLongPaperTitle = !isQuotedStrict && (wordCount >= 5 || unquotedQuery.length >= 42);

  const directScored = [];
  let authorHitCount = 0;
  let orgHitCount = 0;
  let exactSelf = null;

  for (const doc of idxObj.docs) {
    if (doc.floorIdx < 0) continue;

    // Bidirectional per-author match ("Researcher, Demo" matches "Demo Researcher", never splits across 2 different co-authors)
    let matchedAuthor = null;
    if (nameForms.length && wordCount <= 4) {
      for (const av of doc.authorVariants) {
        if (av.variants.some((v) => nameForms.includes(v))) {
          matchedAuthor = av.raw;
          break;
        }
        if (nameRegexes.some((re) => av.variants.some((v) => re.test(v)))) {
          matchedAuthor = av.raw;
          break;
        }
      }
    }

    // Organization match against author affiliations
    const matchedOrg = strictPhraseRe ? doc.affiliations.find((af) => strictPhraseRe.test(af)) : null;

    // Exact phrase match (Tier 1) + 1-word modifier proximity phrase match (Tier 2: e.g. "AR smart glasses")
    const inTitleExact = strictPhraseRe ? strictPhraseRe.test(doc.titleLower) : false;
    const inSessionExact = strictPhraseRe ? strictPhraseRe.test(doc.sessionLower) : false;
    const inThemeExact = strictPhraseRe ? strictPhraseRe.test(doc.themeLower) : false;
    const inAbsExact = strictPhraseRe ? strictPhraseRe.test(doc.absLower) : false;

    const titleProxM = (!inTitleExact && proxPhraseRe) ? doc.title.match(proxPhraseRe) : null;
    const absProxM = (!inAbsExact && proxPhraseRe) ? doc.absLower.match(proxPhraseRe) : null;
    const sessionProxM = (!inSessionExact && proxPhraseRe) ? doc.session.match(proxPhraseRe) : null;

    const hasTextHit = inTitleExact || inSessionExact || inThemeExact || inAbsExact || Boolean(titleProxM || absProxM || sessionProxM);
    if (!matchedAuthor && !matchedOrg && !hasTextHit) continue;

    if (isLongPaperTitle && doc.titleLower === phraseLower) {
      exactSelf = { id: doc.id, title: doc.title, year: doc.year, authors: doc.authors, url: doc.url, theme: doc.theme, session: doc.session, cosine: 1 };
      continue;
    }

    if (matchedAuthor) authorHitCount++;
    if (matchedOrg) orgHitCount++;

    let score = 0;
    const tags = [];
    if (matchedAuthor) { score += 4.2; tags.push(`Author: ${matchedAuthor}`); }
    if (matchedOrg) { score += 3.4; tags.push(matchedOrg); }
    if (inTitleExact) { score += 3.8; tags.push("Title match"); }
    else if (titleProxM) { score += 3.1; tags.push(`"${titleProxM[0]}"`); }
    if (inSessionExact || inThemeExact) { score += 2.3; tags.push(doc.session || doc.theme); }
    else if (sessionProxM) { score += 1.9; tags.push(`"${sessionProxM[0]}"`); }
    if (inAbsExact) { score += 1.6; if (!tags.length) tags.push(`"${unquotedQuery}"`); }
    else if (absProxM) { score += 1.25; if (!tags.length) tags.push(`"${absProxM[0]}"`); }
    if (doc.award === "Best Paper") score += 0.25;
    else if (doc.award) score += 0.12;

    directScored.push({ doc, score, sharedTerms: tags.slice(0, 2) });
  }

  if (directScored.length > 0 && (!isLongPaperTitle || directScored.length >= 4)) {
    const mode =
      authorHitCount >= directScored.length * 0.5 ? "author"
      : orgHitCount >= directScored.length * 0.5 ? "org"
      : "phrase";
    return finish(directScored, mode, exactSelf);
  }

  // 4) KEYWORD / LONG PAPER-TITLE SIMILARITY FALLBACK.
  //    Short queries ("AI glasses") reach here only when no paper has the exact phrase; they then
  //    match papers that contain every query term anywhere (e.g. "AI-powered smart glasses").
  //    Quoted queries stay strict.
  if (isQuotedStrict) return null;

  let qToks = tokenizeText(cleanQuery, false);
  if (!qToks.length) qToks = tokenizeText(cleanQuery, true);
  if (!qToks.length) return null;

  const stemToRaw = new Map();
  const qWeights = new Map();
  for (const tok of qToks) {
    if (!stemToRaw.has(tok.stem)) stemToRaw.set(tok.stem, tok.raw);
    const w = (idxObj.idf.get(tok.stem) || 3.2);
    qWeights.set(tok.stem, (qWeights.get(tok.stem) || 0) + w);
  }
  const uniqueStems = [...qWeights.keys()];
  let qNormSq = 0;
  for (const w of qWeights.values()) qNormSq += w * w;
  const qNorm = Math.sqrt(qNormSq) || 1;

  const candDot = new Map();
  const candMatched = new Map();
  for (const [st, qw] of qWeights.entries()) {
    const postings = idxObj.inverted.get(st);
    if (!postings) continue;
    for (let i = 0; i < postings.length; i++) {
      const [docIdx, dw] = postings[i];
      candDot.set(docIdx, (candDot.get(docIdx) || 0) + qw * dw);
      let set = candMatched.get(docIdx);
      if (!set) {
        set = new Set();
        candMatched.set(docIdx, set);
      }
      set.add(st);
    }
  }

  const scored = [];
  let exactMatch = exactSelf;

  for (const [docIdx, dot] of candDot.entries()) {
    const doc = idxObj.docs[docIdx];
    if (doc.floorIdx < 0) continue;
    const matchedSet = candMatched.get(docIdx);
    const coverage = matchedSet.size / uniqueStems.length;
    const cosine = dot / (qNorm * doc.norm);
    let titleMatches = 0;
    for (const st of matchedSet) {
      if (doc.titleStems.has(st)) titleMatches++;
    }
    const titleCov = titleMatches / uniqueStems.length;
    const exactPhraseTitle = doc.titleLower.includes(phraseLower);
    if (!isLongPaperTitle && coverage < 1) continue;

    if (doc.titleLower === phraseLower || (titleCov >= 0.85 && exactPhraseTitle) || (titleCov >= 0.88 && cosine > 0.35)) {
      if (!exactMatch || cosine > exactMatch.cosine) {
        exactMatch = { id: doc.id, title: doc.title, year: doc.year, authors: doc.authors, url: doc.url, theme: doc.theme, session: doc.session, cosine };
      }
      continue;
    }
    if (matchedSet.size < 2 && !(titleMatches >= 1 && cosine >= 0.16)) continue;
    const score = cosine * 1.85 + coverage * 0.35 + titleCov * 0.45 + (exactPhraseTitle ? 0.8 : 0);
    if (score < 0.22) continue;

    const sharedTerms = [...matchedSet]
      .sort((a, b) => (qWeights.get(b) || 0) - (qWeights.get(a) || 0))
      .slice(0, 4)
      .map((st) => stemToRaw.get(st) || st);
    scored.push({ doc, score, cosine, sharedTerms });
  }
  return finish(scored, isLongPaperTitle ? "paper" : "phrase", exactMatch);
}


/**
 * One stream from one or several terms (issue #123). "UIUC, Northwestern University" traces each term and
 * OR-merges the papers, so a local Pod can see its labs' work as one stream. One term: exactly as before.
 * Returns the usual result plus terms: [{ term, count }] (how many papers each term matched on its own).
 */
function queryStream(rawQuery, idxObj) {
  const terms = splitTerms(rawQuery);
  if (terms.length <= 1) return queryCorpusForStream(terms[0] || rawQuery, idxObj);
  const lists = terms.map((term) => ({ term, scored: (queryCorpusForStream(term, idxObj, { raw: true }) || {}).scored || [] }));
  const { scored, counts } = mergeScored(lists);
  if (!scored.length) return null;
  const res = queryCorpusForStream(termsLabel(terms), idxObj, { merged: scored });
  if (!res) return null;
  res.terms = counts;
  return res;
}

/** Build a custom stream from exact CHI papers resolved by ORCID iD (mode: "orcid"). */
function queryOrcidStream(papers, idxObj, { label, orcid, dois } = {}) {
  const scored = scoredDocsFromChiPapers(papers, idxObj.docs);
  if (!scored.length) return null;
  const res = queryCorpusForStream(label || "My papers", idxObj, { merged: scored, mode: "orcid" });
  if (!res) return null;
  res.mode = "orcid";
  res.orcid = orcid || "";
  res.dois = dois || papers.map((p) => p.url).filter(Boolean);
  return res;
}

function refreshStreamLists(cs, idxObj) {
  if (cs.mode === "orcid") {
    const papers = (cs.dois || []).map((d) => ({ url: d }))
      .concat((cs.matchesByFloor || []).flat());
    return queryOrcidStream(papers, idxObj, { label: cs.query || cs.short || "My papers", orcid: cs.orcid, dois: cs.dois });
  }
  return queryStream(cs.terms ? cs.terms.map((t) => t.term).join(", ") : cs.query, idxObj);
}

function rebuildCustomPickables() {
  customPickables = [];
  customStreams.forEach((cs) => {
    // Put satellites, diamond & bridge hit targets first so clicking them wins over underlying tubes
    if (cs.diamond?.mesh) customPickables.push(cs.diamond.mesh);
    (cs.satellites || []).forEach((s) => customPickables.push(s.mesh));
    (cs.bridgePickables || []).forEach((bm) => customPickables.push(bm));
    (cs.stemSegments || []).forEach((seg) => { if (seg.mesh) customPickables.push(seg.mesh); });
    (cs.nodes || []).forEach((n) => { if (n.mesh) customPickables.push(n.mesh); });
  });
  publishTraceSnapshots();
  refreshSavedHighlights();
}


function disposeCustomStream(cs) {
  hiddenStreams.delete(cs.id);
  customEvolutionGroup.remove(cs.group);
  cs.group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
}
/** Remove one traced topic everywhere: tower, saved cache, lists; focus returns to the search bar. */
function removeCustomStream(id) {
  const idx = customStreams.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  disposeCustomStream(customStreams[idx]);
  customStreams.splice(idx, 1);
  hiddenStreams.delete(id); // a deleted stream is not remembered as hidden
  writeHiddenStreams(museumStorage, readHiddenStreams(museumStorage).filter((x) => x !== id));
  rebuildCustomPickables();
  saveActiveStreamsCache();
  if (focusedEvolutionId === id) {
    focusedEvolutionId = null;
    closeSpecimenView({ restoreFocus: false });
  }
  renderCustomStreamRows();
  syncEvolutionRowHighlight();
  renderStreamKey();
  activeContentBtn()?.focus();
  return true;
}

function addCustomBridgeLines(group, fromPos, bridges, ownCol, id) {
  const bridgeLines = [];
  const bridgePickables = [];
  (bridges || []).forEach((br) => {
    const targetRb = evolutionRibbons.find((rb) => rb.id === br.id);
    const floorHint = Number.isInteger(br.floorIdx) ? br.floorIdx : 3;
    const tgtNode = targetRb?.nodes[floorHint] || targetRb?.nodes[3];
    if (!tgtNode) return;
    const tgtPos = tgtNode.mesh.position;
    if (fromPos.distanceTo(tgtPos) < 0.15) return;
    const mid = fromPos.clone().lerp(tgtPos, 0.5);
    mid.y += 2.4;
    const brCurve = new THREE.QuadraticBezierCurve3(fromPos, mid, tgtPos);
    const brCol = new THREE.Color(br.color);
    const tubeGeo = new THREE.TubeGeometry(brCurve, 32, 0.11, 8, false);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: brCol,
      emissiveIntensity: 1.35,
      roughness: 0.2,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    tubeMesh.renderOrder = 12;
    tubeMesh.userData.customBridge = { streamId: id, bridge: br };
    group.add(tubeMesh);
    bridgePickables.push(tubeMesh);

    const brGeo = new THREE.BufferGeometry().setFromPoints(brCurve.getPoints(40));
    const brMat = new THREE.LineDashedMaterial({
      color: 0xffffff,
      dashSize: 0.62,
      gapSize: 0.16,
      transparent: true,
      opacity: 0,
    });
    const brLine = new THREE.Line(brGeo, brMat);
    brLine.computeLineDistances();
    brLine.renderOrder = 14;
    group.add(brLine);

    const span = brCurve.getPoints(20).slice(3, 18);
    const hitCurve = new THREE.CatmullRomCurve3(span);
    const hitTubeGeo = new THREE.TubeGeometry(hitCurve, 16, 0.9, 8, false);
    const hitTubeMat = new THREE.MeshBasicMaterial({ color: brCol, transparent: true, opacity: 0, depthWrite: false });
    const hitTube = new THREE.Mesh(hitTubeGeo, hitTubeMat);
    hitTube.userData.customBridge = { streamId: id, bridge: br };
    group.add(hitTube);
    bridgePickables.push(hitTube);

    const orbPos = brCurve.getPoint(0.5);
    const halfMat = (c) => new THREE.MeshStandardMaterial({
      color: c,
      emissive: c,
      emissiveIntensity: 0.55,
      roughness: 0.4,
      metalness: 0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const ownHalfMat = halfMat(ownCol);
    const otherHalfMat = halfMat(brCol);
    const orbMesh = new THREE.Group();
    orbMesh.position.copy(orbPos);
    const otherHalf = new THREE.Mesh(new THREE.SphereGeometry(0.38, 24, 16, 0, Math.PI), otherHalfMat);
    const ownHalf = new THREE.Mesh(new THREE.SphereGeometry(0.38, 24, 16, Math.PI, Math.PI), ownHalfMat);
    otherHalf.renderOrder = 15;
    ownHalf.renderOrder = 15;
    orbMesh.add(otherHalf, ownHalf);
    const hitOrb = new THREE.Mesh(
      new THREE.SphereGeometry(1.05, 12, 12),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    hitOrb.position.copy(orbPos);
    hitOrb.userData.customBridge = { streamId: id, bridge: br };
    group.add(hitOrb);
    bridgePickables.push(hitOrb);
    orbMesh.renderOrder = 15;
    group.add(orbMesh);

    bridgeLines.push({ line: brLine, mat: brMat, tubeMesh, tubeMat, anchor: orbPos, orbMesh, hitOrb, curve: brCurve, orbMats: [ownHalfMat, otherHalfMat] });
  });
  return { bridgeLines, bridgePickables };
}

function publishTraceSnapshots() {
  if (!session) return;
  session.getTraceSnapshots = () => customStreams.map((cs) => ({
    query: cs.query,
    id: cs.id,
    mode: cs.appearance?.mode || "stem",
    color: cs.color,
    membership: cs.appearance?.membership?.kind || null,
    caption: cs.appearance?.caption || null,
    attachStreamId: cs.appearance?.attachStreamId || null,
    diamondFloorIdx: cs.appearance?.diamondFloorIdx ?? null,
    bridges: (cs.bridges || []).map((b) => ({ id: b.id, short: b.short, color: b.color })),
    stemMeshCount: (cs.stemSegments || []).length,
    solidStemCount: (cs.stemSegments || []).filter((s) => s.style === "solid").length,
    hollowStemCount: (cs.stemSegments || []).filter((s) => s.style === "hollow").length,
    ringCount: (cs.nodes || []).length,
    solidRingCount: (cs.nodes || []).filter((n) => n.style === "solid").length,
    hollowRingCount: (cs.nodes || []).filter((n) => n.style === "hollow").length,
    diamondCount: cs.diamond ? 1 : 0,
    hasStem: (cs.stemSegments || []).length > 0,
    byFloor: cs.byFloor,
    totalMatched: cs.totalMatched,
  }));
  session.getBuiltinStemSnapshots = () => evolutionRibbons.map((rb) => ({
    id: rb.id,
    byFloor: rb.data?.byFloor || [],
    solidStemCount: (rb.stemSegments || []).filter((s) => s.style === "solid").length,
    hollowStemCount: (rb.stemSegments || []).filter((s) => s.style === "hollow").length,
    solidRingCount: (rb.nodes || []).filter((n) => n.style === "solid").length,
    hollowRingCount: (rb.nodes || []).filter((n) => n.style === "hollow").length,
  }));
}

// ---- Sparkle for a topic that has just been traced: small four-point stars twinkle along the stem and around
// each ring while it grows, then fade and are removed. Not used for restored topics or with reduced motion.
const SPARKLE_SECONDS = 3.6;
const SPARKLE_DAY = new THREE.Color(0xe08a00);
let sparkleTex = null;
function sparkleTexture() {
  if (sparkleTex) return sparkleTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const glow = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  glow.addColorStop(0, "rgba(255,255,255,1)");
  glow.addColorStop(0.22, "rgba(255,255,255,0.8)");
  glow.addColorStop(0.5, "rgba(255,255,255,0.22)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, 64, 64);
  // two thin rays make the glow read as a star
  g.fillStyle = "rgba(255,255,255,0.95)";
  g.beginPath();
  g.moveTo(32, 1); g.lineTo(35.5, 32); g.lineTo(32, 63); g.lineTo(28.5, 32); g.closePath();
  g.moveTo(1, 32); g.lineTo(32, 28.5); g.lineTo(63, 32); g.lineTo(32, 35.5); g.closePath();
  g.fill();
  sparkleTex = new THREE.CanvasTexture(c);
  return sparkleTex;
}
/** anchors: [{ pos: Vector3, r: ring radius, floorIdx }] in floor order; stars sit around each anchor and along the stem between them. */
function makeSparkles(group, anchors, col) {
  const out = [];
  const add = (pos, floorPos, size) => {
    const mat = new THREE.SpriteMaterial({ map: sparkleTexture(), color: col, transparent: true, opacity: 0, depthWrite: false, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.setScalar(0.001);
    sprite.renderOrder = 30;
    group.add(sprite);
    // born as the stem reaches this height (the stem takes 1.25s to grow), then one to two twinkles
    out.push({ sprite, mat, size, born: floorPos * 0.2 * 1.25 + Math.random() * 0.55, life: 1.0 + Math.random() * 0.9, phase: Math.random() * 6.28 });
  };
  anchors.forEach((a, i) => {
    for (let k = 0; k < 4; k++) {
      const ang = Math.random() * Math.PI * 2;
      const d = a.r + 0.12 + Math.random() * 0.3;
      add(new THREE.Vector3(a.pos.x + Math.cos(ang) * d, a.pos.y + (Math.random() - 0.5) * 0.5, a.pos.z + Math.sin(ang) * d), a.floorIdx, 1.3 + Math.random() * 0.9);
    }
    const next = anchors[i + 1];
    if (!next) return;
    for (let k = 0; k < 5; k++) {
      const t = (k + 0.2 + Math.random() * 0.6) / 5;
      const pos = a.pos.clone().lerp(next.pos, t);
      pos.x += (Math.random() - 0.5) * 0.7; pos.y += (Math.random() - 0.5) * 0.3; pos.z += (Math.random() - 0.5) * 0.7;
      add(pos, a.floorIdx + t, 0.9 + Math.random() * 0.7);
    }
  });
  return out;
}
/** Advance one topic's sparkle; returns false once it is over and its stars have been removed. */
function updateSparkles(cs, dt, isNightLook) {
  cs.sparkleT += dt;
  if (cs.sparkleT >= SPARKLE_SECONDS || reduceMotionOn()) {
    cs.sparkles.forEach((sp) => { cs.group.remove(sp.sprite); sp.mat.dispose(); });
    cs.sparkles = null;
    return false;
  }
  cs.sparkles.forEach((sp) => {
    const u = (cs.sparkleT - sp.born) / sp.life;
    if (u <= 0 || u >= 1) { sp.mat.opacity = 0; return; }
    const env = Math.sin(Math.PI * u); // in, then out
    const twinkle = 0.55 + 0.45 * Math.sin(cs.sparkleT * 14 + sp.phase);
    // On the dark gallery the stars add light in a pale tint of the topic's colour; on the light one a pale star
    // would vanish into the wall, so they are drawn in gold.
    sp.mat.blending = isNightLook ? THREE.AdditiveBlending : THREE.NormalBlending;
    sp.mat.color.copy(isNightLook ? cs.sparkleNight : SPARKLE_DAY);
    sp.mat.opacity = env * twinkle;
    sp.sprite.scale.setScalar(sp.size * (isNightLook ? 1 : 1.4) * (0.35 + 0.65 * env) * (0.8 + 0.2 * twinkle));
    sp.mat.rotation = sp.phase + cs.sparkleT * 0.9;
  });
  return true;
}

const MAX_CUSTOM_STREAMS = 3;

function createCustomStream3D(result, opts = {}) {
  // Limit to 3 simultaneous custom streams (evict oldest cleanly)
  if (customStreams.length >= MAX_CUSTOM_STREAMS) {
    const oldest = customStreams.shift();
    disposeCustomStream(oldest);
    if (focusedEvolutionId === oldest.id) focusedEvolutionId = null;
  }

  const usedColors = new Set(customStreams.map((c) => c.color));
  const paletteColor = opts.color || CUSTOM_PALETTE.find((c) => !usedColors.has(c)) || CUSTOM_PALETTE[0];
  const usedAngles = new Set(customStreams.map((c) => c.angle));
  const angle = opts.angle !== undefined ? opts.angle : (CUSTOM_ANGLES.find((a) => !usedAngles.has(a)) ?? 0.88);
  const plan = planTraceAppearance(result, streamMetaList(), { fallbackColor: paletteColor });
  const colorHex = plan.mode === "diamond" ? plan.color : paletteColor;
  const col = new THREE.Color(colorHex);
  const id = opts.id || `custom-${Date.now()}-${Math.floor(Math.random() * 999)}`;

  const group = new THREE.Group();
  customEvolutionGroup.add(group);

  const nodeObjs = [];
  const satellites = [];
  const filaments = [];
  const stemSegments = [];
  let diamond = null;
  let bridgeFrom = null;

  if (plan.mode === "diamond") {
    const fi = plan.diamondFloorIdx ?? 0;
    const paper = firstMatchedPaper(result);
    let pos;
    if (plan.attachStreamId) {
      const rb = evolutionRibbons.find((r) => r.id === plan.attachStreamId);
      const node = rb?.nodes[fi];
      if (node) {
        pos = node.mesh.position.clone();
        pos.y += 0.55;
      }
    }
    if (!pos) {
      const a = angle + fi * 0.16;
      const rad = STREAM_R0 + (FLOOR_R[fi] * 0.3);
      pos = new THREE.Vector3(Math.cos(a) * rad, FLOOR_Y[fi] + FLOOR_H[fi] * 0.55, Math.sin(a) * rad);
    }
    const dMat = new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 1.15,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0,
    });
    const dMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.46, 0), dMat);
    dMesh.position.copy(pos);
    dMesh.renderOrder = 16;
    dMesh.userData.customStreamId = id;
    dMesh.userData.evoFloorIdx = fi;
    if (paper) dMesh.userData.customPaper = { streamId: id, floorIdx: fi, paper };
    group.add(dMesh);
    diamond = { mesh: dMesh, mat: dMat, floorIdx: fi, phase: fi * 0.7, pos: pos.clone() };
    bridgeFrom = pos.clone();
  } else {
    const isAuthor = result.mode === "author";
    const maxC = Math.max(1, ...result.byFloor);
    const pts = [];
    for (let fi = 0; fi < 5; fi++) {
      const c = result.byFloor[fi] || 0;
      const norm = c / maxC;
      const a = angle + fi * 0.16;
      const rad = STREAM_R0 + norm * (FLOOR_R[fi] * STREAM_RK);
      const pt = new THREE.Vector3(Math.cos(a) * rad, FLOOR_Y[fi] + FLOOR_H[fi] * 0.50, Math.sin(a) * rad);
      pts.push(pt);

      const ringStyle = plan.stem.floors[fi]?.ring || (c > 0 ? "solid" : "hollow");
      const nodeR = 0.30 + norm * 0.62;
      const ring = makeMuseumRing(ringStyle, nodeR, col, { future: fi === 4 });
      // Custom rings use a slightly thicker solid torus than built-in ones
      if (!ring.isLine) {
        ring.mesh.geometry.dispose();
        ring.mesh.geometry = new THREE.TorusGeometry(nodeR, 0.10, 14, 36);
      }
      ring.mesh.position.copy(pt);
      ring.mesh.userData.customStreamId = id;
      ring.mesh.userData.evoFloorIdx = fi;
      group.add(ring.mesh);
      nodeObjs.push({ mesh: ring.mesh, mat: ring.mat, floorIdx: fi, style: ringStyle, isLine: ring.isLine, baseOp: ring.baseOp, pos: pt.clone(), r: nodeR, reveal: 0 });

      if (fi <= 3) {
        const floorPapers = (result.matchesByFloor[fi] || []).slice(0, plan.perFloorCap);
        floorPapers.forEach((paper, pi) => {
          const spreadA = a + ((pi - (floorPapers.length - 1) / 2) * Math.min(0.62, 5.6 / floorPapers.length)) + 0.35;
          const satDist = nodeR + 1.05 + (1 - paper.relPct / 100) * 1.45;
          const satPos = new THREE.Vector3(
            pt.x + Math.cos(spreadA) * satDist,
            pt.y + ((pi % 2 === 0 ? 1 : -1) * 0.44),
            pt.z + Math.sin(spreadA) * satDist
          );

          const filGeo = new THREE.BufferGeometry().setFromPoints([pt, satPos]);
          const filMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0 });
          const filLine = new THREE.Line(filGeo, filMat);
          group.add(filLine);
          filaments.push({ line: filLine, mat: filMat, floorIdx: fi });

          const satMat = new THREE.MeshStandardMaterial({
            color: isAuthor ? col : 0xffffff,
            emissive: col,
            emissiveIntensity: 0.95,
            roughness: 0.18,
            metalness: 0.1,
            transparent: true,
            opacity: 0,
          });
          const satSize = isAuthor ? 0.36 : 0.22 + (paper.relPct / 100) * 0.14;
          const satMesh = new THREE.Mesh(new THREE.OctahedronGeometry(satSize, 0), satMat);
          satMesh.position.copy(satPos);
          satMesh.renderOrder = 12;
          satMesh.userData.customPaper = { streamId: id, floorIdx: fi, paper };
          group.add(satMesh);
          satellites.push({ mesh: satMesh, mat: satMat, floorIdx: fi, baseY: satPos.y, phase: pi * 1.3 + fi });
        });
      }
    }

    plan.stem.segments.forEach((seg) => {
      const isFuture = seg.toFi === 4;
      const piece = makeMuseumStemSegment(pts[seg.fromFi], pts[seg.toFi], seg.style, col, {
        isFuture,
        radius: isFuture ? 0.14 : 0.22,
      });
      piece.fromFi = seg.fromFi;
      piece.toFi = seg.toFi;
      piece.reveal = 0;
      if (!piece.isLine && piece.geo && typeof piece.geo.setDrawRange === "function") {
        piece.geo.setDrawRange(0, 0);
      }
      piece.mesh.userData.customStreamId = id;
      group.add(piece.mesh);
      stemSegments.push(piece);
    });
    bridgeFrom = nodeObjs[3]?.pos || pts[3];
  }

  const bridges = plan.mode === "diamond" ? (plan.bridges || []) : (result.bridges || []);
  // Bridge arcs start at the diamond (single paper) or the 2026 node (multi-paper stem).
  const floorForBridges = plan.mode === "diamond" ? (plan.diamondFloorIdx ?? 3) : 3;
  const bridgesWithFloor = bridges.map((br) => ({ ...br, floorIdx: floorForBridges }));
  const { bridgeLines, bridgePickables } = addCustomBridgeLines(group, bridgeFrom, bridgesWithFloor, col, id);

  const savedMap = new Map();
  if (Array.isArray(opts.savedPapers)) {
    opts.savedPapers.forEach((p) => {
      if (p && p.id) savedMap.set(p.id, p);
    });
  }

  const csObj = {
    id,
    color: colorHex,
    angle,
    ...result,
    bridges,
    membership: plan.membership,
    appearance: plan,
    terms: result.terms || null,
    label: opts.label || null,
    example: Boolean(opts.example),
    savedPapers: savedMap,
    group,
    stemSegments,
    nodes: nodeObjs,
    satellites,
    filaments,
    diamond,
    bridgeLines,
    bridgePickables,
    bridgeLift: 0,
    raiseBridges: false,
    growProg: opts.instant || prefersReduced ? 1.0 : 0.0,
    sparkleT: 0,
    sparkles: null,
  };
  if (!opts.instant && !reduceMotionOn()) {
    const anchors = diamond
      ? [{ pos: diamond.pos, r: 0.5, floorIdx: 0 }]
      : nodeObjs.map((n) => ({ pos: n.pos, r: n.r, floorIdx: n.floorIdx }));
    csObj.sparkleNight = col.clone().lerp(new THREE.Color(0xffffff), 0.45);
    csObj.sparkles = makeSparkles(group, anchors, csObj.sparkleNight);
  }
  customStreams.push(csObj);
  rebuildCustomPickables();
  publishTraceSnapshots();
  return csObj;
}


/** localStorage can throw on access (blocked storage); every user of this handles null. */
const museumStorage = (() => { try { return window.localStorage; } catch (_) { return null; } })();

function saveActiveStreamsCache() {
  try {
    const serialized = customStreams.filter((cs) => !cs.example).map((cs) => ({
      id: cs.id,
      query: cs.query,
      short: cs.short,
      mode: cs.mode,
      color: cs.color,
      angle: cs.angle,
      byFloor: cs.byFloor,
      totalMatched: cs.totalMatched,
      // Trimmed to keep localStorage small; full lists are re-traced on demand
      // when a restored stream's year is opened (see renderBodyForYear).
      matchesByFloor: (cs.matchesByFloor || []).map((arr) => (arr || []).slice(0, 24)),
      bridges: cs.bridges || [],
      exactMatch: cs.exactMatch || null,
      terms: cs.terms || null,
      label: cs.label || null,
      orcid: cs.orcid || null,
      dois: cs.dois || null,
      savedPapers: [...cs.savedPapers.values()],
    }));
    localStorage.setItem(ACTIVE_STREAMS_CACHE_KEY, JSON.stringify(serialized));
  } catch (_) {}
}


/** Bring back the visitor's own topics after a reload. */
function restoreActiveStreamsCache() {
  try {
    return restoreStreamsFromSnaps(JSON.parse(museumStorage.getItem(ACTIVE_STREAMS_CACHE_KEY) || "[]"));
  } catch (_) {
    return 0;
  }
}


function persistCustomStreamForStudio(cs) {
  if (cs.example) return;
  // Use user's '+' curated papers if any; otherwise auto-seed top matched papers across years
  let curated = [...cs.savedPapers.values()];
  if (!curated.length) {
    for (let fi = 3; fi >= 0; fi--) {
      curated.push(...(cs.matchesByFloor[fi] || []).slice(0, 4));
    }
  }
  if (cs.exactMatch && cs.exactMatch.id && !curated.some((p) => p.id === cs.exactMatch.id)) {
    curated.unshift({
      ...cs.exactMatch,
      sharedTerms: ["exact query paper"],
      relPct: 100,
    });
  }
  const payload = {
    id: cs.id,
    query: cs.query,
    short: cs.short,
    mode: cs.mode,
    color: cs.color,
    byFloor: cs.byFloor,
    totalMatched: cs.totalMatched,
    bridges: (cs.bridges || []).map((b) => ({ id: b.id, short: b.short, color: b.color, theoryId: b.theoryId, pct: b.pct, count: b.count })),
    exactMatch: cs.exactMatch || null,
    orcid: cs.orcid || null,
    dois: cs.dois || null,
    curatedCount: cs.savedPapers.size,
    papers: curated.map((p) => ({
      id: p.id,
      title: p.title,
      year: p.year,
      authors: p.authors || "",
      url: p.url || "",
      theme: p.theme || "",
      session: p.session || "",
      sharedTerms: p.sharedTerms || [],
      relPct: p.relPct || 90,
    })),
    updatedAt: new Date().toISOString(),
  };
  try {
    const existing = JSON.parse(localStorage.getItem(MUSEUM_STREAMS_STORAGE_KEY) || "{}");
    existing[cs.id] = payload;
    localStorage.setItem(MUSEUM_STREAMS_STORAGE_KEY, JSON.stringify(existing));
  } catch (_) {}
  return payload;
}


/** Renaming the example or adding a paper to it makes it the visitor's own topic, saved like any other. */
function adoptExampleStream(cs) {
  if (!cs.example) return;
  cs.example = false;
  if (String(cs.label || "").startsWith("Example · ")) cs.label = null;
}

function togglePaperInStream(cs, paper) {
  if (!paper || !paper.id) return false;
  adoptExampleStream(cs);
  let added = false;
  if (cs.savedPapers.has(paper.id)) {
    cs.savedPapers.delete(paper.id);
    added = false;
  } else {
    cs.savedPapers.set(paper.id, paper);
    added = true;
    scheduleSaves.savePaper(museumProgram, paper, { source: 'museum' });
  }
  persistCustomStreamForStudio(cs);
  saveActiveStreamsCache();
  renderCustomStreamRows();
  syncEvolutionRowHighlight();
  return added;
}


// =========================================================================
// 6. BUILD MINIMALIST UI (Floor Volume Bars, Categories, Evolution Threads, Elevator)
// =========================================================================
// Works by year (#289): one table merges the floor volumes and the category totals. Rows are kinds of work (tap a
// name to focus those boxes), columns CHI '23–'26, the bottom row each floor's total; Predicted CHI 2027 sits under
// it as one line. The numbers count up as the floors build.
const catRowsEl = document.getElementById("categoryRows");
const catRowRefs = {};
const floorBarRefs = []; // per floor: the total cell (or the 2027 line's number)
{
  const real = DATA.floors.filter((fl) => !fl.isFuture);
  const future = DATA.floors.find((fl) => fl.isFuture);
  const yy = (fl) => `'${String(fl.year).slice(-2)}`;
  const shortName = (c) => ({ posters: "Posters", workshops: "Workshops", demos: "Demos", journals: "Journals" })[c.key] || c.label;
  const table = document.createElement("table");
  table.className = "works-year-table";
  table.innerHTML = `<caption class="sr-only">Works by kind and CHI year</caption>
    <thead><tr><th scope="col"><span class="sr-only">Kind of work</span></th>${real.map((fl) => `<th scope="col"><abbr title="${escapeHtml(`CHI ${fl.year} ${fl.city}`)}">${yy(fl)}</abbr></th>`).join("")}</tr></thead>
    <tbody>${DATA.categories.map((c) => `<tr data-row-cat="${escapeHtml(c.key)}"><th scope="row"><button type="button" class="legend-row" data-cat-key="${escapeHtml(c.key)}" title="${escapeHtml(`${c.label} — ${c.archRole}`)}" aria-label="${escapeHtml(`${c.label}: focus these boxes`)}"><span class="legend-dot" style="background:${c.color};" aria-hidden="true"></span><span class="legend-label">${escapeHtml(shortName(c))}</span></button></th>${real.map((fl) => `<td data-fl="${fl.floor}">0</td>`).join("")}</tr>`).join("")}
    <tr class="works-year-total"><th scope="row">All works</th>${real.map((fl) => `<td id="flnum-${fl.floor}">0</td>`).join("")}</tr></tbody>`;
  catRowsEl.appendChild(table);
  DATA.categories.forEach((c) => {
    const tr = table.querySelector(`tr[data-row-cat="${c.key}"]`);
    catRowRefs[c.key] = { btn: tr, cells: Object.fromEntries([...tr.querySelectorAll("td[data-fl]")].map((td) => [Number(td.dataset.fl), td])) };
  });
  real.forEach((fl) => { floorBarRefs[fl.floor - 1] = { num: table.querySelector(`#flnum-${fl.floor}`) }; });
  if (future) {
    const p = document.createElement("p");
    p.className = "works-year-future";
    p.innerHTML = `Predicted CHI ${future.year} <span>~<span id="flnum-${future.floor}">0</span> works</span>`;
    catRowsEl.appendChild(p);
    floorBarRefs[future.floor - 1] = { num: p.querySelector(`#flnum-${future.floor}`) };
  }
}

// Landing "Now on view" rows (#245): the same colour, name, count and bar as the panel's rows above.
const onViewTotalEl = document.getElementById("museumOnViewTotal");
const onViewRefs = {};
{
  const rowsEl = document.getElementById("museumOnViewRows");
  DATA.categories.forEach((cat) => {
    const row = document.createElement("div");
    row.className = "museum-onview-row";
    row.innerHTML = `<span class="museum-onview-dot" aria-hidden="true" style="background:${cat.color};"></span><span class="museum-onview-label">${escapeHtml(cat.label)}</span><span class="museum-onview-num">0</span><span class="museum-onview-track" aria-hidden="true"><span class="museum-onview-fill" style="background:${cat.color};"></span></span>`;
    rowsEl?.appendChild(row);
    onViewRefs[cat.key] = { num: row.querySelector(".museum-onview-num"), fill: row.querySelector(".museum-onview-fill") };
  });
}

// Tiny trend line from the real per-year counts (2023 to 2026 solid, 2027 forecast dashed).
function trendSparkSvg(byFloor, color) {
  const v = (byFloor || []).map((n) => Number(n) || 0);
  if (v.length < 2) return "";
  const W = 46, H = 14, pad = 2;
  const max = Math.max(...v, 1);
  const pts = v.map((n, i) => [pad + (i * (W - pad * 2)) / (v.length - 1), H - pad - (n / max) * (H - pad * 2)]);
  const fmt = (arr) => arr.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const solid = pts.slice(0, -1);
  const tail = pts.slice(-2);
  return `<svg class="evo-spark-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" focusable="false">`
    + `<polyline points="${fmt(solid)}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<polyline points="${fmt(tail)}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 2"/>`
    + `</svg>`;
}

const evoRowsEl = document.getElementById("evolutionRows");
const evoRowRefs = {};
(DATA.evolution || []).forEach((ev) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "evolution-row";
  btn.dataset.evoId = ev.id;
  const growth = ev.byFloor[0] ? (ev.byFloor[3] / ev.byFloor[0]).toFixed(1) + "×" : "";
  btn.innerHTML = `
    <div class="evo-row-top">
      <span style="display:inline-flex;align-items:center;gap:7px;">
        <span class="legend-dot" style="background:${ev.color};"></span>
        <span>${ev.short}</span>
      </span>
      <span class="evo-row-trend">${trendSparkSvg(ev.byFloor, ev.color)}<span class="evo-growth" style="font-family:var(--font-mono);font-size:10.5px;color:${ev.color};">${growth}</span></span>
    </div>
    <div class="evo-row-spark">'23: ${ev.byFloor[0]} → '24: ${ev.byFloor[1]} → '25: ${ev.byFloor[2]} → '26: ${ev.byFloor[3]} → '27*: ~${ev.byFloor[4]}</div>
  `;
  evoRowsEl.appendChild(btn);
  evoRowRefs[ev.id] = btn;
});

const floorButtonsEl = document.getElementById("floorButtons");
const floorBtnRefs = [];
DATA.floors.slice().reverse().forEach((fl) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "floor-btn";
  btn.dataset.floorIdx = String(fl.floor - 1);
  btn.innerHTML = `
    <span class="floor-code">F${fl.floor}</span>
    <div style="flex:1;min-width:0;">
      <div class="floor-yr">${fl.isFuture ? `Predicted CHI ${fl.year}` : `CHI ${fl.year}`}</div>
      <div class="floor-yr-short">${fl.year}${fl.isFuture ? "*" : ""}</div>
      <div class="floor-city">${fl.isFuture ? (chi2027CountdownText() || "Trend Forecast") : fl.city}</div>
    </div>
    <span class="floor-cnt">${fl.isFuture ? "~" : ""}${fl.total.toLocaleString()}</span>
  `;
  floorButtonsEl.appendChild(btn);
  floorBtnRefs[fl.floor - 1] = btn;
});

const floorNavEl = floorButtonsEl.closest(".floor-nav");
const floorNavHead = floorNavEl ? floorNavEl.querySelector(".nav-head") : null;
const fullTowerBtn = document.getElementById("fullTowerBtn");
const floorNavMQ = window.matchMedia("(max-width: 640px)");
function applyFloorNavOrder() {
  const phone = floorNavMQ.matches;
  const ascending = floorBtnRefs.filter(Boolean); // F1 … F5
  if (phone) {
    // phones: a vertical "elevator" rail, top floor at the top, Full (whole tower) at the bottom
    ascending.slice().reverse().forEach((btn) => floorButtonsEl.appendChild(btn));
    if (fullTowerBtn && floorNavEl) floorNavEl.appendChild(fullTowerBtn);
  } else {
    ascending.slice().reverse().forEach((btn) => floorButtonsEl.appendChild(btn));
    if (fullTowerBtn && floorNavHead) floorNavHead.appendChild(fullTowerBtn);
  }
}
applyFloorNavOrder();
on(floorNavMQ, "change", applyFloorNavOrder);

// =========================================================================
// 7. STATE, CONTROLS, SEMANTIC ZOOM & SPECIMEN INSPECTOR
// =========================================================================
const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("reduce-motion");
// Fresh entry always plays the assembly unless the user prefers reduced motion.
// A seen-intro flag or a cached stream must not skip the intro or auto-open Details
// on a new visit — that previously leaked across links, the Museum button, and reloads via localStorage.
const skipIntroOnBoot = prefersReduced;
let simTime = skipIntroOnBoot ? T_TOTAL : 0;
let isPlaying = !skipIntroOnBoot;
let autoOrbit = !prefersReduced; // Turntable only while the assembly animation is playing.
// Works and Topics share this view. On arrival it turns very slowly, only a little, and the first
// drag, zoom, or pan stops it for the rest of the visit.
const GENTLE_YAW = 0.22; // about 13 degrees, there and back
const GENTLE_PERIOD = 36;
let gentleBase = null;
let gentleT = 0;
let gentleStopped = prefersReduced;
let bridgeTurn = null;
const BRIDGE_TURN_SECONDS = 3;
const BRIDGE_CLEARANCE_PX = 11;

function revealStreamBridges(stream) {
  bridgeTurn = stream.bridgeLines.length ? { stream, motion: null } : null;
}

/** Measure how much nearer stream lines cover the bridge dots at a given camera angle. */
function bridgeViewOverlap(view, orbs, lines, { w, h }) {
  const clearance = Math.max(BRIDGE_CLEARANCE_PX, 0.62 * view.zoom * h / (view.top - view.bottom));
  const projectedLines = lines.map(({ bridge, points }) => ({
    bridge,
    points: points.map((p) => p.clone().project(view)),
  }));
  return orbs.reduce((sum, { bridge, center }) => {
    const point = center.clone().project(view);
    let cover = 0;
    for (const line of projectedLines) {
      if (line.bridge === bridge) continue; // the dot belongs on this arc
      for (let i = 1; i < line.points.length; i++) {
        const a = line.points[i - 1], b = line.points[i];
        const dx = (b.x - a.x) * w / 2, dy = (b.y - a.y) * h / 2;
        const x = (point.x - a.x) * w / 2, y = (point.y - a.y) * h / 2;
        const t = clamp((x * dx + y * dy) / (dx * dx + dy * dy || 1));
        if (a.z + (b.z - a.z) * t >= point.z - 0.002) continue;
        cover = Math.max(cover, 1 - Math.hypot(x - t * dx, y - t * dy) / clearance);
      }
    }
    return sum + cover;
  }, 0);
}

function findBridgeTurn(stream) {
  museumRoot.updateMatrixWorld(true);
  const orbs = stream.bridgeLines.map((bridge) => ({
    bridge,
    center: stream.group.localToWorld(bridge.anchor.clone()),
  }));
  const lines = [];
  const addLine = (mesh, curve, bridge = null) => {
    if (mesh.layers.test(camera.layers)) lines.push({
      bridge,
      points: curve.getPoints(8).map((p) => mesh.localToWorld(p)),
    });
  };
  for (const ribbon of [...evolutionRibbons, ...customStreams]) {
    for (const seg of ribbon.stemSegments) addLine(seg.mesh, seg.curve);
    for (const bridge of ribbon.bridgeLines || []) addLine(bridge.tubeMesh, bridge.curve, bridge);
  }
  camera.updateMatrixWorld();
  const viewport = size();
  const overlap = bridgeViewOverlap(camera, orbs, lines, viewport);
  if (overlap < 0.08) return null;

  const dx = camera.position.x - controls.target.x;
  const dz = camera.position.z - controls.target.z;
  const radius = Math.hypot(dx, dz), start = Math.atan2(dz, dx);
  const probe = camera.clone();
  let best = overlap, yaw = 0;
  for (const angle of [0.13, -0.13, 0.26, -0.26, 0.39, -0.39, 0.52, -0.52]) {
    probe.position.set(controls.target.x + radius * Math.cos(start + angle), camera.position.y,
      controls.target.z + radius * Math.sin(start + angle));
    probe.lookAt(controls.target);
    probe.updateMatrixWorld();
    const score = bridgeViewOverlap(probe, orbs, lines, viewport) + Math.abs(angle) * 0.12;
    if (score < best) { best = score; yaw = angle; }
  }
  return { radius, start, yaw, elapsed: 0 };
}

// Reveal once after a trace. Manual navigation wins and reduced motion lifts the dots in place.
function stepBridgeTurn(dt) {
  if (!bridgeTurn) return false;
  const { stream } = bridgeTurn;
  if (!evolutionMode || museumView !== "3d" || !controls.enabled || focusedEvolutionId !== stream.id
      || !customStreams.includes(stream) || hiddenStreams.has(stream.id)) {
    bridgeTurn = null;
    return false;
  }
  if (!bridgeTurn.motion) {
    if (stream.growProg < 0.75) return false;
    bridgeTurn.motion = findBridgeTurn(stream);
    if (!bridgeTurn.motion) { bridgeTurn = null; return false; }
    stream.raiseBridges = true;
  }
  const motion = bridgeTurn.motion;
  if (!motion.yaw || reduceMotionOn()) { bridgeTurn = null; return false; }
  stopGentleTurn();
  motion.elapsed = Math.min(BRIDGE_TURN_SECONDS, motion.elapsed + dt);
  const angle = motion.start + motion.yaw * smoother(motion.elapsed / BRIDGE_TURN_SECONDS);
  camera.position.x = controls.target.x + motion.radius * Math.cos(angle);
  camera.position.z = controls.target.z + motion.radius * Math.sin(angle);
  if (motion.elapsed === BRIDGE_TURN_SECONDS) bridgeTurn = null;
  return true;
}
function stopGentleTurn() {
  gentleStopped = true;
  gentleBase = null;
}
function stepGentleTurn(dt) {
  if (gentleStopped || galleryDive || !controls.enabled) return;
  if (camLerp) { gentleBase = null; return; }
  if (!gentleBase) {
    const dx = camera.position.x - controls.target.x;
    const dz = camera.position.z - controls.target.z;
    const r = Math.hypot(dx, dz);
    if (r < 1e-3) return;
    gentleBase = { r, a: Math.atan2(dz, dx) };
    gentleT = 0;
  }
  gentleT += dt;
  const yaw = GENTLE_YAW * Math.sin((Math.PI * 2 * gentleT) / GENTLE_PERIOD);
  const a = gentleBase.a + yaw;
  camera.position.x = controls.target.x + gentleBase.r * Math.cos(a);
  camera.position.z = controls.target.z + gentleBase.r * Math.sin(a);
}
let evolutionMode = false;
let focusedCategory = null;
let focusedEvolutionId = null;
const hiddenStreams = new Set(); // ids taken off the tower with Hide stream
let keyTab = ""; // the rail's tab, "yours", "examples" or "all"; until one is chosen, Yours if you have a stream
let keyTabTapped = ""; // the tab last tapped by the user (an empty Yours shows only then)
let focusedFloorIdx = null;
let lookIdx = 0;
let camLerp = null;
let labelWalkTimer = 0; // #289: a year label's zoom-then-walk-in

const skipIntroBtn = document.getElementById("skipIntroBtn");
const stagePill = document.getElementById("stagePill");
const totalNumEl = document.getElementById("totalNum");
const semanticBadge = document.getElementById("semanticBadge");
const lookBtn = document.getElementById("lookBtn");
const clearCatBtn = document.getElementById("clearCatBtn");
const clearEvoBtn = document.getElementById("clearEvoBtn");
const specimenCard = document.getElementById("specimenCard");

const skipIntroLabel = document.getElementById("skipIntroLabel");
function syncPlayUI() {
  // Skip is the only way out of the landing; at the demo's last beat it becomes "Explore".
  const landing = inLanding();
  const ended = demoBeat === "handoff";
  skipIntroBtn.style.display = landing ? "inline-flex" : "none";
  root.classList.toggle("is-landing-built", landing && ended);
  if (skipIntroLabel) skipIntroLabel.textContent = ended ? "Explore" : "Skip";
  skipIntroBtn.setAttribute("aria-label", ended ? "Explore the Museum" : "Skip intro");
  skipIntroBtn.title = ended ? "Explore the Museum" : "Skip the intro";
  syncIntroPlayBtn();
  syncGestureCaption();
}

// Visible Play/Pause for the intro (#207): iOS Safari does not pass VoiceOver's Magic Tap to web pages,
// so Space/K alone left touch screen-reader users unable to pause. Landing only; the app has Replay all animation.
// Declared here, before syncIntroPlayBtn: with Reduce Motion the intro is skipped at start-up and the button
// is synced before the landing code below runs; a later `let` threw and the 3D Museum did not start (#266).
let landingPaused = false; // the round button, once the tower is built: holds the demo on its beat
var introPlayBtn = document.getElementById("introPlayBtn"); // var: syncPlayUI may run before this line
var introPlayKey = "";
function syncIntroPlayBtn() {
  if (!introPlayBtn) introPlayBtn = document.getElementById("introPlayBtn");
  if (!introPlayBtn) return;
  const built = simTime >= T_TOTAL && !isPlaying;
  const key = (built ? !landingPaused : isPlaying) ? "pause" : "play";
  if (key === introPlayKey) return;
  introPlayKey = key;
  const label = key === "pause" ? "Pause intro" : "Play intro";
  introPlayBtn.setAttribute("aria-label", label);
  introPlayBtn.title = label;
  introPlayBtn.dataset.state = key;
}
on(introPlayBtn, "click", () => { togglePlayback(); syncIntroPlayBtn(); });

const gestureCaptionEl = root.querySelector("#museum-gesture-caption");
let gestureCaptionCycle = "pending";
let gestureCaptionShownAt = 0;
let gestureCaptionHideTimer = 0;
let gestureCaptionFadeTimer = 0;

function reduceMotionOn() {
  return prefersReduced || document.documentElement.classList.contains("reduce-motion");
}

function clearGestureCaptionTimers() {
  if (gestureCaptionHideTimer) {
    clearTimeout(gestureCaptionHideTimer);
    gestureCaptionHideTimer = 0;
  }
  if (gestureCaptionFadeTimer) {
    clearTimeout(gestureCaptionFadeTimer);
    gestureCaptionFadeTimer = 0;
  }
}

function hideGestureCaption({ immediate = false } = {}) {
  clearGestureCaptionTimers();
  if (!gestureCaptionEl) return;
  const instant = immediate || reduceMotionOn();
  if (instant) {
    gestureCaptionEl.hidden = true;
    gestureCaptionEl.classList.remove("is-out");
    return;
  }
  if (gestureCaptionEl.hidden && !gestureCaptionEl.classList.contains("is-out")) return;
  gestureCaptionEl.hidden = false;
  gestureCaptionEl.classList.add("is-out");
  gestureCaptionFadeTimer = window.setTimeout(() => {
    gestureCaptionFadeTimer = 0;
    gestureCaptionEl.hidden = true;
    gestureCaptionEl.classList.remove("is-out");
  }, GESTURE_CAPTION_FADE_MS);
}

function positionGestureCaption() {
  if (!gestureCaptionEl || gestureCaptionEl.hidden) return;
  const wrap = document.getElementById("canvas-wrap") || root;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  if (w < 2 || h < 2) return;
  camera.updateMatrixWorld();
  const fg = floorGroups[0];
  const R = (fg && fg.plaque && fg.plaque.R) || FLOOR_R[0];
  // Settled F1 origin (the slab sits at local y = 0, 0.28 thick), not the rising intro pose.
  const yBottom = ((fg && fg.y0) != null ? fg.y0 : FLOOR_Y[0]) - 0.14;
  // F1 slab corners (for horizontal centering) plus the outer datum ring
  // (radius 15.2 at y = -1.35) so the line sits just under the base, not on it.
  const floorCorners = [
    [R, yBottom, R],
    [R, yBottom, -R],
    [-R, yBottom, R],
    [-R, yBottom, -R],
  ];
  const ringCorners = [
    [15.2, -1.35, 15.2],
    [15.2, -1.35, -15.2],
    [-15.2, -1.35, 15.2],
    [-15.2, -1.35, -15.2],
  ];
  let minSX = Infinity;
  let maxSX = -Infinity;
  let maxSY = -Infinity;
  const project = (x, y, z, trackFloorX) => {
    _captionAnchor.set(x, y, z);
    museumRoot.localToWorld(_captionAnchor);
    _captionAnchor.project(camera);
    const sx = (_captionAnchor.x * 0.5 + 0.5) * w;
    const sy = (-_captionAnchor.y * 0.5 + 0.5) * h;
    if (trackFloorX) {
      if (sx < minSX) minSX = sx;
      if (sx > maxSX) maxSX = sx;
    }
    if (sy > maxSY) maxSY = sy;
  };
  for (const [x, y, z] of floorCorners) project(x, y, z, true);
  for (const [x, y, z] of ringCorners) project(x, y, z, false);
  const capH = gestureCaptionEl.offsetHeight || 22;
  const capW = Math.min(gestureCaptionEl.offsetWidth || 160, w - 16);
  const dock = root.querySelector(".control-dock");
  const wrapRect = wrap.getBoundingClientRect();
  const dockTop = dock
    ? dock.getBoundingClientRect().top - wrapRect.top
    : h - 68;
  // Keep the line just under the floor / datum, above the dock / Skip intro.
  const minY = 8;
  const maxY = Math.max(minY, dockTop - capH - 12);
  const y = Math.min(maxY, Math.max(minY, maxSY + 12));
  const x = Math.min(w - capW / 2 - 8, Math.max(capW / 2 + 8, (minSX + maxSX) / 2));
  gestureCaptionEl.style.left = `${x.toFixed(1)}px`;
  gestureCaptionEl.style.top = `${y.toFixed(1)}px`;
  gestureCaptionEl.dataset.anchorX = x.toFixed(1);
  gestureCaptionEl.dataset.anchorY = y.toFixed(1);
}

function showGestureCaption() {
  if (!gestureCaptionEl) return;
  clearGestureCaptionTimers();
  gestureCaptionEl.textContent = gestureCaptionText({
    pointerCoarse: window.matchMedia("(pointer: coarse)").matches,
    maxTouchPoints: navigator.maxTouchPoints || 0,
  });
  gestureCaptionEl.classList.remove("is-out");
  gestureCaptionEl.hidden = false;
  gestureCaptionCycle = "visible";
  gestureCaptionShownAt = performance.now();
  gestureCaptionEl.dataset.shownAt = String(gestureCaptionShownAt);
  gestureCaptionEl.dataset.holdMs = String(GESTURE_CAPTION_HOLD_MS);
  positionGestureCaption();
  gestureCaptionHideTimer = window.setTimeout(() => {
    gestureCaptionHideTimer = 0;
    if (gestureCaptionCycle !== "visible") return;
    gestureCaptionCycle = "autohidden";
    hideGestureCaption({ immediate: false });
  }, GESTURE_CAPTION_HOLD_MS);
}

function resetGestureCaptionForIntro() {
  clearGestureCaptionTimers();
  gestureCaptionCycle = "pending";
  gestureCaptionShownAt = 0;
  if (gestureCaptionEl) {
    gestureCaptionEl.hidden = true;
    gestureCaptionEl.classList.remove("is-out");
  }
}

syncGestureCaption = function syncGestureCaption() {
  if (!gestureCaptionReady || !gestureCaptionEl) return;
  const eligible = gestureCaptionEligible({
    introActive: simTime < T_TOTAL - 0.05,
    detailsOpen: Boolean(panel?.classList.contains("open")),
    streamsOpen: Boolean(evolutionMode),
  });
  const action = gestureCaptionAction({
    eligible,
    cycle: gestureCaptionCycle,
    now: performance.now(),
    shownAt: gestureCaptionShownAt,
  });
  if (action === "hide-immediate") {
    hideGestureCaption({ immediate: true });
    if (gestureCaptionCycle === "visible" || gestureCaptionCycle === "pending") {
      gestureCaptionCycle = "dismissed";
    }
    return;
  }
  if (action === "stay-hidden" || action === "keep") return;
  if (action === "autohide") {
    gestureCaptionCycle = "autohidden";
    hideGestureCaption({ immediate: false });
    return;
  }
  if (action === "show") showGestureCaption();
}

cleanup.push(() => {
  gestureCaptionReady = false;
  clearGestureCaptionTimers();
});

syncPlayUI();

on(controls, "start", () => {
  clearTimeout(labelWalkTimer); // a drag cancels a year label's walk-in
  camLerp = null;
  autoOrbit = false;
  bridgeTurn = null;
  stopGentleTurn(); // navigating takes the view; the slow turn does not come back
});
on(controls, "end", () => {
  // A drag pauses the turntable. It resumes only if the assembly animation is still playing.
  autoOrbit = isPlaying && !prefersReduced;
});

const LANDING_HOLD_S = 0.8; // the counts settle ~0.7 s earlier, so the eye waits about 1.5 s
const LANDING_SPEED = 1.4; // the landing builds the tower a little faster than the 11 s assembly, after its prologue
let prologueLeft = 0; // seconds of prologue text still to show before the tower starts
let prologueShown = "";
/** The prologue's lines appear one by one, then give way to the tower. Driven by the animation clock, so Pause holds it. */
function syncPrologue() {
  const on = museumContent === "works" && prologueLeft > 0;
  const step = on ? prologueStep(PROLOGUE_S - prologueLeft) : "";
  if (step === prologueShown) return;
  prologueShown = step;
  root.classList.toggle("is-prologue", on);
  if (on) root.dataset.prologue = step; else delete root.dataset.prologue;
}
let landingHold = 0;

// Last act of the landing: one example search, typed into the search bar and traced through the floors.
function startDemo() {
  demoActive = true;
  landingHold = 0;
  topicRisePlayed = false; // the sample topics grow from the ground floor as the counts fade
  setMuseumContent("streams"); // the view is already 3D; setMuseumView would end the rise
  syncPlayUI();
  void playExampleTrace();
}
/** Leave the demo and take its example topic with it: the app starts with a clean tower. */
function endDemo() {
  demoActive = false;
  landingPaused = false;
  cancelExampleTrace();
  let removed = false;
  for (let i = customStreams.length - 1; i >= 0; i--) {
    if (!customStreams[i].example) continue;
    disposeCustomStream(customStreams[i]);
    customStreams.splice(i, 1);
    removed = true;
  }
  if (!removed) return;
  releaseStreamFold(); // the fold held the example alone on screen
  rebuildCustomPickables();
  focusedEvolutionId = null;
  closeSpecimenView({ restoreFocus: false });
  renderCustomStreamRows();
  syncEvolutionRowHighlight();
  renderStreamKey();
  refreshYearCounts();
}
// Tapping the search bar during the demo is "let me try": enter the app and type.
on(root, "click", (e) => {
  if (!demoActive || !e.target.closest("#museumExplore")) return;
  leaveLanding();
  streamQueryInput.focus();
});

// The intro ends on Works. The topic lines rise from the ground floor the first time the Topics tab is opened.
let streamRise = 1;
let topicRisePlayed = false;
const INTRO_STREAM_RISE_S = 1.5;

/** Finish the rise at once: the visitor has moved on to something else. */
function endTopicRise() {
  streamRise = 1;
}

// #289: a tapped stream grows again from the ground floor up before its walk opens.
const STREAM_REPLAY_S = 1.25;
let streamReplay = null; // { id, t0 }
function riseFor(id) {
  if (!streamReplay || streamReplay.id !== id) return streamRise;
  return clamp((performance.now() - streamReplay.t0) / (STREAM_REPLAY_S * 1000)) * 1.1;
}
function applyRibbonRise(rb) {
  const rise = riseFor(rb.id);
  (rb.stemSegments || []).forEach((seg) => {
    const start = ((seg.fromFi || 0) / 4) * 0.82;
    const local = smoother(clamp((rise - start) / 0.25));
    seg.reveal = local;
    if (!seg.isLine && seg.geo && typeof seg.geo.setDrawRange === "function") {
      seg.geo.setDrawRange(0, Math.floor((seg.totalIdx || 0) * local));
    }
  });
  rb.nodes.forEach((n) => {
    const nReveal = smoother(clamp((rise - n.floorIdx * 0.16) / 0.2));
    n.reveal = nReveal;
    n.mesh.scale.setScalar(0.35 + 0.65 * nReveal);
  });
}

function startFloorIntroPlayback() {
  endDemo();
  endTopicRise();
  simTime = 0;
  prologueLeft = 0; // #288: the prologue text gave way to the demo gallery
  focusedFloorIdx = null;
  isPlaying = true;
  autoOrbit = !prefersReduced;
  camLerp = { pos: HOME_POS.clone(), tgt: HOME_TGT.clone(), zoom: 1.0 };
  updateFloorNavUI(-1);
  resetGestureCaptionForIntro();
  setMuseumState(introState());
  syncPlayUI();
}


// Space / K: pause or resume the opening animation, or replay it once it has finished. There is no on-screen player.
togglePlayback = () => {
  if (simTime >= T_TOTAL && !isPlaying) {
    if (!inLanding()) return startFloorIntroPlayback(); // in the app: back to the landing animation
    landingPaused = !landingPaused;
  } else {
    isPlaying = !isPlaying;
    autoOrbit = isPlaying && !prefersReduced;
    if (isPlaying) setMuseumView("3d");
  }
  syncPlayUI();
};

/** Skip / Explore: leave the landing animation for the app, which is Topics only (#245). */
function leaveLanding() {
  endDemo();
  markMuseumSeen(museumStorage);
  prologueLeft = 0;
  simTime = T_TOTAL;
  isPlaying = false;
  autoOrbit = false;
  topicRisePlayed = true; // the six sample topics appear at once; only the example grows
  if (focusedCategory) setFocusedCategory(focusedCategory); // toggles it off
  focusFullTower();
  closeSpecimenView({ restoreFocus: false });
  setMuseumState(appState());
  syncPlayUI();
  activeContentBtn()?.focus();
}
on(skipIntroBtn, "click", () => {
  if (demoBeat !== "handoff" || reduceMotionOn()) return leaveLanding();
  // Explore: a burst of confetti in the sample streams' colours, then the app.
  const b = skipIntroBtn.getBoundingClientRect();
  const r = root.getBoundingClientRect();
  for (let i = 0; i < 14; i++) {
    const s = document.createElement("span");
    const a = (i / 14) * Math.PI * 2;
    s.className = "museum-confetti";
    s.style.cssText = `left:${b.left - r.left + b.width / 2}px;top:${b.top - r.top + b.height / 2}px;background:${evolutionRibbons[i % evolutionRibbons.length].data.color};--dx:${Math.cos(a) * 70}px;--dy:${Math.sin(a) * 55 - 20}px;--r:${a * 120}deg`;
    root.append(s);
    s.addEventListener("animationend", () => s.remove());
  }
  setTimeout(() => { if (inLanding()) leaveLanding(); }, 400);
});

// #288: the landing's demo gallery, over the built Museum. Skip (or "Try it") opens the Museum on its tabs;
// the Demos button beside Works / Topics brings it back.
const demosBtn = document.getElementById("museumDemosBtn");
if (!DEMOS.length) demosBtn.hidden = true;
const demoGallery = mountDemoGallery(root, {
  onToggle: (open) => {
    root.classList.toggle("is-demos", open);
    // The Museum underneath is out of reach while the gallery covers it.
    root.querySelectorAll(":scope > :not(#museumDemos)").forEach((n) => { n.inert = open; });
  },
  onSkip: (content) => {
    markMuseumSeen(museumStorage);
    const wasReopened = demoGallery.reopened;
    demoGallery.close();
    if (content) setMuseumContent(content);
    requestAnimationFrame(() => (content ? root.querySelector('#museumContentToggle [aria-checked="true"]') : wasReopened ? demosBtn : root.querySelector('#museumContentToggle [aria-checked="true"]'))?.focus());
  },
});
cleanup.push(() => demoGallery.destroy());
on(demosBtn, "click", () => {
  closeSpecimenView({ restoreFocus: false });
  demoGallery.reopened = true;
  demoGallery.open(museumContent === "streams" ? 1 : 0);
});

on(document.getElementById("replayBtn"), "click", () => {
  startFloorIntroPlayback();
});

function setEvolutionMode(on) {
  evolutionMode = on;
  evolutionGroup.visible = on;
  document.getElementById("categoryLegendWrap").style.display = on ? "none" : "block";
  document.getElementById("evolutionLegendWrap").style.display = on ? "block" : "none";
  if (on) {
    stagePill.textContent = "";
    stagePill.hidden = true;
  }
  if (on && simTime < T_TOTAL) {
    simTime = T_TOTAL;
    isPlaying = false;
    autoOrbit = false;
    syncPlayUI();
  } else {
    syncGestureCaption();
  }
  if (!on) {
    focusedEvolutionId = null;
    clearEvoBtn.style.display = "none";
  }
  renderStreamKey();
  updateSavedSceneLabel();
}

setMuseumContent = function setMuseumContent(content) {
  endTopicRise();
  museumContent = normalizeContent(content);
  if (museumContent !== "streams") bridgeTurn = null;
  if (museumContent === "streams" && !topicRisePlayed) {
    topicRisePlayed = true;
    streamRise = prefersReduced ? 1 : 0;
    evolutionRibbons.forEach(applyRibbonRise);
  }
  setEvolutionMode(museumContent === "streams");
  syncSwitches();
  syncCatSplitClass();
  applyCameraFrame(); // the phone landing frames the tower differently
};

setMuseumView = function setMuseumView(view) {
  endTopicRise();
  museumView = normalizeView(view);
  if (museumView !== "3d") bridgeTurn = null;
  if (museumView !== "details") topicsListOpen = false;
  setPanelOpen(museumView === "details");
  syncViewTouch();
  syncSwitches();
  syncCatSplitClass();
};

on(document.getElementById("closeDetailsBtn"), "click", () => {
  setMuseumView("3d");
  activeContentBtn()?.focus();
});
on(contentWorksBtn, "click", () => setMuseumContent("works"));
on(contentStreamsBtn, "click", () => setMuseumContent("streams"));
function bindSwitchKeys(group, values, current, set, buttons) {
  on(group, "keydown", (e) => {
    const next = nextSwitchValue(values, current(), e.key);
    if (next == null) return;
    e.preventDefault();
    set(next);
    buttons[values.indexOf(next)]?.focus();
  });
}
bindSwitchKeys(contentToggle, MUSEUM_CONTENTS, () => museumContent, (c) => setMuseumContent(c), [contentWorksBtn, contentStreamsBtn]);

const LOOKS = [
  { key: "day", label: "Gallery Day", night: false, bg: "#efeee9", fog: "#efeee9", keyInt: 1.15, hemiInt: 1.45, fillInt: 0.75, underInt: 0.45, keyCol: 0xfffcf7, ringCol: 0x9aa3b0 },
  { key: "stone", label: "UIUC Stone", night: false, bg: "#ffffff", fog: "#ffffff", keyInt: 1.25, hemiInt: 1.40, fillInt: 0.72, underInt: 0.45, keyCol: 0xfffaf2, ringCol: 0x13294b },
  { key: "night", label: "Exhibition Night", night: true, bg: "#0e131d", fog: "#0e131d", keyInt: 1.40, hemiInt: 1.10, fillInt: 0.90, underInt: 0.55, keyCol: 0xe6f0ff, ringCol: 0x566c8f },
];

    function applyLook(idx) {
      lookIdx = ((idx % LOOKS.length) + LOOKS.length) % LOOKS.length;
      const L = LOOKS[lookIdx];
      if (lookBtn) lookBtn.textContent = L.label;
      root.classList.toggle("look-night", L.key === "night");
      root.classList.toggle("look-stone", L.key === "stone");
      const hc = document.documentElement.classList.contains("high-contrast");
      const bg = hc ? (L.night ? "#000000" : "#ffffff") : L.bg;
      const fog = hc ? bg : L.fog;
      root.style.setProperty("--museum-bg", bg);
      scene.background.set(bg);
      scene.fog.color.set(fog);
      keyLight.intensity = L.keyInt;
      keyLight.color.setHex(L.keyCol);
      hemiLight.intensity = L.hemiInt;
      fillLight.intensity = L.fillInt;
      underFillLight.intensity = L.underInt;
      axisMat.color.setHex(L.ringCol);
      datumMaterials.forEach((dm) => {
        const tone = dm[L.key];
        if (!tone) return;
        dm.mat.color.setHex(tone.color);
        dm.maxOp = tone.op;
      });
      floorGroups.forEach((fgObj) => {
        fgObj.plaque.redraw(L.key);
        fgObj.mats.forEach((m) => {
          const targetCol = L.key === "night" ? m.nightColor : L.key === "stone" ? m.stoneColor : m.dayColor;
          if (targetCol) m.mat.color.copy(targetCol);
          const targetOp = L.key === "night" ? m.nightOp : L.key === "stone" ? m.stoneOp : m.dayOp;
          if (targetOp !== undefined) m.baseOp = targetOp;
        });
      });
    }
    function syncLookToAppTheme() {
      applyLook(initialLookIdx());
    }
    applyLook(initialLookIdx());
    on(window, "mochi:prefs", syncLookToAppTheme);
    on(lookBtn, "click", () => applyLook(lookIdx + 1));


// Category filter click
function catSplitWanted() {
  return museumView === "details" && museumContent === "works" && Boolean(focusedCategory) && size().w <= 640;
}
function syncCatSplitClass() {
  const on = catSplitWanted();
  root.classList.toggle("is-cat-split", on);
  if (on && focusedCategory) {
    const row = catRowRefs[focusedCategory]?.btn;
    if (row) scrollIntoContainer(row, { block: "nearest", container: scrollParent(row) });
  }
}
function setFocusedCategory(key) {
  endTopicRise();
  focusedCategory = focusedCategory === key ? null : key;
  clearCatBtn.style.display = focusedCategory ? "inline-block" : "none";
  DATA.categories.forEach((c) => {
    const r = catRowRefs[c.key].btn;
    r.classList.toggle("is-focused", focusedCategory === c.key);
    r.classList.toggle("is-dimmed", Boolean(focusedCategory && focusedCategory !== c.key));
  });
  syncCatSplitClass();
  renderStreamKey();
}

on(catRowsEl, "click", (e) => {
  const b = e.target.closest("[data-cat-key]");
  if (b) setFocusedCategory(b.dataset.catKey);
});
on(clearCatBtn, "click", () => setFocusedCategory(focusedCategory));

const specimenBody = document.getElementById("specimenBody");
const customStreamsSection = document.getElementById("customStreamsSection");
const customStreamRowsEl = document.getElementById("customStreamRows");
const clearCustomStreamsBtn = document.getElementById("clearCustomStreamsBtn");
const tracerForm = document.getElementById("tracerForm");
const streamQueryInput = document.getElementById("streamQueryInput");
// The empty search field types its hint, letter by letter, after an orange cursor; the real placeholder stays for
// assistive technology (hidden from sight while the typed copy shows). Reduced motion: the whole hint at once.
{
  const typing = document.getElementById("tracerTyping");
  const textEl = typing?.querySelector(".tracer-typing-text");
  const hint = streamQueryInput?.getAttribute("placeholder") || "";
  let timer = 0;
  const syncTyping = () => {
    const show = Boolean(typing) && !streamQueryInput.value && document.activeElement !== streamQueryInput;
    typing?.classList.toggle("on", show);
    streamQueryInput?.classList.toggle("is-typing-hint", show);
  };
  const typeHint = () => {
    if (!textEl) return;
    clearTimeout(timer);
    if (prefersReduced) { textEl.textContent = hint; return; }
    let n = 0;
    const step = () => {
      textEl.textContent = hint.slice(0, n);
      if (n++ < hint.length) timer = setTimeout(step, n < 2 ? 500 : 55 + Math.random() * 60);
    };
    step();
  };
  if (streamQueryInput && typing) {
    on(streamQueryInput, "focus", syncTyping);
    on(streamQueryInput, "input", syncTyping);
    on(streamQueryInput, "blur", () => { syncTyping(); if (!streamQueryInput.value) typeHint(); });
    // Typed again each time the Topics view shows the field.
    let wasStreams = root.classList.contains("is-streams");
    const typingMo = new MutationObserver(() => {
      const now = root.classList.contains("is-streams");
      if (now && !wasStreams && !streamQueryInput.value) typeHint();
      wasStreams = now;
    });
    typingMo.observe(root, { attributes: true, attributeFilter: ["class"] });
    cleanup.push(() => { typingMo.disconnect(); clearTimeout(timer); });
    syncTyping();
    typeHint();
  }
}
const traceStreamBtn = document.getElementById("traceStreamBtn");
const tracerStatusEl = document.getElementById("tracerStatus");
const customRowRefs = {};
let streamsHeldFold = false;
let foldedKeepId = null;

function setTracerStatus(msg, show = true) {
  tracerStatusEl.textContent = msg;
  tracerStatusEl.classList.toggle("visible", Boolean(show && msg));
}

function markKeptStreamRow() {
  customStreamRowsEl.querySelectorAll(".custom-row-wrap").forEach((row) => {
    const id = row.querySelector("[data-custom-stream-id]")?.dataset.customStreamId;
    if (id && id === foldedKeepId) row.dataset.kept = "1";
    else delete row.dataset.kept;
  });
}

function syncStreamFold() {
  root.classList.toggle("is-stream-fold", streamsHeldFold);
  if (clearEvoBtn) clearEvoBtn.style.display = (streamsHeldFold || focusedEvolutionId) ? "inline-block" : "none";
}

/** Existing streams stay hidden until Show all. `keepId` is the trace that may stay on screen. */
function holdStreamFold(keepId = null) {
  streamsHeldFold = true;
  foldedKeepId = keepId;
  markKeptStreamRow();
  syncStreamFold();
}

function releaseStreamFold() {
  streamsHeldFold = false;
  foldedKeepId = null;
  markKeptStreamRow();
  syncStreamFold();
}

/** The visitor's own name for a stream (e.g. "Chicago-area Pod"), from the panel row or the rail's Edit. */
function renameCustomStream(cs) {
  const name = window.prompt("Name this stream", streamName(cs));
  if (name == null) return;
  adoptExampleStream(cs);
  cs.label = name.trim().slice(0, 60) || null;
  saveActiveStreamsCache();
  renderCustomStreamRows(); // the rail too
  if (focusedEvolutionId === cs.id) setFocusedEvolution(cs.id, true); // its title card shows the new name
}

function renderCustomStreamRows() {
  customStreamRowsEl.innerHTML = "";
  Object.keys(customRowRefs).forEach((k) => delete customRowRefs[k]);
  clearCustomStreamsBtn.style.display = customStreams.length ? "inline-block" : "none";

  customStreams.slice().reverse().forEach((cs) => {
    if (hiddenStreams.has(cs.id)) return; // hidden: left out of the topics list
    const wrap = document.createElement("div");
    wrap.className = "custom-row-wrap";
    if (cs.id === foldedKeepId) wrap.dataset.kept = "1";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "evolution-row";
    btn.dataset.customStreamId = cs.id;
    btn.classList.toggle("is-focused", focusedEvolutionId === cs.id);
    const badgeTag = cs.appearance?.caption
      ? cs.appearance.caption
      : cs.savedPapers.size
        ? `${cs.savedPapers.size} added`
        : `${cs.mode === "paper" ? "Paper" : "Topic"} · ${cs.totalMatched}`;
    btn.innerHTML = `
      <div class="evo-row-top">
        <span style="display:inline-flex;align-items:center;gap:7px;min-width:0;">
          <span class="legend-dot" style="background:${cs.color};flex-shrink:0;"></span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(streamName(cs))}</span>
        </span>
        <span style="font-family:var(--font-mono);font-size:10px;color:${cs.color};flex-shrink:0;">${badgeTag}</span>
      </div>
      <div class="evo-row-spark">'23: ${cs.byFloor[0]} → '24: ${cs.byFloor[1]} → '25: ${cs.byFloor[2]} → '26: ${cs.byFloor[3]} → '27*: ${cs.byFloor[4] ? cs.byFloor[4] : (cs.predicted2027 != null ? `~${cs.predicted2027}` : "0")}</div>
    `;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "custom-del-btn";
    delBtn.title = "Remove this traced topic";
    delBtn.setAttribute("aria-label", `Remove topic ${streamName(cs)}`);
    delBtn.textContent = "✕";
    on(delBtn, "click", (e) => {
      e.stopPropagation();
      removeCustomStream(cs.id);
    });

    // rename: the user's own name for the stream (e.g. "Chicago-area Pod")
    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "custom-del-btn custom-rename-btn";
    renameBtn.title = "Rename this topic";
    renameBtn.setAttribute("aria-label", `Rename topic ${streamName(cs)}`);
    renameBtn.textContent = "✎";
    on(renameBtn, "click", (e) => {
      e.stopPropagation();
      renameCustomStream(cs);
    });

    wrap.appendChild(btn);
    wrap.appendChild(renameBtn);
    wrap.appendChild(delBtn);
    // several terms (#123): one chip per term with how many works it matched; ✕ re-traces without it
    if (Array.isArray(cs.terms) && cs.terms.length > 1) {
      const chips = document.createElement("div");
      chips.className = "term-chips";
      chips.setAttribute("aria-label", `Terms in ${streamName(cs)}`);
      cs.terms.forEach((t) => {
        const chip = document.createElement("span");
        chip.className = "term-chip";
        chip.innerHTML = `<span>${escapeHtml(t.term)}</span><b>${t.count}</b>`;
        const x = document.createElement("button");
        x.type = "button";
        x.className = "term-chip-x";
        x.textContent = "✕";
        x.setAttribute("aria-label", `Remove ${t.term} from this topic`);
        on(x, "click", (e) => {
          e.stopPropagation();
          const rest = cs.terms.map((u) => u.term).filter((u) => u !== t.term);
          if (rest.length) handleTraceSubmit(rest.join(", "), { replaceId: cs.id });
        });
        chip.appendChild(x);
        chips.appendChild(chip);
      });
      wrap.appendChild(chips);
    }
    customStreamRowsEl.appendChild(wrap);
    customRowRefs[cs.id] = btn;
  });
  renderStreamKey();
}


function syncEvolutionRowHighlight() {
  clearEvoBtn.style.display = (streamsHeldFold || focusedEvolutionId) ? "inline-block" : "none";
  (DATA.evolution || []).forEach((ev) => {
    const r = evoRowRefs[ev.id];
    if (!r) return;
    r.hidden = hiddenStreams.has(ev.id);
    r.classList.toggle("is-focused", focusedEvolutionId === ev.id);
  });
  customStreams.forEach((cs) => {
    const r = customRowRefs[cs.id];
    if (!r) return;
    r.classList.toggle("is-focused", focusedEvolutionId === cs.id);
  });
}


// Evolution thread filter click (handles both curated and user-traced streams)
function refreshYearCounts() {
  let counts = null;
  if (focusedEvolutionId) {
    const cs = customStreams.find((x) => x.id === focusedEvolutionId);
    const ev = cs ? null : (DATA.evolution || []).find((x) => x.id === focusedEvolutionId);
    counts = cs ? streamCountsByFloor(cs) : streamCountsByFloor(ev, requestEvolutionPaperCounts(ev));
  }
  plaqueStream.counts = counts;
  const streamSelected = Array.isArray(counts);
  document.querySelectorAll("#museumFloorLabels .museum-floor-label").forEach((lab, i) => {
    const el = lab.querySelector("span[data-sub]");
    if (!el) return; // the forecast floor has no count line
    // #289: Topics searches the full papers only, so its labels count those.
    const papers = museumContent === "streams" && !inLanding() ? Number(DATA.floors[i].counts?.papers) : NaN;
    el.textContent = streamSelected && !inLanding()
      ? plaqueSubtitle({ streamSelected, streamCount: counts[i] })
      : Number.isFinite(papers) ? `${papers.toLocaleString()} full papers` : el.dataset.sub; // the landing's stay as they are
  });
  floorBtnRefs.forEach((btn, i) => {
    if (!btn) return;
    const el = btn.querySelector(".floor-cnt");
    if (!el) return;
    const fl = DATA.floors[i];
    if (streamSelected) el.textContent = String(counts[i] || 0);
    else el.textContent = `${fl.isFuture ? "~" : ""}${fl.total.toLocaleString()}`;
  });
  applyPlaqueFactors(true);
}

// #289: a tapped bridge lights its stream, the example streams it meets, the other traced streams that meet those,
// and what they meet in turn; everything else steps back.
let bridgeLit = null;
function bridgeNetwork(cs) {
  const lit = new Set([cs.id]);
  const meets = (c) => (c.bridges || []).map((b) => b.id);
  meets(cs).forEach((id) => lit.add(id));
  customStreams.forEach((o) => {
    if (o.id === cs.id || hiddenStreams.has(o.id)) return;
    const m = meets(o);
    if (m.some((id) => lit.has(id))) { lit.add(o.id); m.forEach((id) => lit.add(id)); }
  });
  return lit;
}
function setFocusedEvolution(id, forceSelect = false, { card = true } = {}) {
  bridgeLit = null;
  focusedEvolutionId = (!forceSelect && focusedEvolutionId === id) ? null : id;
  syncEvolutionRowHighlight();
  renderStreamKey();
  refreshYearCounts();
  if (focusedEvolutionId && card) {
    const cs = customStreams.find((x) => x.id === focusedEvolutionId);
    if (cs) {
      showCustomStreamSpecimen(cs);
      return;
    }
    const ev = DATA.evolution.find((x) => x.id === focusedEvolutionId);
    if (ev) showEvolutionSpecimen(ev);
  }
}

/** A tap on the stream whose card is open, or Hide stream: nothing in focus and no card. */
function clearStreamFocus() {
  if (focusedEvolutionId) setFocusedEvolution(focusedEvolutionId);
  bridgeLit = null;
  closeSpecimenView({ restoreFocus: false });
  setMuseumView("3d");
}
/** Hide stream: off the tower but still in the rail, where a tap brings it back. Kept across reloads (#270). */
function setStreamHidden(id, hide, { persist = true } = {}) {
  if (hide === hiddenStreams.has(id)) return;
  const s = customStreams.find((x) => x.id === id) || evolutionRibbons.find((x) => x.id === id);
  if (!s) return;
  if (hide) hiddenStreams.add(id);
  else hiddenStreams.delete(id);
  if (persist) saveHiddenStreams();
  const parts = s.group ? [s.group] : [...s.stemSegments, ...s.nodes].map((part) => part.mesh);
  parts.forEach((part) => part.traverse((o) => o.layers.set(hide ? 1 : 0))); // layer 1 is neither drawn nor picked
  renderStreamKey();
  if (typeof syncEvolutionRowHighlight === "function") { syncEvolutionRowHighlight(); renderCustomStreamRows(); }
}
/** Hide survives a reload (mochi.museumHiddenStreams): ids of streams that are not on the tower yet are kept. */
function saveHiddenStreams() {
  const known = new Set([...customStreams, ...evolutionRibbons].map((x) => x.id));
  const pending = readHiddenStreams(museumStorage).filter((id) => !known.has(id));
  writeHiddenStreams(museumStorage, [...hiddenStreams, ...pending]);
}
function restoreHiddenStreams() {
  for (const id of readHiddenStreams(museumStorage)) setStreamHidden(id, true, { persist: false });
}
// Clicking a stream walks it: select it (the tower and the year counts follow) and climb its papers.
// A hidden stream is shown again first, as a tap on it did in the rail.
// #289: straight into the walk: no stream card or Details panel first, and none left behind when the walk closes.
// Rail controls can replay the stream before Tour. A tap on the stem opens Tour directly.
let streamReplayTimer = 0;
/** #289: light a stream up on the tower and regrow it, without opening its walk; a second tap lets it go. */
function lightStream(id) {
  setStreamHidden(id, false);
  setFocusedEvolution(id, false, { card: false });
  clearTimeout(streamReplayTimer);
  streamReplay = null;
  if (focusedEvolutionId !== id || prefersReduced) return;
  const cs = customStreams.find((x) => x.id === id);
  if (cs) cs.growProg = 0;
  else streamReplay = { id, t0: performance.now() };
  streamReplayTimer = setTimeout(() => { streamReplay = null; }, STREAM_REPLAY_S * 1000 + 250);
}
function selectAndWalkStream(id, { replay = true } = {}) {
  setStreamHidden(id, false);
  setFocusedEvolution(id, true, { card: false });
  if (specimenCard.classList.contains("visible")) closeSpecimenView({ restoreFocus: false });
  if (museumView === "details") setMuseumView("3d");
  clearTimeout(streamReplayTimer);
  if (!replay || prefersReduced) {
    streamReplay = null;
    walkStream(id);
    return;
  }
  const cs = customStreams.find((x) => x.id === id);
  if (cs) cs.growProg = 0; // a traced stream regrows through its own animation
  else streamReplay = { id, t0: performance.now() };
  streamReplayTimer = setTimeout(() => {
    streamReplay = null;
    if (focusedEvolutionId === id) walkStream(id);
  }, STREAM_REPLAY_S * 1000 + 250);
}
on(evoRowsEl, "click", (e) => {
  const b = e.target.closest("[data-evo-id]");
  if (b) selectAndWalkStream(b.dataset.evoId);
});
on(customStreamRowsEl, "click", (e) => {
  const b = e.target.closest("[data-custom-stream-id]");
  if (b) selectAndWalkStream(b.dataset.customStreamId);
});
on(clearEvoBtn, "click", () => {
  const had = focusedEvolutionId;
  releaseStreamFold();
  if (had) setFocusedEvolution(had);
});
on(clearCustomStreamsBtn, "click", () => {
  while (customStreams.length) disposeCustomStream(customStreams.pop());
  rebuildCustomPickables();
  saveActiveStreamsCache();
  if (focusedEvolutionId && focusedEvolutionId.startsWith("custom-")) {
    focusedEvolutionId = null;
    closeSpecimenView({ restoreFocus: false });
  }
  renderCustomStreamRows();
  syncEvolutionRowHighlight();
  refreshYearCounts();
  setTracerStatus("", false);
});

const streamEditDialog = root.querySelector("#streamEditDialog");
const streamEditForm = root.querySelector("#streamEditForm");
const editNameInput = streamEditForm.elements.streamName;
const editQueryInput = streamEditForm.elements.query;
const editCancelBtn = root.querySelector("#streamEditCancel");
const editSaveBtn = streamEditForm.querySelector('[type="submit"]');
const editStatus = root.querySelector("#streamEditStatus");
let editingStream = null;

function streamEditQuery(cs) {
  return cs.terms?.length ? cs.terms.map((term) => term.term).join(", ") : cs.query || "";
}

function openStreamEditor(cs) {
  editingStream = cs;
  editNameInput.value = streamName(cs);
  editQueryInput.value = streamEditQuery(cs);
  editQueryInput.required = cs.mode !== "orcid";
  root.querySelector("#streamEditTerms").hidden = !editQueryInput.required;
  root.querySelector("#streamEditHint").hidden = !editQueryInput.required;
  editStatus.textContent = "";
  streamEditDialog.showModal();
}

on(editCancelBtn, "click", () => streamEditDialog.close());
on(streamEditDialog, "cancel", (event) => {
  if (editSaveBtn.disabled) event.preventDefault();
});
on(streamEditDialog, "close", () => {
  const id = editingStream?.id;
  editingStream = null;
  if (id) root.querySelector(`[data-key-edit="${CSS.escape(id)}"]`)?.focus();
});
on(streamEditForm, "submit", async (event) => {
  event.preventDefault();
  const cs = editingStream;
  if (!cs || editSaveBtn.disabled) return;
  const name = editNameInput.value.trim();
  const label = name === streamName(cs) ? cs.label : name || null;
  const query = editQueryInput.value.trim();

  if (editQueryInput.required && query !== streamEditQuery(cs)) {
    if (!query) {
      editStatus.textContent = "Enter at least one search term.";
      return;
    }
    editSaveBtn.disabled = editCancelBtn.disabled = true;
    editStatus.textContent = "Updating stream…";
    try {
      if (!await handleTraceSubmit(query, { replaceId: cs.id, label, report: (msg) => { editStatus.textContent = msg; } })) return;
    } finally {
      editSaveBtn.disabled = editCancelBtn.disabled = false;
    }
  } else if (label !== cs.label) {
    adoptExampleStream(cs);
    cs.label = label;
    persistCustomStreamForStudio(cs);
    saveActiveStreamsCache();
    renderCustomStreamRows();
  }
  streamEditDialog.close();
});

function copyCustomStream(source) {
  if (customStreams.length >= MAX_CUSTOM_STREAMS) {
    setTracerStatus(`You can have up to ${MAX_CUSTOM_STREAMS} streams. Remove one to make a copy.`);
    return;
  }
  const { id, color, angle, label, example, savedPapers, ...result } = serializeCustomStream(source);
  result.matchesByFloor = source.matchesByFloor;
  const copy = createCustomStream3D(result, {
    label: `${streamName(source).slice(0, 53)} (copy)`,
    savedPapers,
  });
  persistCustomStreamForStudio(copy);
  saveActiveStreamsCache();
  renderCustomStreamRows();
  syncEvolutionRowHighlight();
  const rail = root.querySelector("#museumKeyRail");
  if (rail) rail.scrollTop = 0;
  root.querySelector(`[data-key-copy="${CSS.escape(copy.id)}"]`)?.focus();
  setTracerStatus(`Copied ${streamName(source)}.`);
}

async function handleTraceSubmit(rawQuery, { replaceId = null, example = false, label, report = setTracerStatus } = {}) {
  const q = (rawQuery || "").trim();
  if (!q) return;
  if (!example) cancelExampleTrace();
  const exampleRun = exampleTraceRun;
  traceStreamBtn.disabled = true;
  traceStreamBtn.textContent = "…";
  setTracerStatus("", false);
  try {
    const idxObj = await ensureCorpusIndex();
    // The corpus can take a while: by now the visitor may have moved on, and the example must not take over.
    if (example && (exampleRun !== exampleTraceRun || museumContent !== "streams" || customStreams.length)) return;
    const res = queryStream(q, idxObj);
    if (!res) {
      if (example) { cancelExampleTrace(); return; }
      report(splitTerms(q).length > 1 ? "No matches for any of these terms. Try broader ones." : "No matches. Try a broader keyword.");
      return;
    }
    const emptyTerms = (res.terms || []).filter((t) => !t.count).map((t) => t.term);
    if (!example) markMuseumSeen(museumStorage); // the landing's demo is not a visit
    // no extra overlay: switch to Streams in the 3D view; the new stream joins (and is highlighted in) the top bar
    setMuseumState({ view: "3d", content: "streams" });
    // If user re-traces an existing cached query, refresh it cleanly in place (preserving '+' saved papers!)
    const existingIdx = replaceId
      ? customStreams.findIndex((x) => x.id === replaceId)
      : customStreams.findIndex((x) => x.query.toLowerCase() === res.query.toLowerCase());
    let reuseOpts = {};
    if (existingIdx >= 0) {
      const old = customStreams[existingIdx];
      reuseOpts = {
        id: old.id,
        color: old.color,
        angle: old.angle,
        savedPapers: [...old.savedPapers.values()],
        label: old.example ? null : (old.label || null), // tracing the example's query yourself makes it yours
      };
      disposeCustomStream(old);
      customStreams.splice(existingIdx, 1);
    }
    if (label !== undefined) reuseOpts.label = label;
    if (example) reuseOpts = { ...reuseOpts, example: true, label: `Example · ${res.short || q}`, color: "#b05e34" }; // the accent: one clear line
    const cs = createCustomStream3D(res, reuseOpts);
    persistCustomStreamForStudio(cs);
    saveActiveStreamsCache();
    renderCustomStreamRows();
    closeSpecimenView({ restoreFocus: false });
    focusedEvolutionId = cs.id;
    if (!example) keyTab = "yours";
    syncEvolutionRowHighlight();
    renderStreamKey();
    refreshYearCounts();
    if (!example) setMuseumView("3d"); // no card over the stream just traced: the summary at the top, until it is tapped
    setTracerStatus(emptyTerms.length ? `No matches for ${emptyTerms.join(", ")}.` : "", Boolean(emptyTerms.length));
    if (!example) streamQueryInput.value = ""; // the example stays in the bar while its line grows
    holdStreamFold(cs.id);
    if (!example) streamQueryInput.blur(); // the phone keyboard closes, so the new stream is in view
    if (!example) {
      session.exitTraceSearch?.({ restoreFocus: false });
      revealStreamBridges(cs);
    }
    return cs;
  } catch (err) {
    console.error("handleTraceSubmit", err);
    if (example) { cancelExampleTrace(); return; } // the visitor asked for nothing: no error to show
    report("Could not load CHI paper corpus (data.js).");
  } finally {
    traceStreamBtn.disabled = false;
    traceStreamBtn.textContent = "Trace";
  }
}


// The landing's demo: type a query and trace it, to show how a topic grows (#245). Never saved.
let exampleTraceRun = 0;
function cancelExampleTrace() {
  exampleTraceRun++;
  demoBeat = ""; // tick() sets every scale each frame, so nothing stays enlarged
  // only what the example typed: never the visitor's own text
  if (typeSteps(EXAMPLE_TRACE_QUERY).includes(streamQueryInput.value)) streamQueryInput.value = "";
  if (demoCaption) { demoCaption = ""; syncSwitches(); }
}
/** The demo's clock: time passes only while it is not paused. */
async function demoWait(ms) {
  for (let last = performance.now(); ms > 0; ) {
    await new Promise((r) => setTimeout(r, 50));
    const now = performance.now();
    if (!landingPaused) ms -= now - last;
    last = now;
  }
}
async function playExampleTrace() {
  const run = ++exampleTraceRun;
  let cs;
  // The beats up to the search are always the same; the diamond's and the ball's follow once the example is traced.
  const beats = () => demoBeats({ papers: cs?.satellites.length, bridges: cs?.bridgeLines.length });
  for (let i = 0; i < beats().length; i++) {
    const beat = beats()[i];
    demoBeat = beat.id;
    demoBeatT = 0;
    demoBeatMs = beat.ms;
    demoCaption = beat.caption;
    syncSwitches();
    syncPlayUI();
    if (beat.id === "trace") {
      for (const typed of typeSteps(EXAMPLE_TRACE_QUERY)) {
        streamQueryInput.value = typed;
        await demoWait(220);
        if (run !== exampleTraceRun || !session) return;
      }
      if (museumContent !== "streams" || customStreams.length) { cancelExampleTrace(); return; }
      await handleTraceSubmit(EXAMPLE_TRACE_QUERY, { example: true });
      if (run !== exampleTraceRun) return;
      cs = customStreams.find((x) => x.example);
      demoCaptionEl.style.setProperty("--demo-meets", cs?.bridges?.[0]?.color || ""); // the caption's ball: the other half
    }
    await demoWait(beat.ms);
    // the line finishes growing before its diamonds are explained
    for (let i = 0; i < 20 && cs && cs.growProg < 1 && run === exampleTraceRun; i++) await demoWait(100);
    if (run !== exampleTraceRun) return;
  }
}
cleanup.push(() => { exampleTraceRun++; });

on(tracerForm, "submit", (e) => {
  e.preventDefault();
  handleTraceSubmit(streamQueryInput.value);
});
on(streamQueryInput, "input", () => {
  if (streamQueryInput.value.trim()) holdStreamFold(null);
});

const addMyStreamBtn = document.getElementById("addMyStreamBtn");
const orcidStreamOffer = document.getElementById("orcidStreamOffer");

async function offerOrcidStream() {
  const session = await loadAuth();
  if (orcidStreamOffer) orcidStreamOffer.hidden = !session.user;
}

async function handleAddMyStream() {
  const session = await loadAuth();
  if (!session.user) return;
  if (addMyStreamBtn) addMyStreamBtn.disabled = true;
  setTracerStatus("Looking up your CHI papers…", true);
  try {
    const idxObj = await ensureCorpusIndex();
    const lookup = await lookupOrcidChiWorks({ orcid: session.user.orcid, papers: window.CHI26_STUDIO_DATA?.papers || [] });
    if (!lookup.ok) {
      const msg = lookup.reason === "offline" ? ORCID_OFFLINE_MESSAGE : ORCID_NO_CHI_MESSAGE;
      setTracerStatus(msg, true);
      if (session.user.name && !streamQueryInput.value.trim()) {
        streamQueryInput.value = session.user.name;
        streamQueryInput.focus();
      }
      return;
    }
    const label = orcidStreamLabel(session.user);
    const res = queryOrcidStream(lookup.papers, idxObj, { label, orcid: lookup.orcid, dois: lookup.dois });
    if (!res) {
      setTracerStatus(ORCID_NO_CHI_MESSAGE, true);
      if (session.user.name && !streamQueryInput.value.trim()) {
        streamQueryInput.value = session.user.name;
        streamQueryInput.focus();
      }
      return;
    }
    markMuseumSeen(museumStorage);
    setMuseumState({ view: "3d", content: "streams" });
    const existingIdx = customStreams.findIndex((x) => x.mode === "orcid" && x.orcid === lookup.orcid);
    let reuseOpts = {};
    if (existingIdx >= 0) {
      const old = customStreams[existingIdx];
      reuseOpts = {
        id: old.id,
        color: old.color,
        angle: old.angle,
        savedPapers: [...old.savedPapers.values()],
        label: old.label || null,
      };
      disposeCustomStream(old);
      customStreams.splice(existingIdx, 1);
    }
    const cs = createCustomStream3D(res, reuseOpts);
    persistCustomStreamForStudio(cs);
    saveActiveStreamsCache();
    renderCustomStreamRows();
    closeSpecimenView({ restoreFocus: false });
    focusedEvolutionId = cs.id;
    keyTab = "yours";
    syncEvolutionRowHighlight();
    renderStreamKey();
    refreshYearCounts();
    setMuseumView("3d");
    setTracerStatus("", false);
    holdStreamFold(cs.id);
    revealStreamBridges(cs);
  } catch (err) {
    console.error("handleAddMyStream", err);
    setTracerStatus(ORCID_OFFLINE_MESSAGE, true);
  } finally {
    if (addMyStreamBtn) addMyStreamBtn.disabled = false;
  }
}

if (addMyStreamBtn) on(addMyStreamBtn, "click", () => { void handleAddMyStream(); });
void offerOrcidStream();

// Floor Navigation
// ---------- Colour key and floor captions (#123) ----------
const floorCaptionEl = document.getElementById("floorCaption");
const floorCaptionTextEl = document.getElementById("floorCaptionText");
let captionFloorIdx = -2;

/** "CHI 2024 Honolulu: 1,756 works" — total only while the floor assembles (#132). */
function floorCaptionText(fl) {
  const fmt = (n) => Number(n || 0).toLocaleString();
  if (fl.isFuture) {
    const days = chi2027CountdownText();
    const works = `Predicted CHI ${fl.year}: about ${fmt(fl.total)} works`;
    return days ? `${works}. ${days}` : works;
  }
  return `CHI ${fl.year} ${fl.city}: ${fmt(fl.total)} works`;
}
// ---------- Phone floor labels (#245, "Lights on" design) ----------
// On a phone the in-scene captions are too small and sit on the tower, so they are drawn as text
// at the right edge instead, each level with its floor. Wide screens keep the in-scene captions.
const floorLabelsEl = document.getElementById("museumFloorLabels");
const floorLabelEls = DATA.floors.map((fl) => {
  const el = document.createElement("div");
  el.className = `museum-floor-label${fl.isFuture ? " is-future" : ""}`;
  const { title, sub } = floorLabelParts(fl); // #289: "CHI'23 Hamburg", then "1,548 works" on the second line
  el.innerHTML = sub ? `<b>${escapeHtml(title)}</b><br><span data-sub="${escapeHtml(sub)}">${escapeHtml(sub)}</span>` : `<b>${escapeHtml(title)}</b>`;
  floorLabelsEl?.appendChild(el);
  return el;
});
// #289: the text labels, one right-aligned column level with the floors, on every screen size.
const useLandingLabels = () => true;
const LABEL_LIFT_PX = 12; // #289: the labels sit a little above each floor's middle, in Works and Topics
const LABEL_STEP_PX = 42; // #289: px between floor labels on a phone; the same in Works and Topics, whatever the 3D does
const _labelNdc = new THREE.Vector3();
// #289: the labels keep their place and spacing when the 3D is zoomed, panned or spun: they are laid out from the
// home view (same frame as the live camera, but at the home position and zoom 1), not from the live camera.
const labelCam = camera.clone();
function syncLabelCam() {
  labelCam.copy(camera);
  labelCam.position.copy(HOME_POS);
  labelCam.zoom = 1;
  labelCam.lookAt(HOME_TGT);
  labelCam.updateProjectionMatrix();
  labelCam.updateMatrixWorld();
}
/** Each label sits at its floor's height in the home view; opacity follows the in-scene caption it replaces. */
function placeLandingLabel(fi, opacity) {
  const el = floorLabelEls[fi];
  if (!el) return;
  if (opacity <= 0.01) { el.style.opacity = "0"; return; }
  if (fi === 0 || labelCam.left !== camera.left || labelCam.top !== camera.top) syncLabelCam();
  const yOf = (i) => {
    museumRoot.localToWorld(_labelNdc.set(0, FLOOR_Y[i] + FLOOR_H[i] * 0.5, 0)).project(labelCam);
    return ((1 - _labelNdc.y) / 2) * size().h;
  };
  // One fixed step between labels in Works and Topics alike, centred on the middle floor of the home view.
  // Desktop: never closer than the floors themselves, now that the tower is drawn taller.
  const step = size().w >= 900 ? Math.max(54, yOf(1) - yOf(2)) : size().w > 640 ? 54 : LABEL_STEP_PX;
  const y = yOf(2) + (2 - fi) * step - LABEL_LIFT_PX + floorLabelDemosShift(yOf, step);
  el.style.opacity = opacity.toFixed(2);
  el.style.transform = `translate(${((opacity - 1) * 6).toFixed(1)}px, ${y.toFixed(1)}px) translateY(-50%)`;
  if (DATA.floors[fi]?.isFuture) placeDemosByFloor(el, y);
}
/** Lowest top for the 44px Demos target: below the fixed Museum app-bar buttons, plus a gap. */
function demosSafeTop(host) {
  const hostBox = host.getBoundingClientRect();
  let top = DEMOS_PILL_GAP;
  for (const sel of [".appbar #account-actions", ".appbar .settingsbtn"]) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    top = Math.max(top, r.bottom - hostBox.top + DEMOS_PILL_GAP);
  }
  return top;
}

/**
 * The Demos pill stays right-aligned with the floor labels and sits fully above
 * the CHI '27 label (title, caption and countdown). If that would run into the
 * app bar, every floor label moves down by the same amount so the column keeps
 * its spacing.
 */
function placeDemosByFloor(label, labelMidY) {
  const btn = document.getElementById("museumDemosBtn");
  const host = btn?.offsetParent, col = label.offsetParent;
  if (!btn || !host || !col) return;
  btn.classList.add("is-by-floor");
  // Right edges line up with the label's text (the labels' column is narrower than the Museum on wide screens).
  const hostBox = host.getBoundingClientRect(), colBox = col.getBoundingClientRect();
  const right = hostBox.right - colBox.right + (parseFloat(getComputedStyle(label).right) || 0);
  btn.style.right = `${Math.round(right)}px`;
  const mid = colBox.top - hostBox.top + labelMidY;
  const { btnTop } = demosBtnPlacement({
    labelMidY: mid,
    labelHeight: label.getBoundingClientRect().height || 32,
    btnHeight: Math.max(DEMOS_PILL_MIN, btn.offsetHeight || DEMOS_PILL_MIN),
    safeTop: demosSafeTop(host),
  });
  btn.style.transform = `translateY(${btnTop.toFixed(1)}px)`;
}

/** How far to lower the label column so the Demos pill can sit above CHI '27 without leaving the canvas. */
function floorLabelDemosShift(yOf, step) {
  const fi = DATA.floors.findIndex((f) => f.isFuture);
  if (fi < 0) return 0;
  const el = floorLabelEls[fi];
  const btn = document.getElementById("museumDemosBtn");
  const host = btn?.offsetParent;
  if (!el || !btn || !host) return 0;
  const mid = yOf(2) + (2 - fi) * step - LABEL_LIFT_PX;
  return demosBtnPlacement({
    labelMidY: mid,
    labelHeight: el.getBoundingClientRect().height || 32,
    btnHeight: Math.max(DEMOS_PILL_MIN, btn.offsetHeight || DEMOS_PILL_MIN),
    safeTop: demosSafeTop(host),
  }).shift;
}
/** While the tower builds, say what each new floor holds; hide once it is built. */
function syncFloorCaption(buildingIdx) {
  const building = simTime < T_TOTAL && buildingIdx >= 0 && !evolutionMode;
  const idx = building ? buildingIdx : -1;
  if (idx === captionFloorIdx) return;
  captionFloorIdx = idx;
  if (idx < 0) { floorCaptionEl.hidden = true; return; }
  floorCaptionTextEl.textContent = floorCaptionText(DATA.floors[idx]);
  floorCaptionEl.hidden = false;
}

/**
 * The stream rail under the search bar: two tabs, Yours (newest first) and Examples, and under them the streams, each
 * a short line in its colour with its name. A column on wide screens. (In Works: what each box colour is.)
 * Your own stream in focus is also summed up in a line or two at the top, until its card opens.
 */
/** #289: short names in the Works key, which is one row that scrolls sideways. */
const KEY_SHORT = { posters: "Posters", workshops: "Workshops", demos: "Demos", journals: "Journals" };
function renderStreamKey() {
  const museumKeyEl = document.getElementById("museumKey");
  if (!museumKeyEl) return;
  const own = evolutionMode && customStreams.find((x) => x.id === focusedEvolutionId);
  document.getElementById("museumStreamSum").innerHTML = own ? traceSummary({ name: streamName(own), counts: streamCountsByFloor(own), years: FLOOR_YEARS, meets: (own.bridges || []).map((b) => b.short) }).map((line) => `<p>${escapeHtml(line)}</p>`).join("") : "";
  if (evolutionMode) {
    // Yours when you have a stream, else Examples (an empty Yours is shown only when you tap it).
    const tab = keyTabTapped === "all" ? "all" : customStreams.length ? keyTab || "yours" : keyTabTapped === "yours" ? "yours" : "examples";
    // One row per stream (#289): name and results in a fixed field that slides sideways, then icon buttons at the
    // right: Tour and Hide on every stream, plus Edit, Copy and Delete on yours. Hidden streams sink to the bottom.
    const ICON = {
      eye: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
      eyeOff: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`,
      pen: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>`,
      copy: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></svg>`,
      tour: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 10V5l9 6 9-6v5" style="stroke:#e76642;stroke-width:3"/><path d="M4 11v8m5-5v5" style="stroke:#843684;stroke-width:2.5"/><path d="M15 14v5m5-8v8" style="stroke:#f59a28;stroke-width:2.5"/><path d="M3 21h18" style="stroke:#bb4384;stroke-width:2.5"/><circle cx="12" cy="4" r="1.7" style="fill:#f59a28;stroke:none"/></svg>`,
      trash: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>`,
    };
    const row = (s, nm, result, own) => {
      const name = escapeHtml(nm);
      const id = escapeHtml(s.id);
      const hidden = hiddenStreams.has(s.id);
      const cls = `museum-key-item${hidden ? " is-hidden" : ""}${s.appearance && s.appearance.mode !== "stem" ? " is-dots" : ""}`; // papers drawn as diamonds, with no line
      const acts = `<button type="button" class="museum-key-icon" data-key-tour="${id}" aria-label="Tour stream ${name}: its papers year by year" title="Tour">${ICON.tour}</button><button type="button" class="museum-key-icon" data-key-hide="${id}" aria-pressed="${hidden}" aria-label="${hidden ? "Show" : "Hide"} stream ${name} on the tower" title="${hidden ? "Show" : "Hide"}">${hidden ? ICON.eyeOff : ICON.eye}</button>${own ? `<button type="button" class="museum-key-icon" data-key-edit="${id}" aria-label="Edit stream ${name}" title="Edit">${ICON.pen}</button><button type="button" class="museum-key-icon" data-key-copy="${id}" aria-label="Copy stream ${name}" title="Copy">${ICON.copy}</button><button type="button" class="museum-key-icon" data-key-remove="${id}" aria-label="Delete stream ${name}" title="Delete">${ICON.trash}</button>` : ""}`;
      return { hidden, html: `<div class="museum-key-row${hidden ? " is-hidden" : ""}">
        <div class="museum-key-row-text"><button type="button" class="${cls}" style="--c:${s.color}" data-key-stream="${id}" aria-pressed="${focusedEvolutionId === s.id}" aria-label="${name} ${escapeHtml(result)}. ${hidden ? "Hidden; show it again on the tower" : "Light it up on the tower"}"><i class="museum-key-line"></i><b>${name}</b> <span class="museum-key-row-res">${escapeHtml(result)}</span></button></div>
        <div class="museum-key-row-acts" data-target-alt="the topics list (list button) and the stream's card hide, rename and delete too">${acts}</div>
      </div>` };
    };
    const sink = (rows) => [...rows.filter((r) => !r.hidden), ...rows.filter((r) => r.hidden)].map((r) => r.html);
    const builtIn = sink((DATA.evolution || []).map((ev) => {
      const bf = ev.byFloor || [];
      const n = bf.slice(0, 4).reduce((x, y) => x + (y || 0), 0); // the four real years, '23–'26
      const growth = bf[0] ? `${(bf[3] / bf[0]).toFixed(1)}× since '23` : "";
      return row(ev, ev.short, [`${n.toLocaleString()} papers`, growth].filter(Boolean).join(" · "), false);
    }));
    const mine = sink(customStreams.slice().reverse().map((cs) => {
      const nm = streamName(cs);
      const lines = traceSummary({ name: nm, counts: streamCountsByFloor(cs), years: FLOOR_YEARS, meets: (cs.bridges || []).map((b) => b.short) });
      return row(cs, nm, [lines[0].slice(nm.length + 3).replace(/, \d{4}(–\d{4})?$/, ""), lines[1]].filter(Boolean).join(" · "), true);
    }));
    // #289: All lists yours, then the examples.
    const shown = tab === "yours" ? mine : tab === "all" ? [...mine, ...builtIn] : builtIn;
    const prevRail = document.getElementById("museumKeyRail");
    const keepTop = prevRail && prevRail.dataset.tab === tab ? prevRail.scrollTop : 0; // a redraw keeps the row in view
    museumKeyEl.innerHTML = `<div class="museum-key-head"><button type="button" class="museum-key-tab" data-key-tab="yours" aria-pressed="${tab === "yours"}">Yours (${mine.length})</button><button type="button" class="museum-key-tab" data-key-tab="examples" aria-pressed="${tab === "examples"}">Examples (${builtIn.length})</button><button type="button" class="museum-key-tab" data-key-tab="all" aria-pressed="${tab === "all"}">All</button></div>
      <div class="museum-key-rows-wrap"><div class="museum-key-rail is-rows" id="museumKeyRail" data-tab="${tab}">${shown.join("") || `<p class="museum-key-hint">Trace your name above to add a stream.</p>`}</div>${shown.length > 1 ? `<button type="button" class="museum-key-more" id="museumKeyMore" aria-label="Next stream" aria-controls="museumKeyRail"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>` : ""}</div>`;
    const rail = document.getElementById("museumKeyRail");
    if (rail && keepTop) rail.scrollTop = keepTop;
    syncKeyMore();
  } else {
    const item = (color, label, attrs, pressed) =>
      `<button type="button" class="museum-key-item" ${attrs} aria-pressed="${pressed}"><span class="legend-dot" style="background:${color};"></span><span>${escapeHtml(label)}</span></button>`;
    museumKeyEl.setAttribute("aria-label", "Works: what each box colour is; tap one to focus it");
    // Hidden on the landing, where "Now on view" is the legend (#245); kept for the details views of Works.
    museumKeyEl.innerHTML = `${item("var(--ms-ink-muted)", "All", `data-key-cat="" aria-label="All kinds of work"`, !focusedCategory)}${DATA.categories.map((c) => item(c.color, KEY_SHORT[c.key] || c.label, `data-key-cat="${escapeHtml(c.key)}" aria-label="${escapeHtml(c.label)}: focus these boxes"`, focusedCategory === c.key)).join("")}`;
  }
}
// One stream row shows at a time; the arrow steps down a row, and at the last row it points up (back to the top).
function syncKeyMore() {
  const rail = document.getElementById("museumKeyRail");
  if (!rail) return;
  const rows = [...rail.querySelectorAll(".museum-key-row")];
  // The open tab reads "Examples (2/8)": rows seen so far (down to the last one fully in view) out of all of them.
  // A phone shows one row in the rail; a desktop shows as many as fit in the key, which scrolls.
  const tabBtn = document.querySelector('#museumKey .museum-key-tab[aria-pressed="true"]');
  if (tabBtn && rows.length > 1) {
    const box = (rail.scrollHeight > rail.clientHeight + 1 ? rail : document.getElementById("museumKey")).getBoundingClientRect();
    let seen = 0;
    rows.forEach((r, i) => { if (r.getBoundingClientRect().bottom <= box.bottom + 1) seen = i + 1; });
    tabBtn.textContent = tabBtn.textContent.replace(/\(\d+(\/\d+)?\)$/, `(${Math.max(1, seen)}/${rows.length})`);
  }
  const more = document.getElementById("museumKeyMore");
  if (!more) return;
  const end = rail.scrollTop + rail.clientHeight >= rail.scrollHeight - 2;
  more.classList.toggle("at-end", end);
  more.setAttribute("aria-label", end ? "Back to the first stream" : "Next stream");
}
on(document, "scroll", (e) => { if (e.target?.id === "museumKeyRail" || e.target?.id === "museumKey") syncKeyMore(); }, true);
on(window, "resize", () => syncKeyMore());
on(document.getElementById("museumKey"), "click", (e) => {
  const hit = (attr) => e.target.closest(`[${attr}]`);
  if (e.target.closest("#museumKeyMore")) {
    const rail = document.getElementById("museumKeyRail");
    const rowH = rail.querySelector(".museum-key-row")?.offsetHeight || 44;
    const end = rail.scrollTop + rail.clientHeight >= rail.scrollHeight - 2;
    rail.scrollTo({ top: end ? 0 : Math.round(rail.scrollTop / rowH + 1) * rowH, behavior: prefersReduced ? "auto" : "smooth" });
    return;
  }
  if (hit("data-key-tab")) {
    keyTab = hit("data-key-tab").dataset.keyTab;
    keyTabTapped = keyTab;
    // All: every line on the tower at full strength (no stream or bridge in focus).
    if (keyTab === "all" && (focusedEvolutionId || bridgeLit)) clearStreamFocus();
    renderStreamKey();
    document.querySelector(`#museumKey [data-key-tab="${keyTab}"]`).focus();
  } else if (hit("data-key-hide")) {
    const id = hit("data-key-hide").dataset.keyHide;
    const hide = !hiddenStreams.has(id);
    setStreamHidden(id, hide);
    if (hide && id === focusedEvolutionId) clearStreamFocus();
    document.querySelector(`#museumKey [data-key-hide="${CSS.escape(id)}"]`)?.focus();
  } else if (hit("data-key-tour")) {
    // #289: the Tour button redraws the stream up the tower, then opens its walk.
    setMuseumState({ content: "streams" });
    selectAndWalkStream(hit("data-key-tour").dataset.keyTour);
  } else if (hit("data-key-edit")) {
    const cs = customStreams.find((stream) => stream.id === hit("data-key-edit").dataset.keyEdit);
    if (cs) openStreamEditor(cs);
  } else if (hit("data-key-copy")) {
    const cs = customStreams.find((stream) => stream.id === hit("data-key-copy").dataset.keyCopy);
    if (cs) copyCustomStream(cs);
  } else if (hit("data-key-remove")) {
    removeCustomStream(hit("data-key-remove").dataset.keyRemove);
  } else if (hit("data-key-stream")) {
    // #289: a tap on the name lights the stream up on the tower (again: lets it go); its Tour button opens the walk.
    setMuseumState({ content: "streams" });
    lightStream(hit("data-key-stream").dataset.keyStream);
  } else if (hit("data-key-cat")) {
    setFocusedCategory(hit("data-key-cat").dataset.keyCat); // toggles; redraws the key
  }
});

renderStreamKey();

function updateFloorNavUI(buildingIdx) {
  floorBtnRefs.forEach((btn, idx) => {
    btn.classList.toggle("active", focusedFloorIdx === idx);
    btn.classList.toggle("building", buildingIdx === idx && focusedFloorIdx !== idx);
  });
}

function focusFloor(idx, { details = true } = {}) {
  bridgeTurn = null;
  focusedFloorIdx = idx;
  if (simTime < FLOOR_WINDOWS[idx].end) {
    simTime = FLOOR_WINDOWS[idx].end;
    isPlaying = false;
    autoOrbit = false;
    syncPlayUI();
  }
  const ty = FLOOR_Y[idx] + FLOOR_H[idx] * 0.5;
  camLerp = {
    pos: new THREE.Vector3(38, ty + 18, 38),
    tgt: new THREE.Vector3(0, ty, 0),
    zoom: 1.95, // Semantic zoom reveals individual artifacts on this floor!
  };
  updateFloorNavUI(-1);
  if (details) showArtifactSpecimen(idx, focusedCategory || "papers", 0);
}

function focusFullTower() {
  bridgeTurn = null;
  focusedFloorIdx = null;
  camLerp = { pos: HOME_POS.clone(), tgt: HOME_TGT.clone(), zoom: 1.0 };
  updateFloorNavUI(-1);
}

// #289: a tap on a floor label zooms to that floor. The labels are hidden from screen readers; the floor
// buttons (and Explore as list) do the same for them.
floorLabelEls.forEach((el, fi) => {
  el.dataset.fi = String(fi);
  if (DATA.floors[fi].isFuture) return; // the forecast floor's label is text only (#289)
  on(el, "click", () => zoomThenWalkIn(fi));
});
// A year label zooms to its floor for about a second, then walks into that floor's gallery.
// Another tap, a drag or another camera move in that second cancels the walk-in.
function zoomThenWalkIn(fi) {
  clearTimeout(labelWalkTimer);
  focusFloor(fi, { details: false });
  const lerp = camLerp;
  labelWalkTimer = setTimeout(() => {
    if (focusedFloorIdx !== fi || (camLerp && camLerp !== lerp) || gallery.isOpen()) return;
    enterGallery(fi);
  }, prefersReduced ? 0 : 1000);
}

on(floorButtonsEl, "click", (e) => {
  const btn = e.target.closest("[data-floor-idx]");
  if (!btn) return;
  const idx = Number(btn.dataset.floorIdx);
  // The same floor button that opened the details closes them.
  if (museumView === "details" && activeSpecimen?.floorIdx === idx && !topicsListOpen && !specimenBody?.querySelector(".museum-list")) {
    closeSpecimenView({ restoreFocus: false });
    setMuseumView("3d");
    btn.focus();
    return;
  }
  focusFloor(idx);
});

on(document.getElementById("fullTowerBtn"), "click", () => {
  focusFullTower();
});

// Specimen Inspector (Supports browsing real CHI works + opening DOI / YouTube Video!)
let activeSpecimen = null;
async function addSpecimenDiscussionLink(item, actions) {
  const id = item.discussionId ?? (item.discussionTopic === "chi2027-adaptive-fading"
    ? window.MOCHI_CONFIG?.circle2027DiscussionId : null);
  if (typeof id !== "string" || !/^[\w-]{6,40}$/.test(id)) return;

  try {
    const response = await fetch(`api/v1/circle/discussions/${id}`);
    if (!response.ok || (await response.json())?.discussion?.id !== id) return;
  } catch {
    return;
  }
  if (!actions.isConnected || museumView !== "details" || !actions.closest(".specimen-card.visible")) return;
  const link = document.createElement("a");
  link.href = `#/circle/discussions/${id}`;
  link.className = "spec-btn";
  link.textContent = "Discuss in Circles";
  actions.append(link);
}

function showArtifactSpecimen(floorIdx, catKey, sampleIdx, { fromList = false } = {}) {
  const fl = DATA.floors[floorIdx];
  const cat = CAT_MAP[catKey];
  const list = fl.samples[catKey] || [];
  const idx = list.length ? ((sampleIdx % list.length) + list.length) % list.length : 0;
  const item = list[idx] || { t: `CHI ${fl.year} ${cat.label}`, k: cat.label, a: `CHI ${fl.year}`, u: "", v: "" };
  activeSpecimen = { floorIdx, catKey, idx, total: list.length };

  const flLabel = fl.isFuture ? `Predicted CHI ${fl.year}` : `CHI ${fl.year}`;
  specimenBody.style.display = "none";
  specimenBody.innerHTML = "";
  document.getElementById("specimenBadge").innerHTML = `<span class="legend-dot" style="background:${cat.color};"></span> F${fl.floor} · ${flLabel} · ${item.k || cat.label}`;
  document.getElementById("specimenTitle").textContent = item.t;
  // Forecast floors list predictions, not papers: their "a" is a source note, not authors.
  const realSample = Boolean(list[idx]) && !fl.isFuture;
  const subEl = document.getElementById("specimenSub");
  if (item.a && realSample) subEl.innerHTML = paperCardAuthors({ title: item.t, authors: item.a, url: item.u });
  else subEl.textContent = item.a ? `Authors: ${item.a}` : `ACM ${flLabel} (${fl.city})`;
  // museum_data.js keeps at most 3 authors per sample; show the full list from the
  // Studio corpus (data.js) once it is available, if this card is still on screen.
  if (realSample && item.a && item.t && item.a.split(",").length >= 3) {
    const shownKey = `${floorIdx}|${catKey}|${idx}`;
    fullAuthorsForTitle(item.t).then((full) => {
      if (!full || !activeSpecimen) return;
      if (`${activeSpecimen.floorIdx}|${activeSpecimen.catKey}|${activeSpecimen.idx}` !== shownKey) return;
      // Keep focus on an author toggle that is being used; only redraw when the list really grew.
      if (subEl.contains(document.activeElement) || full.length <= item.a.split(",").length) return;
      subEl.innerHTML = paperCardAuthors({ title: item.t, authors: full, url: item.u });
    });
  }
  setSpecimenMeta(`${cat.archRole} · ${fl.counts[catKey].toLocaleString()} ${cat.label.toLowerCase()} on Floor ${fl.floor} (Sample ${idx + 1} of ${Math.max(1, list.length)})`);

  const foot = document.getElementById("specimenFoot");
  foot.innerHTML = `
    <div style="display:inline-flex;gap:5px;">
      <button type="button" class="spec-btn" id="specPrevBtn">← Prev</button>
      <button type="button" class="spec-btn" id="specNextBtn">Next →</button>
    </div>
    <div id="specimenActions" style="display:inline-flex;gap:5px;">
      ${item.v ? `<a href="${item.v}" target="_blank" rel="noopener noreferrer" class="spec-btn">▶ Talk</a>` : ""}
      ${item.u ? `<a href="${item.u}" target="_blank" rel="noopener noreferrer" class="spec-btn">DOI ↗</a>` : ""}
    </div>
  `;
  foot.insertAdjacentHTML("beforeend", `<button type="button" class="spec-btn spec-walk-in" id="specWalkInBtn" aria-label="Walk into floor ${fl.floor}: see its works hung in a gallery">Walk in →</button>`);
  on(foot.querySelector("#specWalkInBtn"), "click", () => enterGallery(floorIdx, { catKey, workIdx: idx }));
  on(foot.querySelector("#specPrevBtn"), "click", () => showArtifactSpecimen(floorIdx, catKey, idx - 1, { fromList }));
  on(foot.querySelector("#specNextBtn"), "click", () => showArtifactSpecimen(floorIdx, catKey, idx + 1, { fromList }));
  if (fromList) {
    foot.insertAdjacentHTML("afterbegin", `<button type="button" class="spec-btn" id="specListBtn" aria-label="Back to the list of floors">List</button>`);
    on(foot.querySelector("#specListBtn"), "click", () => showMuseumList({ focusFloor: floorIdx, focusCat: catKey }));
  }
  openSpecimenView();
  addSpecimenDiscussionLink(item, foot.querySelector("#specimenActions"));
}

// Explore as list (#207): the same works as the 3D tower as one summary table, kinds of work by CHI '23–'26.
// Every count is a button that opens that floor's sample works (the existing card with Prev / Next).
// The predicted CHI 2027 floor sits under the table as one line, not a column.
function museumListHtml() {
  const real = DATA.floors.filter((fl) => !fl.isFuture);
  const future = DATA.floors.find((fl) => fl.isFuture);
  const yy = (fl) => `'${String(fl.year).slice(-2)}`;
  const head = real.map((fl) => `<th scope="col"><abbr title="${escapeHtml(`CHI ${fl.year} ${fl.city}`)}">${yy(fl)}</abbr></th>`).join("");
  const cell = (fl, c) => {
    const fi = DATA.floors.indexOf(fl);
    const n = Number(fl.counts && fl.counts[c.key]) || 0;
    const samples = (fl.samples && fl.samples[c.key]) || [];
    if (!n && !samples.length) return `<td><span class="museum-list-none" aria-label="none">–</span></td>`;
    return `<td><button type="button" class="museum-list-cat" data-list-floor="${fi}" data-list-cat="${escapeHtml(c.key)}" aria-label="${escapeHtml(`${c.label}, CHI ${fl.year}: ${n.toLocaleString()}. Open sample works`)}">${n.toLocaleString()}</button></td>`;
  };
  const rows = DATA.categories.map((c) => `<tr><th scope="row"><span class="legend-dot" style="background:${c.color};" aria-hidden="true"></span>${escapeHtml(KEY_SHORT[c.key] || c.label)}</th>${real.map((fl) => cell(fl, c)).join("")}</tr>`).join("");
  const totals = `<tr class="museum-list-total"><th scope="row">All works</th>${real.map((fl) => `<td>${(Number(fl.total) || 0).toLocaleString()}</td>`).join("")}</tr>`;
  let foot = "";
  if (future) {
    const fi = DATA.floors.indexOf(future);
    const firstCat = DATA.categories.find((c) => (future.samples?.[c.key] || []).length || Number(future.counts?.[c.key]))?.key || "papers";
    foot = `<button type="button" class="museum-list-future" data-list-floor="${fi}" data-list-cat="${escapeHtml(firstCat)}" >Predicted CHI ${future.year} <span class="museum-list-n"><span aria-hidden="true">~</span><span class="sr-only">about </span>${(Number(future.total) || 0).toLocaleString()} works</span></button>`; // name = visible text, "~" read as "about"
  }
  return `<div class="museum-list" role="region" aria-label="Works by year"><table class="museum-list-table"><caption class="sr-only">Works by kind and CHI year</caption><thead><tr><th scope="col"><span class="sr-only">Kind of work</span></th>${head}</tr></thead><tbody>${rows}${totals}</tbody></table>${foot}</div>`;
}
// Topics: the list button (and only it) opens the topics list: every stream not hidden or deleted (#289).
let topicsListOpen = false;
function showTopicsList() {
  releaseStreamFold();
  syncEvolutionRowHighlight();
  renderCustomStreamRows();
  closeSpecimenView({ restoreFocus: false });
  setMuseumView("details");
  topicsListOpen = true;
  requestAnimationFrame(() => document.querySelector("#evolutionLegendWrap .evolution-row:not([hidden]), #customStreamRows button")?.focus());
}
function showMuseumList({ focusFloor: ff = null, focusCat = null } = {}) {
  if (evolutionMode) { showTopicsList(); return; }
  activeSpecimen = null;
  document.getElementById("specimenBadge").textContent = "";
  document.getElementById("specimenTitle").textContent = "Works by year";
  document.getElementById("specimenSub").textContent = "";
  setSpecimenMeta("");
  specimenBody.innerHTML = museumListHtml();
  specimenBody.style.display = "flex";
  document.getElementById("specimenFoot").innerHTML = "";
  openSpecimenView({ worksList: true });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const target = ff != null ? specimenBody.querySelector(`[data-list-floor="${ff}"][data-list-cat="${focusCat}"]`) : null;
    (target || document.getElementById("specimenTitle"))?.focus();
  }));
}
on(specimenBody, "click", (e) => {
  const b = e.target.closest && e.target.closest("[data-list-cat]");
  if (!b) return;
  showArtifactSpecimen(Number(b.dataset.listFloor), b.dataset.listCat, 0, { fromList: true });
});
on(document.getElementById("museumListBtn"), "click", () => {
  const listBtn = document.getElementById("museumListBtn");
  const listOpen = museumView === "details" && (topicsListOpen || Boolean(specimenBody?.querySelector(".museum-list")));
  if (listOpen) {
    closeSpecimenView({ restoreFocus: false });
    setMuseumView("3d");
    listBtn?.focus();
    return;
  }
  showMuseumList();
});

// A spoken summary of the 3D scene (#207), not just its title: floors, years, cities and counts.
{
  const wrap = document.getElementById("canvas-wrap");
  if (wrap) {
    const parts = DATA.floors.map((fl) => `${fl.isFuture ? `predicted CHI ${fl.year}, about` : `CHI ${fl.year} ${fl.city},`} ${(Number(fl.total) || 0).toLocaleString()} works`);
    sceneLabelBase = `3D Museum of CHI: a tower with one floor per year. ${parts.join("; ")}. To read the works, use the floor buttons, or Explore as list after the intro.`;
    wrap.setAttribute("aria-label", sceneLabelBase);
  }
}


function setSpecimenMeta(text) {
  const el = document.getElementById("specimenMeta");
  if (!el) return;
  const t = String(text || "").trim();
  el.textContent = t;
  el.hidden = !t;
}

/** A stream's card: type, name, description, year counts, summary and papers. Hide stream takes it off the tower. */
function openStreamCard(id, name) {
  const foot = document.getElementById("specimenFoot");
  foot.innerHTML = `<button type="button" class="spec-link" id="specHideStreamBtn">Hide stream</button>${walkStreamBtnHtml(name)}`;
  on(foot.querySelector("#specWalkStreamBtn"), "click", () => walkStream(id));
  on(foot.querySelector("#specHideStreamBtn"), "click", () => {
    setStreamHidden(id, true);
    clearStreamFocus();
  });
  openSpecimenView();
}

function showEvolutionSpecimen(ev) {
  renderEvolutionPaperList(ev, 3);
  document.getElementById("specimenBadge").innerHTML = `<span class="legend-dot" style="background:${ev.color};"></span> Example stream`;
  document.getElementById("specimenTitle").textContent = ev.short;
  document.getElementById("specimenSub").textContent = `${ev.label}. ${ev.summary}`;
  // Year counts live on the year buttons; don't repeat the 2023 → 2027 progression here.
  setSpecimenMeta("");
  openStreamCard(ev.id, ev.short || ev.label);
}


function showCustomStreamSpecimen(cs, activeFloorIdx = null) {
  // Pick the most populated floor by default (or the floor the user clicked)
  const lastFloor = 3; // '26: the card has no tab for the predicted 2027
  let yrIdx = activeFloorIdx !== null && activeFloorIdx >= 0 && activeFloorIdx <= lastFloor ? activeFloorIdx : 3;
  if (activeFloorIdx === null) {
    let bestCnt = -1;
    for (let fi = lastFloor; fi >= 0; fi--) {
      if ((cs.byFloor[fi] || 0) > bestCnt) {
        bestCnt = cs.byFloor[fi] || 0;
        yrIdx = fi;
      }
    }
  }

  const subject = streamName(cs);
  const badge = document.getElementById("specimenBadge");
  badge.innerHTML = `<span class="legend-dot" style="background:${cs.color};"></span> Your stream`;
  document.getElementById("specimenTitle").textContent = subject || cs.query;
  const caption = cs.appearance?.caption || (isSinglePaperTrace(cs) ? singlePaperTraceCaption(cs.appearance?.membership || cs.membership) : "");
  const matchedLine = cs.exactMatch ? `Matched your CHI ${cs.exactMatch.year} paper.` : "";
  document.getElementById("specimenSub").textContent = [caption, matchedLine].filter(Boolean).join(" ");
  setSpecimenMeta(streamLegend({ papers: cs.satellites.length || (cs.diamond ? 1 : 0), bridges: cs.bridgeLines.length }));

  let shownYear = -1;
  let shownN = PAPER_PAGE;
  function customPaperItemHtml(p, pi) {
    const isAdded = cs.savedPapers.has(p.id);
    return `
            <div class="spec-paper-item ${isAdded ? "is-added" : ""}">
              <button type="button" class="spec-add-btn ${isAdded ? "added" : ""}" data-add-idx="${pi}" title="${isAdded ? "Remove from your topic" : "Add this paper to your topic"}" aria-pressed="${isAdded}">${isAdded ? "✓" : "+"}</button>
              <div class="spec-paper-main">
                ${p.url
                  ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="spec-paper-title">${escapeHtml(p.title)} ↗</a>`
                  : `<span class="spec-paper-title">${escapeHtml(p.title)}</span>`}
                <div class="spec-paper-meta">
                  <span class="spec-shared-tags">${escapeHtml(p.session || p.theme || "")}</span>
                  <span style="font-family:var(--font-mono);color:${cs.color};font-weight:600;flex-shrink:0;">${p.relPct}%</span>
                </div>
                ${paperAuthorsLine(p)}
              </div>
            </div>
          `;
  }

  function renderBodyForYear(fi) {
    const list = cs.matchesByFloor[fi] || [];
    // a new year starts at the first page; redrawing the same year (after + / ✓) keeps what was loaded
    if (fi !== shownYear) { shownYear = fi; shownN = PAPER_PAGE; }
    const expected = cs.byFloor[fi] || 0;
    // A stream restored from localStorage only kept 24 papers per year: re-run the
    // same trace once to recover the full lists, then redraw this year if still open.
    const needsFullList = list.length < expected && !cs.fullListsLoaded;
    if (needsFullList && !cs.fullListsLoading) {
      cs.fullListsLoading = true;
      ensureCorpusIndex()
        .then((idxObj) => {
          const res = refreshStreamLists(cs, idxObj);
          if (res && Array.isArray(res.matchesByFloor)) cs.matchesByFloor = res.matchesByFloor;
          cs.fullListsLoaded = true;
        })
        .catch(() => {
          cs.fullListsLoaded = true; // keep what we have; don't retry in a loop
        })
        .finally(() => {
          cs.fullListsLoading = false;
          const tab = specimenBody.querySelector(`.spec-yr-tab.active[data-yr-idx="${fi}"]`);
          if (tab && specimenCard.classList.contains("visible")) renderBodyForYear(fi);
        });
    }
    const bridgeHtml = (cs.bridges || []).length
      ? `<div class="spec-bridge-row" role="group" aria-labelledby="specBridgeHead-${escapeHtml(cs.id)}">
          <div class="spec-bridge-head" id="specBridgeHead-${escapeHtml(cs.id)}">Bridges to major topics <span>· tap to see the papers</span></div>
          ${cs.bridges.map((b) => {
            const n = b.count || (b.papers && b.papers.length) || 0;
            const share = `${b.pct}% of your papers${n ? ` · ${n} paper${n === 1 ? "" : "s"}` : ""}`;
            return `<button type="button" class="spec-bridge-pill" data-bridge-id="${escapeHtml(b.id)}" aria-label="${escapeHtml(b.short)}: ${share}. See the papers bridging your topic with it.">
            <span class="legend-dot" style="background:${b.color};" aria-hidden="true"></span>
            <span class="spec-bridge-name">${escapeHtml(b.short)}</span>
            <span class="spec-bridge-share" aria-hidden="true">${share}</span>
            <span class="spec-bridge-go" aria-hidden="true">›</span>
          </button>`;
          }).join("")}
        </div>`
      : "";

    const yearCounts = realCountsByFloor(cs.matchesByFloor).map((n, i) => (cs.byFloor && cs.byFloor[i] != null ? cs.byFloor[i] : n));
    const tabsHtml = yearTabsMarkup({ counts: yearCounts, activeIdx: fi, attr: "data-yr-idx" });
    const year = FLOOR_YEARS[fi];
    const yearName = year === FUTURE_YEAR ? `Predicted CHI ${year}` : `CHI ${year}`;

    const countLine = list.length
      ? `<div class="spec-list-count">${
          needsFullList
            ? `Showing ${list.length} of ${expected} · loading the rest…`
            : `${list.length} paper${list.length === 1 ? "" : "s"} in ${yearName}`
        }</div>`
      : "";
    const firstN = Math.min(shownN, list.length);
    const papersHtml = list.length
      ? `${countLine}<div class="spec-paper-list">
          ${list.slice(0, firstN).map((p, pi) => customPaperItemHtml(p, pi)).join("")}
        </div>${morePapersBtnHtml(firstN, list.length)}`
      : `<div style="font-size:11px;color:var(--ink-muted);padding:6px 2px;">No strongly related papers found in ${yearName}.</div>`;

    // Year summary from the abstracts (needs data.js; traced streams normally have it)
    let summaryHtml = "";
    if (list.length && window.CHI26_STUDIO_DATA && !needsFullList) {
      const queryTerms = tokenizeText(cs.query).map((t) => t.raw);
      const q = streamName(cs);
      const streamLabel =
        cs.mode === "author" || cs.mode === "orcid" ? { after: `by ${q}` }
        : cs.mode === "org" ? { after: `from ${q}` }
        : cs.mode === "paper" ? { after: `related to “${q}”` }
        : { after: `matching “${q}”` };
      summaryHtml = yearSummaryBlock(summarizeYearPapers(list, year, streamLabel, cs.id, queryTerms));
    } else if (list.length) {
      summaryHtml = yearSummaryBlock(`Summarizing ${yearName} abstracts…`, { loading: true });
      if (!window.CHI26_STUDIO_DATA) {
        ensureCorpusIndex().then(() => {
          const tab = specimenBody.querySelector(`.spec-yr-tab.active[data-yr-idx="${fi}"]`);
          if (tab && specimenCard.classList.contains("visible")) renderBodyForYear(fi);
        }).catch(() => {});
      }
    }

    specimenBody.style.display = "flex";
    specimenBody.innerHTML = bridgeHtml + tabsHtml + summaryHtml + papersHtml;
    specimenBody.querySelectorAll("[data-bridge-id]").forEach((btn) => {
      on(btn, "click", () => {
        const br = (cs.bridges || []).find((x) => x.id === btn.dataset.bridgeId);
        if (br) showBridgePapersSpecimen(cs, br);
      });
    });
    specimenBody.querySelectorAll("[data-yr-idx]").forEach((btn) => {
      on(btn, "click", () => renderBodyForYear(Number(btn.dataset.yrIdx)));
    });
    const bindAdd = (btn) => {
      on(btn, "click", () => {
        const paper = list[Number(btn.dataset.addIdx)];
        if (paper) {
          togglePaperInStream(cs, paper);
          shownN = specimenBody.querySelectorAll(".spec-paper-list > .spec-paper-item").length || shownN;
          renderBodyForYear(fi);
        }
      });
    };
    specimenBody.querySelectorAll("[data-add-idx]").forEach(bindAdd);
    wireMorePapers(list, customPaperItemHtml, (start, end) => {
      specimenBody.querySelectorAll("[data-add-idx]").forEach((btn) => {
        const i = Number(btn.dataset.addIdx);
        if (i >= start && i < end) bindAdd(btn);
      });
    });
  }
  renderBodyForYear(yrIdx);
  openStreamCard(cs.id, streamName(cs) || cs.query);
}


function showBridgePapersSpecimen(cs, br) {
  const bridgePapers = (br.papers && br.papers.length)
    ? br.papers
    : (cs.matchesByFloor || []).flat().slice(0, 12);

  document.getElementById("specimenBadge").innerHTML =
    `<span class="legend-dot" style="background:${cs.color};"></span><span class="legend-dot" style="background:${br.color};margin-left:-3px;"></span> Bridge · ${br.pct}% Overlap`;
  document.getElementById("specimenTitle").textContent = `Papers Bridging “${cs.short}” ↔ ${br.short}`;
  document.getElementById("specimenSub").textContent =
    `${br.count || bridgePapers.length} CHI 2023–2026 papers connect your topic directly into ${br.short}. Click “+” to add any bridge paper into your topic.`;
  setSpecimenMeta(`${bridgePapers.length} bridging paper${bridgePapers.length === 1 ? "" : "s"} across CHI 2023–2026`);

  let shownN = PAPER_PAGE;
  function bridgeItemHtml(p, pi) {
    const isAdded = cs.savedPapers.has(p.id);
    return `
              <div class="spec-paper-item ${isAdded ? "is-added" : ""}">
                <button type="button" class="spec-add-btn ${isAdded ? "added" : ""}" data-bridge-add="${pi}" title="${isAdded ? "Remove from your topic" : "Add this bridge paper to your topic"}" aria-pressed="${isAdded}">${isAdded ? "✓" : "+"}</button>
                <div class="spec-paper-main">
                  ${p.url
                    ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="spec-paper-title">${escapeHtml(p.title)} ↗</a>`
                    : `<span class="spec-paper-title">${escapeHtml(p.title)}</span>`}
                  <div class="spec-paper-meta">
                    <span class="spec-shared-tags">CHI ${p.year} · ${escapeHtml(p.session || p.theme || "")}</span>
                    <span style="font-family:var(--font-mono);color:${br.color};font-weight:600;flex-shrink:0;">${p.relPct || 90}%</span>
                  </div>
                  ${paperAuthorsLine(p)}
                </div>
              </div>
            `;
  }

  function renderBridgeBody() {
    const firstN = Math.min(shownN, bridgePapers.length);
    const listHtml = bridgePapers.length
      ? `<div class="spec-paper-list">
          ${bridgePapers.slice(0, firstN).map((p, pi) => bridgeItemHtml(p, pi)).join("")}
        </div>${morePapersBtnHtml(firstN, bridgePapers.length)}`
      : `<div style="font-size:11px;color:var(--ink-muted);padding:6px 2px;">No specific bridge papers cached yet — re-trace this topic to populate.</div>`;

    specimenBody.style.display = "flex";
    specimenBody.innerHTML = listHtml;
    const bindAdd = (btn) => {
      on(btn, "click", () => {
        const paper = bridgePapers[Number(btn.dataset.bridgeAdd)];
        if (paper) {
          togglePaperInStream(cs, paper);
          shownN = specimenBody.querySelectorAll(".spec-paper-list > .spec-paper-item").length || shownN;
          renderBridgeBody();
          renderBridgeFoot();
        }
      });
    };
    specimenBody.querySelectorAll("[data-bridge-add]").forEach(bindAdd);
    wireMorePapers(bridgePapers, bridgeItemHtml, (start, end) => {
      specimenBody.querySelectorAll("[data-bridge-add]").forEach((btn) => {
        const i = Number(btn.dataset.bridgeAdd);
        if (i >= start && i < end) bindAdd(btn);
      });
    });
  }

  function renderBridgeFoot() {
    const addedN = cs.savedPapers.size;
    const foot = document.getElementById("specimenFoot");
    foot.innerHTML = `
      <div style="display:inline-flex;gap:5px;">
        <button type="button" class="spec-btn spec-back" id="backFromBridgeBtn" aria-label="Back to topic" title="Back to topic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></button>
      </div>
      ${br.theoryId ? `` : ""}
    `;
    on(foot.querySelector("#backFromBridgeBtn"), "click", () => showCustomStreamSpecimen(cs));
    on(foot.querySelector("#openBridgeStudioBtn"), "click", () => {
      persistCustomStreamForStudio(cs);
      saveActiveStreamsCache();
      /* Studio is not part of MoCHI; streams stay in localStorage. */
    });
  }

  renderBridgeBody();
  renderBridgeFoot();
  openSpecimenView();
}


function showCustomPaperSpecimen(cs, paper, floorIdx) {
  const fullRec = (window.CHI26_STUDIO_DATA && Array.isArray(window.CHI26_STUDIO_DATA.papers))
    ? window.CHI26_STUDIO_DATA.papers.find((p) => p.id === paper.id)
    : null;
  const fullAbstract = fullRec && fullRec.abstract ? fullRec.abstract : "";
  if (fullAbstract) {
    specimenBody.style.display = "flex";
    specimenBody.innerHTML = `<div style="font-size:11px;line-height:1.48;color:var(--ink-secondary);background:var(--surface-soft);border:1px solid var(--panel-border);border-radius:9px;padding:8px 10px;max-height:170px;overflow-y:auto;">${escapeHtml(fullAbstract)}</div>`;
  } else {
    specimenBody.style.display = "none";
    specimenBody.innerHTML = "";
  }
  document.getElementById("specimenBadge").innerHTML = `<span class="legend-dot" style="background:${cs.color};"></span> CHI ${paper.year} · Related Paper (${paper.relPct}% match)`;
  document.getElementById("specimenTitle").textContent = paper.title;
  const allAuthors = fullRec && Array.isArray(fullRec.authors) && fullRec.authors.length ? fullRec.authors : paper.authors;
  const hasAuthors = Array.isArray(allAuthors) ? allAuthors.length > 0 : Boolean(allAuthors);
  const subEl = document.getElementById("specimenSub");
  if (hasAuthors) subEl.innerHTML = paperCardAuthors({ ...paper, authorsList: Array.isArray(allAuthors) ? allAuthors : null, authors: allAuthors });
  else subEl.textContent = `ACM CHI ${paper.year}`;
  setSpecimenMeta(`Connected to “${cs.short}” · Shared concepts: ${(paper.sharedTerms || []).join(", ") || paper.theme || "thematic overlap"}`);

  function renderPaperFoot() {
    const isAdded = cs.savedPapers.has(paper.id);
    const foot = document.getElementById("specimenFoot");
    foot.innerHTML = `
      <div style="display:inline-flex;gap:5px;">
        <button type="button" class="spec-btn spec-back" id="backToStreamBtn" aria-label="Back to topic" title="Back to topic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg></button>
        <button type="button" class="spec-btn ${isAdded ? "primary" : ""}" id="toggleSatPaperBtn">${isAdded ? "✓ Added" : "+ Add to topic"}</button>
      </div>
      <div style="display:inline-flex;gap:5px;">
        ${paper.url ? `<a href="${escapeHtml(paper.url)}" target="_blank" rel="noopener noreferrer" class="spec-btn">DOI ↗</a>` : ""}
      </div>
    `;
    on(foot.querySelector("#backToStreamBtn"), "click", () => showCustomStreamSpecimen(cs, floorIdx));
    on(foot.querySelector("#toggleSatPaperBtn"), "click", () => {
      togglePaperInStream(cs, paper);
      renderPaperFoot();
    });
    on(foot.querySelector("#openSatStudioBtn"), "click", () => {
      if (!cs.savedPapers.has(paper.id)) togglePaperInStream(cs, paper);
      persistCustomStreamForStudio(cs);
      /* Studio is not part of MoCHI; streams stay in localStorage. */
    });
  }
  renderPaperFoot();
  openSpecimenView();
}


// =========================================================================
// Saved authors and saved papers (#233, #245). Saving uses the shared saved list (Saved schedules), so people
// saved here show in Connections and My schedule, and saves made there are marked here. The lookup sets are
// rebuilt once per change (store event or another tab), never per frame.
// =========================================================================
function artifactMarkers() {
  if (savedArtifactMarkers) return savedArtifactMarkers;
  const seen = new Set();
  savedArtifactMarkers = [];
  pickables.forEach((mesh) => {
    const pk = mesh.userData.pick;
    if (!pk || pk.kind !== "artifact" || DATA.floors[pk.floorIdx]?.isFuture) return;
    const sample = ((DATA.floors[pk.floorIdx] || {}).samples || {})[pk.catKey]?.[pk.sampleIdx];
    const key = `${pk.floorIdx}|${pk.catKey}|${pk.sampleIdx}`;
    if (!sample || seen.has(key)) return; // several monoliths can repeat one sample: ring only the first
    seen.add(key);
    savedArtifactMarkers.push({ mesh, paper: { title: sample.t, authors: sample.a, url: sample.u }, kind: "artifact" });
  });
  return savedArtifactMarkers;
}
function streamMarkers() {
  const out = [];
  customStreams.forEach((cs) => {
    const d = cs.diamond;
    if (d?.mesh?.userData.customPaper) out.push({ mesh: d.mesh, paper: d.mesh.userData.customPaper.paper, kind: "diamond" });
    (cs.satellites || []).forEach((sat) => {
      if (sat.mesh.userData.customPaper) out.push({ mesh: sat.mesh, paper: sat.mesh.userData.customPaper.paper, kind: "satellite" });
    });
  });
  return out;
}
function markerIdent(m) {
  if (!m.mesh.userData.savedIdent) m.mesh.userData.savedIdent = paperIdent(m.paper);
  return m.mesh.userData.savedIdent;
}
function makeSavedBookmark({ mesh, kind }) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.33, 0.5);
  shape.lineTo(0.33, 0.5);
  shape.lineTo(0.33, -0.5);
  shape.lineTo(0, -0.25);
  shape.lineTo(-0.33, -0.5);
  shape.closePath();
  const material = new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
  });
  const tag = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  tag.renderOrder = 18;
  tag.layers.mask = mesh.layers.mask;
  tag.raycast = () => {}; // the paper marker remains the tap target
  tag.userData.savedBookmark = true;
  mesh.parent?.add(tag);
  const gap = kind === "artifact" ? 0.52 : kind === "diamond" ? 0.72
    : (mesh.geometry?.parameters?.radius || 0.3) * 1.5;
  return { tag, gap };
}
function dropSavedBookmark(mesh) {
  const saved = savedBookmarks.get(mesh);
  if (!saved) return;
  saved.tag.removeFromParent();
  saved.tag.geometry.dispose();
  saved.tag.material.dispose();
  savedBookmarks.delete(mesh);
}
/** Add or remove tags when a paper or author save changes. */
function refreshSavedHighlights() {
  const keep = new Set();
  const all = artifactMarkers().concat(streamMarkers());
  all.forEach((m) => {
    const mark = paperMark(markerIdent(m), savedMarks);
    const marked = isMarked(mark);
    m.mesh.userData.savedMark = marked ? mark : null;
    if (!marked) return;
    keep.add(m.mesh);
    if (!savedBookmarks.has(m.mesh)) savedBookmarks.set(m.mesh, makeSavedBookmark(m));
  });
  for (const mesh of savedBookmarks.keys()) {
    if (!keep.has(mesh)) dropSavedBookmark(mesh);
  }
  updateSavedSceneLabel();
  if (session) session.getSavedHighlights = () => ({ bookmarks: savedBookmarks.size, label: document.getElementById("canvas-wrap")?.getAttribute("aria-label") || "" });
}
/** Keep the tags facing the camera and let them fade with their paper markers. */
function syncSavedBookmarks() {
  if (!savedBookmarks.size) return;
  const red = LOOKS[lookIdx].night ? 0xff6278 : 0xc5283d;
  const height = Math.max(0.62, 11 * (camera.top - camera.bottom) / (camera.zoom * size().h));
  const stretch = museumRoot.scale.y;
  savedBookmarks.forEach(({ tag, gap }, mesh) => {
    const opacity = mesh.material.visible ? mesh.material.opacity : 0;
    tag.visible = opacity > 0.02 && mesh.visible;
    if (!tag.visible) return;
    tag.material.opacity = Math.min(0.96, opacity);
    tag.material.color.setHex(red);
    tag.scale.setScalar(height);
    tag.quaternion.copy(camera.quaternion);
    savedBookmarkOffset.set(gap + height * 0.33, gap * 0.58, 0).applyQuaternion(camera.quaternion);
    savedBookmarkOffset.y /= stretch;
    tag.position.copy(mesh.position).add(savedBookmarkOffset);
  });
}
/** Include the saved items in the 3D view's spoken summary. */
function updateSavedSceneLabel() {
  const wrap = document.getElementById("canvas-wrap");
  if (!wrap || !sceneLabelBase) return;
  const markers = (evolutionMode ? streamMarkers() : artifactMarkers())
    .map((m) => ({ key: markerIdent(m).titleKey || markerIdent(m).doi, mark: m.mesh.userData.savedMark }));
  let sentence = savedSceneSentence(summarizeMarkers(markers));
  if (sentence && !evolutionMode) sentence = sentence.replace("Marked in this view:", "Marked on the floors when you zoom in or open a floor:");
  wrap.setAttribute("aria-label", sentence ? `${sceneLabelBase} ${sentence}` : sceneLabelBase);
}
/** Update every paper on screen in place: markers, saved names and toggles (focus stays where it is). */
function syncSavedDom() {
  root.querySelectorAll(".museum-paper-saves").forEach((el) => {
    const ident = identFromAttr(el.dataset.markPaper);
    const marksEl = el.querySelector(".museum-saved-marks");
    if (marksEl) marksEl.innerHTML = savedMarksInnerHtml(paperMark(ident, savedMarks));
    const namesEl = el.querySelector(".museum-authors-names");
    if (namesEl) namesEl.innerHTML = authorNamesInnerHtml(ident.authors, savedMarks);
    el.querySelectorAll("[data-save-author]").forEach((chip) => {
      const on = Boolean(savedPersonName(chip.dataset.saveAuthor, savedMarks));
      if ((chip.getAttribute("aria-pressed") === "true") === on) return;
      chip.setAttribute("aria-pressed", on ? "true" : "false");
      chip.classList.toggle("is-saved", on);
      chip.innerHTML = authorChipInnerHtml(chip.dataset.saveAuthor, on);
    });
  });
}
function refreshSavedMarks() {
  const list = scheduleSaves.list();
  // Only papers and people matter here; skip work when a session or circle changed.
  const sig = JSON.stringify(list.filter((e) => e && (e.kind === "paper" || e.kind === "meetup")).map((e) => [e.id, e.title, e.doi, e.personName]));
  if (sig === savedListSig) return;
  savedListSig = sig;
  savedMarks = buildSavedMarks(list);
  syncSavedDom();
  refreshSavedHighlights();
}
function toggleSavedAuthor(chip) {
  const name = chip.dataset.saveAuthor;
  if (!name) return;
  const existing = savedPersonEntries(scheduleSaves.list(), name);
  let msg;
  if (existing.length) {
    existing.forEach((en) => scheduleSaves.remove(en.id));
    msg = saveAuthorStatus(name, { saved: false });
  } else {
    const entry = scheduleSaves.saveMeetup(museumProgram, { name }, { source: 'museum' });
    msg = saveAuthorStatus(name, { saved: true, entry });
  }
  refreshSavedMarks(); // the store event does this too; harmless when it already ran
  const status = chip.closest(".museum-authors")?.querySelector(".museum-authors-status");
  if (status) {
    status.textContent = msg;
    clearTimeout(savedStatusTimers.get(status));
    savedStatusTimers.set(status, setTimeout(() => { status.textContent = ""; }, 6000));
  }
}
on(specimenCard, "click", (e) => {
  const toggle = e.target.closest && e.target.closest("[data-authors-toggle]");
  if (toggle) {
    const group = document.getElementById(toggle.getAttribute("aria-controls"));
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (group) group.hidden = !open;
    return;
  }
  const chip = e.target.closest && e.target.closest("[data-save-author]");
  if (chip) toggleSavedAuthor(chip);
});
cleanup.push(scheduleSaves.on(() => refreshSavedMarks()));
on(window, "storage", (e) => {
  if (e.key === null || e.key === SAVED_SESSIONS_KEY) refreshSavedMarks();
});
refreshSavedMarks();

on(document.getElementById("specimenBackBtn"), "click", () => {
  closeSpecimenView();
  // Topics: the topics list shows only when the list button opened it; otherwise Back returns to the 3D.
  if (evolutionMode && !topicsListOpen) setMuseumView("3d");
});

// Raycast click on 3D aggregate bays, individual artifacts, or evolution streams / satellites
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downPos = { x: 0, y: 0 };
// =========================================================================
// 7b. STEP INSIDE A FLOOR: the camera dives into the floor at eye level, the other floors
//     fall away, and the floor gallery (gallery-room.js) resolves around you.
// =========================================================================
const DIVE_MS = 1000;
const DIVE_OPEN_AT = 0.55; // the room starts to resolve before the camera stops, so it reads as one move
let galleryDive = null; // { t0, from: {pos, tgt, zoom}, to: {...}, floorIdx, opts, opened }
let galleryFloorIdx = null; // floor you are inside (or diving into)
let galleryCovering = false; // room fully in front of the tower: stop drawing the 3D scene
let diveFade = 0;
let galleryCoverTimer = 0;

// Saving from the gallery goes to the same on-device list as the rest of the app (My schedule / Papers to read).
const asPaper = (it) => ({ id: it.id, title: it.title, url: it.url || "", doi: it.url || "", year: Number(it.year) || null });
const asSession = (sess, year) => ({ name: sess.name, theme: sess.theme || "", year: Number(year) || null, papers: (sess.papers || []).map((p) => ({ title: p.title, url: p.url || "", year: p.year })) });
const gallerySaves = {
  isPaperSaved: (it) => scheduleSaves.isPaperEntry(asPaper(it), museumProgram),
  togglePaper: (it) => scheduleSaves.togglePaper(museumProgram, asPaper(it), { source: "museum" }),
  isSessionSaved: (sess, year) => scheduleSaves.isMuseumSessionSaved(museumProgram, asSession(sess, year)),
  toggleSession: (sess, year) => scheduleSaves.toggleMuseumSession(museumProgram, asSession(sess, year), { source: "museum" }),
  inProgramme: (sess, year) => Boolean(programSessionFor(museumProgram, asSession(sess, year))),
  // Networks: star an author; they join Saved authors in Connections (Yun 2026-12-04). Returns whether now saved.
  isAuthorSaved: (name) => savedPersonEntries(scheduleSaves.list(), name).length > 0,
  toggleAuthor: (name) => {
    const existing = savedPersonEntries(scheduleSaves.list(), name);
    if (existing.length) { existing.forEach((en) => scheduleSaves.remove(en.id)); return false; }
    scheduleSaves.saveMeetup(museumProgram, { name }, { source: "museum" });
    return true;
  },
  on: (fn) => scheduleSaves.on(fn),
};
const gallery = createGallery({
  saves: gallerySaves,
  host: root,
  data: DATA,
  loadPapers: ensureStudioPapers,
  reducedMotion: prefersReduced,
  onExit: (_floorIdx, returnFocus) => {
    clearTimeout(galleryCoverTimer);
    galleryCovering = false;
    galleryDive = null;
    galleryFloorIdx = null;
    diveFade = 0;
    root.classList.remove("is-diving");
    // Step back out: still hidden behind the fading room, settle the camera inside OrbitControls'
    // limits, then pull all the way back so every floor is in view again.
    camera.zoom = Math.min(camera.zoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    syncViewTouch();
    focusFullTower();
    requestAnimationFrame(() => {
      const visible = (n) => n && n.isConnected && n !== document.body && n.getClientRects().length > 0;
      const back = visible(returnFocus) ? returnFocus : activeContentBtn();
      back?.focus({ preventScroll: true });
    });
  },
});
cleanup.push(() => {
  // Leaving the Museum cancels a pending Tour (the stream regrowing) or year-label walk-in, so neither opens later.
  clearTimeout(streamReplayTimer);
  clearTimeout(labelWalkTimer);
  clearTimeout(galleryCoverTimer);
  gallery.destroy();
});
galleryIsOpen = () => gallery.isOpen() || gallery.isStreamOpen() || Boolean(galleryDive);

// Walk a stream (#stream-climb): its papers year by year, bottom (CHI 2023) to top, in each host city's room.
// Built now from what the stream holds, so a stream someone just traced works the same as a built-in topic.
function streamFloorsFor(id) {
  const cs = customStreams.find((x) => x.id === id);
  if (cs) {
    // First view: one organization opens Networks; several organizations open Board (Tour suits a single name).
    const wrap = (lists, startWithNetwork = cs.mode === "org", startView = "") => ({
      name: streamName(cs) || cs.query || cs.short,
      color: cs.color,
      startWithNetwork,
      startView,
      floors: lists.map((papers, fi) => ({ fi, papers: papers || [] })),
    });
    const short = (cs.matchesByFloor || []).some((l, fi) => (l || []).length < ((cs.byFloor && cs.byFloor[fi]) || 0));
    const needsFullLists = short && !cs.fullListsLoaded;
    if (!needsFullLists && cs.mode !== "multi") return Promise.resolve(wrap(cs.matchesByFloor || []));
    return ensureCorpusIndex()
      .then((idxObj) => {
        if (needsFullLists) {
          const res = refreshStreamLists(cs, idxObj);
          if (res && Array.isArray(res.matchesByFloor)) cs.matchesByFloor = res.matchesByFloor;
          cs.fullListsLoaded = true;
        }
        // A multi stream keeps its terms as "UIUC + Northwestern" (termsLabel), or as typed with commas.
        const terms = cs.mode === "multi"
          ? (Array.isArray(cs.terms) && cs.terms.length ? cs.terms.map((t) => t.term || t) : splitTerms(String(cs.query || "").replace(/\s\+\s/g, ",")))
          : [];
        const manyOrgs = terms.length > 1 && terms.every((term) => queryCorpusForStream(term, idxObj, { raw: true })?.mode === "org");
        return wrap(cs.matchesByFloor || [], cs.mode === "org", manyOrgs ? "board" : "");
      })
      .catch(() => wrap(cs.matchesByFloor || []));
  }
  const ev = (DATA.evolution || []).find((x) => x.id === id);
  if (!ev) return Promise.resolve(null);
  return ensureCorpusIndex().then((idxObj) => {
    const byYear = cacheEvolutionPapers(ev, idxObj) || [];
    return { name: ev.short || ev.label, color: ev.color, floors: byYear.map((papers, fi) => ({ fi, papers: papers || [] })) };
  });
}
function walkStream(id) {
  if (gallery.isOpen() || gallery.isStreamOpen() || galleryDive) return;
  const btn = document.getElementById("specWalkStreamBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Opening…"; }
  streamFloorsFor(id)
    .then((stream) => {
      if (!stream) return;
      endTopicRise();
      hideGestureCaption({ immediate: true });
      // The stream replaces the stream's card: don't leave it open behind the walk, or on screen after it.
      if (specimenCard.classList.contains("visible")) closeSpecimenView({ restoreFocus: false });
      gallery.openStream(stream, {
        onClose: (back) => requestAnimationFrame(() => {
          galleryCovering = false;
          const visible = (n) => n && n.isConnected && n !== document.body && n.getClientRects().length > 0;
          // The rail is redrawn when a stream is selected, so the tapped button may be gone: find this stream's again (#266).
          const railBtn = document.querySelector(`#museumKey [data-key-stream="${CSS.escape(id)}"]`);
          (visible(back) ? back : visible(railBtn) ? railBtn : activeContentBtn())?.focus({ preventScroll: true });
        }),
      });
      // Once the climb fully covers the tower, stop drawing the 3D scene behind it.
      setTimeout(() => { if (gallery.isStreamOpen()) galleryCovering = true; }, 600);
    })
    .catch(() => {})
    .finally(() => {
      const b = document.getElementById("specWalkStreamBtn");
      if (b) { b.disabled = false; b.textContent = WALK_STREAM_LABEL; }
    });
}
const WALK_STREAM_LABEL = "Walk the stream ↑";
const walkStreamBtnHtml = (name) => `<button type="button" class="spec-btn spec-walk-in" id="specWalkStreamBtn" aria-label="${escapeHtml(`Walk the stream ${name}: its papers year by year, from CHI 2023 at the bottom up to the latest CHI`)}">${WALK_STREAM_LABEL}</button>`;

function enterGallery(idx, opts = {}) {
  if (galleryDive || gallery.isOpen()) return;
  bridgeTurn = null;
  endTopicRise();
  if (museumView === "details") setMuseumView("3d");
  hideGestureCaption({ immediate: true });
  focusedFloorIdx = idx;
  if (simTime < FLOOR_WINDOWS[idx].end) {
    simTime = FLOOR_WINDOWS[idx].end;
    isPlaying = false;
    syncPlayUI();
  }
  autoOrbit = false;
  camLerp = null;
  updateFloorNavUI(-1);
  galleryFloorIdx = idx;
  gallery.prefetch(idx);
  if (prefersReduced) {
    diveFade = 1;
    gallery.open(idx, opts);
    galleryCovering = true;
    return;
  }
  // Keep the current compass heading; drop to just above eye level and zoom until the floor fills the width.
  const ty = FLOOR_Y[idx] + FLOOR_H[idx] * 0.42;
  const tgt = new THREE.Vector3(0, ty, 0);
  const dir = camera.position.clone().sub(controls.target);
  dir.y = 0;
  if (dir.lengthSq() < 1e-6) dir.set(1, 0, 1);
  dir.normalize();
  const pos = tgt.clone().addScaledVector(dir, 40);
  pos.y = ty + 5.5;
  const halfW = (camera.right - camera.left) / 2;
  const zoom = clamp(halfW / (FLOOR_R[idx] * 0.55), 3.2, 10);
  galleryDive = {
    t0: performance.now(),
    from: { pos: camera.position.clone(), tgt: controls.target.clone(), zoom: camera.zoom },
    to: { pos, tgt, zoom },
    floorIdx: idx,
    opts,
    opened: false,
  };
  controls.enabled = false;
  root.classList.add("is-diving");
}

function stepDive(now) {
  const d = galleryDive;
  const t = clamp((now - d.t0) / DIVE_MS);
  const e = smoother(t);
  camera.position.lerpVectors(d.from.pos, d.to.pos, e);
  controls.target.lerpVectors(d.from.tgt, d.to.tgt, e);
  // Zoom geometrically so the push-in feels even, not front-loaded.
  camera.zoom = d.from.zoom * Math.pow(d.to.zoom / d.from.zoom, e);
  camera.updateProjectionMatrix();
  camera.lookAt(controls.target);
  diveFade = e;
  if (!d.opened && t >= DIVE_OPEN_AT) {
    d.opened = true;
    gallery.open(d.floorIdx, d.opts);
  }
  if (t >= 1) {
    galleryDive = null;
    galleryCoverTimer = window.setTimeout(() => {
      if (gallery.isOpen()) galleryCovering = true;
    }, 700);
  }
}

/** Which floor a ray hits (any solid part of it, glass included), or null. */
function floorIdxFromHits() {
  const groups = floorGroups.map((f) => f.group);
  const hits = raycaster.intersectObjects(groups, true);
  for (const h of hits) {
    const o = h.object;
    if (!o.isMesh || !o.material || !o.material.visible || (o.material.opacity || 0) < 0.02) continue;
    let g = o;
    while (g && !groups.includes(g)) g = g.parent;
    if (!g || !g.visible) continue;
    return groups.indexOf(g);
  }
  return null;
}

function pointerFromEvent(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const w = rect.width || size().w;
  const h = rect.height || size().h;
  pointer.x = ((e.clientX - rect.left) / w) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / h) * 2 + 1;
}
on(renderer.domElement, "pointerdown", (e) => { downPos = { x: e.clientX, y: e.clientY }; });
on(renderer.domElement, "pointerup", (e) => {
  if (!isMuseumTap(downPos, { x: e.clientX, y: e.clientY }, e.pointerType)) return;
  pointerFromEvent(e);
  raycaster.setFromCamera(pointer, camera);

  if (evolutionMode) {
    const customHits = raycaster.intersectObjects(customPickables, false);
    const bridgeObj = (customHits.find(({ object }) => object.userData.frontBridgeDot) ?? customHits[0])?.object;
    if (bridgeObj?.userData.customBridge) {
      const { streamId, bridge } = bridgeObj.userData.customBridge;
      const cs = customStreams.find((x) => x.id === streamId);
      if (cs) {
        setFocusedEvolution(cs.id, true);
        bridgeLit = bridgeNetwork(cs); // #289: the stream, what it meets, and every stream meeting those too
        showBridgePapersSpecimen(cs, bridge);
        return;
      }
    }
  }
  // A click on the 3D view, away from a bridge, dismisses Details. Dragging still orbits.
  if (museumView === "details") {
    setMuseumView("3d");
    if (panel && !panel.contains(document.activeElement)) activeContentBtn()?.focus();
    return;
  }

  if (evolutionMode) {
    const customHits = raycaster.intersectObjects(customPickables, false);
    if (customHits.length) {
      const obj = customHits[0].object;
      if (obj.userData.customPaper) {
        const { streamId, floorIdx, paper } = obj.userData.customPaper;
        const cs = customStreams.find((x) => x.id === streamId);
        if (cs) {
          setFocusedEvolution(cs.id, true);
          showCustomPaperSpecimen(cs, paper, floorIdx);
          return;
        }
      }
      if (obj.userData.customStreamId) {
        const cs = customStreams.find((x) => x.id === obj.userData.customStreamId);
        if (cs) {
          selectAndWalkStream(cs.id, { replay: false });
          return;
        }
      }
    }

    const evoHits = raycaster.intersectObjects(evolutionPickables, false);
    if (evoHits.length) {
      const obj = evoHits[0].object;
      const ev = DATA.evolution.find((x) => x.id === obj.userData.evoId);
      if (ev) {
        selectAndWalkStream(ev.id, { replay: false });
        return;
      }
    }
  }

  const plaqueObjs = floorGroups.map((fg) => fg.plaque && fg.plaque.sprite).filter(Boolean);
  const plaqueHits = raycaster.intersectObjects(plaqueObjs, false);
  const plaqueHit = plaqueHits.find((h) => h.object.visible && (h.object.material.opacity || 0) > 0.2);
  if (plaqueHit && typeof plaqueHit.object.userData.plaqueFloorIdx === "number") {
    const idx = plaqueHit.object.userData.plaqueFloorIdx;
    if (!evolutionMode) enterGallery(idx);
    else if (focusedFloorIdx === idx) focusFullTower();
    else focusFloor(idx);
    return;
  }

  const hits = raycaster.intersectObjects(pickables, false);
  const hit = hits.find((h) => h.object.visible && h.object.material.opacity > 0.12);
  if (hit && hit.object.userData.pick) {
    // A category volume walks you to its wall; a single artifact also opens that work.
    const pk = hit.object.userData.pick;
    enterGallery(pk.floorIdx, { catKey: pk.catKey, workIdx: pk.kind === "artifact" ? pk.sampleIdx : null });
    return;
  }

  if (!evolutionMode) {
    const fi = floorIdxFromHits();
    if (fi != null) enterGallery(fi);
  }
});

// =========================================================================
// 8. CALM RENDER LOOP (Coordinated Vertical Floor Assembly + Semantic Zoom)
// =========================================================================
let prevNow = performance.now();
const _camForward = new THREE.Vector3();
const _captionAnchor = new THREE.Vector3();
const _camRightXZ = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _camRightFull = new THREE.Vector3();
const _orbSplitAxis = new THREE.Vector3(0, 0, 1);
const _plaqueLeftNdc = new THREE.Vector3();
const _plaqueRightNdc = new THREE.Vector3();
let _plaqueFactorApplied = 0;

function applyPlaqueFactors(force = false) {
  const factor = plaqueSizeFactor();
  if (!force && factor === _plaqueFactorApplied) return;
  _plaqueFactorApplied = factor;
  const lookKey = document.querySelector("#museum-root")?.classList.contains("look-night")
    ? "night"
    : (document.querySelector("#museum-root")?.classList.contains("look-stone") ? "stone" : "day");
  floorGroups.forEach((fg) => {
    if (fg.plaque && fg.plaque.redraw) fg.plaque.redraw(lookKey);
  });
}

function fitPlaqueInView(plaque) {
  const factor = plaqueSizeFactor();
  const prefW = 9.6 * factor;
  const prefH = 1.74 * factor / museumRoot.scale.y; // the landing stretches the tower, not its captions
  const sp = plaque.sprite;
  sp.scale.set(prefW, prefH, 1);
  _camRightFull.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  _plaqueLeftNdc.copy(sp.position).project(camera);
  _plaqueRightNdc.copy(sp.position).addScaledVector(_camRightFull, prefW).project(camera);
  const margin = 0.92;
  const ndcW = _plaqueRightNdc.x - _plaqueLeftNdc.x;
  if (ndcW <= 1e-4) return;
  // If the left edge is too far right for the whole caption to fit, pull it toward the tower.
  // On a wide screen there is room beside the tower, so the caption stays clear of it (#245).
  const maxLeft = Math.max(0.18, margin - ndcW);
  if (_plaqueLeftNdc.x > maxLeft) {
    const pull = (_plaqueLeftNdc.x - maxLeft) / (ndcW / prefW);
    sp.position.addScaledVector(_camRightFull, -pull);
    _plaqueLeftNdc.copy(sp.position).project(camera);
    _plaqueRightNdc.copy(sp.position).addScaledVector(_camRightFull, prefW).project(camera);
  }
  if (_plaqueRightNdc.x > margin && _plaqueRightNdc.x > _plaqueLeftNdc.x + 1e-4) {
    const maxW = prefW * (margin - _plaqueLeftNdc.x) / (_plaqueRightNdc.x - _plaqueLeftNdc.x);
    const w = Math.max(prefW * 0.55, Math.min(prefW, maxW));
    sp.scale.set(w, w * (prefH / prefW), 1);
  }
}

function tick(now) {
  session.raf = requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - prevNow) / 1000);
  prevNow = now;
  if (galleryCovering) return;
  applyPlaqueFactors();

  // Compute camera's horizontal right vector on XZ plane so floor labels ALWAYS stay cleanly on the right side!
  camera.getWorldDirection(_camForward);
  _camRightXZ.crossVectors(_camForward, _worldUp);
  _camRightXZ.y = 0;
  if (_camRightXZ.lengthSq() < 1e-6) _camRightXZ.set(1, 0, 0);
  else _camRightXZ.normalize();
  const squareProjFactor = Math.abs(_camRightXZ.x) + Math.abs(_camRightXZ.z);

  if (introPlayBtn) syncIntroPlayBtn();
  syncPrologue();
  if (isPlaying && prologueLeft > 0) {
    prologueLeft -= dt; // the tower waits for the prologue
  } else if (isPlaying) {
    simTime = Math.min(T_TOTAL, simTime + dt * (museumContent === "works" ? LANDING_SPEED : 1));
    if (simTime >= T_TOTAL) {
      isPlaying = false;
      autoOrbit = false;
      landingHold = 0;
      syncPlayUI();
    }
  }
  if (!landingPaused) demoBeatT += dt * 1000;
  if (evolutionMode && streamRise < 1 && !landingPaused) {
    streamRise = Math.min(1, streamRise + dt / (demoActive ? 0.6 : INTRO_STREAM_RISE_S));
  }

  // Smooth Datum Grid & Base Piers fade-in (0.0 -> 0.9s)
  const datumProg = smoother(simTime / 0.9);
  datumGroup.position.y = -0.8 * (1 - datumProg);
  datumMaterials.forEach((dm) => { dm.mat.opacity = dm.maxOp * datumProg; });

  // Semantic Zoom factor: individual artifact monoliths emerge smoothly when zoomed in or floor/category selected
  const zoomReveal = smoother((camera.zoom - 1.45) / 0.45);
  const semanticActive = zoomReveal > 0.25 || focusedFloorIdx !== null || focusedCategory !== null;
  semanticBadge.classList.toggle("active", semanticActive && !evolutionMode);
  semanticBadge.hidden = evolutionMode;
  if (!evolutionMode) {
    semanticBadge.textContent = semanticActive
      ? `Artifacts Visible (${camera.zoom.toFixed(1)}×) · Click to inspect`
      : "Macro View · Scroll to zoom into artifacts";
  }

  // Update each Unified Floor (Smooth Vertical Rise + Opacity Transition)
  const catLive = Object.fromEntries(DATA.categories.map((c) => [c.key, 0]));
  let grandLive = 0;
  let activeFloorIdx = -1;

  floorGroups.forEach((fgObj, fi) => {
    const fw = FLOOR_WINDOWS[fi];
    const u = clamp((simTime - fw.start) / (fw.end - fw.start));
    if (simTime >= fw.start && simTime <= fw.end) activeFloorIdx = fi;

    if (u <= 0) {
      fgObj.group.visible = false;
      fgObj.plaque.mat.opacity = 0;
      placeLandingLabel(fi, 0);
    } else {
      fgObj.group.visible = true;
      const ease = easeOutCubic(u);
      // Unified calm vertical glide into exact architectural datum
      fgObj.group.position.y = fgObj.y0 - (1 - ease) * 1.9;

      const floorDim = (focusedFloorIdx !== null && focusedFloorIdx !== fi ? 0.2 : 1.0)
        * (galleryFloorIdx !== null && galleryFloorIdx !== fi ? 1 - diveFade : 1);
      // "Lights on": each floor blinks once as it comes on, like a room being lit (landing only).
      const lightsOn = !evolutionMode && isPlaying && u > 0.3 && u < 0.38 ? 0.3 : 1.0;
      const evoShellScale = evolutionMode ? 0.22 : 1.0;
      const evoEdgeScale = evolutionMode ? 0.65 : 1.0;
      const evoAggScale = evolutionMode ? 0.0 : 1.0; // Streams view shows streams only, no Works boxes (#123)
      const floorArtReveal = Math.max(zoomReveal, focusedFloorIdx === fi ? 1.0 : 0.0, focusedCategory ? 0.9 : 0.0);

      const isNightLook = LOOKS[lookIdx].night;
      fgObj.mats.forEach((m) => {
        let op = m.baseOp * smoother(u) * floorDim * lightsOn;
        if (m.isShell) {
          // Streams view: no solid blocks at all (slabs, glass, columns); only the floor outlines stay as context
          op *= m.isEdge ? evoEdgeScale : (evolutionMode ? 0.0 : evoShellScale);
        } else if (m.isArtifact) {
          const catMatch = !focusedCategory || focusedCategory === m.catKey;
          op *= evolutionMode ? 0.0 : floorArtReveal * (catMatch ? 1.0 : 0.05);
          if (m.mat.emissiveIntensity !== undefined) {
            m.mat.emissiveIntensity = isNightLook ? 0.44 : 0.08;
          }
        } else {
          const catMatch = !focusedCategory || focusedCategory === m.catKey;
          op *= evoAggScale * (catMatch ? 1.0 : 0.14);
          if (m.mat.emissiveIntensity !== undefined) {
            const isFocusCat = focusedCategory === m.catKey && !evolutionMode;
            m.mat.emissiveIntensity = isFocusCat ? (isNightLook ? 0.58 : 0.24) : (isNightLook ? 0.34 : 0.0);
          }
        }
        m.mat.opacity = op;
        m.mat.visible = op > 0.002; // fully faded = not drawn at all (no faint ghost blocks)
      });

      const sideDist = fgObj.plaque.R * squareProjFactor + 0.85 + fi * PLAQUE_STEP_X;
      fgObj.plaque.sprite.position.set(
        _camRightXZ.x * sideDist,
        fgObj.group.position.y + FLOOR_H[fi] * 0.5,
        _camRightXZ.z * sideDist
      );
      fitPlaqueInView(fgObj.plaque);
      const plaqueOp = smoother((u - 0.35) / 0.65) * (focusedFloorIdx !== null && focusedFloorIdx !== fi ? 0.25 : 0.98) * (1 - diveFade);
      const htmlLabels = useLandingLabels();
      fgObj.plaque.mat.opacity = htmlLabels ? 0 : plaqueOp;
      placeLandingLabel(fi, htmlLabels ? plaqueOp : 0);
    }

    // Synchronized Floor & Category Counters
    const fl = DATA.floors[fi];
    const countFrac = smoother(u);
    let flLive = 0;
    DATA.categories.forEach((c) => {
      const v = Math.round(fl.counts[c.key] * countFrac);
      catLive[c.key] += v;
      flLive += v;
      grandLive += v;
      const cell = catRowRefs[c.key].cells[fl.floor];
      if (cell) cell.textContent = v.toLocaleString();
    });
    const fRef = floorBarRefs[fi];
    if (fRef) fRef.num.textContent = flLive.toLocaleString();
  });

  // Update Research Evolution Illuminated Streams & User-Traced Custom Streams when enabled
  if (evolutionMode) {
    customStreams.forEach((cs) => {
      if (cs.growProg < 1 && !landingPaused) cs.growProg = Math.min(1, cs.growProg + dt / 1.25);
      const row = customRowRefs[cs.id]?.closest(".custom-row-wrap");
      if (row) {
        if (cs.growProg < 1) row.dataset.growing = "1";
        else delete row.dataset.growing;
      }
    });
    syncStreamFold();
    // A stream in focus leaves the others all but invisible.
    const dimOf = (id) => (demoActive ? 1 : bridgeLit ? (bridgeLit.has(id) ? 1 : 0.06) : focusedEvolutionId && focusedEvolutionId !== id ? 0.06 : 1);
    const litOf = (id) => focusedEvolutionId === id || Boolean(bridgeLit?.has(id));
    // The landing's demo is about one search: once it is traced, the sample topics step back so its line is the one seen.
    const allDim = demoActive && customStreams.length ? 0.1 : 1;
    const demoPulse = 1 + 0.6 * Math.sin(Math.PI * clamp(demoBeatT / demoBeatMs)); // one swell per beat
    evolutionRibbons.forEach((rb) => {
      // the ball's beat brings back the sample topics the example meets
      const demoDim = (demoBeat === "bridges" && customStreams.some((cs) => cs.bridges?.some((b) => b.id === rb.id)) ? 1 : allDim) * dimOf(rb.id);
      const isFocus = litOf(rb.id);
      applyRibbonRise(rb);
      (rb.stemSegments || []).forEach((seg) => {
        const hollow = seg.style === "hollow" || seg.isLine;
        const future = Boolean(seg.isFuture);
        let op;
        if (hollow) op = isFocus ? 0.82 : 0.58;
        else if (future) op = isFocus ? 0.55 : 0.34;
        else op = isFocus ? 1 : 0.9;
        seg.mat.opacity = op * (seg.reveal ?? 1) * demoDim;
        if (!seg.isLine) seg.mat.emissiveIntensity = isFocus ? 0.5 : 0.32; // #289: low glow keeps the colours saturated
      });
      rb.nodes.forEach((n) => {
        const hollow = n.style === "hollow" || n.isLine;
        const base = hollow ? (n.floorIdx === 4 ? 0.45 : 0.75) : (n.floorIdx === 4 ? 0.52 : 0.95);
        n.mat.opacity = base * (n.reveal ?? 1) * demoDim;
        if (!n.isLine) n.mat.emissiveIntensity = isFocus ? 0.55 : 0.36;
      });
    });

    _camRightFull.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    customStreams.forEach((cs) => {
      const g = smoother(cs.growProg);
      const isFocus = litOf(cs.id);
      const vis = dimOf(cs.id);
      const sparkling = Boolean(cs.sparkles) && updateSparkles(cs, dt, LOOKS[lookIdx].night);
      // while it sparkles, a band of light runs up the stem twice (floors 0 → 4)
      const glint = (floorPos) => {
        if (!sparkling) return 0;
        const head = ((cs.sparkleT / 1.5) % 1) * 5.5 - 0.75;
        const d = floorPos - head;
        return Math.exp(-d * d * 2.2) * (1 - cs.sparkleT / SPARKLE_SECONDS);
      };

      (cs.stemSegments || []).forEach((seg) => {
        const start = ((seg.fromFi || 0) / 4) * 0.72;
        const local = smoother(clamp((g - start) / 0.22));
        seg.reveal = local;
        if (!seg.isLine && seg.geo && typeof seg.geo.setDrawRange === "function") {
          seg.geo.setDrawRange(0, Math.floor((seg.totalIdx || 0) * local));
        }
        const hollow = seg.style === "hollow" || seg.isLine;
        const future = Boolean(seg.isFuture);
        let op;
        if (hollow) op = isFocus ? 0.85 : 0.62;
        else if (future) op = 0.54;
        else op = 0.96;
        seg.mat.opacity = op * local * vis;
        if (!seg.isLine) seg.mat.emissiveIntensity = (isFocus ? 0.55 : 0.4) + 1.6 * glint((seg.fromFi || 0) + 0.5);
      });

      (cs.nodes || []).forEach((n) => {
        const threshold = n.floorIdx * 0.20;
        const nReveal = smoother((g - threshold) / 0.18);
        const hollow = n.style === "hollow" || n.isLine;
        const base = hollow ? (n.floorIdx === 4 ? 0.5 : 0.78) : (n.floorIdx === 4 ? 0.62 : 0.96);
        n.mat.opacity = base * nReveal * vis;
        const flash = glint(n.floorIdx);
        if (!n.isLine) n.mat.emissiveIntensity = 0.5 + 2.0 * flash;
        const s = (0.55 + 0.45 * nReveal) * (1 + 0.22 * flash);
        n.mesh.scale.setScalar(s);
      });

      if (cs.diamond) {
        const d = cs.diamond;
        const dReveal = smoother(g / 0.3);
        d.mat.opacity = 0.96 * dReveal * vis;
        if (reduceMotionOn()) {
          d.mat.emissiveIntensity = 1.4;
          d.mesh.scale.setScalar(1.12 * (0.45 + 0.55 * dReveal));
        } else {
          const pulse = 0.5 + 0.5 * Math.sin(now * 0.006 + d.phase);
          d.mat.emissiveIntensity = 0.85 + 0.95 * pulse;
          d.mesh.scale.setScalar((0.88 + 0.32 * pulse) * (0.4 + 0.6 * dReveal));
          d.mesh.rotation.y = now * 0.0012;
        }
      }

      (cs.satellites || []).forEach((sat) => {
        const threshold = sat.floorIdx * 0.20 + 0.08;
        const sReveal = smoother((g - threshold) / 0.20);
        const satPaper = sat.mesh.userData.customPaper && sat.mesh.userData.customPaper.paper;
        // Added to this topic, saved anywhere in MoCHI, or written by a saved researcher
        const isSaved = Boolean(satPaper && cs.savedPapers.has(satPaper.id)) || Boolean(sat.mesh.userData.savedMark);
        sat.mat.opacity = 0.94 * sReveal * vis;
        const satFlash = glint(sat.floorIdx + 0.25);
        sat.mat.emissiveIntensity = (isSaved ? 1.55 : 0.95) + 1.8 * satFlash;
        sat.mesh.scale.setScalar((0.3 + 0.7 * sReveal) * (isSaved ? 1.38 : 1.0) * (1 + 0.3 * satFlash) * (demoBeat === "papers" ? demoPulse : 1));
        sat.mesh.scale.y /= museumRoot.scale.y; // the landing's taller tower keeps its diamonds' shape
        if (!prefersReduced) {
          sat.mesh.rotation.y = now * 0.0008 + sat.phase;
        }
      });

      cs.filaments.forEach((fil) => {
        const threshold = fil.floorIdx * 0.20 + 0.08;
        const fReveal = smoother((g - threshold) / 0.20);
        fil.mat.opacity = 0.52 * fReveal * vis;
      });

      if (cs.raiseBridges) cs.bridgeLift = reduceMotionOn() ? 1 : Math.min(1, cs.bridgeLift + dt / 1.1);
      const lift = vis > 0.2 ? smoother(cs.bridgeLift) : 0;
      const bReveal = smoother((g - 0.68) / 0.30);
      const bridgeOp = (isFocus ? 1 : 0.88) * bReveal * vis;
      const dotScale = (0.55 + 0.45 * bReveal) * (isFocus ? 1.2 : 1)
        * (1 + 0.55 * lift) * (demoBeat === "bridges" ? demoPulse : 1);
      for (const br of cs.bridgeLines) {
        br.mat.opacity = bridgeOp;
        br.tubeMat.opacity = bridgeOp;
        br.tubeMat.emissiveIntensity = isFocus ? 0.7 : 0.5;
        for (const mat of br.orbMats) {
          mat.opacity = bridgeOp;
          mat.emissiveIntensity = isFocus ? 0.7 : 0.45;
          mat.depthTest = lift === 0;
        }
        const forward = 1.5 * lift;
        br.orbMesh.position.copy(br.anchor).addScaledVector(_camForward, -forward);
        br.orbMesh.position.y = br.anchor.y - _camForward.y * forward / museumRoot.scale.y;
        br.hitOrb.position.copy(br.orbMesh.position);
        br.hitOrb.userData.frontBridgeDot = lift > 0 && bridgeOp > 0.2;
        br.orbMesh.scale.setScalar(dotScale);
        br.orbMesh.scale.y /= museumRoot.scale.y; // keeps its balls round in the taller tower
        br.orbMesh.quaternion.setFromUnitVectors(_orbSplitAxis, _camRightFull);
      }
    });
  }

  // Sync HUD Numbers & Stage Label
  if (totalNumEl) totalNumEl.textContent = grandLive.toLocaleString();
  DATA.categories.forEach((c) => {
    const v = catLive[c.key];
    const maxV = DATA.totals[c.key] || 1;
    if (!evolutionMode && onViewRefs[c.key]) {
      onViewRefs[c.key].num.textContent = v.toLocaleString();
      onViewRefs[c.key].fill.style.transform = `scaleX(${Math.min(1, v / maxV).toFixed(3)})`;
    }
  });
  if (!evolutionMode && onViewTotalEl) onViewTotalEl.textContent = grandLive.toLocaleString();

  if (evolutionMode) {
    // Don't show a Streams (or floor) badge next to Museum of CHI; the dock already has Streams.
    stagePill.textContent = "";
    stagePill.hidden = true;
  } else if (simTime < 0.8) {
    stagePill.hidden = false;
    stagePill.textContent = "Architectural Datum";
  } else if (activeFloorIdx >= 0) {
    const fl = DATA.floors[activeFloorIdx];
    stagePill.hidden = false;
    stagePill.textContent = fl.isFuture ? `F${fl.floor} · Predicted CHI ${fl.year}` : `F${fl.floor} · CHI ${fl.year}`;
  } else {
    stagePill.hidden = false;
    stagePill.textContent = "Exhibition Ready";
  }

  updateFloorNavUI(activeFloorIdx);
  syncFloorCaption(activeFloorIdx);

  // Smooth Floor Glide, then a gentle turntable only while the assembly animation is playing.
  if (galleryDive) {
    stepDive(now);
  } else if (camLerp) {
    camera.position.lerp(camLerp.pos, 0.08);
    controls.target.lerp(camLerp.tgt, 0.08);
    camera.zoom += (camLerp.zoom - camera.zoom) * 0.08;
    camera.updateProjectionMatrix();
    if (camera.position.distanceTo(camLerp.pos) < 0.12 && Math.abs(camera.zoom - camLerp.zoom) < 0.01) {
      camLerp = null;
    }
  } else if (autoOrbit && !prefersReduced) {
    const angle = dt * 0.14;
    const dx = camera.position.x - controls.target.x;
    const dz = camera.position.z - controls.target.z;
    camera.position.x = controls.target.x + dx * Math.cos(angle) - dz * Math.sin(angle);
    camera.position.z = controls.target.z + dx * Math.sin(angle) + dz * Math.cos(angle);
  } else if (!stepBridgeTurn(dt)) {
    stepGentleTurn(dt);
  }

  const catSplitTarget = catSplitWanted() ? 1 : 0;
  if (Math.abs(catSplit - catSplitTarget) > 0.001) {
    if (prefersReduced) catSplit = catSplitTarget;
    else catSplit += (catSplitTarget - catSplit) * Math.min(1, dt * 7);
    if (Math.abs(catSplit - catSplitTarget) < 0.01) catSplit = catSplitTarget;
    applyCameraFrame();
  }

  if (!galleryDive) controls.update();
  positionGestureCaption();
  syncSavedBookmarks();
  renderer.render(scene, camera);
}


let resizeTimer = 0;
function isTypingInMuseum() {
  const a = document.activeElement;
  return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
}
function handleMuseumResize() {
  // Pinch-zoom fires resize / visualViewport resize continuously; skip so we
  // don't relayout or re-render the 3D scene mid-gesture.
  const scale = window.visualViewport?.scale ?? 1;
  if (scale > 1.01) return;
  // Freeze the 3D canvas while a field is focused. iOS fires many
  // visualViewport events as the keyboard animates; resizing the
  // renderer or camera on each one is a Museum-only jump (Connections
  // has no canvas).
  if (isTypingInMuseum()) return;
  syncCatSplitClass();
  applyCameraFrame();
  renderer.setSize(size().w, size().h);
  applyPlaqueFactors(true);
  positionGestureCaption();
}
function scheduleMuseumResize() {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(handleMuseumResize, 160);
}
on(window, "resize", scheduleMuseumResize);
if (window.visualViewport) {
  on(window.visualViewport, "resize", scheduleMuseumResize, { passive: true });
}
on(window, "orientationchange", () => {
  // iOS can still report the old size on the event itself; run now and again after the rotate.
  handleMuseumResize();
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(handleMuseumResize, 300);
});

function freezeMuseumCanvas() {
  const wrapEl = root.querySelector("#canvas-wrap");
  if (!wrapEl || wrapEl.dataset.kbFrozen === "1") return;
  const r = wrapEl.getBoundingClientRect();
  wrapEl.dataset.kbFrozen = "1";
  wrapEl.style.inset = "auto";
  wrapEl.style.top = "0px";
  wrapEl.style.left = "0px";
  wrapEl.style.width = `${Math.round(r.width)}px`;
  wrapEl.style.height = `${Math.round(r.height)}px`;
}
function unfreezeMuseumCanvas() {
  const wrapEl = root.querySelector("#canvas-wrap");
  if (!wrapEl || wrapEl.dataset.kbFrozen !== "1") return;
  wrapEl.dataset.kbFrozen = "";
  wrapEl.style.inset = "";
  wrapEl.style.top = "";
  wrapEl.style.left = "";
  wrapEl.style.width = "";
  wrapEl.style.height = "";
  handleMuseumResize();
}
on(document, "focusin", () => { if (isTypingInMuseum()) freezeMuseumCanvas(); }, true);
on(document, "focusout", () => {
  window.setTimeout(() => { if (!isTypingInMuseum()) unfreezeMuseumCanvas(); }, 0);
}, true);

// In-session Back may restore the last view (streams, Details, playhead).
// Fresh entry (link, Museum button, typed URL, reload) starts the animated
// landing (first visit) or Topics with the visitor's own topics restored from the
// localStorage stream cache (#245); Details stay closed and no stream is selected.
function serializeCustomStream(cs) {
  return {
    id: cs.id,
    query: cs.query,
    short: cs.short,
    mode: cs.mode,
    color: cs.color,
    angle: cs.angle,
    byFloor: cs.byFloor,
    totalMatched: cs.totalMatched,
    matchesByFloor: (cs.matchesByFloor || []).map((arr) => (arr || []).slice(0, 24)),
    bridges: cs.bridges || [],
    membership: cs.appearance?.membership || cs.membership || null,
    exactMatch: cs.exactMatch || null,
    terms: cs.terms || null,
    label: cs.label || null,
    example: Boolean(cs.example),
    orcid: cs.orcid || null,
    dois: cs.dois || null,
    savedPapers: [...(cs.savedPapers || new Map()).values()],
  };
}
function restoreStreamsFromSnaps(arr) {
  if (!Array.isArray(arr) || !arr.length) return 0;
  let restored = 0;
  arr.slice(0, MAX_CUSTOM_STREAMS).forEach((snap) => {
    if (!snap || !snap.query || !Array.isArray(snap.byFloor)) return;
    createCustomStream3D(
      {
        query: snap.query,
        short: snap.short || snap.query,
        mode: snap.mode || "keyword",
        byFloor: snap.byFloor,
        totalMatched: snap.totalMatched || 0,
        matchesByFloor: snap.matchesByFloor || emptyMatchesByFloor(),
        bridges: snap.bridges || [],
        membership: snap.membership || null,
        exactMatch: snap.exactMatch || null,
        terms: snap.terms || null,
        orcid: snap.orcid || null,
        dois: snap.dois || null,
      },
      {
        id: snap.id,
        color: snap.color,
        angle: snap.angle,
        label: snap.label || null,
        example: Boolean(snap.example),
        savedPapers: snap.savedPapers || [],
        instant: true,
      }
    );
    restored++;
  });
  return restored;
}
session.captureSession = () => ({
  streams: customStreams.map(serializeCustomStream),
  simTime,
  isPlaying,
  autoOrbit,
  evolutionMode,
  museumView,
  museumContent,
  focusedEvolutionId,
  panelOpen: Boolean(panel?.classList.contains("open")),
  specimenOpen: Boolean(document.getElementById("specimenCard")?.classList.contains("visible")),
});
if (resumeMuseumSession && museumSessionStash) {
  const stash = museumSessionStash;
  restoreStreamsFromSnaps(stash.streams);
  renderCustomStreamRows();
  if (typeof stash.simTime === "number") simTime = stash.simTime;
  isPlaying = Boolean(stash.isPlaying);
  autoOrbit = isPlaying && !prefersReduced;
  gestureCaptionReady = true;
  setMuseumState(stateFromStash(stash));
  if (stash.focusedEvolutionId) {
    setFocusedEvolution(stash.focusedEvolutionId, true);
    if (!stash.specimenOpen) closeSpecimenView({ restoreFocus: false });
  } else {
    closeSpecimenView({ restoreFocus: false });
  }
  syncPlayUI();
} else {
  closeSpecimenView({ restoreFocus: false });
  {
    // The Museum opens built, on Works, with the visitor's own topics restored. The demo
    // gallery is the landing on every fresh visit (bare / or #/museum), including returning
    // visitors and reduced motion: cards are posters, the carousel does not auto-rotate, and
    // a video plays only after the visitor opens a demo. Skip enters the Museum. Browser Back
    // resumes the previous session (the branch above) and does not reopen the gallery.
    if (DEMOS.length && shouldShowLanding(museumStorage, { reducedMotion: false })) demoGallery.open();
    simTime = T_TOTAL;
    isPlaying = false;
    autoOrbit = false;
    restoreActiveStreamsCache();
    renderCustomStreamRows();
    setMuseumState(appState());
    refreshYearCounts();
  }
  gestureCaptionReady = true;
  syncPlayUI();
}
restoreHiddenStreams(); // Hide from an earlier visit (#263 Edit) still holds after a reload

session.raf = requestAnimationFrame(tick);

    const wrapEl = wrap;
    const ro = new ResizeObserver(() => {
      if (isTypingInMuseum()) return;
      syncCatSplitClass();
      applyCameraFrame();
      renderer.setSize(size().w, size().h);
    });
    ro.observe(wrapEl);
    cleanup.push(() => ro.disconnect());

    // Search + colour key sit just above the dock (#183).
    const tracerBarEl = root.querySelector("#tracerBar");
    const exploreEl = root.querySelector("#museumExplore");
    const museumKeyEl = root.querySelector("#museumKey");
    const dockEl = root.querySelector(".control-dock");
    const placeExploreChrome = () => {
      if (!dockEl) return;
      root.style.setProperty("--museum-progress-h", "0px");
      // Use the dock's layout box (offsetHeight + CSS bottom), not getBoundingClientRect():
      // a transform on an ancestor (.app translateY(--kb-offset-top)) would skew the gap.
      const dockBottomCss = Number.parseFloat(getComputedStyle(dockEl).bottom) || 0;
      const dockH = dockEl.offsetHeight;
      root.style.setProperty("--museum-dock-h", `${dockH}px`);
      const wide = window.matchMedia(WIDE_MQ).matches;
      const searching = root.classList.contains("is-trace-search");
      const stack = exploreEl || tracerBarEl;
      // Focused phone search (#224/#231): CSS pins the bar to the bottom of the visual viewport.
      if (searching && !wide) {
        if (stack) stack.style.bottom = "";
        if (museumKeyEl) museumKeyEl.style.bottom = "";
        return;
      }
      // Desktop: search stays above the dock; the streams panel is on the right.
      // #289 desktop: the search bar lines up with the menu bar below it: same left edge, same width.
      const tb = document.querySelector(".tabbar");
      const tbBox = wide && tb && tb.offsetParent !== null ? tb.getBoundingClientRect() : null;
      if (stack) {
        const rootBox = root.getBoundingClientRect();
        stack.style.left = tbBox ? `${Math.round(tbBox.left - rootBox.left)}px` : "";
        stack.style.width = tbBox ? `${Math.round(tbBox.width)}px` : "";
        stack.style.right = tbBox ? "auto" : "";
        stack.style.maxWidth = tbBox ? "none" : "";
        stack.style.marginInline = tbBox ? "0" : "";
      }
      if (wide) {
        const bottom = Math.max(0, Math.round(dockH + dockBottomCss + 8));
        if (stack) stack.style.bottom = `${bottom}px`;
        if (museumKeyEl) museumKeyEl.style.bottom = "";
        const exploreH = (stack ? stack.offsetHeight : 0) + 8;
        root.style.setProperty("--tracer-h", `${exploreH}px`);
        root.style.setProperty("--explore-h", `${exploreH + bottom}px`); // the open card ends above the search bar
        return;
      }
      // Phone: the search bar is on top, the stream rail (one row) under it, right above the dock and the tab bar.
      // Focused, the search moves to the bottom of the visual viewport (#224/#231), so it never jumps (#228).
      // #289: with no dock showing, the rail sits close to the menu bar (4 px, was 16).
      const bottom = dockH ? Math.max(0, Math.round(dockH + dockBottomCss + 8)) : 4;
      const keyVisible = museumKeyEl && museumKeyEl.offsetParent !== null && getComputedStyle(museumKeyEl).display !== "none";
      const keyH = keyVisible ? museumKeyEl.offsetHeight : 0;
      if (museumKeyEl) museumKeyEl.style.bottom = `${bottom}px`;
      if (stack) stack.style.bottom = `${bottom + (keyH ? keyH + 8 : 0)}px`;
      const stackH = stack && stack.offsetParent !== null ? stack.offsetHeight : 0;
      const exploreH = stackH + (keyH ? keyH + 8 : 0) + 8;
      if (towerCoverPx !== bottom + exploreH) {
        towerCoverPx = bottom + exploreH;
        applyCameraFrame(); // the tower stays above the search bar as the grid grows
      }
      root.style.setProperty("--tracer-h", `${exploreH}px`); // Skip intro and chrome sit above the group
      root.style.setProperty("--explore-h", `${exploreH}px`);
    };
    const barRo = new ResizeObserver(placeExploreChrome);
    on(window, "resize", placeExploreChrome);
    if (dockEl) barRo.observe(dockEl);
    if (exploreEl) barRo.observe(exploreEl);
    if (tracerBarEl) barRo.observe(tracerBarEl);
    if (museumKeyEl) barRo.observe(museumKeyEl);
    barRo.observe(root);
    // One field (#263): focusing it on a phone opens the focused search (#224/#231); desktop keeps everything.
    const unbindTraceSearch = bindTraceSearch({
      root,
      document,
      window,
      input: root.querySelector("#streamQueryInput"),
      form: root.querySelector("#tracerForm"),
      cancelBtn: root.querySelector("#traceSearchCancel"),
      onPlaceChrome: placeExploreChrome,
    });
    session.exitTraceSearch = (opts) => unbindTraceSearch.exit?.(opts);
    placeExploreChrome();
    cleanup.push(() => {
      barRo.disconnect();
      unbindTraceSearch();
      delete session.exitTraceSearch;
    });

    session.renderer = renderer;
    session.scene = scene;
    session.controls = controls;
    session.camera = camera;
    session.getViewState = () => ({
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
      tx: controls.target.x,
      ty: controls.target.y,
      tz: controls.target.z,
      zoom: camera.zoom,
      autoOrbit: Boolean(autoOrbit),
      homeX: HOME_POS.x,
      homeY: HOME_POS.y,
      homeZ: HOME_POS.z,
      homeTx: HOME_TGT.x,
      homeTy: HOME_TGT.y,
      homeTz: HOME_TGT.z,
    });
    session.nudgeCameraForTest = () => {
      autoOrbit = false;
      camLerp = null;
      camera.position.set(HOME_POS.x + 18, HOME_POS.y + 6, HOME_POS.z - 14);
      camera.zoom = 1.35;
      controls.target.set(HOME_TGT.x + 4, HOME_TGT.y, HOME_TGT.z - 3);
      camera.updateProjectionMatrix();
      controls.update();
    };
    publishTraceSnapshots();
    root.__mochiMuseum = session;
    cleanup.push(() => {
      if (root.__mochiMuseum === session) delete root.__mochiMuseum;
    });
    yearCountsHook = refreshYearCounts; // #289: from here on, switching Works / Topics redraws the label counts
    cleanup.push(() => { if (yearCountsHook === refreshYearCounts) yearCountsHook = null; });
    refreshYearCounts();
  } // end bootMuseum
}
