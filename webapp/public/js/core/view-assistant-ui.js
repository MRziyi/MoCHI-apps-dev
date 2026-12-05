/**
 * The assistant button (top-right on every view) as a voice toggle (#217, #223, #282).
 * The top-right voice wave starts a call, then becomes End call. Signed-out attendees see the ORCID prompt.
 * The floating panel shows the live caption and confirmation controls without blocking the rest of the page.
 */
import * as S from '../speech.js';
import { takeHeadsetTip } from './ask-greeting.js';
import { auth } from './sign-in.js';
import {
  createAssistant, parseCommand, viewKeyFromHash,
  briefExplainView, screenReaderLikely, interactionNarration, classifyControl, viewContextEvents,
} from './view-assistant.js';
import { domAdapter, scanView } from './view-assistant-dom.js';
import { connectRealtimeVoice, createUnlockedSpeaker, isExitToChat, micConstraints } from './voice-chat.js';
import { ensureVoiceSignedIn } from './voice-gate.js';

/** Suggestions per view (used if a caller still wants chips; the toggle itself shows none). */
export const CHIPS = {
  community: ['What’s on this page?', 'Read the results', 'Save the first researcher'],
  museum: ['What’s on this page?', 'Read the floors', 'Trace accessibility'],
  circle: ['What’s on this page?', 'Any new circles?', 'Read the circles', 'Post a circle'],
  schedule: ['What’s on this page?', 'Read the sessions', 'Save the first session'],
  session: ['What’s on this page?', 'Read the talks', 'Save this session'],
  item: ['What’s on this page?', 'Read the details', 'Save this paper'],
  person: ['What’s on this page?', 'Read the papers'],
  guide: ['What’s on this page?', 'Read my notes', 'When is the opening keynote?'],
  about: ['What’s on this page?', 'Read the sections'],
  settings: ['What’s on this page?', 'Read the sections'],
};

// Keep the idle voice wave in step with #va-btn in index.html.
export const MARK_SVG = '<svg class="va-mark" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path class="va-bar" d="M4 10.5v3"/><path class="va-bar" d="M8 7v10"/><path class="va-bar" d="M12 3.8v16.4"/><path class="va-bar" d="M16 7v10"/><path class="va-bar" d="M20 10.5v3"/></svg>';

export const ASSISTANT_LABEL = 'Ask MoCHI about this page';
export const ASSISTANT_STOP_LABEL = 'End call';

/** What the button says while the conversation is on, so a screen reader hears the indicator's state (#282). */
const STATE_NAME = {
  connecting: 'connecting', listening: 'listening', thinking: 'thinking', speaking: 'MoCHI is speaking',
  muted: 'paused', text: 'typing', idle: 'on',
};
/** The short line shown above the caption during a call, so sighted attendees can see the state too. */
export const STATE_TEXT = {
  connecting: 'Connecting…', listening: 'Listening', thinking: 'Thinking…', speaking: 'MoCHI is speaking',
  muted: 'Paused', text: 'Type to ask', idle: 'Ready',
};
export function assistantButtonLabel(state = null) {
  if (!state) return ASSISTANT_LABEL;
  return `${ASSISTANT_STOP_LABEL}, ${STATE_NAME[state] || 'on'}`;
}

/** The MoCHI mark (the voice assistant) in the top-right corner (index.html has it; this builds it if a page lacks it). */
export function assistantButtonHtml() {
  return `<button type="button" id="va-btn" class="topbtn vabtn" aria-label="${ASSISTANT_LABEL}" title="${ASSISTANT_LABEL}" aria-pressed="false">${MARK_SVG}<span class="va-end-label">End call</span></button>`;
}

/** The call state, the live caption and any pending Yes / No confirmation. The state line is aria-hidden: the
 *  header button's name already says it, so screen readers do not hear it twice. */
