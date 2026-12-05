/**
 * Venue floor map with room pins, ported from the UIST / ConTour venue-map approach
 * (salt-family/ConTour, read-only):
 *   webapp/public/uist26/conference-config.js  — floors.rooms as {left,top,width,height} % rectangles
 *   webapp/public/cscw26/cscw26.js              — showRoom, roomIsOnVenueMap, ROOM_TO_FLOOR, renderMap
 *   webapp/public/cscw26/cscw26-app.css         — .room-node / .map-highlight / .show-on-map-btn
 *   webapp/public/uist26/index.html             — floor tabs + map markup
 *
 * Interaction to match: tapping a session/paper location control opens the map on that
 * floor and highlights the room. Unmapped rooms (no official-plan coordinates) are never
 * given a guessed pin; showRoom returns false.
 */
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Same pin glyph as ConTour's "Show on the map" button. */
export const MAP_PIN_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.2 7-11.2A7 7 0 0 0 5 9.8C5 14.8 12 21 12 21z"></path><circle cx="12" cy="9.8" r="2.3"></circle></svg>`;

let hotspots = { floors: [], aliases: {} };

export function setVenueHotspots(data) {
  const floors = Array.isArray(data?.floors) ? data.floors : [];
  const aliases = (data && data.aliases && typeof data.aliases === 'object') ? { ...data.aliases } : {};
  hotspots = { floors, aliases };
  return hotspots;
}

export function getVenueHotspots() {
  return hotspots;
}

/** Load edition sidecar `data/<edition>/maps/hotspots.json`. Missing file → no pins (never guessed). */
export async function loadVenueHotspots(editionId, { fetchImpl } = {}) {
  const id = String(editionId || '').trim();
  if (!id) {
    setVenueHotspots(null);
    return hotspots;
  }
  const url = `data/${id}/maps/hotspots.json`;
  const fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fn) {
    setVenueHotspots(null);
    return hotspots;
  }
  try {
    const res = await fn(url);
    if (!res || !res.ok) {
      setVenueHotspots(null);
      return hotspots;
    }
    const data = await res.json();
    setVenueHotspots(data);
  } catch {
    setVenueHotspots(null);
  }
  return hotspots;
}

export function normalizeRoomName(room) {
  return String(room || '').trim().replace(/\s+/g, ' ');
}

function lookupFloorRoom(name) {
  const key = normalizeRoomName(name);
  if (!key) return null;
  for (const floor of hotspots.floors || []) {
    const layout = floor.rooms && floor.rooms[key];
    if (layout && Number.isFinite(layout.left) && Number.isFinite(layout.top)
      && Number.isFinite(layout.width) && Number.isFinite(layout.height)) {
      return { floor, canonical: key, layout };
    }
  }
  return null;
}

/**
 * Resolve a programme room name to an official-plan hotspot.
 * Alias rules (same physical room, still never a guessed coordinate):
 *   exact name, configured aliases, strip "-workshop" / "-DC", "G401+402" → "G401+G402",
 *   "Annex Hall F203" ↔ "F203".
 * Returns null when the official plan has no label for this room.
 */
export function resolveHotspot(room) {
  const name = normalizeRoomName(room);
  if (!name) return null;
  const aliases = hotspots.aliases || {};
  const candidates = [];
  const add = (n) => { if (n && !candidates.includes(n)) candidates.push(n); };
  add(name);
  if (aliases[name]) add(aliases[name]);
  const stripped = name.replace(/-workshop$/i, '').replace(/-DC$/i, '');
  if (stripped !== name) {
    add(stripped);
    if (aliases[stripped]) add(aliases[stripped]);
  }
  const plusNorm = name.replace(/\+(\d)/g, '+G$1');
  if (plusNorm !== name) add(plusNorm);
  if (/^Annex Hall /i.test(name)) add(name.replace(/^Annex Hall /i, ''));
  else if (/^F20\d/.test(name)) add(`Annex Hall ${name}`);
  for (const cand of candidates) {
    const hit = lookupFloorRoom(cand);
    if (hit) return hit;
  }
  return null;
}

export function roomIsOnVenueMap(room) {
  return Boolean(resolveHotspot(room));
}

/** MoCHI floor record (id/name/map) for a room, or null if unmapped. */
export function floorForRoom(room, floors) {
  const hit = resolveHotspot(room);
  if (!hit) return null;
  const list = floors || [];
  const file = hit.floor.file || '';
  return list.find((f) => f.name === hit.floor.name || (file && f.map && String(f.map).endsWith(file))) || null;
}

export function pinPosition(layout) {
  return {
    left: layout.left + layout.width / 2,
    top: layout.top,
  };
}

/**
 * Pin icon + room name. Tappable when the room is on the official plan.
 * Unmapped rooms (Virtual Room, unlabeled) render as static text with "Not on the map".
 */
export function locationControlHtml(room, { empty = 'Room to be announced' } = {}) {
  const name = normalizeRoomName(room);
  if (!name) return `<span class="show-on-map-btn is-empty">${esc(empty)}</span>`;
  if (roomIsOnVenueMap(name)) {
    return `<button type="button" class="show-on-map-btn" data-act="show-on-map" data-room="${esc(name)}">${MAP_PIN_SVG}<span>${esc(name)}</span></button>`;
  }
  return `<span class="show-on-map-btn not-on-map" title="This room is not marked on the official floor plan">${MAP_PIN_SVG}<span>${esc(name)}</span><span class="not-on-map-label">Not on the map</span></span>`;
}

