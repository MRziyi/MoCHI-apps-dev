/**
 * Ask MoCHI voice conversation: OpenAI Realtime (gpt-realtime-2) over WebRTC when configured,
 * otherwise a hands-free listening loop (Web Speech STT → /api/v1/ask → speechSynthesis).
 * Must be opened from a user gesture (iOS Safari: mic permission + audio unlock).
 */
import * as S from '../speech.js';
import { auth } from './sign-in.js';
import { askGreetingText, greetingResponseEvent, takeHeadsetTip } from './ask-greeting.js';
import { isVoiceSignInDenied, openVoiceSignInPrompt, VOICE_SIGN_IN_CODE } from './voice-gate.js';


function api(path) { return `api/v1${path}`; }

/**
 * Microphone request for every voice session (#282): ask the browser for its echo canceller, noise suppression and
 * gain control, so MoCHI's own voice from the phone speaker is not heard back as the attendee speaking.
 */
export function micConstraints() {
  return { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
}

/** Give each speaker a turn when interruptions are off. Prefer WebRTC playback events to transcript timing. */
function createPlaybackGate(setOpen) {
  let held = false;
  let bufferEvents = false;
  let tail = null;
  let watchdog = null;
  const apply = (on) => { if (on === held) return; held = on; setOpen?.(!on); };
  const open = () => {
    if (tail) { clearTimeout(tail); tail = null; }
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    apply(false);
  };
  const hold = () => {
    if (tail) { clearTimeout(tail); tail = null; }
    if (!held) watchdog = setTimeout(() => { watchdog = null; open(); }, 60000); // Recover if the provider never sends a playback stop.
    apply(true);
  };
  const release = ({ now = false } = {}) => {
    if (!held) return;
    if (now) { open(); return; }
    if (tail) clearTimeout(tail);
    tail = setTimeout(() => { tail = null; open(); }, 350); // Let the speaker’s echo fade before listening.
  };
  return {
    handle(msg) {
      const type = msg?.type || '';
      if (type === 'output_audio_buffer.started') { bufferEvents = true; hold(); return; }
      if (type === 'output_audio_buffer.stopped' || type === 'output_audio_buffer.cleared') { bufferEvents = true; release(); return; }
      if (bufferEvents) return;
      if (type === 'response.output_audio.delta' || type === 'response.output_audio_transcript.delta') hold();
      else if (type === 'response.done') release();
    },
    hold,
    release,
    get held() { return held; },
  };
}

function voiceMicControl(mic, allowInterruptions) {
  let muted = false;
  const apply = () => {
    for (const track of mic.getAudioTracks()) track.enabled = !muted && !gate?.held;
  };
  const gate = allowInterruptions ? null : createPlaybackGate(apply);
  return {
    setMuted(on) { muted = Boolean(on); apply(); },
    handle: (event) => gate?.handle(event),
    hold: () => gate?.hold(),
    release: () => gate?.release(),
    close: () => gate?.release({ now: true }),
    get held() { return Boolean(gate?.held); },
  };
}

const STATE_LABEL = {
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  connecting: 'Connecting',
  idle: 'Ready',
};

export function voiceChatHtml({ fallback = false } = {}) {
  return `<div class="voice-scrim" id="voice-chat" role="dialog" aria-modal="true" aria-labelledby="vc-state">
    <div class="voice-sheet">
      <p class="voice-kicker">${fallback ? 'Voice chat · on this phone' : 'Voice chat'}</p>
      <p class="voice-state" id="vc-state">Ready</p>
      <canvas class="voice-wave" id="vc-wave" width="320" height="64" aria-hidden="true"></canvas>
      <p class="voice-heard small muted" id="vc-heard" aria-live="polite" hidden></p>
      <p class="voice-caption" id="vc-caption" aria-live="polite"></p>
      <p class="small muted" id="vc-hint">${fallback ? 'Speak naturally. MoCHI listens again after each reply.' : 'Speak anytime.'}</p>
      <p class="small muted" id="vc-audio-hint" hidden></p>
      <div class="voice-actions">
        <button type="button" class="btn primary" id="vc-hear" hidden>Tap to hear</button>
        <button type="button" class="voice-close" id="vc-end" aria-label="Close voice chat"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      </div>
    </div>
  </div>`;
}

function drawWave(canvas, level = 0, active = false) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const mid = h / 2;
  const bars = 28;
  const gap = 4;
  const bw = (w - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const t = i / bars;
    const n = active ? (0.25 + level * 0.75) * (0.4 + Math.abs(Math.sin(Date.now() / 180 + t * 6))) : 0.12;
    const bh = Math.max(4, n * (h - 8));
    ctx.fillStyle = active ? 'rgba(255, 95, 5, 0.9)' : 'rgba(255,95,5,0.45)';
    const x = i * (bw + gap);
    ctx.beginPath();
    ctx.roundRect?.(x, mid - bh / 2, bw, bh, 2);
    if (!ctx.roundRect) ctx.fillRect(x, mid - bh / 2, bw, bh);
    else ctx.fill();
  }
}

