/**
 * Scan photos kept on this device only: IndexedDB database "mochi-scans" (the name starts with "mochi", so
 * "Forget everything" deletes it), one record per photo: { id, at, blob } where the blob is a downscaled JPEG
 * (long edge ≤ 900 px, quality 0.72). What the photo is, when it was logged and what it matched live in the journal
 * (core/store.js). Nothing is uploaded. `backend` is injectable: tests use the Map-backed memory backend.
 */
export const DB_NAME = 'mochi-scans';
const STORE = 'photos';

export function memoryBackend() {
  const m = new Map();
  return {
    async put(rec) { m.set(rec.id, rec); },
    async get(id) { return m.get(id) || null; },
    async remove(id) { m.delete(id); },
    async clear() { m.clear(); },
    async ids() { return [...m.keys()]; },
  };
}

export function idbBackend(idb = globalThis.indexedDB) {
  if (!idb) return null;
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  }));
  const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode); const st = tx.objectStore(STORE); const req = fn(st);
    tx.oncomplete = () => resolve(req ? req.result : undefined); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  }));
  return {
    put: (rec) => run('readwrite', (s) => s.put(rec)),
    get: (id) => run('readonly', (s) => s.get(id)).then((r) => r || null),
    remove: (id) => run('readwrite', (s) => s.delete(id)),
    clear: () => run('readwrite', (s) => s.clear()),
    ids: () => run('readonly', (s) => s.getAllKeys()),
  };
}

/**
 * IndexedDB, with an in-memory fallback when it is missing or fails to open (private mode, old browsers): the same
 * approach as the UIST 2026 coffee-chat store (createChatStore in vendor/contour/coffee-snap.js).
 */
export function resilientBackend(idb = globalThis.indexedDB) {
  const mem = memoryBackend(); const real = (() => { try { return idbBackend(idb); } catch { return null; } })();
  let useMem = !real;
  const via = (name) => async (...a) => {
    if (!useMem) { try { return await real[name](...a); } catch { useMem = true; } }
    return mem[name](...a);
  };
  return { put: via('put'), get: via('get'), remove: via('remove'), clear: via('clear'), ids: via('ids') };
}

export function createPhotoStore(backend = resilientBackend()) {
  const urls = new Map();
  return {
    backend,
    async add(id, blob, at = new Date().toISOString()) { await backend.put({ id, at, blob }); },
    async blob(id) { const r = await backend.get(id); return r ? r.blob : null; },
    /** An object URL for the photo (cached; revoked on remove). null when the photo is gone. */
    async url(id) {
      if (urls.has(id)) return urls.get(id);
      const b = await this.blob(id);
      if (!b || typeof URL === 'undefined' || !URL.createObjectURL) return null;
      const u = URL.createObjectURL(b); urls.set(id, u); return u;
    },
    async remove(id) { const u = urls.get(id); if (u) { try { URL.revokeObjectURL(u); } catch { /* */ } urls.delete(id); } await backend.remove(id); },
    async clear() { for (const u of urls.values()) { try { URL.revokeObjectURL(u); } catch { /* */ } } urls.clear(); await backend.clear(); },
    ids: () => backend.ids(),
  };
}

/** Downscale a decoded photo (ImageBitmap / canvas / img) to a JPEG blob, in memory. Browser only. */
export async function downscaleToJpeg(src, { edge = 900, quality = 0.72 } = {}) {
  const w = src.naturalWidth || src.width; const h = src.naturalHeight || src.height;
  const s = Math.min(1, edge / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
  c.width = 0;
  return blob;
}
