/**
 * Animated keyword/name examples with a blinking caret. The aria-hidden overlay never changes the query value;
 * the visible label remains the accessible name. Stops on focus and cleans up when the view is unmounted.
 */
export const TYPER_WORDS = ['accessibility', 'researcher name'];
/** Shown instead of the animation with reduced motion. */
export const TYPER_STATIC = 'Keyword or name';
export const TYPE_MS = 140;
export const DELETE_MS = 45;
export const PAUSE_MS = 850;

/**
 * One loop of placeholder frames: each word typed letter by letter, held, then deleted back to empty.
 * Returns [{ text, wait }]: show `text`, then wait `wait` ms before the next frame.
 */
export function placeholderFrames(words = TYPER_WORDS, { type = TYPE_MS, del = DELETE_MS, pause = PAUSE_MS } = {}) {
  const frames = [];
  for (const word of words) {
    const chars = [...String(word || '')];
    if (!chars.length) continue;
    for (let i = 1; i <= chars.length; i++) frames.push({ text: chars.slice(0, i).join(''), wait: i === chars.length ? pause : type });
    for (let i = chars.length - 1; i >= 0; i--) frames.push({ text: chars.slice(0, i).join(''), wait: del });
  }
  return frames;
}

/**
 * Animate examples over `input` until `signal` aborts. Stops (and clears the placeholder) on focus, resumes on blur
 * when the field is empty, pauses while the tab is hidden or the field has text. Reduced motion: "Keyword or name" with
 * a blinking orange cursor before it.
 */
export function startPlaceholderTyper(input, { signal, reduced = false, frames = placeholderFrames() } = {}) {
  if (!input || signal?.aborted) return;
  const overlay = document.createElement('span');
  overlay.className = 'cn-typing-example';
  overlay.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  overlay.append(text);
  input.parentElement.append(overlay);
  const position = () => {
    overlay.style.left = `${input.offsetLeft}px`;
    overlay.style.top = `${input.offsetTop}px`;
    overlay.style.height = `${input.offsetHeight}px`;
    overlay.style.maxWidth = `${input.clientWidth}px`;
  };
  const resize = new ResizeObserver(position);
  resize.observe(input);
  const opts = signal ? { signal } : undefined;
  signal?.addEventListener('abort', () => { resize.disconnect(); overlay.remove(); delete input.value; }, { once: true });
  // Text put in by code (Saved authors, a Circles handoff, a suggestion) fires no input event: watch the value itself,
  // so the example never sits on top of real text.
  let onValue = () => {};
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (native?.set) Object.defineProperty(input, 'value', { configurable: true, get() { return native.get.call(this); }, set(v) { native.set.call(this, v); onValue(); } });
  if (reduced || !frames.length) {
    // No examples: a blinking orange cursor before "Keyword or name", inviting a keyword or a name. Once the field
    // has focus, its own (orange) caret and the placeholder take over.
    overlay.classList.add('is-static');
    text.textContent = TYPER_STATIC;
    const sync = () => {
      const show = !input.value && document.activeElement !== input;
      overlay.hidden = !show;
      input.placeholder = show ? '' : TYPER_STATIC;
      if (show) position();
    };
    input.addEventListener('focus', sync, opts);
    input.addEventListener('blur', sync, opts);
    input.addEventListener('input', sync, opts);
    onValue = sync;
    sync();
    return;
  }
  let timer = 0, at = 0;
  const stop = ({ clear = false } = {}) => { clearTimeout(timer); timer = 0; if (clear) { input.placeholder = ''; overlay.hidden = true; } };
  const step = () => {
    timer = 0;
    // Text put in without typing (a Circles handoff, See connections) also stops it; focus / blur start it again.
    if (signal?.aborted || !input.isConnected || input.value) { overlay.hidden = true; return; }
    const f = frames[at];
    at = (at + 1) % frames.length;
    input.placeholder = '';
    text.textContent = f.text;
    overlay.hidden = false;
    position();
    timer = setTimeout(step, f.wait);
  };
  const start = () => {
    if (timer || signal?.aborted || input.value || document.hidden || document.activeElement === input) return;
    step();
  };
  input.addEventListener('focus', () => stop({ clear: true }), opts);
  input.addEventListener('blur', () => { if (!input.value) start(); }, opts);
  input.addEventListener('input', () => { if (input.value) stop({ clear: true }); }, opts);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else start(); }, opts);
  signal?.addEventListener('abort', () => stop(), { once: true });
  onValue = () => { if (input.value) stop({ clear: true }); else if (document.activeElement !== input) start(); };
  start();
}
