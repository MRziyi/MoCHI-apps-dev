// Floor gallery: what you see after the 3D tower dives into one floor.
//
//  1. Room   — one long gallery wall per research theme. Each frame is a session. Frame colour is the
//              type of work, as on the tower (every paper session is the Full Papers colour; posters,
//              workshops, demos … keep theirs); the theme only names the wall. Inside hang the YouTube
//              thumbnails of its talks (a 2×2 grid when it
//              has several, one when it has one, the session's name as a title card when it has none).
//              Works beyond full papers (posters, demos, …) hang after the themes, one frame per work.
//              Walk by swiping, dragging or scrolling; the frame in front of you is lit and named below.
//  2. Board  — a session (or a whole wall, or the whole floor) opens as a free-form, pannable,
//              pinch-zoomable board of paper cards: coloured border, talk thumbnail inside.
//  3. Viewer — tapping a paper opens it with its talk already playing (YouTube's privacy-enhanced
//              player), or its title card and links when it has no video; the rest of its session
//              peeks in below.
//
//  Awards: Best Paper (a cup) and Honorable Mention (a rosette) are pinned on the session frames and on
//  the board cards, large enough to spot before zooming in; the board can show only award papers.
//  Contribution kinds: each paper card's border carries a pattern for what kind of paper it is, guessed
//  from its title and abstract (see contributionKind in gallery-layout.js); the board's key explains it.
//
//  Saving: a bookmark on each frame (and in the caption), on each board card, on a session's board and in the
//  viewer saves the paper or the session to the app's on-device list (My schedule / Papers to read). A session
//  of this year's programme is saved as that session; one from an earlier CHI is kept with its papers.
//
//  Stream: a stream of work (a built-in topic or one a person traced) seen as a climb up the tower. The papers
//  scroll from the bottom (the first CHI) to the top (the latest), on bands of each host city's wall and floor;
//  each band holds only that year's papers in the stream. Built on opening, from whatever the stream holds now.
//
//  4. Search — the field in the room's top bar finds works on this floor by title, author, session or
//              any word of the abstract; results drop down, and Enter lays every match out as a board.
//
// Thumbnails load from i.ytimg.com only for frames near you and for board cards zoomed in enough to
// see (see THUMB_MIN_ZOOM). See gallery-layout.js for the pure maths.

import { setGalleryAssistantHost } from "../core/view-assistant-ui.js";
import { recordedInstitutions, unknownInstitution } from "./network-geography.js";
import { indexStreamAuthors, streamNetwork, sharedStreamWorks } from "./stream-network.js";

import {
  normTitle,
  thumbUrl,
  sessionsByTheme,
  sessionWeight,
  hangFrames,
  boardLayout,
  fitView,
  zoomAt as zoomAtRaw,
  minZoomFor,
  BOARD_MAX_ZOOM,
  THUMB_MIN_ZOOM,
  visibleIndices,
  zoomLabel,
  searchWorks,
  worksByAuthor,
  awardKey,
  AWARD_LABELS,
  CONTRIBUTION_KINDS,
  contributionKind,
  authorLine,
} from "./gallery-layout.js";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString();
const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
const youtubeIdFromUrl = (url) => {
  const m = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/.exec(String(url || ""));
  return m ? m[1] : "";
};

const ICON_BACK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>`;
const ICON_CLOSE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const ICON_BOARD = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4" width="7" height="9" rx="1.6"/><rect x="13.5" y="4" width="7" height="5.5" rx="1.6"/><rect x="3.5" y="15.5" width="7" height="4.5" rx="1.6"/><rect x="13.5" y="12" width="7" height="8" rx="1.6"/></svg>`;
const ICON_SEARCH = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>`;
const ICON_FIT = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`;
const ICON_CUP = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M7 3.5h10v5.2a5 5 0 0 1-10 0z"/><path d="M7 5H4.2v1.6A3.4 3.4 0 0 0 7.6 10M17 5h2.8v1.6a3.4 3.4 0 0 1-3.4 3.4M12 13.7v3.3M8.5 20.5h7M9.5 17h5v3.5h-5z"/></svg>`;
const ICON_ROSETTE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M8.6 13.5 6.5 21l3.2-1.6L12 22l-1-7.6M15.4 13.5l2.1 7.5-3.2-1.6L12 22l1-7.6"/><circle class="fill" cx="12" cy="9" r="6"/><circle cx="12" cy="9" r="3.2"/></svg>`;
const ICON_NETWORK = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 12V4m0 8 7-4m-7 4 7 4m-7-4v8m0-8-7 4m7-4L5 8"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="3" r="1.5"/><circle cx="20" cy="7.5" r="1.5"/><circle cx="20" cy="16.5" r="1.5"/><circle cx="12" cy="21" r="1.5"/><circle cx="4" cy="16.5" r="1.5"/><circle cx="4" cy="7.5" r="1.5"/></svg>`;
const ICON_FRAME = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="15.5" cy="8.5" r="1.4"/></svg>`;
const ICON_LIST = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>`;
const ICON_STAR = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>`;
const ICON_PLUS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
const ICON_MINUS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>`;
const ICON_SAVE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/></svg>`;
const ICON_KEY = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4.5" width="6" height="6" rx="1.5"/><rect x="4" y="13.5" width="6" height="6" rx="1.5"/><path d="M13.5 7.5H20M13.5 16.5H20"/></svg>`;
const awardMark = (key, extra = "") => (key ? `<span class="gal-award is-${key}${extra}" role="img" aria-label="${AWARD_LABELS[key]}" title="${AWARD_LABELS[key]}">${key === "best" ? ICON_CUP : ICON_ROSETTE}</span>` : "");
const KIND_LABEL = Object.fromEntries(CONTRIBUTION_KINDS.map((k) => [k.key, k.label]));
const PLAY = `<span class="gal-play-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg></span>`;

const BEYOND_PER_BAY = 7;
// Each floor's room borrows from its host city (see "the host city's room" in gallery.css).
const CITY_LOOKS = {
  hamburg: "Rose-brick walls after the Speicherstadt's harbour warehouses, a teak ship's-deck floor, and slim bevelled mouldings.",
  honolulu: "Lagoon sea-green walls with a kapa-cloth frieze, a woven lauhala mat underfoot, and soft frames corded in lauhala.",
  yokohama: "Indigo ai-zome walls in a kumiko lattice, a seigaiha wave frieze, tatami underfoot, and flat frames with wide print mounts.",
  barcelona: "Saffron Mediterranean plaster, a trencadís mosaic frieze, hydraulic “flor de Barcelona” floor tiles, and deep frames with mosaic corners.",
};
const citySlug = (fl) => String((fl && fl.city) || "").toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
const VIDEOS_SRC = new URL("../../vendor/museum/videos.json", import.meta.url).href;

