/**
 * Voice in and out, using only what the phone's browser already has (Yun, 26 Nov: no real-time streaming).
 * - Input: Web Speech API SpeechRecognition (one utterance, interim captions, 15 s limit like VoiceCapture.kt).
 *   Where it is missing (e.g. Firefox, some in-app browsers), the keyboard's own dictation key still works in the
 *   command field, so every command can be typed or dictated.
 * - Output: speechSynthesis with the chosen voice and rate (0.75-2x), sentence by sentence so captions can follow.
 * - Earcons: short Web Audio tones with the glasses' meanings (InteractionSound.kt): mic open/closed, confirmed, canceled.
 */
export const LIMIT_MS = 15000;

export function recognitionSupported() {
  return Boolean(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);
}

/** Engine disclosure for the listening sheet (spec V5 / Q1). */
export function engineName() {
  const ua = navigator.userAgent || '';
  if (/CriOS|Chrome|Edg\//.test(ua) && !/Safari\/(?!537)/.test(ua)) return "your browser's speech service (Chrome sends audio to Google)";
  if (/Safari/.test(ua) && !/Chrome/.test(ua)) return "your phone's speech recognition (Apple; on-device where supported)";
  return "your browser's speech service";
}

/**
 * Start one recognition. Callbacks: onInterim(text), onFinal(text), onEnd(reason), onError(code).
 * Returns { stop(send=true), cancel() }.
 */
export function listen({ lang = 'en-US', onInterim, onFinal, onEnd, onError } = {}) {
  const Rec = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!Rec) { onError?.('unsupported'); return { stop() {}, cancel() {} }; }
  const rec = new Rec();
  rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
  let finalText = ''; let latest = ''; let done = false; let discard = false;
  const timer = setTimeout(() => stop(true), LIMIT_MS);
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i += 1) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    latest = (finalText + interim).trim();
    onInterim?.(latest);
  };
  rec.onerror = (e) => { if (!discard) onError?.(e.error || 'error'); };
  rec.onend = () => {
    clearTimeout(timer);
    if (done) return; done = true;
    const text = (finalText || latest).trim();
    if (!discard && text) onFinal?.(text);
    onEnd?.(discard ? 'canceled' : (text ? 'sent' : 'empty'));
  };
  function stop(send = true) { discard = !send; try { rec.stop(); } catch { /* already stopped */ } }
  try { rec.start(); } catch (e) { clearTimeout(timer); onError?.('start-failed'); }
  return { stop, cancel: () => stop(false) };
}

// ---- speech output ----
// Read-aloud with Pause / Resume / Stop. Text is spoken one sentence (or shorter chunk) at a time, so
// - captions can follow the current sentence,
// - Chrome's ~15 s utterance cut-off is avoided, and
// - Resume can restart from the current sentence where the browser's own pause()/resume() is unreliable
//   (iOS Safari, Android browsers: pause() is ignored or resume() never fires). There, Pause = cancel and remember
//   the sentence; Resume = speak again from the start of that sentence.
export function synthesisSupported() { return 'speechSynthesis' in globalThis && 'SpeechSynthesisUtterance' in globalThis; }
export function voices() { return synthesisSupported() ? speechSynthesis.getVoices() : []; }

const SILENT_SWITCH_HINT = 'If you hear nothing, check the Silent / Ring switch on the side of the iPhone and that the volume is up.';
export function silentSwitchHint() { return SILENT_SWITCH_HINT; }

let audioCtx = null;
let voicesListenerBound = false;

function bindVoicesListener() {
  if (voicesListenerBound || !synthesisSupported()) return;
  voicesListenerBound = true;
  try { speechSynthesis.addEventListener('voiceschanged', () => { try { speechSynthesis.getVoices(); } catch { /* */ } }); } catch { /* */ }
  try { speechSynthesis.onvoiceschanged = () => { try { speechSynthesis.getVoices(); } catch { /* */ } }; } catch { /* */ }
}

/** Unlock speechSynthesis + AudioContext inside a user gesture (iOS Safari). Speak a silent utterance and keep voices loaded. */
export function unlockSpeech() {
  bindVoicesListener();
  let ok = false;
  if (synthesisSupported()) {
    try { speechSynthesis.getVoices(); } catch { /* */ }
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      u.rate = 1;
      u.lang = 'en-US';
      speechSynthesis.speak(u);
      ok = true;
    } catch { /* */ }
  }
  try {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (Ctx) {
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      ok = true;
    }
  } catch { /* */ }
  return ok;
}

