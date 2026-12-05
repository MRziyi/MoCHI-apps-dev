/**
 * Scroll an element into view inside its scrolling container only.
 *
 * Element.scrollIntoView() also scrolls every ancestor, including <html>/<body>, even though they are
 * overflow:hidden. On iOS Safari that shifts the whole page up, so the top bar slides off-screen and
 * cannot be scrolled back. The app's only scroller is <main>, so scroll that and nothing else.
 *
 * block: 'start' | 'center' | 'nearest' (like scrollIntoView). behavior: 'auto' | 'smooth'.
 */
export function scrollIntoContainer(el, { block = 'start', behavior = 'auto', container = null } = {}) {
  if (!el) return;
  const box = container || el.closest('main') || document.getElementById('main');
  if (!box) return;
  const er = el.getBoundingClientRect();
  const br = box.getBoundingClientRect();
  const offTop = er.top - br.top;
  const offBottom = er.bottom - br.bottom;
  let delta;
  if (block === 'center') delta = offTop - (br.height - er.height) / 2;
  else if (block === 'nearest') {
    if (offTop < 0) delta = offTop;
    else if (offBottom > 0) delta = Math.min(offTop, offBottom);
    else return;
  } else delta = offTop;
  box.scrollTo({ top: box.scrollTop + delta, behavior });
}

