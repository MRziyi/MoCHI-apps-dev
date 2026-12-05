/**
 * The "post a circle" sheet (talk-to-post). Step 1: say it in your own words (typed or spoken) or pick a type.
 * Step 2: the form, filled in from those words where the server could read them, with at most two questions for
 * what is still missing. Editing a circle opens step 2 directly.
 * Pure HTML builders and data helpers; the controller (events, fetches, voice, focus) is in circle.js.
 * Icons are ligature names from the subset font (css/circle-soft.css); never emoji.
 */
import { uiGlyph } from '../core/ui-glyphs.js';
import { PRESET_RIBBONS } from '../core/ribbons.js';
import { CIRCLE_KINDS, LIMITS, TYPE_LIMITS, kindOf, detailTags, normalizeDetails, missingFields, parseLocal , kindHue } from '../core/circles.js';
import { circleFloors } from '../core/floor-plans.js';

export const SAY_MAX = 500;
const PHOTO_ALT_MAX = 80;
const QUESTIONS = { kind: 'what kind of circle is this?', title: 'what should it be called?', startsAt: 'when is it?', place: 'where should people meet?' };
const NEEDS = { startsAt: 'a time', place: 'a place' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (name, filled = false) => `<span class="ms-icon${filled ? ' is-filled' : ''}" aria-hidden="true">${uiGlyph(name)}</span>`;
const meta = (symbol, text) => `<span class="ms-meta">${icon(symbol)}${esc(text)}</span>`;

/** The words before a question: how many are left. */
export const askLead = (i, n) => (n === 1 ? 'One question left' : `Question ${i + 1} of ${n}`);

/** A draft as the form holds it. time is "HH:MM" on the programme day at dayIndex; size is the field's text. */
export function emptyDraft(over = {}) {
  return { kind: '', title: '', place: '', note: '', size: '', audience: [], dayIndex: 0, time: '', spot: null, offsite: false, photo: null, details: {}, ...over };
}

/** What the server read from the person's words (POST /circle/draft), laid over a starting draft. Nothing is invented. */
export function draftFromParsed(parsed, days = [], base = emptyDraft()) {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const d = { ...base, audience: [...(base.audience || [])], details: { ...(base.details || {}) } };
  if (typeof p.kind === 'string') d.kind = p.kind;
  if (typeof p.title === 'string') d.title = p.title.slice(0, LIMITS.title);
  if (typeof p.place === 'string') d.place = p.place.slice(0, LIMITS.place);
  if (Number.isInteger(p.size)) d.size = p.size;
  if (p.offsite === true) d.offsite = true;
  if (p.details && typeof p.details === 'object') d.details = { ...d.details, ...p.details };
  // The form can only show a programme day, so a time on any other date stays open.
  const when = parseLocal(p.startsAt);
  const at = when ? days.findIndex((x) => x.iso === when.date) : -1;
  if (at >= 0) { d.dayIndex = at; d.time = when.time; }
  return d;
}

/** The body for POST or PUT /circle/circles: day and time become startsAt; only the type's own details are sent. */
export function draftToBody(d, days = []) {
  const day = days[d.dayIndex];
  const time = String(d.time || '').slice(0, 5);
  const details = {};
  for (const def of kindOf(d.kind).details) {
    const v = (d.details || {})[def.key];
    if (def.kind === 'boolean') { if (v === true) details[def.key] = true; } else if (typeof v === 'string' && v.trim()) details[def.key] = v.trim();
  }
  return {
    kind: d.kind || '', title: d.title || '', place: d.place || '', note: d.note || '', audience: [...(d.audience || [])],
    startsAt: day && time ? `${day.iso}T${time}` : '', size: d.size === '' || d.size == null ? null : Number(d.size),
    offsite: Boolean(d.offsite), spot: d.offsite ? null : d.spot || null, details,
  };
}

/** What the form still lacks for its type (see missingFields). A spot on the map or off-site counts as a place. */
export function missingNow(d, days = [], kinds = []) {
  const body = draftToBody(d, days);
  return missingFields({ kind: body.kind, title: body.title.trim(), place: body.place.trim() || (body.spot ? 'map' : ''), startsAt: body.startsAt, offsite: body.offsite }, kinds);
}

/** Copy what is typed in the form (under root) into the draft. A field that is not on screen keeps its value. */
export function readForm(root, d) {
  if (!root || !d) return d;
  const el = (id) => root.querySelector(`#${id}`);
  for (const [id, key] of [['cp-title', 'title'], ['cp-place', 'place'], ['cp-note', 'note'], ['cp-time', 'time'], ['cp-size', 'size'], ['cp-nt', 'newTypeLabel']]) {
    const e = el(id);
    if (e) d[key] = e.value;
  }
  const day = el('cp-day');
  if (day) d.dayIndex = Number(day.value) || 0;
  const off = el('cp-off');
  if (off) d.offsite = Boolean(off.checked);
  const alt = el('cp-photo-alt');
  if (alt && d.photo && !d.photo.removed) d.photo.alt = alt.value;
  const more = el('cp-more');
  if (more) d.moreOpen = Boolean(more.open);
  for (const def of kindOf(d.kind).details) {
    const e = el(`cp-d-${def.key}`);
    if (e) d.details = { ...(d.details || {}), [def.key]: def.kind === 'boolean' ? Boolean(e.checked) : e.value };
  }
  return d;
}

/** The sheet around a step: a scrim and the dialog. The controller puts it in the #circle-sheet layer. */
export const sheetHtml = (inner) => `<div class="ms-scrim" data-scrim></div><div class="ms-sheet" role="dialog" aria-modal="true" aria-labelledby="cp-h">${inner}</div>`;

const head = (title) => `<header class="ms-sheet__head"><h2 id="cp-h" class="ms-section-title" tabindex="-1">${esc(title)}</h2><button type="button" class="ms-iconbtn ms-hit" data-close-post aria-label="Close">${icon('close')}</button></header>`;
const kindChip = (k, on) => `<button type="button" class="ms-chip ms-hit ms-hue ms-h${kindHue(k.key)}${on ? ' is-selected' : ''}" data-pick-kind="${esc(k.key)}" aria-pressed="${on}">${icon(k.symbol || 'label')}${esc(k.label)}${k.isNew ? ' <span class="cp-new">new</span>' : ''}</button>`;

/** What to say when a recording fails, by the browser's error code (speech.js passes it through). */
const VOICE_MSG = {
  'not-allowed': 'The microphone is blocked for this site. Allow it in your browser settings, or type instead.',
  'service-not-allowed': 'The microphone is blocked for this site. Allow it in your browser settings, or type instead.',
  'audio-capture': 'No microphone was found. You can type instead.',
  network: 'Speech needs an internet connection in this browser. You can type instead.',
  'language-not-supported': 'This browser cannot recognise the language set in Settings. You can type instead.',
  'no-speech': "Didn't hear anything. Tap the mic and try again, or type instead.",
  empty: "Didn't hear anything. Tap the mic and try again, or type instead.",
};

export const WHEEL_ROW = 40; // px, one row of the time wheel (the CSS uses the same number)
const two = (n) => String(n).padStart(2, '0');
/** The values on each wheel: hours 00–23; minutes in fives, plus the current minute when it is not on a five. */
export function wheelValues(time) {
  const m = /^(\d{2}):(\d{2})$/.exec(time || '');
  const mins = Array.from({ length: 12 }, (_, i) => two(i * 5));
  if (m && !mins.includes(m[2])) { mins.push(m[2]); mins.sort(); }
  return { hours: Array.from({ length: 24 }, (_, i) => two(i)), mins, h: m ? m[1] : '', m: m ? m[2] : '' };
}
/** A time wheel like a phone's: two columns that snap, the middle row is the choice. The controller (circle.js) reads the scroll. */
export function timeWheelHtml(time) {
  const w = wheelValues(time);
  const col = (name, label, list, cur) => `<div class="cp-wheel__col" data-wheel="${name}" role="listbox" aria-label="${label}" tabindex="0">${list.map((v) => `<div class="cp-wheel__opt" role="option" data-v="${v}" aria-selected="${v === cur}">${v}</div>`).join('')}</div>`;
  return `<div class="cp-wheel" id="cp-wheel" role="group" aria-label="Pick a time">
        <div class="cp-wheel__cols"><div class="cp-wheel__band" aria-hidden="true"></div>${col('h', 'Hour', w.hours, w.h)}<span class="cp-wheel__sep" aria-hidden="true">:</span>${col('m', 'Minute', w.mins, w.m)}</div>
        <div class="cp-wheel__foot"><button type="button" class="ms-btn ms-btn--text ms-hit" data-time-clear>No time yet</button><button type="button" class="ms-btn ms-btn--tonal ms-hit" data-time-done>Done</button></div>
      </div>`;
}

/**
 * Step 1. st: { text, kind, recording, heard, voice: ''|<error code>, busy, status }.
 * canListen: the browser has speech recognition (else no mic). engine: who does the recognising (shown before the first recording).
 */
/** "Online discussion" sits with the types in the post sheet, but it starts a discussion (no time or place), not a circle. */
export const ONLINE_KIND = 'online';
const GLOBE = '<svg class="cp-kind__svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5M12 3.5C9.6 5.8 8.4 8.6 8.4 12s1.2 6.2 3.6 8.5"/></svg>';
/** What a type's circle puts in the text box: one line with the time, place and size the reader can pick out. */
const TEMPLATES = {
  research: 'Research chat about LLM evaluation tomorrow at 15:00 in Room 303, up to 6 people',
  jobs: 'Jobs chat to share leads tomorrow at 16:00 in the lobby, 5 people',
  lunch: 'Lunch tomorrow at 12:30, meet in the lobby, 6 people',
  dinner: 'Dinner tonight at 19:00 near the venue, 6 people',
  coffee: 'Coffee at 10:30 near Hall A, up to 4 people',
  outing: 'Walk along the harbour tomorrow at 7:00, meet at the main entrance',
  [ONLINE_KIND]: 'When should AI help fade? Share how you would test it.',
};
export function templateText(key, kinds = CIRCLE_KINDS) {
  return TEMPLATES[key] || `${kinds.find((k) => k.key === key)?.label || 'Meet up'} tomorrow at 14:00 in the lobby, 6 people`;
}

export function sayStepHtml(st, { kinds = CIRCLE_KINDS, canListen = false, engine = '' } = {}) {
  const s = st || {};
  const picked = s.kind && s.kind !== ONLINE_KIND ? kinds.find((k) => k.key === s.kind) : null;
  const voiceLine = s.recording ? '<span class="ms-live"></span>Recording · tap the square to stop'
    : s.voice ? esc(VOICE_MSG[s.voice] || "Couldn't hear that. You can type instead.")
      : !s.heard && engine ? `Speaking uses ${esc(engine)}.` : '';
  // The mic sits inside the text box, bottom right; the line under the box says who recognises the speech, or what went wrong.
  const mic = !canListen ? '' : `<button type="button" class="ms-iconbtn ms-iconbtn--tonal cp-mic${s.recording ? ' is-recording' : ''}" data-mic aria-pressed="${Boolean(s.recording)}" aria-label="${s.recording ? 'Stop recording' : 'Say it instead of typing'}">${icon(s.recording ? 'stop' : 'mic', Boolean(s.recording))}</button>`;
  const voice = !canListen ? '' : `<p class="cp-voice__text${s.recording ? ' is-recording' : ''}" id="cp-voice" role="status">${voiceLine}</p>`;
  const asks = picked ? [...kindOf(picked.key, kinds).required.map((f) => NEEDS[f]).filter(Boolean), ...kindOf(picked.key, kinds).details.map((x) => x.label.toLowerCase())] : [];
  // One small circle per type, in a row under the text box: white, ringed and drawn in the type's colour.
  const circle = (key, label, glyph, hue, isNew = false) => { const on = key === s.kind; return `<button type="button" class="cp-kind ms-hue ms-h${hue}${on ? ' is-selected' : ''}" data-pick-kind="${esc(key)}" aria-pressed="${on}"><span class="cp-kind__dot">${glyph}</span><span class="cp-kind__label">${esc(label)}${isNew ? ' <span class="cp-new">new</span>' : ''}</span></button>`; };
  const circles = kinds.map((k) => circle(k.key, k.label, icon(k.symbol || 'label'), kindHue(k.key), k.isNew)).join('') + circle(ONLINE_KIND, 'Online discussion', GLOBE, 6);
  return `<div class="ms-sheet__grip" aria-hidden="true"></div>
  <header class="ms-sheet__head cp-head">
    <div class="cp-head__text"><h2 id="cp-h" class="ms-section-title" tabindex="-1">Post a circle</h2><p class="cp-head__sub">Lunch, coffee, a research chat or an outing</p></div>
    <button type="button" class="ms-iconbtn ms-hit" data-close-post aria-label="Close">${icon('close')}</button>
  </header>
  <form class="ms-sheet__form" id="cp-form" data-step="say" novalidate>
    <div class="ms-sheet__body">
      <div class="cp-steps" role="img" aria-label="Step 1 of 2"><span class="is-on"></span><span></span></div>
      <div class="cp-ask-head"><label class="cp-question" for="cp-say">What do you want to start?</label><span class="cp-count" aria-hidden="true">1 / 2</span></div>
      <div class="cp-saybox"><textarea class="cp-input cp-say${canListen ? ' has-mic' : ''}" id="cp-say" rows="3" maxlength="${SAY_MAX}" placeholder="For example: Thai lunch tomorrow at 12:30, six people, meet in the lobby"${canListen ? ' aria-describedby="cp-voice"' : ''}>${esc(s.text || '')}</textarea>${mic}</div>
      ${voice}
      <div class="cp-field">
        <span class="cp-from" id="cp-kinds-l">Or start from</span>
        <div class="cp-starters" role="group" aria-labelledby="cp-kinds-l">${circles}</div>
        ${picked ? `<p class="cp-hint" id="cp-asks">${esc(`${picked.label} asks for: ${asks.join(', ')}.`)}</p>`
          : s.kind === ONLINE_KIND ? '<p class="cp-hint" id="cp-asks">No time or place: Next opens a discussion everyone can reply to online.</p>' : ''}
      </div>
    </div>
    <footer class="ms-sheet__foot">
      <p class="cp-status" id="cp-status" role="status">${esc(s.status || '')}</p>
      <button type="submit" class="ms-btn ms-btn--filled cp-next" data-fill${s.busy ? ' aria-disabled="true"' : ''}>${s.busy ? 'Filling in…' : 'Next'}</button>
      <p class="cp-fine">${esc("Your words are sent to MoCHI's language model to fill in the form. They are not stored.")}</p>
    </footer>
  </form>`;
}

/** The tags the card will show for this draft: its type, the type's details, Off-site. Empty until a type is chosen. */
export function tagsPreviewHtml(d, kinds = CIRCLE_KINDS) {
  if (!d?.kind) return '';
  const k = kindOf(d.kind, kinds);
  const details = normalizeDetails(d.kind, d.details);
  return `<span class="ms-meta ms-meta--type">${icon(k.symbol)}${esc(k.label)}</span>${detailTags({ kind: d.kind, details, offsite: d.offsite }, kinds).map((t) => meta(t.symbol, t.label)).join('')}`;
}

function photoHtml(d) {
  const ph = d.photo && !d.photo.removed;
  return `<div class="cp-field">
      <span class="cp-label">Photo <span class="cp-opt">optional</span></span>
      <input type="file" id="cp-photo" accept="image/jpeg,image/png,image/webp,image/*" hidden>
      ${ph && d.photo.preview ? `<img class="cp-photo-preview" src="${esc(d.photo.preview)}" alt="${esc(d.photo.alt || d.title || 'Preview')}">` : ''}
      <div class="cp-row"><button type="button" class="ms-btn ms-btn--ghost ms-hit" data-photo-pick>${ph ? 'Replace photo' : 'Add photo'}</button>${ph ? '<button type="button" class="ms-btn ms-btn--text ms-hit" data-photo-remove>Remove</button>' : ''}</div>
    </div>
    ${ph ? `<div class="cp-field"><label class="cp-label" for="cp-photo-alt">Photo description</label><input class="cp-input" id="cp-photo-alt" maxlength="${PHOTO_ALT_MAX}" value="${esc(d.photo.alt || '')}" placeholder="What the photo shows" autocomplete="off"></div>` : ''}`;
}

/**
 * Step 2. d: the draft (emptyDraft's shape, plus id when editing, newTypeLabel, moreOpen).
 * ctx: model (days, floors); kinds: every type (allKinds); missing: required fields still open; similar: circles the
 * person could join instead; editing; addingType / changingType: the type chooser's state; filled: the values came
 * from the person's words; canGoBack: step 1 holds words to return to; plain: mark missing fields, never ask; status.
 * One or two missing fields are each asked as a question around the field; three or more are only marked.
 */
export function formStepHtml(d, { model = null, kinds = CIRCLE_KINDS, missing = [], similar = [], editing = false, addingType = false, changingType = false, filled = false, canGoBack = false, plain = false, status = '', timeOpen = false } = {}) {
  const days = model?.days || [];
  const floors = circleFloors(model);
  const k = d.kind ? kindOf(d.kind, kinds) : null;
  const open = (missing || []).filter((f) => QUESTIONS[f]);
  const asked = !plain && open.length <= 2 ? Object.keys(QUESTIONS).filter((f) => open.includes(f)) : [];
  const marked = new Set(asked.length ? [] : open);
  const inv = (f) => (marked.has(f) ? ' aria-invalid="true"' : '');
  /** A field, as a question when it is one of the (at most two) asked ones. */
  const field = (name, inner, chips = '') => {
    const i = asked.indexOf(name);
    if (i < 0) return `<div class="cp-field" data-field="${name}">${inner}</div>`;
    return `<div class="cp-field cp-ask" data-field="${name}"><p class="cp-ask__q"><span class="cp-ask__lead">${askLead(i, asked.length)}</span>: <span class="ms-mark">${QUESTIONS[name]}</span></p>${inner}${chips ? `<div class="cp-kinds cp-ask__chips" role="group" aria-label="Quick answers">${chips}</div>` : ''}</div>`;
  };

  const strips = (similar || []).map((c) => {
    const at = parseLocal(c.startsAt)?.time || '';
    const room = c.seatsLeft == null ? 'no limit' : `${Number(c.seatsLeft)} left`;
    return `<div class="ms-strip cp-similar"><p class="cp-similar__text">Already posted: <b>${esc(c.title)}</b>${at ? `, ${esc(at)}` : ''}, ${esc(room)}</p><button type="button" class="ms-btn ms-btn--tonal ms-btn--sm ms-hit" data-join="${esc(c.id)}">Join that</button></div>`;
  }).join('');

  const chooser = !k || changingType || addingType;
  const addRow = !addingType ? '' : `<div class="cp-newtype">
      <label class="cp-label" for="cp-nt">New type</label>
      <div class="cp-row"><input class="cp-input" id="cp-nt" maxlength="${TYPE_LIMITS.max}" placeholder="Board games" value="${esc(d.newTypeLabel || '')}" aria-describedby="cp-nt-hint" autocomplete="off"><button type="button" class="ms-btn ms-btn--tonal ms-hit" data-type-add>Add</button><button type="button" class="ms-btn ms-btn--text ms-hit" data-type-cancel>Cancel</button></div>
      <p class="cp-hint" id="cp-nt-hint" role="status">Short and general, so others can reuse it. Everyone will see it as a type.</p>
    </div>`;
  const typeInner = `<span class="cp-label" id="cp-kind-l">Type</span>
      ${chooser
    ? `<div class="cp-kinds" role="group" aria-labelledby="cp-kind-l"${marked.has('kind') ? ' data-invalid="true"' : ''}>${kinds.map((x) => kindChip(x, x.key === d.kind)).join('')}${addingType ? '' : `<button type="button" class="ms-chip ms-hit cp-addtype" data-add-type>${icon('add')}Add a type</button>`}</div>${addRow}`
    : `<div class="cp-row"><span class="ms-chip is-selected cp-kind-now ms-hue ms-h${kindHue(k.key)}">${icon(k.symbol)}${esc(k.label)}</span><button type="button" class="ms-btn ms-btn--text ms-hit" data-change-type>Change type</button></div>`}`;

  const titleInner = `<label class="cp-label" for="cp-title">Title</label><input class="cp-input" id="cp-title" maxlength="${LIMITS.title}" value="${esc(d.title || '')}" placeholder="For example: coffee for first-timers" autocomplete="off"${inv('title')}>`;
  const time = String(d.time || '').slice(0, 5);
  const whenInner = `<div class="cp-two">
        <div><label class="cp-label" for="cp-day">Day</label><select class="cp-input" id="cp-day">${days.map((x, i) => `<option value="${i}"${i === d.dayIndex ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
        <div><label class="cp-label" for="cp-time">Time</label><button type="button" class="cp-input cp-timebtn${time ? '' : ' is-empty'}" id="cp-time" value="${esc(time)}" data-time-toggle aria-expanded="${Boolean(timeOpen)}" aria-controls="cp-wheel"${inv('startsAt')}>${esc(time || 'Set a time')}</button></div>
      </div>${timeOpen ? timeWheelHtml(time) : ''}`;
  const floor = d.spot ? floors.find((f) => f.id === d.spot.floor) : null;
  const where = d.offsite ? ''
    : floor ? `<p class="cp-where"><span class="ms-meta">${icon('map')}${esc(floor.label)}</span> <button type="button" class="ms-btn ms-btn--text ms-btn--sm ms-hit" data-move>Change map location</button></p>`
      : floors.length ? `<p class="cp-where"><button type="button" class="ms-btn ms-btn--text ms-btn--sm ms-hit" data-move>${icon('map')}Choose on map</button></p>` : '';
  const placeInner = `<label class="cp-label" for="cp-place">Meeting point</label><input class="cp-input" id="cp-place" maxlength="${LIMITS.place}" value="${esc(d.place || '')}" placeholder="For example: by the G214 door" autocomplete="off"${inv('place')}>
      ${where}
      <label class="cp-check cp-check--off"><input type="checkbox" id="cp-off"${d.offsite ? ' checked' : ''}><span>Not at the venue</span></label>`;
  const placeChips = `${floors.map((f) => `<button type="button" class="ms-chip ms-hit" data-answer="place" data-value="${esc(String(f.name || f.label).slice(0, LIMITS.place))}" data-fid="${esc(f.id)}">${esc(f.label)}</button>`).join('')}<button type="button" class="ms-chip ms-hit" data-answer="offsite">Not at the venue</button>`;

  const details = (k?.details || []).map((def) => {
    const id = `cp-d-${def.key}`;
    const v = (d.details || {})[def.key];
    if (def.kind === 'boolean') return `<label class="cp-check"><input type="checkbox" id="${id}"${v === true ? ' checked' : ''}><span>${esc(def.label)}</span></label>`;
    if (def.kind === 'choice') return `<div class="cp-field"><label class="cp-label" for="${id}">${esc(def.label)} <span class="cp-opt">optional</span></label><select class="cp-input" id="${id}">${['', ...def.options].map((o) => `<option value="${esc(o)}"${o === (v || '') ? ' selected' : ''}>${o ? esc(o) : 'Not set'}</option>`).join('')}</select></div>`;
    return `<div class="cp-field"><label class="cp-label" for="${id}">${esc(def.label)} <span class="cp-opt">optional</span></label><input class="cp-input" id="${id}" maxlength="${def.max}" value="${esc(typeof v === 'string' ? v : '')}" autocomplete="off"></div>`;
  }).join('');
  const aud = PRESET_RIBBONS.map((r) => { const on = (d.audience || []).includes(r.key); return `<button type="button" class="ms-chip ms-hit${on ? ' is-selected' : ''}" data-aud="${esc(r.key)}" aria-pressed="${on}">${esc(r.label)}</button>`; }).join('');
  const moreOpen = d.moreOpen ?? Boolean(d.note || (d.audience || []).length || (d.photo && !d.photo.removed));

  return `${head(editing ? 'Edit circle' : 'New circle')}
  <form class="ms-sheet__form" id="cp-form" data-step="form" novalidate>
    <div class="ms-sheet__body">
      ${canGoBack && !editing ? `<button type="button" class="ms-btn ms-btn--text ms-hit cp-back" data-back-say>${icon('arrow_back')}Change what I said</button>` : ''}
      ${strips}
      ${filled && !editing ? '<p class="cp-hint cp-filled">Filled in from what you said. Change anything.</p>' : ''}
      ${field('kind', typeInner)}
      ${field('title', titleInner)}
      ${field('startsAt', whenInner)}
      ${field('place', placeInner, placeChips)}
      <h3 class="cp-sub">${esc(k ? k.label : 'Circle')} details</h3>
      ${details}
      <div class="cp-field"><label class="cp-label" for="cp-size">Seats, you included <span class="cp-opt">optional, ${LIMITS.sizeMin} to ${LIMITS.sizeMax}</span></label><input class="cp-input cp-input--short" id="cp-size" type="number" inputmode="numeric" min="${LIMITS.sizeMin}" max="${LIMITS.sizeMax}" value="${esc(d.size ?? '')}"></div>
      <details class="cp-more" id="cp-more"${moreOpen ? ' open' : ''}>
        <summary class="cp-more__sum"><span>More options</span>${icon('chevron_right')}</summary>
        <div class="cp-more__in">
        <fieldset class="cp-fs"><legend class="cp-label">Who it is for <span class="cp-opt">up to ${LIMITS.audience}; none means everyone</span></legend><div class="cp-kinds">${aud}</div></fieldset>
        <div class="cp-field"><label class="cp-label" for="cp-note">Note <span class="cp-opt">optional; no email or phone number</span></label><textarea class="cp-input" id="cp-note" rows="3" maxlength="${LIMITS.note}">${esc(d.note || '')}</textarea></div>
        ${photoHtml(d)}
        </div>
      </details>
      <p class="cp-fine">Everyone can see this circle with your name and ORCID iD. It is deleted 30 days after its date.</p>
    </div>
    <footer class="ms-sheet__foot">
      <p class="cp-status" id="cp-status" role="status">${esc(status || '')}</p>
      <div class="cp-actions">
        <button type="button" class="ms-btn ms-btn--ghost ms-hit" data-cancel-post>Cancel</button>
        <button type="submit" class="ms-btn ms-btn--filled ms-hit cp-submit">${editing ? 'Save changes' : 'Post circle'}</button>
      </div>
    </footer>
  </form>`;
}
