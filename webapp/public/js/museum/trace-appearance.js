/**
 * Pure helpers for Museum stream / trace appearance.
 * Single-paper traces render as a diamond (no stem). Empty floors are hollow.
 * Membership uses only the paper's existing stream hits — never invented links.
 */

export const NEUTRAL_TRACE_COLOR = "#8E8A82";

export function totalMatchedPapers(result) {
  if (Number.isFinite(result?.totalMatched)) return Number(result.totalMatched);
  const floors = result?.matchesByFloor || [];
  return floors.reduce((n, arr) => n + (Array.isArray(arr) ? arr.length : 0), 0);
}

export function isSinglePaperTrace(result) {
  return totalMatchedPapers(result) === 1;
}

export function firstMatchedPaper(result) {
  for (const arr of result?.matchesByFloor || []) {
    if (Array.isArray(arr) && arr.length) return arr[0];
  }
  return result?.exactMatch || null;
}

export function paperFloorIndex(paper, result) {
  if (paper && Number.isInteger(paper.floorIdx) && paper.floorIdx >= 0) return paper.floorIdx;
  const years = [2023, 2024, 2025, 2026];
  if (paper && paper.year != null) {
    const i = years.indexOf(Number(paper.year));
    if (i >= 0) return i;
  }
  const floors = result?.matchesByFloor || [];
  for (let i = 0; i < floors.length; i++) {
    if (floors[i] && floors[i].length) return i;
  }
  return 0;
}

/** Resolve stream ids (e.g. a paper's macroHits) against known longitudinal stream metadata. */
export function resolveStreamHits(hitIds, streamMetas) {
  const ids = [];
  const seen = new Set();
  for (const id of hitIds || []) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  const byId = new Map((streamMetas || []).map((s) => [s.id, s]));
  return ids.map((id) => {
    const m = byId.get(id);
    return m ? { id: m.id, short: m.short, color: m.color, theoryId: m.theoryId || m.studioTheoryId || null } : null;
  }).filter(Boolean);
}

/**
 * How a single paper relates to existing longitudinal streams.
 * @param {string[]} hitIds  real membership ids (macroHits), not inferred similarity
 * @param {object[]} streamMetas
 * @param {{ fallbackColor?: string }} [opts]  used only when the paper bridges several streams
 */
export function singlePaperMembership(hitIds, streamMetas, opts = {}) {
  const streams = resolveStreamHits(hitIds, streamMetas);
  const fallbackColor = opts.fallbackColor || NEUTRAL_TRACE_COLOR;
  if (streams.length === 0) {
    return {
      kind: "unlinked",
      color: NEUTRAL_TRACE_COLOR,
      streams: [],
      attachStreamId: null,
      bridges: [],
    };
  }
  if (streams.length === 1) {
    const s = streams[0];
    return {
      kind: "member",
      color: s.color,
      streams,
      attachStreamId: s.id,
      bridges: [],
    };
  }
  return {
    kind: "bridges",
    color: fallbackColor,
    streams,
    attachStreamId: null,
    bridges: streams.map((s) => ({
      id: s.id,
      short: s.short,
      color: s.color,
      theoryId: s.theoryId || null,
      count: 1,
      pct: 100,
    })),
  };
}

export function floorRingStyle(count) {
  return (Number(count) || 0) > 0 ? "solid" : "hollow";
}

/** Segment from floor A to B is solid only when both floors have at least one paper. */
export function stemSegmentStyle(countFrom, countTo) {
  return (Number(countFrom) || 0) > 0 && (Number(countTo) || 0) > 0 ? "solid" : "hollow";
}

export function stemAppearanceForCounts(byFloor) {
  const counts = Array.isArray(byFloor) ? byFloor : [];
  const n = Math.max(counts.length, 5);
  const floors = [];
  for (let fi = 0; fi < n; fi++) {
    floors.push({
      floorIdx: fi,
      count: Number(counts[fi]) || 0,
      ring: floorRingStyle(counts[fi]),
    });
  }
  const segments = [];
  for (let i = 0; i < n - 1; i++) {
    segments.push({
      fromFi: i,
      toFi: i + 1,
      style: stemSegmentStyle(counts[i], counts[i + 1]),
    });
  }
  return { floors, segments };
}

export function singlePaperTraceCaption(membership) {
  if (!membership || membership.kind === "unlinked") return "1 paper · not yet linked to a topic";
  if (membership.kind === "member") {
    const name = membership.streams[0]?.short || "a topic";
    return `1 paper · on ${name}`;
  }
  const names = (membership.streams || membership.bridges || []).map((s) => s.short).filter(Boolean);
  return `1 paper · bridges ${names.join(", ")}`;
}

/**
 * Plan 3D + legend appearance for a trace result.
 * Single paper: diamond only (no stem, no rings on other floors).
 * Several papers: stem + rings, hollow on floors with 0 papers.
 */
export function planTraceAppearance(result, streamMetas, opts = {}) {
  const byFloor = result?.byFloor || [0, 0, 0, 0, 0];
  if (isSinglePaperTrace(result)) {
    const paper = firstMatchedPaper(result);
    const stored = result?.membership && result.membership.kind ? result.membership : null;
    const hitIds = paper?.macroHits || result?.macroHits || stored?.streams?.map((s) => s.id) || [];
    let membership = stored && stored.kind && (hitIds.length || stored.kind === "unlinked")
      ? { ...stored }
      : singlePaperMembership(hitIds, streamMetas, { fallbackColor: opts.fallbackColor });
    // Bridges keep the user's trace colour; only a single-stream member or an unlinked
    // paper takes a stream / neutral colour. Re-apply this after a stored membership
    // that was computed before a palette colour was chosen.
    if (membership.kind === "bridges" && opts.fallbackColor) membership.color = opts.fallbackColor;
    if (membership.kind === "unlinked") membership.color = NEUTRAL_TRACE_COLOR;
    const color = membership.color || opts.fallbackColor || NEUTRAL_TRACE_COLOR;
    return {
      mode: "diamond",
      membership,
      color,
      diamondFloorIdx: paperFloorIndex(paper, result),
      attachStreamId: membership.attachStreamId,
      bridges: membership.bridges || [],
      caption: singlePaperTraceCaption(membership),
      stem: { floors: [], segments: [] },
    };
  }
  return {
    mode: "stem",
    perFloorCap: result?.mode === "author" ? 12 : 5,
    membership: null,
    color: opts.fallbackColor || null,
    diamondFloorIdx: null,
    attachStreamId: null,
    bridges: result?.bridges || [],
    caption: null,
    stem: stemAppearanceForCounts(byFloor),
  };
}
