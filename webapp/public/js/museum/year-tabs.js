import { chi2027CountdownText } from "./chi-2027-countdown.js";
/** CHI years on the Museum floors (F1–F5). 2027 is the F5 / Predicted CHI 2027 floor. */
export const FLOOR_YEARS = [2023, 2024, 2025, 2026, 2027];
export const FUTURE_YEAR = 2027;

export function floorIdxForYear(year) {
  return FLOOR_YEARS.indexOf(Number(year));
}

export function emptyMatchesByFloor() {
  return FLOOR_YEARS.map(() => []);
}

/** Real per-floor paper counts. Never fill 2027 with a forecast. Missing years are 0. */
export function realCountsByFloor(matchesByFloor) {
  return FLOOR_YEARS.map((_, i) => (matchesByFloor && matchesByFloor[i] && matchesByFloor[i].length) || 0);
}

export function yearTabShort(year) {
  const y = Number(year);
  const short = `'${String(y).slice(-2)}`;
  return y === FUTURE_YEAR ? `${short}*` : short;
}

export function yearTabAria(year, count) {
  const n = Number(count) || 0;
  const short = yearTabShort(year);
  const label = Number(year) === FUTURE_YEAR ? `Predicted CHI ${year}` : `CHI ${year}`;
  // Visible label is short year + count on two lines; the accessible name must
  // contain that text as a phrase ('23 879) for label-in-name checks.
  return `${short} ${n}, ${label}: ${n} paper${n === 1 ? "" : "s"}`;
}

/**
 * The four real years as tabs in one row: year label on top, count underneath. The predicted 2027 has no tab.
 * attr is the data-* name used to read the floor index (data-yr-idx or data-evo-yr).
 */
export function yearTabsMarkup({ counts, activeIdx = 0, attr = "data-yr-idx" } = {}) {
  const c = counts && counts.length ? counts : FLOOR_YEARS.map(() => 0);
  return `<div class="spec-year-tabs" role="tablist" aria-label="Papers by CHI year">${FLOOR_YEARS.map((yr, i) => {
    if (yr === FUTURE_YEAR) return "";
    const n = Number(c[i]) || 0;
    const on = i === activeIdx;
    return `<button type="button" class="spec-yr-tab${on ? " active" : ""}" ${attr}="${i}" role="tab" aria-selected="${on}" aria-label="${yearTabAria(yr, n)}"><span class="spec-yr-label">${yearTabShort(yr)}</span> <span class="spec-yr-count">${n}</span></button>`;
  }).join("")}</div>`;
}

/**
 * Per-year full-paper counts for a selected stream. Real data only; missing years are 0.
 * Never use a bundled 2027 works forecast (ev.byFloor[4]) as a paper count.
 * Built-in streams store all-format works in byFloor; paper lists (or samples) are used instead.
 * Custom traces store paper counts in matchesByFloor / byFloor.
 */
export function streamCountsByFloor(stream, paperList) {
  if (Array.isArray(paperList)) return realCountsByFloor(paperList);
  if (!stream) return null;
  if (Array.isArray(stream.matchesByFloor)) return realCountsByFloor(stream.matchesByFloor);
  const isCustom = Boolean(stream.query) || (typeof stream.id === "string" && stream.id.startsWith("custom-"));
  if (isCustom && Array.isArray(stream.byFloor)) {
    return FLOOR_YEARS.map((_, i) => Number(stream.byFloor[i]) || 0);
  }
  return FLOOR_YEARS.map((_, i) => {
    if (i === 4) return 0;
    const samples = stream.samplesByFloor && stream.samplesByFloor[i];
    return Array.isArray(samples) ? samples.length : 0;
  });
}

/**
 * Second line of a 3D year plaque.
 * When a stream is selected, show that stream's real paper count for the year.
 * Otherwise show the bundled all-CHI papers/works totals (2027 keeps its forecast wording).
 */
export function plaqueSubtitle({ isFuture = false, papers = 0, works = 0, streamCount = 0, streamSelected = false } = {}) {
  if (streamSelected) {
    const n = Number(streamCount) || 0;
    return `${n.toLocaleString()} paper${n === 1 ? "" : "s"}`;
  }
  const p = Number(papers) || 0;
  const w = Number(works) || 0;
  if (isFuture) return `FORECAST · ~${p.toLocaleString()} papers · ~${w.toLocaleString()} est.`;
  return `${p.toLocaleString()} papers · ${w.toLocaleString()} works`;
}

/** Movement (px) allowed before a pointerup is treated as a drag, not a tap. Touch needs more slop. */
export function tapMoveLimit(pointerType) {
  return pointerType === "touch" || pointerType === "pen" ? 16 : 6;
}

export function isMuseumTap(down, up, pointerType) {
  if (!down || !up) return false;
  const dist = Math.hypot((up.x || 0) - (down.x || 0), (up.y || 0) - (down.y || 0));
  return dist <= tapMoveLimit(pointerType);
}

/**
 * Horizontal ortho pan for floor plaques. Portrait phones only.
 * Landscape (or any wider-than-tall phone) stays 0 so the tower is centered after a rotate.
 */
export function towerPanX(viewW, viewH) {
  const w = Number(viewW) || 0;
  const h = Number(viewH) || 0;
  return w <= 640 && h >= w ? 3.6 : 0;
}

/**
 * Floor label (#289): "CHI'23 Hamburg" and "1,548 works"; the forecast floor is "CHI'27 ✱" and "~3,211 works".
 * No floor number, no papers count, no counts per type of work.
 */
export function floorLabelParts(fl = {}, { now } = {}) {
  const yy = String(fl.year || "").slice(-2);
  const n = Number(fl.total || 0).toLocaleString();
  if (fl.isFuture) {
    // The forecast floor has no work count (#289). Its second line is the days-to-CHI-2027 sign.
    return { title: `CHI'${yy} ✱`, sub: chi2027CountdownText(now) };
  }
  return { title: `CHI'${yy}${fl.city ? ` ${fl.city}` : ""}`, sub: `${n} works` };
}
