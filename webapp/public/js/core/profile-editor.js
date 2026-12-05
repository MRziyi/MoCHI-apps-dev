/**
 * The signed-in card in Settings → Account (issue #154, step 1), edited in place.
 * Shown only when signed in with ORCID. Ribbons (up to 5, one primary), a one-line bio and a "show me in Circle"
 * switch; every change is saved at once to /api/v1/me/profile (server/profiles.mjs). Validation is the same module on both sides.
 */
import { PRESET_RIBBONS, MAX_RIBBONS, MAX_BIO_LENGTH, MAX_CUSTOM_LABEL_LENGTH, normalizeRibbons, normalizeBio, ribbonColor, ribbonInk, ROLE_KEYS } from './ribbons.js';

const API = 'api/v1/me/profile';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function call(method, body, fetchImpl = fetch) {
  const res = await fetchImpl(API, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) throw Object.assign(new Error(data.error || `Could not save (${res.status}).`), { status: res.status, details: data.details || null });
  return data;
}

const ROLE = PRESET_RIBBONS.filter((r) => r.group === 'role');
const INTENT = PRESET_RIBBONS.filter((r) => r.group !== 'role');

/** What the person has chosen, in the shape the API takes. */
export function draftToPayload(d) {
  return {
    ribbons: d.ribbons.map((r) => (r.kind === 'custom' ? { kind: 'custom', label: r.label } : { kind: 'preset', key: r.key })),
    primaryRibbonKey: d.primaryRibbonKey || null,
    bio: d.bio,
    show: Boolean(d.show),
  };
}

/** Toggle a preset in the draft (pure). Returns { draft, error }. */
export function togglePreset(d, key) {
  const has = d.ribbons.some((r) => r.key === key);
  if (has) {
    const ribbons = d.ribbons.filter((r) => r.key !== key);
    return { draft: { ...d, ribbons, primaryRibbonKey: d.primaryRibbonKey === key ? null : d.primaryRibbonKey } };
  }
  const p = PRESET_RIBBONS.find((r) => r.key === key);
  // One role: picking a role replaces the previous one (and keeps its place and primary star).
  if (ROLE_KEYS.has(key)) {
    const i = d.ribbons.findIndex((r) => ROLE_KEYS.has(r.key));
    if (i >= 0) {
      const old = d.ribbons[i].key;
      const ribbons = d.ribbons.map((r, j) => (j === i ? { key, label: p.label, kind: 'preset' } : r));
      return { draft: { ...d, ribbons, primaryRibbonKey: d.primaryRibbonKey === old ? key : d.primaryRibbonKey } };
    }
  }
  if (d.ribbons.length >= MAX_RIBBONS) return { draft: d, error: `Up to ${MAX_RIBBONS} ribbons. Remove one first.` };
  return { draft: { ...d, ribbons: [...d.ribbons, { key, label: p.label, kind: 'preset' }] } };
}

/** Add a custom ribbon (pure), with the same rules the server applies. */
export function addCustom(d, label) {
  const next = normalizeRibbons([...draftToPayload(d).ribbons, { kind: 'custom', label }], null);
  if (next.error) return { draft: d, error: next.error.replace(/^custom ribbon label must be <= (\d+) chars$/, 'Keep it to $1 characters.') };
  return { draft: { ...d, ribbons: next.ribbons } };
}

const icon = (name) => `<span class="st-icon" aria-hidden="true">${name}</span>`;
const STAR = '<svg class="me-star" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17.1 6.6 20l1.1-6.1L3.2 9.6l6.1-.8z"/></svg>';
const initials = (name) => { const w = String(name || '').trim().split(/\s+/).filter(Boolean); return w.length ? ((w[0][0] || '') + (w.length > 1 ? w.at(-1)[0] : '')).toUpperCase() : 'iD'; };

/**
 * The card, edited in place (pure). Ribbons sit under the name: tap one to make it primary. "Edit ribbons" opens the
 * role (one of four), the other presets and the custom field, and shows × on each ribbon. The bio is one line that opens into a field.
 * `ui`: { adding, editingBio, bioDraft, orcidHref, orcidText }.
 */
