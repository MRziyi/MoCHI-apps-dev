/** Museum intro gesture caption helpers.
 *  OrbitControls in this app keep the library defaults:
 *    touches: ONE = rotate (orbit / tilt), TWO = dolly + pan (pinch zoom and move)
 *    mouse: left-drag = rotate, wheel = zoom (dolly), right-drag = pan
 */

export const GESTURE_CAPTION_HOLD_MS = 3000;
export const GESTURE_CAPTION_FADE_MS = 280;

/** Touch / coarse-pointer wording. Kept short so it can sit on one line at 360px, two at most. */
export const GESTURE_CAPTION_TOUCH = "Two fingers: move or zoom · One finger: rotate";

/** Fine pointer, no touch. */
export const GESTURE_CAPTION_POINTER = "Drag to rotate, scroll to zoom";

export function isTouchMuseumInput({ pointerCoarse = false, maxTouchPoints = 0 } = {}) {
  return Boolean(pointerCoarse) || Number(maxTouchPoints) > 0;
}

export function gestureCaptionText(input = {}) {
  return isTouchMuseumInput(input) ? GESTURE_CAPTION_TOUCH : GESTURE_CAPTION_POINTER;
}

/** The two-finger prompt overlapped Overview / work-type chips during the intro
 *  animation (#231). It is never shown. The helper stays so existing callers
 *  keep a single eligibility check.
 */
export function gestureCaptionEligible({ introActive = false, detailsOpen = false, streamsOpen = false } = {}) {
  return false;
}

/**
 * Decide what the intro caption should do.
 * cycle: "pending" | "visible" | "autohidden" | "dismissed"
 * @returns {"show" | "keep" | "autohide" | "hide-immediate" | "stay-hidden"}
 */
export function gestureCaptionAction({
  eligible = false,
  cycle = "pending",
  now = 0,
  shownAt = 0,
  holdMs = GESTURE_CAPTION_HOLD_MS,
} = {}) {
  if (!eligible) return "hide-immediate";
  if (cycle === "autohidden" || cycle === "dismissed") return "stay-hidden";
  if (cycle === "visible") {
    if (shownAt != null && now - shownAt >= holdMs) return "autohide";
    return "keep";
  }
  return "show";
}