export function attachWaveform(canvas, stream) {
  let raf = 0;
  let analyser = null;
  let source = null;
  let audioCtx = null;
  const data = new Uint8Array(32);
  const tick = () => {
    let level = 0;
    if (analyser) {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) { const d = (v - 128) / 128; sum += d * d; }
      level = Math.min(1, Math.sqrt(sum / data.length) * 3);
    }
    drawWave(canvas, level, true);
    raf = requestAnimationFrame(tick);
  };
  const start = (s) => {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source = audioCtx.createMediaStreamSource(s);
      source.connect(analyser);
    } catch { /* analyser optional */ }
    cancelAnimationFrame(raf);
    tick();
  };
  if (stream) start(stream);
  return {
    start,
    setActive(on) { if (!on) { cancelAnimationFrame(raf); drawWave(canvas, 0, false); } else if (!raf) tick(); },
    stop() {
      cancelAnimationFrame(raf); raf = 0;
      try { source?.disconnect(); } catch { /* */ }
      try { audioCtx?.close(); } catch { /* */ }
      drawWave(canvas, 0, false);
    },
  };
}

export const NOT_FOUND = "I couldn't find that in the CHI'27 program.";
export const NOT_REACHED = "I couldn't reach the CHI'27 program just now. Please try again.";

/**
 * What the voice model reads for one lookup: structured results matching the Ask cards (title, every
 * author with the asked-about person marked, paper slot, session, day, room). Falls back to the cards'
 * own fields when the server sent no structured results.
 */
export function toolOutput(result = {}) {
  const v = result.voice;
  const out = {
    found: !result.empty,
    answer: result.text || '',
    ...(v ? { intent: v.intent, total: v.total, ...(v.person ? { person: v.person } : {}), results: v.results } : { results: (result.sources || []).slice(0, 10).map((s) => ({ type: s.kind, title: s.title, details: s.sub || '' })) }),
  };
  if (result.clarify) out.clarify = result.clarify;
  return JSON.stringify(out);
}

/**
 * Realtime function-call loop for lookup_program (issue: voice never spoke the looked-up answer).
 * The model emits the call inside a response that is still active; a response.create sent before that
 * response's response.done is rejected ("conversation already has an active response"), so the answer
 * was never spoken. This loop dedupes calls by call_id, waits for response.done before sending
 * function_call_output + response.create, times out slow lookups, and calls onStuck when no spoken
 * reply follows so voice never hangs silently.
 */
