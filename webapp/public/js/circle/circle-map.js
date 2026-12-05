/**
 * Circle map (issue #154): circles as flags on the venue's floor plans, filtered by type, tied to a time slider,
 * and posted by tapping the spot (like the PapersClaw CHI 2026 coffee-chat pins). Pure HTML builders; the
 * controller (events, fetches) is in circle.js.
 */
import { CIRCLE_KINDS, kindOf, parseLocal, inkFor } from '../core/circles.js';
import { circleFloors, planStyles } from '../core/floor-plans.js';

export const SLIDER = { min: 7 * 60, max: 22 * 60, step: 15 };
export const NEAR_MIN = 60; // flags within an hour of the slider stand out
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtMin = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const minutesOf = (startsAt) => { const p = parseLocal(startsAt); return p ? Number(p.time.slice(0, 2)) * 60 + Number(p.time.slice(3)) : null; };
const dateOf = (startsAt) => (parseLocal(startsAt) || {}).date || '';

/** All types: built-in first, then the ones people added. */
export const allKinds = (custom = []) => [...CIRCLE_KINDS, ...custom.map((t) => ({ ...t, custom: true }))];

/** Which circles the map shows for a day: that day's, plus undated ones. */
export function circlesForDay(circles, dayIso) {
  return circles.filter((c) => !c.startsAt || dateOf(c.startsAt) === dayIso);
}

/** Group a day's circles: on a floor (with a spot), and the rest (off-site, or no spot). */
export function splitByPlace(circles, floorIds) {
  const onFloor = [];
  const elsewhere = [];
  for (const c of circles) {
    if (!c.offsite && c.spot && floorIds.has(c.spot.floor)) onFloor.push(c);
    else elsewhere.push(c);
  }
  return { onFloor, elsewhere };
}

function kindChips(kinds, on, counts) {
  return kinds.map((k) => `<button type="button" class="cm-kind${k.custom ? ' custom' : ''}" data-kind="${esc(k.key)}" aria-pressed="${on.has(k.key)}" style="--k:${esc(k.color)};--k-ink:${esc(inkFor(k.color))}"><span aria-hidden="true">${k.icon}</span>${esc(k.label)} <b>${counts.get(k.key) || 0}</b></button>`).join('');
}

function pinHtml(c, k, { near, selected }) {
  const m = minutesOf(c.startsAt);
  const label = m == null ? '' : fmtMin(m);
  return `<button type="button" class="cm-pin${near ? '' : ' dim'}${selected ? ' sel' : ''}" data-pin="${esc(c.id)}" style="left:${c.spot.x * 100}%;top:${c.spot.y * 100}%;--k:${esc(k.color)};--k-ink:${esc(inkFor(k.color))}" aria-label="${esc(`${k.label}: ${c.title}${label ? `, ${label}` : ''}${c.place ? `, ${c.place}` : ''}`)}"><span class="f"><span aria-hidden="true">${k.icon}</span>${label}</span><span class="s"></span><span class="d"></span></button>`;
}

/**
 * The map pane. st: { kindsOn:Set, dayIndex, floorId, minute, sel, placing, draft }, ctx: { model, circles, custom, me }.
 */
