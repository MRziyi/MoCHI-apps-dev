/**
 * Shared client gate for realtime voice (#227). Typed Ask stays open to everyone.
 * Signed-out taps on voice / Talk open the ORCID sign-in prompt instead of starting audio.
 * The sheet can offer Type instead, which opens typed Ask without signing in.
 */
import { auth, CIRCLE_SIGN_IN_NOTICE } from './sign-in.js';

export const VOICE_SIGN_IN_CODE = 'orcid_required';
export const VOICE_SIGN_IN_MESSAGE = 'Talk with MoCHI';
export const VOICE_SIGN_IN_BODY = 'Sign in with ORCID to use the live voice guide.';

export function isSignedInForVoice() {
  return Boolean(auth && auth.user);
}

export function orcidStartHref(returnHash = '') {
  const ret = returnHash || (typeof location !== 'undefined' ? location.hash : '') || '#/guide';
  return `auth/orcid/start?return=${encodeURIComponent(ret)}`;
}

export function isVoiceSignInDenied(res, body = null) {
  if (!res || (res.status !== 401 && res.status !== 403)) return false;
  if (res.headers && typeof res.headers.get === 'function' && res.headers.get('X-MoCHI-Locked') === '1') return false;
  const code = body && (body.code || (body.details && body.details.code));
  return code === VOICE_SIGN_IN_CODE || !body;
}

const HOST_ID = 'voice-signin-host';

export function voiceSignInPromptHtml({ message = VOICE_SIGN_IN_MESSAGE, body = VOICE_SIGN_IN_BODY, returnHash = '', showTypeInstead = false } = {}) {
  const href = orcidStartHref(returnHash);
  const title = escapeHtml(message).replace('MoCHI', '<span class="voice-signin-accent">Mo</span>CHI');
  return `<div class="scrim voice-signin-scrim" data-voice-signin-scrim>
    <div class="voice-signin-card" role="dialog" aria-modal="true" aria-labelledby="voice-signin-title" aria-describedby="voice-signin-desc voice-signin-notice" tabindex="-1">
      <span class="voice-signin-symbol" aria-hidden="true">
        <svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 12v4m5-7v10m5-15v20m5-15v10m5-7v4"/></svg>
      </span>
      <h2 id="voice-signin-title">${title}</h2>
      <p id="voice-signin-desc">${escapeHtml(body)}</p>
      <p id="voice-signin-notice">${escapeHtml(CIRCLE_SIGN_IN_NOTICE)}</p>
      <a class="btn orcid-signin voice-signin-primary" href="${escapeHtml(href)}"><span class="orcid-mark" aria-hidden="true">iD</span> Continue with ORCID</a>
      <div class="voice-signin-secondary">
        ${showTypeInstead ? '<button type="button" class="btn" data-voice-signin-type>Type instead</button>' : ''}
        <button type="button" class="btn" data-voice-signin-cancel>Cancel</button>
      </div>
    </div>
  </div>`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Show the ORCID sign-in dialog. Returns false so callers can stop starting audio.
 * No-op (returns true) when already signed in.
 */
export function ensureVoiceSignedIn({ returnHash = '', message, body, onClose, onType } = {}) {
  if (isSignedInForVoice()) return true;
  openVoiceSignInPrompt({ returnHash, message, body, onClose, onType });
  return false;
}

export function openVoiceSignInPrompt({ returnHash = '', message = VOICE_SIGN_IN_MESSAGE, body = VOICE_SIGN_IN_BODY, onClose, onType } = {}) {
  closeVoiceSignInPrompt();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.innerHTML = voiceSignInPromptHtml({ message, body, returnHash, showTypeInstead: typeof onType === 'function' });
  document.body.appendChild(host);
  const dialog = host.querySelector('[role="dialog"]');
  const cancel = host.querySelector('[data-voice-signin-cancel]');
  const prev = document.activeElement;
  const close = () => {
    closeVoiceSignInPrompt();
    if (prev && prev.focus && document.contains(prev)) prev.focus();
    onClose?.();
  };
  host.querySelector('[data-voice-signin-scrim]')?.addEventListener('click', (e) => {
    if (e.target?.dataset?.voiceSigninScrim !== undefined) close();
  });
  cancel?.addEventListener('click', close);
  host.querySelector('[data-voice-signin-type]')?.addEventListener('click', () => { close(); onType(); });
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab' || !dialog) return;
    const f = [...dialog.querySelectorAll('button, [href], input, select, textarea')].filter((x) => !x.disabled);
    if (!f.length) return;
    if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === dialog)) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  dialog?.focus({ preventScroll: true });
  return host;
}

export function closeVoiceSignInPrompt() {
  document.getElementById(HOST_ID)?.remove();
}
