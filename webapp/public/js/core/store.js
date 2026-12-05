/**
 * On-device state: My plan (with undo), Saved collection, Guide history, personal interests, prefs.
 * Everything lives in localStorage under mochi.* keys (spec §8); nothing is sent anywhere.
 * Plan ids are the Android ids (acm-{conferenceId}-{sessionId}) so a plan can move between web and glasses.
 * `storage` is injectable (tests use a Map-backed shim).
 */
import { normalizeTheme } from './theme.js';

export const KEYS = {
  plan: 'mochi.plan.v1', plans: 'mochi.plans.v1', saved: 'mochi.saved.v1', savedSessions: 'mochi.saved-sessions.v1', history: 'mochi.history.v1', journal: 'mochi.journal.v1', context: 'mochi.context.v1', prefs: 'mochi.prefs.v1',
};

export const DEFAULT_PREFS = {
  theme: 'system', // 'system' | 'light' | 'dark'
  largeText: false, highContrast: false, reduceMotion: false,
  voiceInput: true, voiceInterruptions: true, recognitionLang: 'en-US',
  readAloud: 'voice', // 'always' | 'voice' (after voice input) | 'never'
  voiceURI: '', rate: 1, earcons: true,
  semantic: false, // search by meaning (Refs #38): opt-in, downloads the on-device model once
  clock: 'demo', demoDay: null, demoTime: null, // null = the edition's demo default (core/editions.js)
  edition: '', // '' = the deployment's default edition (config.js); otherwise an id from core/editions.js
  navOrder: 'auto', // top bar: 'auto' (Schedule first while the conference is on) | 'schedule' | 'standard'
  reminderLeadMin: 10, // minutes before a saved session to fire a push reminder
};

/** All keys in a Storage (window.localStorage) or a test shim with keys(). */
export function storageKeys(storage) {
  try {
    if (typeof storage.keys === 'function') return [...storage.keys()];
    const out = [];
    for (let i = 0; i < storage.length; i += 1) { const k = storage.key(i); if (k != null) out.push(k); }
    return out;
  } catch { return []; }
}
async function deleteMochiDatabases(idb) {
  if (!idb || typeof idb.databases !== 'function') return [];
  let dbs = [];
  try { dbs = await idb.databases(); } catch { return []; }
  const names = dbs.map((d) => d && d.name).filter((n) => n && /^mochi/i.test(n));
  await Promise.all(names.map((n) => new Promise((resolve) => {
    try { const req = idb.deleteDatabase(n); req.onsuccess = req.onerror = req.onblocked = () => resolve(); } catch { resolve(); }
  })));
  return names;
}

