/**
 * Sessions page layouts (Sessions module only, styled in css/sessions-soft.css):
 *  - sessionTimelineHtml: All sessions as a time rail. One row per start time; its parallel sessions are compact cards,
 *    saved ones first, the rest behind "Show N more". A slot of only breaks is one quiet line.
 *  - scheduleGridHtml: My schedule as a calendar day grid (Outlook day view). Items that overlap sit side by side.
 * Pure HTML builders; unit tested in tests/schedule-views.test.mjs.
 */
import { hm } from './program.js';

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isBreak = (s) => s.type === 'Break';
const roomText = (s) => String(s.room || '').trim() || 'Room TBA';
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Sessions grouped by day and start time, in the order given (the programme order is by time). */
export function timelineSlots(sessions) {
  const slots = [];
  const byKey = new Map();
  for (const s of sessions || []) {
    const key = `${s.day}-${s.startMin}`;
    if (!byKey.has(key)) { const slot = { key, day: s.day, startMin: s.startMin, sessions: [] }; byKey.set(key, slot); slots.push(slot); }
    byKey.get(key).sessions.push(s);
  }
  for (const slot of slots) {
    // The end shown under the start: the one most sessions in the slot share.
    const ends = new Map();
    for (const s of slot.sessions) ends.set(s.endMin, (ends.get(s.endMin) || 0) + 1);
    slot.endMin = [...ends].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  }
  return slots;
}

/**
 * opts.isSaved(id), opts.action(session, saved) -> the bookmark button, opts.color(session) -> type colour,
 * opts.clock { day, minute } marks the slot on now, opts.open (Set of slot keys shown in full), opts.slotLimit,
 * opts.perSlot cards before "Show N more", opts.dayLabel(day) heads each day when the list spans several days.
 */
export function sessionTimelineHtml(sessions, { isSaved = () => false, action = () => '', color = () => '', clock = null, open = new Set(), slotLimit = Infinity, perSlot = 3, dayLabel = null } = {}) {
  const slots = timelineSlots(sessions);
  let lastDay = null;
  const rows = slots.slice(0, slotLimit).map((slot) => {
    const dayHead = dayLabel && slot.day !== lastDay ? `<h3 class="slot tl-day">${esc(dayLabel(slot.day))}</h3>` : '';
    lastDay = slot.day;
    const now = !!clock && clock.day === slot.day && slot.startMin <= clock.minute && clock.minute < slot.endMin;
    const when = `${hm(slot.startMin)}${slot.endMin > slot.startMin + 1 ? `–${hm(slot.endMin % 1440)}` : ''}`;
    const time = `<div class="tl-time" aria-hidden="true"><b>${hm(slot.startMin)}</b>${slot.endMin > slot.startMin + 1 ? `<small>– ${hm(slot.endMin % 1440)}</small>` : ''}${now ? '<span class="tl-now">Now</span>' : ''}</div>`;
    const spoken = `<span class="sr-only">${esc(dayLabel ? `${dayLabel(slot.day)}, ` : '')}${when}${now ? ', on now' : ''}. </span>`;
    if (slot.sessions.every(isBreak)) {
      const names = [...new Set(slot.sessions.map((s) => s.title))];
      return `${dayHead}<section class="tl-slot tl-break${now ? ' is-now' : ''}" data-slot="${esc(slot.key)}">${time}
        <p class="tl-break-label">${spoken}${slot.sessions.length === 1 ? `<a href="#/session/${esc(slot.sessions[0].id)}">${esc(names[0])}</a>` : esc(names.join(' · '))}</p></section>`;
    }
    const ordered = [...slot.sessions].sort((a, b) => Number(isSaved(b.id)) - Number(isSaved(a.id)));
    const saved = ordered.filter((s) => isSaved(s.id)).length;
    const full = open.has(slot.key) || ordered.length <= perSlot + 1;
    const shown = full ? ordered : ordered.slice(0, Math.max(perSlot, saved));
    const sum = `${count(ordered.length, 'session')} at this time${saved ? ` · ${saved} saved` : ''}`;
    const cards = shown.map((s) => {
      const on = isSaved(s.id);
      const meta = [roomText(s), s.itemIds?.length ? count(s.itemIds.length, 'item') : '', s.cancelled ? 'Cancelled' : ''].filter(Boolean).join(' · ');
      return `<li class="tl-card${on ? ' is-saved' : ''}${s.cancelled ? ' is-off' : ''}" data-sid="${esc(s.id)}" style="--session-color:${esc(color(s))}">
        <div class="tl-card-body"><a class="tl-title" href="#/session/${esc(s.id)}">${esc(s.title)}</a><p class="tl-meta">${esc(meta)}</p></div>
        ${action(s, on)}</li>`;
    }).join('');
    const more = full ? '' : `<button class="tl-more" type="button" data-act="tl-more" data-slot="${esc(slot.key)}">Show ${ordered.length - shown.length} more</button>`;
    return `${dayHead}<section class="tl-slot${now ? ' is-now' : ''}" data-slot="${esc(slot.key)}" aria-labelledby="tl-h-${esc(slot.key)}">${time}
      <div class="tl-body"><h3 class="tl-sum" id="tl-h-${esc(slot.key)}">${spoken}${esc(sum)}</h3><ul class="tl-list">${cards}</ul>${more}</div></section>`;
  }).join('');
  return `<div class="tl" id="session-timeline">${rows}</div>`;
}

