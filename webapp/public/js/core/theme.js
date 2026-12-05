/**
 * Shared appearance helpers. Light/dark must agree across the app chrome and the
 * Museum of CHI scene, on every viewport. Default remains system
 * (prefers-color-scheme); an explicit light or dark preference is stored in mochi.prefs.v1.
 *
 * One decision function: system is dark unless the OS reports prefers-color-scheme: light.
 * (Using "prefers dark" in one place and "not prefers light" in another disagreed when
 * the OS had no preference.)
 */
export function prefersLightScheme(mql = globalThis.matchMedia) {
  try {
    return typeof mql === 'function' && !!mql('(prefers-color-scheme: light)').matches;
  } catch {
    return false;
  }
}

export function normalizeTheme(theme) {
  return theme === 'light' || theme === 'dark' ? theme : 'system';
}

/** Effective dark appearance for a stored theme preference ('system' | 'light' | 'dark'). */
export function isDarkTheme(theme = 'system', { prefersLight = prefersLightScheme() } = {}) {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return !prefersLight;
}

/** Museum LOOKS index: 1 = UIUC Stone (light), 2 = Exhibition Night (dark). */
export function lookIndexForTheme(theme, opts) {
  return isDarkTheme(theme, opts) ? 2 : 1;
}

export function themeColorMeta(dark, highContrast = false) {
  if (dark) return highContrast ? '#000000' : '#001830';
  return '#ffffff';
}

/** Icon toggle switches only between explicit light and dark (system stays a Settings choice). */
export function nextExplicitTheme(dark) {
  return dark ? 'light' : 'dark';
}

export function themeToggleState(dark) {
  return {
    pressed: !!dark,
    label: dark ? 'Switch to light theme' : 'Switch to dark theme',
    current: dark ? 'dark' : 'light',
  };
}

const ICON_SUN = '<svg class="theme-icon theme-icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.64 5.64l1.56 1.56M16.8 16.8l1.56 1.56M18.36 5.64l-1.56 1.56M7.2 16.8l-1.56 1.56"/></svg>';
const ICON_MOON = '<svg class="theme-icon theme-icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.8 15.2A7.2 7.2 0 1 1 11.1 5.4 5.6 5.6 0 0 0 16.8 15.2z"/></svg>';

export function themeToggleInnerHtml(dark) {
  const word = dark ? 'Dark' : 'Light';
  return `${ICON_SUN}${ICON_MOON}<span class="theme-toggle-label dock-label">${word}</span>`;
}

export function applyThemeToggleEl(el, dark) {
  if (!el) return;
  const s = themeToggleState(dark);
  el.setAttribute('aria-pressed', String(s.pressed));
  el.setAttribute('aria-label', s.label);
  el.setAttribute('title', s.label);
  const q = typeof el.querySelector === 'function' ? (sel) => el.querySelector(sel) : () => null;
  const label = q('.theme-toggle-label, .dock-label');
  if (q('.theme-icon-sun') && q('.theme-icon-moon')) {
    if (label) label.textContent = dark ? 'Dark' : 'Light';
  } else {
    el.innerHTML = themeToggleInnerHtml(dark);
  }
}

export function syncThemeToggles(dark, root = globalThis.document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-theme-toggle]').forEach((el) => applyThemeToggleEl(el, dark));
}

export function themeToggleButtonHtml({ id = 'theme-toggle', className = '', dark = false } = {}) {
  const s = themeToggleState(dark);
  const cls = ['theme-toggle', className].filter(Boolean).join(' ');
  return `<button type="button" ${id ? `id="${id}" ` : ''}class="${cls}" data-theme-toggle aria-pressed="${s.pressed}" aria-label="${s.label}" title="${s.label}">${themeToggleInnerHtml(dark)}</button>`;
}
