/**
 * Scan a badge / a poster or slide, on the device. Reuses the UIST 2026 code from ConTour (vendored, see
 * public/vendor/contour/README.md): PapersClawOcr (Tesseract.js, self-hosted, #263/#264), PapersClawCoffeeBadge
 * (badge lines -> name -> programme people, #259) and PapersClawCoffeeSnap (poster text -> programme paper).
 * The photo is decoded in memory, read, and dropped. It is never uploaded or stored; the name is matched
 * against the programme already on the phone. Text only: no face detection.
 */
import { scrollIntoContainer } from './core/scroll.js';
import { findPeople, workOf, uniqueByPaper, searchPapers } from './core/program.js';
import { paperCardHtml } from './paper-card.js';
import { rankPapers, decide, decisionRank, extractPosterInfo } from './core/poster-match.js';
import { classifyScan, detectionLabel, betterDetection } from './core/scan-classify.js';
import { whiteInkMask, inkToRgba } from './core/white-ink.js';
import { badgeMatch, badgeMatchJudge } from './core/badge-match.js';

/**
 * The scanner (OCR loader + badge/poster matchers, then Tesseract.js itself, ~9 MB) is NOT loaded with the app.
 * It is fetched from this site the first time a photo is chosen, then the service worker and HTTP cache keep it.
 */
// order matters: coffee-badge.js uses helpers from coffee-snap.js (dynamic scripts with async = false run in
// insertion order). Each file is requested once; coffee-snap.js may already be there for spicy questions.
const SCANNER_SCRIPTS = ['vendor/contour/ocr.js', 'vendor/contour/coffee-snap.js', 'vendor/contour/coffee-badge.js'];
const scriptPromises = new Map();
function loadScript(src) {
  if (!scriptPromises.has(src)) {
    scriptPromises.set(src, new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src; el.async = false; el.onload = resolve; el.onerror = () => { scriptPromises.delete(src); reject(new Error(`could not load ${src}`)); };
      document.head.appendChild(el);
    }));
  }
  return scriptPromises.get(src);
}
export function loadScanner() { return Promise.all(SCANNER_SCRIPTS.map(loadScript)); }
/** The question bank for spicy questions: coffee-snap.js only (template questions; no OCR engine). */
export function loadQuestionBank() { return globalThis.PapersClawCoffeeSnap ? Promise.resolve() : loadScript('vendor/contour/coffee-snap.js'); }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Words, not a fake percentage: badge scores add an affiliation bonus and can pass 1. */
const matchLabel = (score, strong = 0.9) => (score >= strong ? 'Strong match' : (score >= strong * 0.75 ? 'Likely match' : 'Possible match'));

// per programme: switching edition (Settings › Programme data) must not match badges against the other edition's people
const peopleByModel = new WeakMap();
function badgePeople(M) {
  let c = peopleByModel.get(M);
  if (!c) {
    const people = M.people.filter((p) => M.workByPerson.has(p.id)).map((p) => ({ id: p.id, name: p.name, org: p.affiliation }));
    const fold = window.PapersClawCoffeeBadge.fold;
    c = { people, knownOrgs: new Set(people.map((p) => fold(p.org)).filter((o) => o.length >= 3)) };
    peopleByModel.set(M, c);
  }
  return c;
}
export function scanView({ kind = '' } = {}) {
  return `<h1>Scan</h1>
  <p class="muted">Take a photo of a name badge or a poster, or choose one from your photos. I work out which it is, read it on this phone, and log it in Ask MoCHI. The photo is not uploaded; a small copy stays on this phone for your notes (you can delete it).</p>
  <div class="scanbtns">
    <button class="scanbtn" type="button" data-act="scan-pick" data-src="camera" data-kind="${kind === 'badge' || kind === 'poster' ? kind : ''}" aria-describedby="scanhint"><span class="ic" aria-hidden="true">📷</span><b>Take a photo</b><span class="small muted">Of a badge or poster: the photo decides which</span></button>
    <button class="scanbtn" type="button" data-act="scan-pick" data-src="library" data-kind="${kind === 'badge' || kind === 'poster' ? kind : ''}" aria-describedby="scanhint"><span class="ic" aria-hidden="true">🖼</span><b>Choose from photos</b><span class="small muted">A photo already on this phone</span></button>
  </div>
  <input type="file" accept="image/*" capture="environment" id="scanfile" class="sr-only" tabindex="-1" aria-hidden="true">
  <input type="file" accept="image/*" id="scanpick" class="sr-only" tabindex="-1" aria-hidden="true">
  <div id="scanout" class="stack" aria-live="polite"></div>
  <section class="card" aria-labelledby="typename">
    <h2 id="typename">Or type a name</h2>
    <p class="small muted">"Last, First" works too, e.g. <q>Huang, Yun</q>.</p>
    <form class="row" data-form="name-lookup"><label class="sr-only" for="namein">Name</label><input class="input" id="namein" name="q" placeholder="Name on the badge" style="flex:1" autocomplete="off"><button class="btn primary" type="submit">Find</button></form>
    <div id="nameout" class="stack"></div>
  </section>
  <section class="card" aria-labelledby="typetitle">
    <h2 id="typetitle">Or type words from a poster</h2>
    <p class="small muted">A few words from the title, an author or their organisation.</p>
    <form class="row" data-form="title-lookup"><label class="sr-only" for="titlein">Words from the poster</label><input class="input" id="titlein" name="q" placeholder="e.g. UXAgent" style="flex:1" autocomplete="off"><button class="btn primary" type="submit">Find</button></form>
    <div id="titleout" class="stack"></div>
  </section>
  <p class="small muted" id="scanhint">Reading uses Tesseract.js, which is part of this site: about 9 MB that load into this browser only the first time you scan, then stay cached. It runs on the phone. No face recognition. People Alerts is not part of the web app.</p>`;
}