export function cardHtml(d, name, ui = {}) {
  const order = (r) => { const i = PRESET_RIBBONS.findIndex((p) => p.key === r.key); return i < 0 ? PRESET_RIBBONS.length : i; };
  const ordered = [...d.ribbons].sort((a, b) => (b.key === d.primaryRibbonKey) - (a.key === d.primaryRibbonKey) || order(a) - order(b) || a.label.localeCompare(b.label));
  const ribbons = ordered.map((r) => {
    const primary = r.key === d.primaryRibbonKey;
    return `<li class="me-ribbon${primary ? ' primary' : ''}" style="--ribbon-color:${ribbonColor(r.key)};--ribbon-ink:${ribbonInk(r.key)}">
      <button type="button" class="me-ribbon-label" data-primary="${esc(r.key)}" aria-pressed="${primary}" aria-label="${esc(r.label)}: ${primary ? 'primary ribbon, shown first' : 'make this your primary ribbon'}">${primary ? STAR : ''}${esc(r.label)}</button>
      ${ui.adding ? `<button type="button" class="me-ribbon-x" data-remove="${esc(r.key)}" aria-label="Remove ${esc(r.label)}">${icon('close')}</button>` : ''}
    </li>`;
  }).join('');
  const presetChips = (list, { radio = false } = {}) => list.map((r) => {
    const on = d.ribbons.some((x) => x.key === r.key);
    const state = radio ? `role="radio" aria-checked="${on}"` : `aria-pressed="${on}"`;
    return `<button type="button" class="${radio ? 'me-role' : 'ribbon-toggle'}" ${state} data-preset="${esc(r.key)}">${esc(r.label)}</button>`;
  }).join('');
  const picker = ui.adding ? `<div class="me-picker" id="prof-picker">
    <fieldset class="profile-fs"><legend id="prof-role-h">Role</legend><div class="me-roles" role="radiogroup" aria-labelledby="prof-role-h">${presetChips(ROLE, { radio: true })}</div></fieldset>
    <fieldset class="profile-fs"><legend>Digital Ribbons</legend><div class="ribbon-toggles">${presetChips(INTENT)}</div></fieldset>
    <div class="profile-custom">
      <label for="prof-custom">Your own ribbon</label>
      <div class="row"><input class="input" id="prof-custom" maxlength="${MAX_CUSTOM_LABEL_LENGTH}" placeholder="Ask me about ..."><button type="button" class="btn sm" data-act-local="add-custom">Add</button></div>
    </div>
  </div>` : '';
  const bioText = ui.editingBio ? (ui.bioDraft ?? d.bio) : d.bio;
  const bio = ui.editingBio ? `<div class="me-bio-edit">
    <label for="prof-bio" class="small">Short bio <span class="muted">(no email or phone number)</span></label>
    <div class="me-bio-field"><textarea class="input" id="prof-bio" maxlength="${MAX_BIO_LENGTH}" rows="3" placeholder="What you work on, what you'd like to talk about">${esc(bioText)}</textarea>${icon('edit')}</div>
    <div class="row"><span class="small muted" id="prof-bio-count">${[...bioText].length} / ${MAX_BIO_LENGTH}</span><button type="button" class="btn sm ghost" data-act-local="cancel-bio">Cancel</button><button type="button" class="btn sm primary" data-act-local="save-bio">Done</button></div>
  </div>` : `<button type="button" class="input me-bio${d.bio ? '' : ' is-empty'}" data-act-local="edit-bio" aria-label="${d.bio ? 'Edit your short bio' : 'Add a short bio'}"><span>${d.bio ? esc(d.bio) : 'Short bio'}</span>${icon('edit')}</button>`;
  return `<div class="me-card">
  <div class="me-identity"><div class="me-head"><span class="me-avatar" aria-hidden="true">${esc(initials(name))}</span>
    <div class="me-id"><div class="me-name-line"><div class="me-name">${esc(name || 'Your card')}</div>${ui.orcidHref ? `<a class="me-orcid" href="${esc(ui.orcidHref)}" target="_blank" rel="noopener noreferrer">iD ${esc(ui.orcidText)}</a>` : ''}</div><div data-affiliation-slot></div></div></div>
  <div class="me-card-footer"><ul class="me-ribbons" aria-label="Your ribbons">${ribbons}</ul><div class="me-actions"><button type="button" class="me-add" data-act-local="toggle-add" aria-expanded="${Boolean(ui.adding)}" aria-controls="prof-picker">${icon(ui.adding ? 'close' : d.ribbons.length ? 'edit' : 'add')}${ui.adding ? 'Done' : d.ribbons.length ? 'Edit ribbons' : 'Add ribbons'}</button><button type="button" class="me-add" data-act="orcid-signout">Sign out</button></div></div>
  ${picker}
  </div>
  <section class="me-research" aria-labelledby="research-h"><div class="me-research-heading"><h3 id="research-h">Research interests</h3>
  <button type="button" class="btn sm ghost" data-act-local="suggest-bio" ${ui.suggesting ? 'disabled' : ''}>Suggest from your ORCID papers</button></div>
  <div class="me-research-card">${bio}</div></section>
</div>`;
}