function floorById(floors, id) {
  return (floors || []).find((f) => f.id === id) || floors[0] || null;
}

export function venueMapHtml({ floors = [], mapFloorId = '', highlightRoom = '', floorMapAlt = (f) => (f && f.name) || 'Floor map' } = {}) {
  if (!floors.length) return '<p class="small muted">No floor maps are bundled for this programme.</p>';
  const floor = floorById(floors, mapFloorId) || floors[0];
  const tabs = floors.map((f) => {
    const short = f.name.replace(/^\d+\.\s*/, '');
    return `<button class="chip floor-tab" type="button" role="tab" id="floor-tab-${esc(f.id)}" data-act="set-floor" data-floor="${esc(f.id)}" aria-selected="${f.id === floor.id}" aria-controls="floor-map-panel">${esc(short)}</button>`;
  }).join('');
  const hit = highlightRoom ? resolveHotspot(highlightRoom) : null;
  const highlightOnThisFloor = !!(hit && floor && (hit.floor.name === floor.name || (hit.floor.file && floor.map && String(floor.map).endsWith(hit.floor.file))));
  const dataFloor = (hotspots.floors || []).find((f) => f.name === floor.name || (f.file && floor.map && String(floor.map).endsWith(f.file)));
  const roomsOnFloor = dataFloor && dataFloor.rooms ? dataFloor.rooms : {};
  const nodes = Object.entries(roomsOnFloor).map(([name, layout]) => {
    // Skip alias duplicates that share a box on Annex Hall (F203 vs "Annex Hall F203"):
    // prefer the programme-facing name when both exist; we still list chips separately.
    if (!/^Annex Hall /i.test(name) && roomsOnFloor[`Annex Hall ${name}`]) return '';
    const selected = highlightOnThisFloor && hit.canonical === name;
    const dimmed = highlightOnThisFloor && !selected;
    const cls = `room-node${selected ? ' map-highlight selected' : ''}${dimmed ? ' dimmed' : ''}`;
    return `<button type="button" class="${cls}" data-act="set-room" data-room="${esc(name)}" style="left:${layout.left}%;top:${layout.top}%;width:${layout.width}%;height:${layout.height}%;" aria-pressed="${selected}" aria-label="${esc(name)}"><span class="room-name">${esc(name)}</span></button>`;
  }).join('');
  let pin = '';
  if (highlightOnThisFloor && hit.layout) {
    const pos = pinPosition(hit.layout);
    pin = `<span class="venue-map-pin" id="venue-map-pin" style="left:${pos.left}%;top:${pos.top}%;" aria-hidden="true">${MAP_PIN_SVG}</span>`;
  }
  const mapInner = floor.map
    ? `<div class="venue-map-wrapper" id="floor-map-panel">${pin}
        <img class="floor-map venue-map-image" src="${esc(floor.map)}" alt="${esc(floorMapAlt(floor))}" loading="lazy" decoding="async">
        ${nodes}
      </div>`
    : '<p class="small muted">No map image for this floor.</p>';
  const floorLabels = new Set(floors.map((f) => f.name.replace(/^\d+\.\s*/, '').replace(/^Pacifico\s+/i, '').toLowerCase()));
  const rooms = (floor.rooms || []).filter((r) => !floorLabels.has(r.name.toLowerCase()) && !/^North \d+F(?:\s*&\s*\d+F)+$/i.test(r.name));
  const chips = rooms.map((r) => {
    const onMap = roomIsOnVenueMap(r.name);
    const pressed = highlightRoom && (normalizeRoomName(highlightRoom) === r.name || (hit && hit.canonical && resolveHotspot(r.name)?.canonical === hit.canonical));
    return `<button class="chip${onMap ? '' : ' not-on-map-chip'}" type="button" data-act="set-room" data-room="${esc(r.name)}" aria-pressed="${!!pressed}">${esc(r.name)}${onMap ? '' : '<span class="sr-only">, not on the map</span>'}</button>`;
  }).join('');
  let note = '';
  if (highlightRoom && !hit) {
    note = `<p class="small muted" id="map-unmapped-note">${esc(highlightRoom)} is not marked on the official floor plan.</p>`;
  } else if (highlightRoom && hit && !highlightOnThisFloor) {
    note = `<p class="small muted" id="map-other-floor-note">${esc(highlightRoom)} is on ${esc(hit.floor.name)}.</p>`;
  }
  return `<div class="filter-group map-group" id="venue-map">
    <div class="chip-row" role="tablist" aria-label="Venue floor">${tabs}</div>
    ${mapInner}
    ${note}
    ${chips ? `<div class="chip-row" role="group" aria-label="Rooms on ${esc(floor.name)}">${chips}</div>` : ''}
  </div>`;
}

/** Unique programme room names that have (or lack) official-plan coordinates. */
export function roomCoverage(roomNames) {
  const unique = [...new Set((roomNames || []).map(normalizeRoomName).filter(Boolean))].sort();
  const mapped = unique.filter((r) => roomIsOnVenueMap(r));
  const unmapped = unique.filter((r) => !roomIsOnVenueMap(r));
  return { total: unique.length, mapped, unmapped };
}

export function retiredScheduleFilterDefaults() {
  return { type: '', types: [], time: '', room: '', floor: '', onlyPlan: false, onlySaved: false, video: false };
}

/** Drop leftover Time/Type/Your-plan state so it cannot silently filter the list. */
export function clearRetiredScheduleFilters(st) {
  if (!st) return st;
  Object.assign(st, retiredScheduleFilterDefaults());
  return st;
}
