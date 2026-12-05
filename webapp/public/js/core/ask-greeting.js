/**
 * Fixed Ask MoCHI greeting (#226): spoken as the first realtime voice turn. (The Notebook no longer shows it: its
 * Ask mode was removed in #281; questions go to the top-right assistant.) Not model-generated, not stored in history.
 */
export const ASK_GREETING_INTRO = 'Hi, this is MoCHI agent. What can I do for you? You can ask about the conference program.';
export const ASK_GREETING_SIGNED_OUT = 'Tap Note to jot something down on this device. Sign in with ORCID and I can also create a circle event for you.';
export const ASK_GREETING_SIGNED_IN = 'I can also create a circle event or take notes for you.';

/** Voice is ORCID-gated, so a live voice session always uses the signed-in greeting. */
export function askGreetingText(signedIn = false) {
  return `${ASK_GREETING_INTRO} ${signedIn ? ASK_GREETING_SIGNED_IN : ASK_GREETING_SIGNED_OUT}`;
}

/** Server and client: tell the realtime model to speak this greeting first, never a capability intro. */
export function realtimeGreetingInstructions(signedIn = true) {
  const text = askGreetingText(signedIn);
  return `At the start of the call, before the attendee speaks, say exactly this greeting, and nothing else: "${text}" Do not mention your capabilities, audio, images, or live video. After the greeting, wait for the attendee to speak. Do not invent a first user question.`;
}

/** Data-channel event that requests the first spoken turn. */
export function greetingResponseEvent(signedIn = true, prefix = '') {
  const text = [prefix, askGreetingText(signedIn)].filter(Boolean).join(' ');
  return {
    type: 'response.create',
    response: {
      instructions: `Say exactly this, and nothing else: "${text}" Do not mention capabilities, audio, images, or live video.`,
    },
  };
}

/** Conversation turns that count as "messages in the current session" (not logs, receipts, or the greeting). */
export function isAskConversationTurn(t) {
  if (!t || t.greeting || t.typing || t.journal || t.receipt) return false;
  return Boolean(t.me || t.ask || (t.text && t.text.length));
}

export const HEADSET_TIP = 'For clearer voice input, use a headset with a microphone. This helps keep VoiceOver and MoCHI’s replies out of your microphone.';
const headsetTipSeen = new Set();

/** Once per account on this browser; memory also covers browsers that block storage. Call only when voice is ready. */
export function takeHeadsetTip(userId = 'device', storage) {
  const key = 'mochi.headset-tip.v1.' + (userId || 'device');
  try { storage ??= globalThis.localStorage; } catch { /* storage unavailable */ }
  if (headsetTipSeen.has(key)) return '';
  try { if (storage?.getItem(key) === '1') { headsetTipSeen.add(key); return ''; } } catch { /* use memory */ }
  headsetTipSeen.add(key);
  try { storage?.setItem(key, '1'); } catch { /* use memory */ }
  return HEADSET_TIP;
}