function editorHtml(d, name, ui) {
  return `<div class="profile-editor">
  ${cardHtml(d, name, ui)}
  <p class="small muted" id="prof-status" role="status"></p>

</div>`;
}

/** Mount the card into `host` for a signed-in user. Every change is saved at once; a failed save puts the last saved card back. */
export async function mountProfileEditor(host, user, { sandbox = false, visibilitySwitch, initialSuggestion } = {}) {
  if (!host) return;
  host.innerHTML = '<p class="small muted">Loading your card…</p>';
  let profile;
  try { profile = (await call('GET')).profile; } catch (err) { host.innerHTML = `<p class="small muted">Your card could not be loaded (${esc(err.message)}).</p>`; return; }
  const fromProfile = (p) => ({ ribbons: p.ribbons || [], primaryRibbonKey: p.primaryRibbonKey || null, bio: p.bio || '', show: Boolean(p.show) });
  let draft = fromProfile(profile);
  let lastSaved = draft;
  let seq = 0;
  const name = profile.name || user?.name || '';
  const orcidHost = sandbox ? 'https://sandbox.orcid.org' : 'https://orcid.org';
  const ui = { adding: false, editingBio: false, bioDraft: '', orcidHref: user?.orcid ? `${orcidHost}/${user.orcid}` : '', orcidText: user?.orcid || '' };

  const affiliation = host.parentElement?.querySelector('#profile-affiliation');
  const status = (text) => { const el = host.querySelector('#prof-status'); if (el) el.textContent = text; };
  const draw = (msg = '', focus = '') => {
    if (visibilitySwitch) { visibilitySwitch.checked = draft.show; visibilitySwitch.disabled = false; }
    host.innerHTML = editorHtml(draft, name, ui);
    if (affiliation) host.querySelector('[data-affiliation-slot]').append(affiliation);
    if (msg) status(msg);
    if (focus) host.querySelector(focus)?.focus();
  };
  // ponytail: saves are not queued; two quick edits send two PUTs and the newer response wins here. Queue them if the server ever reorders.
  const commit = async (focus = '') => {
    const mine = ++seq;
    draw('Saving…', focus);
    try {
      const out = await call('PUT', draftToPayload(draft));
      if (mine !== seq) return;
      draft = fromProfile(out.profile); lastSaved = draft;
      draw(draft.show ? 'Saved. Your card shows in Circle.' : 'Saved. Only you can see this card.', focus);
    } catch (err) {
      if (mine !== seq) return;
      draft = lastSaved;
      draw(`${err.message} Your last saved card is shown.`, focus);
    }
  };
  draw();
  let bioRevision = 0;
  if (!draft.bio.trim() && initialSuggestion) {
    status('Reading your public ORCID record…');
    initialSuggestion().then((bio) => {
      if (!host.isConnected || !host.querySelector('.me-card') || bioRevision || draft.bio) return;
      if (!bio) { status('You can add your short bio here.'); return; }
      ui.editingBio = true;
      ui.bioDraft = bio;
      draw('Drafted from ORCID. Review and select Done to save.');
    }).catch(() => {
      if (!bioRevision) status('Could not read your ORCID record. You can retry below.');
    });
  }

  host.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || !host.contains(t)) return;
    if (t.dataset.preset) {
      const r = togglePreset(draft, t.dataset.preset);
      const focus = `[data-preset="${t.dataset.preset}"]`;
      if (r.error) { draw(r.error, focus); return; }
      draft = r.draft; commit(focus); return;
    }
    if (t.dataset.primary) { draft = { ...draft, primaryRibbonKey: draft.primaryRibbonKey === t.dataset.primary ? null : t.dataset.primary }; commit(`[data-primary="${t.dataset.primary}"]`); return; }
    if (t.dataset.remove) { draft = togglePreset(draft, t.dataset.remove).draft; commit('.me-add'); return; }
    const act = t.dataset.actLocal;
    if (['edit-bio', 'suggest-bio', 'cancel-bio', 'save-bio'].includes(act)) bioRevision++;
    if (act === 'toggle-add') { ui.adding = !ui.adding; draw('', '.me-add'); return; }
    if (act === 'add-custom') {
      const r = addCustom(draft, host.querySelector('#prof-custom')?.value || '');
      if (r.error) { draw(r.error, '#prof-custom'); return; }
      draft = r.draft; commit('#prof-custom'); return;
    }
    if (act === 'suggest-bio') {
      if (ui.suggesting) return;
      const currentBio = () => ui.editingBio ? ui.bioDraft : draft.bio;
      const original = currentBio();
      if (original.trim() && !window.confirm('Replace your bio draft with a suggestion from ORCID?')) return;
      ui.suggesting = true;
      t.disabled = true;
      status('Reading your public ORCID record…');
      try {
        const res = await fetch('api/v1/me/bio-suggestion', { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Could not read your ORCID record. Try again.');
        const { bio } = await res.json();
        if (!host.contains(t) || currentBio() !== original) return;
        if (!bio) { status('No public works or employer found on your ORCID record.'); return; }
        ui.editingBio = true;
        ui.bioDraft = bio;
        draw('Review your draft, then select Done to save.', '#prof-bio');
      } catch {
        status('Could not read your ORCID record. Try again.');
      } finally {
        ui.suggesting = false;
        const button = host.querySelector('[data-act-local="suggest-bio"]');
        if (button) button.disabled = false;
      }
      return;
    }
    if (act === 'edit-bio') { ui.editingBio = true; ui.bioDraft = draft.bio; draw('', '#prof-bio'); return; }
    if (act === 'cancel-bio') { ui.editingBio = false; draw('', '.me-bio'); return; }
    if (act === 'save-bio') {
      const b = normalizeBio(ui.bioDraft);
      if (b.error) { status(b.error.replace(/^bio /, 'Your bio ')); return; }
      ui.editingBio = false; draft = { ...draft, bio: b.bio }; commit('.me-bio'); return;
    }

  });
  host.addEventListener('input', (e) => {
    if (e.target.id === 'prof-bio') {
      ui.bioDraft = e.target.value;
      const c = host.querySelector('#prof-bio-count'); if (c) c.textContent = `${[...ui.bioDraft].length} / ${MAX_BIO_LENGTH}`;
    }
  });
  visibilitySwitch?.addEventListener('change', () => { draft = { ...draft, show: visibilitySwitch.checked }; commit(); });
  host.addEventListener('keydown', (e) => {
    if (e.target.id === 'prof-custom' && e.key === 'Enter') { e.preventDefault(); host.querySelector('[data-act-local="add-custom"]')?.click(); }
  });
}