export function mapPaneHtml(st, ctx) {
  const { model, circles, custom = [], me } = ctx;
  const kinds = allKinds(custom);
  const onlyKey = st.kindsOn && st.kindsOn.size === 1 ? [...st.kindsOn][0] : '';
  const onlyCustom = onlyKey && kinds.find((k) => k.key === onlyKey && k.custom);
  const reportTypeBtn = (me && onlyCustom) ? `<button type="button" class="btn sm ghost cm-report-type" data-report-type="${esc(onlyCustom.key)}">Report type</button>` : '';
  const floors = circleFloors(model);
  const days = model?.days || [];
  const day = days[st.dayIndex] || days[0] || null;
  const dayIso = day?.iso || '';
  const dayCircles = circlesForDay(circles, dayIso).filter((c) => st.kindsOn.has(c.kind));
  const counts = new Map();
  for (const c of circlesForDay(circles, dayIso)) counts.set(c.kind, (counts.get(c.kind) || 0) + 1);
  const floor = floors.find((f) => f.id === st.floorId) || floors[0] || null;
  const { onFloor, elsewhere } = splitByPlace(dayCircles, new Set(floors.map((f) => f.id)));
  const perFloor = new Map();
  for (const c of onFloor) perFloor.set(c.spot.floor, (perFloor.get(c.spot.floor) || 0) + 1);
  const near = (c) => { const m = minutesOf(c.startsAt); return m == null || Math.abs(m - st.minute) <= NEAR_MIN; };
  const nearCount = dayCircles.filter((c) => minutesOf(c.startsAt) != null && near(c)).length;

  const head = `<div class="cm-row">
      <div class="seg cm-view" role="group" aria-label="View"><button type="button" data-view="map" aria-pressed="true">Map</button><button type="button" data-view="list" aria-pressed="false">List</button></div>
      ${me ? '<button type="button" class="btn sm primary" data-post>+ Post</button>' : ''}
    </div>
    ${me ? '' : '<div class="card circle-banner"><p>Sign in with ORCID to post a circle.</p></div>'}
    <div class="cm-kinds" role="group" aria-label="Circle types (tap one to show only it)">${kindChips(kinds, st.kindsOn, counts)}${reportTypeBtn}</div>
    <div class="chip-row cm-days" role="group" aria-label="Day">${days.map((d, i) => `<button type="button" class="chip" data-day="${i}" aria-pressed="${i === st.dayIndex}">${esc(d.label)}</button>`).join('')}</div>`;

  if (!floor) {
    return `${head}<p class="small muted">This programme has no floor plans, so circles are listed below the time bar.</p>${timeHtml(st, dayCircles, nearCount, kinds)}${elsewhereHtml(dayCircles, kinds, 'Circles')}`;
  }
  const ps = planStyles(floor);
  const pins = onFloor.filter((c) => c.spot.floor === floor.id).map((c) => pinHtml(c, kindOf(c.kind, custom), { near: near(c), selected: c.id === st.sel })).join('');
  const d = st.draft;
  const draftPin = d && !d.offsite && d.spot && d.spot.floor === floor.id
    ? `<span class="cm-pin draft" aria-hidden="true" style="left:${d.spot.x * 100}%;top:${d.spot.y * 100}%;--k:${esc(kindOf(d.kind, custom).color)};--k-ink:${esc(inkFor(kindOf(d.kind, custom).color))}"><span class="f"><span>${kindOf(d.kind, custom).icon}</span>${esc(d.time || '')}</span><span class="s"></span><span class="d"></span></span>` : '';
  const tabs = floors.map((f) => `<button type="button" class="cm-floor" role="tab" data-floor="${esc(f.id)}" aria-selected="${f.id === floor.id}" title="${esc(f.name)}">${esc(f.label)}${perFloor.get(f.id) ? `<i>${perFloor.get(f.id)}</i>` : ''}</button>`).join('');
  const placing = st.placing ? `<div class="cm-placing" role="status"><b>Tap where to meet</b> on ${esc(floor.label)} · switch floors first if needed <button type="button" class="chip" data-cancel-place>Cancel</button></div>` : '';
  return `${head}
    <div class="cm-floors" role="tablist" aria-label="Floor">${tabs}</div>
    ${placing}
    <div class="cm-map${st.placing ? ' is-placing' : ''}" id="cm-mapwrap" tabindex="0" role="region" aria-label="Floor plan">
      <div class="cm-map-inner" style="${floor.ar && floor.ar < 1 ? 'width:78%;margin:0 auto' : 'width:130%'}">
        <div class="cm-plan" id="cm-plan" style="${ps.frame}">
          <div class="cm-plan-clip"><img src="${esc(floor.map)}" alt="${esc(`${floor.name} floor plan with ${pins ? 'circle flags' : 'no circles yet'}`)}" style="${ps.img}" draggable="false"></div>
          ${pins}${draftPin}
        </div>
      </div>
    </div>
    <p class="small muted cm-hint">Drag to move around the floor</p>
    ${timeHtml(st, dayCircles, nearCount, kinds)}
    ${elsewhereHtml(elsewhere, kinds, 'Nearby and off-site')}`;
}

