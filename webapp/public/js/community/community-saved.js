/**
 * On-device store of speed-dating matches the user has explicitly saved,
 * and of matches they have dismissed from the list. Keyed per selected
 * person. No server, no account.
 *
 * mochi.community.saved.v1 used to auto-save every batch when the user
 * tapped Next 5. Those entries were not a deliberate save, so
 * migrateAutoSavedDates() clears them once (flag: mochi.community.saved.cleared.v2).
 */
export const SAVED_DATES_KEY = 'mochi.community.saved.v1';
export const SAVED_MIGRATION_KEY = 'mochi.community.saved.cleared.v2';
export const DISMISSED_DATES_KEY = 'mochi.community.dismissed.v1';
export const DATE_BATCH = 5;

function readMap(store, key) {
  try {
    const raw = store?.getItem?.(key);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function writeMap(store, key, data) {
  try { store?.setItem?.(key, JSON.stringify(data)); } catch { /* private mode or quota */ }
}

function listFor(map, personKey) {
  const keys = map[personKey];
  return Array.isArray(keys) ? keys.filter((k) => typeof k === 'string' && k) : [];
}

/** One-time: drop auto-saved v1 entries. Later manual saves are kept. */
export function migrateAutoSavedDates(store = globalThis.localStorage) {
  try {
    if (store?.getItem?.(SAVED_MIGRATION_KEY) === '1') {
      return { cleared: false, already: true };
    }
    const raw = store?.getItem?.(SAVED_DATES_KEY);
    let hadData = false;
    if (raw) {
      try {
        const data = JSON.parse(raw);
        hadData = Boolean(data && typeof data === 'object' && !Array.isArray(data) && Object.values(data).some((v) => Array.isArray(v) && v.length));
      } catch {
        hadData = raw !== '' && raw !== '{}';
      }
    }
    if (hadData) writeMap(store, SAVED_DATES_KEY, {});
    store?.setItem?.(SAVED_MIGRATION_KEY, '1');
    return { cleared: hadData, already: false };
  } catch {
    return { cleared: false, already: false };
  }
}

export function loadSavedDates(store = globalThis.localStorage) {
  return readMap(store, SAVED_DATES_KEY);
}

export function getSavedKeys(personKey, store = globalThis.localStorage) {
  return listFor(loadSavedDates(store), personKey);
}

export function addSavedKeys(personKey, keys, store = globalThis.localStorage) {
  const incoming = (Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k);
  const all = loadSavedDates(store);
  const prev = listFor(all, personKey);
  const seen = new Set(prev);
  const next = prev.slice();
  for (const k of incoming) {
    if (!seen.has(k)) { seen.add(k); next.push(k); }
  }
  all[personKey] = next;
  writeMap(store, SAVED_DATES_KEY, all);
  return next;
}

export function removeSavedKey(personKey, key, store = globalThis.localStorage) {
  const all = loadSavedDates(store);
  const next = listFor(all, personKey).filter((k) => k !== key);
  if (next.length) all[personKey] = next;
  else delete all[personKey];
  writeMap(store, SAVED_DATES_KEY, all);
  return next;
}

export function loadDismissedDates(store = globalThis.localStorage) {
  return readMap(store, DISMISSED_DATES_KEY);
}

export function getDismissedKeys(personKey, store = globalThis.localStorage) {
  return listFor(loadDismissedDates(store), personKey);
}

export function addDismissedKeys(personKey, keys, store = globalThis.localStorage) {
  const incoming = (Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k);
  const all = loadDismissedDates(store);
  const prev = listFor(all, personKey);
  const seen = new Set(prev);
  const next = prev.slice();
  for (const k of incoming) {
    if (!seen.has(k)) { seen.add(k); next.push(k); }
  }
  all[personKey] = next;
  writeMap(store, DISMISSED_DATES_KEY, all);
  return next;
}

export function removeDismissedKey(personKey, key, store = globalThis.localStorage) {
  const all = loadDismissedDates(store);
  const next = listFor(all, personKey).filter((k) => k !== key);
  if (next.length) all[personKey] = next;
  else delete all[personKey];
  writeMap(store, DISMISSED_DATES_KEY, all);
  return next;
}

export function filterDismissed(pool, dismissedKeys) {
  const skip = new Set(dismissedKeys || []);
  return (pool || []).filter((m) => m?.other?.key && !skip.has(m.other.key));
}

/** Index of the first batch that still has an unsaved match, or the last batch if all are saved. */
export function nextBatchIndex(pool, savedKeys, batchSize = DATE_BATCH) {
  const saved = new Set(savedKeys || []);
  const firstNew = (pool || []).findIndex((m) => !saved.has(m.other?.key));
  if (!pool?.length) return 0;
  if (firstNew === -1) return Math.floor((pool.length - 1) / batchSize);
  return Math.floor(firstNew / batchSize);
}

export function batchRange(batch, total, batchSize = DATE_BATCH) {
  const start = total ? batch * batchSize + 1 : 0;
  const end = Math.min((batch + 1) * batchSize, total);
  return { start, end, total, hasMore: end < total, hasPrev: batch > 0 && total > 0 };
}

/**
 * The "Recommended Pairs" map (issue #90): every match shown for a person stays on their map, on this device only.
 * Keyed per selected person, in the order people joined. Capped so a long session stays light.
 */
export const MAP_KEYS_KEY = 'mochi.community.map.v1';
export const MAP_LIMIT = 60;

export function getMapKeys(personKey, store = globalThis.localStorage) {
  return listFor(readMap(store, MAP_KEYS_KEY), personKey);
}

/** Add keys in order; returns { keys, added } where added are the ones not on the map before. */
export function addMapKeys(personKey, keys, store = globalThis.localStorage) {
  const all = readMap(store, MAP_KEYS_KEY);
  const prev = listFor(all, personKey);
  const seen = new Set(prev);
  const added = [];
  for (const k of Array.isArray(keys) ? keys : []) {
    if (typeof k === 'string' && k && !seen.has(k)) { seen.add(k); added.push(k); }
  }
  let next = prev.concat(added);
  if (next.length > MAP_LIMIT) next = next.slice(next.length - MAP_LIMIT);
  all[personKey] = next;
  writeMap(store, MAP_KEYS_KEY, all);
  return { keys: next, added };
}

export function removeMapKey(personKey, key, store = globalThis.localStorage) {
  const all = readMap(store, MAP_KEYS_KEY);
  all[personKey] = listFor(all, personKey).filter((k) => k !== key);
  writeMap(store, MAP_KEYS_KEY, all);
  return all[personKey];
}

export function resetMapKeys(personKey, keys = [], store = globalThis.localStorage) {
  const all = readMap(store, MAP_KEYS_KEY);
  all[personKey] = (Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k).slice(-MAP_LIMIT);
  writeMap(store, MAP_KEYS_KEY, all);
  return all[personKey];
}

/** Matches the user wants to meet for coffee (the cup on the pair card), per selected person, on this device only. */
export const COFFEE_KEY = 'mochi.community.coffee.v1';

export function getCoffeeKeys(personKey, store = globalThis.localStorage) {
  return listFor(readMap(store, COFFEE_KEY), personKey);
}

/** Turn coffee on or off for one match; returns the new list. */
export function toggleCoffeeKey(personKey, key, store = globalThis.localStorage) {
  const all = readMap(store, COFFEE_KEY);
  const prev = listFor(all, personKey);
  all[personKey] = prev.includes(key) ? prev.filter((k) => k !== key) : prev.concat(key);
  writeMap(store, COFFEE_KEY, all);
  return all[personKey];
}

/**
 * People the user connected to a centre person ("Connect more people") and people added to the map from a pair
 * card's "works with" list, per centre person, on this device only. Kept so going to someone else's network and
 * back (or reloading) shows the same network.
 */
export const CONNECTED_KEY = 'mochi.community.connected.v1';
export const ADDED_KEY = 'mochi.community.added.v1';

export function getConnectedKeys(personKey, store = globalThis.localStorage) {
  return listFor(readMap(store, CONNECTED_KEY), personKey);
}
export function setConnectedKeys(personKey, keys = [], store = globalThis.localStorage) {
  const all = readMap(store, CONNECTED_KEY);
  const list = [...new Set((Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && k && k !== personKey))];
  if (list.length) all[personKey] = list; else delete all[personKey];
  writeMap(store, CONNECTED_KEY, all);
  return list;
}
export function getAddedKeys(personKey, store = globalThis.localStorage) {
  return listFor(readMap(store, ADDED_KEY), personKey);
}
export function addAddedKey(personKey, key, store = globalThis.localStorage) {
  const all = readMap(store, ADDED_KEY);
  const prev = listFor(all, personKey);
  all[personKey] = prev.includes(key) ? prev : prev.concat(key).slice(-MAP_LIMIT);
  writeMap(store, ADDED_KEY, all);
  return all[personKey];
}

/** OpenAlex citation results per centre person (a cache, so the lookup is not repeated), newest last, at most 20. */
export const CITATIONS_KEY = 'mochi.community.citations.v1';
export const OPENALEX_KEY_KEY = 'mochi.openalex.key.v1';

export function getCitations(personKey, store = globalThis.localStorage) {
  const v = readMap(store, CITATIONS_KEY)[personKey];
  return v && typeof v === 'object' && Array.isArray(v.citedBy) && Array.isArray(v.cites) ? v : null;
}
export function setCitations(personKey, value, store = globalThis.localStorage) {
  const all = readMap(store, CITATIONS_KEY);
  delete all[personKey];
  all[personKey] = value;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - 20))) delete all[k];
  writeMap(store, CITATIONS_KEY, all);
  return value;
}
export function getOpenAlexKey(store = globalThis.localStorage) {
  try { return store?.getItem?.(OPENALEX_KEY_KEY) || ''; } catch { return ''; }
}
export function setOpenAlexKey(key, store = globalThis.localStorage) {
  try { if (key) store?.setItem?.(OPENALEX_KEY_KEY, key); else store?.removeItem?.(OPENALEX_KEY_KEY); } catch { /* private mode */ }
}
/** Remove any stored OpenAlex key from the given stores (default: local and session). Never logs the value. */
export function clearStoredOpenAlexKey(stores = [globalThis.localStorage, globalThis.sessionStorage]) {
  for (const store of stores) {
    if (!store) continue;
    try { setOpenAlexKey('', store); } catch { /* private mode */ }
  }
}
