/**
 * Badge → programme people, using where the words sit on the badge. Pure: the vendored UIST badge code
 * (vendor/contour/coffee-badge.js, `Badge`) parses the lines and gives the word and organisation similarities;
 * this adds what it does not use:
 *
 * 1. Layout. A single word alone on the top name line is a first name, and a single word on the big line under it
 *    is a last name ("Yun" / "Huang"). The vendored score weights the last name a little higher (right for
 *    "First Last" on one line), which for a lone "Yun" prefers people whose last name is Yun. Here a known role
 *    adds a role score (first word vs the person's first name, last vs last; two words may be in either order).
 * 2. Fragments. A word as big as the name, right under it, that lost its first letter ("uang": the H under glare)
 *    is still part of the name: it starts lower-case, so the vendored parser drops it. Here it is kept as a last
 *    name piece, and a person's last name that ends with it counts as a near match.
 * 3. Close calls. When two or more people score within CLOSE of the best (often the same name at different
 *    organisations), the decision is "choose": the app shows them and the user picks. A name read exactly only
 *    competes with other exact names. An organisation line on the badge that matches one of them settles it. The same name at the same
 *    organisation is one person listed twice and is shown once (the vendored rule).
 *
 * badgeMatch(lines, people, { Badge, jw, knownOrgs, limit }) → { parsed, matches: [{person, score, name, org, candidate}], decision }
 * decision: { status: 'confident' | 'choose' | 'none', choices: [person ids], sameName: boolean }
 */
export const CLOSE = 0.05;
export const EXACT = 0.98;
const ROLE_WEIGHT = 0.3;

function roleCandidates(parsed, Badge) {
  const lines = parsed.lines || [];
  const names = lines.filter((l) => l.kind === 'name');
  const maxH = Math.max(1, ...names.map((l) => l.height));
  const big = (l) => l.height >= 0.8 * maxH;
  const topBig = names.find(big);
  const oneWord = (l) => l && l.text.split(' ').length === 1;
  const out = (parsed.candidates || []).map((c) => {
    const ls = c.lines.map((i) => lines[i]);
    let roles = null;
    if (ls.length === 2 && c.tokens.length === 2 && ls.every(oneWord)) roles = ['first', 'last'];
    else if (ls.length === 1 && c.tokens.length === 1 && ls[0] === topBig) roles = ['first'];
    return { ...c, roles, fragment: false };
  });
  // a big lower-case word right under a one-word name line: the rest of the name, first letter lost
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const a = lines[i]; const b = lines[i + 1];
    if (a.kind !== 'name' || !oneWord(a) || !big(a)) continue;
    if (b.kind !== 'other' || !oneWord(b) || !/^\p{Ll}\p{L}{2,}$/u.test(b.text) || b.height < 0.7 * a.height) continue;
    const text = `${a.text} ${b.text}`;
    if (out.some((c) => c.text === text)) continue;
    out.push({ text, tokens: Badge.fold(text).split(' '), prior: Math.min(1, b.height / maxH), lines: [i, i + 1], roles: ['first', 'last'], fragment: true });
  }
  return out;
}

function makeRoleScore(jw) {
  const sim = (t, x, fragment) => (t === x ? 1 : Math.max(jw(t, x), fragment && t.length >= 3 && x.endsWith(t) ? 0.97 : 0));
  return (c, personFolded) => {
    const p = personFolded.split(' ').filter((t) => t.length > 1);
    if (!p.length || !c.roles) return null;
    const first = p[0]; const last = p[p.length - 1];
    const tok = c.tokens;
    const ordered = c.roles.reduce((s, r, k) => s + sim(tok[k], r === 'first' ? first : last, c.fragment && k === tok.length - 1), 0) / c.roles.length;
    if (tok.length !== 2) return ordered;
    // a badge may print the family name first
    const swapped = ((sim(tok[0], last, false) + sim(tok[1], first, c.fragment)) / 2) * 0.95;
    return Math.max(ordered, swapped);
  };
}

export function badgeMatch(lines, people, { Badge, jw, knownOrgs = null, limit = 5 } = {}) {
  const parsed = Badge.parseBadge(lines || [], { knownOrgs });
  const cands = roleCandidates(parsed, Badge);
  const roleScore = makeRoleScore(jw);
  const none = { parsed, matches: [], decision: { status: 'none', choices: [], sameName: false } };
  if (!cands.length || !people || !people.length) return none;
  const aff = parsed.affiliation || '';
  const scored = [];
  for (const person of people) {
    const pf = person.folded || Badge.fold(person.name);
    const initials = new Set(pf.split(' ').map((t) => t[0]));
    let bestName = 0; let bestCand = null;
    for (const c of cands) {
      if (!c.tokens.some((t) => initials.has(t[0]))) continue;
      const generic = Badge.nameSimilarity(c.tokens, pf);
      const role = roleScore(c, pf);
      const s = (role == null ? generic : (1 - ROLE_WEIGHT) * generic + ROLE_WEIGHT * role) * (0.9 + 0.1 * c.prior);
      if (s > bestName) { bestName = s; bestCand = c; }
    }
    if (bestName < 0.7) continue;
    const org = aff ? Badge.orgSimilarity(aff, person.org) : 0;
    scored.push({ person, score: Math.round((bestName + 0.06 * org) * 1000) / 1000, name: bestName, org, candidate: bestCand && bestCand.text });
  }
  scored.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
  const key = (p) => p.folded || Badge.fold(p.name);
  const sameOrg = (a, b) => !a.org || !b.org || Badge.orgSimilarity(a.org, b.org) >= 0.5 || Badge.orgSimilarity(b.org, a.org) >= 0.5;
  const matches = [];
  for (const s of scored) {
    if (matches.some((o) => key(o.person) === key(s.person) && sameOrg(o.person, s.person))) continue; // one person listed twice
    matches.push(s);
    if (matches.length >= limit) break;
  }
  if (!matches.length || matches[0].name < Badge.MIN_NAME) return none;
  const top = matches[0];
  // close: within CLOSE of the best. A name read exactly (≥ EXACT) only competes with other exact names (the same
  // name at other organisations), not with near names ("Demo Researcher" read in full is not "De Researcher").
  const close = matches.filter((m) => m === top || (top.score - m.score < CLOSE && (top.name < EXACT || m.name >= EXACT)));
  const sameName = close.length > 1 && close.some((m) => m !== top && key(m.person) === key(top.person));
  const decision = close.length > 1
    ? { status: 'choose', choices: close.slice(0, 4).map((m) => m.person.id), sameName }
    : { status: 'confident', choices: [top.person.id], sameName: false };
  return { parsed, matches, decision };
}

/** A judge for PapersClawOcr.readSmart: keeps the match on the read (res.badge); a clear, confident name ends the ladder. */
export function badgeMatchJudge(people, opts) {
  return (res) => {
    const m = badgeMatch(res.lines, people, opts);
    res.badge = m;
    const top = m.matches.length ? m.matches[0].name : 0;
    return { score: top + (m.decision.status === 'confident' ? 0.05 : 0), done: top >= 0.93 && m.decision.status === 'confident' };
  };
}
