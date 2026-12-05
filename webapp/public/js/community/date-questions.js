/**
 * Layered conversation starters for a Community date (one newcomer, one regular).
 *
 * Design follows the UIST 2026 "How spicy?" questions in salt-family/ConTour (read-only reference:
 * webapp/public/uist26/coffee-snap.js and coffee-mockup.js): three levels Mild / Medium / Spicy, template
 * questions filled from the real papers, a seeded shuffle so each pair gets its own set, and a refresh (↻)
 * that never repeats a question until the pool is used up. The grounding follows papersclaw-fun/
 * asta-theorizer-dashboard speed-dating.html at 785c324 (finding sentences, methods, populations, one-sided
 * topics, topic trend), which MoCHI may reuse as-is.
 *
 * Everything runs on the device from the title/abstract text already loaded for Community. No model calls.
 * A question is only produced when the fact it needs exists in the data (a finding sentence, a method, a
 * population, a trend, two different years); nothing is invented about a person.
 */

/** Three layers, from easy to bold. chilis follows the UIST scale (1 Mild, 2 Medium, 3 Hot). */
export const LAYERS = [
  { id: 'warm', name: 'Warm-up', level: 'Mild', chilis: 1, blurb: 'Easy ways in, about each other’s papers' },
  { id: 'depth', name: 'Substance', level: 'Medium', chilis: 2, blurb: 'Methods, findings and what carries over' },
  { id: 'spicy', name: 'Spicy', level: 'Hot', chilis: 3, blurb: 'Friendly challenges and bets' },
];
export const PER_SET = 2;

// UIST rule (#259): keep sensitive words out of casual questions. Applied to Warm-up and Spicy text.
const SENSITIVE = /\b(suicid\w*|self[- ]harm|sexual\w*|abuse\w*|assault\w*|trauma\w*|death|dying|disabilit\w*|religio\w*|ethnic\w*|race|racial\w*|gender\w*|transgender\w*|non[- ]?binary|weapon\w*)\b/i;
// Groups we describe in Substance questions but do not turn into a challenge ("who did you leave out?").
export const TOUCHY_POPULATIONS = new Set(['children', 'teenagers', 'patients', 'blind and low-vision people', 'Deaf and hard-of-hearing people',
  'autistic or neurodivergent people', 'people with disabilities', 'LGBTQ+ people', 'caregivers']);

export const METHODS = [
  ['interviews', /\binterview(s|ed|ing)?\b/i],
  ['a survey', /\bsurvey(s|ed)?\b|\bquestionnaires?\b/i],
  ['a controlled experiment', /\b(controlled|lab|laboratory|between-subjects?|within-subjects?|user) (study|experiment)|\brandomi[sz]ed\b|\bexperiment(s|al)?\b/i],
  ['a field deployment', /\bfield (study|deployment|trial)|\bdeploy(ed|ment)\b|\bin[- ]the[- ]wild\b|\bdiary study\b|\blongitudinal\b/i],
  ['co-design workshops', /\bco-?design|\bparticipatory design\b|\bdesign workshops?\b|\bworkshops?\b/i],
  ['ethnography', /\bethnograph/i],
  ['online content analysis', /\bcontent analysis\b|\b(reddit|twitter|tiktok|youtube) (posts|videos|data|comments)\b|\bposts\b/i],
  ['a literature review', /\b(systematic|literature|scoping) review\b|\bmeta-analysis\b/i],
  ['computational modeling', /\bsimulation\b|\bcomputational model|\bmachine learning model|\bclassifier\b/i],
  ['a technical system build', /\bprototype\b|\bwe (present|introduce|built|develop) [A-Z]/],
];
export const POPULATIONS = [
  ['older adults', /\bolder adults?\b|\bseniors?\b|\belderly\b/i],
  ['children', /\bchildren\b|\bkids\b/i],
  ['teenagers', /\bteen(s|agers?)?\b|\badolescents?\b|\byouth\b/i],
  ['students', /\bstudents?\b|\blearners?\b/i],
  ['teachers', /\bteachers?\b|\beducators?\b|\binstructors?\b/i],
  ['clinicians', /\bclinicians?\b|\bphysicians?\b|\bnurses?\b|\bhealthcare (workers|professionals|providers)\b/i],
  ['patients', /\bpatients?\b/i],
  ['blind and low-vision people', /\bblind\b|\blow[- ]vision\b|\bvisually impaired\b|\bBLV\b/],
  ['Deaf and hard-of-hearing people', /\bdeaf\b|\bhard[- ]of[- ]hearing\b|\bDHH\b/i],
  ['autistic or neurodivergent people', /\bautis(m|tic)\b|\bneurodivergent\b|\bADHD\b/i],
  ['people with disabilities', /\bdisabilit(y|ies)\b|\bdisabled\b/i],
  ['programmers', /\bprogrammers?\b|\bdevelopers?\b|\bsoftware engineers?\b/i],
  ['designers', /\bdesigners?\b/i],
  ['gig and crowd workers', /\bgig workers?\b|\bcrowd ?workers?\b|\bplatform workers?\b/i],
  ['caregivers', /\bcaregivers?\b|\bcarers?\b/i],
  ['parents', /\bparents?\b|\bfamilies\b/i],
  ['LGBTQ+ people', /\bLGBTQ|\bqueer\b|\btransgender\b/i],
  ['artists and creators', /\bartists?\b|\bcreators?\b|\bmusicians?\b/i],
  ['drivers', /\bdrivers?\b/i],
  ['journalists', /\bjournalists?\b|\bnewsrooms?\b/i],
];
const FINDING_RE = /\b(we (find|found|show|showed|observe[d]?|discover(ed)?|reveal(ed)?)|(results|findings|analys[ie]s) (show|showed|suggest(ed)?|indicate[d]?|reveal(ed)?|demonstrate[d]?)|(reveal|reveals|revealed|suggest|suggests|show|shows|showed) that)\b/i;