export function outputAudioContext() { return audioCtx; }
export function splitSentences(text) {
  return String(text || '').replace(/\s+/g, ' ').match(/[^.!?]+(?:[.!?]+|$)/g)?.map((s) => s.trim()).filter(Boolean) || [];
}

export const MAX_CHUNK = 180;
/** Break one long sentence into chunks of at most `max` chars, preferring , ; : then spaces. */
export function chunkSentence(sentence, max = MAX_CHUNK) {
  const out = [];
  let rest = String(sentence || '').trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
    cut = cut > max * 0.4 ? cut + 1 : head.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
/** Sentences -> [{ text, sentence }] where `sentence` is the index of the caption sentence it belongs to. */
export function toChunks(sentences, max = MAX_CHUNK) {
  const list = Array.isArray(sentences) ? sentences : splitSentences(sentences);
  return list.flatMap((t, i) => chunkSentence(t, max).map((text) => ({ text, sentence: i })));
}

/** True where speechSynthesis.pause()/resume() can be trusted (desktop browsers). */
export function nativePauseReliable(ua = globalThis.navigator?.userAgent || '', touchPoints = globalThis.navigator?.maxTouchPoints || 0) {
  const iOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1); // iPadOS reports as a Mac
  return !iOS && !/Android/.test(ua);
}