export function personResultsHtml(M, list, { planHas }, { label = null, pick = '', compact = false } = {}) {
  if (!list.length) return `<p class="muted">No one in the ${esc(M.edition.label)} programme matches that name.</p>`;
  return list.map(({ person, score }, rank) => {
    const w0 = workOf(M, person.id);
    const w = { ...w0, items: uniqueByPaper(M, w0.items, (x) => x) };
    return `<article class="card"><div class="row between"><h3>${esc(person.name)}</h3>${score != null ? `<span class="badge info">${label ? label(rank) : (rank === 0 ? matchLabel(score) : 'Other possible match')}</span>` : ''}</div>
      ${person.affiliation ? `<p class="small muted">${esc(person.affiliation)}</p>` : ''}
      <p class="small">${w.items.length} ${w.items.length === 1 ? 'paper or talk' : 'papers and talks'} in ${esc(M.edition.label)}${w.sessions.length ? `, ${w.sessions.length} ${w.sessions.length === 1 ? 'session' : 'sessions'}` : ''}.</p>
      <ul class="plain">${w.items.slice(0, compact ? 1 : 4).map((it) => { const s = it.sessionId && M.session(it.sessionId); return `<li><a href="#/item/${esc(it.id)}">${esc(it.title)}</a>${s ? `<br><span class="small muted">${esc(M.days[s.day].label)} ${esc(it.start || s.start)} · ${esc(s.room || 'Room to be announced')}</span>` : ''}</li>`; }).join('')}</ul>
      <div class="row">${pick ? `<button class="btn sm primary" type="button" data-act="scan-choose" data-id="${esc(pick)}" data-person="${esc(person.id)}">This is them</button>` : ''}<a class="btn sm" href="#/person/${esc(person.id)}">All their work</a>${w.sessions[0] ? `<button class="btn sm" type="button" data-act="toggle-plan" data-id="${esc(w.sessions[0].id)}" aria-pressed="${planHas(w.sessions[0].id)}">${planHas(w.sessions[0].id) ? '★ In My plan' : '☆ Add next session'}</button>` : ''}</div></article>`;
  }).join('');
}

