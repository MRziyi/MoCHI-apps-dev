/** Museum landing: the demo gallery is the default page on every visit; Skip enters the Museum. */

export const MUSEUM_STREAMS_STORAGE_KEY = "chi_studio_museum_streams_v1";
export const ACTIVE_STREAMS_CACHE_KEY = "chi_museum_active_streams_v1";
export const INTRO_SEEN_KEY = "chi_museum_intro_seen_v1";
export const STUDIO_STATE_KEY = "chi23_26_theory_studio_state_v2";

/** True once this browser has skipped the intro or holds any Museum data. Unreadable storage counts as a first visit. */
export function hasSeenMuseum(storage) {
  try {
    if (storage.getItem(INTRO_SEEN_KEY) === "1") return true;
    const active = JSON.parse(storage.getItem(ACTIVE_STREAMS_CACHE_KEY) || "[]");
    if (Array.isArray(active) && active.length > 0) return true;
    const handoff = JSON.parse(storage.getItem(MUSEUM_STREAMS_STORAGE_KEY) || "{}");
    if (handoff && Object.keys(handoff).length > 0) return true;
    if (storage.getItem(STUDIO_STATE_KEY)) return true;
  } catch (_) {}
  return false;
}

/**
 * The demo gallery is the landing on every fresh Museum visit, including returning
 * visitors and reduced motion. The old prologue animation is no longer shown here,
 * so reduced motion is not a reason to skip: cards are posters, the carousel does
 * not auto-rotate, and a video plays only after the visitor opens a demo.
 * hasSeenMuseum / markMuseumSeen still record a Skip, but they do not hide the gallery.
 * Browser Back (session resume) is handled in museum-app.js and does not call this.
 */
export function shouldShowLanding(storage, { reducedMotion = false } = {}) {
  return true;
}

export function markMuseumSeen(storage) {
  try { storage.setItem(INTRO_SEEN_KEY, "1"); } catch (_) {}
}

/** Seconds of prologue text before the tower starts ("Prologue, lights on + counts" design). */
export const PROLOGUE_S = 6.2;

/**
 * What the prologue shows t seconds in: "0" the title, "1".."3" that many paragraphs, "out" fading away.
 * Timings are the design's (1.3 s, 2.5 s, 3.7 s, out at 5.9 s).
 */
export function prologueStep(t) {
  const s = Number(t) || 0;
  if (s >= 5.9) return "out";
  if (s >= 3.7) return "3";
  if (s >= 2.5) return "2";
  if (s >= 1.3) return "1";
  return "0";
}

/** Traced once after the first Skip to show how a topic grows. Not saved. */
export const EXAMPLE_TRACE_QUERY = "UIUC";

/** "UIUC" -> ["U", "UI", "UIU", "UIUC"]: the frames of the typing animation. */
export function typeSteps(text) {
  const chars = [...String(text || "")];
  return chars.map((_, i) => chars.slice(0, i + 1).join(""));
}

/** The demo, one caption at a time. The diamond and the ball get a beat only when the example shows them. */
export function demoBeats({ papers = 0, bridges = 0 } = {}) {
  return [
    { id: "streams", caption: "Each stream follows one research area across the years.", ms: 3000 },
    { id: "search", caption: "Use the search bar to trace your own.", ms: 2400 },
    { id: "trace", caption: "See how your search connects research across the years.", ms: 1800 },
    papers > 0 && { id: "papers", caption: "Each diamond represents a research paper.", ms: 2600 },
    bridges > 0 && { id: "bridges", caption: "Each circle shows where different research topics connect.", ms: 2600 },
    { id: "handoff", caption: "What are you curious about? Start exploring.", ms: 0 },
  ].filter(Boolean);
}

/**
 * Streams taken off the tower with Hide (#263 Edit) survive a reload. The key starts with "mochi." so Settings →
 * Forget everything deletes it, like the other view settings; the chi_museum_* keys (intro seen, traced streams)
 * are left alone by Forget everything, as before. Unreadable or odd storage reads as "nothing hidden".
 */
export const HIDDEN_STREAMS_KEY = "mochi.museumHiddenStreams";
const MAX_HIDDEN = 64;

export function readHiddenStreams(storage) {
  try {
    const arr = JSON.parse(storage?.getItem(HIDDEN_STREAMS_KEY) || "[]");
    if (!Array.isArray(arr)) return [];
    return [...new Set(arr.filter((x) => typeof x === "string" && x && x.length <= 200))].slice(0, MAX_HIDDEN);
  } catch (_) {
    return [];
  }
}

export function writeHiddenStreams(storage, ids) {
  try {
    const list = [...new Set([...(ids || [])].filter((x) => typeof x === "string" && x))].slice(0, MAX_HIDDEN);
    if (list.length) storage?.setItem(HIDDEN_STREAMS_KEY, JSON.stringify(list));
    else storage?.removeItem(HIDDEN_STREAMS_KEY);
    return list;
  } catch (_) {
    return [];
  }
}