let speakingToken = 0;
let cur = null; // { chunks, i, voice, rate, lang, onSentence, onDone, resolve, state, mode, timer }
const listeners = new Set();
/** Subscribe to read-aloud state: fn({ state: 'idle'|'speaking'|'paused', index, total, text }). Returns unsubscribe. */
export function onSpeechState(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function speechState() {
  if (!cur) return { state: 'idle', index: -1, total: 0, text: '' };
  const c = cur.chunks[Math.min(cur.i, cur.chunks.length - 1)];
  return { state: cur.state, index: c ? c.sentence : -1, total: cur.total, text: c ? c.text : '' };
}
function emit() { const st = speechState(); for (const fn of listeners) { try { fn(st); } catch { /* listener error */ } } }
function clearTimer() { if (cur?.timer) { clearTimeout(cur.timer); cur.timer = null; } if (cur?.startWatch) { clearTimeout(cur.startWatch); cur.startWatch = null; } }
function cancelEngine() { try { speechSynthesis.cancel(); } catch { /* */ } }

function finish(completed) {
  if (!cur) return;
  const c = cur; clearTimer(); cur = null;
  c.onDone?.(completed);
  c.resolve(completed);
  emit();
}

function playFrom(i, { afterCancel = false } = {}) {
  const c = cur; if (!c) return;
  const token = ++speakingToken;
  c.i = i; c.state = 'speaking'; c.mode = 'chunks';
  const step = () => {
    if (token !== speakingToken || cur !== c || c.state !== 'speaking') return;
    if (c.i >= c.chunks.length) { finish(true); return; }
    const chunk = c.chunks[c.i];
    const u = new SpeechSynthesisUtterance(chunk.text);
    if (c.voice) { u.voice = c.voice; u.lang = c.voice.lang; } else u.lang = c.lang;
    u.rate = c.rate;
    let started = false;
    const idx = c.i;
    clearTimeout(c.startWatch);
    c.startWatch = setTimeout(() => {
      if (token !== speakingToken || cur !== c || c.state !== 'speaking' || started || c.i !== idx) return;
      c.blocked = true;
      c.onBlocked?.();
    }, 1200);
    u.onstart = () => {
      started = true;
      clearTimeout(c.startWatch);
      c.startWatch = null;
      if (token === speakingToken) c.onSentence?.(chunk.sentence);
    };
    const advance = () => { if (token !== speakingToken || cur !== c || c.state !== 'speaking') return; clearTimeout(c.startWatch); c.startWatch = null; c.i += 1; emit(); step(); };
    u.onend = advance; u.onerror = advance;
    c.onSentence?.(chunk.sentence);
    speechSynthesis.speak(u);
  };
  emit();
  // iOS Safari drops an utterance queued in the same tick as cancel(); give it a moment.
  if (afterCancel) c.timer = setTimeout(() => { c.timer = null; step(); }, 60); else step();
}

/**
 * Speak sentences in order. onSentence(i) fires as each caption sentence starts; onDone(completed) fires once, when
 * speech finishes (true) or is stopped (false). Resolves with the same value. prefs: { voiceURI, rate, lang }
 */
export function speak(sentences, { voiceURI = '', rate = 1, lang = 'en-US', onSentence, onDone, onBlocked } = {}) {
  const list = Array.isArray(sentences) ? sentences : splitSentences(sentences);
  const hadSpeech = Boolean(cur) || (synthesisSupported() && (speechSynthesis.speaking || speechSynthesis.pending));
  stopSpeaking();
  if (!synthesisSupported() || !list.length) { onDone?.(false); return Promise.resolve(false); }
  bindVoicesListener();
  return new Promise((resolve) => {
    cur = {
      chunks: toChunks(list), total: list.length, i: 0, state: 'speaking', mode: 'chunks', timer: null, blocked: false,
      voice: voices().find((v) => v.voiceURI === voiceURI) || null,
      rate: Math.min(2, Math.max(0.75, Number(rate) || 1)), lang, onSentence, onDone, onBlocked, resolve,
    };
    playFrom(0, { afterCancel: hadSpeech });
  });
}

/** Pause read-aloud. Uses the browser's pause() where reliable, else cancels and remembers the sentence. */
export function pauseSpeaking() {
  const c = cur; if (!c || c.state !== 'speaking') return false;
  clearTimer();
  c.state = 'paused';
  if (nativePauseReliable()) {
    c.mode = 'native';
    try { speechSynthesis.pause(); } catch { /* */ }
    // Some engines ignore pause() silently: fall back to cancel + remember.
    c.timer = setTimeout(() => {
      c.timer = null;
      if (cur === c && c.state === 'paused' && c.mode === 'native' && !speechSynthesis.paused) { c.mode = 'chunks'; speakingToken += 1; cancelEngine(); }
    }, 300);
  } else {
    c.mode = 'chunks';
    speakingToken += 1; // the cancelled utterance's onend must not advance
    cancelEngine();
  }
  emit();
  return true;
}

/** Resume after pauseSpeaking(): native resume() if that is how it paused (checked), else restart the current sentence. */
export function resumeSpeaking() {
  const c = cur; if (!c || c.state !== 'paused') return false;
  clearTimer();
  if (c.mode === 'native') {
    c.state = 'speaking';
    try { speechSynthesis.resume(); } catch { /* */ }
    emit();
    c.timer = setTimeout(() => {
      c.timer = null;
      if (cur === c && c.state === 'speaking' && (speechSynthesis.paused || !speechSynthesis.speaking)) { cancelEngine(); playFrom(c.i, { afterCancel: true }); }
    }, 400);
  } else {
    cancelEngine();
    playFrom(c.i, { afterCancel: true });
  }
  return true;
}
export function toggleSpeaking() { return cur?.state === 'paused' ? resumeSpeaking() : pauseSpeaking(); }

export function stopSpeaking() {
  speakingToken += 1;
  if (synthesisSupported()) { cancelEngine(); try { if (speechSynthesis.paused) speechSynthesis.resume(); } catch { /* */ } cancelEngine(); }
  finish(false);
}
export function isSpeaking() { return Boolean(cur) && cur.state === 'speaking'; }

// ---- earcons ----
let ctx = null;
const TONES = {
  open: [[660, 0.07], [880, 0.09]], closed: [[880, 0.07], [660, 0.09]], confirmed: [[523, 0.08], [784, 0.12]],
  canceled: [[440, 0.1], [330, 0.12]], working: [[600, 0.05]],
};
export function earcon(kind, enabled = true) {
  if (!enabled || !TONES[kind]) return;
  try {
    ctx = ctx || audioCtx || new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    audioCtx = ctx;
    if (ctx.state === 'suspended') ctx.resume();
    let t = ctx.currentTime;
    for (const [f, d] of TONES[kind]) {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + d + 0.02);
      t += d;
    }
  } catch { /* audio blocked */ }
}
