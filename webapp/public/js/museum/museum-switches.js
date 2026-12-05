/** Museum dock switches: two independent axes.
 *  VIEW (how):    "3d" (the museum building) | "details" (the same content as text and cards)
 *  CONTENT (what): "works" (papers by type, with counts) | "streams" (topic trends over time)
 *  Each switch keeps its own value when the other one flips.
 */

export const MUSEUM_VIEWS = Object.freeze(["3d", "details"]);
export const MUSEUM_CONTENTS = Object.freeze(["works", "streams"]);
export const DEFAULT_MUSEUM_STATE = Object.freeze({ view: "3d", content: "works" });

export function normalizeView(view) {
  return view === "details" ? "details" : "3d";
}

export function normalizeContent(content) {
  return content === "streams" ? "streams" : "works";
}

/** The Details panel is open exactly when VIEW is "details". */
export function panelOpenFor(view) {
  return normalizeView(view) === "details";
}

/** The streams layer is on exactly when CONTENT is "streams". */
export function streamsOnFor(content) {
  return normalizeContent(content) === "streams";
}

/** Arrow / Home / End on a two-option switch. Returns the new value, or null when the key is not handled. */
export function nextSwitchValue(values, current, key) {
  if (!Array.isArray(values) && !Object.isFrozen(values)) return null;
  const i = Math.max(0, values.indexOf(current));
  if (key === "Home") return values[0];
  if (key === "End") return values[values.length - 1];
  if (key === "ArrowRight" || key === "ArrowDown") return values[Math.min(values.length - 1, i + 1)];
  if (key === "ArrowLeft" || key === "ArrowUp") return values[Math.max(0, i - 1)];
  return null;
}

/** Restore from an in-session stash (browser Back). Older stashes only knew panelOpen / evolutionMode. */
export function stateFromStash(stash) {
  if (!stash || typeof stash !== "object") return { ...DEFAULT_MUSEUM_STATE };
  if (stash.museumView || stash.museumContent) {
    return { view: normalizeView(stash.museumView), content: normalizeContent(stash.museumContent) };
  }
  return {
    view: stash.panelOpen ? "details" : "3d",
    content: stash.evolutionMode ? "streams" : "works",
  };
}

/** Streams cannot play over the intro assembly, so the intro always runs on 3D + Works. */
export function introState() {
  return { ...DEFAULT_MUSEUM_STATE };
}

/** New visits and the end of the intro open the built Museum in Works. */
export function appState() {
  return { ...DEFAULT_MUSEUM_STATE };
}
