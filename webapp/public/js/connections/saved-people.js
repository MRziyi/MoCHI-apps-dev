/**
 * Saved researchers on the Connections page (#249, #232). A saved researcher is a "meetup" entry in the shared
 * saved-sessions store (saved from the map, Circles or Ask MoCHI); this file only draws them: savedPeopleHtml is the
 * "Saved researchers" fold next to Saved paths and Reading list. "See connections" puts that person on the canvas as
 * a kept person (connections.js handles data-cn-see).
 */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const initials = (name) => String(name || '').trim().split(/\s+/).filter(Boolean).map((w) => [...w][0]).join('').slice(0, 2).toUpperCase();

/** Saved researchers, most recently saved first (the store keeps that order). */
export function savedPeopleEntries(list) {
  return (list || []).filter((e) => e && e.kind === 'meetup');
}

/** The name to show for a saved researcher entry. */
export const personNameOf = (e) => String(e?.personName || e?.title || 'Researcher');

const TRASH_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

/**
 * Empty, on a saved fold's header row (Yun 2026-12-03): a trash icon that removes every saved record in that fold
 * (after a confirm). kind is conns | people | papers; connections.js handles data-cn-empty.
 */
export function foldEmptyHtml(kind, count, what) {
  return `<button type="button" class="cn-fold-empty" data-cn-empty="${esc(kind)}" title="Empty ${esc(what)}" aria-label="Remove all ${count} from ${esc(what)}">${TRASH_SVG}</button>`;
}

const SOURCE = { connections: 'Connections', circle: 'Circles', guide: 'Ask MoCHI', assistant: 'Ask MoCHI', schedule: 'Sessions', museum: 'Museum' };

/** "Saved authors" fold: name, where it was saved, Show author and Remove. '' when nobody is saved. */
export function savedPeopleHtml(entries, { expanded = false } = {}) {
  const list = entries || [];
  if (!list.length) return ''; // the fold appears once someone is saved
  const rows = list.map((e) => {
    const name = personNameOf(e);
    const session = e.sessionId && e.title && e.title !== name ? `<small>Paper session: ${esc(e.title)}</small>` : '';
    const from = SOURCE[e.source] ? `<small>Saved in ${esc(SOURCE[e.source])}</small>` : '';
    return `<li class="cn-saved-row cn-people-row" data-saved-person="${esc(e.id)}">
      <div class="cn-saved-who"><span class="cn-people-who"><span class="cn-people-av cn-people-av-sm" aria-hidden="true">${esc(initials(name))}</span><strong>${esc(name)}</strong></span>${session}${from}</div>
      <div class="cn-saved-actions"><button type="button" class="cn-saved-btn" data-cn-see="${esc(e.id)}" aria-label="Show ${esc(name)} on the map">Show author</button>
      <button type="button" class="cn-saved-btn is-quiet" data-cn-people-remove="${esc(e.id)}" aria-label="Remove ${esc(name)} from saved authors">Remove</button></div></li>`;
  }).join('');
  // Add all, on the header row (outside <summary>, so it does not open the fold): every saved author onto the canvas.
  const all = list.length >= 2 ? `<button type="button" class="cn-saved-btn cn-fold-all" data-cn-people-all aria-label="Add all ${list.length} saved authors to the map">Add all</button>` : '';
  return `<div class="cn-fold-wrap has-empty${all ? ' has-all' : ''}"><details class="cn-saved cn-people" id="cn-people"${expanded ? ' open' : ''}><summary><span>Saved authors</span><span class="cn-saved-count">${list.length}</span></summary>
    <p class="muted cn-saved-hint">People you starred. Their presentation sessions will be added into your conference schedule, if they have papers this year.</p>
    <ul>${rows}</ul></details>${all}${foldEmptyHtml('people', list.length, 'Saved authors')}</div>`;
}
