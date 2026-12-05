/**
 * Focused Trace search for Museum (#224, #212, #231), ported onto the #263 Museum.
 * The search bar is the field itself and sits at the bottom of the Museum, just above the tab bar.
 * On a narrow screen, focusing it enters the mode: the stream rail, floor labels, captions, the tab bar
 * and every other label or button are hidden with inert + aria-hidden (and display:none in CSS), but the
 * 3D view stays fully visible behind the bar. The bar stays at the bottom, just above the iOS keyboard
 * (visualViewport). Cancel, Escape, a tap outside or a successful Trace leaves the mode.
 * Desktop does not enter this mode: all chrome stays, and the streams list is a right-hand panel.
 */

export const WIDE_MQ = "(min-width: 900px)";
export const ROOT_CLASS = "is-trace-search";
export const APP_CLASS = "museum-trace-search";
export const SEARCH_BTN_LABEL = "Search topics";
export const CANCEL_LABEL = "Cancel search";

/** Text and bottom-bar chrome to hide in mobile focused search. Never includes the 3D canvas. */
export const HIDE_SELECTORS = [
  "#museumKey",
  ".control-dock",
  ".museum-tabs",
  ".museum-chrome-top",
  ".floor-caption",
  ".museum-gesture-caption",
  ".exhibition-panel",
  ".museum-a11y-ctrls",
  "#orcidStreamOffer",
  "#museumFloorLabels",
  "#museumDemosBtn",
  "#museumStreamSum",
  "#museumOnView",
  "#museumDemoCaption",
  "#museumPrologue",
  ".tabbar",
  ".speech-mini",
];

/** Topics key: Overview, then the user's custom streams, then built-in streams (#212). */
export function topicKeyInnerHtml({ title, overviewHtml = "", customHtml = [], builtInHtml = [] } = {}) {
  const custom = Array.isArray(customHtml) ? customHtml : [customHtml];
  const builtIn = Array.isArray(builtInHtml) ? builtInHtml : [builtInHtml];
  return `<span class="museum-key-title">${title}</span>${overviewHtml}${custom.join("")}${builtIn.join("")}`;
}

/**
 * Newest custom streams first, then built-in ones. `overview` is kept as the
 * first control, because it is "show all", not a stream.
 */
export function orderedTopicItems({ custom = [], builtIn = [] } = {}) {
  return [...custom, ...builtIn];
}

export function hideChrome(el) {
  if (!el) return el;
  if (!el.hasAttribute("data-trace-prev-aria-hidden")) {
    el.setAttribute(
      "data-trace-prev-aria-hidden",
      el.hasAttribute("aria-hidden") ? String(el.getAttribute("aria-hidden")) : "",
    );
  }
  el.setAttribute("aria-hidden", "true");
  el.inert = true;
  return el;
}

export function revealChrome(el) {
  if (!el) return el;
  const prev = el.hasAttribute("data-trace-prev-aria-hidden")
    ? el.getAttribute("data-trace-prev-aria-hidden")
    : null;
  if (el.hasAttribute("data-trace-prev-aria-hidden")) el.removeAttribute("data-trace-prev-aria-hidden");
  if (prev == null || prev === "") el.removeAttribute("aria-hidden");
  else el.setAttribute("aria-hidden", prev);
  el.inert = false;
  return el;
}

/** Exit only when focus moves to a real control outside the search chrome.
 *  A null relatedTarget is common on iOS keyboard dismiss and when the document
 *  itself blurs; those are not a tap outside, so the mode stays open.
 */
export function shouldExitOnFocusOut(relatedTarget, keepRoot) {
  if (!keepRoot) return true;
  if (!relatedTarget) return false;
  if (typeof keepRoot.contains === "function" && keepRoot.contains(relatedTarget)) return false;
  return true;
}

/**
 * Keep the search bar at the bottom, just above the iOS keyboard.
 * When the app shell already fits the visual viewport (html.kb-open), a small
 * inset is enough. Otherwise add the height hidden below the visual viewport.
 */
