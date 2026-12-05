const glyphs = {
  add: '+', arrow_back: '←', bookmark: '🔖', check_circle: '✓', chevron_right: '›', close: '×',
  delete: '⌫', description: '▤', directions_walk: '↗', door_open: '↪', edit: '✎', event_seat: '♧',
  flag: '⚐', forum: '☏', group_add: '⊕', label: '◇', local_cafe: '☕︎', location_on: '⌖',
  map: '◇', mic: '♩', notifications: '♧', payments: '$', restaurant: '♨', restaurant_menu: '♨',
  send: '➤', stop: '■', tag: '#', timer: '◷', wine_bar: '♢', work: '▣',
};

export const uiGlyph = (name) => Object.hasOwn(glyphs, name) ? glyphs[name] : '◇';
