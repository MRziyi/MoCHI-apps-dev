/**
 * Badge or poster? One photo, no mode to choose. Pure, on-device heuristics over the OCR lines
 * [{text, height, y, confidence, words?}] that Tesseract already gives (no model, no network, no stored text).
 *
 * Two point scores are added up from layout and wording signals, and the larger one wins:
 *   badge  : few words and few lines; the tallest line is a person name (1–4 capitalised words); one person's
 *            name is the biggest text and there is no title, section, body text or author list (even when the
 *            person is not in the programme);
 *            an organisation line; a role / conference line ("Attendee", "CHI 2026"); a programme person matches.
 *   poster : many words and lines; section headings (Abstract, Method, Results, …); sentence-like body lines;
 *            an author list ("A B, C D, E F"); a long title-like tallest run; a programme paper title matches.
 * `hooks` (optional) bring in the programme: { person(lines) → 0..1 match of a name on the lines,
 * paper(read) → 0..1 match of a title on the text, knownOrg(text) → boolean }. They are what the matchers
 * in scan.js already compute, so nothing extra is read from the photo.
 * Result: { kind, confident, margin, badge, poster, signals[], features }.  `confident` is false when the two
 * scores are close; the screen then says so and offers the one-tap correction.
 */
const ORG_RE = /\b(universit\w*|univ|institut\w*|college|school|lab|labs|laborator\w*|research|inc|corp|corporation|company|gmbh|ltd|llc|technolog\w*|centre|center|department|dept|faculty|academy|polytechnic|hochschule|google|microsoft|meta|apple|adobe|ibm|amazon|autodesk|intel|nvidia)\b/i;
const ROLE_RE = /\b(attendee|speaker|presenter|author|volunteers?|organi[sz]er|organi[sz]ing|committee|chairs?|staff|exhibitor|sponsor|press|media|keynote|guest|vip|delegate|participant|registration|hello|my name is|pronouns?|student)\b/i;
const CONF_RE = /\b(chi|uist|acm|sigchi|conference|symposium|20\d\d)\b/i;
const PARTICLE = /^(da|de|del|della|der|den|di|do|dos|du|la|le|van|von|zu|bin|binti|al|el|ter|ten|y)$/i;
const SECTION_RE = /^(abstract|introduction|background|related work|methods?|methodology|study design|design|results?|findings|discussion|conclusions?|references|acknowledg\w*|contributions?|future work|limitations|key findings|takeaways?|motivation|keywords?|evaluation|implications|research questions?|participants|procedure|overview)$/i;

