/**
 * Opt-in “Show me as at CHI'27” card for Personal settings, plus the post-sign-in prompt.
 * Presence itself lives on the server (server/presence.mjs); this file is only the phone UI.
 */
import { auth } from './sign-in.js';

const API = (typeof window !== 'undefined' && window.MOCHI_CONFIG && window.MOCHI_CONFIG.apiBase) ? String(window.MOCHI_CONFIG.apiBase).replace(/\/+$/, '') : '';
const path = (p) => `${API}/api/v1${p}`;

export function presenceCardHtml() {
  return `<section class="card" aria-labelledby="presence-h" id="presence-card" hidden>
  <h3 id="presence-h">Visibility</h3>
  <label class="me-show" for="prof-show"><span><b>Show my card in Circle</b></span><input class="switch" type="checkbox" role="switch" id="prof-show" disabled></label>
  <p class="small muted">Your card becomes visible when you agree to share it during sign-in. Turn this off to hide your card.</p>
  <p class="small muted">The At CHI'27 listing shows your name to people who ask “who’s here”. It stays off unless you turn it on.</p>
  <div id="presence-prompt" class="presence-prompt" hidden></div>
  <div id="presence-body" class="presence-body">
    <p class="small muted" id="presence-status" role="status">Sign in with ORCID to choose whether to show yourself as at CHI'27.</p>
  </div>
</section>`;
}

export function presencePromptHtml() {
  return `<p><b>Show you as at CHI'27?</b> People who ask “who's here” will see your public name.</p>
    <div class="row"><button type="button" class="btn primary" data-act="presence-opt-in">Show me as at CHI'27</button>
    <button type="button" class="btn ghost" data-act="presence-later">Not now</button></div>`;
}

export function presenceEditorHtml(presence, { enabled = true } = {}) {
  if (!enabled) {
    return `<p class="small muted" id="presence-status" role="status">Sign-in is not available on this deployment, so presence is off.</p>`;
  }
  if (!presence) {
    return `<p class="small muted" id="presence-status" role="status">Sign in with ORCID to choose whether to show yourself as at CHI'27.</p>`;
  }
  const on = !!presence.optedIn;

  return `<div class="setrow"><label for="presence-on"><b>Show me as at CHI'27</b><br><span class="small muted">Uses your public ORCID name.</span></label>
    <input class="switch" type="checkbox" role="switch" id="presence-on" ${on ? 'checked' : ''}></div>
    <p class="small muted" id="presence-status" role="status"></p>`;
}

export function affiliationHtml(aff = '') {
  return `<details><summary aria-label="Edit affiliation"><span class="st-icon affiliation-add" aria-hidden="true">add</span><span class="affiliation-value">${escapeHtml(aff) || 'Add affiliation'}</span></summary>
    <form class="affiliation-form"><input class="input" id="presence-aff" aria-label="Affiliation" type="text" enterkeyhint="done" maxlength="200" autocomplete="organization" value="${escapeHtml(aff)}" placeholder="e.g. University of Illinois"></form><span class="small muted affiliation-status" role="status"></span></details>`;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export async function fetchPresence(fetchImpl = fetch) {
  const r = await fetchImpl(path('/me/presence'), { credentials: 'same-origin' });
  if (r.status === 401 || r.status === 503) return null;
  if (!r.ok) throw new Error('presence failed');
  const body = await r.json();
  return body.presence || null;
}

export async function savePresence({ optedIn, affiliation }, fetchImpl = fetch) {
  const r = await fetchImpl(path('/me/presence'), {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ optedIn, affiliation }),
  });
  if (!r.ok) throw new Error('Could not save presence');
  const body = await r.json();
  return body.presence;
}

export async function removePresence(fetchImpl = fetch) {
  const r = await fetchImpl(path('/me/presence'), { method: 'DELETE', credentials: 'same-origin' });
  if (!r.ok) throw new Error('Could not remove presence');
  const body = await r.json();
  return body.presence;
}