export function pinSearchBottom(el, visualViewport, { shellFitsViewport = false, layoutHeight } = {}) {
  const inset = 8;
  const vv = visualViewport || null;
  let bottom = inset;
  if (vv && !shellFitsViewport && typeof vv.height === "number") {
    const layout = typeof layoutHeight === "number"
      ? layoutHeight
      : (el && el.ownerDocument && el.ownerDocument.defaultView && el.ownerDocument.defaultView.innerHeight)
        || ((vv.offsetTop || 0) + vv.height);
    const hiddenBelow = Math.max(0, layout - ((vv.offsetTop || 0) + vv.height));
    bottom = hiddenBelow + inset;
  }
  if (el && el.style && typeof el.style.setProperty === "function") {
    el.style.setProperty("--trace-search-bottom", `${Math.round(bottom)}px`);
    if (vv && typeof vv.height === "number") {
      el.style.setProperty("--trace-search-vv-height", `${Math.round(vv.height)}px`);
    }
  }
  return { bottom, height: vv && typeof vv.height === "number" ? vv.height : null };
}

export function isWideViewport(matchMediaFn) {
  if (typeof matchMediaFn !== "function") return false;
  try {
    return Boolean(matchMediaFn(WIDE_MQ)?.matches);
  } catch {
    return false;
  }
}

function selectAll(root, doc, selector) {
  const out = [];
  const seen = new Set();
  const push = (node) => {
    if (node && !seen.has(node)) {
      seen.add(node);
      out.push(node);
    }
  };
  try {
    root?.querySelectorAll?.(selector)?.forEach(push);
  } catch { /* invalid for this root */ }
  if (doc && doc !== root) {
    try {
      doc.querySelectorAll?.(selector)?.forEach(push);
    } catch { /* */ }
  }
  return out;
}

export function setTraceSearchMode({
  on,
  root,
  document: doc,
  hideSelectors = HIDE_SELECTORS,
  visualViewport = null,
  shellFitsViewport = false,
} = {}) {
  if (!root) return { on: false, hidden: [] };
  const documentRef = doc || root.ownerDocument || null;
  const app = documentRef?.querySelector?.(".app") || null;
  const html = documentRef?.documentElement || null;
  if (on) {
    root.classList.add(ROOT_CLASS);
    app?.classList?.add(APP_CLASS);
    html?.classList?.add(APP_CLASS);
    const hidden = [];
    for (const sel of hideSelectors) {
      for (const el of selectAll(root, documentRef, sel)) {
        if (root.contains && el === root) continue;
        if (root.contains && typeof el.contains === "function" && el.contains(root.querySelector?.("#tracerBar") || root)) continue;
        hideChrome(el);
        hidden.push(el);
      }
    }
    pinSearchBottom(root, visualViewport, { shellFitsViewport });
    const btn = root.querySelector?.("#traceSearchBtn");
    if (btn?.setAttribute) btn.setAttribute("aria-expanded", "true");
    return { on: true, hidden };
  }
  root.classList.remove(ROOT_CLASS);
  app?.classList?.remove(APP_CLASS);
  html?.classList?.remove(APP_CLASS);
  const revealed = [];
  for (const sel of hideSelectors) {
    for (const el of selectAll(root, documentRef, sel)) {
      revealChrome(el);
      revealed.push(el);
    }
  }
  if (root.style && typeof root.style.removeProperty === "function") {
    root.style.removeProperty("--trace-search-bottom");
    root.style.removeProperty("--trace-search-vv-height");
  }
  const btn = root.querySelector?.("#traceSearchBtn");
  if (btn?.setAttribute) btn.setAttribute("aria-expanded", "false");
  return { on: false, revealed };
}

/**
 * Wire the Museum Trace field. Returns a disposer.
 * opts.getShellFitsViewport: () => boolean (html.kb-open).
 */
