/**
 * One card per paper (scan matches, and the denser Schedule search card): a paper presented in several slots is listed once, with
 * each slot (session, day, time, room) and its own "Add session", cancelled / moved / rescheduled slots flagged,
 * and one Save for the paper. Shared by the Scan and Schedule screens.
 */
import { paperSlots, sessionStatus } from './core/program.js';
import { typeColor } from './core/schedule-filters.js';
import { highlightQuery, authorLine } from './core/uist-search.js';
import { locationControlHtml } from './core/venue-map.js';

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The saved entry id for a paper: any slot already saved (older saves), else the paper's first slot. */
export function paperSaveId(M, it, isSaved) {
  const slots = M.slotsOf(it);
  return (slots.find((x) => isSaved(x.id)) || slots[0] || it).id;
}

/**
 * ctx: { planHas(sessionId), isSaved(id) }; opts: { badge: text for the top-right badge, why: reason line }.
 */
export function paperCardHtml(M, it, ctx, { badge = '', why = '' } = {}) {
  const slots = paperSlots(M, it).filter((x) => x.session);
  const head = M.slotsOf(it)[0] || it;
  const saveId = paperSaveId(M, it, ctx.isSaved);
  const saved = ctx.isSaved(saveId);
  const authors = head.authors.slice(0, 3).map((a) => a.name).join(', ') + (head.authors.length > 3 ? ` +${head.authors.length - 3}` : '');
  const slotHtml = slots.map(({ item, session: s }) => {
    const status = sessionStatus(s);
    const off = !!s.cancelled;
    const when = `${M.days[s.day] ? M.days[s.day].label : ''} ${item.start || s.start}`.trim();
    const inPlan = ctx.planHas(s.id);
    return `<li class="slotrow${off ? ' off' : ''}">
      <div class="slotinfo"><b>${esc(when)}</b> · ${locationControlHtml(s.room)}<br><a class="small" href="#/session/${esc(s.id)}">${esc(s.title)}</a>
        ${status.length ? `<div class="row">${status.map((t) => `<span class="badge ${off && t.startsWith('Cancelled') ? 'bad' : 'warn'}">${esc(t)}</span>`).join('')}</div>` : ''}</div>
      <button class="btn sm" type="button" data-act="toggle-plan" data-id="${esc(s.id)}" aria-pressed="${inPlan}" aria-label="${inPlan ? 'In My schedule. Remove' : 'Add session'}: ${esc(when)}, ${esc(s.title)}${off ? ' (cancelled)' : ''}">${inPlan ? '★ In My schedule' : '☆ Add session'}</button></li>`;
  }).join('');
  return `<article class="card paper" data-paper="${esc(M.paperKey(head))}">
    <div class="row between"><a class="title" href="#/item/${esc(head.id)}"><b>${esc(head.title)}</b></a>${badge ? `<span class="badge info">${esc(badge)}</span>` : ''}</div>
    ${authors ? `<p class="authors">${esc(authors)}</p>` : ''}
    ${why ? `<p class="small muted">${esc(why)}</p>` : ''}
    ${slots.length > 1 ? `<p class="small"><b>Presented ${slots.length} times.</b> Pick a slot:</p>` : ''}
    ${slots.length ? `<ul class="slots" aria-label="${slots.length > 1 ? `${slots.length} presentation slots` : 'Presentation slot'}">${slotHtml}</ul>` : ''}
    <div class="row"><button class="btn sm" type="button" data-act="save-item" data-id="${esc(saveId)}" aria-pressed="${saved}" aria-label="${saved ? 'Saved' : 'Save'}: ${esc(head.title)}">⚑ ${saved ? 'Saved' : 'Save'}</button></div>
  </article>`;
}

/**
 * UIST-style Schedule search paper card (award-search.js `renderResults` / `.award-paper-card`):
 * title, authors, type/award badges, session/time/room, query highlighting. One card per paper;
 * further slots are compact extra lines, not the raw Add-session list used on Scan.
 *
 * ctx: { planHas(sessionId), isSaved(id) }; opts: { query, why }.
 */
export function searchPaperCardHtml(M, it, ctx, { query = '', why = '' } = {}) {
  const slots = paperSlots(M, it).filter((x) => x.session);
  const head = M.slotsOf(it)[0] || it;
  const first = slots[0];
  const s = first?.session;
  const color = typeColor(M, head.type || s?.type);
  const when = s ? `${M.days[s.day] ? M.days[s.day].label : ''} · ${first.item.start || s.start}`.trim() : '';
  const authors = authorLine(head.authors);
  const typeLabel = head.type || s?.type || 'Paper';
  const awards = [head.award].filter(Boolean);
  if (why && !['title', 'author', 'organization', 'abstract'].includes(why) && !awards.includes(why)) awards.push(why);
  const badges = [`<span class="typechip"><span class="chip-dot" style="background:${esc(color)}" aria-hidden="true"></span>${highlightQuery(typeLabel, query)}</span>`]
    .concat(awards.map((l) => `<span class="badge award-badge">${esc(l)}</span>`))
    .join('');
  const extra = slots.slice(1).map(({ item, session: x }) => {
    const t = `${M.days[x.day] ? M.days[x.day].label : ''} · ${item.start || x.start}`.trim();
    return `<span class="search-paper-slot">${esc(t)}${x.room ? ` · ${locationControlHtml(x.room)}` : ''} · ${highlightQuery(x.title, query)}</span>`;
  }).join('');
  const status = s ? sessionStatus(s) : [];
  const off = !!(s && s.cancelled);
  return `<article class="card sess search-paper-card" data-paper="${esc(M.paperKey(head))}" style="--session-color:${esc(color)}" aria-label="${esc([head.title, when, s?.room].filter(Boolean).join(', '))}">
    <span class="session-color" aria-hidden="true"></span>
    <div class="body">
      <a class="title search-paper-title" href="#/item/${esc(head.id)}">${highlightQuery(head.title, query)}</a>
      <div class="session-meta search-paper-meta">${badges}${s?.room ? locationControlHtml(s.room) : ''}</div>
      ${authors ? `<p class="search-paper-authors">${highlightQuery(authors, query)}</p>` : ''}
      ${s ? `<p class="search-paper-session"><strong>Session:</strong> <a href="#/session/${esc(s.id)}">${highlightQuery(s.title, query)}</a></p>` : ''}
      ${extra}
      ${status.length ? `<div class="row">${status.map((t) => `<span class="badge ${off && t.startsWith('Cancelled') ? 'bad' : 'warn'}">${esc(t)}</span>`).join('')}</div>` : ''}
      ${ctx.isScheduleSaved ? `<div class="row search-paper-save"><button class="btn sm saved-sched-btn" type="button" data-act="toggle-saved-paper" data-id="${esc(head.id)}"${s ? ` data-sid="${esc(s.id)}"` : ''} aria-pressed="${!!ctx.isScheduleSaved(s?.id, head.id)}">${ctx.isScheduleSaved(s?.id, head.id) ? 'Saved' : 'Save'}</button></div>` : ''}
    </div>
  </article>`;
}
