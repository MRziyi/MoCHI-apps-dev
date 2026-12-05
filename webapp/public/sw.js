// Cache the application shell. Server APIs and operator-supplied content stay network-only.
const CACHE = 'mochi-code-release-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'manifest.webmanifest', 'icons/mochi.svg'];
async function ensureShell() {
  // Cache the shell once the site is unlocked (install can run while the password page is up; addAll then fails).
  const c = await caches.open(CACHE);
  if (await c.match('index.html')) return;
  try { await c.addAll(SHELL); } catch { return; }
}
async function locked() {
  try { const r = await fetch('./', { redirect: 'manual', cache: 'no-store' }); return r.status === 401 || r.type === 'opaqueredirect' || r.headers.get('X-MoCHI-Locked') === '1'; } catch { return false; }
}
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())); });
async function reloadWindows() {
  // An older SW may have shown a cached page without the password: reload open windows so the gate shows.
  const list = await self.clients.matchAll({ type: 'window' });
  for (const w of list) { try { await w.navigate(w.url); } catch { /* not supported: the next launch shows the gate */ } }
}
self.addEventListener('activate', (e) => {
  const work = (async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter((k) => k.startsWith('mochi-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    if (await locked()) return true;
    const c = await caches.open(CACHE);
    if (!(await c.match('index.html'))) { try { await c.addAll(SHELL); } catch { /* cached on the next page load */ } }
    return false;
  })();
  e.waitUntil(work.catch(() => false));
  // Not inside waitUntil: navigations wait for activation to finish, so reloading from inside it would deadlock.
  work.then((isLocked) => { if (isLocked) setTimeout(() => { reloadWindows(); }, 0); }).catch(() => {});
});
const cacheable = (r) => r && r.ok && !r.redirected && r.type === 'basic' && r.headers.get('X-MoCHI-Locked') !== '1';
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/') || url.pathname.includes('/vendor/museum/') || url.pathname.includes('/media/') || url.pathname.endsWith('/unlock') || url.pathname.includes('/auth/')) return;
  if (e.request.mode === 'navigate') {
    // Network first: the server's password gate decides; the cached shell is only for offline.
    e.respondWith((async () => {
      try {
        const r = await fetch(e.request);
        if (cacheable(r)) {
          const c = await caches.open(CACHE);
          e.waitUntil(c.put(e.request, r.clone()).then(ensureShell).catch(() => {}));
        }
        return r;
      } catch (err) {
        const c = await caches.open(CACHE);
        return (await c.match(e.request)) || (await c.match('./')) || (await c.match('index.html')) || Response.error();
      }
    })());
    return;
  }
  const vendor = url.pathname.includes('/vendor/');
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: vendor });
    if (hit && vendor) return hit; // vendor files don't change between releases of the same cache version
    const net = fetch(e.request).then((r) => { if (cacheable(r)) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { try { data = { body: e.data.text() }; } catch { data = {}; } }
  const title = data.title || 'MoCHI reminder';
  const options = {
    body: data.body || 'A saved session is starting soon.',
    data: { url: data.url || '#/schedule', sessionId: data.sessionId || '' },
    tag: data.tag || 'mochi-reminder',
    renotify: true,
    icon: 'icons/mochi.svg',
    badge: 'icons/mochi.svg',
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification && e.notification.data && e.notification.data.url) || '#/schedule';
  const abs = new URL(target, self.registration.scope).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of list) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        await client.focus();
        try {
          if (typeof client.navigate === 'function') await client.navigate(abs);
        } catch { /* same-document hash changes can be posted instead */ }
        try { client.postMessage({ type: 'mochi-open', url: abs }); } catch { /* */ }
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(abs);
  })());
});
