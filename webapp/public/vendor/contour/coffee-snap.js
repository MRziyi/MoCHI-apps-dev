'use strict';
/**
 * Coffee "Snap poster / slide" logic (#263), all on the device and with no requests:
 * - parse Tesseract output (title lines, author lines, venue noise),
 * - match the OCR text to UIST 2026 program contributions the page already loaded (fuzzy title words with
 *   OCR-confusion folding + IDF weights, author last names as a boost),
 * - template questions (no LLM) from the matched paper, its keywords and the spiciness level,
 * - the Coffee chat list (IndexedDB `uist26-coffee`, newest created first) and migration of the mockup's
 *   per-person localStorage chats.
 * UMD: the browser gets window.PapersClawCoffeeSnap, Node gets module.exports (unit tests).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PapersClawCoffeeSnap = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const STOP = new Set(('a an and are as at be been but by can do does for from has have how in into is it its of on or our '
    + 'that the their this to toward towards under using via vs was we what when where which while who why with within without '
    + 'your you not no more most than then these those through across over between about based new one two three us they them '
    + 'also may might should could would will all any each other such only very').split(' '));
  const VENUE = /\b(uist|acm|symposium|proceedings|conference|copyright|doi|www|http|https|isbn)\b|\.(com|org|edu|io)\b|@/i;

  // Letters NFKD does not split (ø → o, ł → l, æ → ae, ß → ss, đ → d, ı → i, þ → th, œ → oe, ð → d).
  const EXTRA_FOLD = { ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', æ: 'ae', Æ: 'AE', ß: 'ss', đ: 'd', Đ: 'D', ı: 'i', þ: 'th', Þ: 'TH', œ: 'oe', Œ: 'OE', ð: 'd', Ð: 'D' };
  const EXTRA_RE = /[øØłŁæÆßđĐıþÞœŒðÐ]/g;
  const strip = (v) => String(v || '').replace(EXTRA_RE, (c) => EXTRA_FOLD[c]).normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  /** Names and affiliations, diacritic-insensitive: lower-case words joined by single spaces ("Grønbæk" → "gronbaek"). */
  const foldName = (v) => strip(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  /** One character folded (may become 0–2 letters), for highlighting matches inside the original name. */
  const foldChar = (c) => strip(c).toLowerCase();
  /** OCR-confusion folding, applied to both sides: rn→m, vv→w, 0→o, 1/i/|/!→l, 5→s. */
  const canonWord = (w) => w.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/0/g, 'o').replace(/[1i]/g, 'l').replace(/5/g, 's');
  /** Lower-case words; line-end hyphenation ("inter-\naction") is joined first. */
  function words(text) {
    return strip(text).replace(/-\s*\n\s*/g, '').toLowerCase().replace(/[|!]/g, 'l').split(/[^a-z0-9]+/).filter(Boolean);
  }
  const canonWords = (text) => words(text).map(canonWord);
  const contentWords = (text) => canonWords(text).filter((w) => w.length >= 2 && !STOP.has(w));

  function jaroWinkler(a, b) {
    if (a === b) return 1;
    const la = a.length; const lb = b.length;
    if (!la || !lb) return 0;
    const range = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
    const am = new Array(la).fill(false); const bm = new Array(lb).fill(false);
    let m = 0;
    for (let i = 0; i < la; i += 1) {
      for (let j = Math.max(0, i - range); j < Math.min(lb, i + range + 1); j += 1) {
        if (!bm[j] && a[i] === b[j]) { am[i] = true; bm[j] = true; m += 1; break; }
      }
    }
    if (!m) return 0;
    let t = 0; let k = 0;
    for (let i = 0; i < la; i += 1) {
      if (!am[i]) continue;
      while (!bm[k]) k += 1;
      if (a[i] !== b[k]) t += 1;
      k += 1;
    }
    const jaro = (m / la + m / lb + (m - t / 2) / m) / 3;
    let p = 0;
    while (p < 4 && a[p] === b[p]) p += 1;
    return jaro + p * 0.1 * (1 - jaro);
  }

  const lastName = (name) => { const parts = words(name); return parts.length ? canonWord(parts[parts.length - 1]) : ''; };

  /** One entry per program contribution across sessions (allSessions from cscw26.js). */
  function buildContentIndex(sessions) {
    const items = [];
    const seen = new Set();
    for (const s of sessions || []) {
      for (const c of s.contributions || []) {
        const id = String(c.id || '');
        if (!id || seen.has(id) || !c.title) continue;
        seen.add(id);
        items.push({
          id, title: String(c.title), type: c.type || s.type || '', abstract: String(c.abstract || ''),
          keywords: Array.isArray(c.keywords) ? c.keywords : [],
          authors: (c.authors || []).map((a) => ({ name: a.name, org: a.org || '', personId: a.personId })),
          session: { title: s.title || '', room: s.room || '', date: s.date || '', start_time: s.start_time || '', end_time: s.end_time || '', stable_id: s.stable_id || '', id: s.id || '', instanceId: s._instanceId || '' },
        });
      }
    }
    const df = new Map();
    for (const it of items) {
      for (const w of new Set([...contentWords(it.title), ...contentWords(it.abstract)])) df.set(w, (df.get(w) || 0) + 1);
    }
    const n = items.length;
    const idf = (w) => Math.log((n + 1) / ((df.get(w) || 0) + 1)) + 1;
    for (const it of items) {
      it.titleWords = [...new Set(contentWords(it.title))].map((w) => ({ w, idf: idf(w) }));
      it.titleIdf = it.titleWords.reduce((sum, x) => sum + x.idf, 0) || 1;
      it.lastNames = [...new Set(it.authors.map((a) => lastName(a.name)).filter((w) => w.length >= 3))];
    }
    lastIndex = { items, idf, df, n };
    return lastIndex;
  }
  let lastIndex = null; // the page's index, so title phrases can prefer the most specific words

  /** Best similarity of `w` against the OCR word set (exact, else Jaro-Winkler ≥ 0.88 on words of similar length). */
  function bestSim(w, ocr) {
    if (ocr.set.has(w)) return 1;
    if (w.length < 4) return 0;
    let best = 0;
    for (let len = w.length - 2; len <= w.length + 2; len += 1) {
      for (const o of ocr.byLen.get(len) || []) {
        const s = jaroWinkler(w, o);
        if (s > best) best = s;
      }
    }
    return best >= 0.88 ? best : 0;
  }

  function ocrWordSet(text) {
    const list = contentWords(text);
    const set = new Set(list);
    const byLen = new Map();
    for (const w of set) { if (!byLen.has(w.length)) byLen.set(w.length, []); byLen.get(w.length).push(w); }
    return { set, byLen, list };
  }

  const MIN_SCORE = 0.42;
  const ALT_MIN = 0.2;
  /**
   * Top matches for the OCR text. score = 0.7·title recall (IDF-weighted share of title words found)
   * + 0.15·title precision (share of the OCR title-line words used by this title) + 0.15·author boost.
   * Nothing is offered unless the best item reaches MIN_SCORE; items need 2+ title words found.
   */
  function matchProgram(index, ocrText, { titleText = '', limit = 3 } = {}) {
    const ocr = ocrWordSet(ocrText);
    if (!ocr.set.size || !index || !index.items.length) return [];
    const titleSide = titleText ? ocrWordSet(titleText) : null;
    const out = [];
    for (const it of index.items) {
      let matched = 0; let hits = 0;
      const used = new Set();
      for (const { w, idf } of it.titleWords) {
        const s = bestSim(w, ocr);
        if (s) { matched += s * idf; hits += 1; used.add(w); }
      }
      if (hits < Math.min(2, it.titleWords.length)) continue;
      const recall = matched / it.titleIdf;
      let precision = 0;
      if (titleSide && titleSide.set.size) {
        let p = 0;
        for (const o of titleSide.set) { if (it.titleWords.some(({ w }) => w === o || (w.length >= 4 && jaroWinkler(w, o) >= 0.88))) p += 1; }
        precision = p / titleSide.set.size;
      }
      let authorHits = 0;
      for (const ln of it.lastNames) if (bestSim(ln, ocr) >= 0.92) authorHits += 1;
      const author = it.lastNames.length ? Math.min(1, authorHits / Math.min(2, it.lastNames.length)) : 0;
      const score = 0.7 * recall + 0.15 * (titleSide ? precision : recall) + 0.15 * author;
      if (score >= ALT_MIN) out.push({ item: it, score: Math.round(score * 1000) / 1000, recall, author });
    }
    out.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
    // Offer the top 3 only when the best one is a real match; runners-up just need ALT_MIN.
    return out.length && out[0].score >= MIN_SCORE ? out.slice(0, limit) : [];
  }

  /**
   * Tesseract lines → { title, authors, text }. Title = the tallest non-noise lines (≥ 70% of the tallest),
   * kept in reading order; authors = the next lines with 2+ capitalised name tokens.
   */
  function parseOcr(lines) {
    const clean = (lines || []).map((l) => ({ text: String(l.text || '').replace(/\s+/g, ' ').trim(), height: Number(l.height) || 0, y: Number(l.y) || 0 }))
      .filter((l) => (l.text.match(/[A-Za-z]/g) || []).length >= 3 && !/^\W*\d+\W*$/.test(l.text));
    const useful = clean.filter((l) => !VENUE.test(l.text));
    const text = clean.map((l) => l.text).join('\n');
    if (!useful.length) return { title: '', authors: [], text };
    const maxH = Math.max(...useful.map((l) => l.height));
    const firstTitle = useful.findIndex((l) => l.height >= maxH * 0.7);
    let end = firstTitle;
    while (end + 1 < useful.length && useful[end + 1].height >= maxH * 0.7) end += 1;
    const title = useful.slice(firstTitle, end + 1).map((l) => l.text).join(' ').replace(/-\s+(?=[a-z])/g, '').trim();
    const authors = [];
    for (const l of useful.slice(end + 1, end + 4)) {
      const names = l.text.split(/\s*(?:,|;|\band\b|·|\u2022|\d+)\s*/).map((t) => t.trim()).filter((t) => /^(\p{Lu}[\p{L}'.-]*\s+){1,3}\p{Lu}[\p{L}'.-]+$/u.test(t));
      if (names.length) authors.push(...names);
      else if (authors.length) break;
    }
    return { title, authors, text };
  }

  /**
   * Judge for PapersClawOcr.readSmart: parse + match each read (kept on res.poster), score = best match score;
   * a clear match (≥ doneAt) ends the ladder early.
   */
  function posterJudge(index, { limit = 3, doneAt = 0.6 } = {}) {
    return (res) => {
      const parsed = parseOcr(res.lines);
      const matches = matchProgram(index, res.text, { titleText: parsed.title, limit });
      res.poster = { parsed, matches };
      const top = matches.length ? matches[0].score : 0;
      return { score: top, done: top >= doneAt };
    };
  }

  /** Up to `limit` OCR words that are real program words, rarest first (used when there is no match). */
  function ocrKeywords(index, ocrText, limit = 5) {
    const raw = words(ocrText).filter((w) => w.length >= 4 && !STOP.has(w) && !/\d/.test(w));
    const seen = new Set();
    const out = [];
    for (const w of raw) {
      const c = canonWord(w);
      if (seen.has(c) || !index.df.has(c)) continue;
      seen.add(c);
      out.push({ w, idf: index.idf(c) });
    }
    return out.sort((a, b) => b.idf - a.idf).slice(0, limit).map((x) => x.w);
  }

  const COMMON_ACRONYMS = new Set('AI LLM VLM VR AR XR MR HCI UI UX GUI CAD EMS EEG EMG ECG IMU API GPU CPU LED LCD RGB USB BLE IOT ML NLP CNN RNN DIY HMD 3D 2D WIFI GPT CHATGPT YOUTUBE LIDAR AIGC MLLM UIST ACM'.split(' '));
  /** Short name: text before ":" (≤ 4 words), else a CamelCase/ALLCAPS token, else "". */
  function systemName(title) {
    const t = String(title || '').trim();
    const colon = t.indexOf(':');
    if (colon > 0) {
      const head = t.slice(0, colon).trim();
      const n = head.split(/\s+/).length;
      const named = /[a-z][A-Z]|[A-Z]{2}/.test(head);
      const phrase = /^(toward|towards|designing|understanding|exploring|rethinking|beyond|the|a|an|on|when|why|how|what|from|in|is|are|can|do|does)\b/i.test(head) || /^\w+ing\b/i.test(head);
      if (head.length <= 40 && !phrase && (n <= 2 || (named && n <= 4))) return head;
    }
    for (const m of t.matchAll(/\b([A-Z][a-z]+[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]{2,}[a-z]?)\b/g)) {
      if (!COMMON_ACRONYMS.has(m[1].toUpperCase().replace(/S$/, ''))) return m[1];
    }
    return '';
  }

  function shortTitle(title, max = 48) {
    const sys = systemName(title);
    if (sys) return sys;
    const t = String(title || '').trim();
    if (t.length <= max) return t;
    const cut = t.slice(0, max).replace(/\s+\S*$/, '');
    return `${cut}…`;
  }

  // ---- phrases from OCR text without a program match (#268) ----
  // Filler that must never become a topic ("your year project"), on top of STOP.
  const FILLER = new Set(('year years month months week weeks day days today date time times page pages vol volume issue issues '
    + 'number numbers pp fig figure figures table tables et al abstract introduction background conclusion conclusions '
    + 'discussion references reference acknowledgements acknowledgments keywords keyword author authors email contact '
    + 'poster posters paper papers slide slides session chapter section appendix etc received accepted revised published '
    + 'online available press ltd inc llc corp copyright rights reserved license licensed open access article research '
    + 'journal proceedings edition editor editors university institute department school college faculty lab laboratory '
    + 'thank thanks please scan code link website result results method methods study studies work works first second '
    + 'third last next new using use used based approach overview summary www http https doi').split(' '));
  const MONTH = /^(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i;
  // Publisher, footer and boilerplate lines (the "SEVIER" of an Elsevier footer, copyright, DOIs, URLs, affiliations).
  const BOILERPLATE = /\b(elsevier|sciencedirect|springer|wiley|ieee|acm|taylor\s*&?\s*francis|sage publications|mdpi|frontiers in|arxiv|copyright|all rights reserved|creative commons|cc[- ]by|doi|issn|isbn|journal of|proceedings|transactions on|vol\.|volume \d|received|accepted|available online|licen[cs]e[ds]?|published by|corresponding author)\b|©|\(c\)\s*\d{4}|https?:|www\.|@|\.(com|org|edu|net|io|ac\.[a-z]{2})\b/i;
  const AFFILIATION = /\b(universit(y|ies|é|ät|at|eit|à|ad|ade)|institute|institut|department|dept\.?|school of|college|faculty of|laborator(y|ies)|centre for|center for)\b/i;
  const PUBLISHER_NAMES = ['elsevier', 'sciencedirect', 'springer', 'wiley', 'routledge'];
  const isPublisherFragment = (w) => {
    const l = w.toLowerCase();
    return l.length >= 4 && PUBLISHER_NAMES.some((p) => p.includes(l) || jaroWinkler(p, l) >= 0.86);
  };
  const PAGE_NO = /^\W*(page\s*)?\d+(\s*(of|\/)\s*\d+)?\W*$/i;
  const ACRONYM_OK = (w) => COMMON_ACRONYMS.has(w.toUpperCase().replace(/S$/, ''));
  /** Looks like a word: has a vowel, no run of 5+ consonants, no digits (3D / 2D aside), letters and inner - ' only. */
  const wordLike = (w) => (/^[3-4]d$/i.test(w) || (/^[\p{L}][\p{L}'’-]*[\p{L}]$/u.test(w) && /[aeiouyäöüéèáàíóú]/i.test(w) && !/[bcdfghjklmnpqrstvwxz]{5,}/i.test(w)));
  const known = (index, w) => Boolean(index && index.df && words(w).every((p) => index.df.has(canonWord(p))));
  const LEAD_VERB = /^(\p{L}+ing|toward|towards|enabling|supporting|beyond|rethinking)$/iu;
  /** Lower case, but acronyms ("AI", "VR") and CamelCase names ("ChatGPT") keep their case, also inside "Human–AI". */
  const tokenCase = (w) => w.split(/([-–])/).map((p) => ((/^[A-Z0-9]{2,}s?$/.test(p) && ACRONYM_OK(p)) || /[a-z][A-Z]/.test(p) ? p : p.toLowerCase())).join('');
  const TRAILING_ADJ = /(ive|able|ible|ous|ful)$/i;

  /** Tesseract lines → lines kept for phrases (no boilerplate / page numbers / unreadable lines), with words. */
  function readableLines(lines) {
    return (lines || []).map((l) => ({
      text: String(l.text || '').replace(/\s+/g, ' ').trim(), height: Number(l.height) || 0, y: Number(l.y) || 0,
      confidence: Number(l.confidence) || 0, words: Array.isArray(l.words) ? l.words : null,
    })).filter((l) => (l.text.match(/\p{L}/gu) || []).length >= 3 && !PAGE_NO.test(l.text) && !BOILERPLATE.test(l.text) && !AFFILIATION.test(l.text)
      && !(l.confidence && l.confidence < 45)
      && !l.text.split(/\s+/).some((w) => /^[A-Z]{4,}$/.test(w.replace(/[^A-Za-z]/g, '')) && isPublisherFragment(w.replace(/[^A-Za-z]/g, ''))));
  }

  /**
   * A big title wraps over 2-3 lines ("Building deliberation" / "capacity through structured" / "disagreement"):
   * consecutive large lines of the same size are joined, so phrases and the title span the line breaks.
   * Small (body) lines stay separate: posters have columns, and their lines interleave by y.
   */
  function mergeTitleLines(lines) {
    if (!lines.length) return lines;
    const maxH = Math.max(...lines.map((l) => l.height), 1);
    const out = [];
    for (const l of [...lines].sort((a, b) => a.y - b.y)) {
      const prev = out[out.length - 1];
      const big = l.height >= maxH * 0.5;
      if (prev && big && prev.big && prev.parts < 3 && Math.abs(l.height - prev.height) <= 0.2 * Math.max(l.height, prev.height)
        && l.y - prev.lastY <= 2.2 * Math.max(l.height, prev.height) && !/[.!?:]$/.test(prev.text)) {
        const joined = `${prev.text.replace(/-$/, '')}${/-$/.test(prev.text) ? '' : ' '}${l.text}`;
        const words = prev.words || l.words ? [...(prev.words || []), ...(l.words || [])] : null;
        out[out.length - 1] = { ...prev, text: joined, lastY: l.y, parts: prev.parts + 1, words,
          height: (prev.height * prev.parts + l.height) / (prev.parts + 1), confidence: (prev.confidence * prev.parts + l.confidence) / (prev.parts + 1) };
      } else out.push({ ...l, lastY: l.y, parts: 1, big });
    }
    return out;
  }

  /** Word tokens of a line with their confidence; a token ending in , . ; : ! ? closes a phrase. */
  function lineTokens(line) {
    const conf = new Map();
    for (const w of line.words || []) conf.set(String(w.text || '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), Number(w.confidence) || 0);
    return line.text.split(/\s+/).map((raw) => {
      const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      return { w, raw, stop: /[,.;:!?)\]]$/.test(raw) || /^[(\[]/.test(raw), conf: conf.has(w) ? conf.get(w) : line.confidence };
    });
  }

  /** Is this token usable inside a topic phrase? (Not filler, not a date or number, not an unsure ALL-CAPS fragment.) */
  function goodToken(t, index, line) {
    const w = t.w;
    if (!w || STOP.has(w.toLowerCase()) || FILLER.has(w.toLowerCase()) || MONTH.test(w)) return false;
    if (/\d/.test(w) && !/^[23]d$/i.test(w)) return false;
    if (/^[A-Z]{2,}s?$/.test(w) && ACRONYM_OK(w)) return true;
    if (w.length < 3 || !wordLike(w)) return false;
    if (/^[A-Z][A-Z'’-]+$/.test(w)) {
      // ALL CAPS: only when read confidently in a line of several words (a caps title), never a lone fragment.
      const many = line.text.split(/\s+/).length >= 2;
      if (!many || (t.conf || line.confidence) < 80 || isPublisherFragment(w)) return false;
    }
    if (isPublisherFragment(w) && !known(index, w)) return false;
    return true;
  }

  /**
   * What an unmatched poster / slide photo is about, from the Tesseract lines (#268):
   * { title, titleConfident, phrases }. Phrases are 1–4 word runs of good tokens, scored by line size (taller =
   * likelier title), position (higher = likelier title), OCR confidence and whether the words occur in the UIST
   * program; multi-word noun phrases ("deliberation capacity") beat single words. Boilerplate lines (publisher,
   * copyright, DOI, URLs, affiliations, page numbers) and filler ("year", dates, numbers) never count.
   */
  function posterReading(lines, index, { limit = 4 } = {}) {
    const kept = mergeTitleLines(readableLines(lines));
    if (!kept.length) return { title: '', titleConfident: false, phrases: [] };
    const maxH = Math.max(...kept.map((l) => l.height), 1);
    const ys = kept.map((l) => l.y);
    const minY = Math.min(...ys); const spanY = Math.max(...ys) - minY || 1;
    const maxIdf = index && index.n ? Math.log(index.n + 1) + 1 : 1;
    const cand = new Map();
    const lineInfo = kept.map((line) => {
      const toks = lineTokens(line);
      const good = toks.map((t) => goodToken(t, index, line));
      const confF = line.confidence ? Math.max(0.2, Math.min(1, (line.confidence - 40) / 45)) : 0.6;
      const weight = (line.height / maxH) ** 1.5 * confF * (1 - 0.3 * ((line.y - minY) / spanY));
      return { line, toks, good, weight, nGood: good.filter(Boolean).length };
    });
    for (const { line, toks, good, weight } of lineInfo) {
      // Runs of good tokens; split at punctuation and at bad tokens.
      const runs = [];
      let run = [];
      toks.forEach((t, i) => {
        if (good[i]) run.push(t);
        else if (run.length) { runs.push(run); run = []; }
        if (good[i] && t.stop && run.length) { runs.push(run); run = []; }
      });
      if (run.length) runs.push(run);
      for (let r of runs) {
        if (r.length >= 3 && LEAD_VERB.test(r[0].w)) r = r.slice(1); // "Building deliberation capacity"
        const windows = r.length <= 4 ? [r] : [];
        if (r.length > 4) for (let n = 3; n >= 2; n -= 1) for (let i = 0; i + n <= r.length; i += 1) windows.push(r.slice(i, i + n));
        for (const r1 of r) windows.push([r1]);
        for (const win of windows) {
          const n = win.length;
          if (n === 1 && (win[0].w.length < 5 && !ACRONYM_OK(win[0].w))) continue;
          if (n === 1 && ACRONYM_OK(win[0].w)) continue; // "VR" alone is not a topic
          const quality = win.map((t) => (known(index, t.w) ? 1 : (t.conf >= 80 ? 0.75 : t.conf >= 60 ? 0.4 : 0.2)));
          const share = quality.reduce((a, b) => a + b, 0) / n;
          const idfs = win.map((t) => words(t.w).map((p) => (index && index.df && index.df.has(canonWord(p)) ? index.idf(canonWord(p)) : maxIdf * 0.6))).flat();
          const rare = idfs.length ? idfs.reduce((a, b) => a + b, 0) / idfs.length / maxIdf : 0.5;
          const lenF = n === 1 ? 0.45 : n === 2 ? 1 : n === 3 ? 0.95 : 0.8;
          const score = weight * lenF * (0.3 + 0.7 * share) * (0.6 + 0.4 * rare);
          const text = win.map((t) => tokenCase(t.w)).join(' ');
          const key = foldName(text);
          if (n === 1 && (share < 1 || line.height < maxH * 0.5)) continue; // a lone word must be a real, title-sized word
          if (n > 1 && share < 0.5) continue;
          const prev = cand.get(key);
          if (!prev || prev.score < score) cand.set(key, { text, score, n });
        }
      }
    }
    const MIN_PHRASE = 0.12;
    const ranked = [...cand.values()].filter((c) => c.score >= MIN_PHRASE && c.text.length <= 40 && !SENSITIVE.test(c.text))
      .sort((a, b) => b.score - a.score || b.n - a.n || a.text.localeCompare(b.text));
    const phrases = [];
    for (const c of ranked) {
      const k = ` ${foldName(c.text)} `;
      // No word repeated across picks ("deliberation capacity" and then "deliberation").
      if (phrases.some((p) => { const pk = ` ${foldName(p)} `; return pk.includes(k) || k.includes(pk) || foldName(p).split(' ').some((w) => k.includes(` ${w} `)); })) continue;
      phrases.push(c.text);
      if (phrases.length >= limit) break;
    }
    // Title: the tallest confident line with 2+ good words, plus the lines of similar size right next to it.
    const titled = lineInfo.filter((x) => x.nGood >= 2 && (x.line.text.match(/\p{L}/gu) || []).length >= 8 && (!x.line.confidence || x.line.confidence >= 60));
    let title = ''; let titleConfident = false;
    if (titled.length) {
      const seed = titled.reduce((m, x) => (x.line.height > m.line.height ? x : m));
      const block = titled.filter((x) => x.line.height >= seed.line.height * 0.8).sort((a, b) => a.line.y - b.line.y);
      const at = block.indexOf(seed);
      const pickedLines = [seed];
      for (let i = at - 1; i >= 0 && seed.line.parts === 1 && pickedLines.length < 3 && pickedLines[0].line.y - block[i].line.y <= seed.line.height * 2.2; i -= 1) pickedLines.unshift(block[i]);
      for (let i = at + 1; i < block.length && seed.line.parts === 1 && pickedLines.length < 3 && block[i].line.y - pickedLines[pickedLines.length - 1].line.y <= seed.line.height * 2.2; i += 1) pickedLines.push(block[i]);
      title = pickedLines.map((x) => x.line.text).join(' ').replace(/-\s+(?=[a-z])/g, '').replace(/[\s,;:.-]+$/, '').trim();
      if (/^[^a-z]+$/.test(title) && title.length > 12) title = title.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, s, c) => s + c.toUpperCase());
      const confs = pickedLines.map((x) => x.line.confidence).filter(Boolean);
      const meanConf = confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0;
      titleConfident = meanConf >= 70 && seed.line.height >= maxH * 0.6 && pickedLines.reduce((n, x) => n + x.nGood, 0) >= 2;
    }
    if (title.length > 90) title = `${title.slice(0, 90).replace(/\s+\S*$/, '')}…`;
    return { title, titleConfident, phrases };
  }

  /** Stored keywords cleaned for display and questions (old chats kept "year" and other filler). */
  function cleanKeywords(list) {
    return (list || []).map((k) => String(k || '').trim()).filter((k) => {
      if (!k || k.length > 40 || SENSITIVE.test(k)) return false;
      const ws = k.split(/\s+/);
      if (ws.length === 1 && (k.length < 4 || FILLER.has(k.toLowerCase()) || STOP.has(k.toLowerCase()) || MONTH.test(k) || /\d/.test(k) || isPublisherFragment(k))) return false;
      return ws.some((w) => !FILLER.has(w.toLowerCase()) && !STOP.has(w.toLowerCase()) && !/\d/.test(w));
    });
  }

  /**
   * A short topic from a title: the first 2–4 word run without stop words, skipping a leading verb
   * ("Predicting Tool Extension in VR…" → "tool extension"; "Art2Song: Enhancing Visual Art Appreciation…" →
   * "visual art appreciation"). Lower case, acronyms kept. '' when nothing fits.
   */
  function titlePhrase(title, index = null) {
    const t = String(title || '').trim();
    const sys = systemName(t);
    const colon = t.indexOf(':');
    const parts = colon > 0 ? [t.slice(0, colon), t.slice(colon + 1)] : [t];
    const order = sys && colon > 0 && t.slice(0, colon).trim() === sys ? [parts[1]] : parts;
    const rarity = (r) => (index && index.df ? r.reduce((sum, w) => sum + words(w).reduce((a, p) => a + (index.df.has(canonWord(p)) ? index.idf(canonWord(p)) : 1), 0), 0) / r.length : 0);
    for (const part of order) {
      const toks = part.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
      const runs = [];
      let run = [];
      for (const w of toks) {
        const bad = STOP.has(w.toLowerCase()) || FILLER.has(w.toLowerCase()) || w === sys || (/\d/.test(w) && !/^[23]D$/i.test(w));
        if (bad) { if (run.length) runs.push(run); run = []; } else run.push(w);
      }
      if (run.length) runs.push(run);
      const usable = runs.map((r0) => {
        let r = r0;
        if (r.length >= 3 && LEAD_VERB.test(r[0])) r = r.slice(1);
        if (r.length >= 3 && TRAILING_ADJ.test(r[r.length - 1])) r = r.slice(0, -1);
        if (r.length > 4) r = r.slice(-3);
        return r;
      }).filter((r) => r.length >= 2);
      if (!usable.length) continue;
      // The most specific run (rarest words in the program) when the index is known, else the first.
      const best = index ? usable.reduce((m, r) => (rarity(r) > rarity(m) + 0.05 ? r : m)) : usable[0];
      return best.map(tokenCase).join(' ');
    }
    return '';
  }

  /** "Mon Nov 2" style sort key (minutes since the first day) for a session's date + start time. */
  function sessionTimeKey(session) {
    const d = Date.parse(`${(session && session.date) || ''} 2026 ${(session && session.start_time) || ''}`.trim());
    return Number.isFinite(d) ? d : Number.MAX_SAFE_INTEGER;
  }

  /**
   * A person's own UIST 2026 contributions (papers, posters, demos…), soonest first. Same rule as the app's
   * person links (cscw26.js resolvePersonId): the program person id when known, else a unique exact name
   * (diacritic-insensitive); several program people with that name are told apart by affiliation, else none.
   */
  // Words every other affiliation has; "University of Toronto" must not match "Stanford University".
  const ORG_GENERIC = new Set('university universite universidad universitat universita institute institut college school department dept faculty technology technical science sciences national research center centre laboratory labs group state polytechnic academy inc corp company'.split(' '));
  function personWork(index, { name = '', personId = '', org = '' } = {}) {
    if (!index || !index.items) return [];
    if (personId) {
      // A program id finds their items; an id from elsewhere that names no item falls back to the name.
      const byId = workMatches(index, { personId, name: '', org });
      return byId.length || !name ? byId : workMatches(index, { name, org });
    }
    return workMatches(index, { name, org });
  }
  function workMatches(index, { name = '', personId = '', org = '' }) {
    const key = foldName(name);
    const pid = personId != null && personId !== '' ? String(personId) : '';
    if (!key && !pid) return [];
    let hits = [];
    for (const it of index.items) {
      const a = it.authors.find((x) => (pid && x.personId != null && String(x.personId) === pid) || (!pid && key && foldName(x.name) === key));
      if (a) hits.push({ it, a });
    }
    if (!pid) {
      const ids = new Set(hits.map((h) => (h.a.personId != null ? String(h.a.personId) : '')).filter(Boolean));
      if (ids.size > 1) {
        const o = foldName(org);
        const distinct = (w) => w.length >= 4 && !ORG_GENERIC.has(w);
        const near = (ao) => { const f = foldName(ao); return Boolean(o && f && (f.includes(o) || o.includes(f) || o.split(' ').filter(distinct).some((w) => f.split(' ').includes(w)))); };
        const pick = new Set(hits.filter((h) => near(h.a.org)).map((h) => String(h.a.personId)));
        if (pick.size !== 1) return [];
        const only = [...pick][0];
        hits = hits.filter((h) => String(h.a.personId) === only);
      }
    }
    return hits.sort((x, y) => sessionTimeKey(x.it.session) - sessionTimeKey(y.it.session) || x.it.title.localeCompare(y.it.title))
      .map((h) => ({ ...h.it, personId: h.a.personId != null ? String(h.a.personId) : '' }));
  }

  // ---- questions (templates; no LLM) ----
  const TYPES = ['method', 'evaluation', 'limitation', 'future', 'application'];
  const TYPE_LABELS = { method: 'Method', evaluation: 'Evaluation', limitation: 'Limitation', future: 'Future work', application: 'Application' };
  const BANK = {
    method: [
      ['How did you build {system}?', 'What was the first prototype of {system} like?', 'Which part of {system} took longest to get right?'],
      ['Why did you design {system} this way and not another?', 'How did the {keyword} side shape the design of {system}?', 'What did you try for {system} that didn\'t work?'],
      ['What design choice in {system} would you undo today?', 'Is the {keyword} part essential to {system}, or would something simpler do?', 'Which part of {system} is held together with duct tape?'],
    ],
    evaluation: [
      ['Who did you test {system} with?', 'How did people react the first time they tried {system}?', 'What was the most fun moment testing {system}?'],
      ['What did you measure on the {keyword} side, and how?', 'What did you compare {system} against?', 'What was the most surprising result from studying {system}?'],
      ['Which result surprised you, and would it hold with other users?', 'How sure are you the effect of {system} isn\'t just novelty?', 'Which result would a skeptical reviewer push back on?'],
    ],
    limitation: [
      ['Where does {system} work best today?', 'What setup does {system} need to work well?', 'What kind of user is {system} best for right now?'],
      ['What did you have to leave out of {system}?', 'Where does {system} still struggle?', 'What would break first if {system} left the lab?'],
      ['What\'s the weakest assumption in the {keyword} part?', 'When would you tell someone not to use {system}?', 'Which limitation of {system} does the paper underplay?'],
    ],
    future: [
      ['What\'s next for {system}?', 'What would you add to {system} with one more month?', 'What are you most excited to try with {system} next?'],
      ['What would you need to scale {system}?', 'What\'s the next {keyword} study you\'d run?', 'Which follow-up to {system} would you love someone else to do?'],
      ['If {system} worked perfectly, what new problem appears?', 'Will the {keyword} topic still matter in five years?', 'What would make {system} obsolete?'],
    ],
    application: [
      ['Who would use {system} first?', 'Can you show me how {system} works?', 'Where could {system} be used outside the lab?'],
      ['Could {system} work in another domain, like education or health?', 'What would it take to put {system} in people\'s hands?', 'Which real-world setting fits {system} best?'],
      ['Where would {system} fail for real users?', 'Who could be harmed if {system} were deployed widely?', 'Would anyone pay for {system}, and who?'],
    ],
  };
  // Keywords that should not be dropped into a casual question (#259 sensitivity rule, kept small here).
  const SENSITIVE = /\b(suicid\w*|self[- ]harm|sexual\w*|abuse\w*|assault\w*|trauma\w*|death|dying|disabilit\w*|religio\w*|ethnic\w*|race|racial\w*|gender\w*|weapon\w*)\b/i;

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** The most repeated two-word phrase in the abstract (≥ 2 times, no stop words), else ''. */
  function abstractKeyword(abstract, title = '') {
    const list = strip(abstract).toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
    const sys = systemName(title).toLowerCase();
    const counts = new Map();
    for (let i = 0; i + 1 < list.length; i += 1) {
      const a = list[i]; const b = list[i + 1];
      if (STOP.has(a) || STOP.has(b) || a.length < 3 || b.length < 3 || a === sys || b === sys || /\d/.test(a + b)) continue;
      const k = `${a} ${b}`;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    let best = ''; let n = 1;
    for (const [k, c] of counts) if (c > n) { best = k; n = c; }
    return best;
  }

  /**
   * {system} and {keyword} for a matched paper (or OCR phrases without a match). Without a system name the
   * project is named by its topic: "your project on deliberation capacity" (never "your year project").
   */
  function questionSlots(paper, extraKeywords = []) {
    const sys = paper ? systemName(paper.title) : '';
    const kws = cleanKeywords([...((paper && paper.keywords) || []), ...extraKeywords]);
    let keyword = kws[0] || (paper ? (titlePhrase(paper.title, lastIndex) || abstractKeyword(paper.abstract, paper.title)) : '');
    if (keyword && !/[A-Z]{2}/.test(keyword)) keyword = keyword.toLowerCase();
    // Templates use the keyword as a modifier ("the {keyword} side", "the next {keyword} study"), which reads
    // right for singular, plural and mass nouns alike; a leading article would double up.
    keyword = keyword.replace(/^(the|a|an)\s+/i, '');
    return { system: sys || (keyword ? `your project on ${keyword}` : 'your project'), keyword };
  }

  // No match and no usable phrase: well-formed questions about "this poster", no blanks (#268).
  const GENERAL = [
    [['application', 'What do you hope people take away from this poster?'], ['method', 'How did this project get started?'], ['future', 'What are you most excited to try next?'],
      ['evaluation', 'Who have you shown this to so far, and how did they react?'], ['application', 'Who do you picture using this first?'], ['method', 'What part of this work are you proudest of?']],
    [['method', 'What was the hardest part of this project to get right?'], ['evaluation', 'What surprised you most in your results?'], ['method', 'What did you try that didn\'t work?'],
      ['limitation', 'What would break first outside the lab?'], ['future', 'What would you do next with one more month?'], ['application', 'Which real-world setting fits this work best?']],
    [['limitation', 'What\'s the weakest assumption in this work?'], ['evaluation', 'Which result would a skeptical reviewer push back on?'], ['future', 'What would make this work obsolete in five years?'],
      ['application', 'Where would this approach fail for real users?'], ['limitation', 'Which limitation does the poster underplay?'], ['method', 'If you started over, what would you do differently?']],
  ];
  /** 3 general poster questions for (chatId, level, round), different from the previous round when possible. */
  function generalQuestions({ level = 1, chatId = '', round = 0 } = {}) {
    const lvl = Math.max(0, Math.min(2, Number(level) || 0));
    const bank = GENERAL[lvl];
    const pickRound = (r) => {
      const rand = rng(hashString(`g|${chatId}|${lvl}|${r}`));
      const idx = bank.map((_, i) => i);
      for (let i = idx.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      return idx;
    };
    const prev = new Set(round > 0 ? pickRound(round - 1).slice(0, 3) : []);
    const order = pickRound(round);
    const picks = [...order.filter((i) => !prev.has(i)), ...order.filter((i) => prev.has(i))].slice(0, 3);
    return picks.map((i) => ({ type: bank[i][0], label: TYPE_LABELS[bank[i][0]], text: bank[i][1] }));
  }

  /**
   * 3 questions of 3 different types for (chatId, level, round). Demos/posters favour Method + Application,
   * papers favour Evaluation + Limitation. No template repeats from the previous round when avoidable.
   */
  function generateQuestions({ paper = null, keywords = [], level = 1, chatId = '', round = 0 } = {}) {
    const lvl = Math.max(0, Math.min(2, Number(level) || 0));
    const slots = questionSlots(paper, keywords);
    if (!paper && !slots.keyword) return generalQuestions({ level: lvl, chatId, round });
    const kind = String((paper && paper.type) || '');
    const favour = /demo|poster|student innovation/i.test(kind) ? ['method', 'application'] : (paper ? ['evaluation', 'limitation'] : ['application', 'future']);
    const pickRound = (r) => {
      const rand = rng(hashString(`${chatId}|${lvl}|${r}`));
      const pool = TYPES.map((t) => ({ t, w: favour.includes(t) ? 3 : 1 }));
      const types = [];
      while (types.length < 3) {
        const total = pool.reduce((s, x) => s + x.w, 0);
        let x = rand() * total;
        const i = pool.findIndex((p) => (x -= p.w) < 0);
        types.push(pool.splice(i < 0 ? pool.length - 1 : i, 1)[0].t);
      }
      return types.map((t) => ({ type: t, idx: Math.floor(rand() * BANK[t][lvl].length) }));
    };
    const prev = round > 0 ? pickRound(round - 1) : [];
    const picks = pickRound(round).map((p) => {
      const clash = prev.find((q) => q.type === p.type && q.idx === p.idx);
      return clash ? { ...p, idx: (p.idx + 1) % BANK[p.type][lvl].length } : p;
    });
    const fill = (tpl) => tpl.replace(/\{system\}/g, slots.system).replace(/\{keyword\}/g, slots.keyword);
    return picks.map(({ type, idx }) => {
      const list = BANK[type][lvl];
      let text = '';
      for (let k = 0; k < list.length; k += 1) {
        const cand = fill(list[(idx + k) % list.length]);
        if (!slots.keyword && /\{keyword\}/.test(list[(idx + k) % list.length])) continue;
        if (slots.keyword && slots.system.includes(slots.keyword) && /\{keyword\}/.test(list[(idx + k) % list.length])) continue; // no "the X part of your X project"
        const mentions = cand.includes(slots.system) || (slots.keyword && cand.includes(slots.keyword));
        if (cand.length <= 160 && cand.endsWith('?') && !SENSITIVE.test(cand) && mentions) { text = cand; break; }
      }
      return { type, label: TYPE_LABELS[type], text: text || fill(BANK[type][lvl].find((x) => !/\{keyword\}/.test(x)) || BANK[type][0][0]) };
    });
  }

  /**
   * Questions for a person chat (#268): with UIST work, two template questions about one of their items (↻ moves
   * to the next item) plus one of the general person questions; without, the general person questions.
   */
  function personQuestions({ work = [], level = 1, chatId = '', round = 0, general = [] } = {}) {
    const lvl = Math.max(0, Math.min(2, Number(level) || 0));
    const g = general[lvl] || [];
    if (!work.length) return g.map((text) => ({ type: 'general', label: 'General', text }));
    // Their papers, posters and demos first (a workshop or panel they organize is the last pick).
    const rank = (t) => { const i = ['paper', 'poster', 'demo'].indexOf(String(t || '').toLowerCase()); return i < 0 ? 3 : i; };
    const ordered = work.map((w, i) => ({ w, i })).sort((a, b) => rank(a.w.type) - rank(b.w.type) || a.i - b.i).map((x) => x.w);
    const paper = ordered[round % ordered.length];
    const two = generateQuestions({ paper, level: lvl, chatId: `${chatId}|${paper.id || ''}`, round: Math.floor(round / work.length) }).slice(0, 2);
    const one = g.length ? [{ type: 'general', label: 'General', text: g[round % g.length] }] : [];
    return [...two, ...one];
  }

  // ---- chat list ----
  const nameKey = (name) => String(name || '').trim().toLowerCase();
  const personChatId = (name) => `p-${nameKey(name).replace(/[^a-z0-9]+/g, '-')}`;
  const newChatId = (now = Date.now(), rand = Math.random) => `c-${now.toString(36)}-${Math.floor(rand() * 1e6).toString(36)}`;
  /** Newest created first (ties: newest updated, then id). */
  function sortChats(chats) {
    return [...(chats || [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || (b.updatedAt || 0) - (a.updatedAt || 0) || String(a.id).localeCompare(String(b.id)));
  }
  const firstLine = (notes) => String(notes || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';

  /** Mockup chats from localStorage (`<slug>-coffee-chat:<name>`) → person chats. Keeps the stored order stable. */
  function migrateLegacy(entries, slug = 'uist26', now = Date.now()) {
    const prefix = `${slug}-coffee-chat:`;
    const out = [];
    (entries || []).forEach(([key, raw], i) => {
      if (!String(key).startsWith(prefix)) return;
      let c = null;
      try { c = JSON.parse(raw); } catch (_) { return; }
      if (!c || !c.name) return;
      const created = Number(c.createdAt) || now - i;
      out.push({
        ...c, id: personChatId(c.name), kind: 'person', title: String(c.name).trim(),
        createdAt: created, updatedAt: Number(c.updatedAt) || created, legacyKey: key,
      });
    });
    return out;
  }

  /** IndexedDB store (`uist26-coffee`/`chats`), with an in-memory fallback (private mode, old browsers, Node). */
  function createChatStore(idb, dbName = 'uist26-coffee') {
    const mem = new Map();
    let dbp = null;
    const open = () => {
      if (!idb) return Promise.resolve(null);
      if (!dbp) {
        dbp = new Promise((resolve) => {
          let req;
          try { req = idb.open(dbName, 1); } catch (_) { resolve(null); return; }
          req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', { keyPath: 'id' }); };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        });
      }
      return dbp;
    };
    const tx = async (mode, fn) => {
      const db = await open();
      if (!db) return fn(null);
      return new Promise((resolve, reject) => {
        const t = db.transaction('chats', mode);
        const store = t.objectStore('chats');
        let result;
        Promise.resolve(fn(store)).then((r) => { result = r; });
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    };
    return {
      async all() {
        const db = await open();
        if (!db) return sortChats([...mem.values()]);
        return new Promise((resolve) => {
          const req = db.transaction('chats', 'readonly').objectStore('chats').getAll();
          req.onsuccess = () => resolve(sortChats(req.result || []));
          req.onerror = () => resolve(sortChats([...mem.values()]));
        });
      },
      put(chat) { mem.set(chat.id, chat); return tx('readwrite', (s) => { if (s) s.put(JSON.parse(JSON.stringify(chat))); }).catch(() => {}); },
      delete(id) { mem.delete(id); return tx('readwrite', (s) => { if (s) s.delete(id); }).catch(() => {}); },
    };
  }

  return {
    STOP, MIN_SCORE, ALT_MIN, TYPES, BANK, SENSITIVE, words, canonWord, canonWords, jaroWinkler, buildContentIndex, matchProgram, parseOcr, posterJudge,
    ocrKeywords, systemName, shortTitle, abstractKeyword, questionSlots, generateQuestions, sortChats, firstLine, migrateLegacy,
    personChatId, newChatId, nameKey, createChatStore, foldName, foldChar,
    FILLER, GENERAL, posterReading, readableLines, cleanKeywords, titlePhrase, personWork, personQuestions, generalQuestions, sessionTimeKey, isPublisherFragment,
  };
});