export function bindTraceSearch({
  root,
  document: doc,
  window: win,
  input,
  form,
  openBtn,
  cancelBtn,
  onPlaceChrome,
} = {}) {
  if (!root) return () => {};
  const documentRef = doc || root.ownerDocument;
  const windowRef = win || documentRef?.defaultView || globalThis;
  let open = false;
  let blurTimer = 0;
  let ignoreOutsideUntil = 0;

  const shellFits = () => Boolean(documentRef?.documentElement?.classList?.contains("kb-open"));

  const place = () => {
    if (typeof onPlaceChrome === "function") onPlaceChrome();
  };

  const enter = ({ focusInput = true } = {}) => {
    // Desktop keeps all chrome visible; only focus the already-bottom field.
    if (isWideViewport(windowRef.matchMedia?.bind(windowRef))) {
      if (focusInput) {
        try { input?.focus?.(); } catch { /* */ }
      }
      return;
    }
    if (open) {
      if (focusInput) input?.focus?.();
      return;
    }
    open = true;
    ignoreOutsideUntil = Date.now() + 400;
    setTraceSearchMode({
      on: true,
      root,
      document: documentRef,
      visualViewport: windowRef.visualViewport,
      shellFitsViewport: shellFits(),
    });
    place();
    pinSearchBottom(root, windowRef.visualViewport, { shellFitsViewport: shellFits() });
    if (focusInput) {
      try { input?.focus?.(); } catch { /* */ }
    }
  };

  const exit = ({ restoreFocus = true } = {}) => {
    if (!open) return;
    open = false;
    if (blurTimer) {
      windowRef.clearTimeout?.(blurTimer);
      blurTimer = 0;
    }
    const btnVisible = openBtn && !isWideViewport(windowRef.matchMedia?.bind(windowRef));
    setTraceSearchMode({ on: false, root, document: documentRef });
    place();
    if (restoreFocus && btnVisible) {
      try { openBtn.focus?.(); } catch { /* */ }
    } else if (restoreFocus) {
      try { input?.blur?.(); } catch { /* */ }
    }
  };

  const onOpen = (e) => {
    e?.preventDefault?.();
    enter({ focusInput: true });
  };
  const onCancel = (e) => {
    e?.preventDefault?.();
    exit({ restoreFocus: true });
  };
  const onKey = (e) => {
    if (e?.key === "Escape" && open) {
      e.preventDefault?.();
      e.stopPropagation?.();
      exit({ restoreFocus: true });
    }
  };
  const onFocusIn = () => {
    if (input && documentRef.activeElement === input) enter({ focusInput: false });
  };
  const onFocusOut = (e) => {
    if (!open) return;
    const keep = root.querySelector?.("#tracerBar") || root;
    if (!shouldExitOnFocusOut(e?.relatedTarget, keep)) return;
    if (blurTimer) windowRef.clearTimeout?.(blurTimer);
    blurTimer = windowRef.setTimeout?.(() => {
      blurTimer = 0;
      const active = documentRef.activeElement;
      if (!active || active === documentRef.body || active === documentRef.documentElement) return;
      if (!shouldExitOnFocusOut(active, keep)) return;
      exit({ restoreFocus: false });
    }, 50) || 0;
  };
  const onPointerDownOutside = (e) => {
    if (!open) return;
    if (Date.now() < ignoreOutsideUntil) return;
    const t = e?.target;
    const bar = root.querySelector?.("#tracerBar") || root;
    const btn = openBtn;
    if (t && (bar.contains?.(t) || btn?.contains?.(t))) return;
    exit({ restoreFocus: true });
  };
  const onViewport = () => {
    if (!open) return;
    pinSearchBottom(root, windowRef.visualViewport, { shellFitsViewport: shellFits() });
  };
  const onSubmit = () => {
    /* The caller exits on a successful Trace; a failed submit stays open. */
  };

  openBtn?.addEventListener?.("click", onOpen);
  cancelBtn?.addEventListener?.("click", onCancel);
  input?.addEventListener?.("focus", onFocusIn);
  form?.addEventListener?.("focusout", onFocusOut);
  root.addEventListener?.("keydown", onKey);
  documentRef?.addEventListener?.("pointerdown", onPointerDownOutside, true);
  windowRef.visualViewport?.addEventListener?.("resize", onViewport, { passive: true });
  windowRef.visualViewport?.addEventListener?.("scroll", onViewport, { passive: true });
  windowRef.addEventListener?.("resize", onViewport);
  form?.addEventListener?.("submit", onSubmit);

  return Object.assign(() => {
    exit({ restoreFocus: false });
    openBtn?.removeEventListener?.("click", onOpen);
    cancelBtn?.removeEventListener?.("click", onCancel);
    input?.removeEventListener?.("focus", onFocusIn);
    form?.removeEventListener?.("focusout", onFocusOut);
    root.removeEventListener?.("keydown", onKey);
    documentRef?.removeEventListener?.("pointerdown", onPointerDownOutside, true);
    windowRef.visualViewport?.removeEventListener?.("resize", onViewport);
    windowRef.visualViewport?.removeEventListener?.("scroll", onViewport);
    windowRef.removeEventListener?.("resize", onViewport);
    form?.removeEventListener?.("submit", onSubmit);
  }, { enter, exit, isOpen: () => open });
}

export default {
  WIDE_MQ,
  ROOT_CLASS,
  APP_CLASS,
  HIDE_SELECTORS,
  topicKeyInnerHtml,
  orderedTopicItems,
  hideChrome,
  revealChrome,
  shouldExitOnFocusOut,
  pinSearchBottom,
  isWideViewport,
  setTraceSearchMode,
  bindTraceSearch,
  SEARCH_BTN_LABEL,
  CANCEL_LABEL,
};
