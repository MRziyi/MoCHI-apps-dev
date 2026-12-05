// The independent release has no competition date configured.
export const CHI_2027_START_ISO = null;
export const CHI_2027_END_ISO = null;

/** Local midnight for a YYYY-MM-DD calendar date (not UTC). */
export function localDateFromIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function localDay(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Whole local days from `now`'s calendar day to CHI 2027's first day.
 * Positive = days still to go; 0 = the opening day; negative = after opening day.
 */
export function daysUntilChi2027(now = new Date()) {
  const start = localDateFromIso(CHI_2027_START_ISO);
  const today = localDay(now);
  if (!start || !today) return null;
  return Math.round((start.getTime() - today.getTime()) / 86400000);
}

/**
 * Copy for the landing and the CHI '27 floor sign. Empty string once the conference has ended
 * (after 14 May 2027, local time), so the caller can hide the line.
 */
export function chi2027CountdownText(now = new Date()) {
  const days = daysUntilChi2027(now);
  const end = localDateFromIso(CHI_2027_END_ISO);
  const today = localDay(now);
  if (days == null || !end || !today) return "";
  if (today.getTime() > end.getTime()) return "";
  if (days <= 0) return "CHI 2027 is on now";
  if (days === 1) return "1 day to CHI 2027";
  return `${days} days to CHI 2027`;
}