export function companionHtml() {
  return `<div class="va-layer" id="va-layer" data-state="connecting">
  <div class="va-glow" aria-hidden="true"></div>
  <div class="va-pill" id="va-pill" role="region" aria-label="MoCHI assistant">
    <p class="va-state" id="va-state" aria-hidden="true"><span class="va-state__bars"><i></i><i></i><i></i></span><span class="va-state__label" id="va-state-label">${STATE_TEXT.connecting}</span></p>
    <p class="va-caption is-empty" id="va-caption" role="status" aria-live="polite" aria-atomic="true" tabindex="0"></p>
    <div class="va-confirm" id="va-confirm" role="group" aria-labelledby="va-confirm-q" hidden>
      <p id="va-confirm-q" class="va-confirm__q"></p>
      <div class="va-confirm__btns"><button type="button" class="va-btn va-btn--yes" data-va-yes>Yes</button><button type="button" class="va-btn" data-va-no>No</button></div>
    </div>
  </div>
</div>`;
}
/** @deprecated alias kept so older callers still resolve */
export const panelHtml = companionHtml;

let current = null;

/** A polite status next to the button that outlives one conversation, so "off" is announced too. */
function statusRegion(doc = document) {
  let el = doc.getElementById('va-status');
  if (!el) {
    el = doc.createElement('span');
    el.id = 'va-status';
    el.className = 'sr-only';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    (doc.getElementById('va-btn')?.parentElement || doc.body).appendChild(el);
  }
  return el;
}
function sayStatus(text, doc = document) {
  const el = statusRegion(doc);
  el.textContent = '';
  // A fresh text node after a tick, so the same words are announced again.
  setTimeout(() => { el.textContent = text; }, 30);
}

/**
 * Put the assistant button in the top bar (once). `ctx` gives the app's helpers:
 *   navigate(hash), lookup(question) → { text, sources }, speak(text, opts), lang(), onTurn({ user, assistant, sources })
 */
export function mountAssistantButton(ctx = {}, doc = document) {
  let btn = doc.getElementById('va-btn');
  if (!btn) {
    const host = doc.getElementById('account-actions');
    if (!host) return null;
    host.insertAdjacentHTML('afterbegin', assistantButtonHtml());
    btn = doc.getElementById('va-btn');
  }
  if (btn.dataset.vaWired) return btn;
  btn.dataset.vaWired = '1';
  statusRegion(doc);
  btn.addEventListener('click', () => {
    if (current) { current.close(); return; }
    openAssistant(ctx);
  });
  return btn;
}

/** Keep one voice control and one active session when the Museum opens its gallery. */
export function setGalleryAssistantHost(host = null) {
  const btn = document.getElementById('va-btn');
  const target = host || document.getElementById('account-actions');
  if (!btn || !target || btn.parentElement === target) return;
  const focused = document.activeElement === btn;
  target.append(btn, statusRegion(document));
  const layer = document.getElementById('va-layer');
  if (layer) (host?.closest('.gal-viewer, .gal') || document.body).append(layer);
  if (focused) btn.focus({ preventScroll: true });
}

export function isAssistantOpen() { return Boolean(current); }
export function closeAssistant() { current?.close(); }

function micDenied(err) {
  const name = err?.name || err?.message || err;
  return name === 'NotAllowedError' || name === 'PermissionDeniedError' || /not-allowed|denied|Permission/i.test(String(name));
}

/** "keyboard", "type", "text chat", "let me type": open the typed field. "stop", "quit": end the conversation. */
export function voiceSwitch(text) {
  if (!isExitToChat(text)) return '';
  const t = String(text || '').toLowerCase();
  return /\b(quit|exit|stop|end|close|leave)\b/.test(t) && !/\b(text|chat|typing|keyboard|type)\b/.test(t) ? 'stop' : 'type';
}

function labelForElement(el) {
  if (!el || el.nodeType !== 1) return '';
  const aria = (el.getAttribute('aria-label') || '').trim();
  if (aria) return aria;
  const labelled = el.getAttribute('aria-labelledby');
  if (labelled) {
    const bits = labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent).filter(Boolean);
    if (bits.length) return bits.join(' ').replace(/\s+/g, ' ').trim();
  }
  if (el.matches('input, textarea, select')) {
    const lab = el.labels && el.labels[0] && el.labels[0].textContent;
    return (lab || el.getAttribute('placeholder') || el.getAttribute('name') || el.id || 'a text field').replace(/\s+/g, ' ').trim();
  }
  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  return text.slice(0, 80);
}