export function createGallery({ host, data, loadPapers, reducedMotion = false, onExit = () => {}, saves = null }) {
  const cats = data.categories;
  const catByKey = Object.fromEntries(cats.map((c) => [c.key, c]));
  // Frame colour = type of work, the same colours as the tower's floors: every full-paper frame is the
  // Full Papers colour; posters, workshops, demos, … keep theirs. Themes only name and group the walls.
  const PAPER_COLOR = (catByKey.papers && catByKey.papers.color) || "#c47a44";

  const el = document.createElement("div");
  el.className = "gal";
  el.hidden = true;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.innerHTML = `
    <div class="gal-room">
      <div class="gal-wallpaper" aria-hidden="true"></div>
      <div class="gal-ceiling" aria-hidden="true"></div>
      <div class="gal-floor" aria-hidden="true"><div class="gal-floor-plane"></div></div>
      <p class="gal-sr" id="galRoomSummary"></p>
      <div class="gal-track" tabindex="0" aria-label="Gallery walls. Scroll sideways to walk along them." aria-describedby="galRoomSummary">
        <div class="gal-strip"></div>
      </div>
      <div class="gal-guide" aria-live="polite"></div>
    </div>
    <header class="gal-top gal-top-room">
      <button type="button" class="gal-icon-btn gal-exit" aria-label="Back to the tower">${ICON_BACK}</button>
      <span class="gal-top-title"></span>
      <div class="gal-search" role="search">
        <button type="button" class="gal-icon-btn gal-room-key-btn" aria-label="Key: awards and kinds of paper" aria-expanded="false" aria-controls="galRoomKey">${ICON_KEY}</button>
        <button type="button" class="gal-icon-btn gal-search-open" aria-label="Search this floor">${ICON_SEARCH}</button>
        <div class="gal-search-box">
          ${ICON_SEARCH}
          <input type="search" class="gal-search-input" autocomplete="off" autocapitalize="off" spellcheck="false"
            enterkeyhint="search" aria-controls="galSearchPanel" aria-describedby="galSearchStatus">
          <button type="button" class="gal-search-clear" aria-label="Clear search">${ICON_CLOSE}</button>
        </div>
      </div>
      <div class="gal-assistant-slot gal-room-assistant"></div>
    </header>
    <div class="gal-search-panel" id="galSearchPanel" hidden></div>
    <div class="gal-key gal-room-key" id="galRoomKey" hidden></div>
    <p class="gal-sr" id="galSearchStatus" aria-live="polite"></p>
    <div class="gal-bar" role="toolbar" aria-label="Gallery">
      <div class="gal-map" role="group" aria-label="Walk to a wall" data-target-alt="walking (swipe, scroll or arrow keys) reaches every wall, and the floor board button lists every work"></div>
      <!-- #289: one view switcher, the same in the walk, the board and the list -->
      <div class="gal-views" role="group" aria-label="View">
        <button type="button" class="gal-view-btn gal-walk-here" aria-pressed="true" aria-label="Tour: you are touring this floor">${ICON_FRAME}<span>Tour</span></button>
        <button type="button" class="gal-view-btn gal-open-floor-board" aria-pressed="false" aria-label="Board: every work on this floor">${ICON_BOARD}<span>Board</span></button>
        <button type="button" class="gal-view-btn gal-open-floor-list" aria-pressed="false" aria-label="List: every work on this floor">${ICON_LIST}<span>List</span></button>
      </div>
    </div>
    <section class="gal-board" hidden aria-label="Board">
      <div class="gal-board-viewport" tabindex="0" aria-label="Board. Drag to move, pinch or Ctrl and scroll to zoom, plus and minus keys to zoom.">
        <div class="gal-board-layer" data-target-alt="List view: the same works, each with a 44px Save button"></div>
      </div>
      <header class="gal-top gal-top-board">
        <button type="button" class="gal-icon-btn gal-board-back" aria-label="Back to the gallery">${ICON_BACK}</button>
        <h2 class="gal-top-title gal-board-title" tabindex="-1"></h2>
        <div class="gal-top-actions">
          <button type="button" class="gal-save in-top" data-save="board-session" aria-pressed="false" hidden>${ICON_SAVE}<span class="gal-save-text">Save session</span></button>
          <button type="button" class="gal-icon-btn gal-key-btn" aria-label="Key: awards and kinds of paper" aria-expanded="false" aria-controls="galKey">${ICON_KEY}</button>
          <div class="gal-assistant-slot gal-board-assistant"></div>
        </div>
      </header>
      <div class="gal-board-list" hidden></div>
      <div class="gal-key" id="galKey" hidden></div>
      <div class="gal-zoom-pill" aria-hidden="true">100%</div>
      <div class="gal-bar">
        <div class="gal-board-who"><span class="gal-stack" aria-hidden="true"></span><span class="gal-board-count"></span></div>
        <button type="button" class="gal-awards-btn" aria-pressed="false" hidden>${ICON_CUP}<span class="gal-awards-n"></span></button>
        <button type="button" class="gal-fab gal-zoom-btn gal-zoom-out" aria-label="Zoom out">${ICON_MINUS}</button>
        <button type="button" class="gal-fab gal-zoom-btn gal-zoom-in" aria-label="Zoom in">${ICON_PLUS}</button>
        <button type="button" class="gal-fab gal-board-fit" aria-label="Fit the whole board">${ICON_FIT}</button>
        <div class="gal-views" role="group" aria-label="View">
        <button type="button" class="gal-view-btn gal-walk-btn" aria-pressed="false" aria-label="Tour: back to the gallery">${ICON_FRAME}<span>Tour</span></button>
        <button type="button" class="gal-view-btn gal-board-btn" aria-pressed="true" aria-label="Board: the works as cards">${ICON_BOARD}<span>Board</span></button>
        <button type="button" class="gal-view-btn gal-list-btn" aria-pressed="false" aria-label="List: the works as a list">${ICON_LIST}<span>List</span></button>
        <button type="button" class="gal-view-btn gal-net-btn" aria-pressed="false" hidden>${ICON_NETWORK}<span>Networks</span></button>
      </div>
      </div>
    </section>
    <section class="gal-stream" hidden aria-labelledby="galStreamTitle">
      <p class="gal-sr" id="galStreamSummary"></p>
      <p class="gal-sr" id="galStreamStatus" role="status" aria-live="polite"></p>
      <div class="gal-stream-scroll" tabindex="0" aria-label="The stream, year by year. Scroll up to go forward in time." aria-describedby="galStreamSummary"></div>
      <header class="gal-top gal-top-stream">
        <button type="button" class="gal-icon-btn gal-stream-back" aria-label="Back to the tower">${ICON_BACK}</button>
        <h2 class="gal-top-title gal-stream-title" id="galStreamTitle" tabindex="-1"></h2>
        <div class="gal-assistant-slot gal-stream-assistant"></div>
        <div class="gal-stream-search" role="search">
          <div class="gal-search-box">
            ${ICON_SEARCH}
            <input type="search" class="gal-search-input gal-stream-input" autocomplete="off" autocapitalize="off" spellcheck="false"
              enterkeyhint="search" aria-describedby="galStreamStatus">
            <button type="button" class="gal-search-clear gal-stream-clear" aria-label="Clear search">${ICON_CLOSE}</button>
          </div>
        </div>
      </header>
      <section class="gal-network" aria-label="Co-authorship network" hidden>
        <div class="gal-net-tools">
          <label>Type an author’s name
            <span class="gal-net-suggest">
              <span class="gal-net-search-icon" aria-hidden="true">${ICON_SEARCH}</span>
              <input type="search" class="gal-net-search" autocomplete="off" placeholder="Name" role="combobox" aria-expanded="false" aria-controls="galNetSuggest" aria-autocomplete="list">
              <ul id="galNetSuggest" class="gal-net-suggest-list" role="listbox" hidden></ul>
            </span>
          </label>
          <button type="button" class="gal-net-reset" hidden>All names</button>
          <button type="button" class="gal-net-star-center" data-net-star="" aria-pressed="false" aria-label="Star this author" hidden>${ICON_STAR}</button>
          <div class="gal-net-zoom" role="group" aria-label="Network zoom" hidden>
            <button type="button" class="gal-fab" data-net-zoom="out" aria-label="Zoom out of the network">${ICON_MINUS}</button>
            <button type="button" class="gal-fab" data-net-zoom="in" aria-label="Zoom into the network">${ICON_PLUS}</button>
            <button type="button" class="gal-fab" data-net-zoom="fit" aria-label="Fit the whole network">${ICON_FIT}</button>
          </div>
        </div>
        <p class="gal-net-status" role="status"></p>
        <p class="gal-net-saved" role="status" aria-live="polite"></p>
        <div class="gal-net-details" aria-live="polite" hidden></div>
        <div class="gal-net-map" tabindex="0" aria-label="Co-authorship map"></div>
      </section>
      <nav class="gal-stream-rail" aria-label="Go to a year"></nav>
      <div class="gal-stream-views">
      <div class="gal-views" role="group" aria-label="View">
        <button type="button" class="gal-view-btn gal-walk-here" aria-pressed="true" aria-label="Tour: you are touring this stream">${ICON_FRAME}<span>Tour</span></button>
        <button type="button" class="gal-view-btn gal-stream-board" aria-pressed="false" aria-label="Board: this stream's papers by year">${ICON_BOARD}<span>Board</span></button>
        <button type="button" class="gal-view-btn gal-stream-list" aria-pressed="false" aria-label="List: this stream's papers by year">${ICON_LIST}<span>List</span></button>
        <button type="button" class="gal-view-btn gal-net-btn" aria-pressed="false" disabled>${ICON_NETWORK}<span>Networks</span></button>
      </div>
      </div>
    </section>
    <section class="gal-viewer" hidden role="dialog" aria-modal="true" aria-labelledby="galViewerTitle">
      <div class="gal-viewer-scroll">
        <figure class="gal-viewer-fig"><div class="gal-frame"><div class="gal-mat gal-viewer-media"></div></div></figure>
        <div class="gal-viewer-text">
          <p class="gal-viewer-kicker"></p>
          <p class="gal-viewer-tags"></p>
          <h2 class="gal-viewer-title" id="galViewerTitle" tabindex="-1"></h2>
          <p class="gal-viewer-authors"></p>
          <p class="gal-viewer-abs"></p>
          <p class="gal-viewer-links"></p>
        </div>
        <div class="gal-related"><h3 class="gal-related-h"></h3><div class="gal-related-grid"></div></div>
      </div>
      <div class="gal-assistant-slot gal-viewer-assistant"></div>
      <button type="button" class="gal-icon-btn gal-viewer-close" aria-label="Close">${ICON_CLOSE}</button>
    </section>
    <div class="gal-toast" role="status" aria-live="polite"></div>`;
  host.appendChild(el);

  const $ = (s) => el.querySelector(s);
  const track = $(".gal-track");
  const strip = $(".gal-strip");
  const guide = $(".gal-guide");
  const mapEl = $(".gal-map");
  const topTitle = $(".gal-top-title");
  const floorPlane = $(".gal-floor-plane");
  const wallpaper = $(".gal-wallpaper");
  const board = $(".gal-board");
  const viewport = $(".gal-board-viewport");
  const layer = $(".gal-board-layer");
  const pill = $(".gal-zoom-pill");
  const viewer = $(".gal-viewer");

  function syncAssistantHost() {
    const slot = !viewer.hidden ? ".gal-viewer-assistant"
      : !board.hidden ? ".gal-board-assistant"
      : streamOpen ? ".gal-stream-assistant" : ".gal-room-assistant";
    setGalleryAssistantHost($(slot));
  }

  const listeners = [];
  const listen = (t, ev, fn, opts) => {
    t.addEventListener(ev, fn, opts);
    listeners.push(() => t.removeEventListener(ev, fn, opts));
  };

  // A talk taken down from YouTube still answers with a 120×90 grey placeholder. Hide it: one tile of
  // a 2×2 grid becomes a colour cell; a single picture becomes the work's title card.
  const onThumb = (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.closest(".gal-thumbs")) return;
    if (e.type === "load" && img.naturalWidth !== 120) return;
    // A low-resolution first picture is 120 px wide on purpose; the sharp one that replaces it is checked instead.
    if (e.type === "load" && img.classList.contains("is-lo")) return;
    const box = img.closest(".gal-thumbs");
    if (box.classList.contains("n4")) { img.classList.add("is-missing"); return; }
    box.parentElement.querySelector(".gal-play-badge")?.remove();
    box.outerHTML = titleCardHtml(box.dataset.title || "");
  };
  listen(el, "load", onThumb, true);
  listen(el, "error", onThumb, true);

  // ---------------------------------------------------------------- data
  let floorIdx = 0;
  let open = false;
  let inertSiblings = [];
  let returnFocus = null;
  let videosPromise = null;
  let videoByTitle = new Map();
  let linkByTitle = new Map(); // a video that is not on YouTube (a Google Drive demo, Vimeo, …)
  let buildToken = 0;

  const floorName = (fl) => (fl.isFuture ? `F${fl.floor} · Predicted CHI ${fl.year}` : `F${fl.floor} · CHI ${fl.year} ${fl.city}`);
  const yearName = (fl) => (fl.isFuture ? `Predicted CHI ${fl.year}` : `CHI ${fl.year}`);

  function loadVideos() {
    if (!videosPromise) {
      // no-cache: revalidate, so a rebuilt index (more talks linked) shows up without waiting out the HTTP cache.
      videosPromise = fetch(VIDEOS_SRC, { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : { byTitle: {} }))
        .then((j) => { videoByTitle = new Map(Object.entries(j.byTitle || {})); linkByTitle = new Map(Object.entries(j.links || {})); })
        .catch(() => { videosPromise = null; });
    }
    return videosPromise;
  }
  const videoFor = (title, url) => youtubeIdFromUrl(url) || videoByTitle.get(normTitle(title)) || "";
  const videoLinkFor = (title) => linkByTitle.get(normTitle(title)) || "";
  /** A player for a non-YouTube video link, when the host allows embedding (Google Drive, Vimeo); else "". */
  function embedUrl(link) {
    const drive = /drive\.google\.com\/file\/d\/([\w-]+)/.exec(link || "");
    if (drive) return `https://drive.google.com/file/d/${drive[1]}/preview`;
    const vimeo = /vimeo\.com\/(?:video\/)?(\d+)/.exec(link || "");
    if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1`;
    return "";
  }

  function sampleItems(fl, cat) {
    return ((fl.samples && fl.samples[cat.key]) || []).map((s, i) => ({
      id: `${fl.year}-${cat.key}-${i}`,
      title: s.t,
      authors: s.a || "",
      kind: s.k || cat.label,
      catKey: cat.key,
      color: cat.color,
      url: s.u || "",
      yt: videoFor(s.t, s.v),
      link: videoLinkFor(s.t),
      year: fl.year,
      predicted: Boolean(fl.isFuture),
    }));
  }
  function paperItem(p) {
    return {
      id: p.id,
      title: p.title,
      authors: (p.authors || []).join(", "),
      authorList: p.authors || [],
      kind: "Paper",
      catKey: "papers",
      color: PAPER_COLOR,
      url: p.url || "",
      yt: videoFor(p.title),
      link: videoLinkFor(p.title),
      session: p.session || "",
      theme: p.theme || "",
      award: p.award || "",
      aw: awardKey(p.award),
      ck: contributionKind(p),
      abstract: p.abstract || "",
      year: p.year,
    };
  }
  function corpusForYear(year) {
    return Promise.resolve(loadPapers ? loadPapers() : []).then((papers) => (papers || []).filter((p) => Number(p.year) === Number(year)));
  }

  // Longer titles set smaller, so the whole title fits the frame (never cut with "…").
  const titleFit = (title) => Math.min(1, Math.sqrt(30 / Math.max(1, String(title || "").length))).toFixed(2);
  const titleCardHtml = (title) => `<span class="gal-titlecard" style="--tf:${titleFit(title)}"><span class="gal-titlecard-text">${esc(title)}</span></span>`;
  // What hangs inside a frame: up to four talk thumbnails, or a typeset title card.
  function mediaHtml(ids, title, { grid = true, lazyAttr = "data-src" } = {}) {
    const shown = grid && ids.length >= 4 ? ids.slice(0, 4) : ids.slice(0, 1);
    if (!shown.length) return titleCardHtml(title);
    return `<span class="gal-thumbs n${shown.length}" data-title="${esc(title)}">${shown
      .map((id) => `<img ${lazyAttr}="${esc(thumbUrl(id))}" alt="" referrerpolicy="no-referrer" decoding="async" draggable="false">`)
      .join("")}</span>`;
  }

  // ---------------------------------------------------------------- room
  let frames = []; // { el, kind: "session"|"work", session?, item?, list?, cx }
  let bays = []; // { el, key, left }
  let walls = []; // sessionsByTheme(...) for this floor, or []
  let beyond = {}; // catKey -> sample items (works beyond full papers, or all categories without the corpus)
  let pendingOpts = null;
  let nearFrame = null;
  let searchPool = []; // every work on this floor as viewer items, for search

  function entryHtml(fl) {
    return `<section class="gal-entry" aria-label="${esc(floorName(fl))}">
      <p class="gal-entry-kicker">Floor ${fl.floor}${fl.isFuture ? " · forecast" : ""}</p>
      <h2 class="gal-entry-title">CHI ${fl.year}<span>${esc(fl.isFuture ? "Predicted" : fl.city)}</span></h2>
      <p class="gal-entry-sub">${fl.isFuture ? "~" : ""}${fmt(fl.counts.papers)} papers · ${fl.isFuture ? "~" : ""}${fmt(fl.total)} works</p>
      ${!fl.isFuture && CITY_LOOKS[citySlug(fl)] ? `<p class="gal-entry-place">${esc(CITY_LOOKS[citySlug(fl)])}</p>` : ""}
      <p class="gal-entry-hint" aria-hidden="true"><span class="gal-entry-loading">Hanging the sessions…</span><span class="gal-entry-walk">Walk along the walls <b>→</b></span></p>
    </section>`;
  }

  /** Award pins for a frame: one cup or rosette per kind of award (#289: no count; the frame's name says how many). */
  function awardPins(counts) {
    const pins = ["best", "hm"].filter((k) => counts[k]).map((k) =>
      `<span class="gal-pin is-${k}">${awardMark(k)}</span>`).join("");
    return pins ? `<span class="gal-pins" aria-hidden="true">${pins}</span>` : "";
  }
  const awardCounts = (papers) => papers.reduce((c, p) => { const k = awardKey(p.award); if (k) c[k]++; return c; }, { best: 0, hm: 0 });
  const awardWords = (c) => [c.best ? plural(c.best, "Best Paper") : "", c.hm ? plural(c.hm, "Honorable Mention") : ""].filter(Boolean).join(", ");

  /** The bookmark at a frame's top-right corner (#289) (before the frame in the markup, so `:has` / `+` can light it). */
  function hallSaveButton(i, f, kind, name) {
    if (!saves) return "";
    return `<button type="button" class="gal-save on-wall" data-save="frame" data-f="${i}" style="--x:${f.x};--y:${f.y};--w:${f.w}" aria-pressed="false" aria-label="${esc(`Save ${kind}: ${name}`)}">${ICON_SAVE}</button>`;
  }

  /** A hung frame and, under it, its wall label with the full title (hangFrames sized both for it). */
  function frameButton({ i, f, color, label, inner, plaque = "", by = "", predicted = false, pins = "", holds = [] }) {
    // #289: what the frame holds (any award, the kinds of paper), for the key's filter in the hallway.
    const aw = holds.some((h) => h.aw) ? " data-aw" : "";
    const ck = [...new Set(holds.map((h) => h.ck).filter(Boolean))].join(" ");
    return `<button type="button" class="gal-hung${predicted ? " is-predicted" : ""}" data-f="${i}"${aw}${ck ? ` data-ck="${ck}"` : ""}
      style="--x:${f.x};--y:${f.y};--w:${f.w};--h:${f.h};--d:${Math.min(i, 24)};--cat:${color}" aria-label="${esc(label)}">
      <span class="gal-spot" aria-hidden="true"></span>
      <span class="gal-frame"><span class="gal-mat">${inner}</span></span>${pins}
      ${plaque ? `<span class="gal-plaque" aria-hidden="true">${esc(plaque)}${by ? `<span class="gal-plaque-by">${esc(by)}</span>` : ""}</span>` : ""}
    </button>`;
  }

  function bayHtml({ key, label, sub, color, framesHtml, width, seeAll, awards = null }) {
    const won = awards ? awardWords(awards) : "";
    // #289: the wall shows which awards it holds, not how many (its name still says the numbers).
    const tally = awards ? ["best", "hm"].filter((k) => awards[k]).map((k) => `<span class="gal-bay-aw is-${k}">${awardMark(k)}</span>`).join("") : "";
    return `<section class="gal-bay" data-key="${esc(key)}" style="--bw:${width};--cat:${color}" aria-label="${esc(`${label}, ${sub}${won ? `, ${won}` : ""}`)}">
      <header class="gal-bay-label"><span class="gal-dot" aria-hidden="true"></span><h2 class="gal-bay-name">${esc(label)}</h2><span class="gal-bay-n">${esc(sub)}</span>${tally ? `<span class="gal-bay-awards" aria-hidden="true">${tally}</span>` : ""}</header>
      <div class="gal-hang">${framesHtml}</div>
      ${seeAll ? `<button type="button" class="gal-seeall" data-board="${esc(key)}"><span class="gal-seeall-n">${esc(seeAll.n)}</span><span class="gal-seeall-l">${esc(seeAll.label)}</span><span aria-hidden="true">→</span></button>` : ""}
    </section>`;
  }

  function buildRoom(fi) {
    const fl = data.floors[fi];
    floorIdx = fi;
    topTitle.textContent = floorName(fl);
    el.setAttribute("aria-label", `${floorName(fl)} gallery`);
    el.classList.toggle("is-future", Boolean(fl.isFuture));
    Object.keys(CITY_LOOKS).forEach((c) => el.classList.toggle(`city-${c}`, !fl.isFuture && citySlug(fl) === c));
    el.classList.add("is-loading");
    setOnly(""); // a new floor starts unfiltered
    toggleRoomKey(false);
    walls = [];
    beyond = {};
    searchPool = [];
    resetSearch(fl);
    frames = [];
    bays = [];
    nearFrame = null;
    strip.innerHTML = entryHtml(fl);
    $("#galRoomSummary").textContent = `${floorName(fl)}. Hanging the sessions.`;
    mapEl.innerHTML = "";
    guide.classList.remove("on");
    const token = ++buildToken;
    const papersP = fl.isFuture ? Promise.resolve([]) : corpusForYear(fl.year).catch(() => []);
    Promise.all([papersP, loadVideos()]).then(([papers]) => {
      if (token !== buildToken || !open) return;
      hangWalls(fl, papers);
    });
  }

  function hangWalls(fl, papers) {
    walls = papers.length ? sessionsByTheme(papers) : [];
    let html = entryHtml(fl);
    // Theme walls: one frame per session.
    walls.forEach((wall) => {
      const lay = hangFrames(wall.sessions.map((s) => sessionWeight(s.papers.length)), `${fl.year}:${wall.theme}`, wall.sessions.map((s) => s.name));
      const framesHtml = wall.sessions.map((s, j) => {
        const ids = s.papers.map((p) => videoFor(p.title)).filter(Boolean);
        const i = frames.length;
        const awards = awardCounts(s.papers);
        frames.push({ kind: "session", session: s, ids, awards, cx: 0 });
        const won = awardWords(awards);
        return hallSaveButton(i, lay.frames[j], "session", s.name) + frameButton({
          i, f: lay.frames[j], color: PAPER_COLOR, holds: s.papers.map((p) => ({ aw: awardKey(p.award), ck: contributionKind(p) })),
          label: `${s.name}. Session, ${plural(s.papers.length, "paper")}${ids.length ? `, ${plural(ids.length, "talk video")}` : ""}${won ? `. ${won}` : ""}`,
          inner: mediaHtml(ids, s.name),
          plaque: s.name,
          pins: awardPins(awards),
        });
      }).join("");
      const wallAwards = awardCounts(wall.sessions.flatMap((s) => s.papers));
      html += bayHtml({
        key: `theme:${wall.theme}`,
        label: wall.theme,
        sub: `Full papers · ${plural(wall.sessions.length, "session")} · ${plural(wall.paperCount, "paper")}`,
        awards: wallAwards,
        color: PAPER_COLOR,
        framesHtml,
        width: lay.width,
        seeAll: { n: fmt(wall.paperCount), label: "All papers on this wall" },
      });
    });
    // Works beyond full papers (or every category, when there is no session data for this floor).
    cats.forEach((cat) => {
      if (walls.length && cat.key === "papers") return;
      const count = Number(fl.counts[cat.key]) || 0;
      const items = sampleItems(fl, cat);
      if (!count && !items.length) return;
      beyond[cat.key] = items;
      const hung = items.slice(0, BEYOND_PER_BAY);
      // #289: each work's wall label is its title and, under it, its authors (as many as fit, then "et al.").
      const byLines = hung.map((it) => authorLine(it.authorList || it.authors));
      const lay = hangFrames(hung.map((it, j) => (it.yt ? 2 : 1) + (j === 0 ? 1 : 0)), `${fl.year}:${cat.key}`, hung.map((it, j) => (byLines[j] ? `${it.title}\n${byLines[j]}` : it.title)));
      const framesHtml = hung.map((it, j) => {
        const i = frames.length;
        frames.push({ kind: "work", item: it, list: items, cx: 0 });
        return (it.predicted ? "" : hallSaveButton(i, lay.frames[j], "paper", it.title)) + frameButton({
          i, f: lay.frames[j], color: cat.color, predicted: it.predicted, holds: [{ aw: it.aw, ck: it.ck }],
          label: `${it.title}${byLines[j] ? `. ${byLines[j]}` : ""}. ${it.kind}${it.yt ? ". Plays its talk" : ""}`,
          inner: mediaHtml(it.yt ? [it.yt] : [], it.title, { grid: false }),
          plaque: it.title,
          by: byLines[j],
        });
      }).join("");
      const approx = fl.isFuture ? "~" : "";
      html += bayHtml({
        key: `cat:${cat.key}`,
        label: cat.label,
        sub: `${approx}${fmt(count)}`,
        color: cat.color,
        framesHtml,
        width: lay.width,
        seeAll: { n: `${approx}${fmt(Math.max(count, items.length))}`, label: `See all ${cat.label.toLowerCase()}` },
      });
    });
    html += `<section class="gal-exit-wall" aria-label="End of the floor"><button type="button" class="gal-seeall gal-floor-board"><span class="gal-seeall-n">${fl.isFuture ? "~" : ""}${fmt(fl.total)}</span><span class="gal-seeall-l">Every work on this floor</span><span aria-hidden="true">→</span></button></section>`;
    const sl = track.scrollLeft;
    strip.innerHTML = html;
    track.scrollLeft = sl;
    el.classList.remove("is-loading");
    searchPool = [...walls.flatMap((w) => w.sessions.flatMap((s) => s.papers.map(paperItem))), ...Object.values(beyond).flat()];
    $("#galRoomSummary").textContent = roomSummary(fl);
    if (searchInput.value) runSearch();
    frames.forEach((f, i) => { f.el = strip.querySelector(`.gal-hung[data-f="${i}"]`); });
    refreshSaves(strip);
    bays = [...strip.querySelectorAll(".gal-bay")].map((node) => ({ el: node, key: node.dataset.key, left: 0 }));
    // Map: one dot per theme wall, then a single dot for "beyond papers".
    // Map: one dot per wall, in the wall's type colour (all the paper walls share the Full Papers colour).
    const dots = walls.map((w) => ({ key: `theme:${w.theme}`, color: PAPER_COLOR, label: `Full papers: ${w.theme}` }));
    bays.filter((b) => b.key.startsWith("cat:")).forEach((b) => { const c = catByKey[b.key.slice(4)]; dots.push({ key: b.key, color: c.color, label: c.label }); });
    mapEl.innerHTML = dots.map((d) => `<button type="button" class="gal-map-dot" data-walk="${esc(d.key)}" style="--cat:${d.color}" aria-label="Walk to ${esc(d.label)}"><span></span></button>`).join("");
    requestAnimationFrame(() => {
      measureRoom();
      if (pendingOpts) {
        const opts = pendingOpts;
        pendingOpts = null;
        arrive(opts);
      }
    });
  }

  /** What the hallway holds, spoken first (guideline 8: the overview, then details on demand). */
  function roomSummary(fl) {
    const sessions = walls.reduce((n, w) => n + w.sessions.length, 0);
    const papers = walls.reduce((n, w) => n + w.paperCount, 0);
    const talks = frames.reduce((n, f) => n + (f.kind === "session" ? f.ids.length : 0), 0);
    const others = cats.filter((c) => beyond[c.key] && (walls.length ? c.key !== "papers" : true))
      .map((c) => `${c.label} ${fl.isFuture ? "about " : ""}${fmt(Number(fl.counts[c.key]) || beyond[c.key].length)}`);
    const parts = [floorName(fl) + "."];
    if (walls.length) parts.push(`${plural(walls.length, "wall")} of full papers, by theme: ${plural(sessions, "session")}, ${plural(papers, "paper")}${talks ? `, ${plural(talks, "talk video")}` : ""}.`);
    if (others.length) parts.push(`Then one wall each for ${others.join(", ")}.`);
    parts.push("Each frame is a session or a work: press it to see its papers. Move between walls by heading, or with the wall buttons at the bottom. The last button on the floor lists every work.");
    return parts.join(" ");
  }

  function sizeRoom() {
    const H = track.clientHeight || el.clientHeight || 600;
    const W = track.clientWidth || el.clientWidth || 390;
    const ceiling = Math.round(H * 0.09);
    // #289: on phones the wall runs lower (the floor starts at 86%), so the frames hang bigger.
    const narrow = W < 600;
    const floorTop = Math.round(H * (narrow ? 0.86 : 0.7));
    // The wall's label sits 46px above the frames; the city frieze runs from the ceiling down about 30px, so the
    // frames start low enough that the label clears it (#289).
    const top = ceiling + 30 + 46;
    const avail = floorTop - 20 - top;
    // Frames fill the wall between the labels and the skirting. On tall phone screens the width limits
    // them, so the hanging line sits a little above the wall's middle, as in a real gallery.
    const hang = Math.max(120, Math.min(avail, W * (narrow ? 1.2 : 0.85)));
    const wallTop = top + Math.max(0, avail - hang) * 0.42;
    el.style.setProperty("--ceiling", `${ceiling}px`);
    el.style.setProperty("--floor-top", `${floorTop}px`);
    el.style.setProperty("--wall-top", `${wallTop}px`);
    el.style.setProperty("--hang", `${hang}px`);
    requestAnimationFrame(measureRoom);
    // #289: a rotate or resize can change the bar from one row to two: the phone caption card follows it.
    requestAnimationFrame(() => el.style.setProperty("--gal-bar-h", `${$(".gal > .gal-bar")?.offsetHeight || 96}px`));
  }
  function measureRoom() {
    bays.forEach((b) => { b.left = b.el.offsetLeft; });
    frames.forEach((f) => {
      if (!f.el) return;
      const bay = f.el.closest(".gal-bay");
      f.cx = (bay ? bay.offsetLeft : 0) + f.el.offsetLeft + f.el.offsetWidth / 2;
    });
    syncWalk();
  }

  let walkRaf = 0;
  function syncWalk() {
    walkRaf = 0;
    const sl = track.scrollLeft;
    const vw = track.clientWidth;
    const center = sl + vw / 2;
    floorPlane.style.backgroundPositionX = `${-sl}px`;
    wallpaper.style.backgroundPositionX = `${-sl}px`;
    let best = null;
    let bestD = Infinity;
    frames.forEach((f) => {
      const d = Math.abs(f.cx - center);
      if (d < bestD) { bestD = d; best = f; }
      // Thumbnails load as you walk up to a frame (a screen and a half either side), not for the whole floor.
      if (f.el && Math.abs(f.cx - center) < vw * 1.5) {
        f.el.querySelectorAll("img[data-src]").forEach((img) => { img.src = img.dataset.src; img.removeAttribute("data-src"); });
      }
    });
    if (best && bestD > vw * 0.32) best = null;
    if (best !== nearFrame) {
      if (nearFrame && nearFrame.el) nearFrame.el.classList.remove("is-near");
      nearFrame = best;
      if (best && best.el) {
        best.el.classList.add("is-near");
        const { title, sub, color, n = "" } = best.kind === "session"
          ? { title: best.session.name, n: plural(best.session.papers.length, "paper"), sub: "", color: PAPER_COLOR } // #289: just "Agent Design (7 papers)"
          : { title: best.item.title, sub: `${best.item.kind}${best.item.authors ? ` · ${best.item.authors}` : ""}`, color: best.item.color };
        const fi = frames.indexOf(best);
        guide.innerHTML = `<button type="button" class="gal-guide-card" data-f="${fi}">
          <span class="gal-dot" style="--cat:${color}" aria-hidden="true"></span>
          <span class="gal-guide-text"><span class="gal-guide-title">${esc(title)}</span>${n ? ` <span class="gal-guide-n">(${esc(n)})</span>` : ""}${sub ? `<span class="gal-guide-sub"><span class="gal-sr">. </span>${esc(sub)}</span>` : ""}</span>
        </button>${saves && !(best.item && best.item.predicted) ? `<button type="button" class="gal-save in-guide" data-save="frame" data-f="${fi}" aria-pressed="false" aria-label="${esc(`Save ${best.kind === "session" ? "session" : "paper"}: ${title}`)}">${ICON_SAVE}</button>` : ""}`;
        refreshSaves(guide);
        guide.classList.add("on");
        el.style.setProperty("--gal-bar-h", `${$(".gal > .gal-bar")?.offsetHeight || 96}px`); // #289: the card sits just above the bar
      } else {
        guide.classList.remove("on");
      }
    }
    let active = null;
    bays.forEach((b) => { if (b.left - vw * 0.5 <= sl) active = b; });
    const activeKey = active ? active.key : "";
    mapEl.querySelectorAll(".gal-map-dot").forEach((d) => {
      const on = d.dataset.walk === activeKey;
      if (on && d.getAttribute("aria-current") !== "true" && mapEl.scrollWidth > mapEl.clientWidth) {
        // keep the current wall's dot in view when the map scrolls (phones)
        mapEl.scrollLeft = d.offsetLeft - (mapEl.clientWidth - d.offsetWidth) / 2;
      }
      d.setAttribute("aria-current", String(on));
    });
  }
  listen(track, "scroll", () => { if (!walkRaf) walkRaf = requestAnimationFrame(syncWalk); }, { passive: true });

  // Mouse: vertical wheel walks sideways; drag to walk.
  listen(track, "wheel", (e) => {
    if (e.ctrlKey) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      track.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });
  let walkDrag = null;
  let suppressClick = false;
  listen(track, "pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    walkDrag = { x: e.clientX, sl: track.scrollLeft, moved: false, id: e.pointerId };
  });
  listen(track, "pointermove", (e) => {
    if (!walkDrag || e.pointerId !== walkDrag.id) return;
    const dx = e.clientX - walkDrag.x;
    if (!walkDrag.moved && Math.abs(dx) > 5) {
      walkDrag.moved = true;
      track.setPointerCapture(e.pointerId);
      track.classList.add("is-dragging");
    }
    if (walkDrag.moved) track.scrollLeft = walkDrag.sl - dx;
  });
  const endWalkDrag = () => {
    if (walkDrag && walkDrag.moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
    }
    walkDrag = null;
    track.classList.remove("is-dragging");
  };
  listen(track, "pointerup", endWalkDrag);
  listen(track, "pointercancel", endWalkDrag);

  function scrollToX(x, instant) {
    track.scrollTo({ left: Math.max(0, x), behavior: instant || reducedMotion ? "auto" : "smooth" });
  }
  function walkTo(key, { instant = false } = {}) {
    const b = bays.find((x) => x.key === key) || (key === "cat:papers" ? bays.find((x) => x.key.startsWith("theme:")) : null);
    if (b) scrollToX(b.left - Math.min(64, track.clientWidth * 0.08), instant);
  }

  function activateFrame(f) {
    if (!f) return;
    if (f.kind === "session") openSessionBoard(f.session);
    else openViewer(f.item, f.el && f.el.querySelector(".gal-frame"), f.list, { play: true });
  }
  listen(strip, "click", (e) => {
    if (suppressClick) { e.preventDefault(); return; }
    const sv = e.target.closest(".gal-save");
    if (sv) { toggleSave(sv); return; }
    const hung = e.target.closest(".gal-hung");
    if (hung) { activateFrame(frames[Number(hung.dataset.f)]); return; }
    const all = e.target.closest("[data-board]");
    if (all) { openWallBoard(all.dataset.board); return; }
    if (e.target.closest(".gal-floor-board")) openFloorBoard();
  });
  listen(guide, "click", (e) => {
    const sv = e.target.closest(".gal-save");
    if (sv) { toggleSave(sv); return; }
    const b = e.target.closest(".gal-guide-card");
    if (b) activateFrame(frames[Number(b.dataset.f)]);
  });
  listen(mapEl, "click", (e) => {
    const d = e.target.closest("[data-walk]");
    if (d) walkTo(d.dataset.walk);
  });
  // #289: Board and List open the floor straight in that view, laid out once (a big floor is not built twice).
  listen($(".gal-open-floor-board"), "click", () => { saveListPref(false); openFloorBoard({ asList: false }); });
  listen($(".gal-open-floor-list"), "click", () => {
    saveListPref(true);
    openFloorBoard({ asList: true });
    requestAnimationFrame(() => ($(".gal-li-h") || $(".gal-board-list"))?.focus({ preventScroll: true }));
  });
  listen($(".gal-stream-board"), "click", () => openStreamBoard(false));
  listen($(".gal-stream-list"), "click", () => openStreamBoard(true));
  listen($(".gal-exit"), "click", () => close());

  // ---------------------------------------------------------------- board
  let layout = { items: [], notes: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  let view = { x: 0, y: 0, k: 1 };
  const pool = new Map();
  let cullRaf = 0;
  let pillTimer = 0;
  let boardToken = 0;
  let minZoom = 0.12;
  let fitMax = 1;
  const zoomAt = (v, cx, cy, f) => zoomAtRaw(v, cx, cy, f, minZoom, BOARD_MAX_ZOOM);
  const boardPads = () => ({ pad: 24, padTop: 84, padBottom: Math.min(110, viewport.clientHeight * 0.16) });
  const fitTarget = () => fitView(layout.bounds, viewport.clientWidth, viewport.clientHeight, { ...boardPads(), max: fitMax });
  let crispTimer = 0;
  // Promote the layer only while it moves; afterwards drop the hint so text re-rasterises sharp at the new zoom.
  function moving() {
    layer.style.willChange = "transform";
    clearTimeout(crispTimer);
    crispTimer = setTimeout(() => { layer.style.willChange = "auto"; }, 180);
  }

  function applyView({ showPill = false } = {}) {
    layer.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    layer.style.setProperty("--inv", String(1 / view.k));
    moving();
    layer.classList.toggle("is-detail", view.k >= 0.62);
    layer.classList.toggle("is-far", view.k < 0.3);
    if (showPill) {
      pill.textContent = zoomLabel(view.k);
      pill.classList.add("on");
      clearTimeout(pillTimer);
      pillTimer = setTimeout(() => pill.classList.remove("on"), 1100);
    }
    if (!cullRaf) cullRaf = requestAnimationFrame(cull);
  }
  function cardEl(it, i) {
    const b = document.createElement("div");
    b.className = `gal-card${it.predicted ? " is-predicted" : ""}${it.yt ? " has-video" : ""}${it.ck ? ` k-${it.ck}` : ""}${it.aw ? ` has-award aw-${it.aw}` : ""}`;
    b.dataset.i = String(i);
    b.style.cssText = `left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;--cat:${it.color}`;
    const label = `${it.aw ? `${AWARD_LABELS[it.aw]}. ` : ""}${it.kind}: ${it.title}${it.by ? ` ${it.by}` : ""}${it.ck && it.ck !== "other" ? `. Kind, a guess: ${KIND_LABEL[it.ck]}` : ""}${it.yt ? ". Plays its talk" : ""}`;
    // The mat: the talk picture with the full title under it, or the title alone as a plate. A card holds two
    // buttons side by side (open, save), since a button cannot sit inside another.
    b.innerHTML = `<button type="button" class="gal-card-open" aria-label="${esc(label)}"><span class="gal-card-body${it.yt ? "" : " is-plate"}">${it.yt ? `<span class="gal-card-media">${mediaHtml([it.yt], it.title, { grid: false })}${PLAY}</span>` : ""}<span class="gal-card-title">${esc(it.title)}</span>${it.by ? ` <span class="gal-card-by">${esc(it.by)}</span>` : ""}</span></button>${awardMark(it.aw, " on-card")}${saves && !it.predicted ? `<button type="button" class="gal-save on-card" data-save="card" data-i="${i}" aria-pressed="false" aria-label="${esc(`Save paper: ${it.title}`)}">${ICON_SAVE}</button>` : ""}`;
    if (saves) setSaveState(b.querySelector(".gal-save"));
    // Low resolution first: the small 120 px thumbnail, swapped for the 320 px one once zoomed in to read.
    const img = it.yt && b.querySelector("img[data-src]");
    if (img) { img.dataset.src = thumbUrl(it.yt, ""); /* default.jpg, 120×90 */ img.dataset.hi = thumbUrl(it.yt); img.classList.add("is-lo"); }
    return b;
  }
  // Far out, a card is a bare colour tile (no buttons, picture or text): a whole floor of them is cheap to draw.
  // A tap on a tile zooms in there, and the full cards around it are built as they come into view.
  function liteEl(it, i) {
    const b = document.createElement("div");
    b.className = `gal-card is-lite${it.predicted ? " is-predicted" : ""}${it.yt ? " has-video" : ""}${it.ck ? ` k-${it.ck}` : ""}${it.aw ? ` has-award aw-${it.aw}` : ""}`;
    b.dataset.i = String(i);
    b.style.cssText = `left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;--cat:${it.color}`;
    return b;
  }
  // Progressive rendering (no freeze on big floors): each frame builds cards for at most CULL_BUDGET_MS, nearest
  // the middle of the screen first, and comes back next frame for the rest.
  const CULL_BUDGET_MS = 8;
  function cull() {
    cullRaf = 0;
    const vw = viewport.clientWidth, vh = viewport.clientHeight;
    const lite = view.k < THUMB_MIN_ZOOM;
    const vis = visibleIndices(layout.items, view, vw, vh, lite ? 80 : 240);
    const keep = new Set(vis);
    for (const [i, node] of pool) {
      if (!keep.has(i)) { node.remove(); pool.delete(i); }
    }
    const cx = (vw / 2 - view.x) / view.k, cy = (vh / 2 - view.y) / view.k;
    const dist = (i) => { const it = layout.items[i]; return Math.hypot(it.x + it.w / 2 - cx, it.y + it.h / 2 - cy); };
    const todo = vis.filter((i) => { const n = pool.get(i); return !n || n.classList.contains("is-lite") !== lite; });
    if (todo.length > 1) todo.sort((a, b) => dist(a) - dist(b));
    const t0 = performance.now();
    const frag = document.createDocumentFragment();
    let k = 0;
    for (; k < todo.length; k++) {
      // Tiles are cheap: a whole floor fits in one frame. Full cards stop at the time budget.
      if (!lite && k % 8 === 0 && performance.now() - t0 > CULL_BUDGET_MS) break;
      const i = todo[k];
      const node = lite ? liteEl(layout.items[i], i) : cardEl(layout.items[i], i);
      const old = pool.get(i);
      pool.set(i, node);
      if (old) old.replaceWith(node);
      else frag.appendChild(node);
    }
    layer.appendChild(frag);
    if (k < todo.length && !cullRaf) cullRaf = requestAnimationFrame(cull);
    if (lite) return;
    // Pictures: only for cards on screen (no margin), small ones first, sharp ones once the titles are readable.
    const detail = view.k >= 0.62;
    const onScreen = visibleIndices(layout.items, view, vw, vh, 0);
    onScreen.forEach((i) => {
      const img = pool.get(i)?.querySelector("img");
      if (!img) return;
      if (img.dataset.src) { img.src = img.dataset.src; img.removeAttribute("data-src"); }
      if (detail && img.dataset.hi) {
        const hi = img.dataset.hi;
        img.removeAttribute("data-hi");
        const pre = new Image();
        pre.referrerPolicy = "no-referrer";
        pre.onload = () => { img.src = hi; img.classList.remove("is-lo"); };
        pre.src = hi;
      }
    });
  }
  // The board as a list (guideline 6): the same works, in the same groups, one after another, every one reachable
  // by swiping (the canvas only keeps the cards on screen). The choice is remembered.
  const LIST_PREF = "mochi.gallery.boardList";
  let boardGroups = [];
  let listItems = [];
  const saveListPref = (on) => { try { localStorage.setItem(LIST_PREF, on ? "1" : "0"); } catch (_) { /* private mode: not remembered */ } };
  const listPref = () => { try { return localStorage.getItem(LIST_PREF) === "1"; } catch (_) { return false; } };
  // #289: the list is drawn LIST_CHUNK works at a time; more are added as the reader scrolls near the end, so a
  // floor of 1,000+ works opens at once and stays smooth. Each group's heading carries its full count from the start.
  const LIST_CHUNK = 60;
  let listObserver = null;
  function renderBoardList() {
    listItems = [];
    const listEl = $(".gal-board-list");
    listObserver?.disconnect();
    listEl.innerHTML = "";
    const seq = [];
    boardGroups.forEach((g, gi) => g.items.forEach((it) => { seq.push({ g, gi, k: listItems.length }); listItems.push({ it, group: g }); }));
    const liHtml = (k) => {
      const it = listItems[k].it;
      const meta = [it.aw ? AWARD_LABELS[it.aw] : "", it.kind && it.kind !== "Paper" ? it.kind : "", it.yt || it.link ? "Talk video" : "", it.ck && it.ck !== "other" ? `${KIND_LABEL[it.ck]} (a guess)` : ""].filter(Boolean);
      return `<li class="gal-li${it.aw ? " has-award" : ""}${it.ck ? ` k-${it.ck}` : ""}" style="--cat:${it.color}">
          <button type="button" class="gal-li-open" data-li="${k}"><span class="gal-li-title">${esc(it.title)}</span>${it.authors ? `<span class="gal-li-by">${esc(it.authors)}</span>` : ""}${meta.length ? `<span class="gal-li-meta">${esc(meta.join(" · "))}</span>` : ""}</button>
          ${saves && !it.predicted ? `<button type="button" class="gal-save in-list" data-save="list" data-i="${k}" aria-pressed="false" aria-label="${esc(`Save paper: ${it.title}`)}">${ICON_SAVE}</button>` : ""}
        </li>`;
    };
    const sentinel = document.createElement("div");
    sentinel.className = "gal-li-more";
    sentinel.setAttribute("aria-hidden", "true");
    listEl.appendChild(sentinel);
    let pos = 0, curGi = -1, curUl = null;
    const scroller = () => (/(auto|scroll)/.test(getComputedStyle(listEl).overflowY) ? listEl : null);
    const near = () => {
      const root = scroller();
      const bottom = root ? root.getBoundingClientRect().bottom : window.innerHeight;
      return sentinel.getBoundingClientRect().top < bottom + 800;
    };
    const more = () => {
      const end = Math.min(seq.length, pos + LIST_CHUNK);
      let buf = "";
      const flush = () => { if (curUl && buf) curUl.insertAdjacentHTML("beforeend", buf); buf = ""; };
      for (; pos < end; pos++) {
        const { g, gi, k } = seq[pos];
        if (gi !== curGi) {
          flush();
          curGi = gi;
          sentinel.insertAdjacentHTML("beforebegin", `<section class="gal-li-group" aria-labelledby="galLiG${gi}">
      <h3 class="gal-li-h" id="galLiG${gi}"${gi === 0 ? ' tabindex="-1"' : ""}><span class="gal-dot" style="--cat:${g.color}" aria-hidden="true"></span>${esc(g.label)} <span class="gal-li-n">${plural(g.items.length, "work")}</span></h3>
      <ul class="gal-li-list"></ul></section>`);
          curUl = sentinel.previousElementSibling.querySelector(".gal-li-list");
        }
        buf += liHtml(k);
      }
      flush();
      refreshSaves(listEl);
      if (pos >= seq.length) { listObserver?.disconnect(); sentinel.remove(); return; }
      // Still short of the screen (a filter can hide most rows): add another chunk next frame.
      requestAnimationFrame(() => { if (sentinel.isConnected && !listEl.hidden && near()) more(); });
    };
    more();
    if (pos < seq.length && "IntersectionObserver" in window) {
      listObserver = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root: scroller(), rootMargin: "0px 0px 800px 0px" });
      listObserver.observe(sentinel);
    } else if (pos < seq.length) {
      while (pos < seq.length) more(); // no observer: draw the rest
    }
    board.dataset.only = layer.dataset.only || "";
  }
  /** #289: the view switcher shows which of Board and List is on. */
  function syncListBtn(on) {
    $(".gal-board-btn").setAttribute("aria-pressed", String(!on));
    $(".gal-list-btn").setAttribute("aria-pressed", String(on));
  }
  function setListMode(on, { focus = false } = {}) {
    board.classList.toggle("is-list", on);
    syncListBtn(on);
    $(".gal-board-list").hidden = !on;
    viewport.hidden = on;
    if (on) renderBoardList();
    else if (boardUnsized && boardGroups.length) renderBoard(boardGroups, { stack: boardStack }); // #289: it was laid out at size 0
    else if (!cullRaf) cullRaf = requestAnimationFrame(cull);
    saveListPref(on);
    if (focus) requestAnimationFrame(() => (on ? $(".gal-li-h") || $(".gal-board-list") : viewport)?.focus({ preventScroll: true }));
  }
  listen($(".gal-walk-btn"), "click", () => {
    closeBoard();
    if (streamOpen) closeNetwork({ focus: true });
  });
  listen($(".gal-board-btn"), "click", () => { if (board.classList.contains("is-list")) setListMode(false, { focus: true }); });
  listen($(".gal-list-btn"), "click", () => { if (!board.classList.contains("is-list")) setListMode(true, { focus: true }); });
  listen($(".gal-board-list"), "click", (e) => {
    const sv = e.target.closest(".gal-save");
    if (sv) { toggleSave(sv); return; }
    const b = e.target.closest(".gal-li-open");
    const row = b && listItems[Number(b.dataset.li)];
    if (row) openViewer(row.it, null, row.group.items, { play: true });
  });
  const zoomBy = (f) => { stopInertia(); tweenView(zoomAt(view, viewport.clientWidth / 2, viewport.clientHeight / 2, f), 220); };
  listen($(".gal-zoom-in"), "click", () => zoomBy(1.35));
  listen($(".gal-zoom-out"), "click", () => zoomBy(1 / 1.35));

  let boardStack = false;
  let boardUnsized = false; // laid out while the canvas was hidden behind the list: redo it when shown
  function renderBoard(groups, { fit = true, stack = false } = {}) {
    boardGroups = groups;
    boardStack = stack;
    boardUnsized = viewport.hidden || !viewport.clientWidth;
    for (const node of pool.values()) node.remove();
    pool.clear();
    const pads = boardPads();
    layout = boardLayout(groups, { stack, aspect: viewport.clientWidth / Math.max(1, viewport.clientHeight - pads.padTop - pads.padBottom) });
    layer.querySelectorAll(".gal-note").forEach((n) => n.remove());
    layer.insertAdjacentHTML("afterbegin", layout.notes
      .map((nt) => `<div class="gal-note" style="left:${nt.x}px;top:${nt.y}px;--cat:${nt.color};--ly:${nt.anchorY - nt.y}px" aria-hidden="true">
        <span class="gal-note-bubble"><span class="gal-dot"></span><span class="gal-note-label">${esc(nt.label)}</span>${nt.count != null ? `<span class="gal-note-n">${fmt(nt.count)}</span>` : ""}</span>
      </div>`).join(""));
    const n = layout.items.length;
    board.dataset.total = String(n);
    if (board.classList.contains("is-list")) renderBoardList();
    const v = layout.items.filter((it) => it.yt).length;
    $(".gal-board-count").textContent = `${plural(n, "work")}${v ? ` · ${plural(v, "talk")}` : ""}`;
    const awarded = layout.items.filter((it) => it.aw).length;
    const awardsBtn = $(".gal-awards-btn");
    awardsBtn.hidden = !awarded;
    $(".gal-awards-n").textContent = fmt(awarded);
    awardsBtn.setAttribute("aria-label", `Show only the ${plural(awarded, "award paper")}`);
    renderKey();
    setOnly(el.dataset.only || ""); // #289: a filter chosen in the hallway carries onto its boards
    const colors = [...new Set(groups.map((g) => g.color))].slice(0, 4);
    $(".gal-stack").innerHTML = colors.map((c) => `<span style="--cat:${c}"></span>`).join("");
    // Small boards (one session) open large enough to read; big boards open as an overview.
    fitMax = n <= 12 ? 1.6 : 1;
    minZoom = minZoomFor(fitTarget().k);
    if (!fit) { applyView(); return; }
    const target = fitTarget();
    if (reducedMotion) {
      view = target;
      applyView();
    } else {
      view = zoomAt(target, viewport.clientWidth / 2, viewport.clientHeight / 2, 0.85);
      applyView();
      tweenView(target, 520);
    }
  }

  // ---------------------------------------------------------------- key and filters
  const keyEl = $("#galKey"); // by id: the hallway has a .gal-key too
  const keyBtn = $(".gal-key-btn");
  /** "" shows every card; "awards" or a kind key dims the rest. */
  function setOnly(what) {
    layer.dataset.only = what;
    board.dataset.only = what;
    el.dataset.only = what; // #289: the hallway dims the frames without any such paper; the same choice on its board
    roomKeyEl.querySelectorAll("[data-only]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.only === what)));
    $(".gal-awards-btn").setAttribute("aria-pressed", String(what === "awards"));
    keyEl.querySelectorAll("[data-only]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.only === what)));
  }
  function renderKey(target = keyEl, its = layout.items) {
    const nAw = (k) => its.filter((it) => it.aw === k).length;
    const kinds = CONTRIBUTION_KINDS.map((k) => ({ ...k, n: its.filter((it) => it.ck === k.key).length })).filter((k) => k.n);
    const rows = [
      ...["best", "hm"].filter(nAw).map((k) => `<button type="button" class="gal-key-row" data-only="awards" aria-pressed="false">${awardMark(k)}<span>${esc(AWARD_LABELS[k])}</span><span class="gal-key-n">${fmt(nAw(k))}</span></button>`),
    ];
    target.innerHTML = `<h3 class="gal-key-h">Awards</h3>${rows.join("") || `<p class="gal-key-note">No award papers here.</p>`}
      ${kinds.length ? `<h3 class="gal-key-h">Kind of paper <span>(border pattern)</span></h3>
      ${kinds.map((k) => `<button type="button" class="gal-key-row" data-only="${k.key}" aria-pressed="false"><span class="gal-kind-swatch k-${k.key}" style="--cat:var(--ink-muted)" aria-hidden="true"></span><span>${esc(k.label)}</span><span class="gal-key-n">${fmt(k.n)}</span></button>`).join("")}
      <p class="gal-key-note">CHI does not label this. It is guessed from the wording of each paper’s title and abstract, and is right roughly two times in three. Tap a row to show only those papers.</p>` : ""}`;
  }
  function toggleKey(force) {
    const on = force ?? keyEl.hidden;
    keyEl.hidden = !on;
    keyBtn.setAttribute("aria-expanded", String(on));
  }
  listen(keyBtn, "click", () => toggleKey());
  // The hallway's key: the same rows, counted over the whole floor.
  const roomKeyEl = $(".gal-room-key");
  const roomKeyBtn = $(".gal-room-key-btn");
  function floorKeyItems() {
    const out = walls.flatMap((w) => w.sessions.flatMap((s) => s.papers.map((p) => ({ aw: awardKey(p.award), ck: contributionKind(p) }))));
    Object.values(beyond).forEach((items) => items.forEach((it) => { if (it.catKey !== "papers") out.push({ aw: it.aw, ck: "" }); }));
    return out;
  }
  function toggleRoomKey(force) {
    const on = force ?? roomKeyEl.hidden;
    if (on) {
      renderKey(roomKeyEl, floorKeyItems());
      roomKeyEl.querySelectorAll("[data-only]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.only === (el.dataset.only || ""))));
    }
    roomKeyEl.hidden = !on;
    roomKeyBtn.setAttribute("aria-expanded", String(on));
  }
  listen(roomKeyBtn, "click", () => toggleRoomKey());
  listen(roomKeyEl, "click", (e) => {
    const b = e.target.closest("[data-only]");
    if (b) setOnly((el.dataset.only || "") === b.dataset.only ? "" : b.dataset.only);
  });
  listen(keyEl, "click", (e) => {
    const b = e.target.closest("[data-only]");
    if (b) setOnly(layer.dataset.only === b.dataset.only ? "" : b.dataset.only);
  });
 listen($(".gal-save.in-top"), "click", (e) => toggleSave(e.currentTarget));
  listen($(".gal-awards-btn"), "click", () => setOnly(layer.dataset.only === "awards" ? "" : "awards"));

  let boardSession = null; // the session whose board is open (it can be saved from the top bar)
  function showBoard(title, { asList = listPref() } = {}) {
    $(".gal-board .gal-net-btn").hidden = !streamOpen;
    $(".gal-board-title").textContent = title;
    const bs = $(".gal-save.in-top");
    bs.hidden = !(saves && boardSession);
    if (!bs.hidden) setSaveState(bs);
    board.hidden = false;
    if (streamOpen) streamEl.inert = true;
    el.classList.add("board-open");
    syncAssistantHost();
    board.classList.remove("in");
    void board.offsetWidth;
    board.classList.add("in");
    board.classList.toggle("is-list", asList);
    syncListBtn(asList);
    $(".gal-board-list").hidden = !asList;
    viewport.hidden = asList;
    // Focus the board title, so its name is read first; the list or the canvas follows it.
    requestAnimationFrame(() => $(".gal-board-title").focus({ preventScroll: true }));
  }
  function closeBoard({ refocus = true } = {}) {
    if (board.hidden) return;
    boardToken++;
    stopInertia();
    toggleKey(false);
    boardSession = null;
    board.hidden = true;
    if (streamOpen) streamEl.inert = false;
    el.classList.remove("board-open");
    syncAssistantHost();
    for (const node of pool.values()) node.remove();
    pool.clear();
    if (refocus) (boardReturn && boardReturn.isConnected ? boardReturn : $(".gal-open-floor-board")).focus({ preventScroll: true });
    boardReturn = null;
  }
  let boardReturn = null;

  function groupBy(items, keyFn) {
    const m = new Map();
    items.forEach((it) => {
      const k = keyFn(it);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    });
    return [...m.entries()];
  }

  function openSessionBoard(session) {
    boardReturn = document.activeElement;
    boardSession = session;
    const color = PAPER_COLOR;
    showBoard(`${session.name} · ${yearName(data.floors[floorIdx])}`);
    boardToken++;
    renderBoard([{ label: session.name, color, items: session.papers.map(paperItem), count: session.papers.length }]);
  }
  function openWallBoard(key) {
    boardReturn = document.activeElement;
    boardSession = null;
    const fl = data.floors[floorIdx];
    boardToken++;
    if (key.startsWith("theme:")) {
      const wall = walls.find((w) => `theme:${w.theme}` === key);
      if (!wall) return;
      showBoard(`${wall.theme} · ${yearName(fl)}`);
      renderBoard(wall.sessions.map((s) => ({ label: s.name, color: PAPER_COLOR, items: s.papers.map(paperItem), count: s.papers.length })));
      return;
    }
    const cat = catByKey[key.slice(4)];
    if (!cat) return;
    showBoard(`${cat.label} · ${yearName(fl)}`);
    const items = beyond[cat.key] || sampleItems(fl, cat);
    renderBoard(groupBy(items, (it) => it.kind || cat.label).map(([label, its]) => ({ label, color: cat.color, items: its, count: its.length })));
  }
  function openFloorBoard({ asList } = {}) {
    boardReturn = document.activeElement;
    boardSession = null;
    const fl = data.floors[floorIdx];
    showBoard(`Every work · ${yearName(fl)}`, asList === undefined ? {} : { asList });
    boardToken++;
    const groups = walls.map((w) => ({ label: w.theme, color: PAPER_COLOR, items: w.sessions.flatMap((s) => s.papers.map(paperItem)), count: w.paperCount }));
    Object.entries(beyond).forEach(([key, items]) => {
      const cat = catByKey[key];
      if (items.length) groups.push({ label: cat.label, color: cat.color, items, count: items.length });
    });
    renderBoard(groups);
  }

  /** A board of any list of works (search results, one author), one island per session or kind. */
  function openListBoard(title, items) {
    boardReturn = document.activeElement;
    boardSession = null;
    showBoard(`${title} · ${yearName(data.floors[floorIdx])}`);
    boardToken++;
    renderBoard(groupBy(items, (it) => it.session || it.kind || "Works").map(([label, its]) => ({ label, color: its[0].color, items: its, count: its.length })));
  }

  // ---------------------------------------------------------------- search
  const searchBox = $(".gal-search");
  const searchInput = $(".gal-search-input");
  const searchPanel = $(".gal-search-panel");
  const searchStatus = $("#galSearchStatus");
  const topRoom = $(".gal-top-room");
  const SEARCH_ROWS = { authors: 4, sessions: 3, works: 8 };
  let searchTimer = 0;
  let results = null;

  function resetSearch(fl) {
    clearTimeout(searchTimer);
    searchInput.value = "";
    searchInput.placeholder = `Search ${yearName(fl)}: papers, keywords, authors`;
    searchInput.setAttribute("aria-label", `Search the works of ${yearName(fl)} by title, keyword or author`);
    results = null;
    hideSearchPanel();
    topRoom.classList.remove("is-searching");
  }
  function hideSearchPanel() {
    searchPanel.hidden = true;
  }
  function showSearchPanel(html) {
    searchPanel.innerHTML = html;
    searchPanel.hidden = false;
    searchPanel.scrollTop = 0;
  }
  const queryWords = () => searchInput.value.trim().split(/\s+/).filter((w) => w.length > 1 || searchInput.value.trim().length === 1);
  /** Escaped text with the query words <mark>ed where they start a word. */
  function highlight(text, words) {
    const t = String(text || "");
    const spans = [];
    words.forEach((w) => {
      const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "giu");
      let m;
      while ((m = re.exec(t))) { spans.push([m.index + m[1].length, m.index + m[0].length]); if (!m[0].length) re.lastIndex++; }
    });
    if (!spans.length) return esc(t);
    spans.sort((a, b) => a[0] - b[0]);
    let out = "";
    let at = 0;
    for (const [a, b] of spans) {
      if (b <= at) continue;
      const from = Math.max(a, at);
      out += `${esc(t.slice(at, from))}<mark>${esc(t.slice(from, b))}</mark>`;
      at = b;
    }
    return out + esc(t.slice(at));
  }
  /** For a work found only through its abstract: the few words around the first hit. */
  function snippet(it, words) {
    const abs = String(it.abstract || "");
    const lower = abs.toLowerCase();
    let at = -1;
    for (const w of words) { const i = lower.indexOf(w.toLowerCase()); if (i >= 0 && (at < 0 || i < at)) at = i; }
    if (at < 0) return "";
    const from = Math.max(0, abs.lastIndexOf(" ", Math.max(0, at - 50)));
    const to = Math.min(abs.length, at + 90);
    return `${from > 0 ? "…" : ""}${highlight(abs.slice(from, to).trim(), words)}${to < abs.length ? "…" : ""}`;
  }
  const initials = (name) => String(name).split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

  function runSearch() {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (q.length < 2) {
      results = null;
      hideSearchPanel();
      searchStatus.textContent = "";
      return;
    }
    if (!searchPool.length && el.classList.contains("is-loading")) {
      results = null;
      showSearchPanel(`<p class="gal-s-empty">Hanging the sessions… results in a moment.</p>`);
      return;
    }
    results = searchWorks(searchPool, q);
    const words = queryWords();
    const { works, authors, sessions } = results;
    searchStatus.textContent = works.length ? `${plural(works.length, "work")} found` : "Nothing found";
    if (!works.length) {
      showSearchPanel(`<p class="gal-s-empty">Nothing on this floor matches “${esc(q)}”.</p>`);
      return;
    }
    const fieldsHit = (it) => {
      const hay = `${it.title} ${it.authors}`.toLowerCase();
      return words.every((w) => hay.includes(w.toLowerCase()));
    };
    let html = `<button type="button" class="gal-s-all" data-s="all"><span>${plural(works.length, "match", "matches")} on ${esc(yearName(data.floors[floorIdx]))}</span><span class="gal-s-all-go">See all on a board <span aria-hidden="true">→</span></span></button>`;
    if (authors.length) {
      html += `<h3 class="gal-s-h">Authors</h3>` + authors.slice(0, SEARCH_ROWS.authors).map((a, i) =>
        `<button type="button" class="gal-s-row" data-s="author" data-i="${i}"><span class="gal-s-avatar" aria-hidden="true">${esc(initials(a.name))}</span>
          <span class="gal-s-text"><span class="gal-s-title">${highlight(a.name, words)}</span></span><span class="gal-s-n">${plural(a.count, "work")}</span></button>`).join("");
    }
    if (sessions.length) {
      html += `<h3 class="gal-s-h">Sessions</h3>` + sessions.slice(0, SEARCH_ROWS.sessions).map((s, i) =>
        `<button type="button" class="gal-s-row" data-s="session" data-i="${i}" style="--cat:${s.color}"><span class="gal-s-swatch" aria-hidden="true"></span>
          <span class="gal-s-text"><span class="gal-s-title">${highlight(s.name, words)}</span></span><span class="gal-s-n">${plural(s.count, "work")}</span></button>`).join("");
    }
    html += `<h3 class="gal-s-h">Works</h3>` + works.slice(0, SEARCH_ROWS.works).map((it, i) => {
      const meta = [it.authors, it.session || it.kind].filter(Boolean).join(" · ");
      const snip = fieldsHit(it) ? "" : snippet(it, words);
      return `<button type="button" class="gal-s-row gal-s-work" data-s="work" data-i="${i}" style="--cat:${it.color}">
        <span class="gal-s-media${it.ck ? ` k-${it.ck}` : ""}">${awardMark(it.aw, " on-row")}${it.yt ? mediaHtml([it.yt], it.title, { grid: false, lazyAttr: "src" }) : ""}</span>
        <span class="gal-s-text"><span class="gal-s-title">${highlight(it.title, words)}</span>
          <span class="gal-s-meta">${highlight(meta, words)}</span>${snip ? `<span class="gal-s-snip">${snip}</span>` : ""}</span></button>`;
    }).join("");
    if (works.length > SEARCH_ROWS.works) html += `<button type="button" class="gal-s-more" data-s="all">See all ${fmt(works.length)} on a board →</button>`;
    showSearchPanel(html);
  }
  function openSearchResult(b) {
    if (!b || !results) return;
    const kind = b.dataset.s;
    const q = searchInput.value.trim();
    if (kind === "all") openListBoard(`“${q}”`, results.works);
    else if (kind === "author") {
      const a = results.authors[Number(b.dataset.i)];
      if (a) openListBoard(a.name, worksByAuthor(searchPool, a.name));
    } else if (kind === "session") {
      const s = results.sessions[Number(b.dataset.i)];
      if (s) openListBoard(s.name, searchPool.filter((it) => it.session === s.name));
    } else if (kind === "work") {
      const it = results.works[Number(b.dataset.i)];
      if (!it) return;
      const context = it.session ? searchPool.filter((x) => x.session === it.session) : results.works;
      openViewer(it, b.querySelector(".gal-s-media"), context, { play: true });
    }
  }
  function openSearchField() {
    topRoom.classList.add("is-searching");
    searchInput.focus();
  }
  function collapseSearch() {
    hideSearchPanel();
    if (!searchInput.value) topRoom.classList.remove("is-searching");
  }
  /** Escape inside the room: first the result list, then the typed text, then the field. Returns true if it did something. */
  function escapeSearch() {
    if (!searchPanel.hidden) { hideSearchPanel(); searchInput.focus(); return true; }
    if (document.activeElement === searchInput && searchInput.value) { searchInput.value = ""; runSearch(); return true; }
    if (topRoom.classList.contains("is-searching")) { topRoom.classList.remove("is-searching"); $(".gal-search-open").focus(); return true; }
    return false;
  }
  listen($(".gal-search-open"), "click", openSearchField);
  listen($(".gal-search-clear"), "click", () => {
    if (searchInput.value) { searchInput.value = ""; runSearch(); searchInput.focus(); }
    else { topRoom.classList.remove("is-searching"); $(".gal-search-open").focus(); }
  });
  listen(searchInput, "input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 120);
  });
  listen(searchInput, "focus", () => { if (searchInput.value.trim().length >= 2) runSearch(); });
  listen(searchInput, "keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runSearch();
      if (results && results.works.length) openListBoard(`“${searchInput.value.trim()}”`, results.works);
    } else if (e.key === "ArrowDown" && !searchPanel.hidden) {
      e.preventDefault();
      searchPanel.querySelector("button")?.focus();
    }
  });
  listen(searchPanel, "click", (e) => openSearchResult(e.target.closest("button[data-s]")));
  listen(searchPanel, "keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const btns = [...searchPanel.querySelectorAll("button")];
    const i = btns.indexOf(document.activeElement);
    const next = e.key === "ArrowDown" ? btns[Math.min(btns.length - 1, i + 1)] : i <= 0 ? searchInput : btns[i - 1];
    next.focus();
  });
  // A press anywhere else in the room folds the result list away (the text stays).
  listen(el, "pointerdown", (e) => {
    if (searchPanel.hidden || searchBox.contains(e.target) || searchPanel.contains(e.target)) return;
    collapseSearch();
  });

  // pan / pinch / wheel with a little momentum
  const pointers = new Map();
  let gesture = null;
  let inertia = 0;
  let tween = 0;
  let boardSuppressClick = false;
  function stopInertia() {
    cancelAnimationFrame(inertia);
    cancelAnimationFrame(tween);
    inertia = 0;
    tween = 0;
  }
  function tweenView(target, dur = 420) {
    stopInertia();
    const from = { ...view };
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
      applyView();
      tween = t < 1 ? requestAnimationFrame(step) : 0;
    };
    tween = requestAnimationFrame(step);
  }
  const local = (e) => {
    const r = viewport.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  listen(viewport, "pointerdown", (e) => {
    if (e.button && e.button !== 0) return;
    stopInertia();
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 1) {
      const p = local(e);
      gesture = { kind: "pan", sx: p.x, sy: p.y, vx: 0, vy: 0, lx: p.x, ly: p.y, lt: performance.now(), moved: false, v0: { ...view } };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      gesture = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...view }, moved: true };
      [...pointers.keys()].forEach((id) => { try { viewport.setPointerCapture(id); } catch { /* */ } });
    }
  });
  listen(viewport, "pointermove", (e) => {
    if (!pointers.has(e.pointerId) || !gesture) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (gesture.kind === "pan" && pointers.size === 1) {
      const dx = p.x - gesture.sx;
      const dy = p.y - gesture.sy;
      if (!gesture.moved && Math.hypot(dx, dy) > 5) {
        gesture.moved = true;
        try { viewport.setPointerCapture(e.pointerId); } catch { /* */ }
        viewport.classList.add("is-dragging");
      }
      if (!gesture.moved) return;
      const now = performance.now();
      const dt = Math.max(1, now - gesture.lt);
      gesture.vx = ((p.x - gesture.lx) / dt) * 16;
      gesture.vy = ((p.y - gesture.ly) / dt) * 16;
      gesture.lx = p.x;
      gesture.ly = p.y;
      gesture.lt = now;
      view = { ...view, x: gesture.v0.x + dx, y: gesture.v0.y + dy };
      applyView();
    } else if (gesture.kind === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = zoomAt(gesture.v0, gesture.m0.x, gesture.m0.y, d / gesture.d0);
      view = { x: z.x + (m.x - gesture.m0.x), y: z.y + (m.y - gesture.m0.y), k: z.k };
      applyView({ showPill: true });
    }
  });
  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    viewport.classList.remove("is-dragging");
    if (!gesture) return;
    if (gesture.moved) {
      boardSuppressClick = true;
      setTimeout(() => { boardSuppressClick = false; }, 0);
    }
    if (gesture.kind === "pan" && gesture.moved && !reducedMotion && performance.now() - gesture.lt < 80) {
      let vx = gesture.vx;
      let vy = gesture.vy;
      const glide = () => {
        vx *= 0.92;
        vy *= 0.92;
        view = { ...view, x: view.x + vx, y: view.y + vy };
        applyView();
        inertia = Math.hypot(vx, vy) > 0.3 ? requestAnimationFrame(glide) : 0;
      };
      inertia = requestAnimationFrame(glide);
    }
    if (pointers.size === 1 && gesture.kind === "pinch") {
      // one finger left after a pinch: continue as a pan from here
      const [p] = [...pointers.values()];
      gesture = { kind: "pan", sx: p.x, sy: p.y, vx: 0, vy: 0, lx: p.x, ly: p.y, lt: performance.now(), moved: true, v0: { ...view } };
    } else if (!pointers.size) {
      gesture = null;
    }
  };
  listen(viewport, "pointerup", endPointer);
  listen(viewport, "pointercancel", endPointer);
  listen(viewport, "wheel", (e) => {
    e.preventDefault();
    stopInertia();
    const p = local(e);
    if (e.ctrlKey || e.metaKey) {
      view = zoomAt(view, p.x, p.y, Math.exp(-e.deltaY * 0.01));
      applyView({ showPill: true });
    } else {
      view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY };
      applyView();
    }
  }, { passive: false });
  // Safari trackpad pinch
  let gScale = 1;
  listen(viewport, "gesturestart", (e) => { e.preventDefault(); gScale = 1; });
  listen(viewport, "gesturechange", (e) => {
    e.preventDefault();
    const p = local(e);
    view = zoomAt(view, p.x, p.y, e.scale / gScale);
    gScale = e.scale;
    applyView({ showPill: true });
  });
  listen(viewport, "keydown", (e) => {
    const cx = viewport.clientWidth / 2;
    const cy = viewport.clientHeight / 2;
    const onBoard = e.target === viewport;
    let zoomKey = false;
    let handled = true;
    if (e.key === "+" || e.key === "=") { tweenView(zoomAt(view, cx, cy, 1.35), 220); zoomKey = true; }
    else if (e.key === "-" || e.key === "_") { tweenView(zoomAt(view, cx, cy, 1 / 1.35), 220); zoomKey = true; }
    else if (e.key === "0") fitBoard();
    else if (onBoard && e.key === "ArrowLeft") tweenView({ ...view, x: view.x + 120 }, 180);
    else if (onBoard && e.key === "ArrowRight") tweenView({ ...view, x: view.x - 120 }, 180);
    else if (onBoard && e.key === "ArrowUp") tweenView({ ...view, y: view.y + 120 }, 180);
    else if (onBoard && e.key === "ArrowDown") tweenView({ ...view, y: view.y - 120 }, 180);
    else handled = false;
    if (handled) e.preventDefault();
    if (zoomKey) setTimeout(() => applyView({ showPill: true }), 230);
  });
  function fitBoard() {
    tweenView(fitTarget(), 460);
  }
  listen($(".gal-board-fit"), "click", fitBoard);
  listen($(".gal-board-back"), "click", () => closeBoard());
  listen(layer, "click", (e) => {
    if (boardSuppressClick) return;
    const sv = e.target.closest(".gal-save");
    if (sv) { toggleSave(sv); return; }
    const c = e.target.closest(".gal-card");
    if (!c) return;
    const it = layout.items[Number(c.dataset.i)];
    if (!it) return;
    if (c.classList.contains("is-lite")) {
      // Far out: a tap zooms in on that spot (to where pictures show); the cards around it are built as they appear.
      const r = viewport.getBoundingClientRect();
      stopInertia();
      tweenView(zoomAt(view, e.clientX - r.left, e.clientY - r.top, Math.max(1.2, 0.42 / view.k)), 320);
      return;
    }
    const context = it.session ? layout.items.filter((x) => x.session === it.session) : layout.items;
    openViewer(it, c.querySelector(".gal-card-media") || c.querySelector(".gal-card-body"), context, { play: true });
  });

  // ---------------------------------------------------------------- viewer
  let viewerReturn = null;
  const media = $(".gal-viewer-media");
  function playerHtml(item) {
    // Opening a paper is the press of play: the talk loads now, from YouTube's privacy-enhanced player.
    return `<iframe class="gal-player" src="https://www.youtube-nocookie.com/embed/${esc(item.yt)}?autoplay=1&rel=0&modestbranding=1"
      title="${esc(`Talk video: ${item.title}`)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  }
  function linkPlayerHtml(item, src) {
    return `<iframe class="gal-player" src="${esc(src)}" title="${esc(`Video: ${item.title}`)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  }
  function posterHtml(item) {
    return `<button type="button" class="gal-poster" aria-label="${esc(`Play talk video: ${item.title}`)}">
      <span class="gal-thumbs n1" data-title="${esc(item.title)}"><img src="${esc(thumbUrl(item.yt, "hq"))}" alt="" referrerpolicy="no-referrer"></span>${PLAY}</button>`;
  }
  function fillViewer(item, context, { play }) {
    const fl = (item.year && data.floors.find((f) => Number(f.year) === Number(item.year))) || data.floors[floorIdx];
    viewer.style.setProperty("--cat", item.color);
    const embed = !item.yt && embedUrl(item.link);
    media.innerHTML = item.yt
      ? (play ? playerHtml(item) : posterHtml(item))
      : embed
        ? (play ? linkPlayerHtml(item, embed) : `<button type="button" class="gal-poster" aria-label="${esc(`Play video: ${item.title}`)}">${titleCardHtml(item.title)}${PLAY}</button>`)
        : titleCardHtml(item.title);
    const poster = media.querySelector(".gal-poster");
    if (poster) poster.onclick = () => { media.innerHTML = item.yt ? playerHtml(item) : linkPlayerHtml(item, embed); };
    $(".gal-viewer-fig").classList.toggle("is-predicted", Boolean(item.predicted));
    const kicker = [item.kind, item.session, fl.isFuture ? `Predicted CHI ${fl.year}` : `CHI ${item.year || fl.year}`].filter(Boolean);
    $(".gal-viewer-kicker").innerHTML = `<span class="gal-dot" aria-hidden="true"></span>${kicker.map(esc).join(" · ")}`;
    $(".gal-viewer-fig .gal-frame").className = `gal-frame${item.ck ? ` k-${item.ck}` : ""}`;
    const tags = $(".gal-viewer-tags");
    tags.innerHTML = [
      item.aw ? `<span class="gal-tag is-${item.aw}">${awardMark(item.aw)}${esc(AWARD_LABELS[item.aw])}</span>` : "",
      item.ck ? `<span class="gal-tag"><span class="gal-kind-swatch k-${item.ck}" aria-hidden="true"></span>${esc(KIND_LABEL[item.ck])}<span class="gal-tag-note">guessed from the abstract</span></span>` : "",
    ].join("");
    tags.hidden = !tags.innerHTML;
    $(".gal-viewer-title").textContent = item.title;
    $(".gal-viewer-authors").textContent = item.authors || "";
    const abs = $(".gal-viewer-abs");
    abs.textContent = item.abstract || "";
    abs.hidden = !item.abstract;
    viewerItem = item;
    $(".gal-viewer-links").innerHTML = [
      saves && !item.predicted ? `<button type="button" class="gal-link gal-save in-viewer" data-save="viewer" aria-pressed="false">${ICON_SAVE}<span class="gal-save-text">Save paper</span></button>` : "",
      item.url ? `<a class="gal-link" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Paper ↗</a>` : "",
      item.yt ? `<a class="gal-link" href="https://www.youtube.com/watch?v=${esc(item.yt)}" target="_blank" rel="noopener noreferrer">Watch on YouTube ↗</a>` : "",
      !item.yt && item.link ? `<a class="gal-link" href="${esc(item.link)}" target="_blank" rel="noopener noreferrer">Watch video ↗</a>` : "",
    ].join("");
    const seen = new Set([normTitle(item.title)]);
    const rel = [];
    for (const x of context) {
      const k = normTitle(x.title);
      if (seen.has(k)) continue;
      seen.add(k);
      rel.push(x);
      if (rel.length >= 12) break;
    }
    setSaveState($(".gal-viewer-links .gal-save"));
    $(".gal-related").hidden = !rel.length;
    $(".gal-related-h").textContent = streamOpen
      ? `More from “${streamName}” in CHI ${item.year}`
      : item.session ? `Also in “${item.session}”` : `More ${String(item.kind || "works").toLowerCase()}`;
    $(".gal-related-grid").innerHTML = rel
      .map((r, i) => `<button type="button" class="gal-rel" data-r="${i}" style="--cat:${r.color}" aria-label="${esc(`${r.kind}: ${r.title}`)}">
        <span class="gal-rel-media">${mediaHtml(r.yt ? [r.yt] : [], r.title, { grid: false, lazyAttr: "src" })}${r.yt ? PLAY : ""}</span>
        ${r.yt ? `<span class="gal-rel-title">${esc(r.title)}</span>` : ""}${authorLine(r.authorList || r.authors, 70) ? `<span class="gal-rel-by">${esc(authorLine(r.authorList || r.authors, 70))}</span>` : ""}</button>`)
      .join("");
    $(".gal-related-grid").onclick = (e) => {
      const b = e.target.closest(".gal-rel");
      const r = b && rel[Number(b.dataset.r)];
      if (r) openViewer(r, b.querySelector(".gal-rel-media"), context, { replace: true, play: true });
    };
  }
  /** `play`: the user clicked this paper, which counts as pressing play. Arriving any other way shows its poster. */
  function openViewer(item, sourceEl, context = [], { replace = false, play = false } = {}) {
    if (!replace) viewerReturn = document.activeElement;
    fillViewer(item, context, { play });
    viewer.hidden = false;
    el.classList.add("viewer-open");
    syncAssistantHost();
    $(".gal-viewer-scroll").scrollTop = 0;
    viewer.classList.remove("in");
    void viewer.offsetWidth;
    viewer.classList.add("in");
    // FLIP: the frame glides from where it hung to the top of the viewer.
    const fig = $(".gal-viewer-fig .gal-frame");
    if (sourceEl && !reducedMotion) {
      const s = sourceEl.getBoundingClientRect();
      const d = fig.getBoundingClientRect();
      if (s.width && d.width) {
        fig.style.transition = "none";
        fig.style.transformOrigin = "0 0";
        fig.style.transform = `translate(${s.left - d.left}px, ${s.top - d.top}px) scale(${s.width / d.width}, ${s.height / d.height})`;
        void fig.offsetWidth;
        fig.style.transition = "";
        fig.style.transform = "";
      }
    }
    requestAnimationFrame(() => $(".gal-viewer-title").focus({ preventScroll: true }));
  }
  function closeViewer() {
    if (viewer.hidden) return;
    media.innerHTML = ""; // stops the video
    viewer.hidden = true;
    el.classList.remove("viewer-open");
    syncAssistantHost();
    if (viewerReturn && viewerReturn.isConnected) viewerReturn.focus({ preventScroll: true });
    viewerReturn = null;
  }
  listen($(".gal-viewer-close"), "click", closeViewer);
  listen($(".gal-viewer-links"), "click", (e) => { const sv = e.target.closest(".gal-save"); if (sv) toggleSave(sv); });

  // ---------------------------------------------------------------- saving
  let viewerItem = null;
  const toastEl = $(".gal-toast");
  let toastTimer = 0;
  function toast(html) {
    toastEl.innerHTML = html;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("on"), 3200);
  }
  /** What a save button stands for: { kind: "session"|"paper", session?, item?, name }. */
  function saveTarget(btn) {
    const k = btn && btn.dataset.save;
    if (k === "frame") {
      const f = frames[Number(btn.dataset.f)];
      if (!f) return null;
      return f.kind === "session" ? { kind: "session", session: f.session, name: f.session.name } : { kind: "paper", item: f.item, name: f.item.title };
    }
    if (k === "card") { const it = layout.items[Number(btn.dataset.i)]; return it ? { kind: "paper", item: it, name: it.title } : null; }
    if (k === "board-session") return boardSession ? { kind: "session", session: boardSession, name: boardSession.name } : null;
    if (k === "list") { const r = listItems[Number(btn.dataset.i)]; return r ? { kind: "paper", item: r.it, name: r.it.title } : null; }
    if (k === "stream") { const it = streamItems[Number(btn.dataset.i)]; return it ? { kind: "paper", item: it, name: it.title } : null; }
    if (k === "viewer") return viewerItem ? { kind: "paper", item: viewerItem, name: viewerItem.title } : null;
    return null;
  }
  const year = () => data.floors[floorIdx] && data.floors[floorIdx].year;
  function isSaved(t) {
    try { return t.kind === "session" ? saves.isSessionSaved(t.session, year()) : saves.isPaperSaved(t.item); } catch (_) { return false; }
  }
  function setSaveState(btn) {
    if (!btn || !saves) return;
    const t = saveTarget(btn);
    if (!t) return;
    const on = isSaved(t);
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", `${on ? "Saved" : "Save"} ${t.kind}: ${t.name}${on ? ". Press to remove" : ""}`);
    const text = btn.querySelector(".gal-save-text");
    if (text) text.textContent = on ? "Saved" : t.kind === "session" ? "Save session" : "Save paper";
  }
  function refreshSaves(scope = el) {
    if (!saves) return;
    scope.querySelectorAll(".gal-save[data-save]").forEach(setSaveState);
  }
  function toggleSave(btn) {
    const t = saveTarget(btn);
    if (!t || !saves) return;
    const now = t.kind === "session" ? saves.toggleSession(t.session, year()) : saves.togglePaper(t.item);
    refreshSaves();
    const where = t.kind === "session" && saves.inProgramme(t.session, year()) ? "My schedule" : "My schedule → Papers to read";
    toast(now
      ? `Saved ${t.kind === "session" ? "the session" : "the paper"} to ${esc(where)}. <a href="#/schedule/mine">Open</a>`
      : `Removed from your saved list.`);
  }
  if (saves && saves.on) listeners.push(saves.on(() => { if (open || streamOpen) refreshSaves(); }));

  // ---------------------------------------------------------------- stream (bottom to top)
  const streamEl = $(".gal-stream");
  const streamScroll = $(".gal-stream-scroll");
  const streamRail = $(".gal-stream-rail");
  let streamOpen = false;
  let streamName = "";
  let streamItems = [];
  const network = $(".gal-network");
  const networkButton = $(".gal-stream .gal-net-btn");
  const networkInput = $(".gal-net-search");
  const networkMap = $(".gal-net-map");
  const networkDetails = $(".gal-net-details");
  let networkIndex;
  let streamNetworkIndex;
  let networkInstitutions;

  let networkTourScroll;
  let mountStreamTour = null;
  let networkEdges = [];
  let networkWorks = [];
  let networkPeople = [];
  let networkZoom = 1;
  let wheelSpin = 0;
  let wheelDrag = null;
  let wheelCoast = 0;
  // After a spin or a move, the click the browser may send for that same gesture is ignored. A time, not a flag:
  // when no click comes, the next real tap (on a name) must still work.
  let wheelSuppressClickUntil = 0;
  const suppressWheelClick = () => { wheelSuppressClickUntil = performance.now() + 350; };

  // Yun 2026-12-04: star an author in Networks and they join Saved authors in Connections (the shared saved list).
  function starButtonHtml(name) {
    if (!saves?.toggleAuthor) return "";
    const on = Boolean(saves.isAuthorSaved?.(name));
    return `<button type="button" class="gal-net-star" data-net-star="${esc(name)}" aria-pressed="${on}" aria-label="Star ${esc(name)} to meet at CHI">${ICON_STAR}</button>`;
  }
  function syncStars() {
    for (const b of network.querySelectorAll("[data-net-star]")) {
      const name = b.dataset.netStar;
      if (!name) continue;
      const on = Boolean(saves?.isAuthorSaved?.(name));
      b.setAttribute("aria-pressed", String(on));
      if (b.classList.contains("gal-net-star-center")) {
        b.title = on ? `Starred ${name}` : `Star ${name}`;
        b.setAttribute("aria-label", `Star ${name} to meet at CHI`);
      }
    }
  }
  let starNoteTimer = 0;
  function toggleStar(btn) {
    const name = btn?.dataset.netStar;
    if (!name || !saves?.toggleAuthor) return false;
    const saved = saves.toggleAuthor(name);
    syncStars();
    const note = $(".gal-net-saved");
    note.innerHTML = saved
      ? `Starred ${esc(name)}. Find them in <a href="#/connections">Connections</a>, under Saved authors.`
      : `Removed ${esc(name)} from Saved authors.`;
    clearTimeout(starNoteTimer);
    starNoteTimer = setTimeout(() => { note.textContent = ""; }, 7000);
    return true;
  }
  if (saves?.on) saves.on(() => { if (!network.hidden) syncStars(); });

  function closeNetwork({ focus = false } = {}) {
    if (network.hidden) return;
    network.hidden = true;
    streamScroll.hidden = streamRail.hidden = $(".gal-stream-search").hidden = false;
    streamEl.classList.remove("is-network");
    el.setAttribute("aria-label", `${streamName}: papers year by year`);
    networkButton.setAttribute("aria-pressed", "false");
    $(".gal-stream .gal-walk-here").setAttribute("aria-pressed", "true");
    if (mountStreamTour) {
      mountStreamTour();
      mountStreamTour = null;
    }
    streamScroll.scrollTop = networkTourScroll ?? streamScroll.scrollHeight;
    syncRail();
    if (focus) $(".gal-stream .gal-walk-here").focus();
  }

  function drawNetwork(center) {
    const { people, edges } = center ? streamNetwork(networkIndex, center)
      : { people: [...streamNetworkIndex.people.values()].sort((a, b) => a.name.localeCompare(b.name)), edges: [] };
    networkEdges = edges;
    networkPeople = people;
    networkDetails.hidden = true;
    networkDetails.replaceChildren();
    networkWorks = [];
    const author = networkIndex.people.get(center);
    const overview = `Showing ${people.length} of ${streamNetworkIndex.people.size} authors of papers in this trace. Choose a name to see their full CHI coauthor network.`;
    const focused = author && `${author.name} · ${plural(edges.length, "co-author")} across the full CHI dataset (2023–2026). Choose a line for shared papers, or a name to center their network.`;
    $(".gal-net-status").textContent = people.length
      ? focused || overview
      : "No co-authorships found in this stream.";
    networkMap.classList.toggle("is-focused", Boolean(author));
    $(".gal-net-reset").hidden = !author;
    $(".gal-net-zoom").hidden = !author;
    const centerStar = $(".gal-net-star-center");
    centerStar.hidden = !author || !saves?.toggleAuthor;
    centerStar.dataset.netStar = author ? author.name : "";
    syncStars();
    networkZoom = 1;
    $('[data-net-zoom="out"]').disabled = true;
    $('[data-net-zoom="in"]').disabled = false;

    if (!author) {
      networkMap.innerHTML = `<ul class="gal-net-people">${people.map(({ name, id }, i) => {
        const org = networkInstitutions?.get(id) || unknownInstitution;
        return `<li><button type="button" data-person="${i}" style="--institution:${org.color}"><span class="gal-net-person-label">${esc(name)}<small>${esc(org.label)}</small></span><span aria-hidden="true">→</span></button>${starButtonHtml(name)}</li>`;
      }).join("")}</ul><p class="gal-net-map-note">Institution labels use the latest single-institution CHI papers available for each name.</p>`;
      return;
    }
    const others = people.filter((p) => p.id !== center).sort((a, b) => a.name.localeCompare(b.name));
    const count = Math.max(others.length, 1);
    const hubR = Math.max(54, Math.min(84, 26 + author.name.length * 3.8));
    const ringR = Math.max(hubR + 108, count * 3.15);
    const personIndex = new Map(people.map((p, i) => [p.id, i]));
    const edgeIndex = new Map(edges.map((e, i) => [e.a === center ? e.b : e.a, i]));
    const spokes = others.map((person) => {
      const i = personIndex.get(person.id);
      const edge = edgeIndex.get(person.id);
      const deg = ((-90 + (360 * others.indexOf(person)) / count) % 360 + 360) % 360;
      const org = networkInstitutions?.get(person.id) || unknownInstitution;
      const label = person.name.length > 32 ? `${person.name.slice(0, 31)}…` : person.name;
      const left = deg > 90 && deg < 270;
      const textX = ringR + 14;
      return { i, edge, deg, org, person, label, left, textX };
    });
    const reach = ringR + 22 + Math.max(72, ...spokes.map((s) => Math.min(s.label.length, 32) * 7.2));
    const side = Math.ceil(reach * 2);
    const spokeSvg = spokes.map((s) => `<g data-edge="${s.edge}" transform="rotate(${s.deg})" style="--institution:${s.org.color}" role="button" tabindex="0" aria-pressed="false" aria-label="${esc(author.name)} and ${esc(s.person.name)}"><title>${esc(author.name)} and ${esc(s.person.name)}</title><line class="gal-net-spoke" x1="${hubR + 8}" y1="0" x2="${ringR - 8}" y2="0"/><line class="gal-net-spoke-hit" x1="${hubR + 8}" y1="0" x2="${ringR - 2}" y2="0"/></g>`).join("");
    const nameSvg = spokes.map((s) => `<g data-person="${s.i}" data-deg="${s.deg}" transform="rotate(${s.deg}) translate(${s.textX} 0)" style="--institution:${s.org.color}" role="button" tabindex="0" aria-label="Explore ${esc(s.person.name)}, ${esc(s.org.label)}"><title>${esc(s.person.name)} · ${esc(s.org.label)}</title><circle class="gal-net-dot" cx="-14" cy="0" r="3.4"/><text class="gal-net-name" x="0" y="0" dy="0.35em" text-anchor="${s.left ? "end" : "start"}"${s.left ? ' transform="rotate(180)"' : ""}>${esc(s.label)}</text></g>`).join("");
    const centerI = personIndex.get(center);
    stopWheel();
    networkMap.innerHTML = `<p class="gal-net-spin-hint"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7a9 9 0 0 0-15-2L2 8m0-5v5h5M4 17a9 9 0 0 0 15 2l3-3m0 5v-5h-5"/></svg><span>Drag to spin<small>Drag the centre to move</small></span></p><svg class="gal-net-wheel" viewBox="${-reach} ${-reach} ${side} ${side}" aria-label="${esc(author.name)} at the center of their full CHI coauthor network. Drag to turn the wheel; drag the center or use the up and down arrow keys to move it.">
      <circle class="gal-net-disc" r="${ringR + 6}"/>
      <g class="gal-net-rotor">
        <circle class="gal-net-ring" r="${ringR}"/>
        ${spokeSvg}
        ${nameSvg}
      </g>
      <g data-person="${centerI}" class="is-center" role="button" tabindex="0" aria-label="${esc(author.name)}, the center of this network"><circle class="gal-net-hub" r="${hubR}"/><text class="gal-net-hub-name" text-anchor="middle" dy="0.35em">${esc(author.name)}</text></g>
    </svg><p class="gal-net-map-note">All direct coauthors in the bundled CHI 2023–2026 papers, including those outside this trace. A name’s color is their institution. Drag the wheel to turn it, drag its centre to move it up or down, or choose a line for the papers they share.</p>`;
    networkMap.scrollLeft = 0;
    setWheelSpin(0);
  }

  function stopWheel() {
    if (wheelCoast) cancelAnimationFrame(wheelCoast);
    wheelCoast = 0;
    wheelDrag = null;
  }
  function pointerAngle(event, svg) {
    const box = svg.getBoundingClientRect();
    return Math.atan2(event.clientY - (box.top + box.height / 2), event.clientX - (box.left + box.width / 2)) * 180 / Math.PI;
  }
  function setWheelSpin(deg) {
    wheelSpin = deg;
    const rotor = networkMap.querySelector(".gal-net-rotor");
    if (!rotor) return;
    rotor.setAttribute("transform", `rotate(${deg})`);
    for (const node of rotor.querySelectorAll("[data-deg]")) {
      const visual = ((Number(node.dataset.deg) + deg) % 360 + 360) % 360;
      const left = visual > 90 && visual < 270;
      const text = node.querySelector(".gal-net-name");
      if (!text) continue;
      text.setAttribute("text-anchor", left ? "end" : "start");
      if (left) text.setAttribute("transform", "rotate(180)");
      else text.removeAttribute("transform");
    }
  }
  function coastWheel(velocity) {
    let speed = velocity;
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(32, now - last);
      last = now;
      setWheelSpin(wheelSpin + speed * dt);
      speed *= Math.pow(0.9, dt / 16);
      if (Math.abs(speed) < 0.012) { wheelCoast = 0; return; }
      wheelCoast = requestAnimationFrame(step);
    };
    wheelCoast = requestAnimationFrame(step);
  }

  function openNetwork({ focus = true } = {}) {
    if (networkButton.disabled) return;
    closeBoard({ refocus: false });
    if (!streamNetworkIndex) streamNetworkIndex = indexStreamAuthors(streamItems);
    if (!networkIndex) networkIndex = streamNetworkIndex;
    networkInput.value = "";
    if (network.hidden) networkTourScroll = streamScroll.scrollTop;
    network.hidden = false;
    streamScroll.hidden = streamRail.hidden = $(".gal-stream-search").hidden = true;
    streamEl.classList.add("is-network");
    el.setAttribute("aria-label", `${streamName}: co-authorship network`);
    networkButton.setAttribute("aria-pressed", "true");
    $(".gal-stream .gal-walk-here").setAttribute("aria-pressed", "false");
    drawNetwork();
    if (focus) networkButton.focus();
  }

  function hideNameSuggestions() {
    const list = $("#galNetSuggest");
    if (!list) return;
    list.hidden = true;
    list.replaceChildren();
    networkInput?.setAttribute("aria-expanded", "false");
  }
  function nameMatchesQuery(person, query) {
    return person.name.toLowerCase().split(/[^a-z0-9]+/).some((word) => word.startsWith(query));
  }
  function showNameSuggestions(people) {
    const list = $("#galNetSuggest");
    if (!people.length) { hideNameSuggestions(); return; }
    list.innerHTML = people.map((p) => `<li role="presentation"><button type="button" role="option" data-suggest="${esc(p.id)}">${esc(p.name)}</button></li>`).join("");
    list.hidden = false;
    networkInput.setAttribute("aria-expanded", "true");
  }
  function focusNetworkAuthor(id, { fromGraph = false } = {}) {
    const person = networkIndex.people.get(id);
    if (!person) return;
    networkInput.value = person.name;
    hideNameSuggestions();
    drawNetwork(person.id);
    if (fromGraph) networkMap.querySelector(".is-center")?.focus({ preventScroll: true });
    else networkInput.focus();
  }

  listen(networkInput, "input", () => {
    if (!networkIndex) return;
    const query = networkInput.value.trim().toLowerCase();
    if (!query) { hideNameSuggestions(); return; }
    const matches = [];
    for (const person of networkIndex.people.values()) {
      if (nameMatchesQuery(person, query)) matches.push(person);
    }
    matches.sort((a, b) => (a.name.toLowerCase().startsWith(query) ? 0 : 1) - (b.name.toLowerCase().startsWith(query) ? 0 : 1) || a.name.localeCompare(b.name));
    showNameSuggestions(matches.slice(0, 8));
    if (networkIndex.people.has(query)) { hideNameSuggestions(); drawNetwork(query); }
  });
  listen($("#galNetSuggest"), "mousedown", (e) => {
    const btn = e.target.closest("[data-suggest]");
    if (!btn) return;
    e.preventDefault();
    focusNetworkAuthor(btn.getAttribute("data-suggest"));
  });
  listen(networkInput, "keydown", (e) => {
    if (e.key !== "Escape") return;
    hideNameSuggestions();
  });
  listen(networkInput, "blur", () => { setTimeout(hideNameSuggestions, 0); });
  listen($(".gal-net-zoom"), "click", (event) => {
    const action = event.target.closest("[data-net-zoom]")?.dataset.netZoom;
    const svg = networkMap.querySelector(":scope > svg");
    if (!action || !svg) return;
    networkZoom = action === "fit" ? 1 : Math.max(1, Math.min(4, networkZoom + (action === "in" ? .5 : -.5)));
    svg.style.width = networkZoom === 1 ? "" : `${networkZoom * 100}%`;
    svg.style.maxHeight = networkZoom === 1 ? "" : "none";
    $('[data-net-zoom="out"]').disabled = networkZoom === 1;
    $('[data-net-zoom="in"]').disabled = networkZoom === 4;
  });
  listen($(".gal-net-reset"), "click", () => openNetwork());
  listen(networkButton, "click", () => { if (network.hidden) openNetwork(); });
  listen($(".gal-board .gal-net-btn"), "click", () => openNetwork());
  listen($(".gal-stream .gal-walk-here"), "click", () => closeNetwork());
  function activateNetworkTarget(target) {
    const person = target.closest("[data-person]");
    if (person) {
      focusNetworkAuthor(networkPeople[Number(person.dataset.person)].id, { fromGraph: true });
      return;
    }
    const line = target.closest("[data-edge]");
    if (!line) return;
    stopWheel();
    networkMap.querySelector('[data-edge][aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
    line.setAttribute("aria-pressed", "true");
    const edge = networkEdges[Number(line.dataset.edge)];
    showSharedWorks(edge);
  }
  function closeSharedWorks() {
    networkMap.querySelector(".gal-net-card")?.remove();
    networkMap.querySelector('[data-edge][aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
    networkWorks = [];
  }
  function showSharedWorks(edge) {
    const works = sharedStreamWorks(networkIndex, edge)
      .slice()
      .sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0) || String(a.title || "").localeCompare(String(b.title || "")));
    networkWorks = works;
    const shown = works.slice(0, 4);
    const rest = works.length - shown.length;
    const a = networkIndex.people.get(edge.a).name;
    const b = networkIndex.people.get(edge.b).name;
    const rows = shown.map((work, i) => `<li><button type="button" class="gal-net-work" data-work="${i}"><span>${esc(work.title)}</span>${work.year ? `<small>CHI ${esc(work.year)}</small>` : ""}</button></li>`).join("");
    networkMap.querySelector(".gal-net-card")?.remove();
    networkMap.insertAdjacentHTML("beforeend", `<div class="gal-net-card" role="dialog" aria-label="Papers by ${esc(a)} and ${esc(b)}">
      <header><p><strong>${esc(a)}</strong> and <strong>${esc(b)}</strong></p><button type="button" class="gal-net-card-close" aria-label="Close shared papers">×</button></header>
      <p class="gal-net-card-count">${works.length ? `${plural(works.length, "shared paper")} in CHI 2023–2026` : "No shared paper in this set."}</p>
      ${rows ? `<ul>${rows}</ul>` : ""}
      ${rest ? `<p class="gal-net-card-more">${rest} more ${rest === 1 ? "paper" : "papers"}</p>` : ""}
    </div>`);
    (networkMap.querySelector(".gal-net-work") || networkMap.querySelector(".gal-net-card-close"))?.focus();
  }
  // Move the wheel up or down: drag its centre circle (the rest of the wheel turns it). Scrolls the Networks panel.
  let hubDrag = null;
  let wheelTapTarget = null;
  listen(networkMap, "pointerdown", (e) => {
    const svg = e.target.closest?.(".gal-net-wheel");
    if (!svg || (e.button != null && e.button !== 0)) return;
    if (e.target.closest(".is-center")) {
      stopWheel();
      hubDrag = { id: e.pointerId, y: e.clientY, top: network.scrollTop, moved: false, svg };
      svg.setPointerCapture?.(e.pointerId);
      svg.classList.add("is-moving");
      return;
    }
    stopWheel();
    const angle = pointerAngle(e, svg);
    wheelDrag = { id: e.pointerId, angle, moved: false, at: performance.now(), vel: 0, svg, target: e.target };
    svg.setPointerCapture?.(e.pointerId);
    svg.classList.add("is-spinning");
  });
  listen(networkMap, "pointermove", (e) => {
    if (hubDrag && e.pointerId === hubDrag.id) {
      const dy = e.clientY - hubDrag.y;
      if (Math.abs(dy) > 4) hubDrag.moved = true;
      network.scrollTop = hubDrag.top - dy;
      return;
    }
    if (!wheelDrag || e.pointerId !== wheelDrag.id) return;
    const angle = pointerAngle(e, wheelDrag.svg);
    let delta = angle - wheelDrag.angle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    if (Math.abs(delta) > 0.6) wheelDrag.moved = true;
    const now = performance.now();
    wheelDrag.vel = delta / Math.max(8, now - wheelDrag.at);
    wheelDrag.at = now;
    wheelDrag.angle = angle;
    setWheelSpin(wheelSpin + delta);
  });
  const endWheelDrag = (e) => {
    if (hubDrag && (!e || e.pointerId === hubDrag.id)) {
      hubDrag.svg.classList.remove("is-moving");
      if (hubDrag.moved) suppressWheelClick();
      hubDrag = null;
      return;
    }
    if (!wheelDrag || (e && e.pointerId !== wheelDrag.id)) return;
    const drag = wheelDrag;
    wheelDrag = null;
    drag.svg.classList.remove("is-spinning");
    // A press that did not turn the wheel is a tap. The pointer was captured by the wheel, so the click that follows
    // names the wheel, not the name or line pressed: remember what was pressed.
    if (!drag.moved) { wheelTapTarget = drag.target; return; }
    suppressWheelClick();
    if (!reducedMotion && Math.abs(drag.vel) > 0.02) coastWheel(drag.vel);
  };
  listen(networkMap, "pointerup", endWheelDrag);
  listen(networkMap, "pointercancel", endWheelDrag);
  listen($(".gal-net-star-center"), "click", (e) => toggleStar(e.currentTarget));
  listen(networkMap, "click", (e) => {
    if (toggleStar(e.target.closest(".gal-net-star"))) return;
    if (performance.now() < wheelSuppressClickUntil) { wheelSuppressClickUntil = 0; return; }
    const workBtn = e.target.closest(".gal-net-work");
    if (workBtn) {
      const item = networkWorks[Number(workBtn.dataset.work)];
      if (item) openViewer(item, workBtn, networkWorks);
      return;
    }
    if (e.target.closest(".gal-net-card-close")) { closeSharedWorks(); return; }
    const pressed = wheelTapTarget;
    wheelTapTarget = null;
    activateNetworkTarget(e.target.closest("[data-person], [data-edge]") || !pressed?.isConnected ? e.target : pressed);
  });
  listen(networkMap, "keydown", (e) => {
    const wheel = networkMap.querySelector(".gal-net-wheel");
    if (e.key === "Escape" && networkMap.querySelector(".gal-net-card")) { e.preventDefault(); closeSharedWorks(); return; }
    if (wheel && (e.key === "ArrowLeft" || e.key === "ArrowRight") && e.target.closest(".gal-net-map, .gal-net-wheel") && !e.target.closest(".gal-net-card")) {
      e.preventDefault();
      stopWheel();
      const count = Math.max(1, wheel.querySelectorAll("[data-deg]").length);
      setWheelSpin(wheelSpin + (e.key === "ArrowRight" ? 1 : -1) * (360 / count));
      return;
    }
    if (wheel && (e.key === "ArrowUp" || e.key === "ArrowDown") && e.target.closest(".gal-net-wheel")) {
      e.preventDefault();
      network.scrollBy({ top: e.key === "ArrowDown" ? 80 : -80, behavior: reducedMotion ? "auto" : "smooth" });
      return;
    }
    if (!["Enter", " "].includes(e.key) || !e.target.closest("svg [role=button]")) return;
    e.preventDefault();
    activateNetworkTarget(e.target);
  });
  listen(networkDetails, "click", (e) => {
    if (e.target.closest(".gal-net-paper")) openViewer(networkWorks[0], null, networkWorks);
  });
  let streamBands = []; // newest first, as the walk draws them
  // #289: the stream's papers on a board (or a list), one group per CHI year, oldest first.
  function openStreamBoard(asList) {
    // #289: newest year on top, CHI 2023 at the bottom, stacked like the floors.
    const bands = streamBands.filter((b) => b.items.length);
    if (!bands.length) return;
    boardReturn = document.activeElement;
    boardSession = null;
    showBoard(`${streamName} · by year`);
    boardToken++;
    const color = getComputedStyle(streamEl).getPropertyValue("--cat").trim() || PAPER_COLOR;
    renderBoard(bands.map((b) => {
      const fl = data.floors[b.fi];
      return { label: `CHI ${fl.year}${fl.city ? ` ${fl.city}` : ""}`, color, items: b.items, count: b.items.length };
    }), { stack: true });
    if (board.classList.contains("is-list") !== asList) setListMode(asList, { focus: true });
  }
  let streamReturn = null;
  let streamToken = 0;
  let onStreamExit = () => {};

  const asAuthorList = (a) => (Array.isArray(a) ? a : String(a || "").split(/\s*,\s*/).filter(Boolean));
  function streamFrameHtml(it, i) {
    const pic = it.yt
      ? `<span class="gal-sw-pic"><span class="gal-thumbs n1" data-title="${esc(it.title)}"><img src="${esc(thumbUrl(it.yt))}" loading="lazy" alt="" referrerpolicy="no-referrer" decoding="async" draggable="false"></span>${PLAY}</span>`
      : "";
    const extra = [it.aw ? AWARD_LABELS[it.aw] : "", it.yt || it.link ? "Plays its talk" : ""].filter(Boolean).join(". ");
    return `<li class="gal-sw-item${it.aw ? " has-award" : ""}${it.ck ? ` k-${it.ck}` : ""}" style="--cat:${it.color}" data-li="${i}">
      <button type="button" class="gal-sw-frame${it.yt ? "" : " is-plate"}" data-sw="${i}">${pic}<span class="gal-sw-title">${esc(it.title)}</span>${it.authors ? `<span class="gal-sw-by"><span class="gal-sr">. </span>${esc(it.authors)}</span>` : ""}${extra ? `<span class="gal-sr">. ${esc(extra)}</span>` : ""}</button>${awardMark(it.aw, " on-card")}${saves ? `<button type="button" class="gal-save on-card" data-save="stream" data-i="${i}" aria-pressed="false" aria-label="${esc(`Save paper: ${it.title}`)}">${ICON_SAVE}</button>` : ""}
    </li>`;
  }
  /** The staircase in the first year's room: from its floor up through the ceiling, to the next CHI. */
  function stairsHtml(up) {
    const fl = data.floors[up.fi];
    return `<button type="button" class="gal-sw-stairs" data-go-up="${up.fi}">
      <span class="gal-stairs-flight" aria-hidden="true"></span>
      <span class="gal-stairs-foot" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="gal-stairs-sign"><b>Upstairs <span aria-hidden="true">↑</span></b><span>CHI ${esc(String(fl.year))}</span><span>${esc(fl.city || "")}</span></span>
    </button>`;
  }
  function streamBandHtml(band, name, up = null) {
    const fl = data.floors[band.fi];
    const city = citySlug(fl);
    const n = band.items.length;
    const head = `<header class="gal-sw-head"><h2 class="gal-sw-year" id="galSw${band.fi}">CHI ${fl.year} <span>${esc(fl.city || "")}</span></h2>
      <p class="gal-sw-n" data-n="${n}">${n ? `${fmt(n)} paper${n === 1 ? "" : "s"} in “${esc(name)}”` : `No papers in “${esc(name)}” this year.`}</p></header>`;
    return `<section class="gal-sw${CITY_LOOKS[city] ? ` city-${city}` : ""}${n ? "" : " is-empty"}${up ? " has-stairs" : ""}" data-fi="${band.fi}" aria-labelledby="galSw${band.fi}">
      <div class="gal-wallpaper" aria-hidden="true"></div>${up ? stairsHtml(up) : ""}${head}
      ${n ? `<ul class="gal-sw-grid">${band.items.map((it) => streamFrameHtml(it, it._i)).join("")}</ul>` : ""}
      <div class="gal-floor" aria-hidden="true"><div class="gal-floor-plane"></div></div>
    </section>`;
  }
  function syncRail() {
    const mid = streamScroll.getBoundingClientRect().top + streamScroll.clientHeight / 2;
    let cur = null;
    streamScroll.querySelectorAll(".gal-sw").forEach((sec) => {
      const r = sec.getBoundingClientRect();
      if (r.top <= mid && r.bottom > mid) cur = sec.dataset.fi;
    });
    streamRail.querySelectorAll("[data-go]").forEach((b) => {
      const on = b.dataset.go === cur;
      b.classList.toggle("is-here", on);
      if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    });
  }
  let railRaf = 0;
  listen(streamScroll, "scroll", () => { cancelAnimationFrame(railRaf); railRaf = requestAnimationFrame(syncRail); }, { passive: true });
  function goToBand(fi) {
    const sec = streamScroll.querySelector(`.gal-sw[data-fi="${fi}"]`);
    if (!sec) return;
    // Land with the year's heading near the top, so its first papers are in view.
    streamScroll.scrollTo({ top: sec.offsetTop - 64, behavior: reducedMotion ? "auto" : "smooth" });
    sec.querySelector(".gal-sw-year").setAttribute("tabindex", "-1");
    sec.querySelector(".gal-sw-year").focus({ preventScroll: true });
  }
  listen(streamRail, "click", (e) => {
    const b = e.target.closest("[data-go]");
    if (b) goToBand(b.dataset.go);
  });
  listen(streamScroll, "click", (e) => {
    const up = e.target.closest("[data-go-up]");
    if (up) { goToBand(up.dataset.goUp); return; }
    const sv = e.target.closest(".gal-save");
    if (sv) { toggleSave(sv); return; }
    const b = e.target.closest(".gal-sw-frame");
    const it = b && streamItems[Number(b.dataset.sw)];
    if (!it) return;
    openViewer(it, b.querySelector(".gal-sw-pic") || b, streamItems.filter((x) => x.year === it.year), { play: true });
  });
  listen($(".gal-stream-back"), "click", () => closeStream());

  // Search inside the stream: the frames that do not match step aside, each year says how many match.
  const streamInput = $(".gal-stream-input");
  let streamSearchTimer = 0;
  function filterStream() {
    const q = streamInput.value.trim();
    const res = q.length >= 2 ? searchWorks(streamItems, q) : null;
    const hit = res ? new Set(res.works) : null;
    streamScroll.querySelectorAll(".gal-sw-item").forEach((li) => { li.hidden = Boolean(hit) && !hit.has(streamItems[Number(li.dataset.li)]); });
    let years = 0;
    streamScroll.querySelectorAll(".gal-sw").forEach((sec) => {
      const all = sec.querySelectorAll(".gal-sw-item").length;
      const shown = sec.querySelectorAll(".gal-sw-item:not([hidden])").length;
      const n = sec.querySelector(".gal-sw-n");
      sec.classList.toggle("is-filtered-empty", Boolean(hit) && !shown);
      if (hit) { n.textContent = shown ? `${fmt(shown)} of ${fmt(all)} match “${q}”` : `None of ${fmt(all)} match “${q}”`; if (shown) years++; }
      else n.textContent = all ? `${fmt(all)} paper${all === 1 ? "" : "s"} in “${streamName}”` : `No papers in “${streamName}” this year.`;
      const rail = streamRail.querySelector(`[data-go="${sec.dataset.fi}"] span`);
      if (rail) rail.textContent = fmt(hit ? shown : all);
    });
    const status = $("#galStreamStatus");
    status.textContent = !hit ? (q ? "" : "Showing every paper in the stream.") : hit.size ? `${plural(hit.size, "paper")} match “${q}”, in ${plural(years, "year")}.` : `No papers match “${q}”.`;
    // Back to the ground floor, so the climb starts at the first year with a match.
    streamScroll.scrollTop = streamScroll.scrollHeight;
    syncRail();
  }
  listen(streamInput, "input", () => { clearTimeout(streamSearchTimer); streamSearchTimer = setTimeout(filterStream, 160); });
  listen(streamInput, "keydown", (e) => {
    if (e.key === "Escape" && streamInput.value) { e.preventDefault(); e.stopPropagation(); streamInput.value = ""; filterStream(); }
    if (e.key === "Enter") { clearTimeout(streamSearchTimer); filterStream(); }
  });
  listen($(".gal-stream-clear"), "click", () => { streamInput.value = ""; filterStream(); streamInput.focus(); });

  /**
   * Open a stream. `stream`: { name, color?, floors: [{ fi, papers }] } with each year's papers in the stream
   * (corpus-like objects: title, authors, url, award, session, theme, year, id, abstract?). Papers without an
   * abstract are filled in from the corpus. `onClose(returnFocus)` runs on the way out.
   */
  function openStream(stream, { onClose = () => {} } = {}) {
    if (open) return;
    const token = ++streamToken;
    networkButton.disabled = true;
    streamNetworkIndex = null;
    mountStreamTour = null;
    hideNameSuggestions();
    streamReturn = document.activeElement;
    onStreamExit = onClose;
    streamOpen = true;
    floorIdx = Math.max(0, ...((stream.floors || []).map((b) => b.fi)));
    el.hidden = false;
    el.classList.add("stream-mode");
    el.classList.remove("out");
    streamEl.hidden = false;
    setSiblingsInert(true);
    void el.offsetWidth;
    el.classList.add("in");
    streamName = stream.name || "this stream";
    // #289: the stream's count sits beside its name (filled in once the bands are built).
    $(".gal-stream-title").innerHTML = `${esc(stream.name || "Stream")} <span class="gal-stream-n"></span>`;
    el.setAttribute("aria-label", `${stream.name || "Stream"}: papers year by year`);
    streamInput.value = "";
    streamInput.placeholder = `Search “${streamName}”: papers, keywords, authors`;
    streamInput.setAttribute("aria-label", `Search the papers in ${streamName} by title, keyword or author`);
    $("#galStreamStatus").textContent = "";
    $("#galStreamSummary").textContent = "";
    streamEl.style.setProperty("--cat", stream.color || PAPER_COLOR);
    streamScroll.innerHTML = `<p class="gal-sw-loading">Hanging the stream…</p>`;
    streamRail.innerHTML = "";
    requestAnimationFrame(() => $(".gal-stream-back").focus({ preventScroll: true }));
    Promise.all([loadVideos(), Promise.resolve(loadPapers ? loadPapers() : []).catch(() => [])]).then(([, corpus]) => {
      if (token !== streamToken || !streamOpen) return;
      if (!networkInstitutions) networkInstitutions = recordedInstitutions(corpus || []);
      networkIndex = corpus?.length ? indexStreamAuthors(corpus.map(paperItem)) : null;
      const byId = new Map();
      const byTitle = new Map();
      for (const p of corpus || []) { if (p.id != null) byId.set(String(p.id), p); byTitle.set(normTitle(p.title), p); }
      streamItems = [];
      // Real years only, oldest first in time; drawn top-down newest first, so the climb starts at the bottom.
      const bands = (stream.floors || [])
        .filter((b) => data.floors[b.fi] && !data.floors[b.fi].isFuture)
        .sort((a, b) => b.fi - a.fi)
        .map((b) => {
          const seen = new Set();
          const items = [];
          for (const p of b.papers || []) {
            const k = normTitle(p.title);
            if (!k || seen.has(k)) continue;
            seen.add(k);
            const full = (p.id != null && byId.get(String(p.id))) || byTitle.get(k) || {};
            const authors = Array.isArray(p.authors) && p.authors.length ? p.authors : full.authors || p.authors;
            const merged = {
              ...full, ...p,
              abstract: p.abstract || full.abstract || "",
              authors: asAuthorList(authors),
              year: Number(p.year || full.year || data.floors[b.fi].year),
            };
            const it = paperItem(merged);
            // A topic is papers by year, nothing else: no sessions here (not in labels, the viewer or related).
            it.session = "";
            it.theme = "";
            it._i = streamItems.length;
            streamItems.push(it);
            items.push(it);
          }
          return { fi: b.fi, items };
        });
      streamBands = bands;
      networkButton.disabled = false;
      const total = streamItems.length;
      const first = bands[bands.length - 1];
      const last = bands[0];
      $(".gal-stream-n").textContent = first
        ? `${fmt(total)} paper${total === 1 ? "" : "s"} from CHI ${data.floors[first.fi].year}${first === last ? "" : ` to ${data.floors[last.fi].year}`}`
        : "";
      $("#galStreamSummary").textContent = total
        ? `${stream.name || "This stream"}: ${plural(total, "paper")}. ${bands.slice().reverse().map((b) => `CHI ${data.floors[b.fi].year} ${data.floors[b.fi].city || ""}, ${fmt(b.items.length)}`).join("; ")}. You start at CHI ${data.floors[first.fi].year}; scroll up, or use the stairs or the year buttons, to go forward in time. Each year is a heading.`
        : "This stream has no papers yet.";
      mountStreamTour = () => {
        streamScroll.innerHTML = `<div class="gal-sw-cap" aria-hidden="true">${last ? `The top: CHI ${data.floors[last.fi].year}. Next comes CHI ${Number(data.floors[last.fi].year) + 1}.` : ""}</div>
          ${bands.map((b, i) => streamBandHtml(b, stream.name || "this stream", i === bands.length - 1 && i > 0 ? bands[i - 1] : null)).join("")}
          <div class="gal-sw-ground">${first ? "" : "This stream has no papers yet."}</div>`;
        streamRail.innerHTML = bands.map((b) => {
          const fl = data.floors[b.fi];
          return `<button type="button" class="gal-rail-yr" data-go="${b.fi}"><b>’${String(fl.year).slice(-2)}</b> <span>${fmt(b.items.length)}</span><span class="gal-sr"> papers, CHI ${fl.year} ${esc(fl.city || "")}</span></button>`;
        }).join("");
        refreshSaves(streamEl);
      };
      if (stream.startWithNetwork && total) {
        openNetwork({ focus: false });
        networkTourScroll = null;
        return;
      }
      mountStreamTour();
      mountStreamTour = null;
      // Start at the bottom: the first CHI, at ground level.
      streamScroll.scrollTop = streamScroll.scrollHeight;
      requestAnimationFrame(() => { if (streamOpen) { streamScroll.scrollTop = streamScroll.scrollHeight; syncRail(); } });
      syncRail();
      // Several organizations: start on Board, every paper by year at once (the Tour stays underneath).
      if (stream.startView === "board" && total) openStreamBoard(false);
    });
  }
  function closeStream() {
    if (!streamOpen) return;
    closeViewer();
    closeBoard({ refocus: false });
    mountStreamTour = null;
    closeNetwork();
    streamNetworkIndex = null;
    networkMap.replaceChildren();
    networkDetails.replaceChildren();
    networkEdges = [];
    networkWorks = [];
    networkPeople = [];
    streamOpen = false;
    streamToken++;
    el.classList.remove("in");
    el.classList.add("out");
    setSiblingsInert(false);
    const done = () => {
      if (streamOpen || open) return;
      el.hidden = true;
      el.classList.remove("out", "stream-mode");
      streamEl.hidden = true;
      streamScroll.innerHTML = "";
      streamItems = [];
    };
    if (reducedMotion) done();
    else setTimeout(done, 420);
    const back = streamReturn;
    streamReturn = null;
    onStreamExit(back);
  }

  // ---------------------------------------------------------------- open / close
  listen(window, "keydown", (e) => {
    if ((!open && !streamOpen) || e.key !== "Escape") return;
    if (streamOpen && e.target === streamInput && streamInput.value) return; // the field clears itself first
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!viewer.hidden) closeViewer();
    // The hallway's Key panel closes first, back to its button; Escape never leaves the floor from it.
    else if (board.hidden && !streamOpen && !roomKeyEl.hidden) { toggleRoomKey(false); roomKeyBtn.focus(); }
    else if (!board.hidden && !keyEl.hidden) { toggleKey(false); keyBtn.focus(); }
    else if (!board.hidden) closeBoard(); // a stream's board closes back to its walk
    else if (!network.hidden) closeNetwork({ focus: true });
    else if (streamOpen) closeStream();
    else if (!escapeSearch()) close();
  }, true);
  listen(window, "resize", () => {
    if (!open) return;
    sizeRoom();
    if (!board.hidden) applyView();
  });

  function setSiblingsInert(on) {
    if (on) {
      inertSiblings = [...host.children].filter((c) => c !== el && !c.inert);
      inertSiblings.forEach((c) => { c.inert = true; });
      syncAssistantHost();
    } else {
      if (el.contains(document.getElementById("va-btn"))) setGalleryAssistantHost();
      inertSiblings.forEach((c) => { c.inert = false; });
      inertSiblings = [];
    }
  }

  // Where to stand once the walls are up: a category's wall, or the session holding a given sample work.
  function arrive({ catKey = null, workIdx = null } = {}) {
    const fl = data.floors[floorIdx];
    const sample = catKey != null && workIdx != null ? ((fl.samples && fl.samples[catKey]) || [])[workIdx] : null;
    if (sample && catKey === "papers" && walls.length) {
      const key = normTitle(sample.t);
      const fi = frames.findIndex((f) => f.kind === "session" && f.session.papers.some((p) => normTitle(p.title) === key));
      if (fi >= 0) {
        const f = frames[fi];
        scrollToX(f.cx - track.clientWidth / 2, true);
        const p = f.session.papers.find((x) => normTitle(x.title) === key);
        const items = f.session.papers.map(paperItem);
        setTimeout(() => openViewer(paperItem(p), f.el.querySelector(".gal-frame"), items), reducedMotion ? 0 : 420);
        return;
      }
    }
    if (catKey) walkTo(`cat:${catKey}`, { instant: true });
    if (sample && beyond[catKey]) {
      const item = beyond[catKey][workIdx];
      const f = frames.find((x) => x.item === item);
      if (item) setTimeout(() => openViewer(item, f && f.el ? f.el.querySelector(".gal-frame") : null, beyond[catKey]), reducedMotion ? 0 : 420);
    }
  }

  /** Step into floor `fi`. `catKey` walks to that category; `workIdx` (a sample index) also opens that work. */
  function openFloor(fi, opts = {}) {
    if (streamOpen) return;
    returnFocus = document.activeElement;
    open = true;
    pendingOpts = opts && (opts.catKey || opts.workIdx != null) ? opts : null;
    buildRoom(fi);
    el.hidden = false;
    setSiblingsInert(true);
    el.classList.remove("in", "out");
    sizeRoom();
    track.scrollLeft = 0;
    void el.offsetWidth;
    el.classList.add("in");
    requestAnimationFrame(() => $(".gal-exit").focus({ preventScroll: true }));
  }

  /** Warm the session data while the camera is still diving, so the walls are ready sooner. */
  function prefetch(fi) {
    const fl = data.floors[fi];
    loadVideos();
    if (fl && !fl.isFuture && loadPapers) Promise.resolve(loadPapers()).catch(() => {});
  }

  function close() {
    if (!open) return;
    closeViewer();
    closeBoard({ refocus: false });
    open = false;
    buildToken++;
    el.classList.remove("in");
    el.classList.add("out");
    setSiblingsInert(false);
    const done = () => {
      if (open) return;
      el.hidden = true;
      el.classList.remove("out");
      strip.innerHTML = "";
    };
    if (reducedMotion) done();
    else setTimeout(done, 420);
    onExit(floorIdx, returnFocus);
  }

  // Title cards (a session with no talk video): the whole title must fit in its frame, whatever the frame's size.
  // The CSS size is a starting point; each card then shrinks its text until nothing overflows (never under 7 px).
  let fitRaf = 0;
  function fitTitleCards(all = false) {
    el.querySelectorAll(all ? ".gal-titlecard-text" : ".gal-titlecard-text:not([data-fit])").forEach((t) => {
      const box = t.parentElement;
      if (!box || !box.clientHeight || getComputedStyle(t).display === "none") return;
      t.style.fontSize = "";
      let px = parseFloat(getComputedStyle(t).fontSize) || 12;
      const avail = () => box.clientHeight - (parseFloat(getComputedStyle(box).paddingTop) || 0) - (parseFloat(getComputedStyle(box).paddingBottom) || 0);
      for (let i = 0; i < 24 && px > 7 && (t.scrollHeight > avail() + 1 || t.scrollWidth > t.clientWidth + 1); i++) {
        px = Math.max(7, px * 0.92);
        t.style.fontSize = `${px.toFixed(1)}px`;
      }
      t.dataset.fit = "1";
    });
  }
  const queueFit = (all) => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => fitTitleCards(all)); };
  const fitMo = new MutationObserver(() => queueFit(false));
  fitMo.observe(el, { childList: true, subtree: true });
  const fitRo = new ResizeObserver(() => queueFit(true));
  fitRo.observe(el);
  document.fonts?.ready?.then(() => queueFit(true));
  listeners.push(() => { fitMo.disconnect(); fitRo.disconnect(); cancelAnimationFrame(fitRaf); });

  return {
    open: openFloor,
    openStream,
    closeStream,
    isStreamOpen: () => streamOpen,
    prefetch,
    close,
    isOpen: () => open,
    destroy() {
      listeners.forEach((fn) => fn());
      setSiblingsInert(false);
      cancelAnimationFrame(cullRaf);
      cancelAnimationFrame(walkRaf);
      clearTimeout(crispTimer);
      clearTimeout(pillTimer);
      stopInertia();
      el.remove();
    },
  };
}
