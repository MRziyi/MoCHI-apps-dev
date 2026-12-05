/**
 * Museum landing (#288): "Welcome to MoCHI" and a set of short demos of MoCHI in a spatial gallery,
 * one centred card with angled neighbours. Skip opens the Museum; the Demos button next to Works / Topics
 * brings this back. Videos are placeholders until they are recorded.
 *
 * Accessibility: real Previous / Next buttons (with Skip on the same row on phones), arrow keys and swipe on the stage,
 * one polite announcement per manual change, neighbours hidden from assistive technology and the tab order, a
 * modal <dialog> for the detail view (focus moves in, Escape closes, focus returns).
 */

import { chi2027CountdownText, daysUntilChi2027 } from "./chi-2027-countdown.js";


export const DEMOS = Object.freeze([]);

export function placeAnnotation(el, place) {
  const edge = place && Number.isFinite(place.top) ? "top" : place && Number.isFinite(place.bottom) ? "bottom" : "";
  if (edge) {
    el.dataset.anchor = edge;
    el.style.setProperty("--mdemo-cap-at", `${(Math.min(0.95, Math.max(0, place[edge])) * 100).toFixed(1)}%`);
  } else {
    delete el.dataset.anchor;
    el.style.removeProperty("--mdemo-cap-at");
  }
  if (edge && Number.isFinite(place.left)) {
    el.style.setProperty("--mdemo-cap-x", `${(Math.min(1, Math.max(0, place.left)) * 100).toFixed(1)}%`);
  } else {
    el.style.removeProperty("--mdemo-cap-x");
  }
}

/** Where card i sits relative to the selected one: "0", "1", "-1", "2", "-2" or "far". */
export function cardPos(i, index) {
  const d = i - index;
  return Math.abs(d) > 2 ? "far" : String(d);
}

/** Next index for a step, clamped to the collection (no wrap-around, so the ends are clear). */
export function stepIndex(index, delta, count) {
  if (!count) return 0;
  return Math.max(0, Math.min(count - 1, index + delta));
}

