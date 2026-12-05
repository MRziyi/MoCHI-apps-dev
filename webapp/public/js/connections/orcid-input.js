/**
 * ORCID iD typed into Connections → From (issue #167, point 1). Pure; no network.
 * Anyone with an ORCID iD can be From, whether or not they are on the CHI'27 programme.
 * The format and the ISO 7064 MOD 11-2 check digit are verified here (same rule ORCID uses);
 * the public name is read by the server proxy (/api/v1/orcid/:id, server/orcid-public.mjs).
 */

/** ISO 7064 MOD 11-2 check character for the first 15 digits of an ORCID iD. */
export function orcidCheckDigit(base15) {
  let total = 0;
  for (const ch of String(base15)) total = (total + Number(ch)) * 2;
  const result = (12 - (total % 11)) % 11;
  return result === 10 ? 'X' : String(result);
}

/** True for a full 0000-0000-0000-000X iD whose check digit is right. */
export function isValidOrcid(value) {
  const s = String(value || '');
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(s)) return false;
  const digits = s.replace(/-/g, '');
  return orcidCheckDigit(digits.slice(0, 15)) === digits[15];
}

/**
 * Read what the person typed or pasted. Accepts 0000-0002-1825-0097, 000000021825009X,
 * https://orcid.org/0000-…, orcid.org/0000-… and "ORCID 0000-…".
 *   { kind: 'none' }                       not an ORCID iD (a name, go on with name search)
 *   { kind: 'partial', hint }               looks like an iD being typed
 *   { kind: 'invalid', reason, hint }       16 characters but the check digit or format is wrong
 *   { kind: 'orcid', orcid }                valid iD, upper-case X, hyphenated
 */
export function parseOrcidInput(value) {
  let s = String(value || '').trim();
  if (!s) return { kind: 'none' };
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(sandbox\.)?orcid\.org\//i, '').replace(/^orcid(\s*i[dD])?\s*[:#]?\s*/i, '').replace(/\/+$/, '').trim();
  if (!/^[\d\s-]*[\dXx]?$/.test(s) || !/\d/.test(s)) return { kind: 'none' };
  const compact = s.replace(/[\s-]/g, '').toUpperCase();
  if (/X./.test(compact)) return { kind: 'invalid', reason: 'format', hint: 'Only the last character of an ORCID iD can be X.' };
  if (compact.length < 16) {
    if (compact.length < 4 && !/-/.test(s)) return { kind: 'none' };
    return { kind: 'partial', hint: 'An ORCID iD has 16 characters, like 0000-0002-1825-0097.' };
  }
  if (compact.length > 16) return { kind: 'invalid', reason: 'format', hint: 'An ORCID iD has 16 characters, like 0000-0002-1825-0097.' };
  const orcid = compact.match(/.{4}/g).join('-');
  if (!isValidOrcid(orcid)) return { kind: 'invalid', reason: 'checksum', orcid, hint: `${orcid} isn’t a valid ORCID iD (the last character doesn’t match). Check for a typo.` };
  return { kind: 'orcid', orcid };
}

/**
 * The public name on an ORCID record (/v3.0/{id}/person JSON), or '' when the person keeps it private.
 * Uses the published credit name first, then given + family names. Never guessed.
 */
export function orcidNameFromPerson(json) {
  const name = json?.name;
  if (!name) return '';
  const credit = name['credit-name']?.value;
  if (credit && String(credit).trim()) return String(credit).trim();
  const given = String(name['given-names']?.value || '').trim();
  const family = String(name['family-name']?.value || '').trim();
  return [given, family].filter(Boolean).join(' ');
}

/** CHI'27 listing for an iD, only when the programme itself carries that ORCID iD (never by name). */
export function attendeeForOrcid(model, orcid) {
  if (!orcid) return null;
  return (model?.people || []).find((p) => String(p.orcid || '').toUpperCase().endsWith(orcid)) || null;
}

/**
 * Is an ORCID From on the CHI'27 programme? The programme carries no ORCID iDs, so: an iD match when the
 * programme has one, else an exact (folded) name match is reported as a hint only, never merged.
 *   'listed'      the programme lists this iD
 *   'same-name'   a CHI'27 author has exactly this name (could be someone else)
 *   'not-listed'  no CHI'27 author with this name
 *   'unknown'     the ORCID name is private, so we can't tell
 */
export function chi27Listing(model, { orcid, name }) {
  if (attendeeForOrcid(model, orcid)) return 'listed';
  if (!name) return 'unknown';
  const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const target = fold(name);
  return (model?.people || []).some((p) => fold(p.name) === target) ? 'same-name' : 'not-listed';
}

const LISTING_TEXT = {
  listed: (who) => `${who} is listed on the CHI'27 programme.`,
  'same-name': (who) => `A CHI'27 author is listed with the name ${who}; it may be someone else, so this uses the ORCID iD.`,
  'not-listed': (who) => `${who} isn’t listed as a CHI'27 author. That’s fine for From.`,
  unknown: () => 'This ORCID record keeps its name private, so we can’t check the CHI\'27 listing.',
};

/** Status line for an ORCID From, honest about CHI'27 and the papers found. */
export function orcidFromStatus({ orcid, name = '', chi27 = 'not-listed', chiPapers = 0, lookup = 'ok' }) {
  const who = name || `ORCID ${orcid}`;
  const listed = (LISTING_TEXT[chi27] || LISTING_TEXT['not-listed'])(who);
  if (lookup === 'offline') return `${listed} OpenAlex couldn’t be reached or is busy, so their CHI papers aren’t loaded yet; try again later.`;
  if (!chiPapers) return `${listed} No CHI 2023–2026 papers are linked to this ORCID iD in OpenAlex, so a co-author path may not be found.`;
  return `${listed} ${chiPapers} CHI paper${chiPapers === 1 ? '' : 's'} found via ORCID.`;
}