/** A canvas of the title region, enlarged up to 3× (long edge ≤ 1600 px). (An unsharp mask was tried here and lowered dev-split accuracy, so it was dropped.) */
function upscaledCrop(src, crop, { invert = false } = {}) {
  const w = src.naturalWidth || src.width; const h = src.naturalHeight || src.height;
  const sx = Math.round(crop.x * w); const sy = Math.round(crop.y * h); const sw = Math.max(16, Math.round(crop.w * w)); const sh = Math.max(16, Math.round(crop.h * h));
  const s = Math.max(1, Math.min(3, 1600 / Math.max(sw, sh)));
  const c = document.createElement('canvas'); c.width = Math.round(sw * s); c.height = Math.round(sh * s);
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  if (invert) { g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over'; }
  return c;
}

/**
 * Poster / slide read: (1) the vendored UIST ladder (contrast stretch, deskew, Otsu, then the suggested title crop,
 * sideways / adaptive threshold / upside-down variants) in Tesseract's AUTO layout mode; (2) if no confident match,
 * the title region enlarged up to 3×, read as one text block and as sparse text (two more page-segmentation modes).
 * Every read is scored on programme titles (core/poster-match.js); the best decision wins. A near tie may be settled
 * by search by meaning, only when its model is already on the phone.
 */
export async function readPoster(Ocr, src, ctx, onProgress) {
  const Snap = window.PapersClawCoffeeSnap;
  let best = null;
  const trace = window.__posterTrace ? [] : null; if (trace) window.__posterTrace = trace;
  let pass = 'auto';
  // what to prefill when nothing is confident: the most title-like read (Title Case, confident words), not body text
  let prefill = { text: '', score: 0 };
  const titleLike = (t, conf) => { const ws = String(t || '').split(/\s+/).filter((w) => /^\p{L}/u.test(w) && w.length >= 4); return ws.length < 2 ? 0 : (ws.filter((w) => /^\p{Lu}/u.test(w)).length / ws.length) * Math.min(1, ws.length / 4) * (conf / 100); };
  // what the poster says it is (title + authors), kept from the read that shows it best, for when nothing matches
  let info = { title: '', authors: [], score: 0 };
  const judge = (res) => { const d = decide(rankPapers(ctx.M, res, Snap)); res.mochi = d; { const tl = titleLike(d.title, res.confidence || 0); if (tl > prefill.score) prefill = { text: d.title, score: tl }; }
    { const x = extractPosterInfo(res.lines || []); const sc = titleLike(x.title, x.confidence || res.confidence || 0) + 0.25 * Math.min(3, x.authors.length) / 3; if (x.title && sc > info.score) info = { ...x, score: sc }; } if (trace) trace.push({ pass, info: res.info || null, conf: Math.round(res.confidence || 0), title: d.title, status: d.status, best: d.best && d.best.title, score: d.best && d.best.score, margin: d.margin }); if (decisionRank(d) > decisionRank(best)) best = d; return { score: decisionRank(d), done: d.status === 'confident' }; };
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const crop = Ocr.suggestCropFor ? (() => { try { return Ocr.suggestCropFor(src); } catch { return null; } })() : null;
  try { await Ocr.readSmart(src, full, { onProgress, judge, altCrops: crop ? [crop] : [] }); } catch (e) { if (!best) throw e; }
  if (!best || best.status !== 'confident') {
    const title = crop ? upscaledCrop(src, crop) : null;
    for (const psm of ['SINGLE_BLOCK', 'SPARSE_TEXT']) {
      pass = `${psm}${title ? ' title-crop' : ''}`;
      try { await Ocr.readSmart(title || src, full, { onProgress, judge, psm, maxTries: 2, timeoutMs: 6000 }); } catch { /* keep the best so far */ }
      if (best && best.status === 'confident') break;
    }
    if (title) title.width = 0;
  }
  // light title on a dark banner (a common poster header) is often missed above: read the top of the poster, inverted
  if (!best || best.status !== 'confident') {
    const band = upscaledCrop(src, { x: 0, y: 0, w: 1, h: 0.45 }, { invert: true });
    pass = 'SPARSE_TEXT top-band inverted';
    try { await Ocr.readSmart(band, full, { onProgress, judge, psm: 'SPARSE_TEXT', maxTries: 1, timeoutMs: 6000 }); } catch { /* keep the best so far */ }
    band.width = 0;
  }
  if (best && best.status === 'unsure' && best.runnerUp && ctx.meaningScores) {
    const meaning = await ctx.meaningScores(best.title, best.candidates.map((c) => c.id)).catch(() => null);
    if (meaning) best = decide({ ranked: best.candidates, titles: [best.title] }, { meaning });
  }
  if (best && best.status !== 'confident' && prefill.text && prefill.score >= 0.4) best = { ...best, title: prefill.text };
  best = best || decide({ ranked: [], titles: [] });
  // not matched: still say what the poster is, from its own text (a title read well enough, and its authors)
  if (best.status !== 'confident' && info.title && info.score >= 0.25) best = { ...best, title: best.title || info.title, read: { title: info.title, authors: info.authors } };
  return best;
}

/**
 * The programme hooks for core/scan-classify.js: how well a name on the lines matches a programme person, and how well
 * a title on the text matches a programme paper. The same matchers the badge and poster reads use (nothing extra is read).
 */
function classifyHooks(ctx) {
  const Badge = window.PapersClawCoffeeBadge; const Snap = window.PapersClawCoffeeSnap;
  const { people, knownOrgs } = badgePeople(ctx.M);
  return {
    person: (lines) => {
      const m = badgeMatch(lines.map((l) => ({ text: l.text, height: l.height, y: l.y })), people, { Badge, jw: window.PapersClawCoffeeSnap.jaroWinkler, knownOrgs }).matches;
      return m && m[0] ? Math.min(1, m[0].score) : 0;
    },
    paper: (read) => { const d = decide(rankPapers(ctx.M, read, Snap)); return d.status === 'confident' ? Math.max(0.85, d.best ? d.best.score : 0) : (d.best ? d.best.score : 0); },
    known: programmeWords(ctx.M),
  };
}

/** Words of the programme (titles, keywords, people, organisations): how the classifier tells text from OCR noise. */
const vocabCache = new WeakMap();
export function programmeWords(M) {
  let v = vocabCache.get(M);
  if (!v) {
    v = new Set();
    const add = (t) => { for (const w of String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}]+/u)) if (w.length >= 3) v.add(w); };
    for (const it of M.items) { add(it.title); (it.keywords || []).forEach(add); }
    for (const p of M.people) { add(p.name); add(p.affiliation); }
    vocabCache.set(M, v);
  }
  return (w) => v.has(w) || v.has(w.replace(/s$/, ''));
}

