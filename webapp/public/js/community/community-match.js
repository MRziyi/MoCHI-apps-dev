/**
 * CHI Community (speed dating) matching engine.
 * Algorithm, theme colours, stop list, and name merging are copied from
 * papersclaw-fun/asta-theorizer-dashboard speed-dating.html at commit deba07a
 * (demo/museum-walkthrough). See public/vendor/community/README.md.
 */

import { nameKey, resolveAuthors, normalizeAffiliation, topOrgs } from "./author-identity.js";

  const THEME_COLORS = {
    "AI Agency, Learning & Decision Making": "#e0574e",
    "Relational, Affective & Companion AI": "#c2697d",
    "Trust, Safety, Dark Patterns & Governance": "#856ca6",
    "Creativity, Design & Co-Creation": "#d4a952",
    "Accessibility, Health & Wellbeing": "#0d9488",
    "XR, Haptics, Fabrication & Embodied": "#0284c7",
    "Visualization, Sensemaking & Multi-Agent": "#4f81b8",
    "Social, Community & Foundations": "#589678",
  };
  const themeColor = (t) => THEME_COLORS[t] || "#a39c94";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => n.toLocaleString("en-US");


export { THEME_COLORS, themeColor, esc, fmt };

export { nameKey, resolveAuthors, normalizeAffiliation };


/** Join shared topics as inline prose: "3d printing, clay and ceramic". */
export function formatTopicPhrase(topics, { wrap = (t) => t } = {}) {
  const list = (Array.isArray(topics) && topics.length) ? topics : ['related work'];
  if (list.length === 1) return wrap(list[0]);
  return list.slice(0, -1).map(wrap).join(', ') + ' and ' + wrap(list[list.length - 1]);
}

export function topicPhraseHtml(topics, escFn) {
  const esc = typeof escFn === 'function' ? escFn : (t) => t;
  return formatTopicPhrase(topics, { wrap: (t) => `<strong>${esc(t)}</strong>` });
}


/**
 * Categorical styles for shared-topic chips and connector lines in the match
 * diagram. Each topic gets a colour, a dash pattern, and a 1-based index so
 * the mapping does not rely on colour alone. Colours are also set as CSS
 * variables (--cm-topic-0 …) and remapped per theme; these hex values are
 * the source of truth and are checked for WCAG 2.2 AA non-text contrast
 * (3:1) against the Community background in every theme.
 */
export const TOPIC_STYLE_COUNT = 8;
export const TOPIC_DASH = [
  '',
  '6 4',
  '2 3.5',
  '9 3 2.5 3',
  '12 4',
  '2 2.5 2 2.5 8 2.5',
  '5 3 2 3',
  '3 2 3 2 3 6',
];
export const TOPIC_PALETTE = {
  light: ['#005ea8', '#b03e00', '#0a6e65', '#6b2fa0', '#7a5800', '#9b135c', '#1a6b28', '#2f3d9e'],
  dark: ['#7ecfff', '#ffb070', '#7fe0d3', '#d4a4ff', '#ffd35a', '#ffa0c8', '#8eec9a', '#9db4ff'],
};
TOPIC_PALETTE['light-hc'] = TOPIC_PALETTE.light;
TOPIC_PALETTE['dark-hc'] = TOPIC_PALETTE.dark;
export const TOPIC_CONTRAST_BG = {
  light: '#fdf8f4',
  dark: '#001830',
  'light-hc': '#ffffff',
  'dark-hc': '#000000',
};
export function topicStyleIndex(i) {
  return ((Number(i) % TOPIC_STYLE_COUNT) + TOPIC_STYLE_COUNT) % TOPIC_STYLE_COUNT;
}
export function topicDash(i) {
  return TOPIC_DASH[topicStyleIndex(i)];
}


/**
 * Build the people lists and TF-IDF index from CHI26_STUDIO_DATA.
 * hideCoauthors() is read when matching, so the checkbox can change later.
 */

