/**
 * Schedule list filters and UIST-style helpers (duration, time of day, floor-map alt text).
 * Layout is inspired by PapersClaw UIST 2026 (ConTour webapp/public/uist26/ + cscw26.js) but runs on
 * MoCHI's programme model. See public/vendor/contour/README.md.
 */

/** Morning ends at 12:00, afternoon at 17:00, venue-local minutes from midnight. */
export const TIME_BANDS = [
  { id: 'morning', label: 'Morning', start: 0, end: 12 * 60 },
  { id: 'afternoon', label: 'Afternoon', start: 12 * 60, end: 17 * 60 },
  { id: 'evening', label: 'Evening', start: 17 * 60, end: 36 * 60 },
];

export function timeBandOf(startMin) {
  const m = Number(startMin);
  if (!(m >= 0)) return '';
  const b = TIME_BANDS.find((x) => m >= x.start && m < x.end);
  return b ? b.id : 'evening';
}

/** e.g. 195 → "3h 15m". */
export function formatDuration(mins) {
  const n = Math.round(Number(mins) || 0);
  if (n <= 0) return '';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function sessionDuration(s) {
  if (!s) return '';
  return formatDuration((s.endMin || 0) - (s.startMin || 0));
}

/** Alt text naming the floor and its rooms (WCAG). */
export function floorMapAlt(floor) {
  if (!floor) return 'Floor map';
  const rooms = (floor.rooms || []).map((r) => r.name).filter(Boolean);
  if (rooms.length) return `Floor map of ${floor.name}, showing ${rooms.join(', ')}`;
  return `Floor map of ${floor.name}`;
}

/**
 * Filter an already-searched session list (or all sessions) by Schedule chips.
 * `types` is a list of content-type names; a single `type` string is also accepted.
 * `inPlan` / `saved` / `hasVideo` are opt-in flags (false = don't filter).
 */
export function applyScheduleFilters(model, sessions, opts = {}) {
  const types = [...(opts.types || [])].filter(Boolean);
  if (opts.type && !types.includes(opts.type)) types.push(opts.type);
  const typeSet = types.length ? new Set(types) : null;
  const day = opts.day == null || opts.day === '' || opts.day === 'all' ? null : Number(opts.day);
  const time = opts.time || '';
  const floor = (opts.floor || '').trim();
  const room = (opts.room || '').trim();
  const planIds = opts.planIds instanceof Set ? opts.planIds : new Set(opts.planIds || []);
  const savedIds = opts.savedIds instanceof Set ? opts.savedIds : new Set(opts.savedIds || []);
  return (sessions || []).filter((s) => {
    if (day != null && s.day !== day) return false;
    if (typeSet && !typeSet.has(s.type)) return false;
    if (time && timeBandOf(s.startMin) !== time) return false;
    if (floor && s.floor !== floor) return false;
    if (room && s.room !== room) return false;
    if (opts.inPlan && !planIds.has(s.id)) return false;
    if (opts.saved && !sessionIsSaved(model, s, savedIds)) return false;
    if (opts.hasVideo && !sessionHasVideo(model, s)) return false;
    return true;
  });
}

export function sessionHasVideo(model, s) {
  if (s && s.hasVideo) return true;
  if (!model || !s) return false;
  return (s.itemIds || []).some((id) => model.item(id)?.hasVideo);
}

export function sessionIsSaved(model, s, savedIds) {
  if (!s) return false;
  if (savedIds.has(s.id)) return true;
  return (s.itemIds || []).some((id) => savedIds.has(id));
}

/** Count of chips that narrow the list (search is counted separately). */
export function countActiveFilters(opts = {}) {
  let n = 0;
  if (opts.day != null && opts.day !== '' && opts.day !== 'all') n += 1;
  if (opts.time) n += 1;
  const types = [...(opts.types || [])].filter(Boolean);
  if (opts.type && !types.includes(opts.type)) types.push(opts.type);
  n += types.length;
  if (opts.floor) n += 1;
  if (opts.room) n += 1;
  if (opts.inPlan) n += 1;
  if (opts.saved) n += 1;
  if (opts.hasVideo) n += 1;
  return n;
}

export function typeColor(model, typeName, fallback = '#8899aa') {
  const c = model?.typeColor?.get(typeName);
  return c || fallback;
}
