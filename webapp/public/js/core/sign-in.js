/**
 * Optional ORCID sign-in in Settings (client side of server/auth.mjs).
 *
 * Asks api/v1/auth/config and /session whether sign-in is on and who is signed in, then fills the Settings
 * card. The sign-in link opens a Circle consent page before sending the person to ORCID and back to
 * <site>/?signin=<result>#/settings. Nothing from ORCID loads until that link is followed, and on a static
 * host (no server) the card simply says sign-in is not available.
 */

import { mountProfileEditor } from './profile-editor.js';

export const CIRCLE_SIGN_IN_NOTICE = 'To sign in, you’ll be asked to agree to share your Circle card.';

const API = 'api/v1/auth';

export const auth = { checked: false, enabled: false, sandbox: false, user: null };
let loading = null;
let pendingResult = '';
let initialBio;
let initialOrcid;
function initialSuggestion(orcid) {
  if (!initialBio || initialOrcid !== orcid) {
    initialOrcid = orcid;
    initialBio = fetch('api/v1/me/bio-suggestion', { credentials: 'same-origin' }).then(async (res) => {
      if (!res.ok) throw new Error('ORCID unavailable');
      return (await res.json()).bio;
    });
  }
  return initialBio;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function getJson(path, fetchImpl = fetch) {
  const res = await fetchImpl(`${API}${path}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Ask the server whether sign-in is on and who is signed in. Safe offline and on a static host (stays off). */
export function loadAuth({ force = false, fetchImpl = fetch } = {}) {
  if (loading && !force) return loading;
  loading = (async () => {
    try {
      const [config, session] = await Promise.all([getJson('/config', fetchImpl), getJson('/session', fetchImpl)]);
      auth.enabled = Boolean(config.enabled && (config.providers || []).includes('orcid'));
      auth.sandbox = Boolean(config.orcidSandbox);
      auth.user = session.authenticated ? session.user : null;
    } catch {
      auth.enabled = false;
      auth.user = null;
    }
    auth.checked = true;
    return auth;
  })();
  return loading;
}

export async function signOut(fetchImpl = fetch) {
  await fetchImpl(`${API}/logout`, { method: 'POST', credentials: 'same-origin' });
  auth.user = null;
  initialBio = null;
}

/** The one-time result the server put in ?signin=… after the ORCID round trip; removed from the address. */
export function takeSignInResult(win = window) {
  let flag = '';
  try {
    const url = new URL(win.location.href);
    flag = url.searchParams.get('signin') || '';
    if (flag) {
      url.searchParams.delete('signin');
      win.history.replaceState(win.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch { flag = ''; }
  return flag;
}

const RESULT_TEXT = {
  ok: 'Signed in with ORCID.',
  cancelled: 'Sign-in was cancelled on ORCID. Nothing was shared.',
  expired: 'That sign-in took too long or was opened in another browser. Please try again.',
  failed: 'ORCID sign-in could not be completed. Please try again.',
  busy: 'Too many sign-in attempts. Please wait a few minutes.',
  off: 'Sign-in is currently unavailable.',
};

/** The card body and status line for the current state (pure, for tests). */
export function accountBodyHtml(state, result = '') {
  const status = RESULT_TEXT[result] && !(result === 'ok' && !state.user) ? RESULT_TEXT[result] : '';
  if (!state.checked) return { body: '', status: 'Checking whether sign-in is available…' };
  if (!state.enabled) {
    return {
      body: '',
      status: status || 'Sign-in is currently unavailable.',
    };
  }
  if (state.user) {
    const host = state.sandbox ? 'https://sandbox.orcid.org' : 'https://orcid.org';
    const id = esc(state.user.orcid);
    const who = state.user.name ? `<b>${esc(state.user.name)}</b>` : 'your ORCID account';
    return {
      body: `<p class="account-who">Signed in as ${who}<br><a class="orcid-id" href="${host}/${id}" target="_blank" rel="noopener noreferrer"><span class="orcid-mark" aria-hidden="true">iD</span> ${host.replace('https://', '')}/${id}</a></p>
<p class="small muted">MoCHI uses your ORCID iD to find your CHI papers in OpenAlex.</p>
<button type="button" class="btn" data-act="orcid-signout">Sign out</button>`,
      status: status || (state.user.name ? '' : 'Your ORCID name is private, so MoCHI shows your iD instead.'),
    };
  }
  return {
    body: `<a class="btn account-provider orcid-signin" href="auth/orcid/start?return=${encodeURIComponent('#/settings')}"><span class="orcid-mark" aria-hidden="true">iD</span> Sign in with ORCID${state.sandbox ? ' (sandbox)' : ''}</a>
<p class="small muted">${CIRCLE_SIGN_IN_NOTICE}</p>`,
    status: status || '',
  };
}

/** Fill the Settings card (#account-ribbons) once the server has answered. */
export async function wireAccountCard(root, { onChange } = {}) {
  const card = root.querySelector('#account-ribbons');
  if (!card) return;
  // Settings can render twice on load: keep the result until a card that is still on the page shows it.
  pendingResult = takeSignInResult() || pendingResult;
  const result = pendingResult;
  const state = await loadAuth({ force: Boolean(result) });
  if (!card.isConnected) return;
  pendingResult = '';
  const { body, status } = accountBodyHtml(state, result);
  const bodyEl = card.querySelector('#ac-body');
  const statusEl = card.querySelector('#ac-status');
  if (bodyEl) bodyEl.innerHTML = body;
  if (statusEl) statusEl.textContent = status;
  // The sign-in pitch (the line under the title, the sample card and footnote) is only
  // for people who are signed out. With sign-in off, the status line becomes an info note instead of a dead button.
  const pitch = ['#ac-intro', '#ac-foot'].map((sel) => card.querySelector(sel)).filter(Boolean);
  pitch.forEach((el) => { el.hidden = Boolean(state.user); });
  if (statusEl) statusEl.classList.toggle('settings-note', !state.enabled);
  // Signed in: the card (ribbons, bio, show in Circle) is edited in place inside the Account section (#154).
  const profileCard = root.querySelector('#profile-card');
  const profileHost = root.querySelector('#ac-profile');
  if (profileCard) profileCard.hidden = !state.user;
  if (state.user && profileHost) mountProfileEditor(profileHost, state.user, { sandbox: state.sandbox, initialSuggestion: () => initialSuggestion(state.user.orcid), visibilitySwitch: root.querySelector('#prof-show') });
  card.addEventListener('click', async (event) => {
    if (!event.target.closest('[data-act="orcid-signout"]')) return;
    try { await signOut(); } catch { /* offline: the cookie stays until it expires */ }
    if (statusEl) statusEl.textContent = 'Signed out.';
    if (bodyEl) bodyEl.innerHTML = accountBodyHtml(auth).body;
    pitch.forEach((el) => { el.hidden = false; });
    if (profileCard) profileCard.hidden = true;
    if (profileHost) profileHost.innerHTML = '';
    onChange?.({ justSignedIn: false, signedOut: true });
  });
  if (result === 'ok' && state.user) card.scrollIntoView?.({ block: 'nearest' });
  return { justSignedIn: result === 'ok' && !!state.user };
}