const BLOCKED = 'Microphone access is blocked. Allow the microphone for this site, then tap the voice button again.';

/**
 * Start the assistant for the current view: voice starts inside the same user gesture and shows nothing over the page.
 * Voice only: signed out, the ORCID sign-in sheet shows instead and nothing starts.
 */
export function openAssistant(ctx = {}, { talk = true, view: forced = null, onChat = null } = {}) {
  // Voice only (Yun 2026-12-03): signed out, the ORCID sign-in sheet shows and nothing else starts.
  if (!ensureVoiceSignedIn({ returnHash: (typeof location !== 'undefined' && location.hash) || '#/guide' })) return null;
  talk = true;
  if (current) { if (talk) current.startTalk(); return current; }
  const doc = document;
  let view = forced || viewKeyFromHash(location.hash);
  const sr = screenReaderLikely();
  // Unlock audio and request the mic *now*, in the tap, before any await (iOS Safari). Echo cancellation on (#282).
  const speaker = talk ? createUnlockedSpeaker() : null;
  const micPromise = talk && navigator.mediaDevices?.getUserMedia
    ? navigator.mediaDevices.getUserMedia(micConstraints()).catch((err) => err)
    : Promise.resolve(null);

  const btn = doc.getElementById('va-btn');
  const captionHost = btn?.closest('.gal-viewer, .gal') || doc.body;
  captionHost.insertAdjacentHTML('beforeend', companionHtml());
  const layer = doc.getElementById('va-layer');
  const $ = (sel) => layer.querySelector(sel);
  btn?.setAttribute('aria-pressed', 'true');

  const lookup = ctx.lookup || (async () => null);
  const assistant = createAssistant(domAdapter({ navigate: ctx.navigate, lookup, userContext: ctx.userContext }));
  let voice = null; // { close, send, setMuted, barge }
  let sendLive = null; // the open event channel's send, as soon as it opens
  let fallback = null; // { stop }
  let speakAloud = false;
  let closed = false;
  let userSpeaking = false;
  let lastState = '';
  let lastAnnounce = '';
  let lastAnnounceAt = 0;

  const captionClearances = new Map([
    [doc.getElementById('cmdbar'), '--va-composer-height'],
    [doc.getElementById('speechbar'), '--va-speech-height'],
  ]);
  const clearanceObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const height = target.getBoundingClientRect().height;
        layer.style.setProperty(captionClearances.get(target), `${height}px`);
      }
    }) : null;
  for (const target of captionClearances.keys()) {
    if (target) clearanceObserver?.observe(target);
  }

  const captionEl = $('#va-caption');
  const setCaption = (text, { from = 'bot' } = {}) => {
    const t = String(text || '').trim();
    if (captionEl.textContent !== t) {
      captionEl.textContent = t;
      captionEl.scrollTop = 0;
    }
    captionEl.dataset.from = from;
    captionEl.classList.toggle('is-empty', !t);
    if (t && from === 'me') ctx.onTurn?.({ user: t, view });
    else if (t) ctx.onTurn?.({ assistant: t, view });
  };
  /** Track call state for caption styling and the button’s accessible name. */
  const setState = (s) => {
    const kind = s || lastState || 'connecting';
    const first = kind === 'listening' && !['listening', 'thinking', 'speaking'].includes(lastState);
    lastState = kind;
    layer.dataset.state = kind;
    const stateLabel = $('#va-state-label');
    if (stateLabel) stateLabel.textContent = STATE_TEXT[kind] || STATE_TEXT.idle;
    if (btn) {
      btn.dataset.vaState = kind;
      const label = assistantButtonLabel(kind);
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
    if (first) sayStatus('MoCHI assistant on, listening.');
  };
  const syncConfirm = () => {
    const p = assistant.pending;
    $('#va-confirm').hidden = !p;
    $('#va-confirm-q').textContent = p ? p.question : '';
  };
  const barge = () => {
    try { voice?.barge?.(); } catch { /* */ }
    S.stopSpeaking();
  };
  const sendContext = (send = sendLive) => {
    if (!send || closed) return;
    let snap;
    try { snap = scanView(); } catch { snap = { items: [] }; }
    try { snap.user = ctx.userContext?.() || null; } catch { /* no saves to read */ }
    for (const ev of viewContextEvents(view, snap)) send(ev);
  };
  const announce = (text, { force = false } = {}) => {
    const t = String(text || '').trim();
    if (!t || closed) return;
    if (!force && userSpeaking) return;
    if (!force && t === lastAnnounce && Date.now() - lastAnnounceAt < 4000) return;
    lastAnnounce = t;
    lastAnnounceAt = Date.now();
    setCaption(t);
    // Screen reader users already hear the aria-live caption; keep any spoken line short or skip it.
    if (sr) return;
    const live = voice?.send || sendLive;
    if (live) {
      barge();
      try {
        live({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Context (not a command; one short sentence, then stop): ${t}` }] } });
        live({ type: 'response.create' });
      } catch { /* */ }
      return;
    }
    if (speakAloud) { try { ctx.speak?.(t, {}); } catch { /* */ } }
  };
  const say = (text) => {
    setCaption(text);
    if (speakAloud && !voice) { try { ctx.speak?.(text, {}); } catch { /* */ } }
  };

  /** One typed (or phone-recognised) line through the on-device parser and the same tools as live voice. */
  async function handleText(text, { spoken = false } = {}) {
    const t = String(text || '').trim();
    if (!t) return;
    if (spoken) {
      const sw = voiceSwitch(t);
      if (sw === 'stop') { close(); return { navigated: true }; }
    }
    setCaption(t, { from: 'me' });
    const cmd = parseCommand(t, view, { pending: assistant.pending });
    if (!cmd) return;
    setState('thinking');
    const r = await assistant.run(cmd.tool, cmd.args, { viaText: true, lastUser: t });
    if (closed) return;
    setState(voice || fallback ? 'listening' : 'text');
    say(r.say || 'Done.');
    syncConfirm();
    return spoken ? r : undefined;
  }

  const handlers = {};
  for (const name of ['describe_view', 'app_help', 'my_context', 'list_items', 'read_item', 'do_action', 'confirm_action', 'search', 'go_to', 'check_new_circles', 'post_circle', 'fill_field', 'submit_form', 'lookup_program']) {
    handlers[name] = async (args, { lastUser } = {}) => {
      const r = await assistant.run(name, args, { lastUser });
      syncConfirm();
      if (r?.say && (r.status === 'needs_confirmation' || name === 'describe_view')) setCaption(r.say);
      return r;
    };
  }

  /** Voice cannot start (mic blocked, no recognition): say why above the pill, then end the call. */
  function endWithMessage(message) {
    stopTalk({ keepUi: true });
    setState('idle');
    if (message) { setCaption(message); sayStatus(message); }
    setTimeout(() => close(), 6000);
  }

  async function startTalk() {
    if (voice || fallback) return;
    if (!ensureVoiceSignedIn({ returnHash: (typeof location !== 'undefined' && location.hash) || '#/guide' })) { close(); return; }
    setState('connecting');
    S.stopSpeaking();
    const streamOrErr = await micPromise;
    if (closed) {
      if (streamOrErr && streamOrErr.getTracks) streamOrErr.getTracks().forEach((t) => t.stop());
      return;
    }
    if (streamOrErr && streamOrErr.getTracks) {
      let realtime = false;
      try { realtime = !!(await fetch('api/v1/ask/status', { credentials: 'same-origin' }).then((r) => r.json())).realtime; } catch { realtime = false; }
      if (closed) { streamOrErr.getTracks().forEach((t) => t.stop()); return; }
      if (realtime) {
        try {
          voice = await connectRealtimeVoice({
            view, handlers, speak: ctx.speak, speaker, stream: streamOrErr,
            allowInterruptions: ctx.allowInterruptions?.() !== false,
            // The page the attendee is on now (they may have moved while it connected), before they speak (#282).
            onOpen: (send) => {
              sendLive = send;
              sendContext(send);
              const tip = takeHeadsetTip(auth.user?.orcid);
              if (tip) {
                setCaption(tip);
                send({ type: 'response.create', response: { instructions: `Say exactly this, then wait for the user: "${tip}"` } });
              } else if (!sr) announce(introFor(view), { force: true });
            },
            onState: setState,
            onSpeechChange: (speaking) => {
              userSpeaking = speaking;
              if (speaking) clearTimeout(announceTimer);
            },
            onUser: (u) => {
              const sw = voiceSwitch(u);
              if (sw === 'stop') { close(); return; }
              setCaption(u, { from: 'me' });
            },
            onAssistant: (a) => { setCaption(a); syncConfirm(); },
          });
          if (closed) { voice?.close(); return; }
          return;
        } catch (err) {
          voice = null;
          streamOrErr.getTracks?.().forEach((t) => t.stop());
          if (micDenied(err)) { endWithMessage(BLOCKED); return; }
          // Fall through to on-device recognition.
        }
      } else {
        streamOrErr.getTracks?.().forEach((t) => t.stop());
      }
    } else if (micDenied(streamOrErr) || (talk && !streamOrErr)) {
      endWithMessage(BLOCKED);
      return;
    }
    if (!S.recognitionSupported()) { endWithMessage('This browser cannot listen. Try voice in Chrome or Safari.'); return; }
    speakAloud = !sr;
    fallback = { stop: false, handle: null };
    const loop = async () => {
      while (fallback && !fallback.stop && !closed) {
        setState('listening');
        const heard = await new Promise((resolve) => {
          fallback.handle = S.listen({
            lang: ctx.lang?.() || 'en-US',
            onFinal: resolve,
            onEnd: (why) => { if (why !== 'sent') resolve(''); },
            onError: (code) => resolve(code === 'not-allowed' || code === 'service-not-allowed' ? '\u0000blocked' : ''),
          });
        });
        if (!fallback || fallback.stop || closed) return;
        if (heard === '\u0000blocked') { endWithMessage(BLOCKED); return; }
        if (!heard) continue;
        userSpeaking = true;
        const r = await handleText(heard, { spoken: true });
        userSpeaking = false;
        if (r?.navigated || closed) return;
        // Do not listen while this phone is still speaking the reply (it would hear itself).
        if (S.isSpeaking()) setState('speaking');
        await new Promise((resolve) => { const t0 = Date.now(); const tick = () => (S.isSpeaking() && Date.now() - t0 < 30000 ? setTimeout(tick, 200) : resolve()); setTimeout(tick, 300); });
      }
    };
    const tip = takeHeadsetTip(auth.user?.orcid);
    if (tip) {
      setCaption(tip);
      setState('speaking');
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 30000);
        try {
          const speak = ctx.speak || S.speak;
          if (!speak) { clearTimeout(timer); resolve(); return; }
          speak(tip, { onDone: () => { clearTimeout(timer); resolve(); } });
        } catch { clearTimeout(timer); resolve(); }
      });
    }
    if (!closed && fallback) loop();
  }
  function stopTalk({ keepUi = false } = {}) {
    voice?.close(); voice = null; sendLive = null;
    if (fallback) { fallback.stop = true; fallback.handle?.cancel?.(); fallback = null; }
    speakAloud = false;
    S.stopSpeaking();
    if (!keepUi) setState('idle');
  }

  const introFor = (v) => {
    let snap;
    try { snap = scanView(); } catch { snap = { items: [] }; }
    try { snap.user = ctx.userContext?.() || null; } catch { /* no saves to read */ }
    return briefExplainView(v, snap, { short: sr });
  };

  // React to the page while the assistant is on: view changes, taps, results, dialogs. Debounced, dropped if the user is speaking.
  let announceTimer = 0;
  let contextTimer = 0;
  const scheduleAnnounce = (text, ms = 700) => {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => announce(text), ms);
  };
  const onHash = () => {
    const v = viewKeyFromHash(location.hash);
    if (v === view) return;
    view = v;
    // The model always learns the new page (#282), even while the attendee is talking or a screen reader is on;
    // after the view has rendered, so the snapshot is of the new page.
    clearTimeout(contextTimer);
    contextTimer = setTimeout(() => sendContext(), 350);
    scheduleAnnounce(introFor(v), 400);
  };
  const onPointer = (e) => {
    const el = e.target;
    if (!(el instanceof Element) || el.closest('#va-layer, #va-btn')) return;
    const host = el.closest('button, [role="button"], a, [role="link"], input, textarea, select, [role="tab"], [role="menuitem"], [data-act], [data-open-save], [data-cn-save-attendee], [data-cn-save-person], [data-topic-pick]');
    if (!host) return;
    const classified = classifyControl({
      label: host.getAttribute('aria-label') || '',
      text: (host.innerText || host.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      pressed: host.getAttribute('aria-pressed'),
      data: host.dataset || {},
    });
    const name = labelForElement(host);
    const line = classified
      ? interactionNarration('tap', { label: classified.target ? `${classified.action} ${classified.kind} ${classified.target}`.trim() : name })
      : interactionNarration('tap', { label: name });
    if (line) scheduleAnnounce(line, 800);
  };
  const onFocus = (e) => {
    const el = e.target;
    if (!(el instanceof Element) || el.closest('#va-layer, #va-btn')) return;
    if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
    const name = labelForElement(el);
    if (!name) return;
    scheduleAnnounce(interactionNarration('focus', { label: name }), 900);
  };
  let resultsTick = 0;
  const mo = new MutationObserver(() => {
    clearTimeout(resultsTick);
    resultsTick = setTimeout(() => {
      if (closed || userSpeaking) return;
      const dialog = doc.querySelector('[role=dialog]:not(#va-pill), [role=alertdialog], #cn-person-sheet:not([hidden]), .sheet:not([hidden])');
      if (dialog && dialog.getClientRects().length) {
        const title = (dialog.getAttribute('aria-label') || dialog.querySelector('h1, h2, [id$="-name"]')?.textContent || '').replace(/\s+/g, ' ').trim();
        announce(interactionNarration('dialog', { title }));
        return;
      }
      const results = doc.querySelector('#cn-results, .cn-topic-results, .cn-deck');
      if (results) {
        const count = results.querySelectorAll('.cn-who-node[data-who], .cn-topic-pick, .cn-deck-card, [data-open-save], [data-cn-save-attendee], .cn-paper-row, li').length;
        if (count) announce(interactionNarration('results', { count }));
      }
    }, 500);
  });
  try { mo.observe(doc.getElementById('main') || doc.body, { childList: true, subtree: true }); } catch { /* */ }
  window.addEventListener('hashchange', onHash);
  doc.addEventListener('click', onPointer, true);
  doc.addEventListener('focusin', onFocus, true);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(announceTimer);
    clearTimeout(contextTimer);
    clearTimeout(resultsTick);
    try { mo.disconnect(); } catch { /* */ }
    clearanceObserver?.disconnect();
    window.removeEventListener('hashchange', onHash);
    doc.removeEventListener('click', onPointer, true);
    doc.removeEventListener('focusin', onFocus, true);
    stopTalk({ keepUi: true });
    const hadFocus = layer.contains(doc.activeElement);
    layer.remove();
    if (btn) {
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', ASSISTANT_LABEL);
      btn.setAttribute('title', ASSISTANT_LABEL);
      delete btn.dataset.vaState;
    }
    current = null;
    sayStatus('MoCHI assistant off.');
    // Only move focus if it was inside the card (the page should otherwise keep its place).
    if (hadFocus) btn?.focus({ preventScroll: true });
  }

  layer.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-va-yes') || t.hasAttribute('data-va-no')) {
      const p = assistant.pending;
      if (!p) { syncConfirm(); return; }
      const yes = t.hasAttribute('data-va-yes');
      setCaption(yes ? 'Yes' : 'No', { from: 'me' });
      const r = await assistant.run('confirm_action', { confirm_id: p.id, confirmed: yes }, { viaButton: true });
      syncConfirm();
      say(r.say);
      voice?.send?.({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `(I tapped ${yes ? 'Yes' : 'No'}. Result: ${r.say})` }] } });
    }
  });
  current = { close, startTalk, handleText, assistant, get view() { return view; }, announce };
  // Brief orientation in the live caption (and speech, unless a screen reader is likely). Do not steal focus.
  const intro = introFor(view);
  setCaption(intro);
  setState('connecting');
  // Live voice speaks the intro once its channel opens (onOpen); the on-device loop speaks it here.
  startTalk().then(() => { if (!closed && fallback && !sr) announce(intro, { force: true }); });
  return current;
}