export function createStore(storage = globalThis.localStorage, conferenceId = '') {
  const read = (k, fallback) => { try { const v = storage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };
  const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
  const listeners = new Set();
  const emit = (what) => { for (const fn of listeners) fn(what); };

  // mochi.plan.v1 holds the plan (Android payload shape) for the active conference; plans for other
  // conferences (e.g. after switching between the sandbox and CHI 2026) wait in mochi.plans.v1.
  const emptyPlan = (id) => ({ schemaVersion: '0.1.0', conference_id: String(id), session_ids: [], updated_at: null });
  let plan = read(KEYS.plan, null) || emptyPlan(conferenceId);
  const useConference = (id) => {
    id = String(id);
    if (plan.conference_id === id) return;
    const others = read(KEYS.plans, {});
    if (plan.conference_id && plan.session_ids.length) others[plan.conference_id] = plan;
    plan = others[id] || emptyPlan(id);
    delete others[id];
    write(KEYS.plans, others); write(KEYS.plan, plan); emit('plan');
  };
  if (conferenceId) useConference(conferenceId);
  {
    const raw = read(KEYS.prefs, {});
    if (raw && Object.keys(raw).length && normalizeTheme(raw.theme) !== raw.theme) {
      write(KEYS.prefs, { ...DEFAULT_PREFS, ...raw, theme: normalizeTheme(raw.theme) });
    }
  }
  let undoStack = [];
  const savePlan = (ids) => { plan = { ...plan, session_ids: [...new Set(ids)], updated_at: new Date().toISOString() }; write(KEYS.plan, plan); emit('plan'); };

  const api = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    useConference(id) { undoStack = []; useConference(id); },
    // ---- plan ----
    planIds: () => plan.session_ids.slice(),
    inPlan: (id) => plan.session_ids.includes(id),
    planPayload: () => ({ ...plan }),
    add(ids) { const add = [].concat(ids).filter((id) => !plan.session_ids.includes(id)); if (add.length) { undoStack.push({ type: 'plan', before: plan.session_ids.slice(), label: 'add' }); savePlan([...plan.session_ids, ...add]); } return add; },
    remove(ids, label = 'remove') { const rm = new Set([].concat(ids)); const before = plan.session_ids.slice(); if (!before.some((id) => rm.has(id))) return false; undoStack.push({ type: 'plan', before, label }); savePlan(before.filter((id) => !rm.has(id))); return true; },
    replace(removeIds, addIds) { const before = plan.session_ids.slice(); const rm = new Set([].concat(removeIds)); undoStack.push({ type: 'plan', before, label: 'replace' }); savePlan([...before.filter((id) => !rm.has(id)), ...[].concat(addIds)]); },
    canUndo: () => undoStack.length > 0,
    undo() { const last = undoStack.pop(); if (!last) return null; savePlan(last.before); return last.label; },
    clearPlan() { undoStack.push({ type: 'plan', before: plan.session_ids.slice(), label: 'clear' }); savePlan([]); },
    // ---- saved collection: {id, kind: 'session'|'item'|'reply', title, note, at} ----
    saved: () => read(KEYS.saved, []),
    isSaved: (id) => read(KEYS.saved, []).some((x) => x.id === id),
    save(entry) { const list = read(KEYS.saved, []).filter((x) => x.id !== entry.id); list.unshift({ ...entry, at: new Date().toISOString() }); write(KEYS.saved, list.slice(0, 500)); emit('saved'); },
    unsave(id) { write(KEYS.saved, read(KEYS.saved, []).filter((x) => x.id !== id)); emit('saved'); },
    clearSaved() { write(KEYS.saved, []); emit('saved'); },
    // ---- journal (Ask MoCHI as a logger): {id, at, type: 'note'|'badge'|'poster', text, photoId, match, example?} ----
    // The photos themselves are in IndexedDB (core/scan-photos.js); this list holds only their ids and the user's words.
    journal: () => read(KEYS.journal, []),
    addJournal(entry) { const e = { ...entry, at: entry.at || new Date().toISOString() }; write(KEYS.journal, [...read(KEYS.journal, []), e].slice(-1000)); emit('journal'); return e; },
    updateJournal(id, patch) { const list = read(KEYS.journal, []); const i = list.findIndex((x) => x.id === id); if (i < 0) return null; list[i] = { ...list[i], ...patch }; write(KEYS.journal, list); emit('journal'); return list[i]; },
    /** Put removed entries back (Undo), in time order with the rest. */
    restoreJournal(entries = []) { const ids = new Set(entries.map((e) => e.id)); const list = [...read(KEYS.journal, []).filter((x) => !ids.has(x.id)), ...entries].sort((x, y) => String(x.at || '').localeCompare(String(y.at || ''))); write(KEYS.journal, list.slice(-1000)); emit('journal'); return entries.length; },
    removeJournal(id) { const list = read(KEYS.journal, []); const hit = list.find((x) => x.id === id); if (!hit) return null; write(KEYS.journal, list.filter((x) => x.id !== id)); emit('journal'); return hit; },
    clearJournal() { write(KEYS.journal, []); emit('journal'); },
    // ---- Guide history: {q, mode: 'voice'|'text', a, at} ----
    history: () => read(KEYS.history, []),
    log(turn) { const list = read(KEYS.history, []); list.push({ ...turn, at: new Date().toISOString() }); write(KEYS.history, list.slice(-200)); emit('history'); },
    clearHistory() { write(KEYS.history, []); emit('history'); },
    // ---- personal context ----
    interests: () => read(KEYS.context, { interests: '' }).interests || '',
    setInterests(text) { write(KEYS.context, { interests: String(text || '').slice(0, 2000) }); emit('context'); },
    // ---- prefs ----
    prefs() {
      const p = { ...DEFAULT_PREFS, ...read(KEYS.prefs, {}) };
      p.theme = normalizeTheme(p.theme);
      return p;
    },
    setPrefs(patch) {
      const next = { ...api.prefs(), ...patch };
      next.theme = normalizeTheme(next.theme);
      write(KEYS.prefs, next);
      emit('prefs');
    },
    // ---- forget everything ----
    /**
     * Delete everything MoCHI keeps on this device, for every programme edition: the active plan (mochi.plan.v1) and
     * the plans of all other editions/conferences (mochi.plans.v1), saved items, saved sessions, Guide history, interests, settings,
     * plus any other mochi.* key (older versions, future keys). IndexedDB databases named mochi* are deleted too
     * (async; the returned promise resolves with their names). The OCR program files are not personal data and stay cached.
     */
    forgetAll({ idb = globalThis.indexedDB } = {}) {
      const keys = new Set(Object.values(KEYS));
      for (const k of storageKeys(storage)) if (/^mochi[.:_-]/i.test(k)) keys.add(k);
      for (const k of keys) { try { storage.removeItem(k); } catch { /* */ } }
      plan = emptyPlan(plan.conference_id); undoStack = [];
      emit('all');
      return deleteMochiDatabases(idb);
    },
  };
  return api;
}