// ---- seeded randomness (same generator as the UIST questions) ----
export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffled(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const listText = (arr) => (arr.length > 1 ? `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}` : arr[0]);
const pct = (x) => `${x >= 10 ? x.toFixed(0) : x.toFixed(1)}%`;
const clip = (t, n) => {
  const x = String(t || '').replace(/\s+/g, ' ').trim();
  if (x.length <= n) return x;
  const cut = x.slice(0, n - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > n * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:–—-]+$/, '')}…`; // end on a whole word
};
/** A paper title short enough for a spoken question: the part before a colon when it is long enough, else clipped. */
/** Drops LaTeX leftovers that appear in some titles and abstracts (\\textit{X} → X, stray braces). */
export function plain(s) {
  return String(s || '').replace(/\\[a-zA-Z]+\s*\{([^{}]*)\}/g, '$1').replace(/\\[a-zA-Z]+\b/g, '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
export function shortTitle(title) {
  // A title that already carries double quotes would double up inside our own quotes.
  let t = plain(title).replace(/^["“”]+|["“”]+$/g, '').replace(/["“”]/g, "'").replace(/[.\s]+$/, '');
  const m = t.match(/^(.{5,}?)\s*[:—–]\s+\S/);
  if (m) t = m[1];
  return clip(t, 72);
}
const quote = (t) => `“${t}”`;
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'They';

/** Facts about one pair, all read from titles/abstracts and counts. */
function pairFacts(engine, nw, rg) {
  const { P, personVec, sharedTopics, docVec, docTerms, df, dot, label } = engine;
  const nVec = personVec(nw); const rVec = personVec(rg);
  const textOf = (i) => `${P[i].title}. ${P[i].abstract || ''}`;
  const found = (list, i) => list.filter(([, re]) => re.test(textOf(i))).map(([l]) => l);
  const foundAll = (list, docs) => { const s = new Set(); docs.forEach((i) => found(list, i).forEach((l) => s.add(l))); return [...s]; };
  const rankBy = (docs, vec) => docs.map((i) => ({ i, s: dot(docVec[i], vec) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.i);

  const nRank = rankBy(nw.docs, rVec); // newcomer's papers, closest to the regular first
  const rRank = rankBy(rg.docs, nVec); // regular's papers, closest to the newcomer first
  const rByYear = [...rg.docs].sort((a, b) => P[a].year - P[b].year || a - b);
  const yearsOf = (docs) => [...new Set(docs.map((i) => P[i].year))].sort();
  const rYears = yearsOf(rg.docs);
  const firstYear = rYears[0]; const lastYear = rYears[rYears.length - 1];
  const inYear = (y) => rByYear.filter((i) => P[i].year === y);
  const firstRel = inYear(firstYear).length ? rankBy(inYear(firstYear), nVec)[0] : null;
  const lastRel = inYear(lastYear).length ? rankBy(inYear(lastYear), nVec)[0] : null;
  const rPrior = rRank.filter((i) => P[i].year < 2026);

  // The strongest shared term is always usable; a weaker one only when it is a phrase or shows up in several of
  // the pair's papers, so a stray word ("instances") never becomes "the topic".
  const pairText = [...nw.docs, ...rg.docs].map((i) => textOf(i).toLowerCase());
  const shared = sharedTopics(nw, rg, 3).filter((t, k) => k === 0 || t.includes(' ')
    || (!/(ed|ly)$/i.test(t) && pairText.filter((h) => h.includes(t.toLowerCase().slice(0, Math.max(4, t.length - 1)))).length >= 3));
  const nDocsSet = new Set(nw.docs);
  const together = rg.docs.filter((i) => nDocsSet.has(i)).sort((a, b) => P[b].year - P[a].year || a - b);

  // Terms one person leans on that the other never uses (asta speed-dating, distinctiveTerm).
  const distinctive = (a, b) => {
    const va = personVec(a); const vb = personVec(b);
    const bDocs = b.docs.map((i) => docTerms[i]);
    const cands = [...va.entries()]
      .filter(([k]) => !vb.has(k) && !bDocs.some((m) => m.has(k)) && (df.get(k) || 0) >= 4)
      .sort((x, y) => (y[0].includes(' ') ? 1.4 : 1) * y[1] - (x[0].includes(' ') ? 1.4 : 1) * x[1]);
    return cands.length ? label(cands[0][0]) : null;
  };
  const termShare = (term) => [2023, 2024, 2025, 2026].map((y) => {
    let n = 0; let hit = 0;
    P.forEach((p, i) => { if (p.year === y) { n += 1; if (docTerms[i].has(term)) hit += 1; } });
    return n ? (100 * hit) / n : 0;
  });
  const sharedKey = [...nVec.keys()].filter((k) => rVec.has(k))
    .sort((a, b) => nVec.get(b) * rVec.get(b) - nVec.get(a) * rVec.get(a) || (a < b ? -1 : 1))[0] || null;
  let trend = null;
  if (sharedKey) {
    const sh = termShare(sharedKey);
    const kind = sh[3] > sh[0] * 1.3 && sh[3] - sh[0] > 0.4 ? 'rising' : (sh[3] < sh[0] * 0.75 && sh[0] - sh[3] > 0.4 ? 'falling' : 'steady');
    if (sh[0] > 0 || sh[3] > 0) trend = { term: label(sharedKey), sh, kind };
  }

  function findingOf(i) {
    const sentences = plain(P[i].abstract).split(/(?<=[.!?])\s+(?=[A-Z“"])/);
    let core = null;
    for (const s of sentences) {
      const lead = s.match(FINDING_RE);
      if (!lead) continue;
      const rest = s.slice(lead.index + lead[0].length);
      const m = /that\s*$/i.test(lead[0]) ? rest.match(/^\s*(.*)$/s) : rest.match(/^\s*that\s+(.*)$/is);
      if (m && m[1].trim().length >= 30) { core = m[1].trim(); break; }
    }
    if (!core) return null;
    core = core.replace(/[.\s]+$/, '');
    if (!/^[A-Za-z0-9]/.test(core)) return null; // a clause that starts mid-sentence (", despite …") is not a finding to quote
    if (core.length > 190) core = `${core.slice(0, 190).replace(/\s+\S*$/, '')}…`;
    return core.replace(/["“”]/g, "'");
  }

  return {
    nRank, rRank, rByYear, rYears, firstYear, lastYear, firstRel, lastRel, rPrior, together,
    topics: shared.length ? shared : ['this area'],
    hasTopic: shared.length > 0,
    nOnly: distinctive(nw, rg), rOnly: distinctive(rg, nw),
    nMeth: found(METHODS, nRank[0]), rMethAll: foundAll(METHODS, rg.docs), rMethClose: found(METHODS, rRank[0]),
    nPop: found(POPULATIONS, nRank[0]), rPopAll: foundAll(POPULATIONS, rg.docs),
    nFind: findingOf(nRank[0]), rFind: findingOf(rRank[0]),
    trend,
  };
}

/**
 * All the question "angles" for one pair, per layer. An angle is one idea (e.g. "challenge a finding") with one
 * or more phrasings; each phrasing carries the grounding line shown under it (`ctx`).
 * Returns { key, layers: { warm: [angle], depth: [angle], spicy: [angle] } }.
 */
export function buildDatePools(engine, nw, rg) {
  const { P } = engine;
  const key = `${nw.key}|${rg.key}`;
  const seed = hashString(key);
  const f = pairFacts(engine, nw, rg);
  const nF = firstName(nw.name); const rF = firstName(rg.name);
  const cite = (i) => `${quote(shortTitle(P[i].title))} (CHI ${P[i].year})`;
  // The line under a question names the two papers it is based on, in a full sentence.
  const pairNote = (year) => (year
    ? `Based on ${rg.name}'s ${year} paper most similar to ${nF}'s research, and ${nF}'s paper ${cite(np(0))}.`
    : `Based on ${rg.name}'s paper most similar to ${nF}'s research, and ${nF}'s paper ${cite(np(0))}.`);
  // k-th closest paper of each person, so different angles talk about different papers.
  const rp = (k) => f.rRank[k % f.rRank.length];
  const np = (k) => f.nRank[k % f.nRank.length];
  // A single shared word is shown in quotes so it reads as a keyword (“local”), a phrase reads as a topic (3d printing).
  const topic = (k) => { const t = f.topics[(seed + k) % f.topics.length]; return !f.hasTopic || t.includes(' ') ? t : `“${t}”`; };
  // used only to decide which questions fit; regulars' paper counts are never shown (no ranking, see community.js)
  const nRegPapers = rg.docs.length;

  const warm = []; const depth = []; const spicy = [];
  const add = (list, id, from, variants) => {
    const v = variants.filter(Boolean);
    if (v.length) list.push({ id, from, variants: v });
  };
  const V = (text, ctx) => ({ text, ctx });
  const ctxAbout = (i, who) => `About ${cite(i)}${who ? ` by ${who}` : ''}.`;
  const aboutTopic = (t) => (f.hasTopic ? `Both of your papers use the words “${String(t).replace(/[“”]/g, '')}”.` : 'Based on both of your papers.');

  // ---------- Warm-up (Mild): easy ways in ----------
  add(warm, 'story-reg', 'new', [
    V(`I read ${quote(shortTitle(P[rp(0)].title))}. What got you started on that?`, ctxAbout(rp(0), rg.name)),
    V(`What's the story behind ${quote(shortTitle(P[rp(0)].title))}?`, ctxAbout(rp(0), rg.name)),
    V(`Where did the idea for ${quote(shortTitle(P[rp(0)].title))} come from?`, ctxAbout(rp(0), rg.name)),
  ]);
  add(warm, 'newbie', 'new', [
    V(`This is my first CHI full paper and it is about ${topic(0)}. What do you wish someone had told you before your first one?`, aboutTopic(topic(0))),
    V(`I'm fairly new to CHI and I work on ${topic(1)}. What would you tell someone starting out on it?`, aboutTopic(topic(1))),
    V(`When you were starting out on ${topic(2)}, what was the most useful thing anyone told you?`, aboutTopic(topic(2))),
  ]);
  add(warm, 'story-new', 'reg', [
    V(`I read ${quote(shortTitle(P[np(0)].title))}. What first drew you to ${topic(3)}?`, ctxAbout(np(0), nw.name)),
    V(`What's the story behind ${quote(shortTitle(P[np(0)].title))}?`, ctxAbout(np(0), nw.name)),
    V(`Where did the idea for ${quote(shortTitle(P[np(0)].title))} come from?`, ctxAbout(np(0), nw.name)),
  ]);
  add(warm, 'thirty-seconds', 'reg', [
    V(`How would you explain ${quote(shortTitle(P[np(1)].title))} to a friend outside HCI in thirty seconds?`, ctxAbout(np(1), nw.name)),
    V(`If ${quote(shortTitle(P[np(1)].title))} had a one-line pitch, what would it be?`, ctxAbout(np(1), nw.name)),
    V(`What would a stranger at the coffee break need to know to get why ${quote(shortTitle(P[np(1)].title))} matters?`, ctxAbout(np(1), nw.name)),
  ]);
  add(warm, 'proud', 'new', [
    nRegPapers > 1 ? V(`Of your CHI papers, which one are you proudest of, and is it about ${topic(4)}?`, `${rg.name} has CHI full papers from ${f.firstYear} to ${f.lastYear}.`) : null,
    V(`Is ${quote(shortTitle(P[rp(1)].title))} the one you would hand to someone new to ${topic(5)}?`, ctxAbout(rp(1), rg.name)),
    V(`Which of your papers should I read first if I care about ${topic(6)}?`, aboutTopic(topic(6))),
  ]);
  add(warm, 'left-out', 'reg', [
    V(`What was the best part of working on ${quote(shortTitle(P[np(2)].title))} that never made it into the paper?`, ctxAbout(np(2), nw.name)),
    V(`What was the most fun moment while working on ${quote(shortTitle(P[np(2)].title))}?`, ctxAbout(np(2), nw.name)),
  ]);
  add(warm, 'learn', 'both', [
    V(`What would each of you like to learn from the other about ${topic(7)} in the next ten minutes?`, aboutTopic(topic(7))),
    V(`What is one thing about ${topic(8)} you would both like to hear more of at CHI?`, aboutTopic(topic(8))),
  ]);
  if (f.together.length) {
    const c = f.together[0];
    add(warm, 'cowrote', 'both', [
      V(`You already wrote ${quote(shortTitle(P[c].title))} together. What did you learn from each other doing it?`, `Co-authored: ${cite(c)}.`),
      V(`What is one thing from writing ${quote(shortTitle(P[c].title))} together that you would do the same way again?`, `Co-authored: ${cite(c)}.`),
    ]);
  }

  // ---------- Substance (Medium): methods, findings, what carries over ----------
  const rMeth = f.rMethAll;
  add(depth, 'method-reg', 'new', [
    rMeth.length ? V(`Your papers use ${listText(rMeth.slice(0, 2))}. How do you decide what fits a question about ${topic(0)}?`, `Methods named in the abstracts of ${rg.name}'s papers.`) : null,
    f.rMethClose.length ? V(`${quote(shortTitle(P[rp(0)].title))} used ${f.rMethClose[0]}. Would you pick the same method again for ${topic(1)}?`, ctxAbout(rp(0), rg.name)) : null,
    V(`How would you study ${topic(2)} today compared with ${quote(shortTitle(P[rp(2)].title))}?`, ctxAbout(rp(2), rg.name)),
    V(`If you started ${quote(shortTitle(P[rp(0)].title))} over, what would you change in the study design?`, ctxAbout(rp(0), rg.name)),
  ]);
  const altMeth = f.rMethAll.find((m) => !f.nMeth.includes(m));
  add(depth, 'method-new', 'reg', [
    f.nMeth.length && altMeth ? V(`${quote(shortTitle(P[np(0)].title))} used ${f.nMeth[0]}. Why that rather than ${altMeth}, which I have used?`, `Methods named in the abstracts: ${nw.name}: ${listText(f.nMeth.slice(0, 2))}; ${rg.name}: ${listText(f.rMethAll.slice(0, 3))}.`) : null,
    f.nMeth.length ? V(`You used ${f.nMeth[0]}. What would you have missed without it?`, ctxAbout(np(0), nw.name)) : null,
    V(`What was the hardest design decision in ${quote(shortTitle(P[np(0)].title))}?`, ctxAbout(np(0), nw.name)),
  ]);
  add(depth, 'finding-reg', 'new', [
    f.rFind ? V(`${quote(shortTitle(P[rp(0)].title))} found that “${f.rFind}”. How should someone starting out on ${topic(3)} build on that?`, `From the abstract of ${cite(rp(0))}.`) : null,
    f.rFind ? V(`You found that “${f.rFind}”. What did it take to be confident in that?`, `From the abstract of ${cite(rp(0))}.`) : null,
    V(`What is the main thing ${quote(shortTitle(P[rp(0)].title))} taught the field about ${topic(3)}?`, ctxAbout(rp(0), rg.name)),
    V(`What would a newcomer to ${topic(4)} get wrong if they skipped ${quote(shortTitle(P[rp(1)].title))}?`, ctxAbout(rp(1), rg.name)),
  ]);
  add(depth, 'finding-new', 'reg', [
    f.nFind ? V(`You found that “${f.nFind}”. What surprised you most on the way there?`, `From the abstract of ${cite(np(0))}.`) : null,
    V(`What did you learn in ${quote(shortTitle(P[np(0)].title))} that you did not expect?`, ctxAbout(np(0), nw.name)),
  ]);
  add(depth, 'population', 'new', [
    f.rPopAll.length && f.nPop.length ? V(`Your papers mention ${f.rPopAll[0]}, and mine mention ${f.nPop[0]}. What carries over between them?`, `People named in the abstracts: ${rg.name}: ${listText(f.rPopAll.slice(0, 3))}; ${nw.name}: ${listText(f.nPop.slice(0, 2))}.`) : null,
    f.rPopAll.length ? V(`Your papers mention ${f.rPopAll[0]}. What would you want to know first before starting a study with them?`, `${f.rPopAll[0]} appear in the titles or abstracts of ${rg.name}'s papers.`) : null,
    V(`What carries over from ${quote(shortTitle(P[rp(1)].title))} to a brand-new study of ${topic(5)}?`, ctxAbout(rp(1), rg.name)),
  ]);
  if (f.trend) {
    const { term, sh, kind } = f.trend;
    const ctx = `Share of CHI full papers using “${term}”, 2023→2026: ${sh.map(pct).join(' → ')}.`;
    add(depth, 'trend', 'both', [
      kind === 'rising' ? V(`${quote(term)} went from ${pct(sh[0])} of CHI papers in 2023 to ${pct(sh[3])} in 2026. What is driving that?`, ctx)
        : kind === 'falling' ? V(`${quote(term)} went from ${pct(sh[0])} of CHI papers in 2023 to ${pct(sh[3])} in 2026. Why do you think it faded?`, ctx)
          : V(`${quote(term)} has held at about ${pct(sh[3])} of CHI papers for four years. What keeps it steady?`, ctx),
      V(`Where would you look for the next question about ${quote(term)}?`, ctx),
    ]);
  }
  if (f.firstRel != null && f.lastRel != null && f.firstRel !== f.lastRel && f.firstYear !== f.lastYear) {
    add(depth, 'shift', 'new', [
      V(`In ${P[f.firstRel].year} you wrote ${quote(shortTitle(P[f.firstRel].title))}; in ${P[f.lastRel].year}, ${quote(shortTitle(P[f.lastRel].title))}. What changed in how you think about ${topic(6)}?`,
        `These are ${rg.name}'s papers from ${P[f.firstRel].year} and ${P[f.lastRel].year} that are most similar to ${nF}'s research.`),
    ]);
  }
  if (f.rPrior.length) {
    const o = f.rPrior[0];
    add(depth, 'backdrop', 'reg', [
      V(`My ${P[o].year} paper ${quote(shortTitle(P[o].title))} looks at ${topic(7)} too. Where does your paper pick up from it?`, pairNote(P[o].year)),
    ]);
  }
  add(depth, 'bridge', 'both', [
    V(`If you combined ${quote(shortTitle(P[rp(0)].title))} and ${quote(shortTitle(P[np(0)].title))} into one study, what would the research question be?`, `${cite(rp(0))} and ${cite(np(0))}.`),
    V(`What would ${quote(shortTitle(P[np(0)].title))} look like if it had to answer to the questions in ${quote(shortTitle(P[rp(1)].title))}?`, `${cite(np(0))} and ${cite(rp(1))}.`),
  ]);

  // ---------- Spicy (Hot): friendly challenges ----------
  if (nRegPapers >= 3) {
    add(spicy, 'rewrite', 'new', [
      V(`You have been publishing at CHI since ${f.firstYear}. Which paper would you rewrite today, and what would you change?`, `${rg.name} has CHI papers in ${f.rYears.join(', ')}.`),
    ]);
  }
  if (f.firstRel != null && f.lastRel != null && f.firstRel !== f.lastRel && f.firstYear !== f.lastYear) {
    add(spicy, 'stop-believing', 'new', [
      V(`In ${P[f.firstRel].year} you wrote ${quote(shortTitle(P[f.firstRel].title))}; by ${P[f.lastRel].year} it was ${quote(shortTitle(P[f.lastRel].title))}. What did you stop believing in between?`,
        `These are ${rg.name}'s papers from ${P[f.firstRel].year} and ${P[f.lastRel].year} that are most similar to ${nF}'s research.`),
    ]);
  }
  add(spicy, 'against', 'new', [
    f.rFind && f.nOnly ? V(`Your paper found that “${f.rFind}”. Would that still hold if you added “${f.nOnly}”, the way my paper does? Or would it fall apart?`, `From the abstract of ${cite(rp(0))}. “${f.nOnly}” is in ${nF}'s papers and none of ${rg.name}'s.`) : null,
    f.rFind ? V(`Your paper found that “${f.rFind}”. What is the strongest evidence against that today?`, `From the abstract of ${cite(rp(0))}.`) : null,
    V(`What is the strongest argument against the approach in ${quote(shortTitle(P[rp(0)].title))}?`, ctxAbout(rp(0), rg.name)),
    V(`What would a skeptical reviewer say about ${quote(shortTitle(P[rp(1)].title))} that you have not answered yet?`, ctxAbout(rp(1), rg.name)),
  ]);
  if (f.nOnly) {
    add(spicy, 'blind-spot', 'new', [
      V(`In your CHI papers, “${f.nOnly}” never comes up. Blind spot, or a deliberate choice?`, `“${f.nOnly}” is in ${nF}'s papers and in none of the titles or abstracts of ${rg.name}'s.`),
    ]);
  }
  add(spicy, 'wrong', 'reg', [
    f.nFind ? V(`You found that “${f.nFind}”. What result would have convinced you that you were wrong?`, `From the abstract of ${cite(np(0))}.`) : null,
    V(`What result would have convinced you that ${quote(shortTitle(P[np(0)].title))} was wrong?`, ctxAbout(np(0), nw.name)),
  ]);
  {
    const o = f.rPrior.length ? f.rPrior[0] : rp(0);
    add(spicy, 'earlier', 'reg', [
      V(`My ${P[o].year} paper ${quote(shortTitle(P[o].title))} already looked at ${topic(0)}. What does your paper show that it didn't?`, pairNote()),
      V(`${quote(shortTitle(P[o].title))} (my CHI ${P[o].year} paper) is close to yours. Where do you think I got it wrong?`, pairNote()),
    ]);
  }
  const missingPop = f.rPopAll.find((p) => !f.nPop.includes(p) && !TOUCHY_POPULATIONS.has(p));
  if (f.nPop.length && !TOUCHY_POPULATIONS.has(f.nPop[0])) {
    add(spicy, 'population', 'reg', [
      missingPop ? V(`Your paper mentions ${f.nPop[0]}. Mine mention ${missingPop}. Would your findings survive with them, or are they specific to ${f.nPop[0]}?`, `People named in the abstracts: ${nw.name}: ${f.nPop[0]}; ${rg.name}: ${listText(f.rPopAll.slice(0, 3))}.`) : null,
      V(`Your paper mentions ${f.nPop[0]}. Who did you leave out, and what would change if you included them?`, `People named in the abstract of ${cite(np(0))}.`),
    ]);
  }
  if (f.nMeth.length && f.rMethAll.some((m) => !f.nMeth.includes(m))) {
    const alt = f.rMethAll.find((m) => !f.nMeth.includes(m));
    add(spicy, 'reviewer-method', 'reg', [
      V(`You used ${f.nMeth[0]}. If a reviewer demanded ${alt} instead, what would you expect to find?`, `${rg.name} has used ${alt} at CHI; ${cite(np(0))} names ${f.nMeth[0]}.`),
    ]);
  }
  add(spicy, 'pitch', 'both', [
    f.nOnly && f.rOnly ? V(`Pitch a CHI 2027 paper together in one sentence: “${f.nOnly}” meets “${f.rOnly}”. Who is first author?`, `“${f.nOnly}” is only in ${nF}'s papers; “${f.rOnly}” is only in ${rF}'s.`) : null,
    V(`Pitch a CHI 2027 paper on ${topic(1)} together in one sentence. What would Reviewer 2 say first?`, aboutTopic(topic(1))),
  ]);
  if (f.trend) {
    const { term, sh, kind } = f.trend;
    const ctx = `Share of CHI full papers using “${term}”, 2023→2026: ${sh.map(pct).join(' → ')}.`;
    add(spicy, 'bubble', 'both', [
      kind === 'rising' ? V(`${quote(term)} grew from ${pct(sh[0])} of CHI papers to ${pct(sh[3])} in three years. Lasting field or bubble?`, ctx)
        : kind === 'falling' ? V(`${quote(term)} shrank from ${pct(sh[0])} of CHI papers to ${pct(sh[3])} in three years. Is the question answered, or did the field just move on?`, ctx)
          : V(`${quote(term)} has sat at about ${pct(sh[3])} of CHI papers for four years. What would make it a breakout topic at CHI 2027?`, ctx),
    ]);
  }
  add(spicy, 'hot-take', 'both', [
    V(`Be kind and be specific: what is the most overrated idea in ${topic(2)}?`, aboutTopic(topic(2))),
    V(`Which popular claim about ${topic(3)} would you most like to see replicated?`, aboutTopic(topic(3))),
    V(`If no reviewer had to like it, what would you try on ${topic(4)}?`, aboutTopic(topic(4))),
  ]);

  // Layer-specific safety, then drop angles with nothing left.
  const clean = (list, sensitive) => list.map((a) => ({ ...a, variants: a.variants.filter((v) => !(sensitive && SENSITIVE.test(v.text))) })).filter((a) => a.variants.length);
  const layers = { warm: clean(warm, true), depth: clean(depth, false), spicy: clean(spicy, true) };
  // When a sensitive topic removed most of a layer, pad it with the plain UIST-style questions that name nothing.
  const GENERIC = {
    warm: ['What brought you to CHI this year?', 'Which talk or paper has surprised you so far?', 'What are you working on right now?', 'What is one thing you hope to get out of this week?'],
    depth: ['What is the hardest open problem in your area right now?', 'How do you decide which projects to say yes to?', 'Where might your work overlap?', 'What do you wish more people read in your area?'],
    spicy: ['Which popular idea in HCI do you think is overrated?', 'What would you work on if no reviewer had to like it?', 'Which recent paper do you disagree with, and why?', 'What would you stop doing in your field if you could?'],
  };
  for (const id of Object.keys(layers)) {
    for (let g = 0; layers[id].length < 4 && g < GENERIC[id].length; g += 1) {
      layers[id].push({ id: `general-${g}`, from: 'both', variants: [V(GENERIC[id][g], 'A general question for any pair.')] });
    }
  }
  for (const id of Object.keys(layers)) {
    layers[id] = layers[id].map((a, i) => ({ ...a, base: hashString(`${key}|${id}|${a.id}`) % 97, idx: i }));
  }
  return { key, layers, nF, rF };
}