/**
 * Fill #presence-card. `prompt` is true after a fresh successful sign-in (opt-in stays off until they accept).
 */
export async function wirePresenceCard(root, { prompt = false, fetchImpl = fetch } = {}) {
  const card = root.querySelector('#presence-card');
  if (!card) return;
  const bodyEl = card.querySelector('#presence-body');
  const promptEl = card.querySelector('#presence-prompt');
  const enabled = !!auth.enabled;
  const user = auth.user;
  // Signed out (or no sign-in here): the Account card already offers sign-in, so this card stays hidden.
  if (!enabled || !user) {
    card.hidden = true;
    if (bodyEl) { bodyEl.innerHTML = presenceEditorHtml(null, { enabled }); bodyEl.hidden = false; }
    if (promptEl) { promptEl.hidden = true; promptEl.innerHTML = ''; }
    return;
  }
  card.hidden = false;
  let presence = null;
  try { presence = await fetchPresence(fetchImpl); } catch { presence = { optedIn: false, name: user.name, orcid: user.orcid, affiliation: '', saved: false }; }
  if (!card.isConnected) return;
  if (bodyEl) bodyEl.innerHTML = presenceEditorHtml(presence || { optedIn: false, name: user.name, orcid: user.orcid, affiliation: '', saved: false }, { enabled: true });
  if (promptEl) {
    const show = prompt && !(presence && presence.optedIn);
    promptEl.hidden = !show;
    promptEl.innerHTML = show ? presencePromptHtml() : '';
    // One control at a time: the prompt's buttons stand in for the switch until it is answered.
    if (bodyEl) bodyEl.hidden = show;
  }
  const status = () => card.querySelector('#presence-status');
  const affiliationHost = root.querySelector('#profile-affiliation');
  if (affiliationHost) affiliationHost.innerHTML = affiliationHtml(presence?.affiliation);
  const aff = affiliationHost?.querySelector('#presence-aff');
  const details = affiliationHost?.querySelector('details');
  if (details) details.ontoggle = () => { if (details.open) aff?.focus(); };
  let saving = false;
  const put = async (optedIn) => {
    if (saving) return;
    saving = true;
    const affStatus = affiliationHost?.querySelector('.affiliation-status');
    if (aff) aff.readOnly = true;
    if (affStatus) affStatus.textContent = 'Saving…';
    try {
      const next = await savePresence({ optedIn, affiliation: aff ? aff.value : '' }, fetchImpl);
      if (affiliationHost) {
        affiliationHost.querySelector('.affiliation-value').textContent = next.affiliation || 'Add affiliation';
        if (details.open) {
          details.open = false;
          details.querySelector('summary').focus();
        }
      }
      if (bodyEl) bodyEl.innerHTML = presenceEditorHtml(next, { enabled: true });
      if (promptEl) { promptEl.hidden = true; promptEl.innerHTML = ''; }
      if (bodyEl) bodyEl.hidden = false;
      if (affStatus) affStatus.textContent = '';
      bind();
    } catch {
      const message = 'Could not save that. Please try again.';
      if (status()) status().textContent = message;
      if (affStatus) affStatus.textContent = message;
    } finally {
      saving = false;
      if (aff) aff.readOnly = false;
    }
  };
  function bind() {
    card.querySelector('#presence-on')?.addEventListener('change', (e) => put(e.target.checked));
    if (affiliationHost) affiliationHost.querySelector('form').onsubmit = (event) => {
      event.preventDefault();
      const on = card.querySelector('#presence-on');
      put(on ? on.checked : false);
    };
    card.querySelector('[data-act="presence-opt-in"]')?.addEventListener('click', () => put(true));
    card.querySelector('[data-act="presence-later"]')?.addEventListener('click', () => {
      if (promptEl) { promptEl.hidden = true; promptEl.innerHTML = ''; }
      if (bodyEl) bodyEl.hidden = false;
    });
  }
  bind();
}