export function createRealtimeToolLoop({
  send, lookup, onSources, onStuck, onLookupStart, handlers = null,
  lookupTimeoutMs = 8000, replyTimeoutMs = 9000, toolTimeoutMs = 25000,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
} = {}) {
  const seen = new Set();
  const names = new Map();
  let active = false;
  let inFlight = 0;
  let queued = [];
  let lastUser = '';
  const saidBefore = [];
  let lastResult = null;
  let replyTimer = null;
  let awaitingReply = false;
  let spokeThisResponse = false;
  let turn = 0;
  let interrupted = false;

  const stuck = (result) => {
    if (active) send({ type: 'response.cancel' });
    if (replyTimer) { clearTimer(replyTimer); replyTimer = null; }
    awaitingReply = false;
    onStuck?.(result || lastResult || { text: NOT_FOUND, sources: [] });
  };
  const flush = () => {
    if (active || inFlight || !queued.length) return;
    const outs = queued; queued = [];
    for (const o of outs) {
      send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: o.callId, output: o.output != null ? o.output : toolOutput(o.result) } });
    }
    // After a programme lookup the model only speaks; after a page tool (#217) it may chain one more (list, then read).
    send({ type: 'response.create', response: { tool_choice: outs.some((o) => o.output == null) ? 'none' : 'auto' } });
    awaitingReply = true;
    if (replyTimer) clearTimer(replyTimer);
    replyTimer = setTimer(() => { replyTimer = null; if (awaitingReply) stuck(lastResult); }, replyTimeoutMs);
  };
  const runLookup = async (callId, question) => {
    const started = turn;
    inFlight += 1;
    onLookupStart?.();
    let result;
    let timer = null;
    try {
      result = await Promise.race([
        Promise.resolve().then(() => lookup(question, lastUser, [...saidBefore, lastUser].filter(Boolean).slice(-3))),
        new Promise((resolve) => { timer = setTimer(() => resolve({ text: NOT_REACHED, sources: [], empty: true, timeout: true }), lookupTimeoutMs); }),
      ]);
    } catch {
      result = { text: NOT_REACHED, sources: [], empty: true };
    } finally {
      if (timer) clearTimer(timer);
    }
    if (started !== turn) return;
    if (!result || !result.text) result = { text: NOT_FOUND, sources: [], empty: true };
    lastResult = result;
    if (result.sources?.length) onSources?.(result.sources);
    queued.push({ callId, result });
    inFlight -= 1;
    flush();
  };
  // Page-assistant tools (#217): run on this phone, answer with their JSON. Writes come back as confirmation questions.
  const runTool = async (callId, name, args) => {
    const started = turn;
    inFlight += 1;
    onLookupStart?.();
    let result;
    let timer = null;
    try {
      result = await Promise.race([
        Promise.resolve().then(() => handlers[name](args, { lastUser })),
        new Promise((resolve) => { timer = setTimer(() => resolve({ ok: false, say: 'That took too long. Nothing was changed.' }), toolTimeoutMs); }),
      ]);
    } catch (err) {
      result = { ok: false, say: 'That did not work. Nothing was changed.', error: String(err?.message || err).slice(0, 120) };
    } finally {
      if (timer) clearTimer(timer);
    }
    if (started !== turn) return;
    result = result || { ok: false, say: 'That did not work.' };
    lastResult = { text: result.say || NOT_FOUND, sources: result.sources || [] };
    queued.push({ callId, output: JSON.stringify(result) });
    inFlight -= 1;
    flush();
  };

  return {
    handle(msg) {
      const type = msg?.type || '';
      if (type === 'response.created') { active = true; interrupted = false; spokeThisResponse = false; return; }
      if (type === 'conversation.item.input_audio_transcription.completed') {
        if (lastUser) saidBefore.push(lastUser);
        lastUser = String(msg.transcript || '').trim();
        return;
      }
      if (type === 'response.output_audio_transcript.delta' || type === 'response.output_audio.delta' || type === 'response.output_text.delta') {
        spokeThisResponse = true;
        if (awaitingReply) { awaitingReply = false; if (replyTimer) { clearTimer(replyTimer); replyTimer = null; } }
        return;
      }
      if (type === 'response.output_item.added' && msg.item?.type === 'function_call') {
        if (msg.item.call_id) names.set(msg.item.call_id, msg.item.name || '');
        return;
      }
      if (type === 'response.function_call_arguments.done' || (type === 'response.output_item.done' && msg.item?.type === 'function_call')) {
        const item = msg.item || msg;
        const callId = item.call_id || msg.call_id;
        const name = item.name || names.get(callId) || '';
        if (interrupted || !callId || seen.has(callId)) return;
        const isLookup = name === 'lookup_program' && !handlers?.lookup_program;
        if (!isLookup && !(handlers && typeof handlers[name] === 'function')) return;
        seen.add(callId);
        let args = {};
        try { args = typeof item.arguments === 'string' ? JSON.parse(item.arguments || '{}') : (item.arguments || {}); } catch { args = {}; }
        if (isLookup) runLookup(callId, String(args.question || args.q || lastUser || ''));
        else runTool(callId, name, args);
        return;
      }
      if (type === 'response.done') {
        active = false;
        // Our follow-up failed before speaking (a barge-in clears awaitingReply first): do not go quiet.
        if (awaitingReply && !spokeThisResponse && msg.response?.status === 'failed') stuck(lastResult);
        flush();
        return;
      }
      if (type === 'error') {
        if (awaitingReply) stuck(lastResult);
      }
      if (type === 'input_audio_buffer.speech_started') {
        // A new turn supersedes any follow-up still queued or running for the previous one.
        turn += 1;
        interrupted = true;
        queued = [];
        inFlight = 0;
        awaitingReply = false;
        if (replyTimer) { clearTimer(replyTimer); replyTimer = null; }
      }
    },
    get pending() { return queued.length + inFlight; },
    get lastUser() { return lastUser; },
    get awaitingReply() { return awaitingReply; },
  };
}

