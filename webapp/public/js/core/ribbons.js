/**
 * Digital-ribbon rules for MoCHI Settings (issue #46, #154). Used by the phone and by server/profiles.mjs.
 * Same validation as PapersClaw UIST/CSCW: salt-family/ConTour
 * server/src/services/cscw26RibbonRules.js and the signed-out preview in
 * webapp/public/cscw26/cscw26-profile.js. No network; this module is pure.
 */
export const MAX_RIBBONS = 5;
export const MAX_CUSTOM_LABEL_LENGTH = 60;
export const MAX_BIO_LENGTH = 280; // MoCHI cards are short (UIST allowed 800)
export const CUSTOM_COLOR = '#3bc9b0';

export const PRESET_RIBBONS = [
  { key: 'hiring_grad_students', label: 'Hiring graduate students' },
  { key: 'opening_industry_jobs', label: 'Opening industry jobs' },
  { key: 'on_the_market', label: 'On the market' },
  { key: 'applying_graduate_schools', label: 'Applying to grad schools' },
  { key: 'hiring_postdoc', label: 'Hiring postdoc' },
  { key: 'industry_partner', label: 'Industry partner' },
  // MoCHI roles and intents, used as persona labels by Circles (#97, #154)
  { key: 'role_student', label: 'Student', group: 'role' },
  { key: 'role_faculty', label: 'Faculty', group: 'role' },
  { key: 'role_postdoc', label: 'Postdoc', group: 'role' },
  { key: 'role_industry', label: 'Industry', group: 'role' },
  { key: 'open_to_chat', label: 'Open to chat' },
  { key: 'looking_for_postdoc', label: 'Looking for a postdoc' },
];

const PRESET_LABELS = new Map(PRESET_RIBBONS.map((r) => [r.key, r.label]));
/** Role ribbons (Student, Faculty, Postdoc, Industry): at most one per person. */
export const ROLE_KEYS = new Set(PRESET_RIBBONS.filter((r) => r.group === 'role').map((r) => r.key));

export const RIBBON_COLORS = {
  hiring_grad_students: '#f7a040',
  opening_industry_jobs: '#ff6b35',
  hiring_postdoc: '#e8c040',
  on_the_market: '#4a9cf7',
  applying_graduate_schools: '#6cb8f0',
  industry_partner: '#a78bfa',
  role_student: '#7c8a9e',
  role_faculty: '#5b6b82',
  role_postdoc: '#6d7f99',
  role_industry: '#4e5d73',
  open_to_chat: '#2fa36b',
  looking_for_postdoc: '#3d8fd1',
};

/** Contact details are never public on a card: no email addresses or phone numbers in ribbons or bios. */
const CONTACT_RE = /[^\s@]+@[^\s@]+\.[a-z]{2,}|(?:\+?\d[\s().-]*){9,}/i;
export function containsContact(text) { return CONTACT_RE.test(String(text || '')); }

export function ribbonColor(key) {
  if (String(key || '').startsWith('custom:')) return CUSTOM_COLOR;
  return RIBBON_COLORS[key] || CUSTOM_COLOR;
}

/** Text colour on a filled ribbon: white on dark colours, near-black on light ones (WCAG relative luminance). */
export function ribbonInk(key) {
  const hex = ribbonColor(key).replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? '#10131f' : '#ffffff';
}