/**
 * The questions for one layer at a refresh `round` (0 for the first set). Deterministic for a pair, varied
 * between pairs, and no angle repeats until every angle in the layer has been shown; after that the cycle
 * starts again with a different phrasing and order.
 */
export function questionsFor(pools, layerId, round = 0, perSet = PER_SET) {
  const pool = pools.layers[layerId] || [];
  const n = Math.max(1, Math.min(perSet, pool.length));
  const sets = Math.max(1, Math.ceil(pool.length / n));
  if (!pool.length) return { items: [], set: 0, sets: 1, cycle: 0 };
  const seq = [];
  let cycle = 0;
  let lastFrom = '';
  const start = Math.max(0, round) * n;
  while (seq.length < start + n) {
    const rand = rng(hashString(`${pools.key}|${layerId}|${cycle}`));
    let rest = shuffled(pool.map((_, i) => i), rand);
    const recent = seq.slice(-(n - 1)).map((s) => s.i);
    // Do not start the next cycle with something shown a moment ago.
    for (let k = 0; k < rest.length && recent.includes(rest[0]) && rest.length > n; k += 1) rest.push(rest.shift());
    const order = [];
    while (rest.length) {
      // Alternate who asks (newcomer, regular) when the pool allows it.
      let at = rest.findIndex((i) => pool[i].from === 'both' || pool[i].from !== lastFrom);
      if (at < 0) at = 0;
      const [i] = rest.splice(at, 1);
      order.push(i);
      if (pool[i].from !== 'both') lastFrom = pool[i].from;
    }
    // alternating who asks can bring a just-shown angle back to the front: the next cycle starts with a fresh one
    const fresh = order.findIndex((i) => !recent.includes(i));
    if (fresh > 0) order.unshift(order.splice(fresh, 1)[0]);
    order.forEach((i) => seq.push({ i, cycle }));
    cycle += 1;
  }
  const items = seq.slice(start, start + n).map(({ i, cycle: c }) => {
    const a = pool[i];
    const v = a.variants[(a.base + c) % a.variants.length];
    return { angle: a.id, from: a.from, text: v.text, ctx: v.ctx };
  });
  return { items, set: Math.max(0, round) % sets, sets, cycle: Math.floor(start / pool.length) };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** "Ada asks Reg", "Reg asks Ada" or "Ask each other". */
export function askerLabel(from, pools) {
  if (from === 'new') return `${pools.nF} asks ${pools.rF}`;
  if (from === 'reg') return `${pools.rF} asks ${pools.nF}`;
  return 'Ask each other';
}

/** The question list for one layer (what a refresh re-renders). */
export function layerListHtml(pools, layerId, round) {
  const r = questionsFor(pools, layerId, round);
  return r.items.map((q) => `<li class="cm-q" data-from="${esc(q.from)}">
      <span class="cm-q-from">${esc(askerLabel(q.from, pools))}</span>
      <span class="cm-q-text">${esc(q.text)}</span>
      <span class="cm-q-ctx">${esc(q.ctx)}</span>
    </li>`).join('');
}

/** "Set 2 of 4" for the layer's current round. */
export function layerSetLabel(pools, layerId, round) {
  const r = questionsFor(pools, layerId, round);
  return `Set ${r.set + 1} of ${r.sets}`;
}

/**
 * The simple starters (issue #90 follow-up): one question for each way of asking — newcomer asks regular, regular asks
 * newcomer, ask each other — drawn from all three layers. A question from the Spicy layer is marked with a pepper.
 * `round` moves all three on together (↻ New questions). Deterministic for a pair; each slot shows every question
 * it has before repeating one.
 */
export const ASKERS = ['new', 'reg', 'both'];
export function simpleStarters(pools, round = 0) {
  return ASKERS.map((from) => {
    const pool = [];
    for (const L of LAYERS) for (const a of pools.layers[L.id] || []) if (a.from === from) pool.push({ a, layer: L.id });
    if (!pool.length) return null;
    const order = shuffled(pool.map((_, i) => i), rng(hashString(`${pools.key}|simple|${from}`)));
    const r = Math.max(0, round);
    const { a, layer } = pool[order[r % order.length]];
    const v = a.variants[(a.base + Math.floor(r / order.length)) % a.variants.length];
    return { from, layer, spicy: layer === 'spicy', angle: a.id, text: v.text, ctx: v.ctx };
  }).filter(Boolean);
}

export function simpleListHtml(pools, round = 0) {
  return simpleStarters(pools, round).map((q) => `<li class="cm-q" data-from="${esc(q.from)}">
      <span class="cm-q-from">${esc(askerLabel(q.from, pools))}${q.spicy ? ' <span class="cm-heat" aria-hidden="true">🌶️</span><span class="sr-only"> (spicy)</span>' : ''}</span>
      <span class="cm-q-text">${esc(q.text)}</span>
      <span class="cm-q-ctx">${esc(q.ctx)}</span>
    </li>`).join('');
}

/** The "Conversation starters" block: three questions (A asks B, B asks A, ask each other) and one ↻ for new ones. */
export function startersHtml(pools, rounds) {
  const round = (rounds && rounds.all) || 0;
  return `<div class="cm-starters-head">
      <h4 id="cmStartersHead">Conversation starters</h4>
    </div>
    <p class="cm-starters-lede">From these two people’s own papers. <span aria-hidden="true">🌶️</span> marks a spicy one.</p>
    <ul class="cm-qs cm-qs-simple" data-qs-for="all" aria-labelledby="cmStartersHead">${simpleListHtml(pools, round)}</ul>
    <button type="button" class="pill cm-refresh-all" data-act="cm-refresh-all" aria-label="New questions">↻ New questions</button>
    <p class="cm-starters-status sr-only" role="status" aria-live="polite" id="cmStartersStatus"></p>`;
}