/**
 * The photo as black text on white where the text is near-white on a coloured card (core/white-ink.js): a white name
 * on a teal badge, which the grey Otsu ladder loses entirely. Long edge up to 1600 px (small photos enlarged ≤ 2.5×).
 */
const whiteInkCache = new WeakMap();
export function whiteInkCanvas(src) {
  if (whiteInkCache.has(src)) return whiteInkCache.get(src);
  const w0 = src.naturalWidth || src.width; const h0 = src.naturalHeight || src.height;
  const s = Math.max(Math.min(1, 1600 / Math.max(w0, h0)), Math.min(2.5, 1600 / Math.max(w0, h0)));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * s); c.height = Math.round(h0 * s);
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height);
  inkToRgba(whiteInkMask(img.data, c.width, c.height).ink, img.data);
  g.putImageData(img, 0, 0);
  whiteInkCache.set(src, c);
  return c;
}
const releaseWhiteInk = (src) => { const c = src && whiteInkCache.get(src); if (c) { c.width = 0; c.height = 0; whiteInkCache.delete(src); } };

/** Is this read too thin to decide on? (nothing readable, or almost no words, or a close call) */
const thinDetection = (d) => !d || d.unreadable || d.features.nWords < 3 || !d.confident;

/**
 * One quick read to decide badge or poster (the OCR ladder stops as soon as the call is clear; at most 4 tries).
 * If that read is thin, the photo is read once more as near-white text on a coloured card (a white name on a teal badge).
 */
async function detectKind(Ocr, src, ctx, onProgress) {
  const hooks = classifyHooks(ctx);
  let best = null;
  const judge = (res) => {
    const d = classifyScan(res.lines || [], hooks);
    if (betterDetection(best, d)) best = d;
    return { score: d.unreadable || d.features.nWords < 3 ? 0 : 1 + Math.min(Math.abs(d.margin), 6) / 6, done: d.confident };
  };
  try { await Ocr.readSmart(src, { x: 0, y: 0, w: 1, h: 1 }, { onProgress, judge, maxTries: 4, timeoutMs: 10000 }); } catch (e) { if (!best) throw e; }
  if (thinDetection(best)) {
    try { await Ocr.readSmart(whiteInkCanvas(src), { x: 0, y: 0, w: 1, h: 1 }, { onProgress, judge, maxTries: 2, timeoutMs: 8000 }); } catch { /* keep the first read */ }
  }
  return best || classifyScan([], hooks);
}

async function readBadgeFlow(Ocr, src, ctx, onProgress) {
  const { people, knownOrgs } = badgePeople(ctx.M);
  const opts = { Badge: window.PapersClawCoffeeBadge, jw: window.PapersClawCoffeeSnap.jaroWinkler, knownOrgs };
  const res = await Ocr.readSmart(src, { x: 0, y: 0, w: 1, h: 1 }, { onProgress, judge: badgeMatchJudge(people, opts) });
  let b = res.badge || { matches: [], parsed: { candidates: [] }, decision: { status: 'none', choices: [] } };
  // a white name on a coloured badge: read it again as near-white ink, keep the better read
  // (a confident decision beats a close call; then the higher name score)
  const rank = (x) => (x && x.matches && x.matches[0] ? x.matches[0].score + (x.decision.status === 'confident' ? 1 : 0) : 0);
  if (!b.matches.length || b.matches[0].score < 0.75 || b.decision.status !== 'confident') {
    try {
      const r2 = await Ocr.readSmart(whiteInkCanvas(src), { x: 0, y: 0, w: 1, h: 1 }, { onProgress, judge: badgeMatchJudge(people, opts), maxTries: 2, timeoutMs: 8000 });
      if (r2.badge && rank(r2.badge) > rank(b)) b = r2.badge;
    } catch { /* keep the first read */ }
  }
  releaseWhiteInk(src);
  const guess = window.PapersClawCoffeeBadge.typedGuess(b.parsed, b.matches);
  const result = {
    kind: 'badge', guess: guess || '', status: b.decision.status, sameName: !!b.decision.sameName, choices: b.decision.choices || [], chosen: '',
    list: b.matches.slice(0, 5).map((mt) => ({ id: mt.person.id, score: Math.round(mt.score * 1000) / 1000 })),
  };
  return withView(ctx, result);
}

async function readPosterFlow(Ocr, src, ctx, onProgress) {
  releaseWhiteInk(src);
  const d = await readPoster(Ocr, src, ctx, onProgress);
  const result = { kind: 'poster', status: d.status, title: d.title ? d.title.slice(0, 200) : '', tieBreak: d.tieBreak || '', list: d.candidates.slice(0, 6).map((c) => ({ id: c.id, score: Math.round(c.score * 1000) / 1000 })),
    ...(d.read ? { read: { title: d.read.title.slice(0, 200), authors: d.read.authors.slice(0, 20).map((a) => a.slice(0, 60)) } } : {}) };
  return { ...withView(ctx, result), decision: d };
}

