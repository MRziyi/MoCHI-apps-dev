// Applies appearance prefs before first paint (no flash). Mirrors store.js DEFAULT_PREFS keys.
(function () {
  var p = {};
  try { p = JSON.parse(localStorage.getItem('mochi.prefs.v1') || '{}') || {}; } catch (e) { p = {}; }
  var theme = p.theme === 'light' || p.theme === 'dark' ? p.theme : 'system';
  if (p.theme && p.theme !== theme) {
    p.theme = theme;
    try { localStorage.setItem('mochi.prefs.v1', JSON.stringify(p)); } catch (e) { /* storage blocked */ }
  }
  var d = document.documentElement;
  d.dataset.theme = theme;
  d.classList.toggle('large-text', !!p.largeText);
  d.classList.toggle('high-contrast', !!p.highContrast);
  d.classList.toggle('reduce-motion', !!p.reduceMotion);
  window.MOCHI_OCR_VENDOR = new URL('vendor/tesseract', location.href).href.replace(/\/$/, '');
})();

// Site password (server/site-gate.mjs): if a request comes back "locked" (401 + X-MoCHI-Locked, e.g. the 30-day
// unlock cookie expired while the app was open), go to the password page and come back to the same screen.
(function () {
  if (typeof window.fetch !== 'function' || window.__mochiGateWrapped) return;
  window.__mochiGateWrapped = true;
  var orig = window.fetch.bind(window);
  var going = false;
  window.mochiGateUrl = function () { return new URL('unlock', new URL('./', location.href)).href + (location.hash || ''); };
  window.fetch = function () {
    return orig.apply(window, arguments).then(function (r) {
      try {
        if (!going && r && r.status === 401 && r.headers && r.headers.get('X-MoCHI-Locked') === '1') {
          going = true;
          location.replace(window.mochiGateUrl());
        }
      } catch (e) { /* never break a fetch */ }
      return r;
    });
  };
})();
