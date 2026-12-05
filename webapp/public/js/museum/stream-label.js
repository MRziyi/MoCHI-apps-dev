/**
 * Display labels for custom Museum of CHI streams (Details chip and title).
 * Formatting is display-only; stored queries stay as the user typed them.
 */

/** Multi-word org alias tokens that should stay acronyms. */
const ORG_WORD_ACRONYMS = new Set(['uc', 'ut', 'tu', 'eth']);

/** Canonical display for a known org alias key (lowercase). */
export function canonicalOrgAlias(lowerKey) {
  const key = String(lowerKey || '').trim().toLowerCase();
  if (!key) return '';
  if (!/\s/.test(key)) return key.toUpperCase();
  return key.split(/\s+/).map((w) => {
    if (ORG_WORD_ACRONYMS.has(w)) return w.toUpperCase();
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

/** True when a person/org string looks cheap to title-case (not McDonald-style caps). */
export function isLowercaseIshName(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  const words = s.split(/\s+/);
  if (words.some((w) => /[a-z][A-Z]/.test(w))) return false;
  if (words.some((w) => w.length > 1 && w === w.toLowerCase() && /[a-z]/.test(w))) return true;
  if (words.length === 1 && /^[A-Z][a-z]+$/.test(words[0])) return true;
  return false;
}

function titleCaseWord(w) {
  return w.split(/(-)/).map((p) => {
    if (!p || p === '-') return p;
    return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
  }).join('');
}

/**
 * Subject shown in the chip and title.
 * @param {string} raw query or short label
 * @param {{ mode?: string, orgAliasKeys?: Iterable<string> }} [opts]
 */
export function formatStreamSubject(raw, opts = {}) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  const aliases = opts.orgAliasKeys;
  const isAlias = aliases && (aliases.has ? aliases.has(lower) : [...aliases].includes(lower));
  if (isAlias) return canonicalOrgAlias(lower);
  const mode = opts.mode || '';
  if (mode === 'author' || mode === 'org') {
    if (!isLowercaseIshName(s)) return s;
    return s.split(/\s+/).map(titleCaseWord).join(' ');
  }
  return s;
}

/** What the shapes of a traced stream mean, listing only the shapes it has. */
export function streamLegend({ papers, bridges }) {
  return [papers > 0 && '◆ one paper', bridges > 0 && '● meets another stream'].filter(Boolean).join(' · ');
}

/** A stream you traced, in one or two short lines: its papers and years, then the example streams it meets. */
export function traceSummary({ name, counts, years, meets = [] }) {
  const n = counts.reduce((a, b) => a + (b || 0), 0);
  const on = years.filter((_, i) => counts[i] > 0);
  const span = on.length > 1 ? `${on[0]}–${on.at(-1)}` : on[0];
  return [
    `${name} · ${n.toLocaleString()} paper${n === 1 ? '' : 's'}${on.length ? `, ${span}` : ''}`,
    meets.length ? `Meets ${meets.length} example stream${meets.length === 1 ? '' : 's'}: ${meets.join(', ')}` : '',
  ].filter(Boolean);
}