export function positionLabel(index, count) {
  return `Demo ${index + 1} of ${count}`;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const PAUSE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>`;
const PLAY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.3v13.4c0 .8.9 1.3 1.6.8l10-6.7a1 1 0 0 0 0-1.6l-10-6.7C8.9 4 8 4.5 8 5.3z"/></svg>`;

function featuredIndex(demos) {
  return Math.max(0, demos.findIndex((demo) => demo.featured && demo.video));
}

function openingLeft(demos) {
  const preferred = demos.findIndex((demo) => demo.openingLeft && demo.video);
  return preferred >= 0 ? preferred : demos.findLastIndex((demo) => demo.video);
}

function galleryCardPos(i, index, left) {
  return index === 0 && left > 0 && i === left ? "-1" : cardPos(i, index);
}

function forViewport(demo) {
  return demo.mobileVideo && typeof matchMedia === "function" && matchMedia("(max-width: 640px)").matches
    ? { ...demo, video: demo.mobileVideo, poster: demo.mobilePoster, portrait: true,
        annotations: demo.mobileAnnotations || demo.annotations }
    : demo;
}

function placeholderHtml(demo, n) {
  // A recorded demo shows its poster frame; the rest keep the placeholder until they are recorded.
  if (demo.video) {
    return `<span class="mdemo-video has-video${demo.portrait ? " mdemo-portrait" : ""}" style="--mdemo-hue:${esc(demo.hue)}">
      ${demo.poster ? `<picture>
        ${demo.mobilePoster ? `<source media="(max-width: 640px)" srcset="${esc(demo.mobilePoster)}">` : ""}
        <img class="mdemo-poster" src="${esc(demo.poster)}" alt="" loading="lazy" decoding="async" draggable="false">
      </picture>` : ""}
      <span class="mdemo-video-play">${PLAY_ICON}</span>
      <span class="mdemo-video-num">Demo ${n}</span>
    </span>`;
  }
  return `<span class="mdemo-video" style="--mdemo-hue:${esc(demo.hue)}">
      <span class="mdemo-video-play">${PLAY_ICON}</span>
      <span class="mdemo-video-num">Demo ${n}</span>
      <span class="mdemo-video-note">Video coming soon</span>
    </span>`;
}

export function demoGalleryHtml(demos = DEMOS) {
  const left = openingLeft(demos);
  const featured = featuredIndex(demos);
  const cards = demos
    .map(
      (d, i) => `<button type="button" class="mdemo-card" data-i="${i}" data-pos="${galleryCardPos(i, featured, left)}"${d.mobileVideo || d.portrait ? ' data-mobile-portrait="true"' : ""}>
      ${placeholderHtml(d, i + 1)}
      <span class="mdemo-card-cap${d.pinkCover ? " mdemo-pink-cover" : ""}" aria-hidden="true">${esc(d.title)}</span>
      <span class="sr-only">${esc(d.title)} ${d.video ? "Open the video." : "Video coming soon."}</span>
    </button>`
    )
    .join("");
  return `<section class="mdemo" id="museumDemos" aria-labelledby="mdemoTitle" hidden>
  <div class="mdemo-head">
    <p class="mdemo-brand"><img src="icons/mochi.svg" width="56" height="56" alt=""></p>
    <div class="mdemo-head-copy">
      <h2 class="mdemo-title" id="mdemoTitle" tabindex="-1">Welcome to <span class="mdemo-orange">Mo</span><span class="mdemo-chi">CHI</span> <span class="mdemo-title-expansion mdemo-chi">Museum of CHI</span></h2>
      <p class="mdemo-countdown" id="mdemoCountdown"></p>
    </div>
  </div>
  <div class="mdemo-stage" id="mdemoStage" role="group" aria-roledescription="gallery" aria-label="How to use MoCHI">
    <div class="mdemo-track">${cards || `<p class="mdemo-empty">Explore the Museum or open another view from the navigation.</p>`}</div>
  </div>
  <div class="mdemo-meta">
    <p class="mdemo-count sr-only" id="mdemoCount"></p>
    <p class="mdemo-mobile-title" id="mdemoMobileTitle" aria-hidden="true"></p>
  </div>
  <div class="mdemo-ctrls">
    <button type="button" class="mdemo-nav" id="mdemoPrev" aria-label="Previous demo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    <div class="mdemo-dots" aria-hidden="true">${demos.map((_, i) => `<span data-i="${i}"></span>`).join("")}</div>
    <button type="button" class="mdemo-nav" id="mdemoNext" aria-label="Next demo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
    <button type="button" class="mdemo-nav mdemo-preview-btn" id="mdemoPreviewBtn" aria-label="Pause preview" hidden>${PAUSE_ICON}</button>
    <button type="button" class="mdemo-skip" id="mdemoSkip" aria-label="Skip demos and open the Museum">Skip<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
  </div>
  <p class="sr-only" id="mdemoLive" role="status" aria-live="polite" aria-atomic="true"></p>
  <dialog class="mdemo-dialog" id="mdemoDialog" aria-labelledby="mdemoDlgTitle">
    <div class="mdemo-dlg-inner">
      <button type="button" class="mdemo-dlg-close" id="mdemoDlgClose" aria-label="Close">×</button>
      <div class="mdemo-dlg-frame">
        <div class="mdemo-dlg-video" id="mdemoDlgVideo"></div>
        <div class="mdemo-dlg-copy">
          <p class="mdemo-count" id="mdemoDlgCount"></p>
          <h3 class="mdemo-dlg-title" id="mdemoDlgTitle" aria-live="polite" aria-atomic="true"></h3>
          <p class="mdemo-dlg-detail" id="mdemoDlgDetail"></p>
        </div>
      </div>
      <div id="mdemoDlgControls"></div>
      <button type="button" class="mdemo-try" id="mdemoTry">Try it in the Museum</button>
    </div>
  </dialog>
</section>`;
}

/**
 * Wire the gallery inside `root` (the element holding demoGalleryHtml()).
 * onSkip(): leave for the Museum. Returns { open(), close(), isOpen(), destroy() }.
 */
export function mountDemoGallery(root, { onSkip = () => {}, onToggle = () => {}, demos = DEMOS } = {}) {
  const el = root.querySelector("#museumDemos");
  if (!el) return { open() {}, close() {}, isOpen: () => false, destroy() {} };
  const $ = (id) => el.querySelector(`#${id}`);
  const cards = [...el.querySelectorAll(".mdemo-card")];
  const dots = [...el.querySelectorAll(".mdemo-dots span")];
  const prev = $("mdemoPrev");
  const next = $("mdemoNext");
  const stage = $("mdemoStage");
  const live = $("mdemoLive");
  const dialog = $("mdemoDialog");
  const offs = [];
  const on = (t, ev, fn, o) => { t?.addEventListener(ev, fn, o); offs.push(() => t?.removeEventListener(ev, fn, o)); };
  const featured = featuredIndex(demos);
  let index = featured;
  let opener = null;
  const left = openingLeft(demos);
  const previousIndex = () => index === 0 && left > 0 ? left : index - 1;
  const previewBtn = $("mdemoPreviewBtn");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const phone = window.matchMedia("(max-width: 640px)");
  const doc = el.ownerDocument;
  const reducedMotion = () => motion.matches || doc.documentElement.classList.contains("reduce-motion");
  let preview = null;
  let previewPaused = false;

  function removePreview() {
    if (!preview) return;
    preview.pause();
    preview.remove();
    preview.removeAttribute("src");
    preview.load();
    preview = null;
  }

  function syncPreviewButton() {
    const paused = !preview || preview.paused;
    previewBtn.innerHTML = paused ? PLAY_ICON : PAUSE_ICON;
    previewBtn.setAttribute("aria-label", paused ? "Play preview" : "Pause preview");
  }

  function syncPreview() {
    const demo = demos[index];
    previewBtn.hidden = el.hidden || reducedMotion() || !demo?.video;
    if (previewBtn.hidden) {
      removePreview();
      return;
    }

    const { video } = forViewport(demo);
    const frame = cards[index].querySelector(".mdemo-video");
    if (preview && (preview.parentElement !== frame || preview.getAttribute("src") !== video)) {
      removePreview();
    }
    if (dialog.open || doc.hidden || previewPaused) {
      preview?.pause();
      syncPreviewButton();
      return;
    }
    if (!preview) {
      const clip = doc.createElement("video");
      clip.className = "mdemo-poster mdemo-preview";
      clip.muted = true;
      clip.playsInline = true;
      clip.setAttribute("aria-hidden", "true");
      clip.addEventListener("playing", () => clip.classList.add("mdemo-preview-ready"), { once: true });
      clip.addEventListener("play", syncPreviewButton);
      clip.addEventListener("pause", syncPreviewButton);
      clip.addEventListener("ended", () => {
        if (preview !== clip || el.hidden || doc.hidden || dialog.open || previewPaused) return;
        // Keep the selected card in place while someone is interacting with it.
        if (stage.contains(doc.activeElement)) {
          syncPreviewButton();
          return;
        }
        go(nextRecordedIndex(), { announce: false });
      });
      clip.src = video;
      frame.prepend(clip);
      preview = clip;
    }
    if (preview.paused) {
      preview.play().catch(() => {
        if (preview?.paused) syncPreviewButton();
      });
    }
    syncPreviewButton();
  }

  on(previewBtn, "click", () => {
    previewPaused = Boolean(preview && !preview.paused);
    syncPreview();
  });
  on(doc, "visibilitychange", syncPreview);
  on(motion, "change", syncPreview);
  on(phone, "change", syncPreview);
  on(window, "mochi:prefs", syncPreview);

  function render({ announce = false } = {}) {
    const n = demos.length;
    cards.forEach((c, i) => {
      const pos = galleryCardPos(i, index, left);
      c.dataset.pos = pos;
      const active = pos === "0";
      // Only the selected card is in the tab order and the accessibility tree; neighbours are duplicates
      // of what Previous / Next reach, and stay clickable for pointer users.
      c.tabIndex = active ? 0 : -1;
      // Its name is its own visible text ("Demo 2 · Video coming soon") plus the caption, so speech and sight match.
      if (active) c.removeAttribute("aria-hidden");
      else c.setAttribute("aria-hidden", "true");
    });
    dots.forEach((d, i) => d.classList.toggle("on", i === index));
    if (prev) prev.disabled = index === 0;
    if (next) next.disabled = n < 2;
    const d = demos[index];
    // Visually hidden: screen-reader users still hear which demo they are on.
    // Changes are also announced once from #mdemoLive (polite, not a repeating ticker).
    $("mdemoCount").textContent = n ? positionLabel(index, n) : "";
    const mobileTitle = $("mdemoMobileTitle");
    mobileTitle.textContent = d?.title || "";
    mobileTitle.classList.toggle("mdemo-pink-cover", Boolean(d?.pinkCover));
    if (announce && d) live.textContent = `${positionLabel(index, n)}: ${d.title}`;
    syncPreview();
  }

  function go(i, { focusCard = false, announce = true } = {}) {
    const n = demos.length;
    if (!n) return;
    const j = (i + n) % n;
    if (j === index) return;
    index = j;
    render({ announce });
    if (focusCard) cards[index]?.focus({ preventScroll: true });
  }

  function nextRecordedIndex() {
    for (let offset = 1; offset < demos.length; offset += 1) {
      const candidate = (index + offset) % demos.length;
      if (demos[candidate].video) return candidate;
    }
    return index;
  }

  function openDetail(i, from) {
    if (!demos[i] || !dialog) return;
    const alreadyOpen = dialog.open;
    const restoreControlFocus = $("mdemoDlgControls").contains(doc.activeElement);
    const d = forViewport(demos[i]);
    dialog.classList.toggle("mdemo-dialog-portrait", Boolean(d.portrait));
    opener = from || cards[i];
    // A recorded demo plays in the dialog as soon as it opens (muted, no sound track); its text below describes what
    // it shows. Choosing a demo is the request to watch it, so it starts even with Reduce motion on (Yun 2026-12-03).
    $("mdemoDlgVideo").innerHTML = d.video
      ? `<video class="mdemo-clip${d.portrait ? " mdemo-clip-portrait" : ""}" src="${esc(d.video)}"${d.poster ? ` poster="${esc(d.poster)}"` : ""} playsinline muted preload="auto" autoplay aria-label="${esc(`Demo ${i + 1} video: ${d.title}`)}" aria-describedby="mdemoDlgDetail"></video>
          <p class="mdemo-annotation${d.annotations?.some((cue) => cue[4]) ? " mdemo-annotation-float" : ""}" id="mdemoAnnotation" aria-hidden="true"></p>`
      : placeholderHtml(d, i + 1);
    const controls = $("mdemoDlgControls");
    controls.hidden = !d.video;
    controls.innerHTML = d.video
      ? `<div class="mdemo-clip-progress">
          <button type="button" class="mdemo-clip-btn" id="mdemoClipBtn" aria-label="Pause video">${PAUSE_ICON}</button>
          <input id="mdemoClipSeek" type="range" min="0" max="0" step="0.1" value="0" aria-label="Video progress" disabled><span id="mdemoClipTime">0:00 / 0:00</span>
        </div>`
      : "";
    // Keep seeking controls below the video so they never cover its captions.
    const clip = $("mdemoDlgVideo").querySelector("video");
    const clipBtn = $("mdemoClipBtn");
    if (clip && clipBtn) {
      const seek = $("mdemoClipSeek");
      const time = $("mdemoClipTime");
      const annotation = $("mdemoAnnotation");
      const formatTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
      let activeCue;
      let userScrubbed = false;
      const syncProgress = () => {
        const duration = Number.isFinite(clip.duration) ? clip.duration : 0;
        const current = Number.isFinite(clip.currentTime) ? clip.currentTime : 0;
        seek.disabled = duration <= 0;
        seek.max = String(duration);
        seek.value = String(current);
        const label = `${formatTime(current)} / ${formatTime(duration)}`;
        seek.setAttribute("aria-valuetext", label);
        time.textContent = label;
        const cue = d.annotations?.find(([start, end]) => current >= start && current < end);
        if (cue !== activeCue) {
          activeCue = cue;
          annotation.textContent = cue?.[2] || "";
          annotation.dataset.position = cue?.[3] || "";
          // The fifth field places a floating caption by the corresponding control in the recording.
          placeAnnotation(annotation, cue?.[4]);
        }
      };
      seek.addEventListener("input", () => {
        if (Number.isFinite(clip.duration) && clip.duration > 0) {
          userScrubbed = true;
          clip.pause();
          clip.currentTime = Number(seek.value);
        }
        syncProgress();
      });
      for (const event of ["loadedmetadata", "durationchange", "timeupdate", "seeking", "seeked", "emptied"]) {
        clip.addEventListener(event, syncProgress);
      }
      syncProgress();
      const sync = () => { clipBtn.innerHTML = clip.paused ? PLAY_ICON : PAUSE_ICON; clipBtn.setAttribute("aria-label", `${clip.paused ? "Play" : "Pause"} video`); };
      const toggle = () => { if (clip.paused) clip.play().catch(() => {}); else clip.pause(); };
      clip.addEventListener("play", () => { userScrubbed = false; sync(); });
      clip.addEventListener("pause", sync);
      clip.addEventListener("click", toggle);
      clipBtn.addEventListener("click", toggle);
      clip.addEventListener("ended", () => {
        sync();
        if (userScrubbed || !clip.isConnected || !dialog.open || doc.hidden || reducedMotion()) return;
        const next = nextRecordedIndex();
        if (next === index) return;
        go(next, { announce: false });
        openDetail(next);
      });
    }
    $("mdemoDlgCount").textContent = positionLabel(i, demos.length);
    $("mdemoDlgTitle").textContent = d.title;
    $("mdemoDlgDetail").textContent = d.detail;
    $("mdemoTry").textContent = d.tryLabel || "Try it in the Museum";
    if (!alreadyOpen) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      $("mdemoDlgClose").focus();
    } else if (restoreControlFocus) {
      (clipBtn || $("mdemoDlgClose")).focus({ preventScroll: true });
    }
    syncPreview();
    // Start after the dialog is visible in case the autoplay attribute was blocked.
    clip?.play().catch(() => clip.dispatchEvent(new Event("pause")));
  }
  function closeDetail() {
    if (!dialog) return;
    dialog.querySelector("video")?.pause();
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }
  on(dialog, "close", () => {
    // Escape and the backdrop close it too: whatever closed it, the demo video stops.
    dialog.querySelector("video")?.pause();
    const o = opener;
    opener = null;
    if (o && el.contains(o) && !el.hidden) o.focus();
    syncPreview();
  });
  on($("mdemoDlgClose"), "click", closeDetail);
  // A click on the backdrop (outside the inner panel) closes too.
  on(dialog, "click", (e) => { if (e.target === dialog) closeDetail(); });
  on($("mdemoTry"), "click", () => {
    const route = demos[index]?.tryRoute;
    opener = null;
    closeDetail();
    onSkip(demos[index]?.tryContent);
    if (route) window.location.hash = route;
  });

  on(stage, "click", (e) => {
    const card = e.target.closest(".mdemo-card");
    if (!card || (e.detail > 0 && suppressClick)) return;
    const i = Number(card.dataset.i);
    if (i === index) openDetail(i, card);
    else go(i, { focusCard: true });
  });
  on(prev, "click", () => go(index - 1));
  on(next, "click", () => go(index + 1));
  on($("mdemoSkip"), "click", () => onSkip());

  on(el, "keydown", (e) => {
    if (dialog?.open || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!stage.contains(e.target) && !e.target.closest?.(".mdemo-ctrls")) return;
    let j = null;
    if (e.key === "ArrowLeft") j = Math.max(0, index - 1);
    else if (e.key === "ArrowRight") j = index + 1;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = demos.length - 1;
    if (j === null) return;
    e.preventDefault();
    go(j, { focusCard: stage.contains(e.target) });
  });

  // Track the same pointer through release, even when a drag ends outside the stage.
  let swipe = null;
  let suppressClick = false;
  on(stage, "pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
    suppressClick = false;
  });
  on(el.ownerDocument, "pointerup", (e) => {
    if (e.pointerId !== swipe?.id) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      suppressClick = true;
      go(dx < 0 ? index + 1 : previousIndex(), { focusCard: stage.contains(document.activeElement) });
    }
  });
  on(el.ownerDocument, "pointercancel", (e) => { if (e.pointerId === swipe?.id) swipe = null; });

  function fillCountdown() {
    const line = $("mdemoCountdown");
    if (!line) return;
    const now = new Date();
    const days = daysUntilChi2027(now);
    if (days > 0) {
      const count = line.ownerDocument.createElement("span");
      count.className = "mdemo-orange";
      count.textContent = String(days);
      line.replaceChildren(count, days === 1 ? " day to CHI ’27" : " days to CHI ’27");
    } else {
      line.textContent = chi2027CountdownText(now);
    }
    line.hidden = !line.textContent;
  }
  fillCountdown();

  render();

  return {
    open(startIndex = featured) {
      if (!el.hidden) return;
      index = stepIndex(startIndex, 0, demos.length);
      fillCountdown();
      el.hidden = false;
      onToggle(true);
      render();
      requestAnimationFrame(() => $("mdemoTitle")?.focus({ preventScroll: true }));
    },
    close() {
      if (el.hidden) return;
      closeDetail();
      el.hidden = true;
      syncPreview();
      swipe = null;
      onToggle(false);
    },
    isOpen: () => !el.hidden,
    destroy() {
      removePreview();
      closeDetail();
      offs.splice(0).forEach((f) => f());
    },
  };
}