function cleanLabel(v) {
  return String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Validate and canonicalize. Returns { error } or { ribbons, primaryRibbonKey }. */
export function normalizeRibbons(ribbons, primaryRibbonKey) {
  if (!Array.isArray(ribbons)) return { error: 'ribbons must be an array' };
  if (ribbons.length > MAX_RIBBONS) return { error: `ribbons may not exceed ${MAX_RIBBONS} items` };
  const out = [];
  const keys = new Set();
  for (const r of ribbons) {
    if (!r || typeof r !== 'object') return { error: 'each ribbon must be an object' };
    if (r.kind === 'preset') {
      if (!PRESET_LABELS.has(r.key)) return { error: `unknown preset ribbon key: ${r.key}` };
      if (keys.has(r.key)) return { error: `duplicate ribbon key: ${r.key}` };
      keys.add(r.key);
      out.push({ key: r.key, label: PRESET_LABELS.get(r.key), kind: 'preset' });
    } else if (r.kind === 'custom') {
      const label = cleanLabel(r.label);
      if (!label) return { error: 'each ribbon must have a non-empty label' };
      if (label.length > MAX_CUSTOM_LABEL_LENGTH) return { error: `custom ribbon label must be <= ${MAX_CUSTOM_LABEL_LENGTH} chars` };
      if (containsContact(label)) return { error: 'ribbons cannot contain an email address or phone number' };
      const key = `custom:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tag'}`;
      if (keys.has(key)) return { error: `duplicate ribbon key: ${key}` };
      keys.add(key);
      out.push({ key, label, kind: 'custom' });
    } else {
      return { error: 'ribbon kind must be one of: preset, custom' };
    }
  }
  if (out.filter((r) => ROLE_KEYS.has(r.key)).length > 1) return { error: 'choose one role (Student, Faculty, Postdoc or Industry)' };
  let primary = null;
  if (primaryRibbonKey != null && primaryRibbonKey !== '') {
    if (typeof primaryRibbonKey !== 'string') return { error: 'primary_ribbon_key must be a string' };
    const found = out.find((r) => r.key === primaryRibbonKey || (r.kind === 'custom' && r.label === primaryRibbonKey));
    if (!found) return { error: 'primary_ribbon_key must exist in ribbons' };
    primary = found.key;
  }
  return { ribbons: out, primaryRibbonKey: primary };
}

/**
 * Plain-text bio: normalize newlines, drop control characters (keep \\n and \\t->space),
 * trim, collapse runs of blank lines. Length is Unicode code points.
 */
export function normalizeBio(value) {
  if (value == null) return { bio: '' };
  if (typeof value !== 'string') return { error: 'bio must be a string' };
  const bio = value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .split('\n').map((line) => line.replace(/\s+$/u, '')).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if ([...bio].length > MAX_BIO_LENGTH) return { error: `bio must be ${MAX_BIO_LENGTH} characters or fewer` };
  if (containsContact(bio)) return { error: 'bio cannot contain an email address or phone number' };
  return { bio };
}

function ribbonSpan(key, label, primary = false) {
  return `<span class="people-ribbon${primary ? ' primary' : ''}" style="--ribbon-color:${ribbonColor(key)};--ribbon-ink:${ribbonInk(key)}">${esc(label)}</span>`;
}

/**
 * Settings card for the optional ORCID sign-in. Rendered signed-out and inert; core/sign-in.js then asks the
 * server (api/v1/auth/*) whether sign-in is on and who is signed in, and fills #ac-body. Nothing loads from
 * ORCID until the person taps the button (a plain link to auth/orcid/start).
 */
export function accountRibbonsCardHtml({ heading = "h2", title = "Account", subsections = '' } = {}) {
  const H = ["h1", "h2", "h3"].includes(heading) ? heading : "h2";
  const preview = [
    ribbonSpan('hiring_grad_students', 'Hiring graduate students', true),
    ribbonSpan('industry_partner', 'Industry partner'),
    ribbonSpan('on_the_market', 'On the market'),
    ribbonSpan('hiring_postdoc', 'Hiring postdoc'),
    ribbonSpan('custom:ask-me-about', 'Ask me about ... (customizable)'),
  ].join('');
  return `<section class="card" aria-labelledby="ac-h" id="account-ribbons">
  <div class="settings-card-head"><${H} id="ac-h">${esc(title)}</${H}></div>
  <div id="ac-intro" class="account-intro">
    <p id="ac-pitch">Sign in with ORCID to use voice agent, set up alerts, and engage circles.</p>
    <div class="account-preview" aria-hidden="true">
      <div class="account-ghost-card">
        <span class="account-ghost-photo">+</span>
        <span class="account-ghost-ribbons">${preview}</span>
      </div>
    </div>
  </div>
  <div id="profile-card" hidden><div id="ac-profile"></div><div id="profile-affiliation"></div></div>
  <div id="ac-body" class="account-signin">
    <button type="button" class="btn account-provider" disabled aria-describedby="ac-status">Sign in with ORCID</button>
  </div>
  <p id="ac-status" class="small muted" role="status">Checking whether sign-in is available…</p>
  <p id="ac-foot" class="account-foot">You can use MoCHI without an account. <a href="#/privacy">Privacy details.</a></p>
${subsections}
</section>`;
}