/**
 * What a scan found, small enough to keep with the log entry so the chat can show it again after a reload:
 * badge { kind, guess, list: [{id, score}] } (programme people), poster { kind, status, title, tieBreak, list } (papers).
 * scanResultView() turns it into the screen text, the cards, what to say and the match, from the programme on the phone.
 */
function withView(ctx, result) { return { result, ...scanResultView(ctx.M, result, ctx) }; }
export function scanResultView(M, result, ctx) {
  if (!result) return { statHtml: '', cardsHtml: '', say: '', matched: null, prefill: null, list: [] };
  if (result.kind === 'badge') {
    const person = (id) => M.people.find((p) => p.id === id);
    let list = (result.list || []).map((x) => ({ person: person(x.id), score: x.score })).filter((x) => x.person);
    const guess = result.guess || '';
    const pickable = !!ctx.entryId;
    // a close call (or the same name at different organisations) and nothing picked yet: show the close ones, pick one
    if (result.status === 'choose' && !result.chosen) {
      const choices = list.filter((x) => (result.choices || []).includes(x.person.id));
      const names = choices.map((x) => `${x.person.name}${x.person.affiliation ? `, ${x.person.affiliation}` : ''}`);
      return {
        statHtml: `Read: <b>${esc(guess || choices[0].person.name)}</b>. <b>Which person is this?</b> ${result.sameName ? 'The same name is in the programme more than once, at different organisations.' : `${choices.length} people match about equally well.`} ${pickable ? 'Pick one.' : 'Open the right one.'}`,
        cardsHtml: personResultsHtml(M, choices, ctx, { label: (i) => `Option ${i + 1}`, pick: pickable ? ctx.entryId : '', compact: true }),
        say: `${choices.length} people match closely: ${names.join('; or ')}. Which one is it?`,
        matched: null, prefill: null, list: choices, choose: true,
      };
    }
    if (result.chosen) { const c = list.find((x) => x.person.id === result.chosen); if (c) list = [c, ...list.filter((x) => x !== c)]; }
    const top = list[0];
    const chosen = result.chosen && top && top.person.id === result.chosen;
    return {
      statHtml: list.length ? `Read: <b>${esc(guess || top.person.name)}</b>${chosen ? ` · you picked <b>${esc(top.person.name)}</b>${pickable ? ` <button class="btn sm ghost" type="button" data-act="scan-unchoose" data-id="${esc(ctx.entryId)}">Change</button>` : ''}` : ''}` : `I couldn't match a name${guess ? ` (read “${esc(guess)}”)` : ''}. Try again closer, or type it below.`,
      cardsHtml: personResultsHtml(M, chosen ? [top] : list, ctx, chosen ? { label: () => 'You picked' } : {}),
      say: list.length ? `This looks like ${top.person.name}${top.person.affiliation ? `, from ${top.person.affiliation}` : ''}. ${workOf(M, top.person.id).items.length} items in the ${M.edition.label} programme.` : 'I could not match a name on that badge.',
      matched: top && (chosen || top.score >= 0.6) ? { kind: 'person', id: top.person.id, title: top.person.name, sub: top.person.affiliation || '' } : null,
      prefill: !list.length && guess ? { name: guess } : null, list,
    };
  }
  const list = (result.list || []).map((c) => ({ item: M.item(c.id), score: c.score })).filter((x) => x.item);
  const confident = result.status === 'confident';
  const shown = confident ? list : list.filter((x) => x.score >= 0.35);
  const title = result.title || '';
  const read = title ? ` I read “${esc(title.slice(0, 90))}”.` : '';
  const edHint = ` <span class="small muted">Programme: ${esc(M.edition.label)} (<a href="#/settings/app">change</a> if the poster is from another conference).</span>`;
  return {
    statHtml: confident
      ? `Best match in the ${esc(M.edition.label)} programme${result.tieBreak === 'meaning' ? ' <span class="small muted">(close call, settled by search by meaning)</span>' : ''}:`
      : (result.read
        ? `<b>Not found in the ${esc(M.edition.label)} programme.</b> Here is what the poster says${shown.length ? `, then ${shown.length === 1 ? 'a possible match' : 'possible matches'}` : ''}.${edHint}`
        : `<b>No confident match.</b>${read} ${shown.length ? 'Check the possible matches below.' : (ctx.entryId ? 'You can type a title or name to search.' : 'Try typing a title or name in Ask.')}${edHint}`),
    cardsHtml: (confident ? '' : readCardHtml(result.read)) + shown.map(({ item, score }, rank) => paperCardHtml(M, item, ctx, { badge: confident ? (rank === 0 ? matchLabel(score, 0.8) : (item.title === list[0].item.title ? 'Same title, other track' : 'Other possible match')) : 'Possible match' })).join('') + (!confident && ctx.entryId ? scanEditHtml(ctx.entryId, title || (result.read && result.read.title) || '') : ''),
    say: confident ? `This looks like ${list[0].item.title}.` : `No confident match in the programme.${result.read ? ` The poster says: ${result.read.title.slice(0, 120)}${result.read.authors.length ? `, by ${authorsSpoken(result.read.authors)}` : ''}.` : (title ? ` I read: ${title.slice(0, 90)}.` : '')} ${shown.length ? `${shown.length} possible ${shown.length === 1 ? 'match' : 'matches'}.` : ''}`,
    matched: confident && list[0] ? { kind: 'paper', id: list[0].item.id, title: list[0].item.title, sub: '' } : null,
    prefill: !confident && title ? { title: title.slice(0, 120) } : null, list,
  };
}