/** Author standing in the CHI 2023–2026 full-paper corpus. */
export function personKind(r) {
  if (r?.years?.size === 4) return "regular";
  if (r?.years?.size === 1 && r.years.has(2026)) return "first-timer";
  return "returning";
}

export const PERSON_KIND_LABEL = {
  regular: "Regular",
  returning: "Returning",
  "first-timer": "First-timer",
};

export function matchesAuthorQuery(r, q, papers) {
  const needle = String(q || "").trim().toLowerCase();
  if (!needle) return true;
  if (r.name.toLowerCase().includes(needle) || r.key.includes(needle)) return true;
  if (r.docs.some((i) => String(papers[i]?.title || "").toLowerCase().includes(needle))) return true;
  // "yu zhang oxford": every word is in the name or the likely affiliations.
  const words = needle.split(/\s+/);
  if (words.length > 1 && r.affils?.length) {
    const hay = (r.name + " " + r.affils.join(" ")).toLowerCase();
    return words.every((w) => hay.includes(w));
  }
  return false;
}

/** Ranked name/title matches across any author list (regulars, newcomers, or everyone). */
export function searchAuthors(people, q, papers, { prefer = "regular" } = {}) {
  const needle = String(q || "").trim().toLowerCase();
  const list = Array.isArray(people) ? people : [...people.values()];
  if (!needle) return list.slice();
  const rows = list.filter((r) => matchesAuthorQuery(r, needle, papers));
  const order = prefer === "first-timer"
    ? { "first-timer": 0, returning: 1, regular: 2 }
    : { regular: 0, returning: 1, "first-timer": 2 };
  const rankKind = (k) => (order[k] ?? 3);
  rows.sort((a, b) => {
    const an = a.name.toLowerCase();
    const bn = b.name.toLowerCase();
    const as = an.startsWith(needle) || a.key.startsWith(needle) ? 0 : 1;
    const bs = bn.startsWith(needle) || b.key.startsWith(needle) ? 0 : 1;
    return as - bs || rankKind(a.kind) - rankKind(b.kind) || an.localeCompare(bn);
  });
  return rows;
}