/** Fixed first line for voice; signed-in wording, because live voice requires ORCID (#226, #227). */
export const GREETING = askGreetingText(true);


/** "Go to chat", "text", "keyboard", "quit"… ends voice and shows the text chat. Longer questions keep talking. */
export function isExitToChat(text) {
  const t = String(text || '').toLowerCase().replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(ok(ay)?|please|hey mochi|mochi|can you|could you|let's|i want to|i'd like to) /, '')
    .replace(/ please$/, '');
  if (!t || t.split(' ').length > 6) return false;
  return /^((go|switch|change|move|take me|get me|back|go back) (back )?(to )?(the )?)?(text|chat|typing|keyboard|text chat|chat mode|text mode)( chat| mode| instead)?$/.test(t)
    || /^(quit|exit|stop|end|close|leave)( (the )?(voice|call|voice chat|voice mode|talking))?( now)?$/.test(t)
    || /^(i'll|i will|let me) (type|text|use (the )?chat)( instead)?$/.test(t);
}

/**
 * Ordered voice transcript: user speech (input audio transcription) and MoCHI's replies in the order
 * they happened. A user turn is reserved when the audio is committed, because its transcription can
 * arrive after MoCHI has already answered. Entries go to onTurn in order once ready.
 */
export function createVoiceTranscript(onTurn) {
  const entries = [];
  const byItem = new Map();
  const emit = (final = false) => {
    while (entries.length) {
      const e = entries[0];
      if (e.kind === 'user' && e.text == null && !final) return;
      entries.shift();
      if (e.kind === 'user' && e.text) onTurn?.({ user: e.text });
      if (e.kind === 'assistant' && e.text) onTurn?.({ assistant: e.text, sources: e.sources || [] });
    }
  };
  const reserve = (itemId) => {
    if (itemId && byItem.has(itemId)) return byItem.get(itemId);
    const e = { kind: 'user', text: null, itemId };
    entries.push(e);
    if (itemId) byItem.set(itemId, e);
    return e;
  };
  return {
    handle(msg) {
      const type = msg?.type || '';
      if (type === 'input_audio_buffer.committed') reserve(msg.item_id);
      if (type === 'conversation.item.input_audio_transcription.completed') {
        const e = reserve(msg.item_id);
        e.text = String(msg.transcript || '').trim();
        emit();
      }
      if (type === 'conversation.item.input_audio_transcription.failed') {
        const e = msg.item_id && byItem.get(msg.item_id);
        if (e) { e.text = ''; emit(); }
      }
    },
    addAssistant(text, sources = []) {
      const t = String(text || '').trim();
      if (!t) return;
      entries.push({ kind: 'assistant', text: t, sources });
      emit();
    },
    flush() { emit(true); },
  };
}