const authorsSpoken = (a) => (a.length <= 3 ? a.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${a.slice(0, 3).join(', ')} and ${a.length - 3} more`);
/**
 * What the poster itself says, when it is not matched to the programme: its title and authors as read from the photo
 * (OCR, so there may be slips), with one-tap searches: the title in the programme, each author's work.
 */
/** The words to search for: the main title before a colon or dash (its subtitle rarely helps), at most 6 words. */
export function searchWords(title) {
  const head = String(title || '').split(/\s*[:–—]\s+|\s+-\s+/)[0] || String(title || '');
  return head.split(/\s+/).filter(Boolean).slice(0, 6).join(' ').replace(/[\s,;:.-]+$/, '');
}
export function readCardHtml(read, { compact = false } = {}) {
  if (!read || !read.title) return '';
  const authors = read.authors || [];
  const by = authors.length
    ? `<p class="small">${authors.map((a) => `<button class="linkish" type="button" data-run="${esc(`sessions by ${a}`)}" aria-label="Look for ${esc(a)} in the programme">${esc(a)}</button>`).join(', ')}</p>`
    : (compact ? '' : '<p class="small muted">No author names read.</p>');
  if (compact) {
    return `<article class="card read-card compact" aria-label="${esc(read.title)}"><h3>${esc(read.title)}</h3>${by}</article>`;
  }
  return `<article class="card read-card" aria-label="What the poster says"><p class="small muted">Read from the poster (not in this programme; the text may have reading slips)</p>
    <h3>${esc(read.title)}</h3>${by}
    <div class="row"><button class="btn sm" type="button" data-run="${esc(`search for ${searchWords(read.title)}`)}">Search the programme for this title</button></div></article>`;
}

/**
 * Compact Ask-chat body for a scan: one card and one primary action in the open view.
 * Detection, programme change, delete/undo, and the search field sit behind “Not right?”.
 */
export function scanChatParts(M, e, { inNotes = false, recent = false } = {}) {
  const result = e && e.result ? e.result : null;
  const kind = (result && result.kind) || (e && e.type) || 'poster';
  const read = result && result.read;
  const title = (read && read.title) || (result && result.title) || (e && e.match && e.match.title) || '';
  const confident = !!(result && result.status === 'confident' && e && e.match);
  const choose = kind === 'badge' && result && result.status === 'choose' && !result.chosen;
  const other = kind === 'badge' ? 'poster' : 'badge';
  const treat = kind === 'badge' ? 'Treat as poster' : 'Treat as badge';
  const id = e && e.id ? e.id : '';

  let card = '';
  if (choose && result) {
    const view = typeof scanResultView === 'function' ? scanResultView(M, result, { entryId: id }) : null;
    card = view && view.cardsHtml ? view.cardsHtml : '';
  } else if (confident && e.match) {
    const href = e.match.kind === 'person' ? `#/person/${esc(e.match.id)}` : `#/item/${esc(e.match.id)}`;
    card = `<article class="card read-card compact"><h3><a class="title" href="${href}">${esc(e.match.title)}</a></h3>${e.match.sub ? `<p class="small muted">${esc(e.match.sub)}</p>` : ''}</article>`;
  } else if (kind === 'poster' && read && read.title) {
    card = readCardHtml(read, { compact: true });
  }

  const words = title ? searchWords(title) : '';
  const canSearch = !confident && !choose && !!words;
  let primary = '';
  if (choose) primary = '';
  else if (canSearch) {
    primary = `<button class="btn sm primary" type="button" data-run="${esc(`search for ${words}`)}">Search similar talks</button>`;
  } else if (e && id) {
    primary = inNotes
      ? `<span class="saved-note">Saved to Notes</span> <button class="btn sm ghost" type="button" data-act="open-notes">Open Notes</button>`
      : `<button class="btn sm primary" type="button" data-act="journal-to-notes" data-id="${esc(id)}">Save to Notes</button>`;
  }

  const extraNotes = (canSearch && e && id && !inNotes)
    ? `<button class="btn sm ghost" type="button" data-act="journal-to-notes" data-id="${esc(id)}">Save to Notes</button>`
    : (canSearch && inNotes ? `<button class="btn sm ghost" type="button" data-act="open-notes">Open Notes</button>` : '');
  const more = id ? `<details class="scan-more"><summary>Not right?</summary>
    <div class="scan-more-body">
      <button class="btn sm ghost" type="button" data-act="scan-retype" data-id="${esc(id)}" data-kind="${other}">${treat}</button>
      <a class="btn sm ghost" href="#/settings/app">Change programme</a>
      ${extraNotes}
      ${!confident && !choose ? scanEditHtml(id, title) : ''}
      <button class="btn sm ghost" type="button" data-act="journal-undo" data-id="${esc(id)}">${recent ? 'Undo' : 'Delete'}</button>
    </div>
  </details>` : '';

  return { card, primary, more, canSearch };
}