/**
 * Columns for overlapping items, as in a calendar day view: items that overlap (directly or through a chain) form a
 * cluster; each item takes the first column free at its start, and the cluster is split into that many columns.
 * items: [{ start, end }] in minutes. Returns [{ ...item, col, cols }] sorted by start.
 */
export function packColumns(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let cluster = []; let colEnds = []; let clusterEnd = -Infinity;
  const flush = () => { for (const x of cluster) x.cols = colEnds.length; cluster = []; colEnds = []; };
  for (const it of sorted) {
    if (it.start >= clusterEnd) { flush(); clusterEnd = -Infinity; }
    let col = colEnds.findIndex((end) => end <= it.start);
    if (col < 0) { col = colEnds.length; colEnds.push(it.end); } else colEnds[col] = it.end;
    const placed = { ...it, col, cols: 1 };
    cluster.push(placed); out.push(placed);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

const MIN_BLOCK_MIN = 40; // shortest block drawn, so a short or video item still has a 44px tap target

/**
 * My schedule as a calendar grid (Outlook): one column per day in `days`, time running down, every hour drawn even when
 * empty. All view: every programme day, equal columns, the day headers open that day (data-act="mine-day"). Day view:
 * pass one day and header: false. items: entries with a time, as { id, day, start, end, title, href, room, kindLabel,
 * sub, color } (gridItems in saved-sessions.js). days: [{ index, weekday, date, long }]. range: { from, to } minutes,
 * the programme's hours; items outside it widen it.
 */
export function weekGridHtml(items, { days = [], range = { from: 9 * 60, to: 18 * 60 }, clock = null, header = true, savedCount = () => 0 } = {}) {
  const list = items.map((x) => ({ ...x, realEnd: x.end, end: Math.max(x.end, x.start + MIN_BLOCK_MIN) }));
  const from = Math.floor(Math.min(range.from, ...list.map((x) => x.start)) / 60) * 60;
  const to = Math.min(Math.ceil(Math.max(range.to, ...list.map((x) => x.end)) / 60) * 60, 24 * 60 + 60);
  const head = !header ? '' : days.map((d) => {
    const n = savedCount(d.index);
    const today = !!clock && clock.day === d.index;
    return `<button class="wk-day" type="button" data-act="mine-day" data-day="${d.index}"${today ? ' aria-current="date"' : ''} aria-label="${esc(`${d.long}${n ? `, ${count(n, 'saved item')}` : ''}. Show this day`)}"><span class="wk-num">${esc(d.date)}</span><span class="wk-dow">${esc(d.weekday)}</span></button>`;
  }).join('');
  const hours = [];
  for (let m = from; m <= to; m += 60) hours.push(`<span class="wk-hour" style="--m:${m - from}">${hm(m % 1440)}</span>`);
  const cols = days.map((d) => {
    const placed = packColumns(list.filter((x) => x.day === d.index));
    const nowLine = clock && clock.day === d.index && clock.minute >= from && clock.minute <= to
      ? `<li class="sg-now" style="--m:${clock.minute - from}" aria-hidden="true"></li>` : '';
    const blocks = placed.map((x) => {
      const time = `${hm(x.start % 1440)}–${hm(x.realEnd % 1440)}`;
      const label = [x.kindLabel, x.title, x.sub, time, x.room, x.cols > 1 ? 'Overlaps another saved item' : ''].filter(Boolean).join('. ');
      const inner = `<span class="sg-when">${esc(time)}</span><span class="sg-title">${x.kindLabel ? `<span class="sg-kind">${esc(x.kindLabel)} · </span>` : ''}${esc(x.title)}</span>${x.room ? `<span class="sg-room">${esc(x.room)}</span>` : ''}`;
      const tag = x.href ? `<a class="sg-block" href="${esc(x.href)}" aria-label="${esc(label)}">${inner}</a>` : `<div class="sg-block" role="group" aria-label="${esc(label)}">${inner}</div>`;
      return `<li class="sg-item${x.cols > 1 ? ' is-conflict' : ''}" data-saved-id="${esc(x.id)}" style="--top:${x.start - from};--len:${x.end - x.start};--col:${x.col};--cols:${x.cols};--session-color:${esc(x.color || '')}">${tag}</li>`;
    }).join('');
    return `<ol class="wk-col" aria-label="${esc(d.long)}">${nowLine}${blocks}</ol>`;
  }).join('');
  return `<div class="wk${header ? '' : ' wk-one'}" style="--span:${to - from};--ndays:${days.length}">
    ${header ? `<div class="wk-head" role="group" aria-label="Days"><span class="wk-corner" aria-hidden="true"></span>${head}</div>` : ''}
    <div class="wk-body"><div class="wk-hours" aria-hidden="true">${hours.join('')}</div>${cols}</div></div>`;
}
