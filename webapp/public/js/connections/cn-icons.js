/**
 * Line icons for the Connections page (mockup: Material Symbols Rounded, drawn here as inline SVG so the page
 * loads no icon font). Each icon follows currentColor and is hidden from screen readers.
 */
const P = {
  star: '<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.5l-5.1 2.7 1-5.6-4.1-4 5.7-.8z" stroke-linejoin="round"/>',
  starFill: '<path fill="currentColor" d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.5l-5.1 2.7 1-5.6-4.1-4 5.7-.8z" stroke-linejoin="round"/>',
  refresh: '<path d="M19 12a7 7 0 1 1-2.1-5" stroke-linecap="round"/><path d="M19 4.5V8h-3.5" stroke-linecap="round" stroke-linejoin="round"/>',
  shuffle: '<path d="M4 17h1.8c1.1 0 2.2-.6 2.8-1.5l5.8-7c.6-.9 1.7-1.5 2.8-1.5H20M4 7h1.8c1.1 0 2.2.6 2.8 1.5l1 1.2M20 17h-2.8c-1.1 0-2.2-.6-2.8-1.5l-1-1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 4l3 3-3 3M17 14l3 3-3 3" stroke-linecap="round" stroke-linejoin="round"/>',
  split: '<path d="M12 20v-7L6 7M18 7l-4 4M4.5 4.5H9M4.5 4.5V9M19.5 4.5H15M19.5 4.5V9" stroke-linecap="round" stroke-linejoin="round"/>',
  chevL: '<path d="M14.5 6l-6 6 6 6" stroke-linecap="round" stroke-linejoin="round"/>',
  chevR: '<path d="M9.5 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/>',
  chevD: '<path d="M7 10l5 5 5-5" stroke-linecap="round" stroke-linejoin="round"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4 17l5-4.5 4 3.5 2.5-2 4.5 3.5" stroke-linejoin="round"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" stroke-linecap="round" stroke-linejoin="round"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5" stroke-linecap="round"/><circle cx="12" cy="8" r="1" fill="currentColor" stroke="none"/>',
  db: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>',
  offline: '<path d="M2.5 8.5a14 14 0 0 1 6-3M21.5 8.5a14 14 0 0 0-8.5-3.4M5.5 12a9.5 9.5 0 0 1 3.5-2M18.5 12a9.5 9.5 0 0 0-2.3-1.6M9 15.5a4.5 4.5 0 0 1 6 0M4 4l16 16" stroke-linecap="round"/><circle cx="12" cy="19" r="1" fill="currentColor" stroke="none"/>',
  doc: '<path d="M7 3.5h7l4 4v13H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" stroke-linejoin="round"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6" stroke-linecap="round"/>',
  check: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.3 2.3 4.7-4.8" stroke-linecap="round" stroke-linejoin="round"/>',
  restart: '<path d="M5 12a7 7 0 1 0 2.1-5" stroke-linecap="round"/><path d="M5 4.5V8h3.5" stroke-linecap="round" stroke-linejoin="round"/>',
  fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" stroke-linecap="round"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13" stroke-linecap="round"/>',
  arrowR: '<path d="M5 12h14M13 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round"/>',
  minus: '<path d="M5.5 12h13" stroke-linecap="round"/>',
  move: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" stroke-linecap="round" stroke-linejoin="round"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke-linecap="round"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" stroke-linecap="round"/>',
  bookmark: '<path d="M7 3.5h10a1 1 0 0 1 1 1V20l-6-3.5L6 20V4.5a1 1 0 0 1 1-1z" stroke-linejoin="round"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5" stroke-linecap="round"/>',
  redraw: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" stroke-linecap="round"/><path d="M3.5 4v4.5H8M12 7.5V12l3 2" stroke-linecap="round" stroke-linejoin="round"/>',
  tick: '<path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>',
  // Papers: a sheet with text lines and a second sheet behind it, so it reads as papers even at 12 px.
  paper: '<path d="M8.5 3.5h11v14" stroke-linejoin="round" stroke-linecap="round"/><rect x="4.5" y="6.5" width="11" height="14" rx="1.2"/><path d="M7.5 11h5M7.5 14h5M7.5 17h3" stroke-linecap="round"/>',
  personCheck: '<circle cx="9" cy="8" r="3.5"/><path d="M3 19.5c.8-3.3 3.2-5 6-5s5.2 1.7 6 5" stroke-linecap="round"/><path d="M15.5 11l2 2 4-4" stroke-linecap="round" stroke-linejoin="round"/>',
  bookmarkFill: '<path fill="currentColor" d="M7 3.5h10a1 1 0 0 1 1 1V20l-6-3.5L6 20V4.5a1 1 0 0 1 1-1z" stroke-linejoin="round"/>',
};

/** <svg> for icon `name` at `size` px. Unknown names give ''. */
export function icon(name, size = 18) {
  const body = P[name];
  if (!body) return '';
  return `<svg class="cn-ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" focusable="false">${body}</svg>`;
}