/** "Looks like a poster" plus a separate “treat as badge” action (no dangling mid-dot). */
export function detectHtml(kind, detected, { forced = false } = {}) {
  const other = kind === 'badge' ? 'poster' : 'badge';
  return `<p class="small scan-detect" data-scan-detect><span>${esc(detectionLabel({ kind, confident: detected ? detected.confident : true }, forced))}</span> <button class="btn sm ghost" type="button" data-act="scan-retype" data-kind="${other}">${kind === 'badge' ? 'Not a badge? Treat as poster' : 'Not a poster? Treat as badge'}</button></p>`;
}

export function scanEditHtml(entryId, value = '') {
  const id = `scan-q-${String(entryId || '').replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return `<form class="scan-edit" data-act="scan-search" data-id="${esc(entryId)}"><label class="sr-only" for="${id}">Search the programme</label><input class="input" id="${id}" name="q" type="text" value="${esc(value)}" placeholder="Type a title or name" style="font-size:16px" maxlength="200"><button class="btn sm" type="submit">Search</button></form>`;
}

/**
 * One photo in, one result out; no mode to pick. The photo is decoded in memory, read once to decide badge or poster
 * (core/scan-classify.js), then read again by the matcher for that kind (the badge or poster reads above, unchanged).
 * `force` ('badge' | 'poster') skips the decision (the user's correction, or "scan a badge"). The caller owns `src`
 * (returned open so a correction can read the same photo again) and must src.close() it.
 * stage('loading' | 'decoded' | 'detecting' | 'reading', info) lets the screen show progress.
 */
export async function scanPhoto(file, ctx, { force = '', src = null, onStage = () => {}, onProgress = () => {} } = {}) {
  onStage('loading');
  try { await loadScanner(); } catch { const e = new Error('The reader did not load (offline?). Type the name instead.'); e.user = true; throw e; }
  const Ocr = window.PapersClawOcr;
  if (!Ocr) { const e = new Error('The reader did not load. Type the name instead.'); e.user = true; throw e; }
  let url = '';
  if (!src) {
    try { src = await Ocr.decodeImage(file); } catch (err) {
      const e = new Error(err && err.code === 'heic' ? 'This browser cannot open HEIC photos. In your camera settings choose "Most compatible", or type the name.' : 'Could not open that photo.'); e.user = true; throw e;
    }
  }
  url = Ocr.thumbnail(src, { x: 0, y: 0, w: 1, h: 1 }, 480);
  onStage('decoded', { url });
  if (self.MOCHI_CONFIG?.ocrAvailable === false) return { kind: 'photo', thumb: url, src, statHtml: '', cardsHtml: '' };
  let detected = null; let kind = force;
  if (!kind) { onStage('detecting', { url }); detected = await detectKind(Ocr, src, ctx, onProgress); kind = detected.kind; }
  onStage('reading', { url, kind });
  const flow = kind === 'badge' ? await readBadgeFlow(Ocr, src, ctx, onProgress) : await readPosterFlow(Ocr, src, ctx, onProgress);
  return { kind, forced: !!force, detected, thumb: url, src, ...flow };
}

/** Wire the Scan screen. ctx: { M, store, say, announce, planHas, onScanned } */
export function wireScan(root, ctx, { autoKind = '' } = {}) {
  const file = root.querySelector('#scanfile'); // camera
  const pick = root.querySelector('#scanpick'); // photo library
  const out = root.querySelector('#scanout');
  let force = ''; let current = null; // current: the photo still in memory for a correction
  const release = () => { try { current && current.src && current.src.close && current.src.close(); } catch { /* */ } current = null; };
  root.querySelectorAll('[data-act="scan-pick"]').forEach((b) => b.addEventListener('click', () => { force = b.dataset.kind || ''; const input = b.dataset.src === 'library' && pick ? pick : file; input.value = ''; input.click(); }));
  if (autoKind) { force = autoKind; setTimeout(() => root.querySelector('[data-act="scan-pick"]')?.focus(), 0); }
  const tform = root.querySelector('[data-form="title-lookup"]');
  const show = (r, f) => {
    out.innerHTML = `<img class="thumb" src="${r.thumb}" alt="The photo you just took"><div id="scanstat" class="small">${r.statHtml}</div>${detectHtml(r.kind, r.detected, { forced: r.forced || !!f })}${r.cardsHtml}${r.prefill && r.prefill.title ? '<p><button class="btn sm" type="button" data-scan="edit-title">Edit the words I read and search</button></p>' : ''}`;
    if (r.prefill && r.prefill.name) root.querySelector('#namein').value = r.prefill.name;
    if (r.prefill && r.prefill.title) root.querySelector('#titlein').value = r.prefill.title;
    ctx.say(r.say);
    root.dataset.scanKind = r.kind;
    if (r.decision) { root.dataset.posterStatus = r.decision.status; root.dataset.posterScore = r.decision.best ? `${r.decision.best.score}|${r.decision.margin}|${r.decision.best.id}` : ''; }
  };
  const process = async (f, forceKind, src = null) => {
    out.innerHTML = '<p class="small" id="scanstat">Loading the reader (first scan only)…</p>';
    const bar = () => out.querySelector('#scanbar');
    const stage = (st, info = {}) => {
      if (st === 'loading') return;
      const label = st === 'detecting' ? 'Looking at the photo…' : st === 'reading' ? `Reading the ${info.kind === 'badge' ? 'badge' : 'poster'}…` : 'Opening the photo…';
      out.innerHTML = `${info.url ? `<img class="thumb" src="${info.url}" alt="The photo you just took">` : ''}<p class="small" id="scanstat">${label} <span class="muted">(first time: loading the reader)</span></p><div class="progress" aria-hidden="true"><i id="scanbar"></i></div>`;
      ctx.announce(label);
    };
    try {
      const r = await scanPhoto(f, ctx, { force: forceKind, src, onStage: stage, onProgress: (m) => { const b = bar(); if (m && typeof m.progress === 'number' && b) b.style.width = `${Math.round(m.progress * 100)}%`; } });
      if (current && current.src !== r.src) release();
      current = { src: r.src, file: f };
      show(r, forceKind);
      ctx.onScanned?.(r, { replace: !!src });
    } catch (err) {
      out.querySelector('#scanstat') ? (out.querySelector('#scanstat').textContent = err && err.user ? err.message : (err && /load/.test(err.message || '') ? 'The reader could not load (offline?). Type the name instead.' : 'Reading took too long. Try again with the text larger in the frame.')) : (out.innerHTML = `<p role="alert">${esc(err && err.user ? err.message : 'Reading took too long. Try again with the text larger in the frame.')}</p>`);
    } finally { file.value = ''; if (pick) pick.value = ''; }
  };
  for (const input of [file, pick].filter(Boolean)) input.addEventListener('change', async () => { const f = input.files && input.files[0]; if (!f) return; release(); await process(f, force); force = ''; });
  out.addEventListener('click', (e) => {
    const rt = e.target.closest('[data-act="scan-retype"]');
    if (rt && current) { process(current.file, rt.dataset.kind, current.src); return; }
    if (!e.target.closest('[data-scan="edit-title"]')) return;
    const tin = root.querySelector('#titlein');
    scrollIntoContainer(tin, { block: 'center' }); tin.focus({ preventScroll: true }); tin.select();
  });
  root._scanRelease = release;
  tform.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = tform.q.value.trim();
    const res = searchPapers(ctx.M, q, { limit: 5 });
    root.querySelector('#titleout').innerHTML = res.length
      ? res.map((r, i) => paperCardHtml(ctx.M, r.item, ctx, { badge: i === 0 ? 'Best match' : 'Other possible match' })).join('')
      : `<p class="muted">No paper in the ${esc(ctx.M.edition.label)} programme matches “${esc(q)}”. Try fewer words.</p>`;
    ctx.say(res.length ? `${res.length} ${res.length === 1 ? 'paper matches' : 'papers match'}. First: ${res[0].item.title}.` : `No paper matches ${q}.`);
    // search by meaning (when on): related papers after the keyword matches, never repeating them
    ctx.searchMeaning?.(q, { papers: res, sessions: [] }).then((add) => {
      if (!add || !add.papers.length || tform.q.value.trim() !== q) return;
      const out = root.querySelector('#titleout');
      if (!res.length) out.innerHTML = '';
      out.insertAdjacentHTML('beforeend', `<h3 class="small-h">Related by meaning</h3>${add.papers.map((r) => paperCardHtml(ctx.M, r.item, ctx, { why: 'Related by meaning' })).join('')}`);
      ctx.announce?.(`${add.papers.length} related ${add.papers.length === 1 ? 'paper' : 'papers'} by meaning.`);
    });
  });
  const form = root.querySelector('[data-form="name-lookup"]');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = form.q.value.trim();
    const list = findPeople(ctx.M, q, { limit: 5 }).map((p) => ({ person: p, score: null }));
    root.querySelector('#nameout').innerHTML = personResultsHtml(ctx.M, list, ctx);
    ctx.say(list.length ? `${list.length} ${list.length === 1 ? 'person matches' : 'people match'} ${q}. ${list[0].person.name}${list[0].person.affiliation ? `, ${list[0].person.affiliation}` : ''}.` : `No one in the programme matches ${q}.`);
  });
}
