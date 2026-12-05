/**
 * MoCHI client API layer. The UI talks to the programme only through this object.
 *
 *   createApi({ apiBase: '', dataUrl, fallbackUrl })
 *                                     -> LocalApi: loads the edition's program.json once (data/sandbox/... by default;
 *                                        fallbackUrl, e.g. data/chi2026/..., if that fails) and answers on the device
 *   createApi({ apiBase: '/api/v1' }) -> HttpApi: calls the shared server (server/server.mjs), the same API the
 *                                        glasses/Android app uses. Same method names, same JSON (docs/api-contract.md).
 *
 * Both also expose model(): the expanded programme for on-device work that must never leave the phone
 * (badge-name matching, poster matching, spoken summaries). In HTTP mode it is loaded from /api/v1/program.json.
 * Personal data (plan, saved items, scanned text, photos) is never sent by either implementation; the plan
 * check sends only public session ids, and only in HTTP mode.
 */
import { expandProgram, attachAbstracts, abstractsPath } from './core/program.js';
import { handlers } from './core/api-shapes.js';

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();

export function createApi({ apiBase = '', dataUrl = 'data/sandbox/program.json', fallbackUrl = 'data/chi2026/program.json', fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
  let modelPromise = null;
  const load = (url) => fetchImpl(url).then((r) => { if (!r.ok) throw new Error(`Programme unavailable (${r.status})`); return r.json(); }).then(expandProgram);
  const model = () => {
    if (!modelPromise) {
      const primary = apiBase ? `${apiBase}/program.json` : dataUrl;
      modelPromise = load(primary)
        .catch((e) => {
          if (apiBase || !fallbackUrl || fallbackUrl === primary) throw e;
          // the default edition could not be loaded: use the fallback edition and say so in the UI
          return load(fallbackUrl).then((m) => Object.assign(m, { fallbackFrom: primary, fallbackReason: e.message }));
        })
        .catch((e) => { modelPromise = null; throw e; });
    }
    return modelPromise;
  };
  const loadAbstracts = async (M) => {
    if (!M || M.abstractsReady) return M;
    const url = apiBase ? `${apiBase}/abstracts.json` : abstractsPath(M.fallbackFrom ? fallbackUrl : dataUrl);
    try {
      const r = await fetchImpl(url);
      if (r.ok) attachAbstracts(M, await r.json());
    } catch { /* offline and not yet cached: paper pages show a short fallback */ }
    M.abstractsReady = true;
    return M;
  };
  const local = (name) => async (params = {}) => handlers[name](await model(), params);
  if (!apiBase) {
    return {
      mode: 'local', model, loadAbstracts,
      health: local('health'), conference: local('conference'), sessions: local('sessions'), session: (id) => local('session')({ id }),
      item: (id) => local('item')({ id }), people: local('people'), work: (id) => local('work')({ id }),
      planCheck: local('planCheck'), briefing: local('briefing'), parse: local('parse'),
    };
  }
  const get = async (path) => { const r = await fetchImpl(`${apiBase}${path}`); const b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error || r.status), { status: r.status }); return b; };
  const post = async (path, body) => {
    const r = await fetchImpl(`${apiBase}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error || r.status), { status: r.status }); return b;
  };
  return {
    mode: 'http', model, loadAbstracts,
    health: () => get('/health'), conference: () => get('/conference'),
    sessions: (p = {}) => get(`/sessions?${qs(p)}`), session: (id) => get(`/sessions/${encodeURIComponent(id)}`),
    item: (id) => get(`/items/${encodeURIComponent(id)}`), people: (p = {}) => get(`/people?${qs(p)}`),
    work: (id) => get(`/people/${encodeURIComponent(id)}/work`),
    planCheck: (p) => post('/plan/check', p), briefing: (p = {}) => get(`/briefing?${qs(p)}`), parse: (p) => post('/command/parse', p),
  };
}
