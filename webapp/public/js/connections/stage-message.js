/**
 * The one quiet status line under the Connections input ("Who should I meet?", #274). Pure: the page passes what it
 * shows, this returns the words and at most one action id for an icon button beside them.
 *
 * state.stage:
 *  'empty'        nothing searched yet
 *  'searching'    query: the text being looked up
 *  'no-results'   query; missing: names not found (names search); suggestions: searches to offer (did you mean)
 *  'recommended'  count on the canvas; query; read: how the search was read (“a” and “b”); names (true: the people were named, not recommended);
 *                 round (0: first batch, ≥1: after Refresh); missing: names not found
 *  'kept'         kept: how many people are kept (Keep on the card); missing: names not found
 *  'paths'        unlinked: kept people with no path from you; more: false when no kept person has another path
 *  'saved-paths'  count: saved paths drawn on the map (a row of the ↺ list, or Show all, #275); names: the people on
 *                 the one saved path drawn (From first); undrawn: saved paths whose people aren't all in the CHI index,
 *                 so they can't be drawn without searching again
 * Returns { text, action, suggestions? }; action is null or { id, label, title, icon }. suggestions (no-results only):
 * search strings the page shows as buttons after "Did you mean".
 */
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const quoted = (q) => `“${String(q || '').trim()}”`;
const notFound = (missing) => (missing?.length ? ` · Not found: ${missing.join(', ')}` : '');

export function stageMessage(state = {}) {
  const none = (text) => ({ text, action: null });
  switch (state.stage) {
    case 'searching':
      return none(`Looking up ${quoted(state.query)}…`);
    case 'no-results':
      if (state.missing?.length) return none(`No CHI 2023–2026 author named ${state.missing.join(', ')}`);
      if (state.suggestions?.length) return { text: `No CHI 2023–2026 papers match ${state.read || quoted(state.query)}. Did you mean`, action: null, suggestions: state.suggestions };
      return none(`No CHI 2023–2026 papers match ${state.read || quoted(state.query)}`);
    case 'recommended': {
      const n = state.count || 0;
      if (state.names) return none(`${plural(n, 'person', 'people')} you named — tap to see their papers${notFound(state.missing)}`);
      if (state.round > 0) return none(`Showing ${n} more, including newer voices`);
      // The words matched authors' names, not papers ("xiaojuan"): say so, and how many there are in all.
      if (state.byName) {
        const all = Math.max(n, state.found || 0);
        return none(`${plural(all, 'CHI author', 'CHI authors')} named ${state.read || quoted(state.query)}${all > n ? `, ${n} shown` : ''} — tap to see their papers`);
      }
      return none(`${plural(n, 'person', 'people')} who ${n === 1 ? 'publishes' : 'publish'} most on ${state.read || quoted(state.query)} — tap to see their papers`);
    }
    case 'kept':
      return none(`${state.kept || 0} kept. Add yourself to see how you connect.${notFound(state.missing)}`);
    case 'paths':
      // Add all on Saved authors: how the saved authors link to each other, drawn from the best-linked one.
      if (state.among) return {
        text: `Here are how your saved authors may connect through co-authors.${state.unlinked ? ` ${state.unlinked} not linked.` : ''}`,
        action: state.more === false ? null : { id: 'more-paths', label: 'Show more paths to each person', title: 'More paths', icon: 'plus' },
      };
      return {
        text: `Shortest co-authors' paths based on recent CHI papers${state.unlinked ? ` · ${state.unlinked} not linked yet` : ''}. Tap and star a person to meet at the event.`,
        action: state.more === false ? null : { id: 'more-paths', label: 'Show more paths to each person', title: 'More paths', icon: 'plus' },
      };
    case 'saved-paths':
      if (!state.count && state.undrawn) return none(`${state.undrawn === 1 ? 'This saved path' : 'These saved paths'} can’t be drawn from the CHI index`);
      if (state.count === 1 && state.names?.length >= 2) {
        const n = state.names;
        return none(`Saved path · ${(n.length > 3 ? [n[0], '…', n.at(-1)] : n).join(' → ')}`);
      }
      return none(`${plural(state.count || 0, 'saved path', 'saved paths')}${state.undrawn ? ` · ${state.undrawn} not drawn` : ''}`);
    default:
      return none('');
  }
}