const letters = (s) => (String(s).match(/\p{L}/gu) || []).length;
const clean = (t) => String(t || '').replace(/[|_~•·*«»"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
const wordsOf = (t) => clean(t).split(' ').filter((w) => /\p{L}/u.test(w));

/** 1–4 capitalised words (initials and particles allowed), nothing else: how a name looks on its own line. */
export function looksLikeName(text, { max = 4 } = {}) {
  const tokens = clean(text).replace(/[,;:]+$/, '').split(' ').filter(Boolean);
  if (!tokens.length || tokens.length > max + 2) return false;
  let real = 0;
  for (const t of tokens) {
    if (PARTICLE.test(t) || /^\p{Lu}\.?$/u.test(t)) continue;
    if (!/^\p{Lu}[\p{L}'’.-]*$/u.test(t) || letters(t) < 2) return false;
    real += 1;
  }
  return real >= 1 && real <= max && !/\d/.test(text) && !ORG_RE.test(text) && !ROLE_RE.test(text) && !CONF_RE.test(text);
}

const capitalShare = (ws) => (ws.length ? ws.filter((w) => /^\p{Lu}/u.test(w)).length / ws.length : 0);

/** "A B, C D, E F" or "A B and C D": two or more name-like pieces on one line. */
function isAuthorList(text) {
  const t = clean(text);
  if (!/[,;&]|\band\b/.test(t) || ORG_RE.test(t)) return false;
  const pieces = t.split(/\s*(?:,|;|&|\band\b)\s*/).filter(Boolean);
  const named = pieces.filter((p) => { const n = p.split(' ').length; return n >= 2 && n <= 4 && looksLikeName(p); });
  return named.length >= 2 && named.length >= pieces.length - 1;
}

export function scanFeatures(lines) {
  const ls = (lines || []).map((l, i) => ({ text: clean(l.text), height: Number(l.height) || 0, y: Number.isFinite(Number(l.y)) ? Number(l.y) : i, conf: Number(l.confidence) || 0 }))
    .filter((l) => letters(l.text) >= 2)
    .sort((a, b) => a.y - b.y);
  const real = ls.filter((l) => letters(l.text) >= 3);
  const words = real.flatMap((l) => wordsOf(l.text).filter((w) => letters(w) >= 2));
  const maxH = Math.max(1, ...real.map((l) => l.height));
  const tallest = real.filter((l) => l.height >= maxH * 0.85);
  const nameLines = real.filter((l) => looksLikeName(l.text));
  // the first run of tall lines (like the title guess): a poster title is long, a badge name is 1–4 words
  const tall = (l) => l.height >= maxH * 0.72;
  const i0 = real.findIndex(tall);
  const run = []; for (let i = i0; i >= 0 && i < real.length && tall(real[i]) && run.length < 4; i += 1) run.push(real[i]);
  const runWords = run.flatMap((l) => wordsOf(l.text));
  const runText = run.map((l) => l.text).join(' ');
  const nameish = real.filter((l) => l.height >= maxH * 0.7 && looksLikeName(l.text));
  const tallName = runWords.length <= 5 && (nameish.length > 0 || (tallest.length >= 2 && looksLikeName(tallest.map((l) => l.text).join(' '))));
  const sections = new Set();
  for (const l of real) { const w = wordsOf(l.text); if (w.length <= 4 && SECTION_RE.test(w.join(' ').replace(/[:.\d]+/g, '').trim())) sections.add(w.join(' ').toLowerCase().replace(/[:.\d]+/g, '').trim()); }
  const body = real.filter((l) => { const w = wordsOf(l.text); return w.length >= 7 && capitalShare(w) < 0.5; });
  // one person's name as the big text: the biggest lines (2 at most, a first and a last name may sit on two lines)
  // hold 1–4 name words, read with some confidence, and at least one of them looks like a name on its own
  const big = real.filter((l) => l.height >= maxH * 0.8);
  const bigWords = big.flatMap((l) => wordsOf(l.text));
  const loneName = big.length >= 1 && big.length <= 2 && bigWords.length >= 1 && bigWords.length <= 4
    && big.some((l) => looksLikeName(l.text) && (l.conf || 0) >= 60)
    && !big.some((l) => ORG_RE.test(l.text) || ROLE_RE.test(l.text) || CONF_RE.test(l.text));
  return {
    nLines: real.length, nWords: words.length, maxHeight: maxH,
    nameLines: nameLines.length, tallName, loneName, nameText: loneName ? bigWords.join(' ') : '',
    orgLine: real.some((l) => ORG_RE.test(l.text)), roleLine: real.some((l) => ROLE_RE.test(l.text) && wordsOf(l.text).length <= 4),
    confLine: real.some((l) => CONF_RE.test(l.text) && wordsOf(l.text).length <= 6),
    sections: sections.size, bodyLines: body.length, authorList: real.some((l) => isAuthorList(l.text)),
    runWords: runWords.length, runText,
    titleLike: runWords.length >= 5 && runText.length >= 28 && !looksLikeName(runText, { max: 5 }) && !ORG_RE.test(runText.slice(0, 60)) && !ROLE_RE.test(runText),
  };
}

/** Words an OCR read can contain that are not noise: programme words (hooks.known) or everyday English. */
const COMMON = new Set('the and for with from this that are was were not but our can how what why who when where which their they them these those into over under about between during after before using use used study studies work paper papers results result method methods design designs system systems users user people human new based through such also more most one two three four five all any each other than then there here have has had will would could should may might been being its you your we us it is in on of to by as at be or an a introduction abstract discussion conclusion conclusions references participants findings research related background motivation evaluation implications contributions overview procedure data analysis model models interaction interactions experience experiences understanding towards toward case field interview interviews deployment taxonomy tasks task logged every message agents agent plans trusted explained'.split(' '));
/** Tesseract's mean confidence, weighted by the letters in each line (0–100). */
function meanConf(lines) {
  let n = 0; let sum = 0;
  for (const l of lines || []) { const k = letters(l.text); if (k >= 3) { n += k; sum += k * (Number(l.confidence) || 0); } }
  return n ? sum / n : 0;
}
function readQuality(lines, known) {
  const ws = (lines || []).flatMap((l) => (clean(l.text).toLowerCase().match(/\p{L}{3,}/gu) || []));
  if (!ws.length) return 0;
  const hit = ws.filter((w) => COMMON.has(w) || (known && known(w))).length;
  return hit / ws.length;
}

export function classifyScan(lines, hooks = {}) {
  const f = scanFeatures(lines);
  const signals = [];
  // is it text at all? Few words, most of them not words (or names, or programme words): noise from a photo the reader could not use
  const quality = hooks.known ? readQuality(lines, hooks.known) : 1;
  const conf = meanConf(lines);
  // (a real badge of someone outside the programme has unknown words too, but the reader is sure of them)
  // one clear name as the biggest text, and nothing that makes it a poster (no title, sections, body text or author list)
  const oneName = f.loneName && !f.sections && f.bodyLines < 2 && !f.authorList && !f.titleLike && f.nWords <= 25;
  if (!oneName && f.nWords >= 1 && f.nWords < 25 && quality < 0.4 && conf < 70) return { kind: 'poster', confident: false, unreadable: true, margin: 0, badge: 0, poster: 0, signals: ['unreadable: few words and most are not words'], features: f, person: 0, paper: 0, quality, conf };
  let badge = 0; let poster = 0;
  const add = (side, pts, why) => { if (side === 'badge') badge += pts; else poster += pts; signals.push(`${side} +${pts} ${why}`); };
  const tiny = f.nWords < 3;
  // size of the text
  if (f.nWords >= 60) add('poster', 2.5, 'lots of words'); else if (f.nWords >= 35) add('poster', 1.5, 'many words'); else if (f.nWords >= 22) add('poster', 0.5, 'a fair amount of text');
  if (f.nWords && f.nWords <= 8) add('badge', 2, 'very little text'); else if (f.nWords && f.nWords <= 14) add('badge', 1, 'little text');
  if (f.nLines >= 10) add('poster', 1, 'many lines'); else if (f.nLines && f.nLines <= 6) add('badge', 0.5, 'few lines');
  // poster wording and layout
  if (f.sections) add('poster', Math.min(3, f.sections), `${f.sections} section heading${f.sections === 1 ? '' : 's'}`);
  if (f.bodyLines >= 4) add('poster', 1.5, 'sentence-like body text'); else if (f.bodyLines >= 2) add('poster', 0.75, 'some body text');
  if (f.authorList) add('poster', 1.5, 'an author list');
  if (f.titleLike) add('poster', f.runWords >= 6 ? 2.5 : 1.5, 'a long title-like line');
  // badge wording and layout
  if (f.tallName) add('badge', 1.5, 'the biggest text is a name');
  if (oneName) add('badge', 2.5, "one person's name and little else");
  if (f.orgLine && f.nWords <= 24) add('badge', 1, 'an organisation line');
  if (f.roleLine) add('badge', 1, 'a role line (Attendee, Speaker …)');
  else if (f.confLine && f.nWords <= 24) add('badge', 0.5, 'a conference line');
  // the programme
  let person = 0; let paper = 0;
  if (!tiny) {
    try { person = hooks.person ? Number(hooks.person(lines)) || 0 : 0; } catch { person = 0; }
    try { paper = hooks.paper ? Number(hooks.paper({ lines, text: (lines || []).map((l) => l.text).join('\n') })) || 0 : 0; } catch { paper = 0; }
  }
  if (f.nWords <= 30 && !f.authorList) { if (person >= 0.75) add('badge', 3.5, 'a programme person matches'); else if (person >= 0.55) add('badge', 2, 'a programme person may match'); }
  if (paper >= 0.8) add('poster', 3.5, 'a programme title matches'); else if (paper >= 0.55) add('poster', 2.2, 'a programme title may match');
  const margin = Math.round((badge - poster) * 100) / 100;
  // no readable text at all: a poster/slide is the more common photo and the only kind a typed title can rescue
  const kind = tiny ? 'poster' : (margin > 0 ? 'badge' : 'poster');
  return { kind, confident: !tiny && Math.abs(margin) >= 1.5, margin, badge: Math.round(badge * 100) / 100, poster: Math.round(poster * 100) / 100, signals, features: f, person, paper, quality };
}

/** Plain words for the screen: "Looks like a poster" (+ "not sure" when the scores are close). */
export function detectionLabel(d, forced = false) {
  const n = d.kind === 'badge' ? 'a name badge' : 'a poster or slide';
  return forced ? `Treating this as ${n}` : `Looks like ${n}${d.confident ? '' : ' (not sure)'}`;
}

/**
 * Which of two reads of the same photo to keep: a confident call beats an unsure one; then the larger score gap with more text.
 * (One photo is read up to 4 times with different preprocessing; the ladder stops at the first confident, readable one.)
 */
export function betterDetection(best, d) {
  if (!best) return true;
  if (best.unreadable !== d.unreadable) return !d.unreadable;
  if (d.confident !== best.confident) return d.confident;
  const w = (x) => Math.abs(x.margin) + Math.min(x.features.nWords, 40) / 40;
  return w(d) > w(best);
}