async function postJson(path, body) {
  const res = await fetch(api(path), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) {
    let payload = null;
    try { payload = await res.json(); } catch { payload = null; }
    if (isVoiceSignInDenied(res, payload)) {
      const err = new Error((payload && payload.error) || 'Sign in with ORCID to use voice.');
      err.status = res.status;
      err.code = VOICE_SIGN_IN_CODE;
      err.voiceSignIn = true;
      throw err;
    }
    const err = new Error(res.status === 401
      ? 'I couldn’t reach the programme. If the site asked for a password, unlock it and try again.'
      : `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * Open the full-screen voice mode. `ask(question)` should return { text, sources }.
 * `onTurn({ user?, assistant?, sources })` records each line in the Ask transcript, in order.
 * `onChat()` shows the text chat (Chat button, or saying "go to chat" / "quit").
 * Must be called from a user-gesture handler.
 */
export async function openVoiceChat({ ask, speak, onTurn, onChat, lang = 'en-US', allowInterruptions = true } = {}) {
  document.getElementById('voice-chat')?.remove();
  const host = document.createElement('div');
  document.body.appendChild(host);
  let closed = false;
  let state = 'connecting';
  let wave = null;
  let pc = null;
  let mic = null;
  let dc = null;
  let listenHandle = null;
  let finishSpeech = null;
  let micControl = null;
  // Unlock audio in this user-gesture tick, before any await (iOS Safari will otherwise stay silent).
  S.unlockSpeech();
  const speaker = document.createElement('audio');
  speaker.setAttribute('playsinline', '');
  speaker.setAttribute('webkit-playsinline', '');
  speaker.playsInline = true;
  speaker.autoplay = true;
  speaker.setAttribute('autoplay', '');
  speaker.preload = 'auto';
  try { speaker.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA='; speaker.play().catch(() => {}); } catch { /* autoplay unlock */ }

  const render = (fallback) => { host.innerHTML = voiceChatHtml({ fallback }); };
  const $ = (id) => host.querySelector(id);
  const setState = (s) => {
    state = s;
    const el = $('#vc-state');
    if (el) el.textContent = STATE_LABEL[s] || s;
    host.querySelector('#voice-chat')?.setAttribute('data-state', s);
  };
  const setCaption = (text) => { const el = $('#vc-caption'); if (el) el.textContent = text || ''; };
  const setHeard = (text) => {
    const el = $('#vc-heard');
    if (!el) return;
    const t = String(text || '').trim();
    if (!t) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = `Heard: ${t}`;
  };
  const hideHear = () => {
    const btn = $('#vc-hear');
    const hint = $('#vc-audio-hint');
    if (btn) btn.hidden = true;
    if (hint) { hint.hidden = true; hint.textContent = ''; }
  };
  const showHear = (replay) => {
    const btn = $('#vc-hear');
    const hint = $('#vc-audio-hint');
    if (btn) {
      btn.hidden = false;
      btn.onclick = (ev) => {
        ev.preventDefault();
        S.unlockSpeech();
        try { speaker.play().catch(() => {}); } catch { /* */ }
        replay?.();
      };
    }
    if (hint) { hint.hidden = false; hint.textContent = S.silentSwitchHint(); }
  };

  let transcript = null;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    try { transcript?.flush(); } catch { /* */ }
    listenHandle?.cancel?.();
    wave?.stop();
    micControl?.close();
    try { mic?.getTracks().forEach((t) => t.stop()); } catch { /* */ }
    try { pc?.close(); } catch { /* */ }
    try { speaker.pause(); speaker.srcObject = null; } catch { /* */ }
    S.stopSpeaking();
    finishSpeech?.();
    host.remove();
  };
  const toChat = () => { if (closed) return; cleanup(); onChat?.(); };

  let status = { realtime: false };
  try { status = await fetch(api('/ask/status'), { credentials: 'same-origin' }).then((r) => r.json()); } catch { status = { realtime: false }; }
  const useRealtime = !!status.realtime;
  render(!useRealtime);
  $('#vc-end').addEventListener('click', toChat);
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); toChat(); } });
  wave = attachWaveform($('#vc-wave'));
  $('#vc-end').focus();

  const handleLookup = async (question, transcript = '', context = []) => {
    setState('thinking');
    return postJson('/ask/realtime/lookup', { question, transcript, context });
  };

  if (useRealtime) {
    try {
      await startRealtime();
    } catch (err) {
      if (err && err.voiceSignIn) {
        cleanup();
        openVoiceSignInPrompt();
        return;
      }
      setCaption(err.status === 503 ? 'Live voice is not available. Falling back to talk-to-talk on this phone.' : 'Could not start live voice. Falling back to talk-to-talk on this phone.');
      await startFallback();
    }
  } else {
    await startFallback();
  }

  async function startRealtime() {
    setState('connecting');
    setCaption('Starting a live voice session…');
    // Session mint happens on POST /ask/realtime/sdp (ephemeral secret stays on the server).
    mic = await navigator.mediaDevices.getUserMedia(micConstraints());
    if (closed) { mic.getTracks().forEach(t => t.stop()); return; }
    micControl = voiceMicControl(mic, allowInterruptions);
    wave.start(mic);
    pc = new RTCPeerConnection();
    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || (ev.track && new MediaStream([ev.track]));
      if (stream) speaker.srcObject = stream;
      speaker.autoplay = true;
      speaker.playsInline = true;
      const play = () => speaker.play().catch(() => showHear(() => speaker.play().catch(() => {})));
      play();
    };
    mic.getTracks().forEach((t) => pc.addTrack(t, mic));
    dc = pc.createDataChannel('oai-events');
    const pending = new Map();
    transcript = createVoiceTranscript(onTurn);
    const send = (obj) => { try { if (dc?.readyState === 'open') dc.send(JSON.stringify(obj)); } catch { /* channel closed */ } };
    // Ask for the fixed greeting as the first spoken turn. Previously the model sometimes
    // answered an unsolicited multimodal "can you use voice" intro (no client first-user
    // prompt was sent; likely a session-start / VAD response from gpt-realtime).
    dc.addEventListener('open', () => { send(greetingResponseEvent(true, takeHeadsetTip(auth.user?.orcid))); });
    const tools = createRealtimeToolLoop({
      send,
      lookup: (question, said, context) => handleLookup(question, said, context),
      onLookupStart: () => setState('thinking'),
      onSources: (sources) => pending.set('sources', sources),
      onStuck: (result) => {
        if (closed) return;
        // Speak the looked-up answer on this phone rather than going quiet.
        const text = result?.text || NOT_FOUND;
        setCaption(text);
        setState('speaking');
        if (speak) {
          micControl.hold();
          const done = () => { if (!closed) { micControl.release(); setState('listening'); } };
          try { speak(text, { onDone: done }); } catch { done(); }
        }
        transcript.addAssistant(text, result?.sources || []);
        pending.clear();
      },
    });
    dc.addEventListener('message', async (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const type = msg.type || '';
      micControl.handle(msg);
      if (micControl.held && type === 'input_audio_buffer.speech_started') return;
      tools.handle(msg);
      transcript.handle(msg);
      if (type === 'input_audio_buffer.speech_started') {
        setState('listening');
        wave.setActive(true);
      }
      if (type === 'conversation.item.input_audio_transcription.completed') {
        const user = (msg.transcript || '').trim();
        if (user) { setHeard(user); setCaption(user); }
        if (isExitToChat(user)) { toChat(); return; }
      }
      if (type === 'response.created') pending.delete('assistant');
      if (type === 'response.output_audio_transcript.delta') {
        setState('speaking');
        const prev = pending.get('assistant') || '';
        pending.set('assistant', prev + (msg.delta || ''));
        setCaption(pending.get('assistant'));
      }
      if (type === 'response.output_audio_transcript.done') {
        const text = (msg.transcript || pending.get('assistant') || '').trim();
        pending.set('assistant', text);
        setCaption(text);
      }
      if (type === 'response.done') {
        // The response that called lookup_program is not the answer: wait for the follow-up.
        if (tools.pending || tools.awaitingReply) { setState('thinking'); pending.delete('assistant'); return; }
        transcript.addAssistant(pending.get('assistant') || '', pending.get('sources') || []);
        pending.clear();
        setState('listening');
      }
    });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    // Mint + SDP exchange stay on MoCHI's server so the phone never presents the Azure resource key
    // or hits the firewalled /openai/v1/realtime/calls URL. WebRTC media/ICE may still go to Azure.
    const exchanged = await postJson('/ask/realtime/sdp', { sdp: offer.sdp, allowInterruptions });
    if (closed) return;
    if (!exchanged?.sdp) throw Object.assign(new Error('Realtime call failed'), { status: 502 });
    await pc.setRemoteDescription({ type: 'answer', sdp: exchanged.sdp });
    setState('listening');
    setCaption('Listening…');
  }

  async function startFallback() {
    if (closed) return;
    wave?.stop();
    render(true);
    $('#vc-end').addEventListener('click', toChat);
    wave = attachWaveform($('#vc-wave'));
    setState('listening');
    setCaption('Listening…');
    $('#vc-end').focus();

    let recognitionError = '';
    const listenOnce = () => new Promise((resolve) => {
      recognitionError = '';
      listenHandle = S.listen({
        lang,
        onInterim: (t) => setCaption(t),
        onFinal: (t) => resolve(t),
        onEnd: (why) => { if (why !== 'sent') resolve(''); },
        onError: (code) => { recognitionError = code; resolve(''); },
      });
    });

    const loop = async () => {
      while (!closed) {
        setState('listening');
        setCaption('Listening…');
        wave.setActive(true);
        const user = await listenOnce();
        wave.setActive(false);
        if (closed) return;
        if (!user) {
          setHeard('');
          if (recognitionError && recognitionError !== 'no-speech') {
            listenHandle?.cancel?.();
            setCaption(recognitionError === 'not-allowed' || recognitionError === 'service-not-allowed' ? 'Microphone access is blocked. Allow it in your browser, then reopen voice chat.' : 'Could not start listening. Close voice chat and try again.');
            setState('idle');
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 300));
          continue;
        }
        setHeard(user);
        setCaption(user);
        if (isExitToChat(user)) { onTurn?.({ user }); toChat(); return; }
        setState('thinking');
        let result = { text: '', sources: [] };
        try {
          result = await ask(user);
        } catch (err) {
          result = { text: err?.status === 401 || /password|couldn’t reach|could not reach/i.test(err?.message || '')
            ? (err.message || 'I couldn’t reach the programme. Unlock the site and try again.')
            : "I couldn't reach Ask just then. Check your connection and try again.", sources: [] };
        }
        if (!result || !result.text) {
          result = { text: `I couldn't find that in the CHI'27 program. I heard “${user}”. You could try “when is the opening plenary” or “papers about trust”.`, sources: result?.sources || [] };
        }
        if (closed) return;
        onTurn?.({ user, assistant: result.text, sources: result.sources || [] });
        setState('speaking');
        setCaption(result.text);
        hideHear();
        await new Promise((resolve) => {
          finishSpeech = resolve;
          const playAnswer = () => {
            S.unlockSpeech();
            speak(result.text, {
              onBlocked: () => showHear(playAnswer),
              onDone: () => { finishSpeech = null; resolve(); },
            });
          };
          playAnswer();
        });
        if (closed) return;
        // Hands-free: start the next listen automatically after speech ends.
      }
      // restart loop if idle after empty
    };

    // Speak the same fixed greeting as realtime, then listen. (Live voice is ORCID-gated.)
    if (S.recognitionSupported()) {
      const greeting = [takeHeadsetTip(auth.user?.orcid), GREETING].filter(Boolean).join(' ');
      setCaption(greeting);
      setState('speaking');
      await new Promise((resolve) => {
        try { speak?.(greeting, { onDone: resolve }); } catch { resolve(); }
        setTimeout(resolve, 30000);
      });
      if (!closed) loop();
    }
    else { setState('idle'); setCaption("This browser has no speech recognition. Close voice chat to type in Ask MoCHI."); }
  }

  return { close: cleanup };
}

/** An <audio> element unlocked in the current user-gesture tick (iOS Safari stays silent otherwise). */
export function createUnlockedSpeaker() {
  S.unlockSpeech();
  const speaker = document.createElement('audio');
  speaker.setAttribute('playsinline', '');
  speaker.setAttribute('webkit-playsinline', '');
  speaker.playsInline = true;
  speaker.autoplay = true;
  try { speaker.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA='; speaker.play().catch(() => {}); } catch { /* autoplay unlock */ }
  return speaker;
}

/**
 * Headless live voice for the page assistant (#217): the same server-side mint and SDP exchange as voice chat,
 * with `view` so the server adds that page's instructions and tools. `handlers` run the page tools on this phone.
 * `onOpen(send)` runs when the event channel opens (the caller sends the page context then, #282).
 * The echo-cancelled mic stays on during playback when interruptions are enabled.
 * Call from a user gesture. Resolves to { close, send, setMuted, barge } once connected; throws if live voice is unavailable.
 */
export async function connectRealtimeVoice({ view = 'other', handlers = {}, speak, onState, onUser, onAssistant, onOpen, onSpeechChange, speaker = null, stream = null, allowInterruptions = true } = {}) {
  let closed = false;
  speaker = speaker || createUnlockedSpeaker();
  const state = (s) => { if (!closed) onState?.(s); };
  state('connecting');
  const mic = stream || await navigator.mediaDevices.getUserMedia(micConstraints());
  const micControl = voiceMicControl(mic, allowInterruptions);
  const pc = new RTCPeerConnection();
  const close = () => {
    if (closed) return;
    closed = true;
    micControl.close();
    try { mic.getTracks().forEach((t) => t.stop()); } catch { /* */ }
    try { pc.close(); } catch { /* */ }
    try { speaker.pause(); speaker.srcObject = null; } catch { /* */ }
  };
  const { setMuted } = micControl;
  try {
    pc.ontrack = (ev) => {
      const stream = ev.streams[0] || (ev.track && new MediaStream([ev.track]));
      if (stream) speaker.srcObject = stream;
      speaker.play().catch(() => {});
    };
    mic.getTracks().forEach((t) => pc.addTrack(t, mic));
    const dc = pc.createDataChannel('oai-events');
    const send = (obj) => { try { if (dc.readyState === 'open') dc.send(JSON.stringify(obj)); } catch { /* channel closed */ } };
    // The channel opens after this function may already have returned: hand the caller `send` directly.
    if (onOpen) dc.addEventListener('open', () => { if (!closed) onOpen(send); });
    let said = '';
    let playing = false; // MoCHI's audio is coming out of the speaker (WebRTC output buffer events)
    let attendeeSpeaking = false;
    let replyInterrupted = false;
    const tools = createRealtimeToolLoop({
      send,
      handlers,
      lookup: (question, transcript, context) => postJson('/ask/realtime/lookup', { question, transcript, context }),
      onLookupStart: () => state('thinking'),
      onStuck: (result) => {
        if (closed) return;
        const text = result?.text || NOT_FOUND;
        onAssistant?.(text);
        if (speak) {
          micControl.hold();
          state('speaking');
          const done = () => {
            if (closed) return;
            micControl.release();
            if (!attendeeSpeaking) state('listening');
          };
          try { speak(text, { onDone: done }); } catch { done(); }
        }
      },
    });
    dc.addEventListener('message', (ev) => {
      if (closed) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const type = msg.type || '';
      micControl.handle(msg);
      if (micControl.held && type === 'input_audio_buffer.speech_started') return;
      tools.handle(msg);
      if (type === 'input_audio_buffer.speech_started') {
        attendeeSpeaking = true;
        replyInterrupted = true;
        said = '';
        S.stopSpeaking();
        onSpeechChange?.(true);
        state('listening');
        return;
      }
      if (type === 'input_audio_buffer.speech_stopped') {
        attendeeSpeaking = false;
        onSpeechChange?.(false);
      }
      if (type === 'output_audio_buffer.started') {
        playing = true;
        if (!attendeeSpeaking && !replyInterrupted) state('speaking');
      }
      if (type === 'output_audio_buffer.stopped' || type === 'output_audio_buffer.cleared') {
        playing = false;
        if (!tools.pending && !tools.awaitingReply) state('listening');
      }
      if (type === 'conversation.item.input_audio_transcription.completed') { const u = String(msg.transcript || '').trim(); if (u) onUser?.(u); }
      if (type === 'response.created') { said = ''; replyInterrupted = false; }
      if (type === 'response.output_audio_transcript.delta' && !replyInterrupted && !attendeeSpeaking) {
        state('speaking');
        said += msg.delta || '';
      }
      if (type === 'response.output_audio_transcript.done' && !replyInterrupted) said = String(msg.transcript || said).trim();
      if (type === 'response.done') {
        if (replyInterrupted || attendeeSpeaking) return;
        if (tools.pending || tools.awaitingReply) { state('thinking'); return; }
        if (said && msg.response?.status !== 'cancelled') onAssistant?.(said);
        said = '';
        // The text is done before the audio: stay "speaking" until the output buffer stops.
        if (!playing) state('listening');
      }
    });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const exchanged = await postJson('/ask/realtime/sdp', { sdp: offer.sdp, view, allowInterruptions });
    const barge = () => {
      send({ type: 'response.cancel' });
      send({ type: 'output_audio_buffer.clear' });
    };
    if (closed) return { close, send, setMuted, barge };
    if (!exchanged?.sdp) throw Object.assign(new Error('Realtime call failed'), { status: 502 });
    await pc.setRemoteDescription({ type: 'answer', sdp: exchanged.sdp });
    state('listening');
    return { close, send, setMuted, barge };
  } catch (err) {
    close();
    throw err;
  }
}
