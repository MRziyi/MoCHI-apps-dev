// Pure helpers for the floor gallery (gallery-room.js): theme colours, sessions grouped onto theme
// walls, hanging frames on a wall, the free-form board layout, and pan/zoom maths. No DOM here.

/** FNV-1a 32-bit hash of a string. */
export function hashStr(s) {
  let h = 0x811c9dc5;
  const str = String(s || "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small seeded PRNG (mulberry32): same seed, same sequence. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Title key shared by the corpus, the museum samples and videos.json. */
export const normTitle = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// One frame colour per research theme (the 8 themes in data.js). Muted, distinct, readable as a frame
// on light and dark walls.
export const THEME_COLORS = {
  "AI Agency, Learning & Decision Making": "#3d6fa3",
  "Relational, Affective & Companion AI": "#c2607a",
  "Trust, Safety, Dark Patterns & Governance": "#5d6b80",
  "Creativity, Design & Co-Creation": "#d08a2e",
  "Accessibility, Health & Wellbeing": "#4f9a72",
  "XR, Haptics, Fabrication & Embodied": "#7c5fb0",
  "Visualization, Sensemaking & Multi-Agent": "#2b8f9e",
  "Social, Community & Foundations": "#b45f45",
};
export function themeColor(theme) {
  return THEME_COLORS[theme] || "#8a8f98";
}

/** YouTube thumbnail. `mq` is 16:9 (320×180) for walls and cards; `hq` is 4:3 with letterbox bars, cropped by CSS. */
export function thumbUrl(id, size = "mq") {
  return /^[\w-]{11}$/.test(String(id || "")) ? `https://i.ytimg.com/vi/${id}/${size}default.jpg` : "";
}

const CATCH_ALL = /\bprogram(me)?\b/i;
const CHUNK = 7;

/**
 * Group a year's papers into sessions and sessions onto theme walls. A session hangs on the wall of
 * the theme most of its papers belong to. A catch-all "session" (the whole programme, or anything
 * implausibly large) is split by theme into frames of 7.
 * Returns [{ theme, color, sessions: [{ name, theme, papers }], paperCount }], biggest wall first.
 */
export function sessionsByTheme(papers) {
  const bySession = new Map();
  for (const p of papers || []) {
    const name = String(p.session || "").trim() || "Other papers";
    if (!bySession.has(name)) bySession.set(name, []);
    bySession.get(name).push(p);
  }
  const sessions = [];
  for (const [name, list] of bySession) {
    if (CATCH_ALL.test(name) || list.length > 40) {
      const byTheme = new Map();
      list.forEach((p) => {
        const t = p.theme || "Other";
        if (!byTheme.has(t)) byTheme.set(t, []);
        byTheme.get(t).push(p);
      });
      for (const [t, ps] of byTheme) {
        const parts = Math.ceil(ps.length / CHUNK);
        for (let i = 0; i < ps.length; i += CHUNK) {
          const part = Math.floor(i / CHUNK) + 1;
          sessions.push({ name: `More on ${t.split(/[,&]/)[0].trim()}${parts > 1 ? ` (${part}/${parts})` : ""}`, theme: t, papers: ps.slice(i, i + CHUNK), unscheduled: true });
        }
      }
      continue;
    }
    const counts = new Map();
    list.forEach((p) => counts.set(p.theme || "Other", (counts.get(p.theme || "Other") || 0) + 1));
    const theme = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    sessions.push({ name, theme, papers: list });
  }
  const walls = new Map();
  for (const s of sessions) {
    if (!walls.has(s.theme)) walls.set(s.theme, []);
    walls.get(s.theme).push(s);
  }
  return [...walls.entries()]
    .map(([theme, ss]) => ({
      theme,
      color: themeColor(theme),
      // scheduled sessions A–Z, then the "More on …" frames
      sessions: ss.sort((a, b) => Number(Boolean(a.unscheduled)) - Number(Boolean(b.unscheduled)) || a.name.localeCompare(b.name)),
      paperCount: ss.reduce((n, s) => n + s.papers.length, 0),
    }))
    .sort((a, b) => b.sessions.length - a.sessions.length || a.theme.localeCompare(b.theme));
}

/** Frame weight from a session's size: 1 small (≤4 papers), 2 medium, 3 large (≥9). */
export function sessionWeight(n) {
  return n >= 9 ? 3 : n >= 5 ? 2 : 1;
}

const FRAME_W = { 1: 0.4, 2: 0.52, 3: 0.68 };
const FRAME_ASPECT = 0.66; // a 16:9 picture plus its mat

// The wall label under each frame (units: fractions of the hanging height, like the frames). CSS sets
// the label with the same numbers (see .gal-plaque), so a label is always tall enough for its whole text.
export const PLAQUE = { font: 0.034, line: 1.3, charW: 0.6, padX: 0.012, gap: 0.022, maxLines: 6 };
const plaqueCharsPerLine = (w) => Math.max(8, Math.floor((w - PLAQUE.padX * 2) / (PLAQUE.font * PLAQUE.charW)));

/**
 * Hang landscape frames along a wall, one row, each with its wall label underneath. Units are fractions
 * of the wall's hanging height (0..1), so CSS scales a whole bay with one custom property. Bigger
 * sessions get bigger frames; a frame also grows (up to the largest size) when its label would need
 * more than PLAQUE.maxLines lines, so every full title fits. Frames sit around the eye line with a
 * little rhythm up and down, lifted where needed so frame and label stay on the wall.
 * Returns { frames: [{x, y, w, h, lines, ph}], width } in the same order as `weights`.
 */
export function hangFrames(weights, seedText = "", labels = []) {
  const r = rng(hashStr(`hang:${seedText}`));
  const gap = 0.07;
  const eye = 0.44;
  const frames = [];
  let x = 0;
  for (let i = 0; i < weights.length; i++) {
    // A label is the title, optionally followed by "\n" and an authors line (works only).
    const [label = "", by = ""] = String(labels[i] || "").split("\n");
    let wt = FRAME_W[weights[i]] ? weights[i] : 2;
    while (wt < 3 && label && wrapLines(label, plaqueCharsPerLine(FRAME_W[wt])) > PLAQUE.maxLines) wt++;
    const w = FRAME_W[wt];
    const h = w * FRAME_ASPECT;
    const lines = (label ? wrapLines(label, plaqueCharsPerLine(w)) : 0) + (by ? wrapLines(by, plaqueCharsPerLine(w)) : 0);
    const ph = lines ? PLAQUE.gap + lines * PLAQUE.font * PLAQUE.line + 0.01 : 0;
    const swing = (i % 2 ? 1 : -1) * (0.02 + r() * 0.03);
    const y = Math.max(0, Math.min(eye - h / 2 + swing, 1 - h - ph));
    frames.push({ x, y, w, h, lines, ph });
    x += w + gap;
  }
  const round = (v) => Math.round(v * 1000) / 1000;
  return {
    frames: frames.map((f) => ({ x: round(f.x), y: round(f.y), w: round(f.w), h: round(f.h), lines: f.lines, ph: round(f.ph) })),
    width: round(Math.max(0, x - gap)),
  };
}

/**
 * Authors for a wall label (#289): as many names as fit in `maxChars`, then "et al."; everyone when they all fit.
 * Accepts an array or a comma-separated string.
 */
export function authorLine(authors, maxChars = 110) {
  const names = (Array.isArray(authors) ? authors : String(authors || "").split(/\s*,\s*/)).map((a) => String(a || "").trim()).filter(Boolean);
  if (!names.length) return "";
  const all = names.join(", ");
  if (all.length <= maxChars) return all;
  let out = names[0];
  for (let i = 1; i < names.length; i++) {
    const next = `${out}, ${names[i]}`;
    if (next.length + ", et al.".length > maxChars) break;
    out = next;
  }
  return `${out}, et al.`;
}

/** How many lines `text` wraps to at `perLine` characters a line (greedy, by words; long words break). */
export function wrapLines(text, perLine) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let lines = 1;
  let used = 0;
  for (const w of words) {
    const len = w.length;
    if (!used) { used = len; } else if (used + 1 + len <= perLine) { used += 1 + len; } else { lines++; used = len; }
    while (used > perLine) { lines++; used -= perLine; }
  }
  return lines;
}

// Card text metrics (board pixels). Character widths are on the generous side, so the whole title
// always fits: a card is never cut short with "…".
export const CARD_TEXT = {
  pad: 8, // title block padding (top and bottom); sides use padX
  padX: 10,
  caption: { size: 12.5, line: 16.5, charW: 7.1 }, // under a talk picture
  plate: { size: 15, line: 19.5, charW: 8.1 }, // no video: the title is the picture
  by: { size: 11, line: 14, charW: 6.3, maxLines: 2 }, // the authors under the title, shown once zoomed in to read
};

/**
 * Card size on the board: a coloured border around a mat holding the talk picture (16:9) with the
 * paper's full title under it, or, with no talk, the full title set as a plate. Three widths, picked
 * from the title, so the board looks laid out by hand; the height follows from the title's length.
 */
export function cardShape(item, { base = 176, border = 6 } = {}) {
  const it = typeof item === "string" ? { title: item } : item || {};
  const title = it.title || it.id || "";
  const r = rng(hashStr(`shape:${title}`));
  const w = Math.round(base * [0.86, 1, 1.22][Math.floor(r() * 3)]);
  const inner = w - border * 2;
  const m = it.yt ? CARD_TEXT.caption : CARD_TEXT.plate;
  const lines = wrapLines(title, Math.max(6, Math.floor((inner - CARD_TEXT.padX * 2) / m.charW)));
  // #289: room for the authors (at most two lines, then "et al."), shown under the title once zoomed in to read.
  const by = authorLine(it.authorList || it.authors, 90);
  const byLines = by ? Math.min(CARD_TEXT.by.maxLines, wrapLines(by, Math.max(6, Math.floor((inner - CARD_TEXT.padX * 2) / CARD_TEXT.by.charW)))) : 0;
  const text = Math.ceil(lines * m.line + CARD_TEXT.pad * 2 + 2 + (byLines ? byLines * CARD_TEXT.by.line + 4 : 0));
  const body = it.yt ? Math.round(inner * (9 / 16)) + text : Math.max(text + 12, Math.round(inner * 0.42));
  return { w, h: body + border * 2, lines, by };
}

/**
 * Free-form board ("mood board") layout. Each group becomes a loose island: a masonry of cards with
 * a little seeded jitter, its label pinned to the first card. Islands flow in rows sized to the
 * screen's aspect. Returns { items: [{...item, x, y, w, h}], notes: [...], bounds }.
 */
/**
 * stack: one group per row, top to bottom, each a wide low band (#289: a stream's years read
 * like the tower's floors, the newest group on top).
 */
export function boardLayout(groups, { gap = 22, islandGap = 150, base = 176, aspect = 1, stack = false } = {}) {
  const items = [];
  const notes = [];
  const islands = groups
    .filter((g) => g && g.items && g.items.length)
    .map((g) => {
      const n = g.items.length;
      const cols = Math.max(1, Math.round(Math.sqrt(n * (stack ? 1.6 * Math.min(4.5, Math.max(2.5, (Number.isFinite(aspect) ? aspect : 1) * 3)) : 1.6))));
      const colW = Math.round(base * 1.22) + gap;
      const heights = new Array(cols).fill(0);
      const r = rng(hashStr(`island:${g.label}`));
      const placed = g.items.map((it) => {
        const s = cardShape(it, { base });
        let c = 0;
        for (let k = 1; k < cols; k++) if (heights[k] < heights[c] - 4) c = k;
        const jx = Math.round((r() - 0.5) * 18);
        const jy = Math.round(r() * 14);
        const x = c * colW + Math.round((colW - gap - s.w) / 2) + jx;
        const y = heights[c] + jy;
        heights[c] = y + s.h + gap;
        return { ...it, x, y, w: s.w, h: s.h, by: s.by };
      });
      return { label: g.label, color: g.color, count: g.count, placed, w: cols * colW - gap, h: Math.max(...heights) - gap };
    });

  const totalArea = islands.reduce((a, isl) => a + (isl.w + islandGap) * (isl.h + islandGap), 0);
  const rowMax = Math.max(islands.reduce((a, isl) => Math.max(a, isl.w), 0), Math.sqrt(totalArea * Math.max(0.4, Math.min(3, aspect))) * 1.1);
  let x = 0;
  let y = 0;
  let rowH = 0;
  islands.forEach((isl, idx) => {
    if (x > 0 && (stack || x + isl.w > rowMax)) {
      x = 0;
      y += rowH + islandGap;
      rowH = 0;
    }
    const dy = !stack && idx % 2 ? 46 : 0; // stagger, like photos laid out on a table
    isl.placed.forEach((it) => items.push({ ...it, x: it.x + x, y: it.y + y + dy }));
    const first = isl.placed[0]; // always top of the first column
    notes.push({
      label: isl.label,
      color: isl.color,
      count: isl.count,
      x: first.x + x - 8,
      y: first.y + y + dy - 64,
      anchorX: first.x + x + 24,
      anchorY: first.y + y + dy + 10,
    });
    x += isl.w + islandGap;
    rowH = Math.max(rowH, isl.h + dy);
  });

  const bounds = items.reduce(
    (b, it) => ({ minX: Math.min(b.minX, it.x), minY: Math.min(b.minY, it.y), maxX: Math.max(b.maxX, it.x + it.w), maxY: Math.max(b.maxY, it.y + it.h) }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
  notes.forEach((nt) => {
    bounds.minY = Math.min(bounds.minY, nt.y);
    bounds.minX = Math.min(bounds.minX, nt.x);
  });
  if (!items.length) Object.assign(bounds, { minX: 0, minY: 0, maxX: 0, maxY: 0 });
  return { items, notes, bounds };
}

export const BOARD_MIN_ZOOM = 0.12;
export const BOARD_MAX_ZOOM = 3;
/** Below this zoom, board cards are plain colour tiles: no thumbnails are requested from YouTube. */
export const THUMB_MIN_ZOOM = 0.3;

/** The smallest zoom for a board: a little past "fit all", and never more than the default floor. */
export function minZoomFor(fitK) {
  return Math.min(BOARD_MIN_ZOOM, fitK * 0.8);
}

/** Zoom by `factor` about the screen point (cx, cy), keeping the world point under it fixed. */
export function zoomAt(view, cx, cy, factor, min = BOARD_MIN_ZOOM, max = BOARD_MAX_ZOOM) {
  const k = Math.max(min, Math.min(max, view.k * factor));
  const wx = (cx - view.x) / view.k;
  const wy = (cy - view.y) / view.k;
  return { x: cx - wx * k, y: cy - wy * k, k };
}

/** The view that shows all of `bounds` inside a vw×vh viewport with padding (top and bottom padding can differ). */
export function fitView(bounds, vw, vh, { pad = 28, padTop = pad, padBottom = pad, max = 1, min = 0.01 } = {}) {
  const bw = Math.max(1, bounds.maxX - bounds.minX);
  const bh = Math.max(1, bounds.maxY - bounds.minY);
  const k = Math.max(min, Math.min(max, (vw - pad * 2) / bw, (vh - padTop - padBottom) / bh));
  const x = (vw - bw * k) / 2 - bounds.minX * k;
  const y = padTop + (vh - padTop - padBottom - bh * k) / 2 - bounds.minY * k;
  return { x, y, k };
}

/** Indices of items whose box touches the viewport (with a margin in screen px), for culling. */
export function visibleIndices(items, view, vw, vh, margin = 200) {
  const x0 = (-margin - view.x) / view.k;
  const y0 = (-margin - view.y) / view.k;
  const x1 = (vw + margin - view.x) / view.k;
  const y1 = (vh + margin - view.y) / view.k;
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.x + it.w >= x0 && it.x <= x1 && it.y + it.h >= y0 && it.y <= y1) out.push(i);
  }
  return out;
}

export function zoomLabel(k) {
  return `${Math.round(k * 100)}%`;
}

// ---------------------------------------------------------------- search inside one floor
/** Lower-case, accents removed, punctuation as spaces: "Zoë Müller-Brockmann" -> "zoe muller brockmann". */
export function foldText(s) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
const SEARCH_FIELDS = new WeakMap();
function searchFields(it) {
  let f = SEARCH_FIELDS.get(it);
  if (!f) {
    const authors = authorList(it);
    f = {
      t: ` ${foldText(it.title)}`,
      a: ` ${authors.map(foldText).join(" ")}`,
      s: ` ${foldText([it.session, it.theme, it.kind].filter(Boolean).join(" "))}`,
      x: ` ${foldText(it.abstract)}`,
      authors,
    };
    SEARCH_FIELDS.set(it, f);
  }
  return f;
}
/** An item's authors as a list (`authorList`, or its comma-separated `authors`). */
export function authorList(it) {
  if (Array.isArray(it.authorList)) return it.authorList;
  return String(it.authors || "").split(/\s*,\s*/).filter(Boolean);
}
// Every query word must start a word somewhere ("llm" finds "LLMs", not "fullmoon").
const startsWord = (field, tok) => field.includes(` ${tok}`);

/**
 * Search the works on one floor by title, author name, session/theme, and words in the abstract
 * (the programme carries no author keywords, so "keyword" means any word of the paper's text).
 * Returns null for a query under 2 characters, else
 *   { works: [item…] best first, authors: [{ name, count }], sessions: [{ name, count, color }] }.
 */
export function searchWorks(items, query) {
  const q = foldText(query);
  if (q.length < 2) return null;
  const toks = q.split(" ");
  const scored = [];
  const authorHits = new Map();
  const sessionHits = new Map();
  items.forEach((it, i) => {
    const f = searchFields(it);
    let score = 0;
    for (const tok of toks) {
      const s = (startsWord(f.t, tok) ? 6 : 0) + (startsWord(f.a, tok) ? 5 : 0) + (startsWord(f.s, tok) ? 3 : 0) + (startsWord(f.x, tok) ? 1 : 0);
      if (!s) return;
      score += s;
    }
    if (f.t.includes(` ${q}`)) score += 10; // the whole phrase in the title
    if (f.t.startsWith(` ${q}`)) score += 4;
    scored.push({ it, score, i });
    for (const name of f.authors) {
      const fn = ` ${foldText(name)}`;
      if (toks.every((tok) => startsWord(fn, tok))) {
        const k = foldText(name);
        const h = authorHits.get(k) || { name, count: 0 };
        h.count++;
        authorHits.set(k, h);
      }
    }
    if (it.session) {
      const fs = ` ${foldText(it.session)}`;
      if (toks.every((tok) => startsWord(fs, tok))) {
        const h = sessionHits.get(it.session) || { name: it.session, count: 0, color: it.color };
        h.count++;
        sessionHits.set(it.session, h);
      }
    }
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const byCount = (a, b) => b.count - a.count || a.name.localeCompare(b.name);
  return {
    works: scored.map((s) => s.it),
    authors: [...authorHits.values()].sort(byCount),
    sessions: [...sessionHits.values()].sort(byCount),
  };
}
/** Works by one author (accent- and case-insensitive on the full name). */
export function worksByAuthor(items, name) {
  const k = foldText(name);
  return items.filter((it) => authorList(it).some((a) => foldText(a) === k));
}

// ---------------------------------------------------------------- awards and contribution kinds
/** "Best Paper" -> "best", "Honorable Mention" -> "hm", anything else -> "". */
export function awardKey(award) {
  const a = String(award || "").toLowerCase();
  if (/best/.test(a)) return "best";
  if (/honou?rable/.test(a)) return "hm";
  return "";
}
export const AWARD_LABELS = { best: "Best Paper", hm: "Honorable Mention" };

/**
 * What kind of contribution a paper makes, guessed from the wording of its title and abstract.
 * CHI's programme does not label this, so it is a best guess (about two in three right on a hand
 * check), shown as a pattern on the frame and always called a guess in the interface.
 */
export const CONTRIBUTION_KINDS = [
  { key: "build", label: "Builds a system or technique" },
  { key: "experiment", label: "Experiment or user study" },
  { key: "field", label: "Interviews and fieldwork" },
  { key: "design", label: "Design workshops and co-design" },
  { key: "data", label: "Surveys, reviews and data analysis" },
  { key: "argue", label: "Theory and critique" },
  { key: "other", label: "Not sure" },
];
const NOT_ARTIFACT = "(?! (findings|results|insights|the (results|findings)|an? (\\w+ )?(study|analysis|review|survey|interview|investigation|account|examination)))";
const KIND_RULES = {
  build: {
    abs: [
      [`\\bwe (present|introduce|propose|developed?|built|build|design(ed)? and (implement|develop|buil)\\w*|implemented)\\b${NOT_ARTIFACT}[^.]{0,70}\\b(system|tool|toolkit|prototype|interface|technique|device|platform|pipeline|app|application|agent|plugin|method|approach|algorithm|framework|display|controller|sensor|model)s?\\b`, 3],
      [`\\bwe (present|introduce|propose)\\b${NOT_ARTIFACT}`, 1],
      ["\\b(prototype|toolkit|fabricat\\w*|our (system|tool|technique|device|method|approach))\\b", 1],
    ],
    // "CodeStream: …", "HiFiGaze: …": a coined name before the colon usually names a built thing.
    title: [["^[A-Za-z0-9-]*[A-Z][a-z]*[A-Z][\\w-]*\\s*:", 4, ""], ["^[\\w-]+( [\\w-]+)?:", 1, ""]],
  },
  experiment: {
    abs: [
      ["\\b(controlled (experiment|study)|between[- ]subjects?|within[- ]subjects?|randomi[sz]ed|lab(oratory)? study|user stud(y|ies)|experiments?|pre-?registered|crowdsourced study)\\b", 2],
      ["\\b(n ?= ?\\d+|\\d+ participants|conditions?)\\b", 1],
    ],
    title: [["^(effects? of|the effects?|evaluating|comparing|does|do|can)\\b", 4], ["\\b(evaluating|investigating|examining|exploring) the (effects?|impact|influence|role)\\b", 3]],
  },
  field: {
    abs: [["\\b(semi[- ]structured|interview(s|ed)?|ethnograph\\w*|field ?work|field stud(y|ies)|thematic analysis|focus groups?|diary stud(y|ies)|qualitative)\\b", 2]],
    title: [["^(understanding|exploring|how|why|what|examining)\\b", 2], ["\\b(perspectives|experiences|practices|perceptions)\\b", 1]],
  },
  design: {
    abs: [["\\b(co[- ]?design\\w*|participatory design|design workshops?|workshops?|speculative|design fiction|research through design|autoethnograph\\w*|design (probes?|exploration|space))\\b", 2]],
    title: [["\\b(co-?design\\w*|speculative|design fictions?|workshops?)\\b", 2]],
  },
  data: {
    abs: [["\\b(systematic (literature )?review|literature review|scoping review|meta[- ]analysis|content analysis|corpus|dataset|large[- ]scale|log data|online survey|questionnaire|surveyed|survey (of|with) \\d|computational analysis|we (analy[sz]ed|collected|scraped))\\b", 2]],
    title: [["\\b(review|meta-analysis|dataset|large-scale|survey)\\b", 2]],
  },
  argue: {
    abs: [["\\b(we argue|this (paper|essay) argues|essay|critique|critically|conceptual|theor(y|ies|etical|i[sz]ing)|provocation|we propose (a|the) (framework|concept|lens|vocabulary|typology)|position paper)\\b", 2]],
    title: [["\\b(towards? a|manifesto|critique|theory|rethinking|reconsidering|against)\\b", 2]],
  },
};
let kindRegexps = null;
const KIND_CACHE = new Map();
export function contributionKind({ title = "", abstract = "" } = {}) {
  const cacheKey = `${title}\u0000${String(abstract).length}`;
  if (KIND_CACHE.has(cacheKey)) return KIND_CACHE.get(cacheKey);
  if (!kindRegexps) {
    kindRegexps = Object.entries(KIND_RULES).map(([k, r]) => [k,
      r.abs.map(([s, w]) => [new RegExp(s, "gi"), w]),
      r.title.map(([s, w, flags = "i"]) => [new RegExp(s, `g${flags}`), w])]);
  }
  const a = String(abstract || "");
  const t = String(title || "");
  let best = "other";
  let bs = 0;
  for (const [k, absRules, titleRules] of kindRegexps) {
    let s = 0;
    for (const [re, w] of absRules) s += w * Math.min((a.match(re) || []).length, 3);
    for (const [re, w] of titleRules) s += w * Math.min((t.match(re) || []).length, 1);
    if (s > bs) { bs = s; best = k; }
  }
  const kind = bs >= 2 ? best : "other";
  KIND_CACHE.set(cacheKey, kind);
  return kind;
}
