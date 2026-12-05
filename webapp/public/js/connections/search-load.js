/** Non-blocking Connections search loading: timeout, retry copy, and abort helpers. */

export const SEARCH_TIMEOUT_MS = 15000;
export const FINDING_STATUS = 'Finding connections…';
export const TOO_LONG_STATUS = 'Taking too long';

/** Status-line HTML for a stalled search. The Retry button is a real control (44px in CSS). */
export function tooLongHtml() {
  return `${TOO_LONG_STATUS} · <button type="button" class="cn-retry" data-cn-retry>Retry</button>`;
}

/**
 * Abort when `ms` elapses, or sooner if `signal` aborts.
 * `timedOut` is true only when the timer fires (not when the parent cancels).
 */
export function attachTimeout(signal, { ms = SEARCH_TIMEOUT_MS, onTimeout } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener?.('abort', onAbort);
  const timer = setTimeout(() => {
    if (controller.signal.aborted) return;
    timedOut = true;
    controller.abort();
    onTimeout?.();
  }, ms);
  return {
    signal: controller.signal,
    get timedOut() { return timedOut; },
    clear() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
    },
  };
}