export function buildEngine(D, { hideCoauthors = () => true } = {}) {
  const P = D.papers;
  const N = P.length;

  // People are split by name AND affiliation/co-author evidence (author-identity.js),
  // so two different people who share a name are not counted as one.
  const identity = resolveAuthors(P);
  const people = new Map(); // person key -> person
  P.forEach((p, idx) => {
    p.authors.forEach((raw, pos) => {
      const k = identity.personAt[idx][pos];
      let r = people.get(k);
      if (!r) {
        const meta = identity.persons.get(k);
        r = { key: k, nameKey: meta.nameKey, siblings: meta.siblings, variants: new Map(), docs: [], years: new Set(), firstIn2026: false, coauthors: new Set() };
        people.set(k, r);
      }
      r.variants.set(raw, (r.variants.get(raw) || 0) + 1);
      r.docs.push(idx);
      r.years.add(p.year);
      if (pos === 0 && p.year === 2026) r.firstIn2026 = true;
      identity.personAt[idx].forEach((ok) => { if (ok !== k) r.coauthors.add(ok); });
    });
  });
  for (const r of people.values()) {
    r.name = [...r.variants.entries()].sort((a, b) => b[1] - a[1])[0][0];
    r.themeCounts = new Map();
    r.docs.forEach((i) => r.themeCounts.set(P[i].theme, (r.themeCounts.get(P[i].theme) || 0) + 1));
    r.mainTheme = [...r.themeCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    // Organizations are listed per paper, not per author, so these are the most likely ones.
    r.affils = topOrgs(identity, r.key, 2).map((o) => o.label);
    r.ambiguous = r.siblings > 0;
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  for (const r of people.values()) {
    r.kind = personKind(r);
    r.side = r.kind === "first-timer" ? "new" : "reg";
  }
  const NEW = [...people.values()].filter((r) => r.kind === "first-timer").sort(byName);
  const REG = [...people.values()].filter((r) => r.kind === "regular")
    .sort((a, b) => b.docs.length - a.docs.length || byName(a, b));
  const ALL = [...people.values()].sort(byName);

  // ---------- Text vectors (TF-IDF over titles + abstracts) ----------
  const STOP = new Set(("a about above after again against all also am an and any are as at be because been before being below " +
    "between both but by can could did do does doing down during each few for from further had has have having he her here " +
    "hers him his how i if in into is it its itself just me more most my no nor not now of off on once only or other our ours " +
    "out over own same she should so some such than that the their theirs them then there these they this those through to " +
    "too under until up very was we were what when where which while who whom why will with would you your yours however thus " +
    "therefore within across among via toward towards using use used uses based may might must one two three four five six " +
    "first second third new novel paper papers study studies studied work works finding findings result results show shows " +
    "showed shown present presents presented propose proposes proposed approach approaches participant participants research " +
    "researcher researchers method methods user users system systems design designs designed designing understanding understand " +
    "understood explore explores exploring explored investigate investigates investigated examine examines examined insight " +
    "insights implication implications future potential provide provides provided including include includes included well often " +
    "different various key support supports supported need needs lead leads make makes made help helps helped people " +
    "interaction interactions hci chi rather even still many much way ways across like across highlight highlights reveal reveals " +
    "revealed identify identified identifies suggest suggests suggesting conducted conduct semi structured interview interviews " +
    "survey qualitative quantitative mixed analysis analyze analyzed thematic data across ensure enable enables enabling " +
    "existing current prior previous recent increasingly increasing growing important critical significant significantly " +
    "however yet whether through toward also among n e g i.e incorporate incorporates incorporating incorporated " +
    "leverage leverages leveraging leveraged iterative iteratively effective effectively overall specific specifically " +
    "common commonly general generally broad broader real-world additionally particular particularly various varied " +
    "address addresses addressing addressed offer offers offering offered aim aims aimed goal goals focus focuses focused " +
    "level levels aspect aspects factor factors context contexts setting settings outcome outcomes impact impacts " +
    "evaluate evaluates evaluated evaluation evaluating develop develops developed developing development " +
    "around beyond without upon along amid despite against versus whereas " +
    // everyday and method words that are not research topics ("Both write about years, shift and baseline")
    "year years shift shifts gain gains baseline positive negative execution input selection target enhancing enhanced " +
    "investigating investigate examining examine unpacking rethinking dimensions valued thinking problem everyday " +
    "alternative efficiency states processes actions informed ability capabilities contributions dynamics conceptual " +
    "sense domain ground systematic building choices real mechanisms report reported outputs standard achieve associated " +
    "appropriate increase increased increasing style regarding together widely evidence scores rated others good relevant " +
    "back view comparison comparing compared test tests tested number numbers greater higher lower better worse want improved improve improving direct account dont themselves " +
    "reduced reduce experienced promise transfer judgments global foster fostering facilitate facilitating stages " +
    "characteristics meaning textit emph textbf within-subjects between-subjects semi-structured randomized exploratory " +
    "formative longitudinal surveys survey probe review dataset datasets").split(/\s+/));
  const SHORT_OK = new Set(["ai", "vr", "ar", "xr", "mr", "3d", "ui", "ux"]);
  const stem = (w) => {
    if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
    if (w.length > 3 && w.endsWith("s") && !/(ss|us|is|ics)$/.test(w)) return w.slice(0, -1);
    return w;
  };
  const surface = new Map(); // term -> Map(surface -> count)
  const noteSurface = (term, s) => {
    let m = surface.get(term);
    if (!m) surface.set(term, (m = new Map()));
    m.set(s, (m.get(s) || 0) + 1);
  };
  function termsOf(text) {
    const out = new Map();
    const chunks = String(text).toLowerCase().replace(/[’']/g, "").split(/[.,;:!?()\[\]{}"“”\/]+/);
    for (const chunk of chunks) {
      // a hyphenated word is one word: "trade-offs" never splits into "trade" and "offs", and it matches
      // "tradeoffs"; it is shown as the papers write it
      const words = chunk.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || [];
      let prev = null;
      for (const raw of words) {
        const flat = raw.replace(/-/g, "");
        const ok = !STOP.has(raw) && !STOP.has(flat) && !/^\d+$/.test(flat) && (flat.length >= 3 || SHORT_OK.has(flat));
        if (!ok) { prev = null; continue; }
        const st = stem(flat);
        noteSurface(st, raw);
        out.set(st, (out.get(st) || 0) + 1);
        if (prev) {
          const bg = prev.st + " " + st;
          noteSurface(bg, prev.raw + " " + raw);
          out.set(bg, (out.get(bg) || 0) + 1);
        }
        prev = { st, raw };
      }
    }
    return out;
  }
  const docTerms = P.map((p) => {
    const t = termsOf(p.title);
    const a = termsOf(p.abstract || "");
    // Title words count double: they say what the paper is about.
    for (const [k, v] of t) a.set(k, (a.get(k) || 0) + v * 2);
    return a;
  });
  const df = new Map();
  docTerms.forEach((m) => m.forEach((_, k) => df.set(k, (df.get(k) || 0) + 1)));
  const MAX_DF = N * 0.06;
  const idf = new Map();
  df.forEach((d, k) => { if (d >= 2 && d <= MAX_DF) idf.set(k, Math.log(N / d)); });
  const norm = (m) => {
    let s = 0;
    m.forEach((v) => (s += v * v));
    s = Math.sqrt(s) || 1;
    m.forEach((v, k) => m.set(k, v / s));
    return m;
  };
  const docVec = docTerms.map((m) => {
    const v = new Map();
    m.forEach((tf, k) => {
      const w = idf.get(k);
      if (w) v.set(k, (1 + Math.log(tf)) * w * (k.includes(" ") ? 1.5 : 1));
    });
    return norm(v);
  });
  const dot = (a, b) => {
    if (a.size > b.size) [a, b] = [b, a];
    let s = 0;
    a.forEach((v, k) => { const w = b.get(k); if (w) s += v * w; });
    return s;
  };
  const personVec = (r) => {
    if (r.vec) return r.vec;
    const v = new Map();
    r.docs.forEach((i) => docVec[i].forEach((w, k) => v.set(k, (v.get(k) || 0) + w)));
    return (r.vec = norm(v));
  };
  // Research area: each person's mix of paper themes. Shared words count less across unrelated areas
  // (an "exam" privacy paper and an "exam" learning paper), so the score is scaled by how alike the mixes are.
  const THEME_FLOOR = 0.5; // a pair with no theme in common keeps half its word score
  const themeVec = (r) => {
    if (r.tvec) return r.tvec;
    const v = new Map();
    r.docs.forEach((i) => { const t = P[i].theme; if (t) v.set(t, (v.get(t) || 0) + 1); });
    return (r.tvec = norm(v));
  };
  const areaFactor = (ta, tb) => THEME_FLOOR + (1 - THEME_FLOOR) * Math.min(1, dot(ta, tb));
  const label = (term) => {
    const m = surface.get(term);
    return m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0][0] : term;
  };

  // Shared topic: the strongest terms both people use, preferring two-word phrases.
  function sharedTopics(a, b, max = 3) {
    const va = personVec(a), vb = personVec(b);
    const shared = [];
    va.forEach((w, k) => { const x = vb.get(k); if (x) shared.push([k, w * x]); });
    shared.sort((p, q) => q[1] - p[1]);
    const picked = [];
    for (const [k] of shared) {
      if (picked.length >= max) break;
      // Skip a word already inside a picked phrase, or a phrase that repeats a picked word.
      const parts = k.split(" ");
      if (picked.some((p) => p.split(" ").some((w) => parts.includes(w)))) continue;
      picked.push(k);
    }
    // Put phrases first; they read better as a topic.
    picked.sort((x, y) => (y.includes(" ") ? 1 : 0) - (x.includes(" ") ? 1 : 0));
    return picked.map(label);
  }

  function bestPaperPair(a, b) {
    let best = null;
    for (const i of a.docs) for (const j of b.docs) {
      const s = dot(docVec[i], docVec[j]);
      if (!best || s > best.s) best = { i, j, s };
    }
    return best;
  }

  const hideCo = () => hideCoauthors();
  function matchesFor(r, n = 5, offset = 0) {
    const pool = r.side === "new" ? REG : NEW;
    const va = personVec(r); const ta = themeVec(r);
    const scored = [];
    for (const c of pool) {
      if (hideCo() && r.coauthors.has(c.key)) continue;
      const s = dot(va, personVec(c)) * areaFactor(ta, themeVec(c));
      if (s > 0) scored.push([c, s]);
    }
    scored.sort((x, y) => y[1] - x[1]);
    const end = n == null ? scored.length : offset + n;
    return scored.slice(offset, end).map(([c, s]) => ({
      other: c,
      score: s,
      topics: sharedTopics(r, c),
      pair: bestPaperPair(r, c),
      cowrote: r.coauthors.has(c.key),
    }));
  }


  /** One person's card relative to the centre person (same shape as matchesFor's results). */
  function matchOf(r, c) {
    return { other: c, score: dot(personVec(r), personVec(c)) * areaFactor(themeVec(r), themeVec(c)), topics: sharedTopics(r, c), pair: bestPaperPair(r, c), cowrote: r.coauthors.has(c.key) };
  }

  /**
   * People whose work is like the group the user chose: the centre person plus anyone they added. The centre counts
   * half once others are added, so the picks steer the suggestions. Any CHI 2023–2026 author can be suggested (not only
   * the other side). Cards are built relative to the centre, best first; `n` limits the work.
   */
  function groupMatches(r, picked = [], n = 300) {
    const skip = new Set([r.key, ...picked.map((p) => p.key)]);
    const v = new Map();
    const add = (vec, w) => vec.forEach((x, k) => v.set(k, (v.get(k) || 0) + x * w));
    add(personVec(r), picked.length ? 0.5 : 1);
    for (const p of picked) add(personVec(p), 1 / picked.length);
    norm(v);
    const t = new Map();
    const addT = (vec, w) => vec.forEach((x, k) => t.set(k, (t.get(k) || 0) + x * w));
    addT(themeVec(r), picked.length ? 0.5 : 1);
    for (const p of picked) addT(themeVec(p), 1 / picked.length);
    norm(t);
    const scored = [];
    for (const c of people.values()) {
      if (skip.has(c.key)) continue;
      if (hideCo() && r.coauthors.has(c.key)) continue;
      const sc = dot(v, personVec(c)) * areaFactor(t, themeVec(c));
      if (sc > 0) scored.push([c, sc]);
    }
    scored.sort((x, y) => y[1] - x[1]);
    return scored.slice(0, n).map(([c, sc]) => ({ ...matchOf(r, c), score: sc }));
  }

  function personSub(r) {
    const latest = [...r.docs].sort((a, b) => P[b].year - P[a].year)[0];
    return P[latest].title;
  }

  function paperLine(i) {
    const p = P[i];
    return `CHI ${p.year}${p.session && p.session !== "CHI 2026 Program" ? " · " + p.session : ""}`;
  }

  const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  function csvText(rows) {
    return "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  }
  function newcomerRows() {
    return [
      ["name", "papers_2026", "first_author_2026", "main_theme", "titles", "affiliations"],
      ...NEW.map((r) => [r.name, r.docs.length, r.firstIn2026 ? "yes" : "no", r.mainTheme, r.docs.map((i) => P[i].title).join(" | "), r.affils.join(" | ")]),
    ];
  }
  function regularRows() {
    return [
      ["name", "papers_total", "papers_2023", "papers_2024", "papers_2025", "papers_2026", "main_theme", "affiliations"],
      ...REG.map((r) => {
        const y = (yr) => r.docs.filter((i) => P[i].year === yr).length;
        return [r.name, r.docs.length, y(2023), y(2024), y(2025), y(2026), r.mainTheme, r.affils.join(" | ")];
      }),
    ];
  }

  return {
    P, N, D, people, NEW, REG, ALL, identity,
    personVec, themeVec, areaFactor, matchesFor, sharedTopics, bestPaperPair,
    docVec, docTerms, df, dot, label, // text index, read by date-questions.js
    personSub, paperLine, hideCo, matchOf, groupMatches,
    newcomerRows, regularRows, csvText,
  };
}

/**
 * Deterministic "sample newcomer" for the Community landing view.
 * Picks a real 2026-only newcomer (never invents a name) who is a 2026 first
 * author when possible, and who has strong TF-IDF overlap with several
 * four-year regulars, so the match diagram is informative. Ties break by name.
 */
export const SAMPLE_NEWCOMER_KEY = "joyce passananti";

export function pickSampleNewcomer(engine, { minMatches = 2, shortlist = 12, preferKey = SAMPLE_NEWCOMER_KEY } = {}) {
  const { NEW, REG, matchesFor, personVec } = engine;
  if (!NEW?.length) return null;
  // Fast path: the person chosen by this overlap ranking on the CHI 2023–2026
  // corpus (see tests). If the data no longer contains them, fall back to the
  // same ranking so we never invent a name.
  if (preferKey) {
    const named = NEW.find((r) => r.key === preferKey);
    if (named) return named;
  }

  const dot = (a, b) => {
    if (!a || !b) return 0;
    let s = 0;
    const [small, large] = a.size < b.size ? [a, b] : [b, a];
    small.forEach((w, k) => { const x = large.get(k); if (x) s += w * x; });
    return s;
  };

  const hideCo = engine.hideCo ? engine.hideCo() : true;
  const ranked = [];
  for (const r of NEW) {
    const va = personVec(r);
    const scored = [];
    for (const c of REG) {
      if (hideCo && r.coauthors.has(c.key)) continue;
      const s = dot(va, personVec(c));
      if (s > 0) scored.push(s);
    }
    if (scored.length < minMatches) continue;
    scored.sort((a, b) => b - a);
    const top = scored.slice(0, 5);
    ranked.push({
      r,
      n: top.length,
      sum: top.reduce((a, b) => a + b, 0),
      first: r.firstIn2026 ? 1 : 0,
    });
  }
  ranked.sort((a, b) => b.first - a.first || b.sum - a.sum || b.n - a.n || a.r.name.localeCompare(b.r.name));
  const candidates = ranked.slice(0, Math.max(1, shortlist)).map((x) => x.r);
  if (!candidates.length) return NEW.find((r) => r.firstIn2026) || NEW[0];

  let best = null;
  let bestKey = null;
  for (const r of candidates) {
    const matches = matchesFor(r);
    if (matches.length < minMatches && best) continue;
    const topicCount = new Set(matches.flatMap((m) => m.topics || [])).size;
    const scoreSum = matches.reduce((s, m) => s + m.score, 0);
    const key = [r.firstIn2026 ? 1 : 0, topicCount, scoreSum, matches.length];
    const better = !bestKey
      || key[0] > bestKey[0]
      || (key[0] === bestKey[0] && key[1] > bestKey[1])
      || (key[0] === bestKey[0] && key[1] === bestKey[1] && key[2] > bestKey[2])
      || (key[0] === bestKey[0] && key[1] === bestKey[1] && key[2] === bestKey[2] && key[3] > bestKey[3])
      || (key[0] === bestKey[0] && key[1] === bestKey[1] && key[2] === bestKey[2] && key[3] === bestKey[3] && r.name.localeCompare(best.name) < 0);
    if (better) { best = r; bestKey = key; }
  }
  return best || candidates[0];
}

export function downloadCsv(name, text) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