/** The closest ancestor that scrolls vertically (a suggestion list, a side panel), else <main>. */
export function scrollParent(el) {
  for (let n = el?.parentElement; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return el?.closest('main') || document.getElementById('main');
}

/**
 * Keep the document itself at the top. Only <main> (and lists inside it) should scroll, but iOS can still move
 * an overflow:hidden document: it restores an old scroll offset on reload or when a tab comes back, it can leave
 * the page shifted after the keyboard closes, and focus or scrollIntoView can push it. Then the top bar slides
 * off-screen with a blank band below the app, and nothing scrolls it back. While a text field has focus the
 * page is left alone, so iOS can keep the field above the keyboard.
 */

/**
 * Visible-area insets from the visual viewport (iOS keyboard or browser chrome).
 * bottomGap is how much of the layout viewport is covered below the visible area.
 */
export function keyboardViewportInsets(vv, innerHeight) {
  const layoutH = Number(innerHeight) || 0;
  if (!vv) {
    return { offsetTop: 0, bottomGap: 0, height: layoutH, scale: 1, keyboardOpen: false };
  }
  const scale = Number(vv.scale) || 1;
  const height = Number(vv.height) || 0;
  // Where the visible area starts in document coordinates: that is how far the shell must move.
  // pageTop already includes offsetTop (pageTop = document scroll + offsetTop), so adding the two
  // moved the shell twice as far: 536px instead of 268px on an iPhone 16 (#142).
  // (pageTop is never less than offsetTop on a phone; take the larger so a missing pageTop still works.)
  const offsetTop = Math.max(Number(vv.offsetTop) || 0, Number(vv.pageTop) || 0);
  // How much of the layout window the keyboard (or chrome) covers. Diagnostic only:
  // the shell is sized to vv.height rather than lifted by this gap (lifting by
  // innerHeight - height AND translating by offsetTop would double-count).
  const bottomGap = Math.max(0, layoutH - height);
  const keyboardOpen = scale <= 1.01 && (bottomGap > 80 || (layoutH > 0 && height > 0 && height < layoutH * 0.88));
  return { offsetTop, bottomGap, height, scale, keyboardOpen };
}

/**
 * Pin the app shell to the visual viewport while a field is focused.
 * The shell height becomes vv.height and it is translated by vv.offsetTop so
 * it exactly fills the visible area. The dock stays at the bottom of the shell
 * (flush with the keyboard). Do not also lift the dock by (innerHeight - height):
 * that double-counts and leaves a blank band between the bar and the keyboard.
 * Clears the CSS when the keyboard is gone so layout restores cleanly.
 */
/** Wait this long after the last visualViewport event before moving the shell.
 *  iOS fires many intermediate resize/scroll events while the keyboard animates.
 *  Applying offsetTop/height on each one jumps Museum (Connections has no 3D canvas). */
export const KEYBOARD_SETTLE_MS = 100;

export function applyKeyboardShell(doc, insets, { typing = false, pinched = false, layoutHeight } = {}) {
  if (!doc || !doc.documentElement) return false;
  const root = doc.documentElement;
  const open = Boolean(typing && insets && insets.keyboardOpen && !pinched);
  if (!open) {
    root.classList.remove('kb-open');
    root.style.removeProperty('--kb-offset-top');
    root.style.removeProperty('--kb-bottom-gap');
    root.style.removeProperty('--kb-visible-height');
    if (layoutHeight && layoutHeight > 0) {
      root.style.setProperty('--app-height', `${Math.round(layoutHeight)}px`);
    }
    return false;
  }
  root.classList.add('kb-open');
  root.style.setProperty('--kb-offset-top', `${Math.round(insets.offsetTop || 0)}px`);
  const visH = Math.round(insets.height || 0);
  if (visH > 0) root.style.setProperty('--kb-visible-height', `${visH}px`);
  // html/body stay at the layout viewport height so overflow:hidden does not
  // clip the translated shell (offsetTop > 0 would otherwise push the dock off).
  const layoutH = Math.round(layoutHeight || 0);
  if (layoutH > 0) root.style.setProperty('--app-height', `${layoutH}px`);
  // Do not set --kb-bottom-gap. A leftover lift inside a vv-sized shell
  // would slide the stream input and dock up into the middle of the view.
  root.style.removeProperty('--kb-bottom-gap');
  return true;
}

export function pinDocument(win = window) {
  const doc = win.document;
  try { if ('scrollRestoration' in win.history) win.history.scrollRestoration = 'manual'; } catch { /* */ }
  const typing = () => {
    const a = doc.activeElement;
    return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  };
  const unshift = () => {
    if (typing()) return;
    const vv = win.visualViewport;
    // Pinch-zoom: leave the visual viewport alone so the user can pan and pinch back out.
    // (Previously scrollTo(0,0) still ran when scale > 1 if scrollX/scrollY were non-zero, which fought the gesture.)
    if (vv && vv.scale > 1.01) return;
    // the keyboard (e.g. from editing the address bar) can leave the visible area offset with no document scroll
    const offset = vv ? (vv.offsetTop || 0) + (vv.pageTop || 0) : 0;
    if (win.scrollX || win.scrollY || offset > 0.5) win.scrollTo(0, 0);
    const se = doc.scrollingElement;
    if (se && (se.scrollTop || se.scrollLeft)) { se.scrollTop = 0; se.scrollLeft = 0; }
    if (doc.body && (doc.body.scrollTop || doc.body.scrollLeft)) { doc.body.scrollTop = 0; doc.body.scrollLeft = 0; }
  };
  const later = () => win.setTimeout(unshift, 120);
  let heightTimer = 0;
  // Last known full layout height. If --app-height was ever set to the keyboard-short
  // visual viewport, clientHeight shrinks to match and cannot recover on its own.
  let lastFullLayoutH = 0;
  let lastLayoutW = 0;
  // Test hook: a sticky mock so pinDocument's debounced visualViewport sync
  // does not wipe an emulated keyboard before the e2e can measure it.
  let emulated = null;
  const viewportForSync = () => emulated || win.visualViewport;
  // The layout viewport height. Not innerHeight: on iOS Safari innerHeight follows the visual viewport and
  // drops to the keyboard-short height (659 → 391 on an iPhone 16), so the keyboard was never detected
  // (no gap between the two) and the shell sat at the top of a page iOS had scrolled 268px down (#142).
  // documentElement.clientHeight stays at the layout height while the keyboard is up.
  const layoutHeightForSync = () => {
    if (emulated && emulated.innerHeight != null) return emulated.innerHeight;
    const ch = doc.documentElement && doc.documentElement.clientHeight;
    const raw = ch > 0 ? ch : win.innerHeight;
    return Math.max(raw || 0, lastFullLayoutH || 0);
  };
  const syncKeyboardChrome = () => {
    const vv = viewportForSync();
    const pinched = !!(vv && vv.scale > 1.01);
    const insets = keyboardViewportInsets(vv, layoutHeightForSync());
    applyKeyboardShell(doc, insets, { typing: typing(), pinched });
    return insets;
  };
  const syncAppHeight = () => {
    const vv = viewportForSync();
    if (vv && vv.scale > 1.01) return; // don't relayout during pinch zoom
    const root = doc.documentElement;
    if (!root || !root.style) return;
    // A portrait↔landscape rotate (or a wide window resize) must shrink the shell.
    // --app-height otherwise keeps documentElement.clientHeight at the old orientation,
    // and lastFullLayoutH would refuse to drop — the dock sat below the viewport (#183).
    const iw = Math.round(win.innerWidth || 0);
    const ih = Math.round(win.innerHeight || 0);
    const widthChanged = lastLayoutW > 0 && iw > 0 && Math.abs(iw - lastLayoutW) >= 80;
    if (iw > 0) lastLayoutW = iw;
    if (widthChanged && !typing()) {
      lastFullLayoutH = 0;
      const vis = Math.round((vv && vv.height) || ih || 0);
      if (vis > 0) {
        root.style.setProperty('--app-height', `${vis}px`);
        lastFullLayoutH = vis;
      }
      applyKeyboardShell(doc, { keyboardOpen: false }, { typing: false, layoutHeight: lastFullLayoutH || vis });
      return;
    }
    // A mouse-and-keyboard window has no on-screen keyboard to guard against: when it is made shorter, the shell
    // follows it down. Otherwise lastFullLayoutH held the taller height and the bottom tab bar sat below the window.
    // Only a desktop: a fine pointer that hovers, no touch screen, and no keyboard gap (the visual viewport fills the
    // window). An iPad with a trackpad matches (pointer: fine) yet still raises the soft keyboard for its address bar (#141).
    const mq = (q) => !!(win.matchMedia && win.matchMedia(q).matches);
    const desktop = mq('(pointer: fine)') && mq('(hover: hover)') && !mq('(any-pointer: coarse)');
    const noKeyboardGap = !vv || Math.abs((vv.height || 0) - ih) < 2;
    if (desktop && noKeyboardGap && !typing() && ih > 0 && lastFullLayoutH > ih) lastFullLayoutH = ih;
    const layoutH = Math.round(layoutHeightForSync() || 0);
    const insets = keyboardViewportInsets(vv, layoutH);
    if (typing() && insets.keyboardOpen) {
      // Size only .app to the visual viewport and translate it by offsetTop
      // so it fills the visible area. html/body keep the layout height.
      // Shrinking html without the translate was the earlier iOS jump
      // (dock under the URL bar, white page above the keyboard).
      if (layoutH > lastFullLayoutH) lastFullLayoutH = layoutH;
      applyKeyboardShell(doc, insets, { typing: true, pinched: false, layoutHeight: lastFullLayoutH || layoutH });
      return;
    }
    const restore = Math.max(layoutH, lastFullLayoutH);
    applyKeyboardShell(doc, { keyboardOpen: false }, { typing: false, layoutHeight: restore });
    // Not typing in the page: fill the layout viewport. Do not use vv.height (or innerHeight) here.
    // While the address bar is being edited the keyboard is up with no field focused in the page, and
    // a page loaded then sized itself to the keyboard-short area: a white band under the app (and the
    // top bar pushed out of view) until another resize event, which iOS may not send (#141).
    // Also do not leave --app-height at a leftover keyboard-short size after From/To blur
    // on Connections: html.kb-open (from museum.css, loaded on every page) would keep .app
    // clipped, with an empty band below and a stuck scroll.
    const h = restore || Math.round((vv && vv.height) || 0);
    if (h > 0) {
      root.style.setProperty('--app-height', `${h}px`);
      if (h >= lastFullLayoutH) lastFullLayoutH = h;
    }
  };
  const settle = () => { unshift(); syncAppHeight(); };
  const onViewportChange = () => {
    later();
    if (typeof win.clearTimeout === 'function') win.clearTimeout(heightTimer);
    if (typing()) {
      // Don't translate or resize .app on every frame of the keyboard
      // animation. Apply the settled visual viewport once it stops changing.
      // But once the keyboard is up and its height is steady, a change is the page being dragged:
      // follow it on the next frame, or the shell lags up to the keyboard height behind the finger (#142).
      const vv = viewportForSync();
      const root = doc.documentElement;
      const shownH = root && root.classList && root.classList.contains('kb-open')
        ? parseFloat(root.style.getPropertyValue ? root.style.getPropertyValue('--kb-visible-height') : (root.style._props || {})['--kb-visible-height'])
        : NaN;
      if (vv && Number.isFinite(shownH) && Math.abs((vv.height || 0) - shownH) < 2 && typeof win.requestAnimationFrame === 'function') {
        win.requestAnimationFrame(syncAppHeight);
        return;
      }
      heightTimer = win.setTimeout(syncAppHeight, KEYBOARD_SETTLE_MS);
      return;
    }
    syncKeyboardChrome();
    heightTimer = win.setTimeout(syncAppHeight, 160);
  };
  win.addEventListener('scroll', unshift, { passive: true });
  win.addEventListener('pageshow', settle);
  // a page opened from the address bar can start while the keyboard is still closing: check again for a moment
  win.addEventListener('load', () => [120, 500, 1200].forEach((ms) => win.setTimeout(settle, ms)));
  win.addEventListener('orientationchange', onViewportChange);
  doc.addEventListener('focusin', onViewportChange, true);
  const onFocusOut = () => {
    later();
    // later() only unshifts scroll. Also restore the shell: iOS often sends no
    // visualViewport event after a Connections From/To field blurs (tap Find, Refresh, or the map).
    if (typeof win.clearTimeout === 'function') win.clearTimeout(heightTimer);
    heightTimer = win.setTimeout(() => { if (!typing()) syncAppHeight(); }, 160);
  };
  doc.addEventListener('focusout', onFocusOut); // the keyboard closed (or focus moved on): put the page back
  win.addEventListener('resize', onViewportChange, { passive: true });
  win.visualViewport?.addEventListener('resize', onViewportChange, { passive: true });
  win.visualViewport?.addEventListener('scroll', onViewportChange, { passive: true });
  unshift();
  syncAppHeight();
  [300, 1000].forEach((ms) => win.setTimeout(settle, ms));
  if (win === doc.defaultView || !doc.defaultView) {
    win.__mochiSetEmulatedViewport = (opts = {}) => {
      emulated = {
        height: opts.height,
        offsetTop: opts.offsetTop || 0,
        pageTop: opts.pageTop || 0,
        scale: opts.scale ?? 1,
        innerHeight: opts.innerHeight ?? win.innerHeight,
      };
      return keyboardViewportInsets(emulated, emulated.innerHeight);
    };
    win.__mochiEmulateVisualViewport = (opts = {}) => {
      const insets = win.__mochiSetEmulatedViewport(opts);
      applyKeyboardShell(doc, insets, {
        typing: opts.typing != null ? opts.typing : typing(),
        pinched: (opts.scale ?? 1) > 1.01,
        layoutHeight: emulated.innerHeight,
      });
      return insets;
    };
    win.__mochiClearKeyboardShell = () => {
      emulated = null;
      return applyKeyboardShell(doc, { keyboardOpen: false }, {
        typing: false,
        layoutHeight: win.innerHeight,
      });
    };
    win.__mochiViewportChanged = () => onViewportChange();
  }
  return unshift;
}

/** Put <main> and the document back at the top after a route change or an async view mount. */
export function resetShellScroll(maybeWin) {
  // rAF may pass a timestamp as the first argument; only treat a real window as win.
  const win = (maybeWin && maybeWin.document && typeof maybeWin.scrollTo === 'function')
    ? maybeWin
    : (typeof window !== 'undefined' ? window : null);
  if (!win || !win.document) return;
  const doc = win.document;
  const mainEl = doc.getElementById('main') || doc.querySelector('main');
  if (mainEl) { mainEl.scrollTop = 0; mainEl.scrollLeft = 0; }
  win.scrollTo(0, 0);
  const se = doc.scrollingElement;
  if (se) { se.scrollTop = 0; se.scrollLeft = 0; }
  if (doc.body) { doc.body.scrollTop = 0; doc.body.scrollLeft = 0; }
  if (doc.documentElement) { doc.documentElement.scrollTop = 0; doc.documentElement.scrollLeft = 0; }
}
