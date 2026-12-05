'use strict';
/**
 * Coffee "Scan badge" (#259), all on the device and with no requests: turn the OCR lines of a conference
 * badge photo into likely name lines + an affiliation, then match them to the UIST people the page already
 * loaded (the People panel groups, deduplicated exactly like the "Their name" autocomplete).
 * No badge template yet, so the parser only assumes what most badges do: the name is the largest text, often
 * centered, sometimes the first name bigger than the last name on its own line; the affiliation sits below;
 * conference branding ("UIST 2026"), roles ("Student Volunteer"), pronouns and IDs are noise.
 * Matching is diacritic-insensitive (ø, ł, æ, ß folded too) and tolerant of OCR slips (Jaro-Winkler per
 * name token); the affiliation only breaks ties.
 * UMD: window.PapersClawCoffeeBadge in the browser, module.exports in Node (unit tests).
 */
(function (root, factory) {
  const snap = typeof module === 'object' && module.exports ? require('./coffee-snap.js') : root.PapersClawCoffeeSnap;
  const api = factory(snap);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PapersClawCoffeeBadge = api;
})(typeof self !== 'undefined' ? self : this, function (Snap) {
  const jw = Snap.jaroWinkler;
  /** Diacritic-insensitive lower-case words (shared with the "Their name" autocomplete). */
  const fold = Snap.foldName;

  const CONFERENCE = /\b(uist|acm|sigchi|siggraph|chi|symposium|conference|detroit|user interface software|software and technology|renaissance center|20\d\d)\b/i;
  const ROLE = /\b(attendee|speaker|presenter|author|student volunteers?|volunteers?|sv|organi[sz]er|organi[sz]ing|committee|general chairs?|program chairs?|chairs?|staff|crew|exhibitor|sponsor|press|media|keynote|guest|vip|student|delegate|participant|hello|my name is|badge|registration|reg|ticket|member|day pass|full pass|workshop|doctoral)\b/i;
  const PRONOUN = /\b(he|she|they|ze|xe)\s*\/\s*(him|her|them|hir|xem|his|hers|theirs)\b/i;
  const ORG_WORDS = /\b(universit\w*|univ|institut\w*|college|school|lab|labs|laboratory|research|inc|corp|corporation|company|co|gmbh|ltd|llc|ag|sa|technolog\w*|tech|centre|center|department|dept|faculty|academy|polytechnic|politechnika|politecnico|hochschule|ecole|école|epfl|eth|mit|kaist|cmu|ucla|ucsd|uc|csail|media lab|google|microsoft|meta|apple|adobe|amazon|nvidia|samsung|sony|ibm|intel|autodesk|snap|deepmind|openai|toyota|honda|hasso plattner)\b/i;
  const NAME_PARTICLE = /^(da|de|del|della|der|den|di|do|dos|du|la|le|van|von|zu|bin|binti|al|el|ter|ten|y)$/i;

  const letters = (s) => (String(s).match(/\p{L}/gu) || []).length;
  const cleanLine = (t) => String(t || '').replace(/[|_~•·*«»"“”]+/g, ' ').replace(/\s+/g, ' ').trim();

  /** A line that could be (part of) a name: 1–4 words, each capitalised (or all caps) or a name particle. */
  function nameTokens(text) {
    const tokens = cleanLine(text).replace(/[,;:]+$/, '').split(' ').filter(Boolean);
    if (!tokens.length || tokens.length > 5) return null;
    let real = 0;
    for (const t of tokens) {
      if (NAME_PARTICLE.test(t)) continue;
      if (/^\p{Lu}\.?$/u.test(t)) continue; // middle initial
      if (!/^\p{Lu}[\p{L}'’.-]*$/u.test(t) || letters(t) < 2) return null;
      real += 1;
    }
    return real >= 1 && real <= 4 ? tokens : null;
  }

  const kindOf = (text, knownOrgs) => {
    const t = cleanLine(text);
    if (letters(t) < 2) return 'noise';
    if (/@|www\.|https?:|\.(com|org|edu|net)\b/i.test(t) || /\d{3,}/.test(t)) return 'noise';
    if (PRONOUN.test(t)) return 'noise';
    const f = fold(t);
    if (knownOrgs && f.length >= 3 && knownOrgs.has(f)) return 'org';
    if (CONFERENCE.test(t)) return 'noise';
    if (ORG_WORDS.test(t)) return 'org';
    if (ROLE.test(t) && t.split(' ').length <= 3) return 'role';
    return nameTokens(t) ? 'name' : 'other';
  };

  /**
   * OCR lines [{text, height, y}] → { candidates: [{text, tokens, prior}], affiliation, roles, lines }.
   * Candidates (best first): single name lines and pairs of consecutive name lines (first name larger than the
   * last name), ranked by text height; prior ∈ (0, 1].
   */
  function parseBadge(lines, { knownOrgs = null } = {}) {
    const clean = (lines || []).map((l, i) => ({ text: cleanLine(l.text), height: Number(l.height) || 0, y: Number.isFinite(Number(l.y)) ? Number(l.y) : i }))
      .filter((l) => l.text)
      .sort((a, b) => a.y - b.y);
    for (const l of clean) l.kind = kindOf(l.text, knownOrgs);
    const names = clean.filter((l) => l.kind === 'name');
    const maxH = Math.max(1, ...names.map((l) => l.height));
    const cands = [];
    const add = (parts, ls) => {
      const tokens = parts.join(' ').split(' ').filter(Boolean);
      const real = tokens.filter((t) => !NAME_PARTICLE.test(t) && !/^\p{Lu}\.?$/u.test(t));
      if (!real.length || real.length > 4) return;
      const h = Math.min(...ls.map((l) => l.height)) / maxH;
      // Two+ real words is how names usually look; one word alone is a weaker guess.
      const prior = Math.max(0.05, Math.min(1, h * (real.length >= 2 ? 1 : 0.6)));
      const text = tokens.map(titleCase).join(' ');
      if (!cands.some((c) => c.text === text)) cands.push({ text, tokens: fold(text).split(' '), prior, lines: ls.map((l) => clean.indexOf(l)) });
    };
    for (let i = 0; i < clean.length; i += 1) {
      const a = clean[i];
      if (a.kind !== 'name') continue;
      add([a.text], [a]);
      const b = clean[i + 1];
      if (b && b.kind === 'name' && b.height >= 0.4 * maxH && a.height >= 0.4 * maxH) add([a.text, b.text], [a, b]);
      const c = clean[i + 2];
      if (b && c && b.kind === 'name' && c.kind === 'name' && a.text.split(' ').length === 1 && b.text.split(' ').length === 1) add([a.text, b.text, c.text], [a, b, c]);
    }
    cands.sort((x, y) => y.prior - x.prior || x.lines[0] - y.lines[0]);
    // Affiliation: the first org-looking line below the best name, else any org line, else the line right below.
    const best = cands[0];
    const below = best ? Math.max(...best.lines) : -1;
    let aff = clean.find((l, i) => i > below && l.kind === 'org') || clean.find((l) => l.kind === 'org');
    if (!aff && best) aff = clean.slice(below + 1).find((l) => l.kind === 'other' || (l.kind === 'name' && l.height < 0.6 * maxH));
    return {
      candidates: cands.slice(0, 6),
      affiliation: aff ? aff.text : '',
      roles: clean.filter((l) => l.kind === 'role').map((l) => l.text),
      lines: clean,
    };
  }

  /** "JÜRGEN" → "Jürgen", "mcDonald" stays, "Pit-Claudel" stays. */
  function titleCase(t) {
    if (t === t.toUpperCase() && letters(t) > 1) return t.toLowerCase().replace(/(^|[-'’\s])(\p{L})/gu, (m, p, c) => p + c.toUpperCase());
    return t;
  }

  const ORG_STOP = new Set('university of the at and for in de der des la le di du institute school college department dept usa uk inc lab research'.split(' '));
  const orgWords = (s) => fold(s).split(' ').filter((w) => w.length >= 2 && !ORG_STOP.has(w));
  /** 0–1: share of the badge affiliation's words found in the person's affiliation (fuzzy), or acronym match. */
  function orgSimilarity(badgeOrg, personOrg) {
    const a = orgWords(badgeOrg); const b = orgWords(personOrg);
    if (!a.length || !b.length) return 0;
    let hit = 0;
    for (const w of a) if (b.some((x) => x === w || (w.length >= 4 && jw(w, x) >= 0.9))) hit += 1;
    const share = hit / a.length;
    const acro = (ws) => ws.map((w) => w[0]).join('');
    const acr = a.length === 1 && a[0].length >= 2 && a[0].length <= 6 && (acro(fold(personOrg).split(' ').filter((w) => !['of', 'the', 'and', 'at'].includes(w))) === a[0] || b.includes(a[0])) ? 1 : 0;
    return Math.max(share, acr);
  }

  /** Name similarity 0–1 between a candidate (folded tokens) and a person (folded name). */
  function nameSimilarity(cTokens, personFolded) {
    const pAll = personFolded.split(' ').filter(Boolean);
    const p = pAll.filter((t) => t.length > 1);
    const c = cTokens.filter((t) => t.length > 1);
    if (!p.length || !c.length) return 0;
    const best = (t, list) => list.reduce((m, x) => Math.max(m, t === x ? 1 : jw(t, x)), 0);
    const cToP = c.reduce((s, t) => s + best(t, p), 0) / c.length;
    // Every person word should appear, but a badge may drop a middle name: weight first + last highest.
    const first = best(p[0], c); const last = best(p[p.length - 1], c);
    const middle = p.length > 2 ? p.slice(1, -1).reduce((s, t) => s + best(t, c), 0) / (p.length - 2) : 1;
    const pToC = 0.4 * first + 0.45 * last + 0.15 * middle;
    const tokenScore = 0.5 * cToP + 0.5 * pToC;
    // OCR can split or merge words ("Pit Claudel" / "PitClaudel"): compare the letters without spaces too.
    const joined = jw(c.join(''), p.join('')) * 0.97;
    return Math.max(tokenScore, joined);
  }

  const MIN_NAME = 0.84;
  /**
   * Top `limit` people for a parsed badge. score = name similarity (best candidate, × a small height prior)
   * + 0.06 × affiliation similarity (tie-breaker). Nothing is offered unless the best name similarity ≥ MIN_NAME.
   * People with the same folded name collapse to the best-scoring entry when their affiliations agree or one is
   * empty (one person listed twice); different affiliations stay separate rows.
   */
  function matchBadge(people, parsed, { limit = 3 } = {}) {
    const cands = (parsed && parsed.candidates) || [];
    if (!cands.length || !people || !people.length) return [];
    const aff = (parsed && parsed.affiliation) || '';
    const scored = [];
    for (const person of people) {
      const pf = person.folded || fold(person.name);
      const pInitials = new Set(pf.split(' ').map((t) => t[0]));
      let bestName = 0; let bestCand = null;
      for (const c of cands) {
        if (!c.tokens.some((t) => pInitials.has(t[0]))) continue; // cheap prefilter: share an initial
        const s = nameSimilarity(c.tokens, pf) * (0.9 + 0.1 * c.prior);
        if (s > bestName) { bestName = s; bestCand = c; }
      }
      if (bestName < 0.7) continue;
      const org = aff ? orgSimilarity(aff, person.org) : 0;
      scored.push({ person, score: Math.round((bestName + 0.06 * org) * 1000) / 1000, name: bestName, org, candidate: bestCand && bestCand.text });
    }
    scored.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
    const out = [];
    for (const s of scored) {
      const dup = out.find((o) => (o.person.folded || fold(o.person.name)) === (s.person.folded || fold(s.person.name))
        && (!o.person.org || !s.person.org || orgSimilarity(o.person.org, s.person.org) >= 0.5 || orgSimilarity(s.person.org, o.person.org) >= 0.5));
      if (dup) continue;
      out.push(s);
      if (out.length >= limit) break;
    }
    return out.length && out[0].name >= MIN_NAME ? out : [];
  }

  /**
   * Judge for PapersClawOcr.readSmart: parse + match each read, keep them on the read (res.badge), score it by
   * the best name similarity; a near-exact name ends the ladder early.
   */
  function badgeJudge(people, { knownOrgs = null, limit = 3, doneAt = 0.93 } = {}) {
    return (res) => {
      const parsed = parseBadge(res.lines, { knownOrgs });
      const matches = matchBadge(people, parsed, { limit });
      res.badge = { parsed, matches };
      const top = matches.length ? matches[0].name : 0;
      return { score: top, done: top >= doneAt };
    };
  }

  /**
   * Text for "Type instead" (title-cased): the line(s) the best match was read from, else the strongest
   * candidate with two or more name words (a stacked first + last name, not the first name alone), else ''.
   */
  function typedGuess(parsed, matches = []) {
    const cands = (parsed && parsed.candidates) || [];
    if (matches && matches[0] && matches[0].candidate) return matches[0].candidate;
    const multi = cands.filter((c) => c.tokens.length >= 2).sort((a, b) => b.prior - a.prior)[0];
    return (multi || cands[0] || { text: '' }).text;
  }

  return { fold, parseBadge, matchBadge, badgeJudge, nameSimilarity, orgSimilarity, typedGuess, titleCase, kindOf, MIN_NAME };
});
