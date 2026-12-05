/**
 * Top-bar order. The logo (brand, outside the nav) is always first. The nav buttons follow an order that can change
 * with the conference: while it is on, the Schedule bell moves to the front, because "what's on now" is what people
 * open most. Settings › Appearance › Top bar order: 'auto' (default), 'schedule' (bell first always) or 'standard'.
 * The DOM is reordered (not CSS `order`), so keyboard and screen-reader order match what is on screen.
 */
export const NAV_STANDARD = ['museum', 'community', 'circle', 'schedule', 'guide', 'settings']; // Museum left of Connections; Fun facts removed (#122); Circle (#154)
export const NAV_ORDER_PREFS = ['auto', 'schedule', 'standard'];

/** 'before' | 'during' | 'after' the programme days, by today's date in the venue's time zone. Pure. */
export function conferencePhase(M, now = new Date()) {
  const days = (M && M.days) || [];
  if (!days.length) return 'before';
  let today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: (M.conference && M.conference.timeZone) || 'UTC' }).format(now); } catch { today = now.toISOString().slice(0, 10); }
  if (today < days[0].iso) return 'before';
  if (today > days[days.length - 1].iso) return 'after';
  return 'during';
}

/** The nav tab ids in order for this phase and preference. Pure. */
export function navOrder({ phase = 'before', pref = 'auto' } = {}) {
  const bellFirst = pref === 'schedule' || (pref !== 'standard' && phase === 'during');
  return bellFirst ? ['schedule', ...NAV_STANDARD.filter((t) => t !== 'schedule')] : NAV_STANDARD.slice();
}

/** Put the nav's buttons in `order` (by data-tab). Touches the DOM only when the order differs. */
export function applyNavOrder(nav, order) {
  if (!nav) return false;
  const links = [...nav.querySelectorAll(':scope > [data-tab]')];
  const now = links.map((a) => a.dataset.tab);
  const want = order.filter((t) => now.includes(t)).concat(now.filter((t) => !order.includes(t)));
  if (now.join() === want.join()) return false;
  const active = document.activeElement;
  for (const t of want) nav.appendChild(links.find((a) => a.dataset.tab === t));
  if (active && nav.contains(active)) active.focus({ preventScroll: true });
  return true;
}

/**
 * Bottom tab bar: slide the highlight pill under the current tab (aria-current="page").
 * The motion lives in CSS (a spring-shaped `linear()` curve on transform/width), so this only measures and sets
 * three custom properties. The first placement and any resize jump without animating; route changes glide.
 * No current tab (Settings, About) fades the pill out where it is.
 */
export function syncTabPill(nav, { animate = true } = {}) {
  const pill = nav && nav.querySelector('.tabbar-pill');
  if (!pill) return;
  const cur = nav.querySelector(':scope > [data-tab][aria-current="page"]');
  if (!cur) { pill.classList.remove('is-on'); return; }
  const glide = animate && pill.classList.contains('is-placed');
  if (!glide) pill.classList.add('no-anim');
  pill.style.setProperty('--x', `${cur.offsetLeft}px`);
  pill.style.setProperty('--w', `${cur.offsetWidth}px`);
  pill.classList.add('is-on', 'is-placed');
  if (!glide) { void pill.offsetWidth; pill.classList.remove('no-anim'); }
}

/**
 * Saved-people count on the Connections tab (#232, #249): the number of saved researchers ("meetup" entries in the
 * saved-sessions list). Hidden at 0. The tab has no visible text, so its name carries the count
 * ("Connections, 3 saved people"); the number itself is aria-hidden. Pure apart from the one link it updates.
 */
export function savedPeopleBadge(count) {
  const n = Math.max(0, Number(count) || 0);
  return { n, text: n > 99 ? '99+' : String(n), hidden: n === 0, label: n ? `Connections, ${n} saved ${n === 1 ? 'person' : 'people'}` : 'Connections' };
}
export function syncSavedPeopleBadge(entries, link = globalThis.document?.getElementById('nav-community')) {
  if (!link) return null;
  const b = savedPeopleBadge((entries || []).filter((e) => e && e.kind === 'meetup').length);
  let el = link.querySelector('.tab-count');
  if (!el) { el = link.ownerDocument.createElement('span'); el.className = 'tab-count'; el.setAttribute('aria-hidden', 'true'); link.append(el); }
  // No count on the tab (2026-12-02: the dot read as a notification). Saved people are listed on the Connections page.
  el.textContent = '';
  el.hidden = true;
  link.setAttribute('aria-label', 'Connections');
  return b;
}