function timeHtml(st, dayCircles, nearCount, kinds) {
  const ticks = dayCircles.map((c) => { const m = minutesOf(c.startsAt); if (m == null) return ''; const k = kinds.find((x) => x.key === c.kind) || kindOf(c.kind); const left = ((Math.min(Math.max(m, SLIDER.min), SLIDER.max) - SLIDER.min) / (SLIDER.max - SLIDER.min)) * 100; return `<span class="cm-tick" style="left:${left}%;--k:${esc(k.color)}" title="${esc(`${fmtMin(m)} ${c.title}`)}"></span>`; }).join('');
  const hours = [];
  for (let h = SLIDER.min / 60; h <= SLIDER.max / 60; h += 3) hours.push(`<span>${h}</span>`);
  return `<div class="cm-time">
      <div class="cm-time-head"><b id="cm-tlabel">${fmtMin(st.minute)}</b><span class="muted small" id="cm-tcount">${nearCount} circle${nearCount === 1 ? '' : 's'} within an hour</span><button type="button" class="chip cm-now" data-now>Now</button></div>
      <div class="cm-track" aria-hidden="true">${ticks}</div>
      <input type="range" id="cm-time" min="${SLIDER.min}" max="${SLIDER.max}" step="${SLIDER.step}" value="${st.minute}" aria-label="Time of day" aria-valuetext="${fmtMin(st.minute)}">
      <div class="cm-hours" aria-hidden="true">${hours.join('')}</div>
    </div>`;
}

function elsewhereHtml(list, kinds, title) {
  if (!list.length) return '';
  return `<div class="cm-off"><span class="lbl">${esc(title)}</span>${list.map((c) => {
    const k = kinds.find((x) => x.key === c.kind) || kindOf(c.kind);
    const m = minutesOf(c.startsAt);
    return `<button type="button" data-pin="${esc(c.id)}" style="--k:${esc(k.color)};--k-ink:${esc(inkFor(k.color))}"><span aria-hidden="true">${k.icon}</span>${esc(c.title)}${m != null ? ` · ${fmtMin(m)}` : ''}</button>`;
  }).join('')}</div>`;
}

/** Optional location picker for posting/editing only; no browsing filters or time grid. */
export function placementHtml(state, { model }) {
  const floors = circleFloors(model), floor = floors.find((f) => f.id === state.floorId) || floors[0];
  if (!floor) return '<p class="small muted">No floor plan available. Enter a meeting point below.</p><button class="btn sm" type="button" data-cancel-place>Done</button>';
  const ps = planStyles(floor);
  return `<div class="cm-placing"><b>Tap where to meet</b><button class="chip" type="button" data-cancel-place>Cancel</button></div>
    <div class="cm-floors" role="group" aria-label="Meeting floor">${floors.map((f) => `<button class="cm-floor" type="button" data-floor="${esc(f.id)}" aria-pressed="${f.id === floor.id}">${esc(f.label)}</button>`).join('')}</div>
    <div id="cm-mapwrap" class="cm-map is-placing" role="region" aria-label="Choose a meeting point on the floor plan" tabindex="0"><div class="cm-map-inner"><div class="cm-plan" id="cm-plan" style="${ps.frame}"><div class="cm-plan-clip"><img src="${esc(floor.map)}" alt="${esc(floor.name)} floor plan" style="${ps.img}" draggable="false"></div></div></div></div>`;
}
