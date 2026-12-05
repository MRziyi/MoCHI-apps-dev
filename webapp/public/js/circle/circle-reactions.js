/**
 * Emoji reactions on a circle. The add button opens a short bar of emoji right beside it (no bottom sheet); a tap
 * reacts and closes it. Escape, a tap elsewhere or the add button again closes it. The server validates against the same list.
 */
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

export const QUICK_REACTIONS = [
  ['👍', 'thumbs up'], ['❤️', 'red heart'], ['🎉', 'party popper'], ['😂', 'face with tears of joy'],
  ['🙌', 'raising hands'], ['👀', 'eyes'], ['☕', 'hot beverage'], ['🍜', 'steaming bowl'],
];

/** The circle whose bar is open. Kept here so a redraw (a live update) keeps it open. */
let openFor = null;
export const reactionBarOpenFor = () => openFor;

export function reactionButtonsHtml(circle, busy = false) {
  const id = esc(circle.id);
  const open = openFor === circle.id;
  const reactions = (circle.reactions || []).map(({ emoji, name, count, mine }) =>
    `<button class="cr-chip" type="button" data-circle-reaction="${esc(emoji)}" aria-pressed="${Boolean(mine)}" aria-label="${esc(name)}, ${count} ${count === 1 ? 'reaction' : 'reactions'}"${busy ? ' aria-disabled="true"' : ''}>
      <span class="cr-pill" aria-hidden="true"><span class="cr-emoji">${esc(emoji)}</span><span>${count}</span></span>
    </button>`);
  const bar = open
    ? `<span class="cr-quick" id="cr-quick-${id}" role="group" aria-label="Pick a reaction">${QUICK_REACTIONS.map(([emoji, name]) =>
      `<button type="button" class="cr-quick__pick" data-emoji-pick="${esc(emoji)}" aria-label="${esc(name)}" title="${esc(name)}"${busy ? ' aria-disabled="true"' : ''}>${esc(emoji)}</button>`).join('')}</span>`
    : '';
  return `<div class="cr-row" data-reactions-for="${id}" role="group" aria-label="Reactions">
    ${reactions.join('')}
    <button class="cr-chip cr-add" type="button" data-add-reaction aria-label="${open ? 'Close reactions' : 'Add reaction'}" aria-expanded="${open}" aria-controls="cr-quick-${id}" title="Add reaction"${busy ? ' aria-disabled="true"' : ''}>
      <span class="cr-pill" aria-hidden="true">
        <svg class="cr-add__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" focusable="false">
          <path d="M13.1 4.3a8.2 8.2 0 1 0 7.2 8.2M8.2 13.5a4.2 4.2 0 0 0 7.6 0M19 3v6m-3-3h6"/>
          <circle cx="8.8" cy="10.2" r="1" fill="currentColor" stroke="none"/>
          <circle cx="14.8" cy="10.2" r="1" fill="currentColor" stroke="none"/>
        </svg>
      </span>
    </button>${bar}
  </div>`;
}

/**
 * Wire the inline bar. redraw(id, focus): put the circle's row back (focus: '' for the add button, an emoji for that
 * pick). onPick(id, emoji): react. Returns toggle(id) for the add button.
 */
export function createReactionPicker(root, { onPick, redraw, signal }) {
  const on = (el, type, listener) => el.addEventListener(type, listener, { signal });
  const close = ({ focus = false } = {}) => {
    const id = openFor;
    if (id == null) return;
    openFor = null;
    redraw(id, focus ? '' : null);
  };
  on(root, 'click', (event) => {
    const pick = event.target.closest('[data-emoji-pick]');
    if (pick && openFor != null && pick.getAttribute('aria-disabled') !== 'true') {
      const id = openFor;
      openFor = null;
      redraw(id, '');
      onPick(id, pick.dataset.emojiPick);
    }
  });
  // A tap anywhere else closes the bar (the add button toggles it itself). On click, once the tap has landed: closing
  // on pointerdown moved the page mid-tap, so the tap could miss what it was aimed at.
  on(document, 'click', (event) => {
    if (openFor != null && !event.target.closest?.(`[data-reactions-for="${CSS.escape(openFor)}"]`)) close();
  });
  on(document, 'keydown', (event) => {
    if (event.key === 'Escape' && openFor != null) { event.preventDefault(); close({ focus: true }); }
  });
  return (id) => {
    if (openFor === id) { close({ focus: true }); return; }
    const was = openFor;
    openFor = id;
    if (was != null) redraw(was, null);
    redraw(id, QUICK_REACTIONS[0][0]);
  };
}
