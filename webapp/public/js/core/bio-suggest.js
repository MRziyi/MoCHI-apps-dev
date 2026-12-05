/**
 * Suggest a short bio from a person's public ORCID record (issue #154): their works (titles, years) and current
 * employment. Deterministic and local (no AI service): the topics are the phrases that recur across titles.
 * The suggestion only fills the bio box; the person edits it and presses Save.
 */
import { MAX_BIO_LENGTH, containsContact } from './ribbons.js';

const STOP = new Set(`a an and are as at be by can do does for from has have how in into is it its of on or our over than that
the their them they this through to toward towards under up us using via vs was we what when where which while who why will with
within without your you not more less new two three one study studies case design designing designed approach approaches
understanding exploring explore explores investigating investigation evaluating evaluation examining based towards analysis
paper work works effect effects role use uses used user users people system systems framework method methods methodology
results result impact implications lessons perspective perspectives insights findings beyond between across among about
toward through considered harmful unified theory supporting support enabling enable`.split(/\s+/));

const words = (title) => String(title || '').toLowerCase().replace(/[“”"'’]/g, '').split(/[^\p{L}\p{N}-]+/u)
  .map((w) => w.replace(/^-+|-+$/g, '')).filter((w) => w.length > 2 && !/^\d+$/.test(w));

/** Recurring topic phrases across titles: two-word phrases first, then single words not already covered. */
export function topicsFromTitles(titles, max = 3) {
  const bi = new Map();
  const uni = new Map();
  for (const t of titles) {
    const ws = words(t);
    const seenB = new Set();
    const seenU = new Set();
    for (let i = 0; i < ws.length; i++) {
      const a = ws[i];
      if (!STOP.has(a) && !seenU.has(a)) { seenU.add(a); uni.set(a, (uni.get(a) || 0) + 1); }
      const b = ws[i + 1];
      if (b && !STOP.has(a) && !STOP.has(b)) {
        const k = `${a} ${b}`;
        if (!seenB.has(k)) { seenB.add(k); bi.set(k, (bi.get(k) || 0) + 1); }
      }
    }
  }
  const minCount = titles.length >= 4 ? 2 : 1; // with few papers, any phrase will do
  const byCount = (m) => [...m].filter(([, n]) => n >= minCount).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  const out = [];
  for (const [k] of byCount(bi)) { if (out.length < max) out.push(k); }
  for (const [k] of byCount(uni)) {
    if (out.length >= max) break;
    if (!out.some((p) => p.split(' ').includes(k))) out.push(k);
  }
  return out;
}

const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * works: [{ title, year }], employment: { org, role } | null. Returns { bio, basis } with bio ≤ MAX_BIO_LENGTH,
 * or { bio: '', basis } when the record has too little public information.
 */
export function suggestBio({ works = [], employment = null } = {}) {
  const titled = works.filter((w) => w && String(w.title || '').trim());
  const years = titled.map((w) => Number(w.year)).filter((y) => y > 1900 && y < 2100);
  const topics = topicsFromTitles(titled.map((w) => w.title));
  const basis = { works: titled.length, employer: employment?.org || '' };
  const parts = [];
  const who = employment?.org ? `${employment.role ? `${employment.role} at ` : 'At '}${employment.org}` : '';
  if (who && topics.length) parts.push(`${who}, working on ${list(topics)}.`);
  else if (who) parts.push(`${who}.`);
  else if (topics.length) parts.push(`Working on ${list(topics)}.`);
  if (titled.length) {
    const since = years.length ? ` since ${Math.min(...years)}` : '';
    parts.push(`${titled.length} publication${titled.length === 1 ? '' : 's'}${since}.`);
    const latest = [...titled].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0))[0];
    const line = `Most recent: “${String(latest.title).trim()}”${latest.year ? ` (${latest.year})` : ''}.`;
    if ([...[...parts, line].join(' ')].length <= MAX_BIO_LENGTH) parts.push(line);
  }
  let bio = parts.join(' ');
  // Keep within the limit: drop topics from the end until it fits.
  for (let n = topics.length - 1; [...bio].length > MAX_BIO_LENGTH && n >= 0; n--) {
    bio = bio.replace(list(topics.slice(0, n + 1)), list(topics.slice(0, n)) || 'research');
  }
  if ([...bio].length > MAX_BIO_LENGTH) bio = [...bio].slice(0, MAX_BIO_LENGTH - 1).join('') + '…';
  if (containsContact(bio)) bio = '';
  return { bio, basis };
}

/** ORCID public API v3.0 → the shape suggestBio takes. */
export function worksFromOrcid(json) {
  return (json?.group || []).map((g) => {
    const w = (g['work-summary'] || [])[0] || {};
    return { title: w.title?.title?.value || '', year: w['publication-date']?.year?.value || '', type: w.type || '' };
  }).filter((w) => w.title);
}

export function employmentFromOrcid(json) {
  const all = (json?.['affiliation-group'] || []).flatMap((g) => (g.summaries || []).map((x) => x['employment-summary'] || {}));
  const current = all.filter((e) => !e['end-date']);
  const pick = (current.length ? current : all)
    .sort((a, b) => (Number(b['start-date']?.year?.value) || 0) - (Number(a['start-date']?.year?.value) || 0))[0];
  return pick?.organization?.name ? { org: pick.organization.name, role: String(pick['role-title'] || '').trim() } : null;
}
